package client

import (
	"fmt"
	"strings"
)

// requestLead (MEL-894) is what a request's prompt puts right under the
// request, ahead of every unbounded section: a bare retry's one line and a
// queued follow-up's framing. It also returns the clarification continuation
// and helper results, which stay with the instructions.
func (a *Agent) requestLead(j job) (lead, continuation, results string, err error) {
	if continuation, err = a.continuationPrompt(j.ID); err != nil {
		return
	}
	if results, err = a.helperResultsPrompt(j.ID); err != nil {
		return
	}
	followup, err := a.requestFollowupPrompt(j)
	if err != nil {
		return
	}
	return a.retryPrompt(j.ID, continuation+results) + followup, continuation, results, nil
}

// retryPrompt is one line for a request run again by a bare explicit retry:
// its earlier attempt may have had effects. A clarification continuation or
// helper wake (resumed non-empty) already says what to do.
func (a *Agent) retryPrompt(id, resumed string) string {
	var attempts int64
	if resumed != "" || a.store.db.QueryRow(`SELECT attempts FROM inbox WHERE id=?`, id).Scan(&attempts) != nil || attempts < 2 {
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
