//go:build !android && !agentnet_sqlite_cgo

package sqlitedb

import (
	"context"
	"database/sql"
	"path/filepath"
	"testing"
	"time"
)

func checkpointDB(t *testing.T) (*sql.DB, *Checkpoints, string) {
	t.Helper()
	path := filepath.Join(t.TempDir(), "checkpoint.db")
	d, err := Open(path, []string{"CREATE TABLE turns(n INTEGER PRIMARY KEY)"})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { d.Close() })
	c := newCheckpoints(d, path)
	if c == nil {
		t.Fatal("maintenance handle missing")
	}
	t.Cleanup(func() { c.Close() })
	return d, c, path
}

// Hold the checkpointer's only connection. A write, read and another
// maintenance hint must all finish before that connection is released.
func TestBackgroundCheckpointKeepsWriterFree(t *testing.T) {
	d, c, _ := checkpointDB(t)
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

// Start a reader at the end of an existing batch, before the next write.
func checkpointReader(t *testing.T, path string, rows int) *sql.Tx {
	t.Helper()
	r, err := OpenReader(path, 1)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { r.Close() })
	lease, err := r.Begin()
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { lease.Rollback() })
	var n int
	if err = lease.QueryRow("SELECT count(*) FROM turns").Scan(&n); err != nil || n != rows {
		t.Fatalf("reader: %d rows, %v", n, err)
	}
	return lease
}

func checkpointWrite(t *testing.T, d *sql.DB) {
	t.Helper()
	if _, err := d.Exec("INSERT INTO turns DEFAULT VALUES"); err != nil {
		t.Fatal(err)
	}
}

func afterHint(t *testing.T, d *sql.DB, c *Checkpoints) int {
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

// A reader can keep the last frame pinned while an otherwise large
// checkpoint runs. Once it leaves, finish that tail before the next writer
// reaches SQLite's automatic threshold.
func TestBackgroundCheckpointFinishesPinnedTail(t *testing.T) {
	d, c, path := checkpointDB(t)
	c.frames = 3
	for range c.frames {
		checkpointWrite(t, d)
	}
	lease := checkpointReader(t, path, c.frames)
	checkpointWrite(t, d)
	if got := afterHint(t, d, c); got != 1 {
		t.Fatalf("expected one pinned frame, got %d", got)
	}
	if err := lease.Rollback(); err != nil {
		t.Fatal(err)
	}
	if got := afterHint(t, d, c); got != 0 {
		t.Fatalf("unpinned frames left to the foreground writer: %d", got)
	}
}

// A busy disk leaves this store's batch for a later hint. Once copied, a
// reader may keep the log from rewinding even though it pinned no new pages.
// That is not a reason to flush the database again for every tiny write.
func TestBackgroundCheckpointGroupsFreshFrames(t *testing.T) {
	d, c, path := checkpointDB(t)
	c.frames = 3
	func() {
		backgroundCopy.Lock()
		defer backgroundCopy.Unlock()
		for range c.frames {
			checkpointWrite(t, d)
		}
		if got := afterHint(t, d, c); got < c.frames {
			t.Fatalf("a second database flush started, only %d frames pending", got)
		}
	}()
	lease := checkpointReader(t, path, c.frames)
	if got := afterHint(t, d, c); got != 0 {
		t.Fatalf("copy after competing work left %d frames", got)
	}
	checkpointWrite(t, d)
	if got := afterHint(t, d, c); got != 1 {
		t.Fatalf("one fresh frame after a complete pass: %d pending", got)
	}
	if err := lease.Rollback(); err != nil {
		t.Fatal(err)
	}
	checkpointWrite(t, d)
	if got := afterHint(t, d, c); got != 2 {
		t.Fatalf("flushed a small tail: %d pending", got)
	}
	checkpointWrite(t, d)
	if got := afterHint(t, d, c); got != 0 {
		t.Fatalf("fresh batch left %d frames", got)
	}
}
