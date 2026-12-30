package client

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"net"
	"slices"
	"strings"
	"time"

	"github.com/misunders2d/agentnet/internal/envelope"
	"github.com/misunders2d/agentnet/internal/identity"
	"github.com/misunders2d/agentnet/internal/protocol"
)

// Headless machines (R05, R06, R09; MEL-497, MEL-426, MEL-435): a bot on a
// server nobody sits at, and the person responsible for it deciding from
// their own messenger.
//
// Three records, all version 3 controls (envelope.go) sent only to
// devices whose signed capabilities include protocol.CapHeadless:
//
//   - status: the device that HOLDS a request says where it stands
//     (queued, awaiting a decision, running, needs a person, stopped...).
//     Its Ref is the request (id, or logical id in a conversation) under
//     the REQUESTER's key; the receiver keeps it only from the device that
//     holds that very request (the recipient of a device message; the
//     target device of a conversation request). Highest counter wins.
//     Custody and delivery stay what they are: a status never says
//     "delivered", a receipt never says "running".
//   - report: this machine's review notice (reviewnotice.go) carries, for
//     granted operators, the waiting requests themselves (id, requester
//     and key, kind, state, blocker category, attempt, first line); anyone
//     else still gets a count and nothing more. A report is a snapshot
//     with a time, never a live queue.
//   - decision: a granted operator (operators.go) accepts, declines,
//     resolves, replies to or stops one request the host holds, naming the
//     state and attempt they saw in a report the host itself sent them (a
//     report is believed only from its host). The host applies it in one
//     transaction with the decision's own storage, so a replay, a double
//     click or a crash never runs anything twice, and answers with a
//     status naming the decision: the resulting state, or why it was
//     refused.
//
// Nothing here creates a job, an alert or a chat turn; nothing received
// grants anything (operators are named locally, once).

// ExecView is a request's execution state as its executing device last
// reported it: never inferred from delivery or presence.
type ExecView struct {
	sourceKey string // exact signed status winner; local projection only, never JSON

	State   string `json:"state"`
	At      int64  `json:"at"` // the host's clock, unix seconds
	Detail  string `json:"detail,omitempty"`
	Host    string `json:"host"`
	Attempt int64  `json:"attempt,omitempty"`
	// Stale: the host is not connected to the relay now (as the relay's
	// current member list says), or a run report is older than
	// ExecRunningMaxAge, so this may be old news. At stays the host's own
	// timestamp either way.
	Stale bool `json:"stale,omitempty"`
}

// ExecRunningMaxAge bounds how long a running or steered status is shown as
// current: the host reports it once, at the claim, so past this age even a
// connected host's word is marked stale rather than shown as live.
const ExecRunningMaxAge = time.Hour

// settle finalizes an execution view for display: a terminal answer or
// result the host sent for the request (its own word too, in the reply
// itself) dominates an earlier running state, and a run report past
// ExecRunningMaxAge is stale even from a connected host.
func (e *ExecView) settle(connected bool, answerStatus string, answerAt int64, now int64) {
	if answerStatus != "" && !execTerminal(e.State) {
		e.State, e.At, e.Detail = answerStatus, answerAt, ""
	}
	e.Stale = !connected || e.runReportExpired(now)
}

func (e ExecView) runReportExpired(now int64) bool {
	return (e.State == stateRunning || e.State == "steered") && now-e.At > int64(ExecRunningMaxAge/time.Second)
}

// Resettled returns a read-only view. Only chats with execution reports
// need a copy: their staleness also depends on the clock and host connection.
func (a *Agent) Resettled(msgs []ConvMessage) []ConvMessage {
	out := msgs
	now := time.Now().Unix()
	copied := false
	for i := range msgs {
		if e := msgs[i].Exec; e != nil {
			if !copied {
				out = slices.Clone(msgs)
				copied = true
			}
			c := *e
			revoked := c.State == "unavailable" && c.Stale // projectRevokedExec: a stored fact
			c.Stale = revoked || !a.hostConnected(c.Host) || c.runReportExpired(now)
			out[i].Exec = &c
		}
	}
	return out
}

// legacyAnswer finds, among a device thread's messages, the received answer
// or result to request id and returns its outcome and the sender's time.
func legacyAnswer(msgs []ConversationMessage, id string) (status string, at int64) {
	for i := range msgs {
		m := &msgs[i]
		if m.Dir == "in" && m.ReplyTo == id && execTerminal(m.Status) {
			at = m.SentAt.Unix()
			if m.SentAt.IsZero() {
				at = m.At.Unix()
			}
			return m.Status, at
		}
	}
	return "", 0
}

// convAnswer is legacyAnswer for a conversation request: the terminal
// answer or result its target device sent for it, named by any copy of
// the request (the executor's own) or its logical id, and its time here.
func convAnswer(msgs []ConvMessage, request ConvMessage) (status string, at int64) {
	if request.Target == nil {
		return "", 0
	}
	ids := map[string]bool{request.ID: true, request.LID: true}
	for _, c := range request.Copies {
		ids[c.ID] = true
	}
	for i := range msgs {
		m := &msgs[i]
		if m.Sub == "" && (m.Kind == envelope.KindAnswer || m.Kind == envelope.KindResult) && ids[m.ReplyTo] && m.PID == request.PID &&
			m.From == request.Target.Address && execTerminal(m.status) {
			return m.status, m.At
		}
	}
	return "", 0
}

// execTerminal reports whether state is one a host reports last.
func execTerminal(state string) bool {
	switch state {
	case envelope.StatusDone, envelope.StatusFailed, envelope.StatusTimeout, envelope.StatusCancelled, envelope.StatusDeclined, envelope.StatusInterrupted,
		envelope.StatusProposal: // the question's last word: an offer, not a run
		return true
	}
	return false
}

// Report is a review notice with its requests named (version 2 body). A
// device that may not decide here gets no items, only Count and Deciders:
// who can decide them from their own devices (MEL-532). A report with no
// items and a zero count says nothing waits any more: it clears the card
// (the settled snapshot). The newest report from a host stands for all its
// earlier ones.
type Report struct {
	V        int          `json:"v"`
	At       int64        `json:"at"`
	Host     string       `json:"host"`
	Items    []ReportItem `json:"items"`
	Count    int          `json:"count,omitempty"`
	Deciders []Decider    `json:"deciders,omitempty"`
}

// Waiting is how many requests the report says wait on its host.
func (r Report) Waiting() int {
	if len(r.Items) > 0 {
		return len(r.Items)
	}
	return r.Count
}

// ReportItem is one waiting request as the host reported it.
type ReportItem struct {
	ID         string          `json:"id"` // the request's id on the host
	From       string          `json:"from"`
	Key        string          `json:"key"` // the requester's key as the host verified it
	Kind       string          `json:"kind"`
	State      string          `json:"state"`
	Blocker    string          `json:"blocker"` // BlockerAcceptance, BlockerApproval, BlockerNeedsHuman
	Since      int64           `json:"since"`
	Attempt    int64           `json:"attempt"`
	Excerpt    string          `json:"excerpt,omitempty"`    // the request's first line: operators only
	Actionable bool            `json:"actionable,omitempty"` // the recipient's key is a granted operator on the host
	Conv       bool            `json:"conv,omitempty"`       // a request in a DM or group: decided, never answered by hand from here
	Proposal   *ProposalView   `json:"proposal,omitempty"`   // a task carrying out its agent's proposal: operators only, first lines`
	Result     *DecisionResult `json:"result,omitempty"`     // filled by the reader from the host's answers to its decisions
	Native     *NativeRequest  `json:"native,omitempty"`     // private presentation of one current owned native callback
}

// DecisionResult is what the host answered to one of this device's
// decisions on a reported request.
type DecisionResult struct {
	Decision string `json:"decision"`
	State    string `json:"state"`
	Refused  string `json:"refused,omitempty"`
	At       int64  `json:"at"`
}

// Blocker categories a report names: what stands between a request and
// running. Never a harness's own words.
const (
	BlockerAcceptance = "awaiting_acceptance"    // a task nobody accepted
	BlockerApproval   = "question_not_approved"  // a question from a sender not approved for automatic answers
	BlockerNeedsHuman = "needs_human"            // the responder said a person must decide
	BlockerOther      = "waiting_for_the_person" // anything else in review
	BlockerRunning    = "running"
	BlockerStalled    = "seems_stuck"
)

func blockerOf(kind, state string) string {
	switch {
	case state == stateAwaiting:
		return BlockerAcceptance
	case state == stateHeld:
		return BlockerApproval
	case state == stateNeedHuman:
		return BlockerNeedsHuman
	case state == stateRunning:
		return BlockerRunning
	}
	return BlockerOther
}

// ParseReport reads a version 2 report body; ok is false for the older
// count-only text.
func ParseReport(body string) (Report, bool) {
	if !strings.HasPrefix(body, "{") {
		return Report{}, false
	}
	var r Report
	if err := decodeStrict([]byte(body), &r); err != nil || r.V != 2 {
		return Report{}, false
	}
	return r, true
}

// ---- status: the host's word on a request ----

// statusDetail maps an inbox state to what may be told about it: a state
// name and a bounded category; never the responder's own text. Every name
// is one envelope.statusStates already lists: readers before a name was
// added refuse the whole status (and a history carrier holding it) as
// malformed, so a recorded state is told by the nearest true existing name
// and its detail rather than by a new one.
func statusOf(state string) (public, detail string, ok bool) {
	switch state {
	case statePending, stateAccepted:
		return "queued", "queued for the agent here", true
	case stateAgentWaiting: // admitted, not claimed: the worker decides when it may run (agentjob.go)
		return "queued", "waiting here until it may run", true
	case stateAwaiting:
		return "awaiting", BlockerAcceptance, true
	case stateHeld:
		return "awaiting", BlockerApproval, true
	case stateRunning:
		return "running", "", true
	case stateHelpersWaiting:
		return "running", helpersWaitingDetail, true
	case stateAnswered:
		return "answered", "", true
	case stateSteered:
		return "steered", "accepted into the current native run; completion is not proven", true
	case stateNeedHuman:
		return "needs_human", BlockerNeedsHuman, true
	case stateResolved:
		return "resolved", "a person here closed it without a reply", true
	case stateJobFailed:
		return "failed", "the agent's run failed here", true
	case stateInterrupt:
		return "interrupted", "the daemon stopped while it ran", true
	case stateCancelReq:
		return "running", "Stopping; waiting for the process to exit", true
	case stateCancelled:
		return "cancelled", "stopped here", true
	case stateNotRun:
		return "not_run", "not run here", true
	case stateNotDelivered: // it did run: its output was held back here and no reply follows
		return "stopped", "the agent ran here; its reply was not sent", true
	case stateDeclined:
		return "declined", "", true
	}
	return "", "", false
}

// statusDueSchema keeps, with each request, that its requester must still
// be told where it stands (status_due counts the changes not told yet), so
// a status outlives the process that changed the request's state.
const statusDueSchema = `
ALTER TABLE inbox ADD COLUMN status_due INTEGER NOT NULL DEFAULT 0;
CREATE INDEX inbox_status_due ON inbox(status_due) WHERE status_due > 0;
`

// statusDue is the status mark a request is stored with: one for a
// question or task admitted waiting for this device's agent. Its requester
// and their other devices hear that it waits here (statusOf) when it
// arrives, as a device message's requester does (daemon.go), not first
// when the worker claims it: a request waiting behind a busy agent, for a
// responder or for its invitation to allow it would read as unconfirmed
// elsewhere. Kept with the row, so a stop right after admission still
// tells it; tellStatus tells whatever state is recorded by then.
func statusDue(state, kind string) int {
	if state == stateAgentWaiting && (kind == envelope.KindQuestion || kind == envelope.KindTask) {
		return 1
	}
	return 0
}

// noteStatus marks that the requester (and, in a conversation, its
// members) must be told where request id stands now. The mark is stored
// with the request, so it outlives this process (a CLI accept or resolve,
// a daemon stopping): the daemon tells it (tellStatuses), at once when it
// runs, else when it next starts. It tells only a request whose state the
// requester cannot see otherwise; a requester that cannot read statuses,
// or is out of reach for good, is told nothing and nothing waits for it.
func (a *Agent) noteStatus(id string) {
	res, err := a.store.db.Exec(`UPDATE inbox SET status_due = status_due + 1 WHERE id = ? AND kind IN (?, ?)`,
		id, envelope.KindQuestion, envelope.KindTask)
	if err != nil {
		a.Logf("status of %s not noted: %v", id, err)
		return
	}
	if n, _ := res.RowsAffected(); n == 1 {
		a.wakeStatus()
	}
}

// wakeStatus has the daemon tell the statuses due: this process's own
// sender (statusLoop) when it runs here, else the daemon's, through the
// local wake-up socket (a daemon that is not running tells them when it
// starts).
func (a *Agent) wakeStatus() {
	if !a.statusLive.Load() {
		a.notifyOwnWork()
		return
	}
	select {
	case a.statusWake <- struct{}{}:
	default: // a pass is already due
	}
}

// statusLoop tells the statuses due, one pass at its start and one each
// time it is woken (a state changed here or in another process, the Hub
// connected or pinged), until ctx ends. It never polls: a status that
// could not reach the Hub waits for the next wake-up.
func (a *Agent) statusLoop(ctx context.Context) {
	a.statusLive.Store(true)
	defer a.statusLive.Store(false)
	for {
		a.tellStatuses(ctx)
		select {
		case <-ctx.Done():
			return
		case <-a.statusWake:
		}
	}
}

// tellStatuses tells every status due, oldest request first. It stops at
// the first that cannot reach the Hub now; its mark, and the later ones,
// stay for the next pass.
func (a *Agent) tellStatuses(ctx context.Context) {
	rows, err := a.store.db.Query(`SELECT id FROM inbox WHERE status_due > 0 ORDER BY received_ms, id`)
	if err != nil {
		a.Logf("statuses: %v", err)
		return
	}
	var ids []string
	for rows.Next() {
		var id string
		if rows.Scan(&id) == nil {
			ids = append(ids, id)
		}
	}
	rows.Close()
	for _, id := range ids {
		if ctx.Err() != nil || !a.tellStatus(ctx, id) {
			return
		}
	}
}

// tellStatus tells the requester where request id stands now, if it is
// due, and clears what it told. It reports false when the Hub could not
// be reached: the status is still due.
func (a *Agent) tellStatus(ctx context.Context, id string) bool {
	// One status of a request at a time, each with the state as it is
	// when its turn comes: two quick changes then carry increasing
	// counters, and the last one told is the latest state.
	unlock, err := a.statusLocks.acquire(ctx, id)
	if err != nil {
		return false // still due: cancellation never clears a pending status
	}
	defer unlock()
	var due, attempt int64
	var sender, key, kind, state string
	var conv, lid sql.NullString
	var local, replica, selected, ownTarget bool
	var editOf, editID string
	var handover, unconfirmed, silent, dismissed bool
	err = a.store.db.QueryRow(`SELECT status_due, sender, coalesce(verified_by, ''), kind, `+editShownState("inbox")+`, conv, lid, `+executionLocal+`, replica, attempts,
		EXISTS (SELECT 1 FROM reply_receiver_inputs WHERE inbox_id = inbox.id),
		coalesce(json_extract(target,'$.address')=? AND json_extract(target,'$.fingerprint')=?,0),
		`+editJobParent+`,coalesce(ref_id,''),steering_parent IS NOT NULL,coalesce(`+editUnconfirmed("inbox")+`,0),coalesce(`+editSilent("inbox")+`,0), coalesce(detail,'') = ? FROM inbox WHERE id = ?`, a.Address, a.Self().Fingerprint(), dismissedApprovalDetail, id).
		Scan(&due, &sender, &key, &kind, &state, &conv, &lid, &local, &replica, &attempt, &selected, &ownTarget, &editOf, &editID, &handover, &unconfirmed, &silent, &dismissed)
	if err != nil || due == 0 {
		return true
	}
	// Told, or never to be told: cleared unless the state changed again
	// meanwhile (a later mark is told on its own).
	told := func() {
		if _, err := a.store.db.Exec(`UPDATE inbox SET status_due = 0 WHERE id = ? AND status_due = ?`, id, due); err != nil {
			a.Logf("status of %s: %v", id, err)
		}
	}
	public, detail, ok := statusOf(state)
	if dismissed && state == stateNotRun && attempt == 0 && conv.Valid {
		detail = dismissedApprovalDetail
	}
	var steeringDetail string
	if a.store.db.QueryRow(`SELECT coalesce(detail,'') FROM inbox WHERE id=? AND steering_parent IS NOT NULL AND detail LIKE 'Accepted correction to request %'`, id).Scan(&steeringDetail) == nil {
		detail = steeringDetail
	}
	if state == stateRunning {
		var stored string
		if a.store.db.QueryRow(`SELECT coalesce(detail,'') FROM inbox WHERE id=? AND state=? AND attempts=?`, id, stateRunning, attempt).Scan(&stored) == nil && (stored == roomWaitDetail || stored == nativeInputDetail || publicActivityDetail(stored)) {
			detail = stored
		}
	}
	if state == statePending || state == stateAccepted || state == stateAgentWaiting {
		var queued string
		if a.store.db.QueryRow(`SELECT coalesce(detail,'') FROM inbox WHERE id=?`, id).Scan(&queued) == nil {
			if at := strings.Index(queued, "waiting: "); at >= 0 && len(queued) <= 512 {
				detail = queued[at:]
			} else if queued == "Queued; not accepted into the native run" || strings.HasPrefix(queued, errExecutorBusy.Error()) {
				detail = queued
			}
		}
	}
	// A local addressed conversation job has remote sibling copies too.
	// Device-thread local data, replicas and selected inputs still tell nobody.
	// Only a conversation request's target device speaks for it (statusAllowed):
	// a copy held here for another device's agent is never told from here.
	if !ok || selected || conv.Valid && !ownTarget || local && (!conv.Valid || key != a.Self().Fingerprint()) || replica || key == "" || (kind != envelope.KindQuestion && kind != envelope.KindTask) {
		told()
		return true
	}
	ref := ControlRef{ID: id, Fingerprint: key}
	if conv.Valid {
		ref = ControlRef{Conv: conv.String, ID: lid.String, Fingerprint: key}
	}
	if editOf != "" {
		wire, send := editWireDetail(editID, state, handover, unconfirmed, silent)
		if !send {
			told()
			return true
		}
		var parentState string
		if e := a.store.db.QueryRow(`SELECT coalesce(lid,id),state,attempts FROM inbox WHERE id=? AND verified_by=? AND replica=0`, editOf, key).
			Scan(&ref.ID, &parentState, &attempt); e != nil {
			if e == sql.ErrNoRows {
				told()
			}
			return true
		}
		if prior, _, visible := statusOf(parentState); visible {
			public = prior
		} else {
			public = "not_run"
		}
		detail = wire
	}
	n, err := a.store.nextCounter(ref, envelope.SubStatus, "")
	if err != nil {
		a.Logf("status of %s: %v", id, err)
		return true
	}
	body, _ := json.Marshal(envelope.Status{State: public, N: n, At: time.Now().Unix(), Detail: detail, Attempt: attempt})
	sctx, cancel := context.WithTimeout(ctx, 20*time.Second)
	defer cancel()
	capability := protocol.CapHeadless
	if state == stateSteered {
		capability = protocol.CapRequestFollowup
	}
	res, err := a.sendControlAs(sctx, ref, envelope.SubStatus, string(body), capability)
	if errors.Is(err, errNativeActivityDeferred) {
		return true // keep only latest detail due; other requests still progress
	}
	if errors.Is(err, ErrNoControls) && res.ID == "" && ref.Conv == "" {
		// Not told, and not "never to be told" either, until the requester's
		// record says what it reads: one still to come (its daemon has not
		// connected since it started) is no proof that it cannot read this.
		// The members push that announces the record wakes the next pass.
		a.statusAwaitsCaps.Store(true)
		advertised, reads := a.peerReads(sctx, sender, capability)
		if !advertised {
			return true // still due; later requests still progress
		}
		if reads && strings.Contains(err.Error(), WaitPeerUpdate) {
			// The refusal read the profile before the record arrived (the
			// push may have come before this pass set the flag): ask again.
			a.wakeStatus()
			return true
		}
	}
	if err != nil && res.ID == "" && !errors.Is(err, ErrNoControls) && unreachableNow(err) {
		a.Logf("status of %s not told to %s yet: %v", id, sender, err)
		return false // still due: told on a later pass
	}
	if err != nil && res.ID == "" && !errors.Is(err, ErrNoControls) {
		a.Logf("status of %s not told to %s: %v", id, sender, err)
	}
	told() // stored for sending (the outbox retries it), or never to be told
	return true
}

// peerReads reports whether the relay shows the pinned device at address
// with a capability record for each of its sessions, and whether they read
// capability.
func (a *Agent) peerReads(ctx context.Context, address, capability string) (advertised, reads bool) {
	key, err := a.sendKey(ctx, address)
	if err != nil {
		return false, false
	}
	prof, err := a.peerProfile(ctx, address)
	if err != nil || !prof.Advertised(address, key.SignKey) {
		return false, false
	}
	return true, prof.Supports(address, key.SignKey, capability)
}

// unreachableNow reports an error from not reaching the Hub (no
// connection, a timeout, the Hub failing): trying again later may work.
// An answer that refuses is not one.
func unreachableNow(err error) bool {
	var he *HubError
	if errors.As(err, &he) {
		return he.Status >= 500 || he.Code == codeUpdateRequired // told by the updated program
	}
	var ne net.Error
	return errors.As(err, &ne) || errors.Is(err, context.DeadlineExceeded)
}

// endJob is finishJob with the requester told where the request stands.
func (a *Agent) endJob(id, state, detail string, attempt ...int64) error {
	err := a.store.finishJobAs(a.Self().Fingerprint(), id, state, detail, attempt...)
	var selected int
	if e := a.store.db.QueryRow(`SELECT count(*) FROM reply_receiver_inputs WHERE inbox_id=?`, id).Scan(&selected); e != nil || selected != 0 {
		return err
	}
	a.noteStatus(id)
	return err
}

// statusAllowed decides whether a status from sender may be kept here: the
// sender holds the request the status names. Legacy: this device sent
// that request to the sender. Conversation: the request's target is the
// sender's device. A status answering a decision (Decision set) is kept
// when this device sent that decision to the sender.
func (a *Agent) statusAllowed(in envelope.Inner, from, senderFP string) (bool, string) {
	return a.statusAllowedIn(a.store.db, in, from, senderFP)
}

func (a *Agent) statusAllowedIn(q dbq, in envelope.Inner, from, senderFP string) (bool, string) {
	var st envelope.Status
	if json.Unmarshal([]byte(in.Body), &st) != nil {
		return false, "malformed status"
	}
	var n int
	if st.Decision != "" {
		// An answer to a decision: only the very decision this device sent
		// there, about that very request, naming the same report and attempt.
		// Decisions are made on device-thread requests only.
		if in.Conv != "" {
			return false, "a conversation request takes no remote decision"
		}
		var body string
		err := q.QueryRow(`SELECT body FROM outbox WHERE id = ? AND recipient = ? AND sub = ? AND conv IS NULL AND ref_id = ? AND ref_fp = ?`,
			st.Decision, from, envelope.SubDecision, in.Ref.ID, in.Ref.Fingerprint).Scan(&body)
		if err != nil {
			return false, "it answers a decision this device did not send there about that request"
		}
		var d envelope.Decision
		if json.Unmarshal([]byte(body), &d) != nil || d.Report != st.Report || d.Attempt != st.Attempt {
			return false, "it answers a decision this device did not make (report or attempt differ)"
		}
		return true, ""
	}
	if in.Conv == "" {
		q.QueryRow(`SELECT count(*) FROM outbox WHERE id = ? AND recipient = ? AND conv IS NULL AND ref_id IS NULL AND ? = ?
			AND coalesce(kind, json_extract(envelope, '$.kind')) IN (?, ?)`,
			in.Ref.ID, from, in.Ref.Fingerprint, a.Self().Fingerprint(), envelope.KindQuestion, envelope.KindTask).Scan(&n)
		if n == 0 {
			return false, "the sender does not hold that request of this device"
		}
		return true, ""
	}
	// A conversation request: that logical id, from that requester key, of
	// a request kind, whose one target is the sender's device.
	q.QueryRow(`SELECT (SELECT count(*) FROM inbox WHERE conv = ? AND lid = ? AND json_extract(target, '$.address') = ? AND json_extract(target, '$.fingerprint') = ? AND coalesce(verified_by, claimed_fp, '') = ? AND kind IN (?, ?))
		+ (SELECT count(*) FROM outbox WHERE conv = ? AND lid = ? AND json_extract(target, '$.address') = ? AND json_extract(target, '$.fingerprint') = ? AND ? = ? AND kind IN (?, ?))`,
		in.Conv, in.Ref.ID, from, senderFP, in.Ref.Fingerprint, envelope.KindQuestion, envelope.KindTask,
		in.Conv, in.Ref.ID, from, senderFP, in.Ref.Fingerprint, a.Self().Fingerprint(), envelope.KindQuestion, envelope.KindTask).Scan(&n)
	if n == 0 {
		return false, "the sender is not the device that request (from that key) is for"
	}
	return true, ""
}

// convRowHere reports whether conv holds a message of logical id ref.ID
// sent under key ref.Fingerprint (received, or sent from this device).
func (a *Agent) convRowHere(conv string, ref *envelope.Ref) (bool, error) {
	var n int
	err := a.store.db.QueryRow(`SELECT (SELECT count(*) FROM inbox WHERE conv = ? AND lid = ? AND coalesce(verified_by, claimed_fp, '') = ?)
		+ (SELECT count(*) FROM outbox WHERE conv = ? AND lid = ? AND ? = ?)`,
		conv, ref.ID, ref.Fingerprint, conv, ref.ID, ref.Fingerprint, a.Self().Fingerprint()).Scan(&n)
	return n > 0, err
}

// ---- decisions: an operator deciding on a host ----

// Decide sends this device's decision on request id (under the requester's
// key) held by host, as reported in report: action on the request in state
// expect at attempt attempt. The host answers with a status naming the
// decision (see ReportItem.Result).
func (a *Agent) Decide(ctx context.Context, host, id, key, action, expect string, attempt int64, text, report string) (ControlSent, error) {
	if !protocol.ValidID(id) || !protocol.ValidFingerprint(key) {
		return ControlSent{}, errors.New("a decision names the request's id and its sender's key, as the host reported them")
	}
	if host == a.Address {
		return ControlSent{}, errors.New("decide here directly: this machine holds the request")
	}
	feats, err := a.relayFeatures(ctx)
	if err != nil {
		return ControlSent{}, err
	}
	hostKey, err := a.sendKey(ctx, host)
	if err != nil {
		return ControlSent{}, err
	}
	cap := protocol.CapHeadless
	if action == "continue" {
		cap = protocol.CapContinuation
	} else if (action == "resolve" || action == "cancel") && report == "" {
		cap = protocol.CapOwnSyncV3
	}
	if ok, why := a.capSupport(ctx, host, hostKey, feats, cap); !ok {
		return ControlSent{}, &controlCapabilityError{why}
	}
	recipient, err := hostKey.Recipient()
	if err != nil {
		return ControlSent{}, err
	}
	body, _ := json.Marshal(envelope.Decision{Action: action, Expect: expect, Attempt: attempt, Text: text, Report: report})
	decisionID, err := sendID(ctx)
	if err != nil {
		return ControlSent{}, err
	}
	in := envelope.Inner{V: envelope.Version3, ID: decisionID, From: a.Address, To: host, TS: time.Now().Unix(),
		Kind: envelope.KindMessage, Sub: envelope.SubDecision, Body: string(body), Ref: &envelope.Ref{ID: id, Fingerprint: key}}
	env, err := envelope.Seal(in, a.id.Sign, recipient)
	if err != nil {
		return ControlSent{}, err
	}
	if action == "reply" && queuedSend(ctx) || action == "continue" || (action == "resolve" || action == "cancel") && report == "" {
		if err := a.store.addContinuationOutbox(env, in, hostKey.Fingerprint(), cap); err != nil {
			return ControlSent{}, err
		}
		env, err = a.store.outboxEnvelope(env.ID)
		if err != nil {
			return ControlSent{}, err
		}
	} else if err := a.store.addControlOutbox(env, in); err != nil {
		return ControlSent{}, err
	}
	if queuedSend(ctx) {
		return a.storedControlSend(env.ID)
	}
	defer notifyDaemon(a.home)
	res, err := a.deliver(ctx, env, nil)
	return ControlSent{ID: env.ID, State: res.State, Detail: res.Detail}, err
}

// admitDecision applies a decision from an operator, or answers why not.
// Everything that decides is read and written in ONE transaction: the
// operator's grant (its exact pinned key), the request's state and attempt
// as the operator named them, the decision's own row (its id: the same
// decision again changes nothing and gets its recorded outcome back) and
// the request's transition. A reply or decline goes through the ordinary
// reply path, whose outbox transaction carries that same claim, so a crash
// can neither lose the action nor let a replay send twice. Nothing about a
// request is disclosed to a sender that is not an operator here beyond the
// refusal itself.
func (a *Agent) admitDecision(ctx context.Context, env envelope.Envelope, in envelope.Inner, sender identity.Public) error {
	var d envelope.Decision
	if err := json.Unmarshal([]byte(in.Body), &d); err != nil {
		return a.store.holdAs(env, reasonInvalid)
	}
	if nativeDecision(d) {
		return a.admitNativeDecision(ctx, env, in, sender, d)
	}
	if d.Invite != "" {
		return a.admitInviteDecision(ctx, env, in, sender, d)
	}
	answer := func(state, refused string) {
		a.answerDecision(ctx, env.From, in, d, state, refused)
	}
	senderFP := sender.Fingerprint()
	ownerDecision := d.Action == "continue" || (d.Action == "resolve" || d.Action == "cancel") && d.Report == ""
	actualRequest, refreshRequest := in.Ref.ID, ""
	// The decision's row, written with whatever it decides (or the refusal
	// it met), so a replay meets the recorded outcome.
	record := func(tx *sql.Tx, outcome string) (fresh bool, err error) {
		now := time.Now()
		res, err := tx.Exec(`INSERT OR IGNORE INTO inbox(id, sender, ts, kind, body, received_at, state, verified_by, sub, received_ms, ref_id, ref_fp, read_at, detail)
			VALUES(?, ?, ?, ?, ?, ?, '', ?, ?, ?, ?, ?, ?, nullif(?, ''))`,
			in.ID, in.From, in.TS, in.Kind, in.Body, now.Unix(), senderFP, in.Sub, now.UnixMilli(), in.Ref.ID, in.Ref.Fingerprint, now.Unix(), outcome)
		if err != nil {
			return false, err
		}
		n, _ := res.RowsAffected()
		if n == 1 && outcome != "" && !tellsNothing(outcome) && refreshRequest != "" {
			// A refusal echoes the submitted CAS attempt. Publish the actual
			// current execution separately through the existing durable status
			// path; a decision snapshot cannot safely replace it in a reader.
			_, err = tx.Exec(`UPDATE inbox SET status_due=status_due+1 WHERE id=? AND kind IN (?,?)`, refreshRequest, envelope.KindQuestion, envelope.KindTask)
			if err != nil {
				return false, err
			}
		}
		return n == 1, nil
	}
	// A replay: the recorded outcome, never a fresh look.
	var recorded sql.NullString
	if err := a.store.db.QueryRow(`SELECT detail FROM inbox WHERE id = ?`, in.ID).Scan(&recorded); err == nil {
		request := in.Ref.ID
		if d.Action == "continue" {
			_ = a.store.db.QueryRow(`SELECT request FROM request_continuations WHERE id=?`, in.ID).Scan(&request)
		} else if ownerDecision {
			_ = a.store.db.QueryRow(`SELECT id FROM inbox WHERE (id=? OR lid=?) AND verified_by=? AND replica=0`, request, request, in.Ref.Fingerprint).Scan(&request)
		}
		state, _ := a.store.jobState(request)
		if tellsNothing(recorded.String) {
			state = ""
		}
		answer(state, recorded.String)
		return nil
	}
	// The decision in one transaction, or its refusal recorded in one.
	refuse := func(why string) error {
		tx, err := a.store.db.Begin()
		if err != nil {
			return err
		}
		defer tx.Rollback()
		if _, err := record(tx, why); err != nil {
			return err
		}
		if err := a.store.done(tx.Commit()); err != nil {
			return err
		}
		if refreshRequest != "" {
			a.wakeStatus()
		}
		a.Logf("decision %s from %s refused: %s", in.ID, env.From, why)
		state, _ := a.store.jobState(actualRequest)
		if ok, _ := operatorHolds(a.store.db, env.From, senderFP); !ok || tellsNothing(why) {
			state = "" // nothing about the request for a non-operator, or one that named it wrong
		}
		answer(state, why)
		return nil
	}
	// decide checks, within tx, the grant and the exact request as named,
	// and applies change (a request transition) if any. The request is a
	// device request held here, or a DM or group request to this device's
	// agent (its participation's, not a replica: conv), which a decision
	// accepts, declines, resolves or stops but never answers by hand.
	var kind, from string
	var conv bool
	decide := func(tx *sql.Tx, change string, changeArgs []any) (string, error) {
		own := false
		if ownerDecision {
			var err error
			own, err = ownHumanDeviceHolds(tx, env.From, senderFP)
			if err != nil {
				return "", err
			}
		}
		ok, err := operatorHolds(tx, env.From, senderFP)
		if err != nil {
			return "", err
		}
		if !ok && !own {
			return ErrNotOperator.Error(), nil
		}
		// The report the operator acted on is one this machine sent that
		// operator, listing that request as the decision names it: a notice
		// from anyone else naming this machine is never grounds to act here.
		// A report erased here since (the chat with that operator deleted:
		// eraseCoveredIn blanks it) lists nothing, so a decision on it is
		// refused: it fails closed.
		var report string
		err = tx.QueryRow(`SELECT body FROM outbox WHERE id = ? AND recipient = ? AND status = ? AND conv IS NULL`,
			d.Report, env.From, envelope.StatusReviewNotice).Scan(&report)
		if err != nil && !errors.Is(err, sql.ErrNoRows) {
			return "", err
		}
		if !own && !reportLists(report, in.Ref.ID, in.Ref.Fingerprint, d.Expect, d.Attempt) {
			return refusedNoReport, nil
		}
		var state string
		var attempts int64
		err = tx.QueryRow(`SELECT id, state, kind, sender, attempts, conv IS NOT NULL FROM inbox WHERE (id = ? OR (? AND lid=?)) AND verified_by = ? AND (local = 0 OR ?) AND ref_id IS NULL AND replica=0
			AND receiver_route IS NULL AND NOT EXISTS(SELECT 1 FROM reply_receiver_inputs x WHERE x.inbox_id=inbox.id)
			AND (conv IS NULL OR pid IS NOT NULL AND json_extract(target, '$.address') = ?)`,
			in.Ref.ID, ownerDecision, in.Ref.ID, in.Ref.Fingerprint, ownerDecision, a.Address).Scan(&actualRequest, &state, &kind, &from, &attempts, &conv)
		if errors.Is(err, sql.ErrNoRows) {
			return refusedNoRequest, nil
		}
		if err != nil {
			return "", err
		}
		refreshRequest = actualRequest // exact request found after current operator/own-human checks
		if d.Action == "cancel" && d.Expect == stateRunning && state == stateHelpersWaiting && attempts == d.Attempt {
			// Stop on the same attempt, now parked waiting for other agents'
			// results: it has no process, so it stops at once (Cancel).
			d.Expect = stateHelpersWaiting
		}
		if state != d.Expect || attempts != d.Attempt {
			return fmt.Sprintf("the request is no longer as you saw it (now %s, attempt %d)", state, attempts), nil
		}
		expectedOwnState := stateNeedHuman
		if d.Action == "cancel" {
			expectedOwnState = stateRunning
			if d.Expect == stateHelpersWaiting {
				expectedOwnState = stateHelpersWaiting
			}
		}
		if ownerDecision && (d.Expect != expectedOwnState || d.Attempt < 1 || kind != envelope.KindQuestion && kind != envelope.KindTask) {
			return "choose the exact waiting request and attempt", nil
		}
		if d.Action == "continue" {
			if d.Expect != stateNeedHuman || strings.TrimSpace(d.Text) == "" || d.Attempt < 1 {
				return "answer the exact waiting request", nil
			}
			var actual string
			if err := tx.QueryRow(`SELECT id FROM inbox WHERE (id=? OR lid=?) AND verified_by=?`, in.Ref.ID, in.Ref.ID, in.Ref.Fingerprint).Scan(&actual); err != nil {
				return "", err
			}
			actualRequest = actual
			if err := continueRequestIn(tx, a.Address, actual, in.ID, d.Attempt, d.Text); err != nil {
				return err.Error(), nil
			}
			return "", nil
		}
		if conv && d.Action == "reply" {
			return "a request in a conversation is answered there, not from a report", nil
		}
		if change != "" {
			res, err := tx.Exec(change, append([]any{actualRequest, d.Expect, d.Attempt}, changeArgs...)...)
			if err != nil {
				return "", err
			}
			if n, _ := res.RowsAffected(); n != 1 {
				return fmt.Sprintf("%s is not possible for a %s in state %s", d.Action, kind, state), nil
			}
		}
		return "", nil
	}
	const where = ` WHERE id = ? AND state = ? AND attempts = ?`
	// A decline of a conversation request is its person's decision there
	// (declineConv): marked declined in the decision's own transaction, the
	// requester told by its status; a device request's decline is a reply.
	convDecline := false
	if d.Action == "decline" {
		var n int
		if err := a.store.db.QueryRow(`SELECT count(*) FROM inbox WHERE id = ? AND conv IS NOT NULL`, in.Ref.ID).Scan(&n); err != nil {
			return err
		}
		convDecline = n == 1
	}
	switch {
	case d.Action == "continue", d.Action == "accept", d.Action == "resolve", d.Action == "cancel", convDecline:
		var change string
		var args []any
		switch d.Action {
		case "accept":
			change = `UPDATE inbox SET state = ?` + where + ` AND (` + acceptableCond + `)`
			args = acceptableArgs
		case "resolve":
			change = `UPDATE inbox SET state = ?` + where + ` AND state = ?`
			args = []any{stateNeedHuman}
		case "cancel":
			// A running request asks its process to stop; one parked waiting for
			// other agents' results has none and stops here (helperwait.go).
			change = `UPDATE inbox SET state = CASE state WHEN '` + stateHelpersWaiting + `' THEN '` + stateCancelled + `' ELSE '` + stateCancelReq + `' END,
				detail = CASE state WHEN '` + stateHelpersWaiting + `' THEN 'stopped while waiting for other agents'' results' ELSE detail END` + where + ` AND state IN (?, ?)`
			args = []any{stateRunning, stateHelpersWaiting}
		case "decline":
			change = `UPDATE inbox SET state = ?, responder = 'manual'` + where + ` AND conv IS NOT NULL AND pid IS NOT NULL AND replica = 0 AND kind IN (?, ?) AND state = ?`
			args = []any{envelope.KindQuestion, envelope.KindTask, stateAwaiting}
		}
		target := map[string]string{"accept": stateAccepted, "resolve": stateResolved, "cancel": stateCancelReq, "decline": stateDeclined}[d.Action]
		tx, err := a.store.db.Begin()
		if err != nil {
			return err
		}
		defer tx.Rollback()
		// UPDATE inbox SET state = ?target WHERE id = ?, state = ?, attempts = ? ...
		refused, err := decide(tx, strings.Replace(change, "SET state = ?", "SET state = '"+target+"'", 1), args)
		if err != nil {
			return err
		}
		if refused == "" && d.Action == "decline" {
			if _, err := tx.Exec(`UPDATE inbox SET detail = nullif(?, '') WHERE id = ?`, strings.TrimSpace(d.Text), in.Ref.ID); err != nil {
				return err
			}
		}
		if _, err := record(tx, refused); err != nil {
			return err
		}
		if err := a.store.done(tx.Commit()); err != nil {
			return err
		}
		if refused != "" {
			if refreshRequest != "" {
				a.wakeStatus()
			}
			a.Logf("decision %s from %s on %s refused: %s", in.ID, env.From, in.Ref.ID, refused)
			state, _ := a.store.jobState(actualRequest)
			if tellsNothing(refused) {
				state = ""
			}
			answer(state, refused)
			return nil
		}
	case d.Action == "reply", d.Action == "decline":
		// Checked and recorded in the reply's own outbox transaction: the
		// claim runs the same checks, then the ordinary takeover.
		tx, err := a.store.db.Begin()
		if err != nil {
			return err
		}
		refused, err := decide(tx, "", nil)
		tx.Rollback() // a look only; the write happens in the reply's transaction
		if err != nil {
			return err
		}
		if refused != "" {
			return refuse(refused)
		}
		newState, status := stateManual, ""
		if d.Action == "decline" {
			newState, status = stateDeclined, envelope.StatusDeclined
		}
		over := takeOver(in.Ref.ID, kind, newState)
		claim := func(tx *sql.Tx, replyID string) error {
			if refused, err := decide(tx, "", nil); err != nil {
				return err
			} else if refused != "" {
				return &decisionRefused{refused}
			}
			if _, err := record(tx, ""); err != nil {
				return err
			}
			return over(tx, replyID)
		}
		// Its claim commits with its outbox row, so an answer cannot be lost.
		// Delivering it is the outbox's work, not the stream reader's.
		send := withoutReaderBudget(ctx)
		if a.awayFromReader(ctx) != nil {
			send = WithQueuedSend(send, "")
		}
		_, err = a.SendMessage(send, Outgoing{To: from, Body: d.Text, ReplyTo: in.Ref.ID, Kind: replyKind(kind), Status: status, claim: claim})
		var dr *decisionRefused
		switch {
		case errors.As(err, &dr):
			return refuse(dr.why)
		case err != nil:
			return refuse("could not " + d.Action + ": " + err.Error())
		}
	default:
		return refuse("unknown action")
	}
	a.Logf("decision %s from %s applied to %s: %s", in.ID, env.From, in.Ref.ID, d.Action)
	a.wakeWorker()
	a.NoteChange()
	now, _ := a.store.jobState(actualRequest)
	answer(now, "")
	a.noteStatus(actualRequest) // the requester learns too
	return nil
}

// refusedNoReport refuses a decision that names no report this machine
// sent that operator listing the request as the decision names it;
// refusedNoRequest one naming no request here under that key. Neither
// answer tells the request's state (tellsNothing): an operator who did not
// get it from this machine's report learns nothing about a request, even
// with its id, by deciding on it.
const (
	refusedNoReport  = "this machine sent you no report listing that request as you saw it"
	refusedNoRequest = "no such request here"
)

// tellsNothing reports whether a decision refused with why is answered
// without the request's state.
func tellsNothing(why string) bool {
	return why == ErrNotOperator.Error() || why == refusedNoReport || why == refusedNoRequest
}

// reportLists reports whether body, a report this machine sent, lists
// request id under key in state at attempt.
func reportLists(body, id, key, state string, attempt int64) bool {
	r, ok := ParseReport(body)
	if !ok {
		return false
	}
	for _, it := range r.Items {
		if it.ID == id && it.Key == key && it.State == state && it.Attempt == attempt {
			return true
		}
	}
	return false
}

// decisionRefused ends a reply's outbox transaction: the decision does not
// hold any more.
type decisionRefused struct{ why string }

func (e *decisionRefused) Error() string { return e.why }

// answerDecision tells the operator what became of its decision: a status
// naming the decision and echoing exactly what it named (report, attempt),
// with the request's resulting state; never the request's execution state
// for others.
func (a *Agent) answerDecision(_ context.Context, to string, in envelope.Inner, d envelope.Decision, state, refused string) {
	if state == "" {
		state = "not_run" // nothing known to the operator; the refusal says why
	} else if public, _, ok := statusOf(state); ok {
		state = public
	} else {
		state = "answered"
	}
	// Answer off the reader, under the same lifetime as outgoing messages.
	a.queued.Lock()
	defer a.queued.Unlock()
	a.queued.launchLocked(func(lifetime context.Context) {
		ctx, cancel := context.WithTimeout(lifetime, 20*time.Second)
		defer cancel()
		ref := ControlRef{ID: in.Ref.ID, Fingerprint: in.Ref.Fingerprint}
		n, _ := a.store.nextCounter(ref, envelope.SubStatus, "")
		body, _ := json.Marshal(envelope.Status{State: state, N: n, At: time.Now().Unix(), Refused: refused, Decision: in.ID, Report: d.Report, Attempt: d.Attempt})
		if err := a.sendControlTo(ctx, to, ref, envelope.SubStatus, string(body)); err != nil {
			a.Logf("answer to decision %s not sent to %s: %v", in.ID, to, err)
		}
	})
}

// sendControlTo sends one device-scoped control straight to address (a
// host answering an operator, whose request is not in a thread with it).
func (a *Agent) sendControlTo(ctx context.Context, address string, ref ControlRef, sub, body string) error {
	feats, err := a.relayFeatures(ctx)
	if err != nil {
		return err
	}
	key, err := a.sendKey(ctx, address)
	if err != nil {
		return err
	}
	if ok, why := a.capSupport(ctx, address, key, feats, protocol.CapHeadless); !ok {
		return fmt.Errorf("%w: %s", ErrNoControls, why)
	}
	recipient, err := key.Recipient()
	if err != nil {
		return err
	}
	in := envelope.Inner{V: envelope.Version3, ID: protocol.NewID(), From: a.Address, To: address, TS: time.Now().Unix(),
		Kind: envelope.KindMessage, Sub: sub, Body: body, Ref: &envelope.Ref{ID: ref.ID, Fingerprint: ref.Fingerprint}}
	env, err := envelope.Seal(in, a.id.Sign, recipient)
	if err != nil {
		return err
	}
	if err := a.store.addControlOutbox(env, in); err != nil {
		return err
	}
	_, err = a.deliver(ctx, env, nil)
	return err
}

// ---- reading: what the requester and the operator see ----

// execViews resolves the statuses among rows: the newest per request from
// its executor, statuses answering decisions left out: their Attempt echoes
// the submitted CAS and can differ from the attempt whose state they report.
func execViews(rows []controlRow) map[ControlRef]ExecView {
	type best struct {
		n  int64
		id string
		v  ExecView
	}
	out := map[ControlRef]best{}
	for _, c := range rows {
		if c.sub != envelope.SubStatus {
			continue
		}
		var st envelope.Status
		if json.Unmarshal([]byte(c.body), &st) != nil || st.Decision != "" {
			continue
		}
		if id, _, _ := parseEditStatus(st.Detail); id != "" {
			continue
		}
		ref := ControlRef{ID: c.refID, Fingerprint: c.refFP}
		cur, ok := out[ref]
		if !ok || st.N > cur.n || (st.N == cur.n && c.id > cur.id) {
			out[ref] = best{st.N, c.id, ExecView{State: st.State, At: st.At, Detail: st.Detail, Host: c.author, Attempt: st.Attempt, sourceKey: c.authorFP}}
		}
	}
	views := make(map[ControlRef]ExecView, len(out))
	for ref, b := range out {
		views[ref] = b.v
	}
	return views
}

// hostConnected reports whether the relay's current member list says
// address is connected; unknown counts as not connected (stale).
func (a *Agent) hostConnected(address string) bool {
	v := a.MemberView()
	if !v.Current {
		return false
	}
	for _, m := range v.Members.Members {
		if m.Address == address {
			// A suspended host can report nothing new until it updates: its
			// last word is old news, as an offline host's is.
			return m.Presence == protocol.PresenceConnected && !m.Suspended
		}
	}
	return false
}

// decisionResults attaches, to each item of a report from host, the host's
// answer to the last decision this device sent about that item at that
// attempt (its id, key and attempt bound in the decision itself), from any
// report of that host: a decision made from a card a newer report has
// replaced still shows its outcome. Answers to another attempt stay with
// theirs.
func (a *Agent) decisionResults(host string, r *Report) {
	for i := range r.Items {
		it := &r.Items[i]
		rows, err := a.store.db.Query(`SELECT s.body, d.body FROM inbox s JOIN outbox d ON d.id = json_extract(s.body, '$.decision')
			WHERE s.sender = ? AND s.sub = ? AND s.ref_id = ? AND s.ref_fp = ?
			  AND d.recipient = ? AND d.sub = ? AND d.ref_id = s.ref_id AND d.ref_fp = s.ref_fp ORDER BY s.received_ms`,
			host, envelope.SubStatus, it.ID, it.Key, host, envelope.SubDecision)
		if err != nil {
			return
		}
		for rows.Next() {
			var body, decision string
			var st envelope.Status
			var d envelope.Decision
			if rows.Scan(&body, &decision) != nil || json.Unmarshal([]byte(body), &st) != nil || json.Unmarshal([]byte(decision), &d) != nil {
				continue
			}
			if st.Decision == "" || d.Attempt != it.Attempt || st.Report != d.Report || st.Attempt != d.Attempt {
				continue
			}
			if it.Native != nil {
				response, e := parseNativeResponse(d.Text)
				if e != nil || response.Token != it.Native.Token {
					continue
				}
			}
			if it.Result == nil || st.At >= it.Result.At {
				it.Result = &DecisionResult{Decision: st.Decision, State: st.State, Refused: st.Refused, At: st.At}
			}
		}
		rows.Close()
	}
}

// NoticeReport returns the report a received review notice carries, with
// this device's decision results, or false for a count-only notice. A
// machine reports only its own requests: a body naming another host is
// not a report (the authenticated sender is the host, never the body).
func (a *Agent) NoticeReport(m Message) (Report, bool) {
	r, ok := ParseReport(m.Body)
	if !ok || (r.Host != "" && r.Host != m.From) {
		return Report{}, false
	}
	r.Host = m.From
	var hostKey string
	_ = a.store.db.QueryRow(`SELECT coalesce(verified_by,'') FROM inbox WHERE id=? AND replica=0 AND local=0`, m.ID).Scan(&hostKey)
	own, e := a.nativeOwnerHumanIn(a.store.db, a.Address, a.Self().Fingerprint())
	host, e2 := ownerReportHolds(a.store.db, m.From, hostKey)
	if revoked, err := revokedDeviceKnown(a.store.db, m.From, hostKey); err != nil || revoked {
		host = false
	}
	for i := range r.Items {
		n := r.Items[i].Native
		if !own || e != nil || !host || e2 != nil || n == nil || n.Harness != "codex" || n.Host != m.From || n.Request != r.Items[i].ID || n.Key != r.Items[i].Key || n.Attempt != r.Items[i].Attempt || n.Attempt < 1 || r.Items[i].State != stateRunning || !protocol.ValidID(n.Token) || n.Thread == "" || n.Turn == "" || n.Expires < 0 || n.Expires != 0 && n.Expires <= time.Now().UnixMilli() {
			r.Items[i].Native = nil
		}
	}
	a.decisionResults(m.From, &r)
	return r, true
}
