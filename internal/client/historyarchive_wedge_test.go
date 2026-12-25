package client

import (
	"encoding/json"
	"strings"
	"testing"

	"github.com/misunders2d/agentnet/internal/envelope"
)

// One history part that cannot be imported is set aside; the parts behind it
// are imported and acknowledged on the same wake, and it is tried again on a
// later one. A phone acknowledged no history part for three weeks (December
// 2026) while other devices of the same person got theirs.
func TestHistoryArchiveFailingPartDoesNotBlockLater(t *testing.T) {
	_, a, phone, conv := archiveFixture(t, 123)
	a.stopBackgroundPosts()
	a.stopArchivePosts()
	phone.stopBackgroundPosts()
	if _, err := phone.store.db.Exec(`DELETE FROM inbox WHERE conv=? AND body LIKE 'row-%'`, conv); err != nil {
		t.Fatal(err)
	}
	for _, query := range []string{
		`DELETE FROM outbox WHERE recipient_fp=? AND sub IN ` + syncSubs,
		`DELETE FROM history_catchup WHERE fingerprint=?`,
		`DELETE FROM history_copies WHERE recipient_fp=?`,
		`DELETE FROM history_deferred WHERE recipient_fp=?`,
	} {
		if _, err := a.store.db.Exec(query, phone.Self().Fingerprint()); err != nil {
			t.Fatal(err)
		}
	}
	// The source packs a second part only once the first is out of flight.
	for range 2 {
		if _, err := a.pageByHand(tctx(t), phone.Self()); err != nil {
			t.Fatal(err)
		}
		if _, err := a.archiveStep(tctx(t)); err != nil {
			t.Fatal(err)
		}
		if err := a.FlushOutbox(tctx(t)); err != nil {
			t.Fatal(err)
		}
		if _, err := a.store.db.Exec(`UPDATE outbox SET state='delivered' WHERE sub=? AND recipient=?`, envelope.SubHistoryArchive, phone.Address); err != nil {
			t.Fatal(err)
		}
	}
	rows, err := a.store.db.Query(`SELECT envelope FROM outbox WHERE sub=? AND recipient=? ORDER BY rowid`, envelope.SubHistoryArchive, phone.Address)
	if err != nil {
		t.Fatal(err)
	}
	var parts []envelope.Envelope
	for rows.Next() {
		var raw string
		var env envelope.Envelope
		if err := rows.Scan(&raw); err != nil {
			t.Fatal(err)
		}
		if err := json.Unmarshal([]byte(raw), &env); err != nil {
			t.Fatal(err)
		}
		parts = append(parts, env)
	}
	rows.Close()
	if len(parts) != 2 {
		t.Fatalf("fixture made %d parts, want 2", len(parts))
	}
	for _, env := range parts {
		if err := phone.storeReceived(tctx(t), env); err != nil {
			t.Fatal(err)
		}
	}
	// The first part's rows fail to store, every time.
	if _, err := phone.store.db.Exec(`CREATE TRIGGER test_poison BEFORE INSERT ON inbox
		WHEN EXISTS(SELECT 1 FROM history_archive_jobs WHERE id='` + parts[0].ID + `' AND done=0) AND NOT EXISTS(SELECT 1 FROM history_archive_jobs WHERE id='` + parts[0].ID + `' AND error<>'')
		BEGIN SELECT RAISE(ABORT,'poisoned part'); END`); err != nil {
		t.Fatal(err)
	}
	wake := func() {
		t.Helper()
		phone.archiveWake(tctx(t), &phone.archiveImporting, phone.archiveImportStep)
		p := &phone.archiveImporting
		p.Lock()
		done := p.done
		p.Unlock()
		if done != nil {
			<-done
		}
	}
	job := func(id string) (done bool, failure string) {
		t.Helper()
		if err := phone.store.db.QueryRow(`SELECT done,error FROM history_archive_jobs WHERE id=?`, id).Scan(&done, &failure); err != nil {
			t.Fatal(err)
		}
		return
	}
	wake()
	if done, failure := job(parts[0].ID); done || !strings.Contains(failure, "poisoned part") {
		t.Fatalf("failing part: done %v, error %q", done, failure)
	}
	if done, failure := job(parts[1].ID); !done || failure != "" {
		t.Fatalf("the part behind it: done %v, error %q", done, failure)
	}
	if n := count(t, phone, "history_receipts WHERE id='"+parts[1].ID+"'"); n != 1 {
		t.Fatal("the part behind it was not acknowledged")
	}
	// A part whose end cannot be saved waits for the next wake too: this one
	// returns, and does not import it over and over.
	if _, err := phone.store.db.Exec(`DROP TRIGGER test_poison; CREATE TRIGGER test_unsaved BEFORE UPDATE OF done ON history_archive_jobs
		WHEN NEW.done=1 BEGIN SELECT RAISE(ABORT,'end not saved'); END`); err != nil {
		t.Fatal(err)
	}
	wake()
	if done, failure := job(parts[0].ID); done || !strings.Contains(failure, "end not saved") {
		t.Fatalf("part with an unsaved end: done %v, error %q", done, failure)
	}
	if _, err := phone.store.db.Exec(`DROP TRIGGER test_unsaved`); err != nil {
		t.Fatal(err)
	}
	wake()
	if done, failure := job(parts[0].ID); !done || failure != "" {
		t.Fatalf("retried part: done %v, error %q", done, failure)
	}
}
