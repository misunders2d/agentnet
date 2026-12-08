//go:build linux

package client

import (
	"context"
	"encoding/json"
	"fmt"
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
// Desktop gets the third edit, which alone is carried. The fourth takes the
// post-start path (MEL-901): once the third is answered, it is its own queued
// follow-up, one more delivery to the same chat, answered in reply to the
// same request. Never dropped, refused or settled by the third's answer.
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
	_, fourth := f.frame(t)
	if !strings.Contains(fourth, "CHAT_EDIT_4") || !strings.Contains(fourth, "## Explicit queued follow-up") || strings.Contains(fourth, "CHAT_EDIT_3\n\n") {
		t.Fatalf("Desktop frame of the edit made after the run started:\n%s", fourth)
	}
	f.hook("UserPromptSubmit", fourth, "")
	f.hook("Stop", "", "FOURTH EDIT ANSWER")
	eventually(t, "the fourth edit's answer, in reply to the request", func() bool {
		_, n := convMsg(t, a, conv, func(m ConvMessage) bool {
			return m.Kind == envelope.KindAnswer && m.ReplyTo == request.ID && strings.HasSuffix(m.Body, "\n\nFOURTH EDIT ANSWER")
		})
		return n == 1
	})
	noMoreFrames(t, f.inbox)
	eventually(t, "the third and fourth edits answered", func() bool {
		answered := 0
		for _, s := range editJobs(t, a, id) {
			if strings.HasPrefix(s, stateAnswered+" ") {
				answered++
			}
		}
		return answered == 2
	})
	for _, s := range editJobs(t, a, id) {
		if strings.Contains(s, "refus") || strings.HasPrefix(s, stateNeedHuman) || strings.HasPrefix(s, stateNotRun+" Edit follow-up did not run") {
			t.Fatalf("an edit refused or not run after the frame: %q", s)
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

// MEL-901: a Codex chat request edited after its turn was answered. The
// edit is its own queued follow-up, one more prompt in the same chat's
// queue under its own ledger row; its answer replies to the request.
func TestCodexChatEditAfterAnswerDelivered(t *testing.T) {
	f := newCodexChatFixture(t)
	request := f.ask(t, "PROBE-AFTER")
	done := f.run(tctx(t))
	_, turn := f.dispatch(t)
	f.event(t, map[string]any{"type": "task_complete", "turn_id": turn, "last_agent_message": "FIRST CHAT ANSWER"})
	waitDone(t, done)
	if s, _ := f.w.bob.store.jobState(request); s != stateAnswered {
		t.Fatalf("first turn state %s", s)
	}
	hostEdit(t, f.w.bob, f.w.alice, request, 1, "EDITED_AFTER_ANSWER")
	var edit string
	eventually(t, "the edit queued", func() bool {
		return f.w.bob.store.db.QueryRow(`SELECT id FROM inbox WHERE sub=? AND reply_to=?`, requestEditJob, request).Scan(&edit) == nil
	})
	done = f.run(tctx(t))
	e, turn := f.dispatch(t)
	if !strings.Contains(e.Text, "EDITED_AFTER_ANSWER") || !strings.Contains(e.Text, "## Explicit queued follow-up") {
		t.Fatalf("the edit's prompt in the chat queue:\n%s", e.Text)
	}
	f.event(t, map[string]any{"type": "task_complete", "turn_id": turn, "last_agent_message": "EDIT CHAT ANSWER"})
	waitDone(t, done)
	if jobs := editJobs(t, f.w.bob, request); len(jobs) != 1 || !strings.HasPrefix(jobs[0], stateAnswered) {
		t.Fatalf("edit jobs %q", jobs)
	}
	if row, ok, err := codexChatRowIn(f.w.bob.store.db, edit); err != nil || !ok || row.State != chatAnswered {
		t.Fatalf("the edit's own ledger row %+v %t %v", row, ok, err)
	}
	if body := f.answer(t, edit); !strings.Contains(body, "EDIT CHAT ANSWER") {
		t.Fatalf("the edit's answer %q", body)
	}
}

// MEL-901: an edit of a Desktop chat request that had files. The original
// was not sent (a chat takes no files); its edit's queued follow-up would
// give the original's files, so it is not sent either.
func TestChatEditOfFileRequestNotSent(t *testing.T) {
	for _, kind := range []string{"claude", "codex"} {
		t.Run(kind, func(t *testing.T) {
			var w *world
			var ask func(*testing.T, string) string
			var run func(context.Context) <-chan struct{}
			var none func()
			if kind == "claude" {
				f := newChatFixture(t)
				w, ask, run, none = f.w, f.ask, f.run, func() { noMoreFrames(t, f.inbox) }
			} else {
				f := newCodexChatFixture(t)
				w, ask, run, none = f.w, f.ask, f.run, func() {
					if q := f.queue(); len(q) != 0 {
						t.Fatalf("queued: %+v", q)
					}
				}
			}
			request := ask(t, "PROBE-FILES")
			if _, err := w.bob.store.db.Exec(`INSERT INTO attachments(message_id,blob_id,name,size,sha256,ct_size,ct_sha256) VALUES(?,'b1','request-file.md',3,?,3,?)`, request, chatSHA("abc"), chatSHA("abc")); err != nil {
				t.Fatal(err)
			}
			// As the chat run ends it (worker.go): nothing was sent.
			harness := map[string]string{"claude": ClaudeChatHarness, "codex": CodexChatHarness}[kind]
			if _, err := w.bob.store.db.Exec(`UPDATE inbox SET state=?,attempts=1,responder=?,detail='This request has files, which cannot be passed to a chat. Nothing was sent.' WHERE id=?`, stateNeedHuman, harness, request); err != nil {
				t.Fatal(err)
			}
			hostEdit(t, w.bob, w.alice, request, 1, "EDITED_FILE_REQUEST")
			eventually(t, "the edit queued", func() bool { return len(editJobs(t, w.bob, request)) == 1 })
			waitDone(t, run(tctx(t)))
			none()
			if jobs := editJobs(t, w.bob, request); len(jobs) != 1 || !strings.HasPrefix(jobs[0], stateNeedHuman+" This request has files") {
				t.Fatalf("the edit of a request with files: %q", jobs)
			}
		})
	}
}

// MEL-901 review: a file stored on the original after the input boundary
// passed, before the first delivery's ledger row. The ledger transaction
// reads both manifests again and refuses: nothing reaches the chat, no
// ledger row, the edit ends need-human; at the retry cap too.
func TestChatFileAfterInputCheckNotSent(t *testing.T) {
	for _, kind := range []string{"claude", "codex"} {
		for _, final := range []bool{false, true} {
			t.Run(fmt.Sprintf("%s/final=%t", kind, final), func(t *testing.T) {
				if final {
					rebuilds := promptRebuilds
					promptRebuilds = 0 // the first preparation is the last
					t.Cleanup(func() { promptRebuilds = rebuilds })
				}
				var w *world
				var ask func(*testing.T, string) string
				var run func(context.Context) <-chan struct{}
				var none func()
				table := "claude_chat_deliveries"
				if kind == "claude" {
					f := newChatFixture(t)
					w, ask, run, none = f.w, f.ask, f.run, func() { noMoreFrames(t, f.inbox) }
				} else {
					f := newCodexChatFixture(t)
					table = "codex_chat_deliveries"
					w, ask, run, none = f.w, f.ask, f.run, func() {
						if q := f.queue(); len(q) != 0 {
							t.Fatalf("queued: %+v", q)
						}
					}
				}
				a := w.bob
				request := ask(t, "PROBE-LATE-FILE")
				harness := map[string]string{"claude": ClaudeChatHarness, "codex": CodexChatHarness}[kind]
				if _, err := a.store.db.Exec(`UPDATE inbox SET state=?,attempts=1,responder=? WHERE id=?`, stateAnswered, harness, request); err != nil {
					t.Fatal(err)
				}
				hostEdit(t, a, w.alice, request, 1, "EDITED_LATE_FILE")
				eventually(t, "the edit queued", func() bool { return len(editJobs(t, a, request)) == 1 })
				a.promptHook = func(stage string, j job) {
					if stage == "checked" && j.editOf == request {
						if _, err := a.store.db.Exec(`INSERT INTO attachments(message_id,blob_id,name,size,sha256,ct_size,ct_sha256) VALUES(?,'b1','late.md',3,?,3,?)`, request, chatSHA("abc"), chatSHA("abc")); err != nil {
							t.Error(err)
						}
					}
				}
				waitDone(t, run(tctx(t)))
				none()
				if jobs := editJobs(t, a, request); len(jobs) != 1 || !strings.HasPrefix(jobs[0], stateNeedHuman+" This request has files") {
					t.Fatalf("the edit after a file came: %q", jobs)
				}
				var rows int
				if err := a.store.db.QueryRow(`SELECT count(*) FROM `+table+` WHERE request IN (SELECT id FROM inbox WHERE sub=? AND reply_to=?)`, requestEditJob, request).Scan(&rows); err != nil || rows != 0 {
					t.Fatalf("ledger rows for the edit: %d, %v", rows, err)
				}
			})
		}
	}
}
