package client

import (
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/misunders2d/agentnet/internal/envelope"
	"github.com/misunders2d/agentnet/internal/hub"
	"github.com/misunders2d/agentnet/internal/protocol"
	"github.com/misunders2d/agentnet/internal/testhub"
)

// pageDescriptors packs every staged history copy for phone and returns the
// descriptors in send order, as the source's archive flow produces them.
func pageDescriptors(t *testing.T, a, phone *Agent) []envelope.Envelope {
	t.Helper()
	a.stopBackgroundPosts()
	a.stopArchivePosts()
	recipient, fp := phone.Address, phone.Self().Fingerprint()
	settled := false
	for i := 0; i < 400; i++ {
		more, err := a.pageByHand(tctx(t), phone.Self())
		if err != nil {
			t.Fatal(err)
		}
		// Post each descriptor to the Hub (attaching its page), then keep the
		// source's window open: these tests deliver descriptors by hand.
		for {
			step, err := a.archiveStep(tctx(t))
			if err != nil {
				t.Fatal(err)
			}
			if err := a.FlushOutbox(tctx(t)); err != nil {
				t.Fatal(err)
			}
			// Retain the fixture's window bypass only after relay custody.
			// Leave children staged until the caller applies delivery receipts.
			if _, err := a.store.db.Exec(`UPDATE outbox SET state=? WHERE sub=? AND recipient=? AND recipient_fp=? AND state=?`,
				protocol.StateDelivered, envelope.SubHistoryArchive, recipient, fp, protocol.StateCustody); err != nil {
				t.Fatal(err)
			}
			if !step {
				break
			}
		}
		if !more {
			// A staged child already bound to a retained descriptor is
			// intentionally waiting for the receipt, not another pack turn.
			var pending int
			if err := a.store.db.QueryRow(`SELECT count(*) FROM outbox o WHERE o.recipient=? AND o.recipient_fp=? AND (
                (o.state=? AND NOT EXISTS(SELECT 1 FROM history_archive_entries e JOIN outbox m ON m.id=e.manifest
                    WHERE e.child=o.id AND m.recipient=o.recipient AND m.recipient_fp=o.recipient_fp AND m.sub=? AND m.state=?))
                OR (o.sub=? AND o.state<>?))`, recipient, fp, archiveStaged, envelope.SubHistoryArchive,
				protocol.StateDelivered, envelope.SubHistoryArchive, protocol.StateDelivered).Scan(&pending); err != nil {
				t.Fatal(err)
			}
			if pending == 0 {
				settled = true
				t.Logf("history descriptor staging settled after %d rounds", i+1)
				break
			}
		}
	}
	if !settled {
		t.Fatal("history descriptor staging did not settle in 400 rounds")
	}
	rows, err := a.store.db.Query(`SELECT envelope FROM outbox WHERE sub=? AND recipient=? AND recipient_fp=? ORDER BY rowid`, envelope.SubHistoryArchive, recipient, fp)
	if err != nil {
		t.Fatal(err)
	}
	defer rows.Close()
	var out []envelope.Envelope
	for rows.Next() {
		var raw string
		var env envelope.Envelope
		if err := rows.Scan(&raw); err != nil {
			t.Fatal(err)
		}
		if err := json.Unmarshal([]byte(raw), &env); err != nil {
			t.Fatal(err)
		}
		out = append(out, env)
	}
	if err := rows.Err(); err != nil {
		t.Fatal(err)
	}
	return out
}

func pageOf(t *testing.T, a, phone *Agent, env envelope.Envelope) (protocol.HistoryPage, bool) {
	t.Helper()
	in, err := envelope.Open(env, phone.id, phone.Address, a.Self())
	if err != nil {
		t.Fatal(err)
	}
	return protocol.ParseHistoryPageName(in.Attachments[0].Name)
}

// TestHistoryPagesOnDemandWithSourceOffline is MEL-646's journey: older
// history reaches a new linked device as small single-chat pages that it
// catalogs and acknowledges at once; only the chat's newest page is fetched
// eagerly. With the source closed, scrolling back fetches exactly one older
// page from the Hub per request, newest first, until none is left.
func TestHistoryPagesOnDemandWithSourceOffline(t *testing.T) {
	const rows = 450
	_, a, phone, conv := archiveFixture(t, rows)
	a.eagerHistory = false
	descriptors := pageDescriptors(t, a, phone)
	var pages int
	for _, env := range descriptors {
		page, ok := pageOf(t, a, phone, env)
		if !ok {
			continue
		}
		pages++
		if page.Conv != conv || page.First <= 0 || page.Last < page.First {
			t.Fatalf("page catalog entry %+v for conv %s", page, conv)
		}
	}
	if pages < 3 {
		t.Fatalf("%d of %d descriptors are pages; want the chat's %d rows split into pages", pages, len(descriptors), rows)
	}
	// The source reports these copies as kept on the server, not as
	// retained by the device, once their descriptors are acknowledged.
	for i, env := range descriptors {
		if err := a.store.applyReceipt(protocol.ReceiptEvent{ID: env.ID, State: protocol.StateDelivered, Seq: int64(i + 1)}); err != nil {
			t.Fatal(err)
		}
	}
	jobs, err := a.HistoryProgress()
	if err != nil {
		t.Fatal(err)
	}
	var onServer, retainedHere int
	for _, j := range jobs {
		if j.Device == phone.Address {
			onServer, retainedHere = j.OnServer, j.Retained
		}
	}
	if onServer != rows || retainedHere != 0 {
		t.Fatalf("source progress: %d on server, %d retained; want %d on server", onServer, retainedHere, rows)
	}
	// The Hub holds every page; the source is not needed again.
	if err := a.Close(); err != nil {
		t.Fatal(err)
	}
	for _, env := range descriptors {
		if err := phone.storeReceived(tctx(t), env); err != nil {
			t.Fatal(err)
		}
	}
	var acked, retained int
	if err := phone.store.db.QueryRow(`SELECT count(*) FROM history_receipts r JOIN history_archive_jobs j ON j.id=r.id WHERE j.conv=?`, conv).Scan(&acked); err != nil {
		t.Fatal(err)
	}
	if acked != pages {
		t.Fatalf("%d of %d cataloged pages acknowledged before any fetch", acked, pages)
	}
	if err := phone.store.db.QueryRow(`SELECT count(*) FROM history_archive_jobs WHERE retained=1`).Scan(&retained); err != nil || retained != 0 {
		t.Fatalf("admission fetched %d page(s): %v", retained, err)
	}
	drain := func() {
		t.Helper()
		for i := 0; i < 20; i++ {
			more, err := phone.archiveImportStep(tctx(t))
			if err != nil {
				t.Fatal(err)
			}
			if !more {
				return
			}
		}
		t.Fatal("import did not settle")
	}
	shown := func() int { return inboxCount(t, phone, "conv=? AND body LIKE 'row-%'", conv) }
	drain()
	first := shown()
	if recentWindow(t, phone, conv, rows); first == 0 || first >= 2*protocol.MaxHistoryPageEntries {
		t.Fatalf("eager import stored %d rows; want the recent window", first)
	}
	var newest string
	if err := phone.store.db.QueryRow(`SELECT body FROM inbox WHERE conv=? AND body LIKE 'row-%' ORDER BY body DESC LIMIT 1`, conv).Scan(&newest); err != nil || newest != "row-449" {
		t.Fatalf("eager page lacks the newest message: %q %v", newest, err)
	}
	older, err := phone.OlderHistory(conv)
	if err != nil || older.State != OlderHistoryAvailable {
		t.Fatalf("older history after the newest page: %+v %v", older, err)
	}
	for got := first; got < rows; {
		older, err = phone.RequestOlderHistory(conv)
		if err != nil || older.State != OlderHistoryLoading {
			t.Fatalf("request: %+v %v", older, err)
		}
		drain()
		next := shown()
		if next <= got || next-got > protocol.MaxHistoryPageEntries {
			t.Fatalf("one request imported %d rows (from %d)", next-got, got)
		}
		got = next
	}
	older, err = phone.OlderHistory(conv)
	if err != nil || older.State != OlderHistoryNone {
		t.Fatalf("older history after every page: %+v %v", older, err)
	}
}

// onDemandPhone is TestHistoryPagesOnDemandWithSourceOffline's setup: the
// phone has cataloged every page with the source closed and imported only
// the chat's newest page. It returns the phone, the chat and alice's
// (conv, fingerprint, lid) read marks of every row, taken before closing.
func onDemandPhone(t *testing.T, rows int) (*Agent, string, [][3]string) {
	t.Helper()
	_, phone, conv, marks := onDemandWorld(t, rows)
	return phone, conv, marks
}

// onDemandWorld is onDemandPhone that also returns the world (its Hub).
func onDemandWorld(t *testing.T, rows int) (*world, *Agent, string, [][3]string) {
	t.Helper()
	w, a, phone, conv := archiveFixture(t, rows)
	a.eagerHistory = false
	descriptors := pageDescriptors(t, a, phone)
	var marks [][3]string
	r, err := a.store.db.Query(`SELECT conv,coalesce(verified_by,claimed_fp),coalesce(nullif(lid,''),id) FROM inbox WHERE conv=? AND body LIKE 'row-%'`, conv)
	if err != nil {
		t.Fatal(err)
	}
	for r.Next() {
		var m [3]string
		if err := r.Scan(&m[0], &m[1], &m[2]); err != nil {
			t.Fatal(err)
		}
		marks = append(marks, m)
	}
	r.Close()
	if err := a.Close(); err != nil {
		t.Fatal(err)
	}
	for _, env := range descriptors {
		if err := phone.storeReceived(tctx(t), env); err != nil {
			t.Fatal(err)
		}
	}
	drainPages(t, phone)
	return w, phone, conv, marks
}

// keptFiles lists conv's page ciphertext files present on phone, by job.
func keptFiles(t *testing.T, phone *Agent, conv string) map[string]string {
	t.Helper()
	rows, err := phone.store.db.Query(`SELECT id,envelope FROM history_archive_jobs WHERE conv=?`, conv)
	if err != nil {
		t.Fatal(err)
	}
	all := map[string]string{}
	for rows.Next() {
		var id, raw string
		if err := rows.Scan(&id, &raw); err != nil {
			t.Fatal(err)
		}
		all[id] = raw
	}
	rows.Close()
	files := map[string]string{}
	for id, raw := range all {
		var env envelope.Envelope
		if err := json.Unmarshal([]byte(raw), &env); err != nil {
			t.Fatal(err)
		}
		for _, b := range env.Blobs {
			if _, err := os.Stat(phone.downloadPath(b.ID)); err == nil {
				files[id] = phone.downloadPath(b.ID)
			}
		}
	}
	return files
}

// recentWindow checks that phone imported conv's recent window without
// asking (archivePagesReady): its newest pages until at least one page of
// rows (or every row there is), and no page past the one that filled it.
// It returns how many pages that took.
func recentWindow(t *testing.T, phone *Agent, conv string, total int) int {
	t.Helper()
	rows, err := phone.store.db.Query(`SELECT pos FROM history_archive_jobs WHERE conv=? AND done=1 AND error='' ORDER BY last_ts DESC,rowid`, conv)
	if err != nil {
		t.Fatal(err)
	}
	var counts []int
	for rows.Next() {
		var n int
		if err := rows.Scan(&n); err != nil {
			t.Fatal(err)
		}
		counts = append(counts, n)
	}
	rows.Close()
	window, shown := min(phone.historyPageEntries(), total), 0
	for i, n := range counts {
		if shown >= window {
			t.Fatalf("pages imported without a request: %v; page %d came after %d of %d rows were in", counts, i, shown, window)
		}
		shown += n
	}
	if shown < window {
		t.Fatalf("pages imported without a request: %v (%d rows); want a recent window of %d", counts, shown, window)
	}
	return len(counts)
}

func drainPages(t *testing.T, phone *Agent) {
	t.Helper()
	for i := 0; i < 20; i++ {
		more, err := phone.archiveImportStep(tctx(t))
		if err != nil {
			t.Fatal(err)
		}
		if !more {
			return
		}
	}
	t.Fatal("import did not settle")
}

// A late page lands with the read state the person already has, never pulls
// another chat's pages, survives a restart without duplicates, and a failed
// fetch says so and retries the same page.
func TestHistoryPagesLateImportKeepsReadStateScopeAndRestart(t *testing.T) {
	const rows = 650
	phone, conv, marks := onDemandPhone(t, rows)
	me, ok, err := phone.Person()
	if err != nil || !ok {
		t.Fatal("phone person", err)
	}
	for _, m := range marks {
		if _, err := phone.store.db.Exec(`INSERT OR IGNORE INTO read_marks(owner,conv,fingerprint,lid) VALUES(?,?,?,?)`, me.Person, m[0], m[1], m[2]); err != nil {
			t.Fatal(err)
		}
	}
	// Another chat whose newest page is in and an older one waits.
	const other = "other-chat"
	waiting := protocol.NewID()
	if _, err := phone.store.db.Exec(`INSERT INTO history_archive_jobs(id,envelope,source_fp,conv,first_ts,last_ts) SELECT ?,envelope,source_fp,?,first_ts,last_ts FROM history_archive_jobs WHERE conv=? AND done=0 LIMIT 1`, waiting, other, conv); err != nil {
		t.Fatal(err)
	}
	if _, err := phone.store.db.Exec(`INSERT INTO history_archive_jobs(id,envelope,source_fp,conv,first_ts,last_ts,done) SELECT ?,envelope,source_fp,conv,last_ts+1,last_ts+1,1 FROM history_archive_jobs WHERE conv=?`, protocol.NewID(), other); err != nil {
		t.Fatal(err)
	}
	otherBefore, err := phone.OlderHistory(other)
	if err != nil || otherBefore.State != OlderHistoryAvailable {
		t.Fatalf("other chat: %+v %v", otherBefore, err)
	}
	shown := func(p *Agent) int { return inboxCount(t, p, "conv=? AND body LIKE 'row-%'", conv) }
	before := shown(phone)

	// A transient network failure: the chat says so, and asking again
	// retries the same page once the network is back.
	base := phone.hub.http.Transport
	phone.hub.http.Transport = roundTripFunc(func(*http.Request) (*http.Response, error) { return nil, errors.New("synthetic network down") })
	if _, err := phone.RequestOlderHistory(conv); err != nil {
		t.Fatal(err)
	}
	if _, err := phone.archiveImportStep(tctx(t)); err == nil {
		t.Fatal("fetch with the network down succeeded")
	}
	if got, err := phone.OlderHistory(conv); err != nil || got.State != OlderHistoryFailed {
		t.Fatalf("failed fetch state: %+v %v", got, err)
	}
	// A normal daemon wake retries background imports, but reopening a
	// cached chat must still see the failed manual request until asked again.
	if err := phone.store.resetArchiveErrors(tctx(t), true); err != nil {
		t.Fatal(err)
	}
	if got, err := phone.OlderHistory(conv); err != nil || got.State != OlderHistoryFailed {
		t.Fatalf("background wake changed the failed page state: %+v %v", got, err)
	}
	phone.hub.http.Transport = base
	if got, err := phone.RequestOlderHistory(conv); err != nil || got.State != OlderHistoryLoading {
		t.Fatalf("retry state: %+v %v", got, err)
	}
	drainPages(t, phone)
	after := shown(phone)
	if after <= before || after-before > protocol.MaxHistoryPageEntries {
		t.Fatalf("retry imported %d rows", after-before)
	}
	if unread := inboxCount(t, phone, "conv=? AND body LIKE 'row-%' AND read_at IS NULL", conv); unread != 0 {
		t.Fatalf("%d late-imported rows unread although read on the source", unread)
	}
	var otherDone, otherRequested int
	if err := phone.store.db.QueryRow(`SELECT done,requested FROM history_archive_jobs WHERE id=?`, waiting).Scan(&otherDone, &otherRequested); err != nil || otherDone != 0 || otherRequested != 0 {
		t.Fatalf("another chat's page moved: done=%d requested=%d %v", otherDone, otherRequested, err)
	}
	if got, err := phone.OlderHistory(other); err != nil || got != otherBefore {
		t.Fatalf("another chat's state changed: %+v %v", got, err)
	}

	// Restart: the catalog and its progress are durable; the rest of the
	// chat still arrives one page per request, with no duplicate.
	if err := phone.Close(); err != nil {
		t.Fatal(err)
	}
	phone, err = Open(phone.home)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { phone.Close() })
	if got, err := phone.OlderHistory(conv); err != nil || got.State != OlderHistoryAvailable {
		t.Fatalf("after restart: %+v %v", got, err)
	}
	for got := shown(phone); got < rows; got = shown(phone) {
		if _, err := phone.RequestOlderHistory(conv); err != nil {
			t.Fatal(err)
		}
		drainPages(t, phone)
		if shown(phone) <= got {
			t.Fatal("a request after restart imported nothing")
		}
	}
	if n := inboxCount(t, phone, "conv=? AND body LIKE 'row-%'", conv); n != rows {
		t.Fatalf("%d rows after every page; want %d", n, rows)
	}
	if distinct := inboxCount(t, phone, "id IN (SELECT min(id) FROM inbox WHERE conv=? AND body LIKE 'row-%' GROUP BY body)", conv); distinct != rows {
		t.Fatalf("%d distinct bodies of %d rows", distinct, rows)
	}
}

// A deleted chat's older pages are never fetched or offered; a page the Hub
// no longer has ends as "unavailable" instead of retrying forever.
func TestHistoryPagesDeletedChatAndGonePage(t *testing.T) {
	phone, conv, _ := onDemandPhone(t, 450)
	gonePhone := phone
	// Gone: the Hub answers 404 for the requested page (an older Hub's
	// cleanup, or an older reader's plain ack, let it go).
	base := gonePhone.hub.http.Transport
	gonePhone.hub.http.Transport = roundTripFunc(func(r *http.Request) (*http.Response, error) {
		if strings.Contains(r.URL.Path, "/v1/blobs/") {
			return &http.Response{StatusCode: http.StatusNotFound, Header: http.Header{"Content-Type": {"application/json"}}, Body: io.NopCloser(strings.NewReader(`{"error":"unknown attachment"}`)), Request: r}, nil
		}
		return base.RoundTrip(r)
	})
	var pending int
	if err := phone.store.db.QueryRow(`SELECT count(*) FROM history_archive_jobs WHERE conv=? AND done=0`, conv).Scan(&pending); err != nil {
		t.Fatal(err)
	}
	for i := 0; i < pending; i++ {
		if _, err := phone.RequestOlderHistory(conv); err != nil {
			t.Fatal(err)
		}
		drainPages(t, phone)
	}
	if got, err := phone.OlderHistory(conv); err != nil || got.State != OlderHistoryUnavailable {
		t.Fatalf("every page gone: %+v %v", got, err)
	}
	gonePhone.hub.http.Transport = base
	if more, err := phone.archiveImportStep(tctx(t)); err != nil || more {
		t.Fatalf("a gone page was retried: %v %v", more, err)
	}

	// Deleted: a fresh phone whose chat was deleted fetches no older page.
	phone2, conv2, _ := onDemandPhone(t, 450)
	before := inboxCount(t, phone2, "conv=?", conv2)
	var waiting2 int
	if err := phone2.store.db.QueryRow(`SELECT count(*) FROM history_archive_jobs WHERE conv=? AND done=0`, conv2).Scan(&waiting2); err != nil || waiting2 == 0 {
		t.Fatalf("%d pages wait before the deletion: %v", waiting2, err)
	}
	phone2.stopBackgroundPosts() // keep the receipts here to read them
	if _, err := phone2.DeleteConversation(tctx(t), conv2); err != nil {
		t.Fatal(err)
	}
	// Discarded: every waiting page's ciphertext is released on the Hub.
	if got := pageAcks(t, phone2, conv2); got[protocol.AckKeep] != 0 || got[protocol.AckRelease] != waiting2 {
		t.Fatalf("deleted chat's page receipts: %v; want %d releases", got, waiting2)
	}
	if got, err := phone2.OlderHistory(conv2); err != nil || got.State != OlderHistoryNone {
		t.Fatalf("deleted chat offers older history: %+v %v", got, err)
	}
	if _, err := phone2.RequestOlderHistory(conv2); err != nil {
		t.Fatal(err)
	}
	if more, err := phone2.archiveImportStep(tctx(t)); err != nil || more {
		t.Fatalf("deleted chat's page fetched: %v %v", more, err)
	}
	if after := inboxCount(t, phone2, "conv=? AND body LIKE 'row-%' AND body<>''", conv2); after > before {
		t.Fatalf("deleted chat grew from %d to %d rows", before, after)
	}
}

// TestHistoryPagesResumeInterruptedPage: a page whose import stopped partway
// (a restart after some rows went in) is finished without a new request, even
// though its chat now shows messages and nobody asked for it again.
func TestHistoryPagesResumeInterruptedPage(t *testing.T) {
	phone, conv, _ := onDemandPhone(t, 450)
	before := inboxCount(t, phone, "conv=? AND body LIKE 'row-%'", conv)
	var id string
	if err := phone.store.db.QueryRow(`SELECT id FROM history_archive_jobs WHERE conv=? AND done=0 ORDER BY last_ts DESC LIMIT 1`, conv).Scan(&id); err != nil {
		t.Fatal(err)
	}
	// What a crash after the first batch of an older page leaves behind.
	if _, err := phone.store.db.Exec(`UPDATE history_archive_jobs SET pos=10,requested=0 WHERE id=?`, id); err != nil {
		t.Fatal(err)
	}
	drainPages(t, phone)
	var done, pos int
	if err := phone.store.db.QueryRow(`SELECT done,pos FROM history_archive_jobs WHERE id=?`, id).Scan(&done, &pos); err != nil || done != 1 {
		t.Fatalf("interrupted page left at done=%d pos=%d: %v", done, pos, err)
	}
	if after := inboxCount(t, phone, "conv=? AND body LIKE 'row-%'", conv); after <= before {
		t.Fatalf("resumed page imported nothing: %d -> %d", before, after)
	}
}

// TestHistoryPagesCarryFlaggedCopies: chat text that needs an extension
// (here a mention) rides in the chat's pages instead of splitting them into
// alternating small pages and eager parts, which would also import those
// old messages at once and leave holes in the chat.
func TestHistoryPagesCarryFlaggedCopies(t *testing.T) {
	const rows = 450
	_, a, phone, _ := archiveFixture(t, rows)
	a.eagerHistory = false
	a.stopBackgroundPosts()
	a.stopArchivePosts()
	for i := 0; i < 100; i++ {
		more, err := a.pageByHand(tctx(t), phone.Self())
		if err != nil {
			t.Fatal(err)
		}
		if !more {
			break
		}
	}
	if res, err := a.store.db.Exec(`UPDATE outbox SET mention_cap=1 WHERE state=? AND sub='history' AND rowid%5=0`, archiveStaged); err != nil {
		t.Fatal(err)
	} else if n, _ := res.RowsAffected(); n == 0 {
		t.Fatal("no staged copy flagged")
	}
	descriptors := pageDescriptors(t, a, phone)
	for _, env := range descriptors {
		if _, ok := pageOf(t, a, phone, env); !ok {
			t.Fatalf("an eager part among the chat's pages: %d descriptors", len(descriptors))
		}
	}
	if max := (rows+protocol.MaxHistoryPageEntries-1)/protocol.MaxHistoryPageEntries + 1; len(descriptors) > max {
		t.Fatalf("%d pages for %d rows; want at most %d", len(descriptors), rows, max)
	}
	var mentions int
	if err := a.store.db.QueryRow(`SELECT count(*) FROM outbox WHERE sub=? AND mention_cap=1`, envelope.SubHistoryArchive).Scan(&mentions); err != nil || mentions == 0 {
		t.Fatalf("no page carries the mention requirement: %d %v", mentions, err)
	}
}

// TestHistoryPagesSourceRevokedEndsUnavailable: pages wait for weeks; if the
// device that wrote them is revoked meanwhile they can never be admitted, so
// asking ends with "unavailable" instead of a failure on every Try again.
func TestHistoryPagesSourceRevokedEndsUnavailable(t *testing.T) {
	phone, conv, _ := onDemandPhone(t, 450)
	var from, fp string
	if err := phone.store.db.QueryRow(`SELECT json_extract(envelope,'$.from'),source_fp FROM history_archive_jobs WHERE conv=? AND done=0 LIMIT 1`, conv).Scan(&from, &fp); err != nil {
		t.Fatal(err)
	}
	if _, err := phone.store.db.Exec(`INSERT INTO config(k,v) VALUES(?,?)`, revokedDevicePrefix+from+"/"+fp, from); err != nil {
		t.Fatal(err)
	}
	before := inboxCount(t, phone, "conv=? AND body LIKE 'row-%'", conv)
	if _, err := phone.RequestOlderHistory(conv); err != nil {
		t.Fatal(err)
	}
	drainPages(t, phone)
	if got, err := phone.OlderHistory(conv); err != nil || got.State != OlderHistoryUnavailable && got.State != OlderHistoryAvailable {
		t.Fatalf("revoked source: %+v %v", got, err)
	}
	for i := 0; i < 5; i++ {
		if got, err := phone.RequestOlderHistory(conv); err != nil || got.State == OlderHistoryFailed {
			t.Fatalf("revoked source keeps failing: %+v %v", got, err)
		}
		drainPages(t, phone)
	}
	if got, err := phone.OlderHistory(conv); err != nil || got.State != OlderHistoryUnavailable {
		t.Fatalf("every page of a revoked source: %+v %v", got, err)
	}
	if after := inboxCount(t, phone, "conv=? AND body LIKE 'row-%'", conv); after != before {
		t.Fatalf("a revoked source's page was imported: %d -> %d", before, after)
	}
}

// TestHistoryPagesNoteOnlyTheirChat: asking for and importing a page change
// only that chat's view, never the chat list or another chat. (A page the Hub
// lost goes through the shared file-gone path, which is not scoped.)
func TestHistoryPagesNoteOnlyTheirChat(t *testing.T) {
	phone, conv, _ := onDemandPhone(t, 450)
	phone.stopBackgroundPosts()
	phone.stopArchivePosts()
	// Settle the continuity refresh the setup's imports left due.
	for _, c := range []string{conv, "another chat"} {
		if _, _, err := phone.ChatViewMark(c); err != nil {
			t.Fatal(err)
		}
	}
	phone.ViewMark()
	notedIn(t, phone, conv, func() {
		if _, err := phone.RequestOlderHistory(conv); err != nil {
			t.Fatal(err)
		}
	})
	notedIn(t, phone, conv, func() { drainPages(t, phone) })
}

// pageAcks counts conv's page receipts not yet taken by the Hub, by what
// they say about the page's ciphertext (pageAttachments).
func pageAcks(t *testing.T, phone *Agent, conv string) map[string]int {
	t.Helper()
	pending, err := phone.store.unsentReceipts()
	if err != nil {
		t.Fatal(err)
	}
	out := map[string]int{}
	for _, r := range pending {
		var n int
		if err := phone.store.db.QueryRow(`SELECT count(*) FROM history_archive_jobs WHERE id=? AND conv=?`, r.id, conv).Scan(&n); err != nil {
			t.Fatal(err)
		}
		if n == 1 {
			out[r.attachments]++
		}
	}
	return out
}

// pagesWaitKept checks conv's waiting pages before any request: none was
// fetched or kept here, and each one's ack asks the Hub to keep it.
func pagesWaitKept(t *testing.T, phone *Agent, conv string) {
	t.Helper()
	var waiting, fetched, keep int
	if err := phone.store.db.QueryRow(`SELECT count(*),coalesce(sum(j.retained),0),coalesce(sum((SELECT `+pageAttachments+` FROM history_receipts r WHERE r.id=j.id)=?),0) FROM history_archive_jobs j WHERE j.conv=? AND j.done=0`, protocol.AckKeep, conv).Scan(&waiting, &fetched, &keep); err != nil {
		t.Fatal(err)
	}
	if waiting == 0 || fetched != 0 || keep != waiting {
		t.Fatalf("%d waiting pages, %d fetched ahead, %d acknowledged with keep", waiting, fetched, keep)
	}
}

// bodyFetches counts the attachment bodies device has fetched from the Hub.
func bodyFetches(w *world, device string) int {
	n := 0
	for _, r := range w.hub.Requests() {
		if strings.HasPrefix(r, device+" GET /v1/blobs/") && strings.HasSuffix(r, "/data") {
			n++
		}
	}
	return n
}

// hubCleanup stops the Hub, runs `hub cleanup` with every delivered copy past
// its age (an operator's ordinary maintenance), reports what the Hub keeps
// for readers, and starts it again on the same address.
func hubCleanup(t *testing.T, w *world) (removed, kept hub.Amount) {
	t.Helper()
	w.hub.Stop()
	m, err := hub.OpenMaintenance(w.hub.Dir)
	if err != nil {
		t.Fatal(err)
	}
	removed, err = m.Cleanup(-time.Hour, -time.Hour, time.Hour)
	if err != nil {
		t.Fatal(err)
	}
	u, err := m.Usage()
	if err != nil {
		t.Fatal(err)
	}
	if err := m.Close(); err != nil {
		t.Fatal(err)
	}
	w.hub = testhub.Start(t, w.hub.Dir, w.hub.Addr, "")
	return removed, u.Kept
}

// TestHistoryPagesHubKeepsThroughCleanup is the owner's low-cost journey
// (MEL-646): a returning reader transfers only the chat's newest page body,
// then exactly one older page per scroll, even after the Hub's ordinary
// cleanup ran while the source and the reader were both offline. The reader's
// descriptor acks ask the Hub to keep waiting pages; an imported page and a
// deleted chat's pages are released and then reclaimed by cleanup.
func TestHistoryPagesHubKeepsThroughCleanup(t *testing.T) {
	const rows = 650
	w, phone, conv, _ := onDemandWorld(t, rows) // source closed, newest page imported
	shown := func() int { return inboxCount(t, phone, "conv=? AND body LIKE 'row-%'", conv) }
	var waiting int
	if err := phone.store.db.QueryRow(`SELECT count(*) FROM history_archive_jobs WHERE conv=? AND done=0`, conv).Scan(&waiting); err != nil || waiting < 2 {
		t.Fatalf("%d pages wait: %v", waiting, err)
	}
	// Before any scroll: the recent window's bodies (newest pages to one
	// page of rows); nothing older fetched ahead.
	drainPages(t, phone)
	if got, want := bodyFetches(w, phone.Address), recentWindow(t, phone, conv, rows); got != want {
		t.Fatalf("%d page bodies fetched before any scroll; want the %d of the recent window", got, want)
	}
	if err := phone.flushReceipts(tctx(t)); err != nil {
		t.Fatal(err)
	}
	if acks := pageAcks(t, phone, conv); len(acks) != 0 {
		t.Fatalf("receipts left after a flush: %v", acks)
	}
	if err := phone.Close(); err != nil { // the reader goes offline too
		t.Fatal(err)
	}
	removed, kept := hubCleanup(t, w)
	if kept.Files != waiting || removed.Files == 0 {
		t.Fatalf("cleanup removed %d files and kept %d; want the imported page removed and %d waiting pages kept", removed.Files, kept.Files, waiting)
	}

	// The reader returns; the source stays offline. One scroll: one body,
	// exactly the newest waiting page.
	phone, err := Open(phone.home)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { phone.Close() })
	var next string
	var nextLast int64
	if err := phone.store.db.QueryRow(`SELECT id,last_ts FROM history_archive_jobs WHERE conv=? AND done=0 ORDER BY last_ts DESC LIMIT 1`, conv).Scan(&next, &nextLast); err != nil {
		t.Fatal(err)
	}
	drainPages(t, phone)
	fetched := bodyFetches(w, phone.Address)
	if fetched != 0 {
		t.Fatalf("%d page bodies fetched on return before a scroll", fetched)
	}
	before := shown()
	if _, err := phone.RequestOlderHistory(conv); err != nil {
		t.Fatal(err)
	}
	drainPages(t, phone)
	if got := bodyFetches(w, phone.Address); got != 1 {
		t.Fatalf("one scroll fetched %d page bodies", got)
	}
	var done int
	if err := phone.store.db.QueryRow(`SELECT done FROM history_archive_jobs WHERE id=?`, next).Scan(&done); err != nil || done != 1 {
		t.Fatalf("the requested page: done=%d %v", done, err)
	}
	if got := shown(); got <= before || got-before > protocol.MaxHistoryPageEntries {
		t.Fatalf("one scroll imported %d rows", got-before)
	}
	if older, err := phone.OlderHistory(conv); err != nil || older.State != OlderHistoryAvailable {
		t.Fatalf("after one scroll: %+v %v", older, err)
	}

	// Its release lets the next cleanup reclaim that page only.
	if err := phone.flushReceipts(tctx(t)); err != nil {
		t.Fatal(err)
	}
	if removed, kept = hubCleanup(t, w); removed.Files != 1 || kept.Files != waiting-1 {
		t.Fatalf("cleanup after one release removed %d, kept %d; want 1 and %d", removed.Files, kept.Files, waiting-1)
	}

	// Discarded: deleting the chat releases every page still waiting.
	if _, err := phone.DeleteConversation(tctx(t), conv); err != nil {
		t.Fatal(err)
	}
	if err := phone.flushReceipts(tctx(t)); err != nil {
		t.Fatal(err)
	}
	if removed, kept = hubCleanup(t, w); removed.Files != waiting-1 || kept.Files != 0 {
		t.Fatalf("cleanup after the deletion removed %d, kept %d; want %d and 0", removed.Files, kept.Files, waiting-1)
	}
	if got := bodyFetches(w, phone.Address); got != 0 {
		t.Fatalf("the deletion fetched %d page bodies", got)
	}
}

// TestHistoryPagesReleaseFollowsImport: a keep receipt in flight when its
// page finishes importing does not count as sent: the release goes next,
// also after a restart; a page catalogued by an earlier build with a plain
// ack is acknowledged once more with keep.
func TestHistoryPagesReleaseFollowsImport(t *testing.T) {
	phone, conv, _ := onDemandPhone(t, 450)
	phone.stopBackgroundPosts()
	var id string
	if err := phone.store.db.QueryRow(`SELECT id FROM history_archive_jobs WHERE conv=? AND done=0 ORDER BY last_ts DESC LIMIT 1`, conv).Scan(&id); err != nil {
		t.Fatal(err)
	}
	if err := phone.store.resendReceipt(id); err != nil { // its keep not yet taken
		t.Fatal(err)
	}
	attachmentsOf := func() (string, bool) {
		t.Helper()
		pending, err := phone.store.unsentReceipts()
		if err != nil {
			t.Fatal(err)
		}
		for _, r := range pending {
			if r.id == id {
				return r.attachments, true
			}
		}
		return "", false
	}
	inFlight, _ := phone.store.unsentReceipts()
	var sent []receipt
	for _, r := range inFlight {
		if r.id == id {
			sent = append(sent, r)
		}
	}
	if len(sent) != 1 || sent[0].attachments != protocol.AckKeep {
		t.Fatalf("waiting page's receipt: %+v", sent)
	}
	// The page is requested and imported while its keep is in flight.
	if _, err := phone.RequestOlderHistory(conv); err != nil {
		t.Fatal(err)
	}
	drainPages(t, phone)
	if err := phone.store.markAcked(sent...); err != nil { // the keep's response
		t.Fatal(err)
	}
	if got, ok := attachmentsOf(); !ok || got != protocol.AckRelease {
		t.Fatalf("after the import: %q %v; want a release still to send", got, ok)
	}
	if err := phone.Close(); err != nil {
		t.Fatal(err)
	}
	phone, err := Open(phone.home)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { phone.Close() })
	phone.stopBackgroundPosts()
	if got, ok := attachmentsOf(); !ok || got != protocol.AckRelease {
		t.Fatalf("after a restart: %q %v; want the release", got, ok)
	}
	// An earlier build's plain ack: the migration asks once more, with keep.
	if _, err := phone.store.db.Exec(`UPDATE history_receipts SET acked=1 WHERE id IN (SELECT id FROM history_archive_jobs WHERE conv=?)`, conv); err != nil {
		t.Fatal(err)
	}
	if _, err := phone.store.db.Exec(historyPageKeepSchema[strings.LastIndex(historyPageKeepSchema, "UPDATE history_receipts"):]); err != nil {
		t.Fatal(err)
	}
	var waiting int
	if err := phone.store.db.QueryRow(`SELECT count(*) FROM history_archive_jobs WHERE conv=? AND done=0`, conv).Scan(&waiting); err != nil {
		t.Fatal(err)
	}
	if acks := pageAcks(t, phone, conv); acks[protocol.AckKeep] != waiting || acks[protocol.AckRelease] != 0 {
		t.Fatalf("interim pages after the upgrade: %v; want %d keep", acks, waiting)
	}
}

// TestHistoryPagesNextChatNotBlocked: while catch-up still runs and a part is
// in flight, one chat's short last page must not hold back the next chat's
// pages (the window of HistoryArchiveWindow parts stays usable).
func TestHistoryPagesNextChatNotBlocked(t *testing.T) {
	_, a, phone, conv := archiveFixture(t, 450)
	a.eagerHistory = false
	a.stopBackgroundPosts()
	a.stopArchivePosts()
	for i := 0; i < 100; i++ {
		more, err := a.pageByHand(tctx(t), phone.Self())
		if err != nil {
			t.Fatal(err)
		}
		if !more {
			break
		}
	}
	// The last 200 staged rows stand for a second chat; catch-up still runs.
	const other = "second-chat"
	if _, err := a.store.db.Exec(`UPDATE outbox SET conv=? WHERE rowid IN (SELECT rowid FROM outbox WHERE state=? AND conv=? ORDER BY rowid DESC LIMIT 200)`, other, archiveStaged, conv); err != nil {
		t.Fatal(err)
	}
	if _, err := a.store.db.Exec(`UPDATE history_jobs SET state='running' WHERE device=?`, phone.Address); err != nil {
		t.Fatal(err)
	}
	for i := 0; i < 6; i++ { // parts stay in flight: nothing is delivered
		if err := a.archivePack(tctx(t)); err != nil {
			t.Fatal(err)
		}
	}
	var convs []string
	rows, err := a.store.db.Query(`SELECT s.name FROM outbox o JOIN sent_attachments s ON s.message_id=o.id WHERE o.sub=? ORDER BY o.rowid`, envelope.SubHistoryArchive)
	if err != nil {
		t.Fatal(err)
	}
	for rows.Next() {
		var name string
		if err := rows.Scan(&name); err != nil {
			t.Fatal(err)
		}
		if p, ok := protocol.ParseHistoryPageName(name); ok {
			convs = append(convs, p.Conv)
		} else {
			convs = append(convs, "eager")
		}
	}
	rows.Close()
	if len(convs) < 3 || convs[len(convs)-1] != other {
		t.Fatalf("pages packed with parts in flight: %v; want the first chat's pages then the second chat's", convs)
	}
}

// keepLocally stores page id's ciphertext on phone as an earlier build kept
// it ahead of a request (retained=1).
func keepLocally(t *testing.T, phone *Agent, id string) {
	t.Helper()
	var raw string
	if err := phone.store.db.QueryRow(`SELECT envelope FROM history_archive_jobs WHERE id=?`, id).Scan(&raw); err != nil {
		t.Fatal(err)
	}
	var env envelope.Envelope
	if err := json.Unmarshal([]byte(raw), &env); err != nil {
		t.Fatal(err)
	}
	source, _, _, err := phone.store.peer(env.From)
	if err != nil {
		t.Fatal(err)
	}
	in, err := envelope.Open(env, phone.id, phone.Address, source)
	if err != nil {
		t.Fatal(err)
	}
	att := in.Attachments[0]
	if err := phone.fetchCiphertext(tctx(t), FileInfo{BlobID: att.Blob.ID, Name: att.Name, Size: att.Size, SHA256: att.SHA256, ctSize: att.Blob.Size, ctSHA256: att.Blob.SHA256}); err != nil {
		t.Fatal(err)
	}
	if _, err := phone.store.db.Exec(`UPDATE history_archive_jobs SET retained=1 WHERE id=?`, id); err != nil {
		t.Fatal(err)
	}
}

// TestHistoryPagesKeptFileLostOrGone: pages an earlier build kept on the
// device stay usable without a new fetch, are never added to, a lost one is
// fetched again on request instead of failing, and one that ends unavailable
// leaves no ciphertext behind.
func TestHistoryPagesKeptFileLostOrGone(t *testing.T) {
	w, phone, conv, _ := onDemandWorld(t, 700)
	var ids []string
	rows, err := phone.store.db.Query(`SELECT id FROM history_archive_jobs WHERE conv=? AND done=0 ORDER BY last_ts DESC`, conv)
	if err != nil {
		t.Fatal(err)
	}
	for rows.Next() {
		var id string
		if err := rows.Scan(&id); err != nil {
			t.Fatal(err)
		}
		ids = append(ids, id)
	}
	rows.Close()
	if len(ids) < 3 {
		t.Fatalf("want three waiting pages, have %d", len(ids))
	}
	held, lost, gone := ids[0], ids[1], ids[2]
	for _, id := range []string{held, lost, gone} {
		keepLocally(t, phone, id)
	}
	kept := keptFiles(t, phone, conv)
	base := bodyFetches(w, phone.Address)
	// A locally kept page imports on request with no body fetched.
	if _, err := phone.RequestOlderHistory(conv); err != nil {
		t.Fatal(err)
	}
	drainPages(t, phone)
	var done int
	if err := phone.store.db.QueryRow(`SELECT done FROM history_archive_jobs WHERE id=?`, held).Scan(&done); err != nil || done != 1 {
		t.Fatalf("locally kept page: done=%d %v", done, err)
	}
	if got := bodyFetches(w, phone.Address); got != base {
		t.Fatalf("a locally kept page fetched %d bodies", got-base)
	}
	if err := os.Remove(kept[lost]); err != nil {
		t.Fatal(err)
	}
	if _, err := phone.store.db.Exec(`UPDATE history_archive_jobs SET requested=1 WHERE id=?`, lost); err != nil {
		t.Fatal(err)
	}
	if _, err := phone.store.db.Exec(`UPDATE history_archive_jobs SET done=1,requested=0,error=? WHERE id=?`, historyPageGone+"test", gone); err != nil {
		t.Fatal(err)
	}
	drainPages(t, phone)
	var msg string
	if err := phone.store.db.QueryRow(`SELECT done,error FROM history_archive_jobs WHERE id=?`, lost).Scan(&done, &msg); err != nil || done != 1 || msg != "" {
		t.Fatalf("lost kept page: done=%d error=%q %v", done, msg, err)
	}
	if got := bodyFetches(w, phone.Address); got != base+1 {
		t.Fatalf("the lost page fetched %d bodies; want 1", got-base)
	}
	if left := keptFiles(t, phone, conv); len(left) != 0 {
		t.Fatalf("ciphertext left on the device: %v", left)
	}
}
