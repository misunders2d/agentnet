import test from "node:test";
import assert from "node:assert/strict";
import { readKey, readScope, topicRows, newVisit, armEntry, enterScope, clearScope, shownVisit, reportVisible, readable } from "./read-visit.ts";

const conv = "c".repeat(64), topic = "t".repeat(32);
const any = () => true;
const rows = () => [
  { id: "m1", dir: "in", unread: true },
  { id: "m2", dir: "in", unread: true, topic },
  { id: "m3", dir: "out" },
  { id: "m4", dir: "in", unread: true, attention: { rev: 2, writer: "w" } },
];
const scope = (t = "", fresh = false) => readScope("dm", conv, t, fresh);
// An entered, shown visit of one scope: what the store has once the open loaded.
function shown(list, t = "", fresh = false) {
  const s = newVisit({ messages: list });
  const visit = enterScope(s, scope(t, fresh), () => topicRows(list, t, fresh), any);
  assert.ok(reportVisible(s, visit, visit, list));
  return { s, visit };
}

test("read keys and scopes", () => {
  assert.equal(readKey({ id: "m1" }), "m1");
  assert.equal(readKey({ id: "m4", attention: { rev: 2, writer: "w" } }), '["m4",2,"w"]');
  assert.equal(readScope("dm", conv, topic, false), JSON.stringify(["dm", conv, topic, false]));
});

test("topic isolation: rows, first unread and acknowledgements stay in their topic", () => {
  const list = rows();
  assert.deepEqual(topicRows(list, "", false).map(m => m.id), ["m1", "m3", "m4"]);
  assert.deepEqual(topicRows(list, topic, false).map(m => m.id), ["m2"]);
  assert.deepEqual(topicRows(list, topic, true).map(m => m.id), ["m1", "m3", "m4"], "a new topic shows Main flow's rows");

  const { s, visit } = shown(list);
  assert.equal(visit.firstUnread, "m1");
  s.ids.add("m1");
  const mainIDs = s.ids;
  const other = enterScope(s, scope(topic), () => topicRows(list, topic, false), any);
  assert.notEqual(other, visit, "another topic is another visit");
  assert.equal(other.firstUnread, "m2");
  assert.notEqual(s.ids, mainIDs, "the other topic starts with its own acknowledgements");
  assert.equal(s.ids.size, 0);
  assert.equal(s.visible.size, 0, "nothing of the other topic counts as seen");
  assert.equal(s.entry.size, 0, "a later scope has no entry baseline");
  assert.equal(enterScope(s, scope(topic), () => [], any), other, "the same scope keeps its frozen visit");
});

test("the first unread freezes only after the entry loads", () => {
  const s = newVisit(undefined, { id: conv });
  assert.equal(s.explicit, true);
  let calls = 0;
  const counted = () => { calls++; return rows(); };
  assert.equal(enterScope(s, scope(), counted, any), null, "still entering");
  assert.equal(calls, 0, "rows are not read while entering");
  armEntry(s, rows());
  assert.equal(s.entering, null);
  assert.deepEqual([...s.entry.keys()], ["m1", "m2", "m3", "m4"]);
  const frozen = enterScope(s, scope(), counted, m => m.id !== "m1");
  assert.equal(frozen.firstUnread, "m2", "only rows that may be unread");
  assert.equal(calls, 1, "rows are read once, to freeze the first unread");
  assert.equal(enterScope(s, scope(), counted, any), frozen, "the same scope keeps its visit");
  assert.equal(calls, 1, "a kept visit reads no rows");
  assert.equal(newVisit().explicit, false);
});

test("stale responses: a superseded visit changes nothing current", () => {
  const list = rows();
  const { s, visit } = shown(list);
  assert.equal(shownVisit(s, visit, scope()), visit);
  assert.equal(shownVisit(s, visit, scope(topic)), null, "another scope is not shown");
  assert.equal(shownVisit(s, null, scope()), null);

  const old = s, oldIDs = s.ids;
  const next = newVisit({ messages: list });
  const fresh = enterScope(next, scope(), () => list, any);
  assert.equal(reportVisible(next, fresh, visit, list), false, "a stale viewport report is refused");
  assert.equal(next.visible.size, 0);
  assert.equal(shownVisit(next, visit, scope()), null);
  oldIDs.add("m1"); // the old visit's late read success
  assert.equal(next.ids.has("m1"), false);
  assert.notEqual(old.ids, next.ids);
});

test("readable rows and failed acknowledgements", () => {
  const list = rows();
  const { s } = shown(list);
  const reading = new Set();
  assert.deepEqual(readable(s, list, false, reading, any).map(m => m.id), ["m1", "m2", "m4"]);
  assert.deepEqual(readable(s, list, true, reading, any).map(m => m.id), ["m1", "m2", "m3", "m4"], "a device thread reads its sent rows too");
  assert.deepEqual(readable(s, list, false, reading, m => m.id !== "m2").map(m => m.id), ["m1", "m4"]);

  // In flight: not offered twice. Failed: never acknowledged, so offered again.
  for (const m of list) reading.add(readKey(m));
  assert.deepEqual(readable(s, list, false, reading, any), []);
  reading.clear();
  assert.deepEqual(readable(s, list, false, reading, any).map(m => m.id), ["m1", "m2", "m4"]);
  // Succeeded: acknowledged within the visit, and forgotten once the row is gone.
  s.ids.add("m1"); s.ids.add(readKey(list[3]));
  assert.deepEqual(readable(s, list, false, reading, any).map(m => m.id), ["m2"]);
  readable(s, list.slice(1), false, reading, any);
  assert.deepEqual([...s.ids], [readKey(list[3])]);
});

test("rows must be shown as they are, and attention generations as entered", () => {
  const list = rows();
  const { s, visit } = shown(list);
  const newer = { ...list[3], attention: { rev: 3, writer: "w" } };
  assert.deepEqual(readable(s, [newer], false, new Set(), any), [], "the viewport showed another generation");
  reportVisible(s, visit, visit, [newer]);
  assert.deepEqual(readable(s, [newer], false, new Set(), any), [], "a newer generation of an entry row keeps its own mark");
  const arrived = { id: "m5", dir: "in", unread: true, attention: { rev: 1, writer: "w" } };
  reportVisible(s, visit, visit, [arrived]);
  assert.deepEqual(readable(s, [arrived], false, new Set(), any), [arrived], "a catch-up row after a deliberate entry is readable");
  s.explicit = false;
  assert.deepEqual(readable(s, [arrived], false, new Set(), any), []);
});

test("a topic change while entering clears in place", () => {
  const s = newVisit({ messages: rows() }, { id: conv });
  s.id = scope(); s.ids.add("m1"); s.visible.set("m1", "m1");
  const ids = s.ids, entry = s.entry;
  clearScope(s);
  assert.equal(s.ids, ids, "same Set, emptied");
  assert.equal(s.entry, entry);
  assert.deepEqual([s.id, s.ids.size, s.entry.size, s.visible.size, s.visit], ["", 0, 0, 0, null]);
});
