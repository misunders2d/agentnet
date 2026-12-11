// WebKit reads an IndexedDB record holding an X25519 CryptoKey back as null
// (bugs 312279, 328001): there the engine keeps its keys wrapped under an
// AES-GCM key (wire.newWrappedKeys) and everything else works as elsewhere.
import assert from "node:assert/strict";
import { Engine, HubError, memoryStore, probeStore } from "../static/engine.mjs";
import * as wire from "../static/wire.mjs";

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
crypto.subtle.generateKey = async function (...a) {
  const k = await generate.apply(this, a);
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
