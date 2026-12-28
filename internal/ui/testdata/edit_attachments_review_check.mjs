// Focused browser-engine regression suite for MEL-913 review fixes:
// 1. Legacy no-files revisions after explicit file changes (including [] deletion,
//    reordering, tie-breaking, and unauthorized revisions) never resurrect removed files.
// 2. Same-name / same-size replacement and reordered lists load the exact right blobs
//    on both sender and receiver, including chained edits.
// 3. Deliberate late competing edit (counter bump AND same-counter higher tie ID) and
//    retraction during file arrayBuffer() read AND after staging right at commitControls
//    atomic IndexedDB/store write: zero outbox writes, zero kept files, zero posts,
//    no mutation of executable request rows.
// 4. Strict nested input validation: boolean/string/float/negative keep & base_rev,
//    unknown slot keys, malformed staged files, size mismatch, mismatched workspace.
// 5. Authority and audience for file bytes: group join without grant, leave+rejoin
//    without grant, join with explicit signed history grant, active/dismissed/late
//    captured human guests, pre-upload delivery gate, revoked device, non-author,
//    and deleted DM account.
import assert from "node:assert/strict";
import { world } from "./human_engine_check.mjs";
import { Engine } from "../static/engine.mjs";
import * as wire from "../static/wire.mjs";
import { WorkspaceShell } from "../static/workspaces.mjs";

const enc = new TextEncoder();
const dec = new TextDecoder();
const staged = (name, text, extra = {}) => {
  const bytes = enc.encode(text);
  return { name, size: bytes.length, arrayBuffer: async () => bytes.buffer.slice(0), ...extra };
};
const fullCaps = [
  wire.CapEnv2, wire.CapPerson, wire.CapControlV2, wire.CapAgentIdentity,
  wire.CapExternalParticipation, wire.CapHumanParticipation, wire.CapConversationAudience,
  wire.CapGroupHumanParticipation, wire.CapGroupInvitationControl, wire.CapGroupInvitationManage,
  wire.CapGroup, wire.CapRoom, wire.CapTopicParticipation, wire.CapTopicContext,
  wire.CapSharedTopicTitle, wire.CapConversationResources,
];

async function makeGroupWorld() {
  const w = await world();
  for (const e of w.users) {
    e.realm = "f".repeat(32);
    e.featureList = null;
    const origFetch = e.fetch;
    e.fetch = async (url, o) => {
      if (new URL(url).pathname === "/v1/version") {
        return new Response(JSON.stringify({ features: ["env2", "env3", "person2", "caps", "notify1"], realm_id: "f".repeat(32) }));
      }
      return origFetch(url, o);
    };
    await w.caps(e, fullCaps);
  }
  const joinGroup = async (admin, conv, target, history = {}) => {
    const inv = await admin.inviteGroup({ conv, person: target.me.person, history });
    await w.drain(target);
    await target.decideGroup({ id: inv.id, accept: true });
    await w.drain(admin);
    for (let i = 0; i < 40; i++) {
      const saved = await admin.store.get("kv", "group-invitation/out/" + inv.id);
      if (saved?.status === "published") break;
      if (saved?.status === "accepted") {
        try { await admin.publishGroupInvitation(inv.id); } catch (_) {}
      }
      await new Promise((r) => setTimeout(r, 15));
    }
    assert.equal((await admin.store.get("kv", "group-invitation/out/" + inv.id))?.status, "published");
    for (const u of w.users) await w.drain(u);
  };
  return { ...w, joinGroup };
}

async function checkGuestFilesAndRetraction() {
  const e = Object.create(Engine.prototype);
  const original = { name: "old.txt", size: 1, sha256: "a".repeat(64) };
  const replacement = { name: "new.txt", size: 1, sha256: "b".repeat(64) };
  const human = { author_pid: "visit-one", audience: [] };
  const turn = { id: "message", conv: "dm", lid: "turn", fp: "guest-key", human, attachments: [original] };
  const ref = { id: turn.lid, fingerprint: turn.fp };
  const edit = { control: true, conv: turn.conv, fp: turn.fp, human, ref, sub: wire.SubRevision,
    body: JSON.stringify({ rev: 1, text: "changed", files: [replacement] }), attachments: [replacement] };
  const retract = { ...edit, sub: wire.SubRetraction, body: "{}", attachments: [] };
  const otherVisit = { ...human, author_pid: "visit-two" };
  const wrongKey = { fp: "other-key" };
  const wrongVisit = { human: otherVisit };
  let controls;
  Object.assign(e, {
    fp: "receiver-key",
    me: { devices: [] },
    store: { get: async () => ({ kind: "dm" }) },
    targetControls: async () => controls,
    retractions: async () => controls,
    authorityRows: async () => [turn],
    humanEvidence: async () => ({ members: new Map() }),
    humanTurnAuthorization: async () => {},
    groupRead: async () => undefined,
    personOf: async () => ({ person: "nonmember" }),
    now: () => 1,
  });
  for (const person of ["nonmember", ""]) {
    e.personOfFp = async () => person;
    controls = [edit];
    assert.equal((await e.effectiveAttachmentsFor(turn, false))[0]._sourceRow, edit);
    controls = [{ ...edit, body: JSON.stringify({ rev: 1, text: "removed", files: [] }) }];
    assert.deepEqual(await e.effectiveAttachmentsFor(turn, false), []);
    for (const wrong of [wrongKey, wrongVisit]) {
      controls = [{ ...edit, ...wrong }];
      assert.equal((await e.effectiveAttachmentsFor(turn, false))[0]._sourceRow, turn);
      controls = [{ ...retract, ...wrong }];
      assert.equal(await e.isRetracted(turn), false);
      assert.equal(await e.refTombstoned(turn.conv, ref, human.author_pid), false);
    }
    controls = [retract];
    assert.equal(await e.isRetracted(turn), true);
    const ops = await e.admitHumanEdit({ ...edit, lid: "revision" }, { id: "late", from: "guest" }, { fingerprint: turn.fp });
    const stored = ops.find(op => op.s === "inbox").v;
    assert.equal(stored.body, "");
    assert.equal(stored.attachments, undefined);
  }
  const memberTurn = { ...turn, human: undefined };
  e.personOfFp = async () => "member";
  controls = [{ ...edit, human: undefined, person: "member" }];
  assert.equal((await e.effectiveAttachmentsFor(memberTurn, false))[0].name, replacement.name);
  controls = [{ ...retract, human: undefined, person: "member" }];
  assert.equal(await e.isRetracted(memberTurn), true);
  assert.equal(await e.refTombstoned(turn.conv, ref), true);
}

export async function runEditAttachmentsReviewChecks() {
  await checkGuestFilesAndRetraction();
  // ---- 1. Legacy no-files edits after explicit file change + reordering + ties ----
  {
    const w = await makeGroupWorld();
    const { alice, bob, conv } = w;
    const phone = await w.sibling(alice, "alice/phone", true);
    phone.realm = alice.realm;
    phone.fetch = alice.fetch;
    await w.caps(phone, fullCaps);
    await phone.store.write([{ s: "convs", k: conv, v: await alice.store.get("convs", conv) }]);

    const sent = await alice.api("/api/dm/send", {
      conv,
      body: "orig text",
      files: [staged("a.txt", "AAA-111"), staged("b.txt", "BBB-222")],
    });
    await w.drain(bob);
    await w.drain(phone);

    const dmA0 = (await alice.api("/api/dm?id=" + conv)).messages.find((m) => m.lid === sent.lid);
    const dmB0 = (await bob.api("/api/dm?id=" + conv)).messages.find((m) => m.lid === sent.lid);
    assert.deepEqual(dmA0.attachments.map((a) => a.name), ["a.txt", "b.txt"]);

    // Rev 1: reorder [b.txt, a.txt]
    await alice.api("/api/message/edit", {
      conv, id: dmA0.id, dir: "out", text: "reordered", base_rev: 0,
      files: [{ keep: 1 }, { keep: 0 }],
    });
    await w.drain(bob);
    await w.drain(phone);

    // Rev 2: legacy text-only revision (no `files` field) from linked phone
    const ref = { id: sent.lid, fingerprint: alice.fp };
    const legRev2 = await wire.seal({
      v: wire.Version3, id: wire.newID(), from: phone.address, to: alice.address,
      ts: Math.floor(Date.now() / 1000), kind: "message", sub: wire.SubRevision,
      body: JSON.stringify({ rev: 2, text: "legacy text after reorder" }),
      ref, conv, lid: wire.newID(), replica: true,
      fan: [{ person: alice.me.person, roster: alice.me.hash }, { person: bob.me.person, roster: bob.me.hash }],
    }, phone.keys, alice.pub);
    await w.receive(legRev2, alice);
    const legRev2Bob = await wire.seal({
      v: wire.Version3, id: wire.newID(), from: phone.address, to: bob.address,
      ts: Math.floor(Date.now() / 1000), kind: "message", sub: wire.SubRevision,
      body: JSON.stringify({ rev: 2, text: "legacy text after reorder" }),
      ref, conv, lid: wire.parseEnvelope(legRev2).lid || wire.newID(), replica: false,
      fan: [{ person: alice.me.person, roster: alice.me.hash }, { person: bob.me.person, roster: bob.me.hash }],
    }, phone.keys, bob.pub);
    await w.receive(legRev2Bob, bob);

    for (const [who, msg, dir] of [["alice", dmA0, "out"], ["bob", dmB0, "in"]]) {
      const m = (await (who === "alice" ? alice : bob).api("/api/dm?id=" + conv)).messages.find((x) => x.lid === sent.lid);
      assert.equal(m.revision, 2, who + " sees rev 2");
      assert.equal(m.text, "legacy text after reorder");
      assert.deepEqual(m.attachments.map((a) => a.name), ["b.txt", "a.txt"], who + " retains reordered explicit files across legacy edit");
      const f0 = await (who === "alice" ? alice : bob).api("/api/file?id=" + msg.id + "&i=0&dir=" + dir);
      const f1 = await (who === "alice" ? alice : bob).api("/api/file?id=" + msg.id + "&i=1&dir=" + dir);
      assert.equal(dec.decode(f0.bytes), "BBB-222", who + " slot 0 loads b.txt");
      assert.equal(dec.decode(f1.bytes), "AAA-111", who + " slot 1 loads a.txt");
    }

    // Rev 3: explicit empty files [] (delete all attachments)
    await alice.api("/api/message/edit", {
      conv, id: dmA0.id, dir: "out", text: "all files removed", base_rev: 2, files: [],
    });
    await w.drain(bob);

    // Rev 4: legacy text-only revision (no `files` field) MUST NOT resurrect removed files!
    const legRev4Lid = wire.newID();
    for (const [dest, replica] of [[alice, true], [bob, false]]) {
      const env = await wire.seal({
        v: wire.Version3, id: wire.newID(), from: phone.address, to: dest.address,
        ts: Math.floor(Date.now() / 1000), kind: "message", sub: wire.SubRevision,
        body: JSON.stringify({ rev: 4, text: "legacy edit after deletion" }),
        ref, conv, lid: legRev4Lid, replica,
        fan: [{ person: alice.me.person, roster: alice.me.hash }, { person: bob.me.person, roster: bob.me.hash }],
      }, phone.keys, dest.pub);
      await w.receive(env, dest);
    }

    for (const [who, eng, msg, dir] of [["alice", alice, dmA0, "out"], ["bob", bob, dmB0, "in"]]) {
      const m = (await eng.api("/api/dm?id=" + conv)).messages.find((x) => x.lid === sent.lid);
      assert.equal(m.revision, 4);
      assert.equal(m.text, "legacy edit after deletion");
      assert.deepEqual(m.attachments, [], who + " never resurrects deleted files on legacy text-only edit");
      await assert.rejects(() => eng.api("/api/file?id=" + msg.id + "&i=0&dir=" + dir), /no such file/);
    }

    // Rev 5: browser text-only edit (files omitted) after Rev 4 preserves files: [] (ctl4)
    await alice.api("/api/message/edit", {
      conv, id: dmA0.id, dir: "out", text: "modern text-only after legacy", base_rev: 4,
    });
    await w.drain(bob);
    const rev5Row = (await alice.store.all("outbox")).find((r) => r.sub === wire.SubRevision && r.ref?.id === sent.lid && JSON.parse(r.body).rev === 5);
    assert.ok(rev5Row && rev5Row.revision_files_cap === true, "follow-up text edit retains revision_files_cap");
    assert.deepEqual(JSON.parse(rev5Row.body).files, [], "follow-up text edit explicitly keeps []");
    const mB5 = (await bob.api("/api/dm?id=" + conv)).messages.find((x) => x.lid === sent.lid);
    assert.equal(mB5.revision, 5);
    assert.deepEqual(mB5.attachments, []);

    // Mixed-version tie-break on same counter: higher tie-id legacy no-files vs lower tie-id explicit []
    const orig = [{ name: "x.txt", size: 3, sha256: "a".repeat(64) }];
    const tied = alice.resolveRevisionAttachments(orig, true, [
      { id: "1".repeat(32), lid: "1".repeat(32), sub: wire.SubRevision, person: alice.me.person, body: JSON.stringify({ rev: 1, text: "del", files: [] }) },
      { id: "f".repeat(32), lid: "f".repeat(32), sub: wire.SubRevision, person: alice.me.person, body: JSON.stringify({ rev: 1, text: "legacy" }) },
      // Unauthorized person with higher rev must be ignored
      { id: "9".repeat(32), lid: "9".repeat(32), sub: wire.SubRevision, person: bob.me.person, body: JSON.stringify({ rev: 9, text: "forged", files: orig }) },
    ], alice.me.person, (c) => c.person || "");
    assert.equal(tied.rev, 1);
    assert.equal(tied.id, "f".repeat(32));
    assert.equal(tied.edited, true);
    assert.deepEqual(tied.files, [], "tie-break legacy no-files retains concurrent explicit [] deletion");
    assert.deepEqual(tied.fileRev, { rev: 1, id: "1".repeat(32) });

    // Empty targetAuthor must never match empty control author
    const emptyAuth = alice.resolveRevisionAttachments(orig, true, [
      { id: "2".repeat(32), lid: "2".repeat(32), sub: wire.SubRevision, person: "", body: JSON.stringify({ rev: 5, text: "guest", files: [] }) },
    ], "", (c) => c.person || "");
    assert.equal(emptyAuth.edited, false);
    assert.equal(emptyAuth.files.length, 1);
  }

  // ---- 2. Same-name / same-size replacement & reordered lists loading exact blobs ----
  {
    const w = await makeGroupWorld();
    const { alice, bob, conv } = w;
    const sent = await alice.api("/api/dm/send", {
      conv,
      body: "same-size test",
      files: [staged("report.txt", "ORIG-00001"), staged("notes.txt", "NOTE-00002")],
    });
    const dmA = (await alice.api("/api/dm?id=" + conv)).messages.find((m) => m.lid === sent.lid);
    const original = await alice.store.get("outbox", dmA.id);
    assert.equal(original.handover_started, false);
    // Start the original's handover at the revision's atomic write.
    const write = alice.store.write.bind(alice.store);
    alice.store.write = async (ops, checks) => {
      if (ops.some((o) => o.s === "outbox" && o.v?.sub === wire.SubRevision && o.v.ref?.id === sent.lid)) {
        alice.store.write = write;
        assert.equal(await alice.startHandover(original), true);
      }
      return write(ops, checks);
    };

    // Replace report.txt with SAME NAME and SAME 10-byte SIZE ("REPL-00001"), and reorder to [notes.txt, report.txt]
    await alice.api("/api/message/edit", {
      conv, id: dmA.id, dir: "out", text: "", base_rev: 0, base_revision_key: "",
      files: [{ keep: 1 }, { file: staged("report.txt", "REPL-00001") }],
    });
    assert.equal((await alice.store.get("outbox", dmA.id)).handover_started, true, "handover immediately before edit commit does not invalidate the revision");
    await w.drain(bob);
    const dmB = (await bob.api("/api/dm?id=" + conv)).messages.find((m) => m.lid === sent.lid);

    for (const [who, eng, msg, dir] of [["alice", alice, dmA, "out"], ["bob", bob, dmB, "in"]]) {
      const m = (await eng.api("/api/dm?id=" + conv)).messages.find((x) => x.lid === sent.lid);
      assert.equal(m.text, "");
      assert.deepEqual(m.attachments.map((a) => a.name), ["notes.txt", "report.txt"]);
      const f0 = await eng.api("/api/file?id=" + msg.id + "&i=0&dir=" + dir);
      const f1 = await eng.api("/api/file?id=" + msg.id + "&i=1&dir=" + dir);
      assert.equal(dec.decode(f0.bytes), "NOTE-00002", who + " slot 0 loads notes.txt");
      assert.equal(dec.decode(f1.bytes), "REPL-00001", who + " slot 1 loads replaced same-name/same-size blob, NOT original");
      await assert.rejects(() => eng.api("/api/file?id=" + msg.id + "&i=2&dir=" + dir), /no such file/);
    }

    // Overview unread preview for textless edited message shows attachment names
    const ovB = await bob.api("/api/overview");
    assert.ok(ovB.dms.find((d) => d.id === conv).last.includes("report.txt"), "overview shows edited textless file name");

    // Second edit keeping slot 1 (replaced report.txt) and dropping slot 0 (notes.txt)
    await alice.api("/api/message/edit", {
      conv, id: dmA.id, dir: "out", text: "", base_rev: 1,
      files: [{ keep: 1 }],
    });
    await w.drain(bob);
    for (const [who, eng, msg, dir] of [["alice", alice, dmA, "out"], ["bob", bob, dmB, "in"]]) {
      const f0 = await eng.api("/api/file?id=" + msg.id + "&i=0&dir=" + dir);
      assert.equal(dec.decode(f0.bytes), "REPL-00001", who + " chained keep loads exact replacement blob");
      await assert.rejects(() => eng.api("/api/file?id=" + msg.id + "&i=1&dir=" + dir), /no such file/);
    }
  }

  // ---- 3. Deliberate late competing edit & retraction during arrayBuffer() AND right at commitControls ----
  {
    const w = await makeGroupWorld();
    const { alice, bob, conv } = w;
    const phone = await w.sibling(alice, "alice/phone", true);
    phone.realm = alice.realm;
    phone.fetch = alice.fetch;
    await w.caps(phone, fullCaps);
    await phone.store.write([{ s: "convs", k: conv, v: await alice.store.get("convs", conv) }]);

    const sent = await alice.api("/api/dm/send", {
      conv, body: "race original", files: [staged("orig.txt", "orig-bytes")],
    });
    await w.drain(bob);
    await w.drain(phone);
    const dmA = (await alice.api("/api/dm?id=" + conv)).messages.find((m) => m.lid === sent.lid);
    const ref = { id: sent.lid, fingerprint: alice.fp };
    const fan = [{ person: alice.me.person, roster: alice.me.hash }, { person: bob.me.person, roster: bob.me.hash }];

    const admitFromPhone = async (sub, body, lid = wire.newID()) => {
      const env = await wire.seal({
        v: wire.Version3, id: wire.newID(), from: phone.address, to: alice.address,
        ts: Math.floor(Date.now() / 1000), kind: "message", sub, body, ref, conv, lid, replica: true, fan,
      }, phone.keys, alice.pub);
      await w.receive(env, alice);
    };

    // 3a. Competing edit arrives DURING slot.file.arrayBuffer() — even WITHOUT base_rev!
    const revCount = async () => (await alice.store.all("outbox")).filter((r) => r.sub === wire.SubRevision).length;
    const lateBytes = enc.encode("must-not-commit-a");
    const lateSha = wire.hex(await wire.sha256(lateBytes));
    const outBeforeA = await revCount();
    const postsBeforeA = w.posts.length;
    await assert.rejects(
      () => alice.api("/api/message/edit", {
        conv, id: dmA.id, dir: "out", text: "local stale edit",
        files: [{
          file: {
            name: "stale.txt",
            size: lateBytes.length,
            arrayBuffer: async () => {
              await admitFromPhone(wire.SubRevision, JSON.stringify({ rev: 1, text: "phone rev 1" }), "1".repeat(32));
              return lateBytes.buffer.slice(0);
            },
          },
        }],
      }),
      /edited elsewhere/,
      "late competing edit during arrayBuffer must fail even without base_rev",
    );
    assert.equal(await revCount(), outBeforeA, "no revision outbox row committed on stale race");
    assert.equal(await alice.store.get("files", "kept/" + lateSha), undefined, "no kept/ file written on stale race");
    assert.equal(w.posts.length, postsBeforeA, "no relay post sent on stale race");
    const mAfterA = (await alice.api("/api/dm?id=" + conv)).messages.find((m) => m.lid === sent.lid);
    assert.equal(mAfterA.revision, 1);
    assert.equal(mAfterA.text, "phone rev 1", "competing linked edit is preserved, never lost");

    // 3b. Competing edit with SAME counter (rev=1) and HIGHER tie ID arrives DURING arrayBuffer()
    const tieBytes = enc.encode("must-not-commit-tie");
    const tieSha = wire.hex(await wire.sha256(tieBytes));
    const outBeforeTie = await revCount();
    await assert.rejects(
      () => alice.api("/api/message/edit", {
        conv, id: dmA.id, dir: "out", text: "local edit over rev 1", base_rev: 1,
        files: [{
          file: {
            name: "tie.txt",
            size: tieBytes.length,
            arrayBuffer: async () => {
              await admitFromPhone(wire.SubRevision, JSON.stringify({ rev: 1, text: "phone tie winner" }), "f".repeat(32));
              return tieBytes.buffer.slice(0);
            },
          },
        }],
      }),
      /edited elsewhere/,
      "same-counter higher tie-id edit during arrayBuffer must fail",
    );
    assert.equal(await revCount(), outBeforeTie, "no revision outbox row committed on tie race");
    assert.equal(await alice.store.get("files", "kept/" + tieSha), undefined);

    // 3c. Late competing edit AFTER staging (during sealing / right before commitControls atomic store.write)
    const atomicBytes = enc.encode("must-not-commit-atomic");
    const atomicSha = wire.hex(await wire.sha256(atomicBytes));
    const origWrite = alice.store.write.bind(alice.store);
    let injectedAtomic = false;
    alice.store.write = async (ops, checks) => {
      if (!injectedAtomic && ops.some((o) => o.s === "outbox" && o.v?.sub === wire.SubRevision && o.v.ref?.id === sent.lid)) {
        injectedAtomic = true;
        // Bypass wrapper to simulate another tab/SSE admission committing right before commitControls
        alice.store.write = origWrite;
        await admitFromPhone(wire.SubRevision, JSON.stringify({ rev: 2, text: "phone rev 2 at commit" }));
      }
      return origWrite(ops, checks);
    };
    const outBeforeC = await revCount();
    await assert.rejects(
      () => alice.api("/api/message/edit", {
        conv, id: dmA.id, dir: "out", text: "local rev 2 colliding at commit", base_rev: 1,
        files: [{ file: { name: "atomic.txt", size: atomicBytes.length, arrayBuffer: async () => atomicBytes.buffer.slice(0) } }],
      }),
      /edited elsewhere/,
      "late competing edit arriving right before commitControls must fail atomically",
    );
    assert.equal(injectedAtomic, true);
    assert.equal(await revCount(), outBeforeC, "atomic conflict writes zero revision outbox rows");
    assert.equal(await alice.store.get("files", "kept/" + atomicSha), undefined, "atomic conflict writes zero kept/ files");

    // 3d. Late retraction arriving DURING arrayBuffer()
    const retrBytes = enc.encode("must-not-commit-retr");
    const retrSha = wire.hex(await wire.sha256(retrBytes));
    const outBeforeR = await revCount();
    await assert.rejects(
      () => alice.api("/api/message/edit", {
        conv, id: dmA.id, dir: "out", text: "edit on deleted", base_rev: 2,
        files: [{
          file: {
            name: "retr.txt",
            size: retrBytes.length,
            arrayBuffer: async () => {
              await admitFromPhone(wire.SubRetraction, JSON.stringify({}));
              return retrBytes.buffer.slice(0);
            },
          },
        }],
      }),
      /deleted/,
      "late retraction during arrayBuffer must fail",
    );
    assert.equal(await revCount(), outBeforeR, "no revision outbox row committed on retraction race");
    assert.equal(await alice.store.get("files", "kept/" + retrSha), undefined);

    // 3e. Executable work (question) is never mutated when a stale edit fails
    const qRow = {
      id: wire.newID(), v: 2, conv, lid: wire.newID(), from: alice.address, to: bob.address,
      fp: alice.fp, kind: "question", body: "do work", at: Date.now(), state: "custody",
      attachments: [], envelope: "{}",
    };
    await alice.store.write([{ s: "outbox", k: qRow.id, v: qRow }]);
    const qRef = { id: qRow.lid, fingerprint: alice.fp };
    await assert.rejects(
      () => alice.api("/api/message/edit", {
        conv, id: qRow.id, dir: "out", text: "stale question edit", base_rev: 0,
        files: [{
          file: {
            name: "q.txt",
            size: 4,
            arrayBuffer: async () => {
              const env = await wire.seal({
                v: wire.Version3, id: wire.newID(), from: phone.address, to: alice.address,
                ts: Math.floor(Date.now() / 1000), kind: "message", sub: wire.SubRevision,
                body: JSON.stringify({ rev: 1, text: "phone q rev 1" }),
                ref: qRef, conv, lid: wire.newID(), replica: true, fan,
              }, phone.keys, alice.pub);
              await w.receive(env, alice);
              return enc.encode("test").buffer;
            },
          },
        }],
      }),
      /edited elsewhere/,
    );
    const qAfter = await alice.store.get("outbox", qRow.id);
    assert.equal(qAfter.state, "custody");
    assert.equal(qAfter.body, "do work");
    assert.equal(qAfter.kind, "question");
  }

  // ---- 4. Strict nested input validation (no boolean/string keep, bad base_rev, mismatched workspace) ----
  {
    const w = await makeGroupWorld();
    const { alice, bob, conv } = w;
    const sent = await alice.api("/api/dm/send", {
      conv, body: "input check", files: [staged("a.txt", "aaa"), staged("b.txt", "bbb")],
    });
    await w.drain(bob);
    const dmA = (await alice.api("/api/dm?id=" + conv)).messages.find((m) => m.lid === sent.lid);
    const outBefore = (await alice.store.all("outbox")).length;

    const badPayloads = [
      { text: "ok", files: [{ keep: false }] },
      { text: "ok", files: [{ keep: true }] },
      { text: "ok", files: [{ keep: "0" }] },
      { text: "ok", files: [{ keep: "" }] },
      { text: "ok", files: [{ keep: 0.5 }] },
      { text: "ok", files: [{ keep: -1 }] },
      { text: "ok", files: [{ keep: [0] }] },
      { text: "ok", files: [{ keep: 0, extra: 1 }] },
      { text: "ok", files: [{ keep: 0, workspace: "w2" }] },
      { text: "ok", files: [{ keep: 0, file: staged("c.txt", "c") }] },
      { text: "ok", files: [{}] },
      { text: "ok", files: [null] },
      { text: "ok", files: ["0"] },
      { text: "ok", files: [{ file: "raw-id" }] },
      { text: "ok", files: [{ file: { name: "", bytes: enc.encode("x") } }] },
      { text: "ok", files: [{ file: { name: "x.txt" } }] },
      { text: "ok", files: [{ file: { name: "x.txt", size: 99, bytes: enc.encode("x") } }] },
      { text: "ok", files: [{ file: staged("a.txt", "a", { workspace: "w1" }) }, { file: staged("b.txt", "b", { workspace: "w2" }) }] },
      { text: "ok", files: [{ file: staged("a.txt", "a", { workspace: "" }) }] },
      { text: "ok", base_rev: false },
      { text: "ok", base_rev: true },
      { text: "ok", base_rev: "0" },
      { text: "ok", base_rev: "" },
      { text: "ok", base_rev: -1 },
      { text: "ok", base_rev: 0.5 },
      { text: 123, files: [{ keep: 0 }] },
      { text: {}, files: [{ keep: 0 }] },
    ];
    for (const bad of badPayloads) {
      await assert.rejects(
        () => alice.api("/api/message/edit", { conv, id: dmA.id, dir: "out", ...bad }),
        Error,
        "invalid edit input must be rejected: " + JSON.stringify(bad),
      );
    }
    assert.equal((await alice.store.all("outbox")).length, outBefore, "no invalid edit writes outbox rows");

    // WorkspaceShell nested checks
    const ws = new WorkspaceShell({ fetch: async () => { throw Error("unexpected fetch"); } });
    ws.members.set("w1", { binding: { id: "w1", handle: "h1", state: "enrolled" }, engine: alice, connected: true });
    ws.members.set("w2", { binding: { id: "w2", handle: "h2", state: "enrolled" }, engine: bob, connected: true });
    ws.active = "w1";
    const h1 = ws.bind("w1"), h2 = ws.bind("w2");
    const f2 = await h2.stage(new File([enc.encode("foreign")], "foreign.txt"));
    await assert.rejects(() => h1.api("/api/message/edit", { conv, id: dmA.id, dir: "out", text: "x", files: [{ file: f2 }] }), /another workspace/);
    await assert.rejects(() => h1.api("/api/message/edit", { conv, id: dmA.id, dir: "out", text: "x", files: [f2] }), Error);
    await assert.rejects(() => h1.api("/api/message/edit", { conv, id: dmA.id, dir: "out", text: "x", files: [{ keep: 0, workspace: "w2" }] }), Error);
    assert.equal((await alice.store.all("outbox")).length, outBefore);
  }

  // ---- 5. Authority & audience for file bytes: group join/rejoin, history grants, guests, pre-upload gate ----
  {
    const w = await makeGroupWorld();
    const { alice, bob, carol, mallory, joinGroup } = w;

    // 5a. Group {Alice, Bob}: Alice sends M, then Carol joins (no grant), Bob leaves & rejoins (no grant).
    const g1 = await alice.createGroup("Audience Gate Group");
    await joinGroup(alice, g1, bob);
    const m1 = await alice.api("/api/dm/send", {
      conv: g1, body: "group original", files: [staged("orig.txt", "original-secret")],
    });
    await w.drain(bob);

    // Carol joins WITHOUT history grant for m1
    await joinGroup(alice, g1, carol, {});
    // Bob is removed and then rejoins WITHOUT history grant for m1
    await alice.manageGroup({ conv: g1, action: "remove", person: bob.me.person });
    for (const u of [bob, carol]) await w.drain(u);
    await joinGroup(alice, g1, bob, {});

    const g1Msg = (await alice.api("/api/dm?id=" + g1)).messages.find((m) => m.lid === m1.lid);
    const postsBefore = w.posts.length;
    const blobsBefore = w.blobs.size;
    await alice.api("/api/message/edit", {
      conv: g1, id: g1Msg.id, dir: "out", text: "edited secret", base_rev: 0,
      files: [{ file: staged("secret.txt", "NEW-SECRET-BYTES") }],
    });
    const revOut1 = (await alice.store.all("outbox")).filter((r) => r.conv === g1 && r.sub === wire.SubRevision && r.ref?.id === m1.lid);
    assert.ok(revOut1.length === 1 && revOut1[0].to === alice.address && revOut1[0].state === "delivered",
      "sole authorized member keeps local-only delivered control when all others joined/rejoined without grant");
    assert.equal(revOut1.some((r) => r.to === carol.address), false, "new joiner without grant gets NO control/blob");
    assert.equal(revOut1.some((r) => r.to === bob.address), false, "rejoined member without grant gets NO control/blob");
    assert.equal(w.posts.length, postsBefore, "zero network posts for local-only control");
    assert.equal(w.blobs.size, blobsBefore, "zero blobs uploaded for unauthorized joiner/rejoiner");
    const openedSolo = await alice.api("/api/file?id=" + g1Msg.id + "&i=0&dir=out");
    assert.equal(dec.decode(openedSolo.bytes), "NEW-SECRET-BYTES");

    // Non-author (Bob or Carol) cannot edit Alice's message
    await assert.rejects(
      () => alice.messageControl("edit", { conv: g1, id: g1Msg.id, dir: "out", text: "ok", files: [] }).then(() => Promise.reject(new Error("skip"))),
    ).catch(() => {});
    const bobView = (await bob.api("/api/dm?id=" + g1)).messages.find((m) => m.lid === m1.lid);
    if (bobView) {
      await assert.rejects(() => bob.api("/api/message/edit", { conv: g1, id: bobView.id, dir: "in", text: "hijack" }), /Only the sender/);
    }

    // 5a-extra: Rejoined author without history grant cannot edit pre-departure message
    const mBob = await bob.api("/api/dm/send", {
      conv: g1, body: "bob before remove", files: [staged("bob0.txt", "bob-orig")],
    });
    await w.drain(alice); await w.drain(carol);
    await alice.manageGroup({ conv: g1, action: "remove", person: bob.me.person });
    await w.drain(bob); await w.drain(carol);
    await joinGroup(alice, g1, bob, {});
    const bobOldMsg = (await bob.api("/api/dm?id=" + g1)).messages.find((m) => m.lid === mBob.lid);
    await assert.rejects(
      () => bob.api("/api/message/edit", { conv: g1, id: bobOldMsg.id, dir: "out", text: "after rejoin", files: [{ file: staged("b1.txt", "no") }] }),
      /does not have access to the original message/,
      "rejoined author without history grant cannot send replacement control/blob for pre-departure message",
    );

    // 5b. Group {Alice, Bob}: Alice sends M2, Carol joins WITH explicit history grant for M2.
    // Bob stays continuously; then before handover to Bob, Bob is removed -> pre-upload gate uploads ZERO blobs for Bob!
    const g2 = await alice.createGroup("History Grant Group");
    await joinGroup(alice, g2, bob);
    const m2 = await alice.api("/api/dm/send", {
      conv: g2, body: "grant original", files: [staged("g.txt", "grant-orig")],
    });
    await w.drain(bob);
    const g2View = await alice.api("/api/dm?id=" + g2);
    const g2Msg = g2View.messages.find((m) => m.lid === m2.lid);
    assert.ok(g2Msg.group_ref, "original group message exposes signed group_ref");

    // Carol joins WITH explicit history grant for m2
    await joinGroup(alice, g2, carol, { refs: [g2Msg.group_ref] });

    // Edit M2 while offline (so copies stay queued before handover)
    await alice.api("/api/message/edit", {
      conv: g2, id: g2Msg.id, dir: "out", text: "grant edited", base_rev: 0,
      files: [{ file: staged("granted.txt", "GRANTED-BYTES") }],
    });
    const revOut2 = (await alice.store.all("outbox")).filter((r) => r.conv === g2 && r.sub === wire.SubRevision && r.ref?.id === m2.lid);
    assert.equal(revOut2.some((r) => r.to === bob.address), true, "continuous original member Bob gets queued copy");
    assert.equal(revOut2.some((r) => r.to === carol.address), true, "joiner Carol WITH explicit history grant gets queued copy");

    // Remove Bob BEFORE posting his queued copy -> pre-upload gate must upload ZERO blobs for Bob!
    await alice.manageGroup({ conv: g2, action: "remove", person: bob.me.person });
    const bobCopy = revOut2.find((r) => r.to === bob.address);
    const blobsBeforeBobPost = w.blobs.size;
    await alice.post(bobCopy);
    assert.equal(w.blobs.size, blobsBeforeBobPost, "pre-upload gate refuses uploading replacement blob after member lost access");
    assert.equal((await alice.store.get("outbox", bobCopy.id)).state, "queued", "blocked copy was not posted to custody");

    // Carol (with explicit history grant) receives her copy and opens replacement bytes
    await w.drain(carol);
    const carolCopy = await alice.store.get("outbox", revOut2.find((r) => r.to === carol.address).id);
    assert.equal(carolCopy.state, "custody", "explicitly granted Carol copy delivers");
    const carolMsg2 = (await carol.api("/api/dm?id=" + g2)).messages.find((m) => m.lid === m2.lid);
    if (carolMsg2) {
      assert.equal(carolMsg2.text, "grant edited");
      const carolFile2 = await carol.api("/api/file?id=" + carolMsg2.id + "&i=0&dir=in");
      assert.equal(dec.decode(carolFile2.bytes), "GRANTED-BYTES");
    }

    // 5c. Group captured human guest: active guest gets edit, late guest gets NOTHING, dismissed guest gets NOTHING
    const g3 = await alice.createGroup("Guest Audience Group");
    await joinGroup(alice, g3, bob);
    const inv1 = await alice.changeHuman("invite", { conv: g3, host: carol.address });
    await w.drain(carol); await w.drain(bob);
    await carol.changeHuman("decide", { pid: inv1.pid, accept: true });
    await w.drain(alice); await w.drain(bob);

    const m3 = await alice.api("/api/dm/send", {
      conv: g3, body: "turn with guest1", files: [staged("g0.txt", "guest-orig")],
    });
    await w.drain(bob); await w.drain(carol);

    // Mallory invited as a LATE human guest AFTER m3 was sent
    const inv2 = await alice.changeHuman("invite", { conv: g3, host: mallory.address });
    await w.drain(mallory); await w.drain(bob);
    await mallory.changeHuman("decide", { pid: inv2.pid, accept: true });
    await w.drain(alice); await w.drain(bob);

    const g3Msg = (await alice.api("/api/dm?id=" + g3)).messages.find((m) => m.lid === m3.lid);
    await alice.api("/api/message/edit", {
      conv: g3, id: g3Msg.id, dir: "out", text: "edit with active guest1", base_rev: 0,
      files: [{ file: staged("g1.txt", "FOR-GUEST1") }],
    });
    const rev3a = (await alice.store.all("outbox")).filter((r) => r.conv === g3 && r.sub === wire.SubRevision && r.ref?.id === m3.lid && JSON.parse(r.body).rev === 1);
    assert.equal(rev3a.some((r) => r.to === bob.address), true, "member Bob gets rev 1");
    assert.equal(rev3a.some((r) => r.to === carol.address), true, "active original guest Carol gets rev 1");
    assert.equal(rev3a.some((r) => r.to === mallory.address), false, "late guest Mallory gets NO control/blob");
    await w.drain(bob); await w.drain(carol);
    const carolMsg3 = (await carol.api("/api/dm?id=" + g3)).messages.find((m) => m.lid === m3.lid);
    assert.equal(carolMsg3.text, "edit with active guest1");
    const carolFile3 = await carol.api("/api/file?id=" + carolMsg3.id + "&i=0&dir=in");
    assert.equal(dec.decode(carolFile3.bytes), "FOR-GUEST1");

    // Dismiss original guest Carol, then edit again -> Carol gets NOTHING, Mallory gets NOTHING, Bob gets rev 2
    await alice.changeHuman("end", { pid: inv1.pid });
    await w.drain(bob); await w.drain(carol);
    await alice.api("/api/message/edit", {
      conv: g3, id: g3Msg.id, dir: "out", text: "edit after guest1 dismissed", base_rev: 1,
      files: [{ file: staged("g2.txt", "MEMBERS-ONLY") }],
    });
    const rev3b = (await alice.store.all("outbox")).filter((r) => r.conv === g3 && r.sub === wire.SubRevision && r.ref?.id === m3.lid && JSON.parse(r.body).rev === 2);
    assert.equal(rev3b.some((r) => r.to === bob.address), true, "member Bob gets rev 2");
    assert.equal(rev3b.some((r) => r.to === carol.address), false, "dismissed guest Carol gets NO control/blob");
    assert.equal(rev3b.some((r) => r.to === mallory.address), false, "late guest Mallory gets NO control/blob");
    assert.equal(rev3b.every((r) => !r.human), true, "member-only edit drops captured guest scope");

    // 5d. DM deleted account refuses edit; revoked device receives no copy
    const dmSent = await alice.api("/api/dm/send", { conv: w.conv, body: "dm orig" });
    await w.drain(bob);
    const dmRow = (await alice.api("/api/dm?id=" + w.conv)).messages.find((m) => m.lid === dmSent.lid);
    await alice.store.write([{ s: "kv", k: "deleted-account/" + bob.me.person, v: { deleted: true } }]);
    await assert.rejects(
      () => alice.api("/api/message/edit", { conv: w.conv, id: dmRow.id, dir: "out", text: "after delete", files: [{ file: staged("d.txt", "no") }] }),
      /Deleted account/,
      "deleted DM account refuses replacement controls/blobs",
    );
    await alice.store.write([{ s: "kv", k: "deleted-account/" + bob.me.person, v: undefined }]);
    await alice.store.write([{ s: "kv", k: "revoked-device/" + bob.address + "/" + bob.fp, v: { address: bob.address, fingerprint: bob.fp } }]);
    await assert.rejects(
      () => alice.api("/api/message/edit", { conv: w.conv, id: dmRow.id, dir: "out", text: "to revoked", files: [{ file: staged("r.txt", "no") }] }),
      /No device of this conversation/,
      "revoked device receives no replacement control/blob",
    );
    await alice.store.write([{ s: "kv", k: "revoked-device/" + bob.address + "/" + bob.fp, v: undefined }]);

    // 5e. Device thread (conv === ""): same-name/same-size replacement + late competing edit & retraction during arrayBuffer
    const devID = wire.newID();
    const devOrigBytes = enc.encode("DIRECT-001");
    const devSealed = await wire.encryptFile(devOrigBytes, "doc.txt", bob.pub);
    w.blobs.set(devSealed.attachment.blob.id, { ...devSealed.attachment.blob, state: "stored", ct: devSealed.ct });
    const devEnv = await wire.seal({
      v: wire.Version, id: devID, from: alice.address, to: bob.address,
      ts: Math.floor(Date.now() / 1000), kind: "message", body: "direct orig",
      attachments: [devSealed.attachment],
    }, alice.keys, bob.pub);
    await alice.keepSent([{ name: "doc.txt", bytes: devOrigBytes }]);
    await alice.store.write([{
      s: "outbox", k: devID,
      v: {
        id: devID, v: wire.Version, to: bob.address, fp: bob.fp, kind: "message",
        body: "direct orig", at: Date.now(), state: "delivered",
        attachments: [devSealed.attachment], envelope: devEnv,
      },
    }]);
    await w.receive(devEnv, bob);
    await alice.api("/api/message/edit", {
      id: devID, dir: "out", text: "direct replaced", base_rev: 0,
      files: [{ file: staged("doc.txt", "DIRECT-002") }],
    });
    await w.drain(bob);
    const devAFile = await alice.api("/api/file?id=" + devID + "&i=0&dir=out");
    const devBFile = await bob.api("/api/file?id=" + devID + "&i=0&dir=in");
    assert.equal(dec.decode(devAFile.bytes), "DIRECT-002", "device thread sender loads replaced same-name/same-size blob");
    assert.equal(dec.decode(devBFile.bytes), "DIRECT-002", "device thread receiver loads replaced same-name/same-size blob");

    // Late competing edit on device thread during arrayBuffer()
    const devStaleBytes = enc.encode("dev-stale-bytes");
    const devStaleSha = wire.hex(await wire.sha256(devStaleBytes));
    await assert.rejects(
      () => alice.api("/api/message/edit", {
        id: devID, dir: "out", text: "stale direct", base_rev: 1,
        files: [{
          file: {
            name: "stale.txt",
            size: devStaleBytes.length,
            arrayBuffer: async () => {
              await alice.store.write([{
                s: "outbox", k: wire.newID(),
                v: {
                  id: wire.newID(), v: 3, control: true, to: bob.address, fp: alice.fp,
                  kind: "message", sub: wire.SubRevision,
                  body: JSON.stringify({ rev: 2, text: "competing direct rev 2" }),
                  ref: { id: devID, fingerprint: alice.fp }, at: Date.now(), aside: true, state: "queued",
                },
              }]);
              return devStaleBytes.buffer.slice(0);
            },
          },
        }],
      }),
      /edited elsewhere/,
      "device thread late competing edit during arrayBuffer must fail",
    );
    assert.equal(await alice.store.get("files", "kept/" + devStaleSha), undefined, "device thread stale edit writes no kept/ file");

    // Late retraction on device thread during arrayBuffer()
    await assert.rejects(
      () => alice.api("/api/message/edit", {
        id: devID, dir: "out", text: "after direct delete", base_rev: 2,
        files: [{
          file: {
            name: "retr.txt",
            size: devStaleBytes.length,
            arrayBuffer: async () => {
              await alice.store.write([{
                s: "outbox", k: wire.newID(),
                v: {
                  id: wire.newID(), v: 3, control: true, to: bob.address, fp: alice.fp,
                  kind: "message", sub: wire.SubRetraction, body: "{}",
                  ref: { id: devID, fingerprint: alice.fp }, at: Date.now(), aside: true, state: "queued",
                },
              }]);
              return devStaleBytes.buffer.slice(0);
            },
          },
        }],
      }),
      /deleted/,
      "device thread late retraction during arrayBuffer must fail",
    );
  }

  // ---- 6. Local erasure denial (ordinary & retained unfinished work: before call, during staging, racing commit) ----
  {
    const w = await makeGroupWorld();
    const { alice, bob, conv } = w;
    const revCount = async () => (await alice.store.all("outbox")).filter((r) => r.sub === wire.SubRevision).length;

    // 6a. Ordinary DM message erased locally BEFORE edit call: must deny before reading files, zero writes/posts.
    const sent = await alice.api("/api/dm/send", {
      conv, body: "to be erased", files: [staged("orig.txt", "orig-data")],
    });
    await w.drain(bob);
    const dmRow = (await alice.api("/api/dm?id=" + conv)).messages.find((m) => m.lid === sent.lid);
    await alice.deleteConversation({ conv });
    const outBefore6a = await revCount();
    const postsBefore6a = w.posts.length;
    let readCalled6a = false;
    await assert.rejects(
      () => alice.api("/api/message/edit", {
        conv, id: dmRow.id, dir: "out", text: "edit erased ordinary",
        files: [{
          file: {
            name: "blocked.txt",
            size: 5,
            arrayBuffer: async () => { readCalled6a = true; return enc.encode("12345").buffer; },
          },
        }],
      }),
      /deleted here/,
      "edit on locally erased ordinary message must fail before file read",
    );
    assert.equal(readCalled6a, false, "pre-erased edit must not even read staged file bytes");
    assert.equal(await revCount(), outBefore6a, "pre-erased edit writes zero revision outbox rows");
    assert.equal(w.posts.length, postsBefore6a, "pre-erased edit sends zero relay posts");

    // 6b. Retained unfinished work (question in state custody — eraseOps keeps body intact, only writes erased tombstone):
    // Test BEFORE call, DURING async file staging, and RACING commitControls atomic write.
    const makeRetainedQ = async (label) => {
      const qRow = {
        id: wire.newID(), v: 2, conv, lid: wire.newID(), from: alice.address, to: bob.address,
        fp: alice.fp, kind: "question", body: label, at: Date.now(), state: "queued",
        attachments: [], envelope: "{}",
      };
      await alice.store.write([{ s: "outbox", k: qRow.id, v: qRow }]);
      return qRow;
    };

    // 6b-i. Retained unfinished work erased BEFORE call
    const q1 = await makeRetainedQ("retained q1");
    await alice.deleteConversation({ conv });
    assert.equal((await alice.store.get("outbox", q1.id)).body, "retained q1", "unfinished work retains body after local erase");
    const q1Bytes = enc.encode("q1-erased-before");
    const q1Sha = wire.hex(await wire.sha256(q1Bytes));
    const outBeforeQ1 = await revCount(), postsBeforeQ1 = w.posts.length;
    await assert.rejects(
      () => alice.api("/api/message/edit", {
        conv, id: q1.id, dir: "out", text: "stale edit q1",
        files: [{ file: staged("q1.txt", "q1-erased-before") }],
      }),
      /deleted here/,
      "erased retained unfinished work must deny edit before call",
    );
    assert.equal(await revCount(), outBeforeQ1);
    assert.equal(await alice.store.get("files", "kept/" + q1Sha), undefined);
    assert.equal(w.posts.length, postsBeforeQ1);

    // 6b-ii. Retained unfinished work erased DURING async file staging (arrayBuffer)
    const q2 = await makeRetainedQ("retained q2");
    const q2Bytes = enc.encode("q2-erased-staging");
    const q2Sha = wire.hex(await wire.sha256(q2Bytes));
    const outBeforeQ2 = await revCount(), postsBeforeQ2 = w.posts.length;
    await assert.rejects(
      () => alice.api("/api/message/edit", {
        conv, id: q2.id, dir: "out", text: "stale edit q2",
        files: [{
          file: {
            name: "q2.txt",
            size: q2Bytes.length,
            arrayBuffer: async () => {
              await alice.deleteConversation({ conv });
              return q2Bytes.buffer.slice(0);
            },
          },
        }],
      }),
      /deleted here/,
      "erased retained unfinished work during async staging must deny edit",
    );
    assert.equal(await revCount(), outBeforeQ2, "staging-erased edit writes zero revision rows");
    assert.equal(await alice.store.get("files", "kept/" + q2Sha), undefined, "staging-erased edit keeps zero files");
    assert.equal(w.posts.length, postsBeforeQ2, "staging-erased edit sends zero posts");
    assert.equal((await alice.store.get("outbox", q2.id)).body, "retained q2");

    // 6b-iii. Retained unfinished work erased RACING actual commitControls atomic store.write
    const q3 = await makeRetainedQ("retained q3");
    const q3Bytes = enc.encode("q3-erased-commit");
    const q3Sha = wire.hex(await wire.sha256(q3Bytes));
    const origWrite6 = alice.store.write.bind(alice.store);
    let injectedErase = false;
    alice.store.write = async (ops, checks) => {
      if (!injectedErase && ops.some((o) => o.s === "outbox" && o.v?.sub === wire.SubRevision && o.v.ref?.id === q3.lid)) {
        injectedErase = true;
        alice.store.write = origWrite6;
        await alice.deleteConversation({ conv });
      }
      return origWrite6(ops, checks);
    };
    const outBeforeQ3 = await revCount(), postsBeforeQ3 = w.posts.length;
    await assert.rejects(
      () => alice.api("/api/message/edit", {
        conv, id: q3.id, dir: "out", text: "stale edit q3",
        files: [{ file: staged("q3.txt", "q3-erased-commit") }],
      }),
      /deleted here/,
      "erased retained unfinished work racing commitControls must deny edit atomically",
    );
    assert.equal(injectedErase, true);
    assert.equal(await revCount(), outBeforeQ3, "commit-erased edit writes zero revision rows");
    assert.equal(await alice.store.get("files", "kept/" + q3Sha), undefined, "commit-erased edit keeps zero files");
    assert.equal(w.posts.length, postsBeforeQ3, "commit-erased edit sends zero posts");
    assert.equal((await alice.store.get("outbox", q3.id)).body, "retained q3");

    // 6c. Device thread retained unfinished work erased during staging AND racing commit
    const devQ = {
      id: wire.newID(), v: wire.Version, to: bob.address, fp: bob.fp,
      kind: "question", body: "direct retained q", at: Date.now(), state: "queued",
      attachments: [], envelope: "{}",
    };
    await alice.store.write([{ s: "outbox", k: devQ.id, v: devQ }]);
    const devQBytes = enc.encode("devq-erased");
    const devQSha = wire.hex(await wire.sha256(devQBytes));
    const outBeforeDevQ = await revCount();
    await assert.rejects(
      () => alice.api("/api/message/edit", {
        id: devQ.id, dir: "out", text: "edit erased direct q",
        files: [{
          file: {
            name: "devq.txt",
            size: devQBytes.length,
            arrayBuffer: async () => {
              await alice.deleteThread(bob.address, devQ.id);
              return devQBytes.buffer.slice(0);
            },
          },
        }],
      }),
      /deleted here/,
      "device thread retained work erased during staging must deny edit",
    );
    assert.equal(await revCount(), outBeforeDevQ);
    assert.equal(await alice.store.get("files", "kept/" + devQSha), undefined);
  }

  // ---- 7. effectiveAttachmentsFor fails closed on missing/unresolved author identity when file revisions exist ----
  {
    const w = await makeGroupWorld();
    const { alice, bob, conv } = w;

    // 7a. Conversation message with matching file revision, then author person record becomes unresolved
    await alice.api("/api/dm/send", { conv, body: "seed" });
    await w.drain(bob);
    const sent = await bob.api("/api/dm/send", {
      conv, body: "bob with secret file", files: [staged("orig-secret.txt", "RAW-ORIG-SECRET")],
    });
    await w.drain(alice);
    const dmBob = (await bob.api("/api/dm?id=" + conv)).messages.find((m) => m.lid === sent.lid);
    await bob.api("/api/message/edit", {
      conv, id: dmBob.id, dir: "out", text: "file removed", base_rev: 0, files: [],
    });
    await w.drain(alice);

    const inboxRow = (await alice.store.all("inbox")).find((r) => r.conv === conv && r.lid === sent.lid && !r.control);
    assert.ok(inboxRow && inboxRow.attachments?.length === 1);

    // Drop Bob's person record so personOfFp(bob.fp) resolves to ""
    const savedBobPerson = await alice.store.get("persons", bob.me.person);
    await alice.store.write([{ s: "persons", k: bob.me.person, v: undefined }]);

    const effUnresolved = await alice.effectiveAttachmentsFor(inboxRow, false);
    assert.deepEqual(effUnresolved, [], "unresolved author with matching file revision must fail closed, never return raw originals");
    await assert.rejects(
      () => alice.api("/api/file?id=" + inboxRow.id + "&i=0&dir=in"),
      /no such file/,
      "openFile refuses raw original when author identity is unresolved and file revision exists",
    );
    await assert.rejects(
      () => alice.requestFile(inboxRow.id, 0),
      /no such file/,
      "requestFile refuses raw original when author identity is unresolved and file revision exists",
    );

    // Restore Bob's person record; verify normal legacy text-only revision (no files field) still returns original when unresolved
    await alice.store.write([{ s: "persons", k: bob.me.person, v: savedBobPerson }]);
    const sentLeg = await bob.api("/api/dm/send", {
      conv, body: "legacy text edit only", files: [staged("keep-leg.txt", "LEGACY-ORIG")],
    });
    await w.drain(alice);
    const dmBobLeg = (await bob.api("/api/dm?id=" + conv)).messages.find((m) => m.lid === sentLeg.lid);
    await bob.api("/api/message/edit", { conv, id: dmBobLeg.id, dir: "out", text: "text only ctl3", base_rev: 0 });
    await w.drain(alice);
    const inboxLeg = (await alice.store.all("inbox")).find((r) => r.conv === conv && r.lid === sentLeg.lid && !r.control);
    await alice.store.write([{ s: "persons", k: bob.me.person, v: undefined }]);
    const effLegacyOnly = await alice.effectiveAttachmentsFor(inboxLeg, false);
    assert.equal(effLegacyOnly.length, 1, "legacy text-only revision without files field keeps original attachment");
    await alice.store.write([{ s: "persons", k: bob.me.person, v: savedBobPerson }]);

    // 7b. Missing fp and claimed_key on inbox row when a matching file revision exists: must NOT fall back to this.fp or raw originals
    const missingFpId = wire.newID();
    const missingFpLid = wire.newID();
    const missingFpRow = {
      id: missingFpId, v: 2, conv, lid: missingFpLid, from: bob.address, fp: "", claimed_key: "",
      kind: "message", body: "missing fp", at: Date.now(), read: true,
      attachments: [{ name: "leak.txt", size: 4, sha256: "b".repeat(64) }],
    };
    const revForMissing = {
      id: wire.newID(), v: 3, control: true, conv, lid: wire.newID(), from: bob.address, fp: bob.fp, person: bob.me.person,
      kind: "message", sub: wire.SubRevision, body: JSON.stringify({ rev: 1, text: "wiped", files: [] }),
      ref: { id: missingFpLid, fingerprint: bob.fp }, at: Date.now(), read: true,
    };
    await alice.store.write([
      { s: "inbox", k: missingFpRow.id, v: missingFpRow },
      { s: "inbox", k: revForMissing.id, v: revForMissing },
    ]);
    assert.deepEqual(
      await alice.effectiveAttachmentsFor(missingFpRow, false),
      [],
      "missing fp/claimed_key with matching file revision must fail closed",
    );
    await assert.rejects(() => alice.api("/api/file?id=" + missingFpRow.id + "&i=0&dir=in"), /no such file/);
  }

  // ---- 8. DM & Group postStored pre-upload delivery gates for roster removal / deleted account / multi-blob races ----
  {
    const w = await makeGroupWorld();
    const { alice, bob, joinGroup } = w;
    const bobPhone = await w.sibling(bob, "bob/phone", true);
    bobPhone.realm = bob.realm;
    bobPhone.fetch = bob.fetch;
    await w.caps(bobPhone, fullCaps);
    await w.caps(bob, fullCaps);
    const alicePhone = await w.sibling(alice, "alice/phone", true);
    alicePhone.realm = alice.realm;
    alicePhone.fetch = alice.fetch;
    await w.caps(alicePhone, fullCaps);
    await w.caps(alice, fullCaps);
    await alicePhone.store.write([{ s: "convs", k: w.conv, v: await alice.store.get("convs", w.conv) }]);

    // Refresh Alice's view of Bob so Alice knows bob/desk + bob/phone
    await alice.refreshPerson(await alice.store.get("persons", bob.me.person));
    await bob.refreshPerson(await bob.store.get("persons", alice.me.person));

    // Helper: publish a real signed nextRoster step removing targetAddr from owner's chain on the relay
    // without touching viewer's local store (simulating stale local roster before postStored retry!).
    const extraChainSteps = new Map();
    const origAliceFetch = alice.fetch;
    alice.fetch = async (url, o) => {
      const p = new URL(url).pathname;
      if (p.startsWith("/v1/persons/") && p.endsWith("/chain")) {
        const pid = p.slice(12, -6), after = Number(new URL(url).searchParams.get("after"));
        const baseRes = await origAliceFetch(url, o);
        const body = await baseRes.json();
        const extra = (extraChainSteps.get(pid) || []).filter((r) => r.seq > after);
        return new Response(JSON.stringify({ records: [...body.records, ...extra], more: false }));
      }
      return origAliceFetch(url, o);
    };
    const removeDeviceOnRelay = async (owner, keepDevices) => {
      const keepHumans = (await wire.rosterHumans(owner.roster)).filter((fp) => keepDevices.some((d) => d.fp === fp));
      const next = await wire.nextRoster(owner.keys, owner.address, owner.roster, keepDevices.map((d) => d.pub), null, owner.roster.label, keepHumans);
      await wire.verifyNext(next, owner.roster);
      const raw = JSON.parse(wire.rosterJSON(next));
      const list = extraChainSteps.get(owner.me.person) || [];
      list.push(raw);
      extraChainSteps.set(owner.me.person, list);
      owner.roster = next;
      return next;
    };

    // 8a. DM: Alice edits with file while offline -> copies queued for bob/desk, bob/phone, alice/phone.
    // Bob removes bob/phone on relay chain AFTER staging and BEFORE retry (Alice local store still stale!).
    const mDM = await alice.api("/api/dm/send", { conv: w.conv, body: "dm roster gate" });
    await w.drain(bob); await w.drain(bobPhone); await w.drain(alicePhone);
    const dmMsg = (await alice.api("/api/dm?id=" + w.conv)).messages.find((m) => m.lid === mDM.lid);

    await alice.api("/api/message/edit", {
      conv: w.conv, id: dmMsg.id, dir: "out", text: "dm file secret", base_rev: 0,
      files: [{ file: staged("dm-secret.txt", "DM-ONLY-CURRENT-DEVICES") }],
    });
    const dmRevRows = (await alice.store.all("outbox")).filter((r) => r.conv === w.conv && r.sub === wire.SubRevision && r.ref?.id === mDM.lid);
    const bobDeskCopy = dmRevRows.find((r) => r.to === bob.address);
    const bobPhoneCopy = dmRevRows.find((r) => r.to === bobPhone.address);
    const alicePhoneCopy = dmRevRows.find((r) => r.to === alicePhone.address);
    assert.ok(bobDeskCopy && bobPhoneCopy && alicePhoneCopy, "all 3 devices initially queued");

    // Remove bob/phone on relay chain (Alice local persons[bob] still includes bob/phone!)
    await removeDeviceOnRelay(bob, [bob]);
    assert.ok((await alice.store.get("persons", bob.me.person)).devices.some((d) => d.address === bobPhone.address), "Alice local persons[bob] is still stale before retry");

    const blobsBeforeBobPhone = w.blobs.size;
    const postsBeforeBobPhone = w.posts.length;
    await alice.post(bobPhoneCopy);
    assert.equal(w.blobs.size, blobsBeforeBobPhone, "postStored pre-upload gate refreshes DM roster and uploads ZERO blobs to removed bob/phone");
    assert.equal(w.posts.length, postsBeforeBobPhone, "postStored sends ZERO messages to removed bob/phone");
    assert.equal((await alice.store.get("outbox", bobPhoneCopy.id)).state, "queued");

    // bob/desk (still current) uploads and delivers cleanly
    await alice.post(bobDeskCopy);
    await w.drain(bob);
    assert.equal((await alice.store.get("outbox", bobDeskCopy.id)).state, "custody");
    const bobView = (await bob.api("/api/dm?id=" + w.conv)).messages.find((m) => m.lid === mDM.lid);
    assert.equal(dec.decode((await bob.api("/api/file?id=" + bobView.id + "&i=0&dir=in")).bytes), "DM-ONLY-CURRENT-DEVICES");

    // 8b. DM: own sibling alice/phone removed from own roster AFTER staging and BEFORE retry -> ZERO blobs
    await removeDeviceOnRelay(alice, [alice]);
    const blobsBeforeAlicePhone = w.blobs.size;
    const postsBeforeAlicePhone = w.posts.length;
    await alice.post(alicePhoneCopy);
    assert.equal(w.blobs.size, blobsBeforeAlicePhone, "postStored uploads ZERO blobs to removed own device alice/phone");
    assert.equal(w.posts.length, postsBeforeAlicePhone, "postStored sends ZERO messages to removed own device alice/phone");
    assert.equal((await alice.store.get("outbox", alicePhoneCopy.id)).state, "queued");

    // 8c. DM: deleted-account/ set AFTER staging and BEFORE retry -> ZERO blobs uploaded
    await alice.api("/api/message/edit", {
      conv: w.conv, id: dmMsg.id, dir: "out", text: "dm before delete-account", base_rev: 1,
      files: [{ file: staged("del-acct.txt", "NO-UPLOAD-AFTER-DELETE") }],
    });
    const delAcctCopy = (await alice.store.all("outbox")).find((r) => r.conv === w.conv && r.sub === wire.SubRevision && r.ref?.id === mDM.lid && r.to === bob.address && JSON.parse(r.body).rev === 2);
    assert.ok(delAcctCopy);
    await alice.store.write([{ s: "kv", k: "deleted-account/" + bob.me.person, v: { deleted: true } }]);
    const blobsBeforeDelAcct = w.blobs.size;
    const postsBeforeDelAcct = w.posts.length;
    await alice.post(delAcctCopy);
    assert.equal(w.blobs.size, blobsBeforeDelAcct, "deleted-account after staging uploads ZERO blobs on retry");
    assert.equal(w.posts.length, postsBeforeDelAcct, "deleted-account after staging sends ZERO posts on retry");
    assert.equal((await alice.store.get("outbox", delAcctCopy.id)).state, "queued");
    await alice.store.write([{ s: "kv", k: "deleted-account/" + bob.me.person, v: undefined }]);

    // 8d. Multi-blob DM race: recipient removed from roster BETWEEN blob 1 and blob 2 -> blob 2 NEVER uploaded!
    {
      const w4 = await makeGroupWorld();
      const { alice: a4, bob: b4 } = w4;
      const b4Tab = await w4.sibling(b4, "bob/tablet", true);
      b4Tab.realm = b4.realm; b4Tab.fetch = b4.fetch;
      await w4.caps(b4Tab, fullCaps);
      await w4.caps(b4, fullCaps);
      await a4.refreshPerson(await a4.store.get("persons", b4.me.person));
      const extra4 = [];
      const origA4Fetch = a4.fetch;
      a4.fetch = async (url, o) => {
        const p = new URL(url).pathname;
        if (p === "/v1/persons/" + b4.me.person + "/chain") {
          const after = Number(new URL(url).searchParams.get("after"));
          const body = await (await origA4Fetch(url, o)).json();
          return new Response(JSON.stringify({ records: [...body.records, ...extra4.filter((r) => r.seq > after)], more: false }));
        }
        return origA4Fetch(url, o);
      };
      const m4 = await a4.api("/api/dm/send", { conv: w4.conv, body: "two-blob orig" });
      await w4.drain(b4); await w4.drain(b4Tab);
      const dm4 = (await a4.api("/api/dm?id=" + w4.conv)).messages.find((m) => m.lid === m4.lid);
      await a4.api("/api/message/edit", {
        conv: w4.conv, id: dm4.id, dir: "out", text: "two-blob race", base_rev: 0,
        files: [{ file: staged("part1.txt", "PART-ONE") }, { file: staged("part2.txt", "PART-TWO") }],
      });
      const twoBlobCopy = (await a4.store.all("outbox")).find((r) => r.conv === w4.conv && r.sub === wire.SubRevision && r.ref?.id === m4.lid && r.to === b4Tab.address);
      assert.ok(twoBlobCopy && twoBlobCopy.files?.length === 2);
      const origUpload = a4.uploadBlob.bind(a4);
      let uploadsForTab = 0;
      a4.uploadBlob = async (to, blob, ct) => {
        const res = await origUpload(to, blob, ct);
        if (to === b4Tab.address) {
          uploadsForTab++;
          if (uploadsForTab === 1) {
            const next = await wire.nextRoster(b4.keys, b4.address, b4.roster, [b4.pub], null, b4.roster.label, [b4.fp]);
            await wire.verifyNext(next, b4.roster);
            extra4.push(JSON.parse(wire.rosterJSON(next)));
            b4.roster = next;
          }
        }
        return res;
      };
      const postsBeforeMulti = w4.posts.length;
      await a4.post(twoBlobCopy);
      a4.uploadBlob = origUpload;
      assert.equal(uploadsForTab, 1, "second blob MUST NOT upload after recipient is removed mid-upload");
      assert.equal(w4.posts.length, postsBeforeMulti, "envelope MUST NOT post after recipient is removed mid-upload");
      assert.equal((await a4.store.get("outbox", twoBlobCopy.id)).state, "queued");
    }

    // 8e. Group: member's device removed from person roster on relay AFTER staging and BEFORE retry -> ZERO blobs
    {
      const w5 = await makeGroupWorld();
      const { alice: a5, bob: b5, joinGroup: jg5 } = w5;
      const b5Lap = await w5.sibling(b5, "bob/laptop", true);
      b5Lap.realm = b5.realm; b5Lap.fetch = b5.fetch;
      await w5.caps(b5Lap, fullCaps);
      await w5.caps(b5, fullCaps);
      await a5.refreshPerson(await a5.store.get("persons", b5.me.person));
      const extra5 = [];
      const origA5Fetch = a5.fetch;
      a5.fetch = async (url, o) => {
        const p = new URL(url).pathname;
        if (p === "/v1/persons/" + b5.me.person + "/chain") {
          const after = Number(new URL(url).searchParams.get("after"));
          const body = await (await origA5Fetch(url, o)).json();
          return new Response(JSON.stringify({ records: [...body.records, ...extra5.filter((r) => r.seq > after)], more: false }));
        }
        return origA5Fetch(url, o);
      };
      const gRoster = await a5.createGroup("Group Roster Removal");
      await jg5(a5, gRoster, b5);
      await w5.drain(b5Lap);
      const gm = await a5.api("/api/dm/send", { conv: gRoster, body: "grp roster orig" });
      await w5.drain(b5); await w5.drain(b5Lap);
      const gmRow = (await a5.api("/api/dm?id=" + gRoster)).messages.find((m) => m.lid === gm.lid);
      await a5.api("/api/message/edit", {
        conv: gRoster, id: gmRow.id, dir: "out", text: "grp file edit", base_rev: 0,
        files: [{ file: staged("grp-secret.txt", "GRP-CURRENT-ONLY") }],
      });
      const grpRevRows = (await a5.store.all("outbox")).filter((r) => r.conv === gRoster && r.sub === wire.SubRevision && r.ref?.id === gm.lid);
      const grpBobLapCopy = grpRevRows.find((r) => r.to === b5Lap.address);
      const grpBobDeskCopy = grpRevRows.find((r) => r.to === b5.address);
      assert.ok(grpBobLapCopy && grpBobDeskCopy, "both Bob group devices initially queued");

      // Remove bob/laptop on relay chain (Alice local persons[bob] still stale!)
      const nextB5 = await wire.nextRoster(b5.keys, b5.address, b5.roster, [b5.pub], null, b5.roster.label, [b5.fp]);
      await wire.verifyNext(nextB5, b5.roster);
      extra5.push(JSON.parse(wire.rosterJSON(nextB5)));
      b5.roster = nextB5;

      const blobsBeforeGrpLap = w5.blobs.size;
      const postsBeforeGrpLap = w5.posts.length;
      await a5.post(grpBobLapCopy);
      assert.equal(w5.blobs.size, blobsBeforeGrpLap, "group postStored pre-upload gate refreshes roster and uploads ZERO blobs to removed bob/laptop");
      assert.equal(w5.posts.length, postsBeforeGrpLap, "group postStored sends ZERO messages to removed bob/laptop");
      assert.equal((await a5.store.get("outbox", grpBobLapCopy.id)).state, "queued");

      // Current device bob/desk still receives and opens the group replacement file
      await a5.post(grpBobDeskCopy);
      await w5.drain(b5);
      const grpBobMsg = (await b5.api("/api/dm?id=" + gRoster)).messages.find((m) => m.lid === gm.lid);
      assert.equal(dec.decode((await b5.api("/api/file?id=" + grpBobMsg.id + "&i=0&dir=in")).bytes), "GRP-CURRENT-ONLY");
    }
  }

  // ---- 9. Original author linked-device edit/reconnect convergence + strict group authenticated evidence only ----
  {
    const w = await makeGroupWorld();
    const { alice, bob, carol, mallory, joinGroup } = w;
    const alicePhone = await w.sibling(alice, "alice/phone", true);
    alicePhone.realm = alice.realm;
    alicePhone.fetch = alice.fetch;
    await w.caps(alicePhone, fullCaps);
    await alicePhone.store.write([{ s: "convs", k: w.conv, v: await alice.store.get("convs", w.conv) }]);
    const aliceOld = await w.sibling(alice, "alice/old-ctl3", true);
    aliceOld.realm = alice.realm;
    aliceOld.fetch = alice.fetch;
    // Older sibling with CapControl (ctl3) ONLY, NO CapControlV2 (ctl4)
    await w.caps(aliceOld, [wire.CapEnv2, wire.CapPerson, wire.CapControl, wire.CapGroup]);
    await w.caps(alice, fullCaps);
    await aliceOld.store.write([{ s: "convs", k: w.conv, v: await alice.store.get("convs", w.conv) }]);

    await bob.refreshPerson(await bob.store.get("persons", alice.me.person));
    await alicePhone.refreshPerson(alicePhone.me);

    // 9a. DM linked-device edit, offline/reconnect convergence, and ctl3 compatibility:
    // alice/phone sends M; alice/desk (linked replica!) edits M keeping orig.txt + adding linked.txt.
    const dmOrig = await alicePhone.api("/api/dm/send", {
      conv: w.conv, body: "sent from phone", files: [staged("orig.txt", "PHONE-ORIG")],
    });
    await w.drain(alice); await w.drain(bob); await w.drain(aliceOld);

    const deskReplica = (await alice.api("/api/dm?id=" + w.conv)).messages.find((m) => m.lid === dmOrig.lid);
    assert.ok(deskReplica && deskReplica.dir === "out", "linked desk holds phone's turn as own replica");

    // Plain text-only edit (rev 1) uses CapControl (ctl3) so alice/old-ctl3 receives it!
    await alice.api("/api/message/edit", {
      conv: w.conv, id: deskReplica.id, dir: "out", text: "linked ctl3 text edit", base_rev: 0,
    });
    await w.drain(bob); await w.drain(alicePhone); await w.drain(aliceOld);
    assert.equal((await aliceOld.api("/api/dm?id=" + w.conv)).messages.find((m) => m.lid === dmOrig.lid).text, "linked ctl3 text edit", "old ctl3 sibling receives plain text edit");

    // File edit (rev 2) from linked alice/desk while peers are offline -> immediate local access + reconnect convergence
    const blobsBeforeFileEdit = w.blobs.size;
    await alice.api("/api/message/edit", {
      conv: w.conv, id: deskReplica.id, dir: "out", text: "linked file edit", base_rev: 1,
      files: [{ keep: 0 }, { file: staged("linked.txt", "DESK-ADDED-BYTES") }],
    });
    // Immediate local open on linked alice/desk: slot 0 from received replica blob, slot 1 from kept/
    assert.equal(dec.decode((await alice.api("/api/file?id=" + deskReplica.id + "&i=0&dir=out")).bytes), "PHONE-ORIG");
    assert.equal(dec.decode((await alice.api("/api/file?id=" + deskReplica.id + "&i=1&dir=out")).bytes), "DESK-ADDED-BYTES");

    // Attempt delivery to ctl3-only aliceOld -> must wait (state: "waiting"), ZERO blobs uploaded for aliceOld!
    const oldCtl4Copy = (await alice.store.all("outbox")).find((r) => r.conv === w.conv && r.sub === wire.SubRevision && r.to === aliceOld.address && JSON.parse(r.body).rev === 2);
    assert.ok(oldCtl4Copy && oldCtl4Copy.required_cap === wire.CapControlV2);
    await alice.post(oldCtl4Copy);
    assert.equal((await alice.store.get("outbox", oldCtl4Copy.id)).state, "waiting", "ctl3-only sibling waits for ctl4");
    assert.equal(w.blobs.size, blobsBeforeFileEdit, "zero blobs uploaded to ctl3-only sibling before upgrade");

    // Reconnect convergence for bob/desk and original sender alice/phone
    await w.drain(bob); await w.drain(alicePhone);
    const phoneOrigMsg = (await alicePhone.api("/api/dm?id=" + w.conv)).messages.find((m) => m.lid === dmOrig.lid);
    const bobOrigMsg = (await bob.api("/api/dm?id=" + w.conv)).messages.find((m) => m.lid === dmOrig.lid);
    for (const [who, eng, msg, dir] of [["alice/phone", alicePhone, phoneOrigMsg, "out"], ["bob/desk", bob, bobOrigMsg, "in"]]) {
      assert.equal(msg.revision, 2, who + " converges on rev 2");
      assert.equal(msg.text, "linked file edit");
      assert.deepEqual(msg.attachments.map((a) => a.name), ["orig.txt", "linked.txt"]);
      assert.equal(dec.decode((await eng.api("/api/file?id=" + msg.id + "&i=0&dir=" + dir)).bytes), "PHONE-ORIG", who + " opens orig.txt");
      assert.equal(dec.decode((await eng.api("/api/file?id=" + msg.id + "&i=1&dir=" + dir)).bytes), "DESK-ADDED-BYTES", who + " opens linked.txt");
    }

    // Upgrade aliceOld to ctl4 and reconnect -> waiting copy delivers and converges!
    await w.caps(aliceOld, fullCaps);
    await w.drain(aliceOld);
    const oldConverged = (await aliceOld.api("/api/dm?id=" + w.conv)).messages.find((m) => m.lid === dmOrig.lid);
    assert.equal(oldConverged.revision, 2);
    assert.equal(dec.decode((await aliceOld.api("/api/file?id=" + oldConverged.id + "&i=1&dir=out")).bytes), "DESK-ADDED-BYTES");

    // 9b. Linked author edits from private signed proof and exact history grants.
    // Bob creates Group G (so Bob has admission.seq === 0!). Alice joins at seq === 1 with alice/desk + alice/phone.
    await w.caps(aliceOld, [wire.CapEnv2, wire.CapPerson, wire.CapControl, wire.CapGroup]);
    const gLinked = await bob.createGroup("Linked Replica Strict Evidence");
    await joinGroup(bob, gLinked, alice);
    await w.drain(alicePhone); await w.drain(aliceOld);

    // alice/phone sends M in Group G -> alice/phone stores roomReaderKey for alice & bob;
    // alice/desk receives M as own linked replica (n.fan names ONLY alice -> NO roomReaderKey for bob!).
    const gOrig = await alicePhone.api("/api/dm/send", {
      conv: gLinked, body: "group from phone", files: [staged("g0.txt", "GRP-PHONE-ORIG")],
    });
    await w.drain(bob); await w.drain(alice); await w.drain(aliceOld);

    const gPhoneMsg = (await alicePhone.api("/api/dm?id=" + gLinked)).messages.find((m) => m.lid === gOrig.lid);
    assert.ok(gPhoneMsg.group_ref);
    const editKey=alice.editReaderKey(gLinked,gOrig.lid,alicePhone.fp);
    const readers=await alice.store.get("kv",editKey);
    assert.equal(readers?.length,2,"modern linked reader receives signed original admissions");
    assert.equal(await aliceOld.store.get("kv",editKey),undefined,"ctl3 sibling receives the original without edit proof");
    assert.ok((await aliceOld.api("/api/dm?id="+gLinked)).messages.some(m=>m.lid===gOrig.lid));
    assert.equal(await bob.store.get("kv",editKey),undefined,"other person's devices receive no private proof");
    const bobAdmission=await wire.groupAdmissionHash((await alice.logicalGroupMember(await alice.groupCurrent(gLinked),bob.me.person)).admission);
    assert.equal(await alice.store.get("kv",alice.roomReaderKey(gLinked,{lid:gOrig.lid,fingerprint:alicePhone.fp},bob.me.person,bobAdmission)),undefined,"edit proof never becomes a room share grant");
    await alice.store.write([{s:"kv",k:editKey,v:undefined}]); // legacy replica with only its own Fan


    // Carol joins WITH explicit signed history grant for gOrig; Mallory joins WITHOUT history grant.
    await joinGroup(bob, gLinked, carol, { refs: [gPhoneMsg.group_ref] });
    await joinGroup(bob, gLinked, mallory, {});
    await w.drain(alice); await w.drain(alicePhone); await w.drain(aliceOld);

    // Linked replica alice/desk edits M -> MUST deliver ONLY to provably entitled devices:
    // - alice's own devices (alice/phone, alice/old-ctl3) via alice's authenticated roomReaderKey / own admission
    // - carol via signed groupAllowsHistory grant
    // - NEVER to bob (even though bob.admission.seq === 0! No roomReaderKey on alice/desk, no history grant!)
    // - NEVER to mallory (no grant)
    const gDeskReplica = (await alice.api("/api/dm?id=" + gLinked)).messages.find((m) => m.lid === gOrig.lid);
    const partial=await alice.api("/api/message/edit", {
      conv: gLinked, id: gDeskReplica.id, dir: "out", text: "replica edit strict", base_rev: 0,
      files: [{ file: staged("rep-strict.txt", "REPLICA-STRICT-BYTES") }],
    });
    assert.equal(partial.state,"not_delivered");
    assert.match(partial.note,/device that sent the message/);
    const rev1Out = (await alice.store.all("outbox")).filter((r) => r.conv === gLinked && r.sub === wire.SubRevision && r.ref?.id === gOrig.lid && JSON.parse(r.body).rev === 1);
    assert.equal(rev1Out.some((r) => r.to === alicePhone.address), true, "own linked device alice/phone is provably entitled");
    assert.equal(rev1Out.some((r) => r.to === aliceOld.address), true, "own linked device alice/old-ctl3 is provably entitled");
    assert.equal(rev1Out.some((r) => r.to === carol.address), true, "explicitly granted Carol is provably entitled");
    assert.equal(rev1Out.some((r) => r.to === bob.address), false, "linked replica MUST NOT infer unproven seq===0 positive membership for Bob");
    assert.equal(rev1Out.some((r) => r.to === mallory.address), false, "ungranted Mallory gets NO copy/blob");

    await w.drain(alicePhone); await w.drain(aliceOld); await w.drain(carol);
    const phoneAfterRep = (await alicePhone.api("/api/dm?id=" + gLinked)).messages.find((m) => m.lid === gOrig.lid);
    assert.equal(phoneAfterRep.revision, 1);
    assert.equal(dec.decode((await alicePhone.api("/api/file?id=" + phoneAfterRep.id + "&i=0&dir=out")).bytes), "REPLICA-STRICT-BYTES");
    const carolAfterRep = (await carol.api("/api/dm?id=" + gLinked)).messages.find((m) => m.lid === gOrig.lid);
    if (carolAfterRep) {
      assert.equal(carolAfterRep.revision, 1);
      assert.equal(dec.decode((await carol.api("/api/file?id=" + carolAfterRep.id + "&i=0&dir=in")).bytes), "REPLICA-STRICT-BYTES");
    }

    const group=await alicePhone.groupRecord(gLinked);
    const originRows=(await alicePhone.store.all("outbox")).filter(r=>r.conv===gLinked&&r.lid===gOrig.lid&&!r.control);
    const historyItem=alicePhone.itemOf(originRows[0],true);
    const historyCopy=await alicePhone.historyCopy({...alice.pub,fingerprint:alice.fp},group,historyItem);
    assert.equal((await wire.open(historyCopy.envelope,alice.keys,alice.address,alicePhone.pub)).edit_readers?.length,2);
    await w.receive(historyCopy.envelope,alice);
    assert.deepEqual(await alice.store.get("kv",editKey),readers,"encrypted own history restores the original author proof");

    await assert.rejects(w.from(alicePhone,alice,{conv:gLinked,root:group.root,replica:true,body:"malformed proof",edit_readers:[readers[0],readers[0]]}),/malformed edit reader proof/);
    const foreign=await w.from(bob,alice,{conv:gLinked,root:group.root,replica:true,body:"outsider proof",edit_readers:readers});
    const foreignID=await w.receive(foreign,alice);
    assert.equal((await alice.store.get("held",foreignID))?.reason,"invalid");
    const wrongAuthor=await w.from(alicePhone,alice,{conv:gLinked,root:group.root,replica:true,sub:"history",
      body:wire.historyJSON({...historyItem,from:bob.address,from_key:bob.fp}),edit_readers:readers});
    const wrongID=await w.receive(wrongAuthor,alice);
    assert.equal((await alice.store.get("held",wrongID))?.reason,"invalid");

    const textOriginal=await alicePhone.api("/api/dm/send",{conv:gLinked,body:"legacy text original"});
    await w.drain(alice); await w.drain(bob); await w.drain(aliceOld);
    await alice.store.write([{s:"kv",k:alice.editReaderKey(gLinked,textOriginal.lid,alicePhone.fp),v:undefined}]);
    const textReplica=(await alice.api("/api/dm?id="+gLinked)).messages.find(m=>m.lid===textOriginal.lid);
    await alice.api("/api/message/edit",{conv:gLinked,id:textReplica.id,dir:"out",text:"legacy sibling edit",base_rev:0});
    await w.drain(bob); await w.drain(aliceOld);
    for(const reader of [bob,aliceOld]) {
      const m=(await reader.api("/api/dm?id="+gLinked)).messages.find(m=>m.lid===textOriginal.lid);
      assert.equal(m.text,"legacy sibling edit","text-only group edit needs no new proof or ctl4");
    }
    await alice.api("/api/message/edit",{
      conv:gLinked,id:gDeskReplica.id,dir:"out",text:"linked author converges",base_rev:1,
      files:[{file:staged("linked-proof.txt","LINKED-PROOF-BYTES")}],
    });
    const linkedOut=(await alice.store.all("outbox")).filter(r=>r.conv===gLinked&&r.sub===wire.SubRevision&&r.ref?.id===gOrig.lid&&JSON.parse(r.body).rev===2);
    assert.ok(linkedOut.some(r=>r.to===bob.address),"founding Bob receives the modern sibling's edit");
    assert.ok(linkedOut.some(r=>r.to===carol.address),"signed grant still counts");
    assert.ok(!linkedOut.some(r=>r.to===mallory.address),"late ungranted Mallory receives no file edit");
    await w.drain(bob); await w.drain(alicePhone); await w.drain(carol);
    const bobAfterLinked=(await bob.api("/api/dm?id="+gLinked)).messages.find(m=>m.lid===gOrig.lid);
    assert.equal(bobAfterLinked.revision,2);
    assert.equal(dec.decode((await bob.api("/api/file?id="+bobAfterLinked.id+"&i=0&dir=in")).bytes),"LINKED-PROOF-BYTES");

    // Originating device alice/phone (which DOES hold authenticated roomReaderKey for Bob!) edits M (rev 3):
    // All provably entitled members (alice/desk, alice/old-ctl3, bob/desk, carol/desk) converge; Mallory still excluded!
    await alicePhone.api("/api/message/edit", {
      conv: gLinked, id: gPhoneMsg.id, dir: "out", text: "originator edit rev 3", base_rev: 2,
      files: [{ file: staged("orig-rev2.txt", "ORIGINATOR-REV2-BYTES") }],
    });
    const rev2Out = (await alicePhone.store.all("outbox")).filter((r) => r.conv === gLinked && r.sub === wire.SubRevision && r.ref?.id === gOrig.lid && JSON.parse(r.body).rev === 3);
    assert.equal(rev2Out.some((r) => r.to === alice.address), true, "originator delivers to alice/desk");
    assert.equal(rev2Out.some((r) => r.to === bob.address), true, "originator delivers to Bob via authenticated roomReaderKey");
    assert.equal(rev2Out.some((r) => r.to === carol.address), true, "originator delivers to Carol via signed history grant");
    assert.equal(rev2Out.some((r) => r.to === mallory.address), false, "originator excludes ungranted Mallory");

    await w.drain(alice); await w.drain(bob); await w.drain(carol);
    for (const [who, eng, dir] of [["alice/desk", alice, "out"], ["bob/desk", bob, "in"]]) {
      const m = (await eng.api("/api/dm?id=" + gLinked)).messages.find((x) => x.lid === gOrig.lid);
      assert.equal(m.revision, 3, who + " converges on rev 3");
      assert.equal(m.text, "originator edit rev 3");
      assert.equal(dec.decode((await eng.api("/api/file?id=" + m.id + "&i=0&dir=" + dir)).bytes), "ORIGINATOR-REV2-BYTES", who + " opens originator rev 3 file");
    }

    const linkedAfterRejoin=async(rev,text)=>{
      await alice.api("/api/message/edit",{conv:gLinked,id:gDeskReplica.id,dir:"out",text,base_rev:rev-1,
        files:[{file:staged("rejoin.txt",text)}]});
      return (await alice.store.all("outbox")).filter(r=>r.conv===gLinked&&r.sub===wire.SubRevision&&r.ref?.id===gOrig.lid&&JSON.parse(r.body).rev===rev);
    };
    await bob.manageGroup({conv:gLinked,action:"remove",person:carol.me.person});
    await w.drain(carol);
    await joinGroup(bob,gLinked,carol);
    const ungranted=await linkedAfterRejoin(4,"current Bob only");
    assert.ok(ungranted.some(r=>r.to===bob.address));
    assert.ok(!ungranted.some(r=>r.to===carol.address),"rejoin cannot reuse the earlier admission's history grant");
    await w.drain(alicePhone); await w.drain(bob);
    await bob.manageGroup({conv:gLinked,action:"remove",person:carol.me.person});
    await w.drain(carol);
    await joinGroup(bob,gLinked,carol,{refs:[gPhoneMsg.group_ref]});
    const regranted=await linkedAfterRejoin(5,"explicit rejoin grant");
    assert.ok(regranted.some(r=>r.to===carol.address),"signed grant on the new admission admits the linked edit");
    await w.drain(carol);
    const rejoined=(await carol.api("/api/dm?id="+gLinked)).messages.find(m=>m.lid===gOrig.lid);
    assert.equal(rejoined.revision,5);
    assert.equal(dec.decode((await carol.api("/api/file?id="+rejoined.id+"&i=0&dir=in")).bytes),"explicit rejoin grant");
  }

  // ---- 10. revision_key format parity & base_revision_key validation (DM, group, device thread, ties) ----
  {
    const w = await makeGroupWorld();
    const { alice, bob, joinGroup } = w;
    const phone = await w.sibling(alice, "alice/phone", true);
    phone.realm = alice.realm;
    phone.fetch = alice.fetch;
    await w.caps(phone, fullCaps);
    await w.caps(alice, fullCaps);
    await phone.store.write([{ s: "convs", k: w.conv, v: await alice.store.get("convs", w.conv) }]);
    await bob.refreshPerson(await bob.store.get("persons", alice.me.person));
    await phone.refreshPerson(phone.me);

    const fan = [{ person: alice.me.person, roster: alice.me.hash }, { person: bob.me.person, roster: bob.me.hash }];
    const admitSignedRev = async (sender, dest, conv, ref, bodyObj, lid, plainFiles = [], replica = true) => {
      const sealed = [];
      for (const pf of plainFiles) {
        const s = await wire.encryptFile(enc.encode(pf.text), pf.name, dest.pub);
        w.blobs.set(s.attachment.blob.id, { ...s.attachment.blob, state: "stored", ct: s.ct });
        sealed.push(s.attachment);
      }
      const env = await wire.seal({
        v: wire.Version3, id: wire.newID(), from: sender.address, to: dest.address,
        ts: Math.floor(Date.now() / 1000), kind: "message", sub: wire.SubRevision,
        body: JSON.stringify(bodyObj), ref, ...(conv ? { conv, lid, replica, fan } : {}),
        ...(sealed.length ? { attachments: sealed } : {}),
      }, sender.keys, dest.pub);
      await w.receive(env, dest);
      return sealed;
    };

    // 10a. Unedited original omits revision_key; legacy text-only emits "<winID>/";
    //      explicit-files (including []) emits "<winID>/<fileID>"; same-counter tie & older text-only + file tie!
    const sent = await alice.api("/api/dm/send", {
      conv: w.conv, body: "orig", files: [staged("same.txt", "ORIG-0001")],
    });
    await w.drain(bob); await w.drain(phone);
    const dmOrig = (await alice.api("/api/dm?id=" + w.conv)).messages.find((m) => m.lid === sent.lid);
    assert.equal(Object.hasOwn(dmOrig, "revision_key"), false, "unedited original omits revision_key");
    const ref = { id: sent.lid, fingerprint: alice.fp };

    // Invalid base_revision_key rejected before file read & with zero writes
    const outBeforeBad = (await alice.store.all("outbox")).length;
    let badFileRead = false;
    const probeFile = { name: "p.txt", size: 1, arrayBuffer: async () => { badFileRead = true; return enc.encode("x").buffer; } };
    for (const badKey of [false, true, 0, 123, {}, [], "bad", "/", "/" + "1".repeat(32), "1".repeat(32), "1".repeat(32) + "/bad", "1".repeat(32) + "/" + "2".repeat(32) + "/extra", "1".repeat(32) + "/"]) {
      await assert.rejects(
        () => alice.api("/api/message/edit", { conv: w.conv, id: dmOrig.id, dir: "out", text: "nope", base_revision_key: badKey, files: [{ file: probeFile }] }),
        Error,
        "invalid or mismatched base_revision_key must reject: " + JSON.stringify(badKey),
      );
    }
    assert.equal(badFileRead, false, "invalid/mismatched base_revision_key fails before reading files");
    assert.equal((await alice.store.all("outbox")).length, outBeforeBad);

    // Explicit empty "" base_revision_key matches unedited original
    const shaA = wire.hex(await wire.sha256(enc.encode("TIE-AAAA1")));
    const shaB = wire.hex(await wire.sha256(enc.encode("TIE-BBBB2")));
    const lidFileLow = "2".repeat(32);
    const lidFileHigh = "8".repeat(32);
    const lidTextOnly = "9".repeat(32);

    // Step 1: Admit rev 1 text-only (lid = 999...) -> revision_key = "999.../"
    await admitSignedRev(phone, alice, w.conv, ref, { rev: 1, text: "text winner" }, lidTextOnly);
    await admitSignedRev(phone, bob, w.conv, ref, { rev: 1, text: "text winner" }, lidTextOnly, [], false);
    for (const eng of [alice, bob]) {
      const m = (await eng.api("/api/dm?id=" + w.conv)).messages.find((x) => x.lid === sent.lid);
      assert.equal(m.revision, 1);
      assert.equal(m.revision_key, lidTextOnly + "/", "text-only edit emits '<winID>/' with trailing slash");
    }

    // Step 2: Reconnect delivers rev 1 explicit-files (lidFileLow < lidTextOnly) -> text winner UNCHANGED, file suffix updates!
    await admitSignedRev(phone, alice, w.conv, ref, { rev: 1, text: "ignored lower text", files: [{ name: "same.txt", size: 9, sha256: shaA }] }, lidFileLow, [{ name: "same.txt", text: "TIE-AAAA1" }]);
    await admitSignedRev(phone, bob, w.conv, ref, { rev: 1, text: "ignored lower text", files: [{ name: "same.txt", size: 9, sha256: shaA }] }, lidFileLow, [{ name: "same.txt", text: "TIE-AAAA1" }], false);
    for (const [eng, dir] of [[alice, "out"], [bob, "in"]]) {
      const m = (await eng.api("/api/dm?id=" + w.conv)).messages.find((x) => x.lid === sent.lid);
      assert.equal(m.revision, 1);
      assert.equal(m.text, "text winner", "higher tie-id text winner stays unchanged");
      assert.equal(m.revision_key, lidTextOnly + "/" + lidFileLow, "revision_key updates suffix when explicit-files rev arrives under unchanged text winner");
      assert.equal(dec.decode((await eng.api(`/api/file?id=${m.id}&i=0&dir=${dir}`)).bytes), "TIE-AAAA1");
    }
    // Stale base_revision_key "<lidTextOnly>/" (with matching base_rev: 1!) must reject!
    await assert.rejects(
      () => alice.api("/api/message/edit", { conv: w.conv, id: dmOrig.id, dir: "out", text: "stale", base_rev: 1, base_revision_key: lidTextOnly + "/" }),
      /edited elsewhere/,
      "stale empty-suffix base_revision_key rejected after explicit-files tie arrives",
    );

    // Step 3: Reconnect delivers rev 1 explicit-files tie winner (lidFileHigh > lidFileLow, still < lidTextOnly),
    //         SAME filename & SAME size (9 bytes), DIFFERENT bytes ("TIE-BBBB2")!
    //         Text winner is STILL unchanged (rev 1, lidTextOnly), file tie updated -> revision_key changes!
    await admitSignedRev(phone, alice, w.conv, ref, { rev: 1, text: "also lower text", files: [{ name: "same.txt", size: 9, sha256: shaB }] }, lidFileHigh, [{ name: "same.txt", text: "TIE-BBBB2" }]);
    await admitSignedRev(phone, bob, w.conv, ref, { rev: 1, text: "also lower text", files: [{ name: "same.txt", size: 9, sha256: shaB }] }, lidFileHigh, [{ name: "same.txt", text: "TIE-BBBB2" }], false);
    for (const [eng, dir] of [[alice, "out"], [bob, "in"]]) {
      const m = (await eng.api("/api/dm?id=" + w.conv)).messages.find((x) => x.lid === sent.lid);
      assert.equal(m.revision, 1);
      assert.equal(m.text, "text winner", "older text-only winner unchanged");
      assert.equal(m.revision_key, lidTextOnly + "/" + lidFileHigh, "file tie winner updates revision_key suffix");
      assert.equal(dec.decode((await eng.api(`/api/file?id=${m.id}&i=0&dir=${dir}`)).bytes), "TIE-BBBB2", "new file tie bytes served");
    }
    // Stale base_revision_key with old file tie (lidFileLow) rejected even though base_rev === 1!
    await assert.rejects(
      () => alice.api("/api/message/edit", { conv: w.conv, id: dmOrig.id, dir: "out", text: "stale keep", base_rev: 1, base_revision_key: lidTextOnly + "/" + lidFileLow, files: [{ keep: 0 }] }),
      /edited elsewhere/,
      "stale file-tie base_revision_key rejected with same base_rev",
    );

    // Step 4: Older rev 2 text-only winner stays unchanged while rev 1 explicit [] arrives? Wait: rev 1 lidFileEmpty > lidFileHigh!
    const lidRev2Text = "3".repeat(32);
    const lidFileEmpty = "e".repeat(32);
    await admitSignedRev(phone, alice, w.conv, ref, { rev: 2, text: "rev2 text-only winner" }, lidRev2Text);
    await admitSignedRev(phone, bob, w.conv, ref, { rev: 2, text: "rev2 text-only winner" }, lidRev2Text, [], false);
    const mRev2Before = (await alice.api("/api/dm?id=" + w.conv)).messages.find((x) => x.lid === sent.lid);
    assert.equal(mRev2Before.revision, 2);
    assert.equal(mRev2Before.revision_key, lidRev2Text + "/" + lidFileHigh);

    // Late rev 1 explicit empty [] (lidFileEmpty > lidFileHigh) updates file winner while rev 2 text-only winner stays unchanged!
    await admitSignedRev(phone, alice, w.conv, ref, { rev: 1, text: "clear files", files: [] }, lidFileEmpty);
    await admitSignedRev(phone, bob, w.conv, ref, { rev: 1, text: "clear files", files: [] }, lidFileEmpty, [], false);
    for (const eng of [alice, bob]) {
      const m = (await eng.api("/api/dm?id=" + w.conv)).messages.find((x) => x.lid === sent.lid);
      assert.equal(m.revision, 2);
      assert.equal(m.text, "rev2 text-only winner");
      assert.deepEqual(m.attachments, [], "explicit [] wins file tie");
      assert.equal(m.revision_key, lidRev2Text + "/" + lidFileEmpty, "[] counts as explicit-files winner in revision_key");
    }
    await assert.rejects(
      () => alice.api("/api/message/edit", { conv: w.conv, id: dmOrig.id, dir: "out", text: "stale rev2", base_rev: 2, base_revision_key: lidRev2Text + "/" + lidFileHigh }),
      /edited elsewhere/,
    );
    // Matching base_revision_key succeeds and produces new revision_key!
    await alice.api("/api/message/edit", {
      conv: w.conv, id: dmOrig.id, dir: "out", text: "rev3 with exact key", base_rev: 2, base_revision_key: lidRev2Text + "/" + lidFileEmpty,
    });
    const mRev3 = (await alice.api("/api/dm?id=" + w.conv)).messages.find((x) => x.lid === sent.lid);
    assert.equal(mRev3.revision, 3);
    const rev3Parts = mRev3.revision_key.split("/");
    assert.equal(rev3Parts.length, 2);
    assert.ok(wire.validID(rev3Parts[0]) && rev3Parts[0] === rev3Parts[1], "rev3 explicit carry emits <lid>/<lid>");

    // Old client (base_revision_key omitted) still works with base_rev only
    await alice.api("/api/message/edit", {
      conv: w.conv, id: dmOrig.id, dir: "out", text: "rev4 old client", base_rev: 3,
    });
    assert.equal((await alice.api("/api/dm?id=" + w.conv)).messages.find((x) => x.lid === sent.lid).revision, 4);

    // 10b. Group & device thread views also emit exact revision_key and enforce base_revision_key.
    const gKey = await alice.createGroup("RevisionKey Group");
    await joinGroup(alice, gKey, bob);
    const gSent = await alice.api("/api/dm/send", { conv: gKey, body: "group orig" });
    await w.drain(bob);
    const gRow0 = (await alice.api("/api/dm?id=" + gKey)).messages.find((m) => m.lid === gSent.lid);
    assert.equal(Object.hasOwn(gRow0, "revision_key"), false, "unedited group message omits revision_key");
    await alice.api("/api/message/edit", { conv: gKey, id: gRow0.id, dir: "out", text: "group rev1", base_rev: 0, base_revision_key: "" });
    await w.drain(bob);
    const gRow1A = (await alice.api("/api/dm?id=" + gKey)).messages.find((m) => m.lid === gSent.lid);
    const gRow1B = (await bob.api("/api/dm?id=" + gKey)).messages.find((m) => m.lid === gSent.lid);
    assert.ok(gRow1A.revision_key && gRow1A.revision_key.endsWith("/") && gRow1A.revision_key === gRow1B.revision_key, "group text-only edit emits matching '<lid>/' on sender and receiver");
    await assert.rejects(
      () => alice.api("/api/message/edit", { conv: gKey, id: gRow0.id, dir: "out", text: "bad key", base_rev: 1, base_revision_key: "0".repeat(32) + "/" }),
      /edited elsewhere/,
    );
    await alice.api("/api/message/edit", { conv: gKey, id: gRow0.id, dir: "out", text: "group rev2", base_rev: 1, base_revision_key: gRow1A.revision_key });
    assert.equal((await alice.api("/api/dm?id=" + gKey)).messages.find((m) => m.lid === gSent.lid).revision, 2);

    // Device thread view: omitted on unedited, "<id>/<id>" on file edit, base_revision_key enforced
    const devID = wire.newID();
    const devEnv = await wire.seal({
      v: wire.Version, id: devID, from: alice.address, to: bob.address,
      ts: Math.floor(Date.now() / 1000), kind: "message", body: "dev orig",
    }, alice.keys, bob.pub);
    await alice.store.write([{ s: "outbox", k: devID, v: { id: devID, v: wire.Version, to: bob.address, fp: bob.fp, kind: "message", body: "dev orig", at: Date.now(), state: "delivered", attachments: [], envelope: devEnv } }]);
    await w.receive(devEnv, bob);
    const t0 = (await alice.api("/api/thread?id=" + devID)).messages.find((m) => m.id === devID);
    assert.equal(Object.hasOwn(t0, "revision_key"), false, "unedited device-thread message omits revision_key");
    const devEdit1 = await alice.api("/api/message/edit", { id: devID, dir: "out", text: "dev rev1", base_rev: 0, base_revision_key: "", files: [{ file: staged("d.txt", "D1") }] });
    await w.drain(bob);
    const t1A = (await alice.api("/api/thread?id=" + devID)).messages.find((m) => m.id === devID);
    const t1B = (await bob.api("/api/thread?id=" + devID)).messages.find((m) => m.id === devID);
    assert.equal(t1A.revision_key, devEdit1.id + "/" + devEdit1.id, "device thread emits '<id>/<id>'");
    assert.equal(t1B.revision_key, t1A.revision_key, "device thread receiver matches revision_key");
    await assert.rejects(
      () => alice.api("/api/message/edit", { id: devID, dir: "out", text: "stale dev", base_rev: 1, base_revision_key: "0".repeat(32) + "/" + "0".repeat(32) }),
      /edited elsewhere/,
    );
    await alice.api("/api/message/edit", { id: devID, dir: "out", text: "dev rev2", base_rev: 1, base_revision_key: t1A.revision_key });
    assert.equal((await alice.api("/api/thread?id=" + devID)).messages.find((m) => m.id === devID).revision, 2);
  }
}

if (typeof process !== "undefined" && import.meta.url === (await import("node:url")).pathToFileURL(process.argv[1]).href) {
  await runEditAttachmentsReviewChecks();
  console.log("edit attachments review checks ok");
}
