package client

import "database/sql"

// deviceHistoryCopyStates counts every direct-history job's copies by carrier
// state in one carrier-ordered pass over outbox_device_history_state (MEL-928).
const deviceHistoryCopyStates = `WITH ordered AS MATERIALIZED (
 SELECT j.device,c.recipient_fp,c.carrier FROM device_history_copies c JOIN device_history_jobs j ON j.fingerprint=c.recipient_fp ORDER BY c.carrier
)
SELECT c.device,c.recipient_fp,coalesce(o.state,''),count(*) FROM ordered c LEFT JOIN outbox o INDEXED BY outbox_device_history_state ON o.id=c.carrier AND o.recipient=c.device AND o.recipient_fp=c.recipient_fp AND o.sub='device-history' GROUP BY c.device,c.recipient_fp,o.state`

// Add the direct ledger without interpreting queue completion as receipt or
// recipient rendering. Existing rooted conversation cursors stay untouched.
func (a *Agent) allDeviceHistoryProgress(out []HistoryJob, fingerprints []string) error {
	type jobKey struct{ device, fp string }
	hasDirect := make(map[jobKey][]int, len(out))
	for i := range out {
		fp := fingerprints[i]
		var older, tail, ceiling int64
		err := a.store.db.QueryRow(`SELECT older,tail,(SELECT coalesce(max(seq),0) FROM device_history_sources) FROM device_history_jobs WHERE device=? AND fingerprint=?`, out[i].Device, fp).Scan(&older, &tail, &ceiling)
		if err == sql.ErrNoRows {
			continue
		}
		if err != nil {
			return err
		}
		out[i].DeliveryKnown = true
		var pending int
		if err = a.store.db.QueryRow(`SELECT count(*) FROM device_history_pending WHERE recipient_fp=?`, fp).Scan(&pending); err != nil {
			return err
		}
		out[i].Deferred += pending
		if out[i].State != "ended" && (older != 0 || tail < ceiling || pending > 0) {
			out[i].State = "running"
			out[i].ConvsDone = 0
			out[i].ConvsTotal = 0
		}
		k := jobKey{out[i].Device, fp}
		hasDirect[k] = append(hasDirect[k], i)
	}
	if len(hasDirect) == 0 {
		return nil
	}
	rows, err := a.store.db.Query(deviceHistoryCopyStates)
	if err != nil {
		return err
	}
	defer rows.Close()
	for rows.Next() {
		var device, fp, state string
		var n int
		if err = rows.Scan(&device, &fp, &state, &n); err != nil {
			return err
		}
		for _, idx := range hasDirect[jobKey{device, fp}] {
			addHistoryCopyState(&out[idx], state, n)
		}
	}
	return rows.Err()
}
