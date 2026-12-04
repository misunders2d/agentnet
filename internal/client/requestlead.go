package client

import (
	"context"
	"fmt"
	"strings"
)

// requestLead (MEL-894) is what the worker puts right under a request,
// ahead of every unbounded section: a bare retry's one line, a queued
// follow-up's framing, a new session's note and the model-report request.
func (a *Agent) requestLead(j job, followup, note string, report bool) string {
	lead := followup
	if followup == "" {
		// A queued correction (also one a refused handover requeued) is
		// framed by followup; only a bare retry needs this line.
		lead = a.retryLine(j.ID)
	}
	lead += sessionNote(note, "")
	if report && j.Executor != nil {
		lead += modelReportPrompt
	}
	return lead
}

// retryLine is one line for a request run again by a bare explicit Accept:
// its earlier attempt may have had effects. A clarification continuation or
// helper wake for this attempt already says what to do.
func (a *Agent) retryLine(id string) string {
	var attempts int64
	var resumed bool
	if a.store.db.QueryRow(`SELECT attempts, EXISTS(SELECT 1 FROM request_continuations c WHERE c.request=inbox.id AND c.attempt=inbox.attempts-1)
		OR EXISTS(SELECT 1 FROM request_waits w WHERE w.request=inbox.id AND w.woke=inbox.attempts-1) FROM inbox WHERE id=?`, id).Scan(&attempts, &resumed) != nil || attempts < 2 || resumed {
		return ""
	}
	return "This is a retry of a request that already ran: check what was already done and finish only what is left.\n"
}

// deviceRequest is a direct device request's "## Kind (status) from who"
// block with its body.
func deviceRequest(j job, who string) string {
	heading := strings.ToUpper(j.Kind[:1]) + j.Kind[1:]
	if j.Status != "" {
		heading += " (" + j.Status + ")"
	}
	return fmt.Sprintf("## %s from %s\n%s\n", heading, who, j.Body)
}

// sessionNote tells the agent its background session is new, and why.
func sessionNote(note, after string) string {
	if note == "" {
		return ""
	}
	return "(New background session: " + note + ".)\n" + after
}

// deviceFiles is a direct request's own and queued original's file
// references, given before its reply chain.
func (a *Agent) deviceFiles(ctx context.Context, j job) (s string) {
	if j.Attachments > 0 {
		s = a.requestFiles(ctx, j)
	}
	if !j.followUp() {
		s += a.requestFollowupFiles(ctx, j)
	}
	return s
}
