package client

import (
	"encoding/json"
	"strings"
	"testing"
	"time"

	"github.com/misunders2d/agentnet/internal/envelope"
	"github.com/misunders2d/agentnet/internal/protocol"
)

// MEL-894 part B: an edit survives a rerun or continuation of its request,
// an unconfirmed handover is never replayed automatically, and the
// requester's edit status says what is known.

type mel894 struct {
	t    *testing.T
	a    *Agent
	from string
	key  string
	orig envelope.Inner
}

func newMel894(t *testing.T) *mel894 {
	t.Helper()
	w := newWorld(t, "")
	if err := w.bob.Approve(w.alice.Address); err != nil {
		t.Fatal(err)
	}
	if err := w.bob.SetResponder(&Responder{Harness: "claude", Dir: t.TempDir()}); err != nil {
		t.Fatal(err)
	}
	m := &mel894{t: t, a: w.bob, from: w.alice.Address, key: w.alice.Self().Fingerprint()}
	m.orig = envelope.Inner{V: envelope.Version, ID: protocol.NewID(), From: m.from, To: w.bob.Address,
		TS: time.Now().Unix(), Kind: envelope.KindQuestion, Body: "Original instructions"}
	if err := m.a.store.addInbox(m.orig, m.key); err != nil {
		t.Fatal(err)
	}
	return m
}

// claim claims the request's run and hands its prompt over, as runJobOnce does:
// the edit the prompt gives is carried at the handoff (handOverEditOf).
func (m *mel894) claim(wantAttempt int64, wantBody string) {
	m.t.Helper()
	j, found, err := m.a.store.claimJob("stub")
	if err != nil || !found || j.ID != m.orig.ID || j.Body != wantBody {
		m.t.Fatalf("claim: %+v %t %v (want body %q)", j, found, err, wantBody)
	}
	j.nativeAttempt = wantAttempt // as runJobOnce reads it
	if why, stop := m.a.handOverEditOf(j, j.bodyEdit); why != "" || stop {
		m.t.Fatalf("handoff: %q %t", why, stop)
	}
	if got := m.int(`SELECT attempts FROM inbox WHERE id=?`, m.orig.ID); got != wantAttempt {
		m.t.Fatalf("attempt %d, want %d", got, wantAttempt)
	}
}

func (m *mel894) noClaim() {
	m.t.Helper()
	if j, found, err := m.a.store.claimJob("stub"); err != nil || found {
		m.t.Fatalf("an extra run was claimed: %+v %t %v", j, found, err)
	}
}

func (m *mel894) edit(rev int64, text string) {
	m.t.Helper()
	body, _ := json.Marshal(envelope.Revision{Rev: rev, Text: text})
	in := envelope.Inner{V: envelope.Version3, ID: protocol.NewID(), From: m.from, To: m.orig.To, TS: m.orig.TS,
		Kind: envelope.KindMessage, Sub: envelope.SubRevision, Body: string(body), Ref: &envelope.Ref{ID: m.orig.ID, Fingerprint: m.key}}
	if err := m.a.store.addControlInbox(in, m.key, false); err != nil {
		m.t.Fatal(err)
	}
}

func (m *mel894) int(q string, args ...any) int64 {
	m.t.Helper()
	var n int64
	if err := m.a.store.db.QueryRow(q, args...).Scan(&n); err != nil {
		m.t.Fatal(err)
	}
	return n
}

func (m *mel894) exec(q string, args ...any) {
	m.t.Helper()
	if _, err := m.a.store.db.Exec(q, args...); err != nil {
		m.t.Fatal(err)
	}
}

func (m *mel894) editJob() string {
	m.t.Helper()
	var id string
	if err := m.a.store.db.QueryRow(`SELECT id FROM inbox WHERE sub=? AND reply_to=?`, requestEditJob, m.orig.ID).Scan(&id); err != nil {
		m.t.Fatalf("no edit job: %v", err)
	}
	return id
}

// The phase the requester's devices are told for the one edit job.
func (m *mel894) phase() string { m.t.Helper(); return mel894Phase(m.t, m.a, "", m.from) }

func mel894Phase(t *testing.T, a *Agent, conv, peer string) string {
	t.Helper()
	rows, err := a.store.projectLocalEditStatuses(nil, conv, peer)
	if err != nil || len(rows) != 1 {
		t.Fatalf("edit statuses: %d %v", len(rows), err)
	}
	var st envelope.Status
	if err := json.Unmarshal([]byte(rows[0].body), &st); err != nil {
		t.Fatal(err)
	}
	_, phase, _ := parseEditStatus(st.Detail)
	return phase
}

// The live handover was written, then the run died before agy confirmed it
// (requestfollowupnative.go's unknown outcome).
func (m *mel894) unconfirmedHandover(attempt int64) string {
	m.t.Helper()
	id := m.editJob()
	m.exec(`UPDATE inbox SET state=?,detail=?,steering_parent=?,steering_attempt=?,attempts=attempts+1 WHERE id=?`,
		stateNeedHuman, editUnknownDetail, m.orig.ID, attempt, id)
	return id
}

func TestMEL894RetryCarriesUnconfirmedEdit(t *testing.T) {
	m := newMel894(t)
	m.claim(1, "Original instructions")
	m.edit(1, "Edited instructions")
	job := m.unconfirmedHandover(1)
	if p := m.phase(); p != "unconfirmed" {
		t.Fatalf("unknown delivery told as %q", p)
	}
	if err := m.a.store.finishJob(m.orig.ID, stateJobFailed, "the run died", 1); err != nil {
		t.Fatal(err)
	}
	m.noClaim() // nothing reruns by itself
	if err := m.a.Accept(m.orig.ID); err != nil {
		t.Fatal(err)
	}
	m.claim(2, "Edited instructions")
	if got := m.int(`SELECT count(*) FROM inbox WHERE id=? AND state=? AND steering_parent=? AND steering_attempt=2`, job, stateSteered, m.orig.ID); got != 1 {
		t.Fatal("the unconfirmed edit was not carried into attempt 2")
	}
	if p := m.phase(); p != "running" { // in the prompt; not yet proven received
		t.Fatalf("carried edit told as %q", p)
	}
	m.noClaim() // the edit never also runs as its own follow-up
	if err := m.a.store.finishJob(m.orig.ID, stateJobFailed, "failed again", 2); err != nil {
		t.Fatal(err)
	}
	if p := m.phase(); p != "failed" {
		t.Fatalf("after the carrying attempt failed the edit is %q", p)
	}
	m.noClaim()
	if err := m.a.Accept(m.orig.ID); err != nil { // a second explicit retry
		t.Fatal(err)
	}
	m.claim(3, "Edited instructions")
	if p := m.phase(); p != "running" {
		t.Fatalf("second retry: carried edit told as %q", p)
	}

	var original string
	if err := m.a.store.db.QueryRow(`SELECT body FROM inbox WHERE id=?`, m.orig.ID).Scan(&original); err != nil || original != m.orig.Body {
		t.Fatalf("the admitted message changed: %q %v", original, err)
	}
}

func TestMEL894RetryCarriesEditMadeAfterFailure(t *testing.T) {
	m := newMel894(t)
	m.claim(1, "Original instructions")
	if err := m.a.store.finishJob(m.orig.ID, stateJobFailed, "the run died", 1); err != nil {
		t.Fatal(err)
	}
	m.edit(1, "Edited while failed")
	if err := m.a.Accept(m.orig.ID); err != nil {
		t.Fatal(err)
	}
	m.claim(2, "Edited while failed")
}

func TestMEL894SupersededEditJobUntouched(t *testing.T) {
	m := newMel894(t)
	m.claim(1, "Original instructions")
	m.edit(1, "First edit")
	first := m.unconfirmedHandover(1)
	m.edit(2, "Second edit")
	if err := m.a.store.finishJob(m.orig.ID, stateJobFailed, "the run died", 1); err != nil {
		t.Fatal(err)
	}
	if err := m.a.Accept(m.orig.ID); err != nil {
		t.Fatal(err)
	}
	m.claim(2, "Second edit")
	if got := m.int(`SELECT count(*) FROM inbox WHERE id=? AND state=? AND steering_attempt=1`, first, stateNeedHuman); got != 1 {
		t.Fatal("an edit job of an older revision was folded")
	}
	if got := m.int(`SELECT count(*) FROM inbox WHERE sub=? AND reply_to=? AND state=? AND steering_attempt=2`, requestEditJob, m.orig.ID, stateSteered); got != 1 {
		t.Fatal("the selected revision's queued job was not carried")
	}
}

// wireOf is the phase tellStatus (headless.go) sends for an edit job, read
// through the same predicates, as a receiving device parses it; due says a
// status is still to be told.
func (m *mel894) wireOf(job string) (phase string, send, due bool) {
	m.t.Helper()
	var state, rev string
	var handover, unconfirmed, silent bool
	if err := m.a.store.db.QueryRow(`SELECT `+editShownState("inbox")+`,ref_id,steering_parent IS NOT NULL,coalesce(`+editUnconfirmed("inbox")+`,0),coalesce(`+editSilent("inbox")+`,0),status_due>0 FROM inbox WHERE id=?`, job).
		Scan(&state, &rev, &handover, &unconfirmed, &silent, &due); err != nil {
		m.t.Fatal(err)
	}
	detail, send := editWireDetail(rev, state, handover, unconfirmed, silent)
	if !send {
		return "", false, due
	}
	id, phase, known := parseEditStatus(detail)
	if id != rev || !known {
		m.t.Fatalf("%q is not read as the edit's status", detail)
	}
	return phase, true, due
}

// park ends the current attempt waiting for one helper ask that has
// finished, recording its park as parkForHelpers does.
func (m *mel894) park() {
	m.t.Helper()
	m.exec(`UPDATE inbox SET state=? WHERE id=?`, stateHelpersWaiting, m.orig.ID)
	m.exec(`INSERT INTO request_waits(request,child,attempt) SELECT id,?,attempts FROM inbox WHERE id=?`, protocol.NewID(), m.orig.ID)
	m.exec(`INSERT OR REPLACE INTO request_parks(request,attempt,note) SELECT id,attempts,'' FROM inbox WHERE id=?`, m.orig.ID)
}

func TestMEL894HelperWakePausesOnUnconfirmedEdit(t *testing.T) {
	m := newMel894(t)
	m.claim(1, "Original instructions")
	m.edit(1, "Edited instructions")
	m.unconfirmedHandover(1)
	// The device's own person, whose attention a needs_human raises.
	m.exec(`INSERT INTO persons(person,label,seq,hash,record,state,pinned_at) VALUES('me','me',1,'h','{}',?,0)`, personSelf)
	m.park()
	m.a.wakeParkedRequests()
	var state, detail string
	if err := m.a.store.db.QueryRow(`SELECT state,coalesce(detail,'') FROM inbox WHERE id=?`, m.orig.ID).Scan(&state, &detail); err != nil || state != stateNeedHuman || detail != editPausedDetail {
		t.Fatalf("automatic continuation after an unconfirmed edit: %s %q %v", state, detail, err)
	}
	if got := m.int(`SELECT count(*) FROM request_waits WHERE request=? AND woke=1 AND outcome IS NOT NULL`, m.orig.ID); got != 1 {
		t.Fatal("the helpers' outcomes were not kept while paused")
	}
	if got := m.int(`SELECT count(*) FROM attention_marks WHERE lid=? AND state='unread'`, m.orig.ID); got != 1 {
		t.Fatal("the paused continuation raised no attention for its person")
	}
	m.noClaim()
	if err := m.a.Accept(m.orig.ID); err != nil {
		t.Fatal(err)
	}
	m.claim(2, "Edited instructions")
	prompt, err := m.a.helperResultsPrompt(m.orig.ID)
	if err != nil || !strings.Contains(prompt, "no answer will come") {
		t.Fatalf("explicit continuation lost the helpers' outcomes: %q %v", prompt, err)
	}
	if p := m.phase(); p != "running" {
		t.Fatalf("carried edit told as %q", p)
	}
}

func TestMEL894HelperWakeCarriesUnsentEdit(t *testing.T) {
	m := newMel894(t)
	m.claim(1, "Original instructions")
	m.park()
	m.edit(1, "Edited while parked") // queued for attempt 1; never sent
	job := m.editJob()
	if p := m.phase(); p != "queued" {
		t.Fatalf("queued edit told as %q", p)
	}
	m.noClaim() // waits for its parent
	m.a.wakeParkedRequests()
	if got := m.int(`SELECT count(*) FROM inbox WHERE id=? AND state=?`, m.orig.ID, stateAccepted); got != 1 {
		t.Fatal("an unsent edit paused the automatic continuation")
	}
	m.claim(2, "Edited while parked")
	if got := m.int(`SELECT count(*) FROM inbox WHERE id=? AND state=? AND steering_attempt=2`, job, stateSteered); got != 1 {
		t.Fatal("the unsent edit was orphaned on attempt 2")
	}
	m.noClaim()
}

func TestMEL894EditPhaseParsing(t *testing.T) {
	id := protocol.NewID()
	if got, phase, known := parseEditStatus(editStatusDetail(id, "unconfirmed")); got != id || phase != "unconfirmed" || !known {
		t.Fatalf("unconfirmed: %q %q", got, phase)
	}
	// A later phase is still an edit's status, never read as the request's.
	if got, phase, known := parseEditStatus(editStatusDetail(id, "someday")); got != id || phase != "" || known {
		t.Fatalf("future phase: %q %q", got, phase)
	}
	// The empty phase is a superseded edit's, which clears its earlier phase.
	if got, phase, known := parseEditStatus(editStatusDetail(id, "")); got != id || phase != "" || !known {
		t.Fatalf("superseded phase: %q %q %t", got, phase, known)
	}
	if editStateWord(stateNeedHuman, true, false, false) != "failed" || editStateWord(stateNeedHuman, true, true, false) != "unconfirmed" || editStateWord(stateInterrupt, true, false, false) != "failed" ||
		editStateWord(stateNotRun, true, false, true) != "" {
		t.Fatal("edit phase mapping")
	}
}

// The incident's path: an agent request in a conversation topic, claimed by
// claimAgentPage. Edit, unconfirmed handover, the run dies, explicit retry.
func TestMEL894TopicRetryCarriesUnconfirmedEdit(t *testing.T) {
	stub := installAgentStub(t)
	w, _, packet, _ := groupTurnsFixture(t)
	a := w.bob
	p := p6Member(t, w.alice, a, packet.State.Conv)
	if err := a.Approve(w.alice.Address); err != nil {
		t.Fatal(err)
	}
	id := protocol.NewID()
	if _, err := w.alice.AskAgentInTopicQueued(id, p.PID, envelope.KindQuestion, "Compare the two colors", "", nil, protocol.NewID(), 0); err != nil {
		t.Fatal(err)
	}
	waitState(t, a, id, stateAgentWaiting)
	claim := func(want string) {
		t.Helper()
		j, found, _, _, err := a.store.claimAgentPage("agentstub", a.Address, a.Self().Fingerprint(), 0, agentPage)
		if err != nil || !found || j.ID != id || j.Body != want {
			t.Fatalf("claim: %+v %t %v (want %q)", j, found, err, want)
		}
	}
	claim("Compare the two colors")
	ref := ControlRef{Conv: packet.State.Conv, ID: id, Fingerprint: w.alice.Self().Fingerprint()}
	if _, err := w.alice.Revise(tctx(t), ref, "Write the comparison in English"); err != nil {
		t.Fatal(err)
	}
	var edit string
	eventually(t, "edit queued for the running request", func() bool {
		return a.store.db.QueryRow(`SELECT id FROM inbox WHERE sub=? AND reply_to=?`, requestEditJob, id).Scan(&edit) == nil
	})
	if _, err := a.store.db.Exec(`UPDATE inbox SET state=?,detail=?,steering_parent=?,steering_attempt=1,attempts=attempts+1 WHERE id=?`, stateNeedHuman, editUnknownDetail, id, edit); err != nil {
		t.Fatal(err)
	}
	if err := a.endJob(id, stateJobFailed, "the run died", 1); err != nil {
		t.Fatal(err)
	}
	// The owner sets a runner and retries; bob's daemon owns the claim.
	if err := a.SetResponder(&Responder{Harness: "agentstub", Dir: stub.dir}); err != nil {
		t.Fatal(err)
	}
	if err := a.Accept(id); err != nil {
		t.Fatal(err)
	}
	m := replyAt(t, w.alice, packet.State.Conv, id) // the requester's receipt
	if stub.runs() != 1 || !strings.Contains(stub.last(), "Write the comparison in English") || strings.Contains(stub.last(), "Compare the two colors") {
		t.Fatalf("one native run with the edit wanted: %d runs, prompt %q", stub.runs(), stub.last())
	}
	if !strings.Contains(m.Body, "the deploy failed at step 3") {
		t.Fatalf("reply: %q", m.Body)
	}
	var attempt int64
	if err := a.store.db.QueryRow(`SELECT steering_attempt FROM inbox WHERE id=?`, edit).Scan(&attempt); err != nil || attempt != 2 {
		t.Fatalf("edit job after the retry: attempt %d %v", attempt, err)
	}
}

// Edit A's handover is unconfirmed, edit B is still queued; helpers finish.
// The paused continuation lets neither run on its own; Continue carries B once.
func TestMEL894HelperPauseHoldsNewerQueuedEdit(t *testing.T) {
	m := newMel894(t)
	m.claim(1, "Original instructions")
	m.edit(1, "Edit A")
	a := m.unconfirmedHandover(1)
	m.edit(2, "Edit B")
	var b string
	if err := m.a.store.db.QueryRow(`SELECT id FROM inbox WHERE sub=? AND reply_to=? AND id<>?`, requestEditJob, m.orig.ID, a).Scan(&b); err != nil {
		t.Fatal(err)
	}
	m.park()
	m.a.wakeParkedRequests()
	if got := m.int(`SELECT count(*) FROM inbox WHERE id=? AND state=?`, m.orig.ID, stateNeedHuman); got != 1 {
		t.Fatal("not paused")
	}
	if ready, err := queuedFollowupReadyIn(m.a.store.db, b); err != nil || ready {
		t.Fatalf("edit B is claimable on its own during the pause: %t %v", ready, err)
	}
	// An ordinary follow-up queued behind the same request is not an edit: it
	// proceeds while the request waits for its person, as before.
	ordinary := envelope.Inner{V: envelope.Version, ID: protocol.NewID(), From: m.from, To: m.orig.To,
		TS: time.Now().Unix(), Kind: envelope.KindQuestion, Body: "An unrelated next question"}
	if err := m.a.store.addInbox(ordinary, m.key); err != nil {
		t.Fatal(err)
	}
	m.exec(`UPDATE inbox SET queued_followup_parent=?,queued_followup_attempt=1 WHERE id=?`, m.orig.ID, ordinary.ID)
	if ready, err := queuedFollowupReadyIn(m.a.store.db, ordinary.ID); err != nil || !ready {
		t.Fatalf("the pause blocked an ordinary queued follow-up: %t %v", ready, err)
	}
	if j, found, err := m.a.store.claimJob("stub"); err != nil || !found || j.ID != ordinary.ID {
		t.Fatalf("the ordinary follow-up did not run during the pause: %+v %t %v", j, found, err)
	}
	m.noClaim() // edit B still waits for the continuation
	if err := m.a.Accept(m.orig.ID); err != nil {
		t.Fatal(err)
	}
	m.claim(2, "Edit B")
	if got := m.int(`SELECT count(*) FROM inbox WHERE id=? AND state=? AND steering_attempt=2`, b, stateSteered); got != 1 {
		t.Fatal("edit B was not carried into the continuation")
	}
	if got := m.int(`SELECT count(*) FROM inbox WHERE id=? AND state=? AND steering_attempt=1`, a, stateNeedHuman); got != 1 {
		t.Fatal("edit A's own unconfirmed record changed")
	}
	m.noClaim()
}

// A carried edit whose attempt parks again is rebound to the next attempt,
// so that attempt's outcome settles it.
func TestMEL894CarriedEditSurvivesSecondHelperRound(t *testing.T) {
	m := newMel894(t)
	m.claim(1, "Original instructions")
	m.park()
	m.edit(1, "Edited while parked")
	job := m.editJob()
	m.a.wakeParkedRequests()
	m.claim(2, "Edited while parked")
	m.park()
	// A daemon restart while attempt 2 waits for helpers, and again once it
	// is woken: the carried edit is still pending in the request.
	if err := m.a.reconcileSteeringAfterStop(); err != nil {
		t.Fatal(err)
	}
	if p := m.phase(); p != "running" {
		t.Fatalf("restart while parked told the carried edit as %q", p)
	}
	m.a.wakeParkedRequests()
	if err := m.a.reconcileSteeringAfterStop(); err != nil {
		t.Fatal(err)
	}
	if p := m.phase(); p != "running" {
		t.Fatalf("restart after the wake told the carried edit as %q", p)
	}
	m.claim(3, "Edited while parked")
	if got := m.int(`SELECT count(*) FROM inbox WHERE id=? AND state=? AND steering_attempt=3`, job, stateSteered); got != 1 {
		t.Fatal("the carried edit was not rebound to attempt 3")
	}
	if err := m.a.store.finishJob(m.orig.ID, stateJobFailed, "the run died", 3); err != nil {
		t.Fatal(err)
	}
	if p := m.phase(); p != "failed" {
		t.Fatalf("after attempt 3 ended the edit is %q", p)
	}
}

// A queued (never sent) edit whose run then dies: the worker's sweep closes
// it before the owner retries. The retry carries it, and says so.
func TestMEL894RetryCarriesQueuedEditClosedBySweep(t *testing.T) {
	m := newMel894(t)
	m.claim(1, "Original instructions")
	m.edit(1, "Edited instructions")
	job := m.editJob()
	if err := m.a.store.finishJob(m.orig.ID, stateJobFailed, "the run died", 1); err != nil {
		t.Fatal(err)
	}
	m.noClaim()
	if got := m.int(`SELECT count(*) FROM inbox WHERE id=? AND state=?`, job, stateNotRun); got != 1 {
		t.Fatal("precondition: the sweep did not close the orphaned edit job")
	}
	if p := m.phase(); p != "failed" {
		t.Fatalf("closed edit told as %q", p)
	}
	if err := m.a.Accept(m.orig.ID); err != nil {
		t.Fatal(err)
	}
	m.claim(2, "Edited instructions")
	if p := m.phase(); p != "running" {
		t.Fatalf("carried edit told as %q", p)
	}
	m.noClaim()
}

// Edit A is carried into attempt 2; newer edit B is handed to that run without
// confirmation, so the helper wake pauses. A daemon restart then must not
// settle A as if attempt 2 had ended: A is still pending in the request.
func TestMEL894RestartDuringPauseKeepsCarriedEdit(t *testing.T) {
	m := newMel894(t)
	m.claim(1, "Original instructions")
	m.park()
	m.edit(1, "Edit A")
	a := m.editJob()
	m.a.wakeParkedRequests()
	m.claim(2, "Edit A")
	m.edit(2, "Edit B")
	var b string
	if err := m.a.store.db.QueryRow(`SELECT id FROM inbox WHERE sub=? AND reply_to=? AND id<>?`, requestEditJob, m.orig.ID, a).Scan(&b); err != nil {
		t.Fatal(err)
	}
	m.exec(`UPDATE inbox SET state=?,detail=?,steering_parent=?,steering_attempt=2,attempts=attempts+1 WHERE id=?`,
		stateNeedHuman, editUnknownDetail, m.orig.ID, b)
	m.park()
	m.a.wakeParkedRequests()
	if got := m.int(`SELECT count(*) FROM inbox WHERE id=? AND state=? AND detail=?`, m.orig.ID, stateNeedHuman, editPausedDetail); got != 1 {
		t.Fatal("not paused")
	}
	if err := m.a.reconcileSteeringAfterStop(); err != nil {
		t.Fatal(err)
	}
	if got := m.int(`SELECT count(*) FROM inbox WHERE id=? AND state=? AND steering_attempt=2 AND detail LIKE ?||'%'`, a, stateSteered, editCarriedDetail); got != 1 {
		var state, detail string
		_ = m.a.store.db.QueryRow(`SELECT state,coalesce(detail,'') FROM inbox WHERE id=?`, a).Scan(&state, &detail)
		t.Fatalf("restart during the pause settled carried edit A: %s %q", state, detail)
	}
	if got := m.int(`SELECT count(*) FROM inbox WHERE id=? AND state=? AND detail=?`, b, stateNeedHuman, editUnknownDetail); got != 1 {
		t.Fatal("edit B's unconfirmed record changed")
	}
	m.noClaim()
	if err := m.a.Accept(m.orig.ID); err != nil {
		t.Fatal(err)
	}
	m.claim(3, "Edit B")
	if got := m.int(`SELECT count(*) FROM inbox WHERE id=? AND state=? AND steering_attempt=3`, b, stateSteered); got != 1 {
		t.Fatal("edit B was not carried into the continuation")
	}
	m.noClaim()
}

// Edit A is carried into attempt 2, which parks again; newer edit B arrives
// and attempt 3 carries it. A is superseded at that claim: once attempt 3
// ends, a restart must not report A as an interrupted correction for review.
func TestMEL894ClaimSupersedesOlderCarriedEdit(t *testing.T) {
	m := newMel894(t)
	m.claim(1, "Original instructions")
	m.park()
	m.edit(1, "Edit A")
	a := m.editJob()
	m.a.wakeParkedRequests()
	m.claim(2, "Edit A")
	if w, send, _ := m.wireOf(a); !send || w != "running" {
		t.Fatalf("carried edit A told as %q (%t)", w, send)
	}
	m.park()
	m.edit(2, "Edit B")
	var b string
	if err := m.a.store.db.QueryRow(`SELECT id FROM inbox WHERE sub=? AND reply_to=? AND id<>?`, requestEditJob, m.orig.ID, a).Scan(&b); err != nil {
		t.Fatal(err)
	}
	m.a.wakeParkedRequests()
	m.claim(3, "Edit B")
	// A's devices were told it was being sent: they are told its end, even if
	// revision B never reaches them.
	if w, send, due := m.wireOf(a); !send || w != "failed" || !due {
		t.Fatalf("retired carried edit A told as %q (send %t, due %t)", w, send, due)
	}
	if err := m.a.store.finishJob(m.orig.ID, stateJobFailed, "the run died", 3); err != nil {
		t.Fatal(err)
	}
	if err := m.a.reconcileSteeringAfterStop(); err != nil {
		t.Fatal(err)
	}
	var state, detail string
	if err := m.a.store.db.QueryRow(`SELECT state,coalesce(detail,'') FROM inbox WHERE id=?`, a).Scan(&state, &detail); err != nil || state != stateNotRun || detail != editRetiredDetail {
		t.Fatalf("superseded carried edit A: %s %q %v", state, detail, err)
	}
	page, err := m.a.InspectInbox(InboxPageOptions{Review: true, Limit: 100})
	if err != nil {
		t.Fatal(err)
	}
	for _, it := range page.Items {
		if it.ID == a {
			t.Fatalf("superseded edit A is in review: %+v", it)
		}
	}
	if got := m.int(`SELECT count(*) FROM inbox WHERE id=? AND state=? AND steering_attempt=3`, b, stateJobFailed); got != 1 {
		_ = m.a.store.db.QueryRow(`SELECT state,coalesce(detail,'') FROM inbox WHERE id=?`, b).Scan(&state, &detail)
		t.Fatalf("edit B lost attempt 3's outcome: %s %q", state, detail)
	}
	// A is told with the empty phase (superseded), never as failed.
	rows, err := m.a.store.projectLocalEditStatuses(nil, "", m.from)
	if err != nil {
		t.Fatal(err)
	}
	var revA string
	if err := m.a.store.db.QueryRow(`SELECT ref_id FROM inbox WHERE id=?`, a).Scan(&revA); err != nil {
		t.Fatal(err)
	}
	told := false
	for _, r := range rows {
		var st envelope.Status
		if json.Unmarshal([]byte(r.body), &st) != nil {
			continue
		}
		if id, phase, known := parseEditStatus(st.Detail); id == revA {
			told = true
			if phase != "" || !known || st.Detail != editStatusDetail(revA, "") {
				t.Fatalf("superseded edit A told as %q", st.Detail)
			}
		}
	}
	if !told {
		t.Fatal("superseded edit A has no status")
	}
}

// A linked device can see edit A's earlier failed status before revision B
// arrives. A's superseded status (the empty phase) clears it: A shows no
// edit outcome, and an unknown newer phase still leaves the earlier one.
func TestMEL894SupersededPhaseClearsEditOutcome(t *testing.T) {
	ref := ControlRef{ID: protocol.NewID(), Fingerprint: "fp"}
	revA := protocol.NewID()
	rev, _ := json.Marshal(envelope.Revision{Rev: 1, Text: "Edit A"})
	status := func(n int64, phase string) controlRow {
		body, _ := json.Marshal(envelope.Status{State: "running", N: n, Detail: editStatusDetail(revA, phase)})
		return controlRow{id: protocol.NewID(), sub: envelope.SubStatus, author: "bob/laptop", authorFP: "host", refID: ref.ID, refFP: ref.Fingerprint, body: string(body)}
	}
	auth := func(controlRow, ControlRef) (string, string, bool, bool, bool) {
		return "alice", "alice", false, true, true
	}
	revision := controlRow{id: revA, sub: envelope.SubRevision, author: "alice", authorFP: "fp", refID: ref.ID, refFP: ref.Fingerprint, body: string(rev)}
	view := func(rows ...controlRow) string { return resolveControls(rows, auth)[ref].EditExecution }
	if got := view(revision, status(1, "failed")); got != "failed" {
		t.Fatalf("fixture: %q", got)
	}
	if got := view(revision, status(1, "failed"), status(2, "")); got != "" {
		t.Fatalf("superseded edit A still shows %q", got)
	}
	if got := view(status(2, ""), revision); got != "" {
		t.Fatalf("status before revision shows %q", got)
	}
	if got := view(revision, status(1, "failed"), status(2, "someday")); got != "failed" {
		t.Fatalf("an unknown phase replaced the earlier one: %q", got)
	}
}

// MEL-896: every edit status this build tells carries its exact phase, which
// the requester's other devices read as the edit's status, never in place of
// the request's own: an unconfirmed handover is told "unconfirmed" (shown as
// "Couldn't confirm whether the agent received the edit"), no longer "failed"
// for v0.11.18 readers, which are past their update grace. A superseded edit
// is not told.
func TestMEL894EditStatusOnWireIsExact(t *testing.T) {
	id := protocol.NewID()
	states := []string{stateAgentWaiting, statePending, stateAccepted, stateHeld, stateAwaiting, stateRunning, stateHelpersWaiting, stateCancelReq,
		stateSteered, stateAnswered, stateNeedHuman, stateNotRun, stateJobFailed, stateCancelled, stateInterrupt, stateResolved, stateDeclined, stateNotDelivered, stateManual}
	for _, state := range states {
		for _, handover := range []bool{false, true} {
			for _, unconfirmed := range []bool{false, true} {
				for _, superseded := range []bool{false, true} {
					detail, send := editWireDetail(id, state, handover, unconfirmed, superseded)
					if superseded {
						if send {
							t.Fatalf("superseded edit told: %q", detail)
						}
						continue
					}
					got, phase, known := parseEditStatus(detail)
					if !send || got != id || !known || phase != editStateWord(state, handover, unconfirmed, false) {
						t.Fatalf("%s handover=%t unconfirmed=%t: told %q (send %t), read as %q %q %t", state, handover, unconfirmed, detail, send, got, phase, known)
					}
				}
			}
		}
	}
	if detail, _ := editWireDetail(id, stateNeedHuman, true, true, false); detail != editStatusDetail(id, "unconfirmed") {
		t.Fatalf("an unconfirmed handover is told %q", detail)
	}
}

// MEL-896: a requester's second device resolves the host's "unconfirmed"
// status into the edit's outcome (Controls.EditExecution, which the Comic
// and Office skins show as "Couldn't confirm whether the agent received the
// edit"), replacing the earlier "running", and never as "failed".
func TestMEL894SecondDeviceSeesUnconfirmedEdit(t *testing.T) {
	ref := ControlRef{ID: protocol.NewID(), Fingerprint: "fp"}
	revA := protocol.NewID()
	rev, _ := json.Marshal(envelope.Revision{Rev: 1, Text: "Edit A"})
	told := func(n int64, state string, handover, unconfirmed bool) controlRow {
		detail, send := editWireDetail(revA, state, handover, unconfirmed, false)
		if !send {
			t.Fatal("edit status not told")
		}
		body, _ := json.Marshal(envelope.Status{State: "running", N: n, Detail: detail})
		return controlRow{id: protocol.NewID(), sub: envelope.SubStatus, author: "bob/laptop", authorFP: "host", refID: ref.ID, refFP: ref.Fingerprint, body: string(body)}
	}
	auth := func(controlRow, ControlRef) (string, string, bool, bool, bool) {
		return "alice", "alice", false, true, true
	}
	revision := controlRow{id: revA, sub: envelope.SubRevision, author: "alice", authorFP: "fp", refID: ref.ID, refFP: ref.Fingerprint, body: string(rev)}
	view := func(rows ...controlRow) string { return resolveControls(rows, auth)[ref].EditExecution }
	if got := view(revision, told(1, stateRunning, true, false)); got != "running" {
		t.Fatalf("fixture: %q", got)
	}
	if got := view(revision, told(1, stateRunning, true, false), told(2, stateNeedHuman, true, true)); got != "unconfirmed" {
		t.Fatalf("second device shows the unconfirmed handover as %q", got)
	}
	if got := view(told(2, stateNeedHuman, true, true), revision, told(1, stateRunning, true, false)); got != "unconfirmed" {
		t.Fatalf("out of order: %q", got)
	}
}
