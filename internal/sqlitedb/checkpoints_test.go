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
