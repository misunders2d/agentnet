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
	View     bool            `json:"view,omitempty"`
}

// ScheduleView is that description: what the person's other devices show and
// seal again. Body is left out (BodyInCopy) when only the ordinary copy for
// the same device has room for it. V is 1, or 2 with Ask: a device that knows
// only messages must not seal a request again as one.
type ScheduleView struct {
	V          int            `json:"v"`
	ID         string         `json:"id"`
	Rev        int64          `json:"rev"` // the revision it describes: an older one is no answer for a newer
	Conv       string         `json:"conv"`
	Topic      string         `json:"topic,omitempty"`
	Body       string         `json:"body,omitempty"`
	BodyInCopy bool           `json:"body_in_copy,omitempty"`
	ReplyTo    string         `json:"reply_to,omitempty"`
	Quote      string         `json:"quote,omitempty"`
	Due        int64          `json:"due"` // unix seconds
	Timezone   string         `json:"timezone"`
	Persons    []string       `json:"persons"` // the approved audience
	PIDs       []string       `json:"pids"`
	AuthorPID  string         `json:"author_pid,omitempty"`
	Files      []ScheduleFile `json:"files,omitempty"`
	Ask        *ScheduleAsk   `json:"ask,omitempty"`
}

// ScheduleAsk names the one agent a scheduled question or task is for.
type ScheduleAsk struct {
	PID       string `json:"pid"`
	Kind      string `json:"kind"` // question or task
	Host      string `json:"host"`
	HostKey   string `json:"host_key"`
	AgentID   string `json:"agent_id,omitempty"`
	SendGroup string `json:"send_group,omitempty"`
}

func (a *ScheduleAsk) valid() bool {
	_, _, err := SplitAddress(a.Host)
	return err == nil && ValidID(a.PID) && (a.Kind == "question" || a.Kind == "task") && ValidFingerprint(a.HostKey) &&
		(a.AgentID == "" || ValidAgentID(a.AgentID)) && (a.SendGroup == "" || ValidID(a.SendGroup))
}

// ScheduleFile names one attached file by its plain content.
type ScheduleFile struct {
	SHA256 string `json:"sha256"`
	Size   int64  `json:"size"`
	Name   string `json:"name"`
}

// ParseScheduleView checks a view's shape. What it says still comes only from
// a current human device of the same person.
func ParseScheduleView(data []byte) (ScheduleView, error) {
	var v ScheduleView
	bad := errors.New("schedule: invalid view")
	if len(data) > MaxBody || decodeStrictJSON(data, &v) != nil || v.V != 1 && v.V != 2 || (v.V == 2) != (v.Ask != nil) || v.Ask != nil && (!v.Ask.valid() || v.ReplyTo != v.Quote) || v.Rev < 1 || v.Rev > MaxTopicTitleRevision || !ValidID(v.ID) || !ValidHash(v.Conv) ||
		v.Topic != "" && !ValidID(v.Topic) || v.ReplyTo != "" && !ValidID(v.ReplyTo) || v.Quote != "" && !ValidID(v.Quote) ||
		v.Due <= 0 || v.Due > MaxTopicTitleRevision || len(v.Timezone) > 64 || v.BodyInCopy && v.Body != "" || v.AuthorPID != "" && !ValidID(v.AuthorPID) {
		return v, bad
	}
	for _, id := range append(append([]string(nil), v.Persons...), v.PIDs...) {
		if !ValidID(id) {
			return v, bad
		}
	}
	for _, f := range v.Files {
		if !ValidHash(f.SHA256) || f.Size < 0 || f.Name == "" {
			return v, bad
		}
	}
	return v, nil
}

// ScheduleCopies stages copies for one revision (POST
// /v1/schedules/{id}/copies?rev=N); several requests may add to it. The first
// one (&first=1) drops what this device staged for that revision before, so a
// message sealed again starts clean. Nothing staged is ever sent before
// ScheduleCommit.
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
	Now    bool           `json:"now,omitempty"` // Send now: at once, though that device's clock is ahead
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
