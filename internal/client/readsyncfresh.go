package client

import (
	"context"
	"encoding/json"
	"strings"
	"sync"
	"sync/atomic"

	"github.com/misunders2d/agentnet/internal/identity"
	"github.com/misunders2d/agentnet/internal/protocol"
)

// Marks this device just made go to this person's other devices at once, on
// the live lane. There a device that was off gets them, newest first, before
// the older messages they mark, which then arrive already read
// (apply_read_arrival). As background copies they waited for history work
// here and behind every message there: read on one laptop, dozens of
// messages stayed unread on the other for minutes (owner, December 25, 2026).
//
// Everything else stays with upkeep on the background lane (syncReadMarks): a
// newly linked device's backlog, marks another own device sent here (their
// writer sends them to everyone itself), and what does not fit below. A
// message kept unread on purpose has no age here, so such marks this device
// wrote may include older ones, at most one carrier of them at a time.
const (
	freshReadLimit  = 16 * protocol.MaxReadRefs // the newest marks one pass looks at
	freshReadWindow = 200                       // unacknowledged live carriers per device
)

// freshReads is this process's place in read_marks, whose rows are only ever
// added. Marks sent already are known by their copies, so forgetting the
// place at a restart repeats nothing.
type freshReads struct {
	due    atomic.Bool
	posts  backgroundPosts
	passes atomic.Int64 // passes started (tests: an idle wake starts none)
	pass   sync.Mutex   // one pass at a time

	mu       sync.Mutex
	placed   bool
	after    int64          // rows up to here were looked at
	received map[int64]bool // later rows that another own device sent
}

// freshReadRows are the read_marks rows one pass looks at.
type freshReadRows struct {
	after, top int64  // rows after the one, up to the other
	received   string // JSON array of the rows to leave out
	left       bool   // some marks stay for upkeep: too many, or a full window
}

// The rowid range is the whole search: +owner keeps SQLite off the primary
// key, which would read every mark of this person on each read.
var freshReadMarksPending = attentionMarksPending + ` AND m.writer=?
 UNION ALL ` + strings.Replace(plainReadsPending, "r.owner=?", "+r.owner=?", 1) + ` AND r.rowid>? AND r.rowid<=? AND r.rowid NOT IN (SELECT value FROM json_each(?))` + readMarksOrder

const freshReadWindowQuery = `SELECT count(*) FROM outbox WHERE state IN ('queued','waiting','custody') AND recipient=? AND recipient_fp=? AND sub='read-sync' AND replication_live=1`

func freshReadWindowFull(q dbq, dev identity.Public) (bool, error) {
	if revoked, err := revokedDeviceKnown(q, dev.Address, dev.Fingerprint()); err != nil || revoked {
		return true, err
	}
	var n int
	err := q.QueryRow(freshReadWindowQuery, dev.Address, dev.Fingerprint()).Scan(&n)
	return n >= freshReadWindow, err
}

// wasReceived notes rows before their transaction commits, so no pass can see
// a row without its note. notReceived takes the notes back when it did not
// commit: SQLite then gives the same rowid to the next mark, maybe made here.
func (f *freshReads) wasReceived(rows []int64) {
	f.mu.Lock()
	defer f.mu.Unlock()
	if f.received == nil {
		f.received = map[int64]bool{}
	}
	for _, row := range rows {
		f.received[row] = true
	}
}

func (f *freshReads) notReceived(rows []int64) {
	f.mu.Lock()
	defer f.mu.Unlock()
	for _, row := range rows {
		delete(f.received, row)
	}
}

// rows returns what a pass up to top looks at.
func (f *freshReads) rows(top int64) (freshReadRows, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	left := top-f.after > freshReadLimit
	if !f.placed || left {
		f.placed, f.after = true, max(top-freshReadLimit, 0)
	}
	skip := []int64{}
	for row := range f.received {
		if row > f.after {
			skip = append(skip, row)
		}
	}
	raw, err := json.Marshal(skip)
	return freshReadRows{after: f.after, top: top, received: string(raw), left: left}, err
}

func (f *freshReads) done(top int64) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.after = top
	for row := range f.received {
		if row <= top {
			delete(f.received, row)
		}
	}
}

// syncFreshReadMarks queues the marks just made here for every own human
// device, and reports whether it queued any and whether it left some to upkeep.
func (a *Agent) syncFreshReadMarks() (sealed, left bool, err error) {
	f := &a.freshReads
	f.pass.Lock()
	defer f.pass.Unlock()
	f.passes.Add(1)
	var top int64
	if err := a.store.db.QueryRow(`SELECT coalesce(max(rowid),0) FROM read_marks`).Scan(&top); err != nil {
		return false, false, err
	}
	rows, err := f.rows(top)
	if err != nil {
		return false, false, err
	}
	for more := true; more; {
		var n int
		if n, more, err = a.sealReadMarks(&rows); err != nil {
			return sealed, rows.left, err
		}
		sealed = sealed || n > 0
	}
	f.done(top)
	return sealed, rows.left, nil
}

// syncAllReadMarks is upkeep's turn: marks just made here first, so they
// never take the background lane.
func (a *Agent) syncAllReadMarks() (bool, error) {
	sealed, _, err := a.syncFreshReadMarks()
	if sealed {
		a.postOutboxBackground()
	}
	if err != nil {
		return false, err
	}
	return a.syncReadMarks()
}

// wakeFreshReads tells this process's push run, if there is one, that marks
// were made. The caller also wakes the daemon when that is another process.
func (a *Agent) wakeFreshReads() {
	a.freshReads.due.Store(true)
	a.kickNow()
}

// postFreshReads runs beside history work and uploads, never behind them. An
// idle wake finds nothing due and asks the store nothing.
func (a *Agent) postFreshReads() {
	if !a.freshReads.due.Swap(false) {
		return
	}
	a.runPosts(&a.freshReads.posts, func(ctx context.Context) {
		sealed, left, err := a.syncFreshReadMarks()
		if err != nil && ctx.Err() == nil {
			a.Logf("sending read state: %v", err)
			a.freshReads.due.Store(true) // the next wake
		}
		if sealed {
			a.postOutboxBackground()
		}
		if left {
			a.convWork.due(convHistory)
			a.kickNow()
		}
	})
}
