package client

import (
	"database/sql"
	"encoding/json"
	"errors"

	"github.com/misunders2d/agentnet/internal/envelope"
	"github.com/misunders2d/agentnet/internal/protocol"
)

const guestHistoryRecoveryScan = "guest-history-invalid-recovery-v1"

// recoverRefusedGuestHistory looks once, locally and in pages, at the history
// copies an earlier program refused from this person's own human devices, and
// sends those of a guest's chat to the ordinary proof retry. Test builds of
// guestHistoryRelease made before guest history carry the same version, so they
// can be sent copies they refuse for good. Nothing is admitted here, no other
// refusal is touched, and what its person dismissed stays dismissed.
func (a *Agent) recoverRefusedGuestHistory() error {
	tx, err := a.store.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	var done string
	if err = tx.QueryRow(`SELECT v FROM config WHERE k=?`, guestHistoryRecoveryScan).Scan(&done); err == nil {
		return nil
	} else if !errors.Is(err, sql.ErrNoRows) {
		return err
	}
	me, ok, err := scanPersonIn(tx, "state = ?", personSelf)
	if err != nil {
		return err
	}
	type held struct{ id, sender, raw string }
	reopened := false
	for after := ""; ok; {
		rows, err := tx.Query(`SELECT id,sender,envelope FROM quarantine WHERE reason=? AND notice_archived=0 AND copy_of='' AND id>?
			AND sender IN (SELECT address FROM person_devices WHERE person=?) ORDER BY id LIMIT ?`, reasonInvalid, after, me.info.Person, proofPage)
		if err != nil {
			return err
		}
		var page []held
		for rows.Next() {
			var h held
			if err = rows.Scan(&h.id, &h.sender, &h.raw); err != nil {
				break
			}
			page = append(page, h)
		}
		if err = errors.Join(err, rows.Err(), rows.Close()); err != nil {
			return err
		}
		if len(page) == 0 {
			break
		}
		after = page[len(page)-1].id
		for _, h := range page {
			if guest, err := a.refusedGuestHistory(tx, me, h.id, h.sender, []byte(h.raw)); err != nil {
				return err
			} else if !guest {
				continue
			}
			if _, err = tx.Exec(`UPDATE quarantine SET reason=? WHERE id=? AND reason=?`, reasonProof, h.id, reasonInvalid); err != nil {
				return err
			}
			reopened = true
		}
	}
	if _, err = tx.Exec(`INSERT INTO config(k,v) VALUES(?,'1')`, guestHistoryRecoveryScan); err != nil {
		return err
	}
	if err = a.store.done(tx.Commit()); err != nil {
		return err
	}
	if reopened {
		a.convWork.due(convRetry)
	}
	return nil
}

// refusedGuestHistory reports whether a held envelope is a history copy, from
// this person's current human device, of a conversation they are no member of.
func (a *Agent) refusedGuestHistory(q dbq, me personRow, id, from string, raw []byte) (bool, error) {
	var env envelope.Envelope
	if json.Unmarshal(raw, &env) != nil || env.ID != id || env.From != from || env.To != a.Address {
		return false, nil
	}
	sender, listed := me.device(from)
	if !listed || guestHistoryDevices(q, sender, a.Self()) != nil {
		return false, nil
	}
	in, err := envelope.Open(env, a.id, a.Address, sender)
	if err != nil || in.Sub != envelope.SubHistory || !in.Replica {
		return false, nil
	}
	root, err := protocol.ParseConvRoot(in.Root)
	if err != nil || root.ID() != in.Conv {
		return false, nil
	}
	if externalDM(root) {
		_, member := root.Member(me.info.Person)
		return !member, nil
	}
	var item HistoryItem
	if root.Kind != protocol.ConvKindGroup || json.Unmarshal([]byte(in.Body), &item) != nil ||
		item.Human == nil && item.Sub != envelope.SubEvent && item.Sub != envelope.SubExcerpt {
		return false, nil
	}
	member, _, err := groupMemberHere(q, in.Conv, me)
	return !member, err
}
