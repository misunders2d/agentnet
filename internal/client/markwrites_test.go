package client

import (
	"context"
	"os"
	"path/filepath"
	"testing"
	"time"
)

// Each stored change moves the watched file's time; typing does not.
func TestMarkWritesFollowsStoredChanges(t *testing.T) {
	path, old := filepath.Join(t.TempDir(), "agent.db"), time.Unix(1000, 0)
	if err := os.WriteFile(path, []byte("unchanged"), 0o600); err != nil {
		t.Fatal(err)
	}
	reset := func() {
		t.Helper()
		if err := os.Chtimes(path, old, old); err != nil {
			t.Fatal(err)
		}
	}
	marked := func() bool {
		info, err := os.Stat(path)
		if err != nil {
			t.Fatal(err)
		}
		return !info.ModTime().Equal(old)
	}
	reset()
	feed := newChangeFeed()
	looked := make(chan struct{}, 16)
	ctx, cancel := context.WithCancel(t.Context())
	done := make(chan struct{})
	go func() {
		defer close(done)
		markWrites(ctx, path, func() (ViewChange, <-chan struct{}) {
			v, next := feed.view()
			looked <- struct{}{}
			return v, next
		})
	}()
	<-looked
	feed.bumpKind("typing")
	<-looked
	for i, bump := range []func(){feed.bumpStored, feed.bump} {
		if marked() {
			t.Fatalf("marked before stored change %d", i)
		}
		bump()
		for stop := time.Now().Add(10 * time.Second); !marked(); time.Sleep(time.Millisecond) {
			if time.Now().After(stop) {
				t.Fatalf("stored change %d not marked", i)
			}
		}
		reset()
	}
	cancel()
	<-done
	if data, err := os.ReadFile(path); err != nil || string(data) != "unchanged" {
		t.Fatalf("content changed: %q %v", data, err)
	}
}
