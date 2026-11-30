package ui

import (
	"slices"
	"strings"
	"testing"

	"github.com/misunders2d/agentnet/internal/identity"
	"github.com/misunders2d/agentnet/internal/protocol"
)

// Owner decision A (2026-11-30): a relay admin's appointment makes one
// member the only admin of a group whose admins are gone. Go and the
// browser accept the same appointed transition, byte for byte, and refuse
// the same changes it does not allow.
func TestBrowserGroupAppointmentMatchesGo(t *testing.T) {
	w := startGroupWireNode(t)
	w.ok(map[string]any{"op": "setup", "address": "browser/desk"})
	person := func(c byte, address string) (*identity.Identity, identity.Public, protocol.PersonRoster) {
		id, _ := identity.Generate()
		pub := id.Public(address)
		r := protocol.PersonRoster{Person: strings.Repeat(string(c), 32), Label: string(c), Email: string(c) + "@example.com", Devices: []identity.Public{pub}}
		r.Sign(id.Sign)
		return id, pub, r
	}
	alice, alicePub, ar := person('a', "alice/desk") // the admin who is gone
	bob, bobPub, br := person('b', "bob/phone")      // the member who asked
	carol, carolPub, cr := person('c', "carol/desk") // the relay admin, not a member
	rosters := []protocol.PersonRoster{ar, br, cr}
	raw := []string{}
	for _, r := range rosters {
		raw = append(raw, marshal(t, r))
	}
	resolve := func(p, h string) (protocol.PersonRoster, bool) {
		for _, r := range rosters {
			if r.Person == p && r.Hash() == h {
				return r, true
			}
		}
		return protocol.PersonRoster{}, false
	}
	root := protocol.ConvRoot{V: 3, Kind: "group", Creator: protocol.ConvCreator{Person: ar.Person, Roster: ar.Hash(), Address: alicePub.Address, Fingerprint: alicePub.Fingerprint()}, Nonce: protocol.NewID(), Created: 1700000000, Realm: protocol.NewID(), Title: "Sales", Admins: []string{ar.Person},
		Members: []protocol.ConvMember{{Person: ar.Person, Roster: ar.Hash()}, {Person: br.Person, Roster: br.Hash()}}}
	root.Sign(alice.Sign)
	s0 := protocol.GroupState{V: 1, Conv: root.ID(), Realm: root.Realm, Title: root.Title, Actor: ar.Person, ActorRoster: ar.Hash(), By: alicePub.Fingerprint()}
	for _, m := range root.Members {
		a := protocol.GroupAdmission{Conv: s0.Conv, Realm: s0.Realm, Person: m.Person, Roster: m.Roster}
		if m.Person == ar.Person {
			a.By = alicePub.Fingerprint()
			a.Sign(alice.Sign)
		} else {
			a.By = bobPub.Fingerprint()
			a.Sign(bob.Sign)
		}
		s0.Members = append(s0.Members, protocol.GroupMember{ConvMember: m, Admin: m.Person == ar.Person, Admission: a})
	}
	s0.Sign(alice.Sign)
	appt := protocol.GroupAppointment{Conv: s0.Conv, Realm: s0.Realm, Bootstrap: alicePub.Fingerprint(), Seq: 1, Prev: s0.Hash(), Person: br.Person, ByPerson: cr.Person, ByRoster: cr.Hash(), By: carolPub.Fingerprint()}
	appt.Sign(carol.Sign)
	next := func(change func(*protocol.GroupState)) protocol.GroupState {
		s := s0
		s.Members = slices.Clone(s0.Members)
		s.Seq, s.Prev, s.Actor, s.ActorRoster, s.By = 1, s0.Hash(), br.Person, br.Hash(), bobPub.Fingerprint()
		a := appt
		s.Appointment = &a
		for i := range s.Members {
			s.Members[i].Admin = s.Members[i].Person == br.Person
		}
		change(&s)
		s.Sign(bob.Sign)
		return s
	}
	s1 := next(func(*protocol.GroupState) {})
	if err := s1.Verify(root, &s0, resolve, nil); err != nil {
		t.Fatal("Go refuses the appointed transition: ", err)
	}
	verify := func(s protocol.GroupState) map[string]any {
		return w.call(map[string]any{"op": "verify", "type": "state", "root": marshal(t, root), "rosters": raw, "state": marshal(t, s), "previous": marshal(t, s0)})
	}
	w.ok(map[string]any{"op": "verify", "type": "state", "root": marshal(t, root), "rosters": raw, "state": marshal(t, s1), "previous": marshal(t, s0)})
	got := w.ok(map[string]any{"op": "record", "type": "state", "json": marshal(t, s1)})
	if got["json"] != marshal(t, s1) || got["canonical"] != string(s1.Canonical()) || got["hash"] != s1.Hash() {
		t.Fatal("the browser encodes the appointed state differently")
	}
	c1 := protocol.GroupCommit{Bootstrap: alicePub.Fingerprint(), V: 1, Conv: s1.Conv, Realm: s1.Realm, Seq: 1, Prev: s1.Prev, Hash: s1.Hash(), Admins: s1.Admins(), Writer: bobPub.Address, Actor: br.Person, ActorRoster: br.Hash(), Ciphertext: []byte("x"), Appointment: s1.Appointment}
	c1.Sign(bob.Sign)
	got = w.ok(map[string]any{"op": "record", "type": "commit", "json": marshal(t, c1)})
	if got["json"] != marshal(t, c1) || got["canonical"] != string(c1.Canonical()) {
		t.Fatal("the browser encodes the appointed commit differently")
	}

	refused := []struct {
		name   string
		change func(*protocol.GroupState)
	}{
		{"a renamed group", func(s *protocol.GroupState) { s.Title = "Mine now" }},
		{"the old admin kept", func(s *protocol.GroupState) { s.Members[0].Admin = true }},
		{"another person appointed", func(s *protocol.GroupState) {
			a := *s.Appointment
			a.Person = ar.Person
			a.Sign(carol.Sign)
			s.Appointment = &a
		}},
		{"a forged signature", func(s *protocol.GroupState) { a := *s.Appointment; a.Sign(bob.Sign); s.Appointment = &a }},
		{"another transition", func(s *protocol.GroupState) {
			a := *s.Appointment
			a.Prev = strings.Repeat("e", 64)
			a.Sign(carol.Sign)
			s.Appointment = &a
		}},
		{"a member removed", func(s *protocol.GroupState) { s.Members = s.Members[1:] }},
	}
	for _, r := range refused {
		s := next(r.change)
		if s.Verify(root, &s0, resolve, nil) == nil {
			t.Errorf("Go accepts %s", r.name)
		}
		if v := verify(s); v["error"] == nil {
			t.Errorf("the browser accepts %s", r.name)
		}
	}
	// Without an appointment, a member who is not an admin appends nothing.
	plain := next(func(s *protocol.GroupState) { s.Appointment = nil })
	if plain.Verify(root, &s0, resolve, nil) == nil {
		t.Error("Go accepts an unappointed non-admin")
	}
	w.refuses("an unappointed non-admin", verify(plain), "actor not a previous admin")
}
