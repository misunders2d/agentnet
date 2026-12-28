package ui

import "time"

// DMSummary is one two-person conversation in the sidebar.
type DMSummary struct {
	GuestState string            `json:"guest_state,omitempty"`
	Kind       string            `json:"kind,omitempty"`
	Members    []GroupMemberView `json:"members,omitempty"`
	Frozen     string            `json:"frozen,omitempty"`
	Role       string            `json:"role,omitempty"` // member or invited visitor, computed from native proof
	ID         string            `json:"id"`
	Peer       PersonView        `json:"peer"`
	Created    time.Time         `json:"created"` // the creator's claim
	Mine       bool              `json:"mine"`    // started on this installation
	Count      int               `json:"count"`
	Title      string            `json:"title"`             // first line of the first message
	LastID     string            `json:"last_id,omitempty"` // logical ID of Last, legacy row ID fallback; absent when empty
	Last       string            `json:"last"`              // first line of the latest message
	LastAt     time.Time         `json:"last_at"`
	Unread     int               `json:"unread"`
	Held       int               `json:"held"`    // their questions or tasks held for the person; nothing runs them
	Waiting    int               `json:"waiting"` // messages kept here because they cannot read conversations now
	// Guests are the participations active in it now: people and agents
	// brought in to help (GuestView, AgentView). Decide counts its requests
	// waiting for this device's person's decision here (Overview.NeedsYou
	// items with actions; none on a device that runs no agent). LastEvent
	// is set when its latest message is a participation record.
	Guests    int        `json:"guests"`
	Decide    int        `json:"decide"`
	LastEvent *LastEvent `json:"last_event,omitempty"`
}

// LastEvent is a participation record as a chat list shows it: what
// happened (invite, accept, decline or dismiss; an invitation's public
// scope counts as its invite), to which participation, and who did it (the
// author's person label as known here, or their device's address). It is
// the record's own word, plainly; DMMessage.Event says it in a sentence.
type LastEvent struct {
	Kind string `json:"kind"`
	PID  string `json:"pid"`
	By   string `json:"by"`
}
