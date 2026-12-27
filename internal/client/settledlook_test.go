package client

import (
	"slices"
	"testing"

	"github.com/misunders2d/agentnet/internal/envelope"
	"github.com/misunders2d/agentnet/internal/protocol"
)

// A look keeps to what was written since the last one, and misses none of it.
func TestMovedSinceNamesWhatWasWritten(t *testing.T) {
	a := newWorld(t, "").alice
	_, mark, err := a.movedSince(0)
	if err != nil {
		t.Fatal(err)
	}
	step := func(what, sql string, args ...any) movedKeys {
		t.Helper()
		if _, err := a.store.db.Exec(sql, args...); err != nil {
			t.Fatal(what, err)
		}
		m, next, err := a.movedSince(mark)
		if err != nil {
			t.Fatal(what, err)
		}
		mark = next
		if again, _, _ := a.movedSince(mark); again.any {
			t.Fatalf("%s is seen twice: %+v", what, again)
		}
		return m
	}
	const in = `INSERT INTO inbox(id, sender, ts, kind, body, received_at, conv, lid) VALUES(?, 'peer/host', 1, 'message', 'x', 1, ?, ?)`
	if m := step("a turn", in, "a", "c1", "La"); !m.any || m.all || m.threads || !slices.Equal(m.convs, []string{"c1"}) {
		t.Fatalf("a chat's turn: %+v", m)
	}
	if m := step("a thread's message", in, "b", nil, nil); !m.threads || m.all || len(m.convs) != 0 {
		t.Fatalf("a thread's message: %+v", m)
	}
	if m := step("a read mark", `INSERT INTO read_marks(owner, conv, fingerprint, lid) VALUES('p', 'c2', 'f', 'l')`); !slices.Equal(m.convs, []string{"c2"}) {
		t.Fatalf("a read mark: %+v", m)
	}
	if m := step("a copy between devices", `INSERT INTO outbox(id, recipient, body, envelope, state, created_at, sub) VALUES('o', 'me/host', '', '{}', 'queued', 1, 'read-sync')`); !m.copies || m.all || m.threads || len(m.convs) != 0 {
		t.Fatalf("a copy between devices: %+v", m)
	}
	if m := step("a changed key", `INSERT INTO peers(address, public, pinned_at) VALUES('peer/new', '{}', 1)`); !m.all {
		t.Fatalf("a changed key: %+v", m)
	}
	if m := step("a setting", `INSERT INTO config(k, v) VALUES('a-setting', '1')`); m.any {
		t.Fatalf("a setting these checks never read: %+v", m)
	}
}

// The list keeps a chat's deleted answer only until that chat moves.
func TestDeletedChatsFollowTheirOwnTurns(t *testing.T) {
	a := newWorld(t, "").alice
	exec := func(sql string, args ...any) {
		t.Helper()
		if _, err := a.store.db.Exec(sql, args...); err != nil {
			t.Fatal(err)
		}
	}
	const in = `INSERT INTO inbox(id, sender, ts, kind, body, received_at, claimed_fp, conv, lid) VALUES(?, 'peer/host', 1, 'message', 'x', 1, 'peer', ?, ?)`
	want := func(when string, c1, c2 bool) {
		t.Helper()
		for range 2 { // read, then kept
			gone := a.convsDeleted()
			if gone("c1") != c1 || gone("c2") != c2 {
				t.Fatalf("%s: deleted c1 %v c2 %v, want %v %v", when, gone("c1"), gone("c2"), c1, c2)
			}
		}
	}
	exec(in, "a", "c1", "La")
	exec(in, "b", "c2", "Lb")
	want("before", false, false)
	exec(`INSERT INTO conv_erased(conv, key, lid, deletion) VALUES('c1', 'peer', 'La', 'd')`)
	want("c1 deleted", true, false)
	exec(in, "c", "c1", "Lc")
	want("a later turn", false, false)
	exec(`INSERT INTO conv_erased(conv, key, lid, deletion) VALUES('c1', 'peer', 'Lc', 'd2')`)
	exec(`INSERT INTO conv_erased(conv, key, lid, deletion) VALUES('c2', 'peer', 'Lb', 'd2')`)
	want("both deleted", true, true)

	// A list begun before a write keeps none of its answers past it.
	exec(in, "d", "c2", "Ld")
	old := a.convsDeleted()
	exec(`INSERT INTO conv_erased(conv, key, lid, deletion) VALUES('c2', 'peer', 'Ld', 'd3')`)
	a.convsDeleted()
	old("c2")
	want("after an older list ended", true, true)
}

// With no mark, copy or device changed there is nothing to copy; each of them
// is a reason to look again, also after a restart.
func TestReadMarksAreLookedAtOnlyWhenSomethingChanged(t *testing.T) {
	w := newWorld(t, "")
	stop := runAgent(t, w.alice)
	runAgent(t, w.bob)
	persons(t, w.alice, w.bob)
	phone := linked(t, w.alice)
	stop()
	a := w.alice
	conv := newDM(t, a, w.bob)
	_, root := rootOf(t, a, conv)
	receive := func(body string) string {
		t.Helper()
		item := craft(t, w.bob, a, envelope.Inner{Kind: envelope.KindMessage, Conv: conv, Root: root, LID: protocol.NewID(), Body: body})
		if err := a.verifyAndStore(tctx(t), item); err != nil {
			t.Fatal(err)
		}
		return item.ID
	}
	settle := func() {
		t.Helper()
		for range 10 {
			if _, err := a.syncReadMarks(); err != nil {
				t.Fatal(err)
			}
			if m, _, _ := a.movedSince(a.readMarksLook.mark); a.readMarksLook.clean && !m.any {
				return
			}
		}
		t.Fatal("the read marks never settle")
	}
	carriers := func() (n int) {
		t.Helper()
		if err := a.store.db.QueryRow(`SELECT count(*) FROM outbox WHERE recipient=? AND sub=?`, phone.Address, envelope.SubReadSync).Scan(&n); err != nil {
			t.Fatal(err)
		}
		return n
	}
	one, two := receive("one"), receive("two")
	if err := a.MarkRead([]string{one}); err != nil {
		t.Fatal(err)
	}
	settle()
	had := carriers()
	if had == 0 {
		t.Fatal("the first mark was not copied")
	}
	if err := a.MarkRead([]string{two}); err != nil {
		t.Fatal(err)
	}
	settle()
	if got := carriers(); got <= had {
		t.Fatalf("a new mark was not copied: %d carriers, had %d", got, had)
	}
	had = carriers()
	// A copy the relay let expire is made again.
	if _, err := a.store.db.Exec(`UPDATE outbox SET state=? WHERE recipient=? AND sub=?`, "expired", phone.Address, envelope.SubReadSync); err != nil {
		t.Fatal(err)
	}
	settle()
	if got := carriers(); got <= had {
		t.Fatalf("an expired copy was not made again: %d carriers, had %d", got, had)
	}
}
