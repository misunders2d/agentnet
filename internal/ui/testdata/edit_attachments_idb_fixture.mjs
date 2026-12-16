// Browser-side real IndexedDB (openIDB + control_ref indexes) regression fixture for MEL-913.
// Runs inside an isolated throwaway Chromium context on loopback via edit_attachments_idb_rendered.cjs.
import { Engine, openIDB } from "/assets/engine.mjs";
import * as wire from "/assets/wire.mjs";

const enc = new TextEncoder();
const dec = new TextDecoder();

const assert = {
  ok(v, msg) {
    if (!v) throw new Error(msg || "Expected truthy value");
  },
  equal(a, b, msg) {
    if (!Object.is(a, b)) throw new Error((msg || "Values differ") + `: got ${JSON.stringify(a)}, want ${JSON.stringify(b)}`);
  },
  deepEqual(a, b, msg) {
    const sa = JSON.stringify(canonical(a)), sb = JSON.stringify(canonical(b));
    if (sa !== sb) throw new Error((msg || "Structures differ") + `\n got: ${sa}\nwant: ${sb}`);
  },
  async rejects(fn, pattern, msg) {
    let failed = false;
    try {
      await fn();
    } catch (e) {
      failed = true;
      if (pattern && !pattern.test(String(e?.message || e))) {
        throw new Error((msg || "Unexpected rejection") + `: got "${e?.message || e}", want ${pattern}`);
      }
    }
    if (!failed) throw new Error(msg || "Expected rejection");
  },
};

function canonical(v) {
  if (v === undefined) return ["undefined"];
  if (v === null) return ["null"];
  const t = typeof v;
  if (t === "number") return ["number", Object.is(v, -0) ? "-0" : String(v)];
  if (t === "string" || t === "boolean" || t === "bigint") return [t, String(v)];
  if (typeof CryptoKey !== "undefined" && v instanceof CryptoKey) {
    return ["CryptoKey", v.type, v.extractable, canonical(v.algorithm), [...v.usages].sort()];
  }
  if (ArrayBuffer.isView(v)) {
    return [v.constructor.name, Array.from(new Uint8Array(v.buffer, v.byteOffset, v.byteLength))];
  }
  if (v instanceof ArrayBuffer) {
    return ["ArrayBuffer", Array.from(new Uint8Array(v))];
  }
  if (v instanceof Date) return ["Date", String(v.getTime())];
  if (Array.isArray(v)) return ["Array", v.map(canonical)];
  return ["Object", Object.keys(v).sort().map((k) => [k, canonical(v[k])])];
}

function rawOpen(dbName) {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(dbName);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function idbReq(req) {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function inspectSchema(dbName) {
  const db = await rawOpen(dbName);
  try {
    const tx = db.transaction(["inbox", "outbox"], "readonly");
    return {
      version: db.version,
      stores: Array.from(db.objectStoreNames).sort(),
      inboxHasControlRef: tx.objectStore("inbox").indexNames.contains("control_ref"),
      outboxHasControlRef: tx.objectStore("outbox").indexNames.contains("control_ref"),
    };
  } finally {
    db.close();
  }
}

async function queryControlRefIndex(dbName, storeName, key) {
  const db = await rawOpen(dbName);
  try {
    const tx = db.transaction(storeName, "readonly");
    return await idbReq(tx.objectStore(storeName).index("control_ref").getAll(IDBKeyRange.only(key)));
  } finally {
    db.close();
  }
}

async function snapshotDB(dbName) {
  const db = await rawOpen(dbName);
  try {
    const names = Array.from(db.objectStoreNames).sort();
    const tx = db.transaction(names, "readonly");
    const snap = {};
    for (const name of names) {
      const s = tx.objectStore(name);
      const [keys, vals] = await Promise.all([idbReq(s.getAllKeys()), idbReq(s.getAll())]);
      snap[name] = keys.map((k, i) => [k, canonical(vals[i])]);
    }
    return JSON.stringify(snap);
  } finally {
    db.close();
  }
}

const staged = (name, text) => {
  const bytes = enc.encode(text);
  return { name, size: bytes.length, arrayBuffer: async () => bytes.buffer.slice(0) };
};

const fullCaps = [
  wire.CapEnv2, wire.CapPerson, wire.CapControl, wire.CapControlV2, wire.CapAgentIdentity,
  wire.CapExternalParticipation, wire.CapHumanParticipation, wire.CapConversationAudience,
  wire.CapGroupHumanParticipation, wire.CapGroupInvitationControl, wire.CapGroupInvitationManage,
  wire.CapGroup, wire.CapRoom, wire.CapTopicParticipation, wire.CapTopicContext,
  wire.CapSharedTopicTitle, wire.CapConversationResources,
];

const jsonResp = (v, status = 200) => new Response(v == null ? null : JSON.stringify(v), { status });

async function makeIDBWorld(runTag) {
  const realm = "f".repeat(32);
  let clock = 1791600000123;
  const now = () => clock++;
  const pubs = new Map(), profiles = new Map(), rosters = new Map(), blobs = new Map(), posts = [];
  const base = location.origin;

  const syntheticFetch = async (url, o = {}) => {
    const p = new URL(url, base).pathname;
    if (p === "/v1/version") {
      return jsonResp({ features: ["env2", "env3", "person2", "caps", "notify1"], realm_id: realm });
    }
    if (p.endsWith("/profile")) return jsonResp(profiles.get(p.slice(11, -8)));
    if (p.startsWith("/v1/persons/") && p.endsWith("/chain")) {
      const pid = p.slice(12, -6), after = Number(new URL(url, base).searchParams.get("after"));
      return jsonResp({ records: (rosters.get(pid) || []).filter((r) => r.seq > after), more: false });
    }
    if (/^\/v1\/agents\/[^/]+\/[^/]+$/.test(p)) {
      return jsonResp({ public: JSON.parse(wire.marshalPublic(pubs.get(p.slice(11)))) });
    }
    if (p === "/v1/messages") {
      const env = wire.parseEnvelope(o.body);
      await wire.verifyEnvelope(env, pubs.get(env.from).sign_key);
      assert.ok(!!o.headers?.["X-Agentnet-Sig"], "signed relay message post");
      posts.push(o.body);
      return jsonResp({ state: "custody" });
    }
    if (p.endsWith("/wait")) return jsonResp({ state: "custody" });
    if (p.endsWith("/ack") || p === "/v1/caps") return jsonResp(null, 204);
    if (p === "/v1/blobs") {
      const b = JSON.parse(o.body);
      if (!blobs.has(b.id)) blobs.set(b.id, { ...b, received: 0, state: "uploading", ct: new Uint8Array(b.size) });
      return jsonResp(blobs.get(b.id));
    }
    if (p.startsWith("/v1/blobs/")) {
      const b = blobs.get(p.split("/")[3]);
      if (p.endsWith("/data")) return new Response(b.ct);
      if (p.endsWith("/complete")) { b.state = "stored"; return jsonResp(b); }
      if (o.method === "PUT") {
        const bytes = new Uint8Array(o.body);
        b.ct.set(bytes, b.received);
        b.received += bytes.length;
      }
      return jsonResp(b);
    }
    throw new Error("unexpected synthetic relay path: " + p);
  };

  const openEngine = async (dbName) => {
    const store = await openIDB(dbName);
    const e = new Engine({ store, base, fetch: syntheticFetch, now });
    e.dbName = dbName;
    e.realm = realm;
    e.connected = false;
    return e;
  };

  const reopenEngine = async (prev, closePrev = true) => {
    if (closePrev) prev.store.close();
    const e = await openEngine(prev.dbName);
    const loaded = await e.load();
    assert.equal(loaded, true, "reopened Engine.load() must restore identity");
    e.pub = prev.pub;
    e.roster = prev.roster;
    return e;
  };

  const seedUser = async (name) => {
    const e = await openEngine(`mel913-${runTag}-${name}`);
    e.keys = await wire.newKeys();
    e.address = name + "/desk";
    e.pub = await wire.publicEntry(e.keys, e.address);
    e.fp = await wire.fingerprint(e.pub);
    e.roster = await wire.newRoster(e.keys, e.address, name);
    e.me = await e.personRecord([e.roster], "self", null);
    await e.store.write([
      { s: "kv", k: "identity", v: { keys: e.keys, address: e.address, fingerprint: e.fp } },
      { s: "kv", k: "person", v: e.me },
      { s: "kv", k: "notices_settled", v: true },
      { s: "kv", k: "delivered-carrier-repair-v1", v: { done: true } },
    ]);
    pubs.set(e.address, e.pub);
    rosters.set(e.me.person, [JSON.parse(wire.rosterJSON(e.roster))]);
    return e;
  };

  const setCaps = async (e) => {
    const session = wire.newID();
    profiles.set(e.address, {
      person: JSON.parse(wire.rosterJSON(e.roster)),
      live: true,
      sessions: [session],
      caps: [JSON.parse(wire.capsJSON(await wire.newCaps(e.keys, e.address, session, fullCaps)))],
    });
  };

  const alice = await seedUser("alice");
  const bob = await seedUser("bob");
  const users = [alice, bob];
  for (const e of users) {
    await setCaps(e);
    for (const other of users) {
      const p = await e.personRecord([other.roster], other === e ? "self" : "pinned", null);
      await e.store.write([
        { s: "persons", k: p.person, v: p },
        { s: "pins", k: other.address, v: { address: other.address, json: wire.marshalPublic(other.pub), fingerprint: other.fp, pending: null } },
      ]);
    }
  }

  // Linked sibling human device for alice (alice/phone) so inbox controls are authentically signed.
  const phone = await openEngine(`mel913-${runTag}-phone`);
  phone.keys = await wire.newKeys();
  phone.address = "alice/phone";
  phone.pub = await wire.publicEntry(phone.keys, phone.address);
  phone.fp = await wire.fingerprint(phone.pub);
  const join = await wire.joinConsent(phone.keys, phone.address, alice.me.person, alice.me.seq + 1, alice.me.hash);
  const next = await wire.nextRoster(
    alice.keys, alice.address, alice.roster,
    [...alice.me.devices.map((d) => pubs.get(d.address)), phone.pub],
    join, alice.roster.label, [...await wire.rosterHumans(alice.roster), phone.fp],
  );
  await wire.verifyNext(next, alice.roster);
  const steps = [...await Promise.all(rosters.get(alice.me.person).map((r) => wire.parseRoster(r))), next];
  alice.me = await alice.personRecord(steps, "self", alice.me);
  alice.roster = next;
  phone.me = await phone.personRecord(steps, "self", null);
  phone.roster = next;
  pubs.set(phone.address, phone.pub);
  rosters.set(alice.me.person, steps.map((r) => JSON.parse(wire.rosterJSON(r))));
  await alice.store.write([{ s: "kv", k: "person", v: alice.me }]);
  await alice.pinDevices(alice.me);
  await phone.store.write([
    { s: "kv", k: "identity", v: { keys: phone.keys, address: phone.address, fingerprint: phone.fp } },
    { s: "kv", k: "person", v: phone.me },
    { s: "kv", k: "notices_settled", v: true },
    { s: "kv", k: "delivered-carrier-repair-v1", v: { done: true } },
    ...(await alice.store.all("persons")).filter((p) => p.person !== phone.me.person).map((p) => ({ s: "persons", k: p.person, v: p })),
    ...(await alice.store.all("pins")).map((p) => ({ s: "pins", k: p.address, v: p })),
  ]);
  await setCaps(alice);
  await setCaps(phone);
  users.push(phone);

  const conv = await alice.newDM(bob.address);
  await phone.store.write([{ s: "convs", k: conv, v: await alice.store.get("convs", conv) }]);

  const drain = async (activeUsers, target) => {
    for (const sender of activeUsers) {
      const rows = (await sender.store.all("outbox")).sort((a, b) => (a.send_order ?? a.at) - (b.send_order ?? b.at));
      for (const row of rows) {
        if (row.to === target.address && ["queued", "waiting"].includes(row.state)) {
          await sender.post(row);
        }
      }
    }
    for (const raw of posts) {
      const env = wire.parseEnvelope(raw);
      if (env.to === target.address && !(await target.store.get("inbox", env.id)) && !(await target.store.get("held", env.id))) {
        await target.admit(raw, env);
      }
    }
  };

  return { alice, bob, phone, conv, posts, blobs, openEngine, reopenEngine, drain };
}

export async function runEditAttachmentsIDBCheck() {
  const runTag = wire.newID().slice(0, 8);
  const w = await makeIDBWorld(runTag);
  let { alice, bob, phone } = w;
  const { conv, posts, blobs, reopenEngine, drain } = w;
  const openStores = [];
  const track = (e) => { openStores.push(e); return e; };
  track(alice); track(bob); track(phone);

  try {
    // 0. Verify real IndexedDB schema version 12 + real control_ref indexes on inbox & outbox.
    const schema = await inspectSchema(alice.dbName);
    assert.equal(schema.version, 12, "openIDB version must be 12");
    assert.equal(schema.inboxHasControlRef, true, "inbox must have real control_ref index");
    assert.equal(schema.outboxHasControlRef, true, "outbox must have real control_ref index");

    // 1. Successful file edit persisted across real IDB close + reopen (sender & receiver).
    const origA = "ORIG-AAA-01", origB = "ORIG-BBB-02";
    const editA = "EDIT-AAA-01", addC = "ADD-CCC-003";
    assert.equal(origA.length, editA.length, "same-name same-size invariant");

    const sent1 = await alice.api("/api/dm/send", {
      conv,
      body: "initial caption",
      files: [staged("a.txt", origA), staged("b.txt", origB)],
    });
    await drain([alice, bob, phone], bob);
    await drain([alice, bob, phone], phone);
    const dmA0 = (await alice.api("/api/dm?id=" + conv)).messages.find((m) => m.lid === sent1.lid);
    const dmB0 = (await bob.api("/api/dm?id=" + conv)).messages.find((m) => m.lid === sent1.lid);
    assert.ok(dmA0 && dmB0, "M1 delivered to alice and bob");
    assert.equal(Object.hasOwn(dmA0, "revision_key"), false, "unedited M1 omits revision_key on sender");
    assert.equal(Object.hasOwn(dmB0, "revision_key"), false, "unedited M1 omits revision_key on receiver");
    const ref1 = { id: sent1.lid, fingerprint: alice.fp };
    const fan = [
      { person: alice.me.person, roster: alice.me.hash },
      { person: bob.me.person, roster: bob.me.hash },
    ];

    await alice.api("/api/message/edit", {
      conv, id: dmA0.id, dir: "out", text: "edited rev 1", base_rev: 0, base_revision_key: "",
      files: [{ keep: 1 }, { file: staged("a.txt", editA) }, { file: staged("c.txt", addC) }],
    });
    await drain([alice, bob, phone], bob);
    await drain([alice, bob, phone], phone);

    // Close and reopen real IDB for BOTH alice and bob via openIDB + Engine.load().
    alice = track(await reopenEngine(alice, true));
    bob = track(await reopenEngine(bob, true));

    const outIdx1 = await queryControlRefIndex(alice.dbName, "outbox", [conv, ref1.id, ref1.fingerprint]);
    const inIdx1 = await queryControlRefIndex(bob.dbName, "inbox", [conv, ref1.id, ref1.fingerprint]);
    const rev1Out = outIdx1.find((r) => r.sub === wire.SubRevision && JSON.parse(r.body).rev === 1);
    assert.ok(rev1Out, "reopened alice outbox control_ref index holds rev 1");
    assert.ok(inIdx1.some((r) => r.sub === wire.SubRevision && JSON.parse(r.body).rev === 1), "reopened bob inbox control_ref index holds rev 1");
    const expectedRK1 = rev1Out.lid + "/" + rev1Out.lid;

    for (const [who, eng, msg, dir] of [["alice", alice, dmA0, "out"], ["bob", bob, dmB0, "in"]]) {
      const m = (await eng.api("/api/dm?id=" + conv)).messages.find((x) => x.lid === sent1.lid);
      assert.equal(m.revision, 1, who + " reopened rev 1");
      assert.equal(m.revision_key, expectedRK1, who + " reopened rev 1 emits exact revision_key");
      assert.equal(m.text, "edited rev 1", who + " reopened text");
      assert.deepEqual(m.attachments.map((a) => a.name), ["b.txt", "a.txt", "c.txt"], who + " reopened attachment order");
      assert.equal(dec.decode((await eng.api(`/api/file?id=${msg.id}&i=0&dir=${dir}`)).bytes), origB, who + " reopened kept b.txt");
      assert.equal(dec.decode((await eng.api(`/api/file?id=${msg.id}&i=1&dir=${dir}`)).bytes), editA, who + " reopened replaced same-size a.txt");
      assert.equal(dec.decode((await eng.api(`/api/file?id=${msg.id}&i=2&dir=${dir}`)).bytes), addC, who + " reopened added c.txt");
      await assert.rejects(() => eng.api(`/api/file?id=${msg.id}&i=3&dir=${dir}`), /no such file/);
    }

    // Mismatched base_revision_key with matching base_rev: 1 fails with zero IDB mutations.
    const snapBeforeBadKey = await snapshotDB(alice.dbName);
    await assert.rejects(
      () => alice.api("/api/message/edit", {
        conv, id: dmA0.id, dir: "out", text: "stale key on rev 1", base_rev: 1, base_revision_key: "0".repeat(32) + "/" + "0".repeat(32),
      }),
      /edited elsewhere/,
      "mismatched base_revision_key rejects on real IDB",
    );
    assert.equal(await snapshotDB(alice.dbName), snapBeforeBadKey, "mismatched base_revision_key leaves real IDB unchanged");

    // Helper: inject a competing change right before commitControls' atomic IDB store.write,
    // then prove rejection creates zero writes across all IDB stores, zero kept/ file leakage,
    // and zero relay posts/blob uploads.
    const rejectedShas = [];
    const runAtomicRace = async ({ label, msgId, targetConv, targetRefId, editPayload, rejectedText, expectErr, inject }) => {
      const rejBytes = enc.encode(rejectedText);
      const rejSha = wire.hex(await wire.sha256(rejBytes));
      rejectedShas.push(rejSha);
      const origWrite = alice.store.write.bind(alice.store);
      const origPostControls = alice.postControls.bind(alice);
      let fired = false;
      let postControlsCalls = 0;
      let snapBefore = null;
      let postsBefore = 0;
      let blobsBefore = 0;

      alice.postControls = (recs) => {
        postControlsCalls++;
        return origPostControls(recs);
      };

      alice.store.write = async (ops, checks) => {
        const isRevCommit = !fired &&
          ops.some((o) => o.s === "outbox" && o.v?.control && o.v?.sub === wire.SubRevision && o.v?.ref?.id === targetRefId) &&
          (checks || []).some((c) => Array.isArray(c.control_ref));
        if (isRevCommit) {
          fired = true;
          alice.store.write = origWrite;
          alice.connected = false;
          await inject();
          if (alice.historyRun) await alice.historyRun.catch(() => {});
          snapBefore = await snapshotDB(alice.dbName);
          postsBefore = posts.length;
          blobsBefore = blobs.size;
          // Enable connected right before the atomic write so an unrejected commit would post.
          alice.connected = true;
        }
        return origWrite(ops, checks);
      };

      try {
        await assert.rejects(
          () => alice.api("/api/message/edit", {
            ...(targetConv ? { conv: targetConv } : {}),
            id: msgId,
            dir: "out",
            ...editPayload,
            files: [{ file: { name: label + ".txt", size: rejBytes.length, arrayBuffer: async () => rejBytes.buffer.slice(0) } }],
          }),
          expectErr,
          label + " must fail atomically",
        );
      } finally {
        alice.store.write = origWrite;
        alice.postControls = origPostControls;
        alice.connected = false;
      }

      // Allow any accidental fire-and-forget postControls/queueOutbox/history microtask to surface.
      await new Promise((r) => setTimeout(r, 25));

      assert.equal(fired, true, label + ": injection must fire right at commitControls atomic write");
      assert.equal(postControlsCalls, 0, label + ": postControls must never be called on rejected revision");
      const snapAfter = await snapshotDB(alice.dbName);
      assert.equal(snapAfter, snapBefore, label + ": rejected revision must produce ZERO writes across all IDB stores");
      assert.equal(await alice.store.get("files", "kept/" + rejSha), undefined, label + ": no kept/ file leakage");
      assert.equal(posts.length, postsBefore, label + ": zero relay posts");
      assert.equal(blobs.size, blobsBefore, label + ": zero blob uploads");
    };

    const admitFromPhone = async (ref, sub, body, lid = wire.newID()) => {
      const raw = await wire.seal({
        v: wire.Version3, id: wire.newID(), from: phone.address, to: alice.address,
        ts: Math.floor(Date.now() / 1000), kind: "message", sub, body, ref, conv, lid, replica: true, fan,
      }, phone.keys, alice.pub);
      const env = wire.parseEnvelope(raw);
      await alice.admit(raw, env);
      return { id: env.id, lid };
    };

    // runAtomicRace enables alice.connected right before the atomic write so an accidental postControls() would post.
    const origBSha = wire.hex(await wire.sha256(enc.encode(origB)));

    // 2. Competing INBOX revision (counter bump rev 2, low lid) inserted just before atomic write.
    await runAtomicRace({
      label: "inbox-rev-bump",
      msgId: dmA0.id,
      targetConv: conv,
      targetRefId: sent1.lid,
      editPayload: { text: "stale local rev 2", base_rev: 1 },
      rejectedText: "MUST-NOT-LEAK-INBOX-BUMP",
      expectErr: /edited elsewhere/,
      inject: async () => {
        await admitFromPhone(ref1, wire.SubRevision, JSON.stringify({
          rev: 2, text: "phone rev 2 low-id", files: [{ name: "b.txt", size: origB.length, sha256: origBSha }],
        }), "1".repeat(32));
      },
    });
    {
      const m = (await alice.api("/api/dm?id=" + conv)).messages.find((x) => x.lid === sent1.lid);
      assert.equal(m.revision, 2, "competing inbox rev 2 preserved");
      assert.equal(m.text, "phone rev 2 low-id");
      assert.deepEqual(m.attachments.map((a) => a.name), ["b.txt"]);
      assert.equal(dec.decode((await alice.api(`/api/file?id=${dmA0.id}&i=0&dir=out`)).bytes), origB);
      const inIdx = await queryControlRefIndex(alice.dbName, "inbox", [conv, ref1.id, ref1.fingerprint]);
      assert.ok(inIdx.some((r) => r.lid === "1".repeat(32)), "real inbox control_ref index holds competing rev 2");
    }

    // 3. Competing INBOX revision with SAME counter (rev 2) and DIFFERENT higher id ("e"... > "1"...)
    //    inserted just before atomic write.
    await runAtomicRace({
      label: "inbox-same-counter-diff-id",
      msgId: dmA0.id,
      targetConv: conv,
      targetRefId: sent1.lid,
      editPayload: { text: "stale local over rev 2", base_rev: 2 },
      rejectedText: "MUST-NOT-LEAK-INBOX-TIE",
      expectErr: /edited elsewhere/,
      inject: async () => {
        await admitFromPhone(ref1, wire.SubRevision, JSON.stringify({
          rev: 2, text: "phone rev 2 tie-winner", files: [],
        }), "e".repeat(32));
      },
    });
    {
      const m = (await alice.api("/api/dm?id=" + conv)).messages.find((x) => x.lid === sent1.lid);
      assert.equal(m.revision, 2, "same-counter inbox tie-winner rev preserved");
      assert.equal(m.text, "phone rev 2 tie-winner");
      assert.deepEqual(m.attachments, [], "same-counter inbox tie-winner empty files preserved");
    }

    // 4. Competing OUTBOX revision (counter bump rev 3) committed by a second real Engine tab
    //    opened on the SAME IndexedDB database just before atomic write.
    const aliceTab2 = track(await reopenEngine(alice, false));
    aliceTab2.connected = false;
    await runAtomicRace({
      label: "outbox-rev-bump",
      msgId: dmA0.id,
      targetConv: conv,
      targetRefId: sent1.lid,
      editPayload: { text: "stale tab1 rev 3", base_rev: 2 },
      rejectedText: "MUST-NOT-LEAK-OUTBOX-BUMP",
      expectErr: /edited elsewhere/,
      inject: async () => {
        await aliceTab2.api("/api/message/edit", {
          conv, id: dmA0.id, dir: "out", text: "tab2 rev 3", base_rev: 2,
          files: [{ file: staged("tab2.txt", "TAB2-REV3-BYTES") }],
        });
      },
    });
    let tab2Rev3Lid = "";
    {
      const m = (await alice.api("/api/dm?id=" + conv)).messages.find((x) => x.lid === sent1.lid);
      assert.equal(m.revision, 3, "competing outbox tab2 rev 3 preserved");
      assert.equal(m.text, "tab2 rev 3");
      assert.deepEqual(m.attachments.map((a) => a.name), ["tab2.txt"]);
      assert.equal(dec.decode((await alice.api(`/api/file?id=${dmA0.id}&i=0&dir=out`)).bytes), "TAB2-REV3-BYTES");
      const outIdx = await queryControlRefIndex(alice.dbName, "outbox", [conv, ref1.id, ref1.fingerprint]);
      const rev3Row = outIdx.find((r) => r.sub === wire.SubRevision && JSON.parse(r.body).rev === 3);
      assert.ok(rev3Row, "real outbox control_ref index holds tab2 rev 3");
      tab2Rev3Lid = rev3Row.lid;
      assert.ok(tab2Rev3Lid < "f".repeat(32), "tab2 rev 3 lid strictly below all-f tie winner");
    }

    // 5. Competing OUTBOX revision with SAME counter (rev 3) and DIFFERENT higher id ("f"...)
    //    inserted via second IDB handle just before atomic write.
    await runAtomicRace({
      label: "outbox-same-counter-diff-id",
      msgId: dmA0.id,
      targetConv: conv,
      targetRefId: sent1.lid,
      editPayload: { text: "stale tab1 rev 4 over tab2", base_rev: 3 },
      rejectedText: "MUST-NOT-LEAK-OUTBOX-TIE",
      expectErr: /edited elsewhere/,
      inject: async () => {
        const tieId = wire.newID();
        const tieLid = "f".repeat(32);
        const tieBody = JSON.stringify({ rev: 3, text: "outbox rev 3 tie-winner", files: [] });
        const env = await wire.seal({
          v: wire.Version3, id: tieId, from: alice.address, to: bob.address,
          ts: Math.floor(Date.now() / 1000), kind: "message", sub: wire.SubRevision,
          body: tieBody, ref: ref1, conv, lid: tieLid, replica: false, fan,
        }, alice.keys, bob.pub);
        await aliceTab2.store.write([{
          s: "outbox", k: tieId,
          v: {
            v: 3, control: true, id: tieId, conv, lid: tieLid, to: bob.address,
            recipient_fp: bob.fp, required_cap: wire.CapControlV2, fp: alice.fp,
            own: false, person: alice.me.person, kind: "message", sub: wire.SubRevision,
            body: tieBody, ref: ref1, at: Date.now(), aside: true, state: "queued",
            detail: "", envelope: env, revision_files_cap: true,
          },
        }]);
      },
    });
    {
      const m = (await alice.api("/api/dm?id=" + conv)).messages.find((x) => x.lid === sent1.lid);
      assert.equal(m.revision, 3, "same-counter outbox tie-winner rev preserved");
      assert.equal(m.text, "outbox rev 3 tie-winner");
      assert.deepEqual(m.attachments, [], "same-counter outbox tie-winner empty files preserved");
    }

    // 6. Competing INBOX deletion (SubRetraction from linked phone) inserted just before atomic write.
    await runAtomicRace({
      label: "inbox-deletion",
      msgId: dmA0.id,
      targetConv: conv,
      targetRefId: sent1.lid,
      editPayload: { text: "stale edit on phone-deleted", base_rev: 3 },
      rejectedText: "MUST-NOT-LEAK-INBOX-DEL",
      expectErr: /deleted/,
      inject: async () => {
        await admitFromPhone(ref1, wire.SubRetraction, JSON.stringify({}));
      },
    });
    {
      const m = (await alice.api("/api/dm?id=" + conv)).messages.find((x) => x.lid === sent1.lid);
      assert.equal(m.deleted, true, "competing inbox deletion preserved");
    }

    // 7. Competing OUTBOX deletion (real aliceTab2 /api/message/delete on M2) inserted just before atomic write.
    const sent2 = await alice.api("/api/dm/send", {
      conv, body: "second message", files: [staged("m2.txt", "M2-ORIG-BYTES")],
    });
    await drain([alice, bob, phone], bob);
    await drain([alice, bob, phone], phone);
    const dm2 = (await alice.api("/api/dm?id=" + conv)).messages.find((m) => m.lid === sent2.lid);

    await runAtomicRace({
      label: "outbox-deletion",
      msgId: dm2.id,
      targetConv: conv,
      targetRefId: sent2.lid,
      editPayload: { text: "stale edit on tab2-deleted", base_rev: 0 },
      rejectedText: "MUST-NOT-LEAK-OUTBOX-DEL",
      expectErr: /deleted/,
      inject: async () => {
        await aliceTab2.api("/api/message/delete", { conv, id: dm2.id, dir: "out" });
      },
    });
    {
      const m = (await alice.api("/api/dm?id=" + conv)).messages.find((x) => x.lid === sent2.lid);
      assert.equal(m.deleted, true, "competing outbox deletion preserved");
    }

    // 8. Device-thread (conv === "") control_ref key shape ["", devID, fp]:
    //    successful file edit across DB reopen + competing same-counter different-id outbox edit.
    alice.connected = false;
    const devID = wire.newID();
    const devOrig = enc.encode("DEV-ORIG-1");
    const devSealed = await wire.encryptFile(devOrig, "doc.txt", bob.pub);
    blobs.set(devSealed.attachment.blob.id, { ...devSealed.attachment.blob, state: "stored", ct: devSealed.ct });
    const devEnv = await wire.seal({
      v: wire.Version, id: devID, from: alice.address, to: bob.address,
      ts: Math.floor(Date.now() / 1000), kind: "message", body: "direct orig",
      attachments: [devSealed.attachment],
    }, alice.keys, bob.pub);
    await alice.keepSent([{ name: "doc.txt", bytes: devOrig }]);
    await alice.store.write([{
      s: "outbox", k: devID,
      v: {
        id: devID, v: wire.Version, to: bob.address, fp: bob.fp, kind: "message",
        body: "direct orig", at: Date.now(), state: "delivered",
        attachments: [devSealed.attachment], envelope: devEnv,
      },
    }]);
    await alice.api("/api/message/edit", {
      id: devID, dir: "out", text: "direct rev 1", base_rev: 0,
      files: [{ file: staged("doc.txt", "DEV-EDIT-1") }],
    });
    await drain([alice, bob, phone], bob);

    // Close tab2 and reopen alice to verify persistence across reopen for ALL prior state + device thread.
    aliceTab2.store.close();
    alice = track(await reopenEngine(alice, true));
    const aliceTab3 = track(await reopenEngine(alice, false));
    aliceTab3.connected = false;

    const devIdx = await queryControlRefIndex(alice.dbName, "outbox", ["", devID, alice.fp]);
    const devRev1 = devIdx.find((r) => r.sub === wire.SubRevision && JSON.parse(r.body).rev === 1);
    assert.ok(devRev1, "reopened device-thread control_ref index holds rev 1");
    assert.ok(devRev1.id < "f".repeat(32), "device-thread rev 1 id strictly below all-f tie winner");
    assert.equal(dec.decode((await alice.api(`/api/file?id=${devID}&i=0&dir=out`)).bytes), "DEV-EDIT-1", "reopened device-thread edited file bytes intact");

    await runAtomicRace({
      label: "device-outbox-same-counter-diff-id",
      msgId: devID,
      targetConv: "",
      targetRefId: devID,
      editPayload: { text: "stale direct rev 2", base_rev: 1 },
      rejectedText: "MUST-NOT-LEAK-DEV-TIE",
      expectErr: /edited elsewhere/,
      inject: async () => {
        const tieId = "f".repeat(32);
        const tieBody = JSON.stringify({ rev: 1, text: "direct rev 1 tie-winner", files: [] });
        await aliceTab3.store.write([{
          s: "outbox", k: tieId,
          v: {
            v: 3, control: true, id: tieId, to: bob.address, recipient_fp: bob.fp,
            required_cap: wire.CapControlV2, fp: alice.fp, kind: "message",
            sub: wire.SubRevision, body: tieBody, ref: { id: devID, fingerprint: alice.fp },
            at: Date.now(), aside: true, state: "queued", detail: "", revision_files_cap: true,
          },
        }]);
      },
    });
    await assert.rejects(() => alice.api(`/api/file?id=${devID}&i=0&dir=out`), /no such file/, "competing direct tie-winner empty files preserved");
    const devThreadAfter = (await alice.api("/api/thread?id=" + devID)).messages.find((m) => m.id === devID);
    assert.equal(devThreadAfter.revision_key, "f".repeat(32) + "/" + "f".repeat(32), "reopened device-thread tie winner updates revision_key");

    // Final reopen verification: both deleted DM messages stay deleted, zero rejected kept/ files exist.
    aliceTab3.store.close();
    alice = track(await reopenEngine(alice, true));
    const finalDM = await alice.api("/api/dm?id=" + conv);
    assert.equal(finalDM.messages.find((m) => m.lid === sent1.lid)?.deleted, true, "reopened M1 remains deleted");
    assert.equal(finalDM.messages.find((m) => m.lid === sent2.lid)?.deleted, true, "reopened M2 remains deleted");
    for (const sha of rejectedShas) {
      assert.equal(await alice.store.get("files", "kept/" + sha), undefined, "reopened IDB has zero leaked kept/ file " + sha);
    }

    return {
      schemaVersion: schema.version,
      reopenedFileEdit: true,
      atomicRacesVerified: [
        "inbox-rev-bump",
        "inbox-same-counter-diff-id",
        "outbox-rev-bump",
        "outbox-same-counter-diff-id",
        "inbox-deletion",
        "outbox-deletion",
        "device-outbox-same-counter-diff-id",
      ],
      rejectedShasChecked: rejectedShas.length,
    };
  } finally {
    for (const e of openStores) {
      try { e.store.close(); } catch (_) {}
    }
  }
}

window.runEditAttachmentsIDBCheck = runEditAttachmentsIDBCheck;
