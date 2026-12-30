package hub

import (
	"context"
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"errors"
	"net/http"
	"strconv"
	"time"

	"github.com/misunders2d/agentnet/internal/envelope"
	"github.com/misunders2d/agentnet/internal/protocol"
)

// Scheduled messages held for release (protocol.ScheduleCommit). A set is
// held under its id at one revision; every change names the revision it
// replaces, so of two devices changing it at once one is refused and looks
// again. Copies are staged first and count only once committed.
//
// Terminal rows stay without their copies: a device that was away learns
// whether its message went out or was cancelled.
const scheduleSchema = `
CREATE TABLE held_sets(
 id TEXT PRIMARY KEY, person TEXT NOT NULL, author TEXT NOT NULL, author_fp TEXT NOT NULL,
 rev INTEGER NOT NULL, state TEXT NOT NULL CHECK(state IN ('held','stale','sent','cancelled')),
 why TEXT NOT NULL DEFAULT '', due_at INTEGER NOT NULL, digest TEXT NOT NULL,
 conv TEXT NOT NULL DEFAULT '', bootstrap TEXT NOT NULL DEFAULT '', updated_at INTEGER NOT NULL);
CREATE INDEX held_sets_due ON held_sets(state,due_at);
CREATE INDEX held_sets_person ON held_sets(person,state);
CREATE INDEX held_sets_author ON held_sets(author,state);
CREATE TABLE held_copies(
 id TEXT PRIMARY KEY, set_id TEXT NOT NULL, rev INTEGER NOT NULL, author TEXT NOT NULL,
 recipient TEXT NOT NULL, recipient_fp TEXT NOT NULL, recipient_person TEXT NOT NULL,
 ts INTEGER NOT NULL, view INTEGER NOT NULL, envelope BLOB NOT NULL, staged_at INTEGER NOT NULL);
CREATE INDEX held_copies_set ON held_copies(set_id,rev,author);
CREATE INDEX held_copies_recipient ON held_copies(recipient);
ALTER TABLE blobs ADD COLUMN held TEXT;
CREATE INDEX blobs_held ON blobs(held) WHERE held IS NOT NULL;
`

// stagedTTL is how long copies wait for their commit before they are dropped.
const stagedTTL = 24 * time.Hour

// abandonedTTL is how long past its time a message waits for a device that can
// seal it again, once its author's was removed.
const abandonedTTL = 30 * 24 * time.Hour

var (
	errScheduleForbidden = errors.New("only one of the person's own human devices can schedule messages")
	errScheduleChanged   = errors.New("the scheduled message changed; look at it again")
	errScheduleCopies    = errors.New("the copies of this scheduled message are incomplete or do not match it")
	errScheduleLimit     = errors.New("too many scheduled messages are waiting")
)

// schedulePerson is caller's person when caller is one of its current human
// devices, and its key's fingerprint.
func schedulePerson(q querier, caller string) (person, fp string, err error) {
	me, roster, err := groupPersonIn(q, caller)
	if errors.Is(err, errGroupForbidden) {
		return "", "", errScheduleForbidden
	}
	if err != nil {
		return "", "", err
	}
	fp = me.Public.Fingerprint()
	if !roster.Human(fp) {
		return "", "", errScheduleForbidden
	}
	return me.Person, fp, nil
}

type heldSet struct {
	protocol.Schedule
	person, authorFP, digest string
}

func heldSetIn(q querier, id string) (heldSet, bool, error) {
	var s heldSet
	err := q.QueryRow(`SELECT id,person,author,author_fp,rev,state,why,due_at,digest FROM held_sets WHERE id=?`, id).
		Scan(&s.ID, &s.person, &s.Author, &s.authorFP, &s.Rev, &s.State, &s.Why, &s.Due, &s.digest)
	if errors.Is(err, sql.ErrNoRows) {
		return s, false, nil
	}
	return s, err == nil, err
}

func (s heldSet) open() bool {
	return s.State == protocol.ScheduleHeld || s.State == protocol.ScheduleStale
}

// stagedCopy is one verified envelope to stage.
type stagedCopy struct {
	env       envelope.Envelope
	canonical []byte
	view      bool
}

func (s *store) stageSchedule(caller, id string, rev int64, first bool, copies []stagedCopy, now time.Time) error {
	tx, err := s.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	person, _, err := schedulePerson(tx, caller)
	if err != nil {
		return err
	}
	set, found, err := heldSetIn(tx, id)
	if err != nil {
		return err
	}
	if found && set.person != person {
		return errNotFound
	}
	if found && (!set.open() || set.Rev != rev-1) || !found && rev != 1 {
		return errScheduleChanged
	}
	if err := pruneSchedules(tx, now); err != nil {
		return err
	}
	if !found { // staged and never committed counts too, or it has no limit
		var open int
		if err := tx.QueryRow(`SELECT count(DISTINCT set_id) FROM held_copies WHERE author=? AND set_id<>? AND NOT EXISTS(SELECT 1 FROM held_sets h WHERE h.id=held_copies.set_id)`, caller, id).Scan(&open); err != nil {
			return err
		}
		if open >= protocol.MaxOpenSchedules {
			return errScheduleLimit
		}
	}
	if first { // rev is not committed yet (checked above), so only unfinished copies go
		if _, err := tx.Exec(`DELETE FROM held_copies WHERE set_id=? AND rev=? AND author=?`, id, rev, caller); err != nil {
			return err
		}
	}
	for _, c := range copies {
		// The copy an agent's device runs carries its request's own id in every
		// revision, so a copy is kept under the revision it belongs to.
		key := c.env.ID + "@" + strconv.FormatInt(rev, 10) + "@" + caller
		var set string
		var have []byte
		err := tx.QueryRow(`SELECT set_id,envelope FROM held_copies WHERE id=?`, key).Scan(&set, &have)
		if err == nil {
			if set != id || string(have) != string(c.canonical) {
				return errIDConflict
			}
			continue // the same copy again
		}
		if !errors.Is(err, sql.ErrNoRows) {
			return err
		}
		var used bool
		if err := tx.QueryRow(`SELECT EXISTS(SELECT 1 FROM messages WHERE id=?) OR EXISTS(SELECT 1 FROM held_copies WHERE set_id<>? AND id>=? AND id<?)`, c.env.ID, id, c.env.ID, c.env.ID+"A").Scan(&used); err != nil {
			return err
		}
		if used {
			return errIDConflict
		}
		to, err := rawAgentIn(tx, c.env.To)
		if err != nil {
			return err
		}
		if to.Revoked {
			return errRecipientRevoked
		}
		if to.Pending || c.view && to.Person != person {
			return errNotFound
		}
		if _, err := tx.Exec(`INSERT INTO held_copies(id,set_id,rev,author,recipient,recipient_fp,recipient_person,ts,view,envelope,staged_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)`,
			key, id, rev, caller, c.env.To, to.Public.Fingerprint(), to.Person, c.env.TS, c.view, c.canonical, now.Unix()); err != nil {
			return err
		}
	}
	var n int
	if err := tx.QueryRow(`SELECT count(*) FROM held_copies WHERE set_id=? AND rev=? AND author=?`, id, rev, caller).Scan(&n); err != nil {
		return err
	}
	if n > protocol.MaxScheduleCopies {
		return errScheduleCopies
	}
	return tx.Commit()
}

// pruneSchedules drops copies never committed, and messages of a removed
// device that no other device took over.
func pruneSchedules(tx *sql.Tx, now time.Time) error {
	if _, err := tx.Exec(`DELETE FROM held_copies WHERE staged_at<? AND NOT EXISTS(SELECT 1 FROM held_sets h WHERE h.id=held_copies.set_id AND h.rev=held_copies.rev AND h.author=held_copies.author)`, now.Add(-stagedTTL).Unix()); err != nil {
		return err
	}
	rows, err := tx.Query(`SELECT id FROM held_sets WHERE state='stale' AND why=? AND max(due_at,updated_at)<?`, protocol.ScheduleStaleAuthor, now.Add(-abandonedTTL).Unix())
	if err != nil {
		return err
	}
	var ids []string
	for rows.Next() {
		var id string
		if err := rows.Scan(&id); err != nil {
			rows.Close()
			return err
		}
		ids = append(ids, id)
	}
	err = rows.Err()
	rows.Close()
	for _, id := range ids {
		if err == nil {
			err = closeHeld(tx, id, protocol.ScheduleCancelled, now)
		}
	}
	return err
}

func (s *store) commitSchedule(caller, id string, c protocol.ScheduleCommit, realm string, now time.Time) (heldSet, error) {
	raw, err := json.Marshal(c)
	if err != nil {
		return heldSet{}, err
	}
	sum := sha256.Sum256(raw)
	digest := hex.EncodeToString(sum[:])
	tx, err := s.db.Begin()
	if err != nil {
		return heldSet{}, err
	}
	defer tx.Rollback()
	person, fp, err := schedulePerson(tx, caller)
	if err != nil {
		return heldSet{}, err
	}
	old, found, err := heldSetIn(tx, id)
	if err != nil {
		return old, err
	}
	if found && old.person != person {
		return heldSet{}, errNotFound
	}
	if found && old.Rev == c.Base+1 && old.Author == caller && old.digest == digest {
		return old, nil // the same commit again: its answer was lost
	}
	if found && (!old.open() || old.Rev != c.Base) || !found && c.Base != 0 {
		return old, errScheduleChanged
	}
	if !found {
		var open int
		if err := tx.QueryRow(`SELECT count(*) FROM held_sets WHERE person=? AND state IN ('held','stale')`, person).Scan(&open); err != nil {
			return old, err
		}
		if open >= protocol.MaxOpenSchedules {
			return old, errScheduleLimit
		}
	}
	conv, bootstrap := "", ""
	if g := c.Group; g != nil {
		head, ok, err := groupHeadIn(tx, g.Conv, g.Bootstrap)
		if err != nil {
			return old, err
		}
		if !ok || head.realm != realm || head.hash != g.Hash {
			return old, errGroupStale
		}
		conv, bootstrap = g.Conv, g.Bootstrap
	}
	rev := c.Base + 1
	var n, messages, wrong int
	if err := tx.QueryRow(`SELECT count(*),coalesce(sum(view=0),0),coalesce(sum(view=0 AND ts<>?),0) FROM held_copies WHERE set_id=? AND rev=? AND author=?`, c.Due, id, rev, caller).Scan(&n, &messages, &wrong); err != nil {
		return old, err
	}
	if n != c.Copies || messages == 0 || wrong != 0 { // a description alone would be sent to nobody
		return old, errScheduleCopies
	}
	if err := dropHeld(tx, id, now, `NOT (rev=? AND author=?)`, rev, caller); err != nil {
		return old, err
	}
	envs, err := heldEnvelopes(tx, id, rev, caller)
	if err != nil {
		return old, err
	}
	for _, e := range envs {
		for _, b := range e.env.Blobs {
			res, err := tx.Exec(`UPDATE blobs SET held=? WHERE id=? AND owner=? AND recipient=? AND size=? AND sha256=? AND state=? AND message_id IS NULL AND held IS NULL`,
				id, b.ID, caller, e.env.To, b.Size, b.SHA256, protocol.BlobStored)
			if err != nil {
				return old, err
			}
			if n, _ := res.RowsAffected(); n != 1 {
				return old, errBlobNotReady
			}
		}
	}
	due := c.Due
	if c.Now { // whatever that device's clock says
		due = min(due, now.Unix())
	}
	if _, err := tx.Exec(`INSERT INTO held_sets(id,person,author,author_fp,rev,state,why,due_at,digest,conv,bootstrap,updated_at) VALUES(?,?,?,?,?,'held','',?,?,?,?,?)
		ON CONFLICT(id) DO UPDATE SET author=excluded.author,author_fp=excluded.author_fp,rev=excluded.rev,state='held',why='',due_at=excluded.due_at,digest=excluded.digest,conv=excluded.conv,bootstrap=excluded.bootstrap,updated_at=excluded.updated_at`,
		id, person, caller, fp, rev, due, digest, conv, bootstrap, now.Unix()); err != nil {
		return old, err
	}
	next, _, err := heldSetIn(tx, id)
	if err != nil {
		return next, err
	}
	return next, tx.Commit()
}

func (s *store) cancelSchedule(caller, id string, rev int64, now time.Time) (heldSet, error) {
	tx, err := s.db.Begin()
	if err != nil {
		return heldSet{}, err
	}
	defer tx.Rollback()
	person, _, err := schedulePerson(tx, caller)
	if err != nil {
		return heldSet{}, err
	}
	set, found, err := heldSetIn(tx, id)
	if err != nil {
		return set, err
	}
	if !found || set.person != person {
		return heldSet{}, errNotFound
	}
	if set.State == protocol.ScheduleCancelled && set.Rev == rev+1 {
		return set, nil // cancelled already: its answer was lost
	}
	if !set.open() || set.Rev != rev {
		return set, errScheduleChanged
	}
	if err := closeHeld(tx, id, protocol.ScheduleCancelled, now); err != nil {
		return set, err
	}
	set.State, set.Why, set.Rev = protocol.ScheduleCancelled, "", rev+1
	return set, tx.Commit()
}

// closeHeld ends a set: its copies go, its row says how it ended.
func closeHeld(tx *sql.Tx, id, state string, now time.Time) error {
	if err := dropHeld(tx, id, now, `1`); err != nil {
		return err
	}
	_, err := tx.Exec(`UPDATE held_sets SET state=?,why='',rev=rev+1,updated_at=? WHERE id=?`, state, now.Unix(), id)
	return err
}

// dropHeld removes the set's copies matching where. Files no message took
// become ordinary unattached uploads, which Cleanup removes in time.
func dropHeld(tx *sql.Tx, id string, now time.Time, where string, args ...any) error {
	if _, err := tx.Exec(`UPDATE blobs SET held=NULL,updated_at=? WHERE held=?`, now.Unix(), id); err != nil {
		return err
	}
	_, err := tx.Exec(`DELETE FROM held_copies WHERE set_id=? AND `+where, append([]any{id}, args...)...)
	return err
}

type heldEnvelope struct {
	env                   envelope.Envelope
	raw                   []byte
	recipient, fp, person string
	view                  bool
}

// heldEnvelopes are the copies of exactly one revision by its author. Copies
// staged for a change not committed yet are never part of it.
func heldEnvelopes(tx *sql.Tx, id string, rev int64, author string) ([]heldEnvelope, error) {
	rows, err := tx.Query(`SELECT recipient,recipient_fp,recipient_person,view,envelope FROM held_copies WHERE set_id=? AND rev=? AND author=? ORDER BY staged_at,rowid`, id, rev, author)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []heldEnvelope
	for rows.Next() {
		var e heldEnvelope
		if err := rows.Scan(&e.recipient, &e.fp, &e.person, &e.view, &e.raw); err != nil {
			return nil, err
		}
		if len(e.raw) != 0 { // erased with a removed recipient (settleHeld)
			if err := json.Unmarshal(e.raw, &e.env); err != nil {
				return nil, err
			}
		}
		out = append(out, e)
	}
	return out, rows.Err()
}

// settleHeld follows a device that left its person or the workspace. Copies
// for it, and its own unfinished ones, are erased at once. What it scheduled itself waits for another
// device of its person to seal it again; a person with no device left has
// nothing waiting any more.
func settleHeld(tx *sql.Tx, address string, now time.Time) error {
	if _, err := tx.Exec(`UPDATE blobs SET held=NULL,updated_at=? WHERE recipient=? AND held IS NOT NULL`, now.Unix(), address); err != nil {
		return err
	}
	if _, err := tx.Exec(`UPDATE held_copies SET envelope=x'' WHERE recipient=?`, address); err != nil {
		return err
	}
	if _, err := tx.Exec(`DELETE FROM held_copies WHERE author=? AND NOT EXISTS(SELECT 1 FROM held_sets h WHERE h.id=held_copies.set_id AND h.rev=held_copies.rev AND h.author=held_copies.author)`, address); err != nil {
		return err
	}
	rows, err := tx.Query(`SELECT id,EXISTS(SELECT 1 FROM agents a WHERE a.person_id=h.person AND a.address<>? AND a.revoked_at IS NULL) FROM held_sets h WHERE h.state IN ('held','stale') AND (h.author=? OR h.person=(SELECT person_id FROM agents WHERE address=?))`, address, address, address)
	if err != nil {
		return err
	}
	var orphans []string
	for rows.Next() {
		var id string
		var others bool
		if err := rows.Scan(&id, &others); err != nil {
			rows.Close()
			return err
		}
		if !others {
			orphans = append(orphans, id)
		}
	}
	err = rows.Err()
	rows.Close()
	if err != nil {
		return err
	}
	for _, id := range orphans {
		if err := closeHeld(tx, id, protocol.ScheduleCancelled, now); err != nil {
			return err
		}
	}
	return staleHeld(tx, protocol.ScheduleStaleAuthor, now, `state IN ('held','stale') AND author=?`, address)
}

func staleHeld(tx *sql.Tx, why string, now time.Time, where string, args ...any) error {
	_, err := tx.Exec(`UPDATE held_sets SET state='stale',why=?,updated_at=? WHERE `+where, append([]any{why, now.Unix()}, args...)...)
	return err
}

// openSchedules lists what waits for caller's person, for its human devices.
func (s *store) openSchedules(caller string) ([]protocol.Schedule, error) {
	out := []protocol.Schedule{}
	rows, err := s.reader().Query(`SELECT h.id,h.rev,h.state,h.why,h.due_at,h.author FROM held_sets h JOIN agents a ON a.person_id=h.person
		WHERE a.address=? AND a.revoked_at IS NULL AND h.state IN ('held','stale') ORDER BY h.due_at,h.id`, caller)
	if err != nil {
		return out, err
	}
	for rows.Next() {
		var h protocol.Schedule
		if err := rows.Scan(&h.ID, &h.Rev, &h.State, &h.Why, &h.Due, &h.Author); err != nil {
			rows.Close()
			return out, err
		}
		out = append(out, h)
	}
	err = rows.Err()
	rows.Close()
	if err != nil || len(out) == 0 {
		return out, err
	}
	if _, _, err := schedulePerson(s.reader(), caller); errors.Is(err, errScheduleForbidden) {
		return []protocol.Schedule{}, nil
	} else if err != nil {
		return nil, err
	}
	return out, nil
}

func (s *store) schedule(caller, id string) (protocol.ScheduleDetail, error) {
	d := protocol.ScheduleDetail{Copies: []protocol.ScheduleCopy{}}
	tx, err := s.db.Begin()
	if err != nil {
		return d, err
	}
	defer tx.Rollback()
	person, _, err := schedulePerson(tx, caller)
	if err != nil {
		return d, err
	}
	set, found, err := heldSetIn(tx, id)
	if err != nil {
		return d, err
	}
	if !found || set.person != person {
		return d, errNotFound
	}
	d.Schedule = set.Schedule
	rows, err := tx.Query(`SELECT envelope,view FROM held_copies WHERE set_id=? AND rev=? AND author=? AND recipient=? AND length(envelope)>0 ORDER BY view DESC,rowid`, id, set.Rev, set.Author, caller)
	if err != nil {
		return d, err
	}
	defer rows.Close()
	for rows.Next() {
		var c protocol.ScheduleCopy
		var raw []byte
		if err := rows.Scan(&raw, &c.View); err != nil {
			return d, err
		}
		c.Envelope = raw
		d.Copies = append(d.Copies, c)
	}
	return d, rows.Err()
}

// ownHeldBlob: a file of a waiting scheduled message, which the person's own
// devices may read before it is sent (to show, edit or seal it again).
func (s *store) ownHeldBlob(id, caller string) (bool, error) {
	person, _, err := schedulePerson(s.reader(), caller)
	if errors.Is(err, errScheduleForbidden) {
		return false, nil
	} else if err != nil {
		return false, err
	}
	var ok bool
	err = s.reader().QueryRow(`SELECT EXISTS(SELECT 1 FROM blobs b JOIN held_sets h ON h.id=b.held WHERE b.id=? AND b.recipient=? AND h.person=?)`, id, caller, person).Scan(&ok)
	return ok, err
}

// released is what one release needs done after its commit.
type released struct {
	notify  []string // recipients with a new message, and the person's devices
	sent    int
	attn    bool
	android bool
	rev     int64 // the revision looked at
}

// releaseSchedule turns a due set into ordinary messages, all in one step.
// A device that left its person since the message was sealed gets no copy and
// delays nobody else. When the message can no longer go out as sealed, the
// set becomes stale instead.
func (s *store) releaseSchedule(id string, now time.Time) (released, error) {
	out, why, err := s.tryRelease(id, now)
	if err != nil || why == "" {
		return out, err
	}
	return s.refuseRelease(id, out.rev, why, now)
}

// refuseRelease marks the revision that could not go out, never one another
// device committed since.
func (s *store) refuseRelease(id string, rev int64, why string, now time.Time) (out released, err error) {
	tx, err := s.db.Begin()
	if err != nil {
		return out, err
	}
	defer tx.Rollback()
	set, _, err := heldSetIn(tx, id)
	if err != nil {
		return out, err
	}
	if err := staleHeld(tx, why, now, `state='held' AND id=? AND rev=?`, id, rev); err != nil {
		return out, err
	}
	if out.notify, err = personDevices(tx, set.person); err != nil {
		return released{}, err
	}
	return out, tx.Commit()
}

func (s *store) tryRelease(id string, now time.Time) (out released, why string, err error) {
	tx, err := s.db.Begin()
	if err != nil {
		return out, "", err
	}
	defer tx.Rollback()
	set, found, err := heldSetIn(tx, id)
	if err != nil || !found || set.State != protocol.ScheduleHeld || set.Due > now.Unix() {
		return out, "", err // changed meanwhile
	}
	out.rev = set.Rev
	person, fp, err := schedulePerson(tx, set.Author)
	if errors.Is(err, errScheduleForbidden) || err == nil && (person != set.person || fp != set.authorFP) {
		return out, protocol.ScheduleStaleAuthor, nil
	}
	if err != nil {
		return out, "", err
	}
	envs, err := heldEnvelopes(tx, id, set.Rev, set.Author)
	if err != nil {
		return out, "", err
	}
	if _, err := tx.Exec(`UPDATE blobs SET held=NULL WHERE held=?`, id); err != nil {
		return out, "", err
	}
	others, reached := false, false
	for _, e := range envs {
		if e.view {
			continue
		}
		other := e.person != set.person
		others = others || other
		to, err := rawAgentIn(tx, e.recipient)
		if err != nil && !errors.Is(err, errNotFound) {
			return released{}, "", err
		}
		if err != nil || len(e.raw) == 0 || to.Revoked || to.Pending || to.Person != e.person || to.Public.Fingerprint() != e.fp {
			continue
		}
		if _, err := putMessageIn(tx, e.env, e.raw, set.authorFP, now, []string{protocol.MessageLaneLive}); errors.Is(err, errIDConflict) || errors.Is(err, errBlobNotReady) {
			return released{rev: set.Rev}, protocol.ScheduleStaleCopies, nil
		} else if err != nil {
			return released{}, "", err
		}
		reached = reached || other
		out.sent++
		out.attn = out.attn || e.env.Attn
		out.android = out.android || wakeCandidate(e.env)
		out.notify = append(out.notify, e.recipient)
	}
	if others && !reached {
		return released{rev: set.Rev}, protocol.ScheduleStaleRecipients, nil
	}
	if err := closeHeld(tx, id, protocol.ScheduleSent, now); err != nil {
		return released{}, "", err
	}
	own, err := personDevices(tx, set.person)
	if err != nil {
		return released{}, "", err
	}
	out.notify = append(out.notify, own...)
	return out, "", tx.Commit()
}

func personDevices(tx *sql.Tx, person string) ([]string, error) {
	rows, err := tx.Query(`SELECT address FROM agents WHERE person_id=? AND revoked_at IS NULL`, person)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []string
	for rows.Next() {
		var a string
		if err := rows.Scan(&a); err != nil {
			return nil, err
		}
		out = append(out, a)
	}
	return out, rows.Err()
}

func (s *store) dueSchedules(now time.Time) (due []string, next time.Time, err error) {
	rows, err := s.db.Query(`SELECT id FROM held_sets WHERE state='held' AND due_at<=? ORDER BY due_at,id`, now.Unix())
	if err != nil {
		return nil, next, err
	}
	for rows.Next() {
		var id string
		if err := rows.Scan(&id); err != nil {
			rows.Close()
			return nil, next, err
		}
		due = append(due, id)
	}
	err = rows.Err()
	rows.Close()
	if err != nil {
		return nil, next, err
	}
	var at sql.NullInt64
	if err := s.db.QueryRow(`SELECT min(due_at) FROM held_sets WHERE state='held' AND due_at>?`, now.Unix()).Scan(&at); err != nil || !at.Valid {
		return due, next, err
	}
	return due, time.Unix(at.Int64, 0), nil
}

// scheduler releases due sets: one timer on the earliest due time, woken by
// changes, like the notifier.
type scheduler struct {
	h     *Hub
	wakeC chan struct{}
	now   func() time.Time
}

// scheduleClockCheck bounds one wait, so a corrected system clock is noticed.
const scheduleClockCheck = 10 * time.Minute

func newScheduler(h *Hub) *scheduler {
	return &scheduler{h: h, wakeC: make(chan struct{}, 1), now: time.Now}
}

func (c *scheduler) wake() {
	select {
	case c.wakeC <- struct{}{}:
	default:
	}
}

func (c *scheduler) run(ctx context.Context) {
	for {
		next, err := c.round(ctx)
		if err != nil {
			c.h.cfg.Logf("scheduled messages: %v", err)
			next = c.now().Add(time.Minute) // a failure repeating does not spin
		}
		var due <-chan time.Time
		var timer *time.Timer
		if !next.IsZero() {
			timer = time.NewTimer(min(scheduleClockCheck, max(0, next.Sub(c.now()))))
			due = timer.C
		}
		select {
		case <-ctx.Done():
		case <-c.wakeC:
		case <-due:
		}
		if timer != nil {
			timer.Stop()
		}
		if ctx.Err() != nil {
			return
		}
	}
}

// round releases every due set and returns the next due time (zero: none).
// One that fails does not hold back the others.
func (c *scheduler) round(ctx context.Context) (time.Time, error) {
	due, next, err := c.h.store.dueSchedules(c.now())
	if err != nil {
		return next, err
	}
	var failed error
	for _, id := range due {
		if ctx.Err() != nil {
			break
		}
		out, err := c.h.store.releaseSchedule(id, c.now())
		if err != nil {
			failed = errors.Join(failed, err)
			continue
		}
		c.h.stats.Messages.Add(int64(out.sent))
		for _, address := range out.notify {
			c.h.streams.notify(address)
		}
		if out.attn {
			c.h.notifier.wake()
		}
		if out.android {
			c.h.signalAndroid()
		}
	}
	return next, failed
}

func (h *Hub) writeScheduleError(w http.ResponseWriter, err error) {
	switch {
	case errors.Is(err, errScheduleForbidden):
		writeError(w, http.StatusForbidden, "", err.Error())
	case errors.Is(err, errNotFound):
		writeError(w, http.StatusNotFound, "", "unknown scheduled message or recipient")
	case errors.Is(err, errRecipientRevoked):
		writeError(w, http.StatusForbidden, protocol.CodeRecipientRevoked, err.Error())
	case errors.Is(err, errGroupStale):
		writeError(w, http.StatusConflict, protocol.CodeScheduleGroup, "the group changed; seal the scheduled message again")
	case errors.Is(err, errScheduleChanged):
		writeError(w, http.StatusConflict, protocol.CodeScheduleChanged, err.Error())
	case errors.Is(err, errIDConflict), errors.Is(err, errBlobNotReady), errors.Is(err, errScheduleCopies):
		writeError(w, http.StatusConflict, "", err.Error())
	case errors.Is(err, errScheduleLimit):
		writeError(w, http.StatusTooManyRequests, "", err.Error())
	default:
		h.cfg.Logf("scheduled message: %v", err)
		writeError(w, http.StatusInternalServerError, "", "storage error")
	}
}

func schedulable(kind string, view bool) bool {
	return kind == envelope.KindMessage || !view && (kind == envelope.KindQuestion || kind == envelope.KindTask)
}

func (h *Hub) handleScheduleCopies(w http.ResponseWriter, r *http.Request) {
	caller, body, ok := h.authenticateBody(w, r)
	if !ok {
		return
	}
	id := r.PathValue("id")
	rev, err := strconv.ParseInt(r.URL.Query().Get("rev"), 10, 64)
	var req protocol.ScheduleCopies
	if err != nil || rev < 1 || !protocol.ValidID(id) || decodeStrict(body, &req) != nil || len(req.Copies) == 0 || len(req.Copies) > protocol.MaxScheduleCopies {
		writeError(w, http.StatusBadRequest, "", "malformed scheduled copies")
		return
	}
	sender, err := h.store.agent(caller)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "", "storage error")
		return
	}
	copies := make([]stagedCopy, 0, len(req.Copies))
	for _, c := range req.Copies {
		s := stagedCopy{view: c.View}
		// Only what a person sends waits here: a message, or a question or task
		// for an agent, whose own side still decides whether it runs. An agent's
		// answer or result is never timed, and nothing is bound to a running
		// session.
		if decodeStrict(c.Envelope, &s.env) != nil || s.env.From != caller || s.env.To == caller || !protocol.ValidID(s.env.ID) || !schedulable(s.env.Kind, s.view) || s.env.Session != "" || s.env.Fallback ||
			s.view && (len(s.env.Blobs) != 0 || s.env.Attn) {
			writeError(w, http.StatusBadRequest, "", "only a message, question or task of this device can be scheduled")
			return
		}
		if err := s.env.VerifySig(sender.Public.SignKey); err != nil {
			writeError(w, http.StatusBadRequest, "", err.Error())
			return
		}
		s.canonical, _ = json.Marshal(s.env)
		copies = append(copies, s)
	}
	if err := h.store.stageSchedule(caller, id, rev, r.URL.Query().Get("first") == "1", copies, time.Now()); err != nil {
		h.writeScheduleError(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (h *Hub) handleScheduleCommit(w http.ResponseWriter, r *http.Request) {
	caller, body, ok := h.authenticateBody(w, r)
	if !ok {
		return
	}
	id := r.PathValue("id")
	var c protocol.ScheduleCommit
	if !protocol.ValidID(id) || decodeStrict(body, &c) != nil || c.Valid() != nil {
		writeError(w, http.StatusBadRequest, "", "malformed scheduled message")
		return
	}
	set, err := h.store.commitSchedule(caller, id, c, h.RealmID(), time.Now())
	if err != nil {
		h.writeScheduleError(w, err)
		return
	}
	h.schedulesChanged(set.person)
	writeJSON(w, http.StatusOK, set.Schedule)
}

func (h *Hub) handleScheduleGet(w http.ResponseWriter, r *http.Request) {
	caller, ok := h.authenticate(w, r)
	if !ok {
		return
	}
	d, err := h.store.schedule(caller, r.PathValue("id"))
	if err != nil {
		h.writeScheduleError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, d)
}

func (h *Hub) handleScheduleCancel(w http.ResponseWriter, r *http.Request) {
	caller, ok := h.authenticate(w, r)
	if !ok {
		return
	}
	rev, err := strconv.ParseInt(r.URL.Query().Get("rev"), 10, 64)
	if err != nil {
		writeError(w, http.StatusBadRequest, "", "name the revision to cancel")
		return
	}
	set, err := h.store.cancelSchedule(caller, r.PathValue("id"), rev, time.Now())
	if err != nil {
		h.writeScheduleError(w, err)
		return
	}
	h.schedulesChanged(set.person)
	writeJSON(w, http.StatusOK, set.Schedule)
}

// schedulesChanged tells the person's connected devices and the scheduler.
func (h *Hub) schedulesChanged(person string) {
	h.scheduler.wake()
	tx, err := h.store.db.Begin()
	if err != nil {
		return
	}
	devices, err := personDevices(tx, person)
	tx.Rollback()
	if err != nil {
		h.cfg.Logf("scheduled message: %v", err)
		return
	}
	for _, address := range devices {
		h.streams.notify(address)
	}
}
