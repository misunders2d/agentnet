package client

import (
	"context"
	"fmt"
	"strings"
)

// promptLead (MEL-894) is the worker's text for a request's prompt. Head
// goes right under the request, ahead of every unbounded section: a queued
// follow-up's short framing, a new session's note and the model-report
// request. Quoted (a queued follow-up's quoted original and earlier
// corrections) goes after the file paths, before any history.
type promptLead struct{ Head, Quoted string }

func requestLead(j job, followup, quoted, note string, report bool) promptLead {
	lead := promptLead{followup + sessionNote(note, ""), quoted}
	if report && j.Executor != nil {
		lead.Head += modelReportPrompt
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
