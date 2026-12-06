package client

import (
	"database/sql"
	"os"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/misunders2d/agentnet/internal/envelope"
	"github.com/misunders2d/agentnet/internal/protocol"
)

// requeueAfterOneStale makes a turn's first stale check final: nothing is
// sent and the request is queued again, retried after wait.
func requeueAfterOneStale(t *testing.T, wait time.Duration) {
	t.Helper()
	old, oldMax, rebuilds := promptWait, promptWaitMax, promptRebuilds
	promptWait, promptWaitMax, promptRebuilds = wait, wait, 0
	t.Cleanup(func() { promptWait, promptWaitMax, promptRebuilds = old, oldMax, rebuilds })
}

// editOnceAtCheck edits the request asking body once, at its first check.
func editOnceAtCheck(t *testing.T, host, asker *Agent, body, edited string) {
	var once sync.Once
	host.promptHook = func(stage string, j job) {
		if stage == "check" && j.editOf == "" && strings.Contains(j.Body, body) {
			once.Do(func() { requestEdit(t, host, asker, j, edited) })
		}
	}
}

// A request queued again with nothing sent frees its agent's lane: another
// request in the conversation runs during the retry delay, while the first
// waits.
func TestRequeuedRequestFreesItsLane(t *testing.T) {
	requeueAfterOneStale(t, time.Minute)
	tw := warmedTurnWorld(t, "dm")
	log := watchLog(tw.host)
	editOnceAtCheck(t, tw.host, tw.asker, "WAITING_TURN", "WAITING_TURN_EDITED")
	q, err := tw.asker.AskAgent(tctx(t), tw.pid, envelope.KindQuestion, "WAITING_TURN")
	if err != nil {
		t.Fatal(err)
	}
	eventually(t, "queued again", func() bool { return log.has("nothing sent; queued again") })
	// Another topic: not a follow-up queued behind it (bindQueuedFollowup),
	// on the same agent in the same conversation.
	other, err := tw.asker.AskAgentInTopic(tctx(t), tw.pid, envelope.KindQuestion, "OTHER_TURN", "new", nil)
	if err != nil {
		t.Fatal(err)
	}
	replyAt(t, tw.asker, tw.conv, other.ID)
	var state string
	var retryAt, now int64
	if err := tw.host.store.db.QueryRow(`SELECT state,coalesce(retry_at,0),CAST(unixepoch('subsec')*1000 AS INTEGER) FROM inbox WHERE id=?`, q.ID).Scan(&state, &retryAt, &now); err != nil {
		t.Fatal(err)
	}
	if state != stateAgentWaiting || retryAt <= now {
		t.Fatalf("the waiting request: %s, retry at %d (now %d)", state, retryAt, now)
	}
	if strings.Contains(tw.st.prompt(), "WAITING_TURN") {
		t.Fatalf("the waiting request was sent:\n%s", tw.st.prompt())
	}
}

// A restart while a request waits to be retried keeps it queued, not
// interrupted, and it runs once due.
func TestRequeuedRequestResumesAfterRestart(t *testing.T) {
	requeueAfterOneStale(t, 2*time.Second)
	st := installWarmHarness(t, "claude", "0")
	w, conv, lids, stopBob := agentWorld(t)
	setResponder(t, w.bob, "claude", st.dir, time.Minute)
	pid := participate(t, w, conv, lids[:1], nil)
	log := watchLog(w.bob)
	editOnceAtCheck(t, w.bob, w.alice, "RESTARTED_TURN", "RESTARTED_TURN_EDITED")
	q, err := w.alice.AskAgent(tctx(t), pid, envelope.KindQuestion, "RESTARTED_TURN")
	if err != nil {
		t.Fatal(err)
	}
	eventually(t, "queued again", func() bool { return log.has("nothing sent; queued again") })
	stopBob()
	if err := w.bob.Close(); err != nil {
		t.Fatal(err)
	}
	b, err := Open(w.bob.home)
	if err != nil {
		t.Fatal(err)
	}
	fakeNotify(b)
	if s := jobState(t, b, q.ID); s != stateAgentWaiting {
		t.Fatalf("after the restart: %s", s)
	}
	runAgent(t, b)
	replyAt(t, w.alice, conv, q.ID)
	if p := st.prompt(); !strings.Contains(p, "RESTARTED_TURN_EDITED") {
		t.Fatalf("native input after the restart:\n%s", p)
	}
}

// A request queued again after its edit was queued as a job: the next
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
	// Nothing was sent: queued again (requeueUnsent), then claimed again.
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
	if ok, err := w.bob.carryEditIntoAttempt(j, edit); !ok || err != nil {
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

// A request queued again keeps the state it was claimed from (its approval);
// a device parent queued again keeps its queued follow-ups behind it.
func TestRequeueKeepsClaimedState(t *testing.T) {
	w := newWorld(t, "")
	db := w.bob.store.db
	insert := func(state string) string {
		id := protocol.NewID()
		if _, err := db.Exec(`INSERT INTO inbox(id,sender,ts,kind,body,received_at,state,attempts) VALUES(?,?,0,?,'ask',unixepoch(),?,1)`, id, w.alice.Address, envelope.KindQuestion, state); err != nil {
			t.Fatal(err)
		}
		return id
	}
	var parent string
	for _, from := range []string{stateAccepted, statePending} {
		parent = insert(stateRunning)
		w.bob.requeueUnsent(job{ID: parent, Kind: envelope.KindQuestion, queued: from}, &promptRetry{attempt: 1, why: "test"})
		var state string
		var retryAt sql.NullInt64
		if err := db.QueryRow(`SELECT state,retry_at FROM inbox WHERE id=?`, parent).Scan(&state, &retryAt); err != nil || state != from || !retryAt.Valid {
			t.Fatalf("claimed from %s, queued again as %s (retry at %v): %v", from, state, retryAt, err)
		}
	}
	child := insert(statePending)
	if _, err := db.Exec(`UPDATE inbox SET queued_followup_parent=?,queued_followup_attempt=2 WHERE id=?`, parent, child); err != nil {
		t.Fatal(err)
	}
	if ready, err := queuedFollowupReadyIn(db, child); err != nil || ready {
		t.Fatalf("a follow-up of a parent queued again: ready %v, %v", ready, err)
	}
	if _, err := db.Exec(`UPDATE inbox SET retry_at=NULL WHERE id=?`, parent); err != nil {
		t.Fatal(err)
	}
	if ready, err := queuedFollowupReadyIn(db, child); err != nil || !ready {
		t.Fatalf("a follow-up of a pending parent never queued again: ready %v, %v", ready, err)
	}
}
