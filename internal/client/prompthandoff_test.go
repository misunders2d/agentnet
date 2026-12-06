package client

import (
	"database/sql"
	"errors"
	"os"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/misunders2d/agentnet/internal/envelope"
	"github.com/misunders2d/agentnet/internal/protocol"
)

// A request claimed again (a rerun) after its edit was queued as a job: the
// claim reads the edit for the prompt but does not mark it carried; only the
// handoff that gives it does.
func TestEditNotCarriedAtClaim(t *testing.T) {
	w, conv, _, stopBob := agentWorld(t)
	pid := participate(t, w, conv, nil, nil)
	q, err := w.alice.AskAgent(tctx(t), pid, envelope.KindQuestion, "ORIGINAL_ASK")
	if err != nil {
		t.Fatal(err)
	}
	eventually(t, "request delivered", func() bool { return inboxCount(t, w.bob, `id=? AND state=?`, q.ID, stateAgentWaiting) == 1 })
	// Attempt 1 is being prepared (a stand-in) when the edit arrives.
	if _, err := w.bob.store.db.Exec(`UPDATE inbox SET state=?,attempts=1 WHERE id=?`, stateRunning, q.ID); err != nil {
		t.Fatal(err)
	}
	requestEdit(t, w.bob, w.alice, job{ID: q.ID, Conv: conv}, "EDITED_ASK")
	eventually(t, "the edit queued as a job", func() bool { return len(editJobs(t, w.bob, q.ID)) == 1 })
	stopBob()
	// Nothing was sent: queued again (a rerun), then claimed again.
	if _, err := w.bob.store.db.Exec(`UPDATE inbox SET state=? WHERE id=?`, stateAgentWaiting, q.ID); err != nil {
		t.Fatal(err)
	}
	j := claimFileRun(t, w.bob, q.ID)
	if j.Body != "EDITED_ASK" || j.nativeAttempt != 2 {
		t.Fatalf("claimed body %q, attempt %d", j.Body, j.nativeAttempt)
	}
	if jobs := editJobs(t, w.bob, q.ID); len(jobs) != 1 || strings.HasPrefix(jobs[0], stateSteered+" ") {
		t.Fatalf("edit after the claim: %q", jobs)
	}
	edit, _, err := currentRequestEdit(w.bob.store.db, q.ID)
	if err != nil {
		t.Fatal(err)
	}
	if ok, err := w.bob.carryEditIntoAttempt(j, edit, false); !ok || err != nil {
		t.Fatalf("carry at the handoff: %v, %v", ok, err)
	}
	if jobs := editJobs(t, w.bob, q.ID); len(jobs) != 1 || !strings.HasPrefix(jobs[0], stateSteered+" "+editCarriedDetail+"2") {
		t.Fatalf("edit after the handoff: %q", jobs)
	}
}

// An edit that passed the check is not carried when publishing into the
// retained file directory then fails and the prompt is prepared again (B
// arriving meanwhile): only the revision finally handed over settles with
// the run.
func TestInputBoundaryEditNotCarriedWhenPublishFails(t *testing.T) {
	tw := warmedTurnWorld(t, "dm")
	log := watchLog(tw.host)
	pool := warmPoolOf(t, tw.host)
	var mu sync.Mutex
	checks := 0
	var asked job
	var editA, editB string
	tw.host.promptHook = func(stage string, j job) {
		if j.editOf != "" || !strings.Contains(j.Body, "SECOND_TURN") {
			return
		}
		mu.Lock()
		defer mu.Unlock()
		switch {
		case stage == "check":
			checks++
			switch checks {
			case 1:
				asked = j
				requestEdit(t, tw.host, tw.asker, j, "SECOND_TURN_A")
				editA, _, _ = currentRequestEdit(tw.host.store.db, j.ID)
			case 3: // after A passed and the publish failed
				requestEdit(t, tw.host, tw.asker, j, "SECOND_TURN_B")
				editB, _, _ = currentRequestEdit(tw.host.store.db, j.ID)
			}
		case stage == "checked" && checks == 2: // A passed: the retained directory goes away
			pool.mu.Lock()
			for wp := range pool.live {
				if wp.files != nil {
					_ = os.RemoveAll(wp.files.path)
				}
			}
			pool.mu.Unlock()
		}
	}
	convAsk(t, tw.asker, tw.conv, tw.pid, "SECOND_TURN")
	mu.Lock()
	defer mu.Unlock()
	if !log.has("the retained file directory cannot serve this turn") || editA == "" || editB == "" {
		t.Fatalf("no publish failure between the edits (A %q, B %q):\n%s", editA, editB, strings.Join(log.lines, "\n"))
	}
	if p := tw.st.prompt(); strings.Contains(p, "SECOND_TURN_A") || !strings.Contains(p, "SECOND_TURN_B") {
		t.Fatalf("native input after the publish failure:\n%s", p)
	}
	edit := func(id string) string {
		var s string
		if err := tw.host.store.db.QueryRow(`SELECT state||' '||coalesce(detail,'') FROM inbox WHERE sub=? AND reply_to=? AND ref_id=?`, requestEditJob, asked.ID, id).Scan(&s); err != nil {
			t.Fatalf("edit job %s: %v", id, err)
		}
		return s
	}
	eventually(t, "edit B settled with the run", func() bool {
		return strings.HasPrefix(edit(editB), stateAnswered+" Accepted correction to request "+asked.ID+" attempt 1; that run is answered")
	})
	if s := edit(editA); strings.HasPrefix(s, stateAnswered+" ") || strings.HasPrefix(s, stateSteered+" ") {
		t.Fatalf("edit A, never handed over: %q", s)
	}
}

// A member who joins while a turn is prepared: the turn prepared again does
// not resume the session that ran for fewer people.
func TestInputBoundaryMemberJoinsStartsFreshSession(t *testing.T) {
	st := installWarmHarness(t, "claude", "0")
	w, carol, packet, _ := groupTurnsFixture(t)
	conv := packet.State.Conv
	setResponder(t, w.bob, "claude", st.dir, time.Minute)
	reader := p6Member(t, w.alice, w.bob, conv)
	eventually(t, "third member knows helper", func() bool { return stateAt(t, carol, reader.PID).Claimable() })
	if err := w.bob.Approve(w.alice.Address); err != nil {
		t.Fatal(err)
	}
	convAsk(t, w.alice, conv, reader.PID, "FIRST_TURN")
	pool := warmPoolOf(t, w.bob)
	eventually(t, "kept warm", func() bool { return pool.idleCount() == 1 })
	dave := proofReader(t, w, "dave")
	log := watchLog(w.bob)
	var joined atomic.Bool
	var once sync.Once
	w.bob.promptHook = func(stage string, j job) {
		if stage == "check" && strings.Contains(j.Body, "SECOND_TURN") {
			once.Do(func() {
				next := groupInteractionRejoin(t, w.alice, dave, packet)
				eventually(t, "the host sees the new member", func() bool {
					got, err := w.bob.GroupContext(conv)
					return err == nil && got.State.Hash() == next.State.Hash()
				})
				joined.Store(true)
			})
		}
	}
	convAsk(t, w.alice, conv, reader.PID, "SECOND_TURN")
	if !joined.Load() || !log.has("more people see the answers now than when it ran") {
		t.Fatalf("no fresh session after a member joined:\n%s", strings.Join(log.lines, "\n"))
	}
}

// claimEdited claims m's request as attempt 1's run.
func (m *mel894) claimEdited() job {
	m.t.Helper()
	j, found, err := m.a.store.claimJob("stub")
	if err != nil || !found || j.ID != m.orig.ID {
		m.t.Fatalf("claim: %+v %t %v", j, found, err)
	}
	j.nativeAttempt = 1
	return j
}

// revision is the request's newest revision, as a preparation reads it.
func (m *mel894) revision() (id, text string) {
	m.t.Helper()
	id, text, err := currentRequestEdit(m.a.store.db, m.orig.ID)
	if err != nil {
		m.t.Fatal(err)
	}
	return id, text
}

// Codex round 5: the request is deleted after its last preparation read an
// edit. Nothing is left to carry; the admitted attempt goes on, as on main.
func TestHandoffAfterRequestDeletedGoesOn(t *testing.T) {
	m := newMel894(t)
	j := m.claimEdited()
	m.edit(1, "Edited instructions")
	j.bodyEdit, j.Body = m.revision()
	j.lastPrep = true
	in := envelope.Inner{V: envelope.Version3, ID: protocol.NewID(), From: m.from, To: m.orig.To, TS: m.orig.TS,
		Kind: envelope.KindMessage, Sub: envelope.SubRetraction, Ref: &envelope.Ref{ID: m.orig.ID, Fingerprint: m.key}}
	if err := m.a.store.addControlInbox(in, m.key, false); err != nil {
		t.Fatal(err)
	}
	if _, _, err := currentRequestEdit(m.a.store.db, m.orig.ID); !errors.Is(err, sql.ErrNoRows) {
		t.Fatalf("precondition: the deleted request still has a revision: %v", err)
	}
	if why, stop := m.a.handOverEditOf(j, j.bodyEdit); why != "" || stop {
		t.Fatalf("handoff after the deletion: %q %t", why, stop)
	}
	if got := m.int(`SELECT count(*) FROM inbox WHERE id=? AND state=? AND attempts=1`, m.orig.ID, stateRunning); got != 1 {
		t.Fatal("the admitted attempt did not go on")
	}
}

// Codex round 5: edits A, B, then A's text again. The prompt was built from
// A; the third revision, equal in text, is still newer: the check and a
// chat's delivery see it, and after the last preparation only A is carried.
func TestEditBackToEarlierTextIsNewer(t *testing.T) {
	m := newMel894(t)
	j := m.claimEdited()
	m.edit(1, "Text A")
	j.bodyEdit, j.Body = m.revision()
	m.edit(2, "Text B")
	m.edit(3, "Text A")
	third, text := m.revision()
	if text != j.Body || third == j.bodyEdit {
		t.Fatalf("precondition: %q %q", text, third)
	}
	if g, err := m.a.checkPromptInput(j, nil); err != nil || g.why == "" || g.edit != third {
		t.Fatalf("the check missed the newer revision: %+v %v", g, err)
	}
	handOver := func(last bool) (bool, string) {
		t.Helper()
		tx, err := m.a.store.db.Begin()
		if err != nil {
			t.Fatal(err)
		}
		defer tx.Rollback()
		j.lastPrep = last
		edited, edit, err := handOverEdit(tx, j)
		if err != nil {
			t.Fatal(err)
		}
		return edited, edit
	}
	if edited, _ := handOver(false); !edited {
		t.Fatal("a chat's delivery missed the newer revision")
	}
	if edited, edit := handOver(true); edited || edit != j.bodyEdit {
		t.Fatalf("after the last preparation: edited %t, carries %s, want %s", edited, edit, j.bodyEdit)
	}
}

// Codex delta review of 749d63ab: an edit carried into a helper
// continuation that parks again, then the next attempt ends before its
// handoff (so the edit is never carried into it): the edit ends with the
// request, never left running on the earlier attempt.
func TestCarriedEditEndsWhenNextAttemptFailsBeforeHandoff(t *testing.T) {
	m := newMel894(t)
	m.claim(1, "Original instructions")
	m.park()
	m.edit(1, "Edited while parked")
	job := m.editJob()
	m.a.wakeParkedRequests()
	m.claim(2, "Edited while parked")
	m.park()
	m.a.wakeParkedRequests()
	if j, found, err := m.a.store.claimJob("stub"); err != nil || !found || j.ID != m.orig.ID {
		t.Fatalf("claim of attempt 3: %+v %t %v", j, found, err)
	}
	if err := m.a.store.finishJob(m.orig.ID, stateJobFailed, "failed before its handoff", 3); err != nil {
		t.Fatal(err)
	}
	if got := m.int(`SELECT count(*) FROM inbox WHERE id=? AND state=?`, job, stateJobFailed); got != 1 {
		t.Fatalf("the carried edit after the request failed is told as %q", m.phase())
	}
}
