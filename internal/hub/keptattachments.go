package hub

import (
	"database/sql"
	"encoding/json"
	"errors"
	"net/url"

	"github.com/misunders2d/agentnet/internal/envelope"
	"github.com/misunders2d/agentnet/internal/protocol"
)

// Kept attachments (MEL-646). An on-demand history page is a sync-lane copy
// from one of a person's devices to another of the same person's devices: its
// descriptor is acknowledged when the reader catalogs it (the sync window
// cannot wait for a scroll), while its ciphertext is fetched only when the
// reader scrolls there, maybe weeks later and with the source offline. The
// reader's delivered ack says so (?attachments=keep): `hub cleanup
// --delivered-older-than` then spares the copy's attachments until the
// reader releases them (?attachments=release) after importing or discarding
// the page, or the reader device is revoked or removed. A fetch never
// releases: a transport GET proves no durable import.
//
// blobs.kept: 0 ordinary, 1 kept for its recipient, 2 released. Released is
// final, so a late or repeated keep never pins storage again. Kept bytes stay
// within the existing attachment quota.
const keptAttachmentsSchema = `ALTER TABLE blobs ADD COLUMN kept INTEGER NOT NULL DEFAULT 0;`

const (
	blobOrdinary = 0
	blobKept     = 1
	blobReleased = 2
)

// ackAttachments reads the ack's signed attachments parameter: "" when absent.
func ackAttachments(raw string) (string, error) {
	query, err := url.ParseQuery(raw)
	if err != nil {
		return "", err
	}
	values, present := query[protocol.AckAttachmentsQuery]
	if !present {
		return "", nil
	}
	if len(query) != 1 || len(values) != 1 || values[0] != protocol.AckKeep && values[0] != protocol.AckRelease {
		return "", errors.New("attachments must be keep or release, once")
	}
	return values[0], nil
}

// keepAttachments applies a delivered ack's keep or release to message id's
// own attachments, in the ack's transaction. Each blob is addressed by the
// ids its stored envelope names (no scan) and must be attached to exactly
// this message, uploaded by its sender for this recipient. Keep further
// needs a sync-lane copy between two current devices of the same person: an
// own-device archive carrier, never another person's message. A keep that
// does not qualify leaves the ack an ordinary one.
func keepAttachments(tx *sql.Tx, id, recipient, attachments string) error {
	var raw []byte
	var sender, lane, state string
	if err := tx.QueryRow(`SELECT envelope, sender, lane, state FROM messages WHERE id=? AND recipient=?`, id, recipient).Scan(&raw, &sender, &lane, &state); err != nil {
		return err
	}
	if state != protocol.StateDelivered {
		return nil
	}
	var env envelope.Envelope
	if err := json.Unmarshal(raw, &env); err != nil {
		return err
	}
	if attachments == protocol.AckRelease {
		for _, b := range env.Blobs {
			if _, err := tx.Exec(`UPDATE blobs SET kept=? WHERE id=? AND message_id=? AND owner=? AND recipient=? AND kept<>?`,
				blobReleased, b.ID, id, sender, recipient, blobReleased); err != nil {
				return err
			}
		}
		return nil
	}
	if lane != protocol.MessageLaneSync || len(env.Blobs) == 0 {
		return nil
	}
	from, err := rawAgentIn(tx, sender)
	if err != nil {
		return err
	}
	to, err := rawAgentIn(tx, recipient)
	if err != nil {
		return err
	}
	if from.Revoked || to.Revoked || from.Pending || to.Pending || from.Person == "" || from.Person != to.Person {
		return nil
	}
	for _, b := range env.Blobs {
		if _, err := tx.Exec(`UPDATE blobs SET kept=? WHERE id=? AND message_id=? AND owner=? AND recipient=? AND state=? AND kept=?`,
			blobKept, b.ID, id, sender, recipient, protocol.BlobStored, blobOrdinary); err != nil {
			return err
		}
	}
	return nil
}
