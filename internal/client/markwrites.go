package client

import (
	"context"
	"os"
	"runtime"
	"time"
)

// An open Pi, OMP or Claude session watches this home for writes to agent.db
// (cmd/agentnet/hooks). macOS reports a changed file to a folder's watcher
// only when the file is closed, and the daemon keeps its database open, so
// there no such session would hear of what the daemon stores. MarkWrites
// touches the database file's time after each stored change, which macOS
// reports at once. SQLite does not look at that time. Other systems report
// the write itself: there it returns at once, as it does when ctx ends.
func (a *Agent) MarkWrites(ctx context.Context) {
	if runtime.GOOS != "darwin" {
		return
	}
	_, db := paths(a.home)
	markWrites(ctx, db, a.ViewChanges)
}

// markWrites sets path's time after each content change; typing and presence
// are not stored. A burst is one mark at its end (pace).
func markWrites(ctx context.Context, path string, changes func() (ViewChange, <-chan struct{})) {
	now, next := changes()
	marked := now.Content
	var began time.Time
	for {
		select {
		case <-ctx.Done():
			return
		case <-next:
		}
		if !pace(ctx, &began, nil) {
			return
		}
		now, next = changes() // before marking, so no change is missed
		if now.Content == marked {
			continue
		}
		marked = now.Content
		t := time.Now()
		_ = os.Chtimes(path, t, t) // the next change tries again
	}
}
