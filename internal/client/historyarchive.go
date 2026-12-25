package client

import (
	"bytes"
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"time"

	"github.com/misunders2d/agentnet/internal/envelope"
	"github.com/misunders2d/agentnet/internal/identity"
	"github.com/misunders2d/agentnet/internal/protocol"
	"github.com/misunders2d/agentnet/internal/secfile"
)

const archiveStaged = "archive_staged"
const archiveAccepted = "archive_accepted" // ciphertext retained; child import is not proven
const archiveUploading = "archive_uploading"

type isolatedArchivePackError struct{ error }

type historyArchiveRefreshKey struct{}

// Only one bounded import shares successful person refreshes. Ordinary receive
// calls get their own pass; every child still checks current local authority.
func historyArchiveRefreshes(ctx context.Context) map[string]error {
	if refreshed, ok := ctx.Value(historyArchiveRefreshKey{}).(map[string]error); ok {
		return refreshed
	}
	return map[string]error{}
}

const historyArchiveSchema = `
CREATE TABLE history_archive_entries(child TEXT PRIMARY KEY,manifest TEXT NOT NULL);
CREATE INDEX history_archive_manifest ON history_archive_entries(manifest);
CREATE TABLE history_archive_jobs(id TEXT PRIMARY KEY,envelope TEXT NOT NULL,source_fp TEXT NOT NULL,retained INTEGER NOT NULL DEFAULT 0,pos INTEGER NOT NULL DEFAULT 0,done INTEGER NOT NULL DEFAULT 0,error TEXT NOT NULL DEFAULT '');
CREATE INDEX history_archive_jobs_pending ON history_archive_jobs(done,error);
CREATE TABLE history_archive_children(id TEXT PRIMARY KEY,manifest TEXT NOT NULL,wire_sha256 TEXT NOT NULL);
CREATE TABLE history_archive_export_errors(recipient TEXT NOT NULL,recipient_fp TEXT NOT NULL,error TEXT NOT NULL,PRIMARY KEY(recipient,recipient_fp));
CREATE INDEX outbox_pending_exact ON outbox(state,recipient,recipient_fp,sub);
ALTER TABLE outbox ADD COLUMN replication_live INTEGER NOT NULL DEFAULT 0;
-- Reannounce only existing inert custody envelopes, with their original signed
-- bytes and IDs, so a pre-lane relay moves them out of its live FIFO. Late
-- terminal receipts still advance queued rows; no original is recreated.
UPDATE outbox SET state='queued' WHERE state='custody' AND sub IN ('history','device-history','read-sync','root-sync','topic-sync','topic-state-sync','model-sync','invitation-sync');
`

func (a *Agent) archivesFor(ctx context.Context, dev identity.Public) bool {
	if currentDeliveryRecipient(a.store.db, dev.Address, dev.Fingerprint()) != nil {
		return false
	}
	return historyRecoveryCurrent(a.store.db, a.Self(), dev) == nil && a.requireParticipationCaps(ctx, dev, protocol.CapHistoryArchive) == nil
}

func stageArchiveCopies(copies []outCopy) {
	for i := range copies {
		copies[i].state = archiveStaged
	}
}

func (a *Agent) releaseAcceptedArchiveSpool(manifest string) error {
	// Even an ordinary receipt comes here. Start at its manifest, never
	// at every accepted copy. A text page has no spool or upload rows.
	rows, err := a.store.db.Query(`SELECT o.envelope FROM history_archive_entries e
		CROSS JOIN outbox o ON o.id=e.child
		WHERE e.manifest=? AND o.state=? AND json_array_length(o.envelope,'$.blobs')>0 LIMIT ?`,
		manifest, archiveAccepted, protocol.MaxHistoryArchiveEntries)
	if err != nil {
		return err
	}
	var children []envelope.Envelope
	for rows.Next() {
		var raw string
		var child envelope.Envelope
		if err = rows.Scan(&raw); err != nil {
			break
		}
		if err = json.Unmarshal([]byte(raw), &child); err != nil {
			break
		}
		children = append(children, child)
	}
	rowErr := rows.Err()
	rows.Close()
	if err != nil {
		return err
	}
	if rowErr != nil {
		return rowErr
	}
	for _, child := range children {
		a.releaseSpool(child)
	}
	return nil
}

// archiveStep rides on existing daemon wakes, outside the independent live
// sender. One durable upload/download/import step, never a timer or poller.
func (a *Agent) archiveStep(ctx context.Context) (more bool, err error) {
	a.archiveOnce.Do(func() { a.archiveLock = make(chan struct{}, 1) })
	select {
	case a.archiveLock <- struct{}{}:
	case <-ctx.Done():
		return false, ctx.Err()
	}
	defer func() { <-a.archiveLock }()
	// Most existing daemon wakes have no archive export work. Use the
	// pending-state index before preparing the recipient/copy join queries.
	var pending bool
	if err = a.store.db.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM outbox WHERE state IN (?,?) LIMIT 1)`, archiveStaged, archiveUploading).Scan(&pending); err != nil {
		return false, err
	}
	if !pending {
		return false, nil
	}
	packErr := a.archivePack(ctx)
	var raw, recipientFP string
	err = a.store.db.QueryRow(`SELECT envelope,recipient_fp FROM outbox o WHERE sub=? AND state=? AND NOT EXISTS(SELECT 1 FROM history_archive_export_errors x WHERE x.recipient=o.recipient AND x.recipient_fp=o.recipient_fp) ORDER BY rowid LIMIT 1`, envelope.SubHistoryArchive, archiveUploading).Scan(&raw, &recipientFP)
	if err == nil {
		var env envelope.Envelope
		if err = json.Unmarshal([]byte(raw), &env); err != nil {
			return false, err
		}
		defer func() {
			if err != nil && !more && ctx.Err() == nil {
				if _, e := a.store.db.Exec(`INSERT OR REPLACE INTO history_archive_export_errors(recipient,recipient_fp,error) VALUES(?,?,?)`, env.To, recipientFP, err.Error()); e != nil {
					more, err = false, e
				} else {
					more = true
				}
			}
		}()
		dev, _, found, e := a.store.peer(env.To)
		if e != nil {
			return false, e
		}
		if !found {
			entry, e := a.directory(ctx, env.To)
			if e != nil {
				return false, e
			}
			dev = entry.Public
		}
		if dev.Fingerprint() != recipientFP {
			return false, errors.New("archive recipient key changed")
		}
		if err = historyRecoveryCurrent(a.store.db, a.Self(), dev); err != nil {
			return false, err
		}
		if len(env.Blobs) != 1 {
			return false, errors.New("archive descriptor must reference one blob")
		}
		blob := env.Blobs[0]
		if _, err = a.uploadToHub(ctx, env.To, blob); err != nil {
			return false, err
		}
		// Only the already-uploaded small descriptor becomes sendable.
		current, pending, found, e := a.store.peer(env.To)
		if e != nil {
			return false, e
		}
		if !found {
			person, exists, e := a.store.selfPerson(a.Address)
			if e != nil {
				return false, e
			}
			if exists {
				current, found = person.device(env.To)
			}
		}
		if !found || pending != nil || current.Fingerprint() != recipientFP {
			return false, errors.New("archive recipient key changed during upload")
		}
		if err = historyRecoveryCurrent(a.store.db, a.Self(), current); err != nil {
			return false, err
		}
		if err = a.store.queueUploadedArchive(ctx, env.ID, recipientFP, blob.ID); err != nil {
			return false, err
		}
		a.noteStoredChange()
		a.kickNow()
		more = true
	} else if !errors.Is(err, sql.ErrNoRows) {
		return false, err
	}
	var isolated *isolatedArchivePackError
	return more || errors.As(packErr, &isolated), packErr
}

// queueUploadedArchive records relay storage and makes the descriptor sendable
// in one commit. The sender still fences handover before sending it.
func (s *store) queueUploadedArchive(ctx context.Context, id, recipientFP, blobID string) error {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	// Old clients may have recorded storage just before a crash. The
	// descriptor must still own this exact upload until relay custody.
	result, err := tx.Exec(`UPDATE uploads SET state=? WHERE blob_id=? AND message_id=?`, protocol.BlobStored, blobID, id)
	if err != nil {
		return err
	}
	if changed, err := result.RowsAffected(); err != nil || changed != 1 {
		return fmt.Errorf("archive blob transition changed %d rows: %v", changed, err)
	}
	result, err = tx.Exec(`UPDATE outbox SET state=? WHERE id=? AND state=? AND recipient_fp=?`, stateQueued, id, archiveUploading, recipientFP)
	if err != nil {
		return err
	}
	if changed, err := result.RowsAffected(); err != nil || changed != 1 {
		return fmt.Errorf("archive upload transition changed %d rows: %v", changed, err)
	}
	return tx.Commit()
}

// archiveInFlight lists the archive descriptor states that hold a part of a
// device's window: uploading, sendable, waiting for capability, or held by
// the relay. A delivered descriptor's ciphertext is retained by its device.
// historyArchiveV2Schema runs once, when this release first opens a store,
// so every history-archive part already there was packed as version 1,
// which an upgraded device refuses. Nothing already sent may be lost:
// each part's children are copied again as version 2 (receivers
// deduplicate on admission). Plain copies go back to staging and repack.
// Copies with embedded structural files (their spool is released once a
// part is accepted) become not_delivered, so history catch-up seals them
// afresh. Unsent descriptors stop counting as in flight. A part already at
// the relay keeps its state; its receipt no longer moves any child.
// An erased copy (empty body) cannot be classified again when it repacks,
// so it first takes its old part's requirements, as an expired part's
// children do through history_archive_entries. Group-context catch-up
// scans again for the copies sent afresh. On a receiver, unfinished
// version 1 imports are closed: every source sends them again.
const historyArchiveV2Schema = `UPDATE outbox AS o SET
 required_cap=coalesce((SELECT m.required_cap FROM history_archive_entries e JOIN outbox m ON m.id=e.manifest WHERE e.child=o.id),o.required_cap),
 mention_cap=o.mention_cap OR coalesce((SELECT m.mention_cap FROM history_archive_entries e JOIN outbox m ON m.id=e.manifest WHERE e.child=o.id),0),
 organization_cap=o.organization_cap OR coalesce((SELECT m.organization_cap FROM history_archive_entries e JOIN outbox m ON m.id=e.manifest WHERE e.child=o.id),0),
 shared_title_cap=o.shared_title_cap OR coalesce((SELECT m.shared_title_cap FROM history_archive_entries e JOIN outbox m ON m.id=e.manifest WHERE e.child=o.id),0),
 resources_cap=o.resources_cap OR coalesce((SELECT m.resources_cap FROM history_archive_entries e JOIN outbox m ON m.id=e.manifest WHERE e.child=o.id),0)
 WHERE o.state IN ('archive_staged','archive_accepted') AND coalesce(o.body,'')='' AND o.id IN (SELECT child FROM history_archive_entries);
UPDATE outbox SET
 state=CASE WHEN json_array_length(json_extract(envelope,'$.blobs'))>0 THEN 'not_delivered' ELSE 'archive_staged' END,
 error=CASE WHEN json_array_length(json_extract(envelope,'$.blobs'))>0 THEN 'not delivered: copied again in a version 2 history part' END
 WHERE state IN ('archive_staged','archive_accepted') AND id IN (SELECT child FROM history_archive_entries);
DELETE FROM history_archive_entries;
UPDATE outbox SET state='not_delivered', error='not delivered: replaced by a version 2 history part'
 WHERE sub='history-archive' AND state IN ('queued','waiting','archive_uploading');
UPDATE history_catchup SET context_done=0, context_pos='';
UPDATE history_archive_jobs SET done=1 WHERE done=0;`

// historyPagesSchema catalogs on-demand pages (MEL-646): a page's job names
// its conversation and send-time range, and is imported only while that chat
// has nothing to show or when the reader asked for it (requested). Its
// state names its chat's view ("vc:"+conv) only, never the chat list. A page the
// Hub no longer serves ends done with pos 0 and a kept error: no retry loop.
const historyPageGone = "gone: "

// historyCopySentTS is a staged history copy's original send second, from the
// row it copies (history_copies.carrier): a page's catalog range. Zero for a
// copy of any other kind.
const historyCopySentTS = `coalesce((SELECT CASE h.source_dir WHEN 'in' THEN (SELECT i.ts FROM inbox i WHERE i.id=h.source_id) ELSE (SELECT s.created_at FROM outbox s WHERE s.id=h.source_id) END FROM history_copies h INDEXED BY history_copies_carrier WHERE h.carrier=o.id LIMIT 1),0)`

const historyPagesSchema = `CREATE INDEX history_copies_carrier ON history_copies(carrier);
ALTER TABLE history_archive_jobs ADD COLUMN conv TEXT NOT NULL DEFAULT '';
ALTER TABLE history_archive_jobs ADD COLUMN first_ts INTEGER NOT NULL DEFAULT 0;
ALTER TABLE history_archive_jobs ADD COLUMN last_ts INTEGER NOT NULL DEFAULT 0;
ALTER TABLE history_archive_jobs ADD COLUMN requested INTEGER NOT NULL DEFAULT 0;
CREATE INDEX history_archive_jobs_conv ON history_archive_jobs(conv,done,last_ts) WHERE conv<>'';
CREATE TRIGGER history_pages_view_in AFTER INSERT ON history_archive_jobs WHEN NEW.conv<>'' BEGIN
 INSERT INTO view_dirty SELECT 'vc:'||NEW.conv,(SELECT max(seq)+1 FROM view_dirty) WHERE 1 ON CONFLICT DO UPDATE SET seq=excluded.seq;
END;
CREATE TRIGGER history_pages_view_set AFTER UPDATE ON history_archive_jobs WHEN NEW.conv<>'' BEGIN
 INSERT INTO view_dirty SELECT 'vc:'||NEW.conv,(SELECT max(seq)+1 FROM view_dirty) WHERE 1 ON CONFLICT DO UPDATE SET seq=excluded.seq;
END;`

// historyPageEntries bounds a page's turns at a source and the recent
// window a reader imports without asking (archivePagesReady); tests may
// lower it.
func (a *Agent) historyPageEntries() int {
	if a.pageEntries > 0 && a.pageEntries < protocol.MaxHistoryPageEntries {
		return a.pageEntries
	}
	return protocol.MaxHistoryPageEntries
}

const archiveInFlight = `('archive_uploading','queued','waiting','custody')`

const packableChildren = ` FROM outbox o LEFT JOIN history_archive_entries e ON e.child=o.id LEFT JOIN outbox m ON m.id=e.manifest
 WHERE o.state=? AND (e.child IS NULL OR m.state IN ('expired','failed','not_delivered'))`

// A producer turn often adds just a few rows. Don't read and decode a whole
// growing page on each wake. Only a single chat's subsequent, partial text
// page may wait. The first page, other chats and structural rows go through.
const fillingArchivePage = `SELECT EXISTS(SELECT 1 FROM history_jobs WHERE device=?1 AND fingerprint=?2 AND state='running')
 AND EXISTS(SELECT 1 FROM outbox c WHERE c.recipient=?1 AND c.recipient_fp=?2 AND c.sub='history'
 AND c.state IN ('archive_staged','archive_accepted') AND c.conv=(
   SELECT min(o.conv)` + packableChildren + ` AND o.recipient=?1 AND o.recipient_fp=?2
   HAVING min(o.conv)=max(o.conv) AND min(` + historyCopySentTS + `)>0 AND max(coalesce(json_array_length(o.envelope,'$.blobs'),0))=0)
 AND EXISTS(SELECT 1 FROM history_archive_entries e WHERE e.child=c.id))`

// archivePack packs staged children into parts for each device whose window
// has room. A part is packed when it is full (entries or bytes), or when the
// device has no part in flight, so the newest page goes at once and the last
// partial part follows its predecessors; meanwhile production fills the next
// part instead of each small page becoming its own round trip.
func (a *Agent) archivePack(ctx context.Context) error {
	rows, err := a.store.db.Query(`SELECT o.recipient,o.recipient_fp,(SELECT count(*) FROM outbox live WHERE live.recipient=o.recipient AND live.recipient_fp=o.recipient_fp AND live.sub=? AND live.state IN `+archiveInFlight+`),count(*),sum(length(CAST(o.envelope AS BLOB))),sum(o.sub='history' AND coalesce(o.conv,'')<>''),sum(CASE WHEN o.sub='history' AND coalesce(o.conv,'')<>'' THEN length(CAST(o.envelope AS BLOB)) ELSE 0 END)`+packableChildren+` AND NOT EXISTS(SELECT 1 FROM history_archive_export_errors x WHERE x.recipient=o.recipient AND x.recipient_fp=o.recipient_fp) GROUP BY o.recipient,o.recipient_fp ORDER BY min(o.rowid)`, envelope.SubHistoryArchive, archiveStaged)
	if err != nil {
		return err
	}
	type target struct {
		address, fp string
		inFlight    int
		partial     bool
	}
	var targets []target
	for rows.Next() {
		var t target
		var staged, size, chat, chatSize int
		if err = rows.Scan(&t.address, &t.fp, &t.inFlight, &staged, &size, &chat, &chatSize); err != nil {
			break
		}
		// While a part is in flight only a full part is packed. Skip reading
		// a part that cannot be full yet (embedded structural files make a
		// part slightly larger than its envelopes, so this may wait one
		// part longer, never pack early).
		// Chat history text goes in pages (MEL-646), full at one page or at
		// the chat's end; everything else still fills a whole part.
		if a.eagerHistory {
			chat, chatSize = 0, 0
		}
		waiting := t.inFlight > 0 && staged-chat < protocol.MaxHistoryArchiveEntries && size-chatSize < protocol.MaxHistoryArchivePlaintext &&
			(chat == 0 || chat < a.historyPageEntries() && chatSize < protocol.MaxHistoryPagePlaintext)
		if t.inFlight < protocol.HistoryArchiveWindow && !waiting {
			// Include the chunk and per-entry JSON wrappers. A byte-full
			// page must go through even below the entry count limit.
			wrapped := size + len(`{"v":2,"entries":[]}`) + staged*len(`{"envelope":,"blobs":[]},`)
			t.partial = staged == chat && staged < a.historyPageEntries() && wrapped < protocol.MaxHistoryPagePlaintext
			targets = append(targets, t)
		}
	}
	rowErr := rows.Err()
	rows.Close()
	if err = errors.Join(err, rowErr); err != nil {
		return err
	}
	var first error
	for _, t := range targets {
		if err := a.archivePackFor(ctx, t.address, t.fp, t.inFlight, t.partial); err != nil {
			if ctx.Err() != nil {
				return err
			}
			if first == nil {
				first = err
			}
		}
	}
	return first
}

const bindArchiveChild = `INSERT INTO history_archive_entries(child,manifest)
 SELECT id,? FROM outbox WHERE id=? AND state=? AND recipient=? AND recipient_fp=? AND envelope=?
 ON CONFLICT(child) DO UPDATE SET manifest=excluded.manifest`

// A staged child is already exact signed ciphertext, committed with its
// source cursor. A crash before packing discovers it here; no source is lost.
func (a *Agent) archivePackFor(ctx context.Context, address, fp string, inFlight int, partial bool) (err error) {
	if partial {
		var filling bool
		if err = a.store.db.QueryRow(fillingArchivePage, address, fp, archiveStaged).Scan(&filling); err != nil || filling {
			return err
		}
	}
	rows, err := a.store.db.Query(`SELECT o.envelope,o.recipient_fp,coalesce(o.conv,''),coalesce(o.sub,''),coalesce(o.body,''),coalesce(o.required_cap,''),coalesce(m.required_cap,''),(o.mention_cap OR coalesce(m.mention_cap,0)),(o.organization_cap OR coalesce(m.organization_cap,0)),(o.shared_title_cap OR coalesce(m.shared_title_cap,0)),(o.resources_cap OR coalesce(m.resources_cap,0)),(o.topic_resources_cap OR coalesce(m.topic_resources_cap,0)),(o.revision_files_cap OR (coalesce(o.body,'')='' AND coalesce(m.revision_files_cap,0))),`+historyCopySentTS+packableChildren+` AND o.recipient=? AND o.recipient_fp=? ORDER BY o.rowid LIMIT ?`, archiveStaged, address, fp, protocol.MaxHistoryArchiveEntries)
	if err != nil {
		return err
	}
	type selected struct {
		sharedTitle, resources        bool
		topicResources, revisionFiles bool
		env                           envelope.Envelope
		raw, fp                       string
		proactive, snapshot           bool
		conversationAudience          bool
		steer                         bool
		guestAgent                    bool
		mention, organization         bool
		conv                          string
		ts                            int64 // signed send second of a page-eligible history copy
		page                          bool  // plain history text that may wait on the Hub (MEL-646)
	}
	var selectedRows []selected
	for rows.Next() {
		var conv, sub, body, childRequired, manifestRequired string
		var r selected
		if err = rows.Scan(&r.raw, &r.fp, &conv, &sub, &body, &childRequired, &manifestRequired, &r.mention, &r.organization, &r.sharedTitle, &r.resources, &r.topicResources, &r.revisionFiles, &r.ts); err != nil {
			break
		}
		if err = json.Unmarshal([]byte(r.raw), &r.env); err != nil {
			break
		}
		// Repacking retained ciphertext inherits both the child's own stored
		// requirements and any expired/failed manifest's requirements, even
		// when a later local erase removed the plaintext classification.
		for idx, prior := range []string{childRequired, manifestRequired} {
			if prior == "" {
				continue
			}
			var ca, st, ga bool
			prior, ca = splitConversationAudienceRequirement(prior)
			prior, st = splitSteerRequirement(prior)
			prior, ga = splitGuestAgentRequirement(prior)
			r.conversationAudience = r.conversationAudience || ca
			r.steer = r.steer || st
			r.guestAgent = r.guestAgent || ga
			if prior == protocol.CapProactiveAgent || prior == topicContextArchiveProactive {
				r.proactive = true
			}
			if prior == protocol.CapTopicContext || prior == topicContextArchiveProactive {
				r.snapshot = true
			}
			if prior == protocol.CapControlV2 && (idx == 0 || body == "") {
				r.revisionFiles = true
			}
		}
		r.revisionFiles = r.revisionFiles || copyRevisionFilesNeedsV2(sub, body)
		metadataGuest, ge := guestAgentCopy(nil, conv, "", sub, body, "")
		if ge != nil {
			err = ge
			break
		}
		r.guestAgent = r.guestAgent || metadataGuest
		followup, e := carriedFollowup(sub, body)
		if e != nil {
			err = e
			break
		}
		r.steer = r.steer || followup != nil && followup.Attempt > 0
		r.conversationAudience = r.conversationAudience || conversationAudienceCopy(sub, body, "")
		if !r.snapshot {
			r.snapshot, err = snapshotCopy(nil, conv, "", sub, body, "")
			if err != nil {
				break
			}
		}
		if !r.proactive && sub == envelope.SubHistory {
			var item HistoryItem
			if json.Unmarshal([]byte(body), &item) == nil {
				r.proactive = envelope.ProactiveAgent(item.inner(conv))
			}
		}
		r.conv = conv
		// Chat history text may wait on the Hub as a page: DM and group
		// turns, topics and replies alike. Its requirements add to the page's
		// own exactly as in an eager part (the classification above reads a
		// kept body the same way). Group proofs and contexts, sync state and
		// copies with embedded structural files stay in eager parts, which
		// the reader imports first, so a page's group turns find the signed
		// proof and membership they are admitted against.
		r.page = !a.eagerHistory && sub == envelope.SubHistory && conv != "" && r.ts > 0 && len(r.env.Blobs) == 0
		selectedRows = append(selectedRows, r)
	}
	rowErr := rows.Err()
	rows.Close()
	if err != nil {
		return err
	}
	if rowErr != nil {
		return rowErr
	}
	if len(selectedRows) == 0 {
		return nil
	}
	first := selectedRows[0]
	defer func() {
		if err != nil && ctx.Err() == nil {
			if _, e := a.store.db.Exec(`INSERT OR REPLACE INTO history_archive_export_errors(recipient,recipient_fp,error) VALUES(?,?,?)`, first.env.To, first.fp, err.Error()); e != nil {
				err = e
			} else {
				err = &isolatedArchivePackError{err}
			}
		}
	}()
	me, ok, err := a.store.selfPerson(a.Address)
	if err != nil {
		return err
	}
	if !ok {
		return errors.New("archive source has no verified person")
	}
	dev, ok := me.device(first.env.To)
	if !ok || dev.Fingerprint() != first.fp {
		return errors.New("archive recipient is no longer this exact own device")
	}
	if err = historyRecoveryCurrent(a.store.db, a.Self(), dev); err != nil {
		return err
	}
	chunk := envelope.HistoryArchiveChunk{V: envelope.HistoryArchiveChunkVersion}
	packed := make([]selected, 0, len(selectedRows))
	full := len(selectedRows) == protocol.MaxHistoryArchiveEntries
	// Chat history text goes as small pages of one conversation each
	// (MEL-646); everything else (proofs, contexts, sync state, carried
	// files) in eager parts as before. Eager rows go first: a reader admits
	// a page's group turns against the proofs and contexts they carry.
	lead := first
	for _, r := range selectedRows {
		if !r.page {
			lead = r
			break
		}
	}
	page := lead.page
	maxEntries, maxBytes := protocol.MaxHistoryArchiveEntries, protocol.MaxHistoryArchivePlaintext
	if page {
		maxEntries, maxBytes = a.historyPageEntries(), protocol.MaxHistoryPagePlaintext
	}
	var firstTS, lastTS int64
	skipped := false
	required := protocol.CapHistoryArchive
	snapshotExtension := false
	conversationAudienceExtension := false
	steerExtension := false
	guestAgentExtension := false
	chunkBytes := len(`{"v":2,"entries":[]}`)
	mentionExtension, organizationExtension := false, false
	sharedTitleExtension, resourcesExtension, topicResourcesExtension, revisionFilesExtension := false, false, false, false
	for _, r := range selectedRows {
		if r.env.To != dev.Address || r.fp != dev.Fingerprint() {
			break
		}
		if page && (!r.page || r.conv != lead.conv) || !page && r.page {
			// Another kind or chat waits for its own part, which can follow
			// at once: this part is complete (eager rows go first, so a page
			// never skips a carrier; an eager part skipping chat text ends
			// with what it has). Collecting on past the skip keeps carriers
			// staged between turns from cutting a chat into short pages.
			skipped = true
			continue
		}
		if len(chunk.Entries) == maxEntries {
			full = true
			break
		}
		entry := envelope.HistoryArchiveEntry{Envelope: r.env, Blobs: []envelope.HistoryArchiveBlob{}}
		for _, blob := range r.env.Blobs {
			if blob.Size > protocol.MaxHistoryArchivePlaintext {
				return errors.New("archive structural blob exceeds chunk bound")
			}
			ct, e := os.ReadFile(a.spoolPath(blob.ID))
			if e != nil {
				return fmt.Errorf("archive structural ciphertext unavailable: %w", e)
			}
			entry.Blobs = append(entry.Blobs, envelope.HistoryArchiveBlob{ID: blob.ID, CT: ct})
		}
		encoded, e := json.Marshal(entry)
		if e != nil {
			return e
		}
		n := len(encoded)
		if len(chunk.Entries) > 0 {
			n++
		}
		if chunkBytes+n > maxBytes {
			if len(chunk.Entries) == 0 {
				return fmt.Errorf("archive record %s exceeds the bounded chunk", r.env.ID)
			}
			full = true
			break
		}
		chunkBytes += n
		chunk.Entries = append(chunk.Entries, entry)
		if page && (firstTS == 0 || r.ts < firstTS) {
			firstTS = r.ts
		}
		if page && r.ts > lastTS {
			lastTS = r.ts
		}
		packed = append(packed, r)
		steerExtension = steerExtension || r.steer
		guestAgentExtension = guestAgentExtension || r.guestAgent
		mentionExtension = mentionExtension || r.mention
		organizationExtension = organizationExtension || r.organization
		sharedTitleExtension = sharedTitleExtension || r.sharedTitle
		resourcesExtension = resourcesExtension || r.resources
		topicResourcesExtension = topicResourcesExtension || r.topicResources
		revisionFilesExtension = revisionFilesExtension || r.revisionFiles
		snapshotExtension = snapshotExtension || r.snapshot
		conversationAudienceExtension = conversationAudienceExtension || r.conversationAudience
		if r.proactive {
			// Persist this with the descriptor: later deletion of the local
			// child body cannot narrow what its retained ciphertext requires.
			required = protocol.CapProactiveAgent
		}
	}
	if snapshotExtension {
		if required == protocol.CapProactiveAgent {
			required = topicContextArchiveProactive
		} else {
			required = protocol.CapTopicContext
		}
	}
	required = guestAgentRequirement(required, guestAgentExtension)
	required = steerRequirement(required, steerExtension)
	required = conversationAudienceRequirement(required, conversationAudienceExtension)
	full = full || skipped || len(chunk.Entries) == maxEntries
	if !full && inFlight > 0 {
		// Production is still filling this part; an earlier part's receipt
		// or the next producer commit wakes packing again.
		return nil
	}
	if page && !full {
		// A chat's first page goes at once (its newest messages: first useful
		// content). Later pages are packed full, or at the chat's end or when
		// catch-up has finished staging, so scrolling back fetches a page,
		// not the few rows one paced catch-up turn staged. The next producer
		// commit, or catch-up's final one, wakes packing again.
		var wait bool
		if err := a.store.db.QueryRow(`SELECT EXISTS(SELECT 1 FROM history_jobs WHERE device=? AND fingerprint=? AND state='running') AND EXISTS(SELECT 1 FROM outbox c WHERE c.conv=? AND c.recipient=? AND c.recipient_fp=? AND c.sub='history' AND c.state IN ('archive_staged','archive_accepted') AND EXISTS(SELECT 1 FROM history_archive_entries e WHERE e.child=c.id))`,
			dev.Address, dev.Fingerprint(), lead.conv, dev.Address, dev.Fingerprint()).Scan(&wait); err != nil {
			return err
		}
		if wait {
			return nil
		}
	}
	data, err := envelope.EncodeHistoryArchivePart(chunk)
	if err != nil {
		return err
	}
	recipient, err := dev.Recipient()
	if err != nil {
		return err
	}
	name := "agentnet-history-v2.json.gz"
	if page {
		if name, err = protocol.HistoryPageName(protocol.HistoryPage{Conv: lead.conv, First: firstTS, Last: lastTS}); err != nil {
			return err
		}
	}
	att, err := a.spoolReader(name, bytes.NewReader(data), recipient)
	if err != nil {
		return err
	}
	kept := false
	defer func() {
		if !kept {
			os.Remove(a.spoolPath(att.Blob.ID))
		}
	}()
	manifest, err := json.Marshal(protocol.HistoryArchive{V: 1, Person: me.info.Person, Roster: me.info.Roster, Count: len(chunk.Entries), Format: protocol.HistoryArchiveFormat})
	if err != nil {
		return err
	}
	in := envelope.Inner{V: envelope.Version2, ID: protocol.NewID(), From: a.Address, To: dev.Address, TS: time.Now().Unix(), Kind: envelope.KindMessage, Sub: envelope.SubHistoryArchive, Replica: true, Body: string(manifest), Attachments: []envelope.Attachment{att}}
	env, err := envelope.Seal(in, a.id.Sign, recipient)
	if err != nil {
		return err
	}
	tx, err := a.store.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if err = historyRecoveryCurrent(tx, a.Self(), dev); err != nil {
		return err
	}
	if err = currentDeliveryRecipient(tx, dev.Address, dev.Fingerprint()); err != nil {
		return err
	}
	if err = insertCopies(tx, []outCopy{{env: env, in: in, state: archiveUploading, required: required, recipientFP: dev.Fingerprint(), mentionCap: mentionExtension, organizationCap: organizationExtension, sharedTitleCap: sharedTitleExtension, resourcesCap: resourcesExtension, topicResourcesCap: topicResourcesExtension, revisionFilesCap: revisionFilesExtension}}); err != nil {
		return err
	}
	// This descriptor is deliberately rootless. Existing copy insertion stores
	// empty conversation strings; the generic delivery gate requires NULL.
	if _, err = tx.Exec(`UPDATE outbox SET conv=NULL,lid=NULL WHERE id=?`, env.ID); err != nil {
		return err
	}
	if _, err = tx.Exec(`INSERT INTO sent_attachments(message_id,blob_id,name,size,sha256) VALUES(?,?,?,?,?)`, env.ID, att.Blob.ID, att.Name, att.Size, att.SHA256); err != nil {
		return err
	}
	if _, err = tx.Exec(`INSERT INTO uploads(blob_id,message_id,state) VALUES(?,?,?)`, att.Blob.ID, env.ID, protocol.BlobUploading); err != nil {
		return err
	}
	// Bind only the exact staged bytes we decoded above, in the same
	// transaction as the manifest. A changed child rolls back the whole part.
	st := txStmts{}
	for i, entry := range chunk.Entries {
		res, e := st.exec(tx, bindArchiveChild, env.ID, entry.Envelope.ID, archiveStaged, dev.Address, dev.Fingerprint(), packed[i].raw)
		if e != nil {
			return e
		}
		if n, e := res.RowsAffected(); e != nil || n != 1 {
			return errors.Join(e, errors.New("archive staged ciphertext changed"))
		}
		if packed[i].revisionFiles {
			if _, err = tx.Exec(`UPDATE outbox SET revision_files_cap=1 WHERE id=? AND revision_files_cap=0`, entry.Envelope.ID); err != nil {
				return err
			}
		}
	}
	if err = a.store.done(tx.Commit()); err != nil {
		return err
	}
	kept = true
	return nil
}

func (a *Agent) archiveAuthority(ctx context.Context, env envelope.Envelope, in envelope.Inner, source identity.Public) (protocol.HistoryArchive, error) {
	manifest, err := protocol.ParseHistoryArchive([]byte(in.Body))
	if err != nil {
		return manifest, err
	}
	if in.Sub != envelope.SubHistoryArchive || !in.Replica || len(in.Attachments) != 1 || in.Attachments[0].Size > protocol.MaxHistoryArchivePart {
		return manifest, errors.New("invalid history archive shape")
	}
	me, ok, err := a.store.selfPerson(a.Address)
	if err != nil {
		return manifest, err
	}
	if !ok {
		return manifest, ErrNoPerson
	}
	if manifest.Person != me.info.Person {
		return manifest, errors.New("archive belongs to another person")
	}
	bound, err := inChainIn(a.store.db, manifest.Person, manifest.Roster)
	if err != nil {
		return manifest, err
	}
	if !bound {
		return manifest, fmt.Errorf("%w: archive roster not yet verified", errPersonRecord)
	}
	err = readSyncAuthority(a.store.db, protocol.ReadSync{V: 1, Person: manifest.Person, Roster: manifest.Roster}, env.From, source.Fingerprint(), a.Address, a.Self().Fingerprint())
	return manifest, err
}

// Dispatch records only authenticated small descriptor metadata. No blob I/O
// or imported turn runs on the held live push stream, and no ACK yet exists.
func (a *Agent) admitHistoryArchive(ctx context.Context, env envelope.Envelope, in envelope.Inner, source identity.Public, held bool, hold func(string, string) error) error {
	_, err := a.archiveAuthority(ctx, env, in, source)
	if held && (errors.Is(err, errPersonRecord) || errors.Is(err, ErrNoPerson)) {
		// Existing proof recovery runs in background upkeep. Never fetch the
		// roster on the live stream merely to admit a bootstrap descriptor.
		if err := a.refreshRecipientPerson(ctx, a.Address, map[string]error{}); err != nil {
			return holdForPerson(err, hold)
		}
		_, err = a.archiveAuthority(ctx, env, in, source)
	}
	if errors.Is(err, errPersonRecord) || errors.Is(err, ErrNoPerson) {
		if err := holdForPerson(err, hold); err != nil {
			return err
		}
		if !held {
			a.convWork.due(convRetry)
			a.kickNow()
		}
		return nil
	}
	if err != nil {
		return hold(reasonInvalid, err.Error())
	}
	raw, _ := json.Marshal(env)
	var prior string
	err = a.store.db.QueryRow(`SELECT envelope FROM history_archive_jobs WHERE id=?`, env.ID).Scan(&prior)
	if err == nil {
		if prior != string(raw) {
			return hold(reasonConflict, "archive descriptor ciphertext changed")
		}
		a.convWork.due(convHistory)
		a.kickNow()
		return nil
	}
	if !errors.Is(err, sql.ErrNoRows) {
		return err
	}
	page, isPage := protocol.ParseHistoryPageName(in.Attachments[0].Name)
	if !isPage {
		if _, err = a.store.db.Exec(`INSERT INTO history_archive_jobs(id,envelope,source_fp) VALUES(?,?,?)`, env.ID, string(raw), source.Fingerprint()); err != nil {
			return err
		}
		a.convWork.due(convHistory)
		a.kickNow()
		return nil
	}
	// An on-demand page is cataloged and its descriptor acknowledged now, so
	// the source's window never waits for a page nobody has scrolled to. The
	// receipt proves this device stored the descriptor; the ciphertext stays
	// in the Hub's custody until the chat needs it (archiveImportStep).
	tx, err := a.store.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if _, err = tx.Exec(`INSERT INTO history_archive_jobs(id,envelope,source_fp,conv,first_ts,last_ts) VALUES(?,?,?,?,?,?)`, env.ID, string(raw), source.Fingerprint(), page.Conv, page.First, page.Last); err != nil {
		return err
	}
	if err = receiptCarrier(tx, env.ID); err != nil {
		return err
	}
	if _, err = tx.Exec(`DELETE FROM quarantine WHERE id=?`, env.ID); err != nil {
		return err
	}
	if err = a.store.done(tx.Commit()); err != nil {
		return err
	}
	a.postOutboxBackground()
	a.noteStoredChange()
	a.convWork.due(convHistory)
	a.kickNow()
	return nil
}

// archivePagesReady selects the next import: pages a reader asked for, then
// any part already started (a restart mid-page finishes it; a page's
// ciphertext kept here by an earlier build alone is not a start), eager
// parts, and then a chat's recent window: its newest waiting page while fewer
// than one page of rows (? : historyPageEntries) is imported at or above it.
// "Newest" is judged by signed send-second range, not arrival (a held
// descriptor can be admitted after an older one), and ties count as recent.
// The source's first page goes at once with whatever its first paced turns
// staged (a few rows, plus older rows those depend on), so a single newest
// page can be a sliver of the recent window; like TDLib's getChatHistory,
// which may return fewer messages than asked and is asked again, the window
// is topped up page by page to one page of rows, newest first. A page that
// ended unavailable counts as full (no 404 cascade). A chat that has nothing
// imported yet goes before another chat's top-up. Live messages never wait
// for this or hide recent history. Older pages wait on the Hub until the
// reader scrolls there: the Hub keeps them past delivery for this device
// (pageAttachments), so nothing older is fetched ahead of a request.
const archivePagesReady = `SELECT id,envelope,source_fp,retained,pos,conv FROM history_archive_jobs j WHERE done=0 AND error='' AND (conv='' OR NOT ` + historyPageDeleted + ` AND (requested=1 OR pos>0 OR
 ` + historyPageShown + ` < ?1)) ORDER BY requested DESC,pos>0 OR conv='' AND retained=1 DESC,conv<>'',EXISTS(SELECT 1 FROM history_archive_jobs p WHERE p.conv<>'' AND p.conv=j.conv AND p.done=1),last_ts DESC,rowid LIMIT 1`

// historyPageShown: rows of j's chat already imported from pages at or above
// j's newest second. A finished page's pos is its row count; one that ended
// unavailable, or whose count is unknown (pos 0), counts as ?1: full.
// Each match contributes at least one row, so the first ?1 matches suffice.
// Exclude empty conv explicitly so a correlated query uses the partial chat index.
const historyPageShown = `(SELECT coalesce(sum(CASE WHEN p.pos=0 OR p.error LIKE '` + historyPageGone + `%' THEN ?1 ELSE p.pos END),0) FROM
 (SELECT pos,error FROM history_archive_jobs WHERE conv<>'' AND conv=j.conv AND done=1 AND last_ts>=j.last_ts LIMIT ?1) p)`

// pageSourceGone: the device that wrote a page is no longer one of this
// person's devices under that key (removed or revoked). A pending key change
// or a roster not yet verified here is not gone: those recover.
func (a *Agent) pageSourceGone(address, fp string) bool {
	if revoked, err := revokedDeviceKnown(a.store.db, address, fp); err != nil || revoked {
		return err == nil
	}
	_, pending, found, err := a.store.peer(address)
	if err != nil || found && pending != nil {
		return false
	}
	me, ok, err := scanPersonIn(a.store.db, "state = ?", personSelf)
	return err == nil && ok && !me.has(address, fp)
}

// historyPageDeleted: every turn of page j predates its chat's deletion here,
// so admission would only erase them again (eraseLateIn). Such a page is
// never fetched, nor offered as older history.
const historyPageDeleted = `EXISTS(SELECT 1 FROM conv_deleted_at d WHERE d.conv=j.conv AND j.last_ts<=d.at)`

// archiveKeptToDrop: page ciphertext an earlier build kept on this device
// ahead of a request, no longer wanted here, because its chat was deleted
// past it or the page ended unavailable.
const archiveKeptToDrop = `SELECT id,envelope FROM history_archive_jobs j WHERE retained=1 AND conv<>'' AND (done=1 AND error LIKE '` + historyPageGone + `%' OR done=0 AND ` + historyPageDeleted + `)`

// dropKeptPages removes kept ciphertext that will never be imported.
func (a *Agent) dropKeptPages() error {
	rows, err := a.store.db.Query(archiveKeptToDrop)
	if err != nil {
		return err
	}
	type kept struct{ id, raw string }
	var all []kept
	for rows.Next() {
		var k kept
		if err = rows.Scan(&k.id, &k.raw); err != nil {
			rows.Close()
			return err
		}
		all = append(all, k)
	}
	rows.Close()
	if err = rows.Err(); err != nil {
		return err
	}
	for _, k := range all {
		var env envelope.Envelope
		if json.Unmarshal([]byte(k.raw), &env) == nil {
			for _, b := range env.Blobs {
				for _, p := range []string{a.downloadPath(b.ID), a.downloadPath(b.ID) + ".part"} {
					if e := os.Remove(p); e != nil && !errors.Is(e, os.ErrNotExist) {
						return e
					}
				}
			}
		}
		if _, err = a.store.db.Exec(`UPDATE history_archive_jobs SET retained=0 WHERE id=?`, k.id); err != nil {
			return err
		}
	}
	return nil
}

func (a *Agent) archiveImportStep(ctx context.Context) (bool, error) {
	_ = a.dropKeptPages() // best effort: a file it cannot remove now is tried again next step, never blocking imports
	var id, raw, fp, conv string
	var retained, pos int
	err := a.store.db.QueryRow(archivePagesReady, a.historyPageEntries()).Scan(&id, &raw, &fp, &retained, &pos, &conv)
	if errors.Is(err, sql.ErrNoRows) {
		return false, nil
	}
	if err != nil {
		return false, err
	}
	// Every failure of this part is recorded. An unrecorded one left a started
	// part first in line on each wake, so no later part was ever fetched or
	// acknowledged. Only a canceled run is no failure of the part.
	failed := func(err error) (bool, error) {
		if ctx.Err() != nil {
			return false, err
		}
		if _, persistErr := a.store.db.Exec(`UPDATE history_archive_jobs SET error=? WHERE id=?`, err.Error(), id); persistErr != nil {
			return false, persistErr
		}
		return true, err // isolate this job; other eligible jobs still get a turn
	}
	var env envelope.Envelope
	if err = json.Unmarshal([]byte(raw), &env); err != nil {
		return failed(err)
	}
	// A page may wait weeks for its reader. If its source has since left
	// this person (removed, revoked or re-keyed), it can never be admitted:
	// it ends as unavailable instead of failing on every request.
	gone := func(err error) (bool, error) {
		if conv == "" || !a.pageSourceGone(env.From, fp) {
			return failed(err)
		}
		if _, e := a.store.db.Exec(`UPDATE history_archive_jobs SET done=1,requested=0,error=? WHERE id=?`, historyPageGone+err.Error(), id); e != nil {
			return false, e
		}
		a.postReceiptsBackground()
		a.noteStoredChange()
		return true, nil
	}
	source, pending, found, err := a.store.peer(env.From)
	if err != nil {
		return failed(err)
	}
	if !found || pending != nil || source.Fingerprint() != fp {
		return gone(errors.New("archive source key is not currently trusted"))
	}
	in, err := envelope.Open(env, a.id, a.Address, source)
	if err != nil {
		return failed(err)
	}
	manifest, err := a.archiveAuthority(ctx, env, in, source)
	if err != nil {
		return gone(err)
	}
	att := in.Attachments[0]
	f := FileInfo{BlobID: att.Blob.ID, Name: att.Name, Size: att.Size, SHA256: att.SHA256, ctSize: att.Blob.Size, ctSHA256: att.Blob.SHA256}
	if _, e := os.Stat(a.downloadPath(f.BlobID)); retained == 1 && errors.Is(e, os.ErrNotExist) {
		retained = 0 // kept ciphertext was lost here: fetch it again
	}
	if retained == 0 {
		if err = a.fetchCiphertext(ctx, f); err != nil {
			var he *HubError
			if conv != "" && errors.As(err, &he) && he.Status == http.StatusNotFound {
				// The Hub no longer has this page (an operator's cleanup).
				// Terminal: the chat says so instead of retrying forever.
				if _, e := a.store.db.Exec(`UPDATE history_archive_jobs SET done=1,requested=0,error=? WHERE id=?`, historyPageGone+err.Error(), id); e != nil {
					return false, e
				}
				a.postReceiptsBackground()
				a.noteStoredChange()
				return true, nil
			}
			return failed(err)
		}
		// Cache existence alone is insufficient: detect later corruption too.
		size, sum, e := fileDigest(a.downloadPath(f.BlobID))
		if e != nil {
			return failed(e)
		}
		if size != f.ctSize || sum != f.ctSHA256 {
			return failed(errFileCiphertextIntegrity)
		}
		tx, e := a.store.db.Begin()
		if e != nil {
			return failed(e)
		}
		defer tx.Rollback()
		if _, e = tx.Exec(`UPDATE history_archive_jobs SET retained=1,error='' WHERE id=?`, id); e == nil {
			_, e = tx.Exec(`INSERT OR IGNORE INTO history_receipts(id) VALUES(?)`, id)
		}
		if e == nil {
			_, e = tx.Exec(`DELETE FROM quarantine WHERE id=?`, id)
		}
		if e == nil {
			e = a.store.done(tx.Commit())
		}
		if e != nil {
			return failed(e)
		}
		a.postOutboxBackground() // only the descriptor's durably retained ciphertext is acknowledged
	}
	dir := filepath.Join(a.home, "opened")
	if err = secfile.EnsureDir(dir); err != nil {
		return failed(err)
	}
	path, err := a.decryptTo(dir, f)
	if err != nil {
		return failed(err)
	}
	defer os.Remove(path)
	part, err := os.Open(path)
	if err != nil {
		return failed(err)
	}
	// Inflate this bounded part once, then admit it in wire order.
	chunk, err := envelope.DecodeHistoryArchivePart(part)
	part.Close()
	if err != nil {
		return failed(err)
	}
	if len(chunk.Entries) != manifest.Count {
		return failed(errors.New("archive count does not match signed manifest"))
	}
	ctx = context.WithValue(ctx, historyArchiveRefreshKey{}, map[string]error{})
	batch := archiveImportBatch{agent: a, job: id, source: source, manifest: manifest, names: make(map[string]bool)}
	batch.prepare()
	for pos < len(chunk.Entries) {
		if err := ctx.Err(); err != nil {
			return false, err
		}
		if len(batch.rows) >= archiveImportBatchSize || len(batch.rows) > 0 && time.Since(batch.start) >= archiveImportBatchAge {
			if err := batch.flush(ctx); err != nil {
				return failed(err)
			}
		}
		if err := batch.authority(a.store.db); err != nil {
			return failed(err)
		}
		entry := chunk.Entries[pos]
		child := entry.Envelope
		admission := archiveImportEntry{batch: &batch, child: child, pos: pos + 1}
		inner, e := envelope.Open(child, a.id, a.Address, source)
		if child.From != env.From || child.To != a.Address || e != nil || envelope.ValidateHistoryArchiveChild(inner) != nil ||
			len(entry.Blobs) > 0 && inner.Sub != envelope.SubGroupProof && inner.Sub != envelope.SubGroupContext {
			// The descriptor is valid, but this child cannot be admitted.
			// The checkpoint can skip it without reserving its untrusted ID.
			batch.add(admission, HistoryItem{})
			pos++
			continue
		}
		admission.hash, e = archiveChildHash(child)
		if e != nil {
			return failed(e)
		}
		openedCtx := context.WithValue(ctx, openedKey{}, opened{child.ID, source, inner})
		var item HistoryItem
		if inner.Sub == envelope.SubHistory && json.Unmarshal([]byte(inner.Body), &item) == nil && archiveBatchable(inner, item) {
			if batch.names[item.ID] || batch.names[item.LID] || batch.names[item.ReplyTo] {
				if err := batch.flush(ctx); err != nil {
					return failed(err)
				}
			}
			seen, e := a.store.seen(child.ID)
			if e != nil {
				return failed(e)
			}
			if !seen {
				admission.stage = true
				stageCtx := context.WithValue(openedCtx, archiveImportEntryKey{}, &admission)
				if e = a.verifyAndStore(stageCtx, child); e != nil && !errors.Is(e, errArchiveSerial) {
					return failed(e)
				}
			}
			if seen || admission.write != nil {
				batch.add(admission, item)
				pos++
				continue
			}
			admission.stage = false
		}
		if err := batch.flush(ctx); err != nil {
			return failed(err)
		}
		for _, blob := range entry.Blobs {
			if e = secfile.EnsureDir(filepath.Dir(a.downloadPath(blob.ID))); e != nil {
				return failed(e)
			}
			if e = secfile.Write(a.downloadPath(blob.ID), blob.CT); e != nil {
				return failed(e)
			}
		}
		seen, e := a.store.seen(child.ID)
		if e != nil {
			return failed(e)
		}
		if !seen {
			entryCtx := context.WithValue(openedCtx, archiveImportEntryKey{}, &admission)
			if e = a.verifyAndStore(entryCtx, child); e != nil && !errors.Is(e, errArchiveAlreadySeen) {
				return failed(e)
			}
		}
		pos++
		if !admission.saved {
			batch.add(admission, HistoryItem{})
		}
	}
	if err := batch.flush(ctx); err != nil {
		return failed(err)
	}
	_, err = a.store.db.Exec(`UPDATE history_archive_jobs SET pos=?,done=?,error='' WHERE id=?`, pos, pos == len(chunk.Entries), id)
	if err != nil {
		return failed(err)
	}
	if conv != "" && pos == len(chunk.Entries) {
		a.postReceiptsBackground() // its release, queued with done (historyPageKeepSchema)
	}
	a.noteStoredChange()
	// This part may hold the proofs, contexts or originals that turns held
	// from another part (a page fetched first) wait for: look again, as the
	// browser does after an import (retryHeld).
	if held, e := a.store.heldForProof(); e == nil && held {
		a.convWork.due(convRetry)
		a.kickNow()
	}
	// Final admissions and cursor are durable. The small completed descriptor
	// remains for idempotent duplicate ACKs; the duplicate chunk can be released.
	if err = os.Remove(a.downloadPath(f.BlobID)); err != nil && !errors.Is(err, os.ErrNotExist) {
		return true, err // the import itself is complete
	}
	return true, nil
}

// Separate coalesced upload and import flows share only durable rows, so one
// blocked upload cannot delay an inbound archive or a live receipt/send.
func (a *Agent) postArchiveBackground(parent context.Context) {
	a.archiveWake(parent, &a.archivePosting, a.archiveStep)
	a.archiveWake(parent, &a.archiveImporting, a.archiveImportStep)
}
func (a *Agent) archiveWake(parent context.Context, p *backgroundPosts, step func(context.Context) (bool, error)) {
	p.Lock()
	defer p.Unlock()
	if p.closed || parent.Err() != nil {
		return
	}
	p.archiveParent = parent
	if p.done != nil {
		p.again = true
		return
	}
	ctx, cancel := context.WithCancel(parent)
	p.cancel, p.done = cancel, make(chan struct{})
	done := p.done
	go func() {
		defer cancel()
		// Retry incomplete jobs only on an existing external wake, never
		// immediately spin on the same unavailable blob or authority proof.
		if p == &a.archiveImporting || p == &a.archivePosting {
			if err := a.store.resetArchiveErrors(ctx, p == &a.archiveImporting); err != nil && ctx.Err() == nil {
				a.Logf("history archive retry: %v", err)
			}
		}
		for {
			more, err := step(ctx)
			if err != nil && ctx.Err() == nil {
				a.Logf("history archive: %v", err)
			}
			p.Lock()
			if (more || p.again) && !p.closed && ctx.Err() == nil {
				p.again = false
				p.Unlock()
				continue
			}
			p.done = nil
			close(done)
			restart := p.again && !p.closed && p.archiveParent != nil && p.archiveParent.Err() == nil
			latest := p.archiveParent
			p.again = false
			p.Unlock()
			if restart {
				a.archiveWake(latest, p, step)
			}
			return
		}
	}()
}

// A reader can retry a failed on-demand page through RequestOlderHistory.
// Background wakes retry only imports that did not come from that request.
const retryableArchiveImport = `done=0 AND error<>'' AND requested=0`
const resetArchiveImportErrors = `UPDATE history_archive_jobs SET error='' WHERE ` + retryableArchiveImport

func (s *store) resetArchiveErrors(ctx context.Context, importing bool) error {
	// Ordinary push wakes usually have no errors to retry. Check on the
	// reader so those wakes don't queue or sync an unnecessary disk write.
	check := `SELECT EXISTS(SELECT 1 FROM history_archive_export_errors)`
	reset := `DELETE FROM history_archive_export_errors`
	if importing {
		check = `SELECT EXISTS(SELECT 1 FROM history_archive_jobs WHERE ` + retryableArchiveImport + `)`
		reset = resetArchiveImportErrors
	}
	var pending bool
	if err := s.db.QueryRowContext(ctx, check).Scan(&pending); err != nil || !pending {
		return err
	}
	_, err := s.db.ExecContext(ctx, reset)
	return err
}
func (a *Agent) stopArchivePosts() {
	for _, p := range []*backgroundPosts{&a.archivePosting, &a.archiveImporting} {
		p.Lock()
		p.closed = true
		done, cancel := p.done, p.cancel
		p.Unlock()
		if cancel != nil {
			cancel()
		}
		if done != nil {
			<-done
		}
	}
}

// Run shutdown cancels and joins transport work while keeping the Agent and
// its durable data available for offline reads and a later Run.
func (a *Agent) joinArchiveRun() {
	for _, p := range []*backgroundPosts{&a.archivePosting, &a.archiveImporting} {
		p.Lock()
		done, cancel := p.done, p.cancel
		p.again = false
		p.Unlock()
		if cancel != nil {
			cancel()
		}
		if done != nil {
			<-done
		}
	}
}
