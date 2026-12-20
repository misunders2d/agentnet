package client

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/misunders2d/agentnet/internal/envelope"
	"github.com/misunders2d/agentnet/internal/protocol"
	"github.com/misunders2d/agentnet/internal/sqlitedb"
)

func archiveFixture(t *testing.T, n int) (*world, *Agent, *Agent, string) {
	t.Helper()
	w, phone, conv, _ := historyCatchupFixture(t, n)
	stop := runPublished(t, phone)
	label, name, _ := protocol.SplitAddress(phone.Address)
	eventually(t, "phone archive capability", func() bool {
		var profile protocol.Profile
		err := phone.hub.do(tctx(t), "GET", "/v1/agents/"+label+"/"+name+"/profile", nil, &profile)
		return err == nil && profile.Supports(phone.Address, phone.Self().SignKey, protocol.CapHistoryArchive)
	})
	stop()
	a := w.alice
	for _, p := range []*backgroundPosts{&a.archivePosting, &a.archiveImporting} {
		p.Lock()
		done := p.done
		if p.cancel != nil {
			p.cancel()
		}
		p.Unlock()
		if done != nil {
			<-done
		}
	}
	// The world also has Bob's bootstrap wakes. This fixture qualifies one
	// exact linked-phone source, not unrelated synthetic recipients.
	if _, err := a.store.db.Exec(`DELETE FROM outbox WHERE state=? OR sub=?`, archiveStaged, envelope.SubHistoryArchive); err != nil {
		t.Fatal(err)
	}
	for _, query := range []string{`DELETE FROM history_catchup WHERE device=?`, `DELETE FROM history_copies WHERE recipient_fp=?`, `DELETE FROM history_deferred WHERE recipient_fp=?`} {
		key := phone.Self().Fingerprint()
		if query == `DELETE FROM history_catchup WHERE device=?` {
			key = phone.Address
		}
		if _, err := a.store.db.Exec(query, key); err != nil {
			t.Fatal(err)
		}
	}
	if err := a.FlushOutbox(tctx(t)); err != nil {
		t.Fatal(err)
	}
	if err := phone.store.pin(a.Self()); err != nil {
		t.Fatal(err)
	}
	// These tests pin eager parts (non-page copies, legacy sources);
	// historypages_test.go turns pages back on.
	a.eagerHistory = true
	return w, a, phone, conv
}

func archiveDescriptor(t *testing.T, a *Agent) envelope.Envelope {
	t.Helper()
	var raw string
	if err := a.store.db.QueryRow(`SELECT envelope FROM outbox WHERE sub=? ORDER BY rowid DESC LIMIT 1`, envelope.SubHistoryArchive).Scan(&raw); err != nil {
		t.Fatal(err)
	}
	var env envelope.Envelope
	if err := json.Unmarshal([]byte(raw), &env); err != nil {
		t.Fatal(err)
	}
	return env
}

func TestHistoryArchiveCanceledStreamHandsOffNewWake(t *testing.T) {
	a := &Agent{}
	p := &backgroundPosts{}
	old, cancel := context.WithCancel(context.Background())
	defer cancel()
	entered, release, resumed := make(chan struct{}), make(chan struct{}), make(chan struct{})
	var calls int
	step := func(ctx context.Context) (bool, error) {
		calls++
		if calls == 1 {
			close(entered)
			<-release
			return false, ctx.Err()
		}
		if ctx.Err() != nil {
			t.Error("new wake inherited canceled old stream")
		}
		close(resumed)
		return false, nil
	}
	a.archiveWake(old, p, step)
	<-entered
	cancel()
	a.archiveWake(context.Background(), p, step)
	close(release)
	select {
	case <-resumed:
	case <-time.After(time.Second):
		t.Fatal("new stream wake was lost behind canceled worker")
	}
	p.Lock()
	done := p.done
	p.Unlock()
	if done != nil {
		<-done
	}
	called := make(chan struct{})
	a.archiveWake(old, p, func(context.Context) (bool, error) {
		close(called)
		return false, nil
	})
	select {
	case <-called:
		t.Fatal("canceled parent started archive work after transport stop")
	case <-time.After(20 * time.Millisecond):
	}
}

func TestHistoryArchiveLegacyCustodyMigrationExactAndOnce(t *testing.T) {
	path := filepath.Join(t.TempDir(), "store.db")
	// Stop before the archive step itself, not before whichever newer migration
	// happens to be last when this regression runs.
	step := slices.Index(schema, historyArchiveSchema)
	if step < 1 {
		t.Fatal("archive migration missing")
	}
	db, err := sqlitedb.Open(path, schema[:step])
	if err != nil {
		t.Fatal(err)
	}
	for _, row := range []struct{ id, sub string }{{"background", "history"}, {"turn", ""}, {"proof", "group-proof"}} {
		if _, err = db.Exec(`INSERT INTO outbox(id,recipient,body,envelope,state,created_at,sub) VALUES(?,?,?,?,?,?,?)`, row.id, "admin/phone", "retained body", "exact signed ciphertext", protocol.StateCustody, 123, row.sub); err != nil {
			t.Fatal(err)
		}
	}
	db.Close()
	db, err = sqlitedb.Open(path, schema)
	if err != nil {
		t.Fatal(err)
	}
	for _, row := range []struct{ id, state string }{{"background", stateQueued}, {"turn", protocol.StateCustody}, {"proof", protocol.StateCustody}} {
		var state, wire, body string
		var created int
		if err = db.QueryRow(`SELECT state,envelope,body,created_at FROM outbox WHERE id=?`, row.id).Scan(&state, &wire, &body, &created); err != nil || state != row.state || wire != "exact signed ciphertext" || body != "retained body" || created != 123 {
			t.Fatalf("migration changed retained %s: %s %q %q %d %v", row.id, state, wire, body, created, err)
		}
	}
	if _, err = db.Exec(`UPDATE outbox SET state='custody' WHERE id='background'`); err != nil {
		t.Fatal(err)
	}
	db.Close()
	db, err = sqlitedb.Open(path, schema)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	var state string
	if err = db.QueryRow(`SELECT state FROM outbox WHERE id='background'`).Scan(&state); err != nil || state != protocol.StateCustody {
		t.Fatal("custody reannouncement repeated on restart", state, err)
	}
}

func TestHistoryArchiveCapabilityLossKeepsExactManifestAcrossRestart(t *testing.T) {
	_, a, phone, _ := archiveFixture(t, 3)
	if _, err := a.pageByHand(tctx(t), phone.Self()); err != nil {
		t.Fatal(err)
	}
	if _, err := a.archiveStep(tctx(t)); err != nil {
		t.Fatal(err)
	}
	env := archiveDescriptor(t, a)
	label, name, _ := protocol.SplitAddress(phone.Address)
	var profile protocol.Profile
	if err := phone.hub.do(tctx(t), "GET", "/v1/agents/"+label+"/"+name+"/profile", nil, &profile); err != nil {
		t.Fatal(err)
	}
	var records []protocol.CapsRecord
	for _, raw := range profile.Caps {
		var record protocol.CapsRecord
		if err := json.Unmarshal(raw, &record); err != nil {
			t.Fatal(err)
		}
		records = append(records, record)
		caps := []string{}
		for _, cap := range record.Caps {
			if cap != protocol.CapHistoryArchive {
				caps = append(caps, cap)
			}
		}
		record.Caps, record.TS = caps, record.TS+1
		record.Sign(phone.id.Sign)
		if err := phone.hub.do(tctx(t), "PUT", "/v1/caps", record, nil); err != nil {
			t.Fatal(err)
		}
	}
	if len(records) == 0 {
		t.Fatal("fixture lacks signed phone capability record")
	}
	if err := a.FlushOutbox(tctx(t)); err != nil {
		t.Fatal(err)
	}
	state, _, _, err := a.store.outboxState(env.ID)
	if err != nil || state != stateConvWaiting {
		t.Fatalf("archive capability loss did not retain waiting descriptor: %s %v", state, err)
	}
	home := a.home
	a.Close()
	a, err = Open(home)
	if err != nil {
		t.Fatal(err)
	}
	defer a.Close()
	if err = a.archivePack(tctx(t)); err != nil {
		t.Fatal(err)
	}
	var count int
	if err = a.store.db.QueryRow(`SELECT count(*) FROM outbox WHERE sub=?`, envelope.SubHistoryArchive).Scan(&count); err != nil || count != 1 {
		t.Fatalf("restart resealed pending manifest: %d %v", count, err)
	}
	for _, record := range records {
		record.TS += 2
		record.Sign(phone.id.Sign)
		if err = phone.hub.do(tctx(t), "PUT", "/v1/caps", record, nil); err != nil {
			t.Fatal(err)
		}
	}
	features, err := a.relayFeatures(tctx(t))
	if err != nil {
		t.Fatal(err)
	}
	a.releaseConv(tctx(t), features)
	if err = a.FlushOutbox(tctx(t)); err != nil {
		t.Fatal(err)
	}
	state, _, _, err = a.store.outboxState(env.ID)
	if err != nil || state != protocol.StateCustody {
		t.Fatalf("restored capability did not release exact descriptor: %s %v", state, err)
	}
}

func TestHistoryArchiveReceiptDrivenMultiChunkCompletion(t *testing.T) {
	_, a, phone, conv := archiveFixture(t, 123)
	// This test drives every chunk and receipt synchronously. The phone's
	// capability publication can race setup's coalesced sender, leaving plain
	// history copies in the exact-key sync window after archiveFixture resets
	// their ledger. Join those workers before resetting this synthetic export.
	a.stopBackgroundPosts()
	a.stopArchivePosts()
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
	if !a.archivesFor(tctx(t), phone.Self()) {
		t.Fatal("linked phone lacks current archive authority or capability")
	}
	if full, err := syncWindowFull(a.store.db, phone.Self()); err != nil || full {
		t.Fatalf("synthetic export did not start with an available sync window: %v %v", full, err)
	}
	for page := int64(1); page <= 124; page++ { // the smallest page takes one round per row
		if _, err := a.pageByHand(tctx(t), phone.Self()); err != nil {
			t.Fatal(err)
		}
		if _, err := a.archiveStep(tctx(t)); err != nil {
			t.Fatal(err)
		}
		env := archiveDescriptor(t, a)
		if err := a.FlushOutbox(tctx(t)); err != nil {
			t.Fatal(err)
		}
		if err := phone.storeReceived(tctx(t), env); err != nil {
			t.Fatal(err)
		}
		if _, err := phone.archiveImportStep(tctx(t)); err != nil {
			t.Fatal(err)
		}
		if err := phone.flushReceipts(tctx(t)); err != nil {
			t.Fatal(err)
		}
		r, err := a.Status(tctx(t), env.ID, 0)
		if err != nil || r.State != protocol.StateDelivered {
			t.Fatalf("descriptor lacks proven retention receipt: %+v %v", r, err)
		}
		if err = a.store.applyReceipt(protocol.ReceiptEvent{ID: env.ID, State: r.State, Seq: page}); err != nil {
			t.Fatal(err)
		}
		messages, err := phone.ConversationMessages(conv)
		if err != nil {
			t.Fatal(err)
		}
		n := 0
		for _, m := range messages {
			if len(m.Body) >= 4 && m.Body[:4] == "row-" {
				n++
			}
		}
		if n == 123 {
			return
		}
	}
	t.Fatal("receipt-driven bounded archives did not converge")
}

func TestHistoryArchiveDoesNotBlockExactReadSync(t *testing.T) {
	_, a, phone, conv := archiveFixture(t, 123)
	a.stopBackgroundPosts()
	a.stopArchivePosts()
	// Bootstrap may already have replicated rows before the fixture stopped
	// its daemons. This receiver must genuinely await the selected originals.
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
	if _, err := a.pageByHand(tctx(t), phone.Self()); err != nil {
		t.Fatal(err)
	}
	if _, err := a.archiveStep(tctx(t)); err != nil {
		t.Fatal(err)
	}
	descriptor := archiveDescriptor(t, a)
	if err := a.FlushOutbox(tctx(t)); err != nil {
		t.Fatal(err)
	}
	// A long backlog tries to refill while the first archive remains in
	// custody. State synchronization must keep its own bounded capacity.
	if _, err := a.pageByHand(tctx(t), phone.Self()); err != nil {
		t.Fatal(err)
	}
	var original string
	if err := a.store.db.QueryRow(`SELECT id FROM inbox WHERE conv=? AND body='row-122'`, conv).Scan(&original); err != nil {
		t.Fatal(err)
	}
	if err := a.MarkRead([]string{original}); err != nil {
		t.Fatal(err)
	}
	if _, err := a.syncReadMarks(); err != nil {
		t.Fatal(err)
	}
	var encoded string
	if err := a.store.db.QueryRow(`SELECT envelope FROM outbox WHERE recipient=? AND sub=? ORDER BY rowid DESC LIMIT 1`, phone.Address, envelope.SubReadSync).Scan(&encoded); err != nil {
		t.Fatalf("pending archive blocked a newer exact read marker: %v", err)
	}
	var marker envelope.Envelope
	if err := json.Unmarshal([]byte(encoded), &marker); err != nil {
		t.Fatal(err)
	}
	if err := phone.verifyAndStore(tctx(t), marker); err != nil {
		t.Fatal(err)
	}
	var arrived bool
	if err := phone.store.db.QueryRow(`SELECT EXISTS(SELECT 1 FROM inbox WHERE conv=? AND body='row-122')`, conv).Scan(&arrived); err != nil || arrived {
		t.Fatalf("fixture admitted the original before its archive: arrived=%v error=%v", arrived, err)
	}
	// The marker can precede the original; completing the unchanged archive
	// must apply that exact read without clearing another unseen turn.
	if err := phone.storeReceived(tctx(t), descriptor); err != nil {
		t.Fatal(err)
	}
	if _, err := phone.archiveImportStep(tctx(t)); err != nil {
		t.Fatal(err)
	}
	if _, read := readState(t, phone, conv, "row-122"); !read {
		t.Fatal("read marker did not survive the archive's delayed arrival")
	}
	if _, read := readState(t, phone, conv, "row-121"); read {
		t.Fatal("read marker cleared a different unseen turn")
	}
}

func seedArchiveSources(t *testing.T, a *Agent, conv string, n int) string {
	t.Helper()
	var original string
	if err := a.store.db.QueryRow(`SELECT id FROM inbox WHERE conv=? AND body='row-000'`, conv).Scan(&original); err != nil {
		t.Fatal(err)
	}
	// Synthetic accepted source rows in one transaction: this measures the
	// selector without signing/encrypting the entire corpus first.
	_, err := a.store.db.Exec(`WITH RECURSIVE n(x) AS (SELECT 1 UNION ALL SELECT x+1 FROM n WHERE x<?) INSERT INTO inbox(id,sender,ts,kind,body,received_at,conv,lid,origin,received_ms,verified_by) SELECT lower(hex(randomblob(16))),i.sender,i.ts,i.kind,'bulk-'||n.x,i.received_at,i.conv,lower(hex(randomblob(16))),i.origin,n.x+10000,i.verified_by FROM n JOIN inbox i ON i.id=?`, n, original)
	if err != nil {
		t.Fatal(err)
	}
	return original
}

// The newest walk and the first older page may overlap. Once past
// that overlap, a live turn must not push an otherwise eligible row into
// the deferred ledger until the next external wake.
func TestHistoryArchiveBackfillLeavesRoomForLive(t *testing.T) {
	t.Run("plain", func(t *testing.T) { backfillWithLive(t, false) })
	t.Run("older dependency", func(t *testing.T) { backfillWithLive(t, true) })
}

func backfillWithLive(t *testing.T, reply bool) {
	w, a, phone, conv := archiveFixture(t, 1)
	a.stopBackgroundPosts()
	a.stopArchivePosts()
	dev := phone.Self()
	original := seedArchiveSources(t, a, conv, 3*protocol.MaxHistoryPageEntries)
	var parent string
	if reply {
		parent = original
	}
	step := func() {
		t.Helper()
		a.convWork.historyLimit.Store(protocol.MaxHistoryPageEntries)
		if _, err := a.historyCatchupPage(tctx(t), dev); err != nil {
			t.Fatal(err)
		}
	}
	step()
	step()
	_, root := rootOf(t, w.bob, conv)
	lid := protocol.NewID()
	fresh := craft(t, w.bob, a, envelope.Inner{Kind: envelope.KindMessage, Body: "during backfill", Conv: conv, Root: root, LID: lid, ReplyTo: parent, Origin: envelope.OriginUI})
	if err := a.verifyAndStore(tctx(t), fresh); err != nil {
		t.Fatal(err)
	}
	step()
	var live, deferred, total int
	err := a.store.db.QueryRow(`SELECT count(*),count(*) FILTER (WHERE h.lid=? AND o.replication_live=1),
 (SELECT count(*) FROM history_deferred WHERE recipient_fp=?) FROM history_copies h JOIN outbox o ON o.id=h.carrier WHERE h.recipient_fp=?`, lid, dev.Fingerprint(), dev.Fingerprint()).Scan(&total, &live, &deferred)
	wantDeferred := 0
	if reply {
		wantDeferred = 1
	} // the live dependency took one more copy than reserved
	if err != nil || live != 1 || deferred != wantDeferred || total != 2*protocol.MaxHistoryPageEntries {
		t.Fatalf("copies=%d live=%d deferred=%d err=%v", total, live, deferred, err)
	}
	if reply {
		step() // no reconnect, change hint or minute timer
		if err := a.store.db.QueryRow(`SELECT count(*) FROM history_deferred WHERE recipient_fp=?`, dev.Fingerprint()).Scan(&deferred); err != nil || deferred != 0 {
			t.Fatalf("next turn left %d deferred: %v", deferred, err)
		}
	}
}

func TestHistoryArchiveTenThousandSourcesBoundedNewestFirst(t *testing.T) {
	if raceOn {
		// Its size is the protocol's part bound, so it cannot be scaled down:
		// one full 5000-entry part takes about ten minutes under the race
		// detector. The smaller archive tests run the same paths under race.
		t.Skip("one full archive part exceeds the race shard's bound")
	}
	_, a, phone, conv := archiveFixture(t, 1)
	// This test drives every source send synchronously. Join and disable the
	// fixture's leftover coalesced sender before installing its recorder;
	// queued source wakes must not read the HTTP client concurrently.
	a.stopBackgroundPosts()
	a.stopArchivePosts()
	seedArchiveSources(t, a, conv, 10000)
	var err error
	a.convWork.historyLimit.Store(archiveBackfillPage)
	if _, err = a.historyCatchupPage(tctx(t), phone.Self()); err != nil {
		t.Fatal(err)
	}
	var count int
	if err = a.store.db.QueryRow(`SELECT count(*) FROM outbox WHERE state=?`, archiveStaged).Scan(&count); err != nil {
		t.Fatal(err)
	}
	if count < 1 || count > historyPage {
		t.Fatalf("prebuilt corpus instead of one source page: %d", count)
	}
	// Even with room for a full archive page, recent stays small. The older scan
	// can combine pages, but still stops exactly at one staged part.
	combined := false
	for range historyArchiveStage/historyPage + 2 {
		before := count
		a.convWork.historyLimit.Store(archiveBackfillPage)
		if _, err = a.historyCatchupPage(tctx(t), phone.Self()); err != nil {
			t.Fatal(err)
		}
		if err = a.store.db.QueryRow(`SELECT count(*) FROM outbox WHERE state=?`, archiveStaged).Scan(&count); err != nil {
			t.Fatal(err)
		}
		combined = combined || count-before > historyPage
	}
	if !combined || count != historyArchiveStage {
		t.Fatalf("paced corpus combined=%t, staged=%d, want exactly one part", combined, count)
	}
	if err = a.archivePack(tctx(t)); err != nil {
		t.Fatal(err)
	}
	first := archiveDescriptor(t, a)
	var entries int
	if err = a.store.db.QueryRow(`SELECT count(*) FROM history_archive_entries WHERE manifest=?`, first.ID).Scan(&entries); err != nil || entries != protocol.MaxHistoryArchiveEntries {
		t.Fatalf("first part is not one full part: %d %v", entries, err)
	}
	// Production continues while that part is in flight: its round trip
	// holds no page capacity (the stop-and-wait this replaces).
	for range 8 {
		if _, err = a.pageByHand(tctx(t), phone.Self()); err != nil {
			t.Fatal(err)
		}
	}
	var unpacked int
	if err = a.store.db.QueryRow(`SELECT count(*) FROM outbox o WHERE state=? AND NOT EXISTS(SELECT 1 FROM history_archive_entries e WHERE e.child=o.id)`, archiveStaged).Scan(&unpacked); err != nil || unpacked < 1 || unpacked > 8*historyPage {
		t.Fatalf("production did not continue, bounded, while a part was in flight: %d %v", unpacked, err)
	}
	base := a.hub.http.Transport
	var posted []string
	a.hub.http.Transport = roundTripFunc(func(r *http.Request) (*http.Response, error) {
		if r.URL.Path == "/v1/messages" {
			var env envelope.Envelope
			b, _ := r.GetBody()
			err := json.NewDecoder(b).Decode(&env)
			b.Close()
			if err != nil {
				return nil, err
			}
			posted = append(posted, env.ID)
		}
		return base.RoundTrip(r)
	})
	defer func() { a.hub.http.Transport = base }()
	var before string
	a.store.db.QueryRow(`SELECT group_concat(id||':'||state||':'||coalesce(recipient_fp,'')) FROM outbox WHERE sub=?`, envelope.SubHistoryArchive).Scan(&before)
	if _, err = a.archiveStep(tctx(t)); err != nil {
		t.Fatal(err)
	}
	if err = a.FlushOutbox(tctx(t)); err != nil {
		t.Fatal(err)
	}
	if len(posted) != 1 || posted[0] != first.ID {
		var state, why string
		a.store.db.QueryRow(`SELECT state,coalesce(error,'') FROM outbox WHERE id=?`, first.ID).Scan(&state, &why)
		var exportError string
		a.store.db.QueryRow(`SELECT error FROM history_archive_export_errors LIMIT 1`).Scan(&exportError)
		why += exportError
		t.Fatalf("per-entry bootstrap relay posts: %v; descriptor=%s %s; before=%s", posted, state, why, before)
	}
	if err = phone.storeReceived(tctx(t), first); err != nil {
		t.Fatal(err)
	}
	// One full part imports thousands of children in one checkpointed step.
	importCtx, cancel := context.WithTimeout(context.Background(), 4*time.Minute)
	defer cancel()
	started := time.Now()
	if _, err = phone.archiveImportStep(importCtx); err != nil {
		t.Fatal(err)
	}
	t.Logf("imported one %d-entry part in %s", protocol.MaxHistoryArchiveEntries, time.Since(started))
	if err = a.store.applyReceipt(protocol.ReceiptEvent{ID: first.ID, State: protocol.StateDelivered, Seq: 1}); err != nil {
		t.Fatal(err)
	}
	if err = a.store.db.QueryRow(`SELECT count(*) FROM outbox WHERE state=?`, archiveAccepted).Scan(&count); err != nil || count != historyArchiveStage {
		t.Fatalf("retained descriptor did not retire pending children: %d %v", count, err)
	}
	if full, e := syncWindowFull(a.store.db, phone.Self()); e != nil || full {
		t.Fatalf("completed mapping still filled pending window: %v %v", full, e)
	}
	if _, err = a.store.db.Exec(`WITH RECURSIVE n(x) AS (SELECT 1 UNION ALL SELECT x+1 FROM n WHERE x<10000) INSERT INTO outbox(id,recipient,body,envelope,state,created_at,sub,recipient_fp) SELECT lower(hex(randomblob(16))),recipient,body,envelope,?,created_at,sub,recipient_fp FROM n JOIN outbox o ON o.id=(SELECT child FROM history_archive_entries WHERE manifest=? LIMIT 1)`, archiveAccepted, first.ID); err != nil {
		t.Fatal(err)
	}
	plan, err := a.store.db.Query("EXPLAIN QUERY PLAN "+syncWindowQuery, phone.Address, phone.Self().Fingerprint(), phone.Address, phone.Self().Fingerprint())
	if err != nil {
		t.Fatal(err)
	}
	var indexed int
	for plan.Next() {
		var id, parent, unused int
		var detail string
		if err = plan.Scan(&id, &parent, &unused, &detail); err != nil {
			plan.Close()
			t.Fatal(err)
		}
		if strings.Contains(detail, "outbox_pending_exact") || strings.Contains(detail, "outbox_archive_staged") {
			indexed++
		}
	}
	plan.Close()
	if indexed != 2 {
		t.Fatalf("pending window queries did not both use bounded state index: %d", indexed)
	}
	checked := time.Now()
	for range 100 {
		if full, e := syncWindowFull(a.store.db, phone.Self()); e != nil || full {
			t.Fatalf("10k retained rows affected pending window: %v %v", full, e)
		}
	}
	t.Logf("10k retained outbox rows: 100 indexed pending-window checks=%s", time.Since(checked))
	messages, err := phone.ConversationMessages(conv)
	if err != nil {
		t.Fatal(err)
	}
	var latest bool
	for _, m := range messages {
		latest = latest || m.Body == "bulk-10000"
	}
	if !latest {
		t.Fatal("archive omitted newest source page")
	}
	var childReceipts int
	receipts, err := phone.store.unsentReceipts()
	if err != nil {
		t.Fatal(err)
	}
	for _, r := range receipts {
		var isChild bool
		if err = phone.store.db.QueryRow(`SELECT EXISTS(SELECT 1 FROM history_archive_children WHERE id=?)`, r.id).Scan(&isChild); err != nil {
			t.Fatal(err)
		}
		if isChild {
			childReceipts++
		}
	}
	if childReceipts != 0 {
		t.Fatal("fabricated relay receipts for imported children")
	}
	// Imported copies owe no receipt, so receipt flushes never walk them.
	var owed int
	if err = phone.store.db.QueryRow(`SELECT (SELECT count(*) FROM inbox WHERE acked=0 AND id IN (SELECT id FROM history_archive_children))+(SELECT count(*) FROM quarantine WHERE acked=0 AND id IN (SELECT id FROM history_archive_children))+(SELECT count(*) FROM history_receipts WHERE acked=0 AND id IN (SELECT id FROM history_archive_children))`).Scan(&owed); err != nil || owed != 0 {
		t.Fatalf("imported copies left %d unacknowledged rows for receipt flushes: %v", owed, err)
	}
}

func TestHistoryArchiveBlockedUploadDoesNotBlockSamePhoneLive(t *testing.T) {
	w, a, phone, conv := archiveFixture(t, 55)
	if _, err := a.pageByHand(tctx(t), phone.Self()); err != nil {
		t.Fatal(err)
	}
	base := a.hub.http.Transport
	blocked, release := make(chan struct{}), make(chan struct{})
	var once sync.Once
	a.hub.http.Transport = roundTripFunc(func(r *http.Request) (*http.Response, error) {
		if r.URL.Path == "/v1/blobs" {
			once.Do(func() { close(blocked) })
			select {
			case <-release:
			case <-r.Context().Done():
				return nil, r.Context().Err()
			}
		}
		return base.RoundTrip(r)
	})
	defer func() { a.hub.http.Transport = base }()
	done := make(chan error, 1)
	go func() { _, err := a.archiveStep(tctx(t)); done <- err }()
	defer func() {
		close(release)
		if err := <-done; err != nil {
			t.Error(err)
		}
	}()
	select {
	case <-blocked:
	case <-time.After(5 * time.Second):
		t.Fatal("archive upload did not start")
	}
	start := time.Now()
	sent, err := a.Send(WithQueuedSend(context.Background(), protocol.NewID()), phone.Address, "fresh live gesture to same phone", "")
	if err != nil {
		t.Fatal(err)
	}
	deadline := time.Now().Add(5 * time.Second)
	for {
		state, _, _, _ := a.store.outboxState(sent.ID)
		if state == protocol.StateCustody {
			break
		}
		if time.Now().After(deadline) {
			t.Fatal("live message did not reach custody")
		}
		time.Sleep(time.Millisecond)
	}
	if time.Since(start) > time.Second {
		t.Fatal("live custody waited behind archive upload")
	}
	custodyLatency := time.Since(start)
	var raw string
	if err = a.store.db.QueryRow(`SELECT envelope FROM outbox WHERE id=?`, sent.ID).Scan(&raw); err != nil {
		t.Fatal(err)
	}
	var live envelope.Envelope
	if err = json.Unmarshal([]byte(raw), &live); err != nil {
		t.Fatal(err)
	}
	if err = phone.storeReceived(tctx(t), live); err != nil || !inboxHas(t, phone, sent.ID) {
		t.Fatal("phone did not admit actual live turn while archive upload held", err)
	}
	admissionLatency := time.Since(start)
	t.Logf("blocked bootstrap upload: same-phone custody=%s signed local admission=%s", custodyLatency, admissionLatency)
	if admissionLatency > 3*time.Second {
		t.Fatal("live admission waited behind blocked bootstrap upload")
	}
	_, root := rootOf(t, w.bob, conv)
	lid := protocol.NewID()
	incoming := craft(t, w.bob, a, envelope.Inner{Kind: envelope.KindMessage, Body: "fresh mirrored reply", Conv: conv, Root: root, LID: lid, Origin: envelope.OriginUI})
	if err = a.verifyAndStore(tctx(t), incoming); err != nil {
		t.Fatal(err)
	}
	if _, err = a.pageByHand(tctx(t), phone.Self()); err != nil {
		t.Fatal(err)
	}
	if err = a.store.db.QueryRow(`SELECT o.envelope FROM outbox o JOIN history_copies h ON h.carrier=o.id WHERE o.recipient=? AND h.lid=? AND o.replication_live=1`, phone.Address, lid).Scan(&raw); err != nil {
		t.Fatal("fresh same-phone mirror was blocked by cold archive window", err)
	}
	if err = a.flushOutbox(tctx(t), false); err != nil {
		t.Fatal(err)
	}
	if err = json.Unmarshal([]byte(raw), &live); err != nil {
		t.Fatal(err)
	}
	if err = phone.storeReceived(tctx(t), live); err != nil {
		t.Fatal("same-phone fresh mirror failed actual admission", err)
	}
	messages, err := phone.ConversationMessages(conv)
	if err != nil {
		t.Fatal(err)
	}
	for _, m := range messages {
		if m.Body == "fresh mirrored reply" {
			return
		}
	}
	t.Fatal("phone did not receive fresh mirrored reply while archive held")
}

func TestHistoryArchiveDescriptorNoIOUntilCiphertextRetained(t *testing.T) {
	_, a, phone, conv := archiveFixture(t, 3)
	if _, err := a.pageByHand(tctx(t), phone.Self()); err != nil {
		t.Fatal(err)
	}
	if _, err := a.archiveStep(tctx(t)); err != nil {
		t.Fatal(err)
	}
	if err := a.FlushOutbox(tctx(t)); err != nil {
		t.Fatal(err)
	}
	env := archiveDescriptor(t, a)
	var raw string
	if err := a.store.db.QueryRow(`SELECT o.envelope FROM history_archive_entries e JOIN outbox o ON o.id=e.child WHERE e.manifest=? LIMIT 1`, env.ID).Scan(&raw); err != nil {
		t.Fatal(err)
	}
	var child envelope.Envelope
	if err := json.Unmarshal([]byte(raw), &child); err != nil {
		t.Fatal(err)
	}
	// The Hub now holds the exact recipient's encrypted part. An offline
	// source must not be needed when that recipient finally fetches it.
	if err := a.Close(); err != nil {
		t.Fatal(err)
	}
	base := phone.hub.http.Transport
	phone.hub.http.Transport = roundTripFunc(func(*http.Request) (*http.Response, error) { return nil, errors.New("synthetic network blocked") })
	if err := phone.storeReceived(tctx(t), env); err != nil {
		t.Fatal(err)
	}
	var retained int
	if err := phone.store.db.QueryRow(`SELECT retained FROM history_archive_jobs WHERE id=?`, env.ID).Scan(&retained); err != nil || retained != 0 {
		t.Fatalf("dispatch performed blob work: %d %v", retained, err)
	}
	if _, err := phone.archiveImportStep(tctx(t)); err == nil {
		t.Fatal("blocked download unexpectedly succeeded")
	}
	var receipt int
	if err := phone.store.db.QueryRow(`SELECT count(*) FROM history_receipts WHERE id=?`, env.ID).Scan(&receipt); err != nil || receipt != 0 {
		t.Fatalf("descriptor acked before ciphertext durable: %d %v", receipt, err)
	}
	phone.hub.http.Transport = base
	if _, err := phone.store.db.Exec(`UPDATE history_archive_jobs SET error='' WHERE id=?`, env.ID); err != nil {
		t.Fatal(err)
	}
	if _, err := phone.archiveImportStep(tctx(t)); err != nil {
		t.Fatal(err)
	}
	if got := inboxCount(t, phone, "conv=? AND body LIKE 'row-%'", conv); got != 3 {
		t.Fatalf("Hub import with source closed stored %d of 3 messages", got)
	}
	if err := phone.storeReceived(tctx(t), env); err != nil {
		t.Fatal(err)
	}
	var done int
	if err := phone.store.db.QueryRow(`SELECT done FROM history_archive_jobs WHERE id=?`, env.ID).Scan(&done); err != nil || done != 1 {
		t.Fatal("duplicate descriptor reset completed import", err)
	}
	if _, err := os.Stat(phone.downloadPath(env.Blobs[0].ID)); !errors.Is(err, os.ErrNotExist) {
		t.Fatal("completed archive ciphertext retained", err)
	}
	tampered := child
	tampered.CT = append([]byte(nil), child.CT...)
	tampered.CT[0] ^= 1
	if err := phone.storeReceived(tctx(t), tampered); err == nil {
		t.Fatal("tampered imported-child arrival enabled relay ACK")
	}
	if err := phone.storeReceived(tctx(t), child); err != nil {
		t.Fatal("exact imported child relay overlap refused", err)
	}
	receipts, err := phone.store.unsentReceipts()
	if err != nil {
		t.Fatal(err)
	}
	for _, receipt := range receipts {
		if receipt.id == child.ID {
			return
		}
	}
	t.Fatal("actual exact child relay arrival remained ACK-suppressed")
}

func TestHistoryArchiveUploadQueueRollback(t *testing.T) {
	_, a, phone, _ := archiveFixture(t, 3)
	ctx := tctx(t)
	if _, err := a.pageByHand(ctx, phone.Self()); err != nil {
		t.Fatal(err)
	}
	if err := a.archivePack(ctx); err != nil {
		t.Fatal(err)
	}
	env := archiveDescriptor(t, a)
	if len(env.Blobs) != 1 {
		t.Fatalf("got %d archive blobs", len(env.Blobs))
	}
	blobID := env.Blobs[0].ID
	check := func(wantMessage, wantUpload string) {
		t.Helper()
		var message, upload string
		err := a.store.db.QueryRow(`SELECT o.state,u.state FROM outbox o JOIN uploads u ON o.id=u.message_id
			WHERE o.id=? AND u.blob_id=?`, env.ID, blobID).Scan(&message, &upload)
		if err != nil || message != wantMessage || upload != wantUpload {
			t.Fatalf("descriptor and upload = %q, %q, %v; want %q, %q", message, upload, err, wantMessage, wantUpload)
		}
	}
	// Neither a stopped/rekeyed recipient nor a missing upload may
	// advance just one of the two rows.
	if err := a.store.queueUploadedArchive(ctx, env.ID, "wrong", blobID); err == nil {
		t.Fatal("changed recipient queued")
	}
	if err := a.store.queueUploadedArchive(ctx, env.ID, phone.Self().Fingerprint(), protocol.NewID()); err == nil {
		t.Fatal("missing upload queued")
	}
	check(archiveUploading, protocol.BlobUploading)
	if _, err := a.store.db.Exec(`CREATE TRIGGER fail_archive_queue BEFORE UPDATE OF state ON outbox
		WHEN OLD.state='archive_uploading' AND NEW.state='queued'
		BEGIN SELECT RAISE(ABORT, 'synthetic archive queue failure'); END`); err != nil {
		t.Fatal(err)
	}
	if _, err := a.archiveStep(ctx); err == nil || !strings.Contains(err.Error(), "synthetic archive queue failure") {
		t.Fatalf("archive step error = %v", err)
	}
	check(archiveUploading, protocol.BlobUploading)
	if _, err := a.store.db.Exec("DROP TRIGGER fail_archive_queue"); err != nil {
		t.Fatal(err)
	}
	if err := a.store.resetArchiveErrors(ctx, false); err != nil {
		t.Fatal(err)
	}
	// The relay already has the ciphertext. Retry must resume from its
	// reserve response and publish the original descriptor without a PUT.
	base := a.hub.http.Transport
	a.hub.http.Transport = roundTripFunc(func(r *http.Request) (*http.Response, error) {
		if r.Method == http.MethodPut && strings.HasPrefix(r.URL.Path, "/v1/blobs/") {
			t.Error("retry sent already stored ciphertext")
		}
		return base.RoundTrip(r)
	})
	defer func() { a.hub.http.Transport = base }()
	if _, err := a.archiveStep(ctx); err != nil {
		t.Fatal(err)
	}
	check(stateQueued, protocol.BlobStored)
}
