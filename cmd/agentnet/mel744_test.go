package main

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/misunders2d/agentnet/internal/client"
)

// MEL-744: from a Pi session, `agentnet task admin/zenbook TEXT` on a
// computer with several agents asks for --agent; with --agent ID it is sent
// in the My agents room, bound to return its result to the asking Pi
// session, not refused as "Topic-only sharing". A local agent chosen as
// receiver in that topic is still refused. No harness can run here (PATH is
// emptied); the result's delivery to the session is proven with a stub
// harness in client.TestMEL744OwnRoomLiveSessionReceivesResult.
func TestMEL744PiSessionTasksOwnAgentOnOtherDevice(t *testing.T) {
	for _, key := range append(client.SessionEnvNames(), client.BackgroundEnv, "AGENTNET_REPLY_BINDING", client.AgentRequestEnv, client.RoomRequestEnv, client.ProgressRequestEnv, client.ReplySessionEnv, "AGENTNET_REPLY_SESSION_HOME", "AGENTNET_REPLY_SESSION_GENERATION") {
		t.Setenv(key, "")
	}
	t.Setenv("AGENTNET_NOTIFY", "off")
	a, home := diagnosticAgent(t)
	ctx, cancel := context.WithTimeout(context.Background(), time.Minute)
	defer cancel()
	if _, err := a.CreatePerson(ctx, "Owner"); err != nil {
		t.Fatal(err)
	}
	start := func(device *client.Agent) {
		run, stop := context.WithCancel(ctx)
		done := make(chan struct{})
		go func() {
			defer close(done)
			if err := device.Run(run, client.RunOptions{}); err != nil && !errors.Is(err, context.Canceled) {
				t.Errorf("%s daemon: %v", device.Address, err)
			}
		}()
		t.Cleanup(func() { stop(); <-done })
	}
	waitFor := func(what string, ready func() bool) {
		t.Helper()
		for !ready() {
			select {
			case <-ctx.Done():
				t.Fatalf("waiting for %s: %v", what, ctx.Err())
			case <-time.After(50 * time.Millisecond):
			}
		}
	}
	start(a)
	link, err := a.NewDeviceLink(ctx)
	if err != nil {
		t.Fatal(err)
	}
	b, err := client.JoinAndLink(ctx, t.TempDir(), link.Code, "zenbook")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { b.Close() })
	var linkID string
	waitFor("the link request", func() bool {
		links, _ := a.PendingLinks()
		for _, req := range links {
			if req.State == client.LinkPending && req.Address == b.Address {
				linkID = req.ID
				return true
			}
		}
		return false
	})
	if err := a.DecideLink(ctx, linkID, true); err != nil {
		t.Fatal(err)
	}
	if _, err := b.AwaitLink(ctx); err != nil {
		t.Fatal(err)
	}
	t.Setenv("PATH", t.TempDir()) // no harness binary can start
	start(b)
	work := t.TempDir()
	create := func(device *client.Agent, harness string) string {
		t.Helper()
		agent, err := device.CreateLocalAgent(harness, client.Responder{Harness: harness, Dir: work})
		if err != nil {
			t.Fatal(err)
		}
		return agent.ID
	}
	create(a, "pi") // the asking Pi session's own agent
	target := create(b, "pi")
	create(b, "codex")
	for _, device := range []*client.Agent{a, b} {
		if err := device.PublishAgentCatalog(ctx); err != nil {
			t.Fatal(err)
		}
	}
	waitFor("both advertised agents of the other computer", func() bool {
		catalog, err := a.AgentCatalog(ctx, b.Address)
		return err == nil && len(catalog) == 2
	})
	file := filepath.Join(t.TempDir(), "native.jsonl")
	if err := os.WriteFile(file, []byte(`{"type":"session","id":"s1"}`+"\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	owner, err := a.RegisterReplySession(client.ReplySessionRegistration{Harness: "pi", SessionID: "s1", File: file})
	if err != nil {
		t.Fatal(err)
	}
	t.Setenv(client.ReplySessionEnv, owner.Handle)
	t.Setenv("AGENTNET_REPLY_SESSION_HOME", home)
	t.Setenv("AGENTNET_REPLY_SESSION_GENERATION", strconv.FormatInt(owner.Generation, 10))

	if err := runSendKind(ctx, a, "task", []string{b.Address, "run the release checks"}); err == nil || !strings.Contains(err.Error(), "choose one with --agent ID") {
		t.Fatalf("several agents without --agent: %v", err)
	}
	if _, err := diagnosticOutput(t, func() error {
		return runSendKind(ctx, a, "task", []string{"--answer-wait", "0", "--agent", target, b.Address, "run the release checks"})
	}); err != nil {
		t.Fatalf("Pi session's task to its own other computer's agent refused: %v", err)
	}
	room, err := a.MyAgentsRoom(ctx)
	if err != nil {
		t.Fatal(err)
	}
	var bound client.ReplyReceiverBinding
	waitFor("the task bound to return to the asking Pi session", func() bool {
		rows, _ := a.ReplyReceiverBindings()
		for _, r := range rows {
			if r.Conv == room && r.Receiver.Kind == "live_session" && r.Receiver.SessionHandle == owner.Handle && r.State == "pending" {
				bound = r
				return true
			}
		}
		return false
	})
	if bound.ID == "" {
		t.Fatal("no binding")
	}

	// A local agent as the topic's reply receiver stays refused.
	local := create(a, "codex")
	err = runSendKind(ctx, a, "task", []string{"--answer-wait", "0", "--agent", target, "--reply-receiver", local, "--continue", "review it", "--continue-mode", "question", b.Address, "run the release checks"})
	if err == nil || !strings.Contains(err.Error(), "Topic-only sharing") {
		t.Fatalf("local agent receiver in the room topic: %v", err)
	}
}

// The ask and task help explain --agent (who answers) and --reply-receiver
// (where the answer returns), including the My agents room limit.
func TestMEL744HelpExplainsAgentAndReplyReceiver(t *testing.T) {
	for _, topic := range []string{"ask", "task"} {
		text := strings.Join(strings.Fields(topics[topic]), " ")
		for _, want := range []string{"--agent ID", "--reply-receiver R", "several agents", "session"} {
			if !strings.Contains(text, want) {
				t.Errorf("%s help lacks %q:\n%s", topic, want, topics[topic])
			}
		}
	}
	ask := strings.Join(strings.Fields(topics["ask"]), " ")
	for _, want := range []string{"never where the answer goes", "session:HANDLE", "agentnet receivers --sessions", "My agents room", "refused"} {
		if !strings.Contains(ask, want) {
			t.Errorf("ask help lacks %q", want)
		}
	}
	if task := strings.Join(strings.Fields(topics["task"]), " "); !strings.Contains(task, "agentnet task --agent ID admin/zenbook") {
		t.Error("task help lacks the own-computer example")
	}
}
