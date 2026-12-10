package client

import (
	"errors"
	"testing"
)

// freezeHere freezes other's person record at reader, as a conflicting step
// does.
func freezeHere(t *testing.T, reader, other *Agent) string {
	t.Helper()
	p, ok, err := other.store.selfPerson(other.Address)
	if err != nil || !ok {
		t.Fatal(ok, err)
	}
	if _, err := reader.store.db.Exec(`UPDATE persons SET state=? WHERE person=?`, personConflict, p.info.Person); err != nil {
		t.Fatal(err)
	}
	return p.info.Person
}

// One frozen ordinary member never stalls governing the group: the others
// receive and apply the change. The frozen person is never promoted or
// demoted on frozen evidence, but can be removed.
func TestGroupGovernancePastFrozenMember(t *testing.T) {
	w, carol, packet, _ := groupTurnsFixture(t)
	conv := packet.State.Conv
	bob, _, _ := w.bob.store.selfPerson(w.bob.Address)
	frozen := freezeHere(t, w.alice, carol)
	applied := func(what string, want GroupContext) {
		t.Helper()
		eventually(t, what, func() bool {
			got, err := w.bob.GroupContext(conv)
			return err == nil && got.State.Hash() == want.State.Hash()
		})
	}
	next, err := w.alice.RenameGroup(tctx(t), conv, "Past a frozen member")
	if err != nil {
		t.Fatalf("rename: %v", err)
	}
	applied("bob has the new title", next)
	if next, err = w.alice.PromoteGroupMember(tctx(t), conv, bob.info.Person); err != nil {
		t.Fatalf("promote another: %v", err)
	}
	applied("bob is an admin", next)
	if next, err = w.alice.DemoteGroupMember(tctx(t), conv, bob.info.Person); err != nil {
		t.Fatalf("demote another: %v", err)
	}
	applied("bob is no admin", next)
	if _, err = w.alice.PromoteGroupMember(tctx(t), conv, frozen); !errors.Is(err, errPersonConflict) {
		t.Fatalf("promoted on frozen evidence: %v", err)
	}
	var sealed int
	if err := w.alice.store.db.QueryRow(`SELECT count(*) FROM outbox WHERE conv=? AND recipient=? AND json_extract(body,'$.seq')>?`, conv, carol.Address, packet.State.Seq).Scan(&sealed); err != nil || sealed != 0 {
		t.Fatalf("%d copies sealed for the frozen member: %v", sealed, err)
	}
	if next, err = w.alice.RemoveGroupMember(tctx(t), conv, frozen); err != nil {
		t.Fatalf("remove the frozen member: %v", err)
	}
	applied("carol is out", next)
	if _, still := next.State.Member(frozen); still {
		t.Fatal("the frozen member is still listed")
	}
}

// An ordinary member leaves past another frozen member.
func TestGroupLeavePastFrozenMember(t *testing.T) {
	w, carol, packet, _ := groupTurnsFixture(t)
	freezeHere(t, w.bob, carol)
	out, err := w.bob.LeaveGroup(tctx(t), packet.State.Conv)
	if err != nil {
		t.Fatalf("leave: %v", err)
	}
	eventually(t, "alice sees bob gone", func() bool {
		pins, err := w.alice.groupWithdrawals(packet.State.Conv)
		return err == nil && groupWithdrawalPinned(pins, *out.Withdrawal)
	})
}

// The person whose signature the group's current state rests on stays
// required: frozen, nothing is governed on their word.
func TestGroupGovernanceRefusesFrozenAuthority(t *testing.T) {
	w, _, packet, _ := groupTurnsFixture(t)
	conv := packet.State.Conv
	bob, _, _ := w.bob.store.selfPerson(w.bob.Address)
	next, err := w.alice.PromoteGroupMember(tctx(t), conv, bob.info.Person)
	if err != nil {
		t.Fatal(err)
	}
	eventually(t, "bob is an admin", func() bool {
		got, err := w.bob.GroupContext(conv)
		return err == nil && got.State.Hash() == next.State.Hash()
	})
	freezeHere(t, w.bob, w.alice) // the last actor, as bob holds them
	if _, err := w.bob.RenameGroup(tctx(t), conv, "On a frozen word"); !errors.Is(err, errPersonConflict) {
		t.Fatalf("governed past a frozen authority: %v", err)
	}
	freezeHere(t, w.alice, w.alice) // the actor itself
	if _, err := w.alice.RenameGroup(tctx(t), conv, "By a frozen actor"); !errors.Is(err, errPersonConflict) {
		t.Fatalf("a frozen actor governed: %v", err)
	}
}
