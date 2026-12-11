package ui

import "slices"

// Only locally actionable stopped agent children read their causal references.
// Human, running and remote rows perform no extra reads here. This negative
// hint never establishes permission: Accept still does full click-time checks.
func (l *Live) agentRequestActions(conv, id, kind, state, detail string, agentAuthor bool) ([]string, string) {
	actions := AgentActions(kind, state)
	if !agentAuthor || (state != "interrupted" && state != "needs_human") || !slices.Contains(actions, DoAccept) {
		return actions, detail
	}
	why, err := l.a.AgentRetryBlocker(conv, id)
	if err != nil {
		why = "The original request evidence is unavailable; retry cannot be confirmed"
	}
	if why != "" {
		actions = slices.DeleteFunc(actions, func(action string) bool { return action == DoAccept })
		if detail != "" {
			detail += "\n"
		}
		detail += "Cannot run this request again: " + why + ". Mark it as handled if no more work is needed."
	}
	return actions, detail
}

// AgentActions are the decisions this device's person can take on a
// request to its agent in state: run a task that needs their accept (or
// run one again) or decline it (the requester is told, nothing runs it),
// stop a run, or close what the agent handed back or what a stopped daemon
// left interrupted (client.Resolve).
func AgentActions(kind, state string) []string {
	switch state {
	case "awaiting": // a task, or a guest's question, waiting for this host's one-time acceptance
		if kind == KindTask || kind == KindQuestion {
			return []string{DoAccept, DoDecline}
		}
	case "running", "helpers_waiting": // helpers_waiting: Stop ends its wait for the agents it asked
		return []string{DoCancel}
	case "needs_human":
		return []string{DoAccept, DoResolve}
	case "interrupted":
		if kind == KindTask || kind == KindQuestion {
			return []string{DoAccept, DoResolve}
		}
		return []string{DoAccept}
	case "failed", "cancelled":
		return []string{DoAccept}
	}
	return nil
}
