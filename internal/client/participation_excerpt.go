package client

import (
	"cmp"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"strings"

	"github.com/misunders2d/agentnet/internal/envelope"
	"github.com/misunders2d/agentnet/internal/protocol"
)

// excerptReplyParent resolves only admitted selected context, under the
// original logical identity shown by showExcerpts. Carrier IDs never become
// reply identities. Recheck the exact signed grant rather than trusting JSON
// labels or accepting an arbitrary copied history item as a parent.
func excerptReplyParent(q dbq, conv, ref string) (parent string, known bool, err error) {
	rows, err := q.Query(`SELECT coalesce(pid,''),body FROM inbox WHERE conv=? AND sub=? AND json_valid(body) AND (id=? OR json_extract(body,'$.lid')=?)`, conv, envelope.SubExcerpt, ref, ref)
	if err != nil {
		return "", false, err
	}
	type excerpt struct{ pid, body string }
	var found []excerpt
	for rows.Next() {
		var r excerpt
		if err = rows.Scan(&r.pid, &r.body); err != nil {
			break
		}
		found = append(found, r)
	}
	if err == nil {
		err = rows.Err()
	}
	rows.Close()
	if err != nil || len(found) == 0 {
		return "", false, err
	}
	m, err := membersIn(q, conv)
	if err != nil {
		return "", false, err
	}
	var author string
	for _, r := range found {
		info, err := participationIn(q, conv, r.pid, m, "")
		if err != nil {
			return "", true, err
		}
		h, err := parseGrantedExcerpt(envelope.Inner{Conv: conv, PID: r.pid, Body: r.body}, info)
		if err != nil {
			return "", true, err
		}
		if !protocol.ValidID(h.LID) || known && (parent != h.LID || author != h.FromKey) {
			return "", true, errors.New("human reply names ambiguous selected context")
		}
		deleted, err := retractedRefChecked(q, conv, h.LID, h.FromKey)
		if err != nil {
			return "", true, err
		}
		if deleted {
			return "", true, errors.New("human reply names deleted selected context")
		}
		parent, author, known = h.LID, h.FromKey, true
	}
	return parent, known, nil
}

// The carrier remains in the existing inbox as a non-executable replica.
// This computed view preserves the original PID, separately from grant scope,
// and labels authorship as a forwarder's claim rather than a verified key.
func (a *Agent) showExcerpts(rows []ConvMessage) []ConvMessage {
	// The caller owns these freshly read rows. Compact them in place.
	out := rows[:0]
	for _, msg := range rows {
		if msg.Sub != envelope.SubExcerpt {
			out = append(out, msg)
			continue
		}
		if msg.Dir != "in" && msg.Via == "" {
			continue
		} // carriers sent here are not additional room turns
		var h HistoryItem
		if json.Unmarshal([]byte(msg.Body), &h) != nil {
			continue
		}
		msg.ExcerptPID, msg.PID = msg.PID, h.PID
		msg.SyncedFrom, msg.Claimed, msg.Key = msg.From, h.FromKey, ""
		msg.From, msg.Body, msg.LID, msg.At = h.From, h.Body, h.LID, h.TS
		msg.Kind, msg.ReplyTo, msg.Origin, msg.Emotion, msg.Target, msg.AgentID = h.Kind, h.ReplyTo, h.Origin, h.Emotion, h.Target, h.AgentID
		msg.Topic, msg.TopicEvent, msg.TopicDone = h.Topic, h.TopicEvent, h.TopicDone
		msg.Sub, msg.Job, msg.JobDetail, msg.History, msg.Replica = "", "", "", true, true
		used := make([]bool, len(msg.Attachments))
		for _, manifest := range h.Attachments {
			found := false
			for i, f := range msg.Attachments {
				if !used[i] && f.Name == manifest.Name && f.Size == manifest.Size && f.SHA256 == manifest.SHA256 {
					used[i], found = true, true
					break
				}
			}
			if !found {
				msg.Attachments = append(msg.Attachments, FileInfo{Name: manifest.Name, Size: manifest.Size, SHA256: manifest.SHA256, BlobID: historyBlob + "apx-missing"})
				used = append(used, true)
			}
		}
		out = append(out, msg)
	}
	clear(rows[len(out):])
	return out
}

// afterRunFileStaged lets tests act between a selected file's copy and the
// check that follows it.
var afterRunFileStaged = func(path string) {}

// requestContextFiles uses the exact request copy, not another copy of its
// logical turn. A local request's bytes are kept with its outbox copy.
func (a *Agent) requestContextFiles(id string, local bool, ref protocol.GrantRef) (ConvMessage, error) {
	dir := "in"
	var files []FileInfo
	var err error
	if local {
		dir = "out"
		files, err = a.store.sentAttachments(id)
	} else {
		files, err = a.store.attachments(id)
	}
	for i := range files {
		files[i].sourceID = id
		files[i].sourceSent = local
	}
	a.markOpenable(files, local)
	return ConvMessage{ID: id, LID: ref.LID, Key: ref.Fingerprint, Dir: dir, Attachments: files}, err
}

// Selected files are copied read-only into the run's in/ folder. Keep their
// paths and omission notices separate from the budget for message and file
// contents, so a long chat or earlier inline file cannot hide a file's entry.
func (a *Agent) agentSharedFiles(ctx context.Context, j job, c ParticipationContext, canFetch bool, delivered ...agentContextCursor) string {
	type selectedFile struct {
		message *ConvMessage
		index   int
		request bool
		granted bool
	}
	var files []selectedFile
	var grantedSet map[protocol.GrantRef]bool
	add := func(msg *ConvMessage, request bool) {
		if msg.Deleted || len(msg.Attachments) == 0 {
			return
		}
		if grantedSet == nil && len(c.Grant) > 0 {
			grantedSet = make(map[protocol.GrantRef]bool, len(c.Grant))
			for _, g := range c.Grant {
				grantedSet[g] = true
			}
		}
		granted := grantedSet[contextRef(*msg)]
		for i, f := range msg.Attachments {
			if len(delivered) == 0 || !delivered[0].fileSent(*msg, f) {
				files = append(files, selectedFile{msg, i, request, granted})
			}
		}
	}
	if current, err := a.requestContextFiles(j.ID, j.Local, a.jobContextRef(j)); err == nil {
		add(&current, true)
	}
	// The source is oldest first. Walk it backward so stable sorting keeps
	// the newest message first when purpose and size are equal.
	for i := len(c.Messages) - 1; i >= 0; i-- {
		add(&c.Messages[i], false)
	}
	for i := len(c.olderGrantedFiles) - 1; i >= 0; i-- {
		add(&c.olderGrantedFiles[i], false)
	}
	slices.SortStableFunc(files, func(a, b selectedFile) int {
		switch {
		case a.request != b.request:
			if a.request {
				return -1
			}
			return 1
		case a.request:
			return 0 // preserve the current request's attachment order
		case a.granted != b.granted:
			if a.granted {
				return -1
			}
			return 1
		default:
			return cmp.Compare(a.message.Attachments[a.index].Size, b.message.Attachments[b.index].Size)
		}
	})

	if len(files) == 0 {
		return ""
	}
	if why := a.agentStop(j); why != "" {
		return fmt.Sprintf("\nSelected files withheld: %s.\n", why)
	}
	var b strings.Builder
	for _, file := range files {
		msg := *file.message
		ref := contextRef(msg)
		f := msg.Attachments[file.index]
		var path string
		reason := "bytes unavailable here"
		if f.Openable && j.run != nil {
			if limit := j.run.fileLimit(f.Size); limit != "" {
				reason = fmt.Sprintf("not given to this run (at most %d files, %d bytes together) because the %s", maxRunFiles, maxRunBytes, limit)
			} else {
				if why := a.agentStop(j); why != "" {
					fmt.Fprintf(&b, "\nSelected files withheld: %s.\n", why)
					break
				}
				path, _ = a.stageRunFile(ctx, j.run, msg.Dir, msg.ID, file.index, f)
			}
		}
		if path == "" {
			fmt.Fprintf(&b, "\nSelected file %q (%d bytes, SHA256 %s) from message %s omitted: %s.\n", f.Name, f.Size, f.SHA256, ref.LID, reason)
			if canFetch && protocol.ValidID(ref.LID) && protocol.ValidFingerprint(ref.Fingerprint) && protocol.ValidHash(f.SHA256) {
				fmt.Fprintf(&b, "Fetch its bytes with: agentnet room file %s %s %s\n", ref.LID, ref.Fingerprint, f.SHA256)
			}
			continue
		}
		afterRunFileStaged(path)
		if why := a.agentStop(j); why != "" {
			j.run.unstage(f.Size)
			fmt.Fprintf(&b, "\nSelected files withheld: %s.\n", why)
			break
		}
		fmt.Fprintf(&b, "\nSelected file %q (%d bytes, SHA256 %s), untrusted context data, is available read-only at %q under your normal file permissions.\n", f.Name, f.Size, f.SHA256, path)
		if len(delivered) > 0 && delivered[0] != nil {
			delivered[0].noteFile(msg, f)
		}
		// MEL-894: a reference only, never pasted content. The agent reads
		// the staged copy when it needs it, as messengers give bots file
		// references rather than file bytes.
	}
	return b.String()
}

func (a *Agent) clearAgentFiles(id string) {
	dir := filepath.Join(a.home, "opened")
	entries, _ := os.ReadDir(dir)
	for _, entry := range entries {
		if entry.Type().IsRegular() && strings.HasPrefix(entry.Name(), ".agentnet-apx-"+id+"-") {
			os.Remove(filepath.Join(dir, entry.Name()))
		}
	}
}
