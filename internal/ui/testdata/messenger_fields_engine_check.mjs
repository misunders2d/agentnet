// What the new messenger reads from the browser device's engine, as the
// daemon's page gives it (internal/ui livedm.go, live.go): real Engine
// methods over a real DM root and person records, with the conversation's
// rows written directly (no network).
import assert from "node:assert/strict";
import { Engine, memoryStore } from "../static/engine.mjs";
import * as wire from "../static/wire.mjs";
import { messageListReads, listMessages } from "../static/chatprojection.mjs";

let serial = 1, checks = 0;
const id = () => (serial++).toString(16).padStart(32, "0"), now = 1790000000123;
const check = (v, why) => { assert.ok(v, why); checks++; };

async function fixture() {
  const store = memoryStore();
  const e = new Engine({ store, now: () => now, base: "https://synthetic.invalid", fetch: async (url) => { throw new Error("no network in this check: " + url); } });
  e.keys = await wire.newKeys(); e.address = "self/tablet";
  const selfPub = await wire.publicEntry(e.keys, e.address); e.fp = await wire.fingerprint(selfPub);
  const selfRoster = await wire.newRoster(e.keys, e.address, "Self"); e.me = await e.personRecord([selfRoster], "self", null);
  const peerKeys = await wire.newKeys(), peerAddress = "peer/desk", peerPub = await wire.publicEntry(peerKeys, peerAddress);
  const peerRoster = await wire.newRoster(peerKeys, peerAddress, "Peer"), peer = await e.personRecord([peerRoster], "pinned", null);
  const root = await wire.newRoot(e.keys, { person: e.me.person, roster: e.me.hash, address: e.address, fingerprint: e.fp }, { person: peer.person, roster: peer.hash });
  const conv = await wire.rootID(root), c = { id: conv, root: wire.rootJSON(root), peer: peer.person, created: Math.floor(now / 1000), creator: e.address };
  await store.write([{ s: "kv", k: "identity", v: { keys: e.keys, address: e.address, fingerprint: e.fp } }, { s: "kv", k: "person", v: e.me },
    { s: "persons", k: peer.person, v: peer }, { s: "pins", k: peerAddress, v: { address: peerAddress, json: wire.marshalPublic(peerPub), fingerprint: peer.fingerprint, pending: null } }, { s: "convs", k: conv, v: c }]);
  e.members = { listed: "listed", current: true, at: 1, list: [], truncated: false };
  return { e, store, conv, peer, peerAddress, peerKeys };
}
// Browser workspaces call Engine.api directly. A terminal miss must be
// distinguishable from a transient store failure even after a cached read.
{
  const { e, conv } = await fixture();
  const view = await e.api('/api/dm?id=' + conv);
  check(view.id === conv && view.kind !== 'group' && !!view.peer.person, 'person DM identity from the browser host');
  for (const route of ['/api/dm?id=' + '0'.repeat(64), '/api/thread?id=' + '0'.repeat(32)]) {
    await assert.rejects(e.api(route), { status: 404 }); checks++;
  }
}

const sent = (f, fields) => ({ conv: f.conv, kind: "message", body: "", reply_to: "", origin: "ui", sub: "", pid: "", target: null, at: now, own: false, state: "delivered", ...fields });
const received = (f, fields) => ({ v: 2, from: f.peerAddress, fp: f.peer.fingerprint, kind: "message", body: "", reply_to: "", ts: Math.floor(now / 1000), at: now, read: true, status: "",
  conv: f.conv, sub: "", pid: "", origin: "", emotion: "", replica: false, target: null, own: false, state: "", ...fields });
const shown = (view, body) => view.messages.find((m) => m.body === body);

// 1. A reply names its author's copy: an answer names its executor's copy
// of the request, which this device shows under another copy's id when it
// sent the request (two copies, one shown), or under its logical id. The
// view links each to the request as shown here, and an answered request
// shows no execution state.
{
  const f = await fixture(), { e, store } = f;
  const pid = id(), lid = id(), a = id(), b = id(), target = { address: f.peerAddress, fingerprint: f.peer.fingerprint };
  await store.write([
    { s: "outbox", k: a, v: sent(f, { id: a, lid, kind: "question", body: "is it green?", pid, target, to: f.peerAddress }) },
    { s: "outbox", k: b, v: sent(f, { id: b, lid, kind: "question", body: "is it green?", pid, target, to: "self/laptop", own: true }) },
  ]);
  const asked = shown(await e.dm(f.conv), "is it green?");
  const executorCopy = asked.id === a ? b : a; // the copy not shown
  const lidAsk = id(), inID = id();
  await store.write([
    { s: "inbox", k: id(), v: received(f, { id: "ans".padEnd(32, "0"), lid: id(), kind: "answer", body: "green", reply_to: executorCopy, pid }) },
    { s: "inbox", k: inID, v: received(f, { id: inID, lid: lidAsk, body: "see this" }) },
    { s: "inbox", k: id(), v: received(f, { id: "rep".padEnd(32, "0"), lid: id(), body: "and that", reply_to: lidAsk }) },
    { s: "inbox", k: id(), v: received(f, { id: "unk".padEnd(32, "0"), lid: id(), body: "about something else", reply_to: "f".repeat(32) }) },
  ]);
  const view = await e.dm(f.conv);
  check(shown(view, "green").reply_to === asked.id, "an answer naming the executor's copy links to the request as shown: " + shown(view, "green").reply_to + " vs " + asked.id);
  check(!shown(view, "is it green?").exec, "the answered request shows no execution state");
  check(shown(view, "and that").reply_to === inID, "a reply naming a logical id links to that message as shown");
  check(shown(view, "about something else").reply_to === "f".repeat(32), "a reply to a message not here stays as sent");
  e.stop();
}

// 1b. A logical id is unique per sender key only: the other person may
// send a message under the logical id of a request it saw. A reply naming
// that logical id then names no one message here and stays as sent; a
// reply naming the request's copy still links to it.
{
  const f = await fixture(), { e, store } = f;
  const pid = id(), lid = id(), a = id(), b = id(), target = { address: f.peerAddress, fingerprint: f.peer.fingerprint };
  await store.write([
    { s: "outbox", k: a, v: sent(f, { id: a, lid, kind: "question", body: "is it green?", pid, target, to: f.peerAddress }) },
    { s: "outbox", k: b, v: sent(f, { id: b, lid, kind: "question", body: "is it green?", pid, target, to: "self/laptop", own: true }) },
  ]);
  const asked = shown(await e.dm(f.conv), "is it green?");
  const executorCopy = asked.id === a ? b : a, clash = id();
  await store.write([
    { s: "inbox", k: clash, v: received(f, { id: clash, lid, body: "same logical id", at: now + 1 }) },
    { s: "inbox", k: id(), v: received(f, { id: "byl".padEnd(32, "0"), lid: id(), kind: "answer", body: "by logical id", reply_to: lid, pid, at: now + 2 }) },
    { s: "inbox", k: id(), v: received(f, { id: "byc".padEnd(32, "0"), lid: id(), kind: "answer", body: "by copy", reply_to: executorCopy, pid, at: now + 3 }) },
  ]);
  const view = await e.dm(f.conv);
  check(shown(view, "same logical id").id === clash, "the message under the same logical id is shown");
  check(shown(view, "by logical id").reply_to === lid, "a reply naming a logical id two keys used stays as sent: " + shown(view, "by logical id").reply_to);
  check(shown(view, "by copy").reply_to === asked.id, "a reply naming the request's copy still links to it");
  e.stop();
}

// 2. Participation records carry their type and author plainly (event_type,
// event_by: the author's person label as known here, else the device's
// address), and the chat list says how many guests are present, how many
// requests wait for this person's decision here (none: a browser runs no
// agent) and, when the latest row is a record, what it was (last_event).
// A device conversation names its agent (thread agent_id).
{
  const f = await fixture(), { e, store } = f;
  const pid = id(), ts = Math.floor(now / 1000);
  const inv = await wire.signEvent(e.keys, { conv: f.conv, pid, type: "invite", ts, author: e.author(), host: { person: f.peer.person, address: f.peerAddress, fingerprint: f.peer.fingerprint }, audience: "conversation" });
  const accept = await wire.signEvent(f.peerKeys, { conv: f.conv, pid, type: "accept", prev: await wire.eventHash(inv), ts, author: { person: f.peer.person, roster: f.peer.hash, address: f.peerAddress, fingerprint: f.peer.fingerprint } });
  const invID = id(), acceptID = id();
  await store.write([
    { s: "outbox", k: invID, v: sent(f, { id: invID, lid: id(), sub: "event", pid, body: wire.eventJSON(inv), to: f.peerAddress, at: now + 1 }) },
    { s: "inbox", k: acceptID, v: received(f, { id: acceptID, lid: id(), sub: "event", pid, body: wire.eventJSON(accept), at: now + 2 }) },
  ]);
  const view = await e.dm(f.conv), row = (rid) => view.messages.find((m) => m.id === rid);
  check(row(invID).event_type === "invite" && row(invID).event_by === "Self", "an invitation's type and author: " + JSON.stringify([row(invID).event_type, row(invID).event_by]));
  check(row(acceptID).event_type === "accept" && row(acceptID).event_by === "Peer", "an acceptance's type and author: " + JSON.stringify([row(acceptID).event_type, row(acceptID).event_by]));
  const summary = async () => (await e.overview()).dms.find((d) => d.id === f.conv);
  let s = await summary();
  check(s.guests === 1 && s.decide === 0 && s.last_event && s.last_event.kind === "accept" && s.last_event.pid === pid && s.last_event.by === "Peer", "the chat after the acceptance: " + JSON.stringify(s));
  const askID = id();
  await store.write([{ s: "outbox", k: askID, v: sent(f, { id: askID, lid: id(), kind: "task", body: "tidy", pid, target: { address: f.peerAddress, fingerprint: f.peer.fingerprint }, to: f.peerAddress, at: now + 3 }) }]);
  s = await summary();
  check(s.guests === 1 && s.decide === 0 && !s.last_event, "the chat after a turn: no last record: " + JSON.stringify(s));
  const turn = (await e.dm(f.conv)).messages.find((m) => m.id === askID);
  check(!("event_type" in turn) && !("event_by" in turn), "a turn carries no record fields");

  const agentA = id(), agentB = id(), q = id(), plain = id();
  await store.write([
    { s: "outbox", k: q, v: { v: 1, id: q, to: f.peerAddress, kind: "question", body: "which build?", target: { address: f.peerAddress, fingerprint: f.peer.fingerprint, agent_id: agentA }, at: now + 4, state: "delivered" } },
    { s: "outbox", k: plain, v: { v: 1, id: plain, to: "third/box", kind: "message", body: "hello", at: now + 5, state: "delivered" } },
  ]);
  const thread = async (tid) => (await e.overview()).threads.find((t) => t.id === tid);
  check((await thread(q)).agent_id === agentA, "a device conversation names the agent asked");
  check(!(await thread(plain)).agent_id, "a device conversation with no agent names none");
  await store.write([{ s: "inbox", k: "an".padEnd(32, "0"), v: { v: 1, id: "an".padEnd(32, "0"), from: f.peerAddress, fp: f.peer.fingerprint, kind: "answer", body: "the green one", reply_to: q, agent_id: agentB, at: now + 6, read: true, state: "" } }]);
  const bound = await thread(q);
  check(bound.agent_id === agentA && bound.agent_host === f.peerAddress && bound.agent_key === f.peer.fingerprint, "the original agent destination stays bound after another agent answers");
  const answer = (await e.thread("an".padEnd(32, "0"))).messages.find((m) => m.id === "an".padEnd(32, "0"));
  check(answer.agent_id === agentB && answer.from === f.peerAddress && answer.reply_to === q, "the linked answer retains its own agent author");
  e.stop();
}

// 3. Standing grants (liveapprovals.go): a browser holds none, so its list
// is empty and read-only, and revoking one is refused here.
{
  const f = await fixture(), { e } = f;
  const v = await e.api("/api/approvals");
  check(v.read_only === true && Array.isArray(v.questions) && !v.questions.length && Array.isArray(v.tasks) && !v.tasks.length &&
    Array.isArray(v.participations) && !v.participations.length && Object.keys(v).length === 4, "an empty, read-only list: " + JSON.stringify(v));
  await assert.rejects(() => e.api("/api/approvals/revoke", { kind: "question", address: f.peerAddress }), /Nothing runs in this browser/); checks++;
  await assert.rejects(() => e.api("/api/approvals", {}), /read only/); checks++;
  e.stop();
}

// P3: a quote resolves only a unique reference here, independent of threading.
{
  const f = await fixture(), {e, store} = f;
  const parent = id(), copy = id(), lid = id(), clash = id(), ref = id();
  await store.write([
    {s:"outbox",k:parent,v:sent(f,{id:parent,lid,body:"parent",to:f.peerAddress,state:"delivered"})},
    {s:"outbox",k:copy,v:sent(f,{id:copy,lid,body:"parent",to:"self/other",own:true,state:"custody"})},
    {s:"inbox",k:clash,v:received(f,{id:clash,lid,body:"clashing logical id"})},
    {s:"inbox",k:ref,v:received(f,{id:ref,lid:id(),body:"explicit quote",quote:copy,reply_to:clash,ts:Math.floor(now/1000)-86400})},
  ]);
  const view = await e.dm(f.conv), m = shown(view,"explicit quote"), p = shown(view,"parent");
  check(m.quote === p.id && m.reply_to === clash,"quote names the exact copy without changing the thread head");
  check(p.delivery === "delivered","a closed own device cannot hold the other person's delivery tick");
  check(m.sent_at === new Date((Math.floor(now/1000)-86400)*1000).toISOString() && m.at === new Date(now).toISOString(),"sent claim and arrival stay separate");
  await store.write([{s:"inbox",k:ref,v:received(f,{id:ref,lid:id(),body:"explicit quote",quote:lid})}]);
  check(shown(await e.dm(f.conv),"explicit quote").quote === lid,"ambiguous logical quote is not mapped to another message");
  for(const ts of [0,253370764800,Math.floor(now/1000)+1]) {
    await store.write([{s:"inbox",k:ref,v:received(f,{id:ref,lid:id(),body:"guarded time",ts})}]);
    check(shown(await e.dm(f.conv),"guarded time").sent_at === new Date(now).toISOString(),"bad sent claim falls back to arrival");
  }
  e.stop();
}

// A delivered message and its chat-list clock use the same person-level
// status; retained device copies remain visible in the message details.
{
  const f = await fixture(), {e, store} = f;
  const first = id(), extra = id(), lid = id();
  const base = sent(f,{id:first,lid,body:"delivered with a lagging device",to:f.peerAddress,person:f.peer.person});
  await store.write([
    {s:"outbox",k:first,v:base},
    {s:"outbox",k:extra,v:{...base,id:extra,to:"peer/legacy",state:"waiting"}},
  ]);
  const waiting = async () => (await e.overview()).dms.find(d=>d.id===f.conv).waiting;
  check(await waiting()===0,"delivered to recipient despite extra device waiting");
  check(shown(await e.dm(f.conv),base.body).copies.some(c=>c.state==="waiting"),"lagging copy retained in details");
  await store.write([{s:"outbox",k:first,v:{...base,state:"waiting"}}]);
  check(await waiting()===1,"recipient without any delivered copy still counted");
  await store.write([
    {s:"outbox",k:first,v:base},
    {s:"outbox",k:extra,v:{...base,id:extra,to:"self/phone",person:e.me.person,own:true,state:"waiting"}},
  ]);
  check(await waiting()===0,"own linked-device sync does not restore waiting clock");
  e.stop();
}

// An open chat reads its signed root's membership once per view, not once
// per message (5,000 saved messages re-parsed it 5,000 times), and every
// message still offers the member's actions: react, and edit/delete on own.
{
  const f = await fixture(), {e, store} = f;
  const rootReads = async () => {
    const read = await e.readView(f.conv);
    let n = 0;
    read.convs = read.convs.map(c => c.id !== f.conv ? c : new Proxy(c, {get: (t, k) => { if (k === "root") n++; return t[k]; }}));
    return {view: await e.dm(f.conv, read), n};
  };
  const write = async count => { const ops = []; for (let i = 0; i < count; i++) { const k = id(); ops.push(i % 2 ? {s:"outbox",k,v:sent(f,{id:k,lid:k,body:"own "+k,to:f.peerAddress})} : {s:"inbox",k,v:received(f,{id:k,lid:k,body:"peer "+k})}); } await store.write(ops); };
  await write(2);
  const few = await rootReads();
  await write(40);
  // A plain read message needs no asynchronous file or proposal work.
  // In the list only the first and last previews need controls resolved.
  const calls = {};
  for (const name of ["formatAttachments", "proposalActions", "proposalProvenance", "controlsOn"]) {
    const original = e[name];
    calls[name] = 0;
    e[name] = function(...args) { calls[name]++; return original.apply(this, args); };
  }
  const many = await rootReads();
  check(!calls.formatAttachments && !calls.proposalActions && !calls.proposalProvenance,
    "plain messages skip empty file and proposal work: " + JSON.stringify(calls));
  calls.controlsOn = 0;
  const list = (await e.overview(false)).dms.find(row => row.id === f.conv);
  check(list.count === 42 && list.unread === 0 && calls.controlsOn <= 2,
    "only previews need controls in a read chat: " + calls.controlsOn);
  check(many.view.messages.length === 42 && few.n === many.n, "root reads do not grow with messages: " + few.n + " for 2, " + many.n + " for 42");
  check(many.view.messages.every(m => JSON.stringify(m.can) === JSON.stringify(m.body.startsWith("own ") ? ["react","edit","delete"] : ["react"])), "a member reacts to every message and edits or deletes only own");

  const route = "/api/dm?id=" + f.conv;
  const read = await e.readView(f.conv);
  const conversation = await e.dm(f.conv, read);
  const get = read.byConv.outbox.get.bind(read.byConv.outbox);
  read.byConv.outbox.get = id => {
    assert.notEqual(id, f.conv, "topic decoration must reuse this read's grouped copies");
    return get(id);
  };
  const decorated = await e.decorateChatTopics(conversation, read);
  const full = await e.api(route), latest = await e.api(route + "&limit=7");
  assert.deepEqual(decorated.messages, full.messages);
  assert.deepEqual(latest.messages, full.messages.slice(-7));
  assert.deepEqual(latest.main_topic, full.main_topic);
  check(latest.older && !latest.newer, "latest page ends at the newest saved message");
  const anchor = full.messages[5];
  const around = await e.api(route + "&limit=7&from=" + anchor.lid + "&offset=-3");
  assert.deepEqual(around.messages, full.messages.slice(2, 9));
  check(around.older && around.newer, "an anchored page has more rows on both sides");
  const unread = full.messages.find((m,i) => i >= 10 && m.body.startsWith("peer "));
  const raw = await store.get("inbox", unread.id);
  await store.write([{s:"inbox",k:unread.id,v:{...raw, read:false}}]);
  const changed = await e.api(route), opened = await e.api(route + "&limit=7");
  const at = changed.messages.findIndex(m => m.unread);
  check(at >= 10 && at < 35, "first unread is inside the retained conversation");
  assert.deepEqual(opened.messages, changed.messages.slice(at - 3, at + 4));
  e.stop();
}

// A sync update refreshes the list and the open chat together. A later read
// or a different sequence must still hit the exact conversation index.
{
  const f = await fixture(), {e, store} = f;
  const list = "/api/overview?topics=1", chat = "/api/dm?id=" + f.conv + "&group_refs=0";
  const add = async (body, conv = f.conv) => {
    const k = id();
    await store.write([{s:"inbox", k, v:received(f, {id:k,lid:k,conv,body})}]);
  };
  await add("selected");
  await add("unrelated", "f".repeat(64));
  const expected = await e.api(chat);
  const scoped = [], byConv = store.byConv, all = store.all;
  store.byConv = async (s, c) => { scoped.push(s); return byConv(s, c); };
  const [,joined] = await Promise.all([e.api(list), e.api(chat)]);
  assert.deepEqual(joined, expected);
  check(!shown(joined, "unrelated") && !scoped.length, "one read of the rows on a paired refresh");
  assert.deepEqual(await e.api(chat), expected);
  check(scoped.length === 2, "without an exclusive device lock every later tap reads the index");
  scoped.length = 0;

  let release;
  const pause = new Promise(resolve => { release = resolve; });
  store.all = async s => { const rows = await all(s); if (s === "inbox") await pause; return rows; };
  const previous = e.api(list);
  await add("later");
  const next = await e.api(chat);
  check(shown(next, "later") && scoped.length === 2, "a later read is independent of a blocked list");
  release();
  await previous;

  store.all = all;
  scoped.length = 0;
  const stale = e.api(list);
  e.changed();
  await Promise.all([stale, e.api(chat)]);
  check(scoped.length === 2, "a newer change in the same turn cannot join an old list");
  store.all = async s => { if (s === "inbox") throw Error("list unavailable"); return all(s); };
  const [failed, fallback] = await Promise.allSettled([e.api(list), e.api(chat)]);
  check(failed.status === "rejected" && fallback.status === "fulfilled" && shown(fallback.value, "later"),
    "a failed list read leaves scoped chat retrieval available");
  store.all = all;
  // Emulate the exclusive device tab with the same message-list reader.
  // Hold the raw rows for the duration of the test, independent of GC.
  const uncached = await e.api(chat);
  const lists = messageListReads({getAllKeys: async name => (await all(name)).map(r=>r.id)});
  store.messageLists = lists;
  const write = store.write;
  store.write = (ops, checks) => { lists.writing(ops); return write(ops, checks); };
  const rows = await Promise.all(["inbox","outbox"].map(name=>listMessages(store, name)));
  await e.api(list);
  scoped.length = 0;
  assert.deepEqual(await e.api(chat), uncached);
  check(!scoped.length, "first tap uses unchanged list rows");
  e.changed();
  const refreshed = await e.api(chat);
  check(refreshed.seq === e.seq && !scoped.length, "a preference refresh keeps only current raw messages");
  await add("new before notification");
  const latest = await e.api(chat);
  check(!scoped.length && shown(latest, "new before notification"), "the new message appears even before notification");
  check(!rows[0].some(r=>r.body==="new before notification"), "earlier reads stay untouched");
  lists.clear();
  assert.deepEqual(await e.api(chat), latest);
  check(scoped.length === 2, "a discarded list falls back to the conversation index");
  e.stop();
}

// The saved-device list can overlap the skin load, but a new message or
// failure before the first list must never freeze an obsolete snapshot.
{
  const f = await fixture(), {e, store} = f, all = store.all;
  const reads = [];
  let fail = false, release;
  const hold = new Promise(resolve => { release = resolve; });
  store.all = async name => {
    if (name === "inbox" || name === "outbox") reads.push(name);
    const rows = await all(name);
    if (name === "inbox") {
      if (fail) throw Error("startup read interrupted");
      await hold;
    }
    return rows;
  };
  e.prepareList();
  check(!reads.length, "no startup read without the exclusive device lock");
  store.messageMark = 0;
  e.prepareList();
  e.prepareList();
  assert.deepEqual(reads, ["inbox", "outbox"]);
  await e.api("/api/dm?id=" + f.conv + "&group_refs=0");
  const first = e.overview();
  release();
  await first;
  check(reads.length === 2, "first overview shares the startup read, independent chat is scoped");
  await e.overview();
  check(reads.length === 4, "startup read is consumed once");
  e.prepareList();
  const k = id();
  store.messageMark++;
  await store.write([{s:"inbox", k, v:received(f, {id:k, lid:k, conv:f.conv, body:"during startup"})}]);
  const current = async () => (await e.overview()).dms.find(d => d.id === f.conv).last;
  check(await current() === "during startup" && reads.length === 8, "an intervening write invalidates both startup reads");
  fail = true;
  e.prepareList();
  await Promise.resolve();
  fail = false;
  check(await current() === "during startup" && reads.length === 12, "failed preparation falls back to storage");
  e.prepareList();
  e.stop();
  check(!e.preparedList, "shutdown drops unused history");
}

// The chat list resolves edits, retractions and attention only for rows it
// shows: unread rows and the first and last previews. Read middle rows are
// skipped, yet counts, previews and unread rows match the open chat,
// including attention marks on read or own rows and a repeated id.
{
  const f = await fixture(), { e, store } = f, rows = [], at = (i) => now - 100000 + i * 1000;
  const inRow = (i, fields) => { const k = id(); rows.push({ s: "inbox", k, v: received(f, { id: k, lid: k, body: "in " + i, at: at(i), ts: Math.floor(at(i) / 1000), ...fields }) }); return k; };
  const outRow = (i) => { const k = id(); rows.push({ s: "outbox", k, v: sent(f, { id: k, lid: k, body: "out " + i, at: at(i), to: f.peerAddress }) }); return k; };
  const control = (ref, sub, payload, i) => { const k = id(); rows.push({ s: "inbox", k, v: { id: k, v: 3, control: true, conv: f.conv, from: f.peerAddress, fp: f.peer.fingerprint, person: f.peer.person, kind: "message", sub, ref: { id: ref, fingerprint: f.peer.fingerprint }, body: JSON.stringify(payload), at: at(i) + 1 } }); };
  const first = inRow(0), readEdited = inRow(1), unreadEdited = inRow(2, { read: false }), unreadGone = inRow(3, { read: false }), marked = inRow(4), own = outRow(5);
  const twin = id(); rows.push({ s: "inbox", k: twin, v: received(f, { id: twin, lid: twin, body: "twin", at: at(6), ts: Math.floor(at(6) / 1000) }) }, { s: "inbox", k: id(), v: received(f, { id: twin, lid: twin, body: "twin", at: at(6), ts: Math.floor(at(6) / 1000), read: false }) });
  for (let i = 7; i < 40; i++) inRow(i, { read: i % 3 !== 0 });
  const last = inRow(40);
  control(first, wire.SubRevision, { rev: 1, text: "first, edited" }, 0);
  control(readEdited, wire.SubRevision, { rev: 1, text: "read, edited" }, 1);
  control(unreadEdited, wire.SubRevision, { rev: 1, text: "unread, edited" }, 2);
  control(unreadGone, wire.SubRetraction, {}, 3);
  control(last, wire.SubRetraction, {}, 40);
  for (const [lid, fingerprint] of [[marked, f.peer.fingerprint], [own, e.fp]]) {
    const ref = { conv: f.conv, fingerprint, lid }, key = e.attentionKey(e.me.person, ref);
    rows.push({ s: "kv", k: key, v: { key, owner: e.me.person, ref, state: "unread", rev: 1, writer: e.fp } });
  }
  await store.write(rows);
  const open = (await e.dm(f.conv)).messages, d = (await e.overview(false)).dms.find((x) => x.id === f.conv);
  const want = open.filter((m) => m.unread && !m.deleted);
  check(d.unread === want.length && d.unread === 15, "list unread equals the open chat's: " + d.unread + " vs " + want.length);
  check(d.title === "first, edited" && d.last === "Message deleted", "first and last previews resolve edit and retraction: " + d.title + " / " + d.last);
  const page = await e.unreadPage(new URLSearchParams("limit=100")), listed = page.rows.filter((r) => r.conv === f.conv);
  check(listed.length === d.unread && !listed.some((r) => r.id === unreadGone), "unread rows exclude the retracted unread message");
  check([marked, own, twin].every((k) => listed.some((r) => r.id === k)), "attention marks on read and own rows, and the later unread copy, are listed");
  check(listed.find((r) => r.id === unreadEdited)?.preview === "unread, edited", "an unread row previews its edit");
  e.stop();
}

// Unrelated roots to one unrecovered person are still distinct DMs.
// The list shouldn't search the whole directory or wait on a transaction
// for each chat. Opening a DM and authority checks must use fresh state.
{
  const { e, store, conv, peer } = await fixture();
  const ids = [conv], ops = [];
  for (let i = 1; i < 20; i++) {
    const root = await wire.newRoot(e.keys, { person: e.me.person, roster: e.me.hash, address: e.address, fingerprint: e.fp }, { person: peer.person, roster: peer.hash });
    const id = await wire.rootID(root);
    ops.push({ s: "convs", k: id, v: { id, root: wire.rootJSON(root), peer: peer.person, created: root.created, creator: e.address } });
    ids.push(id);
  }
  await store.write(ops);
  const get = store.get.bind(store), family = e.continuityDMs.bind(e);
  const all = store.all.bind(store);
  let singles = 0, scans = 0, people = 0, chats = 0;
  store.all = s => {
    if (s === "persons") people++;
    if (s === "convs") chats++;
    return all(s);
  };
  store.get = (s, k) => {
    if (s === "kv" && /^(deleted-account|room-memberships)\//.test(k)) singles++;
    return get(s, k);
  };
  e.continuityDMs = (...args) => { scans++; return family(...args); };
  const first = await e.overview(false);
  assert.deepEqual(first.dms.map(d => d.id).sort(), ids.sort());
  check(first.dms.every(d => !d.frozen), "separate chats start unfrozen");
  check(people === 1 && chats === 1, "one directory snapshot per list");
  check(singles <= 1 && scans <= 1, "chat list should batch metadata and resolve DM families once, got " + singles + " single reads and " + scans + " scans");
  await store.write([{ s: "kv", k: "deleted-account/" + peer.person, v: { type: "deleted-account", person: peer.person } }]);
  e.changed();
  const next = await e.overview(false);
  check(next.dms.length === ids.length && next.dms.every(d => d.frozen), "account change visible on next list");
  people = chats = 0;
  check((await e.dm(conv)).frozen === next.dms[0].frozen, "open view agrees on account status");
  check(people === 1 && chats === 1, "one directory snapshot per chat");
  const checks = [];
  await e.convEvents(conv, checks);
  check(checks.some(c => c.s === "kv" && c.k === "room-memberships/" + conv), "authority validation retains its read guard");
  e.stop();
}

console.log("PASS messenger fields engine checks: " + checks);
