package client

import (
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"slices"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/misunders2d/agentnet/internal/envelope"
	"github.com/misunders2d/agentnet/internal/protocol"
)

// cliBuild is the one real agentnet CLI of this test process, built on first
// use for the tests whose harnesses call it, and never changed.
var cliBuild struct {
	once     sync.Once
	env      []string // TestMain's: the first caller varies and may change its own
	dir, bin string
	sum      [sha256.Size]byte
	err      error
}

func agentnetCLI(t *testing.T) string {
	t.Helper()
	b := &cliBuild
	b.once.Do(func() {
		if b.dir, b.err = os.MkdirTemp("", "agentnet-client-cli-"); b.err != nil {
			return
		}
		b.bin = filepath.Join(b.dir, "agentnet")
		if runtime.GOOS == "windows" {
			b.bin += ".exe"
		}
		build := exec.Command("go", "build", "-buildvcs=false", "-o", b.bin, "./cmd/agentnet")
		build.Dir = "../.."
		build.Env = b.env
		if out, err := build.CombinedOutput(); err != nil {
			b.err = fmt.Errorf("CLI build: %v\n%s", err, out)
			return
		}
		b.sum, b.err = cliSum(b.bin)
	})
	if b.err != nil {
		t.Fatal(b.err)
	}
	return b.bin
}

func cliSum(path string) ([sha256.Size]byte, error) {
	data, err := os.ReadFile(path)
	return sha256.Sum256(data), err
}

// finishAgentnetCLI (TestMain, after the tests) fails the run when the shared
// CLI changed or its directory gained files, then removes it.
func finishAgentnetCLI() error {
	b := &cliBuild
	if b.dir == "" {
		return nil
	}
	defer os.RemoveAll(b.dir)
	entries, err := os.ReadDir(b.dir)
	if err != nil {
		return err
	}
	if len(entries) != 1 || entries[0].Name() != filepath.Base(b.bin) {
		var names []string
		for _, e := range entries {
			names = append(names, e.Name())
		}
		return fmt.Errorf("shared agentnet CLI directory changed: %v", names)
	}
	if b.err == nil {
		sum, err := cliSum(b.bin)
		if err != nil {
			return err
		}
		if sum != b.sum {
			return errors.New("shared agentnet CLI changed")
		}
	}
	return nil
}

func TestRoomTopicsAndFileSendFromBoundGroupRequest(t *testing.T) {
	stub := installAgentStub(t)
	stub.mode("gate")
	dir := t.TempDir()
	bin := agentnetCLI(t)
	w, _, packet, _ := groupTurnsFixture(t)
	host, conv := w.bob, packet.State.Conv
	setResponder(t, host, "agentstub", stub.dir, time.Minute)
	topic, other := protocol.NewID(), protocol.NewID()
	for id, body := range map[string]string{topic: "Earlier radar discussion", other: "UNGRANTED_EARLIER_TEXT"} {
		sent, err := w.alice.SendConv(tctx(t), conv, ConvOutgoing{Body: body, Topic: id})
		if err != nil {
			t.Fatal(err)
		}
		eventually(t, "original topic turn held on host", func() bool {
			return inboxCount(t, host, "lid=?", sent.LID) == 1
		})
	}
	broad := p6Member(t, w.alice, host, conv)
	narrow, err := w.alice.InviteAgentInScope(tctx(t), conv, host.Address, "", nil, nil, "", &topic)
	if err != nil {
		t.Fatal(err)
	}
	eventually(t, "scoped invitation", func() bool { return pollState(t, host, narrow.PID).State == PartInvited })
	if _, err = host.AcceptParticipation(tctx(t), narrow.PID); err != nil {
		t.Fatal(err)
	}
	eventually(t, "scoped acceptance", func() bool { return stateAt(t, w.alice, narrow.PID).Claimable() })
	if _, err := w.alice.RenameSharedTopic(tctx(t), conv, topic, "Radar ads"); err != nil {
		t.Fatal(err)
	}
	eventually(t, "shared title held on host", func() bool {
		title, _, err := host.SharedTopicTitle(conv, topic)
		return err == nil && title.Title == "Radar ads"
	})
	start := func(pid string) (ConvSent, int) {
		t.Helper()
		req, err := w.alice.AskAgentInTopic(tctx(t), pid, envelope.KindQuestion, "Please post a report here", topic, nil)
		if err != nil {
			t.Fatal(err)
		}
		waitState(t, host, req.LID, stateAwaiting)
		if err := host.Accept(req.LID); err != nil {
			t.Fatal(err)
		}
		waitState(t, host, req.LID, stateRunning)
		var attempt int
		if err := host.store.db.QueryRow(`SELECT attempts FROM inbox WHERE id=?`, req.LID).Scan(&attempt); err != nil {
			t.Fatal(err)
		}
		return req, attempt
	}
	run := func(req ConvSent, attempt int, args ...string) ([]byte, error) {
		t.Helper()
		cmd := exec.CommandContext(t.Context(), bin, append([]string{"--home", host.home, "room"}, args...)...)
		cmd.Env = append(cmd.Environ(), BackgroundEnv+"=1", AgentRequestEnv+"="+req.LID, AgentAttemptEnv+"="+strconv.Itoa(attempt))
		return cmd.CombinedOutput()
	}
	readTopics := func(req ConvSent, attempt int, pid string) []RoomTopic {
		t.Helper()
		out, err := run(req, attempt, "topics", "--pid", pid, "--json")
		var topics []RoomTopic
		if err != nil {
			t.Fatalf("room topics: %v\n%s", err, out)
		}
		if err := json.Unmarshal(out, &topics); err != nil {
			t.Fatalf("room topics JSON: %v\n%s", err, out)
		}
		return topics
	}
	req, attempt := start(broad.PID)
	visible := RoomTopic{ID: topic, Title: "Radar ads", State: TopicActive}
	if out, err := run(req, attempt, "send", "--help"); err != nil || !strings.Contains(string(out), "agentnet room topics --pid PID") {
		t.Fatalf("room send help lacks topic discovery: %v\n%s", err, out)
	}
	topics := readTopics(req, attempt, broad.PID)
	if len(topics) != 2 || !slices.Contains(topics, visible) || !slices.ContainsFunc(topics, func(t RoomTopic) bool {
		return t.ID == other && t.Title == "Untitled topic"
	}) {
		t.Fatalf("whole-chat topic metadata: %+v", topics)
	}
	if out, err := run(req, attempt, "topics", "--pid", broad.PID); err != nil || !strings.Contains(string(out), topic+"\tactive\t\"Radar ads\"") {
		t.Fatalf("plain room topic list: %v\n%s", err, out)
	}
	if out, err := run(req, attempt, "topics", "--pid", narrow.PID); err == nil {
		t.Fatalf("another participation substituted into the run: %s", out)
	}
	if out, err := run(req, attempt+1, "topics", "--pid", broad.PID); err == nil {
		t.Fatalf("stale attempt listed topics: %s", out)
	}
	eventually(t, "prompt reaches the agent", func() bool {
		return strings.Contains(stub.last(), "Please post a report here")
	})
	prompt := stub.last()
	for _, want := range []string{
		`Current chat: group "` + packet.State.Title + `" (ID ` + conv + `).`,
		`Current topic: "Radar ads" (ID ` + topic + `).`,
		"Your participation PID: " + broad.PID,
		"(PID " + narrow.PID + ", host device ",
		"agentnet room topics --pid " + broad.PID,
		"agentnet room send --pid " + broad.PID + " --topic ID TEXT",
		"Omit --topic to use the request's topic. Add --file PATH before TEXT",
		"agentnet room ask --pid PID --kind task TEXT",
		"agentnet room ask --pid PID --kind question TEXT",
		"Use the other agent's exact roster PID.",
		"agentnet room file MESSAGE_LID AUTHOR_KEY SHA256",
		"Use your tools to look up topic IDs, roster PIDs and files before asking a person.",
		"For reviews, open the relevant evidence and cite specific findings and gaps.",
		"Ask people for missing business information or decisions.",
	} {
		if !strings.Contains(prompt, want) {
			t.Errorf("group prompt lacks %q", want)
		}
	}
	if strings.Count(prompt, "only draw attention and start no work") != 1 {
		t.Error("group prompt should explain plain tags once")
	}
	file := filepath.Join(dir, "radar.txt")
	const report = "synthetic radar report"
	if err := os.WriteFile(file, []byte(report), 0o600); err != nil {
		t.Fatal(err)
	}
	if out, err := run(req, attempt, "send", "--pid", broad.PID, "--file", file, "Report attached"); err != nil {
		t.Fatalf("implicit topic file send: %v\n%s", err, out)
	}
	if out, err := run(req, attempt, "send", "--pid", broad.PID, "--topic", other, "Explicit override"); err != nil {
		t.Fatalf("explicit topic send: %v\n%s", err, out)
	}
	if _, err := host.codexRoomTool(tctx(t), req.LID, json.RawMessage(`{"action":"send","text":"Native update"}`)); err != nil {
		t.Fatal(err)
	}
	for body, want := range map[string]string{"Report attached": topic, "Explicit override": other, "Native update": topic} {
		eventually(t, "signed agent turn arrives", func() bool {
			m, n := convMsg(t, w.alice, conv, func(m ConvMessage) bool { return m.Body == body })
			return n == 1 && m.Topic == want && m.VerifiedAgent && m.PID == broad.PID && m.ReplyTo == ""
		})
	}
	msg, _ := convMsg(t, w.alice, conv, func(m ConvMessage) bool { return m.Body == "Report attached" })
	r, f, err := w.alice.OpenFileFrom(tctx(t), "in", msg.ID, 0)
	if err != nil {
		t.Fatal(err)
	}
	if f.Name != "radar.txt" || string(readAll(t, r)) != report {
		t.Fatal("recipient attachment differs")
	}
	replyOut := filepath.Join(host.home, "runs", req.LID, "out")
	for _, want := range []string{
		"To attach files to your final reply, place them directly in " + strconv.Quote(replyOut),
		"paths named in your reply, are never sent.",
		`Before saying "done" or "готово" for a file request, verify the requested files are in that folder.`,
	} {
		if !strings.Contains(prompt, want) {
			t.Errorf("prompt lacks final-reply attachment guidance %q", want)
		}
	}
	if err := os.WriteFile(filepath.Join(replyOut, "answer.txt"), []byte(report), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(stub.log+".go", nil, 0o600); err != nil {
		t.Fatal(err)
	}
	answer := replyAt(t, w.alice, conv, req.LID)
	if answer.Topic != topic || answer.ReplyTo != req.LID || answer.Kind != envelope.KindAnswer ||
		!answer.VerifiedAgent || answer.PID != broad.PID || len(answer.Attachments) != 1 {
		t.Fatalf("answer and attachment were not linked to the request: %+v", answer)
	}
	r, f, err = w.alice.OpenFileFrom(tctx(t), "in", answer.ID, 0)
	if err != nil {
		t.Fatal(err)
	}
	if f.Name != "answer.txt" || string(readAll(t, r)) != report {
		t.Fatal("recipient answer attachment differs")
	}
	if err := os.Remove(stub.log + ".go"); err != nil {
		t.Fatal(err)
	}
	scopedReq, scopedAttempt := start(narrow.PID)
	if topics := readTopics(scopedReq, scopedAttempt, narrow.PID); !slices.Equal(topics, []RoomTopic{visible}) {
		t.Fatalf("topic-only invitation listed other topics: %+v", topics)
	}
	if out, err := run(scopedReq, scopedAttempt, "send", "--pid", narrow.PID, "--topic", other, "Outside scope"); err == nil {
		t.Fatalf("explicit send escaped topic scope: %s", out)
	}
	child, err := host.SendRoomAsk(tctx(t), scopedReq.LID, broad.PID, envelope.KindQuestion, "Check the report")
	if err != nil {
		t.Fatal(err)
	}
	if m, n := convMsg(t, host, conv, func(m ConvMessage) bool { return m.LID == child.LID }); n != 1 || m.Topic != topic {
		t.Fatalf("room ask topic = %q, want %q", m.Topic, topic)
	}
	if _, err := w.alice.DismissParticipation(tctx(t), narrow.PID); err != nil {
		t.Fatal(err)
	}
	eventually(t, "scoped participation dismissed", func() bool { return pollState(t, host, narrow.PID).State == PartDismissed })
	if out, err := run(scopedReq, scopedAttempt, "topics", "--pid", narrow.PID); err == nil {
		t.Fatalf("dismissed participation listed topics: %s", out)
	}
}
