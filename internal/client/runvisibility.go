package client

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"io"
	"strings"
	"sync/atomic"
	"time"
)

// Silence is a notice, never a work deadline. Local timers and stored
// progress wake it; this does not poll the Hub or stop the harness.
const runStallNotice = 15 * time.Minute

type runActivity struct {
	last   atomic.Int64
	native atomic.Pointer[nativeProgress]
	step   atomic.Pointer[string] // the owner's own diagnostic (localstep.go); kept through a stall
	wake   chan struct{}
	warned bool // accessed only by the run's watcher
}

func (a *runActivity) stallDue(now time.Time) (time.Duration, bool) {
	if a.warned {
		return 0, false
	}
	remaining := runStallNotice - now.Sub(time.Unix(0, a.last.Load()))
	if remaining > 0 {
		return remaining, false
	}
	a.warned = true
	a.native.Store(nil) // output after silence cannot republish an old tool event
	return 0, true
}

func newRunActivity() *runActivity {
	a := &runActivity{wake: make(chan struct{}, 1)}
	a.last.Store(time.Now().UnixNano())
	return a
}

type activityWriter struct {
	io.Writer
	activity *runActivity
	first    func()
}

func (w activityWriter) Write(p []byte) (int, error) {
	if len(p) > 0 && w.first != nil {
		w.first() // before decoding output, which can trigger protocol writes
	}
	n, err := w.Writer.Write(p)
	if n > 0 {
		w.activity.touch(time.Now())
	}
	return n, err
}

// Native adapters report the first prompt write, after their handshakes.
// The callback is optional for adapters used outside the background worker.
type nativeInputLogKey struct{}

func noteNativeInputSent(ctx context.Context) {
	if sent, ok := ctx.Value(nativeInputLogKey{}).(func()); ok {
		sent()
	}
}

// The one-shot stdin copier uses WriteTo to deliver the prompt to the pipe.
type nativePromptReader struct {
	*strings.Reader
	sent func()
}

func (r nativePromptReader) WriteTo(w io.Writer) (int64, error) {
	n, err := r.Reader.WriteTo(w)
	if err == nil && n > 0 {
		r.sent()
	}
	return n, err
}

func (a *runActivity) touch(at time.Time) {
	stamp := at.UnixNano()
	for old := a.last.Load(); stamp > old; old = a.last.Load() {
		if a.last.CompareAndSwap(old, stamp) {
			break
		}
	}
	select {
	case a.wake <- struct{}{}:
	default:
	}
}

func runContext(ctx context.Context, timeout time.Duration) (context.Context, context.CancelFunc) {
	if timeout > 0 {
		return context.WithTimeout(ctx, timeout)
	}
	return context.WithCancel(ctx)
}

func (s *store) markRunVisibility(id string, stalled bool) (bool, error) {
	tx, err := s.db.Begin()
	if err != nil {
		return false, err
	}
	defer tx.Rollback()
	var since int64
	var current string
	if err := tx.QueryRow(`SELECT last_attempt_at,coalesce(detail,'') FROM inbox WHERE id=? AND state='running'`, id).Scan(&since, &current); errors.Is(err, sql.ErrNoRows) {
		return false, nil
	} else if err != nil {
		return false, err
	}
	detail := "Running since " + time.Unix(since, 0).UTC().Format(time.RFC3339) + ". Stop is available; nothing stops automatically unless you set a time limit."
	if current == roomWaitDetail || current == nativeInputDetail {
		return false, nil
	} // a known dependency is not unexplained silence
	if stalled {
		if strings.HasPrefix(current, "Seems stuck:") {
			return false, nil // already said, with the activity it saw
		}
		detail = fmt.Sprintf("Seems stuck: no harness output or progress for %d minutes%s. ", int64(runStallNotice/time.Minute), lastPublicActivity(current)) + detail
	}
	res, err := tx.Exec(`UPDATE inbox SET detail=?, notified=?, review_sent=0 WHERE id=? AND state='running' AND coalesce(detail,'') != ?`, detail, !stalled, id, detail)
	if err != nil {
		return false, err
	}
	n, err := res.RowsAffected()
	if err != nil {
		return false, err
	}
	if n > 0 {
		// Keep who saw the running snapshot so completion can still settle it.
		// Zero asks the next pass to refresh this recipient once.
		if _, err := tx.Exec(`UPDATE reported SET sent_at=0 WHERE item=?`, id); err != nil {
			return false, err
		}
	}
	if err := tx.Commit(); err != nil {
		return false, err
	}
	if n > 0 {
		s.changed()
	}
	return n > 0, nil
}

// lastPublicActivity names the last category, for a stall notice. A thinking
// summary or any other text is left out: review reports carry the notice.
func lastPublicActivity(detail string) string {
	label, _, _ := strings.Cut(detail, "\nReported at ")
	for k := activityWorking; k <= activityAnswer; k++ {
		if label == k.detail() {
			return " (last: " + label + ")"
		}
	}
	return ""
}

func (s *store) busyDetail(id string) (string, error) {
	var since int64
	err := s.db.QueryRow(`SELECT last_attempt_at FROM inbox WHERE state='running' AND id != ? ORDER BY last_attempt_at, id LIMIT 1`, id).Scan(&since)
	if errors.Is(err, sql.ErrNoRows) {
		return "", nil
	}
	if err != nil {
		return "", err
	}
	return fmt.Sprintf("waiting: the agent here is busy with another request since %s", time.Unix(since, 0).UTC().Format(time.RFC3339)), nil
}

func (a *Agent) noteBusyQueue() {
	busy, err := a.store.busyDetail("")
	if err != nil {
		a.Logf("queue status: %v", err)
		return
	}
	res, err := a.store.db.Exec(`UPDATE inbox SET status_due=status_due+1, detail=nullif(?, '')
		WHERE state IN ('pending','accepted') AND kind IN ('question','task') AND local=0 AND replica=0
		AND coalesce(detail,'') != ? AND (? != '' OR detail LIKE 'waiting: the agent here is busy%')`, busy, busy, busy)
	if err != nil {
		a.Logf("queue status: %v", err)
		return
	}
	if n, _ := res.RowsAffected(); n > 0 {
		a.store.changed()
		a.wakeStatus()
	}
}

func (s *store) latestRunProgress(id string) time.Time {
	var ms int64
	if s.db.QueryRow(`SELECT coalesce(max(created_ms),0) FROM outbox WHERE reply_to=? AND status='progress'`, id).Scan(&ms) != nil || ms == 0 {
		return time.Time{}
	}
	return time.UnixMilli(ms)
}

// watchRunActivity keeps output/stall bookkeeping separate from stored authority changes.
// check runs initially and on local change/worker wakes, including cross-process cancellation.
func (a *Agent) watchRunActivity(runCtx, ctx context.Context, j job, activity *runActivity, check func() bool) {
	timer := time.NewTimer(runStallNotice)
	defer timer.Stop()
	activityTimer := time.NewTimer(nativeActivityInterval)
	activityTimer.Stop()
	defer activityTimer.Stop()
	var activityC <-chan time.Time
	var reported *nativeProgress
	var retryFor *nativeProgress
	var retried bool
	var nextActivity time.Time
	var shownStep *string
	flushActivity := func() {
		p, step := activity.native.Load(), activity.step.Load()
		fresh := p != nil && !p.same(reported)
		if !fresh && step == shownStep {
			return
		}
		if fresh && !p.same(retryFor) {
			retryFor, retried = p, false
		}
		if delay := time.Until(nextActivity); delay > 0 {
			activityTimer.Reset(delay)
			activityC = activityTimer.C
			return
		}
		if step != shownStep { // a hung step emits nothing more, so a failed write is dropped only for a newer one
			if a.store.markLocalDetail(runCtx, j, *step) == nil {
				shownStep = step
			} else {
				activityTimer.Reset(nativeActivityInterval)
				activityC = activityTimer.C
			}
		}
		if !fresh {
			nextActivity = time.Now().Add(nativeActivityInterval)
			return
		}
		changed, err := a.store.markNativeProgressOutcome(runCtx, j, *p)
		nextActivity = time.Now().Add(nativeActivityInterval)
		if err != nil && !retried {
			// Retry this latest value once, using the existing coalescing timer.
			retried = true
			activityTimer.Reset(nativeActivityInterval)
			activityC = activityTimer.C
			return
		}
		reported = p
		// An unknown applied write waits for the next ordinary status wake.
		if err == nil && changed && j.Receiver == nil {
			a.wakeStatus()
		}
	}
	stallC := timer.C
	quiet := false
	_, changed := a.Changed()
	_, kicked := a.workerWakeFeed.current()
	for first := true; ; first = false {
		if first {
			a.reviewAttention(ctx)
		}
		if !first {
			select {
			case <-runCtx.Done():
				return
			case <-kicked:
				_, kicked = a.workerWakeFeed.current()
				a.noteBusyQueue()
				a.reviewAttention(ctx) // new items may arrive while a job runs
				a.notifyRelease()
			case <-changed:
				_, changed = a.Changed()
				if at := a.store.latestRunProgress(j.ID); !at.IsZero() && at.UnixNano() > activity.last.Load() {
					activity.touch(at)
				}
			case <-activity.wake:
				if !activity.warned {
					timer.Reset(runStallNotice)
				}
				if quiet {
					quiet = false
					a.store.markRunVisibility(j.ID, false)
					a.reviewAttention(ctx)
					reported = nil
				}
				flushActivity()
				continue // output alone cannot change authority
			case <-activityC:
				activityC = nil
				flushActivity()
				continue
			case <-stallC:
				remaining, due := activity.stallDue(time.Now())
				if remaining > 0 {
					timer.Reset(remaining)
					continue
				}
				stallC = nil
				if !due {
					continue
				}
				quiet = true
				if fresh, err := a.store.markRunVisibility(j.ID, true); err != nil {
					a.Logf("stall notice: %v", err)
				} else if fresh {
					a.reviewAttention(ctx)
				}
				continue // visibility writes issue their own stored-change wake
			}
		}

		if !check() {
			return
		}
	}
}
