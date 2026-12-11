// WebKit reads an IndexedDB record holding an X25519 CryptoKey back as null
// (bugs 312279, 328001): there the engine keeps its keys wrapped under an
// AES-GCM key (wire.newWrappedKeys) and everything else works as elsewhere.
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { Engine, HubError, memoryStore, probeStore } from "../static/engine.mjs";
import * as wire from "../static/wire.mjs";

// Apple WebKit's Ed25519 (CryptoKit cced25519_sign, bug 262499) returns a
// different valid signature each time the same bytes are signed.
const P = (1n << 255n) - 19n, L = (1n << 252n) + 27742317777372353535851937790883648493n;
const mod = (a, m = P) => ((a % m) + m) % m;
const pow = (a, e, m = P) => { let r = 1n; for (a = mod(a, m); e > 0n; e >>= 1n, a = mod(a * a, m)) if (e & 1n) r = mod(r * a, m); return r; };
const D = mod(-121665n * pow(121666n, P - 2n)), Gy = mod(4n * pow(5n, P - 2n));
const Gx = 15112221349535400772501151409588531511454012693041857206046113283949847762202n;
const edAdd = ([X1, Y1, Z1, T1], [X2, Y2, Z2, T2]) => {
  const A = mod((Y1 - X1) * (Y2 - X2)), B = mod((Y1 + X1) * (Y2 + X2)), C = mod(2n * D * T1 * T2), E = mod(2n * Z1 * Z2);
  const F = mod(B - A), G = mod(E - C), H = mod(E + C), I = mod(B + A);
  return [mod(F * G), mod(H * I), mod(G * H), mod(F * I)];
};
const edMul = (k, Q = [Gx, Gy, 1n, mod(Gx * Gy)]) => { let R = [0n, 1n, 1n, 0n]; for (; k > 0n; k >>= 1n, Q = edAdd(Q, Q)) if (k & 1n) R = edAdd(R, Q); return R; };
const le = (b) => b.reduceRight((a, x) => (a << 8n) | BigInt(x), 0n);
const encInt = (n) => Uint8Array.from({ length: 32 }, (_, i) => Number((n >> BigInt(i * 8)) & 255n));
const encPt = ([X, Y, Z]) => { const zi = pow(Z, P - 2n), x = mod(X * zi), y = mod(Y * zi), b = encInt(y); b[31] |= Number((x & 1n) << 7n); return b; };
const sha512 = (...ps) => { const h = createHash("sha512"); for (const p of ps) h.update(p); return new Uint8Array(h.digest()); };
function randEd25519(seed, pub, msg) {
  const h = sha512(seed); h[0] &= 248; h[31] &= 127; h[31] |= 64;
  const a = le(h.subarray(0, 32)), r = mod(le(sha512(h.subarray(32), randomBytes(32), msg)), L), R = encPt(edMul(r));
  const k = mod(le(sha512(R, pub, msg)), L), S = encInt(mod(r + k * a, L));
  return Uint8Array.from([...R, ...S]);
}
let randSign = false;
const edSeeds = new WeakMap(), wrappedSeeds = new Map();
const realWrap = crypto.subtle.wrapKey, realUnwrap = crypto.subtle.unwrapKey, realSign = crypto.subtle.sign;
crypto.subtle.wrapKey = async function (fmt, key, ...rest) {
  const ct = await realWrap.call(this, fmt, key, ...rest);
  if (edSeeds.has(key)) wrappedSeeds.set(Buffer.from(ct).toString("hex"), edSeeds.get(key));
  return ct;
};
crypto.subtle.unwrapKey = async function (fmt, ct, ...rest) {
  const key = await realUnwrap.call(this, fmt, ct, ...rest);
  const info = wrappedSeeds.get(Buffer.from(ct).toString("hex"));
  if (info) edSeeds.set(key, info);
  return key;
};
crypto.subtle.sign = async function (alg, key, data) {
  const name = typeof alg === "string" ? alg : alg?.name;
  if (randSign && name === "Ed25519" && edSeeds.has(key)) {
    const { seed, pub } = edSeeds.get(key);
    const bytes = data instanceof Uint8Array ? data : new Uint8Array(ArrayBuffer.isView(data) ? data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) : data);
    return randEd25519(seed, pub, bytes).buffer;
  }
  return realSign.call(this, alg, key, data);
};

const base = "https://relay.example", notKept = { message: "this browser did not keep what was written" };
const keysIn = (v) => v instanceof CryptoKey ? [v] : v && typeof v === "object" && !ArrayBuffer.isView(v) ? Object.values(v).flatMap(keysIn) : [];
const bytesIn = (v) => v instanceof Uint8Array ? [v] : v && typeof v === "object" && !(v instanceof CryptoKey) ? Object.values(v).flatMap(bytesIn) : [];

// dropping is a store that reads back null in place of any record holding a
// CryptoKey of the named algorithms, on every read.
function dropping(...names) {
  const st = memoryStore(), read = (v) => keysIn(v).some((k) => names.includes(k.algorithm.name)) ? null : v;
  const out = { ...st };
  for (const m of ["get", "getMany", "all", "after", "prefix"]) out[m] = async (...a) => { const v = await st[m](...a); return Array.isArray(v) ? v.map(read) : read(v); };
  return out;
}

// The private keys a wrapped record is made from: exportable only while it is made.
const secrets = [], generate = crypto.subtle.generateKey;
crypto.subtle.generateKey = async function (alg, extractable, usages) {
  if (randSign && (alg === "Ed25519" || alg?.name === "Ed25519")) {
    const tmp = await generate.call(this, alg, true, usages);
    const pkcs8 = new Uint8Array(await crypto.subtle.exportKey("pkcs8", tmp.privateKey));
    const info = { seed: pkcs8.slice(-32), pub: new Uint8Array(await crypto.subtle.exportKey("raw", tmp.publicKey)) };
    if (extractable) { secrets.push(info.seed); edSeeds.set(tmp.privateKey, info); return tmp; }
    const priv = await crypto.subtle.importKey("pkcs8", pkcs8, { name: "Ed25519" }, false, ["sign"]);
    edSeeds.set(priv, info);
    return { privateKey: priv, publicKey: tmp.publicKey };
  }
  const k = await generate.call(this, alg, extractable, usages);
  if (k.privateKey?.extractable) secrets.push(new Uint8Array(await crypto.subtle.exportKey("pkcs8", k.privateKey)).slice(-32));
  return k;
};
const kept = async (st, wrapped, k) => {
  const row = await st.get("kv", k);
  assert.equal(!!row.keys.wrap, wrapped, k);
  if (!wrapped) { assert.ok(row.keys.sign instanceof CryptoKey && row.keys.box instanceof CryptoKey); return row; }
  const [key, ...more] = keysIn(row);
  assert.deepEqual([more.length, key.algorithm.name, key.algorithm.length, key.extractable], [0, "AES-GCM", 256, false], k + ": the only CryptoKey kept");
  assert.notDeepEqual(row.keys.sign.iv, row.keys.box.iv);
  assert.ok(secrets.length, "private keys were seen");
  for (const s of secrets) for (const b of bytesIn(row)) assert.equal(Buffer.from(b).includes(s), false, k + ": a private key kept as it is");
  return row;
};

const peerKeys = await wire.newKeys(), peer = await wire.publicEntry(peerKeys, "peer/laptop");
const works = async (e) => {
  assert.deepEqual([e.keys.sign.extractable, e.keys.box.extractable], [false, false], "a private key can be exported");
  const me = await wire.publicEntry(e.keys, e.address);
  await wire.checkPublic(me); // signed
  assert.equal(await wire.fingerprint(me), e.fp, "another device's keys");
  const inner = (from, to, body) => ({ v: 1, id: wire.newID(), from, to, kind: "message", ts: 1, body });
  const out = await wire.seal(inner(e.address, peer.address, "out"), e.keys, peer);
  assert.equal((await wire.open(out, peerKeys, peer.address, me)).body, "out");
  const back = await wire.seal(inner(peer.address, e.address, "in"), peerKeys, me);
  assert.equal((await wire.open(back, e.keys, e.address, peer)).body, "in");
  assert.deepEqual(await wire.openLocal(e.keys, await wire.sealLocal(e.keys, { a: 1 })), { a: 1 });
};

// page is the page (re)loaded over st; its server answers as calls say.
const page = async (st, calls) => {
  const e = new Engine({ store: st, base, fetch: () => { throw Error("no network here"); } });
  e.call = async (m, path, body) => calls(path, typeof body === "string" ? JSON.parse(body) : body);
  await e.load();
  return e;
};
const down = () => { throw new HubError(503, "unavailable", "down"); };

async function joins(make, wrapped, probed = true) {
  { // an invitation, with the device link's consent signed by the same keys; the first try fails
    const st = make(), seen = [];
    if (probed) { await probeStore(st); assert.equal(await st.get("kv", "probe"), undefined, "the probe stays"); }
    const server = (up) => (path, body) => {
      if (path === "/v1/version") return { protocol: 1 };
      assert.equal(path, "/v1/join"); seen.push(body.public.box_recipient + body.public.sign_key);
      return up ? {} : down();
    };
    const link = async (keys, address) => ({ offer: wire.newID(), join: await wire.joinConsent(keys, address, "0".repeat(64), 1, "0".repeat(64)), mac: new Uint8Array(32) });
    const inv = { hub: base, label: "me", secret: "s" };
    await assert.rejects((await page(st, server(false))).joinWith(inv, "phone", link));
    await kept(st, wrapped, "joining");
    await (await page(st, server(true))).joinWith(inv, "phone", link);
    assert.equal(seen.length, 2); assert.equal(seen[0], seen[1], "a retry has other keys");
    assert.equal(await st.get("kv", "joining"), undefined);
    const e = await page(st, down);
    assert.equal(e.address, "me/phone"); await works(e);
    const row = await kept(st, wrapped, "identity");
    await e.setRevoked();
    const gone = await page(st, down);
    assert.ok(gone.revoked); await works(gone);
    assert.deepEqual((await kept(st, wrapped, "identity")).keys, row.keys);
    if (wrapped) { // a changed record gives no keys
      await st.write([{ s: "kv", k: "identity", v: { ...row, keys: { ...row.keys, box: { ...row.keys.box, key: row.keys.box.key.map((b, i) => i ? b : b ^ 1) } } } }]);
      await assert.rejects(page(st, down));
    }
  }
  { // Google: the nonce binds the keys over reloads, a lost answer and a refused first step
    const st = make(), seen = [];
    if (probed) await probeStore(st);
    const server = (answer) => (path, body) => {
      if (path === "/v1/google/prepare") return { address: "g-me/browser", email: "person@example.com", name: "Person" };
      assert.equal(path, "/v1/google/join"); seen.push(body.public.box_recipient + body.public.sign_key);
      return answer();
    };
    const nonce = await (await page(st, down)).googleNonce();
    await kept(st, wrapped, "google_joining");
    await assert.rejects((await page(st, server(down))).joinGoogle("t", "browser"));
    assert.ok((await kept(st, wrapped, "google_joining")).first);
    await assert.rejects((await page(st, server(() => { throw new HubError(409, "roster_stale", "stale"); }))).joinGoogle("t", "browser"));
    assert.equal((await kept(st, wrapped, "google_joining")).first, undefined);
    assert.equal(await (await page(st, down)).googleNonce(), nonce, "the nonce names other keys");
    await (await page(st, server(() => ({})))).joinGoogle("t", "browser");
    assert.equal(new Set(seen).size, 1, "a retry has other keys"); assert.equal(seen.length, 3);
    assert.equal(await st.get("kv", "google_joining"), undefined);
    const e = await page(st, down);
    assert.equal(e.address, "g-me/browser"); await works(e); await kept(st, wrapped, "identity");
  }
}

await joins(memoryStore, false);
for (const names of [["X25519"], ["X25519", "Ed25519"]]) for (const probed of [true, false]) await joins(() => dropping(...names), true, probed); // not probed: another workspace's store

// Apple WebKit bug 262499: Ed25519 signs differently on every call.
// Every join path must sign publicEntry once and reuse its box_sig across
// consent, roster, MAC, request and retries.
randSign = true;
{
  const pcKeys = await wire.newKeys(), pcAddr = "g-vitalii/windows-pc", email = "vitalii@mellanni.com";
  const r0 = await wire.newRoster(pcKeys, pcAddr, "Vitalii", email);
  const pcPub = r0.devices[0], pcFP = await wire.fingerprint(pcPub);
  const r1 = await wire.nextRoster(pcKeys, pcAddr, r0, [pcPub], null, "Vitalii", [pcFP], "a".repeat(64));
  const headHash = await wire.rosterHash(r1), headObj = JSON.parse(wire.rosterJSON(r1)), apObj = JSON.parse(wire.marshalPublic(pcPub));

  // Sanity: confirm our mock signer actually produces distinct valid signatures on identical bytes.
  const probeK = await wire.newKeys(), p1 = await wire.publicEntry(probeK, "g-vitalii/a"), p2 = await wire.publicEntry(probeK, "g-vitalii/a");
  assert.notEqual(wire.b64(p1.box_sig), wire.b64(p2.box_sig), "randomized Ed25519 test hook must vary box_sig");

  // 1. Google second-device link (Vitalii & Bohdan iPhone bug) + retry + legacy pending.link without pub.
  const st = dropping("X25519"), boxSigs = [];
  await probeStore(st);
  const server = (answer) => async (path, body) => {
    if (path === "/v1/google/prepare") return { address: "g-vitalii/iphone", email, name: "Vitalii", head: headObj, approver: apObj };
    assert.equal(path, "/v1/google/join");
    const pub = await wire.parsePublic(body.public);
    assert.ok(await wire.checkJoin(r1.person, r1.seq + 1, headHash, pub, wire.unb64(body.link.join, "join")), "join consent must match req.Public box_sig");
    boxSigs.push(body.public.box_sig);
    return answer();
  };
  await (await page(st, down)).googleNonce();
  // Seed a legacy pending link without saved pub: must be rebuilt cleanly with matching pub.
  const pre = await st.get("kv", "google_joining");
  await st.write([{ s: "kv", k: "google_joining", v: { ...pre, address: "g-vitalii/iphone", email, link: { email, person: r1.person, seq: r1.seq, roster: headHash, approver: { address: pcAddr, fingerprint: pcFP }, expires: Math.floor(Date.now() / 1000) + 300, offer: wire.newID(), join: new Uint8Array(64) } } }]);
  await assert.rejects((await page(st, server(down))).joinGoogle("t", "iphone"));
  assert.ok((await st.get("kv", "google_joining")).pub, "pub must be saved in google_joining");
  await (await page(st, server(() => ({})))).joinGoogle("t", "iphone");
  assert.equal(boxSigs.length, 2);
  assert.equal(boxSigs[0], boxSigs[1], "Google link retry must reuse identical box_sig");

  // 2. Google first-device: req.Public and first.devices[0] share exact box_sig across retry.
  const stFirst = dropping("X25519"), firstSigs = [];
  await probeStore(stFirst);
  const firstSrv = (answer) => async (path, body) => {
    if (path === "/v1/google/prepare") return { address: "g-new/iphone", email: "new@mellanni.com", name: "New" };
    assert.equal(path, "/v1/google/join");
    assert.equal(body.public.box_sig, body.first.devices[0].box_sig, "first roster device must share req.Public box_sig");
    firstSigs.push(body.public.box_sig);
    return answer();
  };
  await assert.rejects((await page(stFirst, firstSrv(down))).joinGoogle("t", "iphone"));
  await (await page(stFirst, firstSrv(() => ({})))).joinGoogle("t", "iphone");
  assert.equal(firstSigs.length, 2);
  assert.equal(firstSigs[0], firstSigs[1], "Google first retry must reuse identical box_sig");

  // 3. Device-link join (joinAndLink) + retry: consent, MAC and request share exact box_sig.
  const stLink = dropping("X25519"), linkSigs = [];
  await probeStore(stLink);
  const b64u = (v) => Buffer.from(JSON.stringify(v)).toString("base64url");
  const invite = "agentnet-invite-v1:" + b64u({ hub: base, label: "g-vitalii", secret: "inv-secret" });
  const offer = wire.newID(), code = wire.LinkPrefix + b64u({
    v: 2, invite, offer, person: r1.person, seq: r1.seq, roster: headHash,
    approver: { address: pcAddr, fingerprint: pcFP },
    secret: wire.b64(randomBytes(32)), expires: Math.floor(Date.now() / 1000) + 300,
  });
  const decOffer = wire.decodeOffer(code);
  const linkSrv = (answer) => async (path, body) => {
    if (path === "/v1/version") return { protocol: 1 };
    assert.equal(path, "/v1/join");
    const pub = await wire.parsePublic(body.public), joinBytes = wire.unb64(body.link.join, "join");
    assert.ok(await wire.checkJoin(r1.person, r1.seq + 1, headHash, pub, joinBytes), "device-link consent must match req.Public box_sig");
    const wantMAC = wire.b64(await wire.linkMAC(decOffer, pub, joinBytes));
    assert.equal(body.link.mac, wantMAC, "device-link MAC must match req.Public box_sig");
    linkSigs.push(body.public.box_sig);
    return answer();
  };
  await assert.rejects((await page(stLink, linkSrv(down))).joinAndLink(code, "iphone"));
  await (await page(stLink, linkSrv(() => ({})))).joinAndLink(code, "iphone");
  assert.equal(linkSigs.length, 2);
  assert.equal(linkSigs[0], linkSigs[1], "device-link retry must reuse identical box_sig");
}
randSign = false;

// A device enrolled before this build: its CryptoKey record, and no probe.
{
  const st = memoryStore(), keys = await wire.newKeys(), address = "me/phone", fingerprint = await wire.fingerprint(await wire.publicEntry(keys, address));
  await st.write([{ s: "kv", k: "identity", v: { address, keys, fingerprint, joined: 1 } }]);
  await works(await page(st, down)); await kept(st, false, "identity");
}
// A wrapped device still loads once its browser keeps CryptoKeys (fixed).
{
  const st = memoryStore(), keys = await wire.newWrappedKeys(), address = "me/phone", fingerprint = await wire.fingerprint(await wire.publicEntry(await wire.openKeys(keys), address));
  await st.write([{ s: "kv", k: "identity", v: { address, keys, fingerprint, joined: 1 } }]);
  await probeStore(st); await works(await page(st, down));
}
// Storage that keeps nothing, or no key of any kind, or another record's keys, is refused as before.
await assert.rejects(probeStore({ ...memoryStore(), write: async () => {} }), notKept);
await assert.rejects(probeStore(dropping("X25519", "Ed25519", "AES-GCM")), notKept);
{
  const st = memoryStore(), other = await wire.newKeys();
  await assert.rejects(probeStore({ ...st, get: async (...a) => ({ ...(await st.get(...a)), keys: other }) }), notKept);
}
console.log("webkit keys check passed");
