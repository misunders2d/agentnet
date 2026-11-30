package main

import (
	"bytes"
	"context"
	"io"
	"strings"
	"testing"

	"github.com/misunders2d/agentnet/internal/client"
)

func TestRoomHelpExplainsAgentRun(t *testing.T) {
	for _, tc := range []struct {
		subcommand string
		want       []string
	}{
		{"", []string{
			"your chat, current topic (title and ID)", "roster with participation PIDs", "agentnet dm agents CONV",
			"agentnet room topics --pid PID", "agentnet room send --pid PID --topic ID TEXT", "Omit --topic to use the request's topic",
			"out/ folder, put regular files", "AgentNet attaches them to the completed reply.", "A path in the reply delivers no file.",
			`Before saying "done" or "готово"`, "If the prompt gives no out/ path, automatic final-reply attachments are unavailable",
			"agentnet room ask --pid PID --kind task|question TEXT", "wait for its correlated reply", "only draws attention and starts no work",
			"agentnet room file MESSAGE_LID AUTHOR_KEY SHA256", "Look for the filename under selected files in the prompt",
			"Look up topic IDs, roster PIDs and files before asking a person", "Ask people for missing business information or decisions",
		}},
		{"send", []string{"agentnet room topics --pid PID", "Omit --topic to use the request's topic", `--topic="" to choose Main`, "out/ folder", "only draws attention and starts no work"}},
		{"topics", []string{"List topic IDs, titles and states", "Use your own PID from the run prompt"}},
		{"ask", []string{"agentnet room ask --pid PID [--kind task|question] TEXT", "other active agent's exact roster PID", "waits for the correlated reply"}},
		{"wait", []string{"agentnet room wait REQUEST_ID", "Reads local stored replies only"}},
		{"file", []string{"agentnet room file MESSAGE_LID AUTHOR_KEY SHA256", "omitted attachment by filename", "raw bytes to stdout", "> PATH"}},
	} {
		args := []string{"room"}
		if tc.subcommand != "" {
			args = append(args, tc.subcommand)
		}
		args = append(args, "--help")
		if !wantsHelp(args) {
			t.Fatalf("help not recognized for %v", args)
		}
		var out bytes.Buffer
		if err := printHelp(&out, args); err != nil {
			t.Fatal(err)
		}
		help := strings.Join(strings.Fields(out.String()), " ")
		for _, want := range tc.want {
			if !strings.Contains(help, want) {
				t.Errorf("%v lacks %q", args, want)
			}
		}
	}
}

func TestRoomSendWithoutIncomingRequest(t *testing.T) {
	a, b, _, conv, wait := dmWorld(t)
	if err := a.SetResponder(&client.Responder{Harness: "claude", Dir: t.TempDir()}); err != nil {
		t.Fatal(err)
	}
	p, err := a.InviteAgent(context.Background(), conv, a.Address, nil, nil, "")
	if err != nil || !p.Claimable() {
		t.Fatalf("own active agent: %+v %v", p, err)
	}
	runEnv(t, "1", "", "", "")
	t.Setenv(client.RoomRequestEnv, "")
	var out bytes.Buffer
	if err := runRoom(context.Background(), a, []string{"send", "--pid", p.PID, "Proactive CLI update"}, &out); err != nil {
		t.Fatal(err)
	}
	if len(strings.Fields(out.String())) < 2 || strings.Contains(out.String(), "Note:") {
		t.Fatalf("unexpected untagged send receipt: %s", &out)
	}
	wait("ordinary agent message", func() bool {
		msgs, err := b.ConversationMessages(conv)
		if err != nil {
			return false
		}
		for _, m := range msgs {
			if m.Body == "Proactive CLI update" {
				return m.VerifiedAgent && m.PID == p.PID && m.ReplyTo == ""
			}
		}
		return false
	})
	if err := b.SetResponder(&client.Responder{Harness: "codex", Dir: t.TempDir()}); err != nil {
		t.Fatal(err)
	}
	peer, err := a.InviteAgent(context.Background(), conv, b.Address, nil, nil, "")
	if err != nil {
		t.Fatal(err)
	}
	wait("peer invitation reaches its host", func() bool {
		part, err := b.Participation(peer.PID)
		return err == nil && part.State == client.PartInvited
	})
	if _, err := b.AcceptParticipation(context.Background(), peer.PID); err != nil {
		t.Fatal(err)
	}
	wait("peer acceptance reaches sender", func() bool {
		part, err := a.Participation(peer.PID)
		return err == nil && part.Claimable()
	})
	out.Reset()
	if err := runRoom(context.Background(), a, []string{"send", "--pid", p.PID, "[@Codex](agentnet:agent/" + peer.PID + ") update"}, &out); err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(out.String(), "\nNote: agent tags in chat updates start no work.") || !strings.Contains(out.String(), "agent PID "+peer.PID+" in this chat, use its exact tag in your final reply.") {
		t.Fatalf("missing DM handoff advice: %s", &out)
	}
	t.Setenv(replyBindingEnv, "exact-delegated-binding")
	if err := runRoom(context.Background(), nil, []string{"send", "--pid", p.PID, "escape binding"}, &out); err == nil || !strings.Contains(err.Error(), refusedText) {
		t.Fatalf("delegated routing escaped: %v", err)
	}
}

func TestP6RoomCLIRequiresRunningRequest(t *testing.T) {
	t.Setenv(client.RoomRequestEnv, "")
	for _, args := range [][]string{{"ask", "--pid", "unused", "question"}, {"wait", "unused"}} {
		err := runRoom(context.Background(), nil, args, io.Discard)
		if err == nil || !strings.Contains(err.Error(), "running group agent request") {
			t.Fatalf("%v: %v", args, err)
		}
	}
}

func TestRoomFileCLIRequiresBoundNativeRun(t *testing.T) {
	args := []string{"file", strings.Repeat("a", 32), strings.Repeat("b", 64), strings.Repeat("c", 64)}
	t.Setenv(client.AgentRequestEnv, strings.Repeat("d", 32))
	t.Setenv(client.AgentAttemptEnv, "1")
	for _, binding := range []string{"", "delegated"} {
		if binding == "" {
			runEnv(t, "", "", "", "")
		} else {
			runEnv(t, "1", "", "", binding)
		}
		var out bytes.Buffer
		if err := runRoom(context.Background(), nil, args, &out); err == nil || !strings.Contains(err.Error(), "current admitted native agent request") || out.Len() != 0 {
			t.Fatalf("unbound file command returned %q, %v", &out, err)
		}
	}
}
