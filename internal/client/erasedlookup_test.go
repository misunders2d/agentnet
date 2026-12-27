package client

import (
	"database/sql"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"testing"
)

// planRecorder keeps each query run through it, for EXPLAIN QUERY PLAN.
type planRecorder struct {
	db   *sql.DB
	seen []recordedQuery
}

func (r *planRecorder) QueryRow(q string, args ...any) *sql.Row {
	r.seen = append(r.seen, recordedQuery{q, args})
	return r.db.QueryRow(q, args...)
}

func queryPlan(t *testing.T, db *sql.DB, q recordedQuery) string {
	t.Helper()
	rows, err := db.Query("EXPLAIN QUERY PLAN "+q.sql, q.args...)
	if err != nil {
		t.Fatal(err)
	}
	defer rows.Close()
	var plan []string
	for rows.Next() {
		var id, parent, unused int
		var detail string
		if err = rows.Scan(&id, &parent, &unused, &detail); err != nil {
			t.Fatal(err)
		}
		plan = append(plan, detail)
	}
	return strings.Join(plan, "\n")
}

var scansInOrOut = regexp.MustCompile(`SCAN (i|o|inbox|outbox)\b`)

// The erase sweep check runs on every wake once a turn is erased, and the
// sweep's counts once per erased conversation. Each must look rows up by
// index: a scan reads every inline envelope of a large store.
func TestEraseChecksSearchIndexes(t *testing.T) {
	s, err := openStore(filepath.Join(t.TempDir(), "agent.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer s.db.Close()
	if i := slices.Index(schema, erasedLookupSchema); i < 0 || i < slices.Index(schema, queuedNewTopicSchema) {
		t.Fatal("inbox_conv_lid and outbox_history_conv must be an appended schema step")
	}
	r := &planRecorder{db: s.db.DB}
	erasedTurnText(r, "me", []string{"", "c1"}) // a wake that names its chats
	erasedTextHere(r, "me")
	var plans []string
	for _, q := range r.seen {
		plans = append(plans, queryPlan(t, s.db.DB, q))
	}
	if len(plans) != 3 {
		t.Fatalf("looked %d times, want the chats named, every turn and every copy", len(plans))
	}
	plan := strings.Join(plans, "\n")
	for _, want := range []string{"SEARCH i USING INDEX inbox_conv_lid (conv=? AND lid=?)", "SEARCH o USING INDEX outbox_history_conv (conv=?)"} {
		if !strings.Contains(plan, want) {
			t.Errorf("erasedTextHere does not %s:\n%s", want, plan)
		}
	}
	if scansInOrOut.MatchString(plan) || strings.Contains(plan, "inbox_history_pick") || strings.Contains(plan, "outbox_conv_sub") {
		t.Errorf("erasedTextHere reads a conversation's rows:\n%s", plan)
	}
	r.seen = nil
	for _, conv := range []string{"", "c1"} {
		residualCount(r, conv, "me")
		retainedCount(r, conv, "me")
	}
	for _, q := range r.seen {
		if plan := queryPlan(t, s.db.DB, q); scansInOrOut.MatchString(plan) {
			t.Errorf("%v reads every row:\n%s\n%s", q.args, q.sql, plan)
		}
	}
}

// Erased turns of a device thread ("", rows without a conversation, matched
// by id) and of a conversation (matched by conv and lid) are counted, erased
// and kept for unfinished work each in its own scope.
func TestEraseChecksByConversation(t *testing.T) {
	s, err := openStore(filepath.Join(t.TempDir(), "agent.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer s.db.Close()
	db := s.db.DB
	exec := func(q string, args ...any) {
		t.Helper()
		if _, err := db.Exec(q, args...); err != nil {
			t.Fatal(err)
		}
	}
	for _, conv := range []string{"", "c1"} {
		var c any // NULL for a device thread
		if conv != "" {
			c = conv
		}
		key := func(id string) string { // the erased turn's logical id
			if conv == "" {
				return id
			}
			return "L" + id
		}
		p := "x" + conv + "-"
		in := `INSERT INTO inbox(id, sender, ts, kind, body, received_at, claimed_fp, conv, lid, state, local) VALUES(?, 'peer/host', 1, ?, ?, 1, ?, ?, ?, ?, ?)`
		exec(in, p+"in", "message", "erased words", "peer", c, key(p+"in"), "", 0)
		exec(in, p+"ask", "question", "kept words", "peer", c, key(p+"ask"), "pending", 0)
		exec(in, p+"other", "message", "other words", "peer", c, key(p+"other"), "", 0)
		exec(in, p+"sent", "message", "own job words", "me", c, key(p+"sent"), "", 1) // own request's job
		out := `INSERT INTO outbox(id, recipient, body, envelope, state, created_at, conv, lid, kind, sub) VALUES(?, 'peer/host', ?, '{}', ?, 1, ?, ?, 'message', ?)`
		exec(out, p+"sent", "sent words", "delivered", c, key(p+"sent"), nil)
		exec(out, p+"queued", "queued words", "queued", c, key(p+"queued"), nil)
		erase := `INSERT INTO conv_erased(conv, key, lid, deletion) VALUES(?, ?, ?, 'd')`
		for _, id := range []string{"in", "ask"} {
			exec(erase, conv, "peer", key(p+id))
		}
		for _, id := range []string{"sent", "queued"} {
			exec(erase, conv, "me", key(p+id))
		}
		if conv != "" { // a history copy of the erased received turn
			exec(out, p+"hist", `{"from_key":"peer","lid":"`+key(p+"in")+`"}`, "delivered", c, p+"hist", "history")
		}
	}
	check := func(conv string, residual, retained int) {
		t.Helper()
		if n, err := residualCount(db, conv, "me"); err != nil || n != residual {
			t.Errorf("residualCount(%q) = %d %v, want %d", conv, n, err, residual)
		}
		if n, err := retainedCount(db, conv, "me"); err != nil || n != retained {
			t.Errorf("retainedCount(%q) = %d %v, want %d", conv, n, err, retained)
		}
	}
	left := func(want bool) {
		t.Helper()
		if got, err := erasedTextHere(db, "me"); err != nil || got != want {
			t.Fatalf("erasedTextHere = %v %v, want %v", got, err, want)
		}
	}
	erase := func(conv string) {
		t.Helper()
		tx, err := db.Begin()
		if err != nil {
			t.Fatal(err)
		}
		if err = eraseCoveredIn(tx, conv, "me"); err != nil {
			t.Fatal(err)
		}
		if err = tx.Commit(); err != nil {
			t.Fatal(err)
		}
	}
	left(true)
	check("", 3, 2)   // received turn, own job, sent turn; the question and queued copy are kept
	check("c1", 4, 2) // and the history copy
	erase("")
	check("", 0, 2)
	check("c1", 4, 2)
	left(true)
	erase("c1")
	check("c1", 0, 2)
	left(false)
	bodies := map[string]string{}
	rows, err := db.Query(`SELECT 'in:'||id, body FROM inbox UNION ALL SELECT 'out:'||id, body FROM outbox WHERE sub IS NULL OR sub = 'history'`)
	if err != nil {
		t.Fatal(err)
	}
	for rows.Next() {
		var id, body string
		rows.Scan(&id, &body)
		bodies[id] = body
	}
	rows.Close()
	for _, p := range []string{"x-", "xc1-"} {
		for id, want := range map[string]string{"in:" + p + "in": "", "in:" + p + "ask": "kept words", "in:" + p + "other": "other words", "in:" + p + "sent": "",
			"out:" + p + "sent": "", "out:" + p + "queued": "queued words"} {
			if got, ok := bodies[id]; !ok || got != want {
				t.Errorf("%s = %q (%v), want %q", id, got, ok, want)
			}
		}
	}
	if bodies["out:xc1-hist"] != "" {
		t.Errorf("history copy of an erased turn kept its text: %q", bodies["out:xc1-hist"])
	}
}
