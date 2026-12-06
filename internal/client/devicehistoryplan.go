package client

import (
	"database/sql"
	"errors"

	"github.com/misunders2d/agentnet/internal/identity"
	"github.com/misunders2d/agentnet/internal/protocol"
)

// A device history page is prepared on the reader, where reading, projecting
// and sealing its copies holds nobody's writes, and committed in one short
// writer transaction. The commit first checks that nothing the page relied on
// changed since: the device's authority, the own person and revocations
// (continuity_generation), the job's cursor and window, and each original it
// read (erasure, its text, metadata and copy ledger). If anything did, the
// page is prepared again inside the transaction, exactly as one transaction.
type deviceHistoryPlan struct {
	token       string            // continuity_generation when prepared
	job         [2]int64          // older, tail as read (or as created)
	newJob      bool              // no job row yet
	full        bool              // syncWindowFull
	stamps      map[string]string // original id: deviceHistoryStamp
	ops         []deviceHistoryOp // writes, in the page's order
	copies      []outCopy
	older, tail int64
	sweep       historyDeferredScan
	more        bool
	redone      bool
}

// deviceHistoryOp is one write of the page: metadata for row, a copy ledger
// entry (carrier set), or a pending ref added (pending 1) or removed (-1).
type deviceHistoryOp struct {
	row                   *deviceHistoryRow
	pending               int
	storage, id           string
	author, hash, carrier string
}

// deviceHistoryPrepared, set only by tests, runs after a page is prepared on
// the reader and before its writer transaction begins.
var deviceHistoryPrepared func()

// deviceHistoryCommitted, set only by tests, reports whether a committed page
// had to be prepared again inside its transaction.
var deviceHistoryCommitted func(redone bool)

func deviceHistoryCursor(q dbq, dev identity.Public) ([2]int64, error) {
	var job [2]int64
	err := q.QueryRow(`SELECT older,tail FROM device_history_jobs WHERE device=? AND fingerprint=?`, dev.Address, dev.Fingerprint()).Scan(&job[0], &job[1])
	return job, err
}

// deviceHistoryStamp is what a page read about one original id: its stored
// text and author in both directions, its erasure, its history metadata and
// its copy ledger entry for dev, with whether that copy is held. Indexed
// lookups only; a page records it before reading the original itself.
func deviceHistoryStamp(q querier, self, dev identity.Public, id string) (string, error) {
	var stamp string
	err := q.QueryRow(deviceHistoryStampQuery, deviceHistoryStampArgs(self, dev, id)...).Scan(&stamp)
	return stamp, err
}

func deviceHistoryStampArgs(self, dev identity.Public, id string) []any {
	return []any{id, self.Fingerprint(), dev.Fingerprint(), stateNotDelivered, protocol.StateExpired}
}

const deviceHistoryStampQuery = `SELECT json_array(
 (SELECT json_array(body,coalesce(verified_by,claimed_fp,'')) FROM inbox WHERE id=?1),
 (SELECT body FROM outbox WHERE id=?1),
 EXISTS(SELECT 1 FROM conv_erased WHERE conv='' AND key IN (?2,coalesce((SELECT coalesce(verified_by,claimed_fp,'') FROM inbox WHERE id=?1),'')) AND lid=?1),
 (SELECT json_group_array(json_array(storage,recipient,recipient_fp,peer,direction,author_fp,hash)) FROM device_history_rows WHERE storage IN ('in','out') AND id=?1),
 (SELECT json_group_array(json_array(c.author,c.hash,c.carrier,CASE WHEN coalesce(o.state,'') IN ('',?4,?5) THEN coalesce(o.state,'') ELSE 'held' END)) FROM device_history_copies c LEFT JOIN outbox o ON o.id=c.carrier
   WHERE c.recipient_fp=?3 AND c.author IN (?2,coalesce((SELECT coalesce(verified_by,claimed_fp,'') FROM inbox WHERE id=?1),'')) AND c.id=?1))`

// The commit's own statements, prepared once on the writer (storeDB.hot).
const (
	deviceHistoryLedgerUpsert = `INSERT INTO device_history_copies VALUES(?,?,?,?,?) ON CONFLICT(recipient_fp,author,id) DO UPDATE SET carrier=excluded.carrier`
	deviceHistoryPendingAdd   = `INSERT OR IGNORE INTO device_history_pending VALUES(?,?,?)`
	deviceHistoryPendingDrop  = `DELETE FROM device_history_pending WHERE recipient_fp=? AND storage=? AND id=?`
)

// current reports whether p still describes the page in tx.
func (p *deviceHistoryPlan) current(tx *sql.Tx, self, dev identity.Public, stamp *sql.Stmt) (bool, error) {
	var token string
	if err := tx.QueryRow(`SELECT token FROM continuity_generation`).Scan(&token); err != nil || token != p.token {
		return false, err
	}
	job, err := deviceHistoryCursor(tx, dev)
	if errors.Is(err, sql.ErrNoRows) {
		if !p.newJob {
			return false, nil
		}
	} else if err != nil || p.newJob || job != p.job {
		return false, err
	}
	if full, err := syncWindowFull(tx, dev); err != nil || full != p.full {
		return false, err
	}
	for id, was := range p.stamps {
		var now string
		var err error
		if stamp != nil {
			err = tx.Stmt(stamp).QueryRow(deviceHistoryStampArgs(self, dev, id)...).Scan(&now)
		} else {
			now, err = deviceHistoryStamp(tx, self, dev, id)
		}
		if err != nil || now != was {
			return false, err
		}
	}
	return true, nil
}

func (a *Agent) deviceHistoryPageLocked(dev identity.Public, archive bool) (bool, error) {
	// Reuse the existing external-evidence sweep. One bounded page per turn;
	// unchanged pending rows do not wake another completed sweep.
	a.convWork.mu.Lock()
	if a.convWork.historyDeferred == nil {
		a.convWork.historyDeferred = map[string]historyDeferredScan{}
	}
	sweep := a.convWork.historyDeferred["direct/"+dev.Fingerprint()]
	a.convWork.mu.Unlock()
	// Reads on the reader may straddle a commit. Whatever went wrong there,
	// including a page with nothing to do, is decided again in the transaction.
	p, err := a.prepareDeviceHistoryPage(a.store.db, dev, sweep, true)
	if err != nil {
		p = nil
	}
	if deviceHistoryPrepared != nil {
		deviceHistoryPrepared()
	}
	// Prepared outside the transaction: the writer is one connection.
	hot := [4]*sql.Stmt{a.store.db.hot(deviceHistoryStampQuery), a.store.db.hot(deviceHistoryMetadataUpsert), a.store.db.hot(deviceHistoryLedgerUpsert), a.store.db.hot(deviceHistoryPendingAdd)}
	drop := a.store.db.hot(deviceHistoryPendingDrop)
	tx, err := a.store.db.Begin()
	if err != nil {
		return false, err
	}
	defer tx.Rollback()
	if err = historyRecoveryCurrent(tx, a.Self(), dev); err != nil {
		return false, err
	}
	if err = currentDeliveryRecipient(tx, dev.Address, dev.Fingerprint()); err != nil {
		return false, err
	}
	ok := p != nil
	if ok {
		if ok, err = p.current(tx, a.Self(), dev, hot[0]); err != nil {
			return false, err
		}
	}
	if !ok {
		if p, err = a.prepareDeviceHistoryPage(tx, dev, sweep, false); err != nil || p == nil {
			return false, err
		}
		p.redone = true
	}
	if p.newJob {
		if _, err = tx.Exec(`INSERT INTO device_history_jobs VALUES(?,?,?,?)`, dev.Address, dev.Fingerprint(), p.job[0], p.job[1]); err != nil {
			return false, err
		}
	}
	fp := dev.Fingerprint()
	for _, op := range p.ops {
		switch {
		case op.row != nil:
			err = storeDeviceHistoryMetadata(tx, *op.row, hot[1])
		case op.carrier != "":
			_, err = execHot(tx, hot[2], deviceHistoryLedgerUpsert, fp, op.author, op.id, op.hash, op.carrier)
		case op.pending > 0:
			_, err = execHot(tx, hot[3], deviceHistoryPendingAdd, fp, op.storage, op.id)
		default:
			_, err = execHot(tx, drop, deviceHistoryPendingDrop, fp, op.storage, op.id)
		}
		if err != nil {
			return false, err
		}
	}
	if archive {
		for i := range p.copies {
			if !p.copies[i].live {
				p.copies[i].state = archiveStaged
			}
		}
	}
	if err = insertCopies(tx, p.copies); err != nil {
		return false, err
	}
	if _, err = tx.Exec(`UPDATE device_history_jobs SET older=?,tail=? WHERE device=? AND fingerprint=?`, p.older, p.tail, dev.Address, fp); err != nil {
		return false, err
	}
	if err = a.store.done(tx.Commit()); err != nil {
		return false, err
	}
	a.convWork.mu.Lock()
	a.convWork.historyDeferred["direct/"+fp] = p.sweep
	a.convWork.mu.Unlock()
	if deviceHistoryCommitted != nil {
		deviceHistoryCommitted(p.redone)
	}
	return p.more, nil
}
