//go:build linux

package client

import (
	"context"
	"encoding/json"
	"net"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/misunders2d/agentnet/internal/envelope"
	"github.com/misunders2d/agentnet/internal/protocol"
)

// Desktop chat fixtures are Linux-only (claudechat_test.go).

// A one-shot Desktop chat: an edit made after the check is caught in the
// delivery's own transaction; nothing old is sent, and the frame Desktop
// gets is the edited request, never refused afterwards.
func TestInputBoundaryOneShotChatEdit(t *testing.T) {
	f := newChatFixture(t, true)
	a := f.w.bob
	var asked job
	var mu sync.Mutex
	checks := 0
	a.promptHook = func(stage string, j job) {
		mu.Lock()
		defer mu.Unlock()
		if stage == "check" {
			checks++
		}
		if stage == "checked" && checks == 1 {
			asked = j
			requestEdit(t, a, a, j, "EDITED_CHAT_REQUEST")
		}
	}
	request, conv, _ := askDesktopChatForFile(t, a, f.agentID)
	_, content := f.frame(t)
	if strings.Contains(content, "make a report file") || !strings.Contains(content, "EDITED_CHAT_REQUEST") {
		t.Fatalf("Desktop frame after an edit at handoff:\n%s", content)
	}
	if mu.Lock(); checks != 2 {
		t.Fatalf("prepared %d times, want 2 (once again after the edit at handoff)", checks)
	}
	mu.Unlock()
	f.hook("UserPromptSubmit", content, "")
	f.hook("Stop", "", "EDITED ANSWER")
	if reply := replyAt(t, a, conv, request.ID); !strings.HasSuffix(reply.Body, "\n\nEDITED ANSWER") {
		t.Fatalf("reply %q", reply.Body)
	}
	noMoreFrames(t, f.inbox)
	for _, s := range editJobs(t, a, asked.ID) {
		if !strings.HasPrefix(s, stateAnswered+" Accepted correction to request "+asked.ID+" attempt 1; that run is answered") {
			t.Fatalf("edit status after settlement: %q", s)
		}
	}
}

// A one-shot Desktop chat whose request is edited at every check: after the
// last counted preparation, a fourth edit racing the handoff is not caught:
// Desktop gets the third edit, which alone is carried. A Desktop chat has no
// post-start path for the fourth (as on main): its edit job ends as not run,
// told, never dropped or settled as answered.
func TestInputBoundaryOneShotChatEditAfterLastRebuild(t *testing.T) {
	f := newChatFixture(t, true)
	a := f.w.bob
	var mu sync.Mutex
	var asked job
	checks, edits := 0, 0
	a.promptHook = func(stage string, j job) {
		mu.Lock()
		defer mu.Unlock()
		if stage == "check" {
			checks++
		}
		// Edits 1-3 at the check: each is a counted rebuild. Edit 4 after
		// the final preparation's check.
		if stage == "check" && checks <= promptRebuilds || stage == "checked" && checks == promptRebuilds+1 {
			edits++
			asked = j
			requestEdit(t, a, a, j, "CHAT_EDIT_"+string(rune('0'+edits)))
		}
	}
	request, conv, _ := askDesktopChatForFile(t, a, f.agentID)
	_, content := f.frame(t)
	if !strings.Contains(content, "CHAT_EDIT_3") || strings.Contains(content, "make a report file") || strings.Contains(content, "CHAT_EDIT_4") {
		t.Fatalf("Desktop frame after an edit at the last handoff:\n%s", content)
	}
	mu.Lock()
	if edits != 4 || checks != promptRebuilds+1 {
		t.Fatalf("edits %d, preparations %d: want 4 edits, %d preparations", edits, checks, promptRebuilds+1)
	}
	id := asked.ID
	mu.Unlock()
	f.hook("UserPromptSubmit", content, "")
	f.hook("Stop", "", "THIRD EDIT ANSWER")
	if reply := replyAt(t, a, conv, request.ID); !strings.HasSuffix(reply.Body, "\n\nTHIRD EDIT ANSWER") {
		t.Fatalf("reply %q", reply.Body)
	}
	noMoreFrames(t, f.inbox)
	eventually(t, "the third edit answered, the fourth not run", func() bool {
		answered, notRun := 0, 0
		for _, s := range editJobs(t, a, id) {
			switch {
			case strings.HasPrefix(s, stateAnswered+" "):
				answered++
			case strings.HasPrefix(s, stateNotRun+" Edit follow-up did not run: the "):
				notRun++
			}
		}
		return answered == 1 && notRun == 1
	})
	for _, s := range editJobs(t, a, id) {
		if strings.Contains(s, "refus") || strings.HasPrefix(s, stateNeedHuman) {
			t.Fatalf("an edit refused after the frame: %q", s)
		}
	}
}

// A one-shot Desktop chat: edit A is in the checked preparation, edit B
// arrives before its delivery. Only B, handed over, is carried; A is never
// settled as answered by B's run.
func TestInputBoundaryOneShotChatCarriesOnlyHandedEdit(t *testing.T) {
	f := newChatFixture(t, true)
	a := f.w.bob
	var mu sync.Mutex
	var asked job
	var editA, editB string
	checks, handoffs := 0, 0
	a.promptHook = func(stage string, j job) {
		mu.Lock()
		defer mu.Unlock()
		switch {
		case stage == "check":
			checks++
			if checks == 1 {
				asked = j
				requestEdit(t, a, a, j, "CHAT_EDIT_A")
				editA, _, _ = currentRequestEdit(a.store.db, j.ID)
			}
		case stage == "handoff":
			handoffs++
			if handoffs == 1 {
				requestEdit(t, a, a, j, "CHAT_EDIT_B")
				editB, _, _ = currentRequestEdit(a.store.db, j.ID)
			}
		}
	}
	request, conv, _ := askDesktopChatForFile(t, a, f.agentID)
	_, content := f.frame(t)
	if !strings.Contains(content, "CHAT_EDIT_B") || strings.Contains(content, "CHAT_EDIT_A") {
		t.Fatalf("Desktop frame:\n%s", content)
	}
	f.hook("UserPromptSubmit", content, "")
	f.hook("Stop", "", "B ANSWER")
	if reply := replyAt(t, a, conv, request.ID); !strings.HasSuffix(reply.Body, "\n\nB ANSWER") {
		t.Fatalf("reply %q", reply.Body)
	}
	noMoreFrames(t, f.inbox)
	mu.Lock()
	id := asked.ID
	mu.Unlock()
	answered := stateAnswered + " Accepted correction to request " + id
	eventually(t, "B settled", func() bool {
		var s string
		_ = a.store.db.QueryRow(`SELECT state||' '||coalesce(detail,'') FROM inbox WHERE sub=? AND reply_to=? AND ref_id=?`, requestEditJob, id, editB).Scan(&s)
		return strings.HasPrefix(s, answered)
	})
	var s string
	if err := a.store.db.QueryRow(`SELECT state||' '||coalesce(detail,'') FROM inbox WHERE sub=? AND reply_to=? AND ref_id=?`, requestEditJob, id, editA).Scan(&s); err != nil || strings.HasPrefix(s, stateAnswered) || strings.HasPrefix(s, stateSteered) {
		t.Fatalf("edit A, never handed over: %q, %v", s, err)
	}
}

// hostEdit stores asker's revision of request at its host, as received.
func hostEdit(t *testing.T, host, asker *Agent, request string, rev int64, text string) {
	t.Helper()
	body, _ := json.Marshal(envelope.Revision{Rev: rev, Text: text})
	in := envelope.Inner{V: envelope.Version3, ID: protocol.NewID(), From: asker.Address, To: host.Address, TS: time.Now().Unix(),
		Kind: envelope.KindMessage, Sub: envelope.SubRevision, Body: string(body), Ref: &envelope.Ref{ID: request, Fingerprint: asker.Self().Fingerprint()}}
	if err := host.store.addControlInbox(in, asker.Self().Fingerprint(), false); err != nil {
		t.Error(err)
	}
}

// editAtFirstCheck edits the request at its first input check: the edited
// prompt is prepared again and goes to delivery.
func editAtFirstCheck(t *testing.T, host, asker *Agent) {
	var once sync.Once
	host.promptHook = func(stage string, j job) {
		if stage == "check" {
			once.Do(func() { hostEdit(t, host, asker, j.ID, 1, "EDITED_BEFORE_DELIVERY") })
		}
	}
}

// carriedEdits counts request's edit jobs, and those marked carried.
func carriedEdits(t *testing.T, a *Agent, request string) (jobs, carried int64) {
	t.Helper()
	if err := a.store.db.QueryRow(`SELECT count(*),count(steering_parent) FROM inbox WHERE sub=? AND reply_to=?`, requestEditJob, request).Scan(&jobs, &carried); err != nil {
		t.Fatal(err)
	}
	return jobs, carried
}

// Codex round 5: the Claude chat's inbox socket is there, but nothing
// answers on it. The edit the prompt gives never reached the chat, so it is
// not marked carried.
func TestClaudeChatEditNotCarriedWhenInboxDoesNotAnswer(t *testing.T) {
	f := newChatFixture(t)
	if err := os.Remove(f.inbox.path); err != nil {
		t.Fatal(err)
	}
	l, err := net.Listen("unix", f.inbox.path)
	if err != nil {
		t.Fatal(err)
	}
	l.(*net.UnixListener).SetUnlinkOnClose(false)
	l.Close()
	editAtFirstCheck(t, f.w.bob, f.w.alice)
	request := f.ask(t, "PROBE-E")
	waitDone(t, f.run(tctx(t)))
	if r := inboxRow(t, f.w.bob, request); r.State != stateJobFailed || !strings.Contains(r.Detail, "did not answer") {
		t.Fatalf("undelivered %+v", r)
	}
	if jobs, carried := carriedEdits(t, f.w.bob, request); jobs != 1 || carried != 0 {
		t.Fatalf("edit jobs %d, carried %d: want 1 job, none carried", jobs, carried)
	}
}

// Codex round 5: the Codex chat's queue refuses the request. The edit the
// prompt gives never reached the chat, so it is not marked carried.
func TestCodexChatEditNotCarriedWhenQueueRefuses(t *testing.T) {
	f := newCodexChatFixture(t)
	os.WriteFile(filepath.Join(f.home, "refuse"), nil, 0600)
	editAtFirstCheck(t, f.w.bob, f.w.alice)
	request := f.ask(t, "PROBE-E")
	waitDone(t, f.run(tctx(t)))
	if r := inboxRow(t, f.w.bob, request); r.State != stateJobFailed || !strings.Contains(r.Detail, "Codex refused") {
		t.Fatalf("refused add %+v", r)
	}
	if jobs, carried := carriedEdits(t, f.w.bob, request); jobs != 1 || carried != 0 {
		t.Fatalf("edit jobs %d, carried %d: want 1 job, none carried", jobs, carried)
	}
}

// editTakenOver says whether request's one edit job ended answered with
// attempt, the rerun that took over the delivery's answer.
func editTakenOver(t *testing.T, a *Agent, request string, attempt int64) bool {
	t.Helper()
	var n int64
	if err := a.store.db.QueryRow(`SELECT count(*) FROM inbox WHERE sub=? AND reply_to=? AND state=? AND steering_attempt=?`, requestEditJob, request, stateAnswered, attempt).Scan(&n); err != nil {
		t.Fatal(err)
	}
	return n == 1
}

// Codex delta review of 749d63ab: the Claude chat got the edited frame,
// AgentNet stopped, and the rerun takes over the chat's answer: the edit
// that frame gave settles with it, never left interrupted.
func TestClaudeChatRerunSettlesDeliveredEdit(t *testing.T) {
	f := newChatFixture(t)
	editAtFirstCheck(t, f.w.bob, f.w.alice)
	request := f.ask(t, "PROBE-R")
	ctx, stop := context.WithCancel(tctx(t))
	done := f.run(ctx)
	_, content := f.frame(t)
	if !strings.Contains(content, "EDITED_BEFORE_DELIVERY") {
		t.Fatalf("frame without the edit:\n%s", content)
	}
	eventually(t, "delivery recorded", func() bool {
		row, ok, _ := chatRowIn(f.w.bob.store.db, request)
		return ok && row.State == chatWritten
	})
	stop()
	waitDone(t, done)
	f.hook("UserPromptSubmit", content, "")
	f.hook("Stop", "", "CHAT-ANSWER while down")
	if err := f.w.bob.Accept(request); err != nil {
		t.Fatal(err)
	}
	waitDone(t, f.run(tctx(t)))
	if s, _ := f.w.bob.store.jobState(request); s != stateAnswered {
		t.Fatalf("rerun state %s", s)
	}
	if !editTakenOver(t, f.w.bob, request, 2) {
		t.Fatalf("the delivered edit after the rerun: %q", editJobs(t, f.w.bob, request))
	}
	noMoreFrames(t, f.inbox)
}

// The same for a Codex chat: the queue accepted the edited prompt, Desktop
// started it, AgentNet stopped, and the rerun reads the answer.
func TestCodexChatRerunSettlesDeliveredEdit(t *testing.T) {
	f := newCodexChatFixture(t)
	editAtFirstCheck(t, f.w.bob, f.w.alice)
	request := f.ask(t, "PROBE-R")
	ctx, stop := context.WithCancel(tctx(t))
	done := f.run(ctx)
	eventually(t, "queued", func() bool {
		row, _, _ := codexChatRowIn(f.w.bob.store.db, request)
		return row.State == codexQueued
	})
	_, turn := f.dispatch(t)
	eventually(t, "started", func() bool {
		row, _, _ := codexChatRowIn(f.w.bob.store.db, request)
		return row.State == chatStarted
	})
	stop()
	waitDone(t, done)
	f.event(t, map[string]any{"type": "task_complete", "turn_id": turn, "last_agent_message": "CHAT-ANSWER while down"})
	if err := f.w.bob.Accept(request); err != nil {
		t.Fatal(err)
	}
	waitDone(t, f.run(tctx(t)))
	if s, _ := f.w.bob.store.jobState(request); s != stateAnswered {
		t.Fatalf("rerun state %s", s)
	}
	if !editTakenOver(t, f.w.bob, request, 2) {
		t.Fatalf("the delivered edit after the rerun: %q", editJobs(t, f.w.bob, request))
	}
}

// Codex round 8: the queue kept the edited prompt when AgentNet stopped
// (its removal failed), Desktop then started and answered it, and the
// rerun's queue cleanup records it as superseded. The rollout still gives
// its exact answer: the edit that prompt gave settles with it.
func TestCodexChatRerunAfterSupersededSettlesDeliveredEdit(t *testing.T) {
	f := newCodexChatFixture(t)
	editAtFirstCheck(t, f.w.bob, f.w.alice)
	fails := filepath.Join(f.home, "delete-fails")
	os.WriteFile(fails, nil, 0600)
	request := f.ask(t, "PROBE-S")
	ctx, stop := context.WithCancel(tctx(t))
	done := f.run(ctx)
	eventually(t, "queued", func() bool {
		row, _, _ := codexChatRowIn(f.w.bob.store.db, request)
		return row.State == codexQueued
	})
	stop()
	waitDone(t, done)
	os.Remove(fails)
	_, turn := f.dispatch(t) // Desktop starts it after AgentNet stopped
	f.event(t, map[string]any{"type": "task_complete", "turn_id": turn, "last_agent_message": "CHAT-ANSWER while down"})
	f.w.bob.withdrawCodexChats(tctx(t)) // the daemon's queue cleanup, between the runs
	if row, _, _ := codexChatRowIn(f.w.bob.store.db, request); row.State != chatSuperseded {
		t.Fatalf("precondition: ledger %+v", row)
	}
	if err := f.w.bob.Accept(request); err != nil {
		t.Fatal(err)
	}
	waitDone(t, f.run(tctx(t)))
	if s, _ := f.w.bob.store.jobState(request); s != stateAnswered {
		t.Fatalf("rerun state %s", s)
	}
	if !editTakenOver(t, f.w.bob, request, 2) {
		t.Fatalf("the delivered edit after the rerun: %q", editJobs(t, f.w.bob, request))
	}
}

// legacyUpgrade leaves request's delivery row as the upgrade's schema step
// does (no edit recorded). Otherwise revision 2 arrived after the delivery
// and a pre-upgrade rerun (attempt 2) carries it at its claim, as releases
// before the handoff carry did, then ends before it sends anything: the
// daemon stops ("stopped"), or it crashes and the request is accepted again
// after the restart interrupts it but before steering recovery ("crashed").
func legacyUpgrade(t *testing.T, host *Agent, table, request, newer string) {
	t.Helper()
	if _, err := host.store.db.Exec(`UPDATE `+table+` SET edit=NULL WHERE request=?`, request); err != nil {
		t.Fatal(err)
	}
	if newer == "" {
		return
	}
	tx, err := host.store.db.Begin()
	if err != nil {
		t.Fatal(err)
	}
	defer tx.Rollback()
	edit, _, err := currentRequestEdit(tx, request)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := tx.Exec(`UPDATE inbox SET attempts=2,state=? WHERE id=?`, stateRunning, request); err != nil {
		t.Fatal(err)
	}
	if n, err := carryEditIn(tx, request, edit, 2); err != nil || n != 1 {
		t.Fatalf("pre-upgrade claim carry: %d %v", n, err)
	}
	if err := tx.Commit(); err != nil {
		t.Fatal(err)
	}
	if newer == "stopped" {
		if err := host.endJob(request, stateInterrupt, "the daemon stopped while this was running", 2); err != nil {
			t.Fatal(err)
		}
		return
	}
	if err := host.store.interruptRunning(); err != nil {
		t.Fatal(err)
	}
	if err := host.Accept(request); err != nil {
		t.Fatal(err)
	}
	if err := host.reconcileSteeringAfterStop(); err != nil {
		t.Fatal(err)
	}
}

// noEditAnswered fails if any of request's edit jobs ended answered.
func noEditAnswered(t *testing.T, a *Agent, request string) {
	t.Helper()
	var n int64
	if err := a.store.db.QueryRow(`SELECT count(*) FROM inbox WHERE sub=? AND reply_to=? AND state=?`, requestEditJob, request, stateAnswered).Scan(&n); err != nil {
		t.Fatal(err)
	}
	if n != 0 {
		t.Fatalf("an edit settled from a legacy delivery: %q", editJobs(t, a, request))
	}
}

// Codex rounds 8–10: a Claude chat delivery made before the upgrade (its row
// records no edit) is taken over by the rerun, which settles no revision:
// which one that chat got is unknown. In Codex's case Desktop got revision
// 1 and a pre-upgrade rerun carried revision 2 at its claim; revision 1's
// reply must not mark revision 2 answered, whether that rerun stopped or
// crashed and was accepted again before steering recovery.
func TestClaudeChatRerunOfLegacyDelivery(t *testing.T) {
	for _, newer := range []string{"", "stopped", "crashed"} {
		t.Run("newer="+newer, func(t *testing.T) {
			f := newChatFixture(t)
			editAtFirstCheck(t, f.w.bob, f.w.alice)
			request := f.ask(t, "PROBE-U")
			ctx, stop := context.WithCancel(tctx(t))
			done := f.run(ctx)
			_, content := f.frame(t)
			eventually(t, "delivery recorded", func() bool {
				row, ok, _ := chatRowIn(f.w.bob.store.db, request)
				return ok && row.State == chatWritten
			})
			if newer != "" {
				hostEdit(t, f.w.bob, f.w.alice, request, 2, "EDITED_AFTER_DELIVERY")
			}
			stop()
			waitDone(t, done)
			legacyUpgrade(t, f.w.bob, "claude_chat_deliveries", request, newer)
			f.hook("UserPromptSubmit", content, "")
			f.hook("Stop", "", "CHAT-ANSWER while down")
			if newer != "crashed" {
				if err := f.w.bob.Accept(request); err != nil {
					t.Fatal(err)
				}
			}
			waitDone(t, f.run(tctx(t)))
			if s, _ := f.w.bob.store.jobState(request); s != stateAnswered {
				t.Fatalf("rerun state %s", s)
			}
			noEditAnswered(t, f.w.bob, request)
		})
	}
}

// The same for a Codex chat whose queued prompt Desktop started before the
// upgrade.
func TestCodexChatRerunOfLegacyDelivery(t *testing.T) {
	for _, newer := range []string{"", "stopped", "crashed"} {
		t.Run("newer="+newer, func(t *testing.T) {
			f := newCodexChatFixture(t)
			editAtFirstCheck(t, f.w.bob, f.w.alice)
			request := f.ask(t, "PROBE-U")
			ctx, stop := context.WithCancel(tctx(t))
			done := f.run(ctx)
			eventually(t, "queued", func() bool {
				row, _, _ := codexChatRowIn(f.w.bob.store.db, request)
				return row.State == codexQueued
			})
			_, turn := f.dispatch(t)
			eventually(t, "started", func() bool {
				row, _, _ := codexChatRowIn(f.w.bob.store.db, request)
				return row.State == chatStarted
			})
			if newer != "" {
				hostEdit(t, f.w.bob, f.w.alice, request, 2, "EDITED_AFTER_DELIVERY")
			}
			stop()
			waitDone(t, done)
			legacyUpgrade(t, f.w.bob, "codex_chat_deliveries", request, newer)
			f.event(t, map[string]any{"type": "task_complete", "turn_id": turn, "last_agent_message": "CHAT-ANSWER while down"})
			if newer != "crashed" {
				if err := f.w.bob.Accept(request); err != nil {
					t.Fatal(err)
				}
			}
			waitDone(t, f.run(tctx(t)))
			if s, _ := f.w.bob.store.jobState(request); s != stateAnswered {
				t.Fatalf("rerun state %s", s)
			}
			noEditAnswered(t, f.w.bob, request)
		})
	}
}
