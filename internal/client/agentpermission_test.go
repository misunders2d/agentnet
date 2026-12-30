package client

import (
	"encoding/json"
	"errors"
	"slices"
	"testing"
	"time"

	"github.com/misunders2d/agentnet/internal/envelope"
	"github.com/misunders2d/agentnet/internal/protocol"
)

// bringOwn: host's person brings their own agent into conv, naming keys as
// allowed to ask and task it; other sees it active.
func bringOwn(t *testing.T, host, other *Agent, conv string, topic *string, keys ...string) string {
	t.Helper()
	p, err := host.InviteAgentInScope(tctx(t), conv, host.Address, "", nil, keys, "", topic)
	if err != nil {
		t.Fatal(err)
	}
	if stateAt(t, host, p.PID).State == PartInvited { // no agent is chosen on this fixture's host
		if _, err := host.AcceptParticipation(tctx(t), p.PID); err != nil {
			t.Fatal(err)
		}
	}
	eventually(t, "the agent active at "+other.Address, func() bool { return stateAt(t, other, p.PID).Claimable() })
	return p.PID
}

func askOf(t *testing.T, a *Agent, pid, kind, topic string) string {
	t.Helper()
	q, err := a.AskAgentInTopic(tctx(t), pid, kind, kind+" from "+a.Address, topic, nil)
	if err != nil {
		t.Fatal(err)
	}
	return q.ID
}

// Owner, December 24, 2026: "people not allowed to talk to agents should not
// be able to talk to them - regardless of which chat that is. group, dm,
// topic etc." A question waits exactly like a task, until that person's own
// invitation names the asker, a standing permission, or one accept.
func TestMemberWithoutPermissionCannotUseAgent(t *testing.T) {
	topic := protocol.NewID()
	for _, scope := range []string{"dm", "dm topic", "group"} {
		t.Run(scope, func(t *testing.T) {
			t.Parallel()
			var w *world
			var conv, in string
			var at *string
			if scope == "group" {
				var packet GroupContext
				w, _, packet, _ = groupTurnsFixture(t)
				conv = packet.State.Conv
			} else {
				w, conv, _, _ = agentWorld(t)
				if scope == "dm topic" {
					in, at = topic, &topic
				}
			}
			pid := bringOwn(t, w.bob, w.alice, conv, at)
			alice, bob := w.alice.Self().Fingerprint(), w.bob
			verdict := func(kind, pid string) int {
				t.Helper()
				id := askOf(t, w.alice, pid, kind, in)
				var key string
				eventually(t, "the request at bob's", func() bool {
					return bob.store.db.QueryRow(`SELECT id FROM inbox WHERE (id=? OR lid=(SELECT lid FROM inbox WHERE id=?)) AND replica=0`, id, id).Scan(&key) == nil
				})
				var state string
				if err := bob.store.db.QueryRow(`SELECT state FROM inbox WHERE id=?`, key).Scan(&state); err != nil || state == stateRunning {
					t.Fatalf("%s: %s %v", kind, state, err)
				}
				v, err := standingVerdict(bob.store.db, key)
				if err != nil {
					t.Fatal(err)
				}
				return v
			}
			for _, kind := range []string{envelope.KindQuestion, envelope.KindTask} {
				if v := verdict(kind, pid); v != verdictAsk {
					t.Fatalf("an unapproved member's %s: verdict %d, want it held", kind, v)
				}
			}
			if err := bob.Approve(w.alice.Address); err != nil {
				t.Fatal(err)
			}
			if q, k := verdict(envelope.KindQuestion, pid), verdict(envelope.KindTask, pid); q != verdictRun || k != verdictAsk {
				t.Fatalf("with a question permission: question %d, task %d", q, k)
			}
			if err := bob.Unapprove(w.alice.Address); err != nil {
				t.Fatal(err)
			}
			if _, err := bob.DismissParticipation(tctx(t), pid); err != nil {
				t.Fatal(err)
			}
			eventually(t, "dismissed at alice's", func() bool { return stateAt(t, w.alice, pid).State == PartDismissed })
			named := bringOwn(t, bob, w.alice, conv, at, alice)
			for _, kind := range []string{envelope.KindQuestion, envelope.KindTask} {
				if v := verdict(kind, named); v != verdictRun {
					t.Fatalf("a named member's %s: verdict %d, want it to run", kind, v)
				}
			}
			// A key change waiting for bob ends what the invitation gave.
			if _, err := bob.store.db.Exec(`UPDATE peers SET pending=public WHERE address=?`, w.alice.Address); err != nil {
				t.Fatal(err)
			}
			var stored int
			if err := bob.store.db.QueryRow(`SELECT count(*) FROM inbox WHERE conv=? AND pid=? AND replica=0`, conv, named).Scan(&stored); err != nil || stored == 0 {
				t.Fatalf("no request to check: %d %v", stored, err)
			}
			if ok, err := stateAt(t, bob, named).allows(bob.store.db, w.alice.Address, alice); err != nil || ok {
				t.Fatalf("a member whose key change waits is still allowed: %v", err)
			}
		})
	}
}

// Owner, December 24, 2026: inviting another person's agent gives nobody the
// right to use it. The inviter's choice is not sent, and an older app's
// invitation that names keys counts for nothing.
func TestOnlyTheAgentsPersonNamesWhoMayUseIt(t *testing.T) {
	w, conv, _, _ := agentWorld(t)
	alice := w.alice.Self().Fingerprint()
	p, err := w.alice.InviteAgent(tctx(t), conv, w.bob.Address, nil, []string{alice}, "")
	if err != nil {
		t.Fatal(err)
	}
	sent, err := w.alice.store.participationEvents(conv, p.PID)
	if err != nil || len(sent) == 0 || slices.ContainsFunc(sent, func(e protocol.ParticipationEvent) bool { return len(e.TaskKeys) != 0 }) {
		t.Fatalf("the inviter's choice was sent: %+v %v", sent, err)
	}
	old := sent[0]
	old.PID, old.TaskKeys = protocol.NewID(), []string{alice}
	old.Sign(w.alice.id.Sign)
	if err := w.alice.recordAndSend(tctx(t), old); err != nil {
		t.Fatal(err)
	}
	eventually(t, "the older invitation", func() bool { return pollState(t, w.bob, old.PID).State == PartInvited })
	for _, a := range []*Agent{w.alice, w.bob} {
		if got := stateAt(t, a, old.PID).TaskKeys; len(got) != 0 {
			t.Fatalf("%s counts a stranger's grant: %v", a.Address, got)
		}
	}
}

// Someone allowed one agent once cannot reach the person's other agents
// through it: the tag waits for the owner on the device that hosts them.
func TestAgentTagCarriesItsRequestersPermission(t *testing.T) {
	w, server, conv, laptopPID, serverPID, _ := ownAgentsWorld(t)
	log := installTagScript(t, serverPID, serverPID, laptopPID, false)
	ask, err := w.bob.AskAgent(tctx(t), laptopPID, envelope.KindQuestion, "BOB_ASKS: get the disk checked")
	if err != nil {
		t.Fatal(err)
	}
	waitState(t, w.alice, ask.ID, stateAwaiting)
	if err := w.alice.Accept(ask.ID); err != nil {
		t.Fatal(err)
	}
	var id, state string
	eventually(t, "the tag held for the owner", func() bool {
		err := server.store.db.QueryRow(`SELECT id, state FROM inbox WHERE conv=? AND pid=? AND body LIKE '%TAGGED_WORK%' AND replica=0`, conv, serverPID).Scan(&id, &state)
		return err == nil && state == stateAwaiting
	})
	if got := tagRuns(t, log, ""); got != 1 {
		t.Fatalf("runs = %d, want 1: only the accepted request", got)
	}
	if err := server.Accept(id); err != nil {
		t.Fatal(err)
	}
	tagReport(t, w.bob, conv, ask.ID)
}

// An edit of a request accepted once is not covered by that accept.
func TestEditAfterOneAcceptWaitsAgain(t *testing.T) {
	stub := installAgentStub(t)
	w, conv, _, stopBob := agentWorld(t)
	pid := bringOwn(t, w.bob, w.alice, conv, nil)
	ask, err := w.alice.AskAgent(tctx(t), pid, envelope.KindQuestion, "HARMLESS")
	if err != nil {
		t.Fatal(err)
	}
	ref := ControlRef{Conv: conv, ID: ask.LID, Fingerprint: w.alice.Self().Fingerprint()}
	eventually(t, "the question at bob's", func() bool { return jobState(t, w.bob, ask.ID) != "" })
	if _, err := w.bob.store.db.Exec(`UPDATE inbox SET state=? WHERE id=?`, stateAccepted, ask.ID); err != nil { // accepted, no worker free yet
		t.Fatal(err)
	}
	if _, err := w.alice.Revise(tctx(t), ref, "SOMETHING_ELSE"); err != nil {
		t.Fatal(err)
	}
	waitState(t, w.bob, ask.ID, stateAwaiting)
	// Bob decides on the text that would run, not on the one it replaced.
	if p, err := w.bob.PageReview(); err != nil || len(p.Conv) != 1 || p.Conv[0].Body != "SOMETHING_ELSE" {
		t.Fatalf("the request bob decides on: %+v %v", p.Conv, err)
	}
	if m, err := w.bob.Review(); err != nil || len(m) != 1 || m[0].Body != "SOMETHING_ELSE" {
		t.Fatalf("the request listed in the terminal: %+v %v", m, err)
	}

	// While it runs, or waits for other agents, an edit is refused and never
	// becomes the text a later attempt gives.
	// Its run still holds its lane, so a worker's wake leaves it waiting.
	w.bob.workerLanes.Lock()
	w.bob.workerLanes.jobs = map[string]executionLane{ask.ID: {}}
	w.bob.workerLanes.Unlock()
	if _, err := w.bob.store.db.Exec(`UPDATE inbox SET state=?,attempts=1 WHERE id=?`, stateHelpersWaiting, ask.ID); err != nil {
		t.Fatal(err)
	}
	w.bob.workerLanes.Lock()
	w.bob.wakeParkedRequests()
	w.bob.workerLanes.Unlock()
	if _, err := w.alice.Revise(tctx(t), ref, "NOT_ALLOWED_EITHER"); err != nil {
		t.Fatal(err)
	}
	refused := func(want int) {
		t.Helper()
		eventually(t, "the edit refused", func() bool {
			var n int
			w.bob.store.db.QueryRow(`SELECT count(*) FROM inbox WHERE reply_to=? AND sub=? AND state=? AND detail=?`, ask.ID, requestEditJob, stateNotRun, editNotApprovedDetail).Scan(&n)
			return n == want
		})
		if _, text, _ := currentRequestEdit(w.bob.store.db, ask.ID); text != "SOMETHING_ELSE" {
			t.Fatalf("a refused edit is still the request's text for its next attempt: %q", text)
		}
	}
	refused(1)
	// Sending the refused text once more is refused as well.
	if _, err := w.alice.Revise(tctx(t), ref, "NOT_ALLOWED_EITHER"); err != nil {
		t.Fatal(err)
	}
	refused(2)
	stopBob()
	time.Sleep(200 * time.Millisecond)
	if stub.runs() != 0 {
		t.Fatalf("runs = %d", stub.runs())
	}

	// An accept given for the text bob was shown covers no other.
	if err := w.bob.SetResponder(&Responder{Harness: "agentstub", Dir: stub.dir}); err != nil {
		t.Fatal(err)
	}
	if _, err := w.bob.store.db.Exec(`UPDATE inbox SET state=? WHERE id=?`, stateAwaiting, ask.ID); err != nil {
		t.Fatal(err)
	}
	_, first := requestTextNow(w.bob.store.db, "", "HARMLESS")
	if err := w.bob.AcceptShown(ask.ID, first); !errors.Is(err, errEditedSinceShown) || jobState(t, w.bob, ask.ID) != stateAwaiting {
		t.Fatalf("accepted a text bob was not shown: %v", err)
	}
	if err := w.bob.AcceptShown(ask.ID, w.bob.RequestTextID(ask.ID)); err != nil || jobState(t, w.bob, ask.ID) != stateAccepted {
		t.Fatalf("the text bob was shown: %v", err)
	}
}

// A device's permission does not cover it while a change of its key waits for
// this person.
func TestQuestionPermissionWaitsForAChangedKey(t *testing.T) {
	w, _, _, _ := agentWorld(t)
	if err := w.bob.Approve(w.alice.Address); err != nil {
		t.Fatal(err)
	}
	key := w.alice.Self().Fingerprint()
	for _, pending := range []bool{false, true} {
		if pending {
			if _, err := w.bob.store.db.Exec(`UPDATE peers SET pending=public WHERE address=?`, w.alice.Address); err != nil {
				t.Fatal(err)
			}
		}
		if ok, err := standingRequest(w.bob.store.db, envelope.KindQuestion, w.alice.Address, key); err != nil || ok == pending {
			t.Fatalf("change waits %v: allowed %v %v", pending, ok, err)
		}
	}
}

// An edit waiting for the live run is not handed over once its author's
// permission has ended.
func TestQueuedEditNeedsPermissionAtHandover(t *testing.T) {
	w, conv, _, stopBob := agentWorld(t)
	pid := bringOwn(t, w.bob, w.alice, conv, nil)
	allowAsker(t, w.bob, w.alice, false)
	ask, err := w.alice.AskAgent(tctx(t), pid, envelope.KindQuestion, "FIRST")
	if err != nil {
		t.Fatal(err)
	}
	eventually(t, "the question at bob's", func() bool { return jobState(t, w.bob, ask.ID) != "" })
	if _, err := w.bob.store.db.Exec(`UPDATE inbox SET state=?,attempts=1 WHERE id=?`, stateRunning, ask.ID); err != nil {
		t.Fatal(err)
	}
	if _, err := w.alice.Revise(tctx(t), ControlRef{Conv: conv, ID: ask.LID, Fingerprint: w.alice.Self().Fingerprint()}, "SECOND"); err != nil {
		t.Fatal(err)
	}
	edit := func() (id, state, detail string) {
		w.bob.store.db.QueryRow(`SELECT id,state,coalesce(detail,'') FROM inbox WHERE reply_to=? AND sub=?`, ask.ID, requestEditJob).Scan(&id, &state, &detail)
		return
	}
	eventually(t, "the edit queued", func() bool { _, state, _ := edit(); return state == stateAgentWaiting })
	stopBob()
	if err := w.bob.Unapprove(w.alice.Address); err != nil {
		t.Fatal(err)
	}
	if _, ok, err := w.bob.claimNativeFollowup(job{ID: ask.ID, Conv: conv, PID: pid, Kind: envelope.KindQuestion,
		Target: &envelope.Target{Address: w.bob.Address, Fingerprint: w.bob.Self().Fingerprint()}}); err != nil || ok {
		t.Fatalf("the edit was handed over after the permission ended: %v %v", ok, err)
	}
	if _, state, detail := edit(); state != stateNotRun || detail != editNotApprovedDetail {
		t.Fatalf("the edit: %s: %s", state, detail)
	}
}

// A run serving its own person may ask their other agents when the request
// came through an agent of theirs on another device, a server included.
func TestRunForItsOwnPersonThroughTheirServer(t *testing.T) {
	w, conv, _, stopBob := agentWorld(t)
	server := linkedVia(t, w.bob, "server", w.bob.ApproveAgentLink)
	stopBob()
	target, _ := json.Marshal(envelope.Target{Address: w.bob.Address, Fingerprint: w.bob.Self().Fingerprint()})
	root, middle := protocol.NewID(), protocol.NewID()
	author := protocol.NewID()
	human, _ := json.Marshal(envelope.HumanTurn{AuthorPID: author, Proof: []protocol.ParticipationEvent{{PID: author, Type: protocol.EventScope}}})
	for _, r := range []struct {
		id, reply, human string
		from             *Agent
	}{{root, "", "", w.bob}, {middle, root, string(human), server}} {
		if _, err := w.bob.store.db.Exec(`INSERT INTO inbox(id,lid,sender,ts,kind,body,received_at,state,verified_by,conv,target,reply_to,human) VALUES(?,?,?,1,'question','x',1,'running',?,?,?,nullif(?,''),nullif(?,''))`,
			r.id, r.id, r.from.Address, r.from.Self().Fingerprint(), conv, string(target), r.reply, r.human); err != nil {
			t.Fatal(err)
		}
	}
	ask := func() error {
		return w.bob.runMayRequest(conv, middle, server.Address, server.Self().Fingerprint(), envelope.KindTask)
	}
	if err := ask(); err != nil {
		t.Fatalf("the owner's own work was refused: %v", err)
	}
	if _, err := w.bob.store.db.Exec(`UPDATE inbox SET sender=?,verified_by=? WHERE id=?`, w.alice.Address, w.alice.Self().Fingerprint(), root); err != nil {
		t.Fatal(err)
	}
	if ask() == nil {
		t.Fatal("an unapproved person reached the owner's other agents through the owner's server")
	}
}

// MEL-964: the status can outlive the agent. Dismissal must retire only
// the unanswered approval, even if no later status can reach the asker.
func TestDismissedAgentAwaitingQuestion(t *testing.T) {
	for _, scope := range []string{"dm", "group topic reply"} {
		t.Run(scope, func(t *testing.T) {
			stub := installAgentStub(t)
			var w *world
			var viewers []*Agent
			var conv, topic string
			var at *string
			if scope == "dm" {
				w, conv, _, _ = agentWorld(t)
			} else {
				var packet GroupContext
				var carol *Agent
				w, carol, packet, _ = groupTurnsFixture(t)
				phone := linked(t, w.alice)
				publishGroupFixtureCaps(t, phone, true)
				viewers = []*Agent{phone, carol}
				conv, topic = packet.State.Conv, protocol.NewID()
				at = &topic
			}
			setResponder(t, w.bob, "agentstub", stub.dir, time.Minute)
			pid := bringOwn(t, w.bob, w.alice, conv, at)
			if scope != "dm" {
				eventually(t, "asker holds the public group scope", func() bool {
					p := pollState(t, w.alice, pid)
					return p.Claimable() && p.Scope != ""
				})
			}
			ask := func(body, reply string) ConvSent {
				t.Helper()
				q, err := w.alice.askAgentInTopic(tctx(t), pid, envelope.KindQuestion, body, topic, reply, nil)
				if err != nil {
					t.Fatal(err)
				}
				waitState(t, w.bob, q.ID, stateAwaiting)
				eventually(t, "asker sees waiting for approval", func() bool {
					_, e, err := w.alice.convReply(conv, q.LID)
					return err == nil && e != nil && e.State == stateAwaiting
				})
				return q
			}
			done := ask("first", "")
			if err := w.bob.Accept(done.ID); err != nil {
				t.Fatal(err)
			}
			answer := replyAt(t, w.alice, conv, done.ID)
			pending := ask("second", answer.LID)
			for _, viewer := range viewers {
				eventually(t, "pending approval at "+viewer.Address, func() bool {
					e := convExec(t, viewer, conv, pending.LID)
					return e != nil && e.State == stateAwaiting
				})
			}
			by := w.bob
			if scope == "dm" {
				by = w.alice
			}
			if _, err := by.DismissParticipation(tctx(t), pid); err != nil {
				t.Fatal(err)
			}
			eventually(t, "dismissal at host", func() bool { return pollState(t, w.bob, pid).State == PartDismissed })
			eventually(t, "dismissal at asker", func() bool { return pollState(t, w.alice, pid).State == PartDismissed })
			checkDismissedApproval(t, w.bob, conv, pending.ID)
			for _, viewer := range append(viewers, w.bob) {
				eventually(t, "dismissal at "+viewer.Address, func() bool { return pollState(t, viewer, pid).State == PartDismissed })
				if e := convExec(t, viewer, conv, pending.LID); e == nil || e.State != stateNotRun || e.Attempt != 0 || e.Detail != dismissedApprovalDetail {
					t.Errorf("dismissed approval at %s: %+v", viewer.Address, e)
				}
			}
			if err := w.bob.Accept(pending.ID); err == nil {
				t.Fatal("accepted after dismissal")
			}
			if v, err := standingVerdict(w.bob.store.db, pending.ID); err != nil || v != verdictStop || stub.runs() != 1 {
				t.Fatalf("verdict %d runs %d: %v", v, stub.runs(), err)
			}
			if reply, e, err := w.alice.convReply(conv, pending.LID); err != nil || reply != nil || e == nil || e.State != "not_run" || e.Detail != "not run: the agent left the chat" {
				t.Fatalf("after dismissal: %+v %+v %v", reply, e, err)
			}
			// A dismissed group host can no longer publish a status. Its
			// caller must settle the prior approval from the signed end alone.
			if scope == "dm" {
				eventually(t, "signed not-run status with dismissal reason", func() bool {
					self := w.alice.Self().Fingerprint()
					rows, err := w.alice.store.convControls(conv, w.alice.Address, self, []string{pending.LID})
					e := execViews(rows)[ControlRef{ID: pending.LID, Fingerprint: self}]
					return err == nil && e.State == stateNotRun && e.Detail == dismissedApprovalDetail && e.Attempt == 0
				})
			}
			if reply, _, err := w.alice.convReply(conv, done.LID); err != nil || reply == nil || reply.Body != answer.Body {
				t.Fatalf("lost completed answer: %+v %v", reply, err)
			}
		})
	}
}

func checkDismissedApproval(t *testing.T, host *Agent, conv, id string) {
	t.Helper()
	if inboxCount(t, host, `id=? AND state=? AND detail=? AND attempts=0`, id, stateNotRun, dismissedApprovalDetail) != 1 {
		t.Errorf("dismissed host job lacks exact unstarted outcome: %s", jobState(t, host, id))
	}
	page, err := host.PageReview()
	if err != nil || slices.ContainsFunc(page.Conv, func(r ConvReview) bool { return r.ID == id }) {
		t.Errorf("still in review: %v", err)
	}
	if ids, _, err := host.store.unnotified(); err != nil || slices.Contains(ids, id) {
		t.Errorf("still alerts: %v", err)
	}
	topics, err := host.ChatTopics(conv)
	if err != nil {
		t.Fatal(err)
	}
	msgs, err := host.ConversationMessages(conv)
	if err != nil {
		t.Fatal(err)
	}
	main, err := host.ChatMainTopicForMessages(conv, msgs)
	if err != nil {
		t.Fatal(err)
	}
	if main != nil {
		topics = append(topics, *main)
	}
	for _, topic := range topics {
		if slices.Contains(topic.PendingIDs, id) {
			t.Errorf("still pending in topic %s", topic.ID)
		}
	}
}

// Upgrade recovery is idempotent. Dismissal does not rewrite an admitted run,
// a decision already made, a different target, or another not-run reason.
func TestDismissedApprovalRecovery(t *testing.T) {
	w, conv, _, stop := agentWorld(t)
	pid := bringOwn(t, w.bob, w.alice, conv, nil)
	stop()
	if _, err := w.bob.DismissParticipation(tctx(t), pid); err != nil {
		t.Fatal(err)
	}
	target := envelope.Target{Address: w.bob.Address, Fingerprint: w.bob.Self().Fingerprint()}
	for _, tc := range []struct {
		state    string
		attempts int
		other    bool
	}{
		{stateAccepted, 0, false}, {stateRunning, 1, false}, {stateAnswered, 1, false}, {stateNotRun, 0, false}, {stateJobFailed, 1, false},
		{stateAwaiting, 1, false}, {stateAwaiting, 0, true}, {stateAwaiting, 0, false},
	} {
		id := protocol.NewID()
		dest := target
		if tc.other {
			dest.AgentID = protocol.NewID()
		}
		if _, err := w.bob.store.db.Exec(`INSERT INTO inbox(id,lid,sender,ts,kind,body,received_at,received_ms,state,verified_by,conv,pid,target,attempts,detail)
			VALUES(?,?,?,1,'question','x',1,1000,?,?,?,?,?,?,'original')`, id, id, w.alice.Address, tc.state, w.alice.Self().Fingerprint(), conv, pid, targetJSON(&dest), tc.attempts); err != nil {
			t.Fatal(err)
		}
		for range 2 {
			if err := inTx(w.bob.store.db, closeDismissedApprovals); err != nil {
				t.Fatal(err)
			}
		}
		state, detail, due := tc.state, "original", 0
		if state == stateAwaiting && tc.attempts == 0 && !tc.other {
			state, detail, due = stateNotRun, dismissedApprovalDetail, 1
		}
		if inboxCount(t, w.bob, `id=? AND state=? AND detail=? AND attempts=? AND status_due=?`, id, state, detail, tc.attempts, due) != 1 {
			t.Fatalf("incorrect recovery for %+v", tc)
		}
		if due == 1 {
			if e := convExec(t, w.bob, conv, id); e == nil || e.State != stateNotRun || e.Detail != dismissedApprovalDetail || e.Attempt != 0 {
				t.Fatalf("unpublished local outcome: %+v", e)
			}
		}
	}
}
