package client

import (
	"database/sql"
	"errors"

	"github.com/misunders2d/agentnet/internal/protocol"
)

// A receipt can arrive before its message. The signer, not the device
// forwarding history, vouches for the exact immutable message digest.
const deliveryInboxSchema = `
CREATE TABLE delivery_marks(
 owner TEXT NOT NULL, sender TEXT NOT NULL, fingerprint TEXT NOT NULL,
 conv TEXT NOT NULL, lid TEXT NOT NULL, hash TEXT NOT NULL, state TEXT NOT NULL,
 PRIMARY KEY(owner,fingerprint,conv,lid,hash));
`

var deliverySyncSchema = deliveryInboxSchema + deliveryQueueSchema +
	deliveryTrigger("INSERT", "insert") + deliveryTrigger("UPDATE OF state", "update") +
	viewTable("delivery_marks", "delivery_marks", func(row string) string {
		return "SELECT CASE WHEN " + row + ".conv='' THEN '*' ELSE 'c:'||" + row + ".conv END AS k"
	})

// Only the admitted original can display a mark. In particular a claimed
// history key or copying a mark's logical ID alone proves nothing.
const inboxDelivery = `coalesce((SELECT d.state FROM delivery_marks d
 JOIN persons p ON p.person=d.owner AND p.state='self'
 JOIN person_devices pd ON pd.person=p.person AND pd.address=d.sender AND pd.fingerprint=d.fingerprint
 WHERE d.sender=i.sender AND d.fingerprint=coalesce(i.verified_by,i.claimed_fp)
 AND d.conv=coalesce(i.conv,'') AND d.lid=coalesce(nullif(i.lid,''),i.id) AND d.hash=i.content_hash
 AND NOT EXISTS(SELECT 1 FROM config WHERE k='` + revokedDevicePrefix + `'||d.sender||'/'||d.fingerprint AND v=d.sender)), '')`

var errDeliveryWriter = errors.New("delivery mark must come from the original sender")

func saveDeliveryMarks(tx *sql.Tx, r protocol.ReadSync, from, fp string) error {
	for _, d := range r.Deliveries {
		if d.Fingerprint != fp {
			return errDeliveryWriter
		}
		_, err := tx.Exec(`INSERT INTO delivery_marks(owner,sender,fingerprint,conv,lid,hash,state)
 VALUES(?,?,?,?,?,?,?) ON CONFLICT(owner,fingerprint,conv,lid,hash) DO UPDATE SET state='delivered'
 WHERE state='custody' AND excluded.state='delivered'`, r.Person, from, fp, d.Conv, d.LID, d.Hash, d.State)
		if err != nil {
			return err
		}
	}
	return nil
}
