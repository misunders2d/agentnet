// A message still being sent offers Edit, Delete and Reply at once, and an
// edit/deletion made then follows the message to its stored row (lid).
import test from "node:test";
import assert from "node:assert/strict";
import { pendingSends } from "../../static/optimistic.mjs";
import { changeConfirmed, contentVersion, logicalID, messageMatches, messageVersion, presentMessage, safeName } from "./message-changes.ts";
import { safeName as storedName } from "../../static/wire.mjs";

const lid = "a".repeat(32), stored = "b".repeat(32), conv = "c".repeat(64);
const host = () => ({ workspace: { id: "early-" + Math.random() }, api: async () => ({}) });
const ordinary = (extra = {}) => ({ id: lid, lid, origin: "ui", pid: "", dir: "out", from: "me/laptop", kind: "message", body: "Helo", at: "2026-12-11T10:00:00Z", ...extra });
const row = (sends, key = conv) => sends.merge(key, []).find(m => m.id === lid || m.lid === lid);

test("an ordinary sending chat message offers edit, delete and reply, never react", () => {
  const sends = pendingSends(host());
  sends.begin(conv, ordinary());
  assert.deepEqual(row(sends).can, ["edit", "delete", "reply"]);
});

test("asks, grouped targets, answers and device-thread rows offer nothing early", () => {
  for (const extra of [{ kind: "question", pid: "p".repeat(32) }, { send_group: "d".repeat(32) }, { kind: "answer" }, { lid: undefined }, { _ask: true }]) {
    const sends = pendingSends(host());
    sends.begin(conv, ordinary(extra));
    assert.deepEqual(row(sends).can, [], JSON.stringify(extra));
  }
});

test("a failed send offers no early edit; its Retry/Discard stay", () => {
  const sends = pendingSends(host());
  sends.begin(conv, ordinary());
  sends.fail(lid, "offline", true);
  assert.deepEqual(row(sends).can, []);
  assert.equal(typeof row(sends)._discard, "function");
});

test("a host queued row keeps exactly the edit/delete its host projects", () => {
  const sends = pendingSends(host());
  const queued = { ...ordinary(), queued_send: { state: "pending", rev: 1 } };
  assert.deepEqual(sends.merge(conv, [{ ...queued, can: ["edit", "delete"] }])[0].can, ["edit", "delete", "reply"]);
  assert.deepEqual(sends.merge(conv, [{ ...queued }])[0].can, ["reply"], "no host controls: none invented");
  assert.deepEqual(sends.merge(conv, [{ ...queued, can: ["edit"], queued_send: { state: "needs_review", rev: 1 } }])[0].can, [], "a stopped row offers only Retry/Discard");
});

test("settled resolves once stored and rejects once failed or withdrawn unsent", async () => {
  let sends = pendingSends(host());
  sends.begin(conv, ordinary());
  const ok = sends.settled(lid);
  sends.finish(lid, { id: stored, lid, state: "custody" });
  await ok;

  sends = pendingSends(host());
  sends.begin(conv, ordinary());
  const failed = sends.settled(lid);
  sends.fail(lid, "refused");
  await assert.rejects(failed, /refused/);

  sends = pendingSends(host());
  sends.begin(conv, ordinary());
  const removed = sends.settled(lid);
  sends.remove(lid);
  await assert.rejects(removed);

  sends = pendingSends(host());
  sends.begin(conv, ordinary());
  const merged = sends.settled(lid);
  sends.merge(conv, [{ ...ordinary(), id: stored }]);
  await merged;
  assert.equal(await sends.settled("unknown"), undefined, "an unknown id is already settled");
});

test("an edit made while sending applies to the stored row that keeps its lid", () => {
  const local = { ...ordinary(), _local: true, can: ["edit", "delete", "reply"] };
  const storedRow = { ...ordinary(), id: stored, can: ["edit", "delete", "react"] }; // revision is set only by an edit (client.Controls)
  const control = { conv, id: lid, dir: "out", text: "Hello" };
  assert.ok(messageMatches(local, control) && messageMatches(storedRow, control));
  assert.equal(logicalID(storedRow), lid);
  assert.ok(!messageMatches({ ...storedRow, dir: "in" }, control), "a received lid never matches");
  const p = { action: "edit", control, view: conv, original: messageVersion(local), status: "pending" };
  assert.equal(messageVersion(storedRow), p.original, "the stored row presents the same version");
  assert.equal(presentMessage(storedRow, p).text, "Hello", "no flash of the old text");
  assert.ok(changeConfirmed({ ...storedRow, edited: true, text: "Hello" }, p));
});

test("going out never makes a message look changed; an edit always does", () => {
  const file = (name) => ({ attachments: [{ index: 0, name, size: 8 }] });
  const storing = (state, rev) => ({ ...ordinary(file("10_30.png")), queued_send: { state, rev } });
  const local = { ...ordinary(file("10:30.png")), _local: true };
  const storedRow = { ...ordinary(file("10_30.png")), id: stored };
  // Each attempt to send moves the queue's revision; so do holding and Retry.
  const stages = [local, storing("pending", 1), storing("dispatching", 2), storing("needs_review", 3), storing("pending", 4), storedRow];
  for (const m of stages) assert.equal(contentVersion(m), contentVersion(local), m.queued_send?.state || m.id);
  for (const m of stages.slice(1)) {
    for (const [why, change] of [
      ["edited on another device", { edited: true, text: "Other", revision: 1 }],
      ["deleted", { deleted: true }],
      ["edited while queued", { body: "Other" }],
      ["a file of the same size replaced while queued", file("b.png")],
      ["a file renamed by one sign while queued", file("1030.png")],
      ["a file removed while queued", { attachments: [] }],
    ]) assert.notEqual(contentVersion({ ...m, ...change }), contentVersion(local), why);
  }
  const queued = stages[1];
  const p = { action: "edit", control: { conv, id: lid, dir: "out", text: "Hello" }, view: conv, original: messageVersion(queued), content: contentVersion(queued), status: "pending" };
  for (const m of stages) assert.equal(presentMessage(m, p).text, "Hello", "an edit waiting for its answer stays shown while the message goes out");
});

test("a file name compares exactly as storing cleans it", () => {
  const long = "Звіт ".repeat(50);
  for (const name of ["a-b.png", "ab.png", "10:30.png", " . ", "", "con.txt", "a\u202egpj.exe", "👨‍👩‍👧.png", long + "1.pdf", long + "2.pdf", "x".repeat(300), "a".repeat(199) + " " + "b".repeat(10)]) {
    assert.equal(safeName(name), storedName(name), name);
    const at = (n) => contentVersion(ordinary({ attachments: [{ index: 0, name: n, size: 8 }] }));
    assert.equal(at(storedName(name)), at(name), name);
  }
});

// An edit or deletion made while its files are still staging rides with the
// send: the composer applies it at submit, so no original reaches anyone.
test("a change made before submission rides with the send; after it, it follows settled", () => {
  const sends = pendingSends(host());
  sends.begin(conv, ordinary());
  assert.equal(sends.intend(lid, { action: "edit", text: "Hello" }), true);
  assert.deepEqual(sends.submit(lid), { action: "edit", text: "Hello" });
  assert.equal(row(sends).body, "Hello", "the row shows the words actually submitted");
  assert.equal(sends.intend(lid, { action: "delete" }), false, "submitted: a later change follows settled");

  const failed = pendingSends(host());
  failed.begin(conv, ordinary());
  failed.fail(lid, "refused");
  assert.equal(failed.intend(lid, { action: "edit", text: "x" }), false, "a failed send takes no early change");
  assert.equal(failed.intend("unknown", { action: "delete" }), false);
});

test("a deletion before submission withdraws the send, its draft and its preview row", async () => {
  const released = [];
  const sends = pendingSends(host(), () => {}, undefined, undefined, (id, key) => released.push([id, key]));
  sends.begin(conv, ordinary(), undefined, { text: "Helo" });
  const settled = sends.settled(lid);
  assert.equal(sends.intend(lid, { action: "delete" }), true);
  assert.equal(sends.submit(lid)?.action, "delete");
  sends.withdraw(lid);
  await assert.rejects(settled, e => e.withdrawn === true);
  assert.equal(row(sends), undefined);
  assert.equal(sends.unsent(), false);
  assert.deepEqual(released, [[lid, conv]], "its original draft is released, not restored");
});

test("a host-cancelled queued send (delete before it merged) retires its row and draft", () => {
  const released = [];
  const sends = pendingSends(host(), () => {}, undefined, undefined, (id, key) => released.push([id, key]));
  sends.begin(conv, ordinary(), undefined, { text: "Helo" });
  sends.finish(lid, { id: lid, lid, state: "queued" }); // admitted; no stored row yet
  assert.ok(row(sends), "still shown Sending… until its queued row merges");
  sends.withdraw(stored, lid); // the delete answered { cancelled: true }
  assert.equal(row(sends), undefined, "an empty refreshed view shows nothing");
  assert.deepEqual(sends.merge(conv, []), []);
  assert.equal(sends.unsent(), false);
  assert.deepEqual(released, [[lid, conv]]);
});

test("a newer change replaces one still riding with the unsubmitted send", () => {
  const sends = pendingSends(host());
  sends.begin(conv, ordinary());
  assert.ok(sends.intend(lid, { action: "edit", text: "Hello" }));
  assert.ok(sends.intend(lid, { action: "delete" }));
  assert.equal(sends.submit(lid)?.action, "delete");
});
