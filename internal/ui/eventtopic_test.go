package ui

import (
	"context"
	"path/filepath"
	"testing"
	"time"

	"github.com/misunders2d/agentnet/internal/client"
	"github.com/misunders2d/agentnet/internal/testhub"
)

// A topic-scoped agent's records (invited, joined) belong to its topic, as
// Slack shows "joined" in the channel joined: Main flow stays free of every
// topic's join noise (owner screenshot, 2026-12-01: "My agents" Main flow
// repeated "invited your Pi" / "joined to help" for each job topic). A Main
// participation's records stay in Main flow.
func TestScopedParticipationRecordsShowInTheirTopic(t *testing.T) {
	t.Setenv("AGENTNET_NOTIFY", "off")
	ctx, cancel := context.WithTimeout(context.Background(), 90*time.Second)
	defer cancel()
	dir := filepath.Join(t.TempDir(), "hub")
	testhub.Start(t, dir, "127.0.0.1:0", "")
	alice, err := client.Join(ctx, filepath.Join(t.TempDir(), "alice"), testhub.BootstrapCode(t, dir), "laptop")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { alice.Close() })
	code, err := alice.Invite(ctx, "bob", time.Hour, false)
	if err != nil {
		t.Fatal(err)
	}
	bob, err := client.Join(ctx, filepath.Join(t.TempDir(), "bob"), code, "desk")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { bob.Close() })
	runDaemon(t, alice)
	runDaemon(t, bob)
	pa, pb := NewLive(alice), NewLive(bob)
	if _, _, err := pa.CreatePerson("Alice"); err != nil {
		t.Fatal(err)
	}
	if _, _, err := pb.CreatePerson("Bob"); err != nil {
		t.Fatal(err)
	}
	var conv string
	for deadline := time.Now().Add(20 * time.Second); ; time.Sleep(50 * time.Millisecond) {
		if conv, err = pa.NewDM(bob.Address); err == nil {
			break
		}
		if time.Now().After(deadline) {
			t.Fatalf("alice's DM with bob: %v", err)
		}
	}
	if err := alice.SetResponder(&client.Responder{Harness: "claude", Dir: t.TempDir()}); err != nil {
		t.Fatal(err)
	}
	named, err := alice.CreateLocalAgent("Builder", client.Responder{Harness: "pi", Dir: t.TempDir()})
	if err != nil {
		t.Fatal(err)
	}
	if err := alice.PublishAgentCatalog(ctx); err != nil {
		t.Fatal(err)
	}
	sent, err := pa.SendDM(DMDraft{Conv: conv, Topic: "new", Body: "a job of its own"})
	if err != nil {
		t.Fatal(err)
	}
	var topic string
	for deadline := time.Now().Add(20 * time.Second); topic == ""; time.Sleep(50 * time.Millisecond) {
		th, err := pa.DM(conv)
		if err != nil {
			t.Fatal(err)
		}
		for _, m := range th.Messages {
			if m.LID == sent.LID && m.Topic != "" {
				topic = m.Topic
			}
		}
		if topic == "" && time.Now().After(deadline) {
			t.Fatal("the job's topic never appeared")
		}
	}
	main := ""
	scoped, err := pa.InviteAgent(AgentInvite{Conv: conv, Host: alice.Address, AgentID: named.ID, Topic: &topic})
	if err != nil || scoped.State != "active" {
		t.Fatalf("own agent in the topic: %+v %v", scoped, err)
	}
	inMain, err := pa.InviteAgent(AgentInvite{Conv: conv, Host: alice.Address, Topic: &main})
	if err != nil || inMain.State != "active" {
		t.Fatalf("own agent in Main: %+v %v", inMain, err)
	}
	th, err := pa.DM(conv)
	if err != nil {
		t.Fatal(err)
	}
	records := map[string]int{}
	for _, m := range th.Messages {
		if m.Event == "" {
			continue
		}
		switch m.PID {
		case scoped.PID:
			records[scoped.PID]++
			if m.Topic != topic {
				t.Errorf("topic agent's %s record shown in topic %q, want its own topic %q", m.EventType, m.Topic, topic)
			}
		case inMain.PID:
			records[inMain.PID]++
			if m.Topic != "" {
				t.Errorf("Main agent's %s record moved into topic %q", m.EventType, m.Topic)
			}
		}
	}
	if t.Failed() {
		// Say which input was missing: the guest's topic, or the topic list.
		for _, tp := range th.Topics {
			t.Logf("listed topic %q (count %d, state %s)", tp.ID, tp.Count, tp.State)
		}
		for _, g := range th.Guests {
			gt := "<nil>"
			if g.Topic != nil {
				gt = *g.Topic
			}
			t.Logf("guest pid %s state %s topic %q", g.PID, g.State, gt)
		}
		for _, m := range th.Messages {
			t.Logf("message lid %s pid %s event %q topic %q", m.LID, m.PID, m.EventType, m.Topic)
		}
	}
	if records[scoped.PID] == 0 || records[inMain.PID] == 0 {
		t.Fatalf("records kept: %v (each participation keeps its records)", records)
	}
}

// A topic whose opening message still waits in the send queue (offline, or a
// slow machine: Windows CI, 2026-12-01) is known: its scoped agent's records
// join it, as its queued message already shows there. An unknown topic keeps
// its records in Main flow.
func TestScopedEventTopicsCountQueuedTopics(t *testing.T) {
	queuedTopic, unknown := "queued-topic", "unknown-topic"
	infos := []client.ParticipationInfo{{PID: "p1", Topic: &queuedTopic}, {PID: "p2", Topic: &unknown}}
	got := scopedEventTopics(infos, nil, []client.ScheduledSend{{Topic: queuedTopic}})
	if got["p1"] != queuedTopic {
		t.Fatalf("records of an agent in a queued topic: %q, want %q", got["p1"], queuedTopic)
	}
	if got["p2"] != "" {
		t.Fatalf("records of an agent in an unlisted topic moved to %q, want Main flow", got["p2"])
	}
}
