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

// Load edit-attachments.ts via esbuild in-memory (no disk artifacts).
async function loadEditAttachments() {
  const out = esbuild.buildSync({
    entryPoints: [path.join(here, "edit-attachments.ts")],
    bundle: true,
    format: "esm",
    platform: "node",
    target: "node22",
    write: false,
  });
  const code = out.outputFiles[0].text;
  return import("data:text/javascript;base64," + Buffer.from(code).toString("base64"));
}

const editAtt = await loadEditAttachments();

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
