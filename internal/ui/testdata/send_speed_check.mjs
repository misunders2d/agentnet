// A browser send asks its relay no more than the desktop client does, and one
// slow device holds nobody else's copies. Actual engine, synthetic transport.
import assert from "node:assert/strict";
import { Engine, HubError, memoryStore } from "../static/engine.mjs";
import * as wire from "../static/wire.mjs";
const now = 1790000000123, base = "https://synthetic.invalid";
const json = (v, status = 200) => new Response(JSON.stringify(v), { status });
const gate = () => { let open; const wait = new Promise((r) => { open = r; }); return { wait, open }; };
const until = async (ok, why) => { for (let i = 0; i < 400; i++) { if (ok()) return; await new Promise((r) => setTimeout(r, 5)); } throw Error("never happened: " + why); };
const pause = () => new Promise((r) => setTimeout(r, 30));
const isProfile = (p) => p.endsWith("/profile"), isChain = (p) => p.endsWith("/chain");
// What a member list starts besides is not part of what these count.
const quiet = (e) => { for (const f of ["refreshTyping", "fillListed", "retryHeld", "refreshContinuity", "reconcileRevokedRecipients", "finishGroupAdminAsks", "retryPendingReceives", "flushReceipts"]) e[f] = async () => {}; };

// ---- the profile cache
{
  const gets = [];
  let answer = async (p) => json({ asked: p });
  const e = new Engine({ store: memoryStore(), base, now: () => now, fetch: async (url) => { const p = new URL(url).pathname; gets.push(p); return answer(p); } });
  e.keys = await wire.newKeys(); e.address = "self/phone"; quiet(e); e.flushOutbox = async () => {};
  const asks = async (fn) => { gets.length = 0; await fn(); return gets.length; };
  const members = (m = { members: [] }) => e.dispatch("members", typeof m === "string" ? m : JSON.stringify(m));
  const read = () => e.profile("bob/desk");

  assert.equal(await asks(async () => { await read(); await read(); }), 2, "no stream: every read asks");
  await members();
  assert.equal(await asks(async () => { assert.deepEqual(await read(), await read()); }), 1, "a complete list: asked once");
  assert.equal(await asks(() => e.profile("bob/phone")), 1, "each device its own");
  assert.equal(await asks(async () => { await e.profile("bob/desk", {}); await e.profile("bob/desk", {}); }), 2, "an admission always asks");
  assert.equal(await asks(read), 0, "and changes nothing kept");
  await members();
  assert.equal(await asks(read), 1, "every list drops what was kept");
  for (const [m, why] of [[{ members: [], truncated: true }, "truncated"], ["not JSON", "unreadable"]]) {
    await members(); await read(); await members(m);
    assert.equal(await asks(async () => { await read(); await read(); }), 2, why + " list: nothing is kept");
  }
  await members(); await read(); e.stop();
  assert.equal(await asks(async () => { await read(); await read(); }), 2, "stopped: nothing is kept");

  // Concurrent reads share one request.
  await members();
  let hold = gate(); answer = async (p) => { await hold.wait; return json({ asked: p }); };
  gets.length = 0;
  const three = [read(), read(), read()];
  await until(() => gets.length === 1, "the shared request"); await pause();
  assert.equal(gets.length, 1, "concurrent reads of one device share a request");
  hold.open();
  const [a, b, c] = await Promise.all(three); assert.ok(a === b && b === c); assert.equal(await asks(read), 0);

  // A read a list overtook is not kept, nor does it end the newer one's sharing.
  await members();
  const old = gate(), fresh = gate(); let n = 0;
  answer = async () => { const mine = ++n; await (mine === 1 ? old : fresh).wait; return json({ n: mine }); };
  const first = read(); await until(() => n === 1, "the first read");
  await members();
  const second = read(); await until(() => n === 2, "the read after the list");
  old.open(); assert.equal((await first).n, 1);
  const third = read(); await pause(); assert.equal(n, 2, "the newer read is still shared");
  fresh.open(); assert.equal((await second).n, 2); assert.equal((await third).n, 2);
  assert.equal((await read()).n, 2, "only the newer answer is kept"); assert.equal(n, 2);

  // Errors are never kept.
  await members();
  answer = async () => json({ error: "busy" }, 503);
  assert.equal(await asks(async () => { const both = await Promise.allSettled([read(), read()]); assert.ok(both.every((x) => x.status === "rejected")); await assert.rejects(read()); }), 2, "an error is shared, never kept");
  answer = async (p) => json({ asked: p });
  assert.equal(await asks(async () => { await read(); await read(); }), 1);

  // The stream itself: kept from its first list, dropped as it opens and ends.
  let push; const started = gate();
  e.onConnect = async () => {};
  answer = async (p) => p === "/v1/stream" ? new Response(new ReadableStream({ start(ctrl) { push = ctrl; started.open(); } }), { headers: { "Agentnet-Members": "1" } }) : json({ asked: p });
  e.resetProfileCache(true); await read();
  const stream = e.streamOnce();
  await started.wait; await until(() => e.connected, "the stream");
  assert.equal(await asks(async () => { await read(); await read(); }), 2, "open without a list yet: nothing is kept");
  push.enqueue(new TextEncoder().encode('event: members\ndata: {"members":[]}\n\n'));
  await until(() => e.members.current, "the list"); await pause();
  assert.equal(await asks(async () => { await read(); await read(); }), 1, "kept while it lasts");
  push.close(); await stream;
  assert.equal(await asks(async () => { await read(); await read(); }), 2, "disconnected: nothing is kept");
}

// ---- a DM to three devices, and which rosters a send reads again
{
  const device = async (address) => { const keys = await wire.newKeys(), pub = await wire.publicEntry(keys, address); return { address, keys, pub, fp: await wire.fingerprint(pub), session: wire.newID() }; };
  const person = async (label, ...addresses) => {
    const devices = []; for (const x of addresses) devices.push(await device(x));
    let roster = await wire.newRoster(devices[0].keys, devices[0].address, label); const steps = [roster];
    for (const d of devices.slice(1)) {
      const join = await wire.joinConsent(d.keys, d.address, roster.person, roster.seq + 1, await wire.rosterHash(roster));
      roster = await wire.nextRoster(devices[0].keys, devices[0].address, roster, [...roster.devices, d.pub], join); steps.push(roster);
    }
    return { devices, roster, steps };
  };
  const me = await person("Me", "self/phone", "self/desk"), bob = await person("Bob", "bob/desk", "bob/phone");
  const others = [me.devices[1], ...bob.devices], profiles = new Map(), gets = [], posts = [];
  const e = new Engine({ store: memoryStore(), base, now: () => now, fetch: async (url, o = {}) => {
    const p = new URL(url).pathname; if (o.method === "GET") gets.push(p);
    if (p === "/v1/version") return json({ features: ["env2", "env3", "person2", "caps", "notify1"], realm_id: "a".repeat(32) });
    if (isProfile(p)) return json(profiles.get(p.slice(11, -8)));
    if (isChain(p)) return json({ records: [], more: false });
    if (p === "/v1/messages") { posts.push(wire.parseEnvelope(o.body)); return json({ state: "custody" }); }
    throw Error("unexpected synthetic request " + p);
  } });
  Object.assign(e, { keys: me.devices[0].keys, address: "self/phone", fp: me.devices[0].fp, connected: true }); quiet(e);
  e.me = await e.personRecord(me.steps, "self", null);
  const peer = await e.personRecord(bob.steps, "pinned", null);
  const root = await wire.newRoot(e.keys, { person: e.me.person, roster: e.me.hash, address: e.address, fingerprint: e.fp }, { person: peer.person, roster: peer.hash }), conv = await wire.rootID(root);
  await e.store.write([{ s: "kv", k: "identity", v: { keys: e.keys, address: e.address, fingerprint: e.fp } }, { s: "kv", k: "person", v: e.me }, { s: "persons", k: peer.person, v: peer },
    { s: "convs", k: conv, v: { id: conv, root: wire.rootJSON(root), peer: peer.person, created: 1, creator: e.address } }]);
  await e.pinDevices(e.me); await e.pinDevices(peer);
  for (const d of others) profiles.set(d.address, { person: JSON.parse(wire.rosterJSON(d.address.startsWith("bob/") ? bob.roster : me.roster)), live: true, sessions: [d.session],
    caps: [JSON.parse(wire.capsJSON(await wire.newCaps(d.keys, d.address, d.session, [wire.CapEnv2, wire.CapPerson, wire.CapControl])))] });

  const listed = (p, devices) => devices.map((d) => ({ address: d.address, presence: "connected", person: { id: p.person, seq: p.seq, hash: p.hash } }));
  const everyone = () => [...listed(e.me, me.devices), ...listed(peer, bob.devices)];
  const members = (m) => e.dispatch("members", JSON.stringify(m));
  const send = async (body) => {
    gets.length = 0; posts.length = 0;
    await e.sendDM({ conv, body }); while (e.outboxPass) await e.outboxPass;
    assert.deepEqual(posts.map((x) => x.to).sort(), others.map((d) => d.address).sort(), body + " reaches every device");
    return { profiles: gets.filter(isProfile).length, chains: gets.filter(isChain).length };
  };
  assert.deepEqual(await send("no list yet"), { profiles: 3, chains: 2 }, "without a list every send asks");
  assert.deepEqual(await send("still no list"), { profiles: 3, chains: 2 });
  await members({ members: everyone() }); while (e.outboxPass) await e.outboxPass;
  assert.deepEqual(await send("first after a list"), { profiles: 3, chains: 0 }, "each device's profile once");
  assert.deepEqual(await send("warm"), { profiles: 0, chains: 0 }, "a warm send asks nothing more");

  // refreshPeople alone: exactly what the list proves current is not read.
  const reads = async (people) => { gets.length = 0; await e.refreshPeople(people); return gets.filter(isChain).length; };
  assert.equal(await reads([peer, e.me, peer, null]), 0);
  for (const [patch, why] of [[{ seq: peer.seq + 1 }, "newer step"], [{ hash: "0".repeat(64) }, "another record at that step"]])
    assert.equal(await reads([{ ...peer, ...patch }]), 1, why);
  e.members.list[3].person.seq++;
  assert.equal(await reads([peer, e.me]), 1, "one of their devices listed differently reads that person only");
  e.members.list = everyone().slice(0, 2);
  assert.equal(await reads([peer, e.me]), 1, "someone not listed");
  e.members.list = [null, { address: "x/y" }, ...everyone()];
  assert.equal(await reads([peer, e.me]), 0, "entries without a person say nothing");
  assert.equal(e.listedPerson({ ...peer, state: "conflict" }), false, "a frozen person is never current"); assert.equal(e.listedPerson(null), false);
  e.members.truncated = true; assert.equal(await reads([peer, e.me]), 2, "truncated"); e.members.truncated = false;
  e.members.current = false; assert.equal(await reads([peer, e.me]), 2, "disconnected"); e.members.current = true;
  gets.length = 0; await e.refreshPerson(peer); assert.equal(gets.filter(isChain).length, 1, "refreshPerson itself always reads");
  let failures = 0; e.members.current = false; e.chain = async () => { throw new HubError(0, "", "offline"); };
  await e.refreshPeople([peer], () => { failures++; }); assert.equal(failures, 1, "a failed read is still the caller's");
}

// ---- the live lane: four recipients at once, each one's copies in order
{
  const keys = await wire.newKeys(), me = await wire.publicEntry(keys, "self/phone"), held = new Map(), started = [];
  let running = 0, most = 0;
  const e = new Engine({ store: memoryStore(), base, now: () => now, fetch: async (url, o) => {
    assert.equal(new URL(url).pathname, "/v1/messages");
    const { id } = wire.parseEnvelope(o.body); started.push(id); most = Math.max(most, ++running);
    const g = gate(); held.set(id, g); await g.wait; running--;
    return json({ state: "custody" });
  } });
  e.keys = keys; e.address = me.address; e.fp = await wire.fingerprint(me); e.connected = true;
  const pubs = new Map();
  for (const x of "abcdefg") {
    const to = x + "/desk", pub = await wire.publicEntry(await wire.newKeys(), to), fingerprint = await wire.fingerprint(pub);
    pubs.set(to, { pub, fingerprint }); await e.store.write([{ s: "pins", k: to, v: { address: to, json: wire.marshalPublic(pub), fingerprint, pending: null } }]);
  }
  let order = 0;
  const queue = async (x) => {
    const to = x + "/desk", id = wire.newID(), { pub, fingerprint } = pubs.get(to);
    const envelope = await wire.seal({ v: 1, id, from: e.address, to, kind: "message", ts: 1, body: x }, keys, pub);
    await e.store.write([{ s: "outbox", k: id, v: { v: 1, id, to, kind: "message", body: x, fp: fingerprint, recipient_fp: fingerprint, envelope, at: 1, send_order: ++order, state: "queued" } }]);
    return id;
  };
  const state = async (id) => (await e.store.get("outbox", id)).state;
  const a1 = await queue("a"), a2 = await queue("a"), b = await queue("b"), c = await queue("c"), d = await queue("d"), f = await queue("f");
  let done = false;
  const flush = e.flushOutbox().then(() => { done = true; });
  await until(() => started.length === 4, "four posts at once"); await pause();
  assert.deepEqual([...started].sort(), [a1, b, c, d].sort(), "four recipients at once, oldest first; a's second copy waits for its first");
  held.get(c).open();
  await until(() => started.length === 5, "the freed slot"); assert.equal(started[4], f, "a free slot takes the next recipient, not a busy one's copy");
  held.get(d).open(); held.get(f).open(); await until(() => running === 2, "two posts end"); await pause();
  const g = await queue("g"), b2 = await queue("b"); e.flushOutbox().catch(() => {});
  await until(() => started.length === 6, "a wake"); await pause();
  assert.deepEqual(started.slice(5), [g], "a wake starts a new copy at once, unless its device is busy");
  assert.equal(done, false, "a flush resolves only after every post it started");
  held.get(a1).open(); await until(() => started.length === 7, "a's second copy"); assert.equal(started[6], a2);
  assert.equal(await state(a1), "custody", "after its first was handed over");
  held.get(b).open(); await until(() => started.length === 8, "b's second copy"); assert.equal(started[7], b2);
  held.get(g).open(); held.get(b2).open(); await pause(); assert.equal(done, false);
  held.get(a2).open(); await flush;
  for (const id of [a1, a2, b, c, d, f, g, b2]) assert.equal(await state(id), "custody");
  assert.equal(most, 4); assert.equal(new Set(started).size, 8, "each copy posted once");

  // A dropped connection starts nothing more; what is in flight still ends first.
  const h1 = await queue("a"), h2 = await queue("a"), from = started.length; let dropped = false;
  const drop = e.flushOutboxLane(false).then(() => { dropped = true; });
  await until(() => started.length === from + 1, "the post"); e.connected = false; await pause(); assert.equal(dropped, false);
  held.get(h1).open(); await drop; assert.equal(await state(h2), "queued"); assert.equal(started.length, from + 1); e.connected = true;

  // A copy that breaks the pass stops new ones, after the others end.
  await e.store.write([{ s: "outbox", k: h2, v: undefined }]);
  const x = await queue("a"), y = await queue("b"), later = await queue("a"), post = e.post.bind(e); let broken = false;
  e.post = (rec, o) => rec.id === x ? Promise.reject(Error("storage broke")) : post(rec, o);
  const breaks = e.flushOutboxOnce(false).catch((err) => { broken = err.message; });
  await until(() => held.has(y), "the other post"); await pause(); assert.equal(broken, false);
  held.get(y).open(); await breaks; assert.equal(broken, "storage broke"); assert.equal(await state(y), "custody"); assert.equal(await state(later), "queued"); assert.ok(!held.has(later));
  e.post = post; await e.store.write([x, later].map((k) => ({ s: "outbox", k, v: undefined })));

  // So does storage that cannot be read for the next copy.
  const z = await queue("a"), states = e.store.outboxStates; broken = false;
  e.store.outboxStates = (...args) => started.includes(z) ? Promise.reject(Error("storage closed")) : states(...args);
  const closes = e.flushOutboxOnce(false).catch((err) => { broken = err.message; });
  await until(() => held.has(z), "its post"); e.outboxWake(); await pause(); assert.equal(broken, false);
  held.get(z).open(); await closes; assert.equal(broken, "storage closed"); assert.equal(await state(z), "custody");
  e.store.outboxStates = states;

  // The sync lane stays one at a time.
  let syncRunning = 0, syncMost = 0; const synced = [];
  e.post = async (rec) => { syncMost = Math.max(syncMost, ++syncRunning); await pause(); syncRunning--; synced.push(rec.to); await e.store.write([{ s: "outbox", k: rec.id, v: { ...rec, state: "custody" } }]); };
  for (const to of ["c/desk", "a/desk", "b/desk"]) { const id = wire.newID(), { fingerprint } = pubs.get(to); await e.store.write([{ s: "outbox", k: id, v: { v: 1, id, to, sub: wire.SubReadSync, aside: true, fp: fingerprint, recipient_fp: fingerprint, at: ++order, state: "queued" } }]); }
  await e.flushOutbox();
  assert.deepEqual(synced, ["c/desk", "a/desk", "b/desk"]); assert.equal(syncMost, 1);

  // postAll (controls/clears): up to four distinct recipients at once, each recipient's copies in order.
  let parRunning = 0, parMost = 0; const parOrder = [], parGates = new Map();
  e.post = async (rec) => { parMost = Math.max(parMost, ++parRunning); parOrder.push(rec.id); const g = gate(); parGates.set(rec.id, g); await g.wait; parRunning--; };
  const pRecs = [{ id: "a1", to: "a/desk" }, { id: "a2", to: "a/desk" }, { id: "b1", to: "b/desk" }, { id: "c1", to: "c/desk" }, { id: "d1", to: "d/desk" }, { id: "e1", to: "e/desk" }];
  const allP = e.postAll(pRecs);
  await until(() => parOrder.length === 4, "postAll four recipients at once"); await pause();
  assert.deepEqual([...parOrder].sort(), ["a1", "b1", "c1", "d1"], "postAll keeps a2 behind a1");
  parGates.get("a1").open();
  await until(() => parOrder.length === 5, "a2 starts once a1 ends");
  assert.equal(parOrder[4], "a2");
  for (const id of ["a2", "b1", "c1", "d1"]) parGates.get(id).open();
  await until(() => parOrder.length === 6, "e1 takes freed slot");
  parGates.get("e1").open();
  await allP;
  assert.equal(parMost, 4);

  // listedKey: skips GET /v1/agents/... when current list names the pinned device and person; falls back on admission/disconnect/truncation/mismatch.
  let dirGets = 0;
  const k = await wire.newKeys(), pub = await wire.publicEntry(k, "peer/desk"), fp = await wire.fingerprint(pub);
  const peerRec = { person: "p1", seq: 2, hash: "h2", state: "pinned", devices: [{ address: "peer/desk", fingerprint: fp }] };
  await e.store.write([{ s: "persons", k: "p1", v: peerRec }, { s: "pins", k: "peer/desk", v: { address: "peer/desk", json: wire.marshalPublic(pub), fingerprint: fp, pending: null } }]);
  e.directory = async () => { dirGets++; return { pub, fingerprint: fp, json: wire.marshalPublic(pub), revoked: false }; };
  e.members = { listed: "listed", current: true, at: now, truncated: false, list: [{ address: "peer/desk", person: { id: "p1", seq: 2, hash: "h2" } }] };
  assert.equal((await e.sendKey("peer/desk")).fingerprint, fp); assert.equal(dirGets, 0, "listedKey skips directory GET");
  assert.equal((await e.sendKey("peer/desk", { checks: [] })).fingerprint, fp); assert.equal(dirGets, 1, "admission bypasses listedKey");
  e.members.truncated = true; await e.sendKey("peer/desk"); assert.equal(dirGets, 2, "truncated bypasses listedKey"); e.members.truncated = false;
  e.members.current = false; await e.sendKey("peer/desk"); assert.equal(dirGets, 3, "disconnected bypasses listedKey"); e.members.current = true;
  e.members.list = [{ address: "peer/desk", person: { id: "p1", seq: 3, hash: "h3" } }];
  await e.sendKey("peer/desk"); assert.equal(dirGets, 4, "newer seq bypasses listedKey");

  // Duplicate address entries, local revocation record, and TOCTOU list swap during store.get all fail closed.
  e.members.list = [{ address: "peer/desk", person: { id: "p1", seq: 2, hash: "h2" } }, { address: "peer/desk", person: { id: "p1", seq: 2, hash: "h2" } }];
  await e.sendKey("peer/desk"); assert.equal(dirGets, 5, "duplicate address entry bypasses listedKey");
  e.members.list = [{ address: "peer/desk", person: { id: "p1", seq: 2, hash: "h2" } }];
  await e.store.write([{ s: "kv", k: "revoked-device/peer/desk/" + fp, v: true }]);
  await e.sendKey("peer/desk"); assert.equal(dirGets, 6, "local revoked-device record bypasses listedKey");
  await e.store.write([{ s: "kv", k: "revoked-device/peer/desk/" + fp, v: undefined }]);
  const origGet = e.store.get.bind(e.store);
  e.store.get = async (s, key) => {
    if (s === "persons" && key === "p1") e.members = { ...e.members, list: [{ address: "peer/other", person: { id: "p1", seq: 2, hash: "h2" } }] };
    return origGet(s, key);
  };
  await e.sendKey("peer/desk"); assert.equal(dirGets, 7, "TOCTOU members swap during store.get fails closed");
  e.store.get = origGet;

  // stop(), offline(), resume() on connected stream, and malformed members payload all synchronously clear currency & profileCache.
  const arm = () => { e.members = { listed: "listed", current: true, at: now, truncated: false, list: [{ address: "peer/desk", person: { id: "p1", seq: 2, hash: "h2" } }] }; e.resetProfileCache(true); };
  arm(); e.stop(); assert.equal(e.members.current, false, "stop clears members.current"); assert.equal(e.profileCache.active, false, "stop clears profileCache");
  arm(); e.offline(); assert.equal(e.members.current, false, "offline clears members.current"); assert.equal(e.profileCache.active, false, "offline clears profileCache");
  arm(); e.running = true; e.connected = true; e.streamHeard = 0; e.resumedAt = 0; e.resume(true);
  assert.equal(e.members.current, false, "resume on silent connected stream clears members.current"); assert.equal(e.profileCache.active, false, "resume clears profileCache");
  e.running = false; e.connected = false;
  arm(); await e.dispatch("members", JSON.stringify({ members: "bad" }));
  assert.equal(e.members.current, false, "non-array members fails closed"); assert.equal(e.profileCache.active, false, "non-array members disables profileCache");
}
console.log("PASS send speed checks");
