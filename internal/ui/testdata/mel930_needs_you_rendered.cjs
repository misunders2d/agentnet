// MEL-930 rendered test: person DM topic with two old needs_human jobs + later
// answered request across both real Comic and Office overlay sources at 1440 &
// 390 px. Verifies consistent Needs you badges on selected chip, TopicNeedsBar
// and All topics drawer; timed opening of All topics & Needs you; local resolve
// while backend held with separate rollback and confirmation; stale topic-switch,
// version-bump and newer-synced-evidence cases; and immediate badge clearing on
// chip + bar + drawer (<1000ms) without rerunning.
const assert = require('node:assert/strict');
const { chromium } = require(process.env.AGENTNET_PLAYWRIGHT);
const { buildSkinBundles, withSkinPage } = require('./rendered_skin_helper.cjs');

const entry = `
import React from 'react';
import { createRoot } from 'react-dom/client';
import { Store, useStore } from './src/store';
import { StoreContext, useApp } from './src/context';
import { OwnedContext } from './src/owned';
import { PersonTopics } from './src/features/PersonTopics';
import { MessageView } from './src/features/Message';

const root = document.getElementById('root'), app = document.getElementById('app'), portals = document.getElementById('portals');
const me = { person: '1'.repeat(32), label: 'Owner', address: 'owner/laptop', state: 'self', devices: [{ address: 'owner/laptop', fingerprint: 'fp-me', human: true }] };
const casey = { person: '2'.repeat(32), label: 'Casey', address: 'casey/desktop', state: 'pinned', devices: [{ address: 'casey/desktop', fingerprint: 'fp-casey', human: true }] };
const mainID = 'a'.repeat(64), topicID = '3'.repeat(32), pid = '5'.repeat(32), agentID = '7'.repeat(32);
const req1 = '00000000000000000000000000000001';
const clar1 = '00000000000000000000000000000002';
const req2 = '00000000000000000000000000000003';
const req3 = '00000000000000000000000000000004';
const ans3 = '00000000000000000000000000000005';
const runReq = '00000000000000000000000000000006';
const at = '2026-10-06T12:00:00Z';

let seq = 1;
const jobState = { [req1]: 'needs_human', [req2]: 'needs_human' };
const jobDetail = {
  [req1]: 'Need bay number before confirming',
  [req2]: 'Approval expired for carrier API',
};
const f = window.fixture = {
  acts: [],
  holdAct: false,
  pendingActs: [],
  holdDM: false,
  pendingDMs: [],
  pushSyncUpdate: null,
};

function buildDM() {
  const open = [req1, req2].filter(id => jobState[id] === 'needs_human');
  const pendingIDs = [runReq, ...open];
  const msgs = [
    { id: runReq, lid: runReq, topic: topicID, dir: 'out', from: me.address, kind: 'question', body: 'Ordinary running check', at, state: 'delivered', pid, target: { address: me.address, agent_id: agentID }, exec: { host: me.address, state: 'running', attempt: 1 }, actions: ['cancel'] },
    { id: req1, lid: req1, topic: topicID, dir: 'out', from: me.address, kind: 'question', body: 'Check dock A schedule', at, state: 'delivered', pid, target: { address: me.address, agent_id: agentID }, exec: { host: me.address, state: jobState[req1], attempt: 1 }, job_detail: jobDetail[req1], actions: jobState[req1] === 'needs_human' ? ['accept', 'resolve'] : [] },
    { id: clar1, lid: clar1, topic: topicID, dir: 'in', from: me.address, kind: 'answer', body: jobDetail[req1], reply_to: req1, status: 'needs_human', at, state: 'stored', pid, agent_id: agentID, verified_agent: true, actions: [] },
    { id: req2, lid: req2, topic: topicID, dir: 'out', from: me.address, kind: 'task', body: 'Export carrier manifest', at, state: 'delivered', pid, target: { address: me.address, agent_id: agentID }, exec: { host: me.address, state: jobState[req2], attempt: 1 }, job_detail: jobDetail[req2], actions: jobState[req2] === 'needs_human' ? ['accept', 'resolve'] : [] },
    { id: req3, lid: req3, topic: topicID, dir: 'out', from: me.address, kind: 'question', body: 'Check weather delay', at, state: 'delivered', pid, target: { address: me.address, agent_id: agentID }, exec: { host: me.address, state: 'answered', attempt: 1 }, actions: [] },
    { id: ans3, lid: ans3, topic: topicID, dir: 'in', from: me.address, kind: 'answer', body: 'No weather delay.', reply_to: req3, status: 'done', at, state: 'stored', pid, agent_id: agentID, verified_agent: true, actions: [] },
  ];
  return {
    id: mainID, seq, kind: 'dm', role: 'member', peer: casey, members: [me, casey], created: '2026-01-01T00:00:00Z',
    agents: [{ pid, agent_id: agentID, state: 'active', host: me, inviter: me, shared: [], host_here: true, member: true }],
    guests: [],
    messages: msgs,
    main_topic: { id: '', conv: mainID, title: 'Main', count: 0, unread: 0, review: 0, state: 'active', last_at: at },
    topics: [{ id: topicID, conv: mainID, title: 'Invoice review', count: msgs.length, unread: 0, review: open.length, running: 1, waiting: true, pending: pendingIDs.length > 0, pending_ids: pendingIDs, state: 'active', last: 'No weather delay.', last_at: at }],
  };
}
function buildOverview() {
  const open = [req1, req2].filter(id => jobState[id] === 'needs_human');
  return {
    seq, version: 'fixture', topic_list: true, role: 'person', agents: true, persons: true,
    me: { address: me.address, agent: true }, person: me, people: [casey],
    dms: [{ id: mainID, kind: 'dm', role: 'member', peer: casey, created: '2026-01-01T00:00:00Z', count: 5, title: 'Main', last: 'No weather delay.', last_at: at, unread: 0, decide: open.length, held: 0, waiting: 0, guests: 0 }],
    threads: [], review: [], held: [],
    needs_you: open.map(id => ({ id, conv: mainID, peer: me.address, kind: id === req1 ? 'question' : 'task', reason: 'agent_needs_human', why: jobDetail[id], excerpt: id === req1 ? 'Check dock A schedule' : 'Export carrier manifest', at, actions: ['accept', 'resolve'] })),
  };
}

let notify;
f.pushSyncUpdate = (id, detail) => {
  jobDetail[id] = detail;
  seq++;
  notify?.({ type: 'change', seq });
};

const host = {
  platform: 'daemon', workspace: { id: 'mel930', state: 'enrolled' },
  listen(fn) { notify = fn; return () => {}; },
  async api(p, b) {
    if (p.startsWith('/api/overview')) return buildOverview();
    if (p.startsWith('/api/dm?')) {
      if (f.holdDM) await new Promise(resolve => f.pendingDMs.push({ resolve }));
      return buildDM();
    }
    if (p === '/api/act') {
      f.acts.push(structuredClone(b));
      if (f.holdAct) {
        f.holdAct = false;
        await new Promise((resolve, reject) => f.pendingActs.push({ id: b.id, resolve, reject }));
      }
      jobState[b.id] = 'resolved';
      seq++;
      notify?.({ type: 'change', seq });
      return { note: 'Closed. No reply was sent.' };
    }
    if (p.startsWith('/api/agents')) return { local: true, agents: [{ enabled: true, record: { id: agentID, label: 'Pi', harness: 'pi', host: me.address } }] };
    return {};
  },
};

const store = new Store(host);
f.store = store;

function App() {
  const s = useApp();
  const dm = useStore(s, st => st.dm);
  const overview = useStore(s, st => st.overview);
  if (!dm) return null;
  const ctx = { conv: dm.id, dm, thread: null, overview, names: { [agentID]: 'Pi' }, canReply: true };
  const msgs = (dm.messages || []).filter(m => m.topic === topicID);
  return <div className="flex flex-col">
    <PersonTopics dm={dm} main={mainID} onMain={() => s.setDraft(mainID, { ...s.draft(mainID), topic: undefined })} />
    <div role="log">{msgs.map(m => <MessageView key={m.id} m={m} ctx={ctx} all={msgs} />)}</div>
  </div>;
}

await store.start();
await store.open({ kind: 'dm', id: mainID });
store.setDraft(mainID, { ...store.draft(mainID), topic: topicID });
createRoot(app).render(
  <OwnedContext.Provider value={{ root, app, portals }}>
    <StoreContext.Provider value={store}><App /></StoreContext.Provider>
  </OwnedContext.Provider>
);
window.ready = true;
`;

async function runScenario({ page, measure }, skinName, width) {
  const chip = page.getByRole('button', { name: /Invoice review, Needs you, open topic, menu/ });
  const waitingChip = page.getByRole('button', { name: /Invoice review, Waiting, open topic, menu/ });
  const allBtn = page.getByRole('navigation', { name: 'Topics', exact: true }).getByRole('button', { name: /^All/ });
  const bar = page.locator('[data-part="topic-needs-bar"]');
  const drawer = page.getByRole('dialog', { name: 'All topics', exact: true });
  const needsSheet = page.getByRole('dialog', { name: 'Needs your attention', exact: true });
  const confirmDlg = page.getByRole('dialog', { name: 'Mark as handled?', exact: true });
  const row1 = page.locator('[data-mid="00000000000000000000000000000001"]');
  const row2 = page.locator('[data-mid="00000000000000000000000000000003"]');

  await chip.waitFor();
  assert.equal(await chip.locator('[title="Needs you"]').count(), 1, `${skinName} ${width}: selected topic chip shows visual Needs you mark`);
  await bar.waitFor();
  assert.match(await bar.innerText(), /2 requests need your attention/);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);
  assert.equal(overflow, false, `${skinName} ${width}: horizontal overflow`);

  // 1. All topics drawer opens under <1100ms and matches chip badge.
  await measure('all_topics_open', 1100, async () => {
    await allBtn.click();
    await drawer.getByText('Needs you', { exact: true }).waitFor();
  });
  await page.keyboard.press('Escape');
  await drawer.waitFor({ state: 'hidden' });

  // 2. Needs-you sheet opens under <1100ms and lists BOTH exact needs_human items with reasons, not running or answered requests.
  await measure('needs_you_open', 1100, async () => {
    await bar.getByRole('button', { name: /Review items \(2\)/ }).click();
    await needsSheet.getByText('Need bay number before confirming').waitFor();
    await needsSheet.getByText('Approval expired for carrier API').waitFor();
  });
  assert.equal(await needsSheet.getByText('Ordinary running check').count(), 0, 'ordinary running item excluded from Needs you sheet');
  assert.equal(await needsSheet.getByText('Check weather delay').count(), 0, 'answered request not listed');
  await page.keyboard.press('Escape');
  await needsSheet.waitFor({ state: 'hidden' });

  // 3. General Pending menu keeps all 3 pending items (including ordinary running request).
  await chip.click();
  await page.getByRole('menuitem', { name: /Show pending requests \(3\)/ }).waitFor();
  await page.keyboard.press('Escape');
  await page.getByRole('menuitem', { name: /Show pending requests \(3\)/ }).waitFor({ state: 'hidden' });

  // 4. Held resolve on req1 -> immediate local update (<1100ms) while backend held -> backend failure rolls back cleanly.
  await page.evaluate(() => { fixture.holdAct = true; });
  await row1.getByRole('button', { name: 'Mark as handled', exact: true }).click();
  await confirmDlg.getByText(/No reply is sent and the request is not run again/).waitFor();
  assert.equal(await confirmDlg.getByText(/Nothing is sent/).count(), 0, 'inaccurate Nothing is sent wording removed');
  const confirmBtn = confirmDlg.getByRole('button', { name: 'Mark as handled', exact: true });
  await measure('resolve_local_before_rollback', 1100, async () => {
    await confirmBtn.click();
    await bar.getByText('Approval expired for carrier API').waitFor();
  });
  await page.waitForFunction(() => fixture.pendingActs.length === 1);
  assert.equal(await row1.getByRole('button', { name: 'Mark as handled', exact: true }).count(), 0, 'row1 resolve button hidden while pending');
  assert.equal(await bar.getByRole('button', { name: 'Review item', exact: true }).count(), 1, 'bar narrows to single remaining item while held');
  assert.equal(await chip.locator('[title="Needs you"]').count(), 1, 'second genuine pending keeps chip badge while held');

  await page.evaluate(() => { fixture.pendingActs.shift().reject(Error('Simulated resolve failure')); });
  await bar.getByText(/2 requests need your attention/).waitFor();
  await row1.getByRole('button', { name: 'Mark as handled', exact: true }).waitFor();
  await page.waitForFunction(() => Object.keys(fixture.store.get().dismissPending).length === 0);
  assert.equal(await chip.locator('[title="Needs you"]').count(), 1, 'badge stays after failed resolve rollback');

  // 5. Held resolve on req1 -> immediate local update (<1100ms) -> backend confirms, leaving req2 + unrelated running item.
  await page.evaluate(() => { fixture.holdAct = true; });
  await row1.getByRole('button', { name: 'Mark as handled', exact: true }).click();
  await measure('resolve_first_local', 1100, async () => {
    await confirmDlg.getByRole('button', { name: 'Mark as handled', exact: true }).click();
    await bar.getByText('Approval expired for carrier API').waitFor();
  });
  await page.waitForFunction(() => fixture.pendingActs.length === 1);
  await bar.getByRole('button', { name: 'Mark as handled', exact: true }).waitFor();
  await bar.getByRole('button', { name: 'Review item', exact: true }).waitFor();
  assert.equal(await chip.locator('[title="Needs you"]').count(), 1, 'second genuine pending keeps chip badge');
  await page.evaluate(() => { fixture.pendingActs.shift().resolve(); });
  await page.waitForFunction(() => Object.keys(fixture.store.get().dismissPending).length === 0);
  await bar.getByText('Approval expired for carrier API').waitFor();
  assert.equal(await chip.locator('[title="Needs you"]').count(), 1, 'second genuine pending persists after req1 confirms');
  const fits = await bar.getByText('Approval expired for carrier API').evaluate(el =>
    el.clientWidth > 0 && el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight + 1 &&
    el.parentElement.scrollWidth <= el.parentElement.clientWidth &&
    document.documentElement.scrollWidth <= document.documentElement.clientWidth);
  assert.ok(fits, `${skinName} ${width}: single decision reason and both actions must fit`);

  // 6. Stale cases:
  // 6a. Pending confirmation must NOT follow a topic switch.
  await bar.getByRole('button', { name: 'Mark as handled', exact: true }).click();
  await confirmDlg.waitFor();
  await page.evaluate(() => { fixture.store.setDraft('a'.repeat(64), { ...fixture.store.draft('a'.repeat(64)), topic: undefined }); });
  await confirmDlg.waitFor({ state: 'hidden' });
  await page.evaluate(() => { fixture.store.setDraft('a'.repeat(64), { ...fixture.store.draft('a'.repeat(64)), topic: '3'.repeat(32) }); });
  await bar.getByText('Approval expired for carrier API').waitFor();

  // 6b. Pending confirmation closes when newer synced evidence updates the item version.
  await bar.getByRole('button', { name: 'Mark as handled', exact: true }).click();
  await confirmDlg.waitFor();
  await page.evaluate(() => { fixture.pushSyncUpdate('00000000000000000000000000000003', 'Approval expired for carrier API (recheck)'); });
  await confirmDlg.waitFor({ state: 'hidden' });
  await bar.getByText('Approval expired for carrier API (recheck)').waitFor();

  // 6c. Stale held resolve is superseded by newer synced evidence and its later rejection keeps newer state.
  await page.evaluate(() => { fixture.holdAct = true; });
  await bar.getByRole('button', { name: 'Mark as handled', exact: true }).click();
  await measure('stale_resolve_local_clear', 1000, async () => {
    await confirmDlg.getByRole('button', { name: 'Mark as handled', exact: true }).click();
    await bar.waitFor({ state: 'hidden' });
  });
  await page.waitForFunction(() => fixture.pendingActs.length === 1);
  assert.equal(await waitingChip.locator('[title="Needs you"]').count(), 0, 'chip cleared locally before newer sync arrives');
  await page.evaluate(() => { fixture.pushSyncUpdate('00000000000000000000000000000003', 'Carrier API approval still required'); });
  await bar.getByText('Carrier API approval still required').waitFor();
  await chip.waitFor();
  assert.equal(await chip.locator('[title="Needs you"]').count(), 1, 'newer synced evidence supersedes stale held resolve');
  await page.evaluate(() => { fixture.pendingActs.shift().reject(Error('Stale resolve rejected')); });
  await page.waitForFunction(() => Object.keys(fixture.store.get().dismissPending).length === 0);
  await bar.getByText('Carrier API approval still required').waitFor();
  assert.equal(await chip.locator('[title="Needs you"]').count(), 1, 'newer synced state remains intact after stale resolve rejects');

  // 7. Final resolve of req2 (last decision) with held backend -> immediate local badge clearing (<1000ms retained) on chip + bar + drawer, then confirmed cleanly without stale DM flash-back.
  await page.evaluate(() => { fixture.holdAct = true; });
  await row2.getByRole('button', { name: 'Mark as handled', exact: true }).click();
  const finalConfirm = confirmDlg.getByRole('button', { name: 'Mark as handled', exact: true });
  await measure('last_resolve_local_clear', 1000, async () => {
    await finalConfirm.click();
    await bar.waitFor({ state: 'hidden' });
    await waitingChip.waitFor();
  });
  await page.waitForFunction(() => fixture.pendingActs.length === 1);
  assert.equal(await waitingChip.locator('[title="Needs you"]').count(), 0, 'chip badge cleared immediately while backend held');

  await measure('all_topics_after_clear', 1100, async () => {
    await allBtn.click();
    await drawer.waitFor();
  });
  assert.equal(await drawer.getByText('Needs you', { exact: true }).count(), 0, 'drawer badge cleared immediately while backend held');
  await page.keyboard.press('Escape');
  await drawer.waitFor({ state: 'hidden' });

  // Hold /api/dm? while releasing /api/act -> stale pre-commit dm snapshot must NOT flash badge back before fresh dm arrives.
  await page.evaluate(() => {
    fixture.holdDM = true;
    fixture.pendingActs.shift().resolve();
  });
  await page.waitForFunction(() => fixture.pendingDMs.length > 0);
  assert.equal(await bar.count(), 0, 'bar stays hidden while fresh DM refresh is in-flight');
  assert.equal(await waitingChip.locator('[title="Needs you"]').count(), 0, 'chip stays cleared while fresh DM refresh is in-flight');
  await page.evaluate(() => {
    fixture.holdDM = false;
    while (fixture.pendingDMs.length) fixture.pendingDMs.shift().resolve();
  });
  await page.waitForFunction(() => Object.keys(fixture.store.get().dismissPending).length === 0);
  assert.equal(await bar.count(), 0, 'bar stays hidden after confirmation');
  assert.equal(await waitingChip.locator('[title="Needs you"]').count(), 0, 'chip stays cleared after confirmation');

  const acts = await page.evaluate(() => fixture.acts);
  assert.equal(acts.length, 4, 'expected 4 resolve attempts (rollback, req1 ok, stale req2, final req2)');
  assert(acts.every(a => a.do === 'resolve'), 'only resolve sent, never rerun: ' + JSON.stringify(acts));
}

(async () => {
  const bundles = buildSkinBundles('agentnet-mel930-', entry);
  const browser = await chromium.launch({ headless: true, executablePath: process.env.AGENTNET_CHROMIUM || undefined });
  try {
    const results = [];
    for (const [skinName, bundle] of bundles) {
      for (const vp of [{ width: 1440, height: 960 }, { width: 390, height: 960 }]) {
        results.push(
          await withSkinPage(browser, skinName, bundle, vp, 'MEL-930 fixture', (ctx) =>
            runScenario(ctx, skinName, vp.width),
          ),
        );
      }
    }
    console.log(JSON.stringify({
      ok: true,
      scope: 'MEL-930 PersonTopics chip/bar/drawer consistency, two requests, held local resolve + rollback/confirm, stale topic/version/sync supersession, immediate badge clearing without rerun (comic/office, 1440/390)',
      results,
    }));
  } finally {
    await browser.close();
  }
})().catch(e => { console.error(e.stack); process.exitCode = 1; });
