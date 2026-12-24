package client

import (
	"bytes"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/misunders2d/agentnet/internal/envelope"
	"github.com/misunders2d/agentnet/internal/protocol"
)

func spoolFileCount(t *testing.T, a *Agent) int {
	t.Helper()
	entries, err := os.ReadDir(filepath.Join(a.home, "spool"))
	if errors.Is(err, os.ErrNotExist) {
		return 0
	}
	if err != nil {
		t.Fatal(err)
	}
	n := 0
	for _, e := range entries {
		if !e.IsDir() {
			n++
		}
	}
	return n
}

func outboxRevisionCount(t *testing.T, a *Agent, ref ControlRef) int {
	t.Helper()
	var n int
	var err error
	if ref.Conv == "" {
		err = a.store.db.QueryRow(`SELECT count(*) FROM outbox WHERE conv IS NULL AND sub=? AND ref_id=? AND ref_fp=?`,
			envelope.SubRevision, ref.ID, ref.Fingerprint).Scan(&n)
	} else {
		err = a.store.db.QueryRow(`SELECT count(*) FROM outbox WHERE conv=? AND sub=? AND ref_id=? AND ref_fp=?`,
			ref.Conv, envelope.SubRevision, ref.ID, ref.Fingerprint).Scan(&n)
	}
	if err != nil {
		t.Fatal(err)
	}
	return n
}

func groupJoinWithHistory(t *testing.T, admin, person *Agent, packet GroupContext, history []protocol.GroupHistoryRef) GroupContext {
	t.Helper()
	self, _, _ := person.store.selfPerson(person.Address)
	admission, err := person.SignGroupAdmission(packet.Root, packet.State.Seq+1, packet.State.Hash(), history)
	if err != nil {
		t.Fatal(err)
	}
	next := packet
	next.Proof = nil
	next.State.Seq++
	next.State.Prev = packet.State.Hash()
	next.State.Members = append(slices.Clone(packet.State.Members), protocol.GroupMember{
		ConvMember: protocol.ConvMember{Person: self.roster.Person, Roster: self.roster.Hash()},
		Admission:  admission,
	})
	slices.SortFunc(next.State.Members, func(a, b protocol.GroupMember) int { return strings.Compare(a.Person, b.Person) })
	next, err = admin.SignGroupState(tctx(t), next)
	if err != nil {
		t.Fatal(err)
	}
	commit, err := admin.BuildGroupCommit(tctx(t), next)
	if err != nil {
		t.Fatal(err)
	}
	if _, err = admin.PublishGroup(tctx(t), commit, next); err != nil {
		t.Fatal(err)
	}
	return next
}

func hasLegacyMsg(a *Agent, _, id string) bool {
	var n int
	return a.store.db.QueryRow(`SELECT count(*) FROM inbox WHERE id=? AND conv IS NULL AND local=0`, id).Scan(&n) == nil && n > 0
}

func TestReviseFilesConcurrentMutationAfterStaging(t *testing.T) {
	t.Run("higher_revision_after_staging", func(t *testing.T) {
		w, conv, _ := dmFiles(t)
		alice2 := linked(t, w.alice)
		defer runAgent(t, alice2)()

		dir := t.TempDir()
		p1, _ := writeFile(t, dir, "orig.txt", 300)
		p2, data := writeFile(t, dir, "stale_new.txt", 400)
		orig, err := w.alice.SendConv(tctx(t), conv, ConvOutgoing{Body: "v0", Files: []OutgoingFile{{Path: p1}}})
		if err != nil {
			t.Fatal(err)
		}
		var bobOrig, a2Orig ConvMessage
		eventually(t, "bob and alice2 see orig", func() bool {
			var bf, af bool
			for _, m := range mustConvMsgs(t, w.bob, conv) {
				if m.LID == orig.LID && len(m.Attachments) == 1 {
					bobOrig, bf = m, true
				}
			}
			for _, m := range mustConvMsgs(t, alice2, conv) {
				if m.LID == orig.LID && len(m.Attachments) == 1 {
					a2Orig, af = m, true
				}
			}
			return bf && af
		})
		ref, err := w.alice.RefOf(conv, orig.ID, "out")
		if err != nil {
			t.Fatal(err)
		}
		a2Ref, err := alice2.RefOf(conv, a2Orig.ID, "out")
		if err != nil {
			t.Fatal(err)
		}

		beforeCount := outboxRevisionCount(t, w.alice, ref)
		hookCalled := false
		origHook := beforeRevisionCommit
		defer func() { beforeRevisionCommit = origHook }()
		beforeRevisionCommit = func() {
			if hookCalled {
				return
			}
			hookCalled = true
			// Concurrent revision arrives from alice2 AFTER staging & spooling.
			if _, e := alice2.Revise(tctx(t), a2Ref, "concurrent newer"); e != nil {
				t.Errorf("concurrent alice2 revise: %v", e)
				return
			}
			eventually(t, "alice receives alice2 concurrent revision", func() bool {
				return convMsgByID(t, w.alice, conv, orig.ID).Revision == 1
			})
		}

		specs := []ReviseFileSpec{{Keep: intPtr(0)}, {New: &OutgoingFile{Path: p2}}}
		_, err = w.alice.ReviseWithFiles(tctx(t), ref, "stale overwrite", &specs, int64Ptr(0))
		if !errors.Is(err, ErrStaleRevision) {
			t.Fatalf("expected ErrStaleRevision, got: %v", err)
		}
		if !hookCalled {
			t.Fatal("beforeRevisionCommit hook did not run")
		}
		if got := outboxRevisionCount(t, w.alice, ref); got != beforeCount {
			t.Fatalf("stale edit left phantom outbox rows: got %d want %d", got, beforeCount)
		}
		if sp := spoolFileCount(t, w.alice); sp != 0 {
			t.Fatalf("stale edit leaked %d spool files", sp)
		}
		assertNoRefusedRevisionFiles(t, w.alice, data)
		eventually(t, "bob keeps concurrent newer revision untouched", func() bool {
			bm := convMsgByID(t, w.bob, conv, bobOrig.ID)
			return bm.Revision == 1 && bm.Text == "concurrent newer" && len(bm.Attachments) == 1 && bm.Attachments[0].Name == "orig.txt"
		})
	})

	t.Run("stale_same_counter_winner_file_and_text_carry", func(t *testing.T) {
		w, conv, _ := dmFiles(t)
		dir := t.TempDir()
		p1, _ := writeFile(t, dir, "base.txt", 250)
		p2, _ := writeFile(t, dir, "added.txt", 350)
		orig, err := w.alice.SendConv(tctx(t), conv, ConvOutgoing{Body: "base", Files: []OutgoingFile{{Path: p1}}})
		if err != nil {
			t.Fatal(err)
		}
		eventually(t, "bob has base", func() bool {
			for _, m := range mustConvMsgs(t, w.bob, conv) {
				if m.LID == orig.LID && len(m.Attachments) == 1 {
					return true
				}
			}
			return false
		})
		aliceFP := w.alice.Self().Fingerprint()
		ref := ControlRef{Conv: conv, ID: orig.LID, Fingerprint: aliceFP}

		// Seed rev=1 with low LID as the observed winner (explicit files list).
		origSnap, err := w.alice.currentRevisionStateIn(w.alice.store.db, ref)
		if err != nil || len(origSnap.files) != 1 {
			t.Fatalf("orig snap: %+v %v", origSnap, err)
		}
		fLow := []envelope.RevisionFile{{Name: origSnap.files[0].Name, Size: origSnap.files[0].Size, SHA256: origSnap.files[0].SHA256}}
		bLow, _ := json.Marshal(envelope.Revision{Rev: 1, Text: "rev1 low", Files: &fLow})
		lowIn := envelope.Inner{
			V: envelope.Version3, ID: protocol.NewID(), From: w.alice.Address, To: w.alice.Address, TS: time.Now().Unix(),
			Kind: envelope.KindMessage, Sub: envelope.SubRevision, Body: string(bLow), Conv: conv,
			LID: "00000000000000000000000000000001", Ref: &envelope.Ref{ID: orig.LID, Fingerprint: aliceFP},
		}
		if _, err := w.alice.store.addConvInbox(lowIn, aliceFP, "", false, nil); err != nil {
			t.Fatal(err)
		}

		// Inject a SAME-COUNTER (rev=1) higher-LID winner right after staging.
		fHigh := []envelope.RevisionFile{{Name: "other.txt", Size: 99, SHA256: strings.Repeat("a", 64)}}
		bHigh, _ := json.Marshal(envelope.Revision{Rev: 1, Text: "rev1 high winner", Files: &fHigh})
		highIn := envelope.Inner{
			V: envelope.Version3, ID: protocol.NewID(), From: w.alice.Address, To: w.alice.Address, TS: time.Now().Unix(),
			Kind: envelope.KindMessage, Sub: envelope.SubRevision, Body: string(bHigh), Conv: conv,
			LID: "ffffffffffffffffffffffffffffffff", Ref: &envelope.Ref{ID: orig.LID, Fingerprint: aliceFP},
		}

		// 1) File edit bound to rev=1 (low LID) must fail when rev=1 (high LID) wins before commit.
		beforeCount := outboxRevisionCount(t, w.alice, ref)
		origHook := beforeRevisionCommit
		defer func() { beforeRevisionCommit = origHook }()
		beforeRevisionCommit = func() {
			beforeRevisionCommit = func() {}
			if _, e := w.alice.store.addConvInbox(highIn, aliceFP, "", false, nil); e != nil {
				t.Errorf("inject same-counter winner: %v", e)
			}
		}
		specs := []ReviseFileSpec{{Keep: intPtr(0)}, {New: &OutgoingFile{Path: p2}}}
		if _, err := w.alice.ReviseWithFiles(tctx(t), ref, "built on stale rev1", &specs, int64Ptr(1)); !errors.Is(err, ErrStaleRevision) {
			t.Fatalf("same-counter winner file edit: expected ErrStaleRevision, got %v", err)
		}
		if got := outboxRevisionCount(t, w.alice, ref); got != beforeCount {
			t.Fatalf("same-counter stale file edit left outbox rows: got %d want %d", got, beforeCount)
		}
		if sp := spoolFileCount(t, w.alice); sp != 0 {
			t.Fatalf("same-counter stale file edit leaked %d spool files", sp)
		}

		// 2) Text-only carry (files == nil) must also reject a same-counter winner swap before commit.
		fHigher := []envelope.RevisionFile{{Name: "even-higher.txt", Size: 55, SHA256: strings.Repeat("b", 64)}}
		bHigher, _ := json.Marshal(envelope.Revision{Rev: 1, Text: "rev1 higher winner", Files: &fHigher})
		higherIn := envelope.Inner{
			V: envelope.Version3, ID: protocol.NewID(), From: w.alice.Address, To: w.alice.Address, TS: time.Now().Unix(),
			Kind: envelope.KindMessage, Sub: envelope.SubRevision, Body: string(bHigher), Conv: conv,
			LID: "fffffffffffffffffffffffffffffffe", Ref: &envelope.Ref{ID: orig.LID, Fingerprint: aliceFP},
		}
		// Ensure higherIn loses? No, make it beat highIn by using rev=2 or higher LID.
		// Swap: make highIn have LID ...fffe? Use rev=1 with higher LID than highIn is impossible past ffff...;
		// test rev=1 tie-break on a fresh message for text-only carry!
		_ = higherIn
		orig2, err := w.alice.SendConv(tctx(t), conv, ConvOutgoing{Body: "carry base", Files: []OutgoingFile{{Path: p1}}})
		if err != nil {
			t.Fatal(err)
		}
		ref2 := ControlRef{Conv: conv, ID: orig2.LID, Fingerprint: aliceFP}
		low2 := envelope.Inner{
			V: envelope.Version3, ID: protocol.NewID(), From: w.alice.Address, To: w.alice.Address, TS: time.Now().Unix(),
			Kind: envelope.KindMessage, Sub: envelope.SubRevision, Body: string(bLow), Conv: conv,
			LID: "00000000000000000000000000000002", Ref: &envelope.Ref{ID: orig2.LID, Fingerprint: aliceFP},
		}
		if _, err := w.alice.store.addConvInbox(low2, aliceFP, "", false, nil); err != nil {
			t.Fatal(err)
		}
		high2 := envelope.Inner{
			V: envelope.Version3, ID: protocol.NewID(), From: w.alice.Address, To: w.alice.Address, TS: time.Now().Unix(),
			Kind: envelope.KindMessage, Sub: envelope.SubRevision, Body: string(bHigh), Conv: conv,
			LID: "fffffffffffffffffffffffffffffffe", Ref: &envelope.Ref{ID: orig2.LID, Fingerprint: aliceFP},
		}
		beforeCount2 := outboxRevisionCount(t, w.alice, ref2)
		beforeRevisionCommit = func() {
			beforeRevisionCommit = func() {}
			if _, e := w.alice.store.addConvInbox(high2, aliceFP, "", false, nil); e != nil {
				t.Errorf("inject same-counter carry winner: %v", e)
			}
		}
		if _, err := w.alice.Revise(tctx(t), ref2, "text-only carry on stale winner"); !errors.Is(err, ErrStaleRevision) {
			t.Fatalf("same-counter text-only carry: expected ErrStaleRevision, got %v", err)
		}
		if got := outboxRevisionCount(t, w.alice, ref2); got != beforeCount2 {
			t.Fatalf("stale text-only carry left outbox rows: got %d want %d", got, beforeCount2)
		}
	})

	t.Run("concurrent_deletion_after_staging_all_scopes", func(t *testing.T) {
		dir := t.TempDir()
		p1, _ := writeFile(t, dir, "del1.txt", 200)
		p2, _ := writeFile(t, dir, "del2.txt", 250)

		// 1. Device thread
		w := newWorld(t, "")
		runAgent(t, w.alice)
		runAgent(t, w.bob)
		devSent, err := w.alice.SendMessage(tctx(t), Outgoing{To: w.bob.Address, Body: "dev msg", Files: []string{p1}})
		if err != nil {
			t.Fatal(err)
		}
		eventually(t, "bob has dev msg", func() bool { return hasLegacyMsg(w.bob, w.alice.Address, devSent.ID) })
		devRef, err := w.alice.RefOf("", devSent.ID, "out")
		if err != nil {
			t.Fatal(err)
		}
		origHook := beforeRevisionCommit
		defer func() { beforeRevisionCommit = origHook }()
		beforeRevisionCommit = func() {
			beforeRevisionCommit = func() {}
			if _, e := w.alice.Retract(tctx(t), devRef, ""); e != nil {
				t.Errorf("retract dev msg: %v", e)
			}
		}
		specs := []ReviseFileSpec{{New: &OutgoingFile{Path: p2}}}
		if _, err := w.alice.ReviseWithFiles(tctx(t), devRef, "resurrect dev", &specs, int64Ptr(0)); err == nil || !strings.Contains(err.Error(), "deleted") {
			t.Fatalf("device concurrent deletion: got %v", err)
		}
		if outboxRevisionCount(t, w.alice, devRef) != 0 || spoolFileCount(t, w.alice) != 0 {
			t.Fatalf("device deleted edit left phantom row=%d or spool=%d", outboxRevisionCount(t, w.alice, devRef), spoolFileCount(t, w.alice))
		}
		eventually(t, "bob sees dev deleted", func() bool { return legacyView(t, w.bob, devSent.ID).Deleted })

		// 2. DM
		wdm, conv, _ := dmFiles(t)
		dmSent, err := wdm.alice.SendConv(tctx(t), conv, ConvOutgoing{Body: "dm msg", Files: []OutgoingFile{{Path: p1}}})
		if err != nil {
			t.Fatal(err)
		}
		var bobDM ConvMessage
		eventually(t, "bob has dm msg", func() bool {
			for _, m := range mustConvMsgs(t, wdm.bob, conv) {
				if m.LID == dmSent.LID {
					bobDM = m
					return true
				}
			}
			return false
		})
		dmRef, err := wdm.alice.RefOf(conv, dmSent.ID, "out")
		if err != nil {
			t.Fatal(err)
		}
		beforeRevisionCommit = func() {
			beforeRevisionCommit = func() {}
			if _, e := wdm.alice.Retract(tctx(t), dmRef, ""); e != nil {
				t.Errorf("retract dm msg: %v", e)
			}
		}
		if _, err := wdm.alice.ReviseWithFiles(tctx(t), dmRef, "resurrect dm", &specs, int64Ptr(0)); err == nil || !strings.Contains(err.Error(), "deleted") {
			t.Fatalf("dm concurrent deletion: got %v", err)
		}
		if outboxRevisionCount(t, wdm.alice, dmRef) != 0 || spoolFileCount(t, wdm.alice) != 0 {
			t.Fatalf("dm deleted edit left phantom row=%d or spool=%d", outboxRevisionCount(t, wdm.alice, dmRef), spoolFileCount(t, wdm.alice))
		}
		eventually(t, "bob sees dm deleted", func() bool { return convMsgByID(t, wdm.bob, conv, bobDM.ID).Deleted })

		// 3. Group
		gw, _, packet, _ := groupTurnsFixture(t)
		gConv := packet.State.Conv
		gSent, err := gw.alice.SendConv(tctx(t), gConv, ConvOutgoing{Body: "group msg", Files: []OutgoingFile{{Path: p1}}})
		if err != nil {
			t.Fatal(err)
		}
		var bobG ConvMessage
		eventually(t, "bob has group msg", func() bool {
			for _, m := range mustConvMsgs(t, gw.bob, gConv) {
				if m.LID == gSent.LID {
					bobG = m
					return true
				}
			}
			return false
		})
		gRef, err := gw.alice.RefOf(gConv, gSent.ID, "out")
		if err != nil {
			t.Fatal(err)
		}
		beforeRevisionCommit = func() {
			beforeRevisionCommit = func() {}
			if _, e := gw.alice.Retract(tctx(t), gRef, ""); e != nil {
				t.Errorf("retract group msg: %v", e)
			}
		}
		if _, err := gw.alice.ReviseWithFiles(tctx(t), gRef, "resurrect group", &specs, int64Ptr(0)); err == nil || !strings.Contains(err.Error(), "deleted") {
			t.Fatalf("group concurrent deletion: got %v", err)
		}
		if outboxRevisionCount(t, gw.alice, gRef) != 0 || spoolFileCount(t, gw.alice) != 0 {
			t.Fatalf("group deleted edit left phantom row=%d or spool=%d", outboxRevisionCount(t, gw.alice, gRef), spoolFileCount(t, gw.alice))
		}
		eventually(t, "bob sees group deleted", func() bool { return convMsgByID(t, gw.bob, gConv, bobG.ID).Deleted })
	})
}

func TestReviseFilesQueuedEditRaces(t *testing.T) {
	dir := t.TempDir()
	p1, _ := writeFile(t, dir, "q1.txt", 200)
	p2, _ := writeFile(t, dir, "q2.txt", 300)

	gw, _, packet, stops := groupTurnsFixture(t)
	gConv := packet.State.Conv
	stops[gw.alice]()
	gw.alice.queued.budget = 20 * time.Second
	free := stallPersonChains(t, gw, gw.alice)
	defer free()

	firstID := protocol.NewID()
	if _, err := gw.alice.QueueSend(ScheduledSendInput{
		ID: firstID, Conv: gConv, Body: "blocking first", Files: []OutgoingFile{{Path: p1}},
	}, "", 0); err != nil {
		t.Fatal(err)
	}
	eventually(t, "first queued send dispatching", func() bool {
		return queuedRow(t, gw.alice, firstID).State == ScheduledDispatching
	})

	queuedID := protocol.NewID()
	if _, err := gw.alice.QueueSend(ScheduledSendInput{
		ID: queuedID, Conv: gConv, Body: "initial queued", Files: []OutgoingFile{{Path: p1}},
	}, "", 0); err != nil {
		t.Fatal(err)
	}

	origHook := beforeQueuedEditCommit
	defer func() { beforeQueuedEditCommit = origHook }()
	beforeQueuedEditCommit = func() {
		beforeQueuedEditCommit = func() {}
		if _, ok, e := gw.alice.EditQueuedSend(gConv, queuedID, "concurrent text edit"); e != nil || !ok {
			t.Errorf("concurrent EditQueuedSend: ok=%v err=%v", ok, e)
		}
	}
	specs := []ReviseFileSpec{{New: &OutgoingFile{Path: p2}}}
	_, applied, err := gw.alice.EditQueuedSendFiles(gConv, queuedID, "stale file edit", &specs)
	if applied || !errors.Is(err, ErrStaleRevision) {
		t.Fatalf("concurrent queued edit race: applied=%v err=%v want ErrStaleRevision", applied, err)
	}
	if row := queuedRow(t, gw.alice, queuedID); row.Body != "concurrent text edit" || len(row.Files) != 1 || row.Files[0].Name != "q1.txt" {
		t.Fatalf("queued row was overwritten by stale file edit: %+v", row)
	}

	// The first send holds the real worker. Place just its next claim
	// (dispatchScheduledLocked) between staging and the guarded update.
	pending := queuedRow(t, gw.alice, queuedID)
	beforeQueuedEditCommit = func() {
		beforeQueuedEditCommit = func() {}
		result, e := gw.alice.store.db.Exec(`UPDATE scheduled_sends SET state='dispatching',rev=rev+1,updated_at=?
			WHERE id=? AND rev=? AND state='pending' AND immediate=1`, time.Now().UnixNano(), queuedID, pending.Rev)
		if e != nil {
			t.Fatal(e)
		}
		if n, e := result.RowsAffected(); e != nil || n != 1 {
			t.Fatalf("claim during edit: rows=%d err=%v", n, e)
		}
	}
	edited, applied, err := gw.alice.EditQueuedSendFiles(gConv, queuedID, "edited during claim", &specs)
	if err != nil || !applied || edited.State != ScheduledDispatching || edited.Rev != pending.Rev+2 ||
		edited.Body != "edited during claim" || len(edited.Files) != 1 || edited.Files[0].Name != "q2.txt" {
		t.Fatalf("claim lost queued edit: applied=%v err=%v row=%+v", applied, err, edited)
	}

	// If the queued row commits to outbox before the UPDATE runs, EditQueuedSendFiles
	// returns (applied=false, err=nil) so the caller falls back to ReviseWithFiles.
	beforeQueuedEditCommit = func() {
		beforeQueuedEditCommit = func() {}
		free()
		eventually(t, "queued row commits to outbox", func() bool {
			return queuedLIDCopies(t, gw.alice, queuedID) > 0
		})
	}
	_, applied, err = gw.alice.EditQueuedSendFiles(gConv, queuedID, "fallback after commit", &specs)
	if applied || err != nil {
		t.Fatalf("committed-meanwhile queued edit: applied=%v err=%v want (false, nil)", applied, err)
	}
}

func TestReviseFilesGroupEntitlementNewRejoinedAndGuest(t *testing.T) {
	dir := t.TempDir()
	pOrig, dOrig := writeFile(t, dir, "orig.txt", 250)
	pSecret, dSecret := writeFile(t, dir, "secret.pdf", 400)
	pGranted, dGranted := writeFile(t, dir, "granted.pdf", 450)

	gw, carol, packet, _ := groupTurnsFixture(t)
	gConv := packet.State.Conv

	// Send original message M1 at seq 0 (members: Alice, Bob, Carol).
	m1, err := gw.alice.SendConv(tctx(t), gConv, ConvOutgoing{Body: "founding msg", Files: []OutgoingFile{{Path: pOrig}}})
	if err != nil {
		t.Fatal(err)
	}
	var bobM1 ConvMessage
	eventually(t, "bob and carol receive M1", func() bool {
		var bf, cf bool
		for _, m := range mustConvMsgs(t, gw.bob, gConv) {
			if m.LID == m1.LID && len(m.Attachments) == 1 {
				bobM1, bf = m, true
			}
		}
		for _, m := range mustConvMsgs(t, carol, gConv) {
			if m.LID == m1.LID && len(m.Attachments) == 1 {
				cf = true
			}
		}
		return bf && cf
	})

	// 1. Add a NEW member (dave) WITHOUT history grant for M1.
	dave := proofReader(t, gw, "dave-new")
	runAgent(t, dave)
	publishGroupFixtureCaps(t, dave, true)
	packet = groupJoinWithHistory(t, gw.alice, dave, packet, nil)
	groupGovernanceAwait(t, packet, gw.bob, carol, dave)

	// 2. Remove carol and REJOIN carol WITHOUT history grant for M1.
	carolPerson, _, _ := carol.store.selfPerson(carol.Address)
	packet, err = gw.alice.RemoveGroupMember(tctx(t), gConv, carolPerson.roster.Person)
	if err != nil {
		t.Fatal(err)
	}
	groupGovernanceAwait(t, packet, gw.bob, dave)
	packet = groupJoinWithHistory(t, gw.alice, carol, packet, nil)
	groupGovernanceAwait(t, packet, gw.bob, carol, dave)

	// 3. Invite and accept a NEW human guest AFTER M1 was sent.
	newGuest := proofReader(t, gw, "new-guest")
	runAgent(t, newGuest)
	publishGroupFixtureCaps(t, newGuest, true)
	roomReader(t, newGuest)
	inv, err := gw.alice.InviteHuman(WithQueuedSend(tctx(t), ""), gConv, newGuest.Address, nil, "")
	if err != nil {
		t.Fatal(err)
	}
	eventually(t, "new guest invited", func() bool { p, e := newGuest.Participation(inv.PID); return e == nil && p.State == PartInvited })
	if _, err = newGuest.AcceptParticipation(tctx(t), inv.PID); err != nil {
		t.Fatal(err)
	}
	eventually(t, "new guest active", func() bool { p, e := gw.alice.Participation(inv.PID); return e == nil && p.HumanActive() })

	// Alice edits M1 with a new secret file.
	ref, err := gw.alice.RefOf(gConv, m1.ID, "out")
	if err != nil {
		t.Fatal(err)
	}
	specs := []ReviseFileSpec{{Keep: intPtr(0)}, {New: &OutgoingFile{Path: pSecret}}}
	if _, err := gw.alice.ReviseWithFiles(tctx(t), ref, "founding msg edited", &specs, int64Ptr(0)); err != nil {
		t.Fatalf("group file edit: %v", err)
	}

	// Original entitled member Bob DOES receive the edit and opens both files.
	eventually(t, "bob converges on M1 file edit", func() bool {
		bm := convMsgByID(t, gw.bob, gConv, bobM1.ID)
		return bm.Revision == 1 && len(bm.Attachments) == 2 && bm.Attachments[0].Name == "orig.txt" && bm.Attachments[1].Name == "secret.pdf"
	})
	if got, _ := openAllBytes(t, gw.bob, "in", bobM1.ID, 0); !bytes.Equal(got, dOrig) {
		t.Fatal("bob orig.txt bytes mismatch")
	}
	if got, _ := openAllBytes(t, gw.bob, "in", bobM1.ID, 1); !bytes.Equal(got, dSecret) {
		t.Fatal("bob secret.pdf bytes mismatch")
	}

	// New member Dave, rejoined member Carol (no grant), and new guest MUST get ZERO outbox copies!
	for _, unentitled := range []struct {
		name string
		addr string
	}{{"new member dave", dave.Address}, {"rejoined member carol", carol.Address}, {"new guest", newGuest.Address}} {
		var leaked int
		if err := gw.alice.store.db.QueryRow(`SELECT count(*) FROM outbox WHERE conv=? AND sub=? AND ref_id=? AND recipient=?`,
			gConv, envelope.SubRevision, m1.LID, unentitled.addr).Scan(&leaked); err != nil || leaked != 0 {
			t.Fatalf("%s received %d file-revision copies without original entitlement (err=%v)", unentitled.name, leaked, err)
		}
	}

	// 4. Add member Eve WITH explicit signed AllowsHistory grant for M1 -> Eve IS entitled!
	sources, err := gw.alice.groupHistorySources(gw.alice.store.db, gConv, m1.LID, gw.alice.Self().Fingerprint(), 0, 2, true)
	if err != nil || len(sources) == 0 {
		t.Fatalf("groupHistorySources for M1: len=%d err=%v", len(sources), err)
	}
	origRef := historyRef(gConv, sources[0].item)
	eve := proofReader(t, gw, "eve-granted")
	runAgent(t, eve)
	publishGroupFixtureCaps(t, eve, true)
	packet = groupJoinWithHistory(t, gw.alice, eve, packet, []protocol.GroupHistoryRef{origRef})
	groupGovernanceAwait(t, packet, gw.bob, carol, dave, eve)

	specs2 := []ReviseFileSpec{{Keep: intPtr(0)}, {New: &OutgoingFile{Path: pGranted}}}
	if _, err := gw.alice.ReviseWithFiles(tctx(t), ref, "founding msg with granted file", &specs2, int64Ptr(1)); err != nil {
		t.Fatalf("group file edit with granted member: %v", err)
	}
	var eveCopies int
	if err := gw.alice.store.db.QueryRow(`SELECT count(*) FROM outbox WHERE conv=? AND sub=? AND ref_id=? AND recipient=?`,
		gConv, envelope.SubRevision, m1.LID, eve.Address).Scan(&eveCopies); err != nil || eveCopies != 1 {
		t.Fatalf("explicitly granted member eve expected 1 revision copy, got %d (err=%v)", eveCopies, err)
	}
	for _, unentitled := range []string{dave.Address, carol.Address, newGuest.Address} {
		var leaked int
		if err := gw.alice.store.db.QueryRow(`SELECT count(*) FROM outbox WHERE conv=? AND sub=? AND ref_id=? AND recipient=?`,
			gConv, envelope.SubRevision, m1.LID, unentitled).Scan(&leaked); err != nil || leaked != 0 {
			t.Fatalf("unentitled %s received %d copies after rev 2 (err=%v)", unentitled, leaked, err)
		}
	}
	_ = dGranted
}

func TestReviseFilesRevokedRecipientAndTargetedExternalHost(t *testing.T) {
	t.Run("revoked_recipient_after_staging_refused", func(t *testing.T) {
		w := newWorld(t, "")
		runAgent(t, w.alice)
		runAgent(t, w.bob)

		dir := t.TempDir()
		p1, _ := writeFile(t, dir, "before_revoke.txt", 200)
		p2, data := writeFile(t, dir, "after_revoke.txt", 300)
		sent, err := w.alice.SendMessage(tctx(t), Outgoing{To: w.bob.Address, Body: "hello", Files: []string{p1}})
		if err != nil {
			t.Fatal(err)
		}
		eventually(t, "bob receives sent", func() bool { return hasLegacyMsg(w.bob, w.alice.Address, sent.ID) })
		ref, err := w.alice.RefOf("", sent.ID, "out")
		if err != nil {
			t.Fatal(err)
		}

		origHook := beforeRevisionCommit
		defer func() { beforeRevisionCommit = origHook }()
		beforeRevisionCommit = func() {
			beforeRevisionCommit = func() {}
			if e := w.alice.Revoke(tctx(t), w.bob.Address); e != nil {
				t.Errorf("revoke bob: %v", e)
				return
			}
			entry, e := w.alice.directory(tctx(t), w.bob.Address)
			if e != nil || !entry.Revoked {
				t.Errorf("directory after revoke: revoked=%v err=%v", entry.Revoked, e)
				return
			}
			if e := w.alice.store.endRecipient(w.bob.Address, entry.Public.Fingerprint(), true); e != nil {
				t.Errorf("endRecipient: %v", e)
			}
		}
		specs := []ReviseFileSpec{{New: &OutgoingFile{Path: p2}}}
		if _, err := w.alice.ReviseWithFiles(tctx(t), ref, "to revoked", &specs, int64Ptr(0)); err == nil {
			t.Fatal("expected refusal when recipient was revoked after staging")
		}
		if outboxRevisionCount(t, w.alice, ref) != 0 || spoolFileCount(t, w.alice) != 0 {
			t.Fatalf("revoked edit left phantom row=%d or spool=%d", outboxRevisionCount(t, w.alice, ref), spoolFileCount(t, w.alice))
		}
		assertNoRefusedRevisionFiles(t, w.alice, data)
	})

	t.Run("authorized_targeted_external_host_dm_and_dismissed_excluded", func(t *testing.T) {
		stub := installAgentStub(t)
		w, conv, _ := dmFiles(t)
		host := proofReader(t, w, "ext-host")
		runAgent(t, host)
		publishGroupFixtureCaps(t, host, true)

		record, err := host.CreateLocalAgent("External Helper", Responder{Harness: "agentstub", Dir: stub.dir})
		if err != nil {
			t.Fatal(err)
		}
		if err := host.PublishAgentCatalog(tctx(t)); err != nil {
			t.Fatal(err)
		}
		inv, err := w.alice.InviteNamedAgent(tctx(t), conv, host.Address, record.ID, nil, nil, "external helper")
		if err != nil {
			t.Fatal(err)
		}
		eventually(t, "host sees invite", func() bool { return pollState(t, host, inv.PID).State == PartInvited })
		allowAsker(t, host, w.alice, false)
		if _, err := host.AcceptParticipation(tctx(t), inv.PID); err != nil {
			t.Fatal(err)
		}
		eventually(t, "alice sees external host active", func() bool { return stateAt(t, w.alice, inv.PID).Claimable() })

		dir := t.TempDir()
		pSpec, dSpec := writeFile(t, dir, "spec.txt", 300)
		pExtra, dExtra := writeFile(t, dir, "extra.txt", 350)
		pAfter, _ := writeFile(t, dir, "after_dismiss.txt", 250)

		req, err := w.alice.AskAgent(tctx(t), inv.PID, envelope.KindQuestion, "inspect spec", OutgoingFile{Path: pSpec})
		if err != nil {
			t.Fatalf("AskAgent: %v", err)
		}
		eventually(t, "external host answers original", func() bool {
			return stub.runs() == 1
		})

		ref, err := w.alice.RefOf(conv, req.ID, "out")
		if err != nil {
			t.Fatal(err)
		}
		// File-only edit (same text, keep spec + add extra): targeted external host MUST receive it,
		// must NOT rerun or alter admitted original execution files!
		specs := []ReviseFileSpec{{Keep: intPtr(0)}, {New: &OutgoingFile{Path: pExtra}}}
		if _, err := w.alice.ReviseWithFiles(tctx(t), ref, "inspect spec", &specs, int64Ptr(0)); err != nil {
			t.Fatalf("ReviseWithFiles on targeted external request: %v", err)
		}
		var hostReqID string
		eventually(t, "external targeted host receives file edit", func() bool {
			for _, m := range mustConvMsgs(t, host, conv) {
				if m.LID == req.LID && m.Edited && m.Revision == 1 && len(m.Attachments) == 2 && m.Attachments[1].Name == "extra.txt" {
					hostReqID = m.ID
					return true
				}
			}
			return false
		})
		if got, _ := openAllBytes(t, host, "in", hostReqID, 1); !bytes.Equal(got, dExtra) {
			t.Fatal("external host extra.txt bytes mismatch")
		}
		time.Sleep(200 * time.Millisecond)
		if stub.runs() != 1 {
			t.Fatalf("file-only edit reran external host agent: runs=%d", stub.runs())
		}
		// Admitted requestFiles on host still stages exact original spec.txt only!
		rd := &runDir{path: filepath.Join(t.TempDir(), hostReqID)}
		prompt := host.requestFiles(tctx(t), job{ID: hostReqID, run: rd})
		if !strings.Contains(prompt, `"spec.txt"`) || strings.Contains(prompt, "extra.txt") {
			t.Fatalf("admitted external requestFiles changed: %s", prompt)
		}
		entries, err := os.ReadDir(filepath.Join(rd.path, "in"))
		if err != nil || len(entries) != 1 {
			t.Fatalf("staged admitted files: %v %v", entries, err)
		}
		if got, err := os.ReadFile(filepath.Join(rd.path, "in", entries[0].Name())); err != nil || !bytes.Equal(got, dSpec) {
			t.Fatalf("admitted spec.txt bytes altered: err=%v", err)
		}

		// Dismiss external host -> subsequent file edit MUST NOT send bytes to dismissed host.
		if _, err := w.alice.DismissParticipation(tctx(t), inv.PID); err != nil {
			t.Fatal(err)
		}
		eventually(t, "external host dismissed", func() bool { return pollState(t, host, inv.PID).State == PartDismissed })
		specs2 := []ReviseFileSpec{{New: &OutgoingFile{Path: pAfter}}}
		if _, err := w.alice.ReviseWithFiles(tctx(t), ref, "inspect spec", &specs2, int64Ptr(1)); err != nil {
			t.Fatalf("ReviseWithFiles after dismissal: %v", err)
		}
		var hostRevCount int
		if err := w.alice.store.db.QueryRow(`SELECT count(*) FROM outbox WHERE conv=? AND sub=? AND ref_id=? AND recipient=?`,
			conv, envelope.SubRevision, req.LID, host.Address).Scan(&hostRevCount); err != nil || hostRevCount != 1 {
			t.Fatalf("dismissed external host received post-dismissal edit: count=%d want=1 err=%v", hostRevCount, err)
		}
	})

	t.Run("authorized_targeted_external_host_group_and_dismissed_excluded", func(t *testing.T) {
		stub := installAgentStub(t)
		gw, _, packet, _ := groupTurnsFixture(t)
		gConv := packet.State.Conv

		visitor := proofReader(t, gw, "grp-visitor")
		runAgent(t, visitor)
		publishGroupFixtureCaps(t, visitor, true)
		if err := visitor.Approve(gw.alice.Address); err != nil {
			t.Fatal(err)
		}
		record, err := visitor.CreateLocalAgent("Group Visitor", Responder{Harness: "agentstub", Dir: stub.dir})
		if err != nil {
			t.Fatal(err)
		}
		if err := visitor.PublishAgentCatalog(tctx(t)); err != nil {
			t.Fatal(err)
		}
		inv, err := gw.alice.InviteNamedAgent(tctx(t), gConv, visitor.Address, record.ID, nil, nil, "group visitor")
		if err != nil {
			t.Fatal(err)
		}
		eventually(t, "visitor sees invite", func() bool { return pollState(t, visitor, inv.PID).State == PartInvited })
		if _, err := visitor.AcceptParticipation(tctx(t), inv.PID); err != nil {
			t.Fatal(err)
		}
		eventually(t, "alice sees group visitor active", func() bool { return stateAt(t, gw.alice, inv.PID).Claimable() })

		dir := t.TempDir()
		pSpec, _ := writeFile(t, dir, "gspec.txt", 250)
		pExtra, dExtra := writeFile(t, dir, "gextra.txt", 320)
		pAfter, _ := writeFile(t, dir, "gafter.txt", 210)

		req, err := gw.alice.AskAgent(tctx(t), inv.PID, envelope.KindQuestion, "group inspect", OutgoingFile{Path: pSpec})
		if err != nil {
			t.Fatalf("group AskAgent: %v", err)
		}
		eventually(t, "group visitor answers original", func() bool { return stub.runs() == 1 })

		ref, err := gw.alice.RefOf(gConv, req.ID, "out")
		if err != nil {
			t.Fatal(err)
		}
		specs := []ReviseFileSpec{{Keep: intPtr(0)}, {New: &OutgoingFile{Path: pExtra}}}
		if _, err := gw.alice.ReviseWithFiles(tctx(t), ref, "group inspect", &specs, int64Ptr(0)); err != nil {
			t.Fatalf("group ReviseWithFiles on targeted visitor: %v", err)
		}
		var visReqID string
		eventually(t, "group visitor receives file edit", func() bool {
			for _, m := range mustConvMsgs(t, visitor, gConv) {
				if m.LID == req.LID && m.Edited && m.Revision == 1 && len(m.Attachments) == 2 && m.Attachments[1].Name == "gextra.txt" {
					visReqID = m.ID
					return true
				}
			}
			return false
		})
		if got, _ := openAllBytes(t, visitor, "in", visReqID, 1); !bytes.Equal(got, dExtra) {
			t.Fatal("group visitor gextra.txt bytes mismatch")
		}
		time.Sleep(200 * time.Millisecond)
		if stub.runs() != 1 {
			t.Fatalf("group file-only edit reran visitor: runs=%d", stub.runs())
		}

		if _, err := gw.alice.DismissParticipation(tctx(t), inv.PID); err != nil {
			t.Fatal(err)
		}
		eventually(t, "group visitor dismissed", func() bool { return pollState(t, visitor, inv.PID).State == PartDismissed })
		specs2 := []ReviseFileSpec{{New: &OutgoingFile{Path: pAfter}}}
		if _, err := gw.alice.ReviseWithFiles(tctx(t), ref, "group inspect", &specs2, int64Ptr(1)); err != nil {
			t.Fatalf("group ReviseWithFiles after dismissal: %v", err)
		}
		var visRevCount int
		if err := gw.alice.store.db.QueryRow(`SELECT count(*) FROM outbox WHERE conv=? AND sub=? AND ref_id=? AND recipient=?`,
			gConv, envelope.SubRevision, req.LID, visitor.Address).Scan(&visRevCount); err != nil || visRevCount != 1 {
			t.Fatalf("dismissed group visitor received post-dismissal edit: count=%d want=1 err=%v", visRevCount, err)
		}
	})
}
