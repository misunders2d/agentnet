package client

import (
	"database/sql"
	"errors"
	"path/filepath"
	"testing"
)

// TestHistoryPagesRecentWindow pins archivePagesReady's recent window
// (release blocker on candidate run 50411877427): the source's first page of
// a chat goes at once with whatever its first paced turns staged, often a few
// rows, and the chat's next newest rows come in the next page, whose range is
// older or ties within the same second. Without a request, the reader tops
// the chat up page by page, newest first, until one page of rows is in, then
// leaves every older page on the Hub. A gone page or one of unknown size
// counts as full; a page newer than all imported is always recent; and a
// chat with nothing imported goes before another chat's top-up.
func TestHistoryPagesRecentWindow(t *testing.T) {
	s, err := openStore(filepath.Join(t.TempDir(), "agent.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer s.db.Close()
	a := &Agent{Address: "alice/phone", store: s, pageEntries: 10} // one page: 10 rows
	job := func(id, conv string, first, last int64, done, pos int, failure string) {
		t.Helper()
		if _, err := s.db.Exec(`INSERT INTO history_archive_jobs(id,envelope,source_fp,conv,first_ts,last_ts,done,pos,error) VALUES(?,'{}','fp',?,?,?,?,?,?)`, id, conv, first, last, done, pos, failure); err != nil {
			t.Fatal(err)
		}
	}
	finish := func(id string, pos int) {
		t.Helper()
		if _, err := s.db.Exec(`UPDATE history_archive_jobs SET done=1,pos=? WHERE id=?`, pos, id); err != nil {
			t.Fatal(err)
		}
	}
	next := func() string {
		t.Helper()
		var id, raw, fp, conv string
		var retained, pos int
		err := s.db.QueryRow(archivePagesReady, a.historyPageEntries()).Scan(&id, &raw, &fp, &retained, &pos, &conv)
		if errors.Is(err, sql.ErrNoRows) {
			return ""
		}
		if err != nil {
			t.Fatal(err)
		}
		return id
	}
	want := func(what, id string) {
		t.Helper()
		if got := next(); got != id {
			t.Fatalf("%s: next import %q, want %q", what, got, id)
		}
	}

	for _, tie := range []bool{false, true} {
		conv := "distinct"
		if tie {
			conv = "same-second"
		}
		older := func(ts int64) int64 {
			if tie {
				return 100
			}
			return ts
		}
		// A tiny first page (3 rows, plus the older rows they depend on).
		job(conv+"-first", conv, older(90), 100, 0, 0, "")
		job(conv+"-next", conv, older(95), older(99), 0, 0, "")
		job(conv+"-older", conv, older(80), older(94), 0, 0, "")
		job(conv+"-oldest", conv, older(70), older(79), 0, 0, "")
		want(conv+": the chat's newest page", conv+"-first")
		finish(conv+"-first", 3)
		want(conv+": 3 of 10 rows in, so the next newest page", conv+"-next")
		finish(conv+"-next", 5)
		want(conv+": 8 of 10 rows in, one more page", conv+"-older")
		finish(conv+"-older", 10)
		want(conv+": the window is full; older pages wait for a request", "")
		if _, err := s.db.Exec(`UPDATE history_archive_jobs SET done=1 WHERE conv=?`, conv); err != nil {
			t.Fatal(err)
		}
	}

	// A newer page than any imported (a late page of recent rows) is recent
	// whatever the window holds.
	job("late", "distinct", 101, 102, 0, 0, "")
	want("a page newer than all imported", "late")
	finish("late", 1)

	// A page that ended unavailable, or one of unknown size, counts as full:
	// no cascade of fetches past it.
	job("gone", "gone-chat", 50, 60, 1, 0, historyPageGone+"404")
	job("gone-older", "gone-chat", 40, 49, 0, 0, "")
	job("unknown", "unknown-chat", 50, 60, 1, 0, "")
	job("unknown-older", "unknown-chat", 40, 49, 0, 0, "")
	want("past a gone or unknown-size page", "")

	// A chat with nothing imported yet goes before another chat's top-up,
	// even when the top-up's page is newer.
	job("topup-first", "busy", 500, 500, 1, 2, "")
	job("topup-next", "busy", 499, 499, 0, 0, "")
	job("quiet-first", "quiet", 10, 10, 0, 0, "")
	want("an untouched chat's newest page first", "quiet-first")
	finish("quiet-first", 10)
	want("then the busy chat's top-up", "topup-next")
}
