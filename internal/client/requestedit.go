package client

import (
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"errors"
	"strings"
	"time"

	"github.com/misunders2d/agentnet/internal/envelope"
	"github.com/misunders2d/agentnet/internal/protocol"
)

// This subkind is written only by the local scheduler. It is neither signed
// history nor an independently authored request.
const requestEditJob = "local-request-edit"

const requestEditIndex = `CREATE INDEX inbox_edit_jobs ON inbox(conv,sender,reply_to)
	WHERE sub='` + requestEditJob + `';`

const editJobParent = `CASE WHEN sub='` + requestEditJob + `' THEN coalesce(reply_to,'') ELSE '' END`

func editReplyTo(j job) string {
	if j.editOf != "" {
		return j.editOf
	}
	return j.ID
}

func (a *Agent) editExecutorCurrent(j job, harness string) (bool, error) {
	if j.editOf == "" {
		return true, nil
	}
	var agent, priorHarness string
	err := a.store.db.QueryRow(`SELECT coalesce(nullif(agent_id,''),json_extract(target,'$.agent_id'),''),coalesce(responder,'') FROM inbox WHERE id=?`, j.editOf).
		Scan(&agent, &priorHarness)
	return err == nil && agent == j.AgentID && priorHarness == harness, err
}

// Local storage of a derived job is distinct from a request authored locally.
// Claiming must still evaluate the original sender's grants.
const executionLocal = `CASE WHEN sub='` + requestEditJob + `' THEN
	coalesce((SELECT p.local FROM inbox p WHERE p.id=inbox.reply_to),0) ELSE local END`

// requestEditAtClaim reads the newest exact, directly verified revision in the
// transaction that claims an attempt (MEL-894): a first run, an explicit
// rerun or continuation, and a helper-wake continuation alike. The admitted
// message stays intact, and the prompt is built from the revision. Its edit
// job is folded into the attempt only with the handoff that gives it
// (carryEditIn): an attempt prepared again or queued again never settles an
// edit it did not hand over.
func requestEditAtClaim(tx *sql.Tx, j job) (text, edit string, err error) {
	if j.Receiver != nil || j.Kind != envelope.KindQuestion && j.Kind != envelope.KindTask {
		return j.Body, "", nil
	}
	edit, text, err = currentRequestEdit(tx, j.ID)
	if err == sql.ErrNoRows {
		return j.Body, "", nil
	}
	return text, edit, err
}

// carryEditIn folds edit, request id's newest revision, into attempt in tx,
// the transaction that hands the attempt over (its attempt checked there).
// The selected revision's edit job, unless it is in flight or has an answer
// of its own (queued, unconfirmed, or ended without one), is carried: the
// existing steering settlement reports that attempt's outcome. Edit jobs of
// older revisions are left as they are.
func carryEditIn(tx *sql.Tx, id, edit string, attempt int64) (int64, error) {
	// An older revision carried into an earlier attempt that never settled
	// (it parked) is replaced by this one: its run ends with no outcome of its
	// own. Acknowledged and unconfirmed handovers keep their recorded outcome.
	if _, err := tx.Exec(`UPDATE inbox SET state=?,detail=?,status_due=inbox.status_due+1
		WHERE inbox.sub=? AND inbox.reply_to=? AND inbox.ref_id<>? AND inbox.replica=0
		AND inbox.state=? AND inbox.detail LIKE ?||'%' AND inbox.steering_attempt<?`,
		stateNotRun, editRetiredDetail, requestEditJob, id, edit, stateSteered, editCarriedDetail, attempt); err != nil {
		return 0, err
	}
	res, err := tx.Exec(`UPDATE inbox SET state=?,steering_parent=?,steering_attempt=?,
		detail=?||?,status_due=inbox.status_due+1
		WHERE inbox.sub=? AND inbox.reply_to=? AND inbox.ref_id=? AND inbox.replica=0
		AND (inbox.state IN (?,?,?,?,?,?,?,?,?,?) OR inbox.state=? AND inbox.detail LIKE ?||'%')`,
		stateSteered, id, attempt, editCarriedDetail, attempt, requestEditJob, id, edit,
		stateAgentWaiting, statePending, stateAccepted, stateHeld, stateAwaiting,
		stateNeedHuman, stateNotRun, stateJobFailed, stateCancelled, stateInterrupt,
		stateSteered, editCarriedDetail) // carried into an earlier attempt that parked unsettled: rebound
	if err != nil {
		return 0, err
	}
	return res.RowsAffected()
}

// editSupersededDetail closes an edit job a newer revision replaced before it
// ran, as releases did: told to nobody.
const editSupersededDetail = "Superseded by a newer edit"

// editRetiredDetail closes an edit carried into an attempt that parked
// unsettled, which a newer revision then replaced. Its devices were told it
// was being sent, so they are told its end: "failed", as an edit with no
// confirmed outcome (MEL-894).
const editRetiredDetail = "Superseded by a newer edit; the attempt that carried it ended without an outcome for it"

// A folded edit job is in its attempt's prompt, not yet proven received:
// it reads as being sent until the steering settlement gives it that
// attempt's outcome.
const editCarriedDetail = "Edit carried into the prompt of request attempt "

func editShownState(t string) string {
	return "CASE WHEN " + t + ".state='" + stateSteered + "' AND " + t + ".detail LIKE '" + editCarriedDetail + "%' THEN '" + stateRunning + "' ELSE " + t + ".state END"
}

// editUnknownDetail marks a correction whose native handover may or may not
// have reached the run. It is never replayed automatically.
const editUnknownDetail = "Native correction acceptance is unknown. Check the original work before explicitly continuing; no automatic replay"

// editPausedDetail holds a helper-wake continuation after such an edit.
const editPausedDetail = "Its asks to other agents finished, but delivery of an edit to the earlier run could not be confirmed. Check the work, then continue it explicitly: the continuation uses the newest edit"

// editSuperseded is an edit job a newer revision replaced: this device's own
// view shows nothing for it.
func editSuperseded(t string) string {
	return t + ".state='" + stateNotRun + "' AND " + t + ".detail IN ('" + editSupersededDetail + "','" + editRetiredDetail + "')"
}

// editSilent is one replaced before anything about it was told running.
func editSilent(t string) string {
	return t + ".state='" + stateNotRun + "' AND " + t + ".detail='" + editSupersededDetail + "'"
}

// editUnconfirmed is an edit job whose live handover was written but never
// confirmed. An interrupted one had been acknowledged first: not unconfirmed.
func editUnconfirmed(t string) string {
	return t + ".sub='" + requestEditJob + "' AND " + t + ".steering_parent IS NOT NULL AND " + t + ".state='" + stateNeedHuman + "' AND " + t + ".detail='" + editUnknownDetail + "'"
}

// currentRequestEdit is the newest revision signed by the request's exact
// author key. An own-device replica of that revision counts (the author's
// copy to another of their devices, this host); a history copy forwarded by
// another device (via) never does.
func currentRequestEdit(q dbq, request string) (id, text string, err error) {
	err = q.QueryRow(`
		WITH original AS (
			SELECT i.id,i.conv,coalesce(i.lid,i.id) AS logical,i.sender,i.verified_by,i.local
			FROM inbox i WHERE i.id=? AND i.replica=0 AND i.ref_id IS NULL
			AND i.receiver_route IS NULL AND coalesce(i.origin,'') NOT LIKE 'agent:%'
			AND NOT EXISTS (SELECT 1 FROM json_each(i.human,'$.proof') s
				WHERE json_extract(s.value,'$.pid')=json_extract(i.human,'$.author_pid')
				AND json_extract(s.value,'$.type')='scope' AND coalesce(json_extract(s.value,'$.role'),'')='')
			AND NOT `+erasedInFor("i")+`
			AND NOT `+retractedClause+`
		), revisions AS (
			SELECT coalesce(e.lid,e.id) AS id, e.body FROM original p JOIN inbox e
			ON e.conv IS p.conv AND e.ref_id=p.logical AND e.ref_fp=p.verified_by
			WHERE e.sub='revision' AND e.sender=p.sender AND e.verified_by=p.verified_by AND coalesce(e.via,'')=''
			UNION ALL
			SELECT coalesce(e.lid,e.id), e.body FROM original p JOIN outbox e
			ON e.conv IS p.conv AND e.ref_id=p.logical AND e.ref_fp=p.verified_by
			WHERE p.local=1 AND e.sub='revision' AND json_extract(e.envelope,'$.from')=p.sender
		)
		SELECT id,json_extract(body,'$.text') FROM revisions WHERE json_valid(body)
		AND `+editNotRefused+`
		AND json_type(body,'$.rev')='integer' AND json_extract(body,'$.rev')>0
		AND json_type(body,'$.text')='text' AND length(trim(json_extract(body,'$.text')))>0
		ORDER BY json_extract(body,'$.rev') DESC,id DESC LIMIT 1`, request).Scan(&id, &text)
	return id, text, err
}

// queueRunningRequestEdit runs inside the transaction that commits the
// authenticated edit. That transaction and the first claim are serialized:
// a revision is either read by the first claim or bound to the existing run.
//
// The revision may be an own-device replica: the request's author edited it
// from the device that sent it, and the copy to this host (another device of
// the same person) is marked replica. Its authority is the original request's
// exact author key, checked below, not the copy's replica flag.
func queueRunningRequestEdit(tx *sql.Tx, in envelope.Inner, key string) error {
	if in.Sub != envelope.SubRevision || in.Ref == nil || key == "" || key != in.Ref.Fingerprint {
		return nil
	}
	if err := reviewEditedAccept(tx, in); err != nil {
		return err
	}
	var parent string
	var attempt int64
	where, args := inScope(ControlRef{Conv: in.Conv, ID: in.Ref.ID, Fingerprint: in.Ref.Fingerprint})
	args = append(args, in.From)
	err := tx.QueryRow(`SELECT i.id,i.attempts FROM inbox i WHERE `+where+`
		AND i.sender=? AND i.replica=0 AND i.ref_id IS NULL AND i.receiver_route IS NULL
		AND i.kind IN ('question','task') AND i.attempts>0
		AND i.state IN ('running','helpers_waiting','answered','needs_human','resolved')
		AND i.steering_parent IS NULL AND NOT EXISTS(SELECT 1 FROM reply_receiver_inputs r WHERE r.inbox_id=i.id)
		AND NOT `+retractedClause, args...).Scan(&parent, &attempt)
	if err == sql.ErrNoRows {
		return nil
	}
	if err != nil {
		return err
	}
	editID := in.LID
	if editID == "" {
		editID = in.ID
	}
	newest, newestText, err := currentRequestEdit(tx, parent)
	if err == sql.ErrNoRows || err == nil && newest != editID {
		return nil
	}
	if err != nil {
		return err
	}
	if changed, err := requestEditTextChanged(tx, parent, editID, newestText); err != nil {
		return err
	} else if !changed {
		return nil
	}
	var duplicate bool
	if err = tx.QueryRow(`SELECT EXISTS(SELECT 1 FROM inbox WHERE sub=? AND ref_id=? AND ref_fp=? AND reply_to=?)`,
		requestEditJob, editID, key, parent).Scan(&duplicate); err != nil || duplicate {
		return err
	}
	// A newer edit replaces a correction still waiting for input. A running
	// handover has an independent native receipt and is never replayed.
	if _, err = tx.Exec(`UPDATE inbox SET state=?,detail='`+editSupersededDetail+`',status_due=0
		WHERE sub=? AND reply_to=? AND state IN ('pending','part_waiting','accepted','awaiting','held')`,
		stateNotRun, requestEditJob, parent); err != nil {
		return err
	}
	child := protocol.NewID()
	queued := stateAgentWaiting
	if in.Conv == "" {
		queued = statePending
	}
	link := &envelope.FollowupRef{Ref: *in.Ref, Attempt: attempt}
	raw, err := json.Marshal(link)
	if err != nil {
		return err
	}
	now := time.Now()
	_, err = tx.Exec(`INSERT INTO inbox(
		id,sender,ts,kind,body,reply_to,received_at,state,verified_by,conv,lid,sub,replica,target,
		received_ms,pid,ref_id,ref_fp,local,acked,read_at,status_due,topic,human,request_followup,
		queued_followup_parent,queued_followup_attempt)
		SELECT ?,p.sender,?,p.kind,'',p.id,?,?,p.verified_by,p.conv,
		CASE WHEN p.conv IS NOT NULL THEN ? END,?,0,p.target,?,p.pid,?,p.verified_by,
		1,1,?,1,p.topic,p.human,?,?,? FROM inbox p WHERE p.id=?`,
		child, in.TS, now.Unix(), queued, child, requestEditJob, now.UnixMilli(), editID,
		now.Unix(), string(raw), parent, attempt, parent)
	if err != nil {
		return err
	}
	// The person allowed the text they saw, once: an edit of it is not run,
	// now or when the run continues (currentRequestEdit).
	if verdict, err := standingVerdict(tx, parent); err != nil || verdict == verdictRun {
		return err
	}
	return closeUnrunEdit(tx, child, queued, editNotApprovedDetail)
}

// editNotApprovedDetail closes an edit of a request its person allowed once.
const editNotApprovedDetail = "Edit follow-up requires a new execution approval"

// editNotRefused leaves out the revisions refused so (CTEs original, revisions).
const editNotRefused = `NOT EXISTS (SELECT 1 FROM inbox n WHERE n.sub='` + requestEditJob + `' AND n.reply_to=(SELECT id FROM original)
			AND n.ref_id=revisions.id AND n.state='` + stateNotRun + `' AND n.detail='` + editNotApprovedDetail + `')`

// requestTextNow is the text request id would run with: its newest revision
// allowed here, else body. A person deciding on it must read this one; shown
// names it, with any files that revision brought.
func requestTextNow(q dbq, id, body string) (text, shown string) {
	edit, text, err := currentRequestEdit(q, id)
	if err != nil {
		edit, text = "", body
	}
	sum := sha256.Sum256([]byte(edit + "\n" + text))
	return text, hex.EncodeToString(sum[:16])
}

// RequestTextID names the text request id would run with now (AcceptShown).
func (a *Agent) RequestTextID(id string) string {
	var body string
	if a.store.db.QueryRow(`SELECT body FROM inbox WHERE id=?`, id).Scan(&body) != nil {
		return ""
	}
	_, shown := requestTextNow(a.store.db, id, body)
	return shown
}

// reviewEditedAccept returns a request accepted once and not started yet to
// this person when its author edits it: they allowed other text.
func reviewEditedAccept(tx *sql.Tx, in envelope.Inner) error {
	where, args := inScope(ControlRef{Conv: in.Conv, ID: in.Ref.ID, Fingerprint: in.Ref.Fingerprint})
	var id, kind string
	err := tx.QueryRow(`SELECT i.id,i.kind FROM inbox i WHERE `+where+` AND i.sender=? AND i.replica=0 AND i.ref_id IS NULL
		AND i.receiver_route IS NULL AND i.kind IN ('question','task') AND i.state=?`, append(args, in.From, stateAccepted)...).Scan(&id, &kind)
	if errors.Is(err, sql.ErrNoRows) {
		return nil
	}
	if err != nil {
		return err
	}
	if verdict, err := standingVerdict(tx, id); err != nil || verdict == verdictRun {
		return err
	}
	state := stateAwaiting
	if in.Conv == "" && kind == envelope.KindQuestion {
		state = stateHeld
	}
	if _, err := tx.Exec(`DELETE FROM reported WHERE item=?`, id); err != nil {
		return err
	}
	_, err = tx.Exec(`UPDATE inbox SET state=?,detail='it was edited after you accepted it: accept it again to run it',notified=0,review_sent=0 WHERE id=? AND state=?`, state, id, stateAccepted)
	return err
}

// standingVerdict decides stored request id as if this person had not
// accepted it: verdictRun when its author needs no accept here.
func standingVerdict(q dbq, id string) (int, error) {
	r := agentReq{ID: id, State: stateAgentWaiting}
	var target string
	if err := q.QueryRow(`SELECT sender,coalesce(verified_by,''),kind,coalesce(conv,''),coalesce(pid,''),coalesce(target,''),local FROM inbox WHERE id=?`, id).
		Scan(&r.Sender, &r.Key, &r.Kind, &r.Conv, &r.PID, &target, &r.Local); err != nil {
		return 0, err
	}
	if r.Conv == "" || r.PID == "" || target == "" {
		ok, err := standingRequest(q, r.Kind, r.Sender, r.Key)
		if err == nil && !ok {
			ok, err = ownDeviceHolds(q, r.Sender, r.Key)
		}
		if err != nil || ok || r.Local {
			return verdictRun, err
		}
		return verdictAsk, nil
	}
	if err := json.Unmarshal([]byte(target), &r.Target); err != nil {
		return 0, err
	}
	verdict, _, err := agentVerdict(q, r, r.Target.Address, r.Target.Fingerprint, false, map[string]*partView{})
	return verdict, err
}

// Take text from the authorized edit at claim time. The private queue
// records only the reference so clearing history cannot leave another copy.
func editJobText(q dbq, j job, live bool) (string, bool, error) {
	if j.editOf == "" {
		return j.Body, true, nil
	}
	var editID, oldState string
	var sameAttempt bool
	err := q.QueryRow(`SELECT c.ref_id,p.state,p.attempts=c.queued_followup_attempt
		FROM inbox c JOIN inbox p ON p.id=c.reply_to
		WHERE c.id=? AND p.id=? AND c.sub=? AND p.replica=0`, j.ID, j.editOf, requestEditJob).
		Scan(&editID, &oldState, &sameAttempt)
	if err == sql.ErrNoRows {
		return "", false, nil
	}
	if err != nil || !sameAttempt {
		return "", false, err
	}
	switch oldState {
	case stateRunning:
		if !live {
			return "", false, nil
		}
	case stateAnswered, stateNeedHuman, stateResolved:
		if live {
			return "", false, nil
		}
	default:
		return "", false, nil
	}
	current, text, err := currentRequestEdit(q, j.editOf)
	if err == sql.ErrNoRows {
		return "", false, nil
	}
	return text, current == editID && err == nil, err
}

// Only a correction whose native input has not been sent can move from its
// claimed handover back to the queue when the original finishes.
func (a *Agent) queueEditAfterCompletion(c nativeFollowupClaim) bool {
	if c.editOf == "" {
		return false
	}
	res, err := a.store.db.Exec(`UPDATE inbox SET state=?,status_due=status_due+1,
		detail='Queued; original finished before the edit was sent'
		WHERE id=? AND state=? AND attempts=? AND EXISTS (SELECT 1 FROM inbox p
		WHERE p.id=inbox.reply_to AND p.attempts=inbox.queued_followup_attempt
		AND p.state IN ('answered','needs_human','resolved'))`, c.queuedState, c.ID, stateRunning, c.nativeAttempt)
	if err != nil {
		return false
	}
	n, err := res.RowsAffected()
	if err != nil || n != 1 {
		return false
	}
	a.store.changed()
	a.wakeStatus()
	return true
}

// editStateWord is the requester's view of an edit job (MEL-825): queued as
// a follow-up, being handed to the live run (handover: it was claimed for
// the running request), taken by that run, running or answered as its own
// follow-up turn, handed over without confirmation, or not applied. A
// correction the live run took stays "steered" once that run answers.
func editStateWord(state string, handover, unconfirmed, superseded bool) string {
	if superseded {
		return "" // replaced before it ran: clears any earlier phase, shows nothing
	}
	switch state {
	case stateAgentWaiting, statePending, stateAccepted:
		return "queued"
	case stateRunning, stateHelpersWaiting, stateCancelReq:
		if handover {
			return "running"
		}
		return "followup"
	case stateSteered:
		return "steered"
	case stateAnswered:
		if handover {
			return "steered"
		}
		return "answered"
	}
	if unconfirmed {
		return "unconfirmed"
	}
	return "failed"
}

func editStatusDetail(id, phase string) string { return "request-edit " + id + " " + phase }

// editWireDetail is the edit status told to the requester's devices: the
// exact phase, "unconfirmed" included (MEL-896), so every own device shows
// "Couldn't confirm whether the agent received the edit" rather than
// overstating a failure. v0.11.18 readers, which knew only six phases, are
// past their update grace (MEL-894 shipped in v0.11.19). An edit superseded
// while queued (silent) is told nothing, as releases did; one retired after
// it was told as being sent is told "failed" (its state is not_run).
func editWireDetail(id, state string, handover, unconfirmed, silent bool) (detail string, send bool) {
	if silent {
		return "", false
	}
	return editStatusDetail(id, editStateWord(state, handover, unconfirmed, false)), true
}

// parseEditStatus reads an edit's status. known is false for a phase newer
// than this build: still an edit's status, never the request's, but ignored.
// The empty phase is known: a superseded edit, whose earlier phase it clears.
func parseEditStatus(detail string) (id, phase string, known bool) {
	const prefix = "request-edit "
	if !strings.HasPrefix(detail, prefix) {
		return "", "", false
	}
	id, phase, ok := strings.Cut(detail[len(prefix):], " ")
	if !ok || !protocol.ValidID(id) {
		return "", "", false
	}
	switch phase {
	case "", "queued", "running", "followup", "steered", "answered", "failed", "unconfirmed":
		return id, phase, true
	}
	return id, "", false
}

// projectLocalEditStatuses supplies the same view at the executing host,
// including an own-agent run whose status never needs a relay round trip.
func (s *store) projectLocalEditStatuses(rows []controlRow, conv, peer string) ([]controlRow, error) {
	jobs, err := s.db.Query(`SELECT c.id,coalesce(p.lid,p.id),p.verified_by,c.ref_id,`+editShownState("c")+`,c.steering_parent IS NOT NULL,coalesce(`+editUnconfirmed("c")+`,0),coalesce(`+editSuperseded("c")+`,0)
		FROM inbox c JOIN inbox p ON p.id=c.reply_to
		WHERE c.conv IS nullif(?,'') AND (?='' OR c.sender=?) AND c.sub='`+requestEditJob+`'`, conv, peer, peer)
	if err != nil {
		return nil, err
	}
	defer jobs.Close()
	for jobs.Next() {
		var row controlRow
		var edit, state string
		var handover, unconfirmed, superseded bool
		if err := jobs.Scan(&row.id, &row.refID, &row.refFP, &edit, &state, &handover, &unconfirmed, &superseded); err != nil {
			return nil, err
		}
		body, _ := json.Marshal(envelope.Status{N: 1 << 62, Detail: editStatusDetail(edit, editStateWord(state, handover, unconfirmed, superseded))})
		row.sub, row.body = envelope.SubStatus, string(body)
		rows = append(rows, row)
	}
	return rows, jobs.Err()
}

func closeUnrunEdit(tx *sql.Tx, id, state, why string) error {
	_, err := tx.Exec(`UPDATE inbox SET state=?,detail=?,status_due=status_due+1 WHERE id=? AND state=?`, stateNotRun, why, id, state)
	return err
}
