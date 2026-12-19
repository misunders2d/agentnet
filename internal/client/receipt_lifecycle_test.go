package client

import (
	"path/filepath"
	"testing"

	"github.com/misunders2d/agentnet/internal/protocol"
)

func TestReceiptPageCommitsRowsAndCursorTogether(t *testing.T) {
	s, err := openStore(filepath.Join(t.TempDir(), "agent.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer s.db.Close()
	for _, id := range []string{"first", "second"} {
		if _, err := s.db.Exec(`INSERT INTO outbox(id,recipient,recipient_fp,kind,body,envelope,state,created_at,sub) VALUES(?,'person/phone','key','message','','{}','custody',1,'history')`, id); err != nil {
			t.Fatal(err)
		}
	}
	if err := s.applyReceipt(protocol.ReceiptEvent{ID: "unknown", State: protocol.StateDelivered, Seq: 10}); err != nil {
		t.Fatal(err)
	}
	if _, err := s.db.Exec(`CREATE TRIGGER fail_second_receipt BEFORE UPDATE OF state ON outbox WHEN NEW.id='second' BEGIN SELECT RAISE(ABORT, 'failed receipt'); END`); err != nil {
		t.Fatal(err)
	}
	page := []protocol.ReceiptEvent{
		{ID: "first", State: protocol.StateQuarantined, Seq: 11},
		{ID: "first", State: protocol.StateDelivered, Seq: 12},
		{ID: "second", State: protocol.StateExpired, Seq: 13},
		{ID: "unknown", State: protocol.StateDelivered, Seq: 14},
	}
	check := func(cursor, first, second string) {
		t.Helper()
		if got, err := s.config("receipt_cursor"); err != nil || got != cursor {
			t.Fatalf("receipt cursor = %q, want %q (err %v)", got, cursor, err)
		}
		for id, want := range map[string]string{"first": first, "second": second} {
			var got string
			if err := s.db.QueryRow(`SELECT state FROM outbox WHERE id=?`, id).Scan(&got); err != nil || got != want {
				t.Fatalf("%s state = %s, want %s (err %v)", id, got, want, err)
			}
		}
	}
	if resumes, err := s.applyReceiptPage(page); err == nil || resumes {
		t.Fatalf("failed receipt page requested resume=%v with err=%v", resumes, err)
	}
	check("10", protocol.StateCustody, protocol.StateCustody)
	if _, err := s.db.Exec(`DROP TRIGGER fail_second_receipt`); err != nil {
		t.Fatal(err)
	}
	if resumes, err := s.applyReceiptPage(page); err != nil || !resumes {
		t.Fatalf("receipt page resume=%v err=%v", resumes, err)
	}
	check("14", protocol.StateDelivered, protocol.StateExpired)
}

func testLifecycleReceiptRequiresPossibleRequestHandover(t *testing.T) {
	s, err := openStore(filepath.Join(t.TempDir(), "agent.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer s.db.Close()
	for _, kind := range []string{"question", "task"} {
		for _, started := range []int{0, 1} {
			id := kind + string(rune('0'+started))
			if _, err = s.db.Exec(`INSERT INTO outbox(id,recipient,recipient_fp,kind,body,envelope,state,created_at,handover_started) VALUES(?,'person/phone','key',?,'original','ciphertext','queued',1,?)`, id, kind, started); err != nil {
				t.Fatal(err)
			}
		}
	}
	if err = s.endRecipient("person/phone", "key", true); err != nil {
		t.Fatal(err)
	}
	for _, kind := range []string{"question", "task"} {
		for _, started := range []int{0, 1} {
			id := kind + string(rune('0'+started))
			if err = s.applyReceipt(protocol.ReceiptEvent{ID: id, State: protocol.StateDelivered, Seq: 1}); err != nil {
				t.Fatal(err)
			}
			want := stateNotDelivered
			if started == 1 {
				want = protocol.StateDelivered
			}
			var state, body string
			if err = s.db.QueryRow(`SELECT state,body FROM outbox WHERE id=?`, id).Scan(&state, &body); err != nil || state != want || body != "original" {
				t.Fatalf("%s state=%s want=%s err=%v", id, state, want, err)
			}
		}
	}
}
