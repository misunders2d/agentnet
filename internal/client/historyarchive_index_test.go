package client

import (
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/misunders2d/agentnet/internal/sqlitedb"
)

func TestHistoryArchivePendingJobsIndexedAfterCompletedHistory(t *testing.T) {
	db, err := sqlitedb.Open(filepath.Join(t.TempDir(), "store.db"), schema)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	if _, err = db.Exec(`WITH RECURSIVE n(x) AS (SELECT 1 UNION ALL SELECT x+1 FROM n WHERE x<10000) INSERT INTO history_archive_jobs(id,envelope,source_fp,done) SELECT 'completed-'||x,'{}','synthetic',1 FROM n`); err != nil {
		t.Fatal(err)
	}
	if _, err = db.Exec(`INSERT INTO history_archive_jobs(id,envelope,source_fp,error) VALUES ('failed','{}','synthetic','unavailable'),('first','{}','synthetic',''),('second','{}','synthetic','')`); err != nil {
		t.Fatal(err)
	}
	const selectPending = `SELECT id,envelope,source_fp,retained,pos FROM history_archive_jobs WHERE done=0 AND error='' ORDER BY rowid LIMIT 1`
	for _, query := range []string{selectPending, resetArchiveImportErrors} {
		rows, err := db.Query("EXPLAIN QUERY PLAN " + query)
		if err != nil {
			t.Fatal(err)
		}
		indexed := false
		for rows.Next() {
			var id, parent, unused int
			var detail string
			if err = rows.Scan(&id, &parent, &unused, &detail); err != nil {
				rows.Close()
				t.Fatal(err)
			}
			// An AFTER UPDATE trigger (view_cover_history_archive_jobs_set)
			// makes the reset collect its rowids from the index first: the
			// same bounded search, reported as a covering one.
			if strings.Contains(detail, "SEARCH history_archive_jobs USING INDEX history_archive_jobs_pending") ||
				strings.Contains(detail, "SEARCH history_archive_jobs USING COVERING INDEX history_archive_jobs_pending") {
				indexed = true
			}
			if strings.Contains(detail, "SCAN history_archive_jobs") || strings.Contains(detail, "TEMP B-TREE") {
				rows.Close()
				t.Fatalf("pending job query scans completed history or sorts: %s", detail)
			}
		}
		err = rows.Err()
		rows.Close()
		if err != nil || !indexed {
			t.Fatalf("pending job query lacks its bounded index: %v", err)
		}
	}
	assertFirst := func(want string) {
		t.Helper()
		var id, envelope, fingerprint string
		var retained, pos int
		if err := db.QueryRow(selectPending).Scan(&id, &envelope, &fingerprint, &retained, &pos); err != nil || id != want {
			t.Fatalf("earliest eligible job: got %q, want %q: %v", id, want, err)
		}
	}
	assertFirst("first")
	if _, err = db.Exec(`UPDATE history_archive_jobs SET done=1 WHERE id='first'`); err != nil {
		t.Fatal(err)
	}
	assertFirst("second")
	res, err := db.Exec(resetArchiveImportErrors)
	if err != nil {
		t.Fatal(err)
	}
	if n, err := res.RowsAffected(); err != nil || n != 1 {
		t.Fatalf("retry reset updated %d rows, want one failed job: %v", n, err)
	}
	assertFirst("failed")
	var completed int
	if err = db.QueryRow(`SELECT count(*) FROM history_archive_jobs WHERE done=1`).Scan(&completed); err != nil || completed != 10001 {
		t.Fatalf("wake reset changed completed jobs: %d %v", completed, err)
	}
}

// Every delivered receipt checks for archived files, including ordinary
// messages. The lookup must start with that one manifest, and a text page
// must never visit the writer once per child to delete nonexistent uploads.
func TestArchiveReceiptOnlyReleasesItsFiles(t *testing.T) {
	home := t.TempDir()
	s, err := openStore(filepath.Join(home, "store.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer s.db.Close()
	a := &Agent{store: s, home: home, Logf: t.Logf}
	if err := os.Mkdir(filepath.Join(home, "spool"), 0700); err != nil {
		t.Fatal(err)
	}
	for _, name := range []string{"file", "other"} {
		if err := os.WriteFile(a.spoolPath(name), []byte("encrypted"), 0600); err != nil {
			t.Fatal(err)
		}
	}
	if _, err := s.db.Exec(`
INSERT INTO outbox(id,recipient,body,envelope,state,created_at) VALUES
 ('text','peer/x','','{"id":"text"}','archive_accepted',1),
 ('file','peer/x','','{"id":"file","blobs":[{"id":"file"}]}','archive_accepted',1),
 ('other','peer/x','','{"id":"other","blobs":[{"id":"other"}]}','archive_accepted',1);
INSERT INTO history_archive_entries(child,manifest) VALUES ('text','page'),('file','page'),('other','other-page');
INSERT INTO uploads(blob_id,message_id,state) VALUES ('file','file','stored'),('other','other','stored')`); err != nil {
		t.Fatal(err)
	}
	var query string
	var deletes int
	trace := func(q string) {
		if strings.Contains(q, "history_archive_entries") {
			query = q
		}
		if strings.HasPrefix(q, "DELETE FROM uploads") {
			deletes++
		}
	}
	s.db.trace.Store(&trace)
	if err := a.releaseAcceptedArchiveSpool("page"); err != nil {
		t.Fatal(err)
	}
	s.db.trace.Store(nil)
	if deletes != 1 {
		t.Errorf("one file to release, got %d upload deletes", deletes)
	}
	if _, err := os.Stat(a.spoolPath("file")); !os.IsNotExist(err) {
		t.Errorf("accepted file still spooled: %v", err)
	}
	if _, err := os.Stat(a.spoolPath("other")); err != nil {
		t.Fatal(err)
	}
	var remaining string
	if err := s.db.QueryRow("SELECT group_concat(message_id) FROM uploads").Scan(&remaining); err != nil || remaining != "other" {
		t.Fatalf("remaining uploads %q, %v", remaining, err)
	}
	plan := queryPlan(t, s.db.reads, recordedQuery{query, []any{"page", archiveAccepted, 100}})
	if !strings.Contains(plan, "history_archive_manifest (manifest=?)") || strings.Contains(plan, "outbox_pending_exact (state=?)") {
		t.Errorf("receipt searches unrelated history:\n%s", plan)
	}
}

func TestHistoryPageLookupsUseChatIndex(t *testing.T) {
	s, err := openStore(filepath.Join(t.TempDir(), "store.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer s.db.Close()
	a := &Agent{store: s}
	var state string
	trace := func(q string) { state = q }
	s.db.trace.Store(&trace)
	if _, err := a.OlderHistory("chat"); err != nil {
		t.Fatal(err)
	}
	s.db.trace.Store(nil)
	for _, check := range []struct {
		sql   string
		args  []any
		seeks int
	}{
		{state, []any{"chat", "chat", "chat", "chat", historyPageGone + "%"}, 4},
		{archivePagesReady, []any{200}, 2},
	} {
		if plan := queryPlan(t, s.db.reads, recordedQuery{check.sql, check.args}); strings.Count(plan, "history_archive_jobs_conv (conv=? AND done=?") < check.seeks {
			t.Errorf("history looks outside the selected chat:\n%s", plan)
		}
	}
}

func TestHistoryPageFillingSkipsOnlyPartialTextAfterTheFirst(t *testing.T) {
	s, err := openStore(filepath.Join(t.TempDir(), "store.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer s.db.Close()
	exec := func(query string) {
		t.Helper()
		if _, err := s.db.Exec(query); err != nil {
			t.Fatal(err)
		}
	}
	exec(`INSERT INTO history_jobs(device,fingerprint,pos,convs_total,state,created_at,updated_at) VALUES('own/dev','fp','',1,'running',1,1);
INSERT INTO outbox(id,recipient,recipient_fp,conv,sub,body,envelope,state,created_at) VALUES
 ('original','peer','p','chat','','','{}','delivered',1),
 ('a','own/dev','fp','chat','history','','{}','archive_staged',1),
 ('b','own/dev','fp','chat','history','','{}','archive_staged',1);
INSERT INTO history_copies(recipient_fp,conv,author,lid,hash,carrier,source_dir,source_id) VALUES
 ('fp','chat','p','a','h','a','out','original'),('fp','chat','p','b','h','b','out','original')`)
	check := func(name string, want bool) {
		t.Helper()
		var wait bool
		if err := s.db.QueryRow(fillingArchivePage, "own/dev", "fp", archiveStaged).Scan(&wait); err != nil || wait != want {
			t.Fatalf("%s: waiting=%v, want %v: %v", name, wait, want, err)
		}
	}
	check("newest", false)
	exec(`INSERT INTO outbox(id,recipient,recipient_fp,conv,sub,body,envelope,state,created_at) VALUES
 ('first','own/dev','fp','chat','history','','{}','archive_accepted',1);
INSERT INTO history_archive_entries(child,manifest) VALUES('first','first-part')`)
	check("more coming", true)
	var decoded bool
	trace := func(sql string) { decoded = decoded || strings.Contains(sql, "SELECT o.envelope,o.recipient_fp") }
	s.db.trace.Store(&trace)
	a := &Agent{store: s}
	if err := a.archivePack(tctx(t)); err != nil || decoded {
		t.Fatalf("packing page still growing: decoded=%v, err=%v", decoded, err)
	}
	s.db.trace.Store(nil)
	exec(`UPDATE outbox SET conv='other' WHERE id='b'`)
	check("next chat", false)
	exec(`UPDATE outbox SET conv='chat',envelope='{"blobs":[{}]}' WHERE id='b'`)
	check("structural file", false)
	exec(`UPDATE outbox SET envelope='{}' WHERE id='b'; UPDATE outbox SET created_at=0 WHERE id='original'`)
	check("missing source time", false)
	exec(`UPDATE outbox SET created_at=1 WHERE id='original'; UPDATE history_jobs SET state='done'`)
	check("last page", false)
	// A copy changed after packing must not be bound to the old ciphertext.
	for _, raw := range []string{`{"id":"changed"}`, "{}"} {
		res, err := s.db.Exec(bindArchiveChild, "next-part", "b", archiveStaged, "own/dev", "fp", raw)
		if err != nil {
			t.Fatal(err)
		}
		if n, err := res.RowsAffected(); err != nil || (n == 1) != (raw == "{}") {
			t.Fatalf("bound %d rows for %s: %v", n, raw, err)
		}
	}
}
