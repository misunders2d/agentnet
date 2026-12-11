package ui

import (
	"io"
	"net/http"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/misunders2d/agentnet/internal/client"
	"github.com/misunders2d/agentnet/internal/protocol"
)

// A message accepted and not stored yet offers Edit and Delete; both apply in
// place at once. Once stored meanwhile, the same controls under the logical id
// the page still shows edit and delete the sent message instead, without error.
func TestLiveControlQueuedEditDelete(t *testing.T) {
	bob, live, hub, conv, side := queuedSendWorld(t)
	release := make(chan struct{})
	var once sync.Once
	free := func() { once.Do(func() { hub.SetHold(nil); close(release) }) }
	defer free()
	hub.SetHold(func(r *http.Request) {
		if r.Header.Get(protocol.HeaderAgent) == bob.Address && (strings.HasPrefix(r.URL.Path, "/v1/persons/") || r.URL.Path == "/v1/stream") {
			<-release
		}
	})
	bob.NetworkChanged() // end live-list currency so these sends stall on their roster GET
	kept, doomed := protocol.NewID(), protocol.NewID()
	for id, body := range map[string]string{kept: "a typo", doomed: "never mind"} {
		if sent, err := live.SendDM(DMDraft{ID: id, Conv: conv, Body: body}); err != nil || sent.State != "queued" {
			t.Fatalf("send: %+v %v", sent, err)
		}
	}
	rows := queuedRowsOf(t, live, conv, kept)
	if len(rows) != 1 || rows[0].QueuedSend == nil || !slices.Equal(rows[0].Can, []string{client.CanEdit, client.CanDelete}) {
		t.Fatalf("queued row controls: %+v", rows)
	}
	started := time.Now()
	note, err := live.EditMessage(ControlAction{Conv: conv, ID: kept, Dir: "out", Text: "fixed"})
	if err != nil || note != "Edited." {
		t.Fatalf("edit before sending: %q %v", note, err)
	}
	note, err = live.DeleteMessage(ControlAction{Conv: conv, ID: doomed, Dir: "out"})
	if err != nil || note != "Deleted before sending." {
		t.Fatalf("delete before sending: %q %v", note, err)
	}
	if took := time.Since(started); took > 1100*time.Millisecond {
		t.Fatalf("queued edit and delete took %v under a stalled network", took)
	}
	if rows = queuedRowsOf(t, live, conv, kept); len(rows) != 1 || rows[0].Body != "fixed" {
		t.Fatalf("edited row: %+v", rows)
	}
	if rows = queuedRowsOf(t, live, conv, doomed); len(rows) != 0 {
		t.Fatalf("deleted row still shown: %+v", rows)
	}
	// Someone else's chat, or an unknown id: not found, as before.
	if _, err = live.EditMessage(ControlAction{Conv: conv, ID: protocol.NewID(), Dir: "out", Text: "x"}); err == nil {
		t.Fatal("edited an unknown message")
	}
	free()
	stored := storedSend(t, live, conv, Sent{LID: kept, ID: kept})
	var bodies []string
	got, err := side.Query(`SELECT DISTINCT body FROM outbox WHERE lid=?`, kept)
	if err != nil {
		t.Fatal(err)
	}
	for got.Next() {
		var b string
		if err = got.Scan(&b); err != nil {
			t.Fatal(err)
		}
		bodies = append(bodies, b)
	}
	got.Close()
	if !slices.Equal(bodies, []string{"fixed"}) {
		t.Fatalf("stored with %q", bodies)
	}
	if c, _ := bob.SentCopies(doomed); len(c) != 0 {
		t.Fatal("a message deleted before sending was sent")
	}
	// Stored now: the page may still name it by its logical id.
	note, err = live.EditMessage(ControlAction{Conv: conv, ID: kept, Dir: "out", Text: "fixed again"})
	if err != nil || !strings.HasPrefix(note, "Edited.") || note == "Edited." {
		t.Fatalf("edit of the stored message: %q %v", note, err)
	}
	note, err = live.DeleteMessage(ControlAction{Conv: conv, ID: kept, Dir: "out"})
	if err != nil || !strings.HasPrefix(note, "Deleted here.") {
		t.Fatalf("delete of the stored message: %q %v (stored as %+v)", note, err, stored)
	}
}

// slowReader hands over its bytes only once released.
type slowReader struct {
	release chan struct{}
	r       io.Reader
}

func (s *slowReader) Read(p []byte) (int, error) {
	<-s.release
	return s.r.Read(p)
}

// One large file being handed over holds up neither another file nor a text
// send's (empty) take of staged files.
func TestLiveFilesStageNotSerialized(t *testing.T) {
	_, live, _, _, _ := queuedSendWorld(t)
	slow := &slowReader{release: make(chan struct{}), r: strings.NewReader("large photo bytes")}
	slowDone := make(chan error, 1)
	go func() {
		_, err := live.StageFile("photo.jpg", slow)
		slowDone <- err
	}()
	time.Sleep(100 * time.Millisecond) // the slow stage is copying now
	quick := make(chan error, 1)
	go func() {
		id, err := live.StageFile("note.txt", strings.NewReader("small"))
		if err == nil {
			files, cleanup, e := live.takeStaged([]string{id})
			if e == nil && (len(files) != 1 || files[0].Name != "note.txt") {
				e = io.ErrUnexpectedEOF
			}
			if cleanup != nil {
				cleanup()
			}
			err = e
		}
		if err == nil {
			_, cleanup, e := live.takeStaged(nil)
			if cleanup == nil {
				e = io.ErrUnexpectedEOF
			}
			err = e
		}
		quick <- err
	}()
	select {
	case err := <-quick:
		if err != nil {
			t.Fatal(err)
		}
	case <-time.After(5 * time.Second):
		close(slow.release)
		t.Fatal("a file being handed over held up another")
	}
	close(slow.release)
	if err := <-slowDone; err != nil {
		t.Fatal(err)
	}
	// The bound still counts files being handed over.
	live.staged.mu.Lock()
	live.staged.reserved = maxStaged - len(live.staged.files)
	live.staged.mu.Unlock()
	if _, err := live.StageFile("one.txt", strings.NewReader("x")); err == nil {
		t.Fatal("staged past the bound")
	}
	live.staged.mu.Lock()
	live.staged.reserved = 0
	live.staged.mu.Unlock()
}
