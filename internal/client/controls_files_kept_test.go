package client

import (
	"bytes"
	"errors"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
)

func assertNoRefusedRevisionFiles(t *testing.T, a *Agent, data []byte) {
	t.Helper()
	var orphanUploads int
	if err := a.store.db.QueryRow(`SELECT count(*) FROM uploads u LEFT JOIN outbox o ON o.id = u.message_id WHERE o.id IS NULL`).Scan(&orphanUploads); err != nil || orphanUploads != 0 {
		t.Fatalf("refused edit left %d orphan uploads (error: %v)", orphanUploads, err)
	}
	if _, err := os.Stat(a.keptPath(sha(data))); !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("refused edit left a kept file (stat error: %v)", err)
	}
	if paths, err := filepath.Glob(filepath.Join(a.home, "kept", ".kept-*")); err != nil || len(paths) != 0 {
		t.Fatalf("refused edit left staged files: %v (error: %v)", paths, err)
	}
}

func TestReviseFilesInvalidLaterSlotDoesNotKeepNewFile(t *testing.T) {
	w, conv, _ := dmFiles(t)
	sent, err := w.alice.SendConv(tctx(t), conv, ConvOutgoing{Body: "original"})
	if err != nil {
		t.Fatal(err)
	}
	ref, err := w.alice.RefOf(conv, sent.ID, "out")
	if err != nil {
		t.Fatal(err)
	}
	path, data := writeFile(t, t.TempDir(), "new.txt", 400)
	specs := []ReviseFileSpec{{New: &OutgoingFile{Path: path}}, {Keep: intPtr(0)}}
	if _, err := w.alice.ReviseWithFiles(tctx(t), ref, "refused", &specs, int64Ptr(0)); err == nil || !strings.Contains(err.Error(), "no longer matches") {
		t.Fatalf("expected invalid kept slot, got %v", err)
	}
	if n := outboxRevisionCount(t, w.alice, ref); n != 0 || spoolFileCount(t, w.alice) != 0 {
		t.Fatalf("invalid edit left %d outbox rows or %d spool files", n, spoolFileCount(t, w.alice))
	}
	assertNoRefusedRevisionFiles(t, w.alice, data)
}

func TestReviseFilesKeepSharedDigestAndReopen(t *testing.T) {
	w, conv := scheduledWorld(t)
	sent, err := w.alice.SendConv(tctx(t), conv, ConvOutgoing{Body: "original"})
	if err != nil {
		t.Fatal(err)
	}
	ref, err := w.alice.RefOf(conv, sent.ID, "out")
	if err != nil {
		t.Fatal(err)
	}
	sourceDir := t.TempDir()
	sharedPath, shared := writeFile(t, sourceDir, "shared.txt", 451)
	freshPath, fresh := writeFile(t, sourceDir, "fresh.txt", 557)
	specs := []ReviseFileSpec{
		{New: &OutgoingFile{Path: sharedPath}},
		{New: &OutgoingFile{Path: freshPath}},
	}
	origHook := beforeRevisionCommit
	defer func() { beforeRevisionCommit = origHook }()
	var sharedCiphertext []byte
	beforeRevisionCommit = func() {
		beforeRevisionCommit = origHook
		in := futureSchedule(conv)
		in.Files = []OutgoingFile{{Path: sharedPath}}
		if _, err := w.alice.ScheduleSend(in); err != nil {
			t.Fatal(err)
		}
		sharedCiphertext, err = os.ReadFile(w.alice.keptPath(sha(shared)))
		if err != nil {
			t.Fatal(err)
		}
		if _, err := w.alice.Revise(tctx(t), ref, "winner"); err != nil {
			t.Fatal(err)
		}
	}
	if _, err := w.alice.ReviseWithFiles(tctx(t), ref, "stale", &specs, int64Ptr(0)); !errors.Is(err, ErrStaleRevision) {
		t.Fatalf("expected stale revision, got %v", err)
	}
	assertNoRefusedRevisionFiles(t, w.alice, fresh)
	assertOnlyFiles(t, filepath.Join(w.alice.home, "kept"), sha(shared)+".age")
	if _, err := w.alice.ReviseWithFiles(tctx(t), ref, "current", &specs, int64Ptr(1)); err != nil {
		t.Fatal(err)
	}
	if got, err := os.ReadFile(w.alice.keptPath(sha(shared))); err != nil || !bytes.Equal(got, sharedCiphertext) {
		t.Fatalf("revision replaced the schedule's kept ciphertext or lost it: %v", err)
	}
	names := []string{sha(shared) + ".age", sha(fresh) + ".age"}
	slices.Sort(names)
	assertOnlyFiles(t, filepath.Join(w.alice.home, "kept"), names...)

	if err := os.RemoveAll(sourceDir); err != nil {
		t.Fatal(err)
	}
	if err := w.alice.Close(); err != nil {
		t.Fatal(err)
	}
	reopened, err := Open(w.alice.home)
	if err != nil {
		t.Fatal(err)
	}
	defer reopened.Close()
	for i, want := range [][]byte{shared, fresh} {
		if got, _ := openAllBytes(t, reopened, "out", sent.ID, i); !bytes.Equal(got, want) {
			t.Fatalf("reopened attachment %d differs", i)
		}
	}
}
