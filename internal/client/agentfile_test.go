package client

import (
	"bytes"
	"crypto/sha256"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/misunders2d/agentnet/internal/envelope"
	"github.com/misunders2d/agentnet/internal/protocol"
)

func TestRunFileBudgetKeepsSmallGrantAndOffersExactFetch(t *testing.T) {
	oldBytes, oldContext := maxRunBytes, agentContextBytes
	maxRunBytes, agentContextBytes = 56<<10, 400
	t.Cleanup(func() { maxRunBytes, agentContextBytes = oldBytes, oldContext })
	w, conv, _, stopBob := agentWorld(t)
	dir := t.TempDir()
	author := w.alice.Self().Fingerprint()
	send := func(name, body string, data []byte) (protocol.GrantRef, string) {
		t.Helper()
		path := filepath.Join(dir, name)
		if err := os.WriteFile(path, data, 0600); err != nil {
			t.Fatal(err)
		}
		sent, err := w.alice.SendConv(tctx(t), conv, ConvOutgoing{Body: body, Files: []OutgoingFile{{Path: path}}})
		if err != nil {
			t.Fatal(err)
		}
		eventually(t, name+" delivered", func() bool { return inboxCount(t, w.bob, `id=?`, sent.ID) == 1 })
		return protocol.GrantRef{LID: sent.LID, Fingerprint: author}, fmt.Sprintf("%x", sha256.Sum256(data))
	}
	olderText := strings.Repeat("older selected message body ", 50)
	small, _ := send("review.md", olderText, bytes.Repeat([]byte("# Review notes!\n"), 1280))
	largeBytes := bytes.Repeat([]byte{0x87}, 32<<10)
	large, digest := send("large.bin", "large export", largeBytes)
	newest, _ := send("newest.bin", "recent export", bytes.Repeat([]byte{0x91}, 32<<10))
	private, privateDigest := send("private.bin", "older file without a grant", []byte("not shared"))
	pid := participate(t, w, conv, []string{small.LID, large.LID, newest.LID}, nil)
	q, err := w.alice.AskAgent(tctx(t), pid, envelope.KindQuestion, "read the shared review")
	if err != nil {
		t.Fatal(err)
	}
	eventually(t, "request delivered", func() bool { return inboxCount(t, w.bob, `id=? AND state=?`, q.ID, stateAgentWaiting) == 1 })
	stopBob()
	j := claimFileRun(t, w.bob, q.ID)
	j.run = w.bob.newRun(j, false)
	t.Cleanup(func() { _ = j.run.remove() })
	prompt, err := w.bob.agentPrompt(j, &Responder{}, "", promptLead{}, tctx(t))
	if err != nil {
		t.Fatal(err)
	}
	if len(j.run.in) != 2 || !strings.HasSuffix(j.run.in[0], "-review.md") || !strings.HasSuffix(j.run.in[1], "-newest.bin") || strings.Contains(prompt, olderText) {
		t.Fatalf("staged %v, prompt %s", j.run.in, prompt)
	}
	for _, want := range []string{`"large.bin" (32768 bytes`, "from message " + large.LID + " omitted", "byte limit would be exceeded", "agentnet room file " + large.LID + " " + author + " " + digest, "This run has no final-reply attachment folder."} {
		if !strings.Contains(prompt, want) {
			t.Fatalf("missing %q in %s", want, prompt)
		}
	}
	if strings.Contains(prompt, "private.bin") || strings.Contains(prompt, private.LID) {
		t.Fatal("ungranted file appeared in prompt", prompt)
	}
	desktopJob := j
	desktopJob.run = nil
	desktop, err := w.bob.agentPrompt(desktopJob, &Responder{Harness: ClaudeChatHarness, Chat: &ClaudeChat{}}, "", promptLead{}, tctx(t))
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(desktop, `Selected file "large.bin"`) || strings.Contains(desktop, "agentnet room file") {
		t.Fatalf("desktop prompt should name the omitted file without offering a bound fetch:\n%s", desktop)
	}
	attempt := int(j.nativeAttempt)
	r, err := w.bob.OpenRunFile(tctx(t), j.ID, attempt, large, digest)
	if err != nil {
		t.Fatal(err)
	}
	got, err := io.ReadAll(r)
	r.Close()
	if err != nil || !bytes.Equal(got, largeBytes) {
		t.Fatalf("fetched %d bytes, %v", len(got), err)
	}
	for _, request := range []struct {
		ref     protocol.GrantRef
		digest  string
		attempt int
	}{
		{private, privateDigest, attempt},
		{large, privateDigest, attempt},
		{large, digest, attempt + 1},
	} {
		if r, err = w.bob.OpenRunFile(tctx(t), j.ID, request.attempt, request.ref, request.digest); !errors.Is(err, errRunFileScope) || r != nil {
			t.Fatalf("out-of-scope fetch returned %v, %v for %+v", r, err, request)
		}
	}
}

func TestRunFileGroupTopicScope(t *testing.T) {
	w, _, group, stops := groupTurnsFixture(t)
	conv := group.State.Conv
	if err := w.bob.Approve(w.alice.Address); err != nil {
		t.Fatal(err)
	}
	data := []byte("# Topic review\n")
	path := filepath.Join(t.TempDir(), "review.md")
	if err := os.WriteFile(path, data, 0600); err != nil {
		t.Fatal(err)
	}
	send := func(topic string) (protocol.GrantRef, string) {
		t.Helper()
		sent, err := w.alice.SendConv(tctx(t), conv, ConvOutgoing{Body: "review file", Topic: topic, Files: []OutgoingFile{{Path: path}}})
		if err != nil {
			t.Fatal(err)
		}
		author := w.alice.Self().Fingerprint()
		eventually(t, "group host received file turn", func() bool { return inboxCount(t, w.bob, `conv=? AND lid=?`, conv, sent.LID) == 1 })
		m, n := convMsg(t, w.alice, conv, func(m ConvMessage) bool { return m.LID == sent.LID })
		if n != 1 {
			t.Fatalf("sender sees %d copies of file turn", n)
		}
		return protocol.GrantRef{LID: sent.LID, Fingerprint: author}, m.Topic
	}
	selected, topic := send("new")
	p := participate(t, w, conv, []string{selected.LID}, nil)
	other, _ := send("") // same attached bytes, different admitted topic
	var seen bool
	if err := w.bob.store.db.QueryRow(`SELECT EXISTS(SELECT 1 FROM room_context WHERE conv=? AND pid=? AND lid=? AND fingerprint=?)`, conv, p, other.LID, other.Fingerprint).Scan(&seen); err != nil || !seen {
		t.Fatalf("outside topic file must still be admitted to the group participation, got %v, %v", seen, err)
	}
	q, err := w.alice.AskAgentInTopic(tctx(t), p, envelope.KindQuestion, "read this topic", topic, nil)
	if err != nil {
		t.Fatal(err)
	}
	var id string
	eventually(t, "topic request ready", func() bool {
		return w.bob.store.db.QueryRow(`SELECT id FROM inbox WHERE conv=? AND lid=? AND state=?`, conv, q.LID, stateAgentWaiting).Scan(&id) == nil
	})
	stops[w.bob]()
	j := claimFileRun(t, w.bob, id)
	digest := fmt.Sprintf("%x", sha256.Sum256(data))
	r, err := w.bob.OpenRunFile(tctx(t), id, int(j.nativeAttempt), selected, digest)
	if err != nil {
		t.Fatal(err)
	}
	got, err := io.ReadAll(r)
	r.Close()
	if err != nil || !bytes.Equal(got, data) {
		t.Fatalf("fetched %q, %v", got, err)
	}
	if r, err = w.bob.OpenRunFile(tctx(t), id, int(j.nativeAttempt), other, digest); !errors.Is(err, errRunFileScope) || r != nil {
		t.Fatalf("cross-topic fetch returned %v, %v", r, err)
	}
}

func claimFileRun(t *testing.T, a *Agent, id string) job {
	t.Helper()
	j := claimAt(t, a, id)
	// The worker loads the attempt from the running row before launch and
	// exports it to the native harness. Exercise the same binding here.
	if err := a.store.db.QueryRow(`SELECT attempts FROM inbox WHERE id=? AND state=?`, id, stateRunning).Scan(&j.nativeAttempt); err != nil || j.nativeAttempt < 1 {
		t.Fatalf("running attempt %d, %v", j.nativeAttempt, err)
	}
	return j
}
