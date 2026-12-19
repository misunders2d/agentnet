//go:build !android && !agentnet_sqlite_cgo

package sqlitedb

import (
	"context"
	"path/filepath"
	"testing"
	"time"
)

// Hold the checkpointer's only connection. A write, read and another
// maintenance hint must all finish before that connection is released.
func TestBackgroundCheckpointKeepsWriterFree(t *testing.T) {
	path := filepath.Join(t.TempDir(), "checkpoint.db")
	d, err := Open(path, []string{"CREATE TABLE turns(n INTEGER PRIMARY KEY)"})
	if err != nil {
		t.Fatal(err)
	}
	defer d.Close()
	c := newCheckpoints(d, path)
	if c == nil {
		t.Fatal("maintenance handle missing")
	}
	defer c.Close()
	if freshCount(t, d, "PRAGMA synchronous") != 2 || freshCount(t, c.db, "PRAGMA synchronous") != 2 || freshCount(t, d, "PRAGMA wal_autocheckpoint") != 8*c.frames {
		t.Fatal("FULL sync and fallback checkpoint required")
	}
	c.frames = 1
	ctx, cancel := context.WithTimeout(t.Context(), 3*time.Second)
	defer cancel()
	lease, err := c.db.Conn(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer lease.Close()
	for range 16 {
		c.Changed()
	}
	if c.mu.TryLock() {
		c.mu.Unlock()
		t.Fatal("expected one pass waiting for the maintenance connection")
	}
	for range 32 {
		c.Changed()
	}
	if _, err = d.ExecContext(ctx, "INSERT INTO turns VALUES(1)"); err != nil {
		t.Fatal(err)
	}
	if n := freshCount(t, d, "SELECT count(*) FROM turns"); n != 1 {
		t.Fatalf("committed rows: %d", n)
	}
	if err = lease.Close(); err != nil {
		t.Fatal(err)
	}
	c.mu.Lock()
	c.mu.Unlock()
	var busy, frames, copied int
	if err = d.QueryRow("PRAGMA main.wal_checkpoint(NOOP)").Scan(&busy, &frames, &copied); err != nil || busy != 0 || frames == 0 || copied != frames {
		t.Fatalf("checkpoint %d/%d busy=%d error=%v", copied, frames, busy, err)
	}
	if err = c.Close(); err != nil {
		t.Fatal(err)
	}
	for range 16 {
		c.Changed()
	}
}

// A reader can keep the last frame pinned while an otherwise large
// checkpoint runs. Once it leaves, finish that tail before the next writer
// reaches SQLite's automatic threshold.
func TestBackgroundCheckpointFinishesPinnedTail(t *testing.T) {
	path := filepath.Join(t.TempDir(), "tail.db")
	d, err := Open(path, []string{"CREATE TABLE turns(n INTEGER PRIMARY KEY)"})
	if err != nil {
		t.Fatal(err)
	}
	defer d.Close()
	c := newCheckpoints(d, path)
	if c == nil {
		t.Fatal("maintenance handle missing")
	}
	defer c.Close()
	c.frames = 3
	read, err := OpenReader(path, 1)
	if err != nil {
		t.Fatal(err)
	}
	defer read.Close()
	for range c.frames {
		if _, err := d.Exec("INSERT INTO turns DEFAULT VALUES"); err != nil {
			t.Fatal(err)
		}
	}
	lease, err := read.Begin()
	if err != nil {
		t.Fatal(err)
	}
	defer lease.Rollback()
	var n int
	if err := lease.QueryRow("SELECT count(*) FROM turns").Scan(&n); err != nil || n != c.frames {
		t.Fatalf("reader: %d rows, %v", n, err)
	}
	if _, err := d.Exec("INSERT INTO turns DEFAULT VALUES"); err != nil {
		t.Fatal(err)
	}
	pending := func() int {
		t.Helper()
		for range 16 {
			c.Changed()
		}
		c.mu.Lock()
		defer c.mu.Unlock()
		var busy, frames, copied int
		if err := d.QueryRow("PRAGMA main.wal_checkpoint(NOOP)").Scan(&busy, &frames, &copied); err != nil || busy != 0 {
			t.Fatalf("checkpoint busy=%d error=%v", busy, err)
		}
		return frames - copied
	}
	if got := pending(); got != 1 {
		t.Fatalf("expected one pinned frame, got %d", got)
	}
	if err := lease.Rollback(); err != nil {
		t.Fatal(err)
	}
	if got := pending(); got != 0 {
		t.Fatalf("unpinned frames left to the foreground writer: %d", got)
	}
}
