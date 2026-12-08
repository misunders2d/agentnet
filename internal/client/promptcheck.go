package client

import (
	"context"
	"crypto/sha256"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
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
//   - the selected rows' eligibility columns are as they were read;
//   - the request's own files and a queued follow-up's original files are
//     the rows given (requestFilesIn, MEL-901);
//   - a device request's reply chain reads as given (deviceChain, MEL-901).
//
// Anything changed prepares the turn again (runJob), at most promptRebuilds
// times, each with a fresh session plan: a member who joined meanwhile is
// in the audience the plan checks (planSession). The last preparation is
// handed over even if it is stale, as every run was before this check
// (j.lastPrep): an edit made since then is an edit made after the run
// started, and takes the existing post-start path (watchNativeFollowups;
// a Desktop chat delivers it as its own queued follow-up once the original
// ended, MEL-901). The session the attempt resumes or
// starts is recorded only once it is handed over (recordSession). The
// request edit the prompt gives (j.bodyEdit) is marked carried only with
// the handoff that gives it, after every step that can prepare it again: a
// warm or spawned run's just before its input goes (handOverEditOf), a
// one-shot chat's once the chat proved it has the input (carryDelivered);
// its delivery transaction checks for a newer edit before the last
// preparation (handOverEdit). Revisions are compared by id: an edit back
// to earlier text is still newer.
//
// Known limit: a row that was not selected and becomes eligible later, by
// an update in place, can be left out of a warm turn that a full build
// would include. That is an omission, never a disclosure.

var promptRebuilds = 3 // a var for tests

// promptRetry is why runJobOnce stopped before handing its prompt over, so
// that the turn is prepared again.
type promptRetry struct {
	cold       bool   // the full prompt (the warm worker could not be taken)
	body, edit string // the newest request revision and its edit, when that is why
	n          int    // preparations so far
}

// promptCheck is what a prompt's selection relied on.
type promptCheck struct {
	conv, pid, binding string
	marks              warmMarks // read before the selection
	refs               []string  // the selected messages' logical ids
	rows               []checkedRow
	device             bool   // a device request's: binding is deviceBinding
	quote              string // a device request's quoted message, as given
	chain              string // a device request's reply chain, as given (chainFresh)
	files              string // the request's and its original's files (requestFilesIn), read before staging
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
// and its edit when that is why, otherwise the current edit the prompt
// carries, or gone when the attempt is no longer the running one.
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
	// A device request's binding and chain read outside the transaction;
	// their verdict waits until the attempt is known to be the running
	// one, so a displaced attempt is never reported stale (and handed over
	// at the last preparation) instead of gone, even when a read failed.
	var deviceWhy string
	var deviceErr error
	if chk != nil && chk.device {
		// Read before the transaction: sender reads through the store's one
		// reader, and may ask the Hub, as the prompt's build did.
		ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
		s := a.sender(ctx, j.From, j.Key, false)
		cancel()
		if deviceBinding(j, s) != chk.binding {
			deviceWhy = "who asks changed"
		} else if _, fresh, err := a.deviceChain(j, s); err != nil { // the store's one reader too
			deviceErr = err
		} else if fresh != chk.chain {
			deviceWhy = "a message of the reply chain changed"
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
	if deviceErr != nil {
		return g, deviceErr
	}
	if deviceWhy != "" {
		return inputGate{why: deviceWhy}, nil
	}
	if editable(j) {
		edit, text, err := currentRequestEdit(tx, j.ID)
		switch {
		case errors.Is(err, sql.ErrNoRows):
		case err != nil:
			return g, err
		case edit != j.bodyEdit: // by revision: an edit back to earlier text is still newer
			return inputGate{why: "the request was edited (" + edit + ")", body: text, edit: edit}, nil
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
	if files, err := requestFilesIn(q, j); err != nil {
		return "", err
	} else if files != c.files {
		return "the request's files or its original's changed", nil
	}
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

// chatRefusal is why an opted-in Claude or Codex Desktop chat (name) does
// not take j (its end state and detail), or "". A chat takes plain
// messages: no incoming attachments, its own or a queued follow-up's
// original's (chatFilesRefusal). An edit made after the run started
// (MEL-901) is its own queued follow-up, run once the original ended
// (editJobText): one more delivery to the same chat, under its own ledger
// row, as a native run's queued follow-up is its next turn.
func (a *Agent) chatRefusal(j job, name string) (state, why string) {
	if j.Receiver != nil {
		return stateNotRun, "a " + name + " agent is not a reply receiver"
	}
	return chatFilesRefusal(a.store.db, j, name)
}

// chatFilesRefusal is why j has files a Desktop chat (name) cannot take,
// read from q (requestFilesIn), or "". It is read again in the transaction
// that creates the chat's first ledger row, so a file stored after the
// input boundary is refused there, after the last preparation too.
func chatFilesRefusal(q dbq, j job, name string) (state, why string) {
	files, err := requestFilesIn(q, j)
	switch {
	case err != nil:
		return stateJobFailed, "its files could not be listed, so nothing was sent: " + err.Error()
	case j.Attachments > 0 || files != "":
		return stateNeedHuman, "This request has files, which cannot be passed to a " + name + ". Nothing was sent."
	}
	return "", ""
}

// requestFilesIn names, from q, the file rows a prompt gives for j beside
// its context: the request's own (requestFiles, agentSharedFiles) and a
// queued follow-up's original's (requestFollowupFiles), resolved as those
// read them. Identity only, never bytes: "" when there are none.
func requestFilesIn(q dbq, j job) (string, error) {
	msgs := []job{{ID: j.ID, Local: j.Local}}
	switch original, err := followupOriginalRow(q, j); {
	case err != nil:
		return "", err
	case original.ID != "":
		msgs = append(msgs, original)
	}
	h, n := sha256.New(), 0
	for _, m := range msgs {
		id := m.ID
		rows, err := q.Query(`SELECT blob_id,name,size,sha256 FROM `+attachmentTable(m.Local)+` WHERE message_id=? ORDER BY rowid`, id)
		if err != nil {
			return "", err
		}
		fmt.Fprintf(h, "\x00%s", id)
		for rows.Next() {
			var blob, name, sum string
			var size int64
			if err = rows.Scan(&blob, &name, &size, &sum); err != nil {
				break
			}
			fmt.Fprintf(h, "\x01%s\x02%s\x02%d\x02%s", blob, name, size, sum)
			n++
		}
		if err == nil {
			err = rows.Err()
		}
		rows.Close()
		if err != nil {
			return "", err
		}
	}
	if n == 0 {
		return "", nil
	}
	return fmt.Sprintf("%x", h.Sum(nil)), nil
}

// followupOriginalRow is j's queued follow-up original as stored here: its
// id and whether it was asked on this device (local: its files are sent
// ones), or a zero job when j is not a queued follow-up or the original is
// gone. requestFollowupFiles stages, and requestFilesIn names, from it.
func followupOriginalRow(q dbq, j job) (job, error) {
	var original job
	ref, err := executionFollowup(q, j.ID)
	if errors.Is(err, sql.ErrNoRows) || err == nil && ref == nil {
		return original, nil
	} else if err != nil {
		return original, err
	}
	err = q.QueryRow(`SELECT id,local FROM inbox WHERE coalesce(conv,'')=? AND (id=? OR lid=?) AND verified_by=? AND replica=0`, j.Conv, ref.ID, ref.ID, ref.Fingerprint).Scan(&original.ID, &original.Local)
	if errors.Is(err, sql.ErrNoRows) {
		return job{}, nil
	}
	return original, err
}

// attachmentTable is where a message's files are listed: a message asked
// on this device keeps them as sent ones.
func attachmentTable(local bool) string {
	if local {
		return "sent_attachments"
	}
	return "attachments"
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
// why to prepare it again (body and edit: the newest revision, when that is
// why), or stop when the turn ended here. Otherwise edit is the request edit
// the prompt gives, carried with its handoff (handOverEditOf, carryDelivered);
// a later edit takes the steering path (watchNativeFollowups). The last
// preparation (j.lastPrep) is handed over even if stale.
func (a *Agent) inputBoundary(j job, retry *promptRetry) (why, body, edit string, stop bool) {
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
	case g.why != "" && !j.lastPrep:
		a.Logf("%s %s: prompt prepared again before handoff (%d of %d): %s", j.Kind, j.ID, retry.count()+1, promptRebuilds, g.why)
	case g.why != "":
		a.Logf("%s %s: prompt handed over after %d preparations although %s; a later edit takes the post-start path", j.Kind, j.ID, retry.count()+1, g.why)
		return "", "", j.bodyEdit, false
	}
	return g.why, g.body, g.edit, false
}

// handOverEditOf carries edit, the request edit j's prompt gives, into its
// attempt just before its input goes: why to prepare it again when a newer
// edit came meanwhile (before the last preparation; after it, the newer
// edit takes the post-start path), or stop when the attempt ended here.
func (a *Agent) handOverEditOf(j job, edit string) (why string, stop bool) {
	if edit == "" {
		return "", false
	}
	carried, err := a.carryEditIntoAttempt(j, edit, j.lastPrep)
	switch {
	case errors.Is(err, errNothingToCarry):
		a.Logf("%s %s: request edit %s not carried: %v", j.Kind, j.ID, edit, err)
		return "", false
	case err != nil && j.lastPrep:
		a.endJob(j.ID, stateJobFailed, "the request edit could not be carried, so nothing was run: "+err.Error(), j.nativeAttempt)
		return "", true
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

// chatEdited is a one-shot chat delivery's refusal: the request was
// edited after its prompt was checked, in the delivery's own transaction.
const chatEdited = "the request was edited while it was being handed over"

// handOverEdit, in the transaction that hands j over (its attempt checked
// there), reports whether its request has a newer revision than the prompt
// gives (before its last preparation); otherwise the edit the prompt gives,
// which the chat carries once its delivery is proven (carryDelivered).
func handOverEdit(tx *sql.Tx, j job) (edited bool, edit string, err error) {
	if !editable(j) {
		return false, "", nil
	}
	current, _, err := currentRequestEdit(tx, j.ID)
	switch {
	case errors.Is(err, sql.ErrNoRows):
		return false, "", nil
	case err != nil:
		return false, "", err
	case current != j.bodyEdit && !j.lastPrep:
		return true, "", nil
	}
	return false, j.bodyEdit, nil // after the last preparation a newer edit takes the post-start path
}

// carryDelivered carries edit, the one a one-shot chat's prompt gives, into
// its attempt once the chat proved it has the input: its inbox was
// written, or its queue accepted it. A chat that never got it carries none.
// A rerun that takes over an earlier delivery's answer carries the edit
// that delivery gave (its ledger row's edit), into the rerun's attempt.
func (a *Agent) carryDelivered(j job, edit string) {
	if edit == "" {
		return
	}
	if carried, err := a.carryEditIntoAttempt(j, edit, true); err != nil || !carried {
		a.Logf("%s %s: request edit %s delivered but not marked carried (%t, %v)", j.Kind, j.ID, edit, carried, err)
		return
	}
	a.Logf("%s %s: request edit %s handed over in the prompt", j.Kind, j.ID, edit)
}
