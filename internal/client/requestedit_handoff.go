package client

import (
	"database/sql"
	"errors"
	"strconv"
	"strings"

	"github.com/misunders2d/agentnet/internal/envelope"
)

// Edits before native handoff (owner report, 2026-12-06). An edit can land
// at any moment before the agent replies:
//
//   - while the request waits: the claim reads the newest revision
//     (requestEditAtClaim) and the prompt is built from it;
//   - after the claim, while the prompt is prepared: foldEditBeforeHandoff
//     puts the newest revision into the prompt just before it is handed to
//     the native harness, and marks that edit's queued job carried, exactly
//     as a claim does, so it is not steered in a second time;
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

// foldEditBeforeHandoff returns prompt with the request text replaced by the
// newest revision made after the claim, when there is one. Both prompt
// builders (agentPrompt, promptWith) give the request text right after the
// first heading line; any other layout leaves the edit to the steering path.
func (a *Agent) foldEditBeforeHandoff(j *job, prompt string) string {
	if j.Receiver != nil || j.editOf != "" || j.Kind != envelope.KindQuestion && j.Kind != envelope.KindTask {
		return prompt
	}
	edit, text, err := currentRequestEdit(a.store.db, j.ID)
	if errors.Is(err, sql.ErrNoRows) || err == nil && text == j.Body {
		return prompt // none, or the one the claim already carried
	}
	if err != nil {
		a.Logf("%s %s: request edit not read before handoff, left to steering: %v", j.Kind, j.ID, err)
		return prompt
	}
	nl := strings.IndexByte(prompt, '\n')
	if nl < 0 || !strings.HasPrefix(prompt[nl+1:], j.Body+"\n") {
		a.Logf("%s %s: request edit %s left to steering: prompt layout has no request text to replace", j.Kind, j.ID, edit)
		return prompt
	}
	carried, err := a.carryEditIntoAttempt(*j, edit)
	if err != nil {
		a.Logf("%s %s: request edit %s left to steering: %v", j.Kind, j.ID, edit, err)
		return prompt
	}
	if !carried {
		return prompt // the attempt is no longer current: nothing is handed over
	}
	a.Logf("%s %s: request edit %s made after selection carried into the prompt before handoff", j.Kind, j.ID, edit)
	prompt = prompt[:nl+1] + text + prompt[nl+1+len(j.Body):]
	j.Body = text
	return prompt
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
	if _, err = tx.Exec(`UPDATE inbox SET state=?,steering_parent=?,steering_attempt=?,detail=?,status_due=status_due+1
		WHERE sub=? AND reply_to=? AND ref_id=? AND replica=0 AND steering_parent IS NULL AND state IN (?,?,?)`,
		stateSteered, j.ID, attempts, editCarriedDetail+strconv.FormatInt(attempts, 10),
		requestEditJob, j.ID, edit, stateAgentWaiting, statePending, stateAccepted); err != nil {
		return false, err
	}
	if err = tx.Commit(); err != nil {
		return false, err
	}
	a.store.changed()
	a.wakeStatus()
	return true, nil
}
