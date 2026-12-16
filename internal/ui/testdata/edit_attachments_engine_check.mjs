// Focused browser-engine check for MEL-913 (edit sent message attachments):
// wire.mjs ctl4/revision validation, workspaces.mjs cross-workspace guard,
// and live Engine interop with a Go daemon over a real Hub.
import assert from "node:assert/strict";
import * as wire from "../static/wire.mjs";
import { Engine, memoryStore } from "../static/engine.mjs";
import { WorkspaceShell } from "../static/workspaces.mjs";
import { runEditAttachmentsReviewChecks } from "./edit_attachments_review_check.mjs";

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(what, fn, timeout = 20000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    const v = await fn();
    if (v) return v;
    await wait(40);
  }
  throw new Error("timed out waiting for " + what);
}

// 1. wire.mjs strict ctl4 / revision file validation.
{
  assert.equal(wire.capsReads({ caps: [wire.CapControlV2] }, wire.CapControl), true, "ctl4 must imply ctl3");
  assert.equal(wire.capsReads({ caps: [wire.CapControlV2] }, wire.CapControlV2), true, "ctl4 must read ctl4");
  assert.equal(wire.capsReads({ caps: [wire.CapControl] }, wire.CapControlV2), false, "ctl3 must not imply ctl4");
  const sha = "a".repeat(64);
  const parsed = wire.parseControl(wire.SubRevision, JSON.stringify({ rev: 1, text: "", files: [{ name: "a.png", size: 12, sha256: sha }] }));
  assert.equal(parsed.files.length, 1);
  assert.equal(wire.revisionHasFiles(JSON.stringify({ rev: 1, text: "", files: [{ name: "a.png", size: 12, sha256: sha }] })), true);
  assert.equal(wire.revisionHasFiles(JSON.stringify({ rev: 1, text: "plain" })), false);
  assert.throws(() => wire.parseControl(wire.SubRevision, JSON.stringify({ rev: 1, text: "  ", files: [] })), /malformed revision/);
  assert.throws(() => wire.parseControl(wire.SubRevision, JSON.stringify({ rev: 1, text: "x", files: null })), /malformed revision/);
  assert.throws(() => wire.parseControl(wire.SubRevision, JSON.stringify({ rev: 1, text: "x", files: [{ name: "../x.txt", size: 1, sha256: sha }] })), /malformed revision/);
}

// 2. workspaces.mjs: /api/message/edit allows {keep} and same-workspace {file}, rejects foreign workspace {file}.
{
  const ws = new WorkspaceShell({ fetch: async () => { throw Error("unexpected fetch"); } });
  const received = [];
  const fakeEngine = { realm: "test", workspaceName: "Test", api: async (p, b) => { received.push({ p, b }); return { note: "ok" }; }, listen: () => () => {} };
  ws.members.set("w1", { binding: { id: "w1", handle: "h1", state: "enrolled" }, engine: fakeEngine, connected: true });
  ws.members.set("w2", { binding: { id: "w2", handle: "h2", state: "enrolled" }, engine: fakeEngine, connected: true });
  ws.active = "w1";
  const h1 = ws.bind("w1"), h2 = ws.bind("w2");
  const f1 = await h1.stage(new File([new Uint8Array([1, 2, 3])], "ok.txt"));
  const f2 = await h2.stage(new File([new Uint8Array([4, 5, 6])], "foreign.txt"));
  await h1.api("/api/message/edit", { id: "1".repeat(32), dir: "out", text: "ok", files: [{ keep: 0 }, { file: f1 }] });
  assert.equal(received.length, 1);
  await assert.rejects(
    () => h1.api("/api/message/edit", { id: "1".repeat(32), dir: "out", text: "bad", files: [{ file: f2 }] }),
    /another workspace/,
  );
}

// 2b. Isolated engine review checks (races, atomic commitControls, legacy no-files, audience/authority, strict inputs).
await runEditAttachmentsReviewChecks();

if (!process.env.AGENTNET_EDIT_ENGINE_CFG) {
  process.exit(0);
}

// 3. Live interop with Go daemon over real Hub.
const cfg = JSON.parse(process.env.AGENTNET_EDIT_ENGINE_CFG);
const store = memoryStore();
const engine = new Engine({ store, base: cfg.base });
await engine.join(cfg.code, "browser");
await engine.api("/api/person", { label: "Dana" });
engine.start();
await until("browser engine connected", () => engine.connected && engine.members.current);

const dmRes = await until("DM created", async () => {
  try { return await engine.api("/api/dm/new", { address: cfg.alice }); } catch { return null; }
});
const conv = dmRes.id;

const makeStaged = (name, text) => {
  const bytes = new TextEncoder().encode(text);
  return { name, size: bytes.length, arrayBuffer: async () => bytes.buffer.slice(0) };
};

// Send message with 2 files from browser.
const sent = await engine.api("/api/dm/send", {
  conv,
  body: "browser original",
  files: [makeStaged("one.txt", "content-one"), makeStaged("two.txt", "content-two")],
});
const dm0 = await until("browser sees own sent message", async () => {
  const d = await engine.api("/api/dm?id=" + conv);
  return d.messages.find((m) => m.lid === sent.lid && (m.attachments || []).length === 2);
});

// File-only edit (text unchanged): remove one.txt (0), keep two.txt (1), add three.txt and four.txt.
await engine.api("/api/message/edit", {
  conv,
  id: dm0.id,
  dir: "out",
  text: "browser original",
  base_rev: 0,
  files: [{ keep: 1 }, { file: makeStaged("three.txt", "content-three") }, { file: makeStaged("four.txt", "content-four") }],
});

// Stale base_rev=0 must be refused now that rev=1.
await assert.rejects(
  () => engine.api("/api/message/edit", { conv, id: dm0.id, dir: "out", text: "stale", base_rev: 0, files: [{ keep: 0 }] }),
  /edited elsewhere/,
);

// Replace slot 0 (two.txt -> rep.txt) + drop slot 2 (four.txt) + update text.
await engine.api("/api/message/edit", {
  conv,
  id: dm0.id,
  dir: "out",
  text: "browser combined",
  base_rev: 1,
  files: [{ file: makeStaged("rep.txt", "content-rep") }, { keep: 1 }],
});

const dm2 = await engine.api("/api/dm?id=" + conv);
const edited = dm2.messages.find((m) => m.lid === sent.lid);
assert.equal(edited.edited, true);
assert.equal(edited.revision, 2);
assert.equal(edited.text, "browser combined");
assert.deepEqual(edited.attachments.map((a) => a.name), ["rep.txt", "three.txt"]);

// Open kept/new files from browser engine; out-of-range slot 2 fails.
const opened0 = await engine.api("/api/file?id=" + edited.id + "&i=0&dir=out");
assert.equal(new TextDecoder().decode(opened0.bytes), "content-rep");
const opened1 = await engine.api("/api/file?id=" + edited.id + "&i=1&dir=out");
assert.equal(new TextDecoder().decode(opened1.bytes), "content-three");
await assert.rejects(() => engine.api("/api/file?id=" + edited.id + "&i=2&dir=out"), /no such file/);

// Signal Go test that Dana finished her edits and report conv + lid.
process.stdout.write(JSON.stringify({ stage: "dana_edited", conv, lid: sent.lid }) + "\n");

// Wait for Go test to send a textless message and edit its attachment while Dana checks convergence.
const lines = [];
for await (const chunk of process.stdin) {
  lines.push(chunk.toString());
  if (lines.join("").includes("\n")) break;
}
const cmd = JSON.parse(lines.join("").trim());

// Wait for Go Alice's textless edited message (empty text, replaced file).
const aliceEdited = await until("browser sees alice's textless edited message", async () => {
  const d = await engine.api("/api/dm?id=" + conv);
  const m = d.messages.find((x) => x.lid === cmd.alice_lid);
  if (m && m.edited && m.revision === 1 && m.text === "" && (m.attachments || []).length === 1 && m.attachments[0].name === "alice-replaced.txt") return m;
  return null;
});
const openedAlice = await engine.api("/api/file?id=" + aliceEdited.id + "&i=0&dir=in");
assert.equal(new TextDecoder().decode(openedAlice.bytes), "alice-replaced-bytes");
await assert.rejects(() => engine.api("/api/file?id=" + aliceEdited.id + "&i=1&dir=in"), /no such file/);

// Overview preview for textless edited message shows attachment name.
const ov = await engine.api("/api/overview");
const dmOv = ov.dms.find((d) => d.id === conv);
assert.ok(dmOv.last.includes("alice-replaced.txt"), "overview preview for textless edited message: " + dmOv.last);

// Retract Dana's edited message and verify kept revision file is dropped.
await engine.api("/api/message/delete", { conv, id: edited.id, dir: "out" });
const repSha = wire.hex(await wire.sha256(new TextEncoder().encode("content-rep")));
assert.equal(await store.get("files", "kept/" + repSha), undefined, "retraction must drop kept revision file");

engine.stop();
process.stdout.write(JSON.stringify({ stage: "done" }) + "\n");
