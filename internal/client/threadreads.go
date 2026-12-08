package client

// Reads that serve one thread's page in a few statements, not one per row
// (MEL-911): the store has one reader connection, so each per-row read
// queued behind whatever else the page or a wake was reading.

import (
	"slices"
	"strings"

	"github.com/misunders2d/agentnet/internal/envelope"
)

// receivedKeys returns the key each received (stored in) message of msgs was
// verified or claimed with, by id; a row with neither is left out.
func (s *store) receivedKeys(msgs []ConversationMessage) (map[string]string, error) {
	var ids []string
	for _, m := range msgs {
		if m.storedIn {
			ids = append(ids, m.ID)
		}
	}
	out := map[string]string{}
	for len(ids) > 0 {
		chunk := ids[:min(len(ids), 500)]
		ids = ids[len(chunk):]
		args := make([]any, len(chunk))
		for i, id := range chunk {
			args[i] = id
		}
		rows, err := s.db.Query(`SELECT id, coalesce(verified_by, claimed_fp, '') FROM inbox WHERE id IN (`+strings.TrimSuffix(strings.Repeat("?,", len(chunk)), ",")+`)`, args...)
		if err != nil {
			return out, err
		}
		for rows.Next() {
			var id, key string
			if err = rows.Scan(&id, &key); err != nil {
				rows.Close()
				return out, err
			}
			if key != "" {
				out[id] = key
			}
		}
		err = rows.Err()
		rows.Close()
		if err != nil {
			return out, err
		}
	}
	return out, nil
}

// pageFiles returns what attachments gives for each of in (received rows)
// and sentAttachments for each of out (sent rows), by message id, in a few
// reads instead of one per message.
func (s *store) pageFiles(in, out []string) (map[string][]FileInfo, map[string][]FileInfo, error) {
	inFiles, outFiles := map[string][]FileInfo{}, map[string][]FileInfo{}
	read := func(ids []string, query string, sent bool, into map[string][]FileInfo) error {
		// A legacy self-thread can show the same ID twice. IN deduplicates
		// within a batch; keep each ID in only one batch as well.
		if len(ids) > 500 {
			slices.Sort(ids)
			ids = slices.Compact(ids)
		}
		for len(ids) > 0 {
			chunk := ids[:min(len(ids), 500)]
			ids = ids[len(chunk):]
			args := make([]any, len(chunk))
			for i, id := range chunk {
				args[i] = id
			}
			rows, err := s.db.Query(query+`(`+strings.TrimSuffix(strings.Repeat("?,", len(chunk)), ",")+`) ORDER BY rowid`, args...)
			if err != nil {
				return err
			}
			for rows.Next() {
				var id string
				var f FileInfo
				if sent {
					err = rows.Scan(&id, &f.BlobID, &f.Name, &f.Size, &f.SHA256)
				} else {
					err = rows.Scan(&id, &f.BlobID, &f.Name, &f.Size, &f.SHA256, &f.ctSize, &f.ctSHA256, &f.SavedPath)
				}
				if err != nil {
					rows.Close()
					return err
				}
				into[id] = append(into[id], f)
			}
			err = rows.Err()
			rows.Close()
			if err != nil {
				return err
			}
		}
		return nil
	}
	if err := read(in, `SELECT message_id, blob_id, name, size, sha256, ct_size, ct_sha256, coalesce(saved_path, '') FROM attachments WHERE message_id IN `, false, inFiles); err != nil {
		return nil, nil, err
	}
	if err := read(out, `SELECT message_id, blob_id, name, size, sha256 FROM sent_attachments WHERE message_id IN `, true, outFiles); err != nil {
		return nil, nil, err
	}
	return inFiles, outFiles, nil
}

// OwnRequestWaits reports why each of ids that is a question or task this
// device sent to its own agent waits for the person, by id. Its device thread
// shows the sent copy; the received copy holds the wait (MEL-580: its session
// ended). A thread asks for all its sent rows in one read (MEL-911).
func (a *Agent) OwnRequestWaits(ids []string) (map[string]string, error) {
	out := map[string]string{}
	self := a.Self().Fingerprint()
	for len(ids) > 0 {
		chunk := ids[:min(len(ids), 500)]
		ids = ids[len(chunk):]
		args := []any{a.Address, self, stateNeedHuman, envelope.KindQuestion, envelope.KindTask}
		for _, id := range chunk {
			args = append(args, id)
		}
		rows, err := a.store.db.Query(`SELECT id,coalesce(detail,'') FROM inbox WHERE sender=? AND verified_by=? AND state=? AND replica=0 AND conv IS NULL AND kind IN (?,?) AND id IN (`+strings.TrimSuffix(strings.Repeat("?,", len(chunk)), ",")+`)`, args...)
		if err != nil {
			return nil, err
		}
		for rows.Next() {
			var id, why string
			if err = rows.Scan(&id, &why); err != nil {
				rows.Close()
				return nil, err
			}
			out[id] = why
		}
		err = rows.Err()
		rows.Close()
		if err != nil {
			return nil, err
		}
	}
	return out, nil
}
