package ui

import (
	"bytes"
	"context"
	"encoding/binary"
	"image"
	"image/color"
	"image/jpeg"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/misunders2d/agentnet/internal/protocol"
)

const (
	youtubeFixtureID    = "M7lc1UVf-VE"
	youtubeFixtureLink  = "https://youtu.be/" + youtubeFixtureID
	youtubeFixtureTitle = "Ocean waves & cliffs"
	youtubeFixtureName  = "AgentNet YouTube preview " + youtubeFixtureID + ".jpg"
)

func youtubeFixtureJPEG(t *testing.T, withTitle bool) []byte {
	t.Helper()
	img := image.NewRGBA(image.Rect(0, 0, 160, 90))
	for y := range 90 {
		for x := range 160 {
			img.Set(x, y, color.RGBA{R: uint8(x), G: uint8(100 + y), B: 192, A: 255})
		}
	}
	var buf bytes.Buffer
	if err := jpeg.Encode(&buf, img, nil); err != nil {
		t.Fatal(err)
	}
	data := buf.Bytes()
	if !withTitle {
		return data
	}
	comment := "AgentNet YouTube preview\n" + youtubeFixtureTitle
	result := binary.BigEndian.AppendUint16([]byte{0xff, 0xd8, 0xff, 0xfe}, uint16(len(comment)+2))
	result = append(result, comment...)
	return append(result, data[2:]...)
}

type youtubeFixture struct {
	*pictureFixture
	mu       sync.Mutex
	messages []DMMessage
	staged   map[string][]byte
	images   map[string][]byte
}

func (f *youtubeFixture) DM(id string) (DMThread, error) {
	dm, err := f.pictureFixture.DM(id)
	f.mu.Lock()
	defer f.mu.Unlock()
	dm.Messages = append([]DMMessage(nil), f.messages...)
	return dm, err
}

func (f *youtubeFixture) StageFile(name string, r io.Reader) (string, error) {
	data, err := io.ReadAll(r)
	if err != nil || name != youtubeFixtureName || !bytes.Contains(data, []byte(youtubeFixtureTitle)) {
		return "", ErrRefused
	}
	id := protocol.NewID()
	f.mu.Lock()
	defer f.mu.Unlock()
	f.staged[id] = data
	return id, nil
}

func (f *youtubeFixture) DiscardFiles(ids []string) {
	f.mu.Lock()
	defer f.mu.Unlock()
	for _, id := range ids {
		delete(f.staged, id)
	}
}

func (f *youtubeFixture) SendDM(d DMDraft) (Sent, error) {
	// Hold the durable reply so the test can measure the local pending row.
	time.Sleep(600 * time.Millisecond)
	f.mu.Lock()
	defer f.mu.Unlock()
	m := DMMessage{ID: d.ID, LID: d.ID, Dir: "out", From: "alice/laptop", Kind: KindMessage, Body: d.Body, At: time.Now(), State: "delivered"}
	if data, ok := f.staged[d.PreviewFile]; ok {
		delete(f.staged, d.PreviewFile)
		f.images[m.ID] = data
		m.Attachments = []FileView{{Name: youtubeFixtureName, Size: int64(len(data)), Openable: true}}
	}
	f.messages = append(f.messages, m)
	return Sent{ID: m.ID, LID: m.LID, State: m.State}, nil
}

func (f *youtubeFixture) OpenFile(_ context.Context, _ string, id string, index int) (io.ReadCloser, string, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	if data, ok := f.images[id]; ok && index == 0 {
		return io.NopCloser(bytes.NewReader(data)), youtubeFixtureName, nil
	}
	return nil, "", ErrNotFound
}

func TestYouTubePreviewRendered(t *testing.T) {
	if os.Getenv("AGENTNET_PLAYWRIGHT") == "" {
		t.Skip("set AGENTNET_PLAYWRIGHT for rendered YouTube preview coverage")
	}
	t.Setenv("AGENTNET_TEST_FRESH_SKIN", "1")
	f := &youtubeFixture{pictureFixture: newPictureFixture(), staged: map[string][]byte{}, images: map[string][]byte{}}
	incoming := youtubeFixtureJPEG(t, true)
	thumbnail := youtubeFixtureJPEG(t, false)
	ts := httptest.NewUnstartedServer(nil)
	defer ts.Close()
	handler := New(f, ts.Listener.Addr().String(), testToken).Handler()
	ts.Config.Handler = http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/fixture-youtube/seed":
			n, _ := strconv.Atoi(r.URL.Query().Get("count"))
			f.mu.Lock()
			defer f.mu.Unlock()
			f.messages = nil
			for i := range n - 1 {
				id := "fixture-" + strconv.Itoa(i)
				f.messages = append(f.messages, DMMessage{ID: id, LID: id, Dir: "in", From: "bob/desk",
					Kind: KindMessage, Body: "Archived note " + id, At: time.Now().Add(-time.Duration(n-i) * time.Second)})
			}
			id := strings.Repeat("a", 32)
			f.images[id] = incoming
			f.messages = append(f.messages, DMMessage{ID: id, LID: id, Dir: "in", From: "bob/desk", Kind: KindMessage,
				Body: youtubeFixtureLink, At: time.Now(), Attachments: []FileView{{Name: youtubeFixtureName, Size: int64(len(incoming)), Openable: true}}})
			w.WriteHeader(http.StatusNoContent)
		case "/fixture-youtube/thumbnail":
			w.Header().Set("Content-Type", "image/jpeg")
			w.Write(thumbnail)
		default:
			handler.ServeHTTP(w, r)
		}
	})
	ts.Start()
	t.Log(browserCheck(t, "testdata/youtube_preview_rendered.cjs", ts.URL+"/?t="+testToken))
}
