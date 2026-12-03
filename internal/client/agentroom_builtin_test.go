package client

import (
	"errors"
	"slices"
	"testing"
)

// MEL-842 (owner, 2026-11-27): the person's "My agents" room keeps its name
// and its person, because their agents find it by that name. MEL-848: it
// keeps one ID, from its signed root, on every own device: adding a person
// keeps it built in, and renaming an older group "My agents" does not move it.
func TestMyAgentsRoomCannotBeRenamedOrLeft(t *testing.T) {
	w, older := groupLifecycleFixture(t, true) // alice's older group, bob online
	a := w.alice
	room, err := a.MyAgentsRoom(tctx(t))
	if err != nil {
		t.Fatal(err)
	}
	refused := func(when string) {
		t.Helper()
		if got, err := a.MyAgentsRoom(tctx(t)); err != nil || got != room {
			t.Fatalf("%s: My agents moved to %s from %s: %v", when, got, room, err)
		}
		if _, err := a.RenameGroup(tctx(t), room, "Pi team"); !errors.Is(err, ErrBuiltInGroup) {
			t.Fatalf("%s: rename of My agents: %v", when, err)
		}
		if _, err := a.LeaveGroup(tctx(t), room); !errors.Is(err, ErrBuiltInGroup) {
			t.Fatalf("%s: leave of My agents: %v", when, err)
		}
	}
	refused("created")
	// A second "My agents" is not created (CreateGroup returns the room).
	if again, err := a.CreateGroup(tctx(t), MyAgentsRoomTitle); err != nil || again.State.Conv != room {
		t.Fatalf("a new My agents: %v %v", again.State.Conv, err)
	}
	// An older group renamed "My agents" is a look-alike, not the room.
	if _, err = a.RenameGroup(tctx(t), older.State.Conv, MyAgentsRoomTitle); err != nil {
		t.Fatal(err)
	}
	refused("older group renamed My agents")
	if _, err = a.RenameGroup(tctx(t), older.State.Conv, "Spare"); err != nil {
		t.Fatalf("a look-alike is not built in: %v", err)
	}
	// A person added to the room: still the room, still built in.
	packet, err := a.GroupContext(room)
	if err != nil {
		t.Fatal(err)
	}
	inv := groupLifecycleInvite(t, w, packet, nil)
	awaitGroupInvitation(t, w.bob, inv.ID, "pending")
	if err = w.bob.DecideGroupInvitation(tctx(t), inv.ID, true); err != nil {
		t.Fatal(err)
	}
	eventually(t, "bob in My agents", func() bool {
		convs, e := a.Conversations()
		return e == nil && slices.ContainsFunc(convs, func(c ConversationInfo) bool { return c.ID == room && len(c.Members) == 2 })
	})
	refused("person added")
	// A device linked now picks up the same room (looked up, never created).
	phone := linked(t, a)
	me, _, err := a.Person()
	if err != nil {
		t.Fatal(err)
	}
	eventually(t, "the second device's My agents", func() bool {
		got, e := phone.myAgentsRoomID(me.Person)
		return e == nil && got == room
	})
	if got, err := phone.MyAgentsRoom(tctx(t)); err != nil || got != room {
		t.Fatalf("the second device's My agents: %s %v", got, err)
	}
}
