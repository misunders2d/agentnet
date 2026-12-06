//go:build linux

package client

import (
	"strings"
	"sync"
	"testing"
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
