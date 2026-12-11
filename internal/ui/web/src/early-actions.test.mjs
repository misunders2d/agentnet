// A message still being sent offers Edit, Delete and Reply at once, and an
// edit/deletion made then follows the message to its stored row (lid).
import test from "node:test";
import assert from "node:assert/strict";
import { pendingSends } from "../../static/optimistic.mjs";
import { changeConfirmed, logicalID, messageMatches, messageVersion, presentMessage } from "./message-changes.ts";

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
