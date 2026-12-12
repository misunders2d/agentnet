package client

import (
	"fmt"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/misunders2d/agentnet/internal/envelope"
	"github.com/misunders2d/agentnet/internal/protocol"
	"github.com/misunders2d/agentnet/internal/sqlitedb"
)

// idleStores opens a fresh store and one migrated from the step before
// idleLookupSchema, the two ways a device meets the idle-feedback steps.
func idleStores(t *testing.T) map[string]*store {
	t.Helper()
	step := slices.Index(schema, idleLookupSchema)
	if step < 0 || schema[step+1] != archiveCoverSchema {
		t.Fatal("idleLookupSchema and archiveCoverSchema are not appended together")
	}
	migrated := filepath.Join(t.TempDir(), "agent.db")
	old, err := sqlitedb.Open(migrated, schema[:step])
	if err != nil {
		t.Fatal(err)
	}
	old.Close()
	out := map[string]*store{}
	for name, path := range map[string]string{"fresh": filepath.Join(t.TempDir(), "agent.db"), "migrated": migrated} {
		s, err := openStore(path)
		if err != nil {
			t.Fatalf("%s: %v", name, err)
		}
		t.Cleanup(func() { s.db.Close() })
		out[name] = s
	}
	return out
}

// The lookups a catch-up repeats while the page is open read indexes, never
// the outbox rows with their inline envelopes (idleLookupSchema): history
// progress for each device from its covering index alone, a chat's controls
// and a reply receiver's waiting count by their own keys.
func TestIdleLookupPlans(t *testing.T) {
	for name, s := range idleStores(t) {
		// Rows of every kind, so a plan is not one only an empty table gets.
		if _, err := s.db.Exec(`WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i<3000)
			INSERT INTO outbox(id,recipient,recipient_fp,body,envelope,state,created_at,conv,lid,sub,ref_id)
			SELECT 'o'||i,'peer/x','f','',hex(randomblob(64)),'delivered',i,'c'||(i%3),'l'||i,CASE i%4 WHEN 0 THEN 'history' WHEN 1 THEN 'device-history' END,CASE WHEN i%5=0 THEN 'r'||i END FROM n`); err != nil {
			t.Fatal(err)
		}
		for _, c := range []struct {
			what, query string
			args        []any
			want        string
		}{
			{"HistoryProgress", historyCopyStates, []any{"peer/x", "f"}, "COVERING INDEX outbox_history_state"},
			{"deviceHistoryProgress", deviceHistoryCopyStates, []any{"peer/x", "f"}, "COVERING INDEX outbox_device_history_state"},
			{"convControls", convControlsSQL(convControlsIn, convControlsOut), []any{"c1", "self", "fp", "c1"}, "SEARCH o USING INDEX outbox_conv_ref (conv=? AND ref_id>?)"},
			{"reply receiver", replyReceiverWaiting, []any{"b"}, "SEARCH o USING INDEX outbox_reply_receiver (reply_receiver=?)"},
		} {
			plan := queryPlan(t, s.db.reads, recordedQuery{c.query, c.args})
			if !strings.Contains(plan, c.want) {
				t.Errorf("%s %s: plan\n%s\nwant %s", name, c.what, plan, c.want)
			}
			if scansInOrOut.MatchString(plan) {
				t.Errorf("%s %s scans a table: %s", name, c.what, plan)
			}
		}
	}
}

// A history-archive part's uploads (sent_attachments, uploads; the part is an
// outbox row of no chat) mark history progress ("vh"), not every chat ("v*"),
// on fresh and migrated stores alike; a message of a chat still marks that
// chat, an unknown one still every chat, and the steps stay scoped.
func TestArchiveUploadsMarkHistory(t *testing.T) {
	for name, s := range idleStores(t) {
		a := &Agent{store: s}
		if !a.ViewKeysScoped() {
			t.Fatalf("%s: not scoped", name)
		}
		for _, q := range []string{
			`INSERT INTO outbox(id,recipient,body,envelope,state,created_at,sub) VALUES('part','admin/phone','','{}','archive_uploading',1,'history-archive')`,
			`INSERT INTO outbox(id,recipient,body,envelope,state,created_at,conv) VALUES('msg','peer/x','b','{}','queued',1,'C1')`,
		} {
			if _, err := s.db.Exec(q); err != nil {
				t.Fatal(err)
			}
		}
		_, before, err := a.ChatViewMark("C2")
		if err != nil {
			t.Fatal(err)
		}
		for _, c := range []struct {
			write string
			want  []string
		}{
			{`INSERT INTO sent_attachments(message_id,blob_id,name,size,sha256) VALUES('part','b1','part.zip',1,'x')`, []string{"vh"}},
			{`INSERT INTO uploads(blob_id,message_id,state) VALUES('b1','part','uploading')`, []string{"vh"}},
			{`UPDATE uploads SET state='done' WHERE blob_id='b1'`, []string{"vh"}},
			{`DELETE FROM sent_attachments WHERE message_id='part'`, []string{"vh"}},
			{`INSERT INTO uploads(blob_id,message_id,state) VALUES('b2','msg','uploading')`, []string{"vc:C1"}},
			{`INSERT INTO uploads(blob_id,message_id,state) VALUES('b3','gone','uploading')`, []string{"v*"}},
			{`INSERT INTO sent_attachments(message_id,blob_id,name,size,sha256) VALUES('gone','b3','x',1,'x')`, []string{"v*"}},
		} {
			_, mark, err := a.ViewDirtySince(0)
			if err != nil {
				t.Fatal(err)
			}
			if _, err = s.db.Exec(c.write); err != nil {
				t.Fatalf("%s: %s: %v", name, c.write, err)
			}
			if keys, _, _ := a.ViewDirtySince(mark); !slices.Equal(keys, c.want) {
				t.Errorf("%s: %s: keys %v, want %v", name, c.write, keys, c.want)
			}
			if c.want[0] == "vh" {
				if _, after, _ := a.ChatViewMark("C2"); after != before {
					t.Errorf("%s: %s moved another chat's mark", name, c.write)
				}
			} else {
				_, before, _ = a.ChatViewMark("C2")
			}
		}
	}
}

// A retried hold whose source conflicts again changes nothing (the same
// place, its deferred row already there) and writes nothing: no history progress mark and no change
// event. Rewriting the unchanged place woke the page on every sweep. (A paced
// restart, restartDeferredHistory, reseeds and walks the contexts again: that
// is progress, once a minute at most.)
func TestHistoryCatchupHeldSweepWritesNothing(t *testing.T) {
	w, phone, _, ids := historyCatchupFixture(t, 1)
	a := w.alice
	if _, err := a.pageByHand(tctx(t), phone.Self()); err != nil {
		t.Fatal(err)
	}
	var carrier string
	if err := a.store.db.QueryRow(`SELECT carrier FROM history_copies WHERE recipient_fp=?`, phone.Self().Fingerprint()).Scan(&carrier); err != nil {
		t.Fatal(err)
	}
	if _, err := a.store.db.Exec(`UPDATE outbox SET state='expired' WHERE id=?`, carrier); err != nil {
		t.Fatal(err)
	}
	if _, err := a.store.db.Exec(`INSERT INTO attachments(message_id,blob_id,name,size,sha256,ct_size,ct_sha256) VALUES(?,'blob-outside','outside.txt',3,?,3,?)`, ids[0], strings.Repeat("a", 64), strings.Repeat("b", 64)); err != nil {
		t.Fatal(err)
	}
	key := "in/" + ids[0]
	restart := func() {
		t.Helper()
		if !a.restartDeferredHistory(time.Now()) {
			t.Fatal("unpaced restart refused")
		}
	}
	sweep := func() {
		t.Helper()
		if _, err := a.pageByHand(tctx(t), phone.Self()); err != nil {
			t.Fatal(err)
		}
		if a.convWork.historyHeld[phone.Self().Fingerprint()][key] == nil {
			t.Fatalf("not held: %+v", a.convWork.historyHeld)
		}
	}
	restart()
	sweep() // holds it
	sweep() // the walk the restart began ends
	var place string
	if err := a.store.db.QueryRow(`SELECT phase||pos||tail||context_pos||context_done FROM history_catchup WHERE fingerprint=?`, phone.Self().Fingerprint()).Scan(&place); err != nil {
		t.Fatal(err)
	}
	for i := 0; i < 3; i++ {
		// The retained ledger entry the hold watches changes, so the hold is
		// retried, and the source conflicts again: deferred again (already
		// deferred), at the same place.
		if res, err := a.store.db.Exec(`UPDATE history_copies SET hash=? WHERE recipient_fp=? AND source_id=?`, fmt.Sprintf("other-ledger-%d", i), phone.Self().Fingerprint(), ids[0]); err != nil {
			t.Fatal(err)
		} else if n, _ := res.RowsAffected(); n != 1 {
			t.Fatalf("ledger entries changed: %d", n)
		}
		_, mark, err := a.ViewDirtySince(0)
		if err != nil {
			t.Fatal(err)
		}
		seq, _ := a.Changed()
		sweep()
		if keys, _, _ := a.ViewDirtySince(mark); len(keys) != 0 {
			t.Fatalf("sweep %d of an unchanged held source marked %v", i, keys)
		}
		if now, _ := a.Changed(); now != seq {
			t.Fatalf("sweep %d of an unchanged held source announced a change (%d -> %d)", i, seq, now)
		}
	}
	var now string
	if err := a.store.db.QueryRow(`SELECT phase||pos||tail||context_pos||context_done FROM history_catchup WHERE fingerprint=?`, phone.Self().Fingerprint()).Scan(&now); err != nil {
		t.Fatal(err)
	}
	if now != place {
		t.Fatalf("the place moved %q -> %q", place, now)
	}
	var deferred int
	if err := a.store.db.QueryRow(`SELECT count(*) FROM history_deferred WHERE recipient_fp=? AND dir='in' AND id=?`, phone.Self().Fingerprint(), ids[0]).Scan(&deferred); err != nil || deferred != 1 {
		t.Fatalf("the held source is not deferred (%d, %v)", deferred, err)
	}
}

// A direct-history sweep of pending rows that stay pending (an original the
// phone may still receive itself) writes nothing: not the job's unchanged
// place, not the unchanged metadata row (which marked the peer's device
// thread), no commit and no change event.
func TestDeviceHistoryPendingSweepWritesNothing(t *testing.T) {
	w, phone, _, _ := historyCatchupFixture(t, 0)
	a := w.alice
	sent, err := a.SendMessage(tctx(t), Outgoing{To: phone.Address, Kind: envelope.KindQuestion, Body: "to the phone itself"})
	if err != nil {
		t.Fatal(err)
	}
	if _, err = a.store.db.Exec(`UPDATE outbox SET state=? WHERE id=?`, protocol.StateCustody, sent.ID); err != nil {
		t.Fatal(err)
	}
	page := func() {
		t.Helper()
		a.convWork.mu.Lock()
		a.convWork.historyDeferred = nil // an evidence wake: the pending sweep runs again
		a.convWork.mu.Unlock()
		if _, err := a.deviceHistoryPage(phone.Self()); err != nil {
			t.Fatal(err)
		}
	}
	for range 4 {
		page()
	}
	pending := func() int {
		var n int
		if err := a.store.db.QueryRow(`SELECT count(*) FROM device_history_pending WHERE recipient_fp=? AND storage='out' AND id=?`, phone.Self().Fingerprint(), sent.ID).Scan(&n); err != nil {
			t.Fatal(err)
		}
		return n
	}
	if pending() != 1 {
		t.Fatal("the original in custody is not pending")
	}
	for i := 0; i < 3; i++ {
		_, mark, err := a.ViewDirtySince(0)
		if err != nil {
			t.Fatal(err)
		}
		seq, _ := a.Changed()
		page()
		if keys, _, _ := a.ViewDirtySince(mark); len(keys) != 0 {
			t.Fatalf("sweep %d of unchanged pending rows marked %v", i, keys)
		}
		if now, _ := a.Changed(); now != seq {
			t.Fatalf("sweep %d of unchanged pending rows announced a change (%d -> %d)", i, seq, now)
		}
		if pending() != 1 {
			t.Fatalf("sweep %d dropped the pending original", i)
		}
	}
}
