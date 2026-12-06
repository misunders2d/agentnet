package client

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"time"

	"github.com/misunders2d/agentnet/internal/envelope"
)

// The input boundary (Codex review of #121, 2026-12-06). A prompt is
// selected from several reads, not from one snapshot: holding the store's
// single reader across the whole selector would freeze every reader of the
// daemon if any nested read missed the transaction. Instead, just before
// the prompt is handed to the native harness, one short read transaction
// checks what its selection relied on:
//
//   - the attempt is still the running one;
//   - the request's newest revision is the text the prompt gives;
//   - the participation, its grants and topic, and the members' rosters
//     and keys are as selected (warmBinding);
//   - no topic changed, no selected message was edited or deleted, and the
//     conversation was not cleared since the marks read before selection;
//   - the selected rows' eligibility columns are as they were read.
//
// Anything changed prepares the turn again (runJob), at most promptRebuilds
// times, each with a fresh session plan: a member who joined meanwhile is
// in the audience the plan checks (planSession). A selection still changing
// after that, nothing having been sent, goes back to the queue it was
// claimed from with a short, growing retry time (requeueUnsent): its status
// says so, its lane is free meanwhile, and the retry survives a restart.
// The session the attempt resumes or starts is recorded only once it is
// handed over (recordSession). The request edit the prompt gives is marked
// carried only with the handoff that gives it, after every step that can
// prepare it again: a warm or spawned run's just before its input goes
// (handOverEditOf), a one-shot chat's in its delivery transaction, which
// also checks for a newer edit, the last preparation included: Desktop
// never gets an old body.
//
// Known limit: a row that was not selected and becomes eligible later, by
// an update in place, can be left out of a warm turn that a full build
// would include. That is an omission, never a disclosure.

var promptRebuilds = 3 // a var for tests

// promptWait is the first retry delay of a turn whose selection kept
// changing; each later attempt's doubles, up to promptWaitMax.
var promptWait, promptWaitMax = 2 * time.Second, 30 * time.Second

// promptRetrySchema: a request queued again before anything was sent is
// not claimed before retry_at (unix ms).
const promptRetrySchema = `ALTER TABLE inbox ADD COLUMN retry_at INTEGER;`

// retryDue is a claim's condition on retry_at.
const retryDue = `coalesce(retry_at,0)<=CAST(unixepoch('subsec')*1000 AS INTEGER)`

// promptRetry is why runJobOnce stopped before handing its prompt over, so
// that the turn is prepared again.
type promptRetry struct {
	cold    bool   // the full prompt (the warm worker could not be taken)
	body    string // the newest request revision, when that is why
	n       int    // preparations so far
	why     string // why the last one was not handed over
	attempt int64  // the running attempt
}

// promptCheck is what a prompt's selection relied on.
type promptCheck struct {
	conv, pid, binding string
	marks              warmMarks // read before the selection
	refs               []string  // the selected messages' logical ids
	rows               []checkedRow
	device             bool   // a device request's: binding is deviceBinding
	quote              string // a device request's quoted message, as given
}

// checkedRow is a stored row's eligibility columns as the selection read
// them (convMessages): an inbox row by id, an outbox message by logical id.
type checkedRow struct {
	dir, id, key, claimed, topic, human, pid string
	empty                                    bool // its body erased
}

func scannedRow(m ConvMessage) checkedRow {
	r := checkedRow{dir: m.Dir, id: m.ID, topic: m.Topic, pid: m.PID, empty: m.Body == ""}
	if m.Dir == "out" {
		r.id = m.LID
		return r
	}
	r.key, r.claimed, r.human = m.Key, m.Claimed, m.humanRaw
	return r
}

func newPromptCheck(info ParticipationInfo, binding string, marks warmMarks, msgs []ConvMessage) *promptCheck {
	c := &promptCheck{conv: info.Conv, pid: info.PID, binding: binding, marks: marks}
	for _, m := range msgs {
		if m.scanned.id == "" {
			continue // not a stored row of this conversation (a frozen snapshot)
		}
		c.refs = append(c.refs, m.LID)
		c.rows = append(c.rows, m.scanned)
	}
	return c
}

// inputGate is the boundary's verdict on a prepared prompt: why it is
// stale ("" when it may be handed over) with the newest request revision
// when that is why, the current edit the prompt carries, or gone when the
// attempt is no longer the running one.
type inputGate struct {
	why, body, edit string
	gone            bool
}

// editable reports whether j's text can be revised by its asker (an
// ordinary question or task, not a receiver's or an edit's own job).
func editable(j job) bool {
	return j.Receiver == nil && j.editOf == "" && (j.Kind == envelope.KindQuestion || j.Kind == envelope.KindTask)
}

func (a *Agent) checkPromptInput(j job, chk *promptCheck) (inputGate, error) {
	var g inputGate
	if chk != nil && chk.device {
		// Read before the transaction: sender reads through the store's one
		// reader, and may ask the Hub, as the prompt's build did.
		ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
		binding := deviceBinding(j, a.sender(ctx, j.From, j.Key, false))
		cancel()
		if binding != chk.binding {
			return inputGate{why: "who asks changed"}, nil
		}
	}
	tx, err := a.store.db.BeginTx(context.Background(), &sql.TxOptions{ReadOnly: true})
	if err != nil {
		return g, err
	}
	defer tx.Rollback()
	var attempts int64
	if err = tx.QueryRow(`SELECT attempts FROM inbox WHERE id=? AND state=? AND replica=0`, j.ID, stateRunning).Scan(&attempts); errors.Is(err, sql.ErrNoRows) || err == nil && attempts != j.nativeAttempt {
		return inputGate{gone: true}, nil
	} else if err != nil {
		return g, err
	}
	if editable(j) {
		edit, text, err := currentRequestEdit(tx, j.ID)
		switch {
		case errors.Is(err, sql.ErrNoRows):
		case err != nil:
			return g, err
		case text != j.Body:
			return inputGate{why: "the request was edited (" + edit + ")", body: text}, nil
		default:
			g.edit = edit
		}
	}
	if chk != nil {
		g.why, err = chk.stale(tx, j, a.Address)
	}
	return g, err
}

// stale is why what the selection relied on changed, read from q.
func (c *promptCheck) stale(q dbq, j job, self string) (string, error) {
	if c.device {
		if deviceQuoteIn(q, j) != c.quote {
			return "the quoted message changed", nil
		}
		return "", nil
	}
	if c.pid != "" {
		m, err := membersIn(q, c.conv)
		if err != nil {
			return "", err
		}
		info, err := participationIn(q, c.conv, c.pid, m, self)
		if errors.Is(err, ErrNoParticipation) {
			return "the participation ended", nil
		}
		if err == nil {
			info, err = requestTopicIn(q, j, info)
		}
		if err != nil {
			return "", err
		}
		if warmBinding(info, m) != c.binding {
			return "the participation, its grants or topic, or the members changed", nil
		}
	}
	if c.marks.out > 0 {
		var id string
		if err := q.QueryRow(`SELECT id FROM outbox WHERE rowid=?`, c.marks.out).Scan(&id); errors.Is(err, sql.ErrNoRows) || err == nil && id != c.marks.outID {
			return "an outbox row read before was replaced", nil
		} else if err != nil {
			return "", err
		}
	}
	refs, _ := json.Marshal(append([]string{}, c.refs...))
	// Rows since the marks, by inbox_arrival and the outbox rowid.
	since := `topic_event IS NOT NULL OR sub='` + envelope.SubClear + `' OR sub IN ('` + envelope.SubRevision + `','` + envelope.SubRetraction + `') AND ref_id IN (SELECT value FROM json_each(?))`
	var changed int
	if err := q.QueryRow(`SELECT count(*) FROM (SELECT 1 FROM inbox WHERE arrival>? AND +conv=? AND (`+since+`) UNION ALL SELECT 1 FROM outbox WHERE rowid>? AND +conv=? AND (`+since+`) LIMIT 1)`,
		c.marks.in, c.conv, string(refs), c.marks.out, c.conv, string(refs)).Scan(&changed); err != nil {
		return "", err
	}
	if changed > 0 {
		return "a topic changed, the conversation was cleared, or a selected message was edited or deleted", nil
	}
	var in, out []string
	want := map[string]checkedRow{}
	for _, r := range c.rows {
		want[r.dir+"/"+r.id] = r
		if r.dir == "out" {
			out = append(out, r.id)
		} else {
			in = append(in, r.id)
		}
	}
	ids, _ := json.Marshal(append([]string{}, in...))
	lids, _ := json.Marshal(append([]string{}, out...))
	rows, err := q.Query(`SELECT 'in',id,coalesce(verified_by,''),CASE WHEN verified_by IS NULL THEN coalesce(claimed_fp,'') ELSE '' END,coalesce(topic,''),coalesce(human,''),coalesce(pid,''),body='',coalesce(conv,'')
		FROM inbox WHERE id IN (SELECT value FROM json_each(?))
		UNION ALL SELECT 'out',lid,'','',coalesce(topic,''),'',coalesce(pid,''),body='',conv FROM outbox WHERE lid IN (SELECT value FROM json_each(?)) AND +conv=? AND ref_id IS NULL
		  AND coalesce(sub,'') NOT IN ('read-sync','root-sync','history','file','drive-space','group-proof','group-context','group-invite','group-consent','group-withdrawal')`, string(ids), string(lids), c.conv)
	if err != nil {
		return "", err
	}
	defer rows.Close()
	seen := map[string]bool{}
	for rows.Next() {
		var r checkedRow
		var conv string
		if err := rows.Scan(&r.dir, &r.id, &r.key, &r.claimed, &r.topic, &r.human, &r.pid, &r.empty, &conv); err != nil {
			return "", err
		}
		k := r.dir + "/" + r.id
		w := want[k]
		seen[k] = true
		if conv != c.conv || r.dir == "in" && r != w || r.dir == "out" && (r.topic != w.topic || r.pid != w.pid || r.empty && !w.empty) {
			return "a selected message changed in place (" + r.id + ")", nil
		}
	}
	if err := rows.Err(); err != nil {
		return "", err
	}
	if len(seen) != len(want) {
		return "a selected message is no longer stored", nil
	}
	return "", nil
}

// requestTopicIn gives info the exact request's topic when the
// participation names none (requestContextParticipation).
func requestTopicIn(q dbq, j job, info ParticipationInfo) (ParticipationInfo, error) {
	if info.Topic != nil {
		return info, nil
	}
	topic, err := topicReference(q, j.Conv, editReplyTo(j), "")
	if errors.Is(err, errParticipationTopicPending) {
		err = q.QueryRow(`SELECT coalesce(topic,'') FROM inbox WHERE id=?`, j.ID).Scan(&topic)
	}
	if err != nil {
		return info, err
	}
	info.Topic = &topic
	return info, nil
}

func (r *promptRetry) count() int {
	if r == nil {
		return 0
	}
	return r.n
}

// inputBoundary checks j's prepared prompt just before it is handed over:
// why to prepare it again (body: the newest revision, when that is why), or
// stop when the turn ended here. edit is the request edit the prompt gives,
// carried with its handoff (handOverEditOf, handOverEdit); a later edit
// takes the steering path (watchNativeFollowups).
func (a *Agent) inputBoundary(j job, retry *promptRetry, final bool) (why, body, edit string, stop bool) {
	var chk *promptCheck
	if j.run != nil {
		chk = j.run.check
	}
	if a.promptHook != nil {
		a.promptHook("check", j)
	}
	g, err := a.checkPromptInput(j, chk)
	if a.promptHook != nil {
		a.promptHook("checked", j)
	}
	switch {
	case err != nil:
		a.endJob(j.ID, stateJobFailed, "the prepared prompt could not be checked, so nothing was run: "+err.Error(), j.nativeAttempt)
		return "", "", "", true
	case g.gone:
		a.endJob(j.ID, stateNotRun, "the selected attempt is no longer current", j.nativeAttempt)
		return "", "", "", true
	case g.why != "" && !final:
		a.Logf("%s %s: prompt prepared again before handoff (%d of %d): %s", j.Kind, j.ID, retry.count()+1, promptRebuilds, g.why)
	case g.why != "":
		a.Logf("%s %s: prompt not handed over after %d preparations: %s", j.Kind, j.ID, retry.count()+1, g.why)
	}
	return g.why, g.body, g.edit, false
}

// handOverEditOf carries edit, the request edit j's prompt gives, into its
// attempt just before its input goes: why to prepare it again when a newer
// edit came meanwhile, or stop when the attempt ended here.
func (a *Agent) handOverEditOf(j job, edit string) (why string, stop bool) {
	if edit == "" {
		return "", false
	}
	carried, err := a.carryEditIntoAttempt(j, edit)
	switch {
	case err != nil:
		a.Logf("%s %s: request edit %s not carried (%v): preparing the prompt again", j.Kind, j.ID, edit, err)
		return err.Error(), false
	case !carried:
		a.endJob(j.ID, stateNotRun, "the selected attempt is no longer current", j.nativeAttempt)
		return "", true
	}
	a.Logf("%s %s: request edit %s handed over in the prompt", j.Kind, j.ID, edit)
	return "", false
}

// requeueUnsent puts turn j, whose selection kept changing through
// promptRebuilds preparations and of which nothing was sent, back in the
// queue it was claimed from (its approval as it was), not claimed again
// before a short delay that doubles with each attempt. Its lane is free
// meanwhile, and a restart keeps it queued.
func (a *Agent) requeueUnsent(j job, retry *promptRetry) {
	state := j.queued
	if state != statePending && state != stateAgentWaiting {
		state = stateAccepted // an own hold, claimed only at a first attempt
	}
	d := min(promptWait<<min(max(retry.attempt-1, 0), 8), promptWaitMax)
	detail := "Waiting to prepare the prompt again (" + retry.why + "). Nothing was sent; it runs again automatically."
	tx, err := a.store.db.Begin()
	if err != nil {
		a.endJob(j.ID, stateJobFailed, "nothing was sent; it could not be queued again: "+err.Error(), retry.attempt)
		return
	}
	defer tx.Rollback()
	res, err := tx.Exec(`UPDATE inbox SET state=?,detail=?,retry_at=CAST(unixepoch('subsec')*1000 AS INTEGER)+? WHERE id=? AND state=? AND attempts=?`,
		state, detail, d.Milliseconds(), j.ID, stateRunning, retry.attempt)
	if err == nil {
		if n, _ := res.RowsAffected(); n != 1 {
			return // stopped or ended meanwhile
		}
		_, err = tx.Exec(`UPDATE reported SET sent_at=0 WHERE item=?`, j.ID) // as markRunVisibility
	}
	if err == nil {
		err = a.store.done(tx.Commit())
	}
	if err != nil {
		a.endJob(j.ID, stateJobFailed, "nothing was sent; it could not be queued again: "+err.Error(), retry.attempt)
		return
	}
	a.Logf("%s %s: nothing sent; queued again, retried in %s: %s", j.Kind, j.ID, d, retry.why)
	a.noteStatus(j.ID) // the worker waits for its retry time (nextRetry)
}

// nextRetry fires when the earliest request queued again (requeueUnsent)
// is due: nil when none waits. The worker waits on it too, so a retry time
// from before a restart is kept.
func (a *Agent) nextRetry() <-chan time.Time {
	var at sql.NullInt64
	if err := a.store.db.QueryRow(`SELECT min(retry_at) FROM inbox WHERE retry_at>CAST(unixepoch('subsec')*1000 AS INTEGER) AND state IN (?,?,?) AND replica=0`, statePending, stateAccepted, stateAgentWaiting).Scan(&at); err != nil || !at.Valid {
		return nil
	}
	return time.After(time.Until(time.UnixMilli(at.Int64)))
}

// chatEdited is a one-shot chat delivery's refusal: the request was
// edited after its prompt was checked, in the delivery's own transaction.
const chatEdited = "the request was edited while it was being handed over"

// handOverEdit, in the transaction that hands j over (its attempt checked
// there), reports whether its request has a newer revision than the prompt
// gives; otherwise it marks the edit the prompt gives carried into this
// attempt in that same transaction (carried): an edit is carried only with
// the handoff that gives it.
func handOverEdit(tx *sql.Tx, j job) (edited, carried bool, err error) {
	if !editable(j) {
		return false, false, nil
	}
	edit, text, err := currentRequestEdit(tx, j.ID)
	switch {
	case errors.Is(err, sql.ErrNoRows):
		return false, false, nil
	case err != nil:
		return false, false, err
	case text != j.Body:
		return true, false, nil
	}
	n, err := carryEditIn(tx, j.ID, edit, j.nativeAttempt)
	return false, n > 0, err
}

// noteCarried says a one-shot chat's delivery carried the request's edit.
func (a *Agent) noteCarried(j job, carried bool) {
	if carried {
		a.Logf("%s %s: request edit handed over in the prompt", j.Kind, j.ID)
		a.store.changed()
		a.wakeStatus()
	}
}
