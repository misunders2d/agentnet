package ui

import (
	"errors"
	"time"

	"github.com/misunders2d/agentnet/internal/client"
)

// "Remind me later" on the daemon's page (S-R), through the client's
// reminder methods only. A reminder asks for attention and changes nothing
// about the message or the sender.

// reminders are the pending reminders, soonest first, with each message's
// first line.
func (l *Live) reminders() ([]ReminderView, error) {
	rs, err := l.a.Reminders(false)
	if err != nil {
		return nil, err
	}
	out := make([]ReminderView, 0, len(rs))
	for _, r := range rs {
		out = append(out, ReminderView{Message: r.Message, Conv: r.Conv, From: r.From, Title: l.firstLineOf(r), Due: time.Unix(r.Due, 0), Overdue: r.Overdue, Revision: r.Revision})
	}
	return out, nil
}

// ReminderHistoryView is one ended reminder (MEL-926): what it was on and
// how and when it ended on this device. It changes nothing and grants
// nothing; reminders stay private to the person.
type ReminderHistoryView struct {
	Message string    `json:"message"`
	Conv    string    `json:"conv,omitempty"` // its DM; "" for a device conversation
	From    string    `json:"from"`
	Title   string    `json:"title"` // the message's first line ("" if no longer held)
	Due     time.Time `json:"due"`
	State   string    `json:"state"` // done or cancelled
	Ended   time.Time `json:"ended"` // when it ended here, or its ending synced here
}

// reminderHistory is the ended reminders, most recently ended first, at
// most limit (the client's default and cap apply). Each conversation is
// read once however many of its reminders are listed.
func (l *Live) reminderHistory(limit int) ([]ReminderHistoryView, error) {
	rs, err := l.a.ReminderHistory(limit)
	if err != nil {
		return nil, err
	}
	convs := map[string][]client.ConvMessage{}
	out := make([]ReminderHistoryView, 0, len(rs))
	for _, r := range rs {
		out = append(out, ReminderHistoryView{Message: r.Message, Conv: r.Conv, From: r.From, Title: l.firstLineIn(r, convs),
			Due: time.Unix(r.Due, 0), State: r.State, Ended: time.Unix(r.Updated, 0)})
	}
	return out, nil
}

// firstLineOf finds the reminded message's first line ("" if it is not held).
func (l *Live) firstLineOf(r client.Reminder) string { return l.firstLineIn(r, nil) }

// firstLineIn is firstLineOf reading each conversation at most once into
// convs (nil: no cache).
func (l *Live) firstLineIn(r client.Reminder, convs map[string][]client.ConvMessage) string {
	if r.Conv != "" {
		msgs, ok := convs[r.Conv]
		if !ok {
			var err error
			if msgs, err = l.a.ConversationMessages(r.Conv); err != nil {
				msgs = nil
			}
			if convs != nil {
				convs[r.Conv] = msgs
			}
		}
		for _, m := range msgs {
			if m.ID == r.Message {
				return firstLine(client.MaskSpoilers(m.Body))
			}
		}
		return ""
	}
	if t, err := l.Thread(r.Message); err == nil {
		for _, m := range t.Messages {
			if m.ID == r.Message {
				return firstLine(client.MaskSpoilers(m.Body))
			}
		}
	}
	return ""
}

func (l *Live) reminderResult(err error) error {
	if err == nil {
		l.a.NoteChange()
		return nil
	}
	if errors.Is(err, client.ErrNoReminder) {
		return NotFound("that message has no pending reminder")
	}
	return Refuse(sentence(err))
}

// SetReminder implements Reminders.
func (l *Live) SetReminder(id string, due time.Time) error {
	_, err := l.a.SetReminder(id, due)
	return l.reminderResult(err)
}

// DoneReminder implements Reminders.
func (l *Live) DoneReminder(id string) error { return l.reminderResult(l.a.DoneReminder(id)) }

// CancelReminder implements Reminders.
func (l *Live) CancelReminder(id string) error { return l.reminderResult(l.a.CancelReminder(id)) }

func (l *Live) changeReminder(id string, due time.Time, action string, expected reminderGeneration) error {
	if expected.Revision < 0 || expected.Writer != "" {
		return Refuse("invalid reminder generation")
	}
	var err error
	switch action {
	case "":
		_, err = l.a.SetReminder(id, due, expected.Revision)
	case "done":
		err = l.a.DoneReminder(id, expected.Revision)
	case "cancel":
		err = l.a.CancelReminder(id, expected.Revision)
	default:
		return NotFound("no such reminder control")
	}
	return l.reminderResult(err)
}

// Read back the exact original after a successful action. A concurrent newer
// pending generation stays pending; an action's requested due time is no proof.
func (l *Live) reminderSnapshot(id string) (*ReminderView, error) {
	r, found, err := l.a.Reminder(id)
	if err != nil || !found || r.State != client.ReminderPending {
		return nil, err
	}
	return &ReminderView{Message: r.Message, Conv: r.Conv, From: r.From, Title: l.firstLineOf(r), Due: time.Unix(r.Due, 0), Overdue: r.Overdue, Revision: r.Revision}, nil
}
