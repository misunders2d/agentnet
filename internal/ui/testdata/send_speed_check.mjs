// A browser send asks its relay no more than the desktop client does, and one
// slow device holds nobody else's copies. Actual engine, synthetic transport.
import assert from "node:assert/strict";
import { Engine, HubError, memoryStore } from "../static/engine.mjs";
import * as wire from "../static/wire.mjs";
const now = 1790000000123, base = "https://synthetic.invalid";
const json = (v, status = 200) => new Response(JSON.stringify(v), { status });
const gate = () => { let open; const wait = new Promise((r) => { open = r; }); return { wait, open }; };
const until = async (ok, why) => { for (let i = 0; i < 400; i++) { if (ok()) return; await new Promise((r) => setTimeout(r, 5)); } throw Error("never happened: " + why); };
const untilStored = async (ok, why) => { for (let i = 0; i < 400; i++) { if (await ok()) return; await new Promise((r) => setTimeout(r, 5)); } throw Error("never happened: " + why); };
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
  let hold = null, posting = 0; // a closed gate holds every POST of a copy: the network has not answered
  const e = new Engine({ store: memoryStore(), base, now: () => now, fetch: async (url, o = {}) => {
    const p = new URL(url).pathname; if (o.method === "GET") gets.push(p);
    if (p === "/v1/version") return json({ features: ["env2", "env3", "person2", "caps", "notify1"], realm_id: "a".repeat(32) });
    if (isProfile(p)) return json(profiles.get(p.slice(11, -8)));
    if (isChain(p)) return json({ records: [], more: false });
    if (p === "/v1/messages") { posting++; if (hold) await hold.wait; posts.push(wire.parseEnvelope(o.body)); return json({ state: "custody" }); }
    if (p === "/v1/blobs") return json({ state: "stored" });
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

  // ---- a send never reads the whole outbox (which keeps file ciphertext)
  {
    const all = e.store.all.bind(e.store); let scans = 0;
    e.store.all = async (s) => { if (s === "outbox") scans++; return all(s); };
    const sent = async (body) => (await e.store.byConv("outbox", conv)).filter((r) => r.body === body);
    const sendOnly = async (fields) => { scans = 0; await e.sendDM({ conv, ...fields }); const n = scans; while (e.outboxPass) await e.outboxPass; return n; };
    const ct = new Uint8Array(4096), far = now + 50000, fill = [];
    for (let i = 0; i < 1500; i++) { const id = wire.newID(); fill.push({ s: "outbox", k: id, v: { v: 1, id, to: "x/y", kind: "message", body: "old", at: 1, send_order: i === 7 ? far : i, state: "custody", files: [{ ct }] } }); }
    await e.store.write([...fill, { s: "kv", k: "outbox-send-order", v: undefined }]); e.outboxOrderSeen = 0; // a store from before the order mark
    assert.equal(await sendOnly({ body: "legacy mark" }), 1, "a store without the mark is read once");
    assert.ok((await sent("legacy mark")).every((r) => r.send_order > far), "and orders after everything kept");
    const mark = await e.store.get("kv", "outbox-send-order");
    assert.equal(mark, Math.max(...(await sent("legacy mark")).map((r) => r.send_order)), "the mark is written with the rows");
    assert.equal(await sendOnly({ body: "bounded" }), 0, "a send reads no whole outbox");
    assert.ok((await sent("bounded")).every((r) => r.send_order > mark));
    const clock = e.now; e.now = () => now - 100000; e.outboxOrderSeen = 0; // a reload with an earlier clock
    assert.equal(await sendOnly({ body: "after reload" }), 0);
    const before = Math.max(...(await sent("bounded")).map((r) => r.send_order));
    assert.ok((await sent("after reload")).every((r) => r.send_order > before), "order survives a reload and an earlier clock");
    e.now = clock;
    const id = wire.newID();
    assert.equal(await sendOnly({ id, body: "exact id" }), 0);
    scans = 0; await assert.rejects(e.sendDM({ conv, id, body: "exact id again" }), /already kept here/, "a duplicate send id is still refused"); assert.equal(scans, 0);
    assert.equal((await sent("exact id again")).length, 0);
    await e.store.write(fill.map(({ k }) => ({ s: "outbox", k, v: undefined })));
    e.store.all = all;
  }

  // ---- reactions, edits and deletions return after the local write, not after the network
  {
    const bounded = (p, why) => Promise.race([p, new Promise((_, no) => setTimeout(() => no(Error(why + " waited for the network")), 1000))]);
    hold = gate(); posts.length = 0;
    await e.sendDM({ conv, body: "pending turn" });
    await until(() => e.outboxPass, "the held pass");
    let turnID = "";
    const shown = async () => (await e.dm(conv)).messages.find((m) => turnID ? m.id === turnID : m.body === "pending turn");
    const turn = await shown(); turnID = turn.id;
    assert.ok(["queued", "custody"].includes(turn.state) && posts.length === 0, "the turn is still pending");
    assert.deepEqual(turn.can, ["react", "edit", "delete"], "a pending outgoing turn can be edited and deleted");
    let changes = 0; const changed = e.changed.bind(e); e.changed = (...a) => { changes++; return changed(...a); };
    const ctl = async (what, x) => { const n = changes, r = await bounded(e.messageControl(what, { conv, id: turnID, dir: "out", ...x }), what); assert.equal(r.state, "queued", what + " is kept, not yet handed over"); assert.ok(changes > n, what + " shows at once"); return r; };
    await ctl("react", { emoji: "👍" });
    await ctl("react", { emoji: "👍", remove: true });
    assert.deepEqual((await shown()).reactions || [], [], "the toggle shows at once");
    await ctl("edit", { text: "pending turn, edited" });
    const edited = await shown(); assert.ok(edited.edited && edited.text === "pending turn, edited", "the edit shows at once");
    await ctl("delete", {});
    assert.ok((await shown()).deleted, "the deletion shows at once");
    assert.equal(posts.length, 0, "nothing reached the relay yet");
    e.changed = changed;
    const controls = (await e.store.byConv("outbox", conv)).filter((r) => r.control && r.ref?.id === turn.lid);
    assert.equal(controls.length, 4 * others.length, "four controls, one copy per device");
    hold.open(); hold = null;
    await until(() => posts.length >= 5 * others.length, "the background flush"); while (e.outboxPass) await e.outboxPass; await pause();
    for (const r of controls) assert.equal((await e.store.get("outbox", r.id)).state, "custody", "every control copy is handed over");
    const made = new Set(controls.map((r) => r.id)); // the edit's words are blanked locally by the later deletion
    for (const d of others) {
      const order = posts.filter((x) => x.to === d.address && made.has(x.id)).map((x) => controls.find((r) => r.id === x.id));
      assert.deepEqual(order.map((r) => r.sub + ":" + r.body), ["reaction:" + JSON.stringify({ emoji: "👍", op: "add", n: 1 }), "reaction:" + JSON.stringify({ emoji: "👍", op: "remove", n: 2 }), "revision:", "retraction:{}"], d.address + " gets one message's controls in the order they were made");
    }
  }

  // ---- a send the page names by its logical id: an edit or deletion made
  // while it is being stored applies to it once stored (W1 queued-send contract)
  {
    const id = wire.newID(), sending = e.sendDM({ conv, id, body: "logical" });
    const edit = e.messageControl("edit", { conv, id, dir: "out", text: "logical, edited" });
    await sending; await edit;
    const shown = async () => (await e.dm(conv)).messages.find((m) => m.lid === id);
    const view = await shown(); assert.ok(view.edited && view.text === "logical, edited", "an edit made while storing applies");
    await e.messageControl("delete", { conv, id, dir: "out" });
    assert.ok((await shown()).deleted, "a stored send is deleted by its logical id");
    await assert.rejects(e.messageControl("edit", { conv, id: wire.newID(), dir: "out", text: "x" }), /No such controllable message/, "an unknown id is still refused");
    while (e.outboxPass) await e.outboxPass;
  }

  // ---- each device's copy of a file is encrypted to that device, several at once
  {
    const flush = e.flushOutbox, seal = e.sealFiles; let inFlight = 0, most = 0;
    e.flushOutbox = async () => {};
    e.sealFiles = async function (...a) { most = Math.max(most, ++inFlight); await pause(); try { return await seal.apply(this, a); } finally { inFlight--; } };
    const bytes = new TextEncoder().encode("attachment ".repeat(200));
    await e.sendDM({ conv, body: "with a file", files: [{ name: "a.txt", bytes }] });
    assert.ok(most > 1, "devices' files are encrypted at once, not one after another");
    const rows = (await e.store.byConv("outbox", conv)).filter((r) => r.body === "with a file");
    assert.deepEqual(rows.map((r) => r.to).sort(), others.map((d) => d.address).sort());
    for (const r of rows) {
      const d = others.find((x) => x.address === r.to), f = r.files[0];
      assert.deepEqual(await wire.decryptFile(f.ct, f.attachment, d.keys), bytes, r.to + " opens its own copy");
      for (const x of others.filter((x) => x !== d)) await assert.rejects(wire.decryptFile(f.ct, f.attachment, x.keys), "no other device opens it");
    }
    assert.equal(new Set(rows.map((r) => r.files[0].attachment.blob.id)).size, rows.length, "each copy its own blob");
    await e.store.write(rows.map((r) => ({ s: "outbox", k: r.id, v: undefined })));
    // The pool: at most four devices at once, every copy taken in turn.
    inFlight = 0; most = 0;
    const many = []; for (let i = 0; i < 9; i++) { const keys = await wire.newKeys(), address = "many/d" + i, pub = await wire.publicEntry(keys, address); many.push({ address, keys, fingerprint: await wire.fingerprint(pub), pub }); }
    await e.store.write(many.map((d) => ({ s: "pins", k: d.address, v: { address: d.address, json: wire.marshalPublic(d.pub), fingerprint: d.fingerprint, pending: null } })));
    const sealer = e.attachmentSealer([{ name: "b.txt", bytes }], many), pins = await e.store.getMany("pins", many.map((d) => d.address));
    const copies = []; for (const pin of pins.reverse()) copies.push(await sealer.take(pin));
    assert.equal(most, 4, "at most four at once, and four when there are: " + most);
    for (const [i, pin] of pins.entries()) { const d = many.find((x) => x.address === pin.address), f = copies[i][0]; assert.deepEqual(await wire.decryptFile(f.ct, f.attachment, d.keys), bytes); }
    // Exactly four devices: four at once (the pool's size is not recounted as it starts them).
    inFlight = 0; most = 0;
    const four = e.attachmentSealer([{ name: "c.txt", bytes }], many.slice(0, 4));
    await Promise.all((await e.store.getMany("pins", many.slice(0, 4).map((d) => d.address))).map((pin) => four.take(pin)));
    assert.equal(most, 4, "four devices, four at once: " + most);
    // Keys not prefetched are sealed by the same pool of four, never all at once.
    inFlight = 0; most = 0;
    const late = e.attachmentSealer([{ name: "d.txt", bytes }], []);
    await Promise.all((await e.store.getMany("pins", many.map((d) => d.address))).map((pin) => late.take(pin)));
    assert.equal(most, 4, "late keys share the pool: " + most);
    await e.store.write(many.map((d) => ({ s: "pins", k: d.address, v: undefined })));
    e.flushOutbox = flush; e.sealFiles = seal;
  }

  // ---- MEL-926: finished reminders, newest first, beside pending ones
  {
    let clock = now; const time = e.now; e.now = () => clock;
    const sync = e.syncReminders; e.syncReminders = async () => {};
    const ids = [];
    for (const body of ["remind done", "remind cancelled", "remind pending"]) { await e.sendDM({ conv, body }); ids.push((await e.store.byConv("outbox", conv)).find((r) => r.body === body).id); }
    while (e.outboxPass) await e.outboxPass;
    const due = Math.floor(now / 1000) + 3600;
    for (const id of ids) { clock += 10; await e.reminderChange({ id, due }); }
    clock += 10; await e.reminderChange({ id: ids[0] }, "done");
    clock += 10; await e.reminderChange({ id: ids[1] }, "cancelled");
    const history = await e.reminderHistory(), pending = await e.reminders();
    assert.deepEqual(history.map((r) => [r.message, r.state]), [[ids[1], "cancelled"], [ids[0], "done"]], "newest change first");
    assert.deepEqual(Object.keys(history[0]).sort(), ["conv", "due", "ended", "from", "message", "revision", "state", "title", "updated"]);
    assert.equal(history[0].updated, new Date(history[0].revision).toISOString()); assert.equal(history[0].title, "remind cancelled"); assert.equal(history[0].conv, conv);
    assert.deepEqual(pending.map((r) => r.message), [ids[2]], "reminders stay pending only");
    assert.equal((await e.reminderHistory(1)).length, 1, "bounded");
    const overview = await e.overview();
    assert.deepEqual(overview.reminder_history.map((r) => r.message), [ids[1], ids[0]]); assert.deepEqual(overview.reminders.map((r) => r.message), [ids[2]]);
    // History reads each original by its exact key: no whole chat, no whole store.
    {
      const counted = [], undo = ["all", "byConv", "byThreadPeer"].map((n) => { const f = e.store[n]; e.store[n] = async (st, ...a) => { if (st === "inbox" || st === "outbox") counted.push(n + ":" + st); return f.call(e.store, st, ...a); }; return () => { e.store[n] = f; }; });
      const again = await e.reminderHistory(); undo.forEach((u) => u());
      assert.deepEqual(counted, [], "no conversation or store is read whole for history");
      assert.deepEqual(again, history, "the same history");
    }
    // Codex P1: a synced mark whose times a Date cannot hold is left out; overview still answers.
    {
      const odd = [];
      for (const body of ["remind max safe revision", "remind 1e20 revision", "remind far due"]) { await e.sendDM({ conv, body }); odd.push((await e.store.byConv("outbox", conv)).find((r) => r.body === body).id); }
      while (e.outboxPass) await e.outboxPass;
      for (const id of odd) { clock += 10; await e.reminderChange({ id, due }); }
      const person = (await e.store.get("kv", "person")).person, marks = await e.store.prefix("kv", "reminder-mark/" + person + "/");
      const [a, b, c] = await Promise.all(odd.map(async (id) => { const lid = (await e.store.get("outbox", id)).lid; return marks.find((m) => m.lid === lid); }));
      await e.store.write([{ s: "kv", k: a.key, v: { ...a, state: "done", revision: 9007199254740991 } }, { s: "kv", k: b.key, v: { ...b, state: "cancelled", revision: 1e20 } }, { s: "kv", k: c.key, v: { ...c, due: 9007199254740991 } }]);
      const view = await e.overview();
      assert.deepEqual(view.reminder_history.map((r) => r.message), [ids[1], ids[0]], "marks a Date cannot hold are left out of history");
      assert.deepEqual(view.reminders.map((r) => r.message), [ids[2]], "and out of pending reminders");
      assert.deepEqual((await e.reminderHistory(1)).map((r) => r.message), [ids[1]], "they take no slot");
      assert.equal((await e.reminderHistory(0)).length, 2, "a limit <= 0 is the default (client ReminderHistory)");
      await e.store.write([a, b, c].map((m) => ({ s: "kv", k: m.key, v: undefined })));
    }
    // Codex P1: edited messages show edited titles in BOTH pending reminders
    // and reminder history; retracted messages show blank title in pending too.
    {
      await e.messageControl("edit", { conv, id: ids[0], dir: "out", text: "remind done EDITED" });
      await e.messageControl("edit", { conv, id: ids[2], dir: "out", text: "remind pending EDITED" });
      while (e.outboxPass) await e.outboxPass;
      assert.equal((await e.reminderHistory()).find((r) => r.message === ids[0])?.title, "remind done EDITED", "history shows edited title");
      assert.equal((await e.reminders()).find((r) => r.message === ids[2])?.title, "remind pending EDITED", "pending reminder shows edited title");
      // Retract a pending reminder's original (synthetic retained body): title stays blank.
      await e.sendDM({ conv, body: "retract pending secret" }); while (e.outboxPass) await e.outboxPass;
      const pid = (await e.store.byConv("outbox", conv)).find((r) => r.body === "retract pending secret").id;
      clock += 10; await e.reminderChange({ id: pid, due });
      await e.messageControl("delete", { conv, id: pid, dir: "out" });
      // Even if a synthetic row retained body text, deletion auto-cancels the pending reminder
      // (MEL-927) and history exposes no retained text.
      const prow = await e.store.get("outbox", pid);
      await e.store.write([{ s: "outbox", k: pid, v: { ...prow, body: "retract pending secret" } }]);
      assert.equal((await e.reminders()).find((r) => r.message === pid), undefined, "retracted message auto-cancels pending reminder");
      const retracted = (await e.reminderHistory()).find((r) => r.message === pid);
      assert.equal(retracted?.title, "", "retracted reminder history exposes no retained text");
      assert.equal(retracted?.deleted, true, "the history row can stay visible without offering a dead link");
      const person = (await e.store.get("kv", "person")).person, marks = await e.store.prefix("kv", "reminder-mark/" + person + "/");
      const pmark = marks.find((m) => m.lid === prow.lid);
      if (pmark) await e.store.write([{ s: "kv", k: pmark.key, v: undefined }]);
    }
    e.now = time; e.syncReminders = sync;
  }

  // ---- Codex P0: a deletion while every copy's POST is held. Late custody
  // records only delivery progress: no copy, revision or reminder gets the text back.
  {
    const time = e.now; e.now = () => now + 1000000;
    const sync = e.syncReminders; e.syncReminders = async () => {};
    const secret = "held secret " + wire.newID(), edit = "held edit " + wire.newID();
    hold = gate(); posting = 0;
    await e.sendDM({ conv, body: secret });
    const lid = (await e.store.byConv("outbox", conv)).find((r) => r.body === secret).lid;
    const copies = async () => (await e.store.byConv("outbox", conv)).filter((r) => !r.control && !r.aside && r.lid === lid);
    await until(() => posting >= others.length, "every copy's POST is held");
    assert.equal((await copies()).length, others.length);
    const id = (await copies())[0].id;
    await e.reminderChange({ id, due: Math.floor(e.now() / 1000) + 3600 });
    await e.reminderChange({ id }, "done");
    await e.messageControl("edit", { conv, id, dir: "out", text: edit });
    await e.messageControl("delete", { conv, id, dir: "out" });
    assert.ok((await copies()).every((r) => r.body === ""), "the deletion blanks every copy at once");
    hold.open(); hold = null;
    await untilStored(async () => (await copies()).every((r) => r.state === "custody"), "late custody of every copy");
    while (e.outboxPass) await e.outboxPass; await pause();
    for (const r of await copies()) { assert.equal(r.body, "", r.to + "'s copy stays blank after late custody"); assert.equal(r.state, "custody"); }
    const revisions = (await e.store.byConv("outbox", conv)).filter((r) => r.control && r.sub === wire.SubRevision && r.ref?.id === lid);
    assert.equal(revisions.length, others.length); for (const r of revisions) assert.equal(r.body, "", "the edit's text stays blank");
    const shown = JSON.stringify(await e.overview()) + JSON.stringify(await e.dm(conv)) + JSON.stringify(await e.reminderHistory());
    assert.ok(!shown.includes(secret) && !shown.includes(edit), "no view shows the deleted text");
    const ended = (await e.reminderHistory()).find((r) => r.message === id);
    assert.ok(ended && ended.title === "", "the ended reminder of a deleted message has no title");
    e.now = time; e.syncReminders = sync;
  }

  // ---- HV: a reaction reads its target's controls only (control_ref), not
  // the chat or the store, and rapid toggles on one target stay ordered.
  {
    const ct = new Uint8Array(4096), fill = [];
    for (let i = 0; i < 1500; i++) for (const st of ["inbox", "outbox"]) { const id = wire.newID(); fill.push({ s: st, k: id, v: { v: 3, id, conv, lid: id, to: st === "outbox" ? "bob/desk" : undefined, from: "bob/desk", fp: others[1].fp, kind: "message", body: "old", at: 1, state: "custody", files: [{ ct }] } }); }
    await e.store.write(fill);
    await e.sendDM({ conv, body: "react target" }); while (e.outboxPass) await e.outboxPass;
    const id = (await e.store.byConv("outbox", conv)).find((r) => r.body === "react target").id;
    const counted = [], read = { rows: 0 }, undo = ["all", "byConv", "byThreadPeer"].map((n) => { const f = e.store[n]; e.store[n] = async (st, ...a) => { const rows = await f.call(e.store, st, ...a); if (st === "inbox" || st === "outbox") counted.push(n + ":" + st + ":" + rows.length); return rows; }; return () => { e.store[n] = f; }; });
    const cr = e.store.controlRows; e.store.controlRows = async (...a) => { const rows = await cr.apply(e.store, a); read.rows += rows.length; return rows; };
    const [add, remove] = await Promise.all([e.messageControl("react", { conv, id, dir: "out", emoji: "🎉" }), e.messageControl("react", { conv, id, dir: "out", emoji: "🎉", remove: true })]);
    undo.forEach((u) => u()); e.store.controlRows = cr;
    assert.deepEqual(counted.filter((c) => c.startsWith("all:")), [], "a reaction scans no whole inbox or outbox");
    assert.ok(read.rows <= 4 * 2 * others.length, "a reaction reads its target's controls only: " + read.rows);
    assert.ok(add.state && remove.state);
    const lidOf = (await e.store.get("outbox", id)).lid;
    const mine = (await e.store.byConv("outbox", conv)).filter((r) => r.control && r.sub === wire.SubReaction && r.ref?.id === lidOf && r.to === others[0].address).map((r) => JSON.parse(r.body)).sort((a, b) => a.n - b.n);
    assert.deepEqual(mine.map((x) => x.op + ":" + x.n), ["add:1", "remove:2"], "rapid toggles get distinct counters in the order made");
    assert.deepEqual(((await e.dm(conv)).messages.find((m) => m.id === id).reactions || []), [], "and the toggle ends removed");
    while (e.outboxPass) await e.outboxPass;
    // Codex P1: mixed logical id (lid) add immediately followed by physical id
    // remove must stay strictly ordered (add:3, remove:4, never overtaken).
    {
      const [addMix, remMix] = await Promise.all([
        e.messageControl("react", { conv, id: lidOf, dir: "out", emoji: "🔥" }),
        e.messageControl("react", { conv, id, dir: "out", emoji: "🔥", remove: true }),
      ]);
      assert.ok(addMix.state && remMix.state, "mixed lid + physical id controls both succeed");
      const fire = (await e.store.byConv("outbox", conv)).filter((r) => r.control && r.sub === wire.SubReaction && r.ref?.id === lidOf && r.to === others[0].address).map((r) => JSON.parse(r.body)).filter((x) => x.emoji === "🔥").sort((a, b) => a.n - b.n);
      assert.deepEqual(fire.map((x) => x.op + ":" + x.n), ["add:1", "remove:2"], "mixed lid/physical toggles keep arrival order");
      assert.deepEqual(((await e.dm(conv)).messages.find((m) => m.id === id).reactions || []), [], "mixed toggle ends removed");
      while (e.outboxPass) await e.outboxPass;
    }
    await e.store.write(fill.map(({ s: st, k }) => ({ s: st, k, v: undefined })));
    // Codex P1: an unresolved in-flight send on message A must NOT block an
    // independent control on unrelated message B in the same conversation.
    {
      const slowLid = wire.newID(), slowSend = gate();
      e.sendsInFlight ??= new Map();
      e.sendsInFlight.set(slowLid, slowSend.wait);
      const blockedControl = e.messageControl("edit", { conv, id: slowLid, dir: "out", text: "waiting" }).catch(() => "done");
      const startedAt = Date.now();
      const fastReact = await e.messageControl("react", { conv, id, dir: "out", emoji: "⚡" });
      const elapsedMs = Date.now() - startedAt;
      assert.ok(fastReact.state, "independent control completed while unrelated send stayed unresolved");
      assert.ok(elapsedMs < 500, "independent control did not wait on unresolved send: " + elapsedMs + "ms");
      e.sendsInFlight.delete(slowLid);
      slowSend.open();
      await blockedControl;
      while (e.outboxPass) await e.outboxPass;
    }
    // Codex P1: a held control execution (sendConvControl) on message A must
    // NOT block an independent control on unrelated message B in the same chat.
    {
      await e.sendDM({ conv, body: "control isolation A" });
      await e.sendDM({ conv, body: "control isolation B" });
      while (e.outboxPass) await e.outboxPass;
      const rows = await e.store.byConv("outbox", conv);
      const idA = rows.find((r) => r.body === "control isolation A").id;
      const idB = rows.find((r) => r.body === "control isolation B").id;
      const lidA = (await e.store.get("outbox", idA)).lid;
      const prevSend = e.sendConvControl, holdA = gate();
      let heldA = false;
      e.sendConvControl = async (c, ref, sub, body) => {
        if (ref?.id === lidA) { heldA = true; await holdA.wait; }
        return prevSend.call(e, c, ref, sub, body);
      };
      const ctrlA = e.messageControl("react", { conv, id: idA, dir: "out", emoji: "🐢" });
      await until(() => heldA, "control A entered sendConvControl");
      const startedAt = Date.now();
      const ctrlB = await e.messageControl("react", { conv, id: idB, dir: "out", emoji: "🐇" });
      const elapsedMs = Date.now() - startedAt;
      assert.ok(ctrlB.state, "control B completed while control A was still held");
      assert.ok(elapsedMs < 500, "control B did not wait behind control A: " + elapsedMs + "ms");
      holdA.open();
      assert.ok((await ctrlA).state, "control A completed after release");
      e.sendConvControl = prevSend;
      while (e.outboxPass) await e.outboxPass;
    }
    // Codex P1: delayed refreshDM returning custody after delivered arrived
    // must never regress delivered back to custody (target in last 20 custody
    // rows, explicitly asserting GET /v1/messages/<id> was intercepted).
    {
      await e.sendDM({ conv, body: "refresh target" }); while (e.outboxPass) await e.outboxPass;
      const rid = (await e.store.byConv("outbox", conv)).filter((r) => r.state === "custody").at(-1).id;
      assert.ok(rid, "found a custody row in refreshDM's last-20 window");
      const prevCall = e.call, heldGet = gate();
      let intercepted = false;
      e.call = async (method, path, ...rest) => {
        if (method === "GET" && path === "/v1/messages/" + rid) { intercepted = true; await heldGet.wait; return { state: "custody" }; }
        return prevCall.call(e, method, path, ...rest);
      };
      const refreshing = e.refreshDM(conv);
      await until(() => intercepted, "refreshDM intercepted GET for target message");
      await e.setOutState(rid, "delivered");
      assert.equal((await e.store.get("outbox", rid)).state, "delivered");
      heldGet.open();
      await refreshing;
      e.call = prevCall;
      assert.equal(intercepted, true, "refreshDM must have actually issued GET for target");
      assert.equal((await e.store.get("outbox", rid)).state, "delivered", "stale refreshDM custody never regresses delivered");
    }
  }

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
