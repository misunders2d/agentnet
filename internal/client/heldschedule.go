package client

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/misunders2d/agentnet/internal/envelope"
	"github.com/misunders2d/agentnet/internal/identity"
	"github.com/misunders2d/agentnet/internal/protocol"
	"github.com/misunders2d/agentnet/internal/secfile"
)

// Scheduled messages on every device of their person (protocol.ScheduleCommit).
// A schedule is saved here first and at once; this file then seals it as the
// ordinary sender would and gives the copies to the relay, which sends them at
// their time. Telegram's scheduled messages live on its server the same way:
// every client lists and changes one set there (messages.getScheduledHistory,
// messages.editMessage with a schedule date, messages.deleteScheduledMessages),
// and Send now is a request to the server too (messages.sendScheduledMessages).
//
// One sender: once a commit may have reached the relay (held_rev or tried set)
// no device sends the message itself, not even Send now, which only moves its
// time. A schedule that never reached a relay is sent from here as before.
//
// held_rev: the relay's revision this row shows. tried: the revision of a commit
// whose answer is not known yet. unsynced: this row differs from the relay's.
const heldScheduleSchema = `
ALTER TABLE scheduled_sends ADD COLUMN held_rev INTEGER NOT NULL DEFAULT 0;
ALTER TABLE scheduled_sends ADD COLUMN held_state TEXT NOT NULL DEFAULT '';
ALTER TABLE scheduled_sends ADD COLUMN held_author TEXT NOT NULL DEFAULT '';
ALTER TABLE scheduled_sends ADD COLUMN tried INTEGER NOT NULL DEFAULT 0;
ALTER TABLE scheduled_sends ADD COLUMN unsynced INTEGER NOT NULL DEFAULT 1;
CREATE TABLE held_seals(
 schedule TEXT NOT NULL, rev INTEGER NOT NULL, row_rev INTEGER NOT NULL, basis TEXT NOT NULL,
 request TEXT NOT NULL, local TEXT NOT NULL, skipped TEXT NOT NULL, readers TEXT NOT NULL, PRIMARY KEY(schedule,rev));
CREATE TABLE held_sends(
 schedule TEXT NOT NULL, rev INTEGER NOT NULL, ord INTEGER NOT NULL, relay INTEGER NOT NULL, copy TEXT NOT NULL,
 PRIMARY KEY(schedule,rev,ord));
CREATE TABLE held_spool(blob_id TEXT PRIMARY KEY, schedule TEXT NOT NULL, rev INTEGER NOT NULL);
CREATE TABLE held_receipts(id TEXT PRIMARY KEY);
`

// What a schedule's Sync says about where it is.
const (
	ScheduleOnDevice   = "device"     // only here: this device sends it, and must be on
	ScheduleOnRelay    = "server"     // the relay sends it, whatever is on
	ScheduleSaving     = "saving"     // a change is not on the relay yet: the earlier version still counts there
	ScheduleCancelling = "cancelling" // the cancel is not on the relay yet: it can still go out
)

// heldLocal is the condition of a row no relay may hold: only this device can send it.
const heldLocal = `held_rev=0 AND tried=0`

// heldOthersWait: the author's device seals a stale message again first.
var heldOthersWait = 30 * time.Second // tests shorten it

const (
	heldFileRetry  = 10 * time.Minute
	heldBatchBytes = 600 << 10 // one staging request, under protocol.MaxBody
	heldViewBody   = 64 << 10  // a longer text is read from the ordinary copy
)

var (
	errHeldAlone  = errors.New("this message has no copy the relay could send")
	errHeldLater  = errors.New("another device of this person seals this message first")
	errHeldUnread = errors.New("what this scheduled message says is not readable on this device")
	errHeldAuthor = errors.New("its author is not a current device of this person")
	errHeldChecks = errors.New("the server could not say what a recipient can read")
)

type heldWork struct {
	mu        sync.Mutex
	supported bool
	listed    bool // the relay's list arrived on this connection
	list      map[string]protocol.Schedule
	later     map[string]time.Time // nothing for this schedule before then
	wakeC     chan struct{}
}

func (h *heldWork) wakeCh() chan struct{} {
	h.mu.Lock()
	defer h.mu.Unlock()
	if h.wakeC == nil {
		h.wakeC = make(chan struct{}, 1)
	}
	return h.wakeC
}
func (h *heldWork) wake() {
	select {
	case h.wakeCh() <- struct{}{}:
	default:
	}
}
func (h *heldWork) connected(headers http.Header) bool {
	h.mu.Lock()
	defer h.mu.Unlock()
	h.supported, h.listed, h.list, h.later = headers.Get(protocol.SchedulesHeader) == "1", false, nil, map[string]time.Time{}
	return h.supported
}

// note keeps what the relay just answered, so a list sent before that answer
// does not ask about the schedule again.
func (h *heldWork) note(s protocol.Schedule) {
	h.mu.Lock()
	defer h.mu.Unlock()
	if h.list == nil {
		h.list = map[string]protocol.Schedule{}
	}
	if s.State == protocol.ScheduleHeld || s.State == protocol.ScheduleStale {
		h.list[s.ID] = s
	} else {
		delete(h.list, s.ID)
	}
}

// forget makes the next look ask about a schedule kept here: what the list says
// of it may be older than what the relay did since.
func (h *heldWork) forget(id string) {
	h.mu.Lock()
	defer h.mu.Unlock()
	delete(h.list, id)
}
func (h *heldWork) snapshot() (map[string]protocol.Schedule, bool) {
	h.mu.Lock()
	defer h.mu.Unlock()
	out := make(map[string]protocol.Schedule, len(h.list))
	for id, s := range h.list {
		out[id] = s
	}
	return out, h.supported && h.listed
}
func (h *heldWork) wait(id string, d time.Duration) time.Time {
	h.mu.Lock()
	defer h.mu.Unlock()
	at := time.Now().Add(d)
	h.later[id] = at
	return at
}

// waiting is when id may be looked at (zero: now).
func (h *heldWork) waiting(id string) (at time.Time, known bool) {
	h.mu.Lock()
	defer h.mu.Unlock()
	at, known = h.later[id]
	if known && !at.After(time.Now()) {
		return time.Time{}, true
	}
	return at, known
}
func (h *heldWork) settled(id string) {
	h.mu.Lock()
	defer h.mu.Unlock()
	delete(h.later, id)
}

func (a *Agent) onSchedules(raw []byte) {
	var s protocol.Schedules
	if err := json.Unmarshal(raw, &s); err != nil {
		a.Logf("scheduled messages: list ignored: %v", err)
		return
	}
	list := make(map[string]protocol.Schedule, len(s.Schedules))
	for _, h := range s.Schedules {
		if protocol.ValidID(h.ID) && h.Rev > 0 {
			list[h.ID] = h
		}
	}
	a.held.mu.Lock()
	a.held.list, a.held.listed = list, true
	a.held.mu.Unlock()
	a.held.wake()
}

// scheduleLoop keeps this device's schedules and the relay's the same, while
// connected: woken by the relay's list and by local changes, never by a clock
// except to retry what failed.
func (a *Agent) scheduleLoop(ctx context.Context) {
	wake := a.held.wakeCh()
	var last time.Time
	failed := time.Second
	for {
		if !pace(ctx, &last, nil) {
			return
		}
		_, changed := a.Changed() // before looking, so no change is missed
		next, err := a.syncSchedules(ctx)
		if ctx.Err() != nil {
			return
		}
		if err != nil {
			a.Logf("scheduled messages: %v", err)
			if at := time.Now().Add(failed); next.IsZero() || at.Before(next) {
				next = at
			}
			failed = min(2*failed, sendRetryMax)
		} else {
			failed = time.Second
		}
		var due <-chan time.Time
		var timer *time.Timer
		if !next.IsZero() {
			timer = time.NewTimer(max(0, time.Until(next)))
			due = timer.C
		}
		// A failure waits for its retry or the relay's word: local changes
		// alone (every arriving message) must not turn it into a stream of
		// requests.
		quiet := changed
		if err != nil {
			quiet = nil
		}
		select {
		case <-ctx.Done():
		case <-wake:
		case <-quiet:
		case <-due:
		}
		if timer != nil {
			timer.Stop()
		}
	}
}

func (a *Agent) heldRow(id string) (ScheduledSend, bool, error) {
	s, found, err := a.ScheduledSend(id)
	return s, found && !s.Immediate, err
}

// syncSchedules looks at every schedule that differs from the relay's and
// returns when to look again without news (zero: never). One that fails holds
// back no other.
func (a *Agent) syncSchedules(ctx context.Context) (next time.Time, failed error) {
	list, ready := a.held.snapshot()
	if !ready || a.hub.gate.holding() {
		return next, nil
	}
	if me, ok, err := a.store.selfPerson(a.Address); err != nil || !ok || !me.roster.Human(a.Self().Fingerprint()) {
		return next, err // only a person's own human device has schedules
	}
	if err := a.heldReceipts(ctx); err != nil {
		failed = err
	}
	if err := errors.Join(a.resealMoved(), a.dropEndedSeals()); err != nil {
		failed = errors.Join(failed, err)
	}
	rows, err := a.store.db.Query(`SELECT id,rev,state,due_at,held_rev,held_state,held_author,tried,unsynced,files FROM scheduled_sends
		WHERE immediate=0 AND (state IN ('pending','needs_review') OR unsynced=1 AND NOT (` + heldLocal + `)) ORDER BY due_at,id`)
	if err != nil {
		return next, err
	}
	var ids []string
	known, changedHere := map[string]bool{}, map[string]bool{}
	for rows.Next() {
		var id, state, heldState, author, files string
		var rev, due, held, tried int64
		var unsynced bool
		if err = rows.Scan(&id, &rev, &state, &due, &held, &heldState, &author, &tried, &unsynced, &files); err != nil {
			break
		}
		known[id], changedHere[id] = true, unsynced
		remote, open := list[id]
		switch {
		case held == 0 && tried == 0 && !open:
			// Not on the relay: given to it, unless its time is here already,
			// when this device sends it itself (scheduledDue).
			// One withdrawn there stays with this device (withdrawAsk).
			if state != ScheduledPending || !unsynced || due <= time.Now().UnixNano() || heldState == protocol.ScheduleCancelled {
				continue
			}
		case state == ScheduledNeedsReview && open && remote.Rev == held && remote.State == heldState && tried == 0:
			continue // the person decides
		case !unsynced && tried == 0 && open && remote.Rev == held && remote.State == heldState && heldState == protocol.ScheduleHeld && !a.heldFilesMissing(files):
			continue
		}
		ids = append(ids, id)
	}
	if err == nil {
		err = rows.Err()
	}
	rows.Close()
	if err != nil {
		return next, err
	}
	for id := range list {
		if known[id] {
			continue
		}
		if row, found, e := a.heldRow(id); e != nil {
			failed = errors.Join(failed, e)
		} else if found && row.heldRev >= list[id].Rev { // closed here already; the list is older
			continue
		}
		ids = append(ids, id)
	}
	soon := func(at time.Time) {
		if next.IsZero() || at.Before(next) {
			next = at
		}
	}
	for _, id := range ids {
		if ctx.Err() != nil {
			return next, ctx.Err()
		}
		if at, _ := a.held.waiting(id); !at.IsZero() && !changedHere[id] {
			soon(at)
			continue
		}
		err := a.reconcileSchedule(ctx, id)
		if errors.Is(err, errHeldLater) {
			soon(a.held.wait(id, heldOthersWait))
		} else if errors.Is(err, errHeldUnread) {
			soon(a.held.wait(id, heldFileRetry))
		} else if err != nil {
			failed = errors.Join(failed, fmt.Errorf("%s: %w", id, err))
		}
	}
	return next, failed
}

func schedulePath(id string) string { return "/v1/schedules/" + url.PathEscape(id) }

func hubCode(err error, status int, code string) bool {
	var he *HubError
	return errors.As(err, &he) && he.Status == status && (code == "" || he.Code == code)
}

// reconcileSchedule brings one schedule and the relay's set of it together.
// What the relay answers decides; a local change is then made on top of it.
func (a *Agent) reconcileSchedule(ctx context.Context, id string) error {
	for range 4 { // each lost race looks again at what won
		row, found, err := a.heldRow(id)
		if err != nil {
			return err
		}
		if found && (row.State == ScheduledSent || row.State == ScheduledDispatching) {
			return nil
		}
		var remote protocol.ScheduleDetail
		exists := true
		list, _ := a.held.snapshot()
		if _, listed := list[id]; found && row.heldRev == 0 && row.tried == 0 && !listed {
			exists = false // never given to the relay
		} else if err = a.hub.do(ctx, "GET", schedulePath(id), nil, &remote); hubCode(err, http.StatusNotFound, "") {
			exists = false
		} else if err != nil {
			if found && (row.heldRev > 0 || row.tried > 0) {
				a.held.forget(id)
			}
			return err
		} else {
			a.held.note(remote.Schedule)
		}
		again, err := a.reconcileOnce(ctx, row, found, remote, exists)
		if err != nil || !again {
			return err
		}
	}
	a.held.forget(id)
	return errors.New("it keeps changing; looking again")
}

func (a *Agent) reconcileOnce(ctx context.Context, row ScheduledSend, found bool, remote protocol.ScheduleDetail, exists bool) (again bool, err error) {
	if !exists {
		if !found {
			return false, nil
		}
		if row.heldRev > 0 {
			// The relay forgot a message it held (a restored backup): whether it
			// went out is not known, so only the person decides.
			return false, a.heldForgotten(row)
		}
		if row.tried > 0 { // that commit never arrived
			if _, err = a.store.db.Exec(`UPDATE scheduled_sends SET tried=0 WHERE id=? AND tried=? AND held_rev=0`, row.ID, row.tried); err != nil {
				return false, err
			}
			a.store.changed() // its time may be here: then this device sends it (scheduledDue)
			return true, nil
		}
		if row.State != ScheduledPending || !row.Due.After(time.Now()) {
			return false, nil
		}
		return a.giveSchedule(ctx, row, 0)
	}
	if remote.State == protocol.ScheduleSent || remote.State == protocol.ScheduleCancelled {
		if !found {
			return false, nil
		}
		return false, a.closeSchedule(ctx, row, remote.Schedule)
	}
	mine := remote.Author == a.Address
	if found && row.tried == remote.Rev && mine {
		return true, a.confirmSchedule(row, remote.Schedule) // the answer to that commit was lost
	}
	if found && (row.tried > remote.Rev || row.heldRev > remote.Rev || mine && row.heldRev < remote.Rev) {
		// That commit never arrived, or one side was restored from a backup:
		// what this device shows is given again on top of what the relay has.
		_, err = a.store.db.Exec(`UPDATE scheduled_sends SET held_rev=?,held_state=?,held_author=?,tried=0,unsynced=1 WHERE id=?`, remote.Rev, remote.State, remote.Author, row.ID)
		return true, err
	}
	if found && row.State == ScheduledCancelled {
		if !row.unsynced {
			return false, nil
		}
		return a.withdrawSchedule(ctx, row, remote.Schedule)
	}
	if !found || row.heldRev < remote.Rev {
		return true, a.adoptSchedule(row, found, remote)
	}
	if row.heldState != remote.State {
		if _, err = a.store.db.Exec(`UPDATE scheduled_sends SET held_state=?,held_author=? WHERE id=? AND held_rev=?`, remote.State, remote.Author, row.ID, remote.Rev); err != nil {
			return false, err
		}
		row.heldState = remote.State
		a.store.changed()
	}
	if err = a.fetchHeldFiles(ctx, row, remote); err != nil {
		if retryable(err) {
			return false, err
		}
		a.Logf("scheduled message %s: files not kept here: %v", row.ID, err)
		a.held.wait(row.ID, heldFileRetry)
	}
	if row.State != ScheduledPending || !row.unsynced && remote.State == protocol.ScheduleHeld {
		return false, nil
	}
	if !row.unsynced && !mine && remote.Why != protocol.ScheduleStaleAuthor {
		if _, waited := a.held.waiting(row.ID); !waited {
			return false, errHeldLater
		}
	}
	return a.giveSchedule(ctx, row, remote.Rev)
}

// giveSchedule seals row and makes it the relay's revision after base.
func (a *Agent) giveSchedule(ctx context.Context, row ScheduledSend, base int64) (again bool, err error) {
	seal, ok, err := a.keptSeal(row, base+1)
	if err != nil {
		return false, err
	}
	if !ok {
		if err = a.sealSchedule(ctx, row, base+1); err != nil {
			return a.sealFailed(ctx, row, err)
		}
		if seal, ok, err = a.keptSeal(row, base+1); err != nil || !ok {
			return true, err // it changed meanwhile
		}
	}
	committing := false
	if err = a.uploadSeal(ctx, seal); err == nil {
		err = a.stageSeal(ctx, row, seal)
	}
	if err == nil {
		// From here the relay may send it, so this device no longer does: the
		// same row condition as its own dispatch, so exactly one of them wins.
		var result sql.Result
		result, err = a.store.db.Exec(`UPDATE scheduled_sends SET tried=? WHERE id=? AND rev=? AND held_rev=? AND tried=0 AND state='pending'`, base+1, row.ID, row.Rev, base)
		if err != nil {
			return false, err
		}
		if n, _ := result.RowsAffected(); n != 1 {
			return true, nil
		}
		committing = true
		var done protocol.Schedule
		if err = a.hub.do(ctx, "PUT", schedulePath(row.ID), seal.request, &done); err == nil {
			a.held.note(done)
			row.tried = base + 1
			return true, a.confirmSchedule(row, done)
		}
	}
	var he *HubError
	limited := errors.As(err, &he) && he.Status == http.StatusTooManyRequests
	if he == nil && committing || retryable(err) && !limited {
		return false, err // not known whether it arrived: tried stays, and the relay says
	}
	// Refused, or its encrypted file is gone from here: nothing of it counts.
	if _, e := a.store.db.Exec(`UPDATE scheduled_sends SET tried=0 WHERE id=? AND tried=?`, row.ID, base+1); e != nil {
		return false, e
	}
	a.store.changed()
	if limited {
		return false, err // too many wait there: until one goes, this device sends it itself
	}
	if e := a.dropSeals(row.ID, base+1, base+1); e != nil {
		return false, e
	}
	if hubCode(err, http.StatusConflict, protocol.CodeScheduleChanged) {
		return true, nil
	}
	if hubCode(err, http.StatusRequestEntityTooLarge, "") {
		return a.sealFailed(ctx, row, err) // the relay's limits: the person decides
	}
	a.kickNow() // a newer group record or roster is fetched by the ordinary sync
	return false, err
}

func (a *Agent) uploadSeal(ctx context.Context, seal heldSeal) error {
	for _, c := range seal.copies {
		if !c.relay {
			continue
		}
		for _, b := range c.env.Blobs {
			if err := a.upload(ctx, a.hub, "/v1/blobs", c.env.To, b); err != nil {
				return fmt.Errorf("attachment upload: %w", err)
			}
		}
	}
	return nil
}

// sealFailed keeps the ordinary sender's words for a schedule that cannot be
// sealed: waiting for the network or chat records changes nothing the person
// sees; anything else is theirs to review.
func (a *Agent) sealFailed(ctx context.Context, row ScheduledSend, cause error) (bool, error) {
	if errors.Is(cause, errHeldAlone) && row.heldRev == 0 {
		_, err := a.store.db.Exec(`UPDATE scheduled_sends SET unsynced=0 WHERE id=? AND rev=? AND `+heldLocal, row.ID, row.Rev)
		return false, err
	}
	if errors.Is(cause, ErrScheduledStale) {
		return true, nil
	}
	if errors.Is(cause, ErrSendAlreadyKept) {
		_, err := a.store.db.Exec(`UPDATE scheduled_sends SET state='sent',detail='',diagnostic='',updated_at=? WHERE id=?`, time.Now().UnixNano(), row.ID)
		a.store.changed()
		return false, err
	}
	latest, _, err := a.scheduledAudience(a.store.db, row.Conv, row.Topic)
	grown := errors.Is(cause, ErrScheduledAudience) || err == nil && !scheduledWithin(latest, row.Audience)
	var refused *askRefused
	asked := !grown && errors.As(cause, &refused)
	if !grown && (scheduledWait(cause) || asked && refused.wait) {
		return false, cause
	}
	if asked && row.heldRev > 0 {
		if again, err := a.withdrawAsk(ctx, &row); again || err != nil {
			return again, err
		}
	}
	detail := row.refusal("The message could not be prepared safely. Review the schedule.", cause)
	if errors.Is(cause, errHeldAlone) {
		detail = "A recipient's app needs an update first. Review the schedule."
	}
	if grown {
		detail = "The chat audience changed. Review the schedule."
	}
	if asked {
		detail = refused.words + " This message was not sent."
	}
	if row.heldRev > 0 && row.heldState == protocol.ScheduleHeld {
		detail += " The version saved earlier still goes out at its time."
	}
	_, diagnostic := queuedSendWords(ScheduledNeedsReview, detail, cause)
	_, err = a.store.db.Exec(`UPDATE scheduled_sends SET state='needs_review',detail=?,diagnostic=?,updated_at=? WHERE id=? AND rev=? AND state='pending'`, detail, diagnostic, time.Now().UnixNano(), row.ID, row.Rev)
	a.store.changed()
	return false, err
}

// withdrawAsk takes a message for an agent that left the chat, or changed, off
// the relay: the version there would still go to that agent's device. From
// then on only this device could send it.
func (a *Agent) withdrawAsk(ctx context.Context, row *ScheduledSend) (again bool, err error) {
	var done protocol.Schedule
	err = a.hub.do(ctx, "DELETE", schedulePath(row.ID)+"?rev="+strconv.FormatInt(row.heldRev, 10), nil, &done)
	if hubCode(err, http.StatusConflict, protocol.CodeScheduleChanged) {
		return true, nil // sent, or changed elsewhere: that decides
	}
	if err != nil {
		return false, err
	}
	a.held.note(done)
	if _, err = a.store.db.Exec(`UPDATE scheduled_sends SET held_rev=0,held_state=?,held_author='',tried=0 WHERE id=? AND held_rev=?`, done.State, row.ID, row.heldRev); err != nil {
		return false, err
	}
	err = a.dropSeals(row.ID, 0, row.heldRev)
	row.heldRev, row.heldState, row.heldAuthor = 0, done.State, ""
	return false, err
}

func (a *Agent) heldForgotten(row ScheduledSend) error {
	if row.State == ScheduledCancelled {
		_, err := a.store.db.Exec(`UPDATE scheduled_sends SET unsynced=0 WHERE id=?`, row.ID)
		return errors.Join(err, a.dropSeals(row.ID, 0, row.heldRev+1))
	}
	_, err := a.store.db.Exec(`UPDATE scheduled_sends SET state='needs_review',held_rev=0,held_state='',held_author='',tried=0,detail='The server no longer has this message, and it is not known whether it was sent. Check the chat.',updated_at=? WHERE id=? AND state='pending'`, time.Now().UnixNano(), row.ID)
	a.store.changed()
	return err
}

func (a *Agent) withdrawSchedule(ctx context.Context, row ScheduledSend, remote protocol.Schedule) (bool, error) {
	var done protocol.Schedule
	err := a.hub.do(ctx, "DELETE", schedulePath(row.ID)+"?rev="+strconv.FormatInt(remote.Rev, 10), nil, &done)
	if hubCode(err, http.StatusConflict, protocol.CodeScheduleChanged) {
		return true, nil // sent, or changed elsewhere: cancelled again on top of that
	}
	if err != nil {
		return false, err
	}
	a.held.note(done)
	return false, a.closeSchedule(ctx, row, done)
}

// confirmSchedule records that the relay holds what this device sealed.
func (a *Agent) confirmSchedule(row ScheduledSend, remote protocol.Schedule) error {
	tx, err := a.store.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	// A change made here since it was sealed stays to be given next.
	if _, err = tx.Exec(`UPDATE scheduled_sends SET held_rev=?,held_state=?,held_author=?,tried=0,detail=CASE WHEN state='pending' THEN '' ELSE detail END,
		unsynced=CASE WHEN rev=(SELECT row_rev FROM held_seals WHERE schedule=scheduled_sends.id AND rev=?) THEN 0 ELSE 1 END WHERE id=? AND tried=?`,
		remote.Rev, remote.State, remote.Author, remote.Rev, row.ID, remote.Rev); err != nil {
		return err
	}
	if err = a.store.done(tx.Commit()); err != nil {
		return err
	}
	a.held.settled(row.ID)
	return errors.Join(a.dropSeals(row.ID, 0, remote.Rev-1), a.releaseHeldSpool(row.ID, remote.Rev))
}

// heldBasis is what a sealed message was sealed against: its audience, every
// person's current devices and the group's record, and the agent it asks. When
// it moves, the message is sealed again.
func (a *Agent) heldBasis(q dbq, conv, topic string, ask *ScheduledAsk) (string, error) {
	audience, m, err := a.scheduledAudience(q, conv, topic)
	if err != nil {
		return "", err
	}
	parts := struct {
		Audience ScheduledAudience `json:"audience"`
		Rosters  []string          `json:"rosters"`
		Group    string            `json:"group,omitempty"`
		Asked    string            `json:"asked,omitempty"`
	}{Audience: audience, Rosters: []string{}}
	for _, p := range m.persons {
		parts.Rosters = append(parts.Rosters, p.info.Person+" "+p.info.Roster)
	}
	slices.Sort(parts.Rosters)
	if m.group != nil {
		parts.Group = m.group.State.Hash()
	}
	if ask != nil {
		p, err := participationIn(q, conv, ask.PID, m, a.Address)
		if err != nil {
			return "", err
		}
		parts.Asked = fmt.Sprintf("%s %d %s %s %s", p.State, p.Held, p.Host.Address, p.Host.Fingerprint, p.AgentID)
	}
	if me, ok, err := selfPersonIn(q, a.Address); err != nil {
		return "", err
	} else if ok {
		parts.Rosters = append(parts.Rosters, "self "+me.info.Roster)
	}
	raw, err := json.Marshal(parts)
	return string(raw), err
}

// resealMoved marks what this device sealed for an audience or devices that
// changed since, and what only it could send but another own device can see now.
func (a *Agent) resealMoved() error {
	rows, err := a.store.db.Query(`SELECT s.id,s.conv,s.topic,s.held_rev,coalesce(h.basis,''),s.audience FROM scheduled_sends s LEFT JOIN held_seals h ON h.schedule=s.id AND h.rev=s.held_rev
		WHERE s.immediate=0 AND s.state='pending' AND s.unsynced=0 AND s.tried=0 AND (s.held_rev=0 OR s.held_author=?)`, a.Address)
	if err != nil {
		return err
	}
	type sealed struct {
		id, conv, topic, basis string
		rev                    int64
		ask                    *ScheduledAsk
	}
	var all []sealed
	for rows.Next() {
		var s sealed
		var audience string
		var stored scheduledAudienceRecord
		if err = rows.Scan(&s.id, &s.conv, &s.topic, &s.rev, &s.basis, &audience); err == nil {
			err = json.Unmarshal([]byte(audience), &stored)
		}
		if err != nil {
			break
		}
		s.ask = stored.Ask
		all = append(all, s)
	}
	if err == nil {
		err = rows.Err()
	}
	rows.Close()
	if err != nil || len(all) == 0 {
		return err
	}
	me, _, err := a.store.selfPerson(a.Address)
	if err != nil {
		return err
	}
	bases := map[[3]string]string{}
	for _, s := range all {
		scope := [3]string{s.conv, s.topic}
		if s.ask != nil {
			scope[2] = s.ask.PID
		}
		now, seen := bases[scope]
		if s.rev > 0 && !seen {
			if now, err = a.heldBasis(a.store.db, s.conv, s.topic, s.ask); err != nil {
				now, err = "", nil // an unreadable chat is met when the relay or the person asks
			}
			bases[scope] = now
		}
		if s.rev == 0 {
			if len(me.roster.Devices) < 2 {
				continue
			}
		} else if now == "" || now == s.basis {
			continue
		}
		if _, err = a.store.db.Exec(`UPDATE scheduled_sends SET unsynced=1 WHERE id=? AND held_rev=? AND tried=0`, s.id, s.rev); err != nil {
			return err
		}
	}
	return nil
}

type heldHoldKey struct{}

// heldHold makes the ordinary sender seal a schedule for the relay: every copy
// says it was written at due, and storing them keeps them here instead of in
// the outbox (storeHeld).
type heldHold struct {
	row   ScheduledSend
	rev   int64
	due   int64
	now   bool // Send now, or its time passed before it reached the relay
	check func(outCopy, copyNeeds) (bool, string, error)
}

func holding(ctx context.Context) *heldHold {
	h, _ := ctx.Value(heldHoldKey{}).(*heldHold)
	return h
}

// sendTS is the second a copy says it was written: now, or a scheduled
// message's own time.
func sendTS(ctx context.Context) int64 {
	if h := holding(ctx); h != nil {
		return h.due
	}
	return time.Now().Unix()
}

type heldCopy struct {
	outCopy
	relay bool
	view  bool
}

// heldCopyRecord is an outCopy as kept in held_sends.
type heldCopyRecord struct {
	Env            envelope.Envelope `json:"env"`
	In             envelope.Inner    `json:"in"`
	State          string            `json:"state"`
	Why            string            `json:"why,omitempty"`
	Required       string            `json:"required,omitempty"`
	RecipientFP    string            `json:"recipient_fp"`
	GroupAdmission string            `json:"group_admission,omitempty"`
	View           bool              `json:"view,omitempty"`
}

func (c heldCopy) record() heldCopyRecord {
	return heldCopyRecord{Env: c.env, In: c.in, State: c.state, Why: c.why, Required: c.required, RecipientFP: c.recipientFP, GroupAdmission: c.groupAdmission, View: c.view}
}
func (r heldCopyRecord) copy(relay bool) heldCopy {
	return heldCopy{relay: relay, view: r.View, outCopy: outCopy{env: r.Env, in: r.In, state: r.State, why: r.Why, required: r.Required, recipientFP: r.RecipientFP, groupAdmission: r.GroupAdmission}}
}

// sealSchedule seals row for the relay's revision rev, through the ordinary
// sender and all of its checks.
func (a *Agent) sealSchedule(ctx context.Context, row ScheduledSend, rev int64) error {
	if err := a.dropSeals(row.ID, rev, rev); err != nil {
		return err
	}
	current, _, err := a.scheduledAudience(a.store.db, row.Conv, row.Topic)
	if err != nil {
		return err
	}
	if !scheduledWithin(current, row.Audience) {
		return ErrScheduledAudience
	}
	files, cleanup, err := a.openScheduledFiles(row)
	defer cleanup()
	if err != nil {
		return err
	}
	now := time.Now()
	hold := &heldHold{row: row, rev: rev, due: now.Unix(), now: !row.Due.After(now)}
	if !hold.now {
		hold.due = row.Due.Add(time.Second - 1).Unix() // whole seconds there, and never early
	}
	profiles := map[string]error{}
	hold.check = func(c outCopy, n copyNeeds) (bool, string, error) {
		key, err := a.sendKey(ctx, c.env.To)
		if err != nil {
			return false, "", err
		}
		cache := n.cacheKey(c.env.To)
		err, known := profiles[cache]
		if !known {
			err = a.readerCheck(ctx, c.env.To, key, n)
			profiles[cache] = err
		}
		var wait *copyWait
		switch {
		case err == nil:
			return true, "", nil
		case errors.As(err, &wait):
			return false, wait.why, nil
		case errors.Is(err, errAgentIdentityUnsupported):
			return false, WaitPeerUpdate + err.Error(), nil
		}
		return false, "", err
	}
	ctx = context.WithValue(context.WithValue(WithQueuedSend(ctx, row.ID), scheduledDispatchKey{}, row.ID), heldHoldKey{}, hold)
	ctx, msg, err := a.scheduledMessage(ctx, row, files)
	if err != nil {
		return err
	}
	msg.beforeStore = a.scheduledGuard(row)
	_, err = a.SendConv(ctx, row.Conv, msg)
	return err
}

// storeHeld is storeConvOutbox for a schedule given to the relay. The copies
// go through the outbox's own checks in a savepoint that is then undone, and
// are kept for the revision they were sealed for, in one transaction: their
// files are never without an owner (Cleanup).
func (a *Agent) storeHeld(h *heldHold, copies []outCopy, local envelope.Inner, claim func(*sql.Tx, string) error, before beforeConvStore) error {
	// The reader checks ask the network, so the needs of each copy are read in
	// a first dry run, outside the transaction that keeps them.
	needs := make([]copyNeeds, len(copies))
	var skipped []ConvCopy
	var readers heldReaders
	dry := func(tx *sql.Tx) error {
		if err := addConvOutboxTx(tx, copies, local, claim, "", before, nil); err != nil {
			return err
		}
		for i, c := range copies {
			var err error
			if needs[i], err = copyNeedsOf(tx, c.env.ID, c.env.V); err != nil {
				return err
			}
		}
		rows, err := tx.Query(`SELECT id,recipient,person,detail FROM skipped_copies WHERE conv=? AND lid=? ORDER BY rowid`, h.row.Conv, h.row.ID)
		if err != nil {
			return err
		}
		defer rows.Close()
		skipped = []ConvCopy{}
		for rows.Next() {
			var c ConvCopy
			if err = rows.Scan(&c.ID, &c.To, &c.Person, &c.Detail); err != nil {
				return err
			}
			skipped = append(skipped, c)
		}
		if err = rows.Err(); err != nil {
			return err
		}
		rows.Close()
		readers, err = heldReadersIn(tx, h.row.Conv, h.row.ID, a.Self().Fingerprint())
		return err
	}
	tx, err := a.store.db.Begin()
	if err != nil {
		return err
	}
	err = dry(tx)
	tx.Rollback()
	if err != nil {
		return err
	}
	kept := make([]heldCopy, 0, len(copies))
	for i, c := range copies {
		k := heldCopy{outCopy: c}
		if c.state == stateQueued {
			ok, why, err := h.check(c, needs[i])
			if err != nil {
				return err
			}
			if k.relay = ok; !ok {
				k.state, k.why = stateConvWaiting, why
			}
		} else if c.state == stateConvWaiting && strings.HasPrefix(c.why, WaitServerUnavailable) {
			return fmt.Errorf("%w: %s", errHeldChecks, c.why)
		}
		if ask := h.row.Ask; ask != nil && !k.relay && c.env.To == ask.HostAddress && ask.HostAddress != a.Address {
			return errHeldAlone // everyone would see the request but the agent it is for
		}
		kept = append(kept, k)
	}
	// Only the relay's own copies count: when nobody else can be sent one yet,
	// this device sends the message, once its reader can take it.
	me, _, err := a.store.selfPerson(a.Address)
	if err != nil {
		return err
	}
	others, reached, relayed := false, false, false
	for _, c := range kept {
		_, own := me.device(c.env.To)
		others, reached, relayed = others || !own, reached || !own && c.relay, relayed || c.relay
	}
	if !relayed || others && !reached {
		return errHeldAlone
	}
	views, err := a.scheduleViews(h, kept)
	if err != nil {
		return err
	}
	kept = append(kept, views...)
	if tx, err = a.store.db.Begin(); err != nil {
		return err
	}
	defer tx.Rollback()
	if _, err = tx.Exec(`SAVEPOINT held_seal`); err != nil {
		return err
	}
	if err = dry(tx); err != nil {
		return err
	}
	request := protocol.ScheduleCommit{V: 1, Base: h.rev - 1, Due: h.due, Now: h.now}
	if m, e := membersIn(tx, h.row.Conv); e != nil {
		return e
	} else if m.group != nil {
		request.Group = &protocol.ScheduleGroup{Conv: h.row.Conv, Bootstrap: m.group.Root.Creator.Fingerprint, Hash: m.group.State.Hash()}
	}
	basis, err := a.heldBasis(tx, h.row.Conv, h.row.Topic, h.row.Ask)
	if err != nil {
		return err
	}
	if _, err = tx.Exec(`ROLLBACK TO held_seal`); err != nil {
		return err
	}
	if _, err = tx.Exec(`RELEASE held_seal`); err != nil {
		return err
	}
	for i, c := range kept {
		if c.relay {
			request.Copies++
		}
		raw, e := json.Marshal(c.record())
		if e != nil {
			return e
		}
		if _, err = tx.Exec(`INSERT INTO held_sends(schedule,rev,ord,relay,copy) VALUES(?,?,?,?,?)`, h.row.ID, h.rev, i, c.relay, string(raw)); err != nil {
			return err
		}
		if localOnlyCopy(c.outCopy) {
			continue // its files were never spooled for anyone (dropLocalSpool)
		}
		for _, b := range c.env.Blobs {
			if _, err = tx.Exec(`INSERT INTO held_spool(blob_id,schedule,rev) VALUES(?,?,?)`, b.ID, h.row.ID, h.rev); err != nil {
				return err
			}
		}
	}
	rawRequest, _ := json.Marshal(request)
	rawLocal, _ := json.Marshal(local)
	rawSkipped, _ := json.Marshal(skipped)
	rawReaders, _ := json.Marshal(readers)
	if _, err = tx.Exec(`INSERT INTO held_seals(schedule,rev,row_rev,basis,request,local,skipped,readers) VALUES(?,?,?,?,?,?,?,?)`, h.row.ID, h.rev, h.row.Rev, basis, string(rawRequest), string(rawLocal), string(rawSkipped), string(rawReaders)); err != nil {
		return err
	}
	return a.store.done(tx.Commit())
}

// heldReaders is who could read the message when it was sealed, as
// recordRoomContext keeps it: whoever joins before this device hears that it
// was sent is not among them.
type heldReaders struct {
	Persons [][2]string `json:"persons,omitempty"` // person, admission
	Agents  []string    `json:"agents,omitempty"`  // participations hosted here
}

func heldReadersIn(tx *sql.Tx, conv, lid, fp string) (r heldReaders, err error) {
	rows, err := tx.Query(`SELECT person,admission FROM room_turn_readers WHERE conv=? AND lid=? AND fingerprint=? UNION ALL SELECT pid,'' FROM room_context WHERE conv=? AND lid=? AND fingerprint=?`, conv, lid, fp, conv, lid, fp)
	if err != nil {
		return r, err
	}
	defer rows.Close()
	for rows.Next() {
		var id, admission string
		if err = rows.Scan(&id, &admission); err != nil {
			return r, err
		}
		if admission == "" {
			r.Agents = append(r.Agents, id)
		} else {
			r.Persons = append(r.Persons, [2]string{id, admission})
		}
	}
	return r, rows.Err()
}

func (r heldReaders) store(tx *sql.Tx, conv, lid, fp string) error {
	for _, table := range []string{"room_turn_readers", "room_context"} {
		if _, err := tx.Exec(`DELETE FROM `+table+` WHERE conv=? AND lid=? AND fingerprint=?`, conv, lid, fp); err != nil {
			return err
		}
	}
	for _, p := range r.Persons {
		if _, err := tx.Exec(`INSERT INTO room_turn_readers(conv,lid,fingerprint,person,admission) VALUES(?,?,?,?,?)`, conv, lid, fp, p[0], p[1]); err != nil {
			return err
		}
	}
	for _, pid := range r.Agents {
		if _, err := tx.Exec(`INSERT INTO room_context(conv,pid,lid,fingerprint) VALUES(?,?,?,?)`, conv, pid, lid, fp); err != nil {
			return err
		}
	}
	return nil
}

// scheduleViews describes the schedule privately to each other human device
// of this person.
func (a *Agent) scheduleViews(h *heldHold, copies []heldCopy) ([]heldCopy, error) {
	me, ok, err := a.store.selfPerson(a.Address)
	if err != nil || !ok {
		return nil, err
	}
	s := h.row
	v := protocol.ScheduleView{V: 1, ID: s.ID, Rev: h.rev, Conv: s.Conv, Topic: s.Topic, Body: s.Body, ReplyTo: s.ReplyTo, Quote: s.Quote, Due: h.due, Timezone: s.Timezone, Persons: s.Audience.Persons, PIDs: s.Audience.PIDs, AuthorPID: s.Audience.AuthorPID}
	for _, f := range s.Files {
		v.Files = append(v.Files, protocol.ScheduleFile(f))
	}
	if ask := s.Ask; ask != nil {
		v.V, v.Ask = 2, &protocol.ScheduleAsk{PID: ask.PID, Kind: ask.Kind, Host: ask.HostAddress, HostKey: ask.HostFingerprint, AgentID: ask.AgentID, SendGroup: ask.SendGroup}
	}
	var out []heldCopy
	for _, dev := range me.roster.Devices {
		if dev.Address == a.Address || !me.roster.Human(dev.Fingerprint()) {
			continue
		}
		if currentSendKey(a.store.db, dev.Address, dev.Fingerprint()) != nil {
			continue // it gets no ordinary copy either
		}
		view := v
		if len(s.Body) > heldViewBody && slices.ContainsFunc(copies, func(c heldCopy) bool { return c.relay && c.env.To == dev.Address }) {
			view.Body, view.BodyInCopy = "", true
		}
		recipient, err := dev.Recipient()
		if err != nil {
			return nil, err
		}
		raw, err := json.Marshal(view)
		if err != nil {
			return nil, err
		}
		in := envelope.Inner{V: envelope.Version2, ID: protocol.NewID(), From: a.Address, To: dev.Address, TS: h.due, Kind: envelope.KindMessage, Sub: envelope.SubScheduleView, Replica: true, Body: string(raw)}
		env, err := envelope.Seal(in, a.id.Sign, recipient)
		if err != nil {
			return nil, err
		}
		out = append(out, heldCopy{outCopy: outCopy{env: env, state: stateQueued, recipientFP: dev.Fingerprint()}, relay: true, view: true})
	}
	return out, nil
}

type heldSeal struct {
	rev     int64
	request protocol.ScheduleCommit
	local   envelope.Inner
	skipped []ConvCopy
	readers heldReaders
	copies  []heldCopy
}

// keptSeal is what row was sealed as for rev, when it is still what row says
// and for whom: an interrupted upload goes on with the same bytes.
func (a *Agent) keptSeal(row ScheduledSend, rev int64) (heldSeal, bool, error) {
	seal, rowRev, basis, ok, err := loadSeal(a.store.db, row.ID, rev)
	if err != nil || !ok || rowRev != row.Rev {
		return seal, false, err
	}
	now, err := a.heldBasis(a.store.db, row.Conv, row.Topic, row.Ask)
	if err != nil || now != basis {
		return seal, false, nil // sealing again says what changed
	}
	return seal, true, nil
}

func loadSeal(q dbq, id string, rev int64) (seal heldSeal, rowRev int64, basis string, ok bool, err error) {
	var request, local, skipped, readers string
	err = q.QueryRow(`SELECT row_rev,basis,request,local,skipped,readers FROM held_seals WHERE schedule=? AND rev=?`, id, rev).Scan(&rowRev, &basis, &request, &local, &skipped, &readers)
	if errors.Is(err, sql.ErrNoRows) {
		return seal, 0, "", false, nil
	}
	if err != nil {
		return seal, 0, "", false, err
	}
	seal.rev = rev
	if err = errors.Join(json.Unmarshal([]byte(request), &seal.request), json.Unmarshal([]byte(local), &seal.local), json.Unmarshal([]byte(skipped), &seal.skipped), json.Unmarshal([]byte(readers), &seal.readers)); err != nil {
		return seal, 0, "", false, err
	}
	rows, err := q.Query(`SELECT relay,copy FROM held_sends WHERE schedule=? AND rev=? ORDER BY ord`, id, rev)
	if err != nil {
		return seal, 0, "", false, err
	}
	defer rows.Close()
	for rows.Next() {
		var relay bool
		var raw string
		var r heldCopyRecord
		if err = rows.Scan(&relay, &raw); err == nil {
			err = json.Unmarshal([]byte(raw), &r)
		}
		if err != nil {
			return seal, 0, "", false, err
		}
		seal.copies = append(seal.copies, r.copy(relay))
	}
	return seal, rowRev, basis, true, rows.Err()
}

func (a *Agent) stageSeal(ctx context.Context, row ScheduledSend, seal heldSeal) error {
	var batch protocol.ScheduleCopies
	size, first := 0, true
	flush := func() error {
		path := schedulePath(row.ID) + "/copies?rev=" + strconv.FormatInt(seal.rev, 10)
		if first {
			path += "&first=1"
		}
		err := a.hub.do(ctx, "POST", path, batch, nil)
		batch.Copies, size, first = nil, 0, false
		return err
	}
	for _, c := range seal.copies {
		if !c.relay {
			continue
		}
		raw, err := json.Marshal(c.env)
		if err != nil {
			return err
		}
		if size > 0 && size+len(raw) > heldBatchBytes {
			if err = flush(); err != nil {
				return err
			}
		}
		batch.Copies = append(batch.Copies, protocol.ScheduleCopy{Envelope: raw, View: c.view})
		size += len(raw) + 64
	}
	return flush()
}

// dropEndedSeals forgets what was sealed for a schedule that ended here before
// the relay ever had it.
func (a *Agent) dropEndedSeals() error {
	rows, err := a.store.db.Query(`SELECT DISTINCT schedule FROM held_seals h WHERE NOT EXISTS(SELECT 1 FROM scheduled_sends s WHERE s.id=h.schedule AND (s.state IN ('pending','dispatching','needs_review') OR NOT (s.held_rev=0 AND s.tried=0)))`)
	if err != nil {
		return err
	}
	var ids []string
	for rows.Next() {
		var id string
		if err = rows.Scan(&id); err != nil {
			break
		}
		ids = append(ids, id)
	}
	rows.Close()
	for _, id := range ids {
		if err == nil {
			err = a.dropSeals(id, 0, math.MaxInt64)
		}
	}
	return err
}

// dropSeals forgets the copies sealed for revisions from..to and their files.
func (a *Agent) dropSeals(id string, from, to int64) error {
	if err := a.releaseSpooled(`schedule=? AND rev BETWEEN ? AND ?`, id, from, to); err != nil {
		return err
	}
	_, err := a.store.db.Exec(`DELETE FROM held_sends WHERE schedule=? AND rev BETWEEN ? AND ?`, id, from, to)
	if err == nil {
		_, err = a.store.db.Exec(`DELETE FROM held_seals WHERE schedule=? AND rev BETWEEN ? AND ?`, id, from, to)
	}
	return err
}

// releaseHeldSpool frees the files the relay holds. A waiting copy's stay:
// this device sends that one itself, once its reader can take it.
func (a *Agent) releaseHeldSpool(id string, rev int64) error {
	seal, _, _, ok, err := loadSeal(a.store.db, id, rev)
	if err != nil || !ok {
		return err
	}
	for _, c := range seal.copies {
		if !c.relay {
			continue
		}
		for _, b := range c.env.Blobs {
			if err = a.releaseSpooled(`blob_id=?`, b.ID); err != nil {
				return err
			}
		}
	}
	return nil
}

func (a *Agent) releaseSpooled(where string, args ...any) error {
	rows, err := a.store.db.Query(`SELECT blob_id FROM held_spool WHERE `+where, args...)
	if err != nil {
		return err
	}
	var blobs []string
	for rows.Next() {
		var id string
		if err = rows.Scan(&id); err != nil {
			break
		}
		blobs = append(blobs, id)
	}
	rows.Close()
	for _, id := range blobs {
		os.Remove(a.spoolPath(id))
	}
	if err == nil && len(blobs) > 0 {
		_, err = a.store.db.Exec(`DELETE FROM held_spool WHERE `+where, args...)
	}
	return err
}

// closeSchedule follows the end of the relay's set. What this device sealed
// becomes its sent message here, exactly as if it had posted the copies.
func (a *Agent) closeSchedule(ctx context.Context, row ScheduledSend, remote protocol.Schedule) error {
	state, detail := ScheduledCancelled, ""
	if remote.State == protocol.ScheduleSent {
		state = ScheduledSent
	}
	tx, err := a.store.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	var kept bool
	if err = tx.QueryRow(`SELECT EXISTS(SELECT 1 FROM outbox WHERE lid=?)`, row.ID).Scan(&kept); err != nil {
		return err
	}
	var seal heldSeal
	var sealedRow int64
	ok, jobKey := false, ""
	if state == ScheduledSent && remote.Author == a.Address && !kept {
		if seal, sealedRow, _, ok, err = loadSeal(tx, row.ID, remote.Rev-1); err != nil { // the relay's last step was sending it
			return err
		}
	}
	if ok {
		var copies []outCopy
		var posted []string
		for _, c := range seal.copies {
			if c.view {
				continue
			}
			if c.relay {
				c.state = protocol.StateCustody
				posted = append(posted, c.env.ID)
			}
			copies = append(copies, c.outCopy)
		}
		if t := seal.local.Target; t != nil && t.Address == a.Address && t.Fingerprint == a.Self().Fingerprint() {
			jobKey = t.Fingerprint // this device's own agent was asked
		}
		if len(copies) > 0 {
			if err = addConvOutboxTx(tx, copies, seal.local, nil, jobKey, nil, nil); err != nil {
				return err
			}
			if err = addSkippedCopies(tx, row.Conv, row.ID, seal.skipped); err != nil {
				return err
			}
			if err = seal.readers.store(tx, row.Conv, row.ID, a.Self().Fingerprint()); err != nil {
				return err
			}
		}
		for _, id := range posted {
			if _, err = tx.Exec(`UPDATE outbox SET path=? WHERE id=?`, protocol.PathRelay, id); err != nil {
				return err
			}
			if _, err = tx.Exec(`DELETE FROM uploads WHERE message_id=?`, id); err != nil {
				return err
			}
			// Its receipt may have come before this row did (heldReceipts).
			if _, err = tx.Exec(`INSERT OR IGNORE INTO held_receipts(id) VALUES(?)`, id); err != nil {
				return err
			}
		}
		// A waiting copy's files now belong to its outbox row.
		for _, c := range copies {
			if c.state == protocol.StateCustody {
				continue
			}
			for _, b := range c.env.Blobs {
				if _, err = tx.Exec(`DELETE FROM held_spool WHERE blob_id=?`, b.ID); err != nil {
					return err
				}
			}
		}
	}
	if state == ScheduledSent && row.unsynced && !(ok && sealedRow == row.Rev) {
		detail = "It was sent before the last change reached the server."
	}
	if _, err = tx.Exec(`UPDATE scheduled_sends SET state=?,detail=?,diagnostic='',held_rev=?,held_state=?,held_author=?,tried=0,unsynced=0,rev=rev+1,updated_at=? WHERE id=? AND state<>'sent'`,
		state, detail, remote.Rev, remote.State, remote.Author, time.Now().UnixNano(), row.ID); err != nil {
		return err
	}
	if err = a.store.done(tx.Commit()); err != nil {
		return err
	}
	a.held.settled(row.ID)
	a.noteStoredChange()
	if jobKey != "" && a.store.onJobReady != nil {
		a.store.onJobReady()
	}
	err = a.dropSeals(row.ID, 0, remote.Rev)
	if ok {
		// Its agent may have answered before this device knew it was sent.
		a.convWork.due(convRetry)
		a.kickNow()
		a.postOutboxBackground() // a copy that waited for its reader
		err = errors.Join(err, a.heldReceipts(ctx))
	}
	return err
}

// heldReceipts asks once what became of each copy the relay posted for this
// device: a receipt that came before the row was stored is not repeated.
func (a *Agent) heldReceipts(ctx context.Context) error {
	rows, err := a.store.db.Query(`SELECT id FROM held_receipts`)
	if err != nil {
		return err
	}
	var ids []string
	for rows.Next() {
		var id string
		if err = rows.Scan(&id); err != nil {
			break
		}
		ids = append(ids, id)
	}
	rows.Close()
	for _, id := range ids {
		var local *LocalStatus
		if _, e := a.Status(ctx, id, 0); e != nil && (retryable(e) || errors.As(e, &local) && local.Cause != nil) {
			return e
		}
		if _, err = a.store.db.Exec(`DELETE FROM held_receipts WHERE id=?`, id); err != nil {
			return err
		}
	}
	return err
}

// adoptSchedule shows here what another device of this person scheduled or
// changed. A change made here meanwhile gives way to the one the relay took.
func (a *Agent) adoptSchedule(row ScheduledSend, found bool, remote protocol.ScheduleDetail) error {
	v, err := a.openScheduleView(remote)
	if err != nil {
		if !errors.Is(err, errHeldUnread) && !(errors.Is(err, errHeldAuthor) && remote.Why == protocol.ScheduleStaleAuthor) {
			return err // of a new device too: this person's record comes by the ordinary sync
		}
		if found {
			return a.heldUnreadable(row, remote.Schedule)
		}
		// Nothing readable says what it is: its author's device was removed
		// before this one saw it. The relay does not send it as it is.
		a.Logf("scheduled message %s from %s cannot be read here: %v", remote.ID, remote.Author, err)
		return errHeldUnread
	}
	files := make([]ScheduledFile, 0, len(v.Files))
	for _, f := range v.Files {
		files = append(files, ScheduledFile(f))
	}
	audience := ScheduledAudience{Persons: append([]string{}, v.Persons...), PIDs: append([]string{}, v.PIDs...), AuthorPID: v.AuthorPID}
	rawFiles, _ := json.Marshal(files)
	now, due := time.Now().UnixNano(), time.Unix(v.Due, 0).UnixNano()
	var ask *ScheduledAsk
	if x := v.Ask; x != nil {
		ask = &ScheduledAsk{PID: x.PID, Kind: x.Kind, HostAddress: x.Host, HostFingerprint: x.HostKey, AgentID: x.AgentID, SendGroup: x.SendGroup}
	}
	column := scheduledAudienceColumn(audience, ScheduledSend{Ask: ask})
	if !found {
		_, err = a.store.db.Exec(`INSERT INTO scheduled_sends(id,conv,topic,body,reply_to,quote,due_at,timezone,rev,state,audience,files,created_at,updated_at,immediate,held_rev,held_state,held_author,tried,unsynced)
			VALUES(?,?,?,?,?,?,?,?,1,'pending',?,?,?,?,0,?,?,?,0,0) ON CONFLICT(id) DO NOTHING`,
			v.ID, v.Conv, v.Topic, v.Body, v.ReplyTo, v.Quote, due, v.Timezone, column, string(rawFiles), now, now, remote.Rev, remote.State, remote.Author)
	} else {
		detail := ""
		if row.unsynced && row.heldRev > 0 {
			detail = "Changed on another of your devices."
		}
		_, err = a.store.db.Exec(`UPDATE scheduled_sends SET conv=?,topic=?,body=?,reply_to=?,quote=?,due_at=?,timezone=?,rev=rev+1,state='pending',audience=?,files=?,detail=?,diagnostic='',updated_at=?,held_rev=?,held_state=?,held_author=?,tried=0,unsynced=0
			WHERE id=? AND rev=? AND state IN ('pending','needs_review')`,
			v.Conv, v.Topic, v.Body, v.ReplyTo, v.Quote, due, v.Timezone, column, string(rawFiles), detail, now, remote.Rev, remote.State, remote.Author, v.ID, row.Rev)
	}
	if err = a.store.done(err); err != nil {
		return err
	}
	a.held.settled(v.ID)
	return a.dropSeals(v.ID, 0, remote.Rev)
}

// heldUnreadable: another device changed the message and this one cannot read
// what it says now. It shows what it knew, and the person saves that over the
// change or cancels it.
func (a *Agent) heldUnreadable(row ScheduledSend, remote protocol.Schedule) error {
	detail := "It was changed on a device that is no longer yours, and that change cannot be read here. Check the message and save it again, or cancel it."
	if remote.State == protocol.ScheduleHeld {
		detail = "It was changed on another of your devices, and that change cannot be read here. The changed version still goes out at its time. Save this one over it, or cancel it."
	}
	_, err := a.store.db.Exec(`UPDATE scheduled_sends SET state='needs_review',rev=rev+1,detail=?,diagnostic='',updated_at=?,held_rev=?,held_state=?,held_author=?,tried=0,unsynced=0 WHERE id=? AND rev=? AND state IN ('pending','needs_review')`,
		detail, time.Now().UnixNano(), remote.Rev, remote.State, remote.Author, row.ID, row.Rev)
	return a.store.done(err)
}

// scheduleAuthor is the key of the device that sealed remote. Only a current
// human device of this person can say what the person scheduled.
func (a *Agent) scheduleAuthor(remote protocol.ScheduleDetail) (identity.Public, error) {
	me, ok, err := a.store.selfPerson(a.Address)
	if err != nil {
		return identity.Public{}, err
	}
	author, current := me.device(remote.Author)
	if !ok || !current || !me.roster.Human(author.Fingerprint()) || currentSendKey(a.store.db, author.Address, author.Fingerprint()) != nil {
		return author, errHeldAuthor
	}
	return author, nil
}

// openScheduleView reads remote's description for this device.
func (a *Agent) openScheduleView(remote protocol.ScheduleDetail) (protocol.ScheduleView, error) {
	var none protocol.ScheduleView
	author, err := a.scheduleAuthor(remote)
	if err != nil {
		return none, err
	}
	var view *protocol.ScheduleView
	var ordinary *envelope.Inner
	for _, c := range remote.Copies {
		var env envelope.Envelope
		if err = json.Unmarshal(c.Envelope, &env); err != nil {
			return none, errors.Join(errHeldUnread, err)
		}
		in, err := envelope.Open(env, a.id, a.Address, author)
		if err != nil {
			return none, errors.Join(errHeldUnread, err)
		}
		if c.View && in.Sub == envelope.SubScheduleView {
			v, err := protocol.ParseScheduleView([]byte(in.Body))
			if err != nil {
				return none, errors.Join(errHeldUnread, err)
			}
			view = &v
		} else if !c.View && in.Sub == "" && in.LID == remote.ID {
			ordinary = &in
		}
	}
	// The relay names the revision; the author's own words must be about it, or
	// an older version could come back as the newest.
	if view == nil || view.ID != remote.ID || view.Rev != remote.Rev {
		return none, fmt.Errorf("%w: no description of it", errHeldUnread)
	}
	if view.BodyInCopy {
		if ordinary == nil || ordinary.TS != view.Due || ordinary.Conv != view.Conv || ordinary.Topic != view.Topic {
			return none, fmt.Errorf("%w: its text is missing", errHeldUnread)
		}
		view.Body = ordinary.Body
	}
	return *view, nil
}

func (a *Agent) heldFilesMissing(files string) bool {
	var list []ScheduledFile
	if json.Unmarshal([]byte(files), &list) != nil {
		return false
	}
	return slices.ContainsFunc(list, func(f ScheduledFile) bool {
		_, err := os.Stat(a.keptPath(f.SHA256))
		return err != nil
	})
}

// fetchHeldFiles keeps here the files of a schedule made on another device, so
// this one can show it, change it and seal it again.
func (a *Agent) fetchHeldFiles(ctx context.Context, s ScheduledSend, remote protocol.ScheduleDetail) error {
	raw, _ := json.Marshal(s.Files)
	if remote.Author == a.Address || !a.heldFilesMissing(string(raw)) {
		return nil
	}
	author, err := a.scheduleAuthor(remote)
	if errors.Is(err, errHeldAuthor) {
		return errors.Join(errPermanent, err)
	} else if err != nil {
		return err
	}
	dir := filepath.Join(a.home, "opened")
	if err = secfile.EnsureDir(dir); err != nil {
		return err
	}
	for _, c := range remote.Copies {
		var env envelope.Envelope
		if c.View || json.Unmarshal(c.Envelope, &env) != nil {
			continue
		}
		in, err := envelope.Open(env, a.id, a.Address, author)
		if err != nil {
			return fmt.Errorf("%w: %v", errPermanent, err)
		}
		for _, att := range in.Attachments {
			f := FileInfo{BlobID: att.Blob.ID, Name: att.Name, Size: att.Size, SHA256: att.SHA256, ctSize: att.Blob.Size, ctSHA256: att.Blob.SHA256}
			if !slices.ContainsFunc(s.Files, func(x ScheduledFile) bool { return x.SHA256 == f.SHA256 }) {
				continue
			}
			if err = a.fetchCiphertext(ctx, f); err != nil {
				return err
			}
			plain, err := a.decryptTo(dir, f)
			if err != nil {
				return err
			}
			err = func() error {
				defer os.Remove(plain)
				release, err := a.scheduledFilesLock()
				if err != nil {
					return err
				}
				defer release()
				return a.keepSentDigest(plain, f.SHA256)
			}()
			if err != nil {
				return err
			}
		}
	}
	if a.heldFilesMissing(string(raw)) {
		return fmt.Errorf("%w: its files are not in this device's copy", errPermanent)
	}
	return nil
}

// heldSpooled lists the spooled files of copies kept for the relay (Cleanup).
func (s *store) heldSpooled(keep map[string]bool) error {
	rows, err := s.db.Query(`SELECT blob_id FROM held_spool`)
	if err != nil {
		return err
	}
	defer rows.Close()
	for rows.Next() {
		var id string
		if err = rows.Scan(&id); err != nil {
			return err
		}
		keep[id] = true
	}
	return rows.Err()
}
