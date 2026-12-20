import assert from "node:assert/strict";
import { Engine } from "../static/engine.mjs";

const engine = Object.create(Engine.prototype);
const rows = Array.from({length: 8}, (_, i) => ({
  id: "id" + i, lid: "lid" + i, unread: i === 2,
  reply_to: i === 2 ? "id0" : "",
}));
engine.seq = 5;
// Exercise the directory snapshot used for both row selection and change scope.
const convs = [
  {id: "previous", peer: "old", created: 1},
  {id: "dm", peer: "current", created: 2},
  {id: "group", kind: "group", created: 3},
];
const empty = async () => [];
engine.store = {
  all: async name => name === "convs" ? convs : [],
  get: async () => undefined, byConv: empty, prefix: empty, inboxStatus: empty, outboxSub: empty,
};
engine.logicalPersons = async () => new Map([["old", "current"]]);
engine.dm = async (id, snapshot, groupRefs) => ({
  id, kind: id, messages: rows.map(m => ({...m, ...(groupRefs ? {group_ref: m.id} : {})})),
});
engine.convMessages = async () => rows;
engine.chatTopicSummaries = async (id, visible) => ({main_topic: {count: visible.length}, topics: []});

for (const chat of ["dm", "group"]) {
  const get = params => engine.api("/api/dm?id=" + chat + params);
  const full = await get("");
  assert.equal(full.messages.length, 8);
  assert.equal(full.older, undefined);
  const unread = await get("&limit=3");
  assert.deepEqual(unread.messages, full.messages.slice(1, 4));
  assert.equal(unread.older, true);
  assert.equal(unread.newer, true);
  assert.deepEqual(unread.main_topic, full.main_topic);
  assert.deepEqual(unread.scope, chat === "dm" ? ["c:dm", "c:previous"] : ["c:group"]);
  assert.equal(unread.seq, full.seq);
  for (const from of ["id4", "lid4"]) {
    const page = await get("&limit=2&offset=-1&from=" + from + "&group_refs=0");
    assert.deepEqual(page.messages.map(m => m.id), ["id4", "id5"]);
    assert.ok(page.messages.every(m => !("group_ref" in m)));
  }
  assert.deepEqual((await get("&limit=2&from=id0")).messages, full.messages.slice(0, 1));
  assert.equal((await get("&limit=2&from=id7")).newer, undefined);
  for (const query of ["&limit=101", "&limit=1.2", "&limit=2&offset=1",
    "&limit=2&offset=-3", "&from=id0", "&offset=-1"]) {
    await assert.rejects(get(query), /bad (limit|page)/);
  }
  await assert.rejects(get("&limit=2&from=missing"), /no message with that id in this chat/);
}

engine.dm = async id => ({id, messages: []});
assert.deepEqual((await engine.api("/api/dm?id=empty&limit=2")).messages, []);
await assert.rejects(engine.api("/api/dm?id=empty&limit=2&from=id0"), /no message/);
