package client

import (
	"context"
	"fmt"
	"strings"
)

// requestLead (MEL-894) is what the worker puts right under a request,
// ahead of every unbounded section: a queued follow-up's framing, a new
// session's note and the model-report request.
func requestLead(j job, followup, note string, report bool) string {
	lead := followup + sessionNote(note, "")
	if report && j.Executor != nil {
		lead += modelReportPrompt
	}
	return lead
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
