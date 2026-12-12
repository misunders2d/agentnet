package client

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"time"

	"github.com/misunders2d/agentnet/internal/envelope"
	"github.com/misunders2d/agentnet/internal/protocol"
	"github.com/misunders2d/agentnet/internal/walltimer"
)

// "Remind me later" (S-R; docs/MESSENGER_ARCHITECTURE.md §16): a personal,
// reminder on one original, shared privately by current own-human devices.
// It only asks for attention: it never answers, accepts, declines or runs
// anything and never changes the message's own state. Only quiet own-human metadata is sent.
// Only a reply to that very message, stored here by any reply path (a reply
// typed by hand or a decline, the worker's answer, a DM reply naming it),
// ends it, in the same step that stores the reply; a later message that
// does not reply to it, an automatic report of a failure, timeout or
// cancellation, a receipt or reading it does not.
//
// The daemon arms one wall timer on the earliest reminder whose attention
// was not yet asked for, and looks again after every local change (its own
// or another process's, which kicks it); nothing polls. Attention is asked
// for once per revision (setting a new time is a new revision): the
// revision is recorded first, then one content-free notification is asked
// for. A reminder past due stays overdue, shown by Reminders, whether or not
// the notification was shown. While the daemon is stopped nothing comes
// due; a reminder that came due then is overdue at its next start.

// Reminder states.
const (
	ReminderPending   = "pending"   // waiting for its time, or overdue
	ReminderDone      = "done"      // the person marked it done
	ReminderCancelled = "cancelled" // the person cancelled it
	ReminderReplied   = "replied"   // a reply to the message was stored here
)

// Reminder is a reminder on one locally stored message.
type Reminder struct {
	Message string `json:"message"`        // the message's local id
	Conv    string `json:"conv,omitempty"` // its DM ("" : a direct message thread)
	From    string `json:"from"`           // its sender
	Due     int64  `json:"due"`            // unix seconds
	State   string `json:"state"`
	Overdue bool   `json:"overdue"` // pending and past its time
	Alerted bool   `json:"alerted"` // attention was asked for at its current time
	// Revision is the existing local rev/notified_rev generation, not sync authority.
	Revision int64 `json:"-"`
	// Updated is when this device last changed it (unix seconds): for an
	// ended reminder, when it ended here or its ending synced here.
	Updated int64 `json:"updated,omitempty"`
}

// ErrNoReminder means there is no pending reminder on that message.
var ErrNoReminder = errors.New("no pending reminder on that message")

// ErrReminderChanged rejects an action selected before a newer local or synced
// generation arrived. It never modifies that newer reminder.
var ErrReminderChanged = errors.New("that reminder changed; refresh and try again")

func reminderExpectation(expected []int64) (int64, error) {
	if len(expected) == 0 {
		return -1, nil
	}
	if len(expected) != 1 || expected[0] < 0 {
		return 0, errors.New("invalid reminder generation")
	}
	return expected[0], nil
}

// maxReminderAhead bounds how far ahead a reminder may be set.
const maxReminderAhead = 10 * 365 * 24 * time.Hour

// SetReminder sets the reminder on locally stored message id to due, or moves an
// existing one (a new revision: its attention is asked for again at the new
// time). due must be in the future, and the message not one its sender
// deleted.
// Optional expected is the selected local generation; zero requires no pending
// reminder. Omission preserves the CLI's explicit unconditional operation.
func (a *Agent) SetReminder(id string, due time.Time, expected ...int64) (Reminder, error) {
	revision, err := reminderExpectation(expected)
	if err != nil {
		return Reminder{}, err
	}
	now := time.Now()
	if !due.After(now) {
		return Reminder{}, errors.New("choose a time in the future")
	}
	if due.Sub(now) > maxReminderAhead {
		return Reminder{}, errors.New("choose a time within ten years")
	}
	if !protocol.ValidID(id) {
		return Reminder{}, fmt.Errorf("invalid message id %q", id)
	}
	var conv sql.NullString
	var ref, key string
	err = a.store.db.QueryRow(`SELECT conv, coalesce(nullif(lid, ''), id), coalesce(verified_by, claimed_fp, '') FROM inbox WHERE id = ?
		UNION ALL SELECT conv, coalesce(nullif(lid, ''), id), ? FROM outbox WHERE id = ? LIMIT 1`, id, a.Self().Fingerprint(), id).Scan(&conv, &ref, &key)
	if errors.Is(err, sql.ErrNoRows) {
		return Reminder{}, fmt.Errorf("no locally stored message %s", id)
	}
	if err != nil {
		return Reminder{}, err
	}
	if retracted, err := a.store.retracted(id); err != nil {
		return Reminder{}, err
	} else if retracted || retractedRef(a.store.db, conv.String, ref, key) {
		return Reminder{}, errors.New("its sender deleted this message: there is nothing to be reminded of")
	}
	var result sql.Result
	if revision > 0 {
		result, err = a.store.db.Exec(`UPDATE reminders SET due_at=?, rev=rev+1, updated_at=?, sync_dirty=1 WHERE message=? AND state=? AND rev=?`, due.Unix(), now.Unix(), id, ReminderPending, revision)
	} else {
		query := `INSERT INTO reminders(message, conv, due_at, state, rev, notified_rev, created_at, updated_at, sync_dirty)
		VALUES(?, ?, ?, ?, 1, 0, ?, ?, 1)
		ON CONFLICT(message) DO UPDATE SET due_at = excluded.due_at, state = excluded.state, rev = rev + 1, updated_at = excluded.updated_at, sync_dirty=1`
		if revision == 0 {
			query += ` WHERE reminders.state != 'pending'`
		}
		result, err = a.store.db.Exec(query, id, conv, due.Unix(), ReminderPending, now.Unix(), now.Unix())
	}
	if err == nil && revision >= 0 {
		if n, rowsErr := result.RowsAffected(); rowsErr != nil {
			err = rowsErr
		} else if n != 1 {
			return Reminder{}, ErrReminderChanged
		}
	}
	if err := a.store.done(err); err != nil {
		return Reminder{}, err
	}
	if err := a.reconcileReminders(); err != nil {
		return Reminder{}, err
	}
	a.topicTitlesChanged()
	notifyDaemon(a.home) // a daemon in another process looks again
	r, _, err := a.Reminder(id)
	return r, err
}

// DoneReminder marks the pending reminder on id done; CancelReminder
// cancels it. Neither touches the message.
func (a *Agent) DoneReminder(id string, expected ...int64) error {
	return a.endReminder(id, ReminderDone, expected...)
}

// CancelReminder cancels the pending reminder on id.
func (a *Agent) CancelReminder(id string, expected ...int64) error {
	return a.endReminder(id, ReminderCancelled, expected...)
}

func (a *Agent) endReminder(id, state string, expected ...int64) error {
	revision, err := reminderExpectation(expected)
	if err != nil {
		return err
	}
	id = a.reminderLocalID(id)
	res, err := a.store.db.Exec(`UPDATE reminders SET state = ?, updated_at = ?, sync_dirty=1 WHERE message = ? AND state = ? AND (? < 0 OR rev = ?)`,
		state, time.Now().Unix(), id, ReminderPending, revision, revision)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n != 1 {
		if revision >= 0 {
			return ErrReminderChanged
		}
		return ErrNoReminder
	}
	a.store.changed()
	notifyDaemon(a.home)
	return nil
}

// replyEndsReminder ends the pending reminder on the message a reply being
// stored in tx answers (replyTo; "" : not a reply). An automatic report
// that the work failed, timed out or was cancelled (status) is not an
// answer: the reminder stays.
func replyEndsReminder(tx *sql.Tx, conv, replyTo, status string) error {
	if replyTo == "" || status == envelope.StatusProgress || status == envelope.StatusFailed || status == envelope.StatusTimeout || status == envelope.StatusCancelled {
		return nil
	}
	// Conversation replies name a logical turn; reminders retain the local
	// physical copy. Keep aliases within that conversation.
	_, err := tx.Exec(`UPDATE reminders SET state = ?, updated_at = ?, sync_dirty=1
		WHERE state = ? AND coalesce(conv, '') = ?
		AND (message = ? OR message IN (SELECT id FROM inbox WHERE conv = ? AND lid = ? UNION ALL SELECT id FROM outbox WHERE conv = ? AND lid = ?))`,
		ReminderReplied, time.Now().Unix(), ReminderPending, conv, replyTo, conv, replyTo, conv, replyTo)
	return err
}

// retractionEndsReminder cancels any pending reminder targeting a message whose
// authorized deletion (ref) was stored here (MEL-927). It runs inside the
// retraction's own store write and syncs the cancellation via sync_dirty=1.
func retractionEndsReminder(q execer, ref ControlRef, self string) error {
	if ref.ID == "" || ref.Fingerprint == "" {
		return nil
	}
	now := time.Now().Unix()
	if ref.Conv == "" {
		_, err := q.Exec(`UPDATE reminders SET state = ?, updated_at = ?, sync_dirty = 1
			WHERE state = ? AND coalesce(conv, '') = ''
			AND ((fingerprint = ? AND lid = ?)
				OR (fingerprint = '' AND message IN (
					SELECT id FROM inbox WHERE id = ? AND conv IS NULL AND coalesce(verified_by, claimed_fp, '') = ?
					UNION ALL
					SELECT id FROM outbox WHERE id = ? AND conv IS NULL AND ? = ?
				)))`,
			ReminderCancelled, now, ReminderPending, ref.Fingerprint, ref.ID,
			ref.ID, ref.Fingerprint, ref.ID, ref.Fingerprint, self)
		return err
	}
	_, err := q.Exec(`UPDATE reminders SET state = ?, updated_at = ?, sync_dirty = 1
		WHERE state = ? AND coalesce(conv, '') = ?
		AND ((fingerprint = ? AND lid = ?)
			OR message IN (
				SELECT id FROM inbox WHERE conv = ? AND lid = ? AND coalesce(verified_by, claimed_fp, '') = ?
				UNION ALL
				SELECT id FROM outbox WHERE conv = ? AND lid = ? AND ? = ?
			))`,
		ReminderCancelled, now, ReminderPending, ref.Conv, ref.Fingerprint, ref.ID,
		ref.Conv, ref.ID, ref.Fingerprint, ref.Conv, ref.ID, ref.Fingerprint, self)
	return err
}

// cancelRetractedPendingReminders reconciles any still-pending local reminder
// whose target message is already retracted (e.g., after upgrade or when a
// stale pending mark arrived after deletion), marking it cancelled and dirty
// so the cleared state propagates across linked devices (MEL-927).
func cancelRetractedPendingReminders(tx *sql.Tx, selfFP string) (bool, error) {
	rows, err := tx.Query(`SELECT message, coalesce(conv, ''), fingerprint, lid FROM reminders WHERE state = ?`, ReminderPending)
	if err != nil {
		return false, err
	}
	type pendingRow struct{ msg, conv, fp, lid string }
	var pending []pendingRow
	for rows.Next() {
		var r pendingRow
		if err = rows.Scan(&r.msg, &r.conv, &r.fp, &r.lid); err != nil {
			break
		}
		pending = append(pending, r)
	}
	rowErr := rows.Err()
	rows.Close()
	if err != nil {
		return false, err
	}
	if rowErr != nil {
		return false, rowErr
	}
	if len(pending) == 0 {
		return false, nil
	}
	changed := false
	now := time.Now().Unix()
	for _, r := range pending {
		conv, fp, lid := r.conv, r.fp, r.lid
		if fp == "" || lid == "" {
			m, e := reminderRef(tx, r.msg, selfFP)
			if errors.Is(e, sql.ErrNoRows) {
				continue
			}
			if e != nil {
				return false, e
			}
			conv, fp, lid = m.Conv, m.Fingerprint, m.LID
		}
		retracted, e := retractedRefChecked(tx, conv, lid, fp)
		if e != nil {
			return false, e
		}
		if !retracted {
			continue
		}
		res, e := tx.Exec(`UPDATE reminders SET state = ?, updated_at = ?, sync_dirty = 1 WHERE message = ? AND state = ?`,
			ReminderCancelled, now, r.msg, ReminderPending)
		if e != nil {
			return false, e
		}
		if n, _ := res.RowsAffected(); n > 0 {
			changed = true
		}
	}
	return changed, nil
}

const reminderCols = `r.message, coalesce(r.conv, ''), coalesce(i.sender, CASE WHEN o.id IS NOT NULL THEN ? END, ''), r.due_at, r.state, r.notified_rev = r.rev, r.rev, r.updated_at`

func scanReminder(row interface{ Scan(...any) error }, now time.Time) (Reminder, error) {
	var r Reminder
	err := row.Scan(&r.Message, &r.Conv, &r.From, &r.Due, &r.State, &r.Alerted, &r.Revision, &r.Updated)
	r.Overdue = r.State == ReminderPending && r.Due <= now.Unix()
	return r, err
}

// Reminder returns the reminder on message id, if any.
func (a *Agent) Reminder(id string) (Reminder, bool, error) {
	if err := a.reconcileReminders(); err != nil {
		return Reminder{}, false, err
	}
	id = a.reminderLocalID(id)
	r, err := scanReminder(a.store.db.QueryRow(`SELECT `+reminderCols+` FROM reminders r LEFT JOIN inbox i ON i.id = r.message LEFT JOIN outbox o ON o.id = r.message
		WHERE r.message = ?`, a.Address, id), time.Now())
	if errors.Is(err, sql.ErrNoRows) {
		return r, false, nil
	}
	return r, err == nil, err
}

// Reminders lists the pending reminders (overdue ones included), soonest
// first; with all, the ended ones too.
func (a *Agent) Reminders(all bool) ([]Reminder, error) {
	if err := a.reconcileReminders(); err != nil {
		return nil, err
	}
	rows, err := a.store.db.Query(`SELECT `+reminderCols+` FROM reminders r LEFT JOIN inbox i ON i.id = r.message LEFT JOIN outbox o ON o.id = r.message
		WHERE ? OR r.state = ? ORDER BY r.due_at, r.message`, a.Address, all, ReminderPending)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	now := time.Now()
	out := []Reminder{}
	for rows.Next() {
		r, err := scanReminder(rows, now)
		if err != nil {
			return nil, err
		}
		out = append(out, r)
	}
	return out, rows.Err()
}

// Bounds of ReminderHistory.
const (
	reminderHistoryDefault = 50
	reminderHistoryMax     = 200
)

// ReminderHistory lists ended reminders (done or cancelled), most recently
// ended first, at most limit (<= 0: reminderHistoryDefault; capped at
// reminderHistoryMax). Pending reminders are Reminders(false).
func (a *Agent) ReminderHistory(limit int) ([]Reminder, error) {
	if limit <= 0 {
		limit = reminderHistoryDefault
	}
	limit = min(limit, reminderHistoryMax)
	if err := a.reconcileReminders(); err != nil {
		return nil, err
	}
	rows, err := a.store.db.Query(`SELECT `+reminderCols+` FROM reminders r LEFT JOIN inbox i ON i.id = r.message LEFT JOIN outbox o ON o.id = r.message
		WHERE r.state IN (?, ?) ORDER BY r.updated_at DESC, r.message ASC LIMIT ?`, a.Address, ReminderDone, ReminderCancelled, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	now := time.Now()
	out := []Reminder{}
	for rows.Next() {
		r, err := scanReminder(rows, now)
		if err != nil {
			return nil, err
		}
		out = append(out, r)
	}
	return out, rows.Err()
}

// HasAlertedDueReminders is the current meaning of a generic native reminder
// summary. Reuse the existing pending/due index and local notification ledger;
// an unrelated currently alerted overdue reminder intentionally retains it.
func (a *Agent) HasAlertedDueReminders() (bool, error) {
	if err := a.reconcileReminders(); err != nil {
		return false, err
	}
	var due bool
	err := a.store.db.QueryRow(alertedDueReminderSQL, time.Now().Unix()).Scan(&due)
	return due, err
}

const alertedDueReminderSQL = `SELECT EXISTS(SELECT 1 FROM reminders WHERE state='pending' AND due_at<=? AND notified_rev=rev)`

// remindLoop asks for attention when reminders come due, until ctx ends:
// one wall timer on the earliest reminder not yet alerted, re-armed after
// every local change.
func (a *Agent) remindLoop(ctx context.Context) {
	timer := walltimer.New()
	defer timer.Stop()
	var last time.Time
	for {
		if !pace(ctx, &last, nil) {
			return
		}
		_, changed := a.Changed() // before looking, so no change is missed
		next, err := a.remindDue(time.Now())
		if err != nil {
			a.Logf("reminders: %v", err)
			next = time.Now().Add(time.Minute) // a failure repeating does not spin
		}
		scheduled, scheduleErr := a.scheduledDue(ctx, time.Now())
		if scheduleErr != nil && ctx.Err() == nil {
			a.Logf("scheduled messages: deadline lookup failed")
		}
		if !scheduled.IsZero() && (next.IsZero() || scheduled.Before(next)) {
			next = scheduled
		}
		if err := timer.Arm(next); err != nil {
			a.Logf("reminders: timer: %v", err)
		}
		select {
		case <-ctx.Done():
			return
		case <-timer.C():
		case <-changed:
		}
	}
}

// remindDue records, for the reminders due at now whose attention was not
// asked for at their current time, that it now is; then asks for one
// content-free notification. It returns the next time a reminder comes due
// (zero: none).
func (a *Agent) remindDue(now time.Time) (time.Time, error) {
	tx, err := a.store.db.Begin()
	if err != nil {
		return time.Time{}, err
	}
	defer tx.Rollback()
	owner, err := a.ownTopicWriter(tx)
	if err != nil {
		return time.Time{}, err
	}
	selfFP := ""
	if a.id != nil {
		selfFP = a.Self().Fingerprint()
	}
	var reconciled bool
	if owner == "" {
		reconciled, err = cancelRetractedPendingReminders(tx, selfFP)
	} else {
		reconciled, err = captureReminders(tx, owner, selfFP)
	}
	if err != nil {
		return time.Time{}, err
	}
	rows, err := tx.Query(`SELECT message, coalesce(conv, ''), rev FROM reminders WHERE state = ? AND due_at <= ? AND notified_rev < rev
		ORDER BY due_at, message`, ReminderPending, now.Unix())
	if err != nil {
		return time.Time{}, err
	}
	type due struct {
		message, conv string
		revision      int64
	}
	var dues []due
	for rows.Next() {
		var d due
		if err := rows.Scan(&d.message, &d.conv, &d.revision); err != nil {
			rows.Close()
			return time.Time{}, err
		}
		dues = append(dues, d)
	}
	rows.Close()
	if len(dues) > 0 {
		if _, err := tx.Exec(`UPDATE reminders SET notified_rev = rev WHERE state = ? AND due_at <= ? AND notified_rev < rev`,
			ReminderPending, now.Unix()); err != nil {
			return time.Time{}, err
		}
	}
	var next sql.NullInt64
	if err := tx.QueryRow(`SELECT min(due_at) FROM reminders WHERE state = ? AND notified_rev < rev`, ReminderPending).Scan(&next); err != nil {
		return time.Time{}, err
	}
	if len(dues) > 0 || reconciled {
		if err := a.store.done(tx.Commit()); err != nil {
			return time.Time{}, err
		}
		if reconciled && owner != "" {
			a.topicTitlesChanged()
		}
	}
	if len(dues) > 0 {
		title, body := "Reminder", "A reminder is due"
		if len(dues) > 1 {
			title, body = "Reminders", "Reminders are due"
		}
		if a.hasNativeNotifier() {
			fragment := ""
			if len(dues) == 1 {
				if protocol.ValidHash(dues[0].conv) {
					fragment = "conv=" + dues[0].conv
				} else {
					fragment = a.nativeReviewFragment(dues[0].message)
				}
			}
			id := ""
			if len(dues) == 1 {
				id = dues[0].message
				if a.nativeNotifyContent != nil {
					fragment = a.nativeReviewFragment(id)
				}
			}
			var reminders []NativeReminder
			if len(dues) == 1 {
				d := dues[0]
				reminders = []NativeReminder{{Message: d.message, Revision: d.revision}}
			}
			a.nativeNotification(fragment, id, title, body, reminders...)
		} else {
			id, fragment := "", "review"
			if len(dues) == 1 {
				id = dues[0].message
				fragment = a.nativeReviewFragment(id)
			}
			display := a.nativeDisplay(fragment, id, title, body, true)
			argv, onClick := a.notificationClick(id, display.Fragment)
			if err := a.notify(display.Title, display.Body, argv, onClick); err != nil {
				a.Logf("reminder notification not shown (%v); see agentnet remind list", err)
			}
		}
	}
	if !next.Valid {
		return time.Time{}, nil
	}
	return time.Unix(next.Int64, 0), nil
}
