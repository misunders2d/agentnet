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
	in, out, args := convControlsIn, convControlsOut, []any{conv, self, selfFP, conv}
	if len(targets) > 0 && targets[0] != nil {
		// inbox_ref and outbox_ref, never the conversation index.
		ids, _ := json.Marshal(targets[0])
		in, out = `+conv = ? AND ref_id IN (SELECT value FROM json_each(?))`, `+o.conv = ? AND o.ref_id IN (SELECT value FROM json_each(?))`
		args = []any{conv, string(ids), self, selfFP, conv, string(ids)}
	}
	rows, err := s.db.Query(convControlsSQL(in, out), args...)
	if err != nil {
		return nil, err
	}
	controls, err := scanControls(rows)
	if err != nil || len(targets) > 0 && targets[0] != nil {
		return controls, err // a prompt's candidates: edit statuses are display only
	}
	return s.projectLocalEditStatuses(controls, conv, "")
}

// convControlsSQL selects the controls matching in (inbox) and out (outbox).
// A whole chat's outbox controls are read through outbox_conv_ref
// (idleLookupSchema), never every outbox row of the chat.
func convControlsSQL(in, out string) string {
	return `SELECT coalesce(lid, id), sub, sender, coalesce(verified_by, claimed_fp, ''), ref_id, ref_fp, body, coalesce(received_ms, received_at * 1000), coalesce(pid, ''), coalesce(agent_id, ''), coalesce(origin, ''), coalesce(human,'')
		  FROM inbox WHERE ` + in + ` AND local = 0
		UNION ALL SELECT coalesce(o.lid, o.id), o.sub, ?, ?, o.ref_id, o.ref_fp, o.body, coalesce(o.created_ms, o.created_at * 1000), coalesce(o.pid, ''), coalesce(o.agent_id, ''), coalesce(o.origin, ''), coalesce(o.human,'')
		  FROM outbox o WHERE ` + out + ` AND o.rowid = (SELECT min(rowid) FROM outbox f WHERE f.conv = o.conv AND f.lid = o.lid)`
}

// convControlsIn and convControlsOut are convControls' filters of a whole chat.
const convControlsIn, convControlsOut = `conv = ? AND ref_id IS NOT NULL`, `o.conv = ? AND o.ref_id IS NOT NULL`

func scanControls(rows *sql.Rows) ([]controlRow, error) {
	defer rows.Close()
	var out []controlRow
	for rows.Next() {
		var r controlRow
		if err := rows.Scan(&r.id, &r.sub, &r.author, &r.authorFP, &r.refID, &r.refFP, &r.body, &r.ms, &r.pid, &r.agentID, &r.origin, &r.human); err != nil {
			return nil, err
		}
		out = append(out, r)
	}
	return out, rows.Err()
}
