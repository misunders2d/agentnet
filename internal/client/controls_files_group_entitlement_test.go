package client

import (
	"bytes"
	"context"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/misunders2d/agentnet/internal/envelope"
	"github.com/misunders2d/agentnet/internal/protocol"
)

func revOutboxCountFor(t *testing.T, a *Agent, conv, lid, recipient string) int {
	t.Helper()
	var n int
	if err := a.store.db.QueryRow(`SELECT count(*) FROM outbox WHERE conv=? AND sub=? AND ref_id=? AND recipient=?`,
		conv, envelope.SubRevision, lid, recipient).Scan(&n); err != nil {
		t.Fatal(err)
	}
	return n
}

func TestReviseFilesGroupEntitlementStrict(t *testing.T) {
	t.Run("send_after_addition_seq_gt_0_and_rejoin_with_without_grant", func(t *testing.T) {
		gw, carol, packet, _ := groupTurnsFixture(t)
		conv := packet.State.Conv

		// Add Dave at seq 1 BEFORE M1 is sent so Dave is a seq>0 original continuous reader.
		dave := proofReader(t, gw, "dave-seq1")
		runAgent(t, dave)
		publishGroupFixtureCaps(t, dave, true)
		packet = groupJoinWithHistory(t, gw.alice, dave, packet, nil)
		groupGovernanceAwait(t, packet, gw.bob, carol, dave)

		dir := t.TempDir()
		pOrig, dOrig := writeFile(t, dir, "orig.txt", 240)
		pRev1, dRev1 := writeFile(t, dir, "rev1.txt", 280)
		pRev2, dRev2 := writeFile(t, dir, "rev2.txt", 310)

		m1, err := gw.alice.SendConv(tctx(t), conv, ConvOutgoing{Body: "sent after dave joined", Files: []OutgoingFile{{Path: pOrig}}})
		if err != nil {
			t.Fatal(err)
		}
		var bobM1, daveM1 ConvMessage
		eventually(t, "bob, carol, and seq>0 dave receive M1", func() bool {
			var bf, cf, df bool
			for _, m := range mustConvMsgs(t, gw.bob, conv) {
				if m.LID == m1.LID && len(m.Attachments) == 1 {
					bobM1, bf = m, true
				}
			}
			for _, m := range mustConvMsgs(t, carol, conv) {
				if m.LID == m1.LID && len(m.Attachments) == 1 {
					cf = true
				}
			}
			for _, m := range mustConvMsgs(t, dave, conv) {
				if m.LID == m1.LID && len(m.Attachments) == 1 {
					daveM1, df = m, true
				}
			}
			return bf && cf && df
		})

		// Add Eve AFTER M1 without history grant.
		eve := proofReader(t, gw, "eve-after")
		runAgent(t, eve)
		publishGroupFixtureCaps(t, eve, true)
		packet = groupJoinWithHistory(t, gw.alice, eve, packet, nil)
		groupGovernanceAwait(t, packet, gw.bob, carol, dave, eve)

		// Remove Carol and rejoin Carol WITHOUT history grant.
		carolPerson, _, _ := carol.store.selfPerson(carol.Address)
		packet, err = gw.alice.RemoveGroupMember(tctx(t), conv, carolPerson.roster.Person)
		if err != nil {
			t.Fatal(err)
		}
		groupGovernanceAwait(t, packet, gw.bob, dave, eve)
		packet = groupJoinWithHistory(t, gw.alice, carol, packet, nil)
		groupGovernanceAwait(t, packet, gw.bob, carol, dave, eve)

		ref, err := gw.alice.RefOf(conv, m1.ID, "out")
		if err != nil {
			t.Fatal(err)
		}
		specs1 := []ReviseFileSpec{{Keep: intPtr(0)}, {New: &OutgoingFile{Path: pRev1}}}
		if _, err := gw.alice.ReviseWithFiles(tctx(t), ref, "edited rev 1", &specs1, int64Ptr(0)); err != nil {
			t.Fatalf("rev 1 failed: %v", err)
		}

		// Both unaffected seq=0 Bob and unaffected seq>0 Dave receive rev 1 and open both files.
		eventually(t, "bob and seq>0 dave receive rev 1", func() bool {
			bm := convMsgByID(t, gw.bob, conv, bobM1.ID)
			dm := convMsgByID(t, dave, conv, daveM1.ID)
			return bm.Revision == 1 && len(bm.Attachments) == 2 && bm.Attachments[1].Name == "rev1.txt" &&
				dm.Revision == 1 && len(dm.Attachments) == 2 && dm.Attachments[1].Name == "rev1.txt"
		})
		for _, peer := range []struct {
			name string
			a    *Agent
			id   string
		}{{"bob", gw.bob, bobM1.ID}, {"dave", dave, daveM1.ID}} {
			if got, _ := openAllBytes(t, peer.a, "in", peer.id, 0); !bytes.Equal(got, dOrig) {
				t.Fatalf("%s orig.txt mismatch", peer.name)
			}
			if got, _ := openAllBytes(t, peer.a, "in", peer.id, 1); !bytes.Equal(got, dRev1) {
				t.Fatalf("%s rev1.txt mismatch", peer.name)
			}
		}
		if n := revOutboxCountFor(t, gw.alice, conv, m1.LID, carol.Address); n != 0 {
			t.Fatalf("rejoined carol without grant got %d rev 1 copies", n)
		}
		if n := revOutboxCountFor(t, gw.alice, conv, m1.LID, eve.Address); n != 0 {
			t.Fatalf("later member eve without grant got %d rev 1 copies", n)
		}

		// Remove Carol and rejoin Carol WITH a real signed SelectGroupHistory grant for M1.
		selected, err := gw.alice.SelectGroupHistory(tctx(t), conv, GroupHistorySelection{Last: 1})
		if err != nil || len(selected) != 1 || selected[0].LID != m1.LID {
			t.Fatalf("SelectGroupHistory: %+v err=%v", selected, err)
		}
		packet, err = gw.alice.RemoveGroupMember(tctx(t), conv, carolPerson.roster.Person)
		if err != nil {
			t.Fatal(err)
		}
		groupGovernanceAwait(t, packet, gw.bob, dave, eve)
		packet = groupJoinWithHistory(t, gw.alice, carol, packet, selected)
		groupGovernanceAwait(t, packet, gw.bob, carol, dave, eve)

		specs2 := []ReviseFileSpec{{Keep: intPtr(0)}, {New: &OutgoingFile{Path: pRev2}}}
		if _, err := gw.alice.ReviseWithFiles(tctx(t), ref, "edited rev 2", &specs2, int64Ptr(1)); err != nil {
			t.Fatalf("rev 2 failed: %v", err)
		}
		eventually(t, "bob and seq>0 dave receive rev 2", func() bool {
			bm := convMsgByID(t, gw.bob, conv, bobM1.ID)
			dm := convMsgByID(t, dave, conv, daveM1.ID)
			return bm.Revision == 2 && len(bm.Attachments) == 2 && bm.Attachments[1].Name == "rev2.txt" &&
				dm.Revision == 2 && len(dm.Attachments) == 2 && dm.Attachments[1].Name == "rev2.txt"
		})
		if got, _ := openAllBytes(t, dave, "in", daveM1.ID, 1); !bytes.Equal(got, dRev2) {
			t.Fatal("dave rev2.txt mismatch")
		}
		if n := revOutboxCountFor(t, gw.alice, conv, m1.LID, carol.Address); n != 1 {
			t.Fatalf("rejoined carol WITH signed grant expected 1 rev 2 copy, got %d", n)
		}
		if n := revOutboxCountFor(t, gw.alice, conv, m1.LID, eve.Address); n != 0 {
			t.Fatalf("ungranted eve got %d copies after rev 2", n)
		}
	})

	t.Run("author_rejoined_without_access_rejected_before_and_at_commit", func(t *testing.T) {
		gw, carol, packet, _ := groupTurnsFixture(t)
		conv := packet.State.Conv

		dir := t.TempDir()
		p1, _ := writeFile(t, dir, "bob1.txt", 200)
		p2, _ := writeFile(t, dir, "bob2.txt", 210)
		pBadCommit, _ := writeFile(t, dir, "bad_commit.txt", 220)
		pBadBefore, _ := writeFile(t, dir, "bad_before.txt", 230)
		pGranted, dGranted := writeFile(t, dir, "granted_edit.txt", 250)

		m1, err := gw.bob.SendConv(tctx(t), conv, ConvOutgoing{Body: "bob m1", Files: []OutgoingFile{{Path: p1}}})
		if err != nil {
			t.Fatal(err)
		}
		m2, err := gw.bob.SendConv(tctx(t), conv, ConvOutgoing{Body: "bob m2", Files: []OutgoingFile{{Path: p2}}})
		if err != nil {
			t.Fatal(err)
		}
		var aliceM2 ConvMessage
		eventually(t, "alice receives bob m1 and m2", func() bool {
			var f1, f2 bool
			for _, m := range mustConvMsgs(t, gw.alice, conv) {
				if m.LID == m1.LID {
					f1 = true
				}
				if m.LID == m2.LID {
					aliceM2, f2 = m, true
				}
			}
			return f1 && f2
		})

		ref1, err := gw.bob.RefOf(conv, m1.ID, "out")
		if err != nil {
			t.Fatal(err)
		}
		ref2, err := gw.bob.RefOf(conv, m2.ID, "out")
		if err != nil {
			t.Fatal(err)
		}

		bobPerson, _, _ := gw.bob.store.selfPerson(gw.bob.Address)

		// 1. Concurrent removal + rejoin WITHOUT history grant right before commit.
		hookRan := false
		origHook := beforeRevisionCommit
		defer func() { beforeRevisionCommit = origHook }()
		beforeRevisionCommit = func() {
			if hookRan {
				return
			}
			hookRan = true
			p, e := gw.alice.RemoveGroupMember(tctx(t), conv, bobPerson.roster.Person)
			if e != nil {
				t.Errorf("remove bob before commit: %v", e)
				return
			}
			groupGovernanceAwait(t, p, carol)
			packet = groupJoinWithHistory(t, gw.alice, gw.bob, p, nil)
			groupGovernanceAwait(t, packet, gw.bob, carol)
		}
		specsCommit := []ReviseFileSpec{{Keep: intPtr(0)}, {New: &OutgoingFile{Path: pBadCommit}}}
		if _, err := gw.bob.ReviseWithFiles(tctx(t), ref1, "bob edit at commit", &specsCommit, int64Ptr(0)); err == nil {
			t.Fatal("expected refusal when author rejoined without access before commit")
		}
		if !hookRan {
			t.Fatal("beforeRevisionCommit hook did not run")
		}
		if got := outboxRevisionCount(t, gw.bob, ref1); got != 0 {
			t.Fatalf("at-commit rejoined author left %d revision outbox rows", got)
		}
		if sp := spoolFileCount(t, gw.bob); sp != 0 {
			t.Fatalf("at-commit rejoined author leaked %d spool files", sp)
		}

		// 2. Author ALREADY rejoined without access before calling ReviseWithFiles.
		beforeRevisionCommit = origHook
		specsBefore := []ReviseFileSpec{{Keep: intPtr(0)}, {New: &OutgoingFile{Path: pBadBefore}}}
		if _, err := gw.bob.ReviseWithFiles(tctx(t), ref2, "bob edit after rejoin", &specsBefore, int64Ptr(0)); err == nil || !strings.Contains(err.Error(), "admission does not have access") {
			t.Fatalf("expected admission-access refusal for rejoined author, got: %v", err)
		}
		if got := outboxRevisionCount(t, gw.bob, ref2); got != 0 {
			t.Fatalf("rejoined author left %d revision outbox rows", got)
		}
		if sp := spoolFileCount(t, gw.bob); sp != 0 {
			t.Fatalf("rejoined author leaked %d spool files", sp)
		}

		// 3. Rejoin Bob WITH explicit signed AllowsHistory grant for M2 + add ungranted Dave.
		sources, err := gw.bob.groupHistorySources(gw.bob.store.db, conv, m2.LID, gw.bob.Self().Fingerprint(), 0, 2, true)
		if err != nil || len(sources) == 0 {
			t.Fatalf("groupHistorySources for m2: len=%d err=%v", len(sources), err)
		}
		m2Ref := historyRef(conv, sources[0].item)
		packet, err = gw.alice.RemoveGroupMember(tctx(t), conv, bobPerson.roster.Person)
		if err != nil {
			t.Fatal(err)
		}
		groupGovernanceAwait(t, packet, carol)
		packet = groupJoinWithHistory(t, gw.alice, gw.bob, packet, []protocol.GroupHistoryRef{m2Ref})
		groupGovernanceAwait(t, packet, gw.bob, carol)

		dave := proofReader(t, gw, "dave-no-grant")
		runAgent(t, dave)
		publishGroupFixtureCaps(t, dave, true)
		packet = groupJoinWithHistory(t, gw.alice, dave, packet, nil)
		groupGovernanceAwait(t, packet, gw.bob, carol, dave)

		specsGranted := []ReviseFileSpec{{Keep: intPtr(0)}, {New: &OutgoingFile{Path: pGranted}}}
		if _, err := gw.bob.ReviseWithFiles(tctx(t), ref2, "bob edit with grant", &specsGranted, int64Ptr(0)); err != nil {
			t.Fatalf("author rejoined with signed grant should edit M2: %v", err)
		}
		eventually(t, "unaffected alice receives granted author's edit", func() bool {
			am := convMsgByID(t, gw.alice, conv, aliceM2.ID)
			return am.Revision == 1 && len(am.Attachments) == 2 && am.Attachments[1].Name == "granted_edit.txt"
		})
		if got, _ := openAllBytes(t, gw.alice, "in", aliceM2.ID, 1); !bytes.Equal(got, dGranted) {
			t.Fatal("alice granted_edit.txt mismatch")
		}
		if n := revOutboxCountFor(t, gw.bob, conv, m2.LID, dave.Address); n != 0 {
			t.Fatalf("ungranted dave received %d copies from granted author", n)
		}
	})

	t.Run("active_original_human_guest_preserved_and_later_unentitled_excluded", func(t *testing.T) {
		gw, carol, packet, _ := groupTurnsFixture(t)
		conv := packet.State.Conv

		guest1 := proofReader(t, gw, "orig-guest")
		runAgent(t, guest1)
		publishGroupFixtureCaps(t, guest1, true)
		for _, a := range []*Agent{gw.alice, gw.bob, carol, guest1} {
			roomReader(t, a)
		}
		inv1, err := gw.alice.InviteHuman(WithQueuedSend(tctx(t), ""), conv, guest1.Address, nil, "")
		if err != nil {
			t.Fatal(err)
		}
		eventually(t, "guest1 invited", func() bool { p, e := guest1.Participation(inv1.PID); return e == nil && p.State == PartInvited })
		if _, err := guest1.AcceptParticipation(tctx(t), inv1.PID); err != nil {
			t.Fatal(err)
		}
		eventually(t, "guest1 active at alice", func() bool { p, e := gw.alice.Participation(inv1.PID); return e == nil && p.HumanActive() })

		dir := t.TempDir()
		pMem0, _ := writeFile(t, dir, "mem0.txt", 200)
		pMem1, dMem1 := writeFile(t, dir, "mem1.txt", 240)
		pGuest0, _ := writeFile(t, dir, "guest0.txt", 210)
		pGuest1, dGuest1 := writeFile(t, dir, "guest1.txt", 260)

		mMem, err := gw.alice.SendConv(tctx(t), conv, ConvOutgoing{Body: "member with guest1", Files: []OutgoingFile{{Path: pMem0}}})
		if err != nil {
			t.Fatal(err)
		}
		mGuest, err := guest1.SendConv(tctx(t), conv, ConvOutgoing{PID: inv1.PID, Body: "guest1 own turn", Files: []OutgoingFile{{Path: pGuest0}}})
		if err != nil {
			t.Fatal(err)
		}
		var guest1Mem, bobMem, aliceGuest ConvMessage
		eventually(t, "guest1 and members receive initial turns", func() bool {
			var gm, bm, ag bool
			for _, m := range mustConvMsgs(t, guest1, conv) {
				if m.LID == mMem.LID && len(m.Attachments) == 1 {
					guest1Mem, gm = m, true
				}
			}
			for _, m := range mustConvMsgs(t, gw.bob, conv) {
				if m.LID == mMem.LID && len(m.Attachments) == 1 {
					bobMem, bm = m, true
				}
			}
			for _, m := range mustConvMsgs(t, gw.alice, conv) {
				if m.LID == mGuest.LID && len(m.Attachments) == 1 {
					aliceGuest, ag = m, true
				}
			}
			return gm && bm && ag
		})

		// Later member Dave (no grant) and later human guest Guest2 join AFTER both messages.
		dave := proofReader(t, gw, "later-dave")
		runAgent(t, dave)
		publishGroupFixtureCaps(t, dave, true)
		roomReader(t, dave)
		packet = groupJoinWithHistory(t, gw.alice, dave, packet, nil)
		groupGovernanceAwait(t, packet, gw.bob, carol, dave)

		guest2 := proofReader(t, gw, "later-guest")
		runAgent(t, guest2)
		publishGroupFixtureCaps(t, guest2, true)
		roomReader(t, guest2)
		inv2, err := gw.alice.InviteHuman(WithQueuedSend(tctx(t), ""), conv, guest2.Address, nil, "")
		if err != nil {
			t.Fatal(err)
		}
		eventually(t, "guest2 invited", func() bool { p, e := guest2.Participation(inv2.PID); return e == nil && p.State == PartInvited })
		if _, err := guest2.AcceptParticipation(tctx(t), inv2.PID); err != nil {
			t.Fatal(err)
		}
		eventually(t, "guest2 active", func() bool { p, e := gw.alice.Participation(inv2.PID); return e == nil && p.HumanActive() })

		// Member edits captured turn -> Bob + original Guest1 get it; Dave + Guest2 get ZERO.
		memRef, err := gw.alice.RefOf(conv, mMem.ID, "out")
		if err != nil {
			t.Fatal(err)
		}
		memSpecs := []ReviseFileSpec{{Keep: intPtr(0)}, {New: &OutgoingFile{Path: pMem1}}}
		if _, err := gw.alice.ReviseWithFiles(tctx(t), memRef, "member edit with guest1", &memSpecs, int64Ptr(0)); err != nil {
			t.Fatalf("member captured file edit: %v", err)
		}
		eventually(t, "guest1 and bob receive member captured file edit", func() bool {
			gm := convMsgByID(t, guest1, conv, guest1Mem.ID)
			bm := convMsgByID(t, gw.bob, conv, bobMem.ID)
			return gm.Revision == 1 && len(gm.Attachments) == 2 && gm.Attachments[1].Name == "mem1.txt" &&
				bm.Revision == 1 && len(bm.Attachments) == 2 && bm.Attachments[1].Name == "mem1.txt"
		})
		if got, _ := openAllBytes(t, guest1, "in", guest1Mem.ID, 1); !bytes.Equal(got, dMem1) {
			t.Fatal("guest1 mem1.txt mismatch")
		}
		for _, excluded := range []string{dave.Address, guest2.Address} {
			if n := revOutboxCountFor(t, gw.alice, conv, mMem.LID, excluded); n != 0 {
				t.Fatalf("excluded %s got %d copies of member captured edit", excluded, n)
			}
		}

		// Active original guest edits own turn -> original members get it; Dave + Guest2 get ZERO.
		eventually(t, "guest1 sees updated group context", func() bool {
			p, e := guest1.GroupContext(conv)
			return e == nil && p.State.Seq == packet.State.Seq
		})
		guestRef := ControlRef{Conv: conv, ID: mGuest.LID, Fingerprint: guest1.Self().Fingerprint()}
		guestSpecs := []ReviseFileSpec{{Keep: intPtr(0)}, {New: &OutgoingFile{Path: pGuest1}}}
		if _, err := guest1.ReviseWithFiles(tctx(t), guestRef, "guest1 own file edit", &guestSpecs, int64Ptr(0)); err != nil {
			t.Fatalf("guest1 own file edit: %v", err)
		}
		eventually(t, "alice receives guest1 own file edit", func() bool {
			am := convMsgByID(t, gw.alice, conv, aliceGuest.ID)
			return am.Revision == 1 && len(am.Attachments) == 2 && am.Attachments[1].Name == "guest1.txt"
		})
		if got, _ := openAllBytes(t, gw.alice, "in", aliceGuest.ID, 1); !bytes.Equal(got, dGuest1) {
			t.Fatal("alice guest1.txt mismatch")
		}
		for _, excluded := range []string{dave.Address, guest2.Address} {
			if n := revOutboxCountFor(t, guest1, conv, mGuest.LID, excluded); n != 0 {
				t.Fatalf("excluded %s got %d copies of guest1 own edit", excluded, n)
			}
		}

		// Dismissed guest author is rejected.
		if _, err := gw.alice.DismissParticipation(tctx(t), inv1.PID); err != nil {
			t.Fatal(err)
		}
		eventually(t, "guest1 dismissed", func() bool { p, e := guest1.Participation(inv1.PID); return e == nil && p.State == PartDismissed })
		if _, err := guest1.ReviseWithFiles(tctx(t), guestRef, "dismissed guest edit", &guestSpecs, int64Ptr(1)); err == nil {
			t.Fatal("expected refusal when dismissed guest edits own turn")
		}
	})

	t.Run("own_linked_device_edit_fail_closed_and_proven_audience", func(t *testing.T) {
		gw, carol, packet, _ := groupTurnsFixture(t)
		conv := packet.State.Conv

		alice2, await, _ := linkPhone(t, gw.alice, "alice-phone")
		if err := gw.alice.DecideLink(tctx(t), pendingLink(t, gw.alice).ID, true); err != nil {
			t.Fatal(err)
		}
		if res := <-await; res.err != nil {
			t.Fatal(res.err)
		}
		runAgent(t, alice2)
		publishGroupFixtureCaps(t, alice2, true)
		eventually(t, "alice2 has group context", func() bool { _, e := alice2.GroupContext(conv); return e == nil })

		dir := t.TempDir()
		pOrig, _ := writeFile(t, dir, "l_orig.txt", 200)
		pFromOrig, dFromOrig := writeFile(t, dir, "from_orig.txt", 250)
		pBlocked, _ := writeFile(t, dir, "blocked_linked.txt", 260)
		pProven, dProven := writeFile(t, dir, "proven_linked.txt", 270)

		m1, err := gw.alice.SendConv(tctx(t), conv, ConvOutgoing{Body: "sent from alice1", Files: []OutgoingFile{{Path: pOrig}}})
		if err != nil {
			t.Fatal(err)
		}
		var a2M1, bobM1 ConvMessage
		eventually(t, "alice2, bob, carol receive M1", func() bool {
			var af, bf, cf bool
			for _, m := range mustConvMsgs(t, alice2, conv) {
				if m.LID == m1.LID && len(m.Attachments) == 1 {
					a2M1, af = m, true
				}
			}
			for _, m := range mustConvMsgs(t, gw.bob, conv) {
				if m.LID == m1.LID && len(m.Attachments) == 1 {
					bobM1, bf = m, true
				}
			}
			for _, m := range mustConvMsgs(t, carol, conv) {
				if m.LID == m1.LID && len(m.Attachments) == 1 {
					cf = true
				}
			}
			return af && bf && cf
		})

		// Linked replica on alice2 holds ONLY own reader proof in room_turn_readers.
		var a2ReaderCount int
		if err := alice2.store.db.QueryRow(`SELECT count(*) FROM room_turn_readers WHERE conv=? AND lid=? AND fingerprint=?`,
			conv, m1.LID, gw.alice.Self().Fingerprint()).Scan(&a2ReaderCount); err != nil || a2ReaderCount != 1 {
			t.Fatalf("alice2 room_turn_readers count=%d want=1 err=%v", a2ReaderCount, err)
		}
		var exposed int
		if err := gw.bob.store.db.QueryRow(`SELECT count(*) FROM inbox WHERE conv=? AND lid=? AND edit_readers IS NOT NULL`, conv, m1.LID).Scan(&exposed); err != nil || exposed != 0 {
			t.Fatalf("peer received private edit proof: %d, %v", exposed, err)
		}

		// 1. Originating device alice1 edits M1 -> alice2 (linked device) and Bob converge.
		origRef, err := gw.alice.RefOf(conv, m1.ID, "out")
		if err != nil {
			t.Fatal(err)
		}
		specs1 := []ReviseFileSpec{{Keep: intPtr(0)}, {New: &OutgoingFile{Path: pFromOrig}}}
		if _, err := gw.alice.ReviseWithFiles(tctx(t), origRef, "edited by alice1", &specs1, int64Ptr(0)); err != nil {
			t.Fatalf("alice1 edit failed: %v", err)
		}
		eventually(t, "alice2 and bob receive alice1 edit", func() bool {
			am := convMsgByID(t, alice2, conv, a2M1.ID)
			bm := convMsgByID(t, gw.bob, conv, bobM1.ID)
			return am.Revision == 1 && len(am.Attachments) == 2 && am.Attachments[1].Name == "from_orig.txt" &&
				bm.Revision == 1 && len(bm.Attachments) == 2 && bm.Attachments[1].Name == "from_orig.txt"
		})
		if got, _ := openAllBytes(t, alice2, "out", a2M1.ID, 1); !bytes.Equal(got, dFromOrig) {
			t.Fatal("alice2 from_orig.txt mismatch")
		}

		// Use the real signed replica proof for both a founding reader and
		// Carol, who joined at the next membership step before this turn.
		linkedRef, err := alice2.RefOf(conv, a2M1.ID, "out")
		if err != nil {
			t.Fatal(err)
		}
		readers, err := groupEditReadersIn(alice2.store.db, linkedRef)
		if err != nil || len(readers) != 3 {
			t.Fatalf("linked author edit readers=%v err=%v", readers, err)
		}
		specsModern := []ReviseFileSpec{{Keep: intPtr(0)}, {New: &OutgoingFile{Path: pProven}}}
		if _, err := alice2.ReviseWithFiles(tctx(t), linkedRef, "modern linked edit", &specsModern, int64Ptr(1)); err != nil {
			t.Fatal(err)
		}
		for _, reader := range []*Agent{gw.bob, carol} {
			var id string
			eventually(t, reader.Address+" gets the linked author's edit", func() bool {
				for _, m := range mustConvMsgs(t, reader, conv) {
					if m.LID == m1.LID && m.Revision == 2 && len(m.Attachments) == 2 {
						id = m.ID
						return true
					}
				}
				return false
			})
			if got, _ := openAllBytes(t, reader, "in", id, 1); !bytes.Equal(got, dProven) {
				t.Fatal("linked replacement bytes differ")
			}
		}

		// Model an older replica retaining its own Fan but lacking the new field.
		if _, err := alice2.store.db.Exec(`UPDATE inbox SET edit_readers=NULL WHERE id=?`, a2M1.ID); err != nil {
			t.Fatal(err)
		}
		// 2. Linked replica alice2 tries to edit M1 while unproven peers (Bob, Carol) are present:
		// MUST fail closed rather than widening or silently reporting complete delivery.
		specsBlocked := []ReviseFileSpec{{Keep: intPtr(0)}, {New: &OutgoingFile{Path: pBlocked}}}
		if _, err := alice2.ReviseWithFiles(tctx(t), linkedRef, "linked edit while peers unproven", &specsBlocked, int64Ptr(2)); err == nil || !strings.Contains(err.Error(), "lacks authenticated original reader proof") {
			t.Fatalf("expected fail-closed refusal on linked replica with unproven peers, got: %v", err)
		}
		if got := outboxRevisionCount(t, alice2, linkedRef); got != 3 {
			t.Fatalf("refused linked edit changed the three existing outbox rows: %d", got)
		}
		if sp := spoolFileCount(t, alice2); sp != 0 {
			t.Fatalf("refused linked edit leaked %d spool files", sp)
		}

		// 3. When all other current members are provably entitled (Bob & Carol leave; Eve joins WITH signed grant),
		// linked replica alice2 CAN edit M1 and converges on alice1 + Eve.
		sources, err := gw.alice.groupHistorySources(gw.alice.store.db, conv, m1.LID, gw.alice.Self().Fingerprint(), 0, 2, true)
		if err != nil || len(sources) == 0 {
			t.Fatalf("groupHistorySources for m1: len=%d err=%v", len(sources), err)
		}
		origHistRef := historyRef(conv, sources[0].item)
		_, raw := rootOf(t, gw.alice, conv)
		foreign := sealTo(t, gw.bob, alice2, envelope.Inner{
			V: envelope.Version2, Kind: envelope.KindMessage, Conv: conv, Root: raw,
			LID: protocol.NewID(), Replica: true, Body: "foreign edit proof", EditReaders: readers,
		})
		eventually(t, "other member's attempted private proof is held", func() bool {
			return quarantined(t, alice2, foreign.ID)
		})
		recipient, err := alice2.Self().Recipient()
		if err != nil {
			t.Fatal(err)
		}
		if _, err := envelope.Seal(envelope.Inner{
			V: envelope.Version2, ID: protocol.NewID(), From: gw.alice.Address, To: alice2.Address, TS: time.Now().Unix(),
			Kind: envelope.KindMessage, Conv: conv, Root: raw, LID: protocol.NewID(), Replica: true,
			Body: "invalid edit proof", EditReaders: []string{readers[0], readers[0]},
		}, gw.alice.id.Sign, recipient); err == nil {
			t.Fatal("duplicate admission hash accepted")
		}
		history, err := gw.alice.historyCopy(alice2.Self(), conv, raw, sources[0].item)
		if err != nil || len(history.in.EditReaders) != len(readers) {
			t.Fatalf("original author's signed history edit proof: %v, %v", history.in.EditReaders, err)
		}
		if err := gw.alice.hub.do(tctx(t), "POST", "/v1/messages", history.env, nil); err != nil {
			t.Fatal(err)
		}
		eventually(t, "authenticated own history restores the old replica's edit proof", func() bool {
			restored, e := groupEditReadersIn(alice2.store.db, linkedRef)
			return e == nil && len(restored) == len(readers)
		})
		// Keep the original regression below on a legacy replica so its only
		// remote entitlement is Eve's independently signed selection.
		if _, err := alice2.store.db.Exec(`UPDATE inbox SET edit_readers=NULL WHERE id=?`, a2M1.ID); err != nil {
			t.Fatal(err)
		}
		bobPerson, _, _ := gw.bob.store.selfPerson(gw.bob.Address)
		carolPerson, _, _ := carol.store.selfPerson(carol.Address)
		packet, err = gw.alice.RemoveGroupMember(tctx(t), conv, bobPerson.roster.Person)
		if err != nil {
			t.Fatal(err)
		}
		packet, err = gw.alice.RemoveGroupMember(tctx(t), conv, carolPerson.roster.Person)
		if err != nil {
			t.Fatal(err)
		}
		eve := proofReader(t, gw, "eve-linked-granted")
		runAgent(t, eve)
		publishGroupFixtureCaps(t, eve, true)
		packet = groupJoinWithHistory(t, gw.alice, eve, packet, []protocol.GroupHistoryRef{origHistRef})
		groupGovernanceAwait(t, packet, alice2, eve)

		specsProven := []ReviseFileSpec{{Keep: intPtr(0)}, {New: &OutgoingFile{Path: pProven}}}
		if _, err := alice2.ReviseWithFiles(tctx(t), linkedRef, "linked edit with proven audience", &specsProven, int64Ptr(2)); err != nil {
			t.Fatalf("linked edit with fully proven audience failed: %v", err)
		}
		var aliceM1ID string
		eventually(t, "alice1 receives alice2 edit", func() bool {
			for _, am := range mustConvMsgs(t, gw.alice, conv) {
				if am.LID == m1.LID && am.Revision == 3 && len(am.Attachments) == 2 && am.Attachments[1].Name == "proven_linked.txt" {
					aliceM1ID = am.ID
					return true
				}
			}
			return false
		})
		if got, _ := openAllBytes(t, gw.alice, "out", aliceM1ID, 1); !bytes.Equal(got, dProven) {
			t.Fatal("alice1 proven_linked.txt mismatch")
		}
		if n := revOutboxCountFor(t, alice2, conv, m1.LID, eve.Address); n != 1 {
			t.Fatalf("granted eve expected 1 linked edit copy, got %d", n)
		}
	})

	t.Run("continuity_alias_same_admission_entitled_and_rejoin_fails_closed", func(t *testing.T) {
		w := newMEL736OneWorld(t)
		ctx, cancel := context.WithTimeout(context.Background(), 2*time.Minute)
		t.Cleanup(cancel)
		w.ctx = ctx

		oldDevice := mel736OneJoin(t, w, "lost")
		peer := w.admin
		if _, err := peer.CreatePerson(ctx, "Admin"); err != nil {
			t.Fatal(err)
		}
		stopOld := runAgent(t, oldDevice)
		runAgent(t, peer)
		waitNamedAgentCaps(t, oldDevice)
		waitNamedAgentCaps(t, peer)

		oldP, _, _ := oldDevice.store.selfPerson(oldDevice.Address)
		me, _, _ := peer.store.selfPerson(peer.Address)
		realm, _ := peer.RealmID()
		root := protocol.ConvRoot{
			V: protocol.GroupRootVersion, Kind: protocol.ConvKindGroup,
			Creator: protocol.ConvCreator{Person: me.roster.Person, Roster: me.roster.Hash(), Address: peer.Address, Fingerprint: peer.Self().Fingerprint()},
			Members: []protocol.ConvMember{
				{Person: oldP.roster.Person, Roster: oldP.roster.Hash()},
				{Person: me.roster.Person, Roster: me.roster.Hash()},
			},
			Nonce: protocol.NewID(), Created: time.Now().Unix(), Realm: realm, Title: "Continuity Edit", Admins: []string{me.roster.Person},
		}
		slices.SortFunc(root.Members, func(a, b protocol.ConvMember) int { return strings.Compare(a.Person, b.Person) })
		root.Sign(peer.id.Sign)
		state := protocol.GroupState{V: 1, Conv: root.ID(), Realm: realm, Title: root.Title}
		for _, m := range root.Members {
			by := peer
			if m.Person == oldP.roster.Person {
				by = oldDevice
			}
			ad, err := by.SignGroupAdmission(root, 0, "", nil)
			if err != nil {
				t.Fatal(err)
			}
			state.Members = append(state.Members, protocol.GroupMember{ConvMember: m, Admin: by == peer, Admission: ad})
		}
		packet, err := peer.SignGroupState(ctx, GroupContext{Root: root, State: state})
		if err != nil {
			t.Fatal(err)
		}
		commit, err := peer.BuildGroupCommit(ctx, packet)
		if err != nil {
			t.Fatal(err)
		}
		if _, err := peer.PublishGroup(ctx, commit, packet); err != nil {
			t.Fatal(err)
		}
		conv := root.ID()
		eventually(t, "oldDevice has group context", func() bool { _, e := oldDevice.GroupContext(conv); return e == nil })

		dir := t.TempDir()
		pOrig, _ := writeFile(t, dir, "c_orig.txt", 200)
		pCont, dCont := writeFile(t, dir, "c_cont.txt", 240)
		pRejoin, _ := writeFile(t, dir, "c_rejoin.txt", 260)

		// Send M1 while oldDevice holds original admission.
		m1, err := peer.SendConv(ctx, conv, ConvOutgoing{Body: "before continuity", Files: []OutgoingFile{{Path: pOrig}}})
		if err != nil {
			t.Fatal(err)
		}
		eventually(t, "oldDevice receives M1", func() bool {
			for _, m := range mustConvMsgs(t, oldDevice, conv) {
				if m.LID == m1.LID {
					return true
				}
			}
			return false
		})

		// Rotate oldDevice -> fresh via verified Google continuity alias (same group admission!).
		stopOld()
		if err := peer.ChangeGoogleAccess(ctx, protocol.GoogleAccessChange{Email: oldP.roster.Email, Remove: true}); err != nil {
			t.Fatal(err)
		}
		if err := peer.ChangeGoogleAccess(ctx, protocol.GoogleAccessChange{Email: oldP.roster.Email}); err != nil {
			t.Fatal(err)
		}
		fresh := mel736OneJoin(t, w, "fresh")
		runAgent(t, fresh)
		waitNamedAgentCaps(t, fresh)
		freshP, _, _ := fresh.Person()
		if _, err := peer.refreshPerson(ctx, freshP.Person, false); err != nil {
			t.Fatal(err)
		}
		if err := peer.syncContinuityGroups(ctx, conv); err != nil {
			t.Fatal(err)
		}
		eventually(t, "peer resolves continuity alias", func() bool {
			aliases, e := logicalPersons(peer.store.db)
			return e == nil && aliases[oldP.roster.Person] == freshP.Person
		})

		// Verify fresh (continuity alias keeping original admission!) IS entitled to file edit.
		ref, err := peer.RefOf(conv, m1.ID, "out")
		if err != nil {
			t.Fatal(err)
		}
		specs1 := []ReviseFileSpec{{Keep: intPtr(0)}, {New: &OutgoingFile{Path: pCont}}}
		if _, err := peer.ReviseWithFiles(ctx, ref, "after continuity", &specs1, int64Ptr(0)); err != nil {
			t.Fatalf("continuity-aliased member edit failed: %v", err)
		}
		if n := revOutboxCountFor(t, peer, conv, m1.LID, fresh.Address); n != 1 {
			t.Fatalf("continuity-aliased member with original admission expected 1 copy, got %d", n)
		}
		_ = dCont

		// Now remove old/fresh family and rejoin fresh WITHOUT history grant -> MUST fail closed!
		curPacket, err := peer.GroupContext(conv)
		if err != nil {
			t.Fatal(err)
		}
		curPacket, err = peer.RemoveGroupMember(ctx, conv, oldP.roster.Person)
		if err != nil {
			t.Fatal(err)
		}
		curPacket = groupJoinWithHistory(t, peer, fresh, curPacket, nil)
		groupGovernanceAwait(t, curPacket, peer, fresh)

		specs2 := []ReviseFileSpec{{Keep: intPtr(0)}, {New: &OutgoingFile{Path: pRejoin}}}
		if _, err := peer.ReviseWithFiles(ctx, ref, "after rejoin without grant", &specs2, int64Ptr(1)); err != nil {
			t.Fatalf("sole entitled peer edit after fresh rejoin failed: %v", err)
		}
		if n := revOutboxCountFor(t, peer, conv, m1.LID, fresh.Address); n != 1 {
			t.Fatalf("rejoined continuity member without grant received extra copy: count=%d want=1", n)
		}
	})
}
