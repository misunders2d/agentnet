package ui

import (
	"crypto/ed25519"
	"strings"
	"testing"

	"github.com/misunders2d/agentnet/internal/client"
	"github.com/misunders2d/agentnet/internal/envelope"
	"github.com/misunders2d/agentnet/internal/protocol"
)

func TestGroupTimelineKeepsDismissalHistoryQuiet(t *testing.T) {
	key := ed25519.NewKeyFromSeed(make([]byte, 32))
	end := protocol.ParticipationEvent{V: 1, Conv: strings.Repeat("1", 64), PID: strings.Repeat("2", 32),
		Type: protocol.EventDismiss, Prev: strings.Repeat("3", 64), TS: 1790000000,
		Author: protocol.EventAuthor{Person: strings.Repeat("4", 32), Roster: strings.Repeat("5", 64), Address: "dana/desk",
			Fingerprint: "01234567-89abcdef-01234567-89abcdef", GroupAdmission: strings.Repeat("a", 64)}}
	end.Sign(key)
	live := client.ConvMessage{ID: "live", Sub: envelope.SubEvent, Body: marshal(t, end)}
	history := live
	history.ID, history.Claimed = "history", end.Author.Fingerprint
	end.TS++
	end.Sign(key)
	repeated := live
	repeated.ID, repeated.Body = "repeat", marshal(t, end)
	other := client.ConvMessage{ID: "chat", Body: "ordinary message"}
	got := shownRows([]client.ConvMessage{history, live, repeated, other}, dmPeople{group: true})
	if len(got) != 2 || got[0].ID != live.ID || got[1].ID != other.ID {
		t.Fatalf("timeline should show one live dismissal and the actual chat message, got %v", len(got))
	}
}

func TestGroupParticipationEventLabelsPreserveVisitorScope(t *testing.T) {
	key := ed25519.NewKeyFromSeed(make([]byte, 32))
	e := protocol.ParticipationEvent{V: 1, Conv: strings.Repeat("1", 64), PID: strings.Repeat("2", 32), Type: protocol.EventAccept, Prev: strings.Repeat("3", 64), TS: 1790000000, Author: protocol.EventAuthor{Person: strings.Repeat("4", 32), Roster: strings.Repeat("5", 64), Address: "dana/desk", Fingerprint: "01234567-89abcdef-01234567-89abcdef"}}
	e.Sign(key)
	p := dmPeople{group: true}
	// Acceptance alone cannot promise whole-chat access: the signed invitation
	// may limit this PID to one topic, and is not present in this projection.
	if got := eventText(marshal(t, e), p); got != "An outside agent's owner accepted: this outside agent participates with the scope of its invitation." {
		t.Fatal(got)
	}
	// The unchanged DM projection remains separate from group participation.
	if got := eventText(marshal(t, e), dmPeople{}); got != "Someone not in this DM accepted: the agent joins this DM." {
		t.Fatal(got)
	}
	e.Author.GroupAdmission = strings.Repeat("a", 64)
	e.Sign(key)
	if got := eventText(marshal(t, e), p); got != "An outside agent's owner accepted: the agent participates in this group." {
		t.Fatal(got)
	}
	p.members = []PersonView{{Person: e.Author.Person, Label: "Dana"}}
	if got := eventText(marshal(t, e), p); got != "Dana accepted: the agent participates in this group." {
		t.Fatal(got)
	}
	e.Type, e.Prev = protocol.EventInvite, ""
	e.Host = &protocol.ParticipationHost{Person: strings.Repeat("6", 32), Address: "outside/desk", Fingerprint: e.Author.Fingerprint, AgentID: strings.Repeat("7", 32)}
	e.Audience = protocol.AudienceConversation
	e.Group = &protocol.ParticipationGroup{Seq: 1, Hash: strings.Repeat("b", 64), HostRole: "visitor"}
	e.Sign(key)
	if got := eventText(marshal(t, e), p); !strings.Contains(got, "an unknown person's agent, whose owner is outside this group") {
		t.Fatal(got)
	}
}
