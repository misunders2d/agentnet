//go:build windows

package client

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestWindowsOutboxRejectsHardLinks(t *testing.T) {
	r := outboxRun(t)
	put(t, r.outPath(), "good.txt", "GOOD")
	outside := put(t, r.path, "outside.txt", "KEEP PRIVATE")
	if err := os.Link(outside, filepath.Join(r.outPath(), "linked.txt")); err != nil {
		t.Fatal(err)
	}
	files, why := r.collectOutbox()
	if len(files) != 0 || !strings.Contains(strings.Join(why, "; "), `"linked.txt" has more than one link`) {
		t.Fatalf("files %+v, why %v", files, why)
	}
}
