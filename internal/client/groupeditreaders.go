package client

import (
	"database/sql"
	"encoding/json"
	"errors"
	"slices"

	"filippo.io/age"
	"github.com/misunders2d/agentnet/internal/envelope"
	"github.com/misunders2d/agentnet/internal/identity"
	"github.com/misunders2d/agentnet/internal/protocol"
)

const groupEditReadersSchema = `ALTER TABLE inbox ADD COLUMN edit_readers TEXT;`

const missingGroupEditReaders = "this device lacks authenticated original reader proof for other current members; edit from the device that sent the message"

// Preserve ordinary replicas at the existing ciphertext size limit.
func (a *Agent) sealGroupEditCopy(in *envelope.Inner, recipient age.Recipient) (envelope.Envelope, error) {
	out, err := envelope.Seal(*in, a.id.Sign, recipient)
	if in.EditReaders != nil && errors.Is(err, envelope.ErrMessageTooLarge) {
		in.EditReaders = nil
		return envelope.Seal(*in, a.id.Sign, recipient)
	}
	return out, err
}

func groupEditReaders(members []protocol.GroupMember) []string {
	var readers []string
	for _, member := range members {
		readers = append(readers, member.Admission.Hash())
	}
	slices.Sort(readers)
	return slices.Compact(readers)
}

func ownGroupEditReader(me personRow, sender, recipient identity.Public) bool {
	return me.has(sender.Address, sender.Fingerprint()) && me.roster.Human(sender.Fingerprint()) &&
		me.has(recipient.Address, recipient.Fingerprint()) && me.roster.Human(recipient.Fingerprint())
}

func storeGroupEditReaders(tx *sql.Tx, id string, readers []string) error {
	if readers == nil {
		return nil
	}
	raw, err := json.Marshal(readers)
	if err != nil {
		return err
	}
	_, err = tx.Exec(`UPDATE inbox SET edit_readers=? WHERE id=?`, string(raw), id)
	return err
}

func groupEditReadersIn(q dbq, ref ControlRef) ([]string, error) {
	var raw string
	err := q.QueryRow(`SELECT edit_readers FROM inbox WHERE conv=? AND lid=? AND
		coalesce(verified_by,claimed_fp)=? AND edit_readers IS NOT NULL`, ref.Conv, ref.ID, ref.Fingerprint).Scan(&raw)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	var readers []string
	if json.Unmarshal([]byte(raw), &readers) != nil || !envelope.ValidEditReaders(readers) {
		return nil, errors.New("group: invalid stored edit reader proof")
	}
	return readers, nil
}

// Only the original author republishes their send-time ledger. A selected
// history item or a same-person relay cannot vouch for another original key.
func authoredGroupEditReaders(q dbq, conv string, item HistoryItem) ([]string, error) {
	rows, err := q.Query(`SELECT DISTINCT admission FROM room_turn_readers
		WHERE conv=? AND lid=? AND fingerprint=? ORDER BY admission`, conv, item.LID, item.FromKey)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var readers []string
	for rows.Next() {
		var hash string
		if err := rows.Scan(&hash); err != nil {
			return nil, err
		}
		readers = append(readers, hash)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	if !envelope.ValidEditReaders(readers) || !slices.Contains(readers, item.GroupAdmission) {
		return nil, nil
	}
	return readers, nil
}
