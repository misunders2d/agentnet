package client

import (
	"database/sql"
	"errors"
	"strconv"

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
//     from it, and the edit the handed-over prompt gives is marked carried
//     (carryEditIntoAttempt) once its worker is taken, exactly as a claim
//     does, so it is not steered in a second time;
//   - one-shot chats check again in the delivery's own transaction
//     (handOverEdit), prepare again rather than send an old body, and mark
//     the edit carried in that transaction, with the delivery it is in;
//   - after handoff: the edit job takes the existing steering path
//     (watchNativeFollowups).
//
// Each path is logged; an edit is never dropped silently.

// logEditAtClaim says when the claim carried an edit into this attempt.
func (a *Agent) logEditAtClaim(j job) {
	if j.Receiver != nil || j.editOf != "" || j.Kind != envelope.KindQuestion && j.Kind != envelope.KindTask {
		return
	}
	var stored string
	if a.store.db.QueryRow(`SELECT body FROM inbox WHERE id=?`, j.ID).Scan(&stored) == nil && stored != j.Body {
		a.Logf("%s %s: request edit carried into the prompt at claim", j.Kind, j.ID)
	}
}

// carryEditIntoAttempt binds edit's queued job, if any, to j's current
// attempt as carried (requestEditAtClaim's state), in one transaction that
// also checks the attempt is still the running one.
func (a *Agent) carryEditIntoAttempt(j job, edit string) (bool, error) {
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
	if current, _, e := currentRequestEdit(tx, j.ID); e != nil || current != edit {
		return false, errors.Join(e, errors.New("a newer edit arrived"))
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

// carryEditIn binds edit's queued job of request id, if any, to attempt as
// carried, in tx; the caller has checked attempt is the running one.
func carryEditIn(tx *sql.Tx, id, edit string, attempt int64) (int64, error) {
	res, err := tx.Exec(`UPDATE inbox SET state=?,steering_parent=?,steering_attempt=?,detail=?,status_due=status_due+1
		WHERE sub=? AND reply_to=? AND ref_id=? AND replica=0 AND steering_parent IS NULL AND state IN (?,?,?)`,
		stateSteered, id, attempt, editCarriedDetail+strconv.FormatInt(attempt, 10),
		requestEditJob, id, edit, stateAgentWaiting, statePending, stateAccepted)
	if err != nil {
		return 0, err
	}
	return res.RowsAffected()
}
