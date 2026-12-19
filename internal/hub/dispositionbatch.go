package hub

import (
	"database/sql"
	"errors"
	"slices"
	"sync"
)

// Receipts (POST /v1/messages/{id}/ack) arrive several at a time: a device
// catching up acknowledges a page on parallel lanes. Each used to be its own
// durable commit on the store's one connection, so on a slow disk every
// receipt waited for the syncs before it, and a live message behind them for
// all of them.
//
// Group commit: whoever finds no commit running leads. It waits for the
// connection, takes every receipt queued by then (at most dispositionBatch),
// applies each inside its own savepoint, commits once and answers each. The
// next queued caller then leads. A receipt alone commits at once: nobody
// waits for company. Each receipt keeps its own checks, outcome and errors;
// one that fails is rolled back to its savepoint without touching the
// others. Only a failed commit, which no receipt in it survives, fails them
// together. Every answer follows the commit, so callers notify as before.
const dispositionBatch = 16

type dispositionRequest struct {
	id, recipient, state string
	attachments          string // protocol.AckKeep, protocol.AckRelease or ""
}

type dispositionResult struct {
	current, sender string
	changed         bool
	err             error
}

// errDispositionInterrupted answers receipts whose batch stopped (a panic)
// before its outcome was known; nothing of them was committed.
var errDispositionInterrupted = errors.New("receipt batch interrupted")

type dispositionTurn struct {
	result dispositionResult
	lead   bool // not an answer: the caller now leads the next batch
}

type dispositionWaiter struct {
	req  dispositionRequest
	done chan dispositionTurn
}

// dispositionQueue holds receipts waiting for a commit. While nobody leads,
// it is empty; a caller handed the lead is always its head.
type dispositionQueue struct {
	mu      sync.Mutex
	waiting []*dispositionWaiter
	leading bool
}

func (q *dispositionQueue) apply(db *sql.DB, req dispositionRequest) dispositionResult {
	w := &dispositionWaiter{req: req, done: make(chan dispositionTurn, 1)}
	q.mu.Lock()
	q.waiting = append(q.waiting, w)
	lead := !q.leading
	q.leading = true
	q.mu.Unlock()
	for {
		if lead {
			q.commit(db)
		}
		t := <-w.done
		if !t.lead {
			return t.result
		}
		lead = true
	}
}

// commit runs one batch led by the queue's head, answers it and hands the
// lead on.
func (q *dispositionQueue) commit(db *sql.DB) {
	var batch []*dispositionWaiter
	var results []dispositionResult
	defer func() {
		p := recover()
		if p != nil { // nothing of this batch was committed
			for i := range results {
				results[i] = dispositionResult{err: errDispositionInterrupted}
			}
		}
		for i, w := range batch {
			w.done <- dispositionTurn{result: results[i]}
		}
		q.mu.Lock()
		if len(q.waiting) > 0 {
			q.waiting[0].done <- dispositionTurn{lead: true}
		} else {
			q.leading = false
		}
		q.mu.Unlock()
		if p != nil {
			panic(p)
		}
	}()

	// Begin waits for the one connection; receipts queue meanwhile and are
	// taken after it, not before.
	tx, beginErr := db.Begin()
	q.mu.Lock()
	n := min(len(q.waiting), dispositionBatch)
	if beginErr != nil {
		n = 1 // only the leader fails; the next leader tries again itself
	}
	batch = slices.Clone(q.waiting[:n])
	q.waiting = slices.Clone(q.waiting[n:])
	q.mu.Unlock()
	results = make([]dispositionResult, n)
	if beginErr != nil {
		results[0].err = beginErr
		return
	}
	defer tx.Rollback()

	failAll := func(err error) {
		for i := range results {
			results[i] = dispositionResult{err: err}
		}
	}
	applied := 0
	for i, w := range batch {
		if _, err := tx.Exec(`SAVEPOINT disposition`); err != nil {
			failAll(err)
			return
		}
		r := setDispositionTx(tx, w.req)
		if r.err != nil {
			if _, err := tx.Exec(`ROLLBACK TO disposition`); err != nil {
				failAll(err)
				return
			}
		}
		if _, err := tx.Exec(`RELEASE disposition`); err != nil {
			failAll(err)
			return
		}
		results[i] = r
		if r.err == nil {
			applied++
		}
	}
	if applied == 0 {
		return // each answer is its own error; nothing to commit
	}
	if err := tx.Commit(); err != nil {
		for i := range results {
			if results[i].err == nil {
				results[i] = dispositionResult{err: err}
			}
		}
	}
}
