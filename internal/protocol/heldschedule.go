package protocol

import (
	"encoding/json"
	"errors"
)

// A scheduled message waits on the Hub as one held set: the ordinary sealed
// per-device copies of one message, released together at their due time. The
// Hub is its only sender, so it goes out with every device of its person off,
// and once. The Hub learns the due time and which copies belong together,
// never the text.
const (
	// SchedulesHeader, set to "1" on a push stream, says the Hub holds
	// scheduled messages and sends the person's open ones as "schedules"
	// events, on connect and whenever they change.
	SchedulesHeader = "Agentnet-Schedules"

	// A change lost to a newer one, or sealed against an older group record:
	// the device reads the current state and seals again.
	CodeScheduleChanged = "schedule_changed"
	CodeScheduleGroup   = "schedule_group"

	MaxOpenSchedules  = 200  // waiting for one person at a time
	MaxScheduleCopies = 2000 // device copies of one scheduled message
)

// States of a held set. Held: released at its due time. Stale: the chat or
// its author changed after it was sealed, so it is not released; a device of
// the person seals it again. Sent and cancelled are final.
const (
	ScheduleHeld      = "held"
	ScheduleStale     = "stale"
	ScheduleSent      = "sent"
	ScheduleCancelled = "cancelled"
)

// Why a set is stale.
const (
	ScheduleStaleGroup      = "group"      // the group's record moved on
	ScheduleStaleAuthor     = "author"     // the device that sealed it was removed
	ScheduleStaleRecipients = "recipients" // no device of another person can get it any more
	ScheduleStaleCopies     = "copies"     // a copy or its file can no longer be sent
)

// ScheduleCopy is one sealed envelope of a set. A View copy is the private
// description of the scheduled message for another device of its person: it is
// read from the Hub and never delivered as a message.
type ScheduleCopy struct {
	Envelope json.RawMessage `json:"envelope"`
	Lane     string          `json:"lane,omitempty"`
	View     bool            `json:"view,omitempty"`
}

// ScheduleCopies stages copies for one revision (POST
// /v1/schedules/{id}/copies?rev=N); several requests may add to it. Nothing
// staged is ever sent before ScheduleCommit.
type ScheduleCopies struct {
	Copies []ScheduleCopy `json:"copies"`
}

// ScheduleGroup is the group record a set was sealed against.
type ScheduleGroup struct {
	Conv      string `json:"conv"`
	Bootstrap string `json:"bootstrap"`
	Hash      string `json:"hash"`
}

// ScheduleCommit makes the staged revision Base+1 the current one (PUT
// /v1/schedules/{id}). Base is the revision it replaces, 0 for a new message.
type ScheduleCommit struct {
	V      int            `json:"v"`
	Base   int64          `json:"base"`
	Due    int64          `json:"due"` // unix seconds, the TS every copy is sealed with
	Copies int            `json:"copies"`
	Group  *ScheduleGroup `json:"group,omitempty"`
}

// Valid reports a malformed commit.
func (c ScheduleCommit) Valid() error {
	if c.V != 1 || c.Base < 0 || c.Base > MaxTopicTitleRevision || c.Due <= 0 || c.Due > MaxTopicTitleRevision || c.Copies < 1 || c.Copies > MaxScheduleCopies ||
		c.Group != nil && (!ValidHash(c.Group.Conv) || !ValidFingerprint(c.Group.Bootstrap) || !ValidHash(c.Group.Hash)) {
		return errors.New("schedule: invalid commit")
	}
	return nil
}

// Schedule is a held set as the Hub knows it.
type Schedule struct {
	ID     string `json:"id"`
	Rev    int64  `json:"rev"`
	State  string `json:"state"`
	Why    string `json:"why,omitempty"` // stale only
	Due    int64  `json:"due"`
	Author string `json:"author"` // the device that sealed this revision
}

// Schedules is the "schedules" event: every held or stale set of the person.
type Schedules struct {
	Schedules []Schedule `json:"schedules"`
}

// ScheduleDetail is one set and the copies addressed to the asking device
// (GET /v1/schedules/{id}). Copies are gone once it is sent or cancelled.
type ScheduleDetail struct {
	Schedule
	Copies []ScheduleCopy `json:"copies"`
}
