package client

import (
	"errors"
	"os"
	"path/filepath"
	"testing"

	"github.com/misunders2d/agentnet/internal/envelope"
	"github.com/misunders2d/agentnet/internal/protocol"
)

// A reply can arrive before the relay POST returns. Retire only this
// envelope's upload records, and only together with a durable state.
func TestFileHandoverRetiresUploadsWithReceipt(t *testing.T) {
	home := t.TempDir()
	s, err := openStore(filepath.Join(home, "agent.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer s.db.Close()
	a := &Agent{home: home, store: s, Logf: t.Logf}
	if err := os.Mkdir(filepath.Join(home, "spool"), 0700); err != nil {
		t.Fatal(err)
	}
	db := a.store.db
	exec := func(q string, args ...any) {
		t.Helper()
		if _, err := db.Exec(q, args...); err != nil {
			t.Fatal(err)
		}
	}
	env := envelope.Envelope{ID: protocol.NewID()}
	for range 2 {
		env.Blobs = append(env.Blobs, envelope.Blob{ID: protocol.NewID()})
	}
	exec(`INSERT INTO outbox(id,recipient,body,envelope,state,created_at) VALUES(?,'person/phone','','{}','queued',1)`, env.ID)
	exec(`INSERT INTO uploads VALUES ('unrelated','other','uploading')`)
	for _, b := range env.Blobs {
		exec(`INSERT INTO uploads VALUES(?,?,'stored')`, b.ID, env.ID)
		if err := os.WriteFile(a.spoolPath(b.ID), []byte("staged"), 0600); err != nil {
			t.Fatal(err)
		}
	}
	check := func(want string, count int) {
		t.Helper()
		got, _, found, err := a.store.outboxState(env.ID)
		if err != nil || !found || got != want {
			t.Fatalf("state=%s found=%v err=%v want=%s", got, found, err, want)
		}
		var own, other int
		if err := db.QueryRow(`SELECT count(*) FILTER(WHERE message_id=?),count(*) FILTER(WHERE message_id='other') FROM uploads`, env.ID).Scan(&own, &other); err != nil || own != count || other != 1 {
			t.Fatalf("upload rows own=%d other=%d err=%v", own, other, err)
		}
		for _, b := range env.Blobs {
			_, err := os.Stat(a.spoolPath(b.ID))
			if count > 0 && err != nil || count == 0 && !errors.Is(err, os.ErrNotExist) {
				t.Fatalf("spool after handover: %v", err)
			}
		}
	}
	// A failed receipt write must leave the uploads and files retryable.
	exec(`CREATE TRIGGER fail_receipt AFTER UPDATE OF state ON outbox
		BEGIN SELECT RAISE(ABORT,'receipt write failed'); END`)
	if _, err := a.handedOver(env, protocol.StateCustody, protocol.PathRelay); err == nil {
		t.Fatal("failed receipt reported as successful")
	}
	check(stateQueued, 2)
	exec("DROP TRIGGER fail_receipt")
	// Inspect the first committed snapshot without waiting for cleanup.
	published := 0
	inspect := func() {
		published++
		var n int
		if err := db.QueryRow(`SELECT count(*) FROM uploads WHERE message_id=?`, env.ID).Scan(&n); err != nil || n != 0 {
			t.Errorf("custody committed with %d outstanding uploads: %v", n, err)
		}
		for _, b := range env.Blobs {
			if _, err := os.Stat(a.spoolPath(b.ID)); err != nil {
				t.Errorf("ciphertext removed before custody publication: %v", err)
			}
		}
	}
	s.committed.Store(&inspect)
	if _, err := a.handedOver(env, protocol.StateCustody, protocol.PathRelay); err != nil {
		t.Fatal(err)
	}
	s.committed.Store(nil)
	if published != 1 {
		t.Fatalf("published %d handover changes", published)
	}
	check(protocol.StateCustody, 0)
	if err := a.store.applyReceipt(protocol.ReceiptEvent{ID: env.ID, State: protocol.StateDelivered, Seq: 1}); err != nil {
		t.Fatal(err)
	}
	if _, err := a.handedOver(env, protocol.StateCustody, protocol.PathRelay); err != nil {
		t.Fatal(err)
	}
	check(protocol.StateDelivered, 0)

	// Even an upload cleanup failure cannot invalidate the peer's receipt.
	exec(`INSERT INTO outbox(id,recipient,body,envelope,state,created_at) VALUES('other','person/phone','','{}','queued',1)`)
	exec(`CREATE TRIGGER failed_cleanup BEFORE DELETE ON uploads
		BEGIN SELECT RAISE(ROLLBACK,'cleanup failed'); END`)
	if err := a.recordFileHandover("other", protocol.StateDelivered, protocol.PathDirect); err != nil {
		t.Fatal(err)
	}
	if got, path, _, err := s.outboxState("other"); err != nil || got != protocol.StateDelivered || path != protocol.PathDirect {
		t.Fatalf("receipt lost on cleanup failure: state=%s path=%s err=%v", got, path, err)
	}
	check(protocol.StateDelivered, 0)
}
