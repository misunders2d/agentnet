package client

import (
	"errors"
	"testing"

	"github.com/misunders2d/agentnet/internal/protocol"
)

// Owner decision D (2026-11-30): a recovered person's chat with no message
// in any of its DMs leaves the list on Delete, as an empty DM does; it was
// refused as "nothing here to delete". A message in any of its DMs lists it
// again.
func TestDeleteEmptyRecoveredPersonChat(t *testing.T) {
	w := newMEL736OneWorld(t)
	first := mel736OneJoin(t, w, "lost")
	peer := w.admin
	if _, e := peer.CreatePerson(w.ctx, "Colleague"); e != nil {
		t.Fatal(e)
	}
	stopOld := runAgent(t, first)
	runAgent(t, peer)
	waitNamedAgentCaps(t, first)
	waitNamedAgentCaps(t, peer)
	old, _, _ := first.Person()
	conv, e := peer.CreateDM(w.ctx, first.Address)
	if e != nil {
		t.Fatal(e)
	}
	stopOld()
	if e = peer.ChangeGoogleAccess(w.ctx, protocol.GoogleAccessChange{Email: old.Email, Remove: true}); e != nil {
		t.Fatal(e)
	}
	if e = peer.ChangeGoogleAccess(w.ctx, protocol.GoogleAccessChange{Email: old.Email}); e != nil {
		t.Fatal(e)
	}
	fresh := mel736OneJoin(t, w, "new")
	runAgent(t, fresh)
	waitNamedAgentCaps(t, fresh)
	next, _, _ := fresh.Person()
	if _, e = peer.refreshPerson(w.ctx, next.Person, false); e != nil {
		t.Fatal(e)
	}
	current, e := peer.CreateDM(w.ctx, fresh.Address)
	if e != nil || current == conv {
		t.Fatal("current DM", current, conv, e)
	}
	family, e := peer.continuityDMs(conv)
	if e != nil || len(family) != 2 {
		t.Fatalf("the chat's DMs: %d %v", len(family), e)
	}
	view := family[0].ID // the list shows the chat under its first DM
	row := func() (ConversationInfo, bool) {
		rows, e := peer.MessagingConversations()
		if e != nil {
			t.Fatal(e)
		}
		for _, r := range rows {
			if r.ID == view {
				return r, true
			}
		}
		return ConversationInfo{}, false
	}
	if r, ok := row(); !ok || r.Deleted {
		t.Fatalf("the empty chat is not listed once: %+v %v", r, ok)
	}

	if _, e := peer.DeleteConversation(w.ctx, view); e != nil {
		t.Fatalf("delete: %v", e)
	}
	for _, id := range []string{conv, current} {
		if n := count(t, peer, "conv_erased WHERE conv = '"+id+"'"); n != 1 {
			t.Fatalf("%s: %d deletion markers", id, n)
		}
	}
	if r, ok := row(); !ok || !r.Deleted {
		t.Fatalf("the deleted chat is still listed: %+v %v", r, ok)
	}
	if _, e := peer.DeleteConversation(w.ctx, view); !errors.Is(e, ErrNothingToDelete) {
		t.Fatalf("a second deletion: %v", e)
	}

	if _, e = peer.SendConv(w.ctx, current, ConvOutgoing{Body: "hello again"}); e != nil {
		t.Fatal(e)
	}
	if r, ok := row(); !ok || r.Deleted {
		t.Fatalf("a new message does not list the chat again: %+v %v", r, ok)
	}
}
