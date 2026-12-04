package client

import (
	"bytes"
	"crypto/sha256"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/misunders2d/agentnet/internal/envelope"
)

// MEL-894: a short request after ≥400 KB of earlier text files. Every
// prompt starts with the request, gives each file as a reference (name,
// size, SHA-256, path) and pastes none of its content. All harnesses get
// the same prompt text; their adapters are covered by their own tests.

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

// requestFirst fails unless prompt (after the worker's optional session
// note) starts with the request heading and body, and pastes no sentinel.
func requestFirst(t *testing.T, label, prompt, heading, body string, sentinels []string) {
	t.Helper()
	if strings.HasPrefix(prompt, "(New background session: ") {
		prompt = prompt[strings.Index(prompt, "\n\n")+2:]
	}
	if first, rest, _ := strings.Cut(prompt, "\n"); !strings.HasPrefix(first, heading) || !strings.HasPrefix(rest, body+"\n") {
		t.Fatalf("%s: prompt does not start with the request:\n%.600s", label, prompt)
	}
	for _, s := range sentinels {
		if strings.Contains(prompt, s) {
			t.Fatalf("%s: file content %s pasted into the prompt", label, s)
		}
	}
}

func TestMEL894ConversationPromptRequestFirstFilesByReference(t *testing.T) {
	paths, sentinels := mel894Files(t)
	const body = "Summarize the reports in two lines."
	refs := func(label, prompt string, j job) {
		t.Helper()
		requestFirst(t, label, prompt, "## Question from ", body, sentinels)
		for _, p := range paths {
			data, _ := os.ReadFile(p)
			want := fmt.Sprintf("%q (%d bytes, SHA256 %x)", filepath.Base(p), len(data), sha256.Sum256(data))
			if !strings.Contains(prompt, want) {
				t.Fatalf("%s: missing file reference %s", label, want)
			}
		}
		if files, history := strings.Index(prompt, "Selected file "), strings.Index(prompt, "## Conversation shared with you"); files < 0 || files > history {
			t.Fatalf("%s: file references must come before the conversation", label)
		}
		if strings.Contains(prompt, "This is a retry") {
			t.Fatalf("%s: first attempt worded as a retry", label)
		}
		_ = j.run.remove()
	}
	// sendFiles posts each file as its own turn in one new topic.
	sendFiles := func(w *world, conv string) (lids []string, topic string) {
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
	promptOf := func(a *Agent, id string) (string, job) {
		t.Helper()
		j := claimFileRun(t, a, id)
		j.run = a.newRun(j, false)
		prompt, err := a.agentPrompt(j, &Responder{}, "", tctx(t))
		if err != nil {
			t.Fatal(err)
		}
		return prompt, j
	}

	t.Run("dm topic and reply", func(t *testing.T) {
		w, conv, _, stopBob := agentWorld(t)
		lids, topic := sendFiles(w, conv)
		pid := participate(t, w, conv, lids, nil)
		q, err := w.alice.askAgentInTopic(tctx(t), pid, envelope.KindQuestion, body, topic, lids[len(lids)-1], nil)
		if err != nil {
			t.Fatal(err)
		}
		var id string
		eventually(t, "request ready", func() bool {
			return w.bob.store.db.QueryRow(`SELECT id FROM inbox WHERE conv=? AND lid=? AND state=?`, conv, q.LID, stateAgentWaiting).Scan(&id) == nil
		})
		stopBob()
		prompt, j := promptOf(w.bob, id)
		refs("dm topic reply", prompt, j)

		// A bare explicit retry (attempt 2, no continuation or helper
		// wake) says so in one line right under the request.
		if _, err := w.bob.store.db.Exec(`UPDATE inbox SET attempts=2 WHERE id=?`, id); err != nil {
			t.Fatal(err)
		}
		j.run = w.bob.newRun(j, false)
		defer j.run.remove()
		retry, err := w.bob.agentPrompt(j, &Responder{}, "", tctx(t))
		if err != nil {
			t.Fatal(err)
		}
		if !strings.HasPrefix(retry, "## Question from ") || !strings.Contains(retry, "\n"+body+"\nThis is a retry of a request that already ran: check what was already done and finish only what is left.\n") {
			t.Fatalf("retry line missing under the request:\n%.600s", retry)
		}
	})

	t.Run("group topic", func(t *testing.T) {
		w, _, group, stops := groupTurnsFixture(t)
		conv := group.State.Conv
		if err := w.bob.Approve(w.alice.Address); err != nil {
			t.Fatal(err)
		}
		lids, topic := sendFiles(w, conv)
		pid := participate(t, w, conv, lids, nil)
		q, err := w.alice.AskAgentInTopic(tctx(t), pid, envelope.KindQuestion, body, topic, nil)
		if err != nil {
			t.Fatal(err)
		}
		var id string
		eventually(t, "group request ready", func() bool {
			return w.bob.store.db.QueryRow(`SELECT id FROM inbox WHERE conv=? AND lid=? AND state=?`, conv, q.LID, stateAgentWaiting).Scan(&id) == nil
		})
		stops[w.bob]()
		prompt, j := promptOf(w.bob, id)
		refs("group topic", prompt, j)
	})
}

// A direct device request starts with the request too, before the bounded
// thread and any configured context file.
func TestMEL894DevicePromptRequestFirst(t *testing.T) {
	w := newWorld(t, "")
	paths, _ := mel894Files(t)
	const body = "Summarize the reports in two lines."
	fp := w.alice.Self().Fingerprint()
	prompt, err := w.bob.promptWith(tctx(t), job{ID: "q1", From: w.alice.Address, Key: fp, Kind: envelope.KindTask, Body: body}, &Responder{Context: paths[3:4]}, "")
	if err != nil {
		t.Fatal(err)
	}
	// The locally configured context file stays (capped by maxContext);
	// it is the owner's own setting, not a shared chat file.
	requestFirst(t, "device task", prompt, "## Task from ", body, nil)
	if strings.Index(prompt, "## Context: ") < strings.Index(prompt, body) {
		t.Fatal("configured context came before the request")
	}
}
