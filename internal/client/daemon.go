package client

import (
	"bufio"
	"context"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"sync"
	"time"

	"github.com/cenkalti/backoff/v7"
	sse "github.com/tmaxmax/go-sse"

	"github.com/misunders2d/agentnet/internal/envelope"
	"github.com/misunders2d/agentnet/internal/lockfile"
	"github.com/misunders2d/agentnet/internal/notify"
	"github.com/misunders2d/agentnet/internal/protocol"
)

// newReconnectBackoff is the schedule both stream loops wait on between
// connections (github.com/cenkalti/backoff/v7): waits in [0.5 s, 1 s],
// [1, 2], [2, 4], [4, 8], [8, 16], [16, 32], then [30 s, 60 s] for good
// (0.75 s doubling, ±1/3, capped at 45 s), reset after a healthy connection.
// The library's upper edge may exceed the band by a nanosecond. It never
// returns backoff.Stop.
func newReconnectBackoff() *backoff.ExponentialBackOff {
	return &backoff.ExponentialBackOff{InitialInterval: 750 * time.Millisecond, RandomizationFactor: 1.0 / 3, Multiplier: 2, MaxInterval: 45 * time.Second}
}

// Quarantine reasons.
const (
	reasonKeyChanged = "key_changed"
	reasonInvalid    = "invalid"
)

// ErrDaemonRunning means another process holds this home's daemon lock.
var ErrDaemonRunning = errors.New("another agentnet daemon is already running")

// Run holds the push stream open until ctx ends, reconnecting with jittered
// exponential backoff. It never polls: the Hub pushes messages and sparse
// pings. A message that cannot be processed yet ends the connection; the Hub
// pushes every unacknowledged message again on the next one.
//
// Each Run is one session: a fresh session id announced to the Hub, and,
// with opts.Listen, an HTTPS listener for direct deliveries.
func (a *Agent) Run(ctx context.Context, opts RunOptions) error {
	release, err := lockfile.Acquire(filepath.Join(a.home, "daemon.lock"))
	if errors.Is(err, lockfile.ErrLocked) {
		return fmt.Errorf("%w for %s", ErrDaemonRunning, a.home)
	}
	if err != nil {
		return err
	}
	defer release()
	a.runTimers(true)
	defer a.runTimers(false) // timers and the stream callback belong to this run
	if stop, err := a.listenReadiness(opts.HumanOnly); err != nil {
		a.Logf("local daemon readiness unavailable: %v", err)
	} else {
		defer stop()
	}
	if opts.RunOrigin && !opts.HumanOnly {
		if stop, err := a.listenRunOrigin(); err != nil {
			a.Logf("run origin socket unavailable; no run is vouched for: %v", err)
		} else {
			defer stop()
		}
	}
	if err := a.CleanOpened(); err != nil { // this process alone writes there; nothing is open yet
		a.Logf("plaintext left by an earlier run: %v", err)
	}
	if n, err := a.requeueOldUpdateRefusals(); err != nil { // updaterequired.go
		a.Logf("sends an earlier program failed for an update: %v", err)
	} else if n > 0 {
		a.Logf("%d sends an earlier program failed only because the Hub required a newer AgentNet are queued again", n)
	}
	a.exe, a.canSwitch, a.prepare = opts.Executable, opts.CanSwitch, opts.PrepareSwitch
	a.update.Lock()
	a.update.pending, a.update.switching, a.update.ready = nil, nil, false
	a.update.Unlock()
	// The Hub's refusal of this build holds this daemon's requests here
	// (updaterequired.go); a start is a trigger for the automatic update.
	a.auto.install = opts.AutoUpdate
	a.autoUpdateDue()
	a.hub.gate.setHold(true)
	defer a.hub.gate.setHold(false)
	defer a.auto.runs.Wait() // after the stop below: an attempt ends with this run
	ctx, stopRun := context.WithCancel(ctx)
	defer func() {
		stopRun()
		a.joinArchiveRun()
	}()
	a.stopRun = stopRun
	// Publish immutable callbacks before any worker can read them, including
	// a review already waiting when this run starts.
	a.openConv, a.openPage = opts.OpenConv, opts.OpenPage
	a.nativeNotify, a.nativeNotifyContent = opts.Notify, opts.NotifyContent
	a.nativeNotifyPreviewDefault = opts.NotifyPreviewDefault
	a.publishNativePreviewHost(opts)
	a.loadNotificationSound()
	if !opts.HumanOnly {
		stopWorker, err := a.startWorker(ctx)
		if err != nil {
			return a.startFailed(err)
		}
		defer stopWorker()
	}
	if opts.HumanOnly && a.hasNativeNotifier() {
		// Observe the existing review projection without starting any executor.
		a.notifyTried = nil
		reviewCtx, stopReview := context.WithCancel(ctx)
		reviewDone := make(chan struct{})
		go func() {
			defer close(reviewDone)
			for {
				_, next := a.Changed()
				a.notifyReview()
				select {
				case <-reviewCtx.Done():
					return
				case <-next:
				}
			}
		}()
		defer func() { stopReview(); <-reviewDone }()
	}
	awayCtx, stopAway := context.WithCancel(ctx)
	a.readerAwayCtx.Store(&awayCtx)
	defer func() { stopAway(); a.readerAwayCtx.Store(nil); a.readerAway.Wait() }()
	alertCtx, stopAlerts := context.WithCancel(ctx)
	alertsDone := make(chan struct{})
	go func() { defer close(alertsDone); a.alertLoop(alertCtx, a.alertWake) }()
	defer func() { stopAlerts(); <-alertsDone }()
	statusCtx, stopStatuses := context.WithCancel(ctx)
	statusDone := make(chan struct{})
	go func() { defer close(statusDone); a.statusLoop(statusCtx) }() // statuses due, from this run or an earlier process (headless.go)
	defer func() { stopStatuses(); <-statusDone }()
	a.driveQueuedSends() // accepted before a restart: same id, never a second send
	remindCtx, stopRemind := context.WithCancel(ctx)
	remindDone := make(chan struct{})
	go func() { defer close(remindDone); a.remindLoop(remindCtx) }()
	defer func() { stopRemind(); <-remindDone }()
	eraseCtx, stopErase := context.WithCancel(ctx)
	eraseDone := make(chan struct{})
	go func() { defer close(eraseDone); a.eraseLoop(eraseCtx) }() // convclear.go
	defer func() { stopErase(); <-eraseDone }()
	if opts.Owned != nil {
		stopOwned, err := opts.Owned()
		if err != nil {
			return a.startFailed(err)
		}
		defer stopOwned()
	}

	ad := protocol.SessionAd{Address: a.Address, Session: protocol.NewID()}
	a.session = ad.Session
	if opts.Listen != "" {
		endpoint, cert, stop, err := a.startDirect(opts, ad.Session)
		if err != nil {
			return a.startFailed(err)
		}
		defer stop()
		ad.Endpoint, ad.CertPEM = endpoint, cert
	}
	// Everything local is up: only now does an update this start completes
	// count as done, and only now are new requests looked at.
	a.settleUpdate()
	protocol.SignAd(&ad, a.id.Sign)
	a.adQuery = "?ad=" + ad.Encode()
	a.Logf("session %s#%s", a.Address, ad.Session)
	reconnect := newReconnectBackoff()
	reconnect.Reset()
	stopped := func() error { // ctx ended: a stop, or a switch for an update
		if r := a.UpdateSwitching(); r != nil {
			return &RestartForUpdate{Request: *r}
		}
		return nil
	}
	if a.LinkState().State == LinkPending {
		// This device joined to be linked: it is no member until its person
		// approves it on their other device; it waits on its only stream.
		a.Logf("waiting for approval of this device on %s", a.LinkState().Approver)
		if _, err := a.awaitLink(ctx, a.adQuery, ad.Session); err != nil { // this run's own session
			if ctx.Err() != nil {
				return stopped()
			}
			return err
		}
		a.Logf("this device is linked to its person")
	}
	a.sweepSelfConsent(ctx) // invites of this person's own agents still waiting here (participation.go)
	for {
		healthy, err := a.streamOnce(ctx)
		if ctx.Err() != nil {
			return stopped()
		}
		if errors.Is(err, ErrRevoked) || errors.Is(err, ErrLinkRefused) || errors.Is(err, ErrLinkExpired) {
			return err // the Hub ended this agent: reconnecting cannot help
		}
		if healthy {
			reconnect.Reset()
		}
		wait := reconnect.NextBackOff()
		a.Logf("hub stream ended (%v); reconnecting in %s", err, wait.Round(time.Millisecond))
		select {
		case <-ctx.Done():
			return stopped()
		case <-a.networkWake:
			reconnect.Reset()
		case <-time.After(wait):
		}
	}
}

// streamOnce runs one push connection. healthy reports that the Hub accepted
// it and every pushed message was processed, so the caller can reset backoff.
func (a *Agent) streamOnce(ctx context.Context) (healthy bool, err error) {
	ctx, cancel := context.WithCancel(ctx)
	defer cancel()
	cursor, _ := a.store.config("receipt_cursor")
	seq, _ := strconv.ParseInt(cursor, 10, 64)
	if seq < 0 {
		seq = 0
	}
	req, err := a.hub.request(ctx, "GET", "/v1/stream"+a.adQuery+"&receipts="+strconv.FormatInt(seq, 10)+"&teams=2&legacy_teams=3&"+protocol.StreamRecentCatchup+"=recent", nil)
	if err != nil {
		return false, err
	}
	req.Header.Set("Accept", "text/event-stream")
	generation := a.hub.connectionGeneration()
	resp, err := a.hub.sendRequest(req)
	if err != nil {
		return false, err
	}
	defer resp.Body.Close()
	if err := a.hub.check(resp); err != nil {
		return false, err
	}
	a.Logf("connected to hub as %s", a.Address)
	a.streamConnected.Store(true)
	defer a.streamConnected.Store(false)
	a.membersConnected(resp.Header)
	defer a.membersDisconnected()
	a.teamsConnected(resp.Header) // teams.go: whether this relay pushes the team directory
	defer a.teamsDisconnected()
	a.typingConnected(resp.Header)
	defer a.typingDisconnected()
	a.convWork.due(convPublish | convRetry | convRelease | convHistory | convServe | convFetch) // a new connection: publish, then look again
	a.freshReads.due.Store(true)                                                                // read marks made while offline
	a.wakeStatus()                                                                              // statuses that could not reach the Hub before
	a.groupWork.recover.Store(true)                                                             // and replay group journal records not yet published (groups.go)

	// Three missed pings mean the connection is dead even if TCP has not noticed.
	touch, stopWatchdog := a.hub.streamWatchdog(generation, 3*a.heartbeat, cancel)
	defer stopWatchdog()

	// One worker retries queued sends and receipts, so a large upload never
	// delays reading the stream (pings, acks, incoming messages).
	kick := make(chan struct{}, 1)
	workerDone := make(chan struct{})
	go func() {
		defer close(workerDone)
		for {
			select {
			case <-ctx.Done():
				return
			case <-kick:
				a.sync(ctx)
			}
		}
	}()
	defer func() { cancel(); <-workerDone }()
	if a.held.connected(resp.Header) {
		schedulesDone := make(chan struct{})
		go func() { defer close(schedulesDone); a.scheduleLoop(ctx) }()
		defer func() { cancel(); <-schedulesDone }()
	}
	a.kickMu.Lock()
	a.kick = func() {
		a.postFreshReads()
		a.postOutboxBackground() // ACKs/live turns progress while bulk upkeep is blocked
		a.postArchiveBackground(ctx)
		select {
		case kick <- struct{}{}:
		default: // a retry pass is already pending
		}
	}
	a.kickMu.Unlock()
	a.kick()

	return a.readDeliveryStream(ctx, resp.Body, touch)
}

// readStream parses the push stream body with go-sse and hands each event
// to dispatch in order, synchronously, calling idle (when given) whenever
// nothing more has been read yet and before it returns; a dispatch or idle
// error ends the stream as
// unhealthy (the Hub redelivers). It returns (true, io.EOF) when the Hub
// closed the stream, and (true, err) for a read error. touch is called on
// every read that brings bytes, comments and keepalives included, so the
// caller's watchdog sees the connection alive.
//
// The bound is per EVENT: go-sse's scanner token is one whole event (all
// its lines up to the blank line; parser.splitFunc), so MaxEventSize caps an
// event's bytes together, however many short lines it has; the memory held
// while one event is parsed is O(streamEventLimit) (scanner buffer, the
// token's copy and the assembled data are each bounded by it), not a precise
// ceiling. One event over streamEventLimit ends the stream with an explicit
// error and nothing of it is dispatched (TestStreamBoundIsPerEvent). The Hub
// writes single-line frames and every frame type must stay under this
// limit: the member and team directories are bounded by protocol.MaxMembers
// and MaxTeams; group heads are emitted as bounded batches by the Hub.
func readStream(body io.Reader, touch func(), dispatch func(event, data string) error, idle func() error) (healthy bool, err error) {
	type read struct {
		e   sse.Event
		err error
	}
	// The body is read ahead of dispatch, so that idle can tell what is
	// already here (a page of messages) from what is still to come.
	reads := make(chan read, receivePageMax)
	done := make(chan struct{})
	defer close(done)
	go func() {
		defer close(reads)
		r := &streamBody{r: body, touch: touch}
		for e, rerr := range sse.Read(r, &sse.ReadConfig{MaxEventSize: streamEventLimit}) {
			select {
			case reads <- read{e, rerr}:
			case <-done:
				return
			}
			if rerr != nil {
				return
			}
		}
	}()
	for {
		var next read
		var ok bool
		select {
		case next, ok = <-reads:
		default:
			if idle != nil {
				if err := idle(); err != nil {
					return false, err
				}
			}
			next, ok = <-reads
		}
		if !ok || next.err != nil {
			if idle != nil {
				if err := idle(); err != nil { // what came before the end is stored
					return false, err
				}
			}
		}
		if !ok {
			return true, io.EOF
		}
		if rerr := next.err; rerr != nil {
			if errors.Is(rerr, errStreamEnd) || errors.Is(rerr, sse.ErrUnexpectedEOF) {
				return true, io.EOF // the Hub closed; an unfinished event or line is dropped
			}
			if errors.Is(rerr, bufio.ErrTooLong) {
				return true, fmt.Errorf("push stream event larger than %d bytes: %w", streamEventLimit, rerr)
			}
			return true, rerr
		}
		if err := dispatch(next.e.Type, next.e.Data); err != nil {
			return false, err
		}
	}
}

// streamEventLimit is the most one push event may take on the wire, all its
// lines together (the same 2*MaxBody the scanner allowed one line before).
const streamEventLimit = 2 * protocol.MaxBody

// errStreamEnd stands in for io.EOF beneath go-sse. sse.Read yields an
// event still being assembled when it meets a clean EOF (by design, for
// short LLM-style responses); the SSE specification says an event without
// its final blank line is not dispatched, and this daemon relies on that: a
// connection cut mid-event must not deliver half of it. Seeing any other
// error instead of EOF, sse.Read drops the partial event and reports the
// error, which readStream turns back into io.EOF.
var errStreamEnd = errors.New("stream ended")

// streamBody is the push stream's body as go-sse reads it: every read that
// brings bytes touches the watchdog, and EOF is reported as errStreamEnd.
type streamBody struct {
	r     io.Reader
	touch func()
}

func (b *streamBody) Read(p []byte) (int, error) {
	n, err := b.r.Read(p)
	if n > 0 && b.touch != nil {
		b.touch()
	}
	if err == io.EOF {
		err = errStreamEnd
	}
	return n, err
}

// sync retries queued sends and unsent receipts. The stream's worker runs it
// on connect and on each Hub ping, so retries ride on existing traffic
// instead of a poll loop; a send that just failed transiently also wakes it
// after a short backoff (retrySendSoon, backgroundsend.go).
func (a *Agent) sync(ctx context.Context) {
	if a.hub.gate.holding() {
		// The Hub refuses this build (updaterequired.go): it still takes
		// receipts and the answers and results of admitted work; the rest
		// waits for the program it serves.
		a.postReceiptsBackground()
		if err := a.FlushOutbox(ctx); err != nil {
			a.Logf("outbox: %v", err)
		}
		return
	}
	// Start live sends and receipts on their own lanes so the newest
	// history page can advance while acknowledgements drain.
	a.postOutboxBackground()
	// Give queued inert copies a turn before preparing more history. Empty
	// wakes use the existing pending-state index instead of handover scans.
	var queuedSync bool
	if err := a.store.db.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM outbox WHERE state=? AND sub IN `+syncSubs+` AND replication_live=0 LIMIT 1)`, stateQueued).Scan(&queuedSync); err != nil {
		a.Logf("outbox: %v", err)
	} else if queuedSync {
		if err := a.flushLane(ctx, false, true); err != nil {
			a.Logf("outbox: %v", err)
		}
	}
	a.convSync(ctx)  // only what an event made due: no request otherwise
	a.syncTeams(ctx) // team references queued by the stream, verified and pinned (teams.go)
	a.groupSync(ctx) // group journal: pending publications first, then heads the stream said changed (convgroup.go)
	// The last bounded producer page may stage new archive children without
	// requesting another upkeep turn. Wake after its durable commit as well
	// as before upkeep, so that page does not depend on an unrelated event.
	a.postArchiveBackground(ctx)
	if err := a.FlushOutbox(ctx); err != nil {
		a.Logf("outbox: %v", err)
	}
	a.postReceiptsBackground() // dispositions the upkeep above stored
}

func (a *Agent) dispatch(ctx context.Context, event, data string) error {
	switch event {
	case "members", "message", "receipt":
		a.updateServed(event) // sent only to a device the Hub serves (updaterequired.go)
	}
	switch event {
	case "device_admin":
		return a.onDeviceAdminNotice([]byte(data))
	case "relay_storage":
		return a.onRelayStorageAlert([]byte(data))
	case "receipt":
		if receipt, valid := a.decodeReceipt(data); valid {
			return a.receiveReceiptPage([]protocol.ReceiptEvent{receipt})
		}
		return nil
	case "message":
		var env envelope.Envelope
		if err := json.Unmarshal([]byte(data), &env); err != nil {
			return a.quarantineUndecodable(ctx, []byte(data))
		}
		if err := a.storeReceived(ctx, env); err != nil {
			return errors.Join(errors.New("message "+env.ID+" not processed yet"), err)
		}
		// Persist in stream order, but let the existing sync worker send the
		// receipt. A slow receipt POST must not stop incoming turns or pings.
		a.kickNow()
	case "release":
		// The Hub operator's recommended client version: saved, then the
		// worker is woken to tell the person (never on this reader).
		if err := a.saveRelease([]byte(data)); err != nil {
			a.Logf("release announcement ignored: %v", err)
		} else {
			a.autoUpdateDue() // a newer release is installed (autoupdate.go)
			a.wakeWorker()
		}
	case "update_required":
		// The Hub serves this device again only once it runs a newer
		// AgentNet; it holds this stream with pings only (updaterequired.go).
		a.onUpdateRequiredEvent([]byte(data))
	case "members":
		a.onMembers([]byte(data)) // the Hub's member list (members.go)
	case "signal":
		a.onSignal([]byte(data)) // live typing only: no inbox, receipt or worker
	case "teams":
		a.onTeams([]byte(data)) // the Hub's team directory (teams.go): references queued, verified by the sync worker
	case "groups":
		a.onGroupHeads([]byte(data)) // the caller's group journal heads (convgroup.go): noted, fetched by the sync worker
	case "schedules":
		a.onSchedules([]byte(data)) // what the relay holds for this person (heldschedule.go)
	case "link":
		a.onLinkEvent([]byte(data)) // a device asks to join this person (link.go)
	case "ping":
		a.wakeWorker()
		a.wakeStatus()
		// Prove this connection is alive; the Hub drops unanswered streams.
		var ping protocol.PingAck
		if err := json.Unmarshal([]byte(data), &ping); err == nil && ping.Conn != "" {
			// Not on this goroutine: a held acknowledgement would hold every message.
			go func() {
				if err := a.hub.do(ctx, "POST", "/v1/stream/ack", ping, nil); err != nil && ctx.Err() == nil {
					a.Logf("ping ack: %v", err)
				}
			}()
		}
		a.kickNow() // nil between runs (runTimers)
	}
	return nil
}

// quarantineUndecodable holds a malformed envelope under its id, if it has
// one, and reports it quarantined so the Hub stops redelivering it.
func (a *Agent) quarantineUndecodable(ctx context.Context, raw []byte) error {
	var head struct{ ID, From string }
	if json.Unmarshal(raw, &head) != nil || head.ID == "" {
		a.Logf("dropping undecodable push event without an id")
		return nil
	}
	a.Logf("message %s is malformed; quarantined", head.ID)
	if err := a.store.quarantineDiagnostic(head.ID, head.From, reasonInvalid, raw, "malformed envelope", ""); err != nil {
		return err
	}
	a.kickNow()
	return nil
}

// accept verifies, decrypts and persists one envelope, then sends its receipt:
// delivered for a verified message, quarantined for one that failed
// verification (so a hostile or broken sender cannot wedge the mailbox).
// Transient failures return an error before any receipt.
func (a *Agent) accept(ctx context.Context, env envelope.Envelope) error {
	if err := a.storeReceived(ctx, env); err != nil {
		return err
	}
	return a.flushReceipts(ctx)
}

// storeReceived retains the durable disposition before a receipt is sent.
// The stream queues receipts; other callers retain their synchronous path.
func (a *Agent) storeReceived(ctx context.Context, env envelope.Envelope) error {
	ctx = withRelayIngress(ctx, env.ID)
	budget := admitChainBudget
	if a.chainWaiting(readerAsks) {
		budget = 0 // the relay just did not answer: nothing here waits for it until the next look
	}
	ctx = withReaderBudget(ctx, time.Now().Add(budget))
	seen, err := a.store.seen(env.ID)
	if err != nil {
		return err
	}
	if seen {
		// Only an actual byte-identical relay redelivery can upgrade a saved
		// hold from direct/legacy ingress. Never infer provenance by ID alone.
		raw, e := json.Marshal(env)
		if e != nil {
			return e
		}
		if _, e = a.store.db.ExecContext(ctx, `UPDATE quarantine SET relay_ingress=1 WHERE id=? AND envelope=? AND relay_ingress=0`, env.ID, string(raw)); e != nil {
			return e
		}
		var imported int
		if err = a.store.db.QueryRow(`SELECT count(*) FROM history_archive_children WHERE id=?`, env.ID).Scan(&imported); err != nil {
			return err
		}
		if imported != 0 {
			// An imported child has no relay custody until it actually arrives
			// on this transport. Validate that arrival before enabling its ACK.
			source, pending, found, e := a.store.peer(env.From)
			if e != nil {
				return e
			}
			if !found || pending != nil {
				return errors.New("archived duplicate source is not trusted")
			}
			var storedHash string
			if e = a.store.db.QueryRow(`SELECT wire_sha256 FROM history_archive_children WHERE id=?`, env.ID).Scan(&storedHash); e != nil {
				return e
			}
			raw, e := json.Marshal(env)
			if e != nil {
				return e
			}
			if fmt.Sprintf("%x", sha256.Sum256(raw)) != storedHash {
				return errors.New("archived duplicate ciphertext differs from retained child")
			}
			if _, e = envelope.Open(env, a.id, a.Address, source); e != nil {
				return e
			}
			if _, e = a.store.db.Exec(`DELETE FROM history_archive_children WHERE id=?`, env.ID); e != nil {
				return e
			}
		}
		return a.store.resendReceipt(env.ID)
	}
	page := receivingPage(ctx)
	staged := len(page.staged())
	if err = a.verifyAndStore(ctx, env); err != nil {
		return a.admissionFailed(ctx, env, err)
	}
	if len(page.staged()) == staged { // a staged turn's count clears once its page is stored (storePage)
		a.receiveFails.clear(env.ID)
	}
	return nil
}

// receiveAttempts bounds how often one conversation message may fail with a
// transient error before it is set aside instead of ending the push stream.
const receiveAttempts = 5

// receiveFailures counts consecutive transient admission failures per
// envelope in this process (bounded; a new run starts the count again).
type receiveFailures struct {
	mu sync.Mutex
	n  map[string]int
}

func (f *receiveFailures) note(id string) int {
	f.mu.Lock()
	defer f.mu.Unlock()
	if f.n == nil || len(f.n) >= 256 {
		f.n = map[string]int{}
	}
	f.n[id]++
	return f.n[id]
}

func (f *receiveFailures) clear(id string) {
	f.mu.Lock()
	defer f.mu.Unlock()
	delete(f.n, id)
}

// admissionFailed decides what a failed admission does to the push stream.
// An error ends it only when receiving the same message again may succeed
// (transient): the Hub then pushes the message again, unacknowledged. Any
// other error, and a conversation message that failed transiently
// receiveAttempts times in a row, is held in the quarantine with a
// quarantined receipt instead: a conversation message for pending proof,
// looked at again with new evidence (retryProof), any other as invalid. A
// message that can never be admitted must not stay first in the queue: the
// device would receive nothing from anyone after it. The Hub refusing this
// build until it is updated is never counted against a message: it stays in
// custody (the stream of a refused device pushes nothing) until the update.
func (a *Agent) admissionFailed(ctx context.Context, env envelope.Envelope, err error) error {
	if ctx.Err() != nil {
		return err // stopping: not this message's failure
	}
	if seen, e := a.store.seen(env.ID); e != nil || seen {
		return e // its disposition is stored (a hold, or a commit before the error); its receipt follows
	}
	if refusedUntilUpdate(err) {
		return err // it waits in the Hub's custody for the update; never counted against it
	}
	conv := false
	if sender, _, found, e := a.store.peer(env.From); e == nil && found {
		in, e := envelope.Open(env, a.id, a.Address, sender)
		conv = e == nil && (in.V == envelope.Version2 || in.V == envelope.Version3)
	}
	// The relay did not answer within the reader's budget: this message waits
	// held, with those behind it free to come in. Which of them need the relay
	// wait with it until the next look (readerWaits); it is looked at again away
	// from the stream, with no budget.
	canRetry := transient(err)
	storageRetry := conv && canRetry && transientStorage(err)
	relayLate := conv && canRetry && !storageRetry && readerBudgetSpent(ctx)
	if canRetry && !relayLate && (!conv || a.receiveFails.note(env.ID) < receiveAttempts) {
		return err
	}
	if relayLate {
		a.readerWaits()
	}
	a.receiveFails.clear(env.ID)
	reason := reasonInvalid
	if conv {
		reason = reasonProof
	}
	a.Logf("message %s from %s held (%s): admission failed: %v", env.ID, env.From, reason, err)
	if e := a.holdDiagnostic(ctx, env, reason, "admission failed"); e != nil {
		return errors.Join(err, e)
	}
	if storageRetry {
		a.convWork.due(convRetryHeld) // retry the durable hold without waiting for new proof
	}
	a.kickNow() // its quarantined receipt
	return nil
}

// Receipts go in pages, as TDLib acknowledges up to 100 ids at a time
// (mtproto/SessionConnection.cpp MAX_UNACKED_PACKETS): each page is sent,
// then marked acknowledged in one transaction. Old Hubs and attachment
// instructions still use up to receiptLanes individual requests at once.
const receiptLanes = 8

// flushReceipts sends every stored disposition the Hub has not acknowledged.
func (a *Agent) flushReceipts(ctx context.Context) error {
	a.receiptOnce.Do(func() { a.receiptLock = make(chan struct{}, 1) })
	select {
	case a.receiptLock <- struct{}{}:
	case <-ctx.Done():
		return ctx.Err()
	}
	defer func() { <-a.receiptLock }()
	pending, err := a.store.unsentReceipts()
	if err != nil {
		return err
	}
	if len(pending) > protocol.MaxAckPage {
		ctx = withRoundTrips(ctx) // reuse the capability lookup even without a stream
	}
	for page := range slices.Chunk(pending, protocol.MaxAckPage) {
		acked, err := a.ackPage(ctx, page)
		if e := a.store.markAcked(acked...); err == nil {
			err = e
		}
		if err != nil {
			return err // the next pass sends the rest
		}
	}
	return nil
}

// A retained file or a quarantined message must not turn the whole page
// into individual requests. Keep one local commit for the successful rows.
func (a *Agent) ackPage(ctx context.Context, page []receipt) ([]receipt, error) {
	if len(page) < 2 || !slices.ContainsFunc(page, func(r receipt) bool { return r.attachments == "" }) {
		return a.ackIndividually(ctx, page)
	}
	if features, _ := a.relayFeatures(ctx); !slices.Contains(features, protocol.FeatureAckPage) {
		return a.ackIndividually(ctx, page)
	}
	if !slices.ContainsFunc(page, func(r receipt) bool { return r.attachments != "" || r.state != page[0].state }) {
		return a.ackGroup(ctx, page)
	}
	var delivered, held, files, acked []receipt
	for _, r := range page {
		switch {
		case r.attachments != "":
			files = append(files, r)
		case r.state == protocol.StateQuarantined:
			held = append(held, r)
		default:
			delivered = append(delivered, r)
		}
	}
	for _, group := range [][]receipt{delivered, held, files} {
		if len(group) == 0 {
			continue
		}
		done, err := a.ackGroup(ctx, group)
		acked = append(acked, done...)
		if err != nil {
			return acked, err
		}
	}
	return acked, nil
}

// One signed request covers an ordinary same-state group. Never infer
// acceptance of other IDs from the first one's status after a Hub downgrade.
func (a *Agent) ackGroup(ctx context.Context, page []receipt) ([]receipt, error) {
	if len(page) > 1 && page[0].attachments == "" {
		ids := make([]string, len(page))
		for i, r := range page {
			ids[i] = r.id
		}
		req := protocol.AckRequest{State: page[0].state, Also: ids[1:]}
		var result protocol.AckPageResult
		err := a.hub.do(ctx, "POST", "/v1/messages/"+url.PathEscape(ids[0])+"/ack", req, &result)
		if err == nil && slices.Equal(result.Processed, ids) {
			return page, nil
		}
		var he *HubError
		if err != nil && !(errors.As(err, &he) && (he.Status == http.StatusBadRequest || he.Status == http.StatusNotFound)) {
			return nil, err
		}
		// The endpoint may have reverted to handling just one ID.
	}
	return a.ackIndividually(ctx, page)
}

func (a *Agent) ackIndividually(ctx context.Context, page []receipt) ([]receipt, error) {
	ctx, cancel := context.WithCancel(ctx)
	defer cancel()
	var (
		wg    sync.WaitGroup
		mu    sync.Mutex
		acked []receipt
		first error
	)
	lanes := make(chan struct{}, receiptLanes)
	for _, r := range page {
		select {
		case lanes <- struct{}{}:
		case <-ctx.Done():
		}
		if ctx.Err() != nil {
			break // the first failure stops the rest
		}
		wg.Go(func() {
			defer func() { <-lanes }()
			path := "/v1/messages/" + url.PathEscape(r.id) + "/ack"
			if r.attachments != "" { // an older Hub ignores it: an ordinary ack
				path += "?" + protocol.AckAttachmentsQuery + "=" + r.attachments
			}
			err := a.hub.do(ctx, "POST", path, protocol.AckRequest{State: r.state}, nil)
			var he *HubError
			if errors.As(err, &he) && he.Status == 404 {
				err = nil // the Hub no longer holds it; nothing to report
			}
			mu.Lock()
			defer mu.Unlock()
			if err == nil {
				acked = append(acked, r)
			} else if first == nil {
				first = err
				cancel()
			}
		})
	}
	wg.Wait()
	if first == nil {
		first = ctx.Err()
	}
	return acked, first
}

func (a *Agent) verifyAndStore(ctx context.Context, env envelope.Envelope) error {
	if env.To != a.Address {
		return a.holdDiagnostic(ctx, env, reasonInvalid, "addressed to another device")
	}
	sender, _, found, err := a.store.peer(env.From)
	if err != nil {
		return err
	}
	if !found {
		e, err := a.directory(ctx, env.From)
		if err != nil {
			if retryable(err) || transient(err) {
				return err
			}
			return a.holdDiagnostic(ctx, env, reasonInvalid, "sender key unavailable")
		}
		if e.Revoked {
			if err := a.store.endRecipient(env.From, e.Public.Fingerprint(), true); err != nil {
				return err
			}
		}
		if err := a.store.pin(e.Public); err != nil {
			return err
		}
		sender = e.Public
	}
	in, err := a.open(ctx, env, sender) // opened once if its page did (receivepage.go)
	if err == nil {
		allowed, e := a.revokedIngressAllowed(ctx, env, in, sender)
		if e != nil {
			return e
		}
		if !allowed {
			return a.holdDiagnostic(ctx, env, reasonInvalid, "sender permanently removed from this workspace")
		}
	}
	if err == nil && in.V == envelope.Version2 {
		err = a.admitConv(ctx, env, in, sender, false)
		if err == nil && !in.Replica && (in.Kind == envelope.KindQuestion || in.Kind == envelope.KindTask) {
			a.convWork.due(convRecipients)
			a.kickNow()
		}
		return err
	}
	if err == nil {
		// A blocked person's device-thread messages, questions and tasks.
		if blocked, e := a.blockedSender(in, env.From, sender); e != nil {
			return e
		} else if blocked && in.V != envelope.Version3 {
			return a.holdBlocked(ctx, env, in, sender, "message")
		}
	}
	if err == nil && in.V == envelope.Version3 {
		err = a.admitControl(ctx, env, in, sender, false)
		if err == nil && in.Conv == "" {
			a.convWork.due(convHistory)
			a.kickNow()
		}
		return err
	}
	if err == nil {
		invalid := func(why string) error { // held after it opened: its logical record is known
			raw, _ := json.Marshal(env)
			return a.store.quarantineDiagnostic(env.ID, env.From, reasonInvalid, raw, why, heldLogicalKey(in, sender.Fingerprint()), relayIngress(ctx, env.ID))
		}
		if namedAgentFields(in) {
			if err := a.checkDeviceAgent(in, sender); err != nil {
				return invalid(err.Error())
			}
		}
		if in.ReceiverRoute != nil && in.ReceiverRoute.Op != "request" {
			if err := a.receiverSetupSender(a.store.db, in, sender.Fingerprint()); err != nil {
				return invalid(err.Error())
			}
		}
		// A person grant needs verified membership before initialState, including
		// a newly linked device. A current grant refreshes its signed chain at
		// this request boundary; a Hub outage retries custody, never lends stale
		// membership authority. This is not periodic polling.
		if in.Kind == envelope.KindQuestion || in.Kind == envelope.KindTask {
			if p, e := a.personOfKey(ctx, in.From, sender); e == nil {
				var grants int
				if e = a.store.db.QueryRow(`SELECT count(*) FROM person_grants WHERE person=?`, p.info.Person).Scan(&grants); e != nil {
					return e
				}
				if grants > 0 {
					if _, e = a.refreshPerson(ctx, p.info.Person, false); e != nil {
						return e
					}
				}
			}
		}
		// The key that verified it is the evidence, not whatever is pinned
		// by the time it is stored.
		var local *envelope.Envelope
		if env.From == a.Address && sender.Fingerprint() == a.Self().Fingerprint() {
			local = &env // exact local outbox provenance is checked in the same insert transaction
		}
		if err := a.store.addReceivedInbox(in, sender.Fingerprint(), local); err != nil {
			return err
		}
		a.wakeAlerts()
		if err := a.processReceiverCatalog(in, sender.Fingerprint()); err != nil {
			return err
		}
		if !in.Replica && (in.Kind == envelope.KindQuestion || in.Kind == envelope.KindTask) {
			a.convWork.due(convRecipients)
			a.kickNow()
		}
		if !in.Replica && waitedOnKind(in.Kind) {
			a.wakeWorkerNow() // a request, or the answer or result its follow-up runs on
		} else {
			a.wakeWorker()
		}
		if in.ReceiverRoute == nil || in.ReceiverRoute.Op == "request" {
			a.noteStatus(in.ID)
			a.convWork.due(convHistory)
			a.kickNow()
		} // setup is not remote task execution
		if len(in.Attachments) > 0 {
			a.convWork.due(convFetch) // keep its files here (historyfiles.go prefetchFiles)
			a.kickNow()
		}
		return nil
	}
	// A failure may mean the sender's keys changed; hold the message until
	// the user decides to trust the new keys. If the directory cannot be
	// asked right now, retry later rather than calling the message invalid.
	e, derr := a.directory(ctx, env.From)
	if derr != nil && (retryable(derr) || transient(derr)) {
		return derr
	}
	if derr == nil && !sameKeys(sender, e.Public) {
		if err := a.store.setPending(e.Public); err != nil {
			return err
		}
		a.Logf("message %s held: keys for %s changed; run `agentnet trust %s` after verifying", env.ID, env.From, env.From)
		return a.holdDiagnostic(ctx, env, reasonKeyChanged, "")
	}
	a.Logf("message %s from %s rejected: envelope verification failed", env.ID, env.From)
	return a.holdDiagnostic(ctx, env, reasonInvalid, "envelope verification failed")
}

func (a *Agent) hold(env envelope.Envelope, reason string) error {
	return a.holdDiagnostic(context.Background(), env, reason, "")
}

func (a *Agent) holdDiagnostic(ctx context.Context, env envelope.Envelope, reason, why string) error {
	raw, _ := json.Marshal(env)
	if entry := archiveEntry(ctx, env.ID); entry != nil {
		tx, err := entry.begin(ctx, a.store)
		if err != nil {
			return err
		}
		defer tx.Rollback()
		if _, err = tx.Exec(quarantineDiagnosticInsert, env.ID, env.From, reason, string(raw), time.Now().Unix(), heldFailureCode(reason, why), "", relayIngress(ctx, env.ID)); err != nil {
			return err
		}
		return a.store.done(entry.commit(tx))
	}
	return a.store.quarantineDiagnostic(env.ID, env.From, reason, raw, why, "", relayIngress(ctx, env.ID))
}

// startWorker marks jobs a previous daemon left running as interrupted and
// starts the single worker for this home. The returned function stops it and
// waits, killing any harness it is running.
func (a *Agent) startWorker(ctx context.Context) (func(), error) {
	a.stopSurvivors() // a harness a daemon that died left running: stopped first
	if err := a.store.interruptRunning(); err != nil {
		return nil, err
	}
	if err := a.reconcileSteeringAfterStop(); err != nil {
		return nil, err
	}
	if err := a.reviewEndedSessionRequests(); err != nil {
		a.Logf("requests for ended terminal sessions: %v", err)
	}
	if stale, _ := filepath.Glob(filepath.Join(a.home, outFilePrefix+"*")); len(stale) > 0 {
		for _, f := range stale {
			os.Remove(f) // answers of jobs a previous daemon left running
		}
	}
	if err := a.cleanRuns(); err != nil { // their run folders too (runfiles.go)
		a.Logf("run folders left by an earlier run: %v", err)
	}
	a.notifyTried, a.reviewTried, a.reviewGen, a.releaseTried = nil, nil, "", "" // a new run tries failed notices once more
	a.reviewAgain.reset()
	// The stable per-handle wake avoids a startup/stop race with local commits.
	wake := a.workerWake
	// A wake from another agentnet process means it changed local state:
	// the worker looks again, and so does a messenger page; the stream's
	// worker picks up what it queued (history for a device it linked, file
	// requests) and sends it now. That includes copies a send kept waiting:
	// it read the recipient's profile before storing them, and the members
	// push that announced newer support may have come in between, spent on
	// a release pass that found nothing waiting yet; nothing else would
	// look at them again (convRelease). A wake this daemon sent itself for
	// its own work (notifyOwnWork) brings no new evidence for held messages.
	a.selfKicks.Store(0)
	stopKicks, err := listenKicks(a.home, func() {
		ownKick := a.ownKick()
		if ownKick {
			a.wakeWorker()
		} else {
			a.wakeWorkerNow() // a command (accept, resolve, send) from another process
		}
		a.wakeStatus() // a status another process noted (noteStatus)
		work := convHistory | convServe | convFetch | convRelease | convRecipients
		if ownKick {
			// Its own work was told by its store; an unscoped bump on each
			// received message made every change unscoped (GET /events
			// "scope"). Still a scoped one: a wake from another process can be
			// counted as its own (ownKick), and its rows, written through the
			// same triggers, name their scope too.
			a.changes.bumpStored()
		} else {
			a.changes.bump()
			a.store.continuityDirty.Store(true)
			a.freshReads.due.Store(true) // another process may have marked messages read
			// A local participation record shares its public scope with guests
			// now. Deferred history is swept again only when something it could
			// wait for was stored: every assistant's hook wakes this too.
			if a.convWork.storedEvidence(a) {
				work |= convRetry
			} else {
				work |= convRetryHeld
			}
			a.held.wake() // or scheduled, changed or cancelled one
		}
		a.convWork.due(work)
		// A responder or named agent was set or removed: say so.
		if !ownKick || a.agentHintStale() {
			a.convWork.due(convPublish)
		}
		a.kickNow()
	})
	if err != nil {
		// Still works: new messages and Hub pings wake the worker.
		a.Logf("local wake-up socket unavailable (%v); accept/cancel apply at the next Hub ping", err)
		stopKicks = func() {}
	} else {
		a.kicksLive.Store(true)
	}
	// A command waiting for an answer here is woken by each local change
	// (answerwait.go): it never polls.
	stopChanges, err := listenChanges(a.home, a.Changed)
	if err != nil {
		a.Logf("local change socket unavailable (%v); a command waiting for an answer returns at once", err)
		stopChanges = func() {}
	}
	ctx, cancel := context.WithCancel(ctx)
	done := make(chan struct{})
	go func() { defer close(done); a.worker(ctx, wake) }()
	// Codex chat requests an earlier daemon left queued leave the queue.
	withdrawn := make(chan struct{})
	go func() { defer close(withdrawn); a.keepWithdrawingCodexChats(ctx) }()
	marking := make(chan struct{})
	go func() { defer close(marking); a.MarkWrites(ctx) }()
	a.wakeWorker()
	return func() {
		cancel()
		<-done
		<-withdrawn
		<-marking
		a.kicksLive.Store(false)
		stopKicks()
		stopChanges()
		notify.Close()
	}, nil
}

// stopSurvivors stops the harnesses an earlier daemon left running (it
// died: on a normal stop it stops them itself), before their jobs are
// marked interrupted, so a rerun never runs beside one. Only a group still
// proven to be that run's is stopped (survivingGroup).
func (a *Agent) stopSurvivors() {
	home, err := filepath.Abs(a.home) // as the run was given it (runJob)
	if err != nil {
		home = a.home
	}
	rows, err := a.store.db.Query(`SELECT id, run_pgid, coalesce(run_start, '') FROM inbox WHERE state IN (?, ?) AND run_pgid IS NOT NULL`,
		stateRunning, stateCancelReq)
	if err != nil {
		a.Logf("runs left by an earlier daemon: %v", err)
		return
	}
	type run struct {
		id    string
		pgid  int
		start string
	}
	var runs []run
	for rows.Next() {
		var r run
		if rows.Scan(&r.id, &r.pgid, &r.start) == nil {
			runs = append(runs, r)
		}
	}
	rows.Close()
	for _, r := range runs {
		if !survivingGroup(r.pgid, r.start, home) {
			continue
		}
		if err := killGroup(r.pgid); err != nil {
			a.Logf("%s: its harness, left running by a daemon that stopped, could not be stopped (process group %d): %v", r.id, r.pgid, err)
			continue
		}
		a.Logf("%s: its harness was still running, left by a daemon that stopped (process group %d): stopped", r.id, r.pgid)
	}
}
