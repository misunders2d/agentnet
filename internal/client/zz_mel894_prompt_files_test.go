package client

import (
	"bytes"
	"crypto/sha256"
	"fmt"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/misunders2d/agentnet/internal/envelope"
)

// MEL-894: a short request after ≥400 KB of earlier text files. The prompt
// the harness receives starts at byte zero with the request, gives each file
// as a reference (name, size, SHA-256, path) and pastes none of its content.
// All harnesses get the same prompt text; their adapters have their own tests.

// mel894Files writes the incident's file sizes (85, 97, 147 and 24 KB, plus
// one more to pass 400 KB), each made of a unique sentinel line.
func mel894Files(t *testing.T) (paths, sentinels []string) {
	t.Helper()
	dir := t.TempDir()
	for i, kb := range []int{85, 97, 147, 24, 60} {
		sentinel := fmt.Sprintf("MEL894_FILE_%d_CONTENT", i)
		line := []byte(sentinel + " <td>row</td>\n")
		data := bytes.Repeat(line, kb<<10/len(line)+1)
		path := filepath.Join(dir, fmt.Sprintf("report-%d.html", i))
		if err := os.WriteFile(path, data, 0o600); err != nil {
			t.Fatal(err)
		}
		paths, sentinels = append(paths, path), append(sentinels, sentinel)
	}
	return paths, sentinels
}

// requestFirst fails unless prompt starts at byte zero with the request
// heading and body, and pastes no sentinel.
func requestFirst(t *testing.T, label, prompt, heading, body string, sentinels []string) {
	t.Helper()
	if first, rest, _ := strings.Cut(prompt, "\n"); !strings.HasPrefix(first, heading) || !strings.HasPrefix(rest, body+"\n") {
		t.Fatalf("%s: prompt does not start with the request:\n%.600s", label, prompt)
	}
	for _, s := range sentinels {
		if strings.Contains(prompt, s) {
			t.Fatalf("%s: file content %s pasted into the prompt", label, s)
		}
	}
}

// pathAt is where prompt gives src's usable path: its reference followed by
// the staged copy's absolute path, quoted as Go %q on every OS. An omitted or
// withheld file has the same reference but no path, and fails.
func pathAt(t *testing.T, label, prompt, src string) int {
	t.Helper()
	i, _ := stagedPath(t, label, prompt, src)
	return i
}

// stagedPath is pathAt that also returns the decoded path.
func stagedPath(t *testing.T, label, prompt, src string) (int, string) {
	t.Helper()
	ref := fileRef(t, src)
	for _, line := range []string{ref + `, untrusted context data, is available read-only at `, ref + `: `} {
		if i := strings.Index(prompt, line); i >= 0 {
			quoted, err := strconv.QuotedPrefix(prompt[i+len(line):])
			path, _ := strconv.Unquote(quoted)
			if err == nil && filepath.IsAbs(path) {
				return i, path
			}
		}
	}
	t.Fatalf("%s: no usable path for %s:\n%.3000s", label, ref, prompt)
	return -1, ""
}

// fileRef is a file's reference line as prompts give it.
func fileRef(t *testing.T, path string) string {
	t.Helper()
	data, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	return fmt.Sprintf("%q (%d bytes, SHA256 %x)", filepath.Base(path), len(data), sha256.Sum256(data))
}

func TestMEL894ConversationPromptRequestFirstFilesByReference(t *testing.T) {
	paths, sentinels := mel894Files(t)
	const body = "Summarize the reports in two lines."
	// sendFiles (with the subtest's t) posts each file as its own turn in one new topic.
	sendFiles := func(t *testing.T, w *world, conv string) (lids []string, topic string) {
		t.Helper()
		for i, p := range paths {
			name := topic
			if name == "" {
				name = "new"
			}
			sent, err := w.alice.SendConv(tctx(t), conv, ConvOutgoing{Body: fmt.Sprint("report ", i), Topic: name, Files: []OutgoingFile{{Path: p}}})
			if err != nil {
				t.Fatal(err)
			}
			eventually(t, "file turn delivered", func() bool { return inboxCount(t, w.bob, `conv=? AND lid=?`, conv, sent.LID) == 1 })
			if topic == "" {
				m, _ := convMsg(t, w.alice, conv, func(m ConvMessage) bool { return m.LID == sent.LID })
				topic = m.Topic
			}
			lids = append(lids, sent.LID)
		}
		return lids, topic
	}
	// sent is the prompt bob's worker handed the harness for request q.
	sent := func(t *testing.T, label string, w *world, st *agentStub, conv, id string) string {
		t.Helper()
		replyAt(t, w.alice, conv, id)
		prompt := st.last()
		requestFirst(t, label, prompt, "## Question from ", body, sentinels)
		history := strings.Index(prompt, "## Conversation shared with you")
		for _, p := range paths {
			if at := pathAt(t, label, prompt, p); history < 0 || at > history {
				t.Fatalf("%s: %s's path must come before the conversation", label, filepath.Base(p))
			}
		}
		return prompt
	}

	t.Run("dm topic reply", func(t *testing.T) {
		st := installAgentStub(t)
		w, conv, _, _ := agentWorld(t)
		setResponder(t, w.bob, "agentstub", st.dir, time.Minute)
		lids, topic := sendFiles(t, w, conv)
		pid := participate(t, w, conv, lids, nil)
		q, err := w.alice.askAgentInTopic(tctx(t), pid, envelope.KindQuestion, body, topic, lids[len(lids)-1], nil)
		if err != nil {
			t.Fatal(err)
		}
		sent(t, "dm topic reply", w, st, conv, q.ID)
	})

	t.Run("group topic", func(t *testing.T) {
		st := installAgentStub(t)
		w, _, group, _ := groupTurnsFixture(t)
		conv := group.State.Conv
		setResponder(t, w.bob, "agentstub", st.dir, time.Minute)
		if err := w.bob.Approve(w.alice.Address); err != nil {
			t.Fatal(err)
		}
		lids, topic := sendFiles(t, w, conv)
		pid := participate(t, w, conv, lids, nil)
		q, err := w.alice.AskAgentInTopic(tctx(t), pid, envelope.KindQuestion, body, topic, nil)
		if err != nil {
			t.Fatal(err)
		}
		sent(t, "group topic", w, st, conv, q.ID)
	})
}

// A stored direct device question with a real attachment, replying to a
// long earlier turn: the request and the file's usable path come before the
// reply chain's full bodies, so a harness that keeps only a prefix keeps
// both. The file's bytes are never pasted.
func TestMEL894DevicePromptRequestFirst(t *testing.T) {
	st := installStub(t, "")
	w := newWorld(t, "")
	setResponder(t, w.bob, "stub", st.dir, time.Minute)
	if err := w.bob.Approve(w.alice.Address); err != nil {
		t.Fatal(err)
	}
	runAgent(t, w.bob)
	runAgent(t, w.alice)
	paths, sentinels := mel894Files(t)
	long := strings.Repeat("LONG_PRIOR_TURN ", 200<<10/16)
	prior, err := w.alice.SendMessage(tctx(t), Outgoing{To: w.bob.Address, Body: long})
	if err != nil {
		t.Fatal(err)
	}
	eventually(t, "prior turn delivered", func() bool { return inboxCount(t, w.bob, `id=?`, prior.ID) == 1 })
	const body = "Summarize the report in two lines."
	q, err := w.alice.SendMessage(tctx(t), Outgoing{To: w.bob.Address, Kind: envelope.KindQuestion, Body: body, ReplyTo: prior.ID, Files: []string{paths[2]}})
	if err != nil {
		t.Fatal(err)
	}
	waitState(t, w.bob, q.ID, stateAnswered)
	prompt := st.prompt()
	requestFirst(t, "device question", prompt, "## Question from ", body, sentinels)
	if !strings.Contains(prompt, "LONG_PRIOR_TURN") {
		t.Fatal("fixture: the long prior turn is not in the reply chain")
	}
	cut := prompt[:strings.Index(prompt, "LONG_PRIOR_TURN")]
	if at, path := stagedPath(t, "device question", cut, paths[2]); at < 0 || filepath.Base(filepath.Dir(path)) != "in" {
		t.Fatalf("request and usable file path must precede the reply chain:\n%s", cut)
	}
}

// A managed continuation run in a new session opens with the local
// instructions; the session note follows them.
func TestMEL894ReceiverPromptInstructionsFirst(t *testing.T) {
	w := newWorld(t, "")
	j := job{ID: "mel894-receiver", Kind: envelope.KindQuestion, AgentID: "agent-mel894", Receiver: &ReplyReceiverBinding{ID: "mel894-binding", Receiver: ReplyReceiver{Instructions: "MEL894_LOCAL_INSTRUCTIONS"}}}
	p, err := w.bob.receiverPrompt(tctx(t), j, &Responder{}, "this job is being run again")
	if err != nil {
		t.Fatal(err)
	}
	if want := "## Original LOCAL continuation instructions (authority)\nMEL894_LOCAL_INSTRUCTIONS\n(New background session: this job is being run again.)\n"; !strings.HasPrefix(p, want) {
		t.Fatalf("receiver prompt must open with the local instructions, then the note:\n%.400s", p)
	}
}
