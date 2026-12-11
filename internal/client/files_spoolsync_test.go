package client

import (
	"errors"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"filippo.io/age"

	"github.com/misunders2d/agentnet/internal/envelope"
	"github.com/misunders2d/agentnet/internal/protocol"
)

// v0.11.28 review P2: a spool directory sync that fails after the
// ciphertext's rename returns no attachment for it, so the parallel sealing
// worker could not name it: spoolReader removes that ciphertext itself.
// Exactly one sync fails, mid-way, so earlier files of the same copy and of
// parallel copies are spooled; after the caller's release nothing is left.
func TestSpoolAndSealSyncFailureLeavesNoOrphan(t *testing.T) {
	w := newWorld(t, "")
	a := w.alice
	dir := t.TempDir()
	var files []OutgoingFile
	for _, name := range []string{"a.bin", "b.bin", "c.bin"} {
		path, _ := writeFile(t, dir, name, 20000)
		files = append(files, OutgoingFile{Path: path, Name: name})
	}
	spoolDir := filepath.Join(a.home, "spool")
	spooled := func() map[string]bool {
		entries, _ := os.ReadDir(spoolDir)
		out := map[string]bool{}
		for _, e := range entries {
			out[e.Name()] = true
		}
		return out
	}
	before := spooled()
	var calls atomic.Int32
	old := syncDir
	t.Cleanup(func() { syncDir = old })
	syncDir = func(d string) error {
		if d == spoolDir && calls.Add(1) == 4 {
			return errors.New("injected fsync failure")
		}
		return old(d)
	}
	var copies []outCopy
	var seals []sealing
	for range 3 {
		id, err := age.GenerateX25519Identity()
		if err != nil {
			t.Fatal(err)
		}
		copies = append(copies, outCopy{in: envelope.Inner{V: 1, ID: protocol.NewID(), From: a.Address, To: a.Address, TS: time.Now().Unix(), Kind: envelope.KindMessage, Body: "files"}})
		seals = append(seals, sealing{recipient: id.Recipient()})
	}
	if err := a.spoolAndSeal(copies, seals, files); err == nil {
		t.Fatal("a failed spool sync sealed")
	}
	if calls.Load() < 4 {
		t.Fatalf("only %d syncs: the failure was not injected", calls.Load())
	}
	for _, c := range copies {
		a.releaseSpool(envelope.Envelope{ID: c.in.ID, Blobs: blobsOf(c.in.Attachments)})
	}
	for name := range spooled() {
		if !before[name] && !strings.HasPrefix(name, ".") {
			t.Fatalf("orphaned ciphertext %s left in the spool", name)
		}
	}
}

// v0.11.28 review HV: a caller that has just hashed the file (scheduled
// sends) finds its kept copy by that digest without reading the file again;
// an unkept digest still encrypts and keeps the file under its real hash.
func TestKeepSentDigestReusesCallerHash(t *testing.T) {
	w := newWorld(t, "")
	a := w.alice
	path, data := writeFile(t, t.TempDir(), "photo.jpg", 30000)
	if err := a.keepSentDigest(path, sha(data)); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(a.keptPath(sha(data))); err != nil {
		t.Fatal("not kept", err)
	}
	// Kept already: the source is not opened at all (it is gone).
	if err := os.Remove(path); err != nil {
		t.Fatal(err)
	}
	if err := a.keepSentDigest(path, sha(data)); err != nil {
		t.Fatalf("a kept digest read the file again: %v", err)
	}
	// A queued send with a file still keeps and verifies it.
	w2, _, p, stops := groupTurnsFixture(t)
	stops[w2.alice]()
	file, fileData := writeFile(t, t.TempDir(), "doc.bin", 5000)
	if _, err := w2.alice.QueueSend(ScheduledSendInput{ID: protocol.NewID(), Conv: p.State.Conv, Body: "with a file", Files: []OutgoingFile{{Path: file}}}, "", 0); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(w2.alice.keptPath(sha(fileData))); err != nil {
		t.Fatal("queued file not kept", err)
	}
}
