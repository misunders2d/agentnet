package ui

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"sync"

	"github.com/misunders2d/agentnet/internal/client"
	"github.com/misunders2d/agentnet/internal/envelope"
)

type RequestFollowupDraft struct {
	Attempt int64        `json:"attempt,omitempty"`
	Conv    string       `json:"conv,omitempty"`
	Ref     envelope.Ref `json:"ref"`
	ID      string       `json:"id"`
	Body    string       `json:"body"`
	// Quote is the optional display parent (MEL-905 reply with a quote): a
	// message of this conversation, signed as the follow-up's Inner.Quote.
	// It never changes Ref, ReplyTo or the attempt the follow-up is bound to.
	Quote string   `json:"quote,omitempty"`
	Files []string `json:"files,omitempty"`
	// PreviewFile is an optional staged YouTube thumbnail, dropped if unavailable.
	PreviewFile string `json:"preview_file,omitempty"`
}

// followupFlights holds each follow-up send while it is admitted: a retry of
// the same send ID (a lost answer resubmitted) waits for it instead of racing
// it for the staged files it already took.
type followupFlights struct {
	mu sync.Mutex
	m  map[string]*followupFlight
}

type followupFlight struct {
	draft   string // the exact request, as submitted
	done    chan struct{}
	waiting int // retries waiting for it
	note    string
	err     error
}

func (l *Live) RequestFollowup(d RequestFollowupDraft) (string, error) {
	raw, _ := json.Marshal(d)
	for {
		l.followups.mu.Lock()
		f := l.followups.m[d.ID]
		if f == nil {
			if l.followups.m == nil {
				l.followups.m = map[string]*followupFlight{}
			}
			f = &followupFlight{draft: string(raw), done: make(chan struct{})}
			l.followups.m[d.ID] = f
			l.followups.mu.Unlock()
			f.note, f.err = l.requestFollowup(d)
			l.followups.mu.Lock()
			delete(l.followups.m, d.ID)
			l.followups.mu.Unlock()
			close(f.done)
			return f.note, f.err
		}
		f.waiting++
		l.followups.mu.Unlock()
		<-f.done
		if f.draft == string(raw) {
			// The same request: its answer is the first one's, never a second
			// send nor a refusal for files that send took.
			return f.note, f.err
		}
	}
}

func (l *Live) requestFollowup(d RequestFollowupDraft) (string, error) {
	ctx, cancel := context.WithTimeout(context.Background(), l.timeout)
	defer cancel()
	x := client.RequestFollowup{Attempt: d.Attempt, Conv: d.Conv, Ref: d.Ref, ID: d.ID, Body: d.Body, Quote: d.Quote, Stages: d.Files, Preview: d.PreviewFile}
	// A retry after a lost answer names stage handles this send already took
	// (the Android send journal resubmits its exact request, MEL-906). Only
	// the follow-up admitted under this send ID with the same words, request,
	// attempt, ordered stage handles and preview handle answers it; nothing
	// is sent again. Its preview was taken at admission too.
	if len(d.Files) > 0 && l.noneStaged(append([]string{d.PreviewFile}, d.Files...)) {
		x.Replay = true
		note, err := l.a.QueueRequestFollowup(ctx, x)
		if errors.Is(err, client.ErrFollowupNotAdmitted) {
			return "", Refuse(stagedGone)
		}
		if err != nil {
			return "", Refuse(sentence(err))
		}
		return note, nil
	}
	files, cleanup, err := l.takeStaged(d.Files)
	if err != nil {
		return "", err
	}
	defer cleanup()
	named := len(files)
	files, discard := l.withYouTubePreview(files, d.PreviewFile)
	defer discard()
	x.Files, x.Previewed = files, len(files) > named
	if l.followupTaken != nil {
		l.followupTaken()
	}
	note, err := l.a.QueueRequestFollowup(ctx, x)
	if err != nil {
		return "", Refuse(sentence(err))
	}
	return note, nil
}

func (s *Server) requestFollowup(w http.ResponseWriter, r *http.Request) {
	p, ok := s.p.(interface {
		RequestFollowup(RequestFollowupDraft) (string, error)
	})
	if !ok {
		writeErr(w, NotFound("request follow-ups are not available here"))
		return
	}
	var d RequestFollowupDraft
	if !readJSON(w, r, &d) {
		return
	}
	note, err := p.RequestFollowup(d)
	writeResult(w, map[string]string{"note": note}, err)
}
