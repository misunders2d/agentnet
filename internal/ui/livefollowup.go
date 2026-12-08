package ui

import (
	"context"
	"errors"
	"net/http"

	"github.com/misunders2d/agentnet/internal/client"
	"github.com/misunders2d/agentnet/internal/envelope"
)

type RequestFollowupDraft struct {
	Attempt int64        `json:"attempt,omitempty"`
	Conv    string       `json:"conv,omitempty"`
	Ref     envelope.Ref `json:"ref"`
	ID      string       `json:"id"`
	Body    string       `json:"body"`
	Files   []string     `json:"files,omitempty"`
	// PreviewFile is an optional staged YouTube thumbnail, dropped if unavailable.
	PreviewFile string `json:"preview_file,omitempty"`
}

func (l *Live) RequestFollowup(d RequestFollowupDraft) (string, error) {
	ctx, cancel := context.WithTimeout(context.Background(), l.timeout)
	defer cancel()
	x := client.RequestFollowup{Attempt: d.Attempt, Conv: d.Conv, Ref: d.Ref, ID: d.ID, Body: d.Body}
	// A retry after a lost answer names stage handles this send already took
	// (the Android send journal resubmits its exact request, MEL-906). Only
	// the follow-up admitted under this send ID, with the same words, request
	// and file count, answers it; nothing is sent again.
	if len(d.Files) > 0 && l.noneStaged(d.Files) {
		if d.PreviewFile != "" { // a preview staged for this lost send goes too
			_, discard := l.takeYouTubePreview(d.PreviewFile)
			discard()
		}
		x.Retained, x.PreviewNamed = len(d.Files), d.PreviewFile != ""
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
	x.Files, x.PreviewNamed = files, d.PreviewFile != "" && len(files) == named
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
