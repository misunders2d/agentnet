import test from "node:test";
import assert from "node:assert/strict";
import { isSendPersisted, replaySavedSend, savedSendReceipt } from "./send-recovery.mjs";

const id = "a".repeat(32), parentID = "b".repeat(32), conv = "c".repeat(64);
const me = { address: "test/phone", fingerprint: "d".repeat(64) };
const peer = "test/laptop";
const physical = "e".repeat(32), topic = "f".repeat(32);
const rawEntry = () => ({ id, conversation: parentID, endpoint: "/api/send",
  request: { id, to: peer, kind: "question", body: "  original  ", reply_to: parentID } });
const rawMessage = () => ({ id, dir: "out", from: me.address, from_key: me.fingerprint,
  to: peer, kind: "question", body: "original", reply_to: parentID });
const dmEntry = () => ({ id, conversation: conv, endpoint: "/api/dm/send", request: { id, conv, body: "original" } });
const dmMessage = () => ({ id: physical, lid: id, dir: "out", from: me.address,
  send_group_author: me.fingerprint, kind: "message", body: "original" });
function host(views) {
  const calls = [];
  return { calls, async api(path, body) {
    assert.equal(body, undefined, "recovery must never write or replay");
    calls.push(path);
    if (path === "/api/overview") return structuredClone({ me, dms: [], ...views.overview });
    const value = views[path];
    if (!value) throw Error("not stored");
    return structuredClone(value);
  } };
}
const rawHost = message => host({ ["/api/thread?id=" + id]: { id: parentID, peer, messages: [message] } });
const dmHost = (message, more = {}) => host({ ["/api/dm?id=" + conv]: { id: conv, messages: [message], agents: [], ...more } });

test("lost admission response uses exact ID outside latest thread page; edited display is irrelevant", async () => {
  const m = { ...rawMessage(), edited: true, deleted: true, text: "Deleted message", state: "not_delivered" };
  const h = rawHost(m);
  assert.equal(await isSendPersisted(h, rawEntry()), true);
  assert.deepEqual(h.calls, ["/api/overview", "/api/thread?id=" + id]);
});

test("raw requests require their own exact human signature, body, recipient, reply, quote and kind", async () => {
  for (const change of [
    { id: parentID }, { dir: "in" }, { from: peer }, { from_key: "foreign" }, { from_key: undefined },
    { kind: "task" }, { body: "different", text: "original" }, { to: "test/other" },
    { reply_to: id }, { quote: parentID }, { agent_id: "author" }, { agent_author_pid: "author" },
    { verified_agent: true }, { history: true }, { synced_from: peer }, { claimed_key: me.fingerprint },
    { excerpt_pid: "unverified-excerpt" }, { files: [{ name: "file", size: 1 }] },
    { attachments: [{ name: "file", size: 1 }] }, { target: { address: peer, agent_id: "executor" } },
  ]) assert.equal(await isSendPersisted(rawHost({ ...rawMessage(), ...change }), rawEntry()), false, JSON.stringify(change));
});

test("raw agent executor is target.agent_id, never the outgoing named author", async () => {
  const e = rawEntry(); e.request.agent_id = "executor"; e.request.quote = parentID;
  const m = { ...rawMessage(), quote: parentID, target: { address: peer, agent_id: "executor" } };
  assert.equal(await isSendPersisted(rawHost(m), e), true);
  assert.equal(await isSendPersisted(rawHost({ ...m, agent_id: "executor" }), e), false);
  assert.equal(await isSendPersisted(rawHost({ ...m, target: { address: "test/other", agent_id: "executor" } }), e), false);
});

test("original body comparison follows Go whitespace rather than display/JS normalization", async () => {
  const e = rawEntry(); e.request.body = "\u0085original\u0085";
  assert.equal(await isSendPersisted(rawHost(rawMessage()), e), true);
  e.request.body = "\ufefforiginal\ufeff";
  assert.equal(await isSendPersisted(rawHost(rawMessage()), e), false);
  assert.equal(await isSendPersisted(rawHost({ ...rawMessage(), body: e.request.body }), e), true);
});

test("DM admission matches logical ID rather than a physical copy ID", async () => {
  const e = dmEntry(), m = dmMessage();
  assert.equal(await isSendPersisted(dmHost({ ...m, text: "Edited", edited: true }), e), true);
  assert.equal(await isSendPersisted(dmHost({ ...m, lid: parentID, id }), e), false);
  for (const change of [{ from: peer }, { send_group_author: "foreign" }, { send_group_author: undefined },
    { pid: "other" }, { topic }, { send_group: parentID }, { agent_id: "named-author" },
    { target: { address: peer } }, { body: "different" }, { reply_to: parentID }, { quote: parentID }]) {
    assert.equal(await isSendPersisted(dmHost({ ...m, ...change }), e), false, JSON.stringify(change));
  }
  assert.equal(await isSendPersisted(dmHost(m, { id: "other-root" }), e), false);
});

test("DM original reply and quote survive physical/logical projection mapping; ambiguous IDs stay pending", async () => {
  const e = dmEntry(); e.request.reply_to = parentID; e.request.quote = parentID;
  const parent = { id: "1".repeat(32), lid: parentID, kind: "message", body: "parent" };
  const m = { ...dmMessage(), reply_to: parent.id, quote: parent.id };
  const h = dmHost(m, { messages: [parent, m] });
  assert.equal(await isSendPersisted(h, e), true);
  assert.equal(await isSendPersisted(dmHost(m, { messages: [parent, { ...parent, id: "2".repeat(32) }, m] }), e), false);
});

test("explicit human participation and original topic must match", async () => {
  const e = dmEntry(); e.request.pid = "human-participation"; e.request.topic = topic;
  const m = { ...dmMessage(), pid: e.request.pid, topic };
  assert.equal(await isSendPersisted(dmHost(m), e), true);
  assert.equal(await isSendPersisted(dmHost({ ...m, pid: "other" }), e), false);
  assert.equal(await isSendPersisted(dmHost(m, { messages: [m, { topic_event: { action: "move" } }] }), e), false);
  // The projection cannot prove a core-selected implicit parent or allocated topic.
  assert.equal(await isSendPersisted(dmHost({ ...m, reply_to: parentID }), e), false);
  assert.equal(await isSendPersisted(dmHost(m), { ...e, request: { ...e.request, topic: "new" } }), false);
  const parent = { id: parentID, kind: "message", topic };
  assert.equal(await isSendPersisted(dmHost(m, { messages: [parent, { ...m, reply_to: parentID }] }),
    { ...e, request: { ...e.request, reply_to: parentID } }), false,
    "display inheritance cannot prove an explicit original topic");
});

test("agent request finds exact PID root beyond aggregated chat, preserving executor, group and original topic", async () => {
  const other = "9".repeat(64), pid = "agent-participation", group = "8".repeat(32);
  const agent = { pid, agent_id: "executor", host: { address: peer, fingerprint: "7".repeat(64) } };
  const e = { ...dmEntry(), endpoint: "/api/dm/agent/ask", request: { id, pid, body: "original", kind: "question", topic, send_group: group } };
  const m = { ...dmMessage(), kind: "question", pid, topic, send_group: group,
    target: { address: peer, fingerprint: agent.host.fingerprint, agent_id: agent.agent_id } };
  const makeHost = message => host({ overview: { dms: [{ id: other }] },
    ["/api/dm?id=" + conv]: { id: conv, messages: [], agents: [] },
    ["/api/dm?id=" + other]: { id: other, messages: [message], agents: [agent] } });
  assert.equal(await isSendPersisted(makeHost(m), e), true);
  for (const change of [{ pid: "different" }, { send_group: "different" }, { topic: parentID },
    { target: { ...m.target, agent_id: "different" } }, { target: { ...m.target, fingerprint: "different" } }]) {
    assert.equal(await isSendPersisted(makeHost({ ...m, ...change }), e), false);
  }
});

test("a saved agent reply needs both its exact parent and its quote", async () => {
  const pid = "agent-participation", agent = { pid, host: { address: peer, fingerprint: "7".repeat(64) } };
  const e = { ...dmEntry(), endpoint: "/api/dm/agent/ask", request: { id, pid, body: "original", kind: "question", reply_to: parentID } };
  const parent = { id: "1".repeat(32), lid: parentID, kind: "answer", verified_agent: true };
  const m = { ...dmMessage(), kind: "question", pid, reply_to: parent.id, quote: parent.id,
    target: { address: peer, fingerprint: agent.host.fingerprint } };
  const view = message => dmHost(message, { messages: [parent, message], agents: [agent] });
  assert.equal(await isSendPersisted(view(m), e), true);
  assert.equal(await isSendPersisted(view({ ...m, quote: "" }), e), false);
  assert.equal(await isSendPersisted(view({ ...m, reply_to: "2".repeat(32) }), e), false);
});

test("manual reply proof binds saved send ID to original inbox question/task and raw body", async () => {
  const e = { id, conversation: parentID, endpoint: "/api/act", request: { do: "reply", id: parentID, send_id: id, body: " original " } };
  const parent = { id: parentID, dir: "in", from: peer, kind: "task" };
  const m = { ...rawMessage(), kind: "result", body: e.request.body, status: "done" };
  const h = message => rawHost(message);
  const views = message => host({ ["/api/thread?id=" + id]: { id: parentID, peer, messages: [parent, message] } });
  assert.equal(await isSendPersisted(views(m), e), true);
  assert.equal(await isSendPersisted(h(m), e), false, "missing original inbox target");
  assert.equal(await isSendPersisted(views({ ...m, status: "declined" }), e), false);
  assert.equal(await isSendPersisted(views({ ...m, body: "original" }), e), false);
  assert.equal(await isSendPersisted(views(m), { ...e, request: { ...e.request, do: "accept" } }), false);
});

test("unknown authority fields, changed IDs, attachment stages and lookup failures never acknowledge", async () => {
  for (const request of [
    { ...rawEntry().request, reply_receiver: {} }, { ...rawEntry().request, accept: "yes" },
    { ...rawEntry().request, id: parentID }, { ...rawEntry().request, files: ["stage-exact"] },
    { ...rawEntry().request, files: null }, { ...rawEntry().request, kind: null },
  ]) {
    const h = rawHost(rawMessage());
    assert.equal(await isSendPersisted(h, { ...rawEntry(), request }), false);
    assert.deepEqual(h.calls, [], "invalid/unprovable intent must not start lookups");
  }
  assert.equal(await isSendPersisted({ api: async () => { throw Error("offline"); } }, rawEntry()), false);
  const h = host({ overview: { me: {} } });
  assert.equal(await isSendPersisted(h, rawEntry()), false);
  const duplicate = rawMessage();
  assert.equal(await isSendPersisted(host({ ["/api/thread?id=" + id]: { peer, messages: [duplicate, duplicate] } }), rawEntry()), false);
});

test("ordinary projection cannot prove exact bound follow-up admission",async()=>{
 const entry={...dmEntry(),endpoint:"/api/request/followup",request:{id,conv,body:"original",ref:{id:parentID,fingerprint:me.fingerprint}}};
 const h=dmHost({...dmMessage(),kind:"question",reply_to:parentID});
 assert.equal(await isSendPersisted(h,entry),false);assert.deepEqual(h.calls,[],"unproven intent remains saved without replay");
});

// Explicit "Retry saved send" after a lost admission answer: what the host
// already holds decides, and the receipt says only that.
function replayHost(rows, { lookup = true, post } = {}) {
  const calls = [];
  return { calls, async api(path, body) {
    calls.push(body === undefined ? path : "POST " + path);
    if (body !== undefined) return post ? post(body, rows) : { id: body.id, state: "queued" };
    if (path === "/api/overview") return structuredClone({ me, dms: [] });
    if (path === "/api/dm?id=" + conv) { if (!lookup) throw Error("host unavailable"); return structuredClone({ id: conv, messages: rows, agents: [] }); }
    throw Error("not stored");
  } };
}
const posts = h => h.calls.filter(c => c.startsWith("POST ")).length;

test("held: a saved send this device stopped is never sent from recovery, even with files", async () => {
  for (const files of [undefined, ["stage-gone"]]) {
    const e = dmEntry(); if (files) e.request.files = files;
    const h = replayHost([{ ...dmMessage(), queued_send: { state: "needs_review", rev: 2 } }]);
    assert.equal(await replaySavedSend(h, e), "held");
    assert.equal(posts(h), 0, "no send for a held message");
  }
  assert.match(savedSendReceipt("held"), /stopped in its chat and was not sent/);
  assert.doesNotMatch(savedSendReceipt("held"), /outbox/);
});

test("pending, sent and newer host state: no second request, words match the row", async () => {
  for (const [row, want] of [[{ queued_send: { state: "pending", rev: 1 } }, "pending"], [{ queued_send: { state: "dispatching", rev: 3 } }, "pending"],
    [{ state: "delivered" }, "sent"], [{ queued_send: { state: "sent", rev: 4 } }, "sent"]]) {
    const h = replayHost([{ ...dmMessage(), ...row }]);
    assert.equal(await replaySavedSend(h, dmEntry()), want, JSON.stringify(row));
    assert.equal(posts(h), 0);
  }
  assert.equal(savedSendReceipt("pending"), "Saved send is in the outbox.");
  assert.match(savedSendReceipt("sent"), /not sent again/);
});

test("discarded: the host's refusal is the answer, and nothing is sent", async () => {
  // A discarded row leaves the chat view (queuedActive), so the request is made once and refused.
  const h = replayHost([], { post: () => { throw Object.assign(Error("You discarded this message."), { status: 409 }); } });
  assert.equal(await replaySavedSend(h, dmEntry()), "discarded");
  assert.equal(posts(h), 1);
  assert.match(savedSendReceipt("discarded"), /was not sent/);
});

test("unknown: a failed chat lookup or a failed request keeps the saved intent", async () => {
  const down = replayHost([], { lookup: false });
  await assert.rejects(replaySavedSend(down, dmEntry()), /could not be checked, so nothing was sent/);
  assert.equal(posts(down), 0, "a lookup failure never sends");
  const refused = replayHost([], { post: () => { throw Object.assign(Error("offline"), { status: 503 }); } });
  await assert.rejects(replaySavedSend(refused, dmEntry()), /offline/);
  // A first lookup with no stored copy, then the explicit request: the host queues it.
  const fresh = replayHost([]);
  assert.equal(await replaySavedSend(fresh, dmEntry()), "pending");
  assert.equal(posts(fresh), 1);
});

test("a row under this ID decides without a request; a hold between the look and the request is answered as held", async () => {
  // A file message never matches persistedSend; its row under the same ID still decides.
  for (const [q, want] of [[{ state: "pending", rev: 1 }, "pending"], [{ state: "cancelled", rev: 3 }, "discarded"], [undefined, "sent"]]) {
    const e = dmEntry(); e.request.files = ["stage-gone"];
    const h = replayHost([{ ...dmMessage(), attachments: [{ name: "a.bin" }], ...(q ? { queued_send: q } : {}) }]);
    assert.equal(await replaySavedSend(h, e), want, JSON.stringify(q));
    assert.equal(posts(h), 0, "no request when the row is there");
  }
  // No row when looked at; the person holds it before the request lands. The host
  // keeps it held and answers "failed" with its words (livedm queueDM).
  const h = replayHost([], { post: body => ({ lid: body.id, id: body.id, state: "failed", detail: "Stopped. Its files are kept on this device: Retry sends it, Discard removes it." }) });
  assert.equal(await replaySavedSend(h, dmEntry()), "held");
  assert.equal(posts(h), 1);
});
