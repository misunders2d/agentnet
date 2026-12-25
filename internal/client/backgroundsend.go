package client

import (
	"context"
	"database/sql"
	"errors"
	"sync"
	"time"

	"github.com/misunders2d/agentnet/internal/protocol"
)

type queuedSendKey struct{}
type scheduledDispatchKey struct{}

var ErrSendAlreadyKept = errors.New("this send is already kept here")

// WithQueuedSend is a local caller's choice to return after durable storage.
// id correlates that caller's optimistic turn; it grants no received authority.
// Existing CLI sends retain their immediate delivery/receipt behavior.
func WithQueuedSend(ctx context.Context, id string) context.Context {
	if id == "" {
		id = protocol.NewID()
	}
	return context.WithValue(ctx, queuedSendKey{}, id)
}
func queuedSend(ctx context.Context) bool { return ctx.Value(queuedSendKey{}) != nil }
func sendID(ctx context.Context) (string, error) {
	if id, ok := ctx.Value(proposalSendIDKey{}).(string); ok {
		return id, nil
	}
	if id, ok := ctx.Value(queuedSendKey{}).(string); ok {
		if !protocol.ValidID(id) {
			return "", errors.New("invalid local send id")
		}
		return id, nil
	}
	return protocol.NewID(), nil
}

type backgroundPosts struct {
	sync.Mutex
	done          chan struct{}
	cancel        context.CancelFunc
	archiveParent context.Context // latest stream wake, for canceled-stream handoff
	again, closed bool
}

// A send that failed transiently (no answer, 5xx, 429) is tried again soon,
// not only at the next Hub ping: 1 s after the failure, then 2 s, 4 s … up to
// sendRetryMax while sends keep failing (owner decision, October 31). A
// handover resets the wait. Nothing is scheduled while sends succeed or a
// copy only waits on its own gate, so an idle daemon still makes no
// requests; one pending wake covers every queued copy.
const sendRetryMax = 45 * time.Second // the stream's reconnect cap

type sendRetry struct {
	sync.Mutex
	timer        *time.Timer
	wait         time.Duration
	running      bool // a daemon run is current; kickNow outlives it and would post alone
	closed       bool
	run          uint64 // changes at both ends, including after a timer has claimed its wake
	timerSerial  uint64
	readerSerial uint64
	readers      map[string]chainWait

	pace       *time.Timer // this run's paced history wake, the earliest asked (kickAfter)
	paceAt     time.Time
	paceSerial uint64
}

// disarm stops this run's wakes. The caller holds the lock.
func (r *sendRetry) disarm() {
	if r.timer != nil {
		r.timer.Stop()
		r.timer = nil
	}
	if r.pace != nil {
		r.pace.Stop()
		r.pace = nil
	}
	for _, wait := range r.readers {
		if wait.timer != nil {
			wait.timer.Stop()
		}
	}
	r.readers = nil
}

// runs marks a daemon run current or ended; an ended run disarms its wake.
func (r *sendRetry) runs(on bool) {
	r.Lock()
	defer r.Unlock()
	r.setRun(on)
}

// setRun is called with the timer lock held.
func (r *sendRetry) setRun(on bool) {
	r.run++
	r.running, r.wait = on, 0
	if !on {
		r.disarm()
	}
}

// runTimers changes run ownership and removes the previous stream's callback
// together. A new stream installs its callback only after this run starts.
func (a *Agent) runTimers(on bool) {
	r := &a.sendRetry
	r.Lock()
	defer r.Unlock()
	a.kickMu.Lock()
	defer a.kickMu.Unlock()
	r.setRun(on)
	a.kick = nil
}

// kickRun delivers only a wake captured by this exact run.
func (a *Agent) kickRun(run uint64) {
	r := &a.sendRetry
	r.Lock()
	defer r.Unlock()
	a.kickRunLocked(run)
}

// The caller holds sendRetry. Keep run ownership and the selected stream
// fixed through the queue-only callback; it never synchronously reenters either
// lock or performs DB/network I/O. Lock order: sendRetry, then kickMu.
func (a *Agent) kickRunLocked(run uint64) {
	r := &a.sendRetry
	if !r.running || r.closed || r.run != run {
		return
	}
	a.kickMu.Lock()
	defer a.kickMu.Unlock()
	if a.kick != nil {
		a.kick()
	}
}

func (r *sendRetry) succeeded() {
	r.Lock()
	r.wait = 0
	r.Unlock()
}

func (a *Agent) retrySendSoon(err error) {
	var he *HubError
	if !transient(err) || refusedUntilUpdate(err) || errors.As(err, &he) && he.Code == codeUpdateRequired || errors.Is(err, context.Canceled) {
		return // fails the same way again, waits for the updated program, or this daemon is stopping
	}
	r := &a.sendRetry
	r.Lock()
	defer r.Unlock()
	if r.closed || !r.running || r.timer != nil {
		return
	}
	wait := max(r.wait, time.Second)
	r.wait = min(2*wait, sendRetryMax)
	r.timerSerial++
	serial := r.timerSerial
	r.timer = time.AfterFunc(wait, func() { a.retryFired(serial) })
}

func (a *Agent) retryFired(serial uint64) {
	if a.retryFiring != nil {
		a.retryFiring(serial)
	}
	r := &a.sendRetry
	r.Lock()
	if !r.running || r.closed || r.timer == nil || r.timerSerial != serial {
		r.Unlock()
		return
	}
	run := r.run
	r.timer = nil
	r.Unlock()
	if a.retryClaimed != nil {
		a.retryClaimed(serial)
	}
	a.kickRun(run)
}

// Only a wake is in memory. The encrypted outbox is the queue, including on
// crashes. Every pass uses the same retry path and durable insertion order.
// Receipts have their own lane: a backlog of acknowledgements never runs in
// front of a live post.
func (a *Agent) postOutboxBackground() {
	a.initFlushLanes()
	a.queued.wakeAll()
	select {
	case a.flushWake <- struct{}{}:
	default:
	}
	a.postReceiptsBackground()
	a.runPosts(&a.posting, func(ctx context.Context) {
		if err := a.flushOutbox(ctx, false); err != nil && ctx.Err() == nil {
			a.Logf("outbox: %v", err)
		}
	})
}

// postReceiptsBackground sends stored dispositions on the receipt lane.
func (a *Agent) postReceiptsBackground() {
	a.runPosts(&a.receipting, func(ctx context.Context) {
		if err := a.flushReceipts(ctx); err != nil && ctx.Err() == nil {
			a.Logf("receipts: %v", err)
		}
	})
}

// runPosts runs pass on p's goroutine, once more for every wake that arrived
// during a pass.
func (a *Agent) runPosts(p *backgroundPosts, pass func(context.Context)) {
	p.Lock()
	defer p.Unlock()
	if p.closed {
		return
	}
	if p.done != nil {
		p.again = true
		return
	}
	ctx, cancel := context.WithCancel(context.Background())
	p.cancel, p.done = cancel, make(chan struct{})
	done := p.done
	go func() {
		defer cancel()
		for {
			before, counted := a.store.rowChanges()
			pass(ctx)
			// Every Hub ping runs this pass. One that stored nothing must
			// not make open views rebuild (MEL-731).
			if after, ok := a.store.rowChanges(); !counted || !ok || after != before {
				a.noteStoredChange()
			}
			p.Lock()
			if p.again && !p.closed && ctx.Err() == nil {
				p.again = false
				p.Unlock()
				continue
			}
			p.done = nil
			close(done)
			p.Unlock()
			return
		}
	}()
}

func (a *Agent) stopBackgroundPosts() {
	a.sendRetry.Lock()
	a.sendRetry.closed = true
	a.sendRetry.disarm()
	a.sendRetry.Unlock()
	for _, p := range []*backgroundPosts{&a.freshReads.posts, &a.posting, &a.receipting} {
		p.Lock()
		p.closed = true
		done, cancel := p.done, p.cancel
		p.Unlock()
		if done == nil {
			continue
		}
		timer := time.NewTimer(5 * time.Second)
		select {
		case <-done:
		case <-timer.C:
			cancel() // HTTP is context-bound; stop before closing the DB/spool.
			<-done
		}
		timer.Stop()
	}
}

func (a *Agent) queuedConv(ctx context.Context, copies []outCopy, localID, lid string) ConvSent {
	sent := ConvSent{ID: localID, LID: lid, State: protocol.StateDelivered}
	if len(copies) > 0 {
		sent.ID = copies[0].env.ID
	}
	for _, c := range copies {
		cp := ConvCopy{ID: c.env.ID, To: c.env.To, State: c.state, Detail: c.why}
		if rank(cp.State) < rank(sent.State) {
			sent.State, sent.Detail = cp.State, cp.Detail
		}
		sent.Copies = append(sent.Copies, cp)
	}
	if stagingBatch(ctx) == nil { // a batch tells once, when it is stored
		a.noteStoredChange()
		a.postOutboxBackground()
	}
	return sent
}

// The caller's correlation is single-use in this store. Reusing it cannot
// mint a second set of physical envelopes, even with concurrent requests.
func (a *Agent) queuedClaim(ctx context.Context, conv string, claim func(*sql.Tx, string) error) func(*sql.Tx, string) error {
	if !queuedSend(ctx) {
		return claim
	}
	id, _ := sendID(ctx)
	return func(tx *sql.Tx, first string) error {
		var n int
		err := tx.QueryRow(`SELECT count(*) FROM (SELECT id FROM outbox WHERE id=? OR lid=? UNION ALL SELECT id FROM inbox WHERE (id=? OR lid=?) AND sender=? AND local=1)`, id, id, id, id, a.Address).Scan(&n)
		if err != nil {
			return err
		}
		if n > 0 {
			return ErrSendAlreadyKept
		}
		if dispatchID, _ := ctx.Value(scheduledDispatchKey{}).(string); dispatchID != id {
			var reserved bool
			if err := tx.QueryRow(`SELECT EXISTS(SELECT 1 FROM scheduled_sends WHERE id=?)`, id).Scan(&reserved); err != nil {
				return err
			}
			if reserved {
				return ErrScheduledIDConflict
			}
		}
		if claim != nil {
			return claim(tx, first)
		}
		return nil
	}
}
