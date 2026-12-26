package client

import (
	"database/sql"
	"encoding/json"
)

// convControls loads the controls of conversation conv, once per logical
// id for copies this device sent, each under its logical id.
// targets, when not nil, narrows them to controls of those target ids (a
// target's whole set of controls, so each resolves exactly as room-wide).
func (s *store) convControls(conv, self, selfFP string, targets ...[]string) ([]controlRow, error) {
	controls, err := convControlsQuery(s.db, conv, self, selfFP, targets...)
	if err != nil || len(targets) > 0 && targets[0] != nil {
		return controls, err // a prompt's candidates: edit statuses are display only
	}
	return s.projectLocalEditStatuses(controls, conv, "")
}

// convControlsQuery loads the controls of conversation conv from q.
func convControlsQuery(q dbq, conv, self, selfFP string, targets ...[]string) ([]controlRow, error) {
	in, out, args := convControlsIn, convControlsOut, []any{conv, self, selfFP, conv}
	if len(targets) > 0 && targets[0] != nil {
		// inbox_ref and outbox_ref, never the conversation index.
		ids, _ := json.Marshal(targets[0])
		in, out = `+conv = ? AND ref_id IN (SELECT value FROM json_each(?))`, `+o.conv = ? AND o.ref_id IN (SELECT value FROM json_each(?))`
		args = []any{conv, string(ids), self, selfFP, conv, string(ids)}
	}
	rows, err := q.Query(convControlsSQL(in, out), args...)
	if err != nil {
		return nil, err
	}
	return scanControls(rows)
}

// convControlsSQL selects the controls matching in (inbox) and out (outbox).
// A whole chat's outbox controls are read through outbox_conv_ref
// (idleLookupSchema), never every outbox row of the chat.
func convControlsSQL(in, out string) string {
	return `SELECT coalesce(lid, id), id, 0, sub, sender, coalesce(verified_by, claimed_fp, ''), ref_id, ref_fp, body, coalesce(received_ms, received_at * 1000), coalesce(pid, ''), coalesce(agent_id, ''), coalesce(origin, ''), coalesce(human,'')
		  FROM inbox WHERE ` + in + ` AND local = 0
		UNION ALL SELECT coalesce(o.lid, o.id), o.id, 1, o.sub, ?, ?, o.ref_id, o.ref_fp, o.body, coalesce(o.created_ms, o.created_at * 1000), coalesce(o.pid, ''), coalesce(o.agent_id, ''), coalesce(o.origin, ''), coalesce(o.human,'')
		  FROM outbox o WHERE ` + out + ` AND o.rowid = (SELECT min(rowid) FROM outbox f WHERE f.conv = o.conv AND f.lid = o.lid)`
}

// convControlsIn and convControlsOut are convControls' filters of a whole chat.
const convControlsIn, convControlsOut = `conv = ? AND ref_id IS NOT NULL`, `o.conv = ? AND o.ref_id IS NOT NULL`

func scanControls(rows *sql.Rows) ([]controlRow, error) {
	defer rows.Close()
	var out []controlRow
	for rows.Next() {
		var r controlRow
		if err := rows.Scan(&r.id, &r.rowID, &r.isOut, &r.sub, &r.author, &r.authorFP, &r.refID, &r.refFP, &r.body, &r.ms, &r.pid, &r.agentID, &r.origin, &r.human); err != nil {
			return nil, err
		}
		out = append(out, r)
	}
	return out, rows.Err()
}

// legacyControlsQuery names each control's peer as device_thread_links does,
// without its four branches, which read every row of the thread twice. The
// received side reads the direct rows (few beside a store's chat controls).
// The sent side starts from rows that refer to another and names that index:
// SQLite otherwise reads every direct sent row, envelopes included.
const legacyControlsQuery = `SELECT i.id, i.id, 0, i.sub, i.sender, coalesce(i.verified_by, i.claimed_fp, ''), i.ref_id, i.ref_fp, i.body, coalesce(i.received_ms, i.received_at * 1000), coalesce(i.pid, ''), coalesce(i.agent_id, ''), coalesce(i.origin, ''), coalesce(i.human,'')
		  FROM inbox i LEFT JOIN device_history_rows h ON h.storage='in' AND h.id=i.id WHERE i.conv IS NULL AND i.ref_id IS NOT NULL AND coalesce(h.peer, i.sender)=?
		UNION ALL SELECT o.id, o.id, 1, o.sub, ?, ?, o.ref_id, o.ref_fp, o.body, coalesce(o.created_ms, o.created_at * 1000), coalesce(o.pid, ''), coalesce(o.agent_id, ''), coalesce(o.origin, ''), coalesce(o.human,'')
		  FROM outbox o INDEXED BY outbox_ref LEFT JOIN device_history_rows h ON h.storage='out' AND h.id=o.id WHERE o.conv IS NULL AND o.ref_id IS NOT NULL AND coalesce(h.peer, o.recipient)=?`

// legacyControlsIn loads the controls of the device thread with peer from q.
func legacyControlsIn(q dbq, peer, self, selfFP string) ([]controlRow, error) {
	rows, err := q.Query(legacyControlsQuery, peer, self, selfFP, peer)
	if err != nil {
		return nil, err
	}
	return scanControls(rows)
}

// legacyDisplayIn resolves edits and retractions on one device message
// (id, fp) in the thread with peer, reading only from q. When cache is
// non-nil, resolved controls per peer are reused across calls in the same
// read transaction.
func legacyDisplayIn(q dbq, cache map[string]map[ControlRef]Controls, id, fp, peer, self, selfFP string) (display, error) {
	if fp == "" {
		return display{}, nil
	}
	var resolved map[ControlRef]Controls
	if cache != nil {
		resolved = cache[peer]
	}
	if resolved == nil {
		rows, err := legacyControlsIn(q, peer, self, selfFP)
		if err != nil {
			return display{}, err
		}
		resolved = resolveControls(rows, legacyAuthority(peer, self, selfFP))
		if cache != nil {
			cache[peer] = resolved
		}
	}
	c := resolved[ControlRef{ID: id, Fingerprint: fp}]
	if !c.Deleted {
		retracted, err := retractedRefChecked(q, "", id, fp)
		if err != nil {
			return display{}, err
		}
		c.Deleted = retracted
	}
	return display{Deleted: c.Deleted, Edited: c.Edited, Text: c.Text}, nil
}

// deviceErasedIn reports whether a direct device message (id, key) was
// erased locally in conv_erased.
func deviceErasedIn(q dbq, key, id string) (bool, error) {
	if key == "" {
		return false, nil
	}
	var erased bool
	err := q.QueryRow(`SELECT EXISTS(SELECT 1 FROM conv_erased WHERE conv='' AND key=? AND lid=?)`, key, id).Scan(&erased)
	return erased, err
}
