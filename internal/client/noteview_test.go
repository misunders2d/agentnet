package client

import (
	"slices"
	"testing"

	"github.com/misunders2d/agentnet/internal/protocol"
)

// notedIn runs step and checks that the change it told views is scoped: none
// of it unscoped, conv's own view moved, and another chat's did not.
func notedIn(t *testing.T, a *Agent, conv string, step func()) {
	t.Helper()
	marks := func() (own, other int64) {
		t.Helper()
		_, own, err := a.ChatViewMark(conv)
		if err != nil {
			t.Fatal(err)
		}
		if _, other, err = a.ChatViewMark("another chat"); err != nil {
			t.Fatal(err)
		}
		return own, other
	}
	from, err := a.ViewMark()
	if err != nil {
		t.Fatal(err)
	}
	before, _ := a.ViewChanges()
	own, other := marks()
	step()
	after, _ := a.ViewChanges()
	if after.Content == before.Content || after.Unscoped != before.Unscoped {
		t.Fatalf("change %+v -> %+v, want content moved and nothing unscoped", before, after)
	}
	keys, _, ok := a.ViewScope(from, 64)
	if !ok || !slices.Contains(keys, "c:"+conv) || slices.Contains(keys, "*") {
		t.Fatalf("scope %v (%v), want the chat's own key and not every chat", keys, ok)
	}
	if o, x := marks(); o == own || x != other {
		t.Fatalf("own mark %d -> %d, another chat's %d -> %d", own, o, other, x)
	}
}

func TestBackgroundSendNotesItsChatOnly(t *testing.T) {
	w, conv := queuedDMWorld(t)
	p := pausePosts(w.alice)
	t.Cleanup(func() { close(p.release) })
	notedIn(t, w.alice, conv, func() { queuedTurn(t, w.alice, conv, "one chat's") })
}

func TestArchiveStepsNoteScopedChanges(t *testing.T) {
	_, a, phone, conv := archiveFixture(t, 60)
	a.stopBackgroundPosts()
	a.stopArchivePosts()
	part := func() string {
		t.Helper()
		if _, err := a.pageByHand(tctx(t), phone.Self()); err != nil {
			t.Fatal(err)
		}
		before, _ := a.ViewChanges()
		if _, err := a.archiveStep(tctx(t)); err != nil {
			t.Fatal(err)
		}
		if after, _ := a.ViewChanges(); after.Content == before.Content || after.Unscoped != before.Unscoped {
			t.Fatalf("export change %+v -> %+v, want content moved and nothing unscoped", before, after)
		}
		if err := a.FlushOutbox(tctx(t)); err != nil {
			t.Fatal(err)
		}
		env := archiveDescriptor(t, a)
		if err := phone.storeReceived(tctx(t), env); err != nil {
			t.Fatal(err)
		}
		return env.ID
	}
	load := func() {
		t.Helper()
		if _, err := phone.archiveImportStep(tctx(t)); err != nil {
			t.Fatal(err)
		}
	}
	id := part()
	load() // the first part also brings the other person, whom every view shows
	if err := phone.flushReceipts(tctx(t)); err != nil {
		t.Fatal(err)
	}
	if err := a.store.applyReceipt(protocol.ReceiptEvent{ID: id, State: protocol.StateDelivered, Seq: 1}); err != nil {
		t.Fatal(err)
	}
	if next := part(); next == id {
		t.Fatal("no second part")
	}
	notedIn(t, phone, conv, load)
}

// ViewKeysScoped keeps yes and asks again after no: a store another process
// upgrades turns scoped.
func TestViewCoverScopedKeepsYes(t *testing.T) {
	s, err := openStore(t.TempDir() + "/agent.db")
	if err != nil {
		t.Fatal(err)
	}
	defer s.db.Close()
	a := &Agent{store: s}
	var trigger string
	if err := s.db.DB.QueryRow(`SELECT sql FROM sqlite_master WHERE name='view_cover_alerts_in'`).Scan(&trigger); err != nil {
		t.Fatal(err)
	}
	if _, err := s.db.Exec(`DROP TRIGGER view_cover_alerts_in`); err != nil {
		t.Fatal(err)
	}
	if a.ViewKeysScoped() {
		t.Fatal("scoped without a cover trigger")
	}
	if _, err := s.db.Exec(trigger); err != nil {
		t.Fatal(err)
	}
	if !a.ViewKeysScoped() {
		t.Fatal("not scoped once every cover trigger is there")
	}
	asked := false
	trace := func(string) { asked = true }
	s.db.trace.Store(&trace)
	if !a.ViewKeysScoped() || asked {
		t.Fatal("asked the store again after yes")
	}
}
