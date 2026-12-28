package client

import (
	"bytes"
	"context"
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"slices"
	"strings"
	"sync/atomic"
	"time"

	"github.com/misunders2d/agentnet/internal/envelope"
	"github.com/misunders2d/agentnet/internal/identity"
	"github.com/misunders2d/agentnet/internal/lockfile"
	"github.com/misunders2d/agentnet/internal/protocol"
	"github.com/misunders2d/agentnet/internal/sqlitedb"
)

// Appended independently of the original snapshot position. Existing completed
// jobs get one bounded accepted-row reconciliation; future late history follows
// inbox.arrival, never the old message's timestamp or conversation sort order.
const historyCatchupSchema = `
CREATE TABLE history_catchup(
 device TEXT NOT NULL, fingerprint TEXT NOT NULL, phase TEXT NOT NULL,
 pos TEXT NOT NULL, inbox_ceiling INTEGER NOT NULL, outbox_ceiling INTEGER NOT NULL,
 tail INTEGER NOT NULL, context_pos TEXT NOT NULL DEFAULT '', context_done INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(device,fingerprint));
CREATE TABLE history_copies(
 recipient_fp TEXT NOT NULL,conv TEXT NOT NULL,author TEXT NOT NULL,lid TEXT NOT NULL,
 hash TEXT NOT NULL,carrier TEXT NOT NULL,source_dir TEXT NOT NULL,source_id TEXT NOT NULL,
 PRIMARY KEY(recipient_fp,conv,author,lid));
CREATE TABLE history_deferred(
 recipient_fp TEXT NOT NULL,dir TEXT NOT NULL,id TEXT NOT NULL,
 PRIMARY KEY(recipient_fp,dir,id));
`

type historyCatchupProgress struct {
	context             string
	contextDone         bool
	phase               string
	pos                 historyPos
	inbox, outbox, tail int64
}

type historyDeferredScan struct {
	dir, id string
	done    bool
}

// historyCatchupWork is convWork's own-device catch-up state (under its mu).
type historyCatchupWork struct {
	guestHistoryUpkeep
	historyDeferred map[string]historyDeferredScan
	// historyHeld: deferred refs held at a retained-ledger conflict, by
	// device fingerprint, then "dir/id". The deferred sweep passes over one
	// until its source row or ledger entry changes, or an evidence restart
	// (restartSweeps) asks for one more try. historySeeds counts seeds and
	// historyChecks the held source/ledger checks.
	historyHeld map[string]map[string]*historyLedgerConflict
	sweepMemo   map[string]*historySweepMemo
	// historyGaps: deferred refs whose proof was missing, by device
	// fingerprint, then "dir/id". A restarted sweep passes over one until its
	// chat or a person's record changes (historyGap).
	historyGaps   map[string]map[string]historyGap
	evidenceMark  int64 // view_dirty's mark when evidence was last asked for (historyEvidence)
	resweepDue    bool  // a copy failed for no missing proof: the next ask restarts (resweep)
	grants        grantLook
	historySeeds  atomic.Int64
	historyChecks atomic.Int64
}

// restartSweeps forgets every deferred sweep's place and asks each held
// conflict for one more try: new evidence may end it beyond its two rows.
func (w *historyCatchupWork) restartSweeps() {
	w.historyDeferred = nil
	w.sweepMemo = nil
	for _, refs := range w.historyHeld {
		for _, held := range refs {
			held.retry = true
		}
	}
}

var errHistoryCatchupConflict = errors.New("history logical source differs from its queued copy")

// historyLedgerConflict is a retained-ledger conflict: the ledger already
// holds another hash for this logical copy, so the source's current bytes are
// never copied under it. Bound to the exact source row that met it (dir, id,
// and a digest of that row as read), it defers only the page item that needed
// that source (the source itself or a dependent) as a held ref; the ledger
// entry stays as it is and the rest of the page commits with its cursor.
// Unbound (met while committing), it is a race and retried like one.
type historyLedgerConflict struct {
	conv, author, lid string
	ledger, source    string // the retained and the current copy hash
	dir, id, row      string
	// The last store version at which the watched rows were unchanged.
	// This only suppresses a retry probe, never admission or author checks.
	checkedVersion storeVersion
	versionKnown   bool
	// retry: an evidence restart (restartDeferredHistory) asks for one more
	// try, since a copy's hash can depend on rows besides its source (under
	// convWork.mu). repeat: that try met the very same conflict again, so it
	// is held again without another log line.
	retry, repeat bool
}

// watchKey names the source row and ledger entry a hold watches.
func (c *historyLedgerConflict) watchKey() string {
	return c.dir + "\x00" + c.id + "\x00" + c.row + "\x00" + c.conv + "\x00" + c.author + "\x00" + c.lid + "\x00" + c.ledger
}

func (c *historyLedgerConflict) same(o *historyLedgerConflict) bool {
	return o != nil && c.dir == o.dir && c.id == o.id && c.row == o.row && c.conv == o.conv && c.author == o.author && c.lid == o.lid && c.ledger == o.ledger && c.source == o.source
}

func (c *historyLedgerConflict) Error() string {
	return fmt.Sprintf("%v: retained ledger (source %s/%s, %s/%s)", errHistoryCatchupConflict, c.dir, c.id, c.conv, c.lid)
}

func (c *historyLedgerConflict) Unwrap() error { return errHistoryCatchupConflict }

// historySourceDigest names a source row exactly as read: its key and every
// field the transaction recheck compares.
func historySourceDigest(it historySourceRow) string {
	raw, _ := json.Marshal(it.in)
	sum := sha256.Sum256(append([]byte(it.key+"\x00"), raw...))
	return hex.EncodeToString(sum[:])
}

// bindHistoryConflict binds an unbound ledger conflict to the source row
// whose copy met it. The innermost row (a dependency) binds first.
func bindHistoryConflict(err error, it historySourceRow) {
	var c *historyLedgerConflict
	if errors.As(err, &c) && c.id == "" {
		c.dir, c.id, c.row = it.dir, it.in.ID, historySourceDigest(it)
	}
}

// heldHistoryConflict returns the bound ledger conflict err carries, if any.
func heldHistoryConflict(err error) *historyLedgerConflict {
	var c *historyLedgerConflict
	if errors.As(err, &c) && c.id != "" {
		return c
	}
	return nil
}

// historyConflictChanged reports whether the held source row or its ledger
// entry differs from what the conflict saw: the only evidence that can end it.
// A missing row or entry is a change.
func (a *Agent) historyConflictChanged(dev identity.Public, c *historyLedgerConflict) (bool, error) {
	a.convWork.historyChecks.Add(1)
	current, err := a.ownHistorySourceRows(a.store.db, dev, "dir=? AND id=?", "conv,ms,id", 1, c.dir, c.id)
	if err != nil {
		return false, err
	}
	if len(current) != 1 || historySourceDigest(current[0]) != c.row {
		return true, nil
	}
	var ledger string
	err = a.store.db.QueryRow(`SELECT hash FROM history_copies WHERE recipient_fp=? AND conv=? AND author=? AND lid=?`, dev.Fingerprint(), c.conv, c.author, c.lid).Scan(&ledger)
	if errors.Is(err, sql.ErrNoRows) {
		return true, nil
	}
	if err != nil {
		return false, err
	}
	return ledger != c.ledger, nil
}

// historyStoreFailure is a store error, not missing evidence: it propagates,
// where a proof gap defers its source and verified-invalid input skips it.
func historyStoreFailure(err error) bool {
	var read historyStoreRead
	return errors.As(err, &read) || sqlitedb.Failure(err) || errors.Is(err, sql.ErrConnDone) || errors.Is(err, sql.ErrTxDone)
}

// historyStoreRead is a failed read of stored rows where it ran: a query, or
// a Scan that could not convert a stored value (no SQLite code), so a
// malformed row fails the page instead of deferring as missing proof.
type historyStoreRead struct{ err error }

func (e historyStoreRead) Error() string { return e.err.Error() }
func (e historyStoreRead) Unwrap() error { return e.err }

// storeRead marks err, from a query or scan of stored rows, as a store
// failure. A missing row (sql.ErrNoRows) stays what it is.
func storeRead(err error) error {
	if err == nil || errors.Is(err, sql.ErrNoRows) {
		return err
	}
	return historyStoreRead{err}
}

// historyConvOrder ranks the conversations catch-up copies, most recently
// active first, from each one's newest row on the existing (conv, time)
// indexes: one seek per conversation, never a sort of every message.
func (a *Agent) historyConvOrder() (string, error) {
	rows, err := a.store.db.Query(`SELECT c.id FROM (SELECT id FROM conversations UNION SELECT conv FROM group_context UNION SELECT conv FROM group_proof_roots) c
		ORDER BY max(coalesce((SELECT max(received_ms) FROM inbox WHERE conv=c.id AND local=0),0), coalesce((SELECT max(created_ms) FROM outbox WHERE conv=c.id),0)) DESC, c.id`)
	if err != nil {
		return "", err
	}
	defer rows.Close()
	var ids []string
	for rows.Next() {
		var id string
		if err = rows.Scan(&id); err != nil {
			return "", err
		}
		ids = append(ids, id)
	}
	return strings.Join(ids, ","), rows.Err()
}

// historyLateConvs lists the conversations ranked does not hold yet.
func (a *Agent) historyLateConvs(ranked []string) ([]string, error) {
	order, err := a.historyConvOrder()
	if err != nil {
		return nil, err
	}
	seen := make(map[string]bool, len(ranked))
	for _, id := range ranked {
		seen[id] = true
	}
	var late []string
	for _, id := range historyOrderConvs(order) {
		if !seen[id] {
			late = append(late, id)
		}
	}
	return late, nil
}

func historyOrderConvs(order string) []string {
	if order == "" || order == "," {
		return nil
	}
	return strings.Split(order, ",")
}

// historyPageCopied reports whether every row of a page is already in this
// device's copy ledger: the recent phase sent it moments ago.
func (a *Agent) historyPageCopied(dev identity.Public, page []historySourceRow) (bool, error) {
	if len(page) == 0 {
		return false, nil
	}
	fp := dev.Fingerprint()
	first := page[0]
	var one int
	err := a.store.db.QueryRow(`SELECT 1 FROM history_copies WHERE recipient_fp=? AND conv=? AND author=? AND lid=?`, fp, first.conv, first.key, first.in.LID).Scan(&one)
	if errors.Is(err, sql.ErrNoRows) {
		return false, nil
	}
	if err != nil {
		return false, err
	}

	// New pages usually miss on the first row. Only build a batch after
	// a hit. Keep each probe below SQLite's traditional 999 parameter cap.
	for batch := range slices.Chunk(page[1:], archiveBackfillPage) {
		args := make([]any, 0, 3*len(batch)+1)
		for _, r := range batch {
			args = append(args, r.conv, r.key, r.in.LID)
		}
		query := `WITH source(conv,author,lid) AS (VALUES ` +
			strings.Repeat(`(?,?,?),`, len(batch)-1) + `(?,?,?))
			SELECT EXISTS(SELECT 1 FROM source WHERE NOT EXISTS (
				SELECT 1 FROM history_copies h WHERE h.recipient_fp=?
				AND h.conv=source.conv AND h.author=source.author AND h.lid=source.lid
			))`
		var missing bool
		if err := a.store.db.QueryRow(query, append(args, fp)...).Scan(&missing); err != nil {
			return false, err
		}
		if missing {
			return false, nil
		}
	}
	return true, nil
}

func (a *Agent) historyCatchupState(dev identity.Public) (historyCatchupProgress, error) {
	var p historyCatchupProgress
	var raw string
	err := a.store.db.QueryRow(`SELECT phase,pos,inbox_ceiling,outbox_ceiling,tail,context_pos,context_done FROM history_catchup WHERE device=? AND fingerprint=?`, dev.Address, dev.Fingerprint()).Scan(&p.phase, &raw, &p.inbox, &p.outbox, &p.tail, &p.context, &p.contextDone)
	if errors.Is(err, sql.ErrNoRows) {
		tx, e := a.store.db.Begin()
		if e != nil {
			return p, e
		}
		defer tx.Rollback()
		if e = historyRecoveryCurrent(tx, a.Self(), dev); e != nil {
			return p, e
		}
		if e = tx.QueryRow(`SELECT CAST(v AS INTEGER) FROM config WHERE k='arrival'`).Scan(&p.inbox); e != nil {
			return p, e
		}
		if e = tx.QueryRow(`SELECT coalesce(max(rowid),0) FROM outbox`).Scan(&p.outbox); e != nil {
			return p, e
		}
		p.phase, p.tail = "recent", p.inbox
		data, _ := json.Marshal(p.pos)
		if _, e = tx.Exec(`INSERT INTO history_catchup(device,fingerprint,phase,pos,inbox_ceiling,outbox_ceiling,tail) VALUES(?,?,?,?,?,?,?)`, dev.Address, dev.Fingerprint(), p.phase, string(data), p.inbox, p.outbox, p.tail); e != nil {
			return p, e
		}
		// Once a job enters this narrower path, it must not fall back to legacy
		// agent authority if either device later loses its human role.
		guard, _ := json.Marshal(historyRecoveryDevices{Sender: a.Self(), Reader: dev})
		if _, e = tx.Exec(`INSERT OR IGNORE INTO config(k,v) VALUES(?,?)`, discoveredHistory+dev.Address, string(guard)); e != nil {
			return p, e
		}
		return p, a.store.done(tx.Commit())
	}
	if err != nil {
		return p, err
	}
	if err = json.Unmarshal([]byte(raw), &p.pos); err != nil {
		return p, err
	}
	return p, historyRecoveryCurrent(a.store.db, a.Self(), dev)
}

// The signed original content and exact control target bind a logical copy.
// Recipient ciphertext, receive time and historical group witnesses do not.
func historyCopyHash(c outCopy) (string, error) {
	var item HistoryItem
	if err := decodeStrict([]byte(c.in.Body), &item); err != nil {
		return "", err
	}
	return historyItemDigest(c.in.Conv, item), nil
}

func historyItemDigest(conv string, item HistoryItem) string {
	return historyCopyDigest(historyRef(conv, item).Hash, item.Ref)
}

func historyCopyDigest(content string, ref *envelope.Ref) string {
	data, _ := json.Marshal(struct {
		Content string
		Ref     *envelope.Ref
	}{content, ref})
	sum := sha256.Sum256(data)
	return hex.EncodeToString(sum[:])
}

func historyCopyPresent(q dbq, dev identity.Public, c outCopy) (bool, error) {
	var item HistoryItem
	if err := decodeStrict([]byte(c.in.Body), &item); err != nil {
		return false, err
	}
	return historyCopyPresentHash(q, dev, c, item, historyItemDigest(c.in.Conv, item))
}

func historyCopyPresentHash(q dbq, dev identity.Public, c outCopy, item HistoryItem, hash string) (bool, error) {
	var prior, state, fp, conv, sub, raw, body, carrier string
	err := q.QueryRow(`SELECT h.hash,h.carrier,coalesce(o.state,''),coalesce(o.recipient_fp,''),coalesce(o.conv,''),coalesce(o.sub,''),coalesce(o.envelope,''),coalesce(o.body,'') FROM history_copies h LEFT JOIN outbox o ON o.id=h.carrier AND o.recipient=? WHERE h.recipient_fp=? AND h.conv=? AND h.author=? AND h.lid=?`, dev.Address, dev.Fingerprint(), c.in.Conv, item.FromKey, item.LID).Scan(&prior, &carrier, &state, &fp, &conv, &sub, &raw, &body)
	if errors.Is(err, sql.ErrNoRows) {
		return false, nil
	}
	if err != nil {
		return false, err
	}
	if hash != prior {
		return false, &historyLedgerConflict{conv: c.in.Conv, author: item.FromKey, lid: item.LID, ledger: prior, source: hash}
	}
	if fp != dev.Fingerprint() || conv != c.in.Conv || sub != envelope.SubHistory {
		return false, nil
	}
	var env envelope.Envelope
	if json.Unmarshal([]byte(raw), &env) != nil || env.ID != carrier || env.From != c.env.From || env.To != dev.Address || env.V != envelope.Version2 || env.Kind != envelope.KindMessage {
		return false, nil
	}
	if body != "" {
		held := c
		held.in.Body = body
		var old HistoryItem
		if decodeStrict([]byte(body), &old) != nil || old.FromKey != item.FromKey || old.LID != item.LID {
			return false, nil
		}
		bound, e := historyCopyHash(held)
		if e != nil || bound != hash {
			return false, nil
		}
	}
	// Quarantined means the receiver retained this exact ciphertext. Its
	// normal proof recovery owns reconsideration; a new ID only floods it.
	return state == stateQueued || state == "waiting" || state == "custody" || state == "delivered" || state == "quarantined" || state == archiveStaged || state == archiveAccepted, nil
}

// An already-admitted inbound original keeps its content_hash after redaction.
// This recognizes only existing immutable coverage of that original: no erased
// text is recovered, copied again, or substituted into the retained ledger.
// The strict public comparator still hashes current content and rejects changes.
func historyRedactedSourceCovered(q dbq, dev identity.Public, c outCopy) (bool, error) {
	var item HistoryItem
	if err := decodeStrict([]byte(c.in.Body), &item); err != nil {
		return false, err
	}
	if item.Body != "" || !(item.Kind == envelope.KindMessage && item.Sub == "" || item.Sub == envelope.SubRevision && item.Ref != nil) {
		return false, nil
	}
	id, key := item.LID, item.FromKey
	refID, refKey := "", ""
	if item.Ref != nil {
		refID, refKey = item.Ref.ID, item.Ref.Fingerprint
	}
	if item.Sub == envelope.SubRevision {
		id, key = refID, refKey
	}
	retracted, err := retractedRefChecked(q, c.in.Conv, id, key)
	if err != nil || !retracted {
		return false, err
	}
	var content string
	err = q.QueryRow(`SELECT coalesce(content_hash,'') FROM inbox WHERE id=? AND conv=? AND lid=? AND verified_by=? AND local=0 AND body='' AND kind=? AND coalesce(sub,'')=? AND coalesce(ref_id,'')=? AND coalesce(ref_fp,'')=?`, item.ID, c.in.Conv, item.LID, item.FromKey, item.Kind, item.Sub, refID, refKey).Scan(&content)
	if errors.Is(err, sql.ErrNoRows) {
		return false, nil
	}
	if err != nil {
		return false, err
	}
	if len(content) != sha256.Size*2 {
		return false, nil
	}
	if _, err = hex.DecodeString(content); err != nil {
		return false, nil
	}
	return historyCopyPresentHash(q, dev, c, item, historyCopyDigest(content, item.Ref))
}

func (a *Agent) historyDependencies(it historySourceRow, prepared HistoryItem) ([]historySourceRow, error) {
	var deps []historySourceRow
	witnessed := prepared.ID == it.in.ID && prepared.PID == it.in.PID && prepared.GroupHistory != nil
	if it.in.Sub == envelope.SubEvent {
		ev, e := protocol.ParseParticipationEvent([]byte(it.in.Body))
		if e != nil {
			return nil, e
		}
		if ev.Prev != "" {
			found := false
			// historyCopy already reverified this exact source's witness. Its
			// signed predecessor travels with the copy and stays inert; it does
			// not need a separately installed inbox or live participation row.
			if witnessed {
				for _, candidate := range prepared.GroupHistory.Memberships {
					if candidate.Conv == it.conv && candidate.PID == it.in.PID && candidate.Hash() == ev.Prev {
						found = true
						break
					}
				}
			}
			if !found {
				rows, e := a.historySourceRows(a.store.db, "conv=? AND pid=? AND sub='event'", "ms,id", maxPendingPerConversation+1, it.conv, it.in.PID)
				if e != nil {
					return nil, e
				}
				if len(rows) > maxPendingPerConversation {
					return nil, errTooManyEvents
				}
				for _, row := range rows {
					candidate, e := protocol.ParseParticipationEvent([]byte(row.in.Body))
					if e == nil && candidate.Hash() == ev.Prev {
						deps = append(deps, row)
						found = true
					}
				}
			}
			if !found {
				return nil, ErrGroupContextPending
			}
		}
	}
	// The verified inert witness already carries the exact participation and
	// parent graph. Standalone live-event copies are not prerequisites for a
	// witnessed request/output; exact reply/control dependencies below remain.
	if it.in.PID != "" && it.in.Sub != envelope.SubEvent && !witnessed {
		rows, err := a.historySourceRows(a.store.db, "conv=? AND pid=? AND sub='event'", "ms,id", maxPendingPerConversation+1, it.conv, it.in.PID)
		if err != nil {
			return nil, err
		}
		if len(rows) > maxPendingPerConversation {
			return nil, errTooManyEvents
		}
		deps = append(deps, rows...)
	}
	ref, key := "", ""
	if it.in.Ref != nil {
		ref, key = it.in.Ref.ID, it.in.Ref.Fingerprint
	} else if it.in.ReplyTo != "" {
		ref = it.in.ReplyTo
	}
	if ref != "" {
		// Split id=? and lid=? with +ms,+id so SQLite uses PK and conv_lid
		// indexes instead of walking every row in conv via inbox_history_pick /
		// outbox_history_source.
		seen := map[string]bool{}
		var rows []historySourceRow
		for _, col := range []string{"id", "lid"} {
			filter := "conv=? AND " + col + "=?"
			args := []any{it.conv, ref}
			if key != "" {
				filter += " AND coalesce(verified_by,claimed_fp,'')=?"
				args = append(args, key)
			}
			found, err := a.historySourceRows(a.store.db, filter, "+ms,+id", 2, args...)
			if err != nil {
				return nil, err
			}
			for _, r := range found {
				k := r.dir + "/" + r.in.ID
				if !seen[k] {
					seen[k] = true
					rows = append(rows, r)
				}
			}
		}
		slices.SortFunc(rows, func(a, b historySourceRow) int {
			if a.pos.Ms != b.pos.Ms {
				if a.pos.Ms < b.pos.Ms {
					return -1
				}
				return 1
			}
			return strings.Compare(a.in.ID, b.in.ID)
		})
		if len(rows) > 2 {
			rows = rows[:2]
		}
		if len(rows) == 0 && it.in.Ref != nil {
			return nil, ErrGroupContextPending
		}
		// Reply ancestry is ordering, not admission. The independently verified
		// copy can arrive without an older parent absent from this device, as in
		// browser catch-up. Exact control refs and signed event proofs still wait.
		deps = append(deps, rows...)
	}
	return deps, nil
}

// Dismissals can have several transport carriers but one independently signed
// lifecycle event. Only pure carriers can be substituted; extra payload stays
// attached to its original source and cannot be silently discarded.
func (a *Agent) historyDismissalKey(q dbq, it historySourceRow) (string, error) {
	if it.in.Sub != envelope.SubEvent {
		return "", nil
	}
	ev, err := protocol.ParseParticipationEvent([]byte(it.in.Body))
	if err != nil || ev.Type != protocol.EventDismiss || ev.Conv != it.conv || ev.PID != it.in.PID {
		return "", err
	}
	item, err := a.historySourceItem(q, it)
	if err != nil {
		return "", err
	}
	if item.Kind != envelope.KindMessage || item.Status != "" || (item.Origin != "" && item.Origin != envelope.OriginUI) || item.Emotion != "" || item.AgentID != "" || len(item.Attachments) != 0 || item.Ref != nil || item.Target != nil || item.Human != nil || item.ReceiverRoute != nil || item.Followup != nil || item.ReplyTo != "" || item.Quote != "" || item.Topic != "" || item.TopicEvent != nil || item.TopicDone || item.SendGroup != "" {
		return "", nil
	}
	signed, err := json.Marshal(ev) // includes Sig: event.Hash alone does not.
	return string(signed), err
}

type historyDismissalAlias struct {
	source, canonical historySourceRow
	copy              outCopy
	signed            string
	sourceAdmission   string
}

// One source page, one independent arrival tail page, and one deferred page.
// Deferred refs are swept once per existing external proof/reconnect wake;
// their mere presence never causes immediate retries of unchanged evidence.
func (a *Agent) historyCatchupPage(ctx context.Context, dev identity.Public) (more bool, err error) {
	if err = historyCatchupAuthority(a.store.db, a.Self(), dev); err != nil {
		return false, err
	}
	archive := a.archivesFor(ctx, dev)
	release, err := lockfile.Wait(a.spoolLockPath())
	if err != nil {
		return false, err
	}
	defer release()
	learned := a.convWork.historyPageLimit()
	limit := min(learned, historyPage)
	room, e := syncWindowRoom(a.store.db, dev, archive)
	if e != nil {
		return false, e
	}
	full := room == 0
	if !full {
		limit = min(limit, room)
	}
	p, err := a.historyCatchupState(dev)
	if err != nil {
		return false, err
	}
	var repairMore, repairSeeded bool
	if !full {
		repairMore, repairSeeded, err = a.repairLifecycleHistory(dev)
	}
	if err != nil {
		return false, err
	}
	defer func() { more = more || err == nil && repairMore }()
	a.convWork.mu.Lock()
	if a.convWork.historyDeferred == nil {
		a.convWork.historyDeferred = map[string]historyDeferredScan{}
	}
	if a.convWork.historyHeld == nil {
		a.convWork.historyHeld = map[string]map[string]*historyLedgerConflict{}
	}
	sweep, knownWake := a.convWork.historyDeferred[dev.Fingerprint()]
	held := map[string]*historyLedgerConflict{} // this page's copy; stored on commit
	retryHeld := map[string]bool{}
	for ref, c := range a.convWork.historyHeld[dev.Fingerprint()] {
		held[ref] = c
		retryHeld[ref] = c.retry
	}
	a.convWork.mu.Unlock()
	if repairSeeded {
		sweep, knownWake = historyDeferredScan{}, false
	}
	// An exact change to a held source row or ledger entry is retried: the
	// retry is recorded on the hold once and the deferred sweep restarts
	// once (no reseed), both on commit, then keeps its progress until it
	// reaches the ref.
	// Dependents sharing a conflicting source and ledger entry check it once.
	checked := map[string]bool{}
	var version storeVersion
	var versionKnown bool
	if len(held) != 0 && !repairSeeded {
		version, versionKnown = a.store.idleVersion()
	}
	for ref, c := range held {
		if retryHeld[ref] || repairSeeded {
			retryHeld[ref] = true
			continue
		}
		if versionKnown && c.versionKnown && c.checkedVersion == version {
			continue
		}
		watch := c.watchKey()
		changed, seen := checked[watch]
		if !seen {
			var e error
			if changed, e = a.historyConflictChanged(dev, c); e != nil {
				return false, e
			}
			checked[watch] = changed
		}
		if changed {
			// Recorded on this page's copy of the hold: it is published with
			// the sweep restart only when the page commits, so a failed page
			// leaves both as they were and the next page detects it again.
			retry := *c
			retry.retry = true
			held[ref] = &retry
			retryHeld[ref] = true
			sweep = historyDeferredScan{}
		} else if versionKnown {
			unchanged := *c
			unchanged.checkedVersion = version
			unchanged.versionKnown = true
			held[ref] = &unchanged
		}
	}

	if !knownWake && !full {
		// Failed/expired copies remain eligible on the next existing wake.
		// This schedules exact source refs only; their authority is checked
		// again before any replacement ciphertext is committed. The seed and
		// the context walk's restart commit together and are remembered apart
		// from page progress, so a page that then fails never reseeds.
		if err = a.seedHistoryDeferred(dev, &p); err != nil {
			return false, err
		}
		sweep = historyDeferredScan{}
		a.convWork.mu.Lock()
		if a.convWork.historyDeferred == nil {
			a.convWork.historyDeferred = map[string]historyDeferredScan{}
		}
		a.convWork.historyDeferred[dev.Fingerprint()] = sweep
		a.convWork.mu.Unlock()
	}
	gapMark, err := a.ViewMark() // before anything this page checks is read
	if err != nil {
		return false, err
	}
	before := p
	if p.phase == "older" {
		// A saved ascending cursor cannot bound a descending scan. The
		// copy ledger skips settled originals when the scan restarts.
		p.phase, p.pos = "backfill", historyPos{}
	}
	if (p.phase == "recent" || p.phase == "backfill") && p.pos.Order == "" && !full {
		// Rank the conversations once, most recently active first (MEL-942):
		// the chats a returning device opens first get their pages first.
		// A job saved by an earlier release restarts its walk here; the copy
		// ledger skips what it already sent.
		order, e := a.historyConvOrder()
		if e != nil {
			return false, e
		}
		p.pos = historyPos{Order: order}
		if order == "" {
			p.pos.Order = ","
		}
	}
	// Only row work can be reduced by shrinking a page. Time it directly,
	// excluding job setup, waiting for the writer and the final disk sync.
	// historyTurn still charges the full elapsed time to the next rest.
	started := time.Now()
	var blocked time.Duration
	sourceLimit, ceiling := limit, historyPage
	defer func() {
		elapsed := time.Since(started)
		next := nextHistoryLimit(sourceLimit, ceiling, elapsed, blocked)
		if sourceLimit < learned && elapsed-blocked <= historyPageBudget {
			next = max(next, learned) // the window, not this page's cost, made it small
		}
		a.convWork.historyLimit.Store(int64(next))
	}()
	var items []historySourceRow
	var contextConvs []string
	if !p.contextDone && !full {
		rows, e := a.store.db.Query(`SELECT conv FROM (SELECT conv FROM group_context UNION SELECT conv FROM group_proof_roots) WHERE conv>? ORDER BY conv LIMIT ?`, p.context, limit)
		if e != nil {
			return false, e
		}
		for rows.Next() {
			var conv string
			if e = rows.Scan(&conv); e != nil {
				rows.Close()
				return false, e
			}
			contextConvs = append(contextConvs, conv)
			p.context = conv
		}
		e = rows.Err()
		rows.Close()
		if e != nil {
			return false, e
		}
		p.contextDone = len(contextConvs) < limit
		more = more || !p.contextDone
	}
	var tailCeiling int64
	if err = a.store.db.QueryRow(`SELECT CAST(v AS INTEGER) FROM config WHERE k='arrival'`).Scan(&tailCeiling); err != nil {
		return false, err
	}
	tail, err := a.ownHistorySourceRows(a.store.db, dev, "dir='in' AND arrival>? AND arrival<=?", "arrival", limit, p.tail, tailCeiling)
	if err != nil {
		return false, err
	}
	items = append(items, tail...)
	if len(tail) == limit {
		p.tail = tail[len(tail)-1].arrival
		more = true
	} else {
		p.tail = tailCeiling
	}
	// Visit one bounded newest page per conversation using its existing
	// timestamp index, never repeatedly rank the whole message corpus.
	ranked := historyOrderConvs(p.pos.Order)
	if p.phase == "recent" && !full && p.pos.Window == 0 {
		for conversations := 0; conversations < limit; conversations++ {
			// The next conversation is the next one in the order ranked when
			// the job began: most recently active first.
			if p.pos.Rank >= len(ranked) {
				p.pos = historyPos{Order: p.pos.Order}
				// First show a few rows of every chat. Then fill their recent
				// windows in the same order before any chat's deep history.
				// Stay in recent until all windows commit. A cursor without
				// the optional window hint must still walk every chat in full.
				if archive && !a.eagerHistory && len(ranked) > 1 {
					p.pos.Window = a.historyPageEntries()
				} else {
					p.phase = "backfill"
				}
				break
			}
			next := ranked[p.pos.Rank]
			page, e := a.ownHistorySourceRows(a.store.db, dev, "conv=? AND arrival<=? AND outseq<=?", "ms DESC,id DESC", limit, next, p.inbox, p.outbox)
			if e != nil {
				return false, e
			}
			if len(items) > len(tail) && len(items)-len(tail)+len(page) > limit {
				more = true
				break
			}
			items = append(items, page...)
			p.pos = historyPos{Conv: next, Order: p.pos.Order, Rank: p.pos.Rank + 1}
			// At most one full page, or up to 50 sparse conversations, per pass.
			if len(items)-len(tail) >= limit {
				more = true
				break
			}
			if conversations == limit-1 {
				more = true
			}
		}
	}
	if !full && (p.phase == "backfill" || p.pos.Window > 0) {
		// Only a cold archive scan can grow. The arrival tail, context,
		// recent and deferred reads keep their ordinary page limit.
		if room > historyPage && len(tail) < limit && len(contextConvs) == 0 {
			reserve := len(tail)
			if !sweep.done {
				reserve += limit
			}
			sourceLimit, ceiling = min(learned, room, historyCopyLimit-reserve), archiveBackfillPage
		}
		// Each conversation in rank order, newest to oldest below its recent
		// page. A page the recent phase already copied whole is passed over
		// within this turn instead of spending one (bounded).
		for skips := 0; len(items)-len(tail) < sourceLimit && skips < historyPage; {
			if p.pos.Rank >= len(ranked) {
				if p.pos.Window > 0 {
					// Start deep history after the window copies commit.
					// The exact copy ledger skips the rows already staged.
					p.phase = "backfill"
					p.pos = historyPos{Order: p.pos.Order}
					break
				}
				// A conversation listed after the ranking was taken (a group
				// whose context arrived meanwhile) is walked before finishing.
				late, e := a.historyLateConvs(ranked)
				if e != nil {
					return false, e
				}
				if len(late) == 0 {
					p.phase = "done"
					break
				}
				ranked = append(ranked, late...)
				p.pos.Order = strings.Join(ranked, ",")
			}
			conv := ranked[p.pos.Rank]
			filter, args := "conv=? AND arrival<=? AND outseq<=?", []any{conv, p.inbox, p.outbox}
			if p.pos.Conv == conv {
				filter += " AND (ms,id)<(?,?)"
				args = append(args, p.pos.Ms, p.pos.ID)
			}
			want := sourceLimit - (len(items) - len(tail))
			if p.pos.Window > 0 {
				want = min(want, p.pos.Window)
			}
			page, e := a.ownHistorySourceRows(a.store.db, dev, filter, "ms DESC,id DESC", want, args...)
			if e != nil {
				return false, e
			}
			if len(page) < want || len(page) == p.pos.Window {
				window := p.pos.Window > 0
				p.pos = historyPos{Order: p.pos.Order, Rank: p.pos.Rank + 1}
				if window {
					p.pos.Window = a.historyPageEntries()
				}
			} else {
				last := page[len(page)-1].pos
				p.pos.Conv, p.pos.Ms, p.pos.ID = conv, last.Ms, last.ID
				if p.pos.Window > 0 {
					p.pos.Window -= len(page)
				}
			}
			if len(page) == 0 {
				skips++ // empty chats count against the same budget as settled pages
				continue
			}
			copied, e := a.historyPageCopied(dev, page)
			if e != nil {
				return false, e
			}
			if copied {
				skips++
				continue
			}
			items = append(items, page...)
		}
		if p.phase != "done" {
			more = true
		}
	}
	fromSweep := map[string]bool{}
	if !sweep.done && !full {
		rows, e := a.store.db.Query(`SELECT dir,id FROM history_deferred WHERE recipient_fp=? AND (dir,id)>(?,?) ORDER BY dir,id LIMIT ?`, dev.Fingerprint(), sweep.dir, sweep.id, limit)
		if e != nil {
			return false, e
		}
		var refs []historyDeferredScan
		for rows.Next() {
			var r historyDeferredScan
			if e = rows.Scan(&r.dir, &r.id); e != nil {
				rows.Close()
				return false, e
			}
			refs = append(refs, r)
		}
		e = rows.Err()
		rows.Close()
		if e != nil {
			return false, e
		}
		for _, ref := range refs {
			if ref.dir == "context" {
				contextConvs = append(contextConvs, ref.id)
				sweep = ref
				continue
			}
			key := ref.dir + "/" + ref.id
			fromSweep[key] = true
			if held[key] != nil && !retryHeld[key] {
				sweep = ref // held unchanged: not prepared, staged or copied
				continue
			}
			if stands, e := a.historyGapStands(dev.Fingerprint(), key); e != nil {
				return false, e
			} else if stands {
				sweep = ref
				continue
			}
			source, e := a.ownHistorySourceRows(a.store.db, dev, "dir=? AND id=?", "conv,ms,id", 1, ref.dir, ref.id)
			if e != nil {
				return false, e
			}
			items = append(items, source...)
			sweep = ref
		}
		sweep.done = len(refs) < limit
		more = more || !sweep.done
	}
	var copies []outCopy
	var sources []historySourceRow
	sourceByCopy := map[string]historySourceRow{}
	var deferred []historySourceRow
	batches := map[string][]groupHistoryBatch{}
	var prepared []outCopy
	defer func() { a.releaseGroupCopies(prepared) }()
	var deferredContexts []string
	for _, conv := range contextConvs {
		if _, ok := batches[conv]; ok {
			continue
		}
		batch, e := a.prepareGroupHistoryCarriers(ctx, dev, conv)
		if historyStoreFailure(e) {
			return false, e
		}
		if e != nil {
			deferredContexts = append(deferredContexts, conv)
			continue
		}
		batches[conv] = batch
		for _, b := range batch {
			prepared = append(prepared, b.copies...)
		}
	}
	done := map[string]bool{}
	logical := map[string]string{}
	visiting := map[string]bool{}
	ensureBatch := func(conv string) error {
		if _, ok := batches[conv]; ok {
			return nil
		}
		batch, e := a.prepareGroupHistoryCarriers(ctx, dev, conv)
		if e != nil {
			return historyUnpreparedErr{e}
		}
		batches[conv] = batch
		for _, b := range batch {
			prepared = append(prepared, b.copies...)
		}
		return nil
	}
	var aliases []historyDismissalAlias
	// One bounded read per participation per page, not a scan per carrier.
	dismissalRows := map[string][]historySourceRow{}
	dismissalKeys := map[string]string{}
	dismissalChoices := map[string]historyDismissalAlias{}
	keyFor := func(row historySourceRow) (string, error) {
		id := row.dir + "/" + row.in.ID
		if key, found := dismissalKeys[id]; found {
			return key, nil
		}
		key, err := a.historyDismissalKey(a.store.db, row)
		if err == nil {
			dismissalKeys[id] = key
		}
		return key, err
	}
	admissionFor := func(q dbq, row historySourceRow) (string, error) {
		table := "inbox"
		if row.dir == "out" {
			table = "outbox"
		}
		var stamp string
		err := q.QueryRow("SELECT coalesce(group_admission,'') FROM "+table+" WHERE id=?", row.in.ID).Scan(&stamp)
		return stamp, err
	}
	prep := newHistoryPrepCache()
	verBefore, verOK := a.store.idleVersion()
	a.convWork.mu.Lock()
	memo := a.convWork.sweepMemoFor(dev.Address, dev.Fingerprint(), verBefore, verOK)
	a.convWork.mu.Unlock()
	memoUsed := false
	var queue func(historySourceRow) error
	queue = func(it historySourceRow) (err error) {
		id := it.dir + "/" + it.in.ID
		defer func() {
			bindHistoryConflict(err, it)
			if err != nil && memo != nil && it.in.SendGroup == "" {
				var tl historyTransientLimitErr
				if !errors.As(err, &tl) && !errors.Is(err, errHistoryCatchupConflict) && heldHistoryConflict(err) == nil && !historyStoreFailure(err) {
					memo.markFailed(id, err)
				}
			}
		}()
		if done[id] {
			return nil
		}
		if len(visiting) > 0 && memo != nil {
			if memo.isPresent(id) {
				memoUsed = true
				done[id] = true
				return nil
			}
			if prevErr := memo.failedErr(id); prevErr != nil {
				memoUsed = true
				return prevErr
			}
		}
		if it.in.From == dev.Address && it.key == dev.Fingerprint() {
			if memo != nil && it.in.SendGroup == "" {
				memo.markPresent(id)
			}
			done[id] = true
			return nil
		}
		if via, e := historyVia(a.store.db, it); e != nil {
			return e
		} else if via == dev.Address {
			if memo != nil && it.in.SendGroup == "" {
				memo.markPresent(id)
			}
			done[id] = true // it came here from that device, which holds it
			return nil
		}
		if visiting[id] {
			return historyTransientLimitErr{}
		}
		visiting[id] = true
		defer delete(visiting, id)
		var sourceAdmission string
		if it.in.Sub == envelope.SubEvent {
			var err error
			sourceAdmission, err = admissionFor(a.store.db, it)
			if err != nil {
				return err
			}
		}
		c, e := a.prepareHistorySourceWith(dev, it, prep)
		if errors.Is(e, errGroupHistoricalEndTransport) {
			signed, keyErr := keyFor(it)
			if keyErr != nil {
				return keyErr
			}
			if signed != "" {
				if chosen, found := dismissalChoices[signed]; found {
					if err := queue(chosen.canonical); err != nil {
						return err
					}
					chosen.source = it
					chosen.sourceAdmission = sourceAdmission
					aliases = append(aliases, chosen)
					done[id] = true
					return nil
				}
				scope := it.conv + "/" + it.in.PID
				rows, known := dismissalRows[scope]
				if !known {
					rows, keyErr = a.historySourceRows(a.store.db, "conv=? AND pid=? AND sub='event'", "ms,id", maxPendingPerConversation+1, it.conv, it.in.PID)
					if keyErr != nil {
						return keyErr
					}
					if len(rows) > maxPendingPerConversation {
						return errTooManyEvents
					}
					// Original author first; retained valid forwarders remain
					// a fallback under exactly the same existing source policy.
					var original, forwarded []historySourceRow
					for _, row := range rows {
						ev, parseErr := protocol.ParseParticipationEvent([]byte(row.in.Body))
						if parseErr == nil && row.in.From == ev.Author.Address && row.key == ev.Author.Fingerprint {
							original = append(original, row)
						} else {
							forwarded = append(forwarded, row)
						}
					}
					rows = append(original, forwarded...)
					dismissalRows[scope] = rows
				}
				for _, row := range rows {
					if row.dir == it.dir && row.in.ID == it.in.ID {
						continue
					}
					key, keyErr := keyFor(row)
					if historyStoreFailure(keyErr) {
						return keyErr
					}
					if keyErr != nil || key != signed {
						continue
					}
					canonical, prepareErr := a.prepareHistorySourceWith(dev, row, prep)
					if historyStoreFailure(prepareErr) {
						return prepareErr
					}
					if prepareErr != nil || canonical == nil {
						continue
					}
					if queueErr := queue(row); queueErr != nil {
						if errors.Is(queueErr, errHistoryCatchupConflict) || historyStoreFailure(queueErr) {
							return queueErr
						}
						continue
					}
					covered, coverageErr := historyCopyPresent(a.store.db, dev, *canonical)
					if coverageErr != nil {
						return coverageErr
					}
					if !covered {
						var canonicalItem HistoryItem
						if err := decodeStrict([]byte(canonical.in.Body), &canonicalItem); err != nil {
							return err
						}
						canonicalHash, err := historyCopyHash(*canonical)
						if err != nil {
							return err
						}
						for _, queued := range copies {
							if queued.env.To != dev.Address || queued.recipientFP != dev.Fingerprint() || queued.in.Conv != canonical.in.Conv {
								continue
							}
							var queuedItem HistoryItem
							if err := decodeStrict([]byte(queued.in.Body), &queuedItem); err != nil {
								return err
							}
							if queuedItem.FromKey != canonicalItem.FromKey || queuedItem.LID != canonicalItem.LID {
								continue
							}
							queuedHash, err := historyCopyHash(queued)
							if err != nil {
								return err
							}
							if queuedHash == canonicalHash {
								covered = true
								break
							}
						}
					}
					if !covered {
						continue
					}
					choice := historyDismissalAlias{source: it, canonical: row, copy: *canonical, signed: signed, sourceAdmission: sourceAdmission}
					dismissalChoices[signed] = choice
					aliases = append(aliases, choice)
					done[id] = true
					return nil
				}
			}
		}
		if e != nil {
			return e
		}
		if c == nil {
			// The shared source policy deliberately excludes this row (for
			// example a retraction or previous admission). Missing evidence is
			// an error above; an intentional skip must not become a stuck job.
			done[id] = true
			return nil
		}
		var item HistoryItem
		if e = decodeStrict([]byte(c.in.Body), &item); e != nil {
			return e
		}
		logicalID := it.conv + "/" + item.FromKey + "/" + item.LID
		hash := historyItemDigest(c.in.Conv, item)
		if prior, ok := logical[logicalID]; ok {
			if prior != hash {
				return fmt.Errorf("%w: page logical duplicate", errHistoryCatchupConflict)
			}
			if it.key != item.FromKey {
				if e = ensureBatch(it.conv); e != nil {
					return e
				}
				copies = append(copies, *c)
				sources = append(sources, it)
				sourceByCopy[c.env.ID] = it
			}
			done[id] = true
			return nil
		}
		covered, e := historyRedactedSourceCovered(a.store.db, dev, *c)
		if e != nil {
			return e
		}
		if covered {
			if memo != nil && it.in.SendGroup == "" && item.SendGroup == "" {
				memo.markPresent(id)
			}
			done[id] = true
			return nil
		}
		present, e := historyCopyPresentHash(a.store.db, dev, *c, item, hash)
		if e != nil {
			return e
		}
		if present {
			if it.key != item.FromKey {
				if e = ensureBatch(it.conv); e != nil {
					return e
				}
				// Revalidate this deferred source in the final transaction even
				// when its corrected copy arrived through an equivalent source.
				copies = append(copies, *c)
				sources = append(sources, it)
				sourceByCopy[c.env.ID] = it
			} else if memo != nil && it.in.SendGroup == "" && item.SendGroup == "" {
				memo.markPresent(id)
			}
			done[id] = true
			return nil
		}
		if len(visiting) > 64 {
			return historyTransientLimitErr{}
		}
		if len(copies) >= historyCopyLimit {
			// Dependencies may have spent the remaining budget. This turn
			// made progress, so resume its spill on the next paced turn.
			// A proof gap or cycle alone must still wait for new evidence.
			sweep, more = historyDeferredScan{}, true
			return historyTransientLimitErr{}
		}
		deps, e := a.historyDependencies(it, item)
		if e != nil {
			return e
		}
		for _, dep := range deps {
			if dep.dir == it.dir && dep.in.ID == it.in.ID {
				continue
			}
			if e = queue(dep); e != nil {
				return e
			}
		}
		if !present {
			if e = ensureBatch(it.conv); e != nil {
				return e
			}
			copies = append(copies, *c)
			sources = append(sources, it)
			sourceByCopy[c.env.ID] = it
		}
		logical[logicalID] = hash
		done[id] = true
		return nil
	}
	liveConvs := map[string]bool{}
	for _, it := range items {
		live := false
		if it.dir == "in" && it.arrival > p.inbox {
			var e error
			live, e = historyOriginalArrival(a.store.db, it.dir, it.in.ID)
			if e != nil {
				return false, e
			}
			if full && !live {
				deferred = append(deferred, it)
				// This durable tail ref is new work even if an earlier
				// deferred sweep was already complete.
				sweep = historyDeferredScan{}
				continue
			}
		}
		start := len(copies)
		key := it.dir + "/" + it.in.ID
		if e := queue(it); e != nil {
			if c := heldHistoryConflict(e); c != nil {
				// Defer only this item, held at its exact conflicting source;
				// the retained ledger entry stays and the rest of the page,
				// with its cursor, commits.
				c.repeat = c.same(held[key])
				if !c.repeat {
					a.Logf("history for %s: %s held: %v; retried when that source or its retained copy changes", dev.Address, key, c)
				}
				held[key] = c
				deferred = append(deferred, it)
				continue
			}
			if errors.Is(e, errHistoryCatchupConflict) || historyStoreFailure(e) {
				return false, e // a commit race retries; a store error propagates
			}
			deferred = append(deferred, it) // a proof gap waits for evidence
			var limited historyTransientLimitErr
			var unprepared historyUnpreparedErr
			if errors.As(e, &unprepared) {
				a.convWork.resweep()
			} else if it.in.SendGroup == "" && !errors.As(e, &limited) { // as sweepMemo keeps them
				a.convWork.noteHistoryGap(dev.Fingerprint(), key, &historyGap{conv: it.conv, mark: gapMark})
			}
		} else {
			delete(held, key)
			a.convWork.noteHistoryGap(dev.Fingerprint(), key, nil)
		}
		if live {
			liveConvs[it.conv] = true
			for i := start; i < len(copies); i++ {
				copies[i].live = true
			}
		}
	}
	anyDone := false
	for _, it := range items {
		if done[it.dir+"/"+it.in.ID] {
			anyDone = true
			break
		}
	}
	anyNewDeferred := false
	for _, it := range deferred {
		if !fromSweep[it.dir+"/"+it.in.ID] {
			anyNewDeferred = true
			break
		}
	}
	if len(aliases) == 0 && len(copies) == 0 && len(prepared) == 0 && len(batches) == 0 && !anyDone && !anyNewDeferred && len(deferredContexts) == 0 && len(contextConvs) == 0 && before == p {
		a.noteHistorySweep(dev, sweep, held)
		return more, nil
	}
	if memoUsed {
		if verNow, ok := a.store.version(); !ok || verNow != verBefore {
			a.convWork.mu.Lock()
			a.convWork.sweepMemo = nil
			a.convWork.mu.Unlock()
			return false, fmt.Errorf("%w: store changed during sweep memo", errHistoryCatchupConflict)
		}
	}
	waiting := time.Now()
	tx, err := a.store.db.Begin()
	blocked = time.Since(waiting)
	if err != nil {
		return false, err
	}
	defer tx.Rollback()
	var written int64 // this page's writes are total_changes() past it
	if err = tx.QueryRow(`SELECT total_changes()`).Scan(&written); err != nil {
		return false, err
	}
	if err = historyCatchupAuthority(tx, a.Self(), dev); err != nil {
		return false, err
	}
	if err = a.discoveredHistoryCheck(tx, dev.Address); err != nil {
		return false, err
	}
	// Sources and progress share the transaction with each encrypted copy. A
	// deletion or replacement during preparation cancels this whole page.
	rechecked, err := a.currentHistorySources(tx, dev, sources)
	if err != nil {
		return false, err
	}
	for i, it := range sources {
		current := rechecked[historySourceKey{it.dir, it.in.ID}]
		if current == nil {
			return false, ErrGroupHistoryUnavailable
		}
		raw, _ := json.Marshal(it.in)
		fresh, _ := json.Marshal(current.in)
		if it.key != current.key || !bytes.Equal(raw, fresh) {
			return false, fmt.Errorf("%w: transaction source row", errHistoryCatchupConflict)
		}
		item, e := a.historySourceItem(tx, *current)
		if e != nil {
			return false, e
		}
		var offered HistoryItem
		if e = decodeStrict([]byte(copies[i].in.Body), &offered); e != nil {
			return false, e
		}
		if historyRef(it.conv, item).Hash != historyRef(it.conv, offered).Hash || !sameHistoryRef(item.Ref, offered.Ref) {
			return false, fmt.Errorf("%w: transaction source metadata", errHistoryCatchupConflict)
		}
	}
	var carriers []outCopy
	for _, batch := range batches {
		for _, b := range batch {
			if err = a.checkGroupHistoryBatch(tx, dev, b); err != nil {
				return false, err
			}
			complete, e := a.groupHistoryBatchPresent(tx, dev, b.packet, b.payloads)
			if e != nil {
				return false, e
			}
			if !complete {
				if len(b.copies) == 0 {
					return false, ErrGroupContextPending
				}
				carriers = append(carriers, b.copies...)
			}
		}
	}
	if err = a.checkHistoryCopies(tx, copies); err != nil {
		return false, err
	}
	var freshCopies []outCopy
	var statements txStmts
	if len(copies) > 1 {
		statements = txStmts{}
	}
	for _, c := range copies {
		var item HistoryItem
		if e := decodeStrict([]byte(c.in.Body), &item); e != nil {
			return false, e
		}
		hash := historyItemDigest(c.in.Conv, item)
		present, e := historyCopyPresentHash(tx, dev, c, item, hash)
		if e != nil {
			return false, e
		}
		if !present {
			if _, e = statements.exec(tx, `INSERT INTO history_copies(recipient_fp,conv,author,lid,hash,carrier,source_dir,source_id) VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(recipient_fp,conv,author,lid) DO UPDATE SET carrier=excluded.carrier`, dev.Fingerprint(), c.in.Conv, item.FromKey, item.LID, hash, c.env.ID, sourceByCopy[c.env.ID].dir, sourceByCopy[c.env.ID].in.ID); e != nil {
				return false, e
			}
			freshCopies = append(freshCopies, c)
		}
		if source := sourceByCopy[c.env.ID]; source.key != item.FromKey {
			// Retire only the obsolete transport attribution, atomically with
			// its verified original-author copy. Retained ciphertext stays put.
			if _, e = tx.Exec(`DELETE FROM history_copies WHERE recipient_fp=? AND conv=? AND author=? AND lid=? AND source_dir=? AND source_id=?`, dev.Fingerprint(), c.in.Conv, source.key, item.LID, source.dir, source.in.ID); e != nil {
				return false, e
			}
		}
	}
	for i := range carriers {
		carriers[i].live = liveConvs[carriers[i].in.Conv]
	}
	if archive {
		for i := range carriers {
			if !carriers[i].live {
				carriers[i].state = archiveStaged
			}
		}
		for i := range freshCopies {
			if !freshCopies[i].live {
				freshCopies[i].state = archiveStaged
			}
		}
	}
	if err = insertCopies(tx, append(carriers, freshCopies...)); err != nil {
		return false, err
	}
	for _, c := range carriers {
		for _, att := range c.in.Attachments {
			if _, err = tx.Exec(`INSERT INTO sent_attachments(message_id,blob_id,name,size,sha256) VALUES(?,?,?,?,?)`, c.env.ID, att.Blob.ID, att.Name, att.Size, att.SHA256); err != nil {
				return false, err
			}
		}
		for _, blob := range c.env.Blobs {
			if _, err = tx.Exec(`INSERT INTO uploads(blob_id,message_id,state) VALUES(?,?,?)`, blob.ID, c.env.ID, protocol.BlobUploading); err != nil {
				return false, err
			}
		}
	}
	for _, alias := range aliases {
		stamp, err := admissionFor(tx, alias.source)
		if err != nil {
			return false, err
		}
		if stamp != alias.sourceAdmission {
			return false, errHistoryCatchupConflict
		}
		// Recheck both immutable sources and current canonical authority in
		// the same transaction that creates coverage and retires this ref.
		for _, prior := range []historySourceRow{alias.source, alias.canonical} {
			current, e := a.ownHistorySourceRows(tx, dev, "dir=? AND id=?", "conv,ms,id", 1, prior.dir, prior.in.ID)
			if e != nil {
				return false, e
			}
			if len(current) != 1 {
				return false, ErrGroupHistoryUnavailable
			}
			before, _ := json.Marshal(prior.in)
			after, _ := json.Marshal(current[0].in)
			if prior.key != current[0].key || !bytes.Equal(before, after) {
				return false, errHistoryCatchupConflict
			}
			signed, e := a.historyDismissalKey(tx, current[0])
			if e != nil {
				return false, e
			}
			if signed != alias.signed {
				return false, errHistoryCatchupConflict
			}
		}
		if e := a.checkHistoryCopies(tx, []outCopy{alias.copy}); e != nil {
			return false, e
		}
		present, e := historyCopyPresent(tx, dev, alias.copy)
		if e != nil {
			return false, e
		}
		if !present {
			return false, ErrGroupContextPending
		}
	}
	for _, it := range items {
		if done[it.dir+"/"+it.in.ID] {
			if _, err = tx.Exec(`DELETE FROM history_deferred WHERE recipient_fp=? AND dir=? AND id=?`, dev.Fingerprint(), it.dir, it.in.ID); err != nil {
				return false, err
			}
		}
	}
	for _, it := range deferred {
		if _, err = tx.Exec(`INSERT OR IGNORE INTO history_deferred(recipient_fp,dir,id) VALUES(?,?,?)`, dev.Fingerprint(), it.dir, it.in.ID); err != nil {
			return false, err
		}
	}
	for conv := range batches {
		if _, err = tx.Exec(`DELETE FROM history_deferred WHERE recipient_fp=? AND dir='context' AND id=?`, dev.Fingerprint(), conv); err != nil {
			return false, err
		}
	}
	for _, conv := range deferredContexts {
		if _, err = tx.Exec(`INSERT OR IGNORE INTO history_deferred(recipient_fp,dir,id) VALUES(?,'context',?)`, dev.Fingerprint(), conv); err != nil {
			return false, err
		}
	}
	data, _ := json.Marshal(p.pos)
	old, _ := json.Marshal(before.pos)
	const where = ` WHERE device=? AND fingerprint=? AND phase=? AND pos=? AND tail=? AND context_pos=? AND context_done=?`
	at := []any{dev.Address, dev.Fingerprint(), before.phase, string(old), before.tail, before.context, before.contextDone}
	var n int64
	if before == p {
		// The same place: only check it is still this page's. Rewriting it
		// unchanged marked history progress ("h") and woke the page on every
		// sweep of held deferred rows, though nothing it shows moved.
		err = tx.QueryRow(`SELECT count(*) FROM history_catchup`+where, at...).Scan(&n)
	} else {
		var res sql.Result
		if res, err = tx.Exec(`UPDATE history_catchup SET phase=?,pos=?,tail=?,context_pos=?,context_done=?`+where, append([]any{p.phase, string(data), p.tail, p.context, p.contextDone}, at...)...); err == nil {
			n, err = res.RowsAffected()
		}
	}
	if err != nil {
		return false, err
	}
	if n != 1 {
		return false, fmt.Errorf("history catch-up position changed")
	}
	if p.phase == "done" {
		if _, err = tx.Exec(`UPDATE history_jobs SET state='done',updated_at=? WHERE device=? AND fingerprint=? AND state='running'`, time.Now().Unix(), dev.Address, dev.Fingerprint()); err != nil {
			return false, err
		}
	}
	var total int64
	if err = tx.QueryRow(`SELECT total_changes()`).Scan(&total); err != nil {
		return false, err
	}
	waiting = time.Now()
	if total == written { // nothing written: no commit, so no change to announce
		if err = tx.Rollback(); err != nil {
			return false, err
		}
	} else {
		if err = a.store.done(tx.Commit()); err != nil {
			return false, err
		}
		a.convWork.mu.Lock()
		a.convWork.sweepMemo = nil
		a.convWork.mu.Unlock()
	}
	blocked += time.Since(waiting)
	a.noteHistorySweep(dev, sweep, held)
	committed := map[string]bool{}
	for _, c := range carriers {
		committed[c.in.ID] = true
	}
	kept := prepared[:0]
	for _, c := range prepared {
		if !committed[c.in.ID] {
			kept = append(kept, c)
		}
	}
	prepared = kept
	if len(carriers)+len(freshCopies) > 0 {
		// A live arrival can leave as soon as its copy is durable, while
		// the same sync turn continues with the remaining housekeeping.
		if len(liveConvs) != 0 && a.pacedSync() {
			a.postOutboxBackground()
		}
		a.kickNow()
	}
	return more, nil
}

// historySeedDeferred probes each retained copy's carrier by the state index
// alone (outbox_carrier_state), never reading its envelope. As in
// readMarksPending, +state checks the one matching ID without a seek per state.
const historySeedDeferred = `INSERT OR IGNORE INTO history_deferred(recipient_fp,dir,id) SELECT h.recipient_fp,h.source_dir,h.source_id FROM history_copies h WHERE h.recipient_fp=? AND NOT EXISTS(SELECT 1 FROM outbox o INDEXED BY outbox_carrier_state WHERE o.id=h.carrier AND +o.state IN ('queued','waiting','custody','delivered','quarantined','archive_staged','archive_accepted'))`

// noteHistorySweep remembers a committed page's sweep place and held refs.
func (a *Agent) noteHistorySweep(dev identity.Public, sweep historyDeferredScan, held map[string]*historyLedgerConflict) {
	a.convWork.mu.Lock()
	defer a.convWork.mu.Unlock()
	if a.convWork.historyDeferred == nil {
		a.convWork.historyDeferred = map[string]historyDeferredScan{}
	}
	a.convWork.historyDeferred[dev.Fingerprint()] = sweep
	if a.convWork.historyHeld == nil {
		a.convWork.historyHeld = map[string]map[string]*historyLedgerConflict{}
	}
	if len(held) == 0 {
		delete(a.convWork.historyHeld, dev.Fingerprint())
	} else {
		a.convWork.historyHeld[dev.Fingerprint()] = held
	}
}

// seedHistoryDeferred schedules every source whose retained copy no longer
// has a usable carrier, and restarts the context walk, in one transaction.
func (a *Agent) seedHistoryDeferred(dev identity.Public, p *historyCatchupProgress) error {
	tx, err := a.store.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if _, err = tx.Exec(historySeedDeferred, dev.Fingerprint()); err != nil {
		return err
	}
	res, err := tx.Exec(`UPDATE history_catchup SET context_pos='',context_done=0 WHERE device=? AND fingerprint=? AND context_pos=? AND context_done=?`, dev.Address, dev.Fingerprint(), p.context, p.contextDone)
	if err != nil {
		return err
	}
	if n, e := res.RowsAffected(); e != nil || n != 1 {
		return errors.Join(e, fmt.Errorf("history catch-up position changed"))
	}
	if err = a.store.done(tx.Commit()); err != nil {
		return err
	}
	a.convWork.historySeeds.Add(1)
	p.context, p.contextDone = "", false
	return nil
}

// A replica's new local arrival ordinal is import progress, not a fresh
// conversation turn. Only arrivals original to this device bypass bootstrap.
func historyOriginalArrival(q dbq, storage, id string) (bool, error) {
	if storage == "out" {
		// Replicated outgoing originals are retained in inbox with their
		// original direction metadata; this outbox contains local sends.
		return true, nil
	}
	var replica int
	var via string
	err := q.QueryRow(`SELECT replica,coalesce(via,'') FROM inbox WHERE id=?`, id).Scan(&replica, &via)
	if errors.Is(err, sql.ErrNoRows) {
		return false, nil // the existing source admission handles erased refs
	}
	return replica == 0 && via == "", err
}

func sameHistoryRef(a, b *envelope.Ref) bool {
	if a == nil || b == nil {
		return a == nil && b == nil
	}
	return *a == *b
}

func historyCatchupAuthority(q dbq, self, dev identity.Public) error {
	if err := historyRecoveryCurrent(q, self, dev); err != nil {
		return err
	}
	var n int
	if err := q.QueryRow(`SELECT count(*) FROM history_jobs WHERE device=? AND fingerprint=? AND state IN ('running','done')`, dev.Address, dev.Fingerprint()).Scan(&n); err != nil {
		return err
	}
	if n != 1 {
		return errHistoryRecoveryAuthority
	}
	return nil
}
