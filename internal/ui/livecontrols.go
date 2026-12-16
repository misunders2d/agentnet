package ui

import (
	"context"
	"errors"
	"fmt"
	"strings"

	"github.com/misunders2d/agentnet/internal/client"
	"github.com/misunders2d/agentnet/internal/envelope"
	"github.com/misunders2d/agentnet/internal/protocol"
)

// Message controls from the page (MessageControls): the page names a
// message as it shows it; the client turns that into the exact reference
// (id or logical id plus the sender's verified key) and refuses what the
// keys do not allow.

func (l *Live) controlRef(x ControlAction) (client.ControlRef, error) {
	ref, err := l.a.MessagingRefOf(x.Conv, x.ID, x.Dir)
	if errors.Is(err, client.ErrNoMessage) {
		return ref, NotFound("no such message here")
	}
	if err != nil {
		return ref, Refuse(sentence(err))
	}
	return ref, nil
}

func controlNote(sent client.ControlSent, done string) string {
	if len(sent.Skipped) > 0 {
		return fmt.Sprintf("%s Not sent to %d device(s) that cannot read it yet: %s", done, len(sent.Skipped), strings.Join(sent.Skipped, "; "))
	}
	return done
}

// React implements MessageControls.
func (l *Live) React(x ControlAction) (string, error) {
	ref, err := l.controlRef(x)
	if err != nil {
		return "", err
	}
	ctx, cancel := context.WithTimeout(context.Background(), l.timeout)
	defer cancel()
	ctx = client.WithQueuedSend(ctx, "")
	sent, err := l.a.React(ctx, ref, x.Emoji, x.Remove)
	if err != nil {
		return "", Refuse(sentence(err))
	}
	if x.Remove {
		return controlNote(sent, "Reaction removed."), nil
	}
	return controlNote(sent, "Reacted."), nil
}

// queuedControl reports whether x may name an own message accepted here and
// not stored yet (withQueuedSends shows it under its logical id).
func queuedControl(x ControlAction) bool {
	return x.Conv != "" && x.Dir == "out" && protocol.ValidID(x.ID)
}

// storedRef is the reference of a message stored for sending meanwhile: by
// its stored copy, else by the logical id the page still shows.
func (l *Live) storedRef(x ControlAction) (client.ControlRef, error) {
	ref, err := l.controlRef(x)
	if !errors.Is(err, ErrNotFound) {
		return ref, err
	}
	ref, e := l.a.QueuedSendRef(x.Conv, x.ID)
	if errors.Is(e, client.ErrNoMessage) {
		return ref, err
	}
	if e != nil {
		return ref, Refuse(sentence(e))
	}
	return ref, nil
}

// EditMessage implements MessageControls.
func (l *Live) EditMessage(x ControlAction) (string, error) {
	var fileSpecs *[]client.ReviseFileSpec
	cleanup := func() {}
	if x.Files != nil {
		specs, clean, err := l.takeEditAttachments(*x.Files)
		if err != nil {
			return "", err
		}
		cleanup = clean
		fileSpecs = &specs
		if len(specs) == 0 && envelope.Blank(x.Text) {
			cleanup()
			return "", Refuse("Add text or at least one file, or delete the message.")
		}
	} else if envelope.Blank(x.Text) {
		return "", Refuse("Write the new text first.")
	}
	defer cleanup()
	ref, err := l.controlRef(x)
	if errors.Is(err, ErrNotFound) && queuedControl(x) {
		// Not stored yet: the queue row takes the new text/files, and an attempt
		// in flight loses to it. Stored meanwhile: edited as a sent message.
		_, applied, e := l.a.EditQueuedSendFiles(x.Conv, x.ID, x.Text, fileSpecs)
		switch {
		case e == nil && applied:
			return "Edited.", nil
		case e == nil:
			ref, err = l.storedRef(x)
		case !errors.Is(e, client.ErrNoMessage):
			return "", Refuse(sentence(e))
		}
	}
	if err != nil {
		return "", err
	}
	ctx, cancel := context.WithTimeout(context.Background(), l.timeout)
	defer cancel()
	ctx = client.WithQueuedSend(ctx, "")
	sent, err := l.a.ReviseWithFiles(ctx, ref, x.Text, fileSpecs, x.BaseRev, x.BaseRevisionKey)
	if err != nil {
		return "", Refuse(sentence(err))
	}
	return controlNote(sent, "Edited. A question or task already sent keeps running on what was sent; the edit is shown beside it."), nil
}

// DeleteMessage implements MessageControls.
func (l *Live) DeleteMessage(x ControlAction) (string, error) {
	note, _, err := l.DeleteMessageResult(x)
	return note, err
}

// DeleteMessageResult implements QueuedDeleteResult: cancelled is true only
// when the deletion discarded a queued send before it was stored for
// sending, so nothing of it was ever sent.
func (l *Live) DeleteMessageResult(x ControlAction) (note string, cancelled bool, err error) {
	note, err = l.deleteMessage(x, &cancelled)
	return note, cancelled, err
}

func (l *Live) deleteMessage(x ControlAction, cancelled *bool) (string, error) {
	ref, err := l.controlRef(x)
	if errors.Is(err, ErrNotFound) && queuedControl(x) {
		// Not stored yet: discarded, never sent. Stored meanwhile: deleted as
		// a sent message.
		applied, e := l.a.DeleteQueuedSend(x.Conv, x.ID)
		switch {
		case e == nil && applied:
			*cancelled = true
			return "Deleted before sending.", nil
		case e == nil:
			ref, err = l.storedRef(x)
		case !errors.Is(e, client.ErrNoMessage):
			return "", Refuse(sentence(e))
		}
	}
	if err != nil {
		return "", err
	}
	ctx, cancel := context.WithTimeout(context.Background(), l.timeout)
	defer cancel()
	ctx = client.WithQueuedSend(ctx, "")
	sent, err := l.a.Retract(ctx, ref, "")
	if err != nil {
		return "", Refuse(sentence(err))
	}
	return deletionNote(sent), nil
}

func deletionNote(sent client.ControlSent) string {
	note := "Deleted here. Deletion queued for other devices."
	if sent.State == "failed" {
		note = "Deleted here. Some deletion copies could not be sent."
	} else if sent.State != "queued" && sent.State != "waiting" {
		note = "Deleted here. Other devices apply deletion when their copies arrive."
	}
	return controlNote(sent, note+" What was already read, saved or given to an agent stays with them; nothing running was stopped.")
}
