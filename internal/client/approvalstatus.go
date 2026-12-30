package client

import (
	"database/sql"
	"errors"

	"github.com/misunders2d/agentnet/internal/envelope"
	"github.com/misunders2d/agentnet/internal/protocol"
)

const dismissedApprovalDetail = "not run: the agent left the chat"

func (p ParticipationInfo) signedDismissal() bool {
	return p.Role != protocol.RoleHuman && p.State == PartDismissed && (p.Dismissal != "" || p.parentDismissed)
}

func (p ParticipationInfo) dismissedTarget(target *envelope.Target) bool {
	return p.signedDismissal() && target != nil && p.Host.Address == target.Address &&
		p.Host.Fingerprint == target.Fingerprint && p.AgentID == target.AgentID
}

// Reconcile in the event transaction, and on startup for older stores.
// A human dismissal can also end a child agent under a different PID.
// Never put an awaiting row back through the worker's runnable queue.
func closeDismissedApprovals(tx *sql.Tx, conv string) error {
	rows, err := tx.Query(`SELECT DISTINCT conv,pid FROM inbox i
		WHERE state=? AND attempts=0 AND replica=0 AND pid IS NOT NULL AND (?='' OR conv=?)
		AND EXISTS (SELECT 1 FROM participation_events e WHERE e.conv=i.conv AND e.type=?)`,
		stateAwaiting, conv, conv, protocol.EventDismiss)
	if err != nil {
		return err
	}
	type scope struct{ conv, pid string }
	var pending []scope
	for rows.Next() {
		var s scope
		if err := rows.Scan(&s.conv, &s.pid); err != nil {
			rows.Close()
			return err
		}
		pending = append(pending, s)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return err
	}
	for _, s := range pending {
		m, err := membersIn(tx, s.conv)
		if errors.Is(err, ErrGroupContextPending) || errors.Is(err, errPersonConflict) {
			continue
		}
		if err != nil {
			return err
		}
		p, err := participationIn(tx, s.conv, s.pid, m, "")
		if errors.Is(err, ErrNoParticipation) || errors.Is(err, ErrGroupContextPending) {
			continue
		}
		if err != nil {
			return err
		}
		if p.Host.State != personSelf || !p.signedDismissal() {
			continue
		}
		if _, err = tx.Exec(`UPDATE inbox SET state=?,detail=?,status_due=status_due+1
			WHERE conv=? AND pid=? AND state=? AND attempts=0 AND replica=0 AND kind IN (?,?)
			AND json_extract(target,'$.address')=? AND json_extract(target,'$.fingerprint')=?
			AND coalesce(json_extract(target,'$.agent_id'),'')=?
			AND NOT EXISTS (SELECT 1 FROM reply_receiver_inputs WHERE inbox_id=inbox.id)`,
			stateNotRun, dismissedApprovalDetail, s.conv, s.pid, stateAwaiting, envelope.KindQuestion, envelope.KindTask,
			p.Host.Address, p.Host.Fingerprint, p.AgentID); err != nil {
			return err
		}
	}
	return nil
}

func (a *Agent) projectDismissedApproval(conv string, m dmMembers, msg *ConvMessage, e *ExecView, awaiting map[string]ParticipationInfo) error {
	// A verified dismissal ends this approval even if the host
	// cannot send another status (notably in a closed group).
	// Settle answers first. Never infer whether a run finished.
	if msg.PID != "" && e.State == stateAwaiting && e.Attempt == 0 {
		// On the host an earlier published approval can outlive the job.
		// Its actual outcome wins, even if the next status cannot be sent.
		if msg.Target != nil && msg.Target.Address == a.Address && msg.Target.Fingerprint == a.Self().Fingerprint() && !msg.Replica && msg.Job != "" {
			if state, detail, ok := statusOf(msg.Job); ok {
				if msg.Job == stateNotRun && msg.JobAttempt == 0 && msg.JobDetail == dismissedApprovalDetail {
					detail = dismissedApprovalDetail
				}
				e.State, e.Detail, e.Attempt, e.Stale = state, detail, msg.JobAttempt, false
			}
			return nil
		}
		p, seen := awaiting[msg.PID]
		if !seen {
			var err error
			p, err = participationIn(a.store.db, conv, msg.PID, m, a.Address)
			if err != nil && !errors.Is(err, ErrNoParticipation) && !errors.Is(err, ErrGroupContextPending) {
				return err
			}
			awaiting[msg.PID] = p
		}
		if p.dismissedTarget(msg.Target) {
			e.State, e.Detail = stateNotRun, dismissedApprovalDetail
		}
	}
	return nil
}

func (a *Agent) projectRevokedExec(e *ExecView, fp string) error {
	if fp == "" || (execTerminal(e.State) && e.State != envelope.StatusProposal && e.State != envelope.StatusInterrupted) || e.State == "answered" || e.State == "stopped" || e.State == "resolved" || e.State == "not_run" {
		return nil
	}
	denied, err := revokedDeviceKnown(a.store.db, e.Host, fp)
	if err != nil {
		return err
	}
	if denied {
		e.State = "unavailable"
		e.Detail = "The host was permanently removed from this workspace."
		e.Stale = true
	}
	return nil
}
