package client

import (
	"database/sql"
	"errors"

	"github.com/misunders2d/agentnet/internal/envelope"
)

// Edits before native handoff (owner report, 2026-12-06). An edit can land
// at any moment before the agent replies:
//
//   - while the request waits: the claim reads the newest revision
//     (requestEditAtClaim) and the prompt is built from it;
//   - after the claim, while the prompt is prepared: the input boundary
//     (inputBoundary) reads the newest revision just before the prompt is
//     handed to the native harness; a newer one prepares the prompt again
//     from it (at most promptRebuilds times), and the edit the handed-over
//     prompt gives is marked carried (carryEditIntoAttempt) at the handoff,
//     after every step that can prepare it again (taking the worker,
//     publishing its files), so it is not steered in a second time;
//   - one-shot chats check again in the delivery's own transaction
//     (handOverEdit), prepare again rather than send an old body, and mark
//     the edit carried once the chat proved it has the input: its inbox
//     written or its queue accepted (carryDelivered);
//   - after handoff, or after the last preparation: the edit job takes the
//     existing post-start path (watchNativeFollowups; a Desktop chat ends
//     it as not run, as on main).
//
// Each path is logged; an edit is never dropped silently.

// logEditAtClaim says when the claim read an edit for this attempt's prompt.
func (a *Agent) logEditAtClaim(j job) {
	if j.Receiver != nil || j.editOf != "" || j.Kind != envelope.KindQuestion && j.Kind != envelope.KindTask {
		return
	}
	var stored string
	if a.store.db.QueryRow(`SELECT body FROM inbox WHERE id=?`, j.ID).Scan(&stored) == nil && stored != j.Body {
		a.Logf("%s %s: request edit read at claim for the prompt", j.Kind, j.ID)
	}
}

// chatDeliveryEditSchema: a one-shot chat's delivery row keeps the request
// edit its prompt gave (empty for none), so a rerun that takes over that
// delivery's answer carries exactly that edit (carryRecorded). A row from
// before this step has none recorded (NULL).
const chatDeliveryEditSchema = `
ALTER TABLE claude_chat_deliveries ADD COLUMN edit TEXT;
ALTER TABLE codex_chat_deliveries ADD COLUMN edit TEXT;
`

// carryRecorded carries the edit a proven chat delivery gave into j's
// attempt, which takes over that delivery's answer. A delivery recorded
// before its row kept the edit (edit NULL) was made by a release that
// carried the newest revision at the claim: the request's current revision
// is carried when an earlier attempt of it carried that revision, and
// nothing otherwise (a newer revision arrived since).
func (a *Agent) carryRecorded(j job, edit sql.NullString) {
	if edit.Valid {
		a.carryDelivered(j, edit.String)
		return
	}
	current, _, err := currentRequestEdit(a.store.db, j.ID)
	if err != nil {
		return
	}
	var carried bool
	if a.store.db.QueryRow(`SELECT EXISTS(SELECT 1 FROM inbox WHERE sub=? AND reply_to=? AND ref_id=? AND steering_parent=? AND steering_attempt<? AND replica=0)`,
		requestEditJob, j.ID, current, j.ID, j.nativeAttempt).Scan(&carried) == nil && carried {
		a.carryDelivered(j, current)
	}
}

// chatDelivered reports whether a chat delivery row's state proves the chat
// has the input.
func chatDelivered(state string) bool {
	switch state {
	case chatWritten, chatStarted, chatAnswered, chatFolded, codexQueued:
		return true
	}
	return false
}

// errNothingToCarry: the request has no revision any more (it was deleted
// meanwhile); the admitted attempt goes on, as on main, carrying nothing.
var errNothingToCarry = errors.New("the request has no current revision to carry")

// carryEditIntoAttempt binds edit's queued job, if any, to j's current
// attempt as carried (carryEditIn), in one transaction that also checks
// the attempt is still the running one and, unless newerOK, that edit is
// still the newest revision.
func (a *Agent) carryEditIntoAttempt(j job, edit string, newerOK bool) (bool, error) {
	tx, err := a.store.db.Begin()
	if err != nil {
		return false, err
	}
	defer tx.Rollback()
	var attempts int64
	if err = tx.QueryRow(`SELECT attempts FROM inbox WHERE id=? AND state=? AND replica=0`, j.ID, stateRunning).Scan(&attempts); errors.Is(err, sql.ErrNoRows) || err == nil && attempts != j.nativeAttempt {
		return false, nil
	}
	if err != nil {
		return false, err
	}
	switch current, _, e := currentRequestEdit(tx, j.ID); {
	case errors.Is(e, sql.ErrNoRows):
		return true, errNothingToCarry
	case e != nil:
		return false, e
	case current != edit && !newerOK:
		return false, errors.New("a newer edit arrived")
	}
	if _, err = carryEditIn(tx, j.ID, edit, attempts); err != nil {
		return false, err
	}
	if err = tx.Commit(); err != nil {
		return false, err
	}
	a.store.changed()
	a.wakeStatus()
	return true, nil
}
