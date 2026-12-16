// MEL-938: InviteSheet scope titles (renamed Main, secondary DM roots matching
// PersonTopics / personTopicEntries), whole-conversation vs topic wording, and
// hiding "Also share" warning until candidate AND route exist.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { personRoots, personTopicEntries } from '../skins/shared/person-topics.mjs';

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const web = path.resolve(__dirname, '../web');
const esbuild = require(path.join(web, 'node_modules/esbuild'));

const work = fs.mkdtempSync(path.join(os.tmpdir(), 'agentnet-mel938-check-'));
try {
  fs.cpSync(path.join(web, 'src'), path.join(work, 'src'), { recursive: true });
  const aliases = {
    'optimistic.mjs': 'static/optimistic.mjs',
    'pictures.mjs': 'static/pictures.mjs',
    'person-topics.mjs': 'skins/shared/person-topics.mjs',
    'reaction-preferences.mjs': 'skins/shared/reaction-preferences.mjs',
    'collective-mentions.mjs': 'skins/shared/collective-mentions.mjs',
    'drive-space.mjs': 'skins/shared/drivespace.mjs',
    'drive-setup.mjs': 'skins/shared/drivespace-setup.mjs',
  };
  for (const [a, b] of Object.entries(aliases)) {
    fs.copyFileSync(path.resolve(web, '../', b), path.join(work, 'src', a));
  }
  fs.symlinkSync(path.join(web, 'node_modules'), path.join(work, 'node_modules'), 'dir');

  const outFile = path.join(work, 'scope.mjs');
  esbuild.buildSync({
    entryPoints: [path.join(work, 'src/features/InviteSheet.scope.ts')],
    bundle: true,
    format: 'esm',
    platform: 'node',
    target: 'es2022',
    outfile: outFile,
  });
  const { inviteScopeCopy, inviteAfterText } = await import(pathToFileURL(outFile).href);

  const me = { person: '1'.repeat(32), label: 'Sergey', address: 'sergey/laptop', state: 'self' };
  const peer = { person: '2'.repeat(32), label: 'Casey', address: 'casey/desktop', state: 'pinned', devices: [] };
  const mainID = 'a'.repeat(64), secID = 'b'.repeat(64), emptySecID = 'c'.repeat(64), namedTopic = '3'.repeat(32);
  const at = '2026-10-06T12:00:00Z';

  const dms = [
    { id: mainID, kind: 'dm', role: 'member', peer, created: '2026-01-01T00:00:00Z', count: 2, title: 'Main start', last: 'hi', last_at: at, unread: 0, held: 0, waiting: 0, guests: 0 },
    { id: secID, kind: 'dm', role: 'member', peer, created: '2026-02-01T00:00:00Z', count: 2, title: 'Secondary kickoff', last: 'yo', last_at: at, unread: 0, held: 0, waiting: 0, guests: 0 },
    { id: emptySecID, kind: 'dm', role: 'member', peer, created: '2026-03-01T00:00:00Z', count: 0, title: '', last: '', last_at: at, unread: 0, held: 0, waiting: 0, guests: 0 },
  ];
  const singleOverview = { me, person: me, dms: [dms[0]] };
  const multiOverview = { me, person: me, dms };

  // 1. Unrenamed Main on single-root DM stays "Main flow" + "Whole chat".
  const unrenamedMain = {
    id: mainID, kind: 'dm', role: 'member', peer, created: dms[0].created,
    main_topic: { id: '', conv: mainID, title: 'Main start', renamed: false, count: 1, state: 'active' },
    messages: [{ id: 'm1', body: 'Main start', at }], topics: [],
  };
  const c1 = inviteScopeCopy(unrenamedMain, singleOverview, '', mainID);
  assert.equal(c1.topicName, 'Main flow');
  assert.equal(c1.chatLabel, 'Whole chat');
  assert.equal(c1.hasMultipleRoots, false);

  // 2. Renamed Main uses its renamed title in both single-root and multi-root DMs.
  const renamedMain = {
    ...unrenamedMain,
    main_topic: { id: '', conv: mainID, title: 'Daily ops', auto_title: 'Main start', renamed: true, count: 1, state: 'active' },
  };
  const c2 = inviteScopeCopy(renamedMain, singleOverview, '', mainID);
  assert.equal(c2.topicName, 'Daily ops');
  assert.match(inviteAfterText(c2, '', 'guest', renamedMain), /in “Daily ops” while here/);
  const topicAgentAfter = inviteAfterText(c2, '', 'agent', renamedMain);
  assert.match(topicAgentAfter, /While active, it sees new messages in “Daily ops” and runs only when explicitly asked/);
  assert.match(topicAgentAfter, /Other topics stay outside this invitation/);
  assert.doesNotMatch(topicAgentAfter, /only what someone asks it/i);
  const singleWholeAgentAfter = inviteAfterText(c2, undefined, 'agent', renamedMain);
  assert.match(singleWholeAgentAfter, /While active, it sees new messages in this chat and runs only when explicitly asked/);
  assert.doesNotMatch(singleWholeAgentAfter, /only what someone asks it/i);
  const c2Multi = inviteScopeCopy(renamedMain, multiOverview, '', mainID);
  assert.equal(c2Multi.topicName, 'Daily ops');
  assert.equal(c2Multi.chatLabel, 'Whole conversation');
  assert.match(c2Multi.chatDescription, /not other conversations with Casey/);
  const multiWholeAgentAfter = inviteAfterText(c2Multi, undefined, 'agent', renamedMain);
  assert.match(multiWholeAgentAfter, /While active, it sees new messages in this conversation and runs only when explicitly asked/);
  assert.match(multiWholeAgentAfter, /other conversations with Casey stay outside/);
  assert.doesNotMatch(multiWholeAgentAfter, /only what someone asks it/i);
  const groupDM = { ...unrenamedMain, kind: 'group', title: 'Ops group' };
  const groupCopy = inviteScopeCopy(groupDM, singleOverview, '', mainID);
  assert.match(inviteAfterText(groupCopy, undefined, 'agent', groupDM), /Then new group turns while it is a member; its owner decides what runs/);

  // 3. Secondary DM root (auto-titled) matches personTopicEntries exactly.
  const secDM = {
    id: secID, kind: 'dm', role: 'member', peer, created: dms[1].created,
    messages: [{ id: 's1', body: 'Secondary kickoff', at }, { id: 's2', topic: namedTopic, body: 'Subtopic body', at }],
    topics: [{ id: namedTopic, conv: secID, title: 'Subtopic title', count: 1, state: 'active' }],
  };
  const roots = personRoots(multiOverview, secDM);
  const expectedSecEntry = personTopicEntries(roots, { [secID]: secDM }, mainID).find(e => e.conv === secID && e.topic === '');
  const c3 = inviteScopeCopy(secDM, multiOverview, '', mainID);
  assert.equal(c3.topicName, expectedSecEntry.title);
  assert.equal(c3.topicName, 'Secondary kickoff');
  assert.equal(c3.isSecondaryRoot, true);
  assert.equal(c3.chatLabel, 'Whole conversation');
  assert.match(c3.chatDescription, /“Secondary kickoff”.*not other conversations with Casey/);

  // 4. Renamed secondary DM root matches personTopicEntries exactly.
  const renamedSecDM = {
    ...secDM,
    main_topic: { id: '', conv: secID, title: 'Q4 billing', auto_title: 'Secondary kickoff', renamed: true, count: 1, state: 'active' },
  };
  const expectedRenamedSec = personTopicEntries(roots, { [secID]: renamedSecDM }, mainID).find(e => e.conv === secID && e.topic === '');
  const c4 = inviteScopeCopy(renamedSecDM, multiOverview, '', mainID);
  assert.equal(c4.topicName, expectedRenamedSec.title);
  assert.equal(c4.topicName, 'Q4 billing');

  // 5. Empty secondary DM root matches personTopicEntries ("Empty topic").
  const emptySecDM = { id: emptySecID, kind: 'dm', role: 'member', peer, created: dms[2].created, messages: [], topics: [] };
  const expectedEmpty = personTopicEntries(roots, { [emptySecID]: emptySecDM }, mainID).find(e => e.conv === emptySecID && e.topic === '');
  const c5 = inviteScopeCopy(emptySecDM, multiOverview, '', mainID);
  assert.equal(c5.topicName, expectedEmpty.title);
  assert.equal(c5.topicName, 'Empty topic');

  // 6. Named topic inside secondary DM root keeps its own title and whole-conversation wording.
  const c6 = inviteScopeCopy(renamedSecDM, multiOverview, namedTopic, mainID);
  assert.equal(c6.topicName, 'Subtopic title');
  assert.equal(c6.chatLabel, 'Whole conversation');
  assert.match(c6.chatDescription, /“Q4 billing”.*not other conversations with Casey/);

  // 7. Static guard in InviteSheet.tsx: "Also share" footer warning is gated by c && route.
  const sheetSrc = fs.readFileSync(path.join(web, 'src/features/InviteSheet.tsx'), 'utf8');
  assert.match(sheetSrc, /\{c && route && needFiles && !offline && <p role="status"/, 'Also share footer warning must require candidate AND route');

  console.log('MEL-938 InviteSheet scope titles, wording and attachment gate check PASS');
} finally {
  fs.rmSync(work, { recursive: true, force: true });
}
