// MEL-938 rendered test: renamed Main, secondary DM root title matching
// PersonTopics / personTopicEntries, whole-conversation vs topic scope wording,
// hiding "Also share" warning before candidate AND route exist, and bound target.
const assert = require('node:assert/strict'), fs = require('node:fs'), os = require('node:os'), path = require('node:path'), http = require('node:http');
const { execFileSync } = require('node:child_process'), { chromium } = require(process.env.AGENTNET_PLAYWRIGHT);
const web = path.resolve(__dirname, '../web'), work = fs.mkdtempSync(path.join(os.tmpdir(), 'agentnet-mel938-rendered-'));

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
const mainID = 'a'.repeat(64), secID = 'b'.repeat(64), subTopic = '4'.repeat(32);
const at = '2026-10-06T12:00:00Z';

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
const views = { [mainID]: mainDM, [secID]: secDM };
const overview = {
  seq: 1, version: 'fixture', role: 'person', agents: true, groups: true, persons: true,
  me: { address: me.address }, person: me, people: [casey, guest],
  dms: [
    { id: mainID, kind: 'dm', role: 'member', peer: casey, created: mainDM.created, count: 1, title: 'Main kickoff', last: 'Main kickoff', last_at: at, unread: 0, held: 0, waiting: 0, guests: 0 },
    { id: secID, kind: 'dm', role: 'member', peer: casey, created: secDM.created, count: 2, title: 'Billing kickoff', last: 'Subtopic detail', last_at: at, unread: 0, held: 0, waiting: 0, guests: 0 },
  ],
  threads: [], needs_you: [], agent_devices: [],
};

const f = window.fixture = { writes: [], views };
const host = {
  platform: 'daemon', workspace: { id: 'mel938', state: 'enrolled' },
  listen() { return () => {}; },
  async api(p, b) {
    if (p.startsWith('/api/overview')) return structuredClone(overview);
    if (p.startsWith('/api/dm/guest/check')) return { ready: true, text: 'Ready' };
    if (p.startsWith('/api/dm/guest/invite') || p.startsWith('/api/dm/agent/invite')) {
      f.writes.push({ path: p, body: structuredClone(b) });
      return { pid: '9'.repeat(32), state: 'invited' };
    }
    if (p.startsWith('/api/dm?')) {
      const id = new URL(p, 'http://fixture').searchParams.get('id');
      return structuredClone(views[id]);
    }
    if (p.startsWith('/api/agents')) return { local: true, agents: [] };
    return {};
  },
};

const store = new Store(host);
f.store = store;
function App() {
  return <>
    <button onClick={() => { store.set({ dm: views[mainID] }); store.openInvite(mainID); }}>Open renamed main</button>
    <button onClick={() => { store.set({ dm: views[secID] }); store.openInvite(secID); }}>Open secondary root</button>
    <InviteSheet />
  </>;
}
await store.start();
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
  res.end('<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><title>MEL-938 fixture</title><link rel="stylesheet" href="/style.css"><div id="root" class="an-root"><div id="app" class="an-app"></div><div id="portals"></div></div><script type="module" src="/entry.mjs"></script>');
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
      const dialog = page.getByRole('dialog', { name: 'Bring someone in', exact: true });

      // 1. Renamed Main: radio shows "Only this topic: Daily ops" and submits exact target.
      await page.getByRole('button', { name: 'Open renamed main', exact: true }).click();
      await dialog.getByRole('radio', { name: /Only this topic: Daily ops/ }).waitFor();
      assert(await dialog.getByRole('radio', { name: /Only this topic: Daily ops/ }).isChecked());
      await dialog.getByRole('radio', { name: /Whole conversation/ }).waitFor();
      await dialog.getByText('Morgan', { exact: true }).click();
      await dialog.getByRole('button', { name: 'Invite Morgan as a guest', exact: true }).click();
      await dialog.waitFor({ state: 'hidden' });
      const w0 = await page.evaluate(() => fixture.writes.at(-1));
      assert.equal(w0.body.conv, 'a'.repeat(64));
      assert.equal(w0.body.topic, '');

      // 2. Secondary DM root with attachment:
      //    - exact title "Q4 billing", distinct "Whole conversation" wording
      //    - NO "Also share" warning before candidate AND route exist!
      await page.getByRole('button', { name: 'Open secondary root', exact: true }).click();
      await dialog.getByRole('radio', { name: /Only this topic: Q4 billing/ }).waitFor();
      assert(await dialog.getByRole('radio', { name: /Only this topic: Q4 billing/ }).isChecked());
      const wholeLabel = await dialog.getByRole('radio', { name: /Whole conversation/ }).locator('..').innerText();
      assert.match(wholeLabel, /Q4 billing/);
      assert.match(wholeLabel, /not other conversations with Casey/);
      assert.equal(await dialog.getByText(/tick “Also share” above/).count(), 0, 'Also share warning hidden before candidate+route');
      assert.equal(await dialog.getByText(/Also share the 1 file/).count(), 0, 'Also share checkbox hidden before candidate+route');

      // Select candidate -> now checkbox and warning appear; tick -> submit topic-scoped invite.
      await dialog.getByText('Morgan', { exact: true }).click();
      await dialog.getByText(/tick “Also share” above/).waitFor();
      assert(await dialog.getByRole('button', { name: 'Invite Morgan as a guest', exact: true }).isDisabled());
      await dialog.getByText(/Also share the 1 file/).click();
      await dialog.getByText(/tick “Also share” above/).waitFor({ state: 'hidden' });
      await dialog.getByRole('button', { name: 'Invite Morgan as a guest', exact: true }).click();
      await dialog.waitFor({ state: 'hidden' });
      const w1 = await page.evaluate(() => fixture.writes.at(-1));
      assert.equal(w1.body.conv, 'b'.repeat(64), 'secondary root bound conv preserved');
      assert.equal(w1.body.topic, '', 'selected topic scope sends empty topic on secondary root');
      assert.deepEqual(w1.body.share, ['2'.repeat(32)]);

      // Reopen secondary DM root -> switch to Whole conversation -> submit -> topic omitted, conv still secondary root.
      await page.getByRole('button', { name: 'Open secondary root', exact: true }).click();
      await dialog.getByRole('radio', { name: /Whole conversation/ }).locator('..').click();
      await dialog.getByText('Morgan', { exact: true }).click();
      await dialog.getByText(/Also share the 1 file/).click();
      await dialog.getByRole('button', { name: 'Invite Morgan as a guest', exact: true }).click();
      await dialog.waitFor({ state: 'hidden' });
      const w2 = await page.evaluate(() => fixture.writes.at(-1));
      assert.equal(w2.body.conv, 'b'.repeat(64), 'whole-conversation scope stays bound to secondary root');
      assert.equal('topic' in w2.body, false, 'whole-conversation scope omits topic');
      assert.deepEqual(w2.body.share, ['2'.repeat(32), '3'.repeat(32)]);

      assert.deepEqual(errors, []);
      await page.close();
    }
    console.log(JSON.stringify({ ok: true, scope: 'MEL-938 InviteSheet renamed Main, secondary DM root titles, whole-conversation wording, attachment warning gate, bound targets (1440/390)' }));
  } finally {
    await browser?.close();
    await new Promise(r => server.close(r));
    fs.rmSync(work, { recursive: true, force: true });
  }
})().catch(e => { console.error(e.stack); process.exitCode = 1; });
