package hub

import (
	"database/sql"
	"sync"
)

// A bounded group keeps other writers (including request nonces) from
// waiting behind an entire receipt backlog.
const maxMessageWrites = 8

type messageWrite struct {
	apply func(*sql.Tx) error
	turn  chan bool // true hands this caller the writer; closed means finished
	err   error
}

type messageWriteQueue struct {
	mu      sync.Mutex
	active  bool
	waiting []*messageWrite
}

func (s *store) writeMessage(share bool, apply func(*sql.Tx) error) error {
	if !share {
		tx, err := s.db.Begin()
		if err != nil {
			return err
		}
		return commitMessageWrite(tx, apply)
	}

	q := &s.messageWrites
	job := &messageWrite{apply: apply, turn: make(chan bool, 1)}
	q.mu.Lock()
	q.waiting = append(q.waiting, job)
	lead := !q.active
	q.active = true
	q.mu.Unlock()
	if lead || <-job.turn {
		s.commitWaitingMessages()
	}
	if job.err == nil {
		s.checkpoints.Changed()
	}
	return job.err
}

func (s *store) commitWaitingMessages() {
	// The first request begins immediately. Take only requests already
	// waiting when SQLite gives us its writer. No timer or worker to stop.
	tx, err := s.db.Begin()
	q := &s.messageWrites
	q.mu.Lock()
	var batch [maxMessageWrites]*messageWrite
	n := copy(batch[:], q.waiting)
	clear(q.waiting[:n])
	q.waiting = q.waiting[n:]
	if len(q.waiting) == 0 {
		q.waiting = nil
	}
	q.mu.Unlock()

	if err == nil {
		if n == 1 {
			err = commitMessageWrite(tx, batch[0].apply)
		} else {
			err = commitMessageBatch(tx, batch[:n])
		}
	}
	for _, job := range batch[:n] {
		if err != nil {
			job.err = err
		}
		close(job.turn)
	}

	q.mu.Lock()
	defer q.mu.Unlock()
	if len(q.waiting) == 0 {
		q.active = false
	} else {
		q.waiting[0].turn <- true
	}
}

func commitMessageWrite(tx *sql.Tx, apply func(*sql.Tx) error) error {
	defer tx.Rollback()
	if err := apply(tx); err != nil {
		return err
	}
	return tx.Commit()
}

func commitMessageBatch(tx *sql.Tx, batch []*messageWrite) error {
	defer tx.Rollback()
	for _, job := range batch {
		if _, err := tx.Exec("SAVEPOINT message_write"); err != nil {
			return err
		}
		job.err = job.apply(tx)
		if job.err != nil {
			if _, err := tx.Exec("ROLLBACK TO message_write"); err != nil {
				return err
			}
		}
		if _, err := tx.Exec("RELEASE message_write"); err != nil {
			return err
		}
	}
	// Only now can a caller publish a push or success response. Failed
	// savepoint handling or commit fails the entire batch.
	return tx.Commit()
}
