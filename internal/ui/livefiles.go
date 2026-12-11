package ui

import (
	"context"
	"errors"
	"io"
	"os"
	"regexp"
	"sync"
	"time"

	"github.com/misunders2d/agentnet/internal/client"
	"github.com/misunders2d/agentnet/internal/envelope"
	"github.com/misunders2d/agentnet/internal/protocol"
)

// Files in DMs on the daemon's page (MEL-489), through the client only. The
// page hands this computer's AgentNet the bytes of a chosen or pasted file
// (kept privately under the home until sent), then sends the message
// naming them; SendConv encrypts each to the recipient before it returns,
// and the staged copy is removed. A received file is opened only after the
// client checked it against what its sender signed.

// staged are files the page handed over and not sent yet, by id.
type staged struct {
	mu       sync.Mutex
	files    map[string]stagedFile
	reserved int // files being copied in now (StageFile), counted against maxStaged
}

type stagedFile struct {
	name, path string
	cleanup    func()
	at         time.Time
}

// maxStaged bounds the files waiting to be sent; older ones than stagedFor
// are dropped when another comes (a page closed before sending).
const (
	maxStaged = 32
	stagedFor = time.Hour
)

var youtubePreviewName = regexp.MustCompile(`^AgentNet YouTube preview [A-Za-z0-9_-]{11}\.jpg$`)

// An optional preview stage can expire during recovery. Its absence must
// leave the ordinary send intact, with every required file still checked.
func (l *Live) takeYouTubePreview(id string) ([]client.OutgoingFile, func()) {
	files, cleanup, err := l.takeStaged([]string{id})
	if err != nil {
		return nil, func() {}
	}
	info, err := os.Stat(files[0].Path)
	if err != nil || !info.Mode().IsRegular() || info.Size() < 1 || info.Size() > 100<<10 || !youtubePreviewName.MatchString(files[0].Name) {
		return nil, cleanup
	}
	return files, cleanup
}

// withYouTubePreview adds the optional staged YouTube preview to a send's
// files when one slot is left. An unavailable preview is dropped, never a
// reason to refuse the message; discard removes its staged copy.
func (l *Live) withYouTubePreview(files []client.OutgoingFile, id string) ([]client.OutgoingFile, func()) {
	if id == "" {
		return files, func() {}
	}
	preview, discard := l.takeYouTubePreview(id)
	if len(files) < envelope.MaxAttachments {
		files = append(files, preview...)
	}
	return files, discard
}

func (l *Live) fileLimits() *FileLimits {
	return &FileLimits{MaxFile: client.MaxFileSize, MaxCount: envelope.MaxAttachments}
}

// StageFile implements Files. The lock covers only the map: copying the
// bytes in and removing expired files happen outside it, so one large file
// being handed over never holds up another file or a send.
func (l *Live) StageFile(name string, r io.Reader) (string, error) {
	var expired []func()
	l.staged.mu.Lock()
	if l.staged.files == nil {
		l.staged.files = map[string]stagedFile{}
	}
	for id, f := range l.staged.files {
		if time.Since(f.at) > stagedFor {
			expired = append(expired, f.cleanup)
			delete(l.staged.files, id)
		}
	}
	full := len(l.staged.files)+l.staged.reserved >= maxStaged
	if !full {
		l.staged.reserved++ // this slot is taken while its bytes are copied in
	}
	l.staged.mu.Unlock()
	for _, cleanup := range expired {
		cleanup()
	}
	if full {
		return "", Refuse("Too many files are waiting to be sent: send or remove some first.")
	}
	path, cleanup, err := l.a.StageUpload(name, r)
	l.staged.mu.Lock()
	defer l.staged.mu.Unlock()
	l.staged.reserved--
	if err != nil {
		return "", Refuse(sentence(err))
	}
	id := protocol.NewID()
	l.staged.files[id] = stagedFile{name: name, path: path, cleanup: cleanup, at: time.Now()}
	return id, nil
}

// DiscardFiles implements Files.
func (l *Live) DiscardFiles(ids []string) {
	if len(ids) == 0 {
		return
	}
	var cleanups []func()
	l.staged.mu.Lock()
	for _, id := range ids {
		if f, ok := l.staged.files[id]; ok {
			cleanups = append(cleanups, f.cleanup)
			delete(l.staged.files, id)
		}
	}
	l.staged.mu.Unlock()
	for _, cleanup := range cleanups {
		cleanup()
	}
}

// stagedGone is the refusal for a send naming a file no longer staged here.
const stagedGone = "A file to send is no longer with AgentNet on this computer (it restarted, or an hour passed): send again to hand it over again."

// noneStaged is true when no id names a file still waiting here.
func (l *Live) noneStaged(ids []string) bool {
	if len(ids) == 0 {
		return true
	}
	l.staged.mu.Lock()
	defer l.staged.mu.Unlock()
	for _, id := range ids {
		if _, ok := l.staged.files[id]; ok {
			return false
		}
	}
	return true
}

// takeStaged hands over the staged files ids name, and the cleanup that
// removes them (whatever the send did). A send takes every file it names,
// even when one of them is gone: those found are removed with the refusal,
// and the page hands the files over again.
func (l *Live) takeStaged(ids []string) ([]client.OutgoingFile, func(), error) {
	if len(ids) == 0 { // a text send never waits on another send's files
		return nil, func() {}, nil
	}
	var out []client.OutgoingFile
	var cleanups []func()
	missing := false
	l.staged.mu.Lock()
	for _, id := range ids {
		f, ok := l.staged.files[id]
		if !ok {
			missing = true
			continue
		}
		delete(l.staged.files, id)
		out = append(out, client.OutgoingFile{Name: f.name, Path: f.path})
		cleanups = append(cleanups, f.cleanup)
	}
	l.staged.mu.Unlock()
	cleanup := func() {
		for _, c := range cleanups {
			c()
		}
	}
	if missing {
		cleanup() // outside the lock: removing files holds up no other send
		return nil, nil, Refuse(stagedGone)
	}
	return out, cleanup, nil
}

// OpenFile implements Files: the received file, checked and decrypted, or
// the kept copy of a file sent from this device, with its name made safe.
func (l *Live) OpenFile(ctx context.Context, dir, msgID string, index int) (io.ReadCloser, string, error) {
	r, f, err := l.a.OpenFileFrom(ctx, dir, msgID, index)
	if err != nil {
		if errors.Is(err, context.Canceled) {
			return nil, "", err
		}
		return nil, "", Refuse(sentence(err))
	}
	return r, client.SafeName(f.Name), nil
}

// FetchFile implements FileFetches.
func (l *Live) FetchFile(dir, msgID string, index int) (client.FileProgress, error) {
	p, err := l.a.FetchFile(dir, msgID, index)
	if err != nil {
		return p, Refuse(sentence(err))
	}
	return p, nil
}

// fileProgressWait bounds one progress answer when nothing moves.
const fileProgressWait = 20 * time.Second

// FileProgress implements FileFetches.
func (l *Live) FileProgress(ctx context.Context, dir, msgID string, index int, after int64) (client.FileProgress, error) {
	p, err := l.a.FileProgress(ctx, dir, msgID, index, after, fileProgressWait)
	if err != nil && !errors.Is(err, context.Canceled) {
		return p, Refuse(sentence(err))
	}
	return p, err
}

// RequestFile implements HistoryFiles.
func (l *Live) RequestFile(ctx context.Context, msgID string, index int) error {
	if err := l.a.RequestFile(ctx, msgID, index); err != nil {
		return Refuse(sentence(err))
	}
	return nil
}

// fileViews are a message's files for the page.
func fileViews(files []client.FileInfo) []FileView {
	var out []FileView
	for i, f := range files {
		v := FileView{Index: i, Name: client.SafeName(f.Name), Size: f.Size, Saved: f.SavedPath, Availability: f.Availability, Openable: f.Openable, Fetch: f.Fetch}
		if !v.Openable && v.Availability == "" {
			v.Note = notKeptNote
		}
		out = append(out, v)
	}
	return out
}

// notKeptNote explains a sent file this device cannot open.
const notKeptNote = "Sent from this device before it kept copies of sent files, or from another device of yours: no copy here to open."
