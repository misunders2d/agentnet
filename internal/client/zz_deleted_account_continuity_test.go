package client

import (
	"testing"

	"github.com/misunders2d/agentnet/internal/protocol"
)

// A person who deleted their account and later signed in again with the
// same Google account is not gone: the chat with them, shown under the
// earlier DM's id, is not frozen as "Deleted account".
func TestDeletedAccountThatCameBackIsNotFrozen(t *testing.T) {
	w := newMEL736OneWorld(t)
	first := mel736OneJoin(t, w, "lost")
	peer := w.admin
	if _, e := peer.CreatePerson(w.ctx, "Colleague"); e != nil {
		t.Fatal(e)
	}
	runAgent(t, first)
	runAgent(t, peer)
	waitNamedAgentCaps(t, first)
	waitNamedAgentCaps(t, peer)
	old, _, _ := first.Person()
	conv, e := peer.CreateDM(w.ctx, first.Address)
	if e != nil {
		t.Fatal(e)
	}
	if _, e = first.DeleteAccount(w.ctx, old.Person); e != nil {
		t.Fatal(e)
	}
	if _, e = peer.askDirectory(w.ctx, first.Address); e != nil {
		t.Fatal(e)
	}
	if got := convInfo(t, peer, conv).Frozen; got != DeletedAccountFrozen {
		t.Fatalf("the deleted account's chat: %q", got)
	}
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
	rows, e := peer.MessagingConversations()
	if e != nil {
		t.Fatal(e)
	}
	for _, r := range rows {
		if r.Kind == protocol.ConvKindDM && r.Frozen != "" {
			t.Fatalf("the chat with the person who came back is frozen: %+v", r)
		}
	}
}
