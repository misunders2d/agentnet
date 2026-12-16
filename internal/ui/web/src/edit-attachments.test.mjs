// Focused unit tests for MEL-913 edit confirmation, stale refresh,
// same-name/same-size signature identity, store-scoped retained Files (no
// arbitrary eviction), and cross-workspace staging abort guards.
import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createRequire } from "node:module";
import {
  canRetireMessageChange,
  changeConfirmed,
  messageVersion,
  presentMessage,
  queuedRev,
} from "./message-changes.ts";

const here = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
const esbuild = require(path.resolve(here, "../node_modules/esbuild"));

const uiRoot = path.resolve(here, "../..");
const aliasMap = {
  "optimistic.mjs": path.join(uiRoot, "static/optimistic.mjs"),
  "pictures.mjs": path.join(uiRoot, "static/pictures.mjs"),
  "person-topics.mjs": path.join(uiRoot, "skins/shared/person-topics.mjs"),
  "reaction-preferences.mjs": path.join(uiRoot, "skins/shared/reaction-preferences.mjs"),
  "collective-mentions.mjs": path.join(uiRoot, "skins/shared/collective-mentions.mjs"),
  "drive-space.mjs": path.join(uiRoot, "skins/shared/drivespace.mjs"),
  "drive-setup.mjs": path.join(uiRoot, "skins/shared/drivespace-setup.mjs"),
};
const aliasPlugin = {
  name: "agentnet-alias",
  setup(build) {
    build.onResolve({ filter: /\.mjs$/ }, (args) => {
      const base = path.basename(args.path);
      if (Object.hasOwn(aliasMap, base)) return { path: aliasMap[base] };
    });
  },
};

// Load TS modules via esbuild in-memory (no disk artifacts).
async function loadModule(relPath) {
  const out = await esbuild.build({
    entryPoints: [path.join(here, relPath)],
    bundle: true,
    format: "esm",
    platform: "node",
    target: "node22",
    jsx: "automatic",
    write: false,
    plugins: [aliasPlugin],
  });
  const code = out.outputFiles[0].text;
  return import("data:text/javascript;base64," + Buffer.from(code).toString("base64"));
}

const editAtt = await loadModule("edit-attachments.ts");
const msgModel = await loadModule("features/Message.model.ts");
const approvalsWords = await loadModule("features/Approvals.words.ts");
const roomPanelModel = await loadModule("features/RoomPanel.model.ts");
const reminders = await loadModule("features/Reminders.tsx");
const { withQuoteOf } = await import(pathToFileURL(path.join(here, "reply-quote.mjs")).href);

const conv = "c".repeat(64);
const mid = "1".repeat(32);
const baseMsg = (extra = {}) => ({
  id: mid,
  lid: mid,
  dir: "out",
  from: "me/laptop",
  kind: "message",
  body: "Original caption",
  at: "2026-12-16T10:00:00Z",
  revision: 0,
  can: ["edit", "delete", "react"],
  attachments: [{ index: 0, name: "photo.png", size: 68, openable: true }],
  ...extra,
});

const makeScope = (wsId, address = "me/laptop", fp = "fp-1") => ({
  host: { workspace: { id: wsId } },
  get: () => ({ overview: { me: { address, fingerprint: fp } } }),
});

test("changeConfirmed never confirms pending or failed file edits from a concurrent same-text or same-name/same-size revision", () => {
  const orig = baseMsg();
  const fileB = new File([new Uint8Array(68).fill(2)], "photo.png", { type: "image/png", lastModified: 1700000000000 });
  const submission = {
    baseRev: 0,
    baseVersion: messageVersion(orig),
    filesChanged: true,
    items: [{ key: "ef1", kind: "new", file: fileB, name: "photo.png", size: 68, replaced: true }],
    hiddenKept: [],
  };
  const opt = editAtt.buildOptimisticEditFiles(orig, submission, "Original caption");
  const control = { conv, id: mid, dir: "out", text: "Original caption" };

  // Concurrent revision from another device with same text and different file, OR exact same name/size!
  const concurrentDiff = baseMsg({
    revision: 1,
    edited: true,
    text: "Original caption",
    attachments: [{ index: 0, name: "other.png", size: 99, openable: true }],
  });
  const concurrentSameNameSize = baseMsg({
    revision: 1,
    edited: true,
    text: "Original caption",
    attachments: [{ index: 0, name: "photo.png", size: 68, openable: true }],
  });

  for (const status of ["pending", "failed"]) {
    const p = {
      action: "edit",
      control,
      view: conv,
      original: messageVersion(orig),
      status,
      token: 1,
      baseRev: 0,
      baseQueuedRev: -1,
      hasFileChanges: true,
      edit: submission,
      optimisticFiles: opt,
      ...(status === "failed" ? { error: "stale base_rev" } : {}),
    };
    assert.equal(changeConfirmed(concurrentDiff, p), false, `${status} must not confirm on different files`);
    assert.equal(changeConfirmed(concurrentSameNameSize, p), false, `${status} must not confirm on same-name/same-size`);
    assert.equal(canRetireMessageChange(concurrentSameNameSize, p, 99), false, `${status} must not retire`);
    if (status === "pending") {
      // Pending optimistic edit must NOT overwrite newer authoritative state.
      assert.equal(presentMessage(concurrentDiff, p), concurrentDiff);
      assert.equal(presentMessage(concurrentSameNameSize, p), concurrentSameNameSize);
    } else {
      // Failed edit keeps authoritative message AND preserves failure banner/draft!
      const shown = presentMessage(concurrentSameNameSize, p);
      assert.equal(shown.revision, 1);
      assert.equal(shown._change, p);
    }
  }
});

test("saved file edit confirms only after ack on a post-ack refresh and never lets older success overwrite newer authoritative state", () => {
  const orig = baseMsg();
  const fileB = new File([new Uint8Array(68).fill(2)], "photo.png", { type: "image/png" });
  const submission = {
    baseRev: 0,
    baseVersion: messageVersion(orig),
    filesChanged: true,
    items: [{ key: "ef1", kind: "new", file: fileB, name: "photo.png", size: 68, replaced: true }],
    hiddenKept: [],
  };
  const opt = editAtt.buildOptimisticEditFiles(orig, submission, "Original caption");
  const p = {
    action: "edit",
    control: { conv, id: mid, dir: "out", text: "Original caption" },
    view: conv,
    original: messageVersion(orig),
    status: "saved",
    token: 1,
    baseRev: 0,
    baseQueuedRev: -1,
    ackFetchSeq: 5,
    hasFileChanges: true,
    edit: submission,
    optimisticFiles: opt,
  };

  // Still at original version: not confirmed, stays optimistically projected.
  assert.equal(changeConfirmed(orig, p), false);
  assert.equal(canRetireMessageChange(orig, p, 6), false);
  const stillSaved = presentMessage(orig, p);
  assert.equal(stillSaved._change?.status, "saved");
  assert.equal(stillSaved._files?.[0], fileB);

  // Confirmed rev 1 after ack:
  const rev1 = baseMsg({ revision: 1, edited: true, text: "Original caption" });
  assert.equal(changeConfirmed(rev1, p), true);
  // Stale fetch started before ack (seq <= 5) cannot retire; fresh fetch (seq 6) retires.
  assert.equal(canRetireMessageChange(rev1, p, 5), false);
  assert.equal(canRetireMessageChange(rev1, p, 6), true);

  // Newer authoritative rev 2 (different text & files) wins over older saved success:
  const rev2 = baseMsg({
    revision: 2,
    edited: true,
    text: "Newer from phone",
    attachments: [{ index: 0, name: "phone.pdf", size: 400, openable: true }],
  });
  assert.equal(changeConfirmed(rev2, p), false);
  assert.equal(presentMessage(rev2, p), rev2, "older saved edit never overwrites newer authoritative rev");
  assert.equal(canRetireMessageChange(rev2, p, 5), false, "stale fetch does not retire");
  assert.equal(canRetireMessageChange(rev2, p, 6), true, "fresh post-ack fetch retires saved overlay in favor of rev 2");
});

test("queued_send same-text same-name/same-size edit advances version via queued_send.rev and transitions cleanly to stored", () => {
  const q1 = baseMsg({ queued_send: { state: "pending", rev: 1 } });
  const q2 = baseMsg({ queued_send: { state: "pending", rev: 2 } });
  const stored = baseMsg({ id: "9".repeat(32), lid: mid }); // queued_send absent
  assert.equal(queuedRev(q1), 1);
  assert.equal(queuedRev(q2), 2);
  assert.equal(queuedRev(stored), -1);
  assert.notEqual(messageVersion(q1), messageVersion(q2), "queued_send.rev distinguishes same-name/same-size queued edit");
  assert.notEqual(messageVersion(q1), messageVersion(stored), "queued -> stored changes version");

  const fileB = new File([new Uint8Array(68).fill(3)], "photo.png", { type: "image/png" });
  const sub = {
    baseRev: 0,
    baseVersion: messageVersion(q1),
    filesChanged: true,
    items: [{ key: "ef2", kind: "new", file: fileB, name: "photo.png", size: 68, replaced: true }],
    hiddenKept: [],
  };
  const opt = editAtt.buildOptimisticEditFiles(q1, sub, "Original caption");
  const p = {
    action: "edit",
    control: { conv, id: mid, dir: "out", text: "Original caption" },
    view: conv,
    original: messageVersion(q1),
    status: "saved",
    token: 2,
    baseRev: 0,
    baseQueuedRev: 1,
    ackFetchSeq: 3,
    hasFileChanges: true,
    edit: sub,
    optimisticFiles: opt,
  };
  assert.equal(changeConfirmed(q1, p), false);
  assert.equal(changeConfirmed(q2, p), true);
  assert.equal(canRetireMessageChange(q2, p, 4), true);
  assert.equal(changeConfirmed(stored, p), true);
  assert.equal(canRetireMessageChange(stored, p, 4), true);
});

test("editChangeSignature distinguishes duplicate saves with same-named, same-size, same-timestamp different File objects", () => {
  const ts = 1700000000000;
  const fileA = new File([new Uint8Array(68).fill(1)], "photo.png", { type: "image/png", lastModified: ts });
  const fileB = new File([new Uint8Array(68).fill(2)], "photo.png", { type: "image/png", lastModified: ts });
  const control = { conv, id: mid, dir: "out", text: "Same" };
  const subA = { baseRev: 0, baseVersion: "v0", filesChanged: true, items: [{ key: "1", kind: "new", file: fileA, name: "photo.png", size: 68 }], hiddenKept: [] };
  const subASame = { baseRev: 0, baseVersion: "v0", filesChanged: true, items: [{ key: "2", kind: "new", file: fileA, name: "photo.png", size: 68 }], hiddenKept: [] };
  const subB = { baseRev: 0, baseVersion: "v0", filesChanged: true, items: [{ key: "3", kind: "new", file: fileB, name: "photo.png", size: 68 }], hiddenKept: [] };

  assert.equal(editAtt.editChangeSignature(control, subA), editAtt.editChangeSignature(control, subASame), "exact same File object deduplicates");
  assert.notEqual(editAtt.editChangeSignature(control, subA), editAtt.editChangeSignature(control, subB), "different File with identical name/size/lastModified must not collide");
});

test("retained edit files have no arbitrary 24-draft eviction and stay isolated per store/workspace lifecycle", () => {
  const storeA = makeScope("ws-a", "me/laptop", "fp-a");
  const storeB = makeScope("ws-b", "me/laptop", "fp-b");

  // Retain 40 distinct drafts (> old MAX_RETAINED_DRAFTS=24): none may be evicted.
  for (let i = 0; i < 40; i++) {
    const f = new File([new Uint8Array([i + 1])], `file-${i}.txt`, { type: "text/plain" });
    editAtt.setRetainedEditFiles(storeA, `draft-${i}`, [{ key: `k${i}`, kind: "new", file: f, name: f.name, size: f.size }]);
  }
  for (let i = 0; i < 40; i++) {
    const got = editAtt.getRetainedEditFiles(storeA, `draft-${i}`);
    assert.ok(got && got.length === 1 && got[0].name === `file-${i}.txt`, `draft-${i} must not be evicted`);
  }

  // Store B is completely isolated from Store A even with identical key.
  assert.equal(editAtt.getRetainedEditFiles(storeB, "draft-0"), undefined);
  const fb = new File([new Uint8Array([9])], "b.txt", { type: "text/plain" });
  editAtt.setRetainedEditFiles(storeB, "draft-0", [{ key: "kb", kind: "new", file: fb, name: "b.txt", size: 1 }]);

  // captureRetainedEditFiles only clears the exact captured entry, never a newer edit.
  const confirmOld = editAtt.captureRetainedEditFiles(storeA, "draft-0");
  const newerFile = new File([new Uint8Array([77])], "newer.txt", { type: "text/plain" });
  editAtt.setRetainedEditFiles(storeA, "draft-0", [{ key: "knew", kind: "new", file: newerFile, name: "newer.txt", size: 1 }]);
  confirmOld();
  assert.equal(editAtt.getRetainedEditFiles(storeA, "draft-0")?.[0].name, "newer.txt", "older confirm must not erase newer draft");
  const confirmNew = editAtt.captureRetainedEditFiles(storeA, "draft-0");
  confirmNew();
  assert.equal(editAtt.getRetainedEditFiles(storeA, "draft-0"), undefined);

  // Clearing Store A on Store.stop() leaves Store B untouched.
  editAtt.clearRetainedEditFiles(storeA);
  assert.equal(editAtt.getRetainedEditFiles(storeA, "draft-1"), undefined);
  assert.equal(editAtt.getRetainedEditFiles(storeB, "draft-0")?.[0].name, "b.txt");
  editAtt.clearRetainedEditFiles(storeB);
});

test("sendEditWithAttachments aborts when originating store stops mid-staging and discards staged uploads on originating calls", async () => {
  let alive = true;
  const staged = [];
  const discarded = [];
  let editCalled = 0;
  const host = {
    async stage(file) {
      const id = "stg-" + (staged.length + 1);
      staged.push(file.name);
      if (staged.length === 1) alive = false; // workspace switched right after file 1 staged
      return id;
    },
  };
  const calls = {
    async edit() { editCalled++; return { note: "ok" }; },
    async discard(ids) { discarded.push(...ids); },
  };
  const f1 = new File([new Uint8Array([1])], "one.txt");
  const f2 = new File([new Uint8Array([2])], "two.txt");
  const sub = {
    baseRev: 0,
    filesChanged: true,
    items: [
      { key: "1", kind: "new", file: f1, name: "one.txt", size: 1 },
      { key: "2", kind: "new", file: f2, name: "two.txt", size: 1 },
    ],
    hiddenKept: [],
  };

  await assert.rejects(
    editAtt.sendEditWithAttachments(host, calls, { conv, id: mid, dir: "out", text: "Hi" }, sub, () => alive),
    /stale or disconnected workspace/,
  );
  assert.deepEqual(staged, ["one.txt"], "must stop staging subsequent files once store stops");
  assert.equal(editCalled, 0, "must never call edit after store stops");
  assert.deepEqual(discarded, ["stg-1"], "must discard already-staged IDs on originating workspace calls");
});

test("Go-shaped empty edit (edited:true, text omitted, original body nonempty) never resurfaces original caption", () => {
  const cleared = baseMsg({ edited: true, revision: 1 });
  delete cleared.text;
  assert.equal(Object.hasOwn(cleared, "text"), false);
  assert.equal(cleared.body, "Original caption");

  assert.equal(msgModel.shownText(cleared), "");
  assert.equal(approvalsWords.requestText(cleared), "");
  assert.equal(roomPanelModel.lineOf(cleared), "📎 photo.png");
  const clearedIn = { ...cleared, dir: "in" };
  assert.equal(reminders.latestReceived([clearedIn])?.text, "");

  // Unedited message still displays body; deleted message displays "".
  const unedited = baseMsg();
  assert.equal(msgModel.shownText(unedited), "Original caption");
  assert.equal(approvalsWords.requestText(unedited), "Original caption");
  assert.equal(roomPanelModel.lineOf(unedited), "Original caption");
  assert.equal(reminders.latestReceived([{ ...unedited, dir: "in" }])?.text, "Original caption");

  const deleted = baseMsg({ edited: true, deleted: true, revision: 2 });
  assert.equal(msgModel.shownText(deleted), "");
  assert.equal(approvalsWords.requestText(deleted), "");
});

test("sendEditWithAttachments sends explicit keep slots when clearing caption with unchanged files and preserves hidden/quote rules", async () => {
  const sent = [];
  const host = { async stage() { throw Error("should not stage kept files"); } };
  const calls = {
    async edit(payload) { sent.push(payload); return { note: "Stored" }; },
    async discard() {},
  };

  // 1. Caption cleared to "" while keeping two existing files unchanged (filesChanged: false).
  const keepSub = {
    baseRev: 0,
    baseVersion: "v0",
    baseText: "Original caption",
    filesChanged: false,
    items: [
      { key: "k0", kind: "keep", keepIndex: 0, name: "a.png", size: 68, openable: true },
      { key: "k1", kind: "keep", keepIndex: 1, name: "b.txt", size: 12, openable: true },
    ],
    hiddenKept: [],
  };
  assert.equal(editAtt.needsExplicitEditFiles("", keepSub), true);
  assert.equal(editAtt.needsExplicitEditFiles("  \u200b\u2800 ", keepSub), true);
  assert.equal(editAtt.needsExplicitEditFiles("Non-empty", keepSub), false);
  await editAtt.sendEditWithAttachments(host, calls, { conv, id: mid, dir: "out", text: "" }, keepSub, () => true);
  assert.deepEqual(sent[0].files, [{ keep: 0 }, { keep: 1 }]);
  assert.equal(sent[0].base_rev, 0);

  // 2. Non-empty text edit with unchanged files omits files.
  await editAtt.sendEditWithAttachments(host, calls, { conv, id: mid, dir: "out", text: "Updated" }, keepSub, () => true);
  assert.equal(Object.hasOwn(sent[1], "files"), false);

  // 3. Clearing caption with hidden YouTube preview + normal kept file drops hidden preview and keeps normal file.
  const ytMsg = baseMsg({
    body: "Watch https://youtu.be/dQw4w9WgXcQ",
    attachments: [
      { index: 0, name: "AgentNet YouTube preview dQw4w9WgXcQ.jpg", size: 200, openable: true },
      { index: 1, name: "photo.png", size: 68, openable: true },
    ],
  });
  const initYt = editAtt.initialEditAttachments(ytMsg);
  assert.equal(initYt.hiddenKept.length, 1);
  assert.equal(initYt.items.length, 1);
  assert.equal(initYt.items[0].keepIndex, 1);
  const ytSub = {
    baseRev: 0,
    baseVersion: messageVersion(ytMsg),
    baseText: ytMsg.body,
    filesChanged: false,
    items: initYt.items,
    hiddenKept: initYt.hiddenKept,
  };
  await editAtt.sendEditWithAttachments(host, calls, { conv, id: mid, dir: "out", text: "" }, ytSub, () => true);
  assert.deepEqual(sent[2].files, [{ keep: 1 }], "drops hidden YouTube preview when caption cleared");
  const optYt = editAtt.buildOptimisticEditFiles(ytMsg, ytSub, "");
  assert.deepEqual(optYt.expectedFiles, [{ name: "photo.png", size: 68 }]);
  assert.deepEqual(optYt.sourceIndex, [1]);

  // 4. Quote-reply whose typed caption is cleared still carries the non-blank quote marker, so files stays omitted.
  const quoted = "> quoted line\n> [](agentnet:quote/v1/" + "a".repeat(32) + "/0/11)\n\nOriginal caption";
  const quoteOnly = withQuoteOf(quoted, "");
  assert.equal(editAtt.needsExplicitEditFiles(quoteOnly, keepSub), false);
  await editAtt.sendEditWithAttachments(host, calls, { conv, id: mid, dir: "out", text: quoteOnly }, keepSub, () => true);
  assert.equal(sent[3].text, quoteOnly);
  assert.equal(Object.hasOwn(sent[3], "files"), false);
});

test("changeConfirmed and presentMessage handle Go-shaped omitted-text empty edit with or without file list change", () => {
  const orig = baseMsg();
  const init = editAtt.initialEditAttachments(orig);
  const sub = {
    baseRev: 0,
    baseVersion: messageVersion(orig),
    baseText: "Original caption",
    filesChanged: false,
    items: init.items,
    hiddenKept: init.hiddenKept,
  };
  const opt = editAtt.buildOptimisticEditFiles(orig, sub, "");
  const p = {
    action: "edit",
    control: { conv, id: mid, dir: "out", text: "" },
    view: conv,
    original: messageVersion(orig),
    status: "saved",
    token: 1,
    baseRev: 0,
    baseQueuedRev: -1,
    ackFetchSeq: 2,
    hasFileChanges: true,
    edit: sub,
    optimisticFiles: opt,
  };

  // Pending/saved optimistic projection immediately clears shownText without resurfacing body.
  const pendingShown = presentMessage(orig, p);
  assert.equal(msgModel.shownText(pendingShown), "");

  // Go-shaped confirmed response: edited:true, text omitted, body still nonempty, unchanged files.
  const confirmed = baseMsg({ edited: true, revision: 1 });
  delete confirmed.text;
  assert.equal(changeConfirmed(confirmed, p), true);
  assert.equal(canRetireMessageChange(confirmed, p, 3), true);
  assert.equal(presentMessage(confirmed, p), confirmed);
  assert.equal(msgModel.shownText(confirmed), "");
});

test("revision_key distinguishes same-counter same-text same-name/size ties and sendEditWithAttachments submits base_revision_key only when present", async () => {
  const keyA = "1".repeat(32) + "/" + "1".repeat(32);
  const keyB = "f".repeat(32) + "/" + "f".repeat(32);
  const keyTextOnly = "9".repeat(32) + "/";
  const keyTextWithFile = "9".repeat(32) + "/" + "2".repeat(32);

  // Same revision, text, filename, size: only revision_key differs.
  const mA = baseMsg({ edited: true, revision: 1, text: "Same", revision_key: keyA });
  const mB = baseMsg({ edited: true, revision: 1, text: "Same", revision_key: keyB });
  assert.notEqual(messageVersion(mA), messageVersion(mB), "different revision_key must change messageVersion");

  // Older text-only winner unchanged, file tie suffix updated:
  const mT1 = baseMsg({ edited: true, revision: 2, text: "Text winner", revision_key: keyTextOnly });
  const mT2 = baseMsg({ edited: true, revision: 2, text: "Text winner", revision_key: keyTextWithFile });
  assert.notEqual(messageVersion(mT1), messageVersion(mT2), "file-tie suffix update must change messageVersion");

  // Pending edit based on keyA must not mask authoritative tie winner keyB.
  const fileNew = new File([new Uint8Array(68).fill(7)], "photo.png", { type: "image/png" });
  const subA = {
    baseRev: 1,
    baseRevisionKey: keyA,
    baseVersion: messageVersion(mA),
    filesChanged: true,
    items: [{ key: "k1", kind: "new", file: fileNew, name: "photo.png", size: 68 }],
    hiddenKept: [],
  };
  const optA = editAtt.buildOptimisticEditFiles(mA, subA, "Same");
  const pendingA = {
    action: "edit",
    control: { conv, id: mid, dir: "out", text: "Same" },
    view: conv,
    original: messageVersion(mA),
    status: "pending",
    token: 5,
    baseRev: 1,
    baseRevisionKey: keyA,
    baseQueuedRev: -1,
    hasFileChanges: true,
    edit: subA,
    optimisticFiles: optA,
  };
  assert.equal(presentMessage(mB, pendingA), mB, "authoritative tie winner keyB wins over pending edit on keyA");
  assert.equal(changeConfirmed(mB, { ...pendingA, status: "saved" }), false, "same-counter tie winner never confirms edit");

  // editChangeSignature distinguishes baseRevisionKey even without baseVersion.
  assert.notEqual(
    editAtt.editChangeSignature({ conv, id: mid, dir: "out", text: "Hi" }, { baseRev: 1, baseRevisionKey: keyA, filesChanged: false, items: [], hiddenKept: [] }),
    editAtt.editChangeSignature({ conv, id: mid, dir: "out", text: "Hi" }, { baseRev: 1, baseRevisionKey: keyB, filesChanged: false, items: [], hiddenKept: [] }),
  );

  // sendEditWithAttachments submits base_revision_key when present, omits when absent (older host / unedited).
  const sent = [];
  const host = { async stage() { return "stg-1"; } };
  const calls = { async edit(payload) { sent.push(payload); return { note: "Stored" }; }, async discard() {} };

  // Text-only with baseRevisionKey
  await editAtt.sendEditWithAttachments(host, calls, { conv, id: mid, dir: "out", text: "New text" }, {
    baseRev: 1, baseRevisionKey: keyA, baseVersion: messageVersion(mA), filesChanged: false, items: [], hiddenKept: [],
  }, () => true);
  assert.equal(sent[0].base_rev, 1);
  assert.equal(sent[0].base_revision_key, keyA);

  // Explicit-files with baseRevisionKey
  await editAtt.sendEditWithAttachments(host, calls, { conv, id: mid, dir: "out", text: "Same" }, subA, () => true);
  assert.equal(sent[1].base_rev, 1);
  assert.equal(sent[1].base_revision_key, keyA);
  assert.deepEqual(sent[1].files, [{ file: "stg-1" }]);

  // Older host (no revision_key) or unedited original: omits base_revision_key
  await editAtt.sendEditWithAttachments(host, calls, { conv, id: mid, dir: "out", text: "Legacy host" }, {
    baseRev: 1, filesChanged: false, items: [], hiddenKept: [],
  }, () => true);
  assert.equal(sent[2].base_rev, 1);
  assert.equal(Object.hasOwn(sent[2], "base_revision_key"), false);
});
