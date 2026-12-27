package client

import (
	"database/sql"
	"strconv"

	"github.com/misunders2d/agentnet/internal/protocol"
)

func (s *store) applyReceipt(r protocol.ReceiptEvent) error {
	_, err := s.applyReceiptPage([]protocol.ReceiptEvent{r})
	return err
}

// applyReceiptPage commits the rows and cursor together. Replays never
// downgrade a final state and unknown copies still advance the stream.
func (s *store) applyReceiptPage(page []protocol.ReceiptEvent) (resumes bool, err error) {
	if len(page) == 0 {
		return false, nil
	}
	tx, err := s.db.Begin()
	if err != nil {
		return false, err
	}
	defer tx.Rollback()
	for _, receipt := range page {
		if !resumes {
			if err = tx.QueryRow(`SELECT EXISTS(SELECT 1 FROM outbox WHERE id=? AND (sub IN `+syncSubs+` AND state IN ('queued','custody') OR coalesce(sub,'')='' AND ref_id IS NULL))`, receipt.ID).Scan(&resumes); err != nil {
				return false, err
			}
		}
		if err = updateReceipt(tx, receipt); err != nil {
			return false, err
		}
	}
	_, err = tx.Exec(`INSERT INTO config(k,v) VALUES('receipt_cursor',?) ON CONFLICT(k) DO UPDATE SET v=excluded.v`, strconv.FormatInt(page[len(page)-1].Seq, 10))
	if err != nil {
		return false, err
	}
	if err = s.done(tx.Commit()); err != nil {
		return false, err
	}
	return resumes, nil
}

func updateReceipt(tx *sql.Tx, r protocol.ReceiptEvent) error {
	// Only ordinary question/task rows track pre-network handover. Their
	// zero marker proves never sent; untracked carriers cannot make that
	// claim. A lifecycle-ended row may accept late relay proof only when
	// handover was possible, while arbitrary final rows remain final.
	_, err := tx.Exec(`UPDATE outbox SET state=?, error=NULL WHERE id=? AND
	 (state IN ('custody','queued') OR
	  (state='not_delivered' AND ? IN ('delivered','expired','quarantined') AND
	   ((send_stopped=1 AND coalesce(handover_started,1)=1) OR
	    (error IN (?,?) AND (coalesce(handover_started,1)=1 OR NOT
	     (coalesce(kind,'') IN ('question','task') AND coalesce(sub,'')=''))))) OR
	  (state='quarantined' AND ?='delivered'))`, r.State, r.ID, r.State,
		"not delivered: the recipient was permanently removed from this workspace",
		"not delivered: that exact device is no longer part of this person", r.State)
	if err != nil {
		return err
	}
	if r.State == protocol.StateDelivered {
		// The descriptor ACK proves durable chunk retention, not completion
		// of its child imports. Retire these rows from pending window scans.
		if _, err = tx.Exec(`UPDATE outbox SET state=?,error=NULL WHERE state IN (?,?) AND id IN (SELECT child FROM history_archive_entries WHERE manifest=?) AND EXISTS(SELECT 1 FROM outbox WHERE id=? AND sub='history-archive' AND state='delivered')`, archiveAccepted, archiveStaged, stateNotDelivered, r.ID, r.ID); err != nil {
			return err
		}
	}
	return nil
}

func (a *Agent) decodeReceipt(data string) (protocol.ReceiptEvent, bool) {
	var receipt protocol.ReceiptEvent
	if err := decodeStrict([]byte(data), &receipt); err != nil || !protocol.ValidID(receipt.ID) || receipt.Seq <= 0 || (receipt.State != protocol.StateDelivered && receipt.State != protocol.StateQuarantined && receipt.State != protocol.StateExpired) {
		a.Logf("invalid receipt event ignored")
		return receipt, false
	}
	return receipt, true
}

func (a *Agent) receiveReceiptPage(page []protocol.ReceiptEvent) error {
	resumes, err := a.store.applyReceiptPage(page)
	if err != nil {
		return err
	}
	for _, receipt := range page {
		switch receipt.State {
		case protocol.StateDelivered:
			if err := a.releaseAcceptedArchiveSpool(receipt.ID); err != nil {
				return err
			}
		case protocol.StateExpired: // perhaps a history copy: a quiet connection asks for no sweep
			a.convWork.resweep()
			a.convWork.due(convRetry)
			resumes = true
		}
	}
	if resumes {
		a.convWork.due(convHistory)
		a.kickNow()
	}
	return nil
}
