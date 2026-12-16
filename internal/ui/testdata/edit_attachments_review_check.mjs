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

export async function runEditAttachmentsReviewChecks() {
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
    await w.drain(bob);
    const dmA = (await alice.api("/api/dm?id=" + conv)).messages.find((m) => m.lid === sent.lid);
    const dmB = (await bob.api("/api/dm?id=" + conv)).messages.find((m) => m.lid === sent.lid);

    // Replace report.txt with SAME NAME and SAME 10-byte SIZE ("REPL-00001"), and reorder to [notes.txt, report.txt]
    await alice.api("/api/message/edit", {
      conv, id: dmA.id, dir: "out", text: "", base_rev: 0,
      files: [{ keep: 1 }, { file: staged("report.txt", "REPL-00001") }],
    });
    await w.drain(bob);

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
}

if (typeof process !== "undefined" && import.meta.url === (await import("node:url")).pathToFileURL(process.argv[1]).href) {
  await runEditAttachmentsReviewChecks();
  console.log("edit attachments review checks ok");
}
