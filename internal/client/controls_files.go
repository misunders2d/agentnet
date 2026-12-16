package client

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"time"

	"github.com/misunders2d/agentnet/internal/envelope"
	"github.com/misunders2d/agentnet/internal/protocol"
	"github.com/misunders2d/agentnet/internal/secfile"
)

// revisionFilesSchema marks outbox rows carrying file-aware revisions
// (Revision.Files != nil, MEL-913), so delivery waits for CapControlV2 (ctl4)
// even if the local body is later redacted by a retraction or archived.
const revisionFilesSchema = `
ALTER TABLE outbox ADD COLUMN revision_files_cap INTEGER NOT NULL DEFAULT 0;
`

// ErrStaleRevision refuses an edit whose observed baseline revision, winner,
// kept attachment sources, or queued draft no longer matches at commit.
var ErrStaleRevision = errors.New("this message was edited elsewhere: review the latest version and edit again")

// errUnverifiableRevisionIdentity fails closed when a message's sender identity
// cannot be verified while stored revisions may have modified or removed its files.
var errUnverifiableRevisionIdentity = errors.New("message sender identity cannot be verified against stored revisions")

// Test hooks run right before the write transaction commits an edit, after
// staging/hashing/spooling, so tests can inject concurrent mutations.
var (
	beforeRevisionCommit   = func() {}
	beforeQueuedEditCommit = func() {}
)

// ReviseFileSpec describes one slot in an edited message's ordered attachment
// list (MEL-913): either Keep (an index into the message's current visible
// attachments) or New (a newly staged file to attach). Exactly one is set.
type ReviseFileSpec struct {
	Keep *int
	New  *OutgoingFile
}

type stagedRevisionFile struct {
	path, digest string
}

type keptSourceBinding struct {
	index      int
	name       string
	size       int64
	sha256     string
	sourceID   string
	sourceSent bool
}

type revisionSnapshot struct {
	origID       string
	origSent     bool
	rev          int64
	winnerID     string
	filesEdited  bool
	fileRev      int64
	fileWinnerID string
	files        []FileInfo
	nextRev      int64
}

func refErasedIn(q dbq, ref ControlRef) (bool, error) {
	if ref.ID == "" || ref.Fingerprint == "" {
		return false, nil
	}
	var erased bool
	err := q.QueryRow(`SELECT EXISTS(SELECT 1 FROM conv_erased WHERE conv = ? AND key = ? AND lid = ?)`,
		ref.Conv, ref.Fingerprint, ref.ID).Scan(&erased)
	return erased, err
}

func (a *Agent) readRevisionSnapshot(ref ControlRef) (revisionSnapshot, error) {
	tx, err := a.store.db.BeginTx(context.Background(), &sql.TxOptions{ReadOnly: true})
	if err != nil {
		return revisionSnapshot{}, err
	}
	defer tx.Rollback()
	if err := a.mayAuthorIn(tx, ref); err != nil {
		return revisionSnapshot{}, err
	}
	erased, err := refErasedIn(tx, ref)
	if err != nil {
		return revisionSnapshot{}, err
	}
	if erased {
		return revisionSnapshot{}, ErrNoMessage
	}
	deleted, err := retractedRefChecked(tx, ref.Conv, ref.ID, ref.Fingerprint)
	if err != nil {
		return revisionSnapshot{}, err
	}
	if deleted {
		return revisionSnapshot{}, errors.New("that message was deleted: it cannot be edited")
	}
	snap, err := a.currentRevisionStateIn(tx, ref)
	if err != nil {
		return revisionSnapshot{}, err
	}
	nextRev, err := nextCounterIn(tx, ref, envelope.SubRevision, "")
	if err != nil {
		return revisionSnapshot{}, err
	}
	if nextRev <= snap.rev {
		nextRev = snap.rev + 1
	}
	snap.nextRev = nextRev
	return snap, nil
}

// ReviseWithFiles replaces the shown text and, when files is non-nil, the
// shown attachments of a message this device's person sent (MEL-913).
// When baseRev is non-nil and does not match the message's current revision,
// or when an optional baseRevisionKey is provided and does not match the
// current revision key, or if the revision counter, same-counter winner, kept
// sources, deletion state, or authorship change before the write transaction
// commits, the edit fails safely with no outbox row or fanout.
func (a *Agent) ReviseWithFiles(ctx context.Context, ref ControlRef, text string, files *[]ReviseFileSpec, baseRev *int64, baseRevisionKey ...*string) (ControlSent, error) {
	if len(text) > envelope.MaxRevisionBytes {
		return ControlSent{}, fmt.Errorf("an edit is at most %d bytes of text", envelope.MaxRevisionBytes)
	}
	var baseKey *string
	if len(baseRevisionKey) > 0 {
		baseKey = baseRevisionKey[0]
	}
	if baseKey != nil && *baseKey != "" {
		winID, fileWinID, ok := strings.Cut(*baseKey, "/")
		if !ok || !protocol.ValidID(winID) || (fileWinID != "" && !protocol.ValidID(fileWinID)) {
			return ControlSent{}, errors.New("base_revision_key must be a valid revision key")
		}
	}
	snap, err := a.readRevisionSnapshot(ref)
	if err != nil {
		return ControlSent{}, err
	}
	if baseRev != nil && *baseRev != snap.rev {
		return ControlSent{}, ErrStaleRevision
	}
	if baseKey != nil {
		snapKey := ""
		if snap.rev > 0 {
			snapKey = snap.winnerID + "/" + snap.fileWinnerID
		}
		if *baseKey != snapKey {
			return ControlSent{}, ErrStaleRevision
		}
	}

	var revFiles *[]envelope.RevisionFile
	var outgoing []OutgoingFile
	var staged []stagedRevisionFile
	var keptBindings []keptSourceBinding
	carryAll := false
	seenNew := map[string]bool{}
	if files != nil {
		if len(*files) > envelope.MaxAttachments {
			return ControlSent{}, fmt.Errorf("at most %d files per message", envelope.MaxAttachments)
		}
		if len(*files) == 0 && envelope.Blank(text) {
			return ControlSent{}, errors.New("a message needs text or at least one file")
		}
		list := make([]envelope.RevisionFile, 0, len(*files))
		for _, spec := range *files {
			switch {
			case spec.Keep != nil && spec.New != nil, spec.Keep == nil && spec.New == nil:
				return ControlSent{}, errors.New("each edited file slot names either an existing file or a new file")
			case spec.Keep != nil:
				idx := *spec.Keep
				if idx < 0 || idx >= len(snap.files) {
					return ControlSent{}, errors.New("an edited file no longer matches the current message; review and try again")
				}
				f := snap.files[idx]
				keptBindings = append(keptBindings, keptSourceBinding{
					index: idx, name: f.Name, size: f.Size, sha256: f.SHA256, sourceID: f.sourceID, sourceSent: f.sourceSent,
				})
				list = append(list, envelope.RevisionFile{Name: f.Name, Size: f.Size, SHA256: f.SHA256})
			default:
				f := *spec.New
				name := f.Name
				if name == "" {
					name = filepath.Base(f.Path)
				}
				if !validSendName(name) {
					return ControlSent{}, fmt.Errorf("file name %q: at most %d bytes of text, no control characters", name, maxFileName)
				}
				src, info, err := openRegular(f.Path)
				if err != nil {
					return ControlSent{}, err
				}
				size := info.Size()
				src.Close()
				if size > MaxFileSize {
					return ControlSent{}, &FileSizeError{fmt.Sprintf("%s is larger than the %d byte limit", f.Path, MaxFileSize)}
				}
				gotSize, sum, err := fileDigest(f.Path)
				if err != nil {
					return ControlSent{}, err
				}
				if gotSize > MaxFileSize {
					return ControlSent{}, &FileSizeError{fmt.Sprintf("%s grew past the %d byte limit while reading", name, MaxFileSize)}
				}
				list = append(list, envelope.RevisionFile{Name: name, Size: gotSize, SHA256: sum})
				dedupKey := fmt.Sprintf("%s:%d", sum, gotSize)
				if !seenNew[dedupKey] {
					seenNew[dedupKey] = true
					outgoing = append(outgoing, OutgoingFile{Name: name, Path: f.Path})
					staged = append(staged, stagedRevisionFile{path: f.Path, digest: sum})
				}
			}
		}
		revFiles = &list
	} else if snap.filesEdited {
		// Preserve prior attachment edits when a text-only edit follows one.
		if len(snap.files) == 0 && envelope.Blank(text) {
			return ControlSent{}, fmt.Errorf("an edit is 1 to %d bytes of text", envelope.MaxRevisionBytes)
		}
		carryAll = true
		list := make([]envelope.RevisionFile, 0, len(snap.files))
		for idx, f := range snap.files {
			keptBindings = append(keptBindings, keptSourceBinding{
				index: idx, name: f.Name, size: f.Size, sha256: f.SHA256, sourceID: f.sourceID, sourceSent: f.sourceSent,
			})
			list = append(list, envelope.RevisionFile{Name: f.Name, Size: f.Size, SHA256: f.SHA256})
		}
		revFiles = &list
	} else if envelope.Blank(text) {
		return ControlSent{}, fmt.Errorf("an edit is 1 to %d bytes of text", envelope.MaxRevisionBytes)
	}

	// Bind the exact snapshot's nextRev (never re-read nextCounter after staging,
	// which could observe a concurrent newer revision and silently overwrite it).
	body, err := json.Marshal(envelope.Revision{Rev: snap.nextRev, Text: text, Files: revFiles})
	if err != nil {
		return ControlSent{}, err
	}

	reviseGuard := func(tx *sql.Tx) error {
		if err := a.mayAuthorIn(tx, ref); err != nil {
			return err
		}
		erased, err := refErasedIn(tx, ref)
		if err != nil {
			return err
		}
		if erased {
			return ErrNoMessage
		}
		deleted, err := retractedRefChecked(tx, ref.Conv, ref.ID, ref.Fingerprint)
		if err != nil {
			return err
		}
		if deleted {
			return errors.New("that message was deleted: it cannot be edited")
		}
		nowSnap, err := a.currentRevisionStateIn(tx, ref)
		if err != nil {
			return err
		}
		if nowSnap.origID != snap.origID || nowSnap.origSent != snap.origSent ||
			nowSnap.rev != snap.rev || nowSnap.winnerID != snap.winnerID ||
			nowSnap.filesEdited != snap.filesEdited ||
			nowSnap.fileRev != snap.fileRev || nowSnap.fileWinnerID != snap.fileWinnerID {
			return ErrStaleRevision
		}
		nowNext, err := nextCounterIn(tx, ref, envelope.SubRevision, "")
		if err != nil {
			return err
		}
		if nowNext > snap.nextRev {
			return ErrStaleRevision
		}
		if carryAll && len(nowSnap.files) != len(snap.files) {
			return ErrStaleRevision
		}
		for _, kb := range keptBindings {
			if kb.index < 0 || kb.index >= len(nowSnap.files) {
				return ErrStaleRevision
			}
			nf := nowSnap.files[kb.index]
			if nf.Name != kb.name || nf.Size != kb.size || nf.SHA256 != kb.sha256 || nf.sourceID != kb.sourceID || nf.sourceSent != kb.sourceSent {
				return ErrStaleRevision
			}
		}
		return nil
	}

	if revFiles == nil {
		return a.sendControlWithOptions(ctx, ref, envelope.SubRevision, string(body), protocol.CapControl, controlSendOptions{
			beforeCommit: beforeRevisionCommit,
			extraGuard:   reviseGuard,
		})
	}
	dir := filepath.Join(a.home, "kept")
	if len(staged) > 0 {
		if err := secfile.EnsureDir(dir); err != nil {
			return ControlSent{}, err
		}
	}
	for i, f := range staged {
		src, _, err := openRegular(f.path)
		if err != nil {
			return ControlSent{}, err
		}
		tmp, digest, err := a.stageKeptFile(dir, f.path, src)
		src.Close()
		if err != nil {
			return ControlSent{}, err
		}
		defer os.Remove(tmp)
		if digest != f.digest {
			return ControlSent{}, errors.New("an edited file changed while preparing to send; review and try again")
		}
		staged[i].path = tmp
	}
	return a.sendControlWithOptions(ctx, ref, envelope.SubRevision, string(body), protocol.CapControlV2, controlSendOptions{
		files:            outgoing,
		revisionKept:     staged,
		revisionFilesCap: true,
		beforeCommit:     beforeRevisionCommit,
		extraGuard:       reviseGuard,
	})
}

// storeControlOutbox publishes staged revision files after all authority
// checks and outbox writes pass, but before making the revision visible.
func (a *Agent) storeControlOutbox(copies []outCopy, local envelope.Inner, guard func(*sql.Tx, string) error, staged []stagedRevisionFile) error {
	if len(staged) == 0 {
		return a.store.addConvOutbox(copies, local, guard, "")
	}

	// Kept-file GC must see the committed references before it can run.
	// Spooling and the beforeCommit hook have already finished.
	release, err := a.scheduledFilesLock()
	if err != nil {
		return err
	}
	defer release()
	tx, err := a.store.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if err := addConvOutboxTx(tx, copies, local, guard, "", nil); err != nil {
		return err
	}
	for _, f := range staged {
		dest := a.keptPath(f.digest)
		info, err := os.Stat(dest)
		if err == nil && info.Mode().IsRegular() {
			continue
		}
		if !errors.Is(err, os.ErrNotExist) {
			if err == nil {
				err = fmt.Errorf("kept attachment path is not a regular file: %s", dest)
			}
			return err
		}
		if err := os.Rename(f.path, dest); err != nil {
			return err
		}
	}
	// Ordinary sends can reuse a published digest immediately. Leave any
	// published copies in place if the directory sync or SQL commit fails.
	if err := syncDir(filepath.Dir(a.keptPath(staged[0].digest))); err != nil {
		return err
	}
	err = tx.Commit()
	release() // store change callbacks run outside the kept-file lock
	return a.store.done(err)
}

// storeRevisionFilesCap persists the ctl4 requirement for file-aware
// revisions and private edit-reader evidence, including archive children.
func storeRevisionFilesCap(tx *sql.Tx, c outCopy) error {
	needs := c.revisionFilesCap || c.in.EditReaders != nil || revisionCopyNeedsV2(c.in.Sub, c.in.Body)
	if !needs {
		return nil
	}
	_, err := tx.Exec(`UPDATE outbox SET revision_files_cap = 1 WHERE id = ?`, c.env.ID)
	return err
}

func revisionCopyNeedsV2(sub, body string) bool {
	if sub == envelope.SubRevision {
		return envelope.RevisionHasFiles(body)
	}
	if sub == envelope.SubHistory && body != "" {
		var item HistoryItem
		if json.Unmarshal([]byte(body), &item) == nil && item.Sub == envelope.SubRevision {
			return envelope.RevisionHasFiles(item.Body)
		}
	}
	return false
}

// revisionCandidate holds one authorized SubRevision row for attachment
// resolution, ordered newest first by (rev, id).
type revisionCandidate struct {
	id, rowID string
	isOut     bool
	rev       int64
	files     *[]envelope.RevisionFile
}

// collectRevisions returns, per target ControlRef, the authorized SubRevision
// rows sorted newest first (highest rev, then highest logical/envelope id).
func collectRevisions(rows []controlRow, auth authority) map[ControlRef][]revisionCandidate {
	out := map[ControlRef][]revisionCandidate{}
	for _, c := range rows {
		if c.sub != envelope.SubRevision {
			continue
		}
		ref := ControlRef{ID: c.refID, Fingerprint: c.refFP}
		_, _, _, _, mayAuthor := auth(c, ref)
		if !mayAuthor {
			continue
		}
		r, err := envelope.ParseRevision(c.body)
		if err != nil {
			continue
		}
		out[ref] = append(out[ref], revisionCandidate{id: c.id, rowID: c.rowID, isOut: c.isOut, rev: r.Rev, files: r.Files})
	}
	for ref := range out {
		slices.SortFunc(out[ref], func(a, b revisionCandidate) int {
			if a.rev != b.rev {
				if a.rev > b.rev {
					return -1
				}
				return 1
			}
			return strings.Compare(b.id, a.id)
		})
	}
	return out
}

// newestFileRevision returns the newest authorized revision with an explicit
// Files list (including empty []), independently of any newer legacy text-only
// revision. revs must be sorted newest-first by (rev, id).
func newestFileRevision(revs []revisionCandidate) *revisionCandidate {
	for i := range revs {
		if revs[i].files != nil {
			return &revs[i]
		}
	}
	return nil
}

// possibleFileRevision reports whether a non-assistant revision row could have
// modified or removed attachments (explicit Files list or unparseable body).
func possibleFileRevision(c controlRow) bool {
	if c.sub != envelope.SubRevision {
		return false
	}
	if _, asst := assistantWho(c); asst {
		return false
	}
	r, err := envelope.ParseRevision(c.body)
	return err != nil || r.Files != nil
}

func markHistoryAvailabilityIn(q dbq, msgID string, files []FileInfo) error {
	for i, f := range files {
		if !strings.HasPrefix(f.BlobID, historyBlob) {
			continue
		}
		files[i].Availability = "requestable"
		var state string
		err := q.QueryRow(`SELECT state FROM file_requests WHERE message_id = ? AND sha256 = ?`, msgID, f.SHA256).Scan(&state)
		if err == nil {
			files[i].Availability = state
		} else if !errors.Is(err, sql.ErrNoRows) {
			return err
		}
	}
	return nil
}

func attachmentsIn(q dbq, messageID string) ([]FileInfo, error) {
	rows, err := q.Query(`SELECT blob_id, name, size, sha256, ct_size, ct_sha256, coalesce(saved_path, '')
		FROM attachments WHERE message_id = ? ORDER BY rowid`, messageID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []FileInfo
	for rows.Next() {
		var f FileInfo
		if err := rows.Scan(&f.BlobID, &f.Name, &f.Size, &f.SHA256, &f.ctSize, &f.ctSHA256, &f.SavedPath); err != nil {
			return nil, err
		}
		out = append(out, f)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	rows.Close()
	if err := markHistoryAvailabilityIn(q, messageID, out); err != nil {
		return nil, err
	}
	return out, nil
}

func sentAttachmentsIn(q dbq, messageID string) ([]FileInfo, error) {
	rows, err := q.Query(`SELECT blob_id, name, size, sha256 FROM sent_attachments WHERE message_id = ? ORDER BY rowid`, messageID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []FileInfo
	for rows.Next() {
		var f FileInfo
		if err := rows.Scan(&f.BlobID, &f.Name, &f.Size, &f.SHA256); err != nil {
			return nil, err
		}
		out = append(out, f)
	}
	return out, rows.Err()
}

// loadRevisionFiles fetches attachment manifests only for the exact needed
// revision source rows (via indexed pageFiles lookups, never a whole-room
// convFiles scan).
func (a *Agent) loadRevisionFiles(inIDs, outIDs []string) (map[string][]FileInfo, error) {
	if len(inIDs) == 0 && len(outIDs) == 0 {
		return nil, nil
	}
	inFiles, outFiles, err := a.store.pageFiles(inIDs, outIDs)
	if err != nil {
		return nil, err
	}
	cache := make(map[string][]FileInfo, len(inFiles)+len(outFiles))
	for id, files := range inFiles {
		if err := markHistoryAvailabilityIn(a.store.db, id, files); err != nil {
			return nil, err
		}
		cache["in/"+id] = files
	}
	for id, files := range outFiles {
		cache["out/"+id] = files
	}
	return cache, nil
}

// resolveEditedFiles resolves the newest explicit file revision's ordered file
// list from the candidate attachment rows of all authorized revisions (newest
// first) and original files.
func (a *Agent) resolveEditedFiles(revs []revisionCandidate, orig []FileInfo, origID string, origSent bool, fileCache map[string][]FileInfo) ([]FileInfo, error) {
	return a.resolveEditedFilesIn(a.store.db, revs, orig, origID, origSent, fileCache)
}

func (a *Agent) markOpenableIn(q dbq, files []FileInfo, sent bool) error {
	for i := range files {
		switch {
		case sent:
			files[i].Openable = a.keptHere(files[i].SHA256)
		default:
			files[i].Openable = !strings.HasPrefix(files[i].BlobID, historyBlob)
			if files[i].Openable {
				if err := a.markFetchIn(q, &files[i]); err != nil {
					return err
				}
			}
		}
	}
	return nil
}

func (a *Agent) markFetchIn(q dbq, f *FileInfo) error {
	if _, err := os.Stat(a.downloadPath(f.BlobID)); err == nil {
		return nil
	}
	if a.fetches.active(f.BlobID) {
		f.Fetch = FetchFetching
		return nil
	}
	var gone, cleared int
	if err := q.QueryRow(`SELECT count(*) FILTER (WHERE k=?), count(*) FILTER (WHERE k=?) FROM config WHERE k IN (?,?) AND v=?`,
		fileGoneKey(f.BlobID), "cache-cleared/"+f.BlobID, fileGoneKey(f.BlobID), "cache-cleared/"+f.BlobID, f.ctSHA256).Scan(&gone, &cleared); err != nil {
		return err
	}
	switch {
	case gone > 0:
		f.Openable, f.Availability = false, "unavailable"
	case cleared > 0 || !keptAutomatically(f.Name, f.Size):
		f.Fetch = FetchWait
	}
	return nil
}

func (a *Agent) resolveEditedFilesIn(q dbq, revs []revisionCandidate, orig []FileInfo, origID string, origSent bool, fileCache map[string][]FileInfo) ([]FileInfo, error) {
	fileRev := newestFileRevision(revs)
	if fileRev == nil {
		return orig, nil
	}
	want := *fileRev.files
	if len(want) == 0 {
		return nil, nil
	}
	var pool []FileInfo
	for _, rc := range revs {
		key := "in/" + rc.rowID
		if rc.isOut {
			key = "out/" + rc.rowID
		}
		var atts []FileInfo
		var err error
		if fileCache != nil {
			atts = slices.Clone(fileCache[key])
		} else if rc.isOut {
			atts, err = sentAttachmentsIn(q, rc.rowID)
		} else {
			atts, err = attachmentsIn(q, rc.rowID)
		}
		if err != nil {
			return nil, err
		}
		for i := range atts {
			atts[i].sourceID = rc.rowID
			atts[i].sourceSent = rc.isOut
		}
		if err := a.markOpenableIn(q, atts, rc.isOut); err != nil {
			return nil, err
		}
		pool = append(pool, atts...)
	}
	for _, f := range orig {
		if f.sourceID == "" {
			f.sourceID = origID
			f.sourceSent = origSent
		}
		pool = append(pool, f)
	}
	out := make([]FileInfo, len(want))
	for i, rf := range want {
		var best *FileInfo
		for j := range pool {
			c := &pool[j]
			if c.SHA256 != rf.SHA256 || c.Size != rf.Size {
				continue
			}
			if best == nil || (!best.Openable && c.Openable) || (!best.Openable && strings.HasPrefix(best.BlobID, historyBlob) && !strings.HasPrefix(c.BlobID, historyBlob)) {
				best = c
			}
		}
		if best != nil {
			f := *best
			f.Name = rf.Name
			out[i] = f
		} else {
			out[i] = FileInfo{Name: rf.Name, Size: rf.Size, SHA256: rf.SHA256, Openable: false, Availability: "unavailable"}
		}
	}
	return out, nil
}

// applyConvRevisionFiles updates ConvMessage.Attachments for messages that have
// an authorized explicit file revision (even when followed by a newer legacy
// text-only revision), loading only exact needed revision source rows.
func (a *Agent) applyConvRevisionFiles(conv string, msgs []ConvMessage, rows []controlRow, auth authority, selfFP string) error {
	revsByRef := collectRevisions(rows, auth)
	fileRevByID := map[string]bool{}
	fileRevByRef := map[ControlRef]bool{}
	for _, c := range rows {
		if !possibleFileRevision(c) {
			continue
		}
		fileRevByID[c.refID] = true
		fileRevByRef[ControlRef{ID: c.refID, Fingerprint: c.refFP}] = true
	}

	var inIDs, outIDs []string
	seenIn, seenOut := map[string]bool{}, map[string]bool{}
	type targetWork struct {
		idx      int
		revs     []revisionCandidate
		origSent bool
	}
	var work []targetWork
	for i := range msgs {
		msg := &msgs[i]
		if msg.Sub != "" || msg.Deleted {
			continue
		}
		fp := msg.Key
		switch {
		case msg.Dir == "out" && msg.Via == "":
			fp = selfFP
		case fp == "":
			fp = msg.Claimed
		}
		if fp == "" {
			if fileRevByID[msg.LID] {
				msg.Attachments = nil
			}
			continue
		}
		ref := ControlRef{ID: msg.LID, Fingerprint: fp}
		revs := revsByRef[ref]
		fileRev := newestFileRevision(revs)
		if fileRev == nil {
			if fileRevByRef[ref] && msg.Human == nil {
				if _, _, _, _, known := auth(controlRow{sub: envelope.SubRevision, authorFP: fp}, ref); !known {
					msg.Attachments = nil
				}
			}
			continue
		}
		if len(*fileRev.files) == 0 {
			msg.Attachments = nil
			continue
		}
		work = append(work, targetWork{idx: i, revs: revs, origSent: msg.Dir == "out" && msg.Via == ""})
		for _, rc := range revs {
			if rc.isOut {
				if !seenOut[rc.rowID] {
					seenOut[rc.rowID] = true
					outIDs = append(outIDs, rc.rowID)
				}
			} else if !seenIn[rc.rowID] {
				seenIn[rc.rowID] = true
				inIDs = append(inIDs, rc.rowID)
			}
		}
	}
	if len(work) == 0 {
		return nil
	}
	fileCache, err := a.loadRevisionFiles(inIDs, outIDs)
	if err != nil {
		return err
	}
	for _, w := range work {
		msg := &msgs[w.idx]
		resolved, err := a.resolveEditedFiles(w.revs, msg.Attachments, msg.ID, w.origSent, fileCache)
		if err != nil {
			return err
		}
		msg.Attachments = resolved
	}
	return nil
}

// applyLegacyRevisionFiles updates ConversationMessage.Attachments for device
// thread messages that have an authorized explicit file revision (even when
// followed by a newer legacy text-only revision), loading only exact needed
// revision source rows.
func (a *Agent) applyLegacyRevisionFiles(msgs []ConversationMessage, rows []controlRow, auth authority, selfFP string, keys map[string]string) error {
	revsByRef := collectRevisions(rows, auth)
	fileRevByID := map[string]bool{}
	for _, c := range rows {
		if !possibleFileRevision(c) {
			continue
		}
		fileRevByID[c.refID] = true
	}

	var inIDs, outIDs []string
	seenIn, seenOut := map[string]bool{}, map[string]bool{}
	type targetWork struct {
		idx      int
		revs     []revisionCandidate
		origSent bool
	}
	var work []targetWork
	for i := range msgs {
		m := &msgs[i]
		if m.Deleted {
			continue
		}
		fp := m.FromKey
		if fp == "" {
			fp = selfFP
		}
		if m.storedIn {
			if fp = keys[m.ID]; fp == "" {
				if fileRevByID[m.ID] {
					m.Attachments = nil
				}
				continue
			}
		}
		revs := revsByRef[ControlRef{ID: m.ID, Fingerprint: fp}]
		fileRev := newestFileRevision(revs)
		if fileRev == nil {
			continue
		}
		if len(*fileRev.files) == 0 {
			m.Attachments = nil
			continue
		}
		work = append(work, targetWork{idx: i, revs: revs, origSent: !m.storedIn})
		for _, rc := range revs {
			if rc.isOut {
				if !seenOut[rc.rowID] {
					seenOut[rc.rowID] = true
					outIDs = append(outIDs, rc.rowID)
				}
			} else if !seenIn[rc.rowID] {
				seenIn[rc.rowID] = true
				inIDs = append(inIDs, rc.rowID)
			}
		}
	}
	if len(work) == 0 {
		return nil
	}
	fileCache, err := a.loadRevisionFiles(inIDs, outIDs)
	if err != nil {
		return err
	}
	for _, w := range work {
		m := &msgs[w.idx]
		resolved, err := a.resolveEditedFiles(w.revs, m.Attachments, m.ID, w.origSent, fileCache)
		if err != nil {
			return err
		}
		m.Attachments = resolved
	}
	return nil
}

// currentRevisionState returns the target's current revision number, its
// current effective attachment list, and whether a prior revision already set
// an explicit Files list.
func (a *Agent) currentRevisionState(ref ControlRef) (rev int64, files []FileInfo, filesEdited bool, err error) {
	snap, err := a.currentRevisionStateIn(a.store.db, ref)
	if err != nil {
		return 0, nil, false, err
	}
	return snap.rev, snap.files, snap.filesEdited, nil
}

// currentRevisionStateIn resolves the exact current revision state of ref from q,
// binding origID, origSent, winning text revision (rev, winnerID), winning
// explicit file revision (fileRev, fileWinnerID), filesEdited flag, and
// resolved attachment list with source provenance.
func (a *Agent) currentRevisionStateIn(q dbq, ref ControlRef) (revisionSnapshot, error) {
	if ref.Fingerprint == "" {
		return revisionSnapshot{}, errUnverifiableRevisionIdentity
	}
	if erased, err := refErasedIn(q, ref); err != nil {
		return revisionSnapshot{}, err
	} else if erased {
		return revisionSnapshot{}, ErrNoMessage
	}
	self, selfFP := a.Address, a.Self().Fingerprint()
	target := ControlRef{ID: ref.ID, Fingerprint: ref.Fingerprint}
	var origID string
	var origSent bool
	var rows []controlRow
	var auth authority
	var err error
	if ref.Conv == "" {
		peer, err := a.threadPeerIn(q, ref)
		if err != nil {
			return revisionSnapshot{}, err
		}
		origID = ref.ID
		origSent = ref.Fingerprint == selfFP
		rows, err = legacyControlsIn(q, peer, self, selfFP)
		if err != nil {
			return revisionSnapshot{}, err
		}
		auth = legacyAuthority(peer, self, selfFP)
	} else {
		var origHuman string
		if ref.Fingerprint == selfFP {
			err = q.QueryRow(`SELECT id, coalesce(human, '') FROM outbox WHERE conv = ? AND lid = ? AND ref_id IS NULL ORDER BY rowid LIMIT 1`, ref.Conv, ref.ID).Scan(&origID, &origHuman)
			if err == nil {
				origSent = true
			} else if !errors.Is(err, sql.ErrNoRows) {
				return revisionSnapshot{}, err
			}
		}
		if origID == "" {
			err = q.QueryRow(`SELECT id, coalesce(human, '') FROM inbox WHERE conv = ? AND lid = ? AND coalesce(verified_by, claimed_fp, '') = ? AND ref_id IS NULL AND local = 0 LIMIT 1`, ref.Conv, ref.ID, ref.Fingerprint).Scan(&origID, &origHuman)
			if errors.Is(err, sql.ErrNoRows) {
				return revisionSnapshot{}, ErrNoMessage
			}
			if err != nil {
				return revisionSnapshot{}, err
			}
		}
		rows, err = convControlsQuery(q, ref.Conv, self, selfFP, []string{ref.ID})
		if err != nil {
			return revisionSnapshot{}, err
		}
		m, err := controlMembers(q, ref.Conv)
		if err != nil {
			return revisionSnapshot{}, err
		}
		me, _, err := selfPersonIn(q, a.Address)
		if err != nil {
			return revisionSnapshot{}, err
		}
		var person func(string) string
		auth, person = a.convAuthorityIn(q, ref.Conv, m, me)
		if person(ref.Fingerprint) == "" && origHuman == "" {
			for _, c := range rows {
				if _, asst := assistantWho(c); asst {
					continue
				}
				if c.sub == envelope.SubRevision && c.refID == target.ID && c.refFP == target.Fingerprint {
					return revisionSnapshot{}, errUnverifiableRevisionIdentity
				}
			}
		}
	}
	var orig []FileInfo
	if origSent {
		orig, err = sentAttachmentsIn(q, origID)
	} else {
		orig, err = attachmentsIn(q, origID)
	}
	if err != nil {
		return revisionSnapshot{}, err
	}
	for i := range orig {
		orig[i].sourceID = origID
		orig[i].sourceSent = origSent
	}
	if err := a.markOpenableIn(q, orig, origSent); err != nil {
		return revisionSnapshot{}, err
	}
	revs := collectRevisions(rows, auth)[target]
	if len(revs) == 0 {
		return revisionSnapshot{origID: origID, origSent: origSent, files: orig}, nil
	}
	win := revs[0]
	fileRev := newestFileRevision(revs)
	if fileRev == nil {
		return revisionSnapshot{origID: origID, origSent: origSent, rev: win.rev, winnerID: win.id, files: orig}, nil
	}
	resolved, err := a.resolveEditedFilesIn(q, revs, orig, origID, origSent, nil)
	if err != nil {
		return revisionSnapshot{}, err
	}
	return revisionSnapshot{
		origID:       origID,
		origSent:     origSent,
		rev:          win.rev,
		winnerID:     win.id,
		filesEdited:  true,
		fileRev:      fileRev.rev,
		fileWinnerID: fileRev.id,
		files:        resolved,
	}, nil
}

// effectiveAttachmentsForMessage resolves the current visible attachment list
// for a message named by (dir, msgID), respecting local erasure, retractions,
// and winning file-editing revisions. Storage errors and unverifiable sender
// identity with possible revisions fail closed rather than returning unedited
// originals.
func (a *Agent) effectiveAttachmentsForMessage(dir, msgID string) (files []FileInfo, hasFileRev bool, err error) {
	if dir != "in" && dir != "out" {
		return nil, false, fmt.Errorf("unknown direction %q (in or out)", dir)
	}
	storedOut := dir == "out"
	if dir == "out" {
		via, err := a.sentElsewhere(msgID)
		if err != nil {
			return nil, false, err
		}
		if via {
			storedOut = false
		}
	}
	var conv, lid, fp string
	selfFP := a.Self().Fingerprint()
	if storedOut {
		err = a.store.db.QueryRow(`SELECT coalesce(conv, ''), coalesce(lid, id) FROM outbox WHERE id = ? AND ref_id IS NULL`, msgID).Scan(&conv, &lid)
		fp = selfFP
	} else {
		err = a.store.db.QueryRow(`SELECT coalesce(conv, ''), coalesce(lid, id), coalesce(verified_by, claimed_fp, '') FROM inbox WHERE id = ? AND ref_id IS NULL AND local = 0`, msgID).Scan(&conv, &lid, &fp)
	}
	if errors.Is(err, sql.ErrNoRows) {
		return nil, false, nil // let caller return its existing not-found error
	}
	if err != nil {
		return nil, false, err
	}
	if fp == "" {
		var revCount int
		if conv == "" {
			err = a.store.db.QueryRow(`SELECT (SELECT count(*) FROM inbox WHERE conv IS NULL AND sub='revision' AND ref_id=?) + (SELECT count(*) FROM outbox WHERE conv IS NULL AND sub='revision' AND ref_id=?)`, lid, lid).Scan(&revCount)
		} else {
			err = a.store.db.QueryRow(`SELECT (SELECT count(*) FROM inbox WHERE conv=? AND sub='revision' AND ref_id=?) + (SELECT count(*) FROM outbox WHERE conv=? AND sub='revision' AND ref_id=?)`, conv, lid, conv, lid).Scan(&revCount)
		}
		if err != nil {
			return nil, false, err
		}
		if revCount > 0 {
			return nil, false, errUnverifiableRevisionIdentity
		}
		return nil, false, nil
	}
	ref := ControlRef{Conv: conv, ID: lid, Fingerprint: fp}
	if erased, err := refErasedIn(a.store.db, ref); err != nil {
		return nil, false, err
	} else if erased {
		return nil, false, ErrNoMessage
	}
	if deleted, err := retractedRefChecked(a.store.db, ref.Conv, ref.ID, ref.Fingerprint); err != nil {
		return nil, false, err
	} else if deleted {
		return nil, true, errRetractedFiles
	}
	// Fast check: any revision rows at all for this ref?
	var revCount int
	if conv == "" {
		err = a.store.db.QueryRow(`SELECT (SELECT count(*) FROM inbox WHERE conv IS NULL AND sub='revision' AND ref_id=? AND ref_fp=?) + (SELECT count(*) FROM outbox WHERE conv IS NULL AND sub='revision' AND ref_id=? AND ref_fp=?)`, lid, fp, lid, fp).Scan(&revCount)
	} else {
		err = a.store.db.QueryRow(`SELECT (SELECT count(*) FROM inbox WHERE conv=? AND sub='revision' AND ref_id=? AND ref_fp=?) + (SELECT count(*) FROM outbox WHERE conv=? AND sub='revision' AND ref_id=? AND ref_fp=?)`, conv, lid, fp, conv, lid, fp).Scan(&revCount)
	}
	if err != nil {
		return nil, false, err
	}
	if revCount == 0 {
		return nil, false, nil
	}
	_, resolved, filesEdited, err := a.currentRevisionState(ref)
	if err != nil {
		return nil, false, err
	}
	return resolved, filesEdited, nil
}

// openOriginalFileFrom opens the exact original admitted attachment index of
// msgID without resolving later SubRevision edits (for already-admitted work).
func (a *Agent) openOriginalFileFrom(ctx context.Context, dir, msgID string, index int) (io.ReadCloser, FileInfo, error) {
	switch dir {
	case "in":
		return a.OpenAttachment(ctx, msgID, index)
	case "out":
		if via, err := a.sentElsewhere(msgID); err != nil {
			return nil, FileInfo{}, err
		} else if via {
			return a.OpenAttachment(ctx, msgID, index)
		}
		return a.OpenSentAttachment(ctx, msgID, index)
	default:
		return nil, FileInfo{}, fmt.Errorf("unknown direction %q (in or out)", dir)
	}
}

// openFileInfo opens a resolved FileInfo directly from its authoritative row
// (kept copy if sourceSent, else downloaded/fetched ciphertext).
func (a *Agent) openFileInfo(ctx context.Context, f FileInfo) (io.ReadCloser, FileInfo, error) {
	if f.sourceSent {
		dir := filepath.Join(a.home, "opened")
		if err := secfile.EnsureDir(dir); err != nil {
			return nil, f, err
		}
		tmp, err := a.openKept(dir, f.SHA256, f.Size)
		if err != nil {
			return nil, f, err
		}
		r, err := os.Open(tmp)
		if err != nil {
			os.Remove(tmp)
			return nil, f, err
		}
		return &removeOnClose{File: r}, f, nil
	}
	if f.BlobID == "" || strings.HasPrefix(f.BlobID, historyBlob) {
		if strings.HasPrefix(f.BlobID, historyBlob) {
			from := "the device that shared that history"
			var via string
			if f.sourceID != "" && a.store.db.QueryRow(`SELECT coalesce(via, '') FROM inbox WHERE id = ?`, f.sourceID).Scan(&via) == nil && via != "" {
				from = via
			}
			return nil, f, fmt.Errorf("this file came with the conversation's history: request it from %s first", from)
		}
		return nil, f, errors.New("this file is not available on this device yet")
	}
	if err := a.fetchCiphertext(ctx, f); err != nil {
		return nil, f, err
	}
	dir := filepath.Join(a.home, "opened")
	if err := secfile.EnsureDir(dir); err != nil {
		return nil, f, err
	}
	tmp, err := a.decryptTo(dir, f)
	if err != nil {
		return nil, f, err
	}
	r, err := os.Open(tmp)
	if err != nil {
		os.Remove(tmp)
		return nil, f, err
	}
	return &removeOnClose{File: r}, f, nil
}

// dropRevisionCache removes cached ciphertext of all SubRevision rows targeting ref.
func (a *Agent) dropRevisionCache(ref ControlRef) {
	convWhere, convArgs := `i.conv IS NULL`, []any{}
	if ref.Conv != "" {
		convWhere, convArgs = `i.conv = ?`, []any{ref.Conv}
	}
	args := append(convArgs, ref.ID, ref.Fingerprint, envelope.SubRevision)
	rows, err := a.store.db.Query(`SELECT a.blob_id FROM attachments a JOIN inbox i ON i.id = a.message_id WHERE i.local = 0 AND `+convWhere+` AND i.ref_id = ? AND i.ref_fp = ? AND i.sub = ?`, args...)
	if err != nil {
		return
	}
	defer rows.Close()
	for rows.Next() {
		var blob string
		if rows.Scan(&blob) == nil && !strings.HasPrefix(blob, historyBlob) {
			os.Remove(a.downloadPath(blob))
			os.Remove(a.downloadPath(blob) + ".part")
		}
	}
}

// dropRevisionKept removes kept copies of files attached by SubRevision rows
// targeting ref, unless still referenced by another non-retracted message/revision
// or scheduled send. Caller (dropKept) holds scheduledFilesLock.
func (a *Agent) dropRevisionKept(ref ControlRef) {
	convWhere, convArgs := `o.conv IS NULL`, []any{}
	if ref.Conv != "" {
		convWhere, convArgs = `o.conv = ?`, []any{ref.Conv}
	}
	args := append(convArgs, ref.ID, ref.Fingerprint, envelope.SubRevision)
	rows, err := a.store.db.Query(`SELECT s.sha256 FROM sent_attachments s JOIN outbox o ON o.id = s.message_id WHERE `+convWhere+` AND o.ref_id = ? AND o.ref_fp = ? AND o.sub = ?`, args...)
	if err != nil {
		return
	}
	var shas []string
	for rows.Next() {
		var sha string
		if rows.Scan(&sha) == nil {
			shas = append(shas, sha)
		}
	}
	rows.Close()
	for _, sha := range shas {
		var n int
		err := a.store.db.QueryRow(`SELECT count(*) FROM sent_attachments s JOIN outbox o ON o.id = s.message_id
			WHERE s.sha256 = ? AND NOT (`+convWhere+` AND o.ref_id = ? AND o.ref_fp = ? AND o.sub = ?) AND NOT `+retractedOut+`
			AND NOT (o.sub = 'revision' AND (
				EXISTS (SELECT 1 FROM outbox c WHERE c.sub = 'retraction' AND c.conv IS o.conv AND c.ref_id = o.ref_id AND c.ref_fp = o.ref_fp)
				OR EXISTS (SELECT 1 FROM inbox c WHERE c.sub = 'retraction' AND c.conv IS o.conv AND c.ref_id = o.ref_id AND c.ref_fp = o.ref_fp)
			))`,
			append([]any{sha}, args...)...).Scan(&n)
		var scheduled bool
		if err == nil {
			err = a.store.db.QueryRow(`SELECT `+scheduledKeptReference+` FROM (SELECT ? AS sha256) s`, sha).Scan(&scheduled)
		}
		if err == nil && n == 0 && !scheduled {
			os.Remove(a.keptPath(sha))
		}
	}
}

// EditQueuedSendFiles edits the text and optionally the attachments of an
// ordinary queued send not yet committed to the outbox (MEL-913).
func (a *Agent) EditQueuedSendFiles(conv, id, text string, files *[]ReviseFileSpec) (ScheduledSend, bool, error) {
	if files == nil {
		return a.EditQueuedSend(conv, id, text)
	}
	if len(text) > envelope.MaxRevisionBytes || len(text) > protocol.MaxBody {
		return ScheduledSend{}, false, fmt.Errorf("an edit is at most %d bytes of text", min(envelope.MaxRevisionBytes, protocol.MaxBody))
	}
	if len(*files) > envelope.MaxAttachments {
		return ScheduledSend{}, false, fmt.Errorf("at most %d files per message", envelope.MaxAttachments)
	}
	if len(*files) == 0 && envelope.Blank(text) {
		return ScheduledSend{}, false, errors.New("a message needs text or at least one file")
	}
	if !protocol.ValidID(id) {
		return ScheduledSend{}, false, ErrNoMessage
	}
	convs, err := a.queuedFamily(conv)
	if err != nil {
		return ScheduledSend{}, false, err
	}
	cur, ok, err := a.ScheduledSend(id)
	if err != nil {
		return ScheduledSend{}, false, err
	}
	activeState := cur.State == ScheduledPending || cur.State == ScheduledDispatching || cur.State == ScheduledNeedsReview
	if !ok || !cur.Immediate || cur.Ask != nil || !activeState || !slices.ContainsFunc(convs, func(v any) bool { return v.(string) == cur.Conv }) {
		return a.queuedNotApplied(convs, id)
	}
	var newList []ScheduledFile
	var newOutgoing []OutgoingFile
	var newPositions []int
	for _, spec := range *files {
		switch {
		case spec.Keep != nil && spec.New != nil, spec.Keep == nil && spec.New == nil:
			return ScheduledSend{}, false, errors.New("each edited file slot names either an existing file or a new file")
		case spec.Keep != nil:
			idx := *spec.Keep
			if idx < 0 || idx >= len(cur.Files) {
				return ScheduledSend{}, false, errors.New("an edited file no longer matches the queued message; review and try again")
			}
			newList = append(newList, cur.Files[idx])
		default:
			newPositions = append(newPositions, len(newList))
			newList = append(newList, ScheduledFile{})
			newOutgoing = append(newOutgoing, *spec.New)
		}
	}
	// Hold scheduledFilesLock across keeping new files through the guarded
	// UPDATE so kept-file GC (scheduledKeptReference) cannot remove a new file
	// before scheduled_sends references it.
	if len(newOutgoing) > 0 {
		release, err := a.scheduledFilesLock()
		if err != nil {
			return ScheduledSend{}, false, err
		}
		defer release()
		kept, err := a.keepScheduledFiles(newOutgoing)
		if err != nil {
			return ScheduledSend{}, false, err
		}
		for i, pos := range newPositions {
			newList[pos] = kept[i]
		}
	}
	filesJSON, err := json.Marshal(newList)
	if err != nil {
		return ScheduledSend{}, false, err
	}
	beforeQueuedEditCommit()
	// A worker claiming a pending row changes only its state and counter.
	// Any intervening edit, hold or explicit retry needs its own increment.
	// Incrementing again here still invalidates the worker's claimed snapshot.
	args := append([]any{text, string(filesJSON), time.Now().UnixNano(), id, cur.Rev, cur.State == ScheduledPending, cur.Rev + 1}, convs...)
	result, err := a.store.db.Exec(`UPDATE scheduled_sends SET body=?,files=?,rev=rev+1,updated_at=?
		WHERE id=? AND (rev=? OR (? AND rev=? AND state='dispatching'))
		AND immediate=1 AND json_extract(audience,'$.ask') IS NULL AND `+queuedActive+`
		AND conv IN (?`+strings.Repeat(",?", len(convs)-1)+`)
		AND NOT EXISTS(SELECT 1 FROM outbox WHERE lid=scheduled_sends.id)`, args...)
	if err != nil {
		return ScheduledSend{}, false, err
	}
	if n, _ := result.RowsAffected(); n == 1 {
		a.store.changed()
		s, _, e := a.ScheduledSend(id)
		if e != nil {
			return s, true, e
		}
		if s.State == ScheduledPending || s.State == ScheduledDispatching {
			a.startQueuedWorker(s.Conv)
		}
		return s, true, nil
	}
	// Distinguish committed-meanwhile (caller falls back to ReviseWithFiles) from
	// a concurrent queued edit race (row is still active with a newer rev) vs
	// cancelled/missing (ErrNoMessage).
	stored, err := a.queuedCommitted(convs, id)
	if err != nil {
		return ScheduledSend{}, false, err
	}
	if stored {
		return ScheduledSend{}, false, nil
	}
	var stillActive bool
	checkArgs := append([]any{id}, convs...)
	if err := a.store.db.QueryRow(`SELECT EXISTS(SELECT 1 FROM scheduled_sends WHERE id=? AND immediate=1 AND json_extract(audience,'$.ask') IS NULL AND `+queuedActive+` AND conv IN (?`+strings.Repeat(",?", len(convs)-1)+`))`, checkArgs...).Scan(&stillActive); err != nil {
		return ScheduledSend{}, false, err
	}
	if stillActive {
		return ScheduledSend{}, false, ErrStaleRevision
	}
	return ScheduledSend{}, false, ErrNoMessage
}

// requestEditTextChanged reports whether the newest revision of parent actually
// changes the text relative to the prior non-blank revision (or original body).
// A file-only edit keeps the exact same text and must never rerun/steer an
// accepted or running agent request (MEL-913).
func requestEditTextChanged(q dbq, parent, newestID, newestText string) (bool, error) {
	var origBody string
	err := q.QueryRow(`SELECT body FROM inbox WHERE id = ?`, parent).Scan(&origBody)
	if err != nil {
		return false, err
	}
	const revisionsCTE = `
		WITH original AS (
			SELECT i.id,i.conv,coalesce(i.lid,i.id) AS logical,i.sender,i.verified_by,i.local
			FROM inbox i WHERE i.id=? AND i.replica=0 AND i.ref_id IS NULL
		), revisions AS (
			SELECT coalesce(e.lid,e.id) AS id, e.body FROM original p JOIN inbox e
			ON e.conv IS p.conv AND e.ref_id=p.logical AND e.ref_fp=p.verified_by
			WHERE e.sub='revision' AND e.sender=p.sender AND e.verified_by=p.verified_by AND coalesce(e.via,'')=''
			UNION ALL
			SELECT coalesce(e.lid,e.id), e.body FROM original p JOIN outbox e
			ON e.conv IS p.conv AND e.ref_id=p.logical AND e.ref_fp=p.verified_by
			WHERE p.local=1 AND e.sub='revision' AND json_extract(e.envelope,'$.from')=p.sender
		)`
	var newestRev int64
	if err := q.QueryRow(revisionsCTE+`
		SELECT json_extract(body,'$.rev') FROM revisions WHERE id = ? AND json_valid(body)
		AND json_type(body,'$.rev')='integer' AND json_extract(body,'$.rev')>0 LIMIT 1`, parent, newestID).Scan(&newestRev); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return newestText != origBody, nil
		}
		return false, err
	}
	var prevText string
	err = q.QueryRow(revisionsCTE+`
		SELECT json_extract(body,'$.text') FROM revisions WHERE id <> ? AND json_valid(body)
		AND json_type(body,'$.rev')='integer' AND json_extract(body,'$.rev')>0
		AND json_type(body,'$.text')='text' AND length(trim(json_extract(body,'$.text')))>0
		AND (json_extract(body,'$.rev') < ? OR (json_extract(body,'$.rev') = ? AND id < ?))
		ORDER BY json_extract(body,'$.rev') DESC, id DESC LIMIT 1`, parent, newestID, newestRev, newestRev, newestID).Scan(&prevText)
	if errors.Is(err, sql.ErrNoRows) {
		prevText = origBody
	} else if err != nil {
		return false, err
	}
	return newestText != prevText, nil
}
