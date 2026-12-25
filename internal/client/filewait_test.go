package client

import (
	"bytes"
	"errors"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestKeptAutomatically(t *testing.T) {
	for _, c := range []struct {
		name string
		size int64
		want bool
	}{
		{"clip.mp4", 10 << 20, true},
		{"clip.MOV", 10<<20 + 1, false},
		{"notes.pdf", 3 << 20, true},
		{"notes.pdf", 3<<20 + 1, false},
		{"archive", 3<<20 + 1, false},
		{"photo.JPG", 50 << 20, true}, // pictures as before
		{"photo.webp", 3<<20 + 1, true},
	} {
		if got := keptAutomatically(c.name, c.size); got != c.want {
			t.Errorf("keptAutomatically(%q, %d) = %v", c.name, c.size, got)
		}
	}
}

// Owner, November 1, 2026: big received files are offered for download, as
// on Telegram, instead of being kept in the background. A picture and a small
// file are kept as before; a file over 3 MiB waits, downloads on request with
// its progress reported, and one the relay no longer has shows as such
// instead of offering a download forever.
func TestBigReceivedFilesWaitForATap(t *testing.T) {
	if testing.Short() {
		t.Skip("large files")
	}
	w, conv, stopBob := dmFiles(t)
	dir := t.TempDir()
	big, bigData := writeFile(t, dir, "notes.bin", 3<<20+1)
	gone, _ := writeFile(t, dir, "old.bin", 3<<20+1)
	photo, _ := writeFile(t, dir, "photo.png", 3<<20+1)
	small, _ := writeFile(t, dir, "small.mp4", 4096)
	sent, err := w.alice.SendConv(tctx(t), conv, ConvOutgoing{Files: []OutgoingFile{{Path: big}, {Path: gone}, {Path: photo}, {Path: small}}})
	if err != nil {
		t.Fatal(err)
	}
	eventually(t, "received files", func() bool { return inboxCount(t, w.bob, "id=?", sent.ID) == 1 })
	files := func() []FileInfo { return convMsgByID(t, w.bob, conv, sent.ID).Attachments }
	here := func(i int) bool {
		_, err := os.Stat(w.bob.downloadPath(files()[i].BlobID))
		return err == nil
	}
	eventually(t, "picture and small file kept", func() bool { return here(2) && here(3) })
	stopBob()
	if w.bob.prefetchFiles(tctx(t)) || here(0) || here(1) {
		t.Fatal("a big file was kept in the background")
	}
	for i, want := range []string{FetchWait, FetchWait, "", ""} {
		if f := files()[i]; f.Fetch != want || !f.Openable {
			t.Fatalf("file %d: fetch %q openable %v, want %q", i, f.Fetch, f.Openable, want)
		}
	}

	// The relay sends half and the rest only after the first look, so however
	// fast the download is, progress is seen before the end.
	base, looked, half := w.bob.hub.http.Transport, make(chan struct{}), files()[0].ctSize/2
	w.bob.hub.http.Transport = storageTransport(func(r *http.Request) (*http.Response, error) {
		res, err := base.RoundTrip(r)
		if err == nil && strings.HasPrefix(r.URL.Path, "/v1/blobs/") {
			res.Body = &heldBody{ReadCloser: res.Body, left: half, until: looked, stop: r.Context().Done()}
		}
		return res, err
	})
	p, err := w.bob.FetchFile("in", sent.ID, 0)
	if err != nil || p.Total != files()[0].ctSize || p.Done {
		t.Fatal("fetch did not start", p, err)
	}
	var steps int
	p.Have = 0 // some may have arrived already
	for !p.Done {
		if p.Error != "" {
			t.Fatal(p.Error)
		}
		after := p.Have
		if p, err = w.bob.FileProgress(tctx(t), "in", sent.ID, 0, after, 10*time.Second); err != nil {
			t.Fatal(err)
		}
		if !p.Done && p.Have <= after {
			t.Fatal("progress answered without moving", after, p)
		}
		if steps++; steps == 1 {
			close(looked)
		}
	}
	if steps < 2 || p.Have != p.Total {
		t.Fatal("progress reported", steps, "steps, ending at", p)
	}
	if f := files()[0]; f.Fetch != "" || !here(0) {
		t.Fatal("downloaded file still waits", f.Fetch)
	}
	r, _, err := w.bob.OpenAttachment(tctx(t), sent.ID, 0)
	if err != nil || !bytes.Equal(readAll(t, r), bigData) {
		t.Fatal("downloaded file changed", err)
	}

	// An admin's cleanup removed the other one from the relay.
	w.bob.hub.http.Transport = storageTransport(func(r *http.Request) (*http.Response, error) {
		if strings.HasPrefix(r.URL.Path, "/v1/blobs/") {
			return &http.Response{StatusCode: http.StatusNotFound, Header: http.Header{}, Body: io.NopCloser(strings.NewReader(`{"error":"unknown attachment"}`)), Request: r}, nil
		}
		return base.RoundTrip(r)
	})
	defer func() { w.bob.hub.http.Transport = base }()
	if _, err = w.bob.FetchFile("in", sent.ID, 1); err != nil {
		t.Fatal(err)
	}
	if p, err = w.bob.FileProgress(tctx(t), "in", sent.ID, 1, 1<<62, 10*time.Second); err != nil || !p.Gone {
		t.Fatal("removed file not reported gone", p, err)
	}
	if f := files()[1]; f.Openable || f.Availability != "unavailable" || f.Fetch != "" {
		t.Fatal("removed file still offered", f.Openable, f.Availability, f.Fetch)
	}
	if _, _, err = w.bob.OpenAttachment(tctx(t), sent.ID, 1); !errors.Is(err, errFileGone) || retryable(err) {
		t.Fatal("removed file opens as a transient failure", err)
	}
}

// heldBody gives left bytes, and the rest once until is closed.
type heldBody struct {
	io.ReadCloser
	left        int64
	until, stop <-chan struct{}
}

func (b *heldBody) Read(p []byte) (int, error) {
	if b.left <= 0 {
		select {
		case <-b.until:
		case <-b.stop:
		}
		return b.ReadCloser.Read(p)
	}
	n, err := b.ReadCloser.Read(p[:min(int64(len(p)), b.left)])
	b.left -= int64(n)
	return n, err
}

// The relay's refusal of a file is stored where no chat's mark looks, so it
// tells every view to look again: a background fetch has no one else to.
func TestFileGoneTellsTheViews(t *testing.T) {
	s, err := openStore(filepath.Join(t.TempDir(), "agent.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer s.db.Close()
	a := &Agent{store: s, changes: newChangeFeed()}
	before, _ := a.ViewChanges()
	err = a.goneOnRelay(FileInfo{BlobID: "blob", ctSHA256: "digest"}, &HubError{Status: http.StatusNotFound})
	if !errors.Is(err, errFileGone) {
		t.Fatal(err)
	}
	if after, _ := a.ViewChanges(); after.Unscoped == before.Unscoped {
		t.Fatal("a file the relay no longer has left every view as it was")
	}
}
