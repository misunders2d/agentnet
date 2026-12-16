// Real Store, Timeline, EditBox, MessageFiles and message-change state for MEL-913.
// Covers Comic and Office at desktop (1440x900) and mobile (390x900) without touching
// checked-in generated bundles.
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
const filePayloads = new Map([
  [m1Id + ':0', pngBytes],
  [m1Id + ':1', new TextEncoder().encode('hello notes')],
  [m2Id + ':0', pngBytes],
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
  ],
};

const f = window.fixture = { writes: [], discarded: [], listeners: new Set(), ready: false };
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
    const b = filePayloads.get(id + ':' + index) || pngBytes2;
    return { bytes: b };
  },
  async api(p, b) {
    if (p.startsWith('/api/overview')) return structuredClone(overview);
    if (p.startsWith('/api/dm?')) return structuredClone(view);
    if (p === '/api/upload/discard') { f.discarded.push(...(b?.ids || [])); return {}; }
    if (p.startsWith('/api/message/')) return new Promise((resolve, reject) => f.writes.push({ p, b: structuredClone(b), resolve, reject }));
    if (p.startsWith('/api/agents')) return { agents: [] };
    if (p.startsWith('/api/typing')) return { entries: [] };
    return {};
  },
};

const store = new Store(host);
f.store = store;
f.finish = (index, fail = false) => {
  const w = f.writes[index];
  if (fail) { w.reject(Error('Invented backend refusal')); return; }
  const m = view.messages.find(x => x.id === w.b.id);
  if (w.p === '/api/message/edit' && m) {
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
          next.push({ index: idx, name: st.name, size: st.size, openable: true });
          filePayloads.set(m.id + ':' + idx, st.bytes);
        }
      });
      m.attachments = next;
    }
    m.edited = true;
    m.text = w.b.text || '';
    m.revision = (m.revision || 0) + 1;
  }
  view.seq++;
  w.resolve({ note: 'Stored' });
};

function App() {
  const dm = useStore(store, s => s.dm);
  const o = useStore(store, s => s.overview);
  if (!dm) return <p>Opening…</p>;
  const ctx = { conv, dm, thread: null, overview: o, names: {}, canReply: true };
  return <div className="flex h-full flex-col"><Timeline ctx={ctx} messages={dm.messages} selected={null} onSelect={() => {}} empty={null} /></div>;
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
  if (mobile) {
    const bubble = row.locator("[data-message-bubble]");
    await bubble.click({ button: "right" });
    await page.getByRole("button", { name: "Edit" }).click();
  } else {
    await row.hover();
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
    await row1.locator('[data-edit-replace="0"]').click();
    await row1.locator("[data-edit-replace-input]").setInputFiles({ name: "replaced.png", mimeType: "image/png", buffer: PNG_B });
    await row1.locator("[data-edit-add-input]").setInputFiles([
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
    await page.evaluate(() => window.fixture.finish(0, false));
    await row1.locator("[data-message-change]").waitFor({ state: "detached" });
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

    assert.deepEqual(errors, [], `${skinName} ${viewport.width}: page errors`);
    return { skin: skinName, viewport: `${viewport.width}x${viewport.height}`, feedbackMs };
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
