package client

import (
	"errors"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/misunders2d/agentnet/internal/protocol"
)

// Owner decision A (2026-11-30): a group whose administrators are all gone
// gets a new one when a member asks and a relay admin approves. The person
// who lost every device and signed in again asks the same way and takes
// their own earlier slot.
func TestGroupAdminAppointedAfterAdminGone(t *testing.T) {
	w := newMEL736OneWorld(t)
	lost := mel736OneJoin(t, w, "lost")
	relay := w.admin // the relay admin, an ordinary member of this group
	if _, e := relay.CreatePerson(w.ctx, "Colleague"); e != nil {
		t.Fatal(e)
	}
	stopLost := runAgent(t, lost)
	runAgent(t, relay)
	waitNamedAgentCaps(t, lost)
	waitNamedAgentCaps(t, relay)
	old, _, _ := lost.store.selfPerson(lost.Address)
	colleague, _, _ := relay.store.selfPerson(relay.Address)
	realm, _ := lost.RealmID()
	root := protocol.ConvRoot{V: protocol.GroupRootVersion, Kind: protocol.ConvKindGroup, Creator: protocol.ConvCreator{Person: old.roster.Person, Roster: old.roster.Hash(), Address: lost.Address, Fingerprint: lost.Self().Fingerprint()}, Members: []protocol.ConvMember{{Person: old.roster.Person, Roster: old.roster.Hash()}, {Person: colleague.roster.Person, Roster: colleague.roster.Hash()}}, Nonce: protocol.NewID(), Created: time.Now().Unix(), Realm: realm, Title: "Sales", Admins: []string{old.roster.Person}}
	slices.SortFunc(root.Members, func(a, b protocol.ConvMember) int { return strings.Compare(a.Person, b.Person) })
	root.Sign(lost.id.Sign)
	state := protocol.GroupState{V: 1, Conv: root.ID(), Realm: realm, Title: root.Title}
	for _, m := range root.Members {
		by := relay
		if m.Person == old.roster.Person {
			by = lost
		}
		ad, e := by.SignGroupAdmission(root, 0, "", nil)
		if e != nil {
			t.Fatal(e)
		}
		state.Members = append(state.Members, protocol.GroupMember{ConvMember: m, Admin: by == lost, Admission: ad})
	}
	packet, e := lost.SignGroupState(w.ctx, GroupContext{Root: root, State: state})
	if e != nil {
		t.Fatal(e)
	}
	commit, e := lost.BuildGroupCommit(w.ctx, packet)
	if e != nil {
		t.Fatal(e)
	}
	if _, e = lost.PublishGroup(w.ctx, commit, packet); e != nil {
		t.Fatal(e)
	}
	conv := root.ID()
	eventually(t, "the colleague's group context", func() bool { _, e := relay.GroupContext(conv); return e == nil })

	// While the administrator has a working device, nobody is appointed.
	if _, e = relay.RequestGroupAdmin(w.ctx, conv); !errors.Is(e, ErrGroupHasAdmin) {
		t.Fatalf("asked over a working administrator: %v", e)
	}

	// The administrator loses every device.
	stopLost()
	if e = relay.ChangeGoogleAccess(w.ctx, protocol.GoogleAccessChange{Email: old.roster.Email, Remove: true}); e != nil {
		t.Fatal(e)
	}
	if _, e = relay.RenameGroup(w.ctx, conv, "Before"); e == nil {
		t.Fatal("a member who is not an administrator renamed the group")
	}
	ask, e := relay.RequestGroupAdmin(w.ctx, conv)
	if e != nil {
		t.Fatal(e)
	}
	list, e := relay.GroupAdminRequests(w.ctx)
	if e != nil || len(list) != 1 || list[0].Person != colleague.roster.Person || list[0].Seq != ask.Seq {
		t.Fatalf("relay admin's list: %+v %v", list, e)
	}
	if e = relay.DecideGroupAdminRequest(w.ctx, list[0], true); e != nil {
		t.Fatal(e)
	}
	eventually(t, "the appointment finished", func() bool {
		p, e := relay.GroupContext(conv)
		return e == nil && slices.Equal(p.State.Admins(), []string{colleague.roster.Person})
	})
	if _, e = relay.RenameGroup(w.ctx, conv, "Sales team"); e != nil {
		t.Fatalf("the appointed administrator cannot govern: %v", e)
	}

	// The person signs in again (same email) and asks for their earlier
	// slot: refused while the colleague administrates.
	if e = relay.ChangeGoogleAccess(w.ctx, protocol.GoogleAccessChange{Email: old.roster.Email}); e != nil {
		t.Fatal(e)
	}
	fresh := mel736OneJoin(t, w, "new")
	runAgent(t, fresh)
	waitNamedAgentCaps(t, fresh)
	next, _, _ := fresh.Person()
	if _, e = relay.refreshPerson(w.ctx, next.Person, false); e != nil {
		t.Fatal(e)
	}
	eventually(t, "the recovered person's group context", func() bool { p, e := fresh.GroupContext(conv); return e == nil && p.State.Title == "Sales team" })
	if _, e = fresh.RequestGroupAdmin(w.ctx, conv); e == nil {
		t.Fatal("a non-administrator slot was offered for appointment")
	}
}

// The recovered administrator takes their own earlier slot when nobody else
// administrates.
func TestGroupAdminRecoveredTakesOwnSlot(t *testing.T) {
	w := newMEL736OneWorld(t)
	lost := mel736OneJoin(t, w, "lost")
	relay := w.admin
	if _, e := relay.CreatePerson(w.ctx, "Colleague"); e != nil {
		t.Fatal(e)
	}
	stopLost := runAgent(t, lost)
	runAgent(t, relay)
	waitNamedAgentCaps(t, lost)
	waitNamedAgentCaps(t, relay)
	old, _, _ := lost.store.selfPerson(lost.Address)
	colleague, _, _ := relay.store.selfPerson(relay.Address)
	realm, _ := lost.RealmID()
	root := protocol.ConvRoot{V: protocol.GroupRootVersion, Kind: protocol.ConvKindGroup, Creator: protocol.ConvCreator{Person: old.roster.Person, Roster: old.roster.Hash(), Address: lost.Address, Fingerprint: lost.Self().Fingerprint()}, Members: []protocol.ConvMember{{Person: old.roster.Person, Roster: old.roster.Hash()}, {Person: colleague.roster.Person, Roster: colleague.roster.Hash()}}, Nonce: protocol.NewID(), Created: time.Now().Unix(), Realm: realm, Title: "Sales", Admins: []string{old.roster.Person}}
	slices.SortFunc(root.Members, func(a, b protocol.ConvMember) int { return strings.Compare(a.Person, b.Person) })
	root.Sign(lost.id.Sign)
	state := protocol.GroupState{V: 1, Conv: root.ID(), Realm: realm, Title: root.Title}
	for _, m := range root.Members {
		by := relay
		if m.Person == old.roster.Person {
			by = lost
		}
		ad, e := by.SignGroupAdmission(root, 0, "", nil)
		if e != nil {
			t.Fatal(e)
		}
		state.Members = append(state.Members, protocol.GroupMember{ConvMember: m, Admin: by == lost, Admission: ad})
	}
	packet, e := lost.SignGroupState(w.ctx, GroupContext{Root: root, State: state})
	if e != nil {
		t.Fatal(e)
	}
	commit, e := lost.BuildGroupCommit(w.ctx, packet)
	if e != nil {
		t.Fatal(e)
	}
	if _, e = lost.PublishGroup(w.ctx, commit, packet); e != nil {
		t.Fatal(e)
	}
	conv := root.ID()
	eventually(t, "the colleague's group context", func() bool { _, e := relay.GroupContext(conv); return e == nil })
	stopLost()
	if e = relay.ChangeGoogleAccess(w.ctx, protocol.GoogleAccessChange{Email: old.roster.Email, Remove: true}); e != nil {
		t.Fatal(e)
	}
	if e = relay.ChangeGoogleAccess(w.ctx, protocol.GoogleAccessChange{Email: old.roster.Email}); e != nil {
		t.Fatal(e)
	}
	fresh := mel736OneJoin(t, w, "new")
	runAgent(t, fresh)
	waitNamedAgentCaps(t, fresh)
	next, _, _ := fresh.Person()
	if _, e = relay.refreshPerson(w.ctx, next.Person, false); e != nil {
		t.Fatal(e)
	}
	eventually(t, "the recovered person's group context", func() bool { _, e := fresh.GroupContext(conv); return e == nil })
	if _, e = fresh.RenameGroup(w.ctx, conv, "Before"); e == nil {
		t.Fatal("the recovered person governed without an appointment")
	}
	ask, e := fresh.RequestGroupAdmin(w.ctx, conv)
	if e != nil {
		t.Fatal(e)
	}
	if ask.Replaces != old.roster.Person {
		t.Fatalf("the request does not continue the earlier slot: %+v", ask)
	}
	if e = fresh.DecideGroupAdminRequest(w.ctx, ask, true); e == nil {
		t.Fatal("a member who is not a relay admin approved their own request")
	}
	if _, e = fresh.GroupAdminRequests(w.ctx); e == nil {
		t.Fatal("a member who is not a relay admin read the requests")
	}
	list, e := relay.GroupAdminRequests(w.ctx)
	if e != nil || len(list) != 1 {
		t.Fatalf("relay admin's list: %+v %v", list, e)
	}
	if e = relay.DecideGroupAdminRequest(w.ctx, list[0], true); e != nil {
		t.Fatal(e)
	}
	eventually(t, "the recovered person administrates again", func() bool {
		p, e := relay.GroupContext(conv)
		if e != nil {
			return false
		}
		_, oldSlot := p.State.Member(old.roster.Person)
		return slices.Equal(p.State.Admins(), []string{next.Person}) && !oldSlot
	})
	if _, e = fresh.RenameGroup(w.ctx, conv, "Sales team"); e != nil {
		t.Fatalf("the recovered administrator cannot govern: %v", e)
	}
	eventually(t, "the colleague sees the new title", func() bool { p, e := relay.GroupContext(conv); return e == nil && p.State.Title == "Sales team" })
}
