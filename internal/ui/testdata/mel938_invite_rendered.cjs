// MEL-938 rendered test across both real Comic and Office overlay sources at
// 1440 & 390 px: single-root unrenamed Main ("Main flow" / "Whole chat"),
// renamed Main, auto-titled & empty secondary DM roots matching PersonTopics /
// personTopicEntries, named subtopic inside secondary DM root, whole-conversation
// vs topic scope selection, guest/agent/group route picking, attachment warning
// gate & file consent toggle, held submit rollback/retry, stale completion
// isolation, and accurate bound targets with per-action visible timings.
const assert = require('node:assert/strict');
const { chromium } = require(process.env.AGENTNET_PLAYWRIGHT);
const { buildSkinBundles, withSkinPage } = require('./rendered_skin_helper.cjs');

const entry = `
import React from 'react';
import { createRoot } from 'react-dom/client';
import { Store } from './src/store';
import { StoreContext } from './src/context';
import { OwnedContext } from './src/owned';
import { InviteSheet } from './src/features/InviteSheet';

const root = document.getElementById('root'), app = document.getElementById('app'), portals = document.getElementById('portals');
const me = { person: '1'.repeat(32), label: 'Owner', address: 'owner/laptop', state: 'self', devices: [{ address: 'owner/laptop', fingerprint: 'fp-me', human: true }] };
const casey = { person: '2'.repeat(32), label: 'Casey', address: 'casey/desktop', state: 'pinned', devices: [{ address: 'casey/desktop', fingerprint: 'fp-casey', human: true }] };
const guest = { person: '3'.repeat(32), label: 'Morgan', address: 'morgan/laptop', state: 'pinned', devices: [{ address: 'morgan/laptop', fingerprint: 'fp-morgan', human: true }] };
const alex = { person: '4'.repeat(32), label: 'Alex', address: 'alex/desktop', state: 'pinned', devices: [{ address: 'alex/desktop', fingerprint: 'fp-alex', human: true }] };
const mainID = 'a'.repeat(64);
const secID = 'b'.repeat(64);
const autoSecID = 'c'.repeat(64);
const singleID = 'd'.repeat(64);
const emptySecID = 'e'.repeat(64);
const groupID = 'f'.repeat(64);
const subTopic = '4'.repeat(32);
const agentID = '7'.repeat(32);
const at = '2026-10-06T12:00:00Z';

const singleDM = {
  id: singleID, kind: 'dm', role: 'member', peer: alex, members: [me, alex], created: '2026-01-05T00:00:00Z',
  main_topic: { id: '', conv: singleID, title: 'Alex kickoff', renamed: false, count: 1, state: 'active' },
  messages: [{ id: '6'.repeat(32), lid: '6'.repeat(32), kind: 'message', body: 'Alex kickoff', at, dir: 'out', from: me.address }],
  agents: [], guests: [], topics: [],
};
const mainDM = {
  id: mainID, kind: 'dm', role: 'member', peer: casey, members: [me, casey], created: '2026-01-01T00:00:00Z',
  main_topic: { id: '', conv: mainID, title: 'Daily ops', auto_title: 'Main kickoff', renamed: true, count: 1, state: 'active' },
  messages: [{ id: '1'.repeat(32), lid: '1'.repeat(32), kind: 'message', body: 'Main kickoff', at, dir: 'out', from: me.address }],
  agents: [], guests: [], topics: [],
};
const secDM = {
  id: secID, kind: 'dm', role: 'member', peer: casey, members: [me, casey], created: '2026-02-01T00:00:00Z',
  main_topic: { id: '', conv: secID, title: 'Q4 billing', auto_title: 'Billing kickoff', renamed: true, count: 1, state: 'active' },
  messages: [
    { id: '2'.repeat(32), lid: '2'.repeat(32), kind: 'message', body: 'Billing kickoff', at, dir: 'out', from: me.address, attachments: [{ index: 0, name: 'invoice.pdf', size: 1200 }] },
    { id: '3'.repeat(32), lid: '3'.repeat(32), kind: 'message', body: 'Subtopic detail', topic: subTopic, at, dir: 'out', from: me.address },
  ],
  agents: [], guests: [],
  topics: [{ id: subTopic, conv: secID, title: 'Audit notes', count: 1, state: 'active' }],
};
const autoSecDM = {
  id: autoSecID, kind: 'dm', role: 'member', peer: casey, members: [me, casey], created: '2026-02-15T00:00:00Z',
  messages: [{ id: '5'.repeat(32), lid: '5'.repeat(32), kind: 'message', body: 'Secondary kickoff', at, dir: 'out', from: me.address }],
  agents: [], guests: [], topics: [],
};
const emptySecDM = {
  id: emptySecID, kind: 'dm', role: 'member', peer: casey, members: [me, casey], created: '2026-03-01T00:00:00Z',
  messages: [], agents: [], guests: [], topics: [],
};
const groupDM = {
  id: groupID, kind: 'group', role: 'member', title: 'Ops group', peer: casey,
  members: [{ ...me, admin: true }, casey], created: '2026-03-10T00:00:00Z',
  main_topic: { id: '', conv: groupID, title: 'Group kickoff', renamed: false, count: 1, state: 'active' },
  messages: [{ id: '8'.repeat(32), lid: '8'.repeat(32), kind: 'message', body: 'Group kickoff', at, dir: 'out', from: me.address, group_ref: { id: '8'.repeat(32), seq: 1 } }],
  agents: [], guests: [], topics: [],
};
const views = {
  [singleID]: singleDM,
  [mainID]: mainDM,
  [secID]: secDM,
  [autoSecID]: autoSecDM,
  [emptySecID]: emptySecDM,
  [groupID]: groupDM,
};
const overview = {
  seq: 1, version: 'fixture', role: 'person', agents: true, groups: true, persons: true,
  me: { address: me.address, agent: true }, person: me, people: [casey, guest, alex],
  dms: [
    { id: singleID, kind: 'dm', role: 'member', peer: alex, created: singleDM.created, count: 1, title: 'Alex kickoff', last: 'Alex kickoff', last_at: at, unread: 0, held: 0, waiting: 0, guests: 0 },
    { id: mainID, kind: 'dm', role: 'member', peer: casey, created: mainDM.created, count: 1, title: 'Main kickoff', last: 'Main kickoff', last_at: at, unread: 0, held: 0, waiting: 0, guests: 0 },
    { id: secID, kind: 'dm', role: 'member', peer: casey, created: secDM.created, count: 2, title: 'Billing kickoff', last: 'Subtopic detail', last_at: at, unread: 0, held: 0, waiting: 0, guests: 0 },
    { id: autoSecID, kind: 'dm', role: 'member', peer: casey, created: autoSecDM.created, count: 1, title: 'Secondary kickoff', last: 'Secondary kickoff', last_at: at, unread: 0, held: 0, waiting: 0, guests: 0 },
    { id: emptySecID, kind: 'dm', role: 'member', peer: casey, created: emptySecDM.created, count: 0, title: '', last: '', last_at: at, unread: 0, held: 0, waiting: 0, guests: 0 },
    { id: groupID, kind: 'group', role: 'member', title: 'Ops group', peer: casey, created: groupDM.created, count: 1, last: 'Group kickoff', last_at: at, unread: 0, held: 0, waiting: 0, guests: 0 },
  ],
  threads: [], needs_you: [], agent_devices: [],
};

const f = window.fixture = { writes: [], views, holdInvite: false, pendingInvites: [] };
const host = {
  platform: 'daemon', workspace: { id: 'mel938', state: 'enrolled' },
  listen() { return () => {}; },
  async api(p, b) {
    if (p.startsWith('/api/overview')) return structuredClone(overview);
    if (p.startsWith('/api/dm/guest/check')) return { ready: true, text: 'Ready' };
    if (p.startsWith('/api/dm/guest/invite') || p.startsWith('/api/dm/agent/invite') || p.startsWith('/api/groups/invite')) {
      f.writes.push({ path: p, body: structuredClone(b) });
      if (f.holdInvite) {
        f.holdInvite = false;
        await new Promise((resolve, reject) => f.pendingInvites.push({ path: p, body: structuredClone(b), resolve, reject }));
      }
      if (p.startsWith('/api/groups/invite')) return { id: '9'.repeat(32), conv: b.conv, status: 'pending' };
      return { pid: '9'.repeat(32), state: p.startsWith('/api/dm/agent/invite') ? 'active' : 'invited' };
    }
    if (p.startsWith('/api/dm?')) {
      const id = new URL(p, 'http://fixture').searchParams.get('id');
      return structuredClone(views[id]);
    }
    if (p === '/api/agents' || p.startsWith('/api/agents?')) {
      const target = new URL(p, 'http://fixture').searchParams.get('host');
      if (!target) return { local: true, agents: [{ enabled: true, record: { id: agentID, label: 'Pi', harness: 'pi', host: me.address } }] };
      return { host: target, agents: [] };
    }
    return {};
  },
};

const store = new Store(host);
f.store = store;
function openFor(id, topic = '') {
  store.setDraft(id, { ...store.draft(id), topic: topic || undefined });
  store.set({ dm: views[id] });
  store.openInvite(id);
}
function App() {
  return <div className="flex flex-wrap gap-2 p-3">
    <button type="button" onClick={() => openFor(singleID)}>Open single root</button>
    <button type="button" onClick={() => openFor(mainID)}>Open renamed main</button>
    <button type="button" onClick={() => openFor(autoSecID)}>Open auto secondary root</button>
    <button type="button" onClick={() => openFor(emptySecID)}>Open empty secondary root</button>
    <button type="button" onClick={() => openFor(secID)}>Open secondary root</button>
    <button type="button" onClick={() => openFor(secID, subTopic)}>Open secondary subtopic</button>
    <button type="button" onClick={() => openFor(groupID)}>Open group chat</button>
    <InviteSheet />
  </div>;
}
await store.start();
createRoot(app).render(
  <OwnedContext.Provider value={{ root, app, portals }}>
    <StoreContext.Provider value={store}><App /></StoreContext.Provider>
  </OwnedContext.Provider>
);
window.ready = true;
`;

async function runScenario({ page, measure }, skinName, width) {
  const dialog = page.getByRole('dialog', { name: 'Bring someone in', exact: true });

  // 1. Single-root unrenamed DM: "Only this topic: Main flow" + "Whole chat".
  await page.getByRole('button', { name: 'Open single root', exact: true }).click();
  await dialog.getByRole('radio', { name: /Only this topic: Main flow/ }).waitFor();
  assert(await dialog.getByRole('radio', { name: /Only this topic: Main flow/ }).isChecked());
  const singleWholeLabel = await dialog.getByRole('radio', { name: /Whole chat/ }).locator('..').innerText();
  assert.match(singleWholeLabel, /They can take part across this chat’s topics\./);
  assert.equal(await dialog.getByRole('radio', { name: /Whole conversation/ }).count(), 0, 'single-root DM keeps Whole chat wording');
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);
  assert.equal(overflow, false, `${skinName} ${width}: horizontal overflow with InviteSheet open`);
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'hidden' });

  // 2. Auto-titled & empty secondary DM roots match PersonTopics / personTopicEntries.
  await page.getByRole('button', { name: 'Open auto secondary root', exact: true }).click();
  await dialog.getByRole('radio', { name: /Only this topic: Secondary kickoff/ }).waitFor();
  assert(await dialog.getByRole('radio', { name: /Only this topic: Secondary kickoff/ }).isChecked());
  const autoWholeLabel = await dialog.getByRole('radio', { name: /Whole conversation/ }).locator('..').innerText();
  assert.match(autoWholeLabel, /Secondary kickoff/);
  assert.match(autoWholeLabel, /not other conversations with Casey/);
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'hidden' });

  await page.getByRole('button', { name: 'Open empty secondary root', exact: true }).click();
  await dialog.getByRole('radio', { name: /Only this topic: Empty topic/ }).waitFor();
  assert(await dialog.getByRole('radio', { name: /Only this topic: Empty topic/ }).isChecked());
  const emptyWholeLabel = await dialog.getByRole('radio', { name: /Whole conversation/ }).locator('..').innerText();
  assert.match(emptyWholeLabel, /Empty topic/);
  assert.match(emptyWholeLabel, /not other conversations with Casey/);
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'hidden' });

  // 3. Renamed Main: timed open, held submit -> immediate progress (<1100ms) -> backend failure review -> retry confirms exact bound target.
  await measure('open_renamed_main', 1100, async () => {
    await page.getByRole('button', { name: 'Open renamed main', exact: true }).click();
    await dialog.getByRole('radio', { name: /Only this topic: Daily ops/ }).waitFor();
  });
  assert(await dialog.getByRole('radio', { name: /Only this topic: Daily ops/ }).isChecked());
  const mainWholeLabel = await dialog.getByRole('radio', { name: /Whole conversation/ }).locator('..').innerText();
  assert.match(mainWholeLabel, /not other conversations with Casey/);
  await dialog.getByText('Morgan', { exact: true }).click();
  await page.evaluate(() => { fixture.holdInvite = true; });
  await measure('submit_local_pending', 1100, async () => {
    await dialog.getByRole('button', { name: 'Invite Morgan as a guest', exact: true }).click();
    await dialog.getByRole('heading', { name: 'Sending invitations', exact: true }).waitFor();
  });
  await page.waitForFunction(() => fixture.pendingInvites.length === 1);
  await page.evaluate(() => { fixture.pendingInvites.shift().reject(Error('Simulated invite failure')); });
  await dialog.getByRole('heading', { name: 'Invitations need review', exact: true }).waitFor();
  await dialog.getByRole('button', { name: 'Retry this invitation', exact: true }).click();
  await dialog.waitFor({ state: 'hidden' });
  const wMain = await page.evaluate(() => fixture.writes.at(-1));
  assert.equal(wMain.path, '/api/dm/guest/invite');
  assert.equal(wMain.body.conv, 'a'.repeat(64));
  assert.equal(wMain.body.topic, '');
  assert.deepEqual(wMain.body.share, ['1'.repeat(32)]);

  // 4. Stale completion isolation: closing a held invite on mainID and opening secID must NOT close secID when mainID finishes.
  await page.getByRole('button', { name: 'Open renamed main', exact: true }).click();
  await dialog.getByRole('radio', { name: /Only this topic: Daily ops/ }).waitFor();
  await dialog.getByText('Morgan', { exact: true }).click();
  await page.evaluate(() => { fixture.holdInvite = true; });
  await dialog.getByRole('button', { name: 'Invite Morgan as a guest', exact: true }).click();
  await dialog.getByRole('heading', { name: 'Sending invitations', exact: true }).waitFor();
  await page.waitForFunction(() => fixture.pendingInvites.length === 1);
  await dialog.getByRole('button', { name: 'Close invitation progress', exact: true }).click();
  await dialog.waitFor({ state: 'hidden' });

  await page.getByRole('button', { name: 'Open secondary root', exact: true }).click();
  await dialog.getByRole('radio', { name: /Only this topic: Q4 billing/ }).waitFor();
  await page.evaluate(() => { fixture.pendingInvites.shift().resolve(); });
  await page.waitForFunction(() => fixture.store.get().invitationSends?.['a'.repeat(64)]?.done === true);
  assert(await dialog.isVisible(), 'completed stale mainID invite must not close newly opened secID dialog');
  assert(await dialog.getByRole('radio', { name: /Only this topic: Q4 billing/ }).isChecked());

  // 5. Secondary DM root with attachment:
  //    - exact title "Q4 billing", distinct "Whole conversation" wording
  //    - NO "Also share" warning/checkbox before candidate AND route exist
  //    - timed picking guest route, toggling file consent ON/OFF, picking agent route, accurate bound submissions
  const wholeLabel = await dialog.getByRole('radio', { name: /Whole conversation/ }).locator('..').innerText();
  assert.match(wholeLabel, /Q4 billing/);
  assert.match(wholeLabel, /not other conversations with Casey/);
  assert.equal(await dialog.getByText(/tick “Also share” above/).count(), 0, 'Also share warning hidden before candidate+route');
  assert.equal(await dialog.getByText(/Also share the 1 file/).count(), 0, 'Also share checkbox hidden before candidate+route');
  await dialog.getByText('Pi', { exact: true }).waitFor();

  await measure('pick_route_guest', 1100, async () => {
    await dialog.getByText('Morgan', { exact: true }).click();
    await dialog.getByText(/tick “Also share” above/).waitFor();
  });
  assert(await dialog.getByRole('button', { name: 'Invite Morgan as a guest', exact: true }).isDisabled());

  await measure('toggle_file_consent_on', 1100, async () => {
    await dialog.getByText(/Also share the 1 file/).click();
    await dialog.getByText(/tick “Also share” above/).waitFor({ state: 'hidden' });
  });
  assert.equal(await dialog.getByRole('button', { name: 'Invite Morgan as a guest', exact: true }).isDisabled(), false);

  await measure('toggle_file_consent_off', 1100, async () => {
    await dialog.getByText(/Also share the 1 file/).click();
    await dialog.getByText(/tick “Also share” above/).waitFor();
  });
  assert(await dialog.getByRole('button', { name: 'Invite Morgan as a guest', exact: true }).isDisabled());

  await measure('pick_route_agent', 1100, async () => {
    await dialog.getByText('Pi', { exact: true }).click();
    await dialog.getByRole('button', { name: 'Bring Pi in now', exact: true }).waitFor();
  });
  await dialog.getByText('Who can give it tasks without asking', { exact: true }).waitFor();
  await dialog.getByText(/While active, it sees new messages in “Q4 billing” and runs only when explicitly asked\. Other topics stay outside this invitation\./).waitFor();
  assert(await dialog.getByRole('button', { name: 'Bring Pi in now', exact: true }).isDisabled(), 'agent route also respects file consent gate');
  await dialog.getByText(/Also share the 1 file/).click();
  await dialog.getByText(/tick “Also share” above/).waitFor({ state: 'hidden' });
  await dialog.getByRole('button', { name: 'Bring Pi in now', exact: true }).click();
  await dialog.waitFor({ state: 'hidden' });
  const wAgent = await page.evaluate(() => fixture.writes.at(-1));
  assert.equal(wAgent.path, '/api/dm/agent/invite');
  assert.equal(wAgent.body.conv, 'b'.repeat(64), 'agent route preserves secondary root bound conv');
  assert.equal(wAgent.body.topic, '', 'agent route topic scope sends empty topic on secondary root');
  assert.equal(wAgent.body.host, 'owner/laptop');
  assert.equal(wAgent.body.agent_id, '7'.repeat(32));
  assert.deepEqual(wAgent.body.share, ['2'.repeat(32)]);
  assert.deepEqual(wAgent.body.tasks_from, ['fp-me']);

  // Submit guest route on secondary DM root too.
  await page.getByRole('button', { name: 'Open secondary root', exact: true }).click();
  await dialog.getByRole('radio', { name: /Only this topic: Q4 billing/ }).waitFor();
  await dialog.getByText('Morgan', { exact: true }).click();
  await dialog.getByText(/Also share the 1 file/).click();
  await dialog.getByRole('button', { name: 'Invite Morgan as a guest', exact: true }).click();
  await dialog.waitFor({ state: 'hidden' });
  const wSecGuest = await page.evaluate(() => fixture.writes.at(-1));
  assert.equal(wSecGuest.path, '/api/dm/guest/invite');
  assert.equal(wSecGuest.body.conv, 'b'.repeat(64), 'secondary root bound conv preserved');
  assert.equal(wSecGuest.body.topic, '', 'selected topic scope sends empty topic on secondary root');
  assert.deepEqual(wSecGuest.body.share, ['2'.repeat(32)]);

  // 6. Named subtopic ("Audit notes") inside secondary DM root + timed scope switching.
  await page.getByRole('button', { name: 'Open secondary subtopic', exact: true }).click();
  await dialog.getByRole('radio', { name: /Only this topic: Audit notes/ }).waitFor();
  assert(await dialog.getByRole('radio', { name: /Only this topic: Audit notes/ }).isChecked());
  const subWholeLabel = await dialog.getByRole('radio', { name: /Whole conversation/ }).locator('..').innerText();
  assert.match(subWholeLabel, /Q4 billing/);
  assert.match(subWholeLabel, /not other conversations with Casey/);
  await dialog.getByText('Morgan', { exact: true }).click();
  assert.equal(await dialog.getByText(/Also share the 1 file/).count(), 0, 'subtopic without attachments has no file consent prompt');
  await dialog.getByRole('button', { name: 'Invite Morgan as a guest', exact: true }).click();
  await dialog.waitFor({ state: 'hidden' });
  const wSub = await page.evaluate(() => fixture.writes.at(-1));
  assert.equal(wSub.path, '/api/dm/guest/invite');
  assert.equal(wSub.body.conv, 'b'.repeat(64));
  assert.equal(wSub.body.topic, '4'.repeat(32), 'named subtopic submits exact bound topic id');
  assert.deepEqual(wSub.body.share, ['3'.repeat(32)]);

  // Reopen named subtopic -> measure scope switches -> switch to Whole conversation -> submit omits topic and carries both messages.
  await page.getByRole('button', { name: 'Open secondary subtopic', exact: true }).click();
  await dialog.getByRole('radio', { name: /Only this topic: Audit notes/ }).waitFor();
  await measure('select_scope_whole_conversation', 1100, async () => {
    await dialog.getByRole('radio', { name: /Whole conversation/ }).locator('..').click();
    await page.waitForFunction(() => {
      const radios = [...document.querySelectorAll('input[name="invite-scope"]')];
      return radios.length === 2 && radios[1].checked;
    });
  });
  await measure('select_scope_topic', 1100, async () => {
    await dialog.getByRole('radio', { name: /Only this topic: Audit notes/ }).locator('..').click();
    await page.waitForFunction(() => {
      const radios = [...document.querySelectorAll('input[name="invite-scope"]')];
      return radios.length === 2 && radios[0].checked;
    });
  });
  await dialog.getByRole('radio', { name: /Whole conversation/ }).locator('..').click();
  await dialog.getByText('Morgan', { exact: true }).click();
  await dialog.getByText(/Also share the 1 file/).waitFor();
  await dialog.getByText(/Also share the 1 file/).click();
  await dialog.getByRole('button', { name: 'Invite Morgan as a guest', exact: true }).click();
  await dialog.waitFor({ state: 'hidden' });
  const wWhole = await page.evaluate(() => fixture.writes.at(-1));
  assert.equal(wWhole.path, '/api/dm/guest/invite');
  assert.equal(wWhole.body.conv, 'b'.repeat(64), 'whole-conversation scope stays bound to secondary root');
  assert.equal('topic' in wWhole.body, false, 'whole-conversation scope omits topic');
  assert.deepEqual(wWhole.body.share, ['2'.repeat(32), '3'.repeat(32)]);

  // 7. Group chat route selection: Whole chat exposes guest vs permanent member route.
  await page.getByRole('button', { name: 'Open group chat', exact: true }).click();
  await dialog.getByRole('radio', { name: /Only this topic: Main flow/ }).waitFor();
  await dialog.getByRole('radio', { name: /Whole chat/ }).locator('..').click();
  await dialog.getByRole('radio', { name: /Invite as a guest/ }).waitFor();
  await dialog.getByText('Morgan', { exact: true }).click();
  await dialog.getByRole('button', { name: 'Invite Morgan as a guest', exact: true }).waitFor();
  await measure('pick_route_group_member', 1100, async () => {
    await dialog.getByRole('radio', { name: /Add as a permanent member/ }).locator('..').click();
    await dialog.getByRole('button', { name: 'Invite Morgan as a member', exact: true }).waitFor();
  });
  await dialog.getByText(/You chose permanent membership\./).waitFor();
  await dialog.getByRole('radio', { name: /Only this topic: Main flow/ }).locator('..').click();
  await dialog.getByRole('button', { name: 'Invite Morgan as a guest', exact: true }).waitFor();
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'hidden' });
}

(async () => {
  const bundles = buildSkinBundles('agentnet-mel938-', entry);
  const browser = await chromium.launch({ headless: true, executablePath: process.env.AGENTNET_CHROMIUM || undefined });
  try {
    const results = [];
    for (const [skinName, bundle] of bundles) {
      for (const vp of [{ width: 1440, height: 960 }, { width: 390, height: 960 }]) {
        results.push(
          await withSkinPage(browser, skinName, bundle, vp, 'MEL-938 fixture', (ctx) =>
            runScenario(ctx, skinName, vp.width),
          ),
        );
      }
    }
    console.log(JSON.stringify({
      ok: true,
      scope: 'MEL-938 InviteSheet single/multi-root DM scope labels, renamed Main, auto/empty/renamed secondary DM roots, named subtopic, guest/agent/group route picking, attachment warning gate & file consent toggle, held submit rollback/retry, stale completion isolation, bound targets (comic/office, 1440/390)',
      results,
    }));
  } finally {
    await browser.close();
  }
})().catch(e => { console.error(e.stack); process.exitCode = 1; });
