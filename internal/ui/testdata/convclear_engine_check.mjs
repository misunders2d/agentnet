// Browser parity for deleting a conversation from all of a person's own
// devices (client convclear.go, exact names only). Isolated real-key Engine world (as human_engine_check.mjs): no
// real peer, browser or network. stdin: {vectors, body} from
// convclear_browser_test.go (judged by envelope.ValidateControl).
import assert from 'node:assert/strict';
import { Engine, memoryStore } from '../static/engine.mjs';
import * as wire from '../static/wire.mjs';
import { world as groupWorld } from './human_engine_check.mjs';
let checks = 0, sequence = 1;
const id = () => (sequence++).toString(16).padStart(32, '0');
const now = 1790000000123;
const deletedAccounts = new Set(); // relay answers: the device's account was deleted (hub persondelete.go)
const check = (v, why) => { assert.ok(v, why); checks++; };
const refuses = async (fn, re) => { await assert.rejects(fn, re); checks++; };
const json = (v, status = 200) => new Response(v == null ? null : JSON.stringify(v), { status });
const defaults = [wire.CapEnv2, wire.CapPerson, wire.CapControl];
async function world() {
  const users = [], pubs = new Map(), profiles = new Map(), rosters = new Map(), blobs = new Map(), posts = [];
  let offline = false;
  const fetch = async (url, o = {}) => {
    if (offline) throw new TypeError('Failed to fetch');
    const p = new URL(url).pathname;
    if (p === '/v1/version') return json({ features: ['env2', 'env3', 'person2', 'caps', 'notify1'], realm_id: 'test-realm' });
    if (p.endsWith('/profile')) return json(profiles.get(p.slice(11, -8)));
    if (p.startsWith('/v1/persons/') && p.endsWith('/chain')) {
      const pid = p.slice(12, -6), after = Number(new URL(url).searchParams.get('after'));
      return json({ records: (rosters.get(pid) || []).filter((r) => r.seq > after), more: false });
    }
    if (/^\/v1\/agents\/[^/]+\/[^/]+$/.test(p)) return json({ public: JSON.parse(wire.marshalPublic(pubs.get(p.slice(11)))), ...(deletedAccounts.has(p.slice(11)) ? { revoked: true, deleted: true } : {}) });
    if (p === '/v1/messages') { const env = wire.parseEnvelope(o.body); await wire.verifyEnvelope(env, pubs.get(env.from).sign_key); posts.push(o.body); return json({ state: 'custody' }); }
    if (p.endsWith('/wait')) return json({ state: 'custody' });
    if (p.endsWith('/ack') || p === '/v1/caps') return json(null, 204);
    if (p === '/v1/blobs') { const b = JSON.parse(o.body); if (!blobs.has(b.id)) blobs.set(b.id, { ...b, received: 0, state: 'uploading', ct: new Uint8Array(b.size) }); return json(blobs.get(b.id)); }
    if (p.startsWith('/v1/blobs/')) {
      const b = blobs.get(p.split('/')[3]);
      if (p.endsWith('/data')) return new Response(b.ct);
      if (p.endsWith('/complete')) { b.state = 'stored'; return json(b); }
      if (o.method === 'PUT') { const bytes = new Uint8Array(o.body); b.ct.set(bytes, b.received); b.received += bytes.length; }
      return json(b);
    }
    throw new Error('unexpected synthetic path ' + p);
  };
  const caps = async (e, names = defaults) => {
    const session = id(); profiles.set(e.address, { person: JSON.parse(wire.rosterJSON(e.roster)), live: true, sessions: [session], caps: [JSON.parse(wire.capsJSON(await wire.newCaps(e.keys, e.address, session, names)))] });
  };
  for (const name of ['alice', 'bob']) {
    const e = new Engine({ store: memoryStore(), now: () => now, base: 'https://synthetic.invalid', fetch });
    e.keys = await wire.newKeys(); e.address = name + '/desk'; e.pub = await wire.publicEntry(e.keys, e.address); e.fp = await wire.fingerprint(e.pub);
    e.roster = await wire.newRoster(e.keys, e.address, name); e.me = await e.personRecord([e.roster], 'self', null);
    await e.store.write([{ s: 'kv', k: 'identity', v: { keys: e.keys, address: e.address, fingerprint: e.fp } }, { s: 'kv', k: 'person', v: e.me }]);
    e.connected = true; pubs.set(e.address, e.pub); rosters.set(e.me.person, [JSON.parse(wire.rosterJSON(e.roster))]); users.push(e);
  }
  for (const e of users) { await caps(e); for (const other of users) {
    const p = await e.personRecord([other.roster], other === e ? 'self' : 'pinned', null);
    await e.store.write([{ s: 'persons', k: p.person, v: p }, { s: 'pins', k: other.address, v: { address: other.address, json: wire.marshalPublic(other.pub), fingerprint: other.fp, pending: null } }]);
  } }
  const [alice, bob] = users;
  const sibling = async (owner, address) => { // human_engine_check.mjs: a device linked to owner's person
    const e = new Engine({ store: memoryStore(), now: () => now, base: owner.base, fetch });
    e.keys = await wire.newKeys(); e.address = address; e.pub = await wire.publicEntry(e.keys, address); e.fp = await wire.fingerprint(e.pub);
    const join = await wire.joinConsent(e.keys, address, owner.me.person, owner.me.seq + 1, owner.me.hash);
    const next = await wire.nextRoster(owner.keys, owner.address, owner.roster, [...owner.me.devices.map((d) => pubs.get(d.address)), e.pub], join);
    await wire.verifyNext(next, owner.roster);
    const steps = [...await Promise.all(rosters.get(owner.me.person).map((r) => wire.parseRoster(r))), next];
    owner.me = await owner.personRecord(steps, 'self', owner.me); owner.roster = next;
    e.me = await e.personRecord(steps, 'self', null); e.roster = next;
    pubs.set(address, e.pub); rosters.set(owner.me.person, steps.map((r) => JSON.parse(wire.rosterJSON(r))));
    await owner.store.write([{ s: 'kv', k: 'person', v: owner.me }]); await owner.pinDevices(owner.me);
    await e.store.write([{ s: 'kv', k: 'person', v: e.me }, { s: 'kv', k: 'identity', v: { keys: e.keys, address, fingerprint: e.fp } },
      ...(await owner.store.all('persons')).filter((p) => p.person !== e.me.person).map((p) => ({ s: 'persons', k: p.person, v: p })),
      ...(await owner.store.all('pins')).map((p) => ({ s: 'pins', k: p.address, v: p }))]);
    e.connected = true; await caps(e); await caps(owner); users.push(e); await e.load(); return e;
  };
  const receive = async (raw, e) => { const env = wire.parseEnvelope(raw); await e.admit(raw, env); return env.id; };
  const drain = async (e) => {
    // MEL-547 returns after saving; wait for the synthetic relay to have
    // the asynchronously posted copies before delivering them to a peer.
    await Promise.all(users.map(user => user.outboxPass));
    for (const raw of posts) { const env = wire.parseEnvelope(raw); if (env.to === e.address && !await e.store.get('inbox', env.id) && !await e.store.get('held', env.id)) await receive(raw, e); }
  };
  const settle = async (e) => { while (e.erasing) await e.erasing; };
  return { alice, bob, users, posts, caps, sibling, receive, drain, settle, offline: (v) => { offline = v; } };
}

const { vectors, body } = JSON.parse(await new Promise((resolve) => { let s = ''; process.stdin.on('data', (d) => s += d).on('end', () => resolve(s)); }));
// The shared Go vectors, judged by the browser's checkVersion2; the Go payload bytes round-trip exactly.
const shapes = {};
for (const { name, inner } of vectors) {
  const n = { reply_to: '', status: '', conv: '', lid: '', sub: '', replica: false, origin: '', emotion: '', target: null, pid: '', fan: null, ref: null, agent_id: '', receiver_route: null, human: null,
    ...inner, root: inner.root ? JSON.stringify(inner.root) : '', attachments: inner.attachments || [] };
  try { await wire.checkVersion2(n); shapes[name] = true; } catch (e) { shapes[name] = false; }
}
check(wire.clearJSON(wire.parseControl(wire.SubClear, body)) === body, 'browser encodes exactly the Go clear payload');
// Judge the real signed advertisement through the same capability negotiation
// used by delivery. rm1 includes clr1 without spending another advertised slot.
{
  const puts = [], keys = await wire.newKeys(), address = 'caps/browser', pub = await wire.publicEntry(keys, address);
  const e = new Engine({ store: memoryStore(), base: 'https://synthetic.invalid', fetch: async (url, o = {}) => {
    const path = new URL(url).pathname;
    if (path === '/v1/version') return json({ features: ['caps', 'signals1'], realm_id: 'test-realm' });
    if (path === '/v1/caps' && o.method === 'PUT') { puts.push(o.body); return json(null, 204); }
    throw Error('offline');
  } });
  e.keys = keys; e.address = address; e.session = id();
  await e.onConnect();
  check(puts.length === 1, 'normal connection publishes one capability record');
  const rec = wire.parseCaps(puts[0]); await wire.verifyCaps(rec, pub.sign_key);
  check(rec.caps.length <= wire.MaxAdvertisedCaps, 'published capabilities fit the advertisement bound');
  check(await wire.profileSupports({ sessions: [rec.session], caps: [JSON.parse(puts[0])] }, address, pub.sign_key, wire.CapConvClear), 'signed browser profile supports clr1');
  check(rec.caps.includes(wire.CapReminderSyncV3) && !rec.caps.includes(wire.CapReminderSyncV2) && await wire.profileSupports({ sessions: [rec.session], caps: [JSON.parse(puts[0])] }, address, pub.sign_key, wire.CapReminderSyncV2), 'rem3 holds rem2\'s slot and reads as rem2');
  e.stop();
}

const w = await world(), { alice: a, bob: b } = w;
const phone = await w.sibling(a, 'alice/phone');
const conv = await a.newDM(b.address);
await w.drain(b); await w.drain(phone);
const fileBytes = new TextEncoder().encode('OLD FILE BYTES');
await a.sendDM({ conv, body: 'OLD FROM ALICE', files: [{ name: 'old.txt', size: fileBytes.length, bytes: fileBytes }] });
await w.drain(b); await w.drain(phone);
await b.sendDM({ conv, body: 'OLD FROM BOB' });
await w.drain(a); await w.drain(phone);
await b.sendDM({ conv, body: 'BOB TO PHONE ONLY LATE' }); // reaches alice/desk later: alice never holds it when deleting
await w.drain(phone);
check((await phone.dm(conv)).messages.some((m) => m.body === 'OLD FROM ALICE') && (await phone.dm(conv)).messages.some((m) => m.body === 'OLD FROM BOB'), 'own linked device holds the conversation');
check(!!(await a.store.get('files', 'kept/' + wire.hex(await wire.sha256(fileBytes)))), 'a kept copy of the sent file is here before deletion');

// Unfinished work: a copy queued while offline is kept (hidden) until handed over.
w.offline(true); a.connected = false;
await a.sendDM({ conv, body: 'QUEUED WHILE OFFLINE' });
const queued = (await a.store.all('outbox')).filter((r) => r.body === 'QUEUED WHILE OFFLINE');
check(queued.length && queued.every((r) => ['queued', 'waiting'].includes(r.state)), 'an unsent copy is kept to send');
w.offline(false); a.connected = true;

// Deleting on alice/desk: exact names here, hidden here, queued for alice/phone (clr1 off there: waiting).
await refuses(() => a.deleteConversation({ conv, peer: b.address }), /one conversation/);
await refuses(() => a.deleteConversation({ conv: 'f'.repeat(64) }), /No such conversation/);
const done = await a.api('/api/conversation/delete', { conv });
check(/Queued for your 1 other device/.test(done.note) && /Others in it keep their copies/.test(done.note) && /still in progress keep running/.test(done.note), 'truthful queued note: ' + done.note);
await w.settle(a);
const aView = await a.dm(conv);
check(!aView.messages.some((m) => m.body && /OLD|QUEUED/.test(m.body)), 'deleted turns are not shown here');
check(!(await a.overview()).dms.some((d) => d.id === conv), 'the deleted conversation leaves the list');
check((await a.store.all('inbox')).filter((r) => r.conv === conv && !r.control && !r.sub).every((r) => r.body === ''), 'received text erased here');
check((await a.store.all('outbox')).filter((r) => r.body === 'QUEUED WHILE OFFLINE').length === queued.length, 'the unsent copy keeps its text until handed over');
check(!(await a.store.get('files', 'kept/' + wire.hex(await wire.sha256(fileBytes)))), 'the kept sent-file copy is dropped');
check(!!(await a.store.get('convs', conv)) && (await a.store.all('erased')).every((r) => r.conv === conv && r.shared), 'membership/root kept; every name told');
const clears = (await a.store.all('outbox')).filter((r) => r.sub === wire.SubClear);
check(clears.length === 1 && clears[0].to === phone.address && clears[0].required_cap === wire.CapConvClear && clears[0].state === 'waiting', 'one clear part for the own phone only, waiting for clr1');
check((await b.dm(conv)).messages.some((m) => m.body === 'OLD FROM ALICE'), 'the other person keeps their copy');
check((await b.store.all('inbox')).every((r) => r.sub !== wire.SubClear), 'nothing is told to the other person');

// Handing the queued copy over ends its work: the change erases its text.
await a.flushOutbox(); await w.settle(a);
check((await a.store.all('outbox')).filter((r) => r.conv === conv && r.lid === queued[0].lid).every((r) => r.body === '' && !['queued', 'waiting'].includes(r.state)), 'handed-over copy erased by the change that ended its work');

// Release on capability: the phone applies exactly the named turns.
check((await w.drain(phone), (await phone.dm(conv)).messages.some((m) => m.body === 'OLD FROM BOB')), 'nothing applies before clr1');
await w.caps(phone, [...defaults, wire.CapConvClear]);
await a.flushOutbox(); await w.drain(phone); await w.settle(phone);
const pView = await phone.dm(conv);
check(!pView.messages.some((m) => /OLD FROM/.test(m.body || '')), 'own linked device erased the named turns');
check(pView.messages.some((m) => m.body === 'BOB TO PHONE ONLY LATE'), 'a turn the deleting device never held stays (not inferred)');
check((await phone.overview()).dms.some((d) => d.id === conv), 'with an unnamed later turn the conversation stays listed there');

// Late copies never restore: the same turn again (retry/other route) stays a skeleton.
await w.drain(a); // BOB TO PHONE ONLY LATE now reaches alice/desk: newer, unnamed, shown
check((await a.dm(conv)).messages.some((m) => m.body === 'BOB TO PHONE ONLY LATE') && (await a.overview()).dms.some((d) => d.id === conv), 'a later turn reopens the conversation with only itself');
const oldBob = (await phone.store.all('inbox')).find((r) => r.conv === conv && r.from === b.address && !r.sub && r.body === '');
const late = await wire.seal({ v: 2, id: id(), from: b.address, to: phone.address, ts: Math.floor(now / 1000), conv, root: (await b.store.get('convs', conv)).root, lid: oldBob.lid, kind: 'message', body: 'OLD FROM BOB' }, b.keys, phone.pub);
await w.receive(late, phone);
check(!(await phone.dm(conv)).messages.some((m) => m.body === 'OLD FROM BOB') && (await phone.store.all('inbox')).filter((r) => r.lid === oldBob.lid).every((r) => r.body === ''), 'a late copy of an erased turn stays a skeleton');

// A second DM deleted with nothing later: a device linked afterwards never gets it.
const gone = await a.newDM(b.address);
await a.sendDM({ conv: gone, body: 'GONE FROM ALICE' });
await w.drain(b); await w.drain(phone);
await b.sendDM({ conv: gone, body: 'GONE FROM BOB' });
await w.drain(a); await w.drain(phone);
await a.api('/api/conversation/delete', { conv: gone }); await w.settle(a);
await a.flushOutbox(); await w.drain(phone); await w.settle(phone);
check(!(await phone.dm(gone)).messages.some((m) => m.body === 'GONE FROM BOB'), 'the second deletion reached the phone');

// A device linked later learns every name and gets no deleted history.
const tablet = await w.sibling(a, 'alice/tablet');
await w.caps(tablet, [...defaults, wire.CapConvClear]);
await a.startHistory(tablet.address, tablet.fp); await a.runHistory(); await a.flushOutbox(); await w.drain(tablet); await tablet.retryHeld();
const tView = await tablet.dm(conv).catch(() => ({ messages: [] }));
check(!tView.messages.some((m) => /OLD FROM/.test(m.body || '')), 'new link: no deleted turn in its history');
check((await tablet.store.all('erased')).length >= (await a.store.all('erased')).length, 'new link learns every erased name');
// The replayed deletion of a chat the tablet never gets is applied, not held.
check(!(await tablet.store.get('convs', gone)) && (await tablet.store.all('erased')).some((r) => r.conv === gone), 'new link keeps the names of a chat it does not hold');
check(!(await tablet.store.all('held')).some((h) => h.reason === 'proof_pending'), 'new link holds no replayed deletion');
check(!(await tablet.overview()).dms.some((d) => d.id === gone), 'the chat it does not hold stays unlisted');
// A stale copy of an erased turn in that chat stays a skeleton; a later turn shows alone.
const goneBob = (await a.store.all('inbox')).find((r) => r.conv === gone && r.from === b.address && !r.sub && r.lid);
const goneRoot = (await b.store.get('convs', gone)).root;
await w.receive(await wire.seal({ v: 2, id: id(), from: b.address, to: tablet.address, ts: Math.floor(now / 1000), conv: gone, root: goneRoot, lid: goneBob.lid, kind: 'message', body: 'GONE FROM BOB' }, b.keys, tablet.pub), tablet);
await w.receive(await wire.seal({ v: 2, id: id(), from: b.address, to: tablet.address, ts: Math.floor(now / 1000), conv: gone, root: goneRoot, lid: id(), kind: 'message', body: 'GONE LATER' }, b.keys, tablet.pub), tablet);
const goneView = (await tablet.dm(gone)).messages.filter((m) => m.body);
check(goneView.length === 1 && goneView[0].body === 'GONE LATER' && (await tablet.store.all('inbox')).filter((r) => r.lid === goneBob.lid).every((r) => r.body === ''), 'new link: a stale copy stays a skeleton, the later turn shows alone');
// A deletion an older build held for proof is applied on the next held look.
const unheld = 'ab'.repeat(32), unheldLid = id();
const [heldClear] = await a.clearCopies([tablet.me.devices.find((d) => d.address === tablet.address)], unheld, id(), [{ id: unheldLid, fingerprint: b.fp }]);
await tablet.store.write([{ s: 'held', k: heldClear.id, v: { id: heldClear.id, from: a.address, reason: 'proof_pending', envelope: heldClear.envelope, at: now } }]);
await tablet.retryHeld(); await w.settle(tablet);
check(!(await tablet.store.get('held', heldClear.id)) && (await tablet.store.all('erased')).some((r) => r.conv === unheld && r.lid === unheldLid), 'a deletion held for proof is applied on retry');

// Another person cannot delete anything here.
const ref = { id: (await a.store.all('outbox')).find((r) => r.conv === conv && r.lid).lid, fingerprint: a.fp };
const foreign = await wire.seal({ v: 3, id: id(), from: b.address, to: a.address, ts: Math.floor(now / 1000), kind: 'message', sub: wire.SubClear,
  body: wire.clearJSON({ deletion: id(), part: 1, parts: 1, turns: [] }), ref, conv, lid: id(), replica: true, fan: [{ person: b.me.person, roster: b.me.hash }] }, b.keys, a.pub);
const fid = await w.receive(foreign, a);
check((await a.store.get('held', fid))?.reason === 'invalid' && !(await a.store.get('inbox', fid)), "another person's deletion is refused");

// A device thread is erased exactly, and told to this person's other devices
// only (rem3): they hold it until they read rem3; the other person gets nothing.
const v1 = async (bodyText) => { const raw = await wire.seal({ v: 1, id: id(), from: b.address, to: a.address, ts: Math.floor(now / 1000), kind: 'message', body: bodyText }, b.keys, a.pub); await w.receive(raw, a); return wire.parseEnvelope(raw).id; };
const t1 = await v1('THREAD ONE'), t2 = await v1('THREAD TWO');
const deviceClears = async () => (await a.store.all('outbox')).filter((r) => r.sub === wire.SubClear && !r.conv);
const td = await a.deleteConversation({ peer: b.address, thread: t1 });
check(/^Deleted on all your devices: here now; your 2 other device\(s\)/.test(td.note) && / bob keeps their copy\.$/.test(td.note), 'truthful device deletion note: ' + td.note);
const threads = (await a.overview()).threads;
check(!threads.some((t) => t.id === t1) && threads.some((t) => t.id === t2), 'exactly that thread is gone; the other stays');
let dc = await deviceClears();
check(dc.length === 2 && dc.every((r) => r.required_cap === wire.CapReminderSyncV3 && r.state === 'waiting') && new Set(dc.map((r) => r.to)).size === 2 && dc.every((r) => [phone.address, tablet.address].includes(r.to)), 'one clear per other own device, each waiting for rem3');

// The whole device chat (owner 2026-11-27): every topic of its row goes at once.
const t3 = await v1('THREAD THREE'), t4 = await v1('THREAD FOUR');
const old4 = await a.store.get('inbox', t4); await a.store.write([{ s: 'inbox', k: t4, v: { ...old4, at: old4.at - 8 * 86400 * 1000 } }]); a.changed(); // quiet past TopicArchiveAfter: archived
const rowOf = async () => (await a.overview()).threads.filter((t) => t.peer === b.address && !t.notice_only).map((t) => t.id);
check((await rowOf()).length === 3, 'the chat row holds three topics');
check((await a.overview()).threads.some((t) => t.id === t4 && t.state === 'archived'), 'one of them archived');
const cd = await a.deleteConversation({ peer: b.address, thread: t3, chat: true });
check(/^Deleted on all your devices:/.test(cd.note), 'chat deletion says all your devices');
check((await rowOf()).length === 0 && !((await a.overview()).topics || []).some((c) => c.peer === b.address), 'every topic of the chat is gone, archived too; no row is left');
check((await deviceClears()).length === 4, 'queued for both own devices again');
check((await b.store.all('inbox')).every((r) => r.sub !== wire.SubClear), 'nothing is told to the other person');

// Threads of several peers (an agent's chat several devices talked to): the
// note names no one keeper (client DeviceChatNote); one peer's names that peer.
const v1From = async (s, bodyText) => { const raw = await wire.seal({ v: 1, id: id(), from: s.address, to: a.address, ts: Math.floor(now / 1000), kind: 'message', body: bodyText }, s.keys, a.pub); await w.receive(raw, a); return wire.parseEnvelope(raw).id; };
const t5 = await v1('THREAD FIVE'), t6 = await v1From(phone, 'PHONE THREAD');
const many = await a.eraseDeviceThreads([[phone.address, t6], [b.address, t5]], b.address);
check(/ Others keep their copies\.$/.test(many.note) && !/keeps (their|its) copy/.test(many.note), "several peers' threads name no one keeper: " + many.note);
const t7 = await v1('THREAD SEVEN'), one = await a.deleteDeviceChat(b.address, t7);
check(/ bob keeps their copy\.$/.test(one.note), 'the clicked peer names the keeper: ' + one.note);

// The phone updates (rem3): it applies exactly the named device-chat turns.
await w.caps(phone, [...defaults, wire.CapConvClear, wire.CapReminderSyncV3]);
await a.flushOutbox(); await w.drain(phone); await w.settle(phone);
const pErased = await phone.store.all('erased');
check([t1, t2, t3, t4].every((x) => pErased.some((r) => r.conv === '' && r.lid === x)), 'the updated phone erased every named device-chat turn');
dc = await deviceClears();
check(dc.filter((r) => r.to === tablet.address).every((r) => r.state === 'waiting'), 'the not-yet-updated tablet still holds its copies: ' + JSON.stringify(dc.map((r) => [r.to, r.state, r.detail])));

// The overview names a removed device of a verified person (client
// RemovedDeviceOwners): Bob's signed roster named bob/phone, then dropped it.
const pk = await wire.newKeys(), ppub = await wire.publicEntry(pk, 'bob/phone'), pfp = await wire.fingerprint(ppub);
const r2 = await wire.nextRoster(b.keys, b.address, b.roster, [b.pub, ppub], await wire.joinConsent(pk, 'bob/phone', b.me.person, b.me.seq + 1, b.me.hash));
const r3 = await wire.nextRoster(b.keys, b.address, r2, [b.pub], null);
const bobHere = async (steps) => { const p = await a.personRecord(steps, 'pinned', null); await a.store.write([{ s: 'persons', k: p.person, v: p }]); a.changed(); };
await a.store.write([{ s: 'pins', k: 'bob/phone', v: { address: 'bob/phone', json: wire.marshalPublic(ppub), fingerprint: pfp, pending: null } }]);
await bobHere([b.roster, r2]);
check((await a.overview()).removed_devices === undefined, 'a current device is not removed');
await bobHere([b.roster, r2, r3]);
assert.deepEqual((await a.overview()).removed_devices, [{ address: 'bob/phone', person: b.me.person }]); checks++;
await a.store.write([{ s: 'pins', k: 'bob/phone', v: { address: 'bob/phone', json: wire.marshalPublic(b.pub), fingerprint: b.fp, pending: null } }]); a.changed();
check((await a.overview()).removed_devices === undefined, 'a different key at that address is never the removed device');
await a.store.write([{ s: 'pins', k: 'bob/phone', v: { address: 'bob/phone', json: wire.marshalPublic(ppub), fingerprint: pfp, pending: null } }]);
const nk = await wire.newKeys(), npub = await wire.publicEntry(nk, 'bob/phone');
const r4 = await wire.nextRoster(b.keys, b.address, r3, [b.pub, npub], await wire.joinConsent(nk, 'bob/phone', b.me.person, r3.seq, await wire.rosterHash(r3)));
await bobHere([b.roster, r2, r3, r4]);
check((await a.overview()).removed_devices === undefined, 'a re-enrolled address (a current roster names it, new key) is not removed');
// This person's own removed device (the owner's case): Alice drops alice/tablet
// as removeDevice does (a new signed roster kept in kv "person").
const prevA = await wire.parseRoster(a.me.json), nextA = await wire.nextRoster(a.keys, a.address, prevA, prevA.devices.filter((d) => d.address !== tablet.address), null);
a.me = { ...(await a.personRecord([prevA, nextA], 'self', a.me)), published: true }; await a.store.write([{ s: 'kv', k: 'person', v: a.me }]); a.changed();
assert.deepEqual((await a.overview()).removed_devices, [{ address: tablet.address, person: a.me.person }]); checks++;

// A device with no person has nobody to tell yet: its untold deletions do not
// start a share on every change (client sweepErased), and stay untold.
{
  const lone = new Engine({ store: memoryStore(), base: 'https://synthetic.invalid', fetch: async () => { throw Error('offline'); } });
  await lone.store.write([{ s: 'erased', k: '|fp|gone', v: { conv: '', key: 'fp', lid: 'gone', deletion: id(), shared: false } }]);
  let shares = 0; const share = lone.shareErased.bind(lone); lone.shareErased = async () => { shares++; return share(); };
  for (let i = 0; i < 3; i++) await lone.sweepErased();
  check(!lone.me && shares === 0 && (await lone.store.all('erased')).every((r) => !r.shared), 'no person: untold deletions start no share per change and stay untold (' + shares + ')');
  lone.stop();
}

// A DM never written in (nothing said, only its root) is deleted too, on
// every own device, and nothing else changes: the people stay.
{
  const w2 = await world(), { alice: a2, bob: b2 } = w2;
  const phone2 = await w2.sibling(a2, 'alice/phone');
  const empty = await a2.newDM(b2.address);
  // The phone holds the same root, as root-sync leaves it (this world has
  // no human keys for root-sync itself; its own checks cover it).
  await phone2.store.write([{ s: 'convs', k: empty, v: await a2.store.get('convs', empty) }]);
  check((await a2.overview()).dms.some((d) => d.id === empty) && (await phone2.overview()).dms.some((d) => d.id === empty), 'the empty DM is listed on both own devices');
  const people = JSON.stringify(await a2.store.all('persons'));
  await w2.caps(phone2, [...defaults, wire.CapConvClear]);
  const gone = await a2.api('/api/conversation/delete', { conv: empty });
  check(/Queued for your 1 other device/.test(gone.note), 'an empty DM deletes with a truthful note: ' + gone.note);
  check(!(await a2.overview()).dms.some((d) => d.id === empty), 'the empty DM leaves the list here');
  check(JSON.stringify(await a2.store.all('persons')) === people, 'the people stay as they are');
  await refuses(() => a2.deleteConversation({ conv: empty }), /nothing here to delete/);
  check((await a2.store.all('erased')).filter((r) => r.conv === empty).length === 1, 'a second deletion adds no marker');
  await a2.flushOutbox(); await w2.drain(phone2); await w2.settle(phone2);
  check(!(await phone2.overview()).dms.some((d) => d.id === empty), 'the empty DM leaves the list on the own phone');
  await a2.sendDM({ conv: empty, body: 'HELLO AGAIN' });
  await w2.drain(phone2);
  check((await a2.overview()).dms.some((d) => d.id === empty) && (await phone2.overview()).dms.some((d) => d.id === empty), 'a new turn brings it back on both');
}

// Owner decision D (2026-11-30): a recovered person's chat (one row over the
// person's DMs) with no turn in any of them deletes too: every DM of it gets
// a marker deletion of its own; it was refused as "nothing here to delete".
{
  const w3 = await world(), { alice: a3, bob: b3 } = w3;
  const first = await a3.newDM(b3.address), rec = await a3.store.get('convs', first), later = wire.newID().padEnd(64, '0').slice(0, 64);
  await a3.store.write([{ s: 'convs', k: later, v: { ...rec, id: later, created: rec.created + 1 } }]);
  const real = a3.continuityDMs.bind(a3); // the family as a recovered person's (personcontinuity covers how it forms)
  a3.continuityDMs = async (id, convs = null, aliases = null) => [first, later].includes(id) ? (convs || await a3.store.all('convs')).filter((c) => [first, later].includes(c.id)).sort((x, y) => x.created - y.created) : real(id, convs, aliases);
  check((await a3.overview()).dms.filter((d) => [first, later].includes(d.id)).length === 1, 'the recovered person\'s empty chat is one listed row');
  await a3.api('/api/conversation/delete', { conv: first });
  const markers = (await a3.store.all('erased')).filter((r) => [first, later].includes(r.conv));
  check(markers.length === 2 && new Set(markers.map((r) => r.deletion)).size === 2, 'each DM of the chat gets a marker deletion of its own: ' + markers.length);
  check(!(await a3.overview()).dms.some((d) => [first, later].includes(d.id)), 'the recovered person\'s empty chat leaves the list');
  await refuses(() => a3.deleteConversation({ conv: first }), /nothing here to delete/);
  await a3.sendDM({ conv: first, body: 'HELLO AGAIN' });
  check((await a3.overview()).dms.some((d) => d.id === first), 'a new turn lists the chat again');
}

// An empty group leaves the list too, membership kept; the built-in
// "My agents" room is kept (its agents find it there). The group world of
// human_engine_check.mjs, whose synthetic server carries groups.
{
  const gw = await groupWorld(), ga = gw.alice;
  for (const e of gw.users) { e.realm = 'f'.repeat(32); await gw.caps(e, [...defaults, wire.CapGroup, wire.CapConvClear]); }
  const group = await ga.createGroup('Empty group');
  const context = (await ga.store.get('kv', 'group/' + group))?.context;
  check(!!context && (await ga.overview()).dms.some((d) => d.id === group), 'the empty group is listed');
  await ga.deleteConversation({ conv: group });
  check(!(await ga.overview()).dms.some((d) => d.id === group), 'the empty group leaves the list');
  check((await ga.store.get('kv', 'group/' + group))?.context === context, 'its membership stays as it was');
  await refuses(() => ga.deleteConversation({ conv: group }), /nothing here to delete/);
  await ga.sendDM({ conv: group, body: 'GROUP HELLO' });
  check((await ga.overview()).dms.some((d) => d.id === group), 'a turn brings the group back');
  // My agents, empty and then with a message: hidden, still named by
  // overview.my_agents and still the built-in group, back with a turn.
  const room = await ga.createGroup('My agents');
  check(await ga.builtInGroup(room) && (await ga.overview()).my_agents === room, 'the fixture room is the built-in My agents');
  for (const body of ['', 'A JOB']) {
    if (body) await ga.sendDM({ conv: room, body });
    await ga.deleteConversation({ conv: room });
    const o = await ga.overview();
    check(!o.dms.some((d) => d.id === room) && o.my_agents === room, 'My agents leaves the list and stays named ' + (body ? 'with a message' : 'empty'));
    check(await ga.builtInGroup(room), 'a deleted My agents is still the built-in group');
    await refuses(() => ga.manageGroup({ action: 'rename', conv: room, title: 'Renamed' }), /built-in group/);
  }
  await ga.sendDM({ conv: room, body: 'NEXT JOB' });
  check((await ga.overview()).dms.some((d) => d.id === room && d.title === 'My agents'), 'the next turn brings the same room back');
  // A skin that looks only among listed chats asks for a new "My agents"
  // while it is deleted: it gets the same room, and no second one is made.
  const rooms = async () => (await ga.store.all('kv')).filter((v) => v?.context && wire.parseGroupContext(v.context).state.title === 'My agents').map((v) => wire.parseGroupContext(v.context).state.conv);
  await ga.deleteConversation({ conv: room });
  check(await ga.createGroup('My agents') === room && (await rooms()).length === 1, 'creating "My agents" while it is deleted returns the same room');
  // Two rooms from before the guard (overview hidden from createGroup):
  // the oldest by signed creation time wins, deleted here or not, so
  // deleting or restoring a duplicate never moves it (MEL-848).
  const overview = ga.overview, now = ga.now;
  ga.overview = async (...args) => { const o = await overview.apply(ga, args); delete o.my_agents; return o; };
  ga.now = () => now() + 60_000;
  const second = await ga.createGroup('My agents');
  ga.overview = overview; ga.now = now;
  check(second !== room && (await rooms()).length === 2, 'the fixture has a second, newer My agents');
  check((await ga.overview()).my_agents === room, 'the older deleted room still wins over a listed newer one');
  await ga.deleteConversation({ conv: second });
  check((await ga.overview()).my_agents === room, 'with both deleted, the oldest wins');
  await ga.sendDM({ conv: room, body: 'BACK' });
  check((await ga.overview()).my_agents === room, 'with the older one back and the newer deleted, the oldest wins');
  // MEL-848: the room is its signed root's. An older group renamed
  // "My agents" does not move it; a person added keeps it built in.
  await ga.manageGroup({ action: 'rename', conv: group, title: 'My agents' });
  check((await ga.overview()).my_agents === room && !(await ga.builtInGroup(group)), 'an older group renamed My agents does not move the room');
  for (const e of gw.users) await gw.caps(e, [...defaults, wire.CapGroup, wire.CapConvClear, wire.CapGroupInvitationControl]);
  const gb = gw.bob, invite = await ga.inviteGroup({ conv: room, person: gb.me.person });
  await gw.drain(gb); await gb.retryHeld(); await gb.decideGroup({ id: invite.id, accept: true }); await gw.drain(ga);
  if (ga.recoveringGroups) await ga.recoveringGroups; await ga.recoverGroupIntents(); await gw.drain(gb);
  const joined = (await ga.overview()).dms.find((d) => d.id === room);
  check(joined?.members?.length === 2, 'the person joined My agents: ' + JSON.stringify(joined?.members?.map((m) => m.label)));
  check((await ga.overview()).my_agents === room && await ga.builtInGroup(room), 'a person added keeps My agents built in');
  await refuses(() => ga.manageGroup({ action: 'rename', conv: room, title: 'Renamed' }), /built-in group/);
  await refuses(() => ga.manageGroup({ action: 'leave', conv: room }), /built-in group/);
  // A verified head ahead of its decryptable context is a wait: the room
  // stays the room, as in client groupturns (ErrGroupContextPending).
  const current = ga.groupCurrentState;
  ga.groupCurrentState = async (c, ...rest) => c === room ? Promise.reject(Object.assign(Error('context pending'), { reason: 'proof_pending' })) : current.apply(ga, [c, ...rest]);
  ga.changed?.();
  const waiting = await ga.overview();
  check((await ga.groupThread(room)).frozen && waiting.my_agents === room, 'a room waiting for its context stays My agents');
  ga.groupCurrentState = current; ga.changed?.();
  // The added person's identity proof conflicted here: still the room, and
  // creating "My agents" returns it (no duplicate).
  const pinned = await ga.store.get('persons', gb.me.person);
  await ga.store.write([{ s: 'persons', k: gb.me.person, v: { ...pinned, state: 'conflict' } }]); ga.changed?.();
  check((await ga.groupThread(room)).frozen && (await ga.overview()).my_agents === room, 'a conflicted member keeps My agents');
  const before = (await rooms()).length;
  check(await ga.createGroup('My agents') === room && (await rooms()).length === before, 'no duplicate My agents with a conflicted member');
  await ga.store.write([{ s: 'persons', k: gb.me.person, v: pinned }]); ga.changed?.();
  // A recovered owner (a new person ID, continuity to the old one): still
  // the room, and creating "My agents" returns it (no new room).
  const me = ga.me, persons = ga.logicalPersons, recovered = wire.newID();
  ga.me = { ...me, person: recovered };
  ga.logicalPersons = async () => new Map([...await persons.call(ga), [me.person, recovered], [recovered, recovered]]);
  ga.changed?.();
  const kept = (await rooms()).length;
  check((await ga.overview()).my_agents === room, 'a recovered owner keeps My agents');
  check(await ga.createGroup('My agents') === room && (await rooms()).length === kept, 'no new My agents for a recovered owner');
  ga.me = me; ga.logicalPersons = persons; ga.changed?.();
}

// Owner decision B (2026-11-30): a deleted chat comes back only for a turn
// sent after the deletion; one sent before it that arrives late stays out.
{
  const w4 = await world(), { alice: a4, bob: b4 } = w4;
  const chat = await a4.newDM(b4.address), root = (await a4.store.get('convs', chat)).root;
  await a4.sendDM({ conv: chat, body: 'BEFORE' });
  await a4.deleteConversation({ conv: chat });
  check(!(await a4.overview()).dms.some((d) => d.id === chat), 'the deleted chat leaves the list');
  const from = (ts, body) => wire.seal({ v: 2, id: id(), from: b4.address, to: a4.address, ts, conv: chat, root, lid: id(), kind: 'message', body }, b4.keys, a4.pub);
  await w4.receive(await from(Math.floor(now / 1000) - 60, 'SENT BEFORE THE DELETION'), a4);
  check(!(await a4.overview()).dms.some((d) => d.id === chat), 'a late turn sent before the deletion does not bring it back');
  check(!(await a4.store.all('inbox')).some((r) => r.body === 'SENT BEFORE THE DELETION'), 'the late older turn keeps no text');
  await w4.receive(await from(Math.floor(now / 1000) + 1, 'SENT AFTER THE DELETION'), a4);
  check((await a4.overview()).dms.some((d) => d.id === chat), 'a turn sent after the deletion lists it again');
}

// Owner decision C (2026-11-30): once the relay says a person deleted their
// account, their DM shows "Deleted account", sends nothing more, and keeps
// its history.
{
  const w5 = await world(), { alice: a5, bob: b5 } = w5;
  const chat = await a5.newDM(b5.address);
  await a5.sendDM({ conv: chat, body: 'BEFORE' });
  check(!(await a5.dm(chat)).frozen, 'the chat with bob sends before');
  deletedAccounts.add(b5.address);
  await a5.directory(b5.address);
  const row = (await a5.overview()).dms.find((d) => d.id === chat), view = await a5.dm(chat);
  check(/^Deleted account/.test(row?.frozen || '') && /^Deleted account/.test(view.frozen), 'the deleted account\'s chat says so and sends nothing more');
  check(view.messages.some((m) => m.body === 'BEFORE' || m.text === 'BEFORE'), 'its history stays readable');
  deletedAccounts.delete(b5.address);
}

console.log(JSON.stringify({ shapes, checks }));
