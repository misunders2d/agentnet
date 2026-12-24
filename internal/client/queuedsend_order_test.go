package client

import (
	"sync/atomic"
	"testing"
	"time"

	"github.com/misunders2d/agentnet/internal/protocol"
)

// v0.11.28 review P1: plain text skips the files lock, so of two identical
// admissions of one id, the winner may store, send and remove its queue row
// before the loser's INSERT. The loser then finds no row and must recognize
// the identical sent message, never report an id conflict. The barrier lets
// the winner finish completely just before the loser's INSERT.
func TestScheduledTextRepeatAfterWinnerSent(t *testing.T) {
	w, _, p, stops := groupTurnsFixture(t)
	stops[w.alice]()
	a, conv := w.alice, p.State.Conv
	id := protocol.NewID()
	in := ScheduledSendInput{ID: id, Conv: conv, Body: "identical plain text"}
	var first atomic.Bool
	var winnerErr error
	scheduledInsertStep = func(got string) {
		if got != id || !first.CompareAndSwap(false, true) {
			return // the winner's own INSERT goes ahead
		}
		done := make(chan struct{})
		go func() {
			defer close(done)
			_, winnerErr = a.QueueSend(in, "", 0)
		}()
		<-done
		eventually(t, "the winner sent and removed its row", func() bool {
			_, found, _ := a.ScheduledSend(id)
			return !found && queuedLIDCopies(t, a, id) > 0
		})
	}
	t.Cleanup(func() { scheduledInsertStep = nil })
	res, err := a.QueueSend(in, "", 0)
	if winnerErr != nil {
		t.Fatalf("winner: %v", winnerErr)
	}
	if err != nil || res.Row.State != ScheduledSent {
		t.Fatalf("an identical repeat after the winner sent: %+v %v", res.Row, err)
	}
	queuedWorkerDone(t, a, conv)
	bodies, _ := outboxBodies(t, a, id)
	if len(bodies) != 1 || !bodies[in.Body] {
		t.Fatalf("sent as %v", bodies)
	}
	var rows int
	if err := a.store.db.QueryRow(`SELECT count(*) FROM scheduled_sends WHERE id=?`, id).Scan(&rows); err != nil || rows != 0 {
		t.Fatalf("a second record for one send: %d %v", rows, err)
	}
	// A different text under the same id is still a conflict.
	scheduledInsertStep = nil
	if _, err := a.QueueSend(ScheduledSendInput{ID: id, Conv: conv, Body: "other text"}, "", 0); err == nil {
		t.Fatal("a different text under a sent id was accepted")
	}
}

// v0.11.28 review P1: a queued reply is accepted strictly after its queued
// parent even when the clock was set back (the parent's acceptance time is
// later than now) or both land in one tick, and even when the reply's id
// sorts first: the drain (ORDER BY created_at,rowid) reaches the parent first,
// and both are sent, the parent before the reply.
func TestQueuedReplyAfterParentOnClockRollback(t *testing.T) {
	w, _, p, stops := groupTurnsFixture(t)
	stops[w.alice]()
	a, conv := w.alice, p.State.Conv
	// The reply's own clock reading equals its parent's (one tick), or is
	// an hour earlier (a clock set back): its stamp must still be strictly
	// greater, even though its id sorts first.
	for _, skew := range []struct {
		name string
		back int64 // how far the clock goes back between parent and reply
	}{{"same-tick", 0}, {"rollback", 3600e9}} {
		t.Run(skew.name, func(t *testing.T) {
			q := &a.queued
			q.Lock()
			q.closed = true // accepted while no worker runs: one drain fetches both
			q.Unlock()
			reopen := func() { q.Lock(); q.closed = false; q.Unlock() }
			fixed := time.Now().UnixNano()
			scheduledClock = func() int64 { return fixed }
			defer func() { scheduledClock = func() int64 { return time.Now().UnixNano() } }()
			parent, child := protocol.NewID(), protocol.NewID()
			for child >= parent {
				child = protocol.NewID() // the reply's id sorts first on a tie
			}
			if _, err := a.QueueSend(ScheduledSendInput{ID: parent, Conv: conv, Body: "parent " + skew.name}, "", 0); err != nil {
				reopen()
				t.Fatal(err)
			}
			fixed -= skew.back
			if _, err := a.QueueSend(ScheduledSendInput{ID: child, Conv: conv, Body: "reply " + skew.name, ReplyTo: parent, Quote: parent}, "", 0); err != nil {
				reopen()
				t.Fatal(err)
			}
			var pc, cc int64
			a.store.db.QueryRow(`SELECT created_at FROM scheduled_sends WHERE id=?`, parent).Scan(&pc)
			a.store.db.QueryRow(`SELECT created_at FROM scheduled_sends WHERE id=?`, child).Scan(&cc)
			if cc <= pc {
				reopen()
				t.Fatalf("reply accepted at %d, not after its parent at %d", cc, pc)
			}
			next, err := a.nextQueuedSends(conv)
			if err != nil || len(next) < 2 || next[0].ID != parent || next[1].ID != child {
				reopen()
				t.Fatalf("drain order %+v %v", next, err)
			}
			reopen()
			a.driveQueuedSends()
			eventually(t, "both sent", func() bool { return queuedLIDCopies(t, a, parent) > 0 && queuedLIDCopies(t, a, child) > 0 })
			queuedWorkerDone(t, a, conv)
			var pr, cr int64
			a.store.db.QueryRow(`SELECT min(rowid) FROM outbox WHERE lid=?`, parent).Scan(&pr)
			a.store.db.QueryRow(`SELECT min(rowid) FROM outbox WHERE lid=?`, child).Scan(&cr)
			if pr == 0 || pr >= cr {
				t.Fatalf("parent row %d, reply row %d", pr, cr)
			}
		})
	}
}

// Messages accepted within one clock tick (Windows ticks coarsely) leave and
// show in the order they were accepted, not in the order of their random ids.
func TestQueuedSendsKeepOrderWithinOneTick(t *testing.T) {
	w, _, _, _ := groupTurnsFixture(t)
	conv := newDM(t, w.alice, w.bob)
	q := &w.alice.queued
	q.Lock()
	q.closed = true // accepted while no worker runs
	q.Unlock()
	fixed := time.Now().UnixNano()
	scheduledClock = func() int64 { return fixed }
	defer func() { scheduledClock = func() int64 { return time.Now().UnixNano() } }()
	ids := make([]string, 8)
	for i := range ids {
		ids[i] = protocol.NewID()
		if _, err := w.alice.QueueSend(ScheduledSendInput{ID: ids[i], Conv: conv, Body: "tick"}, "", 0); err != nil {
			t.Fatal(err)
		}
	}
	next, err := w.alice.nextQueuedSends(conv)
	if err != nil || len(next) != len(ids) {
		t.Fatalf("%d queued %v", len(next), err)
	}
	for i := range ids {
		if next[i].ID != ids[i] {
			t.Fatalf("order changed at %d", i)
		}
	}
}
