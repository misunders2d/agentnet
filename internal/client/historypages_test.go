package client

import (
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"os"
	"strings"
	"testing"

	"github.com/misunders2d/agentnet/internal/envelope"
	"github.com/misunders2d/agentnet/internal/protocol"
)

// pageDescriptors packs every staged history copy for phone and returns the
// descriptors in send order, as the source's archive flow produces them.
func pageDescriptors(t *testing.T, a, phone *Agent) []envelope.Envelope {
	t.Helper()
	a.stopBackgroundPosts()
	a.stopArchivePosts()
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
			if _, err := a.store.db.Exec(`UPDATE outbox SET state='delivered' WHERE sub=? AND state IN ('queued','waiting','custody')`, envelope.SubHistoryArchive); err != nil {
				t.Fatal(err)
			}
			if !step {
				break
			}
		}
		if !more {
			var staged int
			if err := a.store.db.QueryRow(`SELECT count(*) FROM outbox WHERE state=?`, archiveStaged).Scan(&staged); err != nil {
				t.Fatal(err)
			}
			if staged == 0 {
				break
			}
		}
	}
	rows, err := a.store.db.Query(`SELECT envelope FROM outbox WHERE sub=? ORDER BY rowid`, envelope.SubHistoryArchive)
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
	if first == 0 || first > protocol.MaxHistoryPageEntries {
		t.Fatalf("eager import stored %d rows; want exactly the newest page", first)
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
	_, a, phone, conv := archiveFixture(t, rows)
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
	return phone, conv, marks
}

// unkeep returns conv's waiting pages to the state before the background
// keeping of their ciphertext reached them (archivePageToKeep).
func unkeep(t *testing.T, phone *Agent, conv string) {
	t.Helper()
	rows, err := phone.store.db.Query(`SELECT id,envelope FROM history_archive_jobs WHERE conv=? AND done=0 AND retained=1`, conv)
	if err != nil {
		t.Fatal(err)
	}
	var kept [][2]string
	for rows.Next() {
		var k [2]string
		if err := rows.Scan(&k[0], &k[1]); err != nil {
			t.Fatal(err)
		}
		kept = append(kept, k)
	}
	rows.Close()
	if len(kept) == 0 {
		t.Fatal("no kept page to unkeep")
	}
	for _, k := range kept {
		var env envelope.Envelope
		if err := json.Unmarshal([]byte(k[1]), &env); err != nil {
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
		if err := os.Remove(phone.downloadPath(in.Attachments[0].Blob.ID)); err != nil {
			t.Fatal(err)
		}
		if _, err := phone.store.db.Exec(`UPDATE history_archive_jobs SET retained=0 WHERE id=?`, k[0]); err != nil {
			t.Fatal(err)
		}
	}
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
	const rows = 450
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

	// A transient network failure before the page's ciphertext was kept:
	// the chat says so, and asking again retries the same page once the
	// network is back.
	unkeep(t, phone, conv)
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
	unkeep(t, phone, conv)
	// Gone: the Hub answers 404 for the requested page (removed before
	// this device kept it).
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
	if len(keptFiles(t, phone2, conv2)) == 0 {
		t.Fatal("no page kept before the deletion")
	}
	if _, err := phone2.DeleteConversation(tctx(t), conv2); err != nil {
		t.Fatal(err)
	}
	if left := keptFiles(t, phone2, conv2); len(left) > 0 {
		t.Fatalf("deleted chat's kept pages stay on the device: %v", left)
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

// TestHistoryPagesKeptSurviveHubCleanup: a catalogued page is delivered to
// the Hub, so `hub cleanup --delivered-older-than` may remove its ciphertext
// before anyone scrolls back. Once the chat's newest page is in, this device
// keeps every waiting page's ciphertext (still encrypted, not imported), so
// with the Hub's copy gone and the source closed every page still imports,
// one per request.
func TestHistoryPagesKeptSurviveHubCleanup(t *testing.T) {
	const rows = 450
	phone, conv, _ := onDemandPhone(t, rows)
	var waiting, kept int
	if err := phone.store.db.QueryRow(`SELECT count(*),sum(retained) FROM history_archive_jobs WHERE conv=? AND done=0`, conv).Scan(&waiting, &kept); err != nil || waiting == 0 || kept != waiting {
		t.Fatalf("%d of %d waiting pages kept: %v", kept, waiting, err)
	}
	shown := func() int { return inboxCount(t, phone, "conv=? AND body LIKE 'row-%'", conv) }
	if got := shown(); got == 0 || got > protocol.MaxHistoryPageEntries {
		t.Fatalf("keeping imported pages: %d rows shown", got)
	}
	base := phone.hub.http.Transport
	phone.hub.http.Transport = roundTripFunc(func(r *http.Request) (*http.Response, error) {
		if strings.Contains(r.URL.Path, "/v1/blobs/") {
			return &http.Response{StatusCode: http.StatusNotFound, Header: http.Header{"Content-Type": {"application/json"}}, Body: io.NopCloser(strings.NewReader(`{"error":"unknown attachment"}`)), Request: r}, nil
		}
		return base.RoundTrip(r)
	})
	for got := shown(); got < rows; got = shown() {
		if _, err := phone.RequestOlderHistory(conv); err != nil {
			t.Fatal(err)
		}
		drainPages(t, phone)
		if shown() <= got {
			older, _ := phone.OlderHistory(conv)
			t.Fatalf("a request after the Hub's cleanup imported nothing: %+v", older)
		}
	}
	if older, err := phone.OlderHistory(conv); err != nil || older.State != OlderHistoryNone {
		t.Fatalf("after every kept page: %+v %v", older, err)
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

// TestHistoryPagesKeptFileLostOrGone: kept page ciphertext lost from the
// device is fetched again instead of failing every request, and a kept page
// that ends unavailable leaves no ciphertext behind.
func TestHistoryPagesKeptFileLostOrGone(t *testing.T) {
	phone, conv, _ := onDemandPhone(t, 450)
	kept := keptFiles(t, phone, conv)
	if len(kept) < 2 {
		t.Fatalf("want two kept pages, have %v", kept)
	}
	var lost, gone string
	for id := range kept {
		if lost == "" {
			lost = id
		} else if gone == "" {
			gone = id
		}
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
	var done int
	var msg string
	if err := phone.store.db.QueryRow(`SELECT done,error FROM history_archive_jobs WHERE id=?`, lost).Scan(&done, &msg); err != nil || done != 1 || msg != "" {
		t.Fatalf("lost kept page: done=%d error=%q %v", done, msg, err)
	}
	if _, ok := keptFiles(t, phone, conv)[gone]; ok {
		t.Fatal("an unavailable page's ciphertext stays on the device")
	}
}
