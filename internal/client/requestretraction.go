package client

import "github.com/misunders2d/agentnet/internal/envelope"

const unstartedRequest = `i.kind IN ('question','task') AND i.ref_id IS NULL AND coalesce(i.sub,'')='' AND i.replica=0
	AND i.attempts=0 AND i.state IN ('pending','accepted','held','awaiting','conv_held','part_waiting')`

const retiredRequestDetail = "not run: the sender deleted the request"
const retiredRequest = `state='not_run',detail='` + retiredRequestDetail + `',status_due=status_due+1`

// Repair requests whose authorized retraction was already stored by an older
// client. Outbox controls cover locally authored deletions of local jobs.
const requestRetractionSchema = `UPDATE inbox AS i SET ` + retiredRequest + ` WHERE ` + unstartedRequest + ` AND (` + retractedClause + ` OR EXISTS (
	SELECT 1 FROM outbox c WHERE c.sub='retraction' AND c.conv IS i.conv
	AND c.ref_id=CASE WHEN i.conv IS NULL THEN i.id ELSE i.lid END AND c.ref_fp=i.verified_by));`

func retireRetractedRequest(q execer, ref ControlRef) error {
	where, args := inScope(ref)
	_, err := q.Exec(`UPDATE inbox AS i SET `+retiredRequest+` WHERE `+unstartedRequest+` AND `+where, args...)
	return err
}

// A conversation deletion can be stored before the original reaches this
// device. Check inside the request insert transaction, before anything can
// claim the request or consume a proposal confirmation.
func requestAlreadyRetracted(q querier, in envelope.Inner, key string) (bool, error) {
	if in.Sub != "" || in.Replica || key == "" || in.Kind != envelope.KindQuestion && in.Kind != envelope.KindTask {
		return false, nil
	}
	id := in.ID
	if in.Conv != "" {
		id = in.LID
	}
	return retractedRefChecked(q, in.Conv, id, key)
}
