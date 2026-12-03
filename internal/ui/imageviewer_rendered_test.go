package ui

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/binary"
	"fmt"
	"image"
	"image/color"
	"image/png"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/misunders2d/agentnet/internal/client"
	"github.com/misunders2d/agentnet/internal/protocol"
	"github.com/misunders2d/agentnet/internal/ui/static"
)

type imageViewerFixture struct {
	*imageOpenFixture
	images [][]byte
	video  []byte
	mp4    []byte
	// MEL-845: set only by TestInlineAudioRendered.
	mp3, wav []byte
}

// Empty ancillary providers keep fixture startup free of expected 404s, so
// the browser check can reject every console error, including resource errors.
func (f *imageViewerFixture) AgentCatalog(_ context.Context, host string) (AgentCatalogView, error) {
	return AgentCatalogView{Host: host, Local: host == "", Agents: []CatalogAgent{}}, nil
}
func (f *imageViewerFixture) ChangeAgent(context.Context, AgentCatalogChange) (AgentCatalogChangeResult, error) {
	return AgentCatalogChangeResult{}, ErrRefused
}
func (f *imageViewerFixture) ResponderStatus() (ResponderView, error) {
	return ResponderView{Chosen: true, Manual: true, Harnesses: []HarnessView{}}, nil
}
func (f *imageViewerFixture) SetResponder(ResponderChange) (string, error) { return "", ErrRefused }
func (f *imageViewerFixture) Typing(protocol.TypingScope) (client.TypingView, error) {
	return client.TypingView{Entries: []client.TypingEntry{}}, nil
}
func (f *imageViewerFixture) SendTyping(context.Context, protocol.TypingScope, bool) (client.TypingResult, error) {
	return client.TypingResult{}, ErrRefused
}
func (f *imageViewerFixture) SetTypingPreferences(client.TypingPreferences) error { return ErrRefused }
func (f *imageViewerFixture) Refresh(string) (Presence, error) {
	return Presence{Text: "Connection unknown"}, nil
}

func (f *imageViewerFixture) Overview() (Overview, error) {
	o, err := f.pictureFixture.Overview()
	peer := PersonView{Person: "carol", Label: "Carol", Address: "carol/desk", State: "pinned"}
	o.People = append(o.People, peer)
	o.DMs = append(o.DMs, DMSummary{ID: "other-video-chat", Peer: peer, Title: "Other chat", Created: f.now(), LastAt: f.now(), Last: "Another conversation"})
	return o, err
}

func (f *imageViewerFixture) DM(id string) (DMThread, error) {
	dm, err := f.pictureFixture.DM(id)
	if id == "other-video-chat" {
		dm.Peer = PersonView{Person: "carol", Label: "Carol", Address: "carol/desk", State: "pinned"}
		dm.Messages = []DMMessage{}
		return dm, err
	}
	dm.Messages[0].Attachments = []FileView{
		{Index: 2, Name: "wide.png", Size: int64(len(f.images[0])), Openable: true},
		{Index: 5, Name: "tall.png", Size: int64(len(f.images[1])), Openable: true},
		{Index: 6, Name: "last.png", Size: int64(len(f.images[0])), Openable: true},
	}
	// MEL-856: videos sent together form an album, so each video card under
	// test arrives in its own message ("video-" + its index).
	videos := []FileView{
		{Index: 8, Name: "received.webm", Size: int64(len(f.video)), Openable: true},
		{Index: 9, Name: "spoof.mp4", Size: 16, Openable: true},
		{Index: 10, Name: "broken.webm", Size: 4, Openable: true},
		{Index: 11, Name: "large.webm", Size: 16*1024*1024 + 1, Openable: true},
		{Index: 12, Name: "unknown.mov", Size: 0, Openable: true},
		{Index: 13, Name: "oversized-return.webm", Size: 4, Openable: true},
		{Index: 14, Name: "late.webm", Size: int64(len(f.video)), Openable: true},
		{Index: 15, Name: "unavailable.webm", Size: 4, Openable: true},
	}
	if len(f.mp4) > 0 {
		videos = append(videos, FileView{Index: 16, Name: "received.mp4", Size: int64(len(f.mp4)), Openable: true, Fetch: "wait"})
	}
	for _, v := range videos {
		id := fmt.Sprintf("video-%d", v.Index)
		dm.Messages = append(dm.Messages, DMMessage{ID: id, LID: id, Dir: "in", From: "bob/desk", Kind: "message", Body: "Clip " + v.Name, At: f.now(), State: "received", Attachments: []FileView{v}})
	}
	topic := strings.Repeat("e", 32)
	dm.Topics = []ThreadSummary{{ID: topic, Conv: id, Title: "Video topic", Count: 1, State: "active", LastAt: f.now()}}
	// MEL-750: a sent video whose copy this device kept.
	dm.Messages = append(dm.Messages, DMMessage{ID: "sent-video-message", LID: "sent-video-message", Dir: "out", From: "alice/desk", Kind: "message", Body: "Sent clip", At: f.now(), State: "delivered",
		Attachments: []FileView{{Index: 0, Name: "sent.webm", Size: int64(len(f.video)), Openable: true}}})
	if len(f.mp4) > 0 {
		dm.Messages = append(dm.Messages, DMMessage{ID: "sent-mp4-message", LID: "sent-mp4-message", Dir: "out", From: "alice/desk", Kind: "message", Body: "Sent mp4", At: f.now(), State: "delivered",
			Attachments: []FileView{{Index: 1, Name: "sent.mp4", Size: int64(len(f.mp4)), Openable: true}}})
	}
	if len(f.mp3) > 0 { // one audio file alone, and two in a column
		dm.Messages = append(dm.Messages,
			DMMessage{ID: "audio-one", LID: "audio-one", Dir: "in", From: "bob/desk", Kind: "message", Body: "Voice note", At: f.now(), State: "received",
				Attachments: []FileView{{Index: 0, Name: "tone.mp3", Size: int64(len(f.mp3)), Openable: true}}},
			DMMessage{ID: "audio-two", LID: "audio-two", Dir: "in", From: "bob/desk", Kind: "message", Body: "Two tracks", At: f.now(), State: "received",
				Attachments: []FileView{{Index: 0, Name: "tone.wav", Size: int64(len(f.wav)), Openable: true}, {Index: 1, Name: "second.mp3", Size: int64(len(f.mp3)), Openable: true}}})
	}
	dm.Messages = append(dm.Messages, DMMessage{ID: "topic-video-message", LID: "topic-video-message", Dir: "in", From: "bob/desk", Kind: "message", Body: "Another topic", At: f.now(), State: "received", Topic: topic})
	return dm, err
}

func (f *imageViewerFixture) OpenFile(_ context.Context, dir, id string, index int) (io.ReadCloser, string, error) {
	if dir == "out" && id == "sent-video-message" && index == 0 {
		return io.NopCloser(bytes.NewReader(f.video)), "sent.webm", nil
	}
	if dir == "out" && id == "sent-mp4-message" && index == 1 && len(f.mp4) > 0 {
		return io.NopCloser(bytes.NewReader(f.mp4)), "sent.mp4", nil
	}
	if dir == "in" && len(f.mp3) > 0 && (id == "audio-one" || id == "audio-two" && index == 1) {
		return io.NopCloser(bytes.NewReader(f.mp3)), "tone.mp3", nil
	}
	if dir == "in" && len(f.wav) > 0 && id == "audio-two" && index == 0 {
		return io.NopCloser(bytes.NewReader(f.wav)), "tone.wav", nil
	}
	if dir != "in" || id != "picture-message" && id != fmt.Sprintf("video-%d", index) || id == "picture-message" && index > 6 {
		return nil, "", ErrNotFound
	}
	switch index {
	case 2:
		return io.NopCloser(bytes.NewReader(f.images[0])), "wide.png", nil
	case 5:
		return io.NopCloser(bytes.NewReader(f.images[1])), "tall.png", nil
	case 6:
		return io.NopCloser(bytes.NewReader(f.images[0])), "last.png", nil
	case 8, 14:
		return io.NopCloser(bytes.NewReader(f.video)), "received.webm", nil
	case 9:
		return io.NopCloser(strings.NewReader("<html>bad</html>!")), "spoof.mp4", nil
	case 10:
		return io.NopCloser(bytes.NewReader([]byte{0x1a, 0x45, 0xdf, 0xa3})), "broken.webm", nil
	case 13:
		return io.NopCloser(bytes.NewReader(make([]byte, 16*1024*1024+1))), "oversized-return.webm", nil
	case 15:
		return nil, "", ErrRefused
	case 16:
		if len(f.mp4) > 0 {
			return io.NopCloser(bytes.NewReader(f.mp4)), "received.mp4", nil
		}
	}
	return nil, "", ErrNotFound
}

func TestImageViewerRendered(t *testing.T) {
	if os.Getenv("AGENTNET_PLAYWRIGHT") == "" {
		t.Skip("opt-in: set AGENTNET_PLAYWRIGHT to installed Playwright")
	}
	if os.Getenv("AGENTNET_SCREENSHOTS") == "" { // the check writes its evidence there
		t.Setenv("AGENTNET_SCREENSHOTS", t.TempDir())
	}
	f, url := startImageViewer(t, nil)
	t.Log(browserCheck(t, "testdata/image_viewer_check.cjs", url))
	f.lock.Lock()
	defer f.lock.Unlock()
	if len(f.opened) != 2 || f.opened[0] != (imageReference{"in", "picture-message", 2}) || f.opened[1] != (imageReference{"in", "picture-message", 5}) {
		t.Fatal("desktop opened the wrong attachment", f.opened)
	}
}

func TestImageViewerCopyRendered(t *testing.T) {
	if os.Getenv("AGENTNET_PLAYWRIGHT") == "" {
		t.Skip("opt-in: set AGENTNET_PLAYWRIGHT to installed Playwright")
	}
	_, url := startImageViewer(t, nil)
	t.Log(browserCheck(t, "testdata/image_clipboard_check.cjs", url))
}

// MEL-750: a video card shows a still made here from the file, with Play
// over it, in Chromium, Firefox and WebKit; the capture never plays, never
// blocks the composer, and a file without a still keeps Play and Download.
func TestVideoPosterRendered(t *testing.T) {
	if os.Getenv("AGENTNET_PLAYWRIGHT") == "" {
		t.Skip("opt-in: set AGENTNET_PLAYWRIGHT to installed Playwright (Chromium, Firefox and WebKit)")
	}
	privateScreenshots(t)
	_, url := startImageViewer(t, nil)
	t.Log(browserCheck(t, "testdata/video_poster_rendered.cjs", url))
}

func TestAndroidDeferredVideoRendered(t *testing.T) {
	if os.Getenv("AGENTNET_PLAYWRIGHT") == "" {
		t.Skip("opt-in: set AGENTNET_PLAYWRIGHT to installed Playwright")
	}
	sample := filepath.Join(t.TempDir(), "sample.mp4")
	encode := exec.CommandContext(t.Context(), "ffmpeg", "-nostdin", "-v", "error", "-cpucount", "2", "-f", "lavfi", "-i", "testsrc=size=160x120:rate=10", "-t", "3", "-c:v", "libx264", "-threads", "1", "-pix_fmt", "yuv420p", "-movflags", "+faststart", sample)
	if out, err := encode.CombinedOutput(); err != nil {
		t.Fatalf("local MP4 fixture: %v\n%s", err, out)
	}
	b, err := os.ReadFile(sample)
	if err != nil {
		t.Fatal(err)
	}
	// A valid free box crosses the auto-download threshold without a long encode.
	mp4 := make([]byte, 12<<20)
	copy(mp4, b)
	binary.BigEndian.PutUint32(mp4[len(b):], uint32(len(mp4)-len(b)))
	copy(mp4[len(b)+4:], "free")
	_, url := startImageViewer(t, mp4)
	t.Log(browserCheck(t, "testdata/android_deferred_video_check.cjs", url))
}

// MEL-845: a received MP3 or WAV plays inline in Comic and Office, alone and
// in a column of audio files: Play, then native play/pause, scrubber and length.
func TestInlineAudioRendered(t *testing.T) {
	if os.Getenv("AGENTNET_PLAYWRIGHT") == "" {
		t.Skip("opt-in: set AGENTNET_PLAYWRIGHT to installed Playwright")
	}
	mp3 := filepath.Join(t.TempDir(), "tone.mp3")
	encode := exec.CommandContext(t.Context(), "ffmpeg", "-nostdin", "-v", "error", "-f", "lavfi", "-i", "sine=frequency=440:sample_rate=44100", "-t", "3", "-c:a", "libmp3lame", "-b:a", "64k", mp3)
	if out, err := encode.CombinedOutput(); err != nil {
		t.Fatalf("local MP3 fixture: %v\n%s", err, out)
	}
	// 3 s of 8 kHz mono 16-bit PCM silence behind a 44-byte RIFF/WAVE header.
	pcm := 3 * 8000 * 2
	wav := make([]byte, 44+pcm)
	copy(wav, "RIFF")
	binary.LittleEndian.PutUint32(wav[4:], uint32(36+pcm))
	copy(wav[8:], "WAVEfmt ")
	binary.LittleEndian.PutUint32(wav[16:], 16)
	binary.LittleEndian.PutUint16(wav[20:], 1)
	binary.LittleEndian.PutUint16(wav[22:], 1)
	binary.LittleEndian.PutUint32(wav[24:], 8000)
	binary.LittleEndian.PutUint32(wav[28:], 16000)
	binary.LittleEndian.PutUint16(wav[32:], 2)
	binary.LittleEndian.PutUint16(wav[34:], 16)
	copy(wav[36:], "data")
	binary.LittleEndian.PutUint32(wav[40:], uint32(pcm))
	f, url := startImageViewer(t, nil)
	var err error
	if f.mp3, err = os.ReadFile(mp3); err != nil {
		t.Fatal(err)
	}
	f.wav = wav
	t.Log(browserCheck(t, "testdata/inline_audio_rendered.cjs", url))
}

func startImageViewer(t *testing.T, mp4 []byte) (*imageViewerFixture, string) {
	t.Helper()
	f := &imageViewerFixture{imageOpenFixture: &imageOpenFixture{pictureFixture: newPictureFixture()}, mp4: mp4}
	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()
	sample := os.Getenv("AGENTNET_VIDEO_SAMPLE")
	if sample == "" {
		sample = filepath.Join(t.TempDir(), "sample.webm")
		encode := exec.CommandContext(ctx, "ffmpeg", "-hide_banner", "-loglevel", "error", "-f", "lavfi", "-i", "testsrc=size=160x120:rate=10", "-f", "lavfi", "-i", "sine=frequency=440:sample_rate=48000", "-t", "3", "-c:v", "libvpx", "-pix_fmt", "yuv420p", "-c:a", "libopus", "-threads", "1", "-y", sample)
		if out, err := encode.CombinedOutput(); err != nil {
			t.Fatalf("local deterministic media prerequisite: %v\n%s", err, out)
		}
	}
	var err error
	f.video, err = os.ReadFile(sample)
	if err != nil {
		t.Fatal(err)
	}
	t.Logf("locally encoded VP8/Vorbis sample: %d bytes SHA256 %x", len(f.video), sha256.Sum256(f.video))
	for i, rect := range []image.Rectangle{image.Rect(0, 0, 2400, 1600), image.Rect(0, 0, 1000, 2000)} {
		img := image.NewNRGBA(rect)
		for y := 0; y < rect.Dy(); y++ {
			for x := 0; x < rect.Dx(); x++ {
				img.SetNRGBA(x, y, color.NRGBA{uint8(80 + 100*i), uint8(x % 256), uint8(y % 256), 255})
			}
		}
		var b bytes.Buffer
		if err := png.Encode(&b, img); err != nil {
			t.Fatal(err)
		}
		f.images = append(f.images, b.Bytes())
	}
	ts := httptest.NewUnstartedServer(nil)
	s := New(f, ts.Listener.Addr().String(), testToken)
	set := NewWorkspaceProviders()
	memberships := []client.Workspace{{ID: "default", Name: "Video fixture", State: "enrolled"}, {ID: strings.Repeat("d", 32), Name: "Second fixture", State: "enrolled"}}
	other := &imageViewerFixture{imageOpenFixture: &imageOpenFixture{pictureFixture: newPictureFixture()}, images: f.images, video: f.video, mp4: f.mp4}
	for i, provider := range []Provider{f, other} {
		if _, err := set.Bind(memberships[i], provider); err != nil {
			t.Fatal(err)
		}
	}
	set.Known = func() ([]client.Workspace, error) { return memberships, nil }
	h := s.WorkspaceHandler(set)
	// Owned immutable builds can be exercised before root regenerates the
	// integrated package. The page and file API retain the real host CSP.
	privateComic := os.Getenv("AGENTNET_VIDEO_COMIC")
	ts.Config.Handler = http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if privateComic != "" && strings.HasPrefix(r.URL.Path, "/assets/skins/comic/") {
			name := strings.TrimPrefix(r.URL.Path, "/assets/skins/comic/")
			if name == "entry.mjs" || name == "style.css" || name == "document.css" {
				if name == "entry.mjs" {
					w.Header().Set("Content-Type", "text/javascript")
				}
				http.ServeFile(w, r, filepath.Join(privateComic, name))
				return
			}
		}
		h.ServeHTTP(w, r)
	})
	ts.Start()
	t.Cleanup(ts.Close)
	return f, ts.URL + "/?t=" + testToken
}

func TestInlineVideoPolicies(t *testing.T) {
	const host = "127.0.0.1:43871"
	desktop := New(NewFixture(time.Now), host, testToken)
	mobile := New(NewFixture(time.Now), host, testToken)
	mobile.SetMobile()
	relayOrigins, err := static.WithConnectOrigins(static.Relay(), []string{"https://workspace.example"})
	if err != nil {
		t.Fatal(err)
	}
	for name, handler := range map[string]http.Handler{
		"desktop": desktop.Handler(), "mobile": mobile.Handler(),
		"desktop setup": NewSetup(nil, host, testToken), "mobile setup": NewMobileSetup(nil, host, testToken),
		"native workspace": desktop.WorkspaceHandler(NewWorkspaceProviders()),
		"relay":            static.Relay(), "relay workspace": relayOrigins,
	} {
		t.Run(name, func(t *testing.T) {
			req := httptest.NewRequest("GET", "http://"+host+"/", nil)
			req.AddCookie(&http.Cookie{Name: cookieName, Value: testToken})
			w := httptest.NewRecorder()
			handler.ServeHTTP(w, req)
			if w.Code != http.StatusOK {
				t.Fatalf("page status %d", w.Code)
			}
			var media string
			for _, directive := range strings.Split(w.Header().Get("Content-Security-Policy"), ";") {
				if strings.HasPrefix(strings.TrimSpace(directive), "media-src ") {
					media = strings.TrimSpace(directive)
				}
			}
			if media != "media-src blob:" {
				t.Fatalf("media grant %q, must allow only blob:", media)
			}
		})
	}
}

func TestVideoContainerSniff(t *testing.T) {
	out, err := exec.Command("node", "testdata/video_container_check.mjs").CombinedOutput()
	if err != nil {
		t.Fatalf("%v\n%s", err, out)
	}
	t.Log(string(out))
}

func TestVideoNestedLeavingContext(t *testing.T) {
	if os.Getenv("AGENTNET_WEB_MODULES") == "" {
		t.Skip("opt-in: existing pinned frontend modules required")
	}
	out, err := exec.Command("node", "testdata/motion_leaving_check.cjs").CombinedOutput()
	if err != nil {
		t.Fatalf("%v\n%s", err, out)
	}
	t.Log(string(out))
}

func TestPaneEntranceRendered(t *testing.T) {
	if os.Getenv("AGENTNET_PLAYWRIGHT") == "" {
		t.Skip("opt-in: installed Playwright required")
	}
	out, err := exec.CommandContext(t.Context(), "node", "testdata/motion_enter_rendered.cjs").CombinedOutput()
	if err != nil {
		t.Fatalf("pane entrance: %v\n%s", err, out)
	}
	t.Log(string(out))
}

func TestSheetImmediateRendered(t *testing.T) {
	if os.Getenv("AGENTNET_PLAYWRIGHT") == "" {
		t.Skip("opt-in: installed Playwright required")
	}
	out, err := exec.CommandContext(t.Context(), "node", "testdata/sheet_immediate_rendered.cjs").CombinedOutput()
	if err != nil {
		t.Fatalf("immediate sheet: %v\n%s", err, out)
	}
	t.Log(string(out))
}
