package client

import (
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"

	"github.com/misunders2d/agentnet/internal/envelope"
	"github.com/misunders2d/agentnet/internal/protocol"
)

// An older granted message whose text did not fit, but whose file was
// staged (olderGrantedFiles), erased by its deletion after staging: the
// input boundary sees it.
func TestInputBoundaryOlderGrantedFileErased(t *testing.T) {
	old := agentContextBytes
	agentContextBytes = 400
	t.Cleanup(func() { agentContextBytes = old })
	w, conv, _, stopBob := agentWorld(t)
	path := filepath.Join(t.TempDir(), "older-notes.md")
	if err := os.WriteFile(path, []byte("# older notes\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	older, err := w.alice.SendConv(tctx(t), conv, ConvOutgoing{Body: strings.Repeat("older granted body ", 60), Files: []OutgoingFile{{Path: path}}})
	if err != nil {
		t.Fatal(err)
	}
	eventually(t, "older message delivered", func() bool { return inboxCount(t, w.bob, `id=?`, older.ID) == 1 })
	pid := participate(t, w, conv, []string{older.LID}, nil)
	q, err := w.alice.AskAgent(tctx(t), pid, envelope.KindQuestion, "read the older notes")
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
	var staged []string
	for _, p := range j.run.in {
		staged = append(staged, filepath.Base(p))
	}
	if !hasFile(staged, "older-notes.md") || strings.Contains(prompt, "older granted body older") {
		t.Fatalf("not an older granted file (staged %v):\n%s", staged, prompt)
	}
	if g, err := w.bob.checkPromptInput(j, j.run.check); err != nil || g.why != "" || g.gone {
		t.Fatalf("check before the deletion: %+v, %v", g, err)
	}
	if _, err := w.bob.store.db.Exec(`UPDATE inbox SET body='' WHERE id=?`, older.ID); err != nil {
		t.Fatal(err)
	}
	if g, err := w.bob.checkPromptInput(j, j.run.check); err != nil || !strings.Contains(g.why, older.ID) {
		t.Fatalf("check after the deletion: %+v, %v", g, err)
	}
}

// A device request whose sender binding changes after its prompt was
// built (here the asker's key awaits a change): the boundary sees it.
func TestInputBoundaryDeviceBindingChange(t *testing.T) {
	w := newWorld(t, "")
	persons(t, w.alice)
	ctx := tctx(t)
	if _, err := w.bob.sendKey(ctx, w.alice.Address); err != nil {
		t.Fatal(err)
	}
	fp := w.alice.Self().Fingerprint()
	j := job{ID: protocol.NewID(), From: w.alice.Address, Key: fp, Kind: envelope.KindQuestion, Body: "hi", nativeAttempt: 1}
	if _, err := w.bob.store.db.Exec(`INSERT INTO inbox(id,sender,ts,kind,body,received_at,state,attempts,verified_by) VALUES(?,?,0,?,?,unixepoch(),?,1,?)`, j.ID, j.From, j.Kind, j.Body, stateRunning, fp); err != nil {
		t.Fatal(err)
	}
	j.run = w.bob.newRun(j, false)
	t.Cleanup(func() { _ = j.run.remove() })
	if _, err := w.bob.promptWith(ctx, j, &Responder{}, "", promptLead{}); err != nil {
		t.Fatal(err)
	}
	if g, err := w.bob.checkPromptInput(j, j.run.check); err != nil || g.why != "" || g.gone {
		t.Fatalf("check before the change: %+v, %v", g, err)
	}
	if _, err := w.bob.store.db.Exec(`UPDATE peers SET pending=public WHERE address=?`, w.alice.Address); err != nil {
		t.Fatal(err)
	}
	if g, err := w.bob.checkPromptInput(j, j.run.check); err != nil || g.why != "who asks changed" {
		t.Fatalf("check after the change: %+v, %v", g, err)
	}
}

// An edit that lands after the last counted preparation: the run starts
// with the revision that preparation gave, which alone is carried, and the
// newer edit takes the post-start path (steered into the run, or here, the
// stub's turn having ended, its queued follow-up): delivered and answered.
func TestInputBoundaryEditAfterLastRebuildSteered(t *testing.T) {
	rebuilds := promptRebuilds
	promptRebuilds = 1 // two edits suffice: cheaper under -race
	t.Cleanup(func() { promptRebuilds = rebuilds })
	tw := warmedTurnWorld(t, "dm")
	log := watchLog(tw.host)
	var mu sync.Mutex
	checks := 0
	var asked job
	edits := map[int]string{}
	tw.host.promptHook = func(stage string, j job) {
		if stage != "check" || j.editOf != "" || !strings.HasPrefix(j.Body, "SECOND_TURN") {
			return
		}
		mu.Lock()
		defer mu.Unlock()
		checks++
		if checks <= promptRebuilds+1 {
			asked = j
			requestEdit(t, tw.host, tw.asker, j, fmt.Sprintf("SECOND_TURN_EDIT_%d", checks))
			edits[checks], _, _ = currentRequestEdit(tw.host.store.db, j.ID)
		}
	}
	// The steered edit's answer replies to the same request: two replies.
	if _, err := tw.asker.AskAgent(tctx(t), tw.pid, envelope.KindQuestion, "SECOND_TURN"); err != nil {
		t.Fatal(err)
	}
	eventually(t, "both edits settled", func() bool {
		mu.Lock()
		id := asked.ID
		mu.Unlock()
		if id == "" {
			return false
		}
		jobs := editJobs(t, tw.host, id)
		return len(jobs) == 2 && strings.HasPrefix(jobs[0], stateAnswered+" ") && strings.HasPrefix(jobs[1], stateAnswered+" ")
	})
	if p := tw.st.prompt(); strings.Count(p, "SECOND_TURN_EDIT_2") != 1 {
		t.Fatalf("the newer edit's native input:\n%s", p)
	}
	mu.Lock()
	defer mu.Unlock()
	if checks != promptRebuilds+1 || !log.has("prompt handed over after 2 preparations although the request was edited") {
		t.Fatalf("preparations %d:\n%s", checks, strings.Join(log.lines, "\n"))
	}
	if !log.has("request edit "+edits[1]+" handed over in the prompt") || log.has("request edit "+edits[2]+" handed over in the prompt") {
		t.Fatalf("carried at the handoff: want %s only:\n%s", edits[1], strings.Join(log.lines, "\n"))
	}
}

// A kept session lists a bounded number of its requests; a reply to one
// it no longer lists gets the full prompt.
func TestWarmAskedBounded(t *testing.T) {
	w := newWorld(t, "")
	ctx := tctx(t)
	fp := w.alice.Self().Fingerprint()
	j := job{ID: "device-turn", From: w.alice.Address, Key: fp, Kind: envelope.KindQuestion, Body: "next", ReplyTo: "asked-0"}
	var asked []string
	for i := range warmAskedMax + 6 {
		asked = append(asked, fmt.Sprintf("asked-%d", i))
	}
	j.run = &runDir{kept: &warmContext{asked: asked, binding: deviceBinding(j, w.bob.sender(ctx, j.From, j.Key, false))}}
	kept := w.bob.keepWarmContext(j)
	if len(kept.asked) != warmAskedMax || kept.asked[warmAskedMax-2] != j.ID {
		t.Fatalf("kept %d ids: %v", len(kept.asked), kept.asked)
	}
	if _, err := w.bob.deviceWarmPrompt(ctx, j, &Responder{}, "", promptLead{}, kept); !errors.Is(err, errWarmStale) {
		t.Fatalf("a reply to a request no longer listed: %v", err)
	}
}
