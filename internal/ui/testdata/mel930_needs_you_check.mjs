// MEL-930: engine.mjs pending/review rules + actual Comic Store optimistic
// topic badge clearing with failure rollback and preservation of second pending
// request and unrelated decisions.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { readFile } from 'node:fs/promises';
import { createRequire, stripTypeScriptTypes } from 'node:module';
import { fileURLToPath } from 'node:url';
import { runInNewContext } from 'node:vm';
import { summarizeChatTopics } from '../static/engine.mjs';
import * as readVisit from '../web/src/read-visit.ts';
import * as dismissProjection from '../web/src/dismiss-projection.ts';
import { api, errorText } from '../web/src/api.ts';
import model from './comic_model.mjs';
import { pendingSends } from '../static/optimistic.mjs';
import { share } from '../web/src/structural.ts';
import { mainPreferences, personRoots } from '../skins/shared/person-topics.mjs';
import { savedSendDrafts, readPending } from '../web/src/send-journal.mjs';
import { savedReadOnly, readOnlyTitle } from '../web/src/saved-storage.ts';

// ---- Part 1: engine.mjs summarizeChatTopics ----
{
  const conv = 'a'.repeat(64), topic = '1'.repeat(32);
  const req1 = '00000000000000000000000000000001';
  const clar1 = '00000000000000000000000000000002';
  const req2 = '00000000000000000000000000000003';
  const req3 = '00000000000000000000000000000004';
  const ans3 = '00000000000000000000000000000005';
  const delReq = '00000000000000000000000000000006';

  // Host view: two needs_human local jobs + later answered request in same topic + deleted needs_human job.
  const hostMsgs = [
    { id: req1, lid: req1, topic, kind: 'question', body: 'First old ask', ts: 1, at: 1000, job: 'needs_human', state: 'delivered', to: 'own/laptop' },
    { id: clar1, lid: clar1, topic, kind: 'answer', body: 'Which dock?', reply_to: req1, status: 'needs_human', ts: 2, at: 2000, from: 'own/laptop' },
    { id: req2, lid: req2, topic, kind: 'task', body: 'Second old task', ts: 3, at: 3000, job: 'needs_human', state: 'delivered', to: 'own/laptop' },
    { id: req3, lid: req3, topic, kind: 'question', body: 'Later question', ts: 4, at: 4000, job: 'answered', state: 'delivered', to: 'own/laptop' },
    { id: ans3, lid: ans3, topic, kind: 'answer', body: 'Later final answer', reply_to: req3, status: 'done', ts: 5, at: 5000, from: 'own/laptop' },
    { id: delReq, lid: delReq, topic, kind: 'question', body: '', deleted: true, ts: 6, at: 6000, job: 'needs_human', state: 'delivered', to: 'own/laptop' },
  ];
  const hostSummary = summarizeChatTopics(conv, hostMsgs, new Map(), 10000);
  assert.equal(hostSummary.length, 1);
  assert.equal(hostSummary[0].review, 2, 'deleted needs_human excluded; both active needs_human jobs counted');
  assert.deepEqual(hostSummary[0].pending_ids, [req1, req2], 'later answer to req3 never clears req1 or req2');

  // Linked device view (no local job): clarification reply does NOT clear req1; later answer to req3 does NOT clear req1; verified linked completion DOES clear req1.
  const linkedMsgs = [
    { id: req1, lid: req1, topic, kind: 'question', body: 'First old ask', ts: 1, at: 1000, state: 'delivered', to: 'own/laptop', exec: { state: 'needs_human', host: 'own/laptop', attempt: 1 } },
    { id: clar1, lid: clar1, topic, kind: 'answer', body: 'Which dock?', reply_to: req1, status: 'needs_human', ts: 2, at: 2000, from: 'own/laptop' },
    { id: req3, lid: req3, topic, kind: 'question', body: 'Later question', ts: 4, at: 4000, state: 'delivered', to: 'own/laptop' },
    { id: ans3, lid: ans3, topic, kind: 'answer', body: 'Later final answer', reply_to: req3, status: 'done', ts: 5, at: 5000, from: 'own/laptop' },
  ];
  const linkedBefore = summarizeChatTopics(conv, linkedMsgs, new Map(), 10000);
  assert.deepEqual(linkedBefore[0].pending_ids, [req1], 'clarification reply and unrelated final answer preserve req1 pending on linked device');

  const final1 = { id: '00000000000000000000000000000007', lid: '00000000000000000000000000000007', topic, kind: 'answer', body: 'Done now', reply_to: req1, status: 'done', ts: 7, at: 7000, from: 'own/laptop' };
  const linkedAfter = summarizeChatTopics(conv, [...linkedMsgs, final1], new Map(), 10000);
  assert.equal(linkedAfter[0].pending, false, 'verified linked completion clears pending');
  assert.equal(linkedAfter[0].pending_ids, undefined);
}

// ---- Part 2: actual Comic Store optimistic topic badge clearing + rollback ----
const savedPrelude = "var savedStorage=()=>localStorage;if(typeof window==='undefined')globalThis.window={addEventListener(){},removeEventListener(){}};\n";
const schedule = stripTypeScriptTypes((await readFile(new URL('../web/src/schedule-saves.ts', import.meta.url), 'utf8')).replace(/^import .*;$/gm, '')).replace(/^export /gm, '');
const source = stripTypeScriptTypes((await readFile(new URL('../web/src/store.ts', import.meta.url), 'utf8')).replace(/^import .*;$/gm, '').replace('constructor(readonly host: Host) {', 'constructor(host: Host) { this.host = host;')).replace(/^export /gm, '');
const barrier = () => { let resolve, reject; const promise = new Promise((a, b) => { resolve = a; reject = b; }); return { promise, resolve, reject }; };
const drain = async () => { for (let i = 0; i < 20; i++) await new Promise(r => setImmediate(r)); };

const Store = runInNewContext(savedPrelude + schedule + '\n' + source + '\nStore', {
  ...readVisit, ...dismissProjection, api, errorText, pendingSends, share,
  messageTarget: model.messageTarget, currentCatalogAgents: model.currentCatalogAgents, directChatKey: model.directChatKey,
  mainPreferences, personRoots, savedSendDrafts, readPending, savedReadOnly, readOnlyTitle,
  brand: { storage: 'test' }, document: { visibilityState: 'visible', hasFocus: () => false },
  localStorage: { getItem: () => null, setItem: () => {} }, setTimeout, clearTimeout,
});

const conv = 'a'.repeat(64), topic = '1'.repeat(32);
const req1 = 'b'.repeat(32), req2 = 'c'.repeat(32), mainReq = 'd'.repeat(32), unrelated = 'e'.repeat(32);
let seq = 1, holds = new Map(), calls = [];
const state = { [req1]: 'needs_human', [req2]: 'needs_human', [mainReq]: 'needs_human' };
const makeMsg = (id, topicId, body) => ({
  id, lid: id, dir: 'out', from: 'self/laptop', kind: 'question', body, topic: topicId,
  state: 'delivered', job_detail: 'Why ' + id, actions: state[id] === 'needs_human' ? ['accept', 'resolve'] : [],
  exec: { host: 'self/laptop', attempt: 1, state: state[id] },
});
const makeOverview = () => {
  const openIds = [req1, req2, mainReq].filter(id => state[id] === 'needs_human');
  return {
    seq, version: 'test', me: { address: 'self/laptop' }, person: { person: '1'.repeat(32), label: 'Owner', address: 'self/laptop', state: 'self' },
    needs_you: [
      ...openIds.map(id => ({ id, conv, peer: 'self/laptop', kind: 'question', reason: 'agent_needs_human', why: 'Why ' + id, excerpt: 'Ask ' + id, at: '2026-10-26T10:00:00Z', actions: ['accept', 'resolve'] })),
      { id: unrelated, conv: 'f'.repeat(64), peer: 'other/pc', kind: 'task', reason: 'agent_awaiting', why: 'Unrelated OK', excerpt: 'Other chat', at: '2026-10-26T10:00:00Z', actions: ['accept'] },
    ],
    held: [], review: [], threads: [],
    dms: [{ id: conv, kind: 'dm', role: 'member', peer: { person: '2'.repeat(32), label: 'Casey', address: 'casey/pc' }, unread: 0, decide: openIds.length, held: 0 }],
  };
};
const makeView = () => {
  const topicOpen = [req1, req2].filter(id => state[id] === 'needs_human');
  const mainOpen = state[mainReq] === 'needs_human' ? [mainReq] : [];
  return {
    id: conv, seq, kind: 'dm', role: 'member', peer: { person: '2'.repeat(32), label: 'Casey', address: 'casey/pc' },
    messages: [makeMsg(req1, topic, 'Old ask 1'), makeMsg(req2, topic, 'Old ask 2'), makeMsg(mainReq, '', 'Main ask')],
    topics: [{ id: topic, conv, title: 'Invoice review', state: 'active', count: 2, unread: 0, review: topicOpen.length, pending: topicOpen.length > 0, pending_ids: topicOpen, last_at: '2026-10-26T10:00:00Z' }],
    main_topic: { id: '', conv, title: 'Main', state: 'active', count: 1, unread: 0, review: mainOpen.length, pending: mainOpen.length > 0, pending_ids: mainOpen, last_at: '2026-10-26T10:00:00Z' },
    agents: [], guests: [],
  };
};

const host = {
  platform: 'daemon', workspace: { id: 'mel930-store' }, listen: () => () => {},
  async api(path, body) {
    if (path.startsWith('/api/overview')) return makeOverview();
    if (path.startsWith('/api/dm?')) return makeView();
    if (path === '/api/act') {
      calls.push(body);
      const h = holds.get(body.id);
      if (h) await h.promise;
      state[body.id] = 'resolved';
      seq++;
      return { note: 'Closed. No reply was sent.' };
    }
    if (path.startsWith('/api/agents')) return { agents: [] };
    return {};
  },
};

const store = new Store(host);
await store.start();
await store.open({ kind: 'dm', id: conv });
await drain();

const topicView = () => store.get().dm.topics[0];
const mainView = () => store.get().dm.main_topic;
assert.equal(topicView().review, 2);
assert.deepEqual(topicView().pending_ids, [req1, req2]);
assert.equal(mainView().review, 1);

// 1. Resolve req1 while blocked -> immediate optimistic decrement 2 -> 1 (req2 stays!), then fail -> immediate rollback to 2.
const failHold = barrier(); holds.set(req1, failHold);
const pFail = store.run(a => a.act({ do: 'resolve', id: req1 }));
assert.equal(topicView().review, 1, 'optimistic review drops 2 -> 1 immediately');
assert.deepEqual(topicView().pending_ids, [req2], 'second genuine pending preserved immediately');
assert.equal(mainView().review, 1, 'Main topic review untouched');
assert.equal(store.get().overview.needs_you.filter(x => x.id === unrelated).length, 1, 'unrelated decision preserved');
failHold.reject(Error('Temporary host error'));
await pFail; await drain();
assert.equal(topicView().review, 2, 'failure rolls back topic review badge to 2');
assert.deepEqual(topicView().pending_ids, [req1, req2], 'failure rolls back pending_ids');

// 2. Resolve req1 successfully -> stays 1 with req2 pending; zero rerun actions sent.
holds.delete(req1);
await store.run(a => a.act({ do: 'resolve', id: req1 }));
await drain();
assert.equal(topicView().review, 1);
assert.deepEqual(topicView().pending_ids, [req2]);
assert.equal(calls.every(c => c.do === 'resolve'), true, 'resolve never reruns');

// 3. Resolve req2 (last decision in topic) while blocked -> immediate optimistic badge clear to 0!
const lastHold = barrier(); holds.set(req2, lastHold);
const pLast = store.run(a => a.act({ do: 'resolve', id: req2 }));
assert.equal(topicView().review, 0, 'last decision clears topic review badge immediately');
assert.equal(topicView().pending, false);
assert.deepEqual(topicView().pending_ids, []);
assert.equal(mainView().review, 1, 'Main topic decision still preserved');
lastHold.resolve();
await pLast; await drain();
assert.equal(topicView().review, 0);
assert.equal(mainView().review, 1);

// 4. Resolve Main topic decision while blocked -> Main badge clears immediately; unrelated decision still intact.
const mainHold = barrier(); holds.set(mainReq, mainHold);
const pMain = store.run(a => a.act({ do: 'resolve', id: mainReq }));
assert.equal(mainView().review, 0, 'Main topic review clears immediately');
assert.equal(store.get().overview.needs_you.filter(x => x.id === unrelated).length, 1, 'unrelated decision preserved');
mainHold.resolve();
await pMain; await drain();
assert.equal(mainView().review, 0);

store.stop();

// ---- Part 3: offscreen dm.older immediate clear, failure rollback, newer synced evidence & cache correctness ----
{
  const offConv = '1'.repeat(64), offTopic = '2'.repeat(32);
  const offReq = '3'.repeat(32), loadedRunning = '4'.repeat(32);
  let offSeq = 1, offState = 'needs_human', offWhy = 'Old offscreen carrier choice';
  let actHold = null, dmHold = null, notify = null;
  const offOverview = () => ({
    seq: offSeq, version: 'test', me: { address: 'self/laptop' },
    person: { person: '1'.repeat(32), label: 'Owner', address: 'self/laptop', state: 'self' },
    needs_you: offState === 'needs_human' ? [{
      id: offReq, conv: offConv, peer: 'self/laptop', kind: 'question',
      reason: 'agent_needs_human', why: offWhy, excerpt: 'Offscreen carrier ask',
      at: '2026-10-26T09:00:00Z', actions: ['accept', 'resolve'],
    }] : [],
    held: [], review: [], threads: [],
    dms: [{ id: offConv, kind: 'dm', role: 'member', peer: { person: '2'.repeat(32), label: 'Casey', address: 'casey/pc' }, unread: 0, decide: offState === 'needs_human' ? 1 : 0, held: 0 }],
  });
  const offView = () => ({
    id: offConv, seq: offSeq, kind: 'dm', role: 'member', older: true,
    peer: { person: '2'.repeat(32), label: 'Casey', address: 'casey/pc' },
    // offReq is intentionally NOT in loaded messages (it is offscreen in dm.older).
    messages: [{
      id: loadedRunning, lid: loadedRunning, dir: 'out', from: 'self/laptop', kind: 'question',
      body: 'Currently running ask', topic: offTopic, state: 'delivered',
      actions: ['cancel'], exec: { host: 'self/laptop', attempt: 1, state: 'running' },
    }],
    topics: [{
      id: offTopic, conv: offConv, title: 'Older topic', state: 'active', count: 50, unread: 0,
      review: offState === 'needs_human' ? 1 : 0,
      pending: true,
      pending_ids: offState === 'needs_human' ? [loadedRunning, offReq] : [loadedRunning],
      last_at: '2026-10-26T10:00:00Z',
    }],
    main_topic: { id: '', conv: offConv, title: 'Main', state: 'active', count: 0, unread: 0, review: 0, pending: false, last_at: '2026-10-26T10:00:00Z' },
    agents: [], guests: [],
  });
  const offHost = {
    platform: 'daemon', workspace: { id: 'mel930-offscreen' },
    listen: fn => { notify = fn; return () => {}; },
    async api(p, b) {
      if (p.startsWith('/api/overview')) return offOverview();
      if (p.startsWith('/api/dm?')) {
        const snapshot = offView();
        const h = dmHold; dmHold = null;
        if (h) await h.promise;
        return snapshot;
      }
      if (p === '/api/act') {
        assert.equal(b.do, 'resolve'); assert.equal(b.id, offReq);
        if (actHold) await actHold.promise;
        offState = 'resolved'; offSeq++;
        return { note: 'Closed. No reply was sent.' };
      }
      if (p.startsWith('/api/agents')) return { agents: [] };
      return {};
    },
  };
  const offStore = new Store(offHost);
  await offStore.start();
  await offStore.open({ kind: 'dm', id: offConv });
  await drain();

  const offT = () => offStore.get().dm.topics[0];
  assert.equal(offT().review, 1);
  assert.deepEqual(offT().pending_ids, [loadedRunning, offReq]);
  assert.equal(offStore.get().overview.needs_you.length, 1);

  // 1. Offscreen resolve while blocked -> immediate badge & why clear, running item preserved; failure rolls back.
  actHold = barrier();
  const pOffFail = offStore.run(a => a.act({ do: 'resolve', id: offReq }));
  assert.equal(offT().review, 0, 'offscreen dm.older topic badge clears immediately');
  assert.deepEqual(offT().pending_ids, [loadedRunning], 'offscreen pending_ids drops only resolved item, keeps running');
  assert.equal(offStore.get().overview.needs_you.length, 0, 'offscreen why clears immediately from overview');
  actHold.reject(Error('Offscreen host error'));
  await pOffFail; await drain();
  assert.equal(offT().review, 1, 'offscreen failure rolls back topic badge');
  assert.deepEqual(offT().pending_ids, [loadedRunning, offReq], 'offscreen failure rolls back pending_ids');
  assert.equal(offStore.get().overview.needs_you[0].why, offWhy, 'offscreen failure restores why');

  // 2. Newer synced evidence arrives on overview (while dm view ref hasn't changed yet) -> cache invalidates and newer synced evidence wins!
  for (const newerMode of ['changed', 'identical']) {
    actHold = barrier();
    const pNewer = offStore.run(a => a.act({ do: 'resolve', id: offReq }));
    assert.equal(offT().review, 0);
    offSeq++;
    if (newerMode === 'changed') offWhy = 'New synced carrier detail';
    // Only refresh overview (leave dm view untouched) to prove dismissViews cache keys on overview too.
    await offStore.load(false);
    assert.equal(offT().review, 1, 'newer overview (' + newerMode + ') invalidates offscreen dismissViews cache and restores badge');
    assert.equal(offStore.get().overview.needs_you[0].why, offWhy);
    actHold.reject(Error('Rejected stale resolve'));
    await pNewer; await drain();
    assert.equal(offT().review, 1);
    assert.equal(offStore.get().overview.needs_you[0].why, offWhy);
  }

  // 3. Commit succeeds while dm refresh is delayed -> stale dm view stays cleared until fresh dm arrives, then prunes cleanly.
  actHold = barrier();
  const pOk = offStore.run(a => a.act({ do: 'resolve', id: offReq }));
  assert.equal(offT().review, 0);
  const heldDM = barrier();
  dmHold = heldDM;
  actHold.resolve();
  await pOk; await drain();
  // Overview already refreshed (offReq gone), dm view still held at stale seq -> badge must NOT flash back!
  assert.equal(offT().review, 0, 'stale pre-commit dm view stays cleared while loadOpen is in-flight');
  assert.deepEqual(offT().pending_ids, [loadedRunning]);
  heldDM.resolve();
  await drain();
  assert.equal(offT().review, 0);
  assert.deepEqual(offT().pending_ids, [loadedRunning]);
  assert.equal(Object.keys(offStore.get().dismissPending).length, 0, 'offscreen dismissal pruned cleanly after fresh view');
  offStore.stop();
}

// ---- Part 4: Conversation.topics.tsx needsYouItemsFor vs pendingItemsFor & host-supplied action rights ----
{
  const require = createRequire(import.meta.url);
  const __dirname = path.dirname(fileURLToPath(import.meta.url));
  const web = path.resolve(__dirname, '../web');
  const esbuild = require(path.join(web, 'node_modules/esbuild'));
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'agentnet-mel930-topics-'));
  try {
    fs.cpSync(path.join(web, 'src'), path.join(work, 'src'), { recursive: true });
    for (const [a, b] of Object.entries({
      'optimistic.mjs': 'static/optimistic.mjs',
      'pictures.mjs': 'static/pictures.mjs',
      'person-topics.mjs': 'skins/shared/person-topics.mjs',
      'reaction-preferences.mjs': 'skins/shared/reaction-preferences.mjs',
      'collective-mentions.mjs': 'skins/shared/collective-mentions.mjs',
      'drive-space.mjs': 'skins/shared/drivespace.mjs',
      'drive-setup.mjs': 'skins/shared/drivespace-setup.mjs',
    })) fs.copyFileSync(path.resolve(web, '../', b), path.join(work, 'src', a));
    fs.symlinkSync(path.join(web, 'node_modules'), path.join(work, 'node_modules'), 'dir');
    const outFile = path.join(work, 'topics.mjs');
    esbuild.buildSync({
      entryPoints: [path.join(work, 'src/features/Conversation.topics.tsx')],
      bundle: true, format: 'esm', platform: 'node', target: 'es2022', outfile: outFile,
      external: ['react', 'react-dom', 'react/jsx-runtime', '@base-ui/react/*', '@tabler/icons-react'],
    });
    const { pendingItemsFor, needsYouItemsFor, itemActions, pendingReason } = await import(outFile);

    const c = 'a'.repeat(64), tid = '1'.repeat(32);
    const runId = '0'.repeat(31) + '1', unconfId = '0'.repeat(31) + '2', remoteId = '0'.repeat(31) + '3';
    const localNeedsId = '0'.repeat(31) + '4', awaitingId = '0'.repeat(31) + '5', offLocalId = '0'.repeat(31) + '6', offRemoteId = '0'.repeat(31) + '7';
    const dm = {
      id: c, kind: 'dm', older: true,
      messages: [
        { id: runId, dir: 'out', kind: 'question', body: 'Running job', topic: tid, actions: ['cancel'], exec: { state: 'running', host: 'me/pc' } },
        { id: unconfId, dir: 'out', kind: 'question', body: 'Unconfirmed ask', topic: tid, actions: [] },
        { id: remoteId, dir: 'out', kind: 'question', body: 'Remote needs human', topic: tid, actions: [], job_detail: 'Remote detail', exec: { state: 'needs_human', host: 'peer/pc' } },
        { id: localNeedsId, dir: 'out', kind: 'question', body: 'Local needs human', topic: tid, actions: ['accept', 'resolve'], job_detail: 'Need bay number', exec: { state: 'needs_human', host: 'me/pc' } },
        { id: awaitingId, dir: 'in', kind: 'task', body: 'Awaiting local task', topic: tid, state: 'awaiting', actions: ['accept', 'decline'], job_detail: 'Needs task OK' },
      ],
    };
    const ov = {
      needs_you: [
        { id: offLocalId, conv: c, kind: 'question', reason: 'agent_needs_human', why: 'Offscreen local why', excerpt: 'Offscreen local ask', actions: ['accept', 'resolve'] },
        { id: offRemoteId, conv: c, kind: 'question', reason: 'agent_needs_human', why: 'Decide on desktop', excerpt: 'Offscreen remote ask', decide_on: 'me/desktop', actions: [] },
      ],
    };
    const topic1 = { id: tid, conv: c, needsYou: 1, pendingIDs: [runId, unconfId, remoteId, localNeedsId] };
    const allPending = pendingItemsFor(topic1, dm, dm, ov);
    assert.equal(allPending.length, 4, 'general Pending menu keeps ordinary running, unconfirmed and remote items');
    const localNeeds = needsYouItemsFor(topic1, dm, dm, ov);
    assert.deepEqual(localNeeds.map(x => x.id), [localNeedsId], 'TopicNeedsBar filters to genuine local needs-you with host actions');
    assert.equal(pendingReason(localNeeds[0], ov, c), 'Need bay number');
    assert.deepEqual(itemActions(localNeeds[0]), ['accept', 'resolve']);

    const topicAwait = { id: tid, conv: c, needsYou: 1, pendingIDs: [runId, awaitingId] };
    const awaitItems = needsYouItemsFor(topicAwait, dm, dm, ov);
    assert.deepEqual(awaitItems.map(x => x.id), [awaitingId]);
    assert.equal(itemActions(awaitItems[0]).includes('resolve'), false, 'awaiting task does not invent resolve right');

    const topicOff = { id: tid, conv: c, needsYou: 1, pendingIDs: [offRemoteId, offLocalId] };
    const offItems = needsYouItemsFor(topicOff, dm, dm, ov);
    assert.deepEqual(offItems.map(x => x.id), [offLocalId], 'offscreen local needs_human included; decide_on remote excluded');
    assert.equal(pendingReason(offItems[0], ov, c), 'Offscreen local why');
    assert.deepEqual(itemActions(offItems[0]), ['accept', 'resolve']);
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
}

console.log('MEL-930 engine + store (loaded & offscreen) + TopicNeedsBar filtering PASS');
