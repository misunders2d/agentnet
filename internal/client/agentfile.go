package client

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"io"
	"slices"

	"github.com/misunders2d/agentnet/internal/protocol"
)

var errRunFileScope = errors.New("file is outside this running agent request's selected conversation context")

// OpenRunFile reads an attachment through the current native attempt and the
// same conversation selection used for its prompt. It does not accept a chat,
// participation, or physical message ID from the caller.
func (a *Agent) OpenRunFile(ctx context.Context, cause string, attempt int, ref protocol.GrantRef, digest string) (io.ReadCloser, error) {
	if !protocol.ValidID(cause) || attempt < 1 || !protocol.ValidID(ref.LID) || !protocol.ValidFingerprint(ref.Fingerprint) || !protocol.ValidHash(digest) {
		return nil, errRunFileScope
	}
	find := func() (ConvMessage, int, error) {
		return a.runFileSource(cause, int64(attempt), ref, digest)
	}
	msg, index, err := find()
	if err != nil {
		return nil, err
	}
	var r io.ReadCloser
	var opened FileInfo
	if msg.Attachments[index].sourceID != "" {
		r, opened, err = a.openFileInfo(ctx, msg.Attachments[index])
	} else {
		r, opened, err = a.OpenFileFrom(ctx, msg.Dir, msg.ID, index)
	}
	if err != nil {
		return nil, err
	}
	// Opening may wait on the relay. Recheck scope and source before any
	// bytes leave the client, including deletion or withdrawal during fetch.
	current, currentIndex, err := find()
	if err != nil || current.ID != msg.ID || current.Dir != msg.Dir || currentIndex != index || opened.SHA256 != digest || opened.Size != msg.Attachments[index].Size {
		r.Close()
		if err != nil {
			return nil, err
		}
		return nil, errRunFileScope
	}
	return r, nil
}

func (a *Agent) runFileSource(cause string, attempt int64, ref protocol.GrantRef, digest string) (ConvMessage, int, error) {
	j := job{ID: cause, nativeAttempt: attempt}
	var target string
	err := a.store.db.QueryRow(`SELECT sender,verified_by,kind,conv,pid,target,`+executionLocal+`,`+editJobParent+`
		FROM inbox WHERE id=? AND state=? AND attempts=? AND replica=0 AND conv<>'' AND pid<>'' AND target IS NOT NULL`, cause, stateRunning, attempt).
		Scan(&j.From, &j.Key, &j.Kind, &j.Conv, &j.PID, &target, &j.Local, &j.editOf)
	if errors.Is(err, sql.ErrNoRows) {
		return ConvMessage{}, 0, errRunFileScope
	}
	if err != nil {
		return ConvMessage{}, 0, err
	}
	if json.Unmarshal([]byte(target), &j.Target) != nil || j.Target == nil || !a.nativeJobCurrentIn(a.store.db, j, attempt) {
		return ConvMessage{}, 0, errRunFileScope
	}
	deleted, err := retractedRefChecked(a.store.db, j.Conv, ref.LID, ref.Fingerprint)
	if err != nil {
		return ConvMessage{}, 0, err
	}
	if deleted {
		return ConvMessage{}, 0, errRunFileScope
	}
	if ref == a.jobContextRef(j) {
		msg, err := a.requestContextFiles(j.ID, j.Local, ref)
		if index := runFileIndex(msg, digest); err != nil || index >= 0 {
			return msg, index, err
		}
	}
	// A correction handed to this exact attempt has its own attachment copy.
	// Pending corrections stay excluded by the normal context selector.
	var correction string
	var local bool
	err = a.store.db.QueryRow(`SELECT id,local FROM inbox WHERE conv=? AND pid=? AND lid=? AND verified_by=? AND replica=0
		AND steering_parent=? AND steering_attempt=? AND state=?`, j.Conv, j.PID, ref.LID, ref.Fingerprint, cause, attempt, stateSteered).Scan(&correction, &local)
	if err == nil {
		msg, err := a.requestContextFiles(correction, local, ref)
		if index := runFileIndex(msg, digest); err != nil || index >= 0 {
			return msg, index, err
		}
	} else if !errors.Is(err, sql.ErrNoRows) {
		return ConvMessage{}, 0, err
	}
	info, err := a.requestContextParticipation(j)
	if err != nil {
		return ConvMessage{}, 0, err
	}
	c, err := a.selectAgentContext(info, "", 0, nil, nil, &j, &ref, nil)
	if err != nil {
		return ConvMessage{}, 0, err
	}
	for _, msg := range c.Messages {
		if index := runFileIndex(msg, digest); index >= 0 {
			return msg, index, nil
		}
	}
	return ConvMessage{}, 0, errRunFileScope
}

func runFileIndex(msg ConvMessage, digest string) int {
	if msg.Deleted {
		return -1
	}
	if index := slices.IndexFunc(msg.Attachments, func(f FileInfo) bool { return f.Openable && f.SHA256 == digest }); index >= 0 {
		return index
	}
	return slices.IndexFunc(msg.Attachments, func(f FileInfo) bool { return f.SHA256 == digest })
}
