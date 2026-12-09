package main

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/misunders2d/agentnet/internal/client"
)

// An Antigravity terminal speaks as its agy agent and keeps one topic per
// conversation; an invalid session value or an ambiguous pair (a harness
// inside a Pi session) never falls back to speaking as the person, and
// --from-agent picks the named agent's own session.
func TestRoomAskFromAgySession(t *testing.T) {
	for _, k := range append(client.SessionEnvNames(), "AGENTNET_BACKGROUND", "AGENTNET_REPLY_BINDING", client.AgentRequestEnv, client.RoomRequestEnv, client.ProgressRequestEnv, client.ReplySessionEnv, "AGENTNET_REPLY_SESSION_HOME") {
		t.Setenv(k, "")
	}
	a, home := diagnosticAgent(t)
	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()
	if _, err := a.CreatePerson(ctx, "Owner"); err != nil {
		t.Fatal(err)
	}
	t.Setenv(client.AgySessionEnv, "agy-conversation-1")
	if _, room, err := roomAskFrom(a, a.Address, ""); !room || !errors.Is(err, client.ErrNoSessionAgent) {
		t.Fatalf("agy terminal without an agy agent: room=%v %v", room, err)
	}
	agy, err := a.CreateLocalAgent("Antigravity", client.Responder{Harness: "agy", Dir: t.TempDir()})
	if err != nil {
		t.Fatal(err)
	}
	for _, from := range []string{"", agy.ID} {
		via, room, err := roomAskFrom(a, a.Address, from)
		if !room || err != nil || via.from.Record.ID != agy.ID || via.session != "agy/agy-conversation-1" {
			t.Fatalf("agy terminal (--from-agent %q): %+v room=%v %v", from, via, room, err)
		}
	}
	for _, bad := range []string{"has space", "a/b", "..", strings.Repeat("x", 129)} {
		t.Setenv(client.AgySessionEnv, bad)
		for _, from := range []string{"", agy.ID} {
			if _, room, err := roomAskFrom(a, a.Address, from); !room || !errors.Is(err, client.ErrInvalidSession) {
				t.Fatalf("invalid %q (--from-agent %q) must fail closed: room=%v %v", bad, from, room, err)
			}
		}
	}
	// Another harness's invalid variable never blocks --from-agent.
	t.Setenv(client.AgySessionEnv, "agy-1")
	t.Setenv(client.CodexThreadEnv, "bad value")
	if via, _, err := roomAskFrom(a, a.Address, agy.ID); err != nil || via.session != "agy/agy-1" {
		t.Fatalf("invalid codex + agy --from-agent agy: %q %v", via.session, err)
	}
	t.Setenv(client.AgySessionEnv, "bad value")
	if _, room, err := roomAskFrom(a, a.Address, agy.ID); !room || !errors.Is(err, client.ErrInvalidSession) {
		t.Fatalf("invalid agy --from-agent agy must fail closed: room=%v %v", room, err)
	}
	t.Setenv(client.CodexThreadEnv, "")
	t.Setenv(client.AgySessionEnv, "agy-conversation-1")
	t.Setenv(client.ClaudeSessionEnv, "outer-claude-session")
	if _, room, err := roomAskFrom(a, a.Address, ""); !room || !errors.Is(err, client.ErrAmbiguousSession) {
		t.Fatalf("claude+agy without --from-agent: room=%v %v", room, err)
	}
	if via, _, err := roomAskFrom(a, a.Address, agy.ID); err != nil || via.session != "agy/agy-conversation-1" {
		t.Fatalf("claude+agy --from-agent agy: %q %v", via.session, err)
	}

	// A harness run inside a Pi session: both name a session.
	t.Setenv(client.ClaudeSessionEnv, "")
	file := filepath.Join(t.TempDir(), "native.jsonl")
	if err := os.WriteFile(file, []byte(`{"type":"session","id":"s1"}`+"\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	owner, err := a.RegisterReplySession(client.ReplySessionRegistration{Harness: "pi", SessionID: "s1", File: file})
	if err != nil {
		t.Fatal(err)
	}
	pi, err := a.CreateLocalAgent("Pi", client.Responder{Harness: "pi", Dir: t.TempDir()})
	if err != nil {
		t.Fatal(err)
	}
	t.Setenv(client.ReplySessionEnv, owner.Handle)
	t.Setenv("AGENTNET_REPLY_SESSION_HOME", home)
	if _, room, err := roomAskFrom(a, a.Address, ""); !room || !errors.Is(err, client.ErrAmbiguousSession) {
		t.Fatalf("agy inside Pi without --from-agent: room=%v %v", room, err)
	}
	if via, _, err := roomAskFrom(a, a.Address, pi.ID); err != nil || via.session != "pi/s1" {
		t.Fatalf("agy inside Pi --from-agent pi: %q %v", via.session, err)
	}
	if via, _, err := roomAskFrom(a, a.Address, agy.ID); err != nil || via.session != "agy/agy-conversation-1" {
		t.Fatalf("agy inside Pi --from-agent agy: %q %v", via.session, err)
	}
}

// An Antigravity session cannot connect a chat as the person.
func TestChatPersonOnlyRefusesAgySession(t *testing.T) {
	for _, k := range append(client.SessionEnvNames(), "CLAUDECODE", client.ReplySessionEnv) {
		t.Setenv(k, "")
	}
	t.Setenv(client.AgySessionEnv, "agy-conversation-1")
	if err := chatPersonOnly("a chat"); err == nil || !strings.Contains(err.Error(), client.AgySessionEnv) {
		t.Fatalf("agy session connected a chat: %v", err)
	}
}
