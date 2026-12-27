package client

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/misunders2d/agentnet/internal/protocol"
)

// A deferred message whose proof is missing is checked again when its chat
// changes, not on every restart of the sweep: one laptop held 2,600 of them in
// ended group chats, and each wake spent 40 s to refuse them all again.
func TestHistoryCatchupGapWaitsForItsChat(t *testing.T) {
	w, phone, conv, ids := historyCatchupFixture(t, 2)
	a, fp := w.alice, phone.Self().Fingerprint()
	exec := func(q string, args ...any) {
		t.Helper()
		if _, err := a.store.db.Exec(q, args...); err != nil {
			t.Fatal(err)
		}
	}
	missing := protocol.NewID()
	exec(`UPDATE inbox SET sub='reaction',body='👍',ref_id=?,ref_fp=? WHERE id=?`, missing, w.bob.Self().Fingerprint(), ids[1])
	sweep := func() (copied bool) {
		t.Helper()
		if !a.restartDeferredHistory(time.Now()) {
			t.Fatal("unpaced restart refused")
		}
		for page := 0; ; page++ {
			more, err := a.pageByHand(tctx(t), phone.Self())
			if err != nil {
				t.Fatal(err)
			}
			if !more {
				break
			}
			if page > 10 {
				t.Fatal("unbounded catch-up")
			}
		}
		for _, item := range historyCopiedItems(t, a, phone) {
			copied = copied || item.ID == ids[1]
		}
		return copied
	}
	if sweep() {
		t.Fatal("a reaction to a message absent here was copied")
	}
	gap, known := a.convWork.historyGaps[fp]["in/"+ids[1]]
	if !known || gap.conv != conv {
		t.Fatalf("the gap was not kept: %+v", a.convWork.historyGaps)
	}
	// Another chat, an assistant's session or copying's own progress is no
	// evidence for it: the sweep passes over it without another check.
	exec(`INSERT INTO approvals(address,added_at) VALUES('someone/else',1)`)
	exec(`INSERT INTO group_known_heads(conv,bootstrap,seq,hash) VALUES(?,'b',1,'h')`, strings.Repeat("e", 64))
	if sweep() || a.convWork.historyGaps[fp]["in/"+ids[1]] != gap {
		t.Fatalf("an unchanged gap was checked again: %+v", a.convWork.historyGaps[fp])
	}
	// Its proof arrives in its chat.
	exec(`UPDATE inbox SET lid=? WHERE id=?`, missing, ids[0])
	if !sweep() {
		t.Fatal("the proof arrived, and the message still waits")
	}
	if len(a.convWork.historyGaps[fp]) != 0 {
		t.Fatalf("a closed gap was kept: %+v", a.convWork.historyGaps[fp])
	}
	// A person's record is evidence for every chat.
	mark, err := a.ViewMark()
	if err != nil {
		t.Fatal(err)
	}
	a.convWork.noteHistoryGap(fp, "in/x", &historyGap{conv: conv, mark: mark})
	if stands, err := a.historyGapStands(fp, "in/x"); err != nil || !stands {
		t.Fatalf("an unchanged gap does not stand: %v", err)
	}
	exec(`UPDATE persons SET label=label`)
	if stands, err := a.historyGapStands(fp, "in/x"); err != nil || stands {
		t.Fatalf("a gap stood through a person's change: %v", err)
	}
}

// A connecting device or a session's hook asks for a new sweep each time; one
// starts only when something a proof reads was stored, or after an hour.
func TestDeferredHistoryRestartNeedsEvidence(t *testing.T) {
	w := newWorld(t, "")
	a := w.alice
	exec := func(q string) {
		t.Helper()
		if _, err := a.store.db.Exec(q); err != nil {
			t.Fatal(err)
		}
	}
	now := time.Now()
	if !a.historyEvidence(now) || !a.historyEvidence(now) {
		t.Fatal("without a stream every restart happens, as before")
	}
	a.kickMu.Lock()
	a.kick = func() {}
	a.kickMu.Unlock()
	a.convWork.sweepRestarted = now
	exec(`INSERT INTO group_known_heads(conv,bootstrap,seq,hash) VALUES('some-chat','b',1,'h')`)
	if !a.historyEvidence(now) {
		t.Fatal("a changed chat is evidence")
	}
	exec(`INSERT INTO approvals(address,added_at) VALUES('someone/else',1)`)
	exec(`INSERT INTO history_deferred(recipient_fp,dir,id) VALUES('f','in','i')`)
	if a.historyEvidence(now.Add(59 * time.Minute)) {
		t.Fatal("copying's own progress restarted it")
	}
	if !a.historyEvidence(now.Add(time.Hour)) {
		t.Fatal("a failed copy would wait for ever")
	}
	exec(`INSERT INTO person_devices(address,person,fingerprint,added) VALUES('someone/new','p','f',1)`)
	if !a.historyEvidence(now) {
		t.Fatal("a changed person is evidence")
	}
	a.convWork.bits.Store(0)
	if err := a.receiveReceiptPage([]protocol.ReceiptEvent{{Seq: 1, ID: protocol.NewID(), State: protocol.StateExpired}}); err != nil {
		t.Fatal(err)
	}
	if a.convWork.bits.Load()&convRetry == 0 || !a.historyEvidence(now) || a.historyEvidence(now) {
		t.Fatal("an expired copy restarts it once, without waiting for another event")
	}
	// What a connecting device sets off asks first.
	restarted := func() bool {
		t.Helper()
		before := time.Now().Add(-2 * deferredSweepWait)
		a.convWork.mu.Lock()
		a.convWork.sweepRestarted, a.convWork.sweepPending = before, false
		a.convWork.mu.Unlock()
		a.convWork.due(convRetry)
		a.convSync(t.Context())
		a.convWork.mu.Lock()
		defer a.convWork.mu.Unlock()
		return a.convWork.sweepRestarted != before
	}
	restarted() // takes what the lines above stored
	if restarted() {
		t.Fatal("a connecting device alone restarted the sweep")
	}
	exec(`INSERT INTO group_known_heads(conv,bootstrap,seq,hash) VALUES('other-chat','b',1,'h')`)
	if !restarted() {
		t.Fatal("a connecting device after a changed chat did not restart it")
	}
}

// A copy whose carrier could not be prepared (a full disk) has no proof gap:
// the next sweep tries it again although nothing about its chat changed.
func TestHistoryCatchupUnpreparedCopyIsNoGap(t *testing.T) {
	w, _, packet, stops := groupTurnsFixture(t)
	a, conv := w.alice, packet.State.Conv
	sent, err := a.SendConv(tctx(t), conv, ConvOutgoing{Body: "for the phone", Topic: "new"})
	if err != nil {
		t.Fatal(err)
	}
	phone, await, _ := linkPhone(t, a, "unprepared-phone")
	link := pendingLink(t, a)
	stops[a]()
	staging := filepath.Join(a.home, "staging")
	if err = os.RemoveAll(staging); err == nil {
		err = os.WriteFile(staging, nil, 0o600) // no carrier can be staged
	}
	if err != nil {
		t.Fatal(err)
	}
	if err = a.DecideLink(tctx(t), link.ID, true); err != nil {
		t.Fatal(err)
	}
	if result := <-await; result.err != nil {
		t.Fatal(result.err)
	}
	copied := func() bool {
		t.Helper()
		a.restartDeferredHistory(time.Now())
		for page := 0; page < 10; page++ {
			more, err := a.pageByHand(tctx(t), phone.Self())
			if err != nil {
				t.Fatal(err)
			}
			if !more {
				break
			}
		}
		var n int
		if err := a.store.db.QueryRow(`SELECT count(*) FROM history_copies WHERE recipient_fp=? AND lid=?`, phone.Self().Fingerprint(), sent.LID).Scan(&n); err != nil {
			t.Fatal(err)
		}
		return n != 0
	}
	if copied() {
		t.Fatal("copied without its carrier")
	}
	if gaps := a.convWork.historyGaps[phone.Self().Fingerprint()]; len(gaps) != 0 || !a.convWork.resweepDue {
		t.Fatalf("a failed preparation was kept as a gap: %+v", gaps)
	}
	if err = os.Remove(staging); err != nil {
		t.Fatal(err)
	}
	if !copied() {
		t.Fatal("the next sweep passed over it")
	}
}
