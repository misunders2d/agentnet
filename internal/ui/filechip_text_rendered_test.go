package ui

import (
	"bytes"
	"context"
	"encoding/binary"
	"errors"
	"image"
	"image/png"
	"io"
	"net/http/httptest"
	"os"
	"strings"
	"sync"
	"testing"
	"time"
)

// A file chip's text Preview opens its viewer at the tap, before the bytes
// are read: a loading line, then the text, or the reason with Retry when the
// read failed. Local synthetic files only; reads are held on purpose.

const chipText = "# Held notes\n\nExact private **original** text.\n"

type chipTextFixture struct {
	*pictureFixture
	mu    sync.Mutex
	reads map[string]int
	track []byte // set: the chat holds one audio file instead
}

func newChipTextFixture() *chipTextFixture {
	return &chipTextFixture{pictureFixture: newPictureFixture(), reads: map[string]int{}}
}

var chipTextFiles = map[string][]string{
	"chip-held":  {"held.md", "other.txt"},
	"chip-flaky": {"flaky.md"},
	"chip-photo": {"near.md", "adjacent.png"},
}

func (f *chipTextFixture) DM(id string) (DMThread, error) {
	dm, err := f.pictureFixture.DM(id)
	dm.Messages = nil
	if f.track != nil {
		dm.Messages = []DMMessage{{ID: "chip-track", LID: "chip-track", Dir: "in", From: "bob/desk", Kind: "message", Body: "One track", At: f.now(), State: "received",
			Attachments: []FileView{{Index: 0, Name: "silent.wav", Size: int64(len(f.track)), Openable: true}}}}
		return dm, err
	}
	for i, mid := range []string{"chip-held", "chip-flaky", "chip-photo"} {
		m := DMMessage{ID: mid, LID: mid, Dir: "in", From: "bob/desk", Kind: "message", Body: "Files: " + mid, At: f.now().Add(time.Duration(i-3) * time.Minute), State: "received"}
		for j, name := range chipTextFiles[mid] {
			m.Attachments = append(m.Attachments, FileView{Index: j, Name: name, Size: int64(len(chipText)), Openable: true})
		}
		dm.Messages = append(dm.Messages, m)
	}
	return dm, err
}

func (f *chipTextFixture) OpenFile(ctx context.Context, dir, id string, index int) (io.ReadCloser, string, error) {
	if f.track != nil && dir == "in" && id == "chip-track" && index == 0 {
		return io.NopCloser(bytes.NewReader(f.track)), "silent.wav", nil
	}
	names := chipTextFiles[id]
	if dir != "in" || index < 0 || index >= len(names) {
		return nil, "", ErrNotFound
	}
	name := names[index]
	f.mu.Lock()
	f.reads[name]++
	n := f.reads[name]
	f.mu.Unlock()
	switch name {
	case "adjacent.png":
		var b bytes.Buffer
		// Portrait expands the box, landscape shrinks it. The test opens
		// independent phone and desktop contexts in that order.
		size := image.Rect(0, 0, 300, 900)
		if n == 2 {
			size = image.Rect(0, 0, 900, 150)
		}
		if err := png.Encode(&b, image.NewRGBA(size)); err != nil {
			return nil, "", err
		}
		return io.NopCloser(&b), name, nil
	case "held.md":
		// Longer than the 1100 ms feedback bound: the viewer must already show.
		select {
		case <-time.After(1600 * time.Millisecond):
		case <-ctx.Done():
			return nil, "", ctx.Err()
		}
	case "flaky.md":
		time.Sleep(300 * time.Millisecond)
		if n%2 == 1 { // each viewport's first read fails; its Retry succeeds
			return nil, "", errors.New("synthetic relay read failed")
		}
	}
	return io.NopCloser(strings.NewReader(chipText)), name, nil
}

func TestFileChipTextPreviewRendered(t *testing.T) {
	if os.Getenv("AGENTNET_PLAYWRIGHT") == "" {
		t.Skip("opt-in rendered file chip text preview check")
	}
	f := newChipTextFixture()
	t.Setenv("CHIP_TEXT", chipText)
	ts := httptest.NewUnstartedServer(nil)
	ts.Config.Handler = New(f, ts.Listener.Addr().String(), testToken).Handler()
	ts.Start()
	defer ts.Close()
	privateScreenshots(t)
	out := browserCheck(t, "testdata/filechip_text_rendered_check.cjs", ts.URL+"/?t="+testToken)
	if !strings.Contains(out, "file chip text preview rendered PASS") {
		t.Fatalf("no pass line:\n%s", out)
	}
	t.Logf("%s", out)

	// Play on the Linux app also waits, after its read, until the bundled
	// players are found. The page here holds that promise itself.
	t.Run("play closed while players are prepared", func(t *testing.T) {
		f := newChipTextFixture()
		f.track = silentWAV()
		ts := httptest.NewUnstartedServer(nil)
		ts.Config.Handler = New(f, ts.Listener.Addr().String(), testToken).Handler()
		ts.Start()
		defer ts.Close()
		out := browserCheck(t, "testdata/play_prepare_cancel_check.cjs", ts.URL+"/?t="+testToken)
		if !strings.Contains(out, "play prepare cancel rendered PASS") {
			t.Fatalf("no pass line:\n%s", out)
		}
		t.Logf("%s", out)
	})
}

// silentWAV is one second of 8 kHz, 8-bit mono silence.
func silentWAV() []byte {
	const rate = 8000
	b := []byte("RIFF")
	b = binary.LittleEndian.AppendUint32(b, 36+rate)
	b = append(b, "WAVEfmt "...)
	b = binary.LittleEndian.AppendUint32(b, 16)
	b = binary.LittleEndian.AppendUint16(b, 1) // PCM
	b = binary.LittleEndian.AppendUint16(b, 1) // mono
	b = binary.LittleEndian.AppendUint32(b, rate)
	b = binary.LittleEndian.AppendUint32(b, rate)
	b = binary.LittleEndian.AppendUint16(b, 1)
	b = binary.LittleEndian.AppendUint16(b, 8)
	b = append(b, "data"...)
	b = binary.LittleEndian.AppendUint32(b, rate)
	return append(b, bytes.Repeat([]byte{128}, rate)...)
}
