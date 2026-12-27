package client

import (
	"context"
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"errors"
	"time"

	"github.com/misunders2d/agentnet/internal/envelope"
	"github.com/misunders2d/agentnet/internal/identity"
)

// An older own-device producer (v0.8.11–v0.8.13 history catch-up) re-sends a
// held sync record under fresh envelope IDs every time it wakes: hundreds of
// copies of a few records. Each copy keeps its own quarantine row, so its
// exact ciphertext, receive deduplication and truthful quarantined receipt
// are unchanged. While the row it copies is held, a copy is neither a notice
// nor checked on its own; once that row leaves, each copy is checked again.
const heldCopySchema = `
ALTER TABLE quarantine ADD COLUMN copy_key TEXT NOT NULL DEFAULT '';
ALTER TABLE quarantine ADD COLUMN copy_of TEXT NOT NULL DEFAULT '';
CREATE INDEX quarantine_copy_key ON quarantine(sender,copy_key) WHERE copy_key<>'';
CREATE INDEX quarantine_copy_of ON quarantine(copy_of) WHERE copy_of<>'';
`

// heldOwnRow is the SQL condition (on quarantine q) for a row checked and
// shown for itself: not a copy, or a copy whose held row has left.
const heldOwnRow = `(q.copy_of='' OR NOT EXISTS(SELECT 1 FROM quarantine h WHERE h.id=q.copy_of))`

// heldCopyKey identifies a verified history or device-history carrier by
// its sender, verified key and exact inner content without the transport
// identity (envelope ID, carrier LID, TS). The logical record is inside the
// body, so equal keys are one record sent again. Other envelopes return "":
// two equal ordinary turns are two messages.
func heldCopyKey(env envelope.Envelope, in envelope.Inner, sender identity.Public) string {
	if !in.Replica || in.Sub != envelope.SubHistory && in.Sub != envelope.SubDeviceHistory {
		return ""
	}
	in.ID, in.LID, in.TS = "", "", 0
	b, err := json.Marshal(struct {
		From, Key string
		Inner     envelope.Inner
	}{env.From, sender.Fingerprint(), in})
	if err != nil {
		return ""
	}
	sum := sha256.Sum256(b)
	return hex.EncodeToString(sum[:])
}

// holdOpened is the one hold of an envelope that opened under sender's key
// (admitConv, admitControl): it records the logical record env carries
// (heldLogicalKey), settles an exact re-sent copy (heldCopyKey) into the
// first held row of its record, and logs only a change of hold state.
func (a *Agent) holdOpened(ctx context.Context, what string, env envelope.Envelope, in envelope.Inner, sender identity.Public, reason, why string) error {
	of, changed, err := a.store.holdCopyWithEntry(ctx, env, heldCopyKey(env, in, sender), heldLogicalKey(in, sender.Fingerprint()), reason, why, relayIngress(ctx, env.ID))
	if err == nil {
		a.logHold(what, env, reason, why, of, changed)
	}
	return err
}

// holdCopy quarantines env with reason, or changes why it is held, and
// settles a keyed copy (heldCopyKey) into the first held row of the same
// record, reason and code. logical is the record env carries
// (heldLogicalKey), "" when the caller does not know it: a row keeps the
// one recorded, and a proof retry records it for rows held before. A hidden
// notice stays hidden while the copy keeps waiting for proof, even on
// another precise cause (all were one code before); a changed refusal or
// any other reason shows it again. It reports whether the hold state
// changed (a new row, another reason or code) and the row this one is a
// copy of. Only a change is signalled to the UI: an unchanged recheck
// changes nothing shown, and writes nothing: a rewritten row marks every chat
// changed (viewdirty.go), and the page then reads them all again.
func (s *store) holdCopy(env envelope.Envelope, key, logical, reason, why string, relay ...bool) (of string, changed bool, err error) {
	return s.holdCopyWithEntry(context.Background(), env, key, logical, reason, why, len(relay) > 0 && relay[0])
}

func (s *store) holdCopyWithEntry(ctx context.Context, env envelope.Envelope, key, logical, reason, why string, marked bool) (of string, changed bool, err error) {
	entry := archiveEntry(ctx, env.ID)
	raw, _ := json.Marshal(env)
	code := heldFailureCode(reason, why)
	tx, err := entry.begin(ctx, s)
	if err != nil {
		return "", false, err
	}
	defer tx.Rollback()
	var oldReason, oldCode, oldLogical string
	switch err = tx.QueryRow(`SELECT reason,detail_code,logical FROM quarantine WHERE id=?`, env.ID).Scan(&oldReason, &oldCode, &oldLogical); {
	case errors.Is(err, sql.ErrNoRows):
		changed = true
	case err != nil:
		return "", false, err
	default:
		changed = oldReason != reason || oldCode != code
	}
	named := logical != "" && logical != oldLogical // the notice now names its record
	// A blocked person's message is never offered for review: its notice is
	// archived in the same write, so no view or count sees it in between.
	quiet := reason == reasonBlocked
	if _, err = tx.Exec(`INSERT INTO quarantine(id, sender, reason, envelope, received_at, detail_code, copy_key, logical,relay_ingress,notice_archived) VALUES(?, ?, ?, ?, ?, ?, ?, ?,?,?)
		ON CONFLICT(id) DO UPDATE SET reason = excluded.reason, detail_code = excluded.detail_code,
		relay_ingress = CASE WHEN quarantine.envelope=excluded.envelope THEN max(quarantine.relay_ingress,excluded.relay_ingress) ELSE quarantine.relay_ingress END,
		copy_key = CASE WHEN excluded.copy_key<>'' THEN excluded.copy_key ELSE quarantine.copy_key END,
		logical = CASE WHEN excluded.logical<>'' THEN excluded.logical ELSE quarantine.logical END,
		notice_archived = CASE WHEN excluded.notice_archived=1 THEN 1 WHEN quarantine.reason=excluded.reason AND (excluded.reason='proof_pending' OR quarantine.detail_code=excluded.detail_code) THEN quarantine.notice_archived ELSE 0 END
		WHERE quarantine.reason<>excluded.reason OR quarantine.detail_code<>excluded.detail_code
		OR quarantine.envelope=excluded.envelope AND quarantine.relay_ingress<excluded.relay_ingress
		OR excluded.copy_key<>'' AND quarantine.copy_key<>excluded.copy_key
		OR excluded.logical<>'' AND quarantine.logical<>excluded.logical
		OR quarantine.notice_archived<excluded.notice_archived`,
		env.ID, env.From, reason, string(raw), time.Now().Unix(), code, key, logical, marked, quiet); err != nil {
		return "", false, err
	}
	moved := false
	if key != "" {
		if of, moved, err = settleHeldCopy(tx, env.ID, env.From, key, reason, code); err != nil {
			return "", false, err
		}
	}
	if err = entry.commit(tx); err == nil && (changed || moved || named) {
		s.changed()
	}
	return of, changed, err
}

// settleHeld keys a row held before keys existed and reports the row it is
// a copy of; "" means it is checked for itself. A copy whose record left the
// quarantine (most often admitted) is checked once on its own: a duplicate
// of a stored record is then acknowledged, one held again settles anew.
func (s *store) settleHeld(id, sender, key string) (string, error) {
	tx, err := s.db.Begin()
	if err != nil {
		return "", err
	}
	defer tx.Rollback()
	var reason, code, of string
	if err = tx.QueryRow(`SELECT reason,detail_code,copy_of FROM quarantine WHERE id=?`, id).Scan(&reason, &code, &of); errors.Is(err, sql.ErrNoRows) || of != "" {
		return "", nil
	} else if err != nil {
		return "", err
	}
	if _, err = tx.Exec(`UPDATE quarantine SET copy_key=?1 WHERE id=?2 AND copy_key<>?1`, key, id); err != nil {
		return "", err
	}
	of, moved, err := settleHeldCopy(tx, id, sender, key, reason, code)
	if err != nil {
		return "", err
	}
	if err = tx.Commit(); err == nil && moved {
		s.changed()
	}
	return of, err
}

// heldCopiesFreed reports whether id left the quarantine while copies of
// its record are still held there: they are due for their own check.
func (s *store) heldCopiesFreed(id string) bool {
	var freed bool
	s.db.QueryRow(`SELECT NOT EXISTS(SELECT 1 FROM quarantine WHERE id=?) AND EXISTS(SELECT 1 FROM quarantine WHERE copy_of=? AND copy_of<>'')`, id, id).Scan(&freed)
	return freed
}

// settleHeldCopy points every row of one record (sender, key, reason and
// code) that is checked for itself, id included, and their copies at the
// first stored of them, so a record has one such row however its copies
// arrived, and a later copy never replaces a notice the person archived.
func settleHeldCopy(tx *sql.Tx, id, sender, key, reason, code string) (rep string, moved bool, err error) {
	rows, err := tx.Query(`SELECT id FROM quarantine q WHERE sender=? AND copy_key=? AND copy_key<>'' AND reason=? AND detail_code=? AND (id=? OR `+heldOwnRow+`) ORDER BY rowid`, sender, key, reason, code, id)
	if err != nil {
		return "", false, err
	}
	var own []string
	for rows.Next() {
		var r string
		if err = rows.Scan(&r); err != nil {
			rows.Close()
			return "", false, err
		}
		own = append(own, r)
	}
	if err = errors.Join(rows.Err(), rows.Close()); err != nil {
		return "", false, err
	}
	if len(own) == 0 {
		return "", false, sql.ErrNoRows
	}
	rep, moved = own[0], len(own) > 1
	for _, r := range own[1:] {
		if _, err = tx.Exec(`UPDATE quarantine SET copy_of=? WHERE id=? OR copy_of=? AND copy_of<>''`, rep, r, r); err != nil {
			return "", false, err
		}
	}
	res, err := tx.Exec(`UPDATE quarantine SET copy_of='' WHERE id=? AND copy_of<>''`, rep)
	if err != nil {
		return "", false, err
	}
	if n, _ := res.RowsAffected(); n > 0 {
		moved = true
	}
	if rep == id {
		return "", moved, nil
	}
	return rep, moved, nil
}

// logHold logs a hold only when its state changed: an unchanged recheck of
// the same failure is silent (it was one journal line per row per pass).
func (a *Agent) logHold(what string, env envelope.Envelope, reason, why, of string, changed bool) {
	switch {
	case !changed:
	case of != "":
		a.Logf("%s %s from %s held (%s): the same record as held %s", what, env.ID, env.From, reason, of)
	default:
		a.Logf("%s %s from %s held (%s): %s", what, env.ID, env.From, reason, why)
	}
}
