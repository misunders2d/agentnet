package client

import (
	"path/filepath"
	"testing"
)

func TestCodexUnqualifiedEndCannotRecordShutdown(t *testing.T) {
	w := newWorld(t, "")
	if _, err := w.alice.CodexReplySessionHook("SessionEnd", "unqualified", filepath.Join(t.TempDir(), "rollout.jsonl")); err == nil {
		t.Fatal("unqualified End accepted")
	}
	var count int
	if err := w.alice.store.db.QueryRow(`SELECT count(*) FROM reply_sessions`).Scan(&count); err != nil || count != 0 {
		t.Fatalf("unqualified End changed registry: %d %v", count, err)
	}
}
