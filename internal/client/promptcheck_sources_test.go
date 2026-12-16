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

// A kept session keeps every request ID and logical ID across all of its
// turns without mutating prior snapshots: replies to the oldest turn (directly
// or via its outbox answer) stay warm, while unrelated replies or a changed
// binding still fall back as stale.
func TestWarmAskedUnbounded(t *testing.T) {
	w := newWorld(t, "")
	ctx := tctx(t)
	fp := w.alice.Self().Fingerprint()
	baseJob := job{From: w.alice.Address, Key: fp, Kind: envelope.KindQuestion}
	binding := deviceBinding(baseJob, w.bob.sender(ctx, baseJob.From, baseJob.Key, false))

	const turns = 105
	type turnIDs struct{ id, lid string }
	recorded := make([]turnIDs, turns)
	kept := &warmContext{binding: binding}
	var snap0, snap50 *warmContext
	for i := range turns {
		id := fmt.Sprintf("asked-id-%d", i)
		lid := fmt.Sprintf("asked-lid-%d", i)
		recorded[i] = turnIDs{id: id, lid: lid}
		if _, err := w.bob.store.db.Exec(
			`INSERT INTO inbox(id,lid,sender,ts,kind,body,received_at,state,verified_by) VALUES(?,?,?,?,?,?,unixepoch(),?,?)`,
			id, lid, w.alice.Address, i+1, envelope.KindQuestion, fmt.Sprintf("turn %d", i), stateAnswered, fp,
		); err != nil {
			t.Fatal(err)
		}
		j := job{ID: id, From: w.alice.Address, Key: fp, Kind: envelope.KindQuestion, Body: fmt.Sprintf("turn %d", i)}
		j.run = &runDir{kept: kept}
		kept = w.bob.keepWarmContext(j)
		if kept == nil {
			t.Fatalf("turn %d: nil kept context", i)
		}
		if i == 0 {
			snap0 = kept
		}
		if i == 50 {
			snap50 = kept
		}
	}
	if got := kept.asked.count(); got != turns*2 {
		t.Fatalf("kept %d ids, want %d", got, turns*2)
	}
	for i, r := range recorded {
		if !kept.asked.has(r.id) || !kept.asked.has(r.lid) {
			t.Fatalf("turn %d (%s/%s) missing from kept.asked", i, r.id, r.lid)
		}
	}
	// Earlier snapshots remain immutable across subsequent turns and branches.
	if !snap0.asked.has(recorded[0].id) || snap0.asked.has(recorded[1].id) || snap0.asked.has(recorded[turns-1].id) {
		t.Fatalf("snap0 mutated: has0=%v has1=%v hasLast=%v", snap0.asked.has(recorded[0].id), snap0.asked.has(recorded[1].id), snap0.asked.has(recorded[turns-1].id))
	}
	branch := snap50.asked.with("branch-id")
	if !branch.has(recorded[0].id) || !branch.has(recorded[50].lid) || !branch.has("branch-id") || branch.has(recorded[51].id) {
		t.Fatalf("branch snapshot mismatch: has0=%v has50=%v hasBranch=%v has51=%v",
			branch.has(recorded[0].id), branch.has(recorded[50].lid), branch.has("branch-id"), branch.has(recorded[51].id))
	}
	if snap50.asked.has("branch-id") || kept.asked.has("branch-id") {
		t.Fatalf("branch mutated prior or sibling snapshot")
	}

	// Outbox answers to the oldest turn (by id and by lid), plus unrelated rows.
	insertOutbox := func(id, replyTo string) {
		t.Helper()
		var rt any
		if replyTo != "" {
			rt = replyTo
		}
		if _, err := w.bob.store.db.Exec(
			`INSERT INTO outbox(id,recipient,recipient_fp,body,envelope,state,created_at,reply_to) VALUES(?,?,?,?,?,?,unixepoch(),?)`,
			id, w.alice.Address, fp, "answer", "{}", protocol.StateDelivered, rt,
		); err != nil {
			t.Fatal(err)
		}
	}
	insertOutbox("ans-oldest-id", recorded[0].id)
	insertOutbox("ans-oldest-lid", recorded[0].lid)
	insertOutbox("ans-unrelated", "not-in-session")
	insertOutbox("ans-no-reply", "")

	// Direct reply to oldest turn (id and lid) and reply via outbox answer stay warm.
	for _, tc := range []struct {
		name    string
		replyTo string
	}{
		{"direct_oldest_id", recorded[0].id},
		{"direct_oldest_lid", recorded[0].lid},
		{"via_answer_to_oldest_id", "ans-oldest-id"},
		{"via_answer_to_oldest_lid", "ans-oldest-lid"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			j := job{ID: "follow-" + tc.name, From: w.alice.Address, Key: fp, Kind: envelope.KindQuestion, Body: "follow-up", ReplyTo: tc.replyTo}
			j.run = &runDir{}
			prompt, err := w.bob.deviceWarmPrompt(ctx, j, &Responder{}, "", promptLead{}, kept)
			if err != nil {
				t.Fatalf("expected warm continuation for %s, got %v", tc.name, err)
			}
			if !strings.Contains(prompt, "This continues your session with them") {
				t.Fatalf("not a warm device prompt:\n%s", prompt)
			}
			// Preparation must not mutate the kept snapshot.
			if kept.asked.has(j.ID) || kept.asked.count() != turns*2 {
				t.Fatalf("preparation mutated kept.asked: has=%v count=%d", kept.asked.has(j.ID), kept.asked.count())
			}
		})
	}

	// Unrelated replies (direct or via outbox answer) remain stale.
	for _, replyTo := range []string{"unrelated-id", "ans-unrelated", "ans-no-reply"} {
		j := job{ID: "stale-" + replyTo, From: w.alice.Address, Key: fp, Kind: envelope.KindQuestion, Body: "next", ReplyTo: replyTo}
		j.run = &runDir{}
		if _, err := w.bob.deviceWarmPrompt(ctx, j, &Responder{}, "", promptLead{}, kept); !errors.Is(err, errWarmStale) {
			t.Fatalf("replyTo=%q: want errWarmStale, got %v", replyTo, err)
		}
	}

	// Changed binding remains stale even when replying directly to the oldest turn.
	badKey := job{ID: "bad-key", From: w.alice.Address, Key: "other-fp", Kind: envelope.KindQuestion, Body: "next", ReplyTo: recorded[0].id}
	badKey.run = &runDir{}
	if _, err := w.bob.deviceWarmPrompt(ctx, badKey, &Responder{}, "", promptLead{}, kept); !errors.Is(err, errWarmStale) {
		t.Fatalf("changed key: want errWarmStale, got %v", err)
	}
	// Session boundary: a fresh cold prompt starts with an empty asked set.
	cold := job{ID: "cold-turn", From: w.alice.Address, Key: fp, Kind: envelope.KindQuestion, Body: "fresh"}
	cold.run = &runDir{}
	if _, err := w.bob.promptWith(ctx, cold, &Responder{}, "", promptLead{}); err != nil {
		t.Fatal(err)
	}
	if cold.run.kept == nil || cold.run.kept.asked.count() != 0 || cold.run.kept.asked.has(recorded[0].id) {
		t.Fatalf("fresh cold session inherited asked ids: %+v", cold.run.kept)
	}
}
