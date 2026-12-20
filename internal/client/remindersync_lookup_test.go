package client

import (
	"database/sql"
	"errors"
	"path/filepath"
	"strings"
	"testing"
)

// The reminder loop looks up every mark without a local reminder on each
// local change; one such mark read the whole inbox and outbox each time.
func TestReminderOriginalLookupUsesIndexes(t *testing.T) {
	s, err := openStore(filepath.Join(t.TempDir(), "s.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer s.db.Close()
	rows, err := s.db.Query("EXPLAIN QUERY PLAN "+reminderOriginalSQL, "l", "c", "f", "f")
	if err != nil {
		t.Fatal(err)
	}
	var plan []string
	for rows.Next() {
		var id, parent, unused int
		var detail string
		if err := rows.Scan(&id, &parent, &unused, &detail); err != nil {
			t.Fatal(err)
		}
		plan = append(plan, detail)
	}
	rows.Close()
	if err := rows.Err(); err != nil || len(plan) == 0 {
		t.Fatalf("empty or incomplete plan %q: %v", plan, err)
	}
	for _, step := range plan {
		if strings.HasPrefix(step, "SCAN inbox") || strings.HasPrefix(step, "SCAN outbox") {
			t.Fatalf("reminder original lookup reads a whole table: %q", plan)
		}
	}

	exec := func(q string, args ...any) {
		t.Helper()
		if _, err := s.db.Exec(q, args...); err != nil {
			t.Fatal(err)
		}
	}
	in := func(id, conv, lid, verified, claimed string, local int) {
		exec(`INSERT INTO inbox(id,sender,ts,kind,body,received_at,conv,lid,verified_by,claimed_fp,local) VALUES(?,'p/x',1,'message','b',1,nullif(?,''),?,nullif(?,''),nullif(?,''),?)`, id, conv, lid, verified, claimed, local)
	}
	out := func(id, conv, lid, sub string) {
		exec(`INSERT INTO outbox(id,recipient,body,envelope,state,created_at,conv,lid,sub) VALUES(?,'p/x','b','{}','sent',1,nullif(?,''),?,nullif(?,''))`, id, conv, lid, sub)
	}
	in("i1", "c1", "L1", "fpA", "", 0)                                                                                   // lid set
	in("i2", "c1", "", "fpA", "", 0)                                                                                     // empty lid: the id is the logical id
	in("i3", "c1", "L3", "", "fpC", 0)                                                                                   // claimed key only
	in("i4", "", "L4", "fpA", "", 0)                                                                                     // direct, no chat
	in("i5", "c1", "L5", "fpA", "", 1)                                                                                   // local copy: never an original
	in("i6", "c1", "L6", "fpA", "", 0)                                                                                   // another key
	out("o1", "c1", "L7", "")                                                                                            // own sent turn
	out("o2", "c1", "L8", "history")                                                                                     // a carrier, not a turn
	exec(`INSERT INTO inbox(id,sender,ts,kind,body,received_at,conv,local) VALUES('i9','p/x',1,'message','b',1,'c1',0)`) // NULL lid
	find := func(conv, fp, lid, self string) string {
		t.Helper()
		var id string
		err := s.db.QueryRow(reminderOriginalSQL, lid, conv, fp, self).Scan(&id)
		if errors.Is(err, sql.ErrNoRows) {
			return ""
		}
		if err != nil {
			t.Fatal(err)
		}
		return id
	}
	for _, c := range []struct{ conv, fp, lid, self, want string }{
		{"c1", "fpA", "L1", "fpS", "i1"},
		{"c1", "fpA", "i1", "fpS", ""},
		{"c1", "fpA", "i2", "fpS", "i2"},
		{"c1", "", "i9", "fpS", "i9"},
		{"c1", "fpC", "L3", "fpS", "i3"},
		{"", "fpA", "L4", "fpS", "i4"},
		{"c1", "fpA", "L5", "fpS", ""},
		{"c1", "fpB", "L6", "fpS", ""},
		{"c1", "fpS", "L7", "fpS", "o1"},
		{"c1", "fpX", "L7", "fpS", ""},
		{"c1", "fpS", "L8", "fpS", ""},
		{"c2", "fpA", "L1", "fpS", ""},
	} {
		if got := find(c.conv, c.fp, c.lid, c.self); got != c.want {
			t.Errorf("mark %s/%s/%s: found %q, want %q", c.conv, c.fp, c.lid, got, c.want)
		}
	}
}
