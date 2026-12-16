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
	"github.com/misunders2d/agentnet/internal/identity"
	"github.com/misunders2d/agentnet/internal/lockfile"
	"github.com/misunders2d/agentnet/internal/protocol"
	"github.com/misunders2d/agentnet/internal/secfile"
)

// revisionFilesSchema marks outbox rows carrying file-aware revisions
// (Revision.Files != nil, MEL-913), so delivery waits for CapControlV2 (ctl4)
// even if the local body is later redacted by a retraction or archived.
const revisionFilesSchema = `
ALTER TABLE outbox ADD COLUMN revision_files_cap INTEGER NOT NULL DEFAULT 0;
`

// ReviseFileSpec describes one slot in an edited message's ordered attachment
// list (MEL-913): either Keep (an index into the message's current visible
// attachments) or New (a newly staged file to attach). Exactly one is set.
type ReviseFileSpec struct {
	Keep *int
	New  *OutgoingFile
}

// ReviseWithFiles replaces the shown text and, when files is non-nil, the
// shown attachments of a message this device's person sent (MEL-913).
// When baseRev is non-nil and does not match the message's current revision,
// the edit is refused so stale editors never overwrite a concurrent edit.
func (a *Agent) ReviseWithFiles(ctx context.Context, ref ControlRef, text string, files *[]ReviseFileSpec, baseRev *int64) (ControlSent, error) {
	if len(text) > envelope.MaxRevisionBytes {
		return ControlSent{}, fmt.Errorf("an edit is at most %d bytes of text", envelope.MaxRevisionBytes)
	}
	if err := a.mayAuthor(ref); err != nil {
		return ControlSent{}, err
	}
	if a.deleted(ref) {
		return ControlSent{}, errors.New("that message was deleted: it cannot be edited")
	}
	curRev, curFiles, curFilesEdited, err := a.currentRevisionState(ref)
	if err != nil {
		return ControlSent{}, err
	}
	if baseRev != nil && *baseRev != curRev {
		return ControlSent{}, errors.New("this message was edited elsewhere: review the latest version and edit again")
	}

	var revFiles *[]envelope.RevisionFile
	var outgoing []OutgoingFile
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
				if idx < 0 || idx >= len(curFiles) {
					return ControlSent{}, errors.New("an edited file no longer matches the current message; review and try again")
				}
				f := curFiles[idx]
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
				if err := a.keepSentDigest(f.Path, sum); err != nil {
					return ControlSent{}, err
				}
				list = append(list, envelope.RevisionFile{Name: name, Size: gotSize, SHA256: sum})
				dedupKey := fmt.Sprintf("%s:%d", sum, gotSize)
				if !seenNew[dedupKey] {
					seenNew[dedupKey] = true
					outgoing = append(outgoing, OutgoingFile{Name: name, Path: f.Path})
				}
			}
		}
		revFiles = &list
	} else if curFilesEdited {
		// Preserve prior attachment edits when a text-only edit follows one.
		if len(curFiles) == 0 && envelope.Blank(text) {
			return ControlSent{}, fmt.Errorf("an edit is 1 to %d bytes of text", envelope.MaxRevisionBytes)
		}
		list := make([]envelope.RevisionFile, 0, len(curFiles))
		for _, f := range curFiles {
			list = append(list, envelope.RevisionFile{Name: f.Name, Size: f.Size, SHA256: f.SHA256})
		}
		revFiles = &list
	} else if envelope.Blank(text) {
		return ControlSent{}, fmt.Errorf("an edit is 1 to %d bytes of text", envelope.MaxRevisionBytes)
	}

	rev, err := a.store.nextCounter(ref, envelope.SubRevision, "")
	if err != nil {
		return ControlSent{}, err
	}
	body, err := json.Marshal(envelope.Revision{Rev: rev, Text: text, Files: revFiles})
	if err != nil {
		return ControlSent{}, err
	}
	if revFiles == nil {
		return a.sendControl(ctx, ref, envelope.SubRevision, string(body))
	}
	return a.sendControlWithFiles(ctx, ref, envelope.SubRevision, string(body), outgoing)
}

// sendControlWithFiles sends a file-aware SubRevision (MEL-913), encrypting
// any new files per recipient device and gating delivery on CapControlV2.
func (a *Agent) sendControlWithFiles(ctx context.Context, ref ControlRef, sub, body string, files []OutgoingFile) (ControlSent, error) {
	var captured *envelope.HumanTurn
	var e error
	captured, _, e = a.capturedHumanEdit(a.store.db, ref)
	if e != nil {
		return ControlSent{}, e
	}
	controlKey := func(ctx context.Context, address string) (identity.Public, error) {
		key, pending, found, err := a.store.peer(address)
		if err != nil {
			return identity.Public{}, err
		}
		if !found {
			key, err = a.sendKey(ctx, address)
			if err != nil {
				return identity.Public{}, err
			}
		}
		if pending != nil {
			return identity.Public{}, &KeyChangedError{address, key.Fingerprint(), pending.Fingerprint()}
		}
		return key, currentDeliveryRecipient(a.store.db, address, key.Fingerprint())
	}
	eref := &envelope.Ref{ID: ref.ID, Fingerprint: ref.Fingerprint}
	if ref.Conv == "" {
		peer, err := a.threadPeer(ref)
		if err != nil {
			return ControlSent{}, err
		}
		key, err := controlKey(ctx, peer)
		if err != nil {
			return ControlSent{}, err
		}
		recipient, err := key.Recipient()
		if err != nil {
			return ControlSent{}, err
		}
		copyItem := outCopy{
			in: envelope.Inner{V: envelope.Version3, ID: protocol.NewID(), From: a.Address, To: peer, TS: time.Now().Unix(),
				Kind: envelope.KindMessage, Sub: sub, Body: body, Ref: eref},
			state:            stateQueued,
			required:         protocol.CapControlV2,
			recipientFP:      key.Fingerprint(),
			revisionFilesCap: true,
		}
		copies := []outCopy{copyItem}
		seals := []sealing{{recipient: recipient}}
		if err := a.spoolControlCopies(copies, seals, files, func() error {
			return a.store.addConvOutbox(copies, envelope.Inner{}, nil, "")
		}); err != nil {
			return ControlSent{}, err
		}
		defer notifyDaemon(a.home)
		a.convWork.due(convHistory)
		a.kickNow()
		if queuedSend(ctx) {
			queued := a.queuedConv(ctx, copies, copies[0].env.ID, copies[0].env.ID)
			return ControlSent{ID: queued.ID, State: queued.State, Detail: queued.Detail}, nil
		}
		res, err := a.deliver(ctx, copies[0].env, nil)
		return ControlSent{ID: copies[0].env.ID, State: res.State, Detail: res.Detail}, err
	}

	root, _, found, err := a.store.conversation(ref.Conv)
	if err != nil {
		return ControlSent{}, err
	}
	if !found {
		return ControlSent{}, fmt.Errorf("no conversation %s here", ref.Conv)
	}
	var devices []identity.Public
	own := map[string]bool{}
	var fan []envelope.Fan
	var group *GroupContext
	peerRequired := true
	if root.Kind == protocol.ConvKindGroup {
		packet, e := groupTurnPacketIn(a.store.db, ref.Conv)
		if e != nil {
			return ControlSent{}, e
		}
		members, e := controlMembers(a.store.db, ref.Conv)
		if e != nil {
			return ControlSent{}, e
		}
		if captured == nil && !members.device(a.Address, a.Self().Fingerprint()) {
			return ControlSent{}, errors.New("group: control sender is not a current member")
		}
		me, _, e := a.store.selfPerson(a.Address)
		if e != nil {
			return ControlSent{}, e
		}
		fan = []envelope.Fan{{Person: me.roster.Person, Roster: me.roster.Hash()}}
		peerRequired = len(members.persons) > 1
		for _, person := range members.persons {
			for _, d := range person.roster.Devices {
				if d.Address != a.Address {
					devices = append(devices, d)
					own[d.Address] = person.roster.Person == me.roster.Person
				}
			}
		}
		if captured != nil {
			hosts, e := a.humanHostDevices(captured)
			if e != nil {
				return ControlSent{}, e
			}
			seen := map[string]bool{}
			for _, d := range devices {
				seen[d.Address] = true
			}
			for _, d := range hosts {
				if !seen[d.Address] {
					devices = append(devices, d)
					seen[d.Address] = true
				}
			}
			peerRequired = len(devices) > 0
		}
		group = &packet
	} else {
		me, ok, err := a.store.selfPerson(a.Address)
		if err != nil {
			return ControlSent{}, err
		}
		if r, member := root.Member(me.info.Person); !ok || !member || !a.store.inChain(me.info.Person, r) {
			return ControlSent{}, errors.New("this installation does not speak for a member of that conversation")
		}
		var peerID string
		for _, mem := range root.Members {
			if mem.Person != me.info.Person {
				peerID = mem.Person
			}
		}
		peer, ok, err := a.store.personByID(peerID)
		if err != nil {
			return ControlSent{}, err
		}
		if !ok || peer.info.State == personConflict {
			return ControlSent{}, errPersonConflict
		}
		devices = append(devices, peer.roster.Devices...)
		for _, d := range me.roster.Devices {
			if d.Address != a.Address {
				devices = append(devices, d)
				own[d.Address] = true
			}
		}
		fan = []envelope.Fan{{Person: me.info.Person, Roster: me.info.Roster}, {Person: peer.info.Person, Roster: peer.info.Roster}}
	}

	lid := protocol.NewID()
	var copies []outCopy
	var seals []sealing
	sent := ControlSent{State: protocol.StateDelivered}
	peerCan := false
	for _, dev := range devices {
		key, err := controlKey(ctx, dev.Address)
		if err == nil && key.Fingerprint() != dev.Fingerprint() {
			err = fmt.Errorf("%s's key is not the one its person's roster names", dev.Address)
		}
		if err != nil {
			sent.Skipped = append(sent.Skipped, dev.Address+": "+err.Error())
			continue
		}
		recipient, err := key.Recipient()
		if err != nil {
			return ControlSent{}, err
		}
		in := envelope.Inner{V: envelope.Version3, ID: protocol.NewID(), From: a.Address, To: dev.Address, TS: time.Now().Unix(),
			Kind: envelope.KindMessage, Sub: sub, Body: body, Ref: eref, Conv: ref.Conv, LID: lid, Replica: own[dev.Address], Fan: fan, Human: captured}
		if group != nil {
			members, e := controlMembers(a.store.db, ref.Conv)
			if e != nil {
				return ControlSent{}, e
			}
			in.Fan = append([]envelope.Fan{}, fan...)
			for _, p := range members.persons {
				if p.has(dev.Address, key.Fingerprint()) && !own[dev.Address] {
					in.Fan = append(in.Fan, envelope.Fan{Person: p.roster.Person, Roster: p.roster.Hash()})
				}
			}
		}
		cp := outCopy{in: in, state: stateQueued, required: protocol.CapControlV2, recipientFP: key.Fingerprint(), revisionFilesCap: true}
		if captured != nil {
			cp.required = protocol.CapHumanParticipation
		} else if group != nil {
			fence, e := groupControlEpochFence(a.store.db, *group, a.Address, a.Self().Fingerprint(), dev.Address, key.Fingerprint())
			if e != nil {
				return ControlSent{}, e
			}
			cp.required = protocol.CapGroup
			cp.groupAdmission = fence
		}
		copies = append(copies, cp)
		seals = append(seals, sealing{recipient: recipient})
		if !own[dev.Address] {
			peerCan = true
		}
	}
	if !peerCan && peerRequired {
		return sent, fmt.Errorf("%w: %s", ErrNoControls, strings.Join(sent.Skipped, "; "))
	}
	local := envelope.Inner{V: envelope.Version3, ID: protocol.NewID(), From: a.Address, To: a.Address, TS: time.Now().Unix(),
		Kind: envelope.KindMessage, Sub: sub, Body: body, Ref: eref, Conv: ref.Conv, LID: lid, Fan: fan, Human: captured}
	if len(copies) == 0 {
		recipient, e := a.Self().Recipient()
		if e != nil {
			return ControlSent{}, e
		}
		local.Replica = true
		fence, e := groupControlEpochFence(a.store.db, *group, a.Address, a.Self().Fingerprint(), a.Address, a.Self().Fingerprint())
		if e != nil {
			return ControlSent{}, e
		}
		copies = append(copies, outCopy{in: local, state: protocol.StateDelivered, required: protocol.CapGroup,
			recipientFP: a.Self().Fingerprint(), groupAdmission: fence, revisionFilesCap: true})
		seals = append(seals, sealing{recipient: recipient})
	}
	var guard func(*sql.Tx, string) error
	if captured != nil {
		guard = func(tx *sql.Tx, _ string) error {
			current, _, e := a.capturedHumanEdit(tx, ref)
			if e != nil {
				return e
			}
			if humanJSON(current) != humanJSON(captured) {
				return errors.New("captured edit audience changed during send")
			}
			for _, cp := range copies {
				if e = humanAuthorization(tx, ref.Conv, captured, a.Address, a.Self().Fingerprint(), cp.env.To, cp.recipientFP); e != nil {
					return e
				}
			}
			return nil
		}
	} else if group != nil {
		guard = func(tx *sql.Tx, _ string) error {
			current, e := groupTurnPacketIn(tx, ref.Conv)
			if e != nil {
				return e
			}
			if current.State.Hash() != group.State.Hash() {
				return ErrGroupContextPending
			}
			if _, e = controlMembers(tx, ref.Conv); e != nil {
				return e
			}
			for _, cp := range copies {
				fence, e := groupControlEpochFence(tx, current, a.Address, a.Self().Fingerprint(), cp.env.To, cp.recipientFP)
				if e != nil {
					return e
				}
				if fence != cp.groupAdmission {
					return ErrGroupContextPending
				}
			}
			return nil
		}
	}
	if err := a.spoolControlCopies(copies, seals, files, func() error {
		return a.store.addConvOutbox(copies, local, guard, "")
	}); err != nil {
		return ControlSent{}, err
	}
	defer notifyDaemon(a.home)
	if queuedSend(ctx) {
		queued := a.queuedConv(ctx, copies, local.ID, lid)
		sent.ID, sent.State, sent.Detail = queued.ID, queued.State, queued.Detail
		return sent, nil
	}
	sent.ID = copies[0].env.ID
	for _, c := range copies {
		if c.state == protocol.StateDelivered {
			continue
		}
		state := c.state
		res, err := a.deliver(ctx, c.env, nil)
		switch {
		case err == nil:
			state = res.State
			if rank(state) < rank(sent.State) {
				sent.Detail = res.Detail
			}
		case retryable(err):
			sent.Detail = err.Error()
		default:
			state, sent.Detail = stateFailed, err.Error()
		}
		if rank(state) < rank(sent.State) {
			sent.State = state
		}
	}
	return sent, nil
}

// spoolControlCopies encrypts files for copies under the spool lock, commits
// them via commit, and cleans up spool files on error or for local-only copies.
func (a *Agent) spoolControlCopies(copies []outCopy, seals []sealing, files []OutgoingFile, commit func() error) error {
	if len(files) > 0 {
		release, err := lockfile.Wait(a.spoolLockPath())
		if err != nil {
			return err
		}
		defer release()
	}
	cleanup := func() {
		for _, c := range copies {
			for _, att := range c.in.Attachments {
				os.Remove(a.spoolPath(att.Blob.ID))
			}
		}
	}
	if err := a.spoolAndSeal(copies, seals, files); err != nil {
		cleanup()
		return err
	}
	if err := commit(); err != nil {
		cleanup()
		return err
	}
	a.dropLocalSpool(copies)
	return nil
}

// storeRevisionFilesCap persists revision_files_cap on outbox copies carrying
// a file-aware revision (directly or wrapped in history/archive).
func storeRevisionFilesCap(tx *sql.Tx, c outCopy) error {
	needs := c.revisionFilesCap || revisionCopyNeedsV2(c.in.Sub, c.in.Body)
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

// resolveEditedFiles resolves winning.files from the candidate attachment rows
// of all authorized revisions (newest first) and original files.
func (a *Agent) resolveEditedFiles(revs []revisionCandidate, orig []FileInfo, origID string, origSent bool, fileCache map[string][]FileInfo) []FileInfo {
	if len(revs) == 0 || revs[0].files == nil {
		return orig
	}
	want := *revs[0].files
	if len(want) == 0 {
		return nil
	}
	var pool []FileInfo
	for _, rc := range revs {
		key := "in/" + rc.rowID
		if rc.isOut {
			key = "out/" + rc.rowID
		}
		var atts []FileInfo
		if fileCache != nil {
			atts = fileCache[key]
		} else {
			if rc.isOut {
				atts, _ = a.store.sentAttachments(rc.rowID)
			} else {
				atts, _ = a.store.attachments(rc.rowID)
			}
		}
		for i := range atts {
			atts[i].sourceID = rc.rowID
			atts[i].sourceSent = rc.isOut
		}
		a.markOpenable(atts, rc.isOut)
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
			if best == nil || (!best.Openable && c.Openable) || (strings.HasPrefix(best.BlobID, historyBlob) && !strings.HasPrefix(c.BlobID, historyBlob)) {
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
	return out
}

// applyConvRevisionFiles updates ConvMessage.Attachments for messages whose
// winning revision carries an explicit Files list.
func (a *Agent) applyConvRevisionFiles(conv string, msgs []ConvMessage, rows []controlRow, auth authority, selfFP string) error {
	revsByRef := collectRevisions(rows, auth)
	hasFileRev := false
	for _, list := range revsByRef {
		if len(list) > 0 && list[0].files != nil {
			hasFileRev = true
			break
		}
	}
	if !hasFileRev {
		return nil
	}
	fileCache, err := a.store.convFiles(conv)
	if err != nil {
		return err
	}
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
			continue
		}
		revs := revsByRef[ControlRef{ID: msg.LID, Fingerprint: fp}]
		if len(revs) == 0 || revs[0].files == nil {
			continue
		}
		origSent := msg.Dir == "out" && msg.Via == ""
		msg.Attachments = a.resolveEditedFiles(revs, msg.Attachments, msg.ID, origSent, fileCache)
	}
	return nil
}

// applyLegacyRevisionFiles updates ConversationMessage.Attachments for device
// thread messages whose winning revision carries an explicit Files list.
func (a *Agent) applyLegacyRevisionFiles(msgs []ConversationMessage, rows []controlRow, auth authority, selfFP string, keys map[string]string) {
	revsByRef := collectRevisions(rows, auth)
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
				continue
			}
		}
		revs := revsByRef[ControlRef{ID: m.ID, Fingerprint: fp}]
		if len(revs) == 0 || revs[0].files == nil {
			continue
		}
		m.Attachments = a.resolveEditedFiles(revs, m.Attachments, m.ID, !m.storedIn, nil)
	}
}

// currentRevisionState returns the target's current revision number, its
// current effective attachment list, and whether a prior revision already set
// an explicit Files list.
func (a *Agent) currentRevisionState(ref ControlRef) (rev int64, files []FileInfo, filesEdited bool, err error) {
	self, selfFP := a.Address, a.Self().Fingerprint()
	target := ControlRef{ID: ref.ID, Fingerprint: ref.Fingerprint}
	var origID string
	var origSent bool
	var rows []controlRow
	var auth authority
	if ref.Conv == "" {
		peer, err := a.threadPeer(ref)
		if err != nil {
			return 0, nil, false, err
		}
		origID = ref.ID
		origSent = ref.Fingerprint == selfFP
		rows, err = a.store.legacyControls(peer, self, selfFP)
		if err != nil {
			return 0, nil, false, err
		}
		auth = legacyAuthority(peer, self, selfFP)
	} else {
		if ref.Fingerprint == selfFP {
			err = a.store.db.QueryRow(`SELECT id FROM outbox WHERE conv = ? AND lid = ? AND ref_id IS NULL ORDER BY rowid LIMIT 1`, ref.Conv, ref.ID).Scan(&origID)
			if err == nil {
				origSent = true
			} else if !errors.Is(err, sql.ErrNoRows) {
				return 0, nil, false, err
			}
		}
		if origID == "" {
			err = a.store.db.QueryRow(`SELECT id FROM inbox WHERE conv = ? AND lid = ? AND coalesce(verified_by, claimed_fp, '') = ? AND ref_id IS NULL AND local = 0 LIMIT 1`, ref.Conv, ref.ID, ref.Fingerprint).Scan(&origID)
			if errors.Is(err, sql.ErrNoRows) {
				return 0, nil, false, ErrNoMessage
			}
			if err != nil {
				return 0, nil, false, err
			}
		}
		rows, err = a.store.convControls(ref.Conv, self, selfFP, []string{ref.ID})
		if err != nil {
			return 0, nil, false, err
		}
		m, err := controlMembers(a.store.db, ref.Conv)
		if err != nil {
			return 0, nil, false, err
		}
		me, _, err := a.store.selfPerson(a.Address)
		if err != nil {
			return 0, nil, false, err
		}
		auth, _ = a.convAuthority(ref.Conv, m, me)
	}
	var orig []FileInfo
	if origSent {
		orig, err = a.store.sentAttachments(origID)
	} else {
		orig, err = a.store.attachments(origID)
	}
	if err != nil {
		return 0, nil, false, err
	}
	a.markOpenable(orig, origSent)
	revs := collectRevisions(rows, auth)[target]
	if len(revs) == 0 {
		return 0, orig, false, nil
	}
	if revs[0].files == nil {
		return revs[0].rev, orig, false, nil
	}
	return revs[0].rev, a.resolveEditedFiles(revs, orig, origID, origSent, nil), true, nil
}

// effectiveAttachmentsForMessage resolves the current visible attachment list
// for a message named by (dir, msgID), respecting retractions and winning
// file-editing revisions.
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
		return nil, false, nil
	}
	ref := ControlRef{Conv: conv, ID: lid, Fingerprint: fp}
	if a.deleted(ref) {
		return nil, true, errRetractedFiles
	}
	// Fast check: any revision rows at all for this ref?
	var revCount int
	if conv == "" {
		_ = a.store.db.QueryRow(`SELECT (SELECT count(*) FROM inbox WHERE conv IS NULL AND sub='revision' AND ref_id=? AND ref_fp=?) + (SELECT count(*) FROM outbox WHERE conv IS NULL AND sub='revision' AND ref_id=? AND ref_fp=?)`, lid, fp, lid, fp).Scan(&revCount)
	} else {
		_ = a.store.db.QueryRow(`SELECT (SELECT count(*) FROM inbox WHERE conv=? AND sub='revision' AND ref_id=? AND ref_fp=?) + (SELECT count(*) FROM outbox WHERE conv=? AND sub='revision' AND ref_id=? AND ref_fp=?)`, conv, lid, fp, conv, lid, fp).Scan(&revCount)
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
			AND NOT (o.sub = 'revision' AND EXISTS (SELECT 1 FROM outbox c WHERE c.sub = 'retraction' AND c.conv IS o.conv AND c.ref_id = o.ref_id AND c.ref_fp = o.ref_fp))`,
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
	if !ok || !cur.Immediate || cur.Ask != nil || !slices.ContainsFunc(convs, func(v any) bool { return v.(string) == cur.Conv }) {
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
	if len(newOutgoing) > 0 {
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
	args := append([]any{text, string(filesJSON), time.Now().UnixNano(), id, cur.Rev}, convs...)
	result, err := a.store.db.Exec(`UPDATE scheduled_sends SET body=?,files=?,rev=rev+1,updated_at=? WHERE id=? AND rev=? AND immediate=1 AND json_extract(audience,'$.ask') IS NULL AND `+queuedActive+` AND conv IN (?`+strings.Repeat(",?", len(convs)-1)+`) AND NOT EXISTS(SELECT 1 FROM outbox WHERE lid=scheduled_sends.id)`, args...)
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
	return a.queuedNotApplied(convs, id)
}

// requestEditTextChanged reports whether the newest revision of parent actually
// changes the text relative to the prior revision (or original body). A
// file-only edit keeps the exact same text and must never rerun/steer an
// accepted or running agent request (MEL-913).
func requestEditTextChanged(q dbq, parent, newestID, newestText string) (bool, error) {
	var origBody string
	err := q.QueryRow(`SELECT body FROM inbox WHERE id = ?`, parent).Scan(&origBody)
	if err != nil {
		return false, err
	}
	var prevText string
	err = q.QueryRow(`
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
		)
		SELECT json_extract(body,'$.text') FROM revisions WHERE id <> ? AND json_valid(body)
		AND json_type(body,'$.rev')='integer' AND json_extract(body,'$.rev')>0
		AND json_type(body,'$.text')='text'
		ORDER BY json_extract(body,'$.rev') DESC, id DESC LIMIT 1`, parent, newestID).Scan(&prevText)
	if errors.Is(err, sql.ErrNoRows) {
		prevText = origBody
	} else if err != nil {
		return false, err
	}
	return newestText != prevText, nil
}
