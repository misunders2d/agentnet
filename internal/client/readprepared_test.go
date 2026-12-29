package client

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"path/filepath"
	"sync"
	"testing"
)

// A repeated plain read is parsed once, and only its parsing is kept: each
// call sees what was committed before it, in any number of callers at once.
func TestRepeatedReadIsParsedOnce(t *testing.T) {
	s, err := openStore(filepath.Join(t.TempDir(), "agent.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer s.db.Close()
	const read = `SELECT v FROM config WHERE k=?`
	var got string
	if err := s.db.QueryRow(read, "parsed-once").Scan(&got); !errors.Is(err, sql.ErrNoRows) {
		t.Fatalf("a missing row reads as %q, %v", got, err)
	}
	st := s.db.readStmts[read]
	if st == nil {
		t.Fatal("the read was not kept prepared")
	}
	for i := range 3 {
		want := fmt.Sprint("value ", i)
		if _, err := s.db.Exec(`INSERT INTO config(k,v) VALUES('parsed-once',?) ON CONFLICT(k) DO UPDATE SET v=excluded.v`, want); err != nil {
			t.Fatal(err)
		}
		if err := s.db.QueryRow(read, "parsed-once").Scan(&got); err != nil || got != want {
			t.Fatalf("read %q, %v after %q was written", got, err, want)
		}
	}
	if _, err := s.db.Exec(`ALTER TABLE config ADD COLUMN added_later TEXT`); err != nil {
		t.Fatal(err)
	}
	var wg sync.WaitGroup
	for range 8 {
		wg.Go(func() {
			for range 20 {
				var v string
				if err := s.db.QueryRowContext(context.Background(), read, "parsed-once").Scan(&v); err != nil || v != "value 2" {
					t.Errorf("a concurrent read gave %q, %v", v, err)
				}
				// Left before its last row: the next caller starts at the first.
				rows, err := s.db.Query(`SELECT value FROM json_each('[1,2,3]')`)
				if err != nil {
					t.Error(err)
					return
				}
				var n int
				if !rows.Next() || rows.Scan(&n) != nil || n != 1 {
					t.Errorf("a repeated list started at %d", n)
				}
				rows.Close()
			}
		})
	}
	wg.Wait()
	if s.db.readStmts[read] != st || len(s.db.readStmts) != 2 {
		t.Fatalf("%d reads kept, want the same 2", len(s.db.readStmts))
	}
}

// What cannot be kept runs as before: a failing read reports its own error, a
// canceled one stops, texts past the bound still answer, and nothing is
// prepared on a snapshot's handle or read after closing.
func TestReadsThatAreNotKept(t *testing.T) {
	s, err := openStore(filepath.Join(t.TempDir(), "agent.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer s.db.Close()
	const bad = `SELECT x FROM no_such_table`
	_, want := s.db.reads.Query(bad)
	if _, err := s.db.Query(bad); err == nil || want == nil || err.Error() != want.Error() {
		t.Fatalf("a failing read reports %v, want %v", err, want)
	}
	canceled, cancel := context.WithCancel(context.Background())
	cancel()
	if _, err := s.db.QueryContext(canceled, `SELECT 1`); !errors.Is(err, context.Canceled) {
		t.Fatalf("a canceled read gives %v", err)
	}
	for i := range maxReadStmts + 20 {
		var n int
		if err := s.db.QueryRow(fmt.Sprintf(`SELECT %d`, i)).Scan(&n); err != nil || n != i {
			t.Fatalf("read %d gave %d, %v", i, n, err)
		}
	}
	if n := len(s.db.readStmts); n != maxReadStmts {
		t.Fatalf("%d reads kept, want %d", n, maxReadStmts)
	}
	snapshot := readsOn(s.db.reads)
	var n int
	if err := snapshot.QueryRow(`SELECT 1`).Scan(&n); err != nil || snapshot.readStmts != nil {
		t.Fatalf("a snapshot handle kept %d reads, %v", len(snapshot.readStmts), err)
	}
	if err := s.db.Close(); err != nil {
		t.Fatal(err)
	}
	if err := s.db.QueryRow(`SELECT 1`).Scan(&n); err == nil || s.db.readStmts != nil {
		t.Fatalf("a closed store still reads (%v) or keeps %d reads", err, len(s.db.readStmts))
	}
}
