package sqlitedb

import (
	"database/sql"
	"fmt"
	"runtime"
	"sync"
	"sync/atomic"
)

// Workspaces share a disk. Do not start several slow database flushes at
// once. This only arbitrates optional background work, never a commit.
var backgroundCopy sync.Mutex

// Checkpoints moves the database-page copies off the foreground writer on
// Windows. The WAL is still synced on each commit. SQLite's automatic
// checkpoint stays enabled as a backstop for missed hints and other writers.
type Checkpoints struct {
	changes atomic.Uint32
	mu      sync.Mutex
	db      *sql.DB
	frames  int
	pinned  bool
}

// BackgroundCheckpoints is optional maintenance for stores opened by Open.
// It creates no worker or connection on platforms without the measured stall.
func BackgroundCheckpoints(writer *sql.DB, path string) *Checkpoints {
	if runtime.GOOS != "windows" {
		return nil
	}
	return newCheckpoints(writer, path)
}

func newCheckpoints(writer *sql.DB, path string) *Checkpoints {
	var size int
	if writer.QueryRow("PRAGMA page_size").Scan(&size) != nil || size < 512 {
		return nil
	}
	// Open lazily. Never create a file or run migration steps on this handle.
	dsn, err := FileURI(path, "mode=rw&_pragma=busy_timeout(0)&_pragma=synchronous(FULL)")
	if err != nil {
		return nil
	}
	db, err := sql.Open("sqlite", dsn)
	if err != nil {
		return nil
	}
	db.SetMaxOpenConns(1)
	frames := min(2048, (8<<20)/size)
	if _, err = writer.Exec(fmt.Sprintf("PRAGMA wal_autocheckpoint=%d", frames*8)); err != nil {
		db.Close()
		return nil
	}
	return &Checkpoints{db: db, frames: frames}
}

// Changed samples the WAL only on writes. Concurrent hints coalesce and
// never wait for a checkpoint, a reader, or a timer.
func (c *Checkpoints) Changed() {
	if c == nil {
		return
	}
	hint := c.changes.Add(1)
	if hint%16 != 0 || !c.mu.TryLock() {
		return
	}
	if c.db == nil {
		c.mu.Unlock()
		return
	}
	go func() {
		defer c.mu.Unlock()
		// During a burst, charge only new frames to the next copy. A
		// previously pinned tail still gets a chance on the next hint.
		for range 2 {
			var busy, frames, copied int
			if c.db.QueryRow("PRAGMA main.wal_checkpoint(NOOP)").Scan(&busy, &frames, &copied) != nil || busy != 0 || frames < c.frames || frames <= copied {
				return
			}
			if (!c.pinned && frames-copied < c.frames) || !backgroundCopy.TryLock() {
				return
			}
			hint = c.changes.Load()
			var n, done int
			err := c.db.QueryRow("PRAGMA main.wal_checkpoint(PASSIVE)").Scan(&busy, &n, &done)
			backgroundCopy.Unlock()
			c.pinned = err == nil && n > done
			if err != nil || busy != 0 || done <= copied || hint == c.changes.Load() {
				return
			}
		}
	}()
}

func (c *Checkpoints) Close() error {
	if c == nil {
		return nil
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.db == nil {
		return nil
	}
	err := c.db.Close()
	c.db = nil
	return err
}
