// MEL-930 rendered test: person DM topic with two old needs_human jobs + later
// answered request. Verifies consistent Needs you badges on selected chip,
// TopicNeedsBar and All topics drawer; opening exact item and seeing why;
// failure rollback; preserving second pending item; and immediate badge
// clearing on chip + drawer after resolving last decision without rerunning.
const assert = require('node:assert/strict'), fs = require('node:fs'), os = require('node:os'), path = require('node:path'), http = require('node:http');
const { execFileSync } = require('node:child_process'), { chromium } = require(process.env.AGENTNET_PLAYWRIGHT);
const web = path.resolve(__dirname, '../web'), work = fs.mkdtempSync(path.join(os.tmpdir(), 'agentnet-mel930-rendered-'));

const entry = `
import React from 'react';
import { createRoot } from 'react-dom/client';
import { Store } from './src/store';
import { StoreContext } from './src/context';
import { OwnedContext } from './src/owned';
import { PersonTopics } from './src/features/PersonTopics';
import { MessageView } from './src/features/Message';
import { useStore } from './src/store';
import { useApp } from './src/context';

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
const f = window.fixture = { acts: [], failNext: false, holdNext: false, releaseAct: null };

function buildDM() {
  const open = [req1, req2].filter(id => jobState[id] === 'needs_human');
  const pendingIDs = [runReq, ...open];
  const msgs = [
    { id: runReq, lid: runReq, topic: topicID, dir: 'out', from: me.address, kind: 'question', body: 'Ordinary running check', at, state: 'delivered', pid, target: { address: me.address, agent_id: agentID }, exec: { host: me.address, state: 'running', attempt: 1 }, actions: ['cancel'] },
    { id: req1, lid: req1, topic: topicID, dir: 'out', from: me.address, kind: 'question', body: 'Check dock A schedule', at, state: 'delivered', pid, target: { address: me.address, agent_id: agentID }, exec: { host: me.address, state: jobState[req1], attempt: 1 }, job_detail: 'Need bay number before confirming', actions: jobState[req1] === 'needs_human' ? ['accept', 'resolve'] : [] },
    { id: clar1, lid: clar1, topic: topicID, dir: 'in', from: me.address, kind: 'answer', body: 'Need bay number before confirming', reply_to: req1, status: 'needs_human', at, state: 'stored', pid, agent_id: agentID, verified_agent: true, actions: [] },
    { id: req2, lid: req2, topic: topicID, dir: 'out', from: me.address, kind: 'task', body: 'Export carrier manifest', at, state: 'delivered', pid, target: { address: me.address, agent_id: agentID }, exec: { host: me.address, state: jobState[req2], attempt: 1 }, job_detail: 'Approval expired for carrier API', actions: jobState[req2] === 'needs_human' ? ['accept', 'resolve'] : [] },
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
    needs_you: open.map(id => ({ id, conv: mainID, peer: me.address, kind: id === req1 ? 'question' : 'task', reason: 'agent_needs_human', why: id === req1 ? 'Need bay number before confirming' : 'Approval expired for carrier API', excerpt: id === req1 ? 'Check dock A schedule' : 'Export carrier manifest', at, actions: ['accept', 'resolve'] })),
  };
}

let notify;
const host = {
  platform: 'daemon', workspace: { id: 'mel930', state: 'enrolled' },
  listen(fn) { notify = fn; return () => {}; },
  async api(p, b) {
    if (p.startsWith('/api/overview')) return buildOverview();
    if (p.startsWith('/api/dm?')) return buildDM();
    if (p === '/api/act') {
      f.acts.push(structuredClone(b));
      if (f.failNext) { f.failNext = false; throw Error('Simulated resolve failure'); }
      if (f.holdNext) { f.holdNext = false; await new Promise(r => f.releaseAct = r); }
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

const aliases = {
  'optimistic.mjs': 'static/optimistic.mjs',
  'pictures.mjs': 'static/pictures.mjs',
  'person-topics.mjs': 'skins/shared/person-topics.mjs',
  'reaction-preferences.mjs': 'skins/shared/reaction-preferences.mjs',
  'collective-mentions.mjs': 'skins/shared/collective-mentions.mjs',
  'drive-space.mjs': 'skins/shared/drivespace.mjs',
  'drive-setup.mjs': 'skins/shared/drivespace-setup.mjs',
};
fs.cpSync(path.join(web, 'src'), path.join(work, 'src'), { recursive: true });
for (const [a, b] of Object.entries(aliases)) fs.copyFileSync(path.resolve(web, '../', b), path.join(work, 'src', a));
fs.symlinkSync(path.join(web, 'node_modules'), path.join(work, 'node_modules'), 'dir');
const js = require(path.join(web, 'node_modules/esbuild')).buildSync({
  stdin: { contents: entry, resolveDir: work, loader: 'tsx' },
  bundle: true, format: 'esm', target: 'es2022', jsx: 'automatic',
  define: { 'process.env.NODE_ENV': '"production"' }, write: false,
}).outputFiles[0].text;
execFileSync(process.execPath, [path.join(web, 'node_modules/@tailwindcss/cli/dist/index.mjs'), '-i', path.join(work, 'src/styles.css'), '-o', path.join(work, 'style.css'), '--minify'], { cwd: work, stdio: 'pipe' });
const css = fs.readFileSync(path.join(work, 'style.css'));
const server = http.createServer((req, res) => {
  if (req.url === '/entry.mjs') { res.setHeader('Content-Type', 'text/javascript'); return res.end(js); }
  if (req.url === '/style.css') { res.setHeader('Content-Type', 'text/css'); return res.end(css); }
  res.setHeader('Content-Type', 'text/html');
  res.end('<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><title>MEL-930 fixture</title><link rel="stylesheet" href="/style.css"><div id="root" class="an-root"><div id="app" class="an-app"></div><div id="portals"></div></div><script type="module" src="/entry.mjs"></script>');
});

(async () => {
  let browser;
  try {
    await new Promise(r => server.listen(0, '127.0.0.1', r));
    browser = await chromium.launch({ headless: true, executablePath: process.env.AGENTNET_CHROMIUM || undefined });
    for (const width of [1440, 390]) {
      const page = await browser.newPage({ viewport: { width, height: 960 } }), errors = [];
      page.on('pageerror', e => errors.push(String(e)));
      page.setDefaultTimeout(5000);
      await page.goto('http://127.0.0.1:' + server.address().port + '/');
      await page.waitForFunction(() => window.ready);

      const chip = page.getByRole('button', { name: /Invoice review, Needs you, open topic, menu/ });
      await chip.waitFor();
      assert.equal(await chip.locator('[title="Needs you"]').count(), 1, 'selected topic chip shows visual Needs you mark');

      const bar = page.locator('[data-part="topic-needs-bar"]');
      await bar.waitFor();
      assert.match(await bar.innerText(), /2 requests need your attention/);

      // All topics drawer matches chip badge.
      await page.getByRole('navigation', { name: 'Topics', exact: true }).getByRole('button', { name: /^All/ }).click();
      const drawer = page.getByRole('dialog', { name: 'All topics', exact: true });
      await drawer.getByText('Needs you', { exact: true }).waitFor();
      await page.keyboard.press('Escape');
      await drawer.waitFor({ state: 'hidden' });

      // Needs-you sheet lists BOTH exact needs_human items with reasons, not running or answered requests.
      await bar.getByRole('button', { name: /Review items \(2\)/ }).click();
      const needsSheet = page.getByRole('dialog', { name: 'Needs your attention', exact: true });
      await needsSheet.getByText('Need bay number before confirming').waitFor();
      await needsSheet.getByText('Approval expired for carrier API').waitFor();
      assert.equal(await needsSheet.getByText('Ordinary running check').count(), 0, 'ordinary running item excluded from Needs you sheet');
      assert.equal(await needsSheet.getByText('Check weather delay').count(), 0, 'answered request not listed');
      await page.keyboard.press('Escape');
      await needsSheet.waitFor({ state: 'hidden' });

      // General Pending menu keeps all 3 pending items (including ordinary running request).
      await chip.click();
      await page.getByRole('menuitem', { name: /Show pending requests \(3\)/ }).waitFor();
      await page.keyboard.press('Escape');

      // Failing resolve in chat on req1 rolls back cleanly.
      await page.evaluate(() => { fixture.failNext = true; });
      const row1 = page.locator('[data-mid="00000000000000000000000000000001"]');
      await row1.getByRole('button', { name: 'Mark as handled', exact: true }).click();
      const confirmDlg = page.getByRole('dialog', { name: 'Mark as handled?', exact: true });
      await confirmDlg.getByText(/No reply is sent and the request is not run again/).waitFor();
      assert.equal(await confirmDlg.getByText(/Nothing is sent/).count(), 0, 'inaccurate Nothing is sent wording removed');
      await confirmDlg.getByRole('button', { name: 'Mark as handled', exact: true }).click();
      await row1.getByRole('button', { name: 'Mark as handled', exact: true }).waitFor();
      assert.equal(await chip.locator('[title="Needs you"]').count(), 1, 'badge stays after failed resolve');

      // Succeeding resolve on req1 leaves 1 local needs_human + 1 unrelated running item:
      // TopicNeedsBar must show req2's exact reason and specific local actions (NOT running item!).
      await row1.getByRole('button', { name: 'Mark as handled', exact: true }).click();
      await confirmDlg.getByRole('button', { name: 'Mark as handled', exact: true }).click();
      await bar.getByText('Approval expired for carrier API').waitFor();
      await bar.getByRole('button', { name: 'Mark as handled', exact: true }).waitFor();
      await bar.getByRole('button', { name: 'Review item', exact: true }).waitFor();
      assert.equal(await chip.locator('[title="Needs you"]').count(), 1, 'second genuine pending keeps chip badge');

      // Pending confirmation must NOT follow a topic switch.
      await bar.getByRole('button', { name: 'Mark as handled', exact: true }).click();
      await confirmDlg.waitFor();
      await page.evaluate(() => { fixture.store.setDraft('a'.repeat(64), { ...fixture.store.draft('a'.repeat(64)), topic: undefined }); });
      await confirmDlg.waitFor({ state: 'hidden' });
      await page.evaluate(() => { fixture.store.setDraft('a'.repeat(64), { ...fixture.store.draft('a'.repeat(64)), topic: '3'.repeat(32) }); });
      await bar.getByText('Approval expired for carrier API').waitFor();

      // Resolve req2 (last decision) with held backend -> immediate local badge clearing (<1000ms) on chip AND bar AND drawer!
      await page.evaluate(() => { fixture.holdNext = true; });
      const row2 = page.locator('[data-mid="00000000000000000000000000000003"]');
      await row2.getByRole('button', { name: 'Mark as handled', exact: true }).click();
      const confirmBtn = confirmDlg.getByRole('button', { name: 'Mark as handled', exact: true });
      const t0 = Date.now();
      await confirmBtn.click();
      await bar.waitFor({ state: 'hidden' });
      const clearedMs = Date.now() - t0;
      assert(clearedMs < 1000, 'immediate local badge clear took ' + clearedMs + 'ms');
      assert.equal(await page.getByRole('button', { name: /Invoice review, Waiting, open topic, menu/ }).locator('[title="Needs you"]').count(), 0, 'chip badge cleared immediately while backend held');
      await page.getByRole('navigation', { name: 'Topics', exact: true }).getByRole('button', { name: /^All/ }).click();
      await drawer.waitFor();
      assert.equal(await drawer.getByText('Needs you', { exact: true }).count(), 0, 'drawer badge cleared immediately while backend held');
      await page.keyboard.press('Escape');
      await page.evaluate(() => fixture.releaseAct());
      await page.waitForTimeout(50);

      const acts = await page.evaluate(() => fixture.acts);
      assert(acts.every(a => a.do === 'resolve'), 'only resolve sent, never rerun: ' + JSON.stringify(acts));
      assert.deepEqual(errors, []);
      await page.close();
    }
    console.log(JSON.stringify({ ok: true, scope: 'MEL-930 PersonTopics chip/bar/drawer consistency, two requests, failure rollback, immediate badge clearing without rerun (1440/390)' }));
  } finally {
    await browser?.close();
    await new Promise(r => server.close(r));
    fs.rmSync(work, { recursive: true, force: true });
  }
})().catch(e => { console.error(e.stack); process.exitCode = 1; });
