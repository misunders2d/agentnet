// Real Store, Timeline, EditBox, MessageFiles and message-change state for MEL-913.
// Covers Comic and Office at desktop (1440x900) and mobile (390x900) without touching
// checked-in generated bundles.
const { openTools } = require('./message_tools.cjs');
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const http = require("node:http");
const { execFileSync } = require("node:child_process");
const { chromium } = require(process.env.AGENTNET_PLAYWRIGHT);

const web = path.resolve(__dirname, "../web");
const webNM = process.env.AGENTNET_WEB_NODE_MODULES || path.join(web, "node_modules");
const officeOverlay = path.resolve(__dirname, "../skins/office/overlay");
const aliases = {
  "optimistic.mjs": "static/optimistic.mjs",
  "pictures.mjs": "static/pictures.mjs",
  "person-topics.mjs": "skins/shared/person-topics.mjs",
  "reaction-preferences.mjs": "skins/shared/reaction-preferences.mjs",
  "collective-mentions.mjs": "skins/shared/collective-mentions.mjs",
  "drive-space.mjs": "skins/shared/drivespace.mjs",
  "drive-setup.mjs": "skins/shared/drivespace-setup.mjs",
};

// Minimal valid 1x1 PNG bytes (blue / red / green) for real image decoding.
const PNG_A = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
const PNG_B = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");

function buildBundle(overlayDir) {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), "agentnet-edit-att-"));
  const entry = `
import React from 'react';
import { createRoot } from 'react-dom/client';
import { Store, useStore } from './src/store';
import { StoreContext } from './src/context';
import { OwnedContext } from './src/owned';
import { Timeline } from './src/features/Conversation.timeline';
import { Toasts } from './src/features/Status';

const root = document.getElementById('root');
const app = document.getElementById('app');
const portals = document.getElementById('portals');
const conv = 'c'.repeat(64);
const pngBytes = Uint8Array.from(atob(${JSON.stringify(PNG_A.toString("base64"))}), c => c.charCodeAt(0));
const pngBytes2 = Uint8Array.from(atob(${JSON.stringify(PNG_B.toString("base64"))}), c => c.charCodeAt(0));
const overview = {
  seq: 1, version: 'fixture', topic_list: true,
  files: { max_file: 100 * 1024 * 1024, max_message: 100 * 1024 * 1024, max_count: 8 },
  me: { address: 'self/laptop', fingerprint: 'self-key' },
  person: { person: 'self', label: 'Me', address: 'self/laptop', devices: [] },
  people: [], dms: [], threads: [], needs_you: [], reminders: [],
};
const m1Id = '1'.repeat(32);
const m2Id = '2'.repeat(32);
const m3Id = '3'.repeat(32);
const m4Id = '4'.repeat(32);
const m5Id = '5'.repeat(32);
const m6Id = '6'.repeat(32);
const m7Id = '7'.repeat(32);
const m8Id = '8'.repeat(32);
const m9Id = '9'.repeat(32);
const m10Id = 'a'.repeat(32);
const rkTieA = '1'.repeat(32) + '/' + '1'.repeat(32);
const rkTieB = 'f'.repeat(32) + '/' + 'f'.repeat(32);
const filePayloads = new Map([
  [m1Id + ':0', pngBytes],
  [m1Id + ':1', new TextEncoder().encode('hello notes')],
  [m2Id + ':0', pngBytes],
  [m3Id + ':0', pngBytes],
  [m3Id + ':1', new TextEncoder().encode('versionA')],
  [m4Id + ':0', pngBytes],
  [m5Id + ':0', pngBytes],
  [m5Id + ':1', new TextEncoder().encode('keep2!!')],
  [m6Id + ':0', pngBytes],
  [m7Id + ':0', pngBytes],
  [m7Id + ':1', new TextEncoder().encode('kept-doc')],
  [m8Id + ':0', pngBytes],
  [m8Id + ':1', new TextEncoder().encode('versionA')],
  [m9Id + ':0', pngBytes],
]);
const stagedStore = new Map();
let stageSeq = 0;

const view = {
  seq: 1, id: conv, kind: 'dm',
  peer: { person: 'peer', address: 'peer/laptop', label: 'Peer' },
  agents: [], guests: [], topics: [],
  messages: [
    {
      id: m1Id, lid: m1Id, dir: 'out', from: 'self/laptop', kind: 'message',
      body: 'Original caption', at: '2026-12-16T10:00:00Z', revision: 0,
      can: ['edit', 'delete', 'react'], reactions: [],
      attachments: [
        { index: 0, name: 'photo1.png', size: pngBytes.length, openable: true },
        { index: 1, name: 'notes.txt', size: 11, openable: true },
      ],
    },
    {
      id: m2Id, lid: m2Id, dir: 'out', from: 'self/laptop', kind: 'message',
      body: '', at: '2026-12-16T10:01:00Z', revision: 0,
      can: ['edit', 'delete', 'react'], reactions: [],
      attachments: [
        { index: 0, name: 'solo.png', size: pngBytes.length, openable: true },
      ],
    },
    {
      id: m3Id, lid: m3Id, dir: 'out', from: 'self/laptop', kind: 'message',
      body: 'Keep same text', at: '2026-12-16T10:02:00Z', revision: 0,
      can: ['edit', 'delete', 'react'], reactions: [],
      attachments: [
        { index: 0, name: 'same.png', size: pngBytes.length, openable: true },
        { index: 1, name: 'doc.txt', size: 8, openable: true },
      ],
    },
    {
      id: m4Id, lid: m4Id, dir: 'out', from: 'self/laptop', kind: 'message',
      body: 'Queued caption', at: '2026-12-16T10:03:00Z', revision: 0,
      queued_send: { state: 'pending', rev: 1 },
      can: ['edit', 'delete'], reactions: [],
      attachments: [
        { index: 0, name: 'same.png', size: pngBytes.length, openable: false },
      ],
    },
    {
      id: m5Id, lid: m5Id, dir: 'out', from: 'self/laptop', kind: 'message',
      body: 'Caption to clear', at: '2026-12-16T10:04:00Z', revision: 0,
      can: ['edit', 'delete', 'react'], reactions: [],
      attachments: [
        { index: 0, name: 'keep1.png', size: pngBytes.length, openable: true },
        { index: 1, name: 'keep2.txt', size: 7, openable: true },
      ],
    },
    {
      id: m6Id, lid: m6Id, dir: 'out', from: 'self/laptop', kind: 'message',
      body: 'Old caption with file', at: '2026-12-16T10:05:00Z', revision: 0,
      can: ['edit', 'delete', 'react'], reactions: [],
      attachments: [
        { index: 0, name: 'orig.png', size: pngBytes.length, openable: true },
      ],
    },
    {
      id: m7Id, lid: m7Id, dir: 'out', from: 'self/laptop', kind: 'message',
      body: 'Watch https://youtu.be/dQw4w9WgXcQ', at: '2026-12-16T10:06:00Z', revision: 0,
      can: ['edit', 'delete', 'react'], reactions: [],
      attachments: [
        { index: 0, name: 'AgentNet YouTube preview dQw4w9WgXcQ.jpg', size: pngBytes.length, openable: true },
        { index: 1, name: 'kept-doc.txt', size: 8, openable: true },
      ],
    },
    {
      id: m8Id, lid: m8Id, dir: 'out', from: 'self/laptop', kind: 'message',
      body: 'Tie original', edited: true, text: 'Same caption', at: '2026-12-16T10:07:00Z', revision: 1, revision_key: rkTieA,
      can: ['edit', 'delete', 'react'], reactions: [],
      attachments: [
        { index: 0, name: 'same.png', size: pngBytes.length, openable: true },
        { index: 1, name: 'doc.txt', size: 8, openable: true },
      ],
    },
    {
      id: m9Id, lid: m9Id, dir: 'out', from: 'self/laptop', kind: 'message',
      body: 'Older host original', edited: true, text: 'Older host rev 1', at: '2026-12-16T10:08:00Z', revision: 1,
      can: ['edit', 'delete', 'react'], reactions: [],
      attachments: [
        { index: 0, name: 'legacy.png', size: pngBytes.length, openable: true },
      ],
    },
    {
      id: m10Id, lid: m10Id, dir: 'out', from: 'self/laptop', kind: 'message',
      body: 'Just sent', at: '2026-12-16T10:09:00Z', revision: 0,
      queued_send: { state: 'pending', rev: 1 },
      can: ['edit', 'delete'], reactions: [],
      attachments: [
        { index: 0, name: 'sent.txt', size: 8, openable: false },
      ],
    },
  ],
};

const f = window.fixture = { writes: [], discarded: [], fileReads: [], listeners: new Set(), ready: false, holdDm: false, dmWaiters: [] };
f.message = (id) => structuredClone(view.messages.find(x => x.id === id));
f.stagedBytes = (id) => Array.from(stagedStore.get(id)?.bytes || []);
f.releaseDm = () => {
  f.holdDm = false;
  const w = f.dmWaiters.splice(0);
  for (const r of w) r();
};
f.pushRemoteEdit = async (mid, { text, attachments, payloads, revision, revision_key }) => {
  const m = view.messages.find(x => x.id === mid);
  if (!m) throw Error('missing ' + mid);
  m.edited = true;
  if (text) m.text = text;
  else delete m.text;
  m.revision = revision ?? ((m.revision || 0) + 1);
  if (revision_key !== undefined) {
    if (revision_key) m.revision_key = revision_key;
    else delete m.revision_key;
  }
  if (attachments) m.attachments = attachments;
  if (payloads) payloads.forEach((b, i) => filePayloads.set(mid + ':' + i, Uint8Array.from(b)));
  view.seq++;
  await store.refreshOpen();
};
f.attempt = async (lid) => {
  const m = view.messages.find(x => x.lid === lid);
  m.queued_send = { state: 'dispatching', rev: m.queued_send.rev + 1 };
  view.seq++;
  await store.refreshOpen();
};
// goesOut: the queued message is sent. Its id becomes the stored one; its lid stays.
f.goesOut = async (lid, id) => {
  const m = view.messages.find(x => x.lid === lid);
  delete m.queued_send;
  m.id = id;
  m.can = ['edit', 'delete', 'react'];
  m.attachments = (m.attachments || []).map(a => ({ ...a, openable: true }));
  view.seq++;
  await store.refreshOpen();
};
const host = {
  platform: 'daemon',
  workspace: { id: 'edit-attachments', state: 'enrolled' },
  listen(fn) { f.listeners.add(fn); return () => f.listeners.delete(fn); },
  async stage(file) {
    const id = 'stg-' + (++stageSeq);
    const bytes = new Uint8Array(await file.arrayBuffer());
    stagedStore.set(id, { name: file.name, size: bytes.length, bytes });
    return id;
  },
  async file(id, index) {
    f.fileReads.push({ id, index });
    const b = filePayloads.get(id + ':' + index) || pngBytes2;
    return { bytes: b };
  },
  async api(p, b) {
    if (p.startsWith('/api/overview')) return structuredClone(overview);
    if (p.startsWith('/api/dm?')) {
      if (f.holdDm) await new Promise((r) => f.dmWaiters.push(r));
      return structuredClone(view);
    }
    if (p === '/api/upload/discard') { f.discarded.push(...(b?.ids || [])); return {}; }
    if (p.startsWith('/api/message/')) return new Promise((resolve, reject) => f.writes.push({ p, b: structuredClone(b), resolve, reject }));
    if (p.startsWith('/api/agents')) return { agents: [] };
    if (p.startsWith('/api/typing')) return { entries: [] };
    return {};
  },
};

const store = new Store(host);
f.store = store;
f.finish = (index, fail = false, note = 'Stored') => {
  const w = f.writes[index];
  if (fail) { w.reject(Error('Invented backend refusal')); return; }
  const m = view.messages.find(x => x.id === w.b.id);
  if (w.p === '/api/message/edit' && m) {
    const blank = !(w.b.text || '').trim();
    if (!Array.isArray(w.b.files) && blank) { w.reject(Error('Write the new text first.')); return; }
    if (Array.isArray(w.b.files) && w.b.files.length === 0 && blank) { w.reject(Error('Add text or at least one file, or delete the message.')); return; }
    const oldAtts = [...(m.attachments || [])];
    const oldData = oldAtts.map((_, i) => filePayloads.get(m.id + ':' + i));
    if (Array.isArray(w.b.files)) {
      const next = [];
      w.b.files.forEach((slot, idx) => {
        if (slot.keep !== undefined) {
          const prev = oldAtts[slot.keep];
          next.push({ ...prev, index: idx });
          filePayloads.set(m.id + ':' + idx, oldData[slot.keep]);
        } else if (slot.file) {
          const st = stagedStore.get(slot.file);
          next.push({ index: idx, name: st.name, size: st.size, openable: !m.queued_send });
          filePayloads.set(m.id + ':' + idx, st.bytes);
        }
      });
      m.attachments = next;
    }
    if (m.queued_send) {
      m.body = w.b.text || '';
      m.queued_send = { ...m.queued_send, rev: m.queued_send.rev + 1 };
    } else {
      if (w.b.base_revision_key !== undefined && w.b.base_revision_key !== (m.revision_key || '')) {
        w.reject(Error('This message was edited elsewhere: review the latest version and edit again.'));
        return;
      }
      m.edited = true;
      // Go client.Controls.Text uses json:"text,omitempty", omitting "text" when empty while body stays original.
      if (w.b.text) m.text = w.b.text;
      else delete m.text;
      m.revision = (m.revision || 0) + 1;
      if (m.revision_key) {
        const nextId = String(m.revision).padStart(32, 'a');
        m.revision_key = nextId + '/' + (Array.isArray(w.b.files) ? nextId : (m.revision_key.split('/')[1] || ''));
      }
    }
  }
  view.seq++;
  w.resolve({ note });
};

function App() {
  const dm = useStore(store, s => s.dm);
  const o = useStore(store, s => s.overview);
  if (!dm) return <p>Opening…</p>;
  const ctx = { conv, dm, thread: null, overview: o, names: {}, canReply: true };
  return <div className="flex h-full flex-col"><Timeline ctx={ctx} messages={dm.messages} selected={null} onSelect={() => {}} empty={null} /><Toasts /></div>;
}

await store.start();
await store.open({ kind: 'dm', id: conv });
createRoot(app).render(<OwnedContext.Provider value={{ root, app, portals }}><StoreContext.Provider value={store}><App /></StoreContext.Provider></OwnedContext.Provider>);
f.ready = true;
`;
  fs.cpSync(path.join(web, "src"), path.join(work, "src"), { recursive: true });
  if (overlayDir) fs.cpSync(overlayDir, path.join(work, "src", "skin"), { recursive: true, filter: (p) => path.basename(p) !== "fonts" });
  for (const [a, b] of Object.entries(aliases)) fs.copyFileSync(path.resolve(web, "../", b), path.join(work, "src", a));
  fs.symlinkSync(webNM, path.join(work, "node_modules"), "dir");
  const js = require(path.join(webNM, "esbuild")).buildSync({
    stdin: { contents: entry, resolveDir: work, loader: "tsx" },
    bundle: true, format: "esm", target: "es2022", jsx: "automatic",
    define: { "process.env.NODE_ENV": '"production"' }, write: false,
  }).outputFiles[0].text;
  execFileSync(process.execPath, [path.join(webNM, "@tailwindcss/cli/dist/index.mjs"), "-i", path.join(work, "src/styles.css"), "-o", path.join(work, "style.css"), "--minify"], { cwd: work, stdio: "pipe" });
  const css = fs.readFileSync(path.join(work, "style.css"));
  fs.rmSync(work, { recursive: true, force: true });
  return { js, css };
}

async function openEditFor(page, mid, mobile) {
  const row = page.locator(`[data-mid="${mid}"]`);
  await row.scrollIntoViewIfNeeded();
  // These steps save faster than their notices leave, and a pile of them can
  // reach the message or its buttons. Windows opens the menu on release at a
  // whole pixel, so a click beside a notice's Dismiss button landed on that button.
  await page.evaluate(() => { const { store } = window.fixture; for (const t of store.state.toasts) store.dismissToast(t.id); });
  await page.locator("[data-status-popup]").first().waitFor({ state: "detached" });
  if (mobile) {
    const bubble = row.locator("[data-message-bubble]");
    await bubble.click({ button: "right" });
    await page.getByRole("menuitem", { name: "Edit" }).click();
  } else {
    await openTools(row);
    await row.getByRole("button", { name: "More actions" }).click();
    await page.getByRole("menuitem", { name: "Edit" }).click();
  }
  await row.locator("[data-edit-attachments]").waitFor({ state: "visible" });
  return row;
}

async function runScenario(browser, skinName, bundle, viewport) {
  const mobile = viewport.width < 640;
  const server = http.createServer((req, res) => {
    const u = new URL(req.url, "http://fixture");
    if (u.pathname === "/entry.mjs") { res.setHeader("Content-Type", "text/javascript"); return res.end(bundle.js); }
    if (u.pathname === "/style.css") { res.setHeader("Content-Type", "text/css"); return res.end(bundle.css); }
    res.setHeader("Content-Type", "text/html");
    res.end('<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><title>MEL-913</title><link rel="icon" href="data:,"><link rel="stylesheet" href="/style.css"><style>body{margin:0}#root,#app{height:100vh}</style><div id="root" class="an-root"><div id="app" class="an-app"></div><div id="portals"></div></div><script type="module" src="/entry.mjs"></script>');
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const url = `http://127.0.0.1:${server.address().port}/`;
  const context = await browser.newContext({ viewport, hasTouch: mobile, isMobile: mobile });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  try {
    await page.goto(url, { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => window.fixture?.ready === true);
    const m1 = "1".repeat(32);
    const m2 = "2".repeat(32);
    const m3 = "3".repeat(32);
    const m4 = "4".repeat(32);
    const m5 = "5".repeat(32);
    const m6 = "6".repeat(32);
    const m7 = "7".repeat(32);
    const m8 = "8".repeat(32);
    const m9 = "9".repeat(32);
    const rkTieB = "f".repeat(32) + "/" + "f".repeat(32);

    // The timeline opens at Latest. Let the first photo take its final
    // size before hovering, or a layout shift can move the row out from
    // under the pointer and dismiss its hover-only menu.
    const first = page.locator(`[data-mid="${m1}"]`);
    await first.scrollIntoViewIfNeeded();
    await first.locator('img[alt="photo1.png"]').evaluate(img => img.decode());

    // 1. Open edit on m1, verify existing attachments & no overflow, remove one and Cancel.
    const row1 = await openEditFor(page, m1, mobile);
    await row1.locator('[data-edit-file="0"]').waitFor({ state: "visible" });
    await row1.locator('[data-edit-file="1"]').waitFor({ state: "visible" });
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);
    assert.equal(overflow, false, `${skinName} ${viewport.width}: horizontal overflow while editing`);
    await row1.locator('[data-edit-remove="0"]').click();
    assert.equal(await row1.locator("[data-edit-file]").count(), 1);
    await row1.getByRole("button", { name: "Cancel" }).click();
    assert.equal(await page.evaluate(() => window.fixture.writes.length), 0, "cancel must send no write");
    assert.ok((await row1.textContent()).includes("notes.txt"), "cancel leaves original intact");

    // 2. File-only edit (text unchanged!): remove photo1.png, replace notes.txt with replaced.png, add 2 files.
    await openEditFor(page, m1, mobile);
    await row1.locator('[data-edit-remove="0"]').click();
    // Exercise the visible buttons. Setting the hidden input directly would
    // still pass if the editor stopped opening the picker.
    const pickerMs = {};
    async function pick(action, button, files) {
      const start = Date.now();
      const [picker] = await Promise.all([
        page.waitForEvent("filechooser", { timeout: 1100 }), button.click(),
      ]);
      pickerMs[action] = Date.now() - start;
      assert.ok(pickerMs[action] < 1100, action + " picker took " + pickerMs[action] + "ms");
      const input = row1.locator(`[data-edit-${action}-input]`);
      assert.ok(await input.evaluate((el, chosen) => el === chosen, picker.element()), action + " picked the wrong input");
      await picker.setFiles(files);
    }
    await pick("replace", row1.locator('[data-edit-replace="0"]'), { name: "replaced.png", mimeType: "image/png", buffer: PNG_B });
    await pick("add", row1.locator("[data-edit-add-files]"), [
      { name: "extra1.txt", mimeType: "text/plain", buffer: Buffer.from("one") },
      { name: "extra2.txt", mimeType: "text/plain", buffer: Buffer.from("two") },
    ]);
    assert.equal(await row1.locator("[data-edit-file]").count(), 3);
    const t0 = Date.now();
    await row1.getByRole("button", { name: "Save" }).click();
    await row1.locator('[data-message-change="pending"]').waitFor({ state: "visible" });
    const feedbackMs = Date.now() - t0;
    assert.ok(feedbackMs < 1100, `${skinName} ${viewport.width}: local feedback ${feedbackMs}ms >= 1100ms`);
    const pendingText = await row1.textContent();
    assert.ok(pendingText.includes("extra1.txt") && pendingText.includes("extra2.txt"), "optimistic pending edit shows added files");
    await page.waitForFunction(() => window.fixture.writes.length === 1);
    const write0 = await page.evaluate(() => window.fixture.writes[0].b);
    assert.equal(write0.text, "Original caption");
    assert.equal(write0.base_rev, 0);
    assert.equal(write0.files.length, 3);
    const partial = "Edited. Not sent to 1 device. Edit from the device that sent the message.";
    await page.evaluate(note => window.fixture.finish(0, false, note), partial);
    await row1.locator("[data-message-change]").waitFor({ state: "detached" });
    assert.ok(await page.getByRole("status").filter({ hasText: partial }).isVisible(), "the editor must show the host's incomplete delivery warning");
    const confirmedText = await row1.textContent();
    assert.ok(confirmedText.includes("extra1.txt") && confirmedText.includes("extra2.txt") && !confirmedText.includes("notes.txt"), "confirmed file-only edit renders updated files");

    // 3. Combined text+file edit fails -> restores original, retains BOTH text & files for Edit again, retry succeeds!
    await openEditFor(page, m1, mobile);
    await row1.getByLabel("New text").fill("Combined draft");
    await row1.locator('[data-edit-remove="2"]').click(); // drop extra2.txt
    await row1.locator("[data-edit-add-input]").setInputFiles({ name: "retry.txt", mimeType: "text/plain", buffer: Buffer.from("retry") });
    await row1.getByRole("button", { name: "Save" }).click();
    await page.waitForFunction(() => window.fixture.writes.length === 2);
    await page.evaluate(() => window.fixture.finish(1, true));
    await row1.locator('[data-message-change="failed"]').waitFor({ state: "visible" });
    const restored = await row1.textContent();
    assert.ok(restored.includes("Original caption") && restored.includes("extra2.txt"), "failed edit restores original text and attachments");
    assert.ok(await page.evaluate(() => window.fixture.discarded.length > 0), "failed edit discards staged upload IDs");

    await row1.getByRole("button", { name: "Edit again" }).click();
    assert.equal(await row1.getByLabel("New text").inputValue(), "Combined draft", "Edit again retains edited text");
    const draftFilesText = await row1.locator("[data-edit-attachments]").textContent();
    assert.ok(draftFilesText.includes("replaced.png") && draftFilesText.includes("extra1.txt") && draftFilesText.includes("retry.txt") && !draftFilesText.includes("extra2.txt"), "Edit again retains edited attachments: " + draftFilesText);
    await row1.getByRole("button", { name: "Save" }).click();
    await page.waitForFunction(() => window.fixture.writes.length === 3);
    await page.evaluate(() => window.fixture.finish(2, false));
    await row1.locator("[data-message-change]").waitFor({ state: "detached" });
    const retried = await row1.textContent();
    assert.ok(retried.includes("Combined draft") && retried.includes("retry.txt") && !retried.includes("extra2.txt"), "retried edit confirms text and attachments");

    // 4. Original textless message (m2): removing only file disables Save; replacing file enables Save with empty text.
    const row2 = await openEditFor(page, m2, mobile);
    await row2.locator('[data-edit-remove="0"]').click();
    assert.equal(await row2.getByRole("button", { name: "Save" }).isDisabled(), true, "empty text + 0 files disables Save");
    await row2.locator("[data-edit-add-input]").setInputFiles({ name: "replacement.png", mimeType: "image/png", buffer: PNG_B });
    assert.equal(await row2.getByRole("button", { name: "Save" }).isDisabled(), false, "textless message with file enables Save");
    await row2.getByRole("button", { name: "Save" }).click();
    await page.waitForFunction(() => window.fixture.writes.length === 4);
    const write3 = await page.evaluate(() => window.fixture.writes[3].b);
    assert.equal(write3.text, "");
    assert.equal(write3.files.length, 1);
    await page.evaluate(() => window.fixture.finish(3, false));
    await row2.locator("[data-message-change]").waitFor({ state: "detached" });

    // 5. Delayed & failed same-name/same-size replacement + concurrent same-text revision:
    //    must NOT falsely show saved, must NOT overwrite newer authoritative state, must keep
    //    the failed File object, and Edit again must rebase onto rev 1 without stale keepIndex.
    assert.equal(PNG_A.length, PNG_B.length, "test invariant: PNG_A and PNG_B share exact size");
    const row3 = await openEditFor(page, m3, mobile);
    await row3.locator('[data-edit-replace="0"]').click();
    await row3.locator("[data-edit-replace-input]").setInputFiles({ name: "same.png", mimeType: "image/png", buffer: PNG_B });
    await row3.getByRole("button", { name: "Save" }).click();
    await row3.locator('[data-message-change="pending"]').waitFor({ state: "visible" });
    await row3.locator("img[data-local-preview]").waitFor({ state: "visible" });
    await page.waitForFunction(() => window.fixture.writes.length === 5);

    // Concurrent same-text revision arrives while our replacement is still in flight!
    await page.evaluate(({ id, pngSize, pngArr }) => window.fixture.pushRemoteEdit(id, {
      text: "Keep same text",
      revision: 1,
      attachments: [
        { index: 0, name: "same.png", size: pngSize, openable: true },
        { index: 1, name: "remote.txt", size: 6, openable: true },
      ],
      payloads: [pngArr, Array.from(new TextEncoder().encode("remote"))],
    }), { id: m3, pngSize: PNG_A.length, pngArr: Array.from(PNG_A) });
    assert.ok((await row3.textContent()).includes("remote.txt"), "newer authoritative rev 1 must win while pending");
    assert.ok(!(await row3.textContent()).includes("doc.txt"), "pending optimistic edit must not overwrite rev 1");

    // Delayed write now fails -> failure notice and failed File draft MUST survive subsequent refresh!
    await page.evaluate(() => window.fixture.finish(4, true));
    await row3.locator('[data-message-change="failed"]').waitFor({ state: "visible" });
    await page.evaluate(() => window.fixture.store.refreshOpen());
    await row3.locator('[data-message-change="failed"]').waitFor({ state: "visible" });
    assert.ok((await row3.textContent()).includes("remote.txt"), "failed edit keeps newer authoritative rev 1 visible");

    // Edit again rebases safely onto rev 1 (no stale rev 0 keepIndex), keeping the actual PNG_B File!
    await row3.getByRole("button", { name: "Edit again" }).click();
    await row3.locator("[data-edit-rebased]").waitFor({ state: "visible" });
    const rebasedList = await row3.locator("[data-edit-attachments]").textContent();
    assert.ok(rebasedList.includes("remote.txt") && rebasedList.includes("same.png") && !rebasedList.includes("doc.txt"),
      "rebased edit shows rev 1 kept files + preserved new File: " + rebasedList);
    assert.equal(await row3.locator('[data-edit-file-kind="new"]').count(), 1, "preserved actual new File object");
    await row3.locator('[data-edit-remove="0"]').click(); // drop rev 1's old same.png, keeping remote.txt + new same.png
    const readsBeforeSameSave = await page.evaluate(() => window.fixture.fileReads.filter(r => r.id === "3".repeat(32)).length);
    await row3.getByRole("button", { name: "Save" }).click();
    await page.waitForFunction(() => window.fixture.writes.length === 6);
    const write5 = await page.evaluate(() => window.fixture.writes[5].b);
    assert.equal(write5.base_rev, 1, "rebased retry must target rev 1, never stale rev 0");
    assert.deepEqual(write5.files[0], { keep: 1 }, "keeps rev 1's remote.txt at index 1");
    assert.ok(typeof write5.files[1].file === "string", "stages preserved PNG_B File");
    const stagedPngB = await page.evaluate((id) => window.fixture.stagedBytes(id), write5.files[1].file);
    assert.deepEqual(stagedPngB, Array.from(PNG_B), "staged bytes must match actual kept PNG_B File");
    await page.evaluate(() => window.fixture.finish(5, false));
    await row3.locator("[data-message-change]").waitFor({ state: "detached" });
    await row3.scrollIntoViewIfNeeded();
    await row3.locator('img[alt="same.png"]').waitFor({ state: "visible" });
    const readsAfterSameSave = await page.evaluate(() => window.fixture.fileReads.filter(r => r.id === "3".repeat(32)).length);
    assert.ok(readsAfterSameSave > readsBeforeSameSave, "rev 2 same-name/same-size picture fetches fresh bytes instead of stale cache");

    // 6. Stale editor base while open before a push: Save disabled, Reload latest refreshes base safely.
    await openEditFor(page, m2, mobile);
    await row2.getByLabel("New text").fill("Draft before push");
    await row2.locator("[data-edit-add-input]").setInputFiles({ name: "picked.txt", mimeType: "text/plain", buffer: Buffer.from("kept-on-reload") });
    await page.evaluate(({ id }) => window.fixture.pushRemoteEdit(id, {
      text: "Pushed from phone",
      revision: 2,
      attachments: [{ index: 0, name: "phone.txt", size: 5, openable: true }],
      payloads: [Array.from(new TextEncoder().encode("phone"))],
    }), { id: m2 });
    await row2.locator("[data-edit-stale-base]").waitFor({ state: "visible" });
    assert.equal(await row2.getByRole("button", { name: "Save" }).isDisabled(), true, "stale base must disable Save");
    await row2.getByLabel("New text").press("Enter");
    assert.equal(await page.evaluate(() => window.fixture.writes.length), 6, "Enter on stale base must send no write");
    await row2.locator("[data-edit-reload-latest]").click();
    await row2.locator("[data-edit-stale-base]").waitFor({ state: "detached" });
    assert.equal(await row2.getByLabel("New text").inputValue(), "Draft before push", "Reload latest preserves typed text");
    const reloadedAtts = await row2.locator("[data-edit-attachments]").textContent();
    assert.ok(reloadedAtts.includes("phone.txt") && reloadedAtts.includes("picked.txt") && !reloadedAtts.includes("replacement.png"),
      "Reload latest uses rev 2 keep items + preserved new File: " + reloadedAtts);
    await row2.getByRole("button", { name: "Save" }).click();
    await page.waitForFunction(() => window.fixture.writes.length === 7);
    const write6 = await page.evaluate(() => window.fixture.writes[6].b);
    assert.equal(write6.base_rev, 2, "reloaded save targets rev 2");
    assert.deepEqual(write6.files[0], { keep: 0 }, "keeps rev 2's phone.txt");
    await page.evaluate(() => window.fixture.finish(6, false));
    await row2.locator("[data-message-change]").waitFor({ state: "detached" });
    const m2After = await row2.textContent();
    assert.ok(m2After.includes("Draft before push") && m2After.includes("phone.txt") && m2After.includes("picked.txt"));

    // 7. Queued send same-text, same-name/same-size replacement + preview continuity across pending -> saved -> confirmed.
    const row4 = await openEditFor(page, m4, mobile);
    await row4.locator('[data-edit-replace="0"]').click();
    await row4.locator("[data-edit-replace-input]").setInputFiles({ name: "same.png", mimeType: "image/png", buffer: PNG_B });
    await row4.getByRole("button", { name: "Save" }).click();
    await row4.locator('[data-message-change="pending"]').waitFor({ state: "visible" });
    await row4.locator("img[data-local-preview]").waitFor({ state: "visible" });
    await page.waitForFunction(() => window.fixture.writes.length === 8);
    // Hold post-ack /api/dm so we can verify preview continuity in the "saved" state too!
    await page.evaluate(() => { window.fixture.holdDm = true; window.fixture.finish(7, false); });
    await row4.locator('[data-message-change="saved"]').waitFor({ state: "visible" });
    await row4.locator("img[data-local-preview]").waitFor({ state: "visible" });
    await page.evaluate(() => window.fixture.releaseDm());
    await row4.locator("[data-message-change]").waitFor({ state: "detached" });

    // 8. Clear caption ONLY while keeping attachments unchanged: sends explicit keep slots,
    //    handles failure + Edit again + confirmed retry with Go-shaped omitted text & nonempty body,
    //    and never resurfaces cleared caption in visible message, reopened EditBox, or after Cancel.
    const row5 = await openEditFor(page, m5, mobile);
    await row5.getByLabel("New text").fill("");
    assert.equal(await row5.getByRole("button", { name: "Save" }).isDisabled(), false, "clearing caption with unchanged attachments enables Save");
    const tClear = Date.now();
    await row5.getByRole("button", { name: "Save" }).click();
    await row5.locator('[data-message-change="pending"]').waitFor({ state: "visible" });
    const clearFeedbackMs = Date.now() - tClear;
    assert.ok(clearFeedbackMs < 1100, `${skinName} ${viewport.width}: caption clear feedback ${clearFeedbackMs}ms >= 1100ms`);
    const pendingClearText = await row5.textContent();
    assert.ok(!pendingClearText.includes("Caption to clear"), "pending caption clear hides caption immediately");
    assert.ok(pendingClearText.includes("keep2.txt"), "pending caption clear preserves attachments");
    await page.waitForFunction(() => window.fixture.writes.length === 9);
    const write8 = await page.evaluate(() => window.fixture.writes[8].b);
    assert.equal(write8.text, "");
    assert.equal(write8.base_rev, 0);
    assert.deepEqual(write8.files, [{ keep: 0 }, { keep: 1 }], "caption-only clear sends explicit keep slots");

    // Fail once -> restores original caption; Edit again keeps empty draft; retry confirms Go-shaped omitted text.
    await page.evaluate(() => window.fixture.finish(8, true));
    await row5.locator('[data-message-change="failed"]').waitFor({ state: "visible" });
    assert.ok((await row5.textContent()).includes("Caption to clear"), "failed caption clear restores original caption");
    await row5.getByRole("button", { name: "Edit again" }).click();
    assert.equal(await row5.getByLabel("New text").inputValue(), "", "Edit again retains cleared empty draft");
    await row5.getByRole("button", { name: "Save" }).click();
    await page.waitForFunction(() => window.fixture.writes.length === 10);
    const write9 = await page.evaluate(() => window.fixture.writes[9].b);
    assert.equal(write9.text, "");
    assert.deepEqual(write9.files, [{ keep: 0 }, { keep: 1 }], "confirmed retry sends explicit keep slots");
    await page.evaluate(() => window.fixture.finish(9, false));
    await row5.locator("[data-message-change]").waitFor({ state: "detached" });
    const m5Wire = await page.evaluate((id) => window.fixture.message(id), m5);
    assert.equal(m5Wire.edited, true);
    assert.equal(Object.hasOwn(m5Wire, "text"), false, "Go-shaped empty edit omits text field");
    assert.equal(m5Wire.body, "Caption to clear", "original body stays nonempty on wire");
    const m5Confirmed = await row5.textContent();
    assert.ok(!m5Confirmed.includes("Caption to clear") && m5Confirmed.includes("keep2.txt") && m5Confirmed.includes("edited"),
      "confirmed caption-cleared message never resurfaces old body: " + m5Confirmed);
    await openEditFor(page, m5, mobile);
    assert.equal(await row5.getByLabel("New text").inputValue(), "", "reopened EditBox never resurfaces cleared caption");
    await row5.getByLabel("New text").fill("Temporary");
    await row5.getByRole("button", { name: "Cancel" }).click();
    assert.equal(await page.evaluate(() => window.fixture.writes.length), 10, "Cancel sends no write");
    assert.ok(!(await row5.textContent()).includes("Caption to clear"), "Cancel leaves cleared caption absent");

    // 9. Remote Go-shaped caption-clear while EditBox is open -> stale-base -> Reload latest adopts ""
    //    without resurfacing old body, then Save empty caption WITH file list change.
    const row6 = await openEditFor(page, m6, mobile);
    await row6.locator("[data-edit-add-input]").setInputFiles({ name: "added.txt", mimeType: "text/plain", buffer: Buffer.from("added") });
    await page.evaluate(({ id, pngSize, pngArr }) => window.fixture.pushRemoteEdit(id, {
      text: "",
      revision: 1,
      attachments: [{ index: 0, name: "remote.png", size: pngSize, openable: true }],
      payloads: [pngArr],
    }), { id: m6, pngSize: PNG_B.length, pngArr: Array.from(PNG_B) });
    await row6.locator("[data-edit-stale-base]").waitFor({ state: "visible" });
    assert.equal(await row6.getByRole("button", { name: "Save" }).isDisabled(), true, "stale base disables Save");
    await row6.locator("[data-edit-reload-latest]").click();
    await row6.locator("[data-edit-stale-base]").waitFor({ state: "detached" });
    assert.equal(await row6.getByLabel("New text").inputValue(), "", "Reload latest adopts remote cleared caption instead of resurfacing old body");
    const m6DraftFiles = await row6.locator("[data-edit-attachments]").textContent();
    assert.ok(m6DraftFiles.includes("remote.png") && m6DraftFiles.includes("added.txt"), "Reload latest keeps rev 1 file + carried new file");
    await row6.getByRole("button", { name: "Save" }).click();
    await page.waitForFunction(() => window.fixture.writes.length === 11);
    const write10 = await page.evaluate(() => window.fixture.writes[10].b);
    assert.equal(write10.text, "");
    assert.equal(write10.base_rev, 1);
    assert.deepEqual(write10.files[0], { keep: 0 });
    assert.ok(typeof write10.files[1].file === "string");
    await page.evaluate(() => window.fixture.finish(10, false));
    await row6.locator("[data-message-change]").waitFor({ state: "detached" });
    const m6Wire = await page.evaluate((id) => window.fixture.message(id), m6);
    assert.equal(Object.hasOwn(m6Wire, "text"), false, "Go-shaped file-change empty edit omits text field");
    assert.equal(m6Wire.body, "Old caption with file");
    const m6Confirmed = await row6.textContent();
    assert.ok(!m6Confirmed.includes("Old caption with file") && m6Confirmed.includes("added.txt") && m6Confirmed.includes("edited"),
      "confirmed empty edit with file change never resurfaces old body: " + m6Confirmed);
    await openEditFor(page, m6, mobile);
    assert.equal(await row6.getByLabel("New text").inputValue(), "", "reopened EditBox after file-change empty edit is empty");
    await row6.getByRole("button", { name: "Cancel" }).click();
    assert.ok(!(await row6.textContent()).includes("Old caption with file"), "Cancel after file-change empty edit never resurfaces old body");

    // 10. Caption-only clear with hidden YouTube preview + normal attachment keeps normal file and drops hidden preview.
    const row7 = await openEditFor(page, m7, mobile);
    assert.equal(await row7.locator("[data-edit-file]").count(), 1, "hidden YouTube preview stays hidden in editor");
    assert.ok((await row7.locator("[data-edit-attachments]").textContent()).includes("kept-doc.txt"));
    await row7.getByLabel("New text").fill("");
    await row7.getByRole("button", { name: "Save" }).click();
    await page.waitForFunction(() => window.fixture.writes.length === 12);
    const write11 = await page.evaluate(() => window.fixture.writes[11].b);
    assert.equal(write11.text, "");
    assert.equal(write11.base_rev, 0);
    assert.deepEqual(write11.files, [{ keep: 1 }], "caption-only clear keeps normal file and drops automatic hidden YouTube preview");
    await page.evaluate(() => window.fixture.finish(11, false));
    await row7.locator("[data-message-change]").waitFor({ state: "detached" });
    const m7Confirmed = await row7.textContent();
    assert.ok(!m7Confirmed.includes("youtu.be") && !m7Confirmed.includes("Watch") && m7Confirmed.includes("kept-doc.txt"),
      "cleared YouTube caption hides URL and keeps normal file: " + m7Confirmed);
    await openEditFor(page, m7, mobile);
    assert.equal(await row7.getByLabel("New text").inputValue(), "", "reopened EditBox on cleared YouTube caption stays empty");
    await row7.getByRole("button", { name: "Cancel" }).click();

    // 11. Same counter (revision: 1), same text, same filename and same size, different bytes & revision_key:
    //     invalidates cached image preview, invalidates open text preview, and marks open EditBox stale
    //     while preserving draft and submitting the updated base_revision_key after Reload latest.
    const row8 = page.locator(`[data-mid="${m8}"]`);
    await row8.scrollIntoViewIfNeeded();
    const img8 = row8.locator('img[alt="same.png"]');
    await img8.waitFor({ state: "visible" });
    await page.waitForFunction((id) => {
      const img = document.querySelector(`[data-mid="${id}"] img[alt="same.png"]`);
      return !!img && img.complete && img.naturalWidth === 1;
    }, m8);
    const sampleImgPixel = async () => page.evaluate((id) => {
      const img = document.querySelector(`[data-mid="${id}"] img[alt="same.png"]`);
      const c = document.createElement("canvas");
      c.width = 1; c.height = 1;
      const g = c.getContext("2d");
      g.drawImage(img, 0, 0);
      return Array.from(g.getImageData(0, 0, 1, 1).data);
    }, m8);
    const pixelBefore = await sampleImgPixel();
    assert.ok(pixelBefore[1] > 200 && pixelBefore[0] < 50, "initial same.png renders PNG_A (green) bytes: " + JSON.stringify(pixelBefore));

    // Open text preview for doc.txt -> shows "versionA".
    await row8.getByRole("button", { name: "Preview doc.txt" }).click();
    await page.getByText("versionA").waitFor({ state: "visible" });

    // Authoritative refresh: EXACT same revision (1), text ("Same caption"), filenames (same.png, doc.txt),
    // and sizes (68, 8) — ONLY revision_key and underlying file bytes change!
    const readsBeforeTie = await page.evaluate((id) => window.fixture.fileReads.filter(r => r.id === id).length, m8);
    await page.evaluate(({ id, pngArr, rk }) => window.fixture.pushRemoteEdit(id, {
      text: "Same caption",
      revision: 1,
      revision_key: rk,
      payloads: [pngArr, Array.from(new TextEncoder().encode("versionB"))],
    }), { id: m8, pngArr: Array.from(PNG_B), rk: rkTieB });

    // Stale open text preview ("versionA") is invalidated/closed; reopening shows fresh "versionB".
    await page.getByText("versionA").waitFor({ state: "detached" });
    await row8.getByRole("button", { name: "Preview doc.txt" }).click();
    await page.getByText("versionB").waitFor({ state: "visible" });
    await page.keyboard.press("Escape");
    await page.getByText("versionB").waitFor({ state: "detached" });

    // Cached image thumbnail refetched fresh PNG_B (red) bytes!
    await page.waitForFunction(({ id, prev }) => {
      const img = document.querySelector(`[data-mid="${id}"] img[alt="same.png"]`);
      if (!img || !img.complete || img.naturalWidth !== 1) return false;
      const c = document.createElement("canvas");
      c.width = 1; c.height = 1;
      const g = c.getContext("2d");
      g.drawImage(img, 0, 0);
      const px = Array.from(g.getImageData(0, 0, 1, 1).data);
      return px[0] > 200 && px[1] < 50 && window.fixture.fileReads.filter(r => r.id === id).length > prev;
    }, { id: m8, prev: readsBeforeTie });
    const pixelAfter = await sampleImgPixel();
    assert.ok(pixelAfter[0] > 200 && pixelAfter[1] < 50, "refreshed same.png renders PNG_B (red) bytes: " + JSON.stringify(pixelAfter));

    // Open EditBox on m8 (rev 1, rkTieB), type draft + add file, then push another same-counter tie rkTieC!
    const rkTieC = "f".repeat(32) + "/" + "e".repeat(32);
    await openEditFor(page, m8, mobile);
    await row8.getByLabel("New text").fill("Draft kept across tie");
    await row8.locator("[data-edit-add-input]").setInputFiles({ name: "draft-extra.txt", mimeType: "text/plain", buffer: Buffer.from("extra") });
    await page.evaluate(({ id, pngArr, rk }) => window.fixture.pushRemoteEdit(id, {
      text: "Same caption",
      revision: 1,
      revision_key: rk,
      payloads: [pngArr, Array.from(new TextEncoder().encode("versionC"))],
    }), { id: m8, pngArr: Array.from(PNG_A), rk: rkTieC });
    await row8.locator("[data-edit-stale-base]").waitFor({ state: "visible" });
    assert.equal(await row8.getByRole("button", { name: "Save" }).isDisabled(), true, "same-counter tie revision_key change disables Save");
    await row8.getByLabel("New text").press("Enter");
    assert.equal(await page.evaluate(() => window.fixture.writes.length), 12, "Enter on stale revision_key sends no write");
    await row8.locator("[data-edit-reload-latest]").click();
    await row8.locator("[data-edit-stale-base]").waitFor({ state: "detached" });
    assert.equal(await row8.getByLabel("New text").inputValue(), "Draft kept across tie", "Reload latest preserves typed draft across same-counter tie");
    assert.ok((await row8.locator("[data-edit-attachments]").textContent()).includes("draft-extra.txt"), "Reload latest preserves added file across same-counter tie");
    await row8.getByRole("button", { name: "Save" }).click();
    await page.waitForFunction(() => window.fixture.writes.length === 13);
    const write12 = await page.evaluate(() => window.fixture.writes[12].b);
    assert.equal(write12.base_rev, 1);
    assert.equal(write12.base_revision_key, rkTieC, "Save after Reload latest submits updated base_revision_key");
    await page.evaluate(() => window.fixture.finish(12, false));
    await row8.locator("[data-message-change]").waitFor({ state: "detached" });

    // 12. Older host compatibility (m9 has revision: 1 without revision_key): omits base_revision_key and saves cleanly.
    const row9 = await openEditFor(page, m9, mobile);
    await row9.getByLabel("New text").fill("Older host rev 2");
    await row9.getByRole("button", { name: "Save" }).click();
    await page.waitForFunction(() => window.fixture.writes.length === 14);
    const write13 = await page.evaluate(() => window.fixture.writes[13].b);
    assert.equal(write13.base_rev, 1);
    assert.equal(Object.hasOwn(write13, "base_revision_key"), false, "older host without revision_key omits base_revision_key");
    await page.evaluate(() => window.fixture.finish(13, false));
    await row9.locator("[data-message-change]").waitFor({ state: "detached" });

    // 13. A message goes out while its editor is open: that is no change, so the
    // draft stays and saves (owner: edit at any stage). A real edit still warns.
    const m10 = "a".repeat(32), m10Stored = "b".repeat(32);
    await openEditFor(page, m10, mobile);
    const row10 = page.locator(`[data-mid="${m10Stored}"]`);
    await page.locator(`[data-mid="${m10}"]`).getByLabel("New text").fill("Fixed while it went out");
    await page.evaluate((id) => window.fixture.attempt(id), m10);
    assert.equal(await page.locator("[data-edit-stale-base]").count(), 0, "an attempt to send is not a change");
    await page.evaluate(([a, b]) => window.fixture.goesOut(a, b), [m10, m10Stored]);
    await row10.getByLabel("New text").waitFor({ state: "visible" });
    assert.equal(await row10.getByLabel("New text").inputValue(), "Fixed while it went out", "the draft survives the send");
    assert.equal(await page.locator("[data-edit-stale-base]").count(), 0, "going out is not a change");
    assert.ok(await row10.getByRole("button", { name: "Save" }).isEnabled(), "Save stays available");
    await row10.getByRole("button", { name: "Save" }).click();
    await page.waitForFunction(() => window.fixture.writes.length === 15);
    const write14 = await page.evaluate(() => window.fixture.writes[14].b);
    assert.equal(write14.id, m10Stored);
    assert.equal(write14.text, "Fixed while it went out");
    assert.equal(write14.base_rev, 0);
    await page.evaluate(() => window.fixture.finish(14, false));
    await row10.locator("[data-message-change]").waitFor({ state: "detached" });
    await openEditFor(page, m10Stored, mobile);
    await row10.getByLabel("New text").fill("Second draft");
    await page.evaluate((id) => window.fixture.pushRemoteEdit(id, { text: "Edited on the phone" }), m10Stored);
    await row10.locator("[data-edit-stale-base]").waitFor({ state: "visible" });

    assert.deepEqual(errors, [], `${skinName} ${viewport.width}: page errors`);
    return { skin: skinName, viewport: `${viewport.width}x${viewport.height}`, pickerMs, feedbackMs, clearFeedbackMs };
  } finally {
    await context.close();
    server.close();
  }
}

(async () => {
  const comic = buildBundle(null);
  const office = buildBundle(officeOverlay);
  const browser = await chromium.launch(process.env.AGENTNET_CHROMIUM ? { executablePath: process.env.AGENTNET_CHROMIUM } : {});
  try {
    const results = [];
    for (const [name, bundle] of [["comic", comic], ["office", office]]) {
      for (const vp of [{ width: 1440, height: 900 }, { width: 390, height: 900 }]) {
        results.push(await runScenario(browser, name, bundle, vp));
      }
    }
    console.log("edit attachments rendered PASS", JSON.stringify(results));
  } finally {
    await browser.close();
  }
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
