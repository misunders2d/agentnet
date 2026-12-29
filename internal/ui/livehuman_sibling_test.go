package ui

import (
	"context"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/misunders2d/agentnet/internal/client"
)

// linkedHuman links another device of a's person and runs it.
func linkedHuman(t *testing.T, a *client.Agent, name string, eventually func(string, func() bool)) *client.Agent {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), 60*time.Second)
	t.Cleanup(cancel)
	offer, err := a.NewDeviceLink(ctx)
	if err != nil {
		t.Fatal(err)
	}
	dev, err := client.JoinAndLink(ctx, t.TempDir(), offer.Code, name)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { dev.Close() })
	linked := make(chan error, 1)
	go func() { _, e := dev.AwaitLink(ctx); linked <- e }()
	eventually("the link request", func() bool {
		rows, e := a.PendingLinks()
		return e == nil && len(rows) > 0 && a.DecideLink(ctx, rows[0].ID, true) == nil
	})
	if err := <-linked; err != nil {
		t.Fatal(err)
	}
	runDaemon(t, dev)
	return dev
}

// One person, one chat history: a guest's other device lists and opens the
// same guest chat, says why it cannot write there, and offers no action.
func TestLiveGuestChatOnLinkedDevice(t *testing.T) {
	t.Run("dm", func(t *testing.T) { liveGuestChatOnLinkedDevice(t, false) })
	t.Run("group", func(t *testing.T) { liveGuestChatOnLinkedDevice(t, true) })
}

func liveGuestChatOnLinkedDevice(t *testing.T, group bool) {
	alice, bob, carol, conv, eventually, _ := liveGuestWorld(t)
	if group {
		conv = liveTwoMemberGroup(t, alice, bob)
	}
	phone := linkedHuman(t, carol, "phone", eventually)
	p := inviteGuest(t, alice, carol, conv, eventually)
	eventually("the guest at the other member", func() bool { x, e := bob.Participation(p.PID); return e == nil && x.HumanActive() })
	if _, err := NewLive(bob).SendDM(DMDraft{Conv: conv, Body: "for the guest"}); err != nil {
		t.Fatal(err)
	}
	live := NewLive(phone)
	var d DMThread
	eventually("the guest chat on the phone", func() bool {
		var err error
		d, err = live.DM(conv)
		return err == nil && slices.ContainsFunc(d.Messages, func(m DMMessage) bool { return m.Body == "for the guest" })
	})
	check := func(state string) {
		t.Helper()
		var err error
		if d, err = live.DM(conv); err != nil {
			t.Fatal(err)
		}
		i := slices.IndexFunc(d.Guests, func(g GuestView) bool { return g.PID == p.PID })
		if i < 0 {
			t.Fatalf("no guest on the phone: %+v", d.Guests)
		}
		g := d.Guests[i]
		if d.Role != "human_guest" || d.Frozen == "" || len(d.Members) != 2 || g.State != state || g.HostHere || g.CanSend || g.CanLeave || g.CanDecide || g.CanEnd {
			t.Fatalf("phone: role=%q frozen=%q members=%d guest=%+v", d.Role, d.Frozen, len(d.Members), g)
		}
		o, err := live.Overview()
		if err != nil {
			t.Fatal(err)
		}
		i = slices.IndexFunc(o.DMs, func(s DMSummary) bool { return s.ID == conv })
		if i < 0 || o.DMs[i].Role != "human_guest" || o.DMs[i].GuestState != state || o.DMs[i].Frozen != d.Frozen || o.DMs[i].Last == "" {
			t.Fatalf("phone's list: %d %+v", i, o.DMs)
		}
		for _, m := range d.Messages {
			if slices.Contains(m.Can, client.CanReact) {
				t.Fatalf("read-only guest offered React on %q", m.Body)
			}
		}
		if _, err := live.SendDM(DMDraft{Conv: conv, Body: "no"}); err == nil {
			t.Fatal("the phone wrote in the guest chat")
		}
	}
	check(client.PartActive)
	active := d.Frozen
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	if _, err := alice.DismissParticipation(ctx, p.PID); err != nil {
		t.Fatal(err)
	}
	eventually("the end on the phone", func() bool {
		got, err := phone.Participation(p.PID)
		return err == nil && got.State == client.PartDismissed
	})
	check(client.PartDismissed)
	if d.Frozen == active {
		t.Fatalf("an ended visit still reads as current: %q", d.Frozen)
	}

	// The first host keeps its ended participation when the same person
	// accepts another visit on the linked phone.
	next := inviteGuest(t, alice, phone, conv, eventually)
	eventually("the new visit on the old host", func() bool {
		got, err := carol.Participation(next.PID)
		return err == nil && got.HumanActive()
	})
	live = NewLive(carol)
	p = next
	check(client.PartActive)
	if !strings.Contains(d.Frozen, "Write from there") {
		t.Fatalf("active linked visit explanation: %q", d.Frozen)
	}
}

// The visit used for display never overrides a current local participant.
func TestGuestRolePrefersActiveLocalVisit(t *testing.T) {
	person := PersonView{Person: "guest"}
	visits := []GuestView{
		{HostHere: true, Host: person, State: client.PartDismissed},
		{Host: person, State: client.PartDismissed},
		{Host: person, State: client.PartActive},
		{HostHere: true, Host: person, State: client.PartActive, CanSend: true},
	}
	if frozen, state := guestRole(visits, person.Person); frozen != "" || state != client.PartActive {
		t.Fatalf("active local visit: state=%q frozen=%q", state, frozen)
	}
	if frozen, state := guestRole(visits[:3], person.Person); !strings.Contains(frozen, "Write from there") || state != client.PartActive {
		t.Fatalf("active linked visit: state=%q frozen=%q", state, frozen)
	}
	if frozen, state := guestRole(visits[:2], person.Person); frozen == "" || state != client.PartDismissed {
		t.Fatalf("ended visits: state=%q frozen=%q", state, frozen)
	}
}
