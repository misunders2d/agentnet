package hub

import (
	"database/sql"
	"encoding/json"
	"errors"
	"testing"
	"time"

	"github.com/misunders2d/agentnet/internal/protocol"
)

func TestMessageWritesSharedCommit(t *testing.T) {
	for _, tc := range []struct {
		name       string
		failCommit bool
	}{
		{name: "isolates a failed receipt"},
		{name: "withholds results on failed commit", failCommit: true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			h, alice, bob, carol := blobHub(t, 1<<30)
			s := h.store
			acked := laneTestEnvelope(t, alice, bob)
			lanePost(t, h, alice, acked, "")
			other := laneTestEnvelope(t, alice, carol)
			lanePost(t, h, alice, other, "")
			fresh := laneTestEnvelope(t, alice, carol)
			canonical, _ := json.Marshal(fresh)
			exec := func(query string) {
				t.Helper()
				if _, err := s.db.Exec(query); err != nil {
					t.Fatal(err)
				}
			}
			if tc.failCommit {
				exec(`CREATE TABLE commit_check (id TEXT REFERENCES messages(id) DEFERRABLE INITIALLY DEFERRED)`)
			} else {
				// setDispositionIn has already updated the message when
				// inserting its receipt fails.
				exec(`CREATE TRIGGER fail_receipt BEFORE INSERT ON receipts
					WHEN NEW.id = '` + acked.ID + `'
					BEGIN SELECT RAISE(ABORT, 'fixture receipt failure'); END`)
			}
			hold, err := s.db.Begin()
			if err != nil {
				t.Fatal(err)
			}
			defer hold.Rollback()
			post, ack, barrier := make(chan error, 1), make(chan error, 1), make(chan error, 1)
			otherAck := make(chan error, 1)
			go func() {
				_, err := s.putMessage(fresh, canonical, alice.id.Public(alice.addr).Fingerprint(), time.Now(), protocol.MessageLaneLive)
				post <- err
			}()
			waitMessageWrites(t, s, 1)
			go func() {
				_, _, _, err := s.setDisposition(acked.ID, bob.addr, protocol.StateDelivered)
				ack <- err
			}()
			waitMessageWrites(t, s, 2)
			go func() {
				_, _, _, err := s.setDisposition(other.ID, carol.addr, protocol.StateDelivered)
				otherAck <- err
			}()
			waitMessageWrites(t, s, 3)
			staged := make(chan int, 1)
			release := make(chan struct{})
			defer close(release)
			go func() {
				barrier <- s.writeMessage(true, func(tx *sql.Tx) error {
					var synchronous int
					if err := tx.QueryRow(`PRAGMA synchronous`).Scan(&synchronous); err != nil {
						return err
					}
					if tc.failCommit {
						if _, err := tx.Exec(`INSERT INTO commit_check VALUES ('missing')`); err != nil {
							return err
						}
					}
					// The batch has run its requests inside this transaction.
					staged <- synchronous
					<-release
					return nil
				})
			}()
			waitMessageWrites(t, s, 4)
			if err := hold.Rollback(); err != nil {
				t.Fatal(err)
			}
			select {
			case syncLevel := <-staged:
				if syncLevel != 2 {
					t.Fatalf("synchronous=%d, want FULL", syncLevel)
				}
			case err := <-barrier:
				t.Fatalf("barrier finished before commit: %v", err)
			case <-time.After(5 * time.Second):
				t.Fatal("batch did not reach barrier")
			}
			for _, result := range []<-chan error{post, ack, otherAck} {
				select {
				case err := <-result:
					t.Fatalf("request returned before commit: %v", err)
				default:
				}
			}
			checkState := func(id, want string, wantErr error) {
				t.Helper()
				_, _, state, err := s.messageState(id, alice.addr)
				if state != want || !errors.Is(err, wantErr) {
					t.Fatalf("state for %s = %q, %v; want %q, %v", id, state, err, want, wantErr)
				}
			}
			checkState(fresh.ID, "", errNotFound)
			checkState(acked.ID, protocol.StateCustody, nil)
			checkState(other.ID, protocol.StateCustody, nil)
			release <- struct{}{}
			if err := <-barrier; (err != nil) != tc.failCommit {
				t.Fatalf("batch commit: %v", err)
			}
			if err := <-post; (err != nil) != tc.failCommit {
				t.Fatalf("post: %v", err)
			}
			if err := <-ack; err == nil {
				t.Fatal("receipt succeeded")
			}
			if err := <-otherAck; (err != nil) != tc.failCommit {
				t.Fatalf("unrelated receipt: %v", err)
			}
			if tc.failCommit {
				checkState(fresh.ID, "", errNotFound)
				checkState(other.ID, protocol.StateCustody, nil)
			} else {
				checkState(fresh.ID, protocol.StateCustody, nil)
				checkState(other.ID, protocol.StateDelivered, nil)
				exec(`DROP TRIGGER fail_receipt`)
			}
			checkState(acked.ID, protocol.StateCustody, nil)
			receipts, err := s.receiptsFor(alice.addr, 0)
			if err != nil {
				t.Fatal(err)
			}
			if tc.failCommit && len(receipts) != 0 ||
				!tc.failCommit && (len(receipts) != 1 || receipts[0].ID != other.ID) {
				t.Fatalf("unexpected committed receipts: %+v", receipts)
			}
			laneAck(t, h, bob, acked.ID, protocol.StateDelivered)
			checkState(acked.ID, protocol.StateDelivered, nil)
		})
	}
}

func waitMessageWrites(t *testing.T, s *store, want int) {
	t.Helper()
	for deadline := time.Now().Add(5 * time.Second); time.Now().Before(deadline); {
		s.messageWrites.mu.Lock()
		n := len(s.messageWrites.waiting)
		s.messageWrites.mu.Unlock()
		if n == want {
			return
		}
		time.Sleep(time.Millisecond)
	}
	t.Fatalf("did not see %d queued writes", want)
}
