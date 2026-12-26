package client

import (
	"context"
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"slices"
	"strings"
	"time"

	"github.com/misunders2d/agentnet/internal/envelope"
	"github.com/misunders2d/agentnet/internal/protocol"
)

// Local state for human DMs: persons (this installation's own and pinned
// ones), conversation roots, and conversation messages in the inbox and
// outbox (schema step 13).

// Quarantine reasons of conversation messages.
const (
	reasonProof     = "proof_pending"         // conversation or member proof not complete yet; retried on new evidence
	reasonConflict  = "identity_conflict"     // a person record conflicts with a pinned one: frozen
	reasonDuplicate = "conflicting_duplicate" // same sender key and logical id as a stored message, other content
)

// stateConvWaiting is an outbox state: a conversation message kept, not
// sent, because the recipient's device cannot read conversations now. It
// is released when that changes; it is never sent as version 1.
const stateConvWaiting = "waiting"

// ErrConversationItem refuses a legacy action (accept, reply, decline) on a
// conversation message: nothing runs it until agent participation exists,
// and it is answered in its conversation.
var ErrConversationItem = errors.New("this message belongs to a conversation: answer it there (agentnet dm send); nothing runs it automatically yet")

// ConversationInfo is one conversation this installation holds.
type ConversationInfo struct {
	ID      string       `json:"id"`
	Kind    string       `json:"kind"`
	Peer    PersonInfo   `json:"peer"`           // the other member
	Created int64        `json:"created"`        // the creator's claim, unix seconds
	Creator string       `json:"creator"`        // the creating device
	Role    string       `json:"role,omitempty"` // computed member or invited visitor; never authority
	Title   string       `json:"title,omitempty"`
	Members []PersonInfo `json:"members,omitempty"` // current group persons; never root membership substitution
	Frozen  string       `json:"frozen,omitempty"`  // current group eligibility prevents sending
	Deleted bool         `json:"deleted,omitempty"` // deleted here, nothing later to show (convclear.go): left out of lists

	rootTitle, rootPerson string // a group's signed creation title and creating person (MyAgentsRoomIn)
}

func (s *store) conversation(id string) (protocol.ConvRoot, []byte, bool, error) {
	return conversationIn(s.db, id)
}

func conversationIn(q querier, id string) (protocol.ConvRoot, []byte, bool, error) {
	var raw string
	err := q.QueryRow(`SELECT root FROM conversations WHERE id = ?`, id).Scan(&raw)
	if errors.Is(err, sql.ErrNoRows) {
		var packet GroupContext
		var data []byte
		err = q.QueryRow(`SELECT payload FROM group_context WHERE conv=?`, id).Scan(&data)
		if errors.Is(err, sql.ErrNoRows) {
			return protocol.ConvRoot{}, nil, false, nil
		}
		if err != nil {
			return protocol.ConvRoot{}, nil, false, err
		}
		if err = json.Unmarshal(data, &packet); err != nil {
			return protocol.ConvRoot{}, nil, false, err
		}
		root, _ := json.Marshal(packet.Root)
		return packet.Root, root, true, nil
	}
	if err != nil {
		return protocol.ConvRoot{}, nil, false, err
	}
	var root protocol.ConvRoot
	return root, []byte(raw), true, json.Unmarshal([]byte(raw), &root)
}

// addConversation pins a verified root; a pinned root is never replaced.
func (s *store) addConversation(root protocol.ConvRoot, raw []byte, peer string) error {
	_, err := s.db.Exec(`INSERT OR IGNORE INTO conversations(id, root, kind, peer, pinned_at) VALUES(?, ?, ?, ?, ?)`,
		root.ID(), string(raw), root.Kind, peer, time.Now().Unix())
	return s.done(err)
}

// conversations reads every chat, or only the ones named.
func (s *store) conversations(only ...string) ([]ConversationInfo, error) {
	rows, err := s.db.Query(`SELECT id, root, peer FROM conversations ORDER BY pinned_at DESC, id`)
	if err != nil {
		return nil, err
	}
	type row struct{ id, raw, peer string }
	var rs []row
	for rows.Next() {
		var r row
		if err := rows.Scan(&r.id, &r.raw, &r.peer); err != nil {
			rows.Close()
			return nil, err
		}
		rs = append(rs, r)
	}
	rows.Close()
	var out []ConversationInfo
	for _, r := range rs {
		if len(only) > 0 && !slices.Contains(only, r.id) {
			continue
		}
		var root protocol.ConvRoot
		if err := json.Unmarshal([]byte(r.raw), &root); err != nil {
			return nil, err
		}
		peer, ok, err := s.personByID(r.peer)
		if err != nil {
			return nil, err
		}
		if !ok {
			continue
		}
		out = append(out, ConversationInfo{ID: r.id, Kind: root.Kind, Peer: peer.info, Created: root.Created, Creator: root.Creator.Address})
	}
	return out, nil
}

// contentHash identifies what a conversation message says, independently
// of its per-device copy (envelope id, recipient, time, session, whether it
// is a replica or forwarded history, the blobs its files travel in): the
// same sender key and logical id must always carry the same content.
// SendGroup is optional presentation metadata, intentionally excluded so an
// older reader's otherwise identical per-device copy stays the same request.
//
// The participation id is part of it (a message moved to another
// participation is not the same message). It is left out when empty, so
// the hash of a message without one is what it always was; legacyContentHash
// is the hash before it was added, for rows stored then (see addConvInbox).
func contentHash(in envelope.Inner) string {
	type att struct {
		Name   string
		Size   int64
		SHA256 string
	}
	c := struct {
		Conv, LID, Kind, Body, ReplyTo, Status, Sub, Origin, Emotion string
		Target                                                       *envelope.Target
		Attachments                                                  []att
		PID                                                          string                  `json:",omitempty"`
		AgentID                                                      string                  `json:",omitempty"`
		ReceiverRoute                                                *envelope.ReceiverRoute `json:",omitempty"`
		Human                                                        *envelope.HumanTurn     `json:",omitempty"`
		Quote                                                        string                  `json:",omitempty"`
		TopicDone                                                    bool                    `json:",omitempty"`
		Topic                                                        string                  `json:",omitempty"`
		TopicEvent                                                   *envelope.TopicEvent    `json:",omitempty"`
		Followup                                                     *envelope.FollowupRef   `json:",omitempty"`
	}{in.Conv, in.LID, in.Kind, in.Body, in.ReplyTo, in.Status, in.Sub, in.Origin, in.Emotion, in.Target, nil, in.PID, in.AgentID, in.ReceiverRoute, in.Human, in.Quote, in.TopicDone, in.Topic, in.TopicEvent, in.Followup}
	for _, a := range in.Attachments {
		c.Attachments = append(c.Attachments, att{a.Name, a.Size, a.SHA256})
	}
	data, _ := json.Marshal(c)
	sum := sha256.Sum256(data)
	return hex.EncodeToString(sum[:])
}

func legacyContentHash(in envelope.Inner) string {
	in.PID = ""
	return contentHash(in)
}

// refCols are the ref columns of a row: a control's target, else NULL.
func refCols(r *envelope.Ref) (any, any) {
	if r == nil {
		return nil, nil
	}
	return r.ID, r.Fingerprint
}

// Results of addConvInbox.
const (
	admitted      = "admitted"
	admittedAgain = "duplicate"   // the same logical message again: nothing new
	admitConflict = "conflicting" // same key and logical id, different content
)

// addConvInbox admits a conversation message once per (verifying key,
// logical id). fromQuarantine removes the held envelope in the same step.
//
// also, if given, runs in the same transaction when the message is new
// (a participation event's own record): a duplicate or conflicting message
// has no effect at all, and if also fails nothing is stored.
func (s *store) addConvInbox(in envelope.Inner, verifiedBy, state string, fromQuarantine bool, also func(*sql.Tx) error) (string, error) {
	return s.addConvInboxWithEntry(context.Background(), nil, in, verifiedBy, state, fromQuarantine, also)
}

func (a *Agent) addArchiveConvInbox(ctx context.Context, in envelope.Inner, verifiedBy string, fromQuarantine bool, also func(*sql.Tx) error) (string, error) {
	return a.store.addConvInboxWithEntry(ctx, archiveEntry(ctx, in.ID), in, verifiedBy, "", fromQuarantine, also)
}

func (s *store) addConvInboxWithEntry(ctx context.Context, entry *archiveImportEntry, in envelope.Inner, verifiedBy, state string, fromQuarantine bool, also func(*sql.Tx) error) (string, error) {
	tx, err := entry.begin(ctx, s)
	if err != nil {
		return "", err
	}
	defer tx.Rollback()
	res, keep, err := addConvInboxTx(tx, nil, in, verifiedBy, state, fromQuarantine, also)
	if err != nil || !keep {
		return res, err
	}
	return res, s.done(entry.commit(tx))
}

// addConvInboxTx is addConvInbox within tx; keep reports whether what it
// wrote stands (a duplicate stored nothing new, a conflict nothing at all,
// and tx must be rolled back to before the call). st prepares its insert
// once for a page of messages (receivepage.go); nil runs it directly.
func addConvInboxTx(tx *sql.Tx, st txStmts, in envelope.Inner, verifiedBy, state string, fromQuarantine bool, also func(*sql.Tx) error) (res string, keep bool, err error) {
	hash := contentHash(in)
	// A copy forwarded as history of this message (same claimed key and
	// logical id) gives way to the one received directly: the direct copy
	// is stored in its place, under its own authority (history never did
	// any), keeping only whether it was read.
	var histID, histGroup string
	var histGroupConflict bool
	var histRead sql.NullInt64
	var histReaders sql.NullString
	var histHash string
	var histAt, histMS int64
	switch err := tx.QueryRow(`SELECT id, read_at, send_group, send_group_conflict, edit_readers, coalesce(content_hash,''), received_at, coalesce(received_ms, received_at*1000) FROM inbox WHERE verified_by IS NULL AND claimed_fp = ? AND lid = ?`, verifiedBy, in.LID).Scan(&histID, &histRead, &histGroup, &histGroupConflict, &histReaders, &histHash, &histAt, &histMS); {
	case err == nil:
		if _, err := tx.Exec(`DELETE FROM attachments WHERE message_id = ?`, histID); err != nil {
			return "", false, err
		}
		if _, err := tx.Exec(`DELETE FROM inbox WHERE id = ?`, histID); err != nil {
			return "", false, err
		}
	case !errors.Is(err, sql.ErrNoRows):
		return "", false, err
	}
	var storedID, stored, storedPID string
	err = tx.QueryRow(`SELECT id, coalesce(content_hash, ''), coalesce(pid, '') FROM inbox WHERE verified_by = ? AND lid = ?`, verifiedBy, in.LID).Scan(&storedID, &stored, &storedPID)
	if err == nil && stored != hash && in.PID != "" && storedPID == in.PID && stored == legacyContentHash(in) {
		// Stored before the participation id was hashed: the same message.
		if _, err := tx.Exec(`UPDATE inbox SET content_hash = ? WHERE verified_by = ? AND lid = ?`, hash, verifiedBy, in.LID); err != nil {
			return "", false, err
		}
		stored = hash
	}
	switch {
	case err == nil && stored == hash:
		if err := mergeSendGroup(tx, in, verifiedBy); err != nil {
			return "", false, err
		}
		if fromQuarantine {
			if _, err := tx.Exec(`DELETE FROM quarantine WHERE id = ?`, in.ID); err != nil {
				return "", false, err
			}
		}
		// The same logical message under another envelope ID (a re-sent fan
		// copy) stores nothing new, but its own receipt: else the relay keeps
		// it in custody and pushes it again on every connection (MIXED-1).
		if storedID != in.ID {
			if err := receiptCarrier(tx, in.ID); err != nil {
				return "", false, err
			}
		}
		return admittedAgain, true, nil
	case err == nil:
		return admitConflict, false, nil
	case !errors.Is(err, sql.ErrNoRows):
		return "", false, err
	}
	now := time.Now()
	// The direct copy takes the history copy's place, never now: its local
	// arrival stays where this chat already showed it (MEL-941).
	recvAt, recvMS := now.Unix(), now.UnixMilli()
	if histID != "" && histMS > 0 && histMS < recvMS {
		recvAt, recvMS = histAt, histMS
	}
	// A request for this device's agent is told where it stands from its
	// admission (statusDue), not only once it is claimed: until then its
	// requester and their other devices had no word that it waits here.
	due := statusDue(state, in.Kind)
	duplicate := ""
	retracted, err := requestAlreadyRetracted(tx, in, verifiedBy)
	if err != nil {
		return "", false, err
	}
	if retracted {
		if state != "" {
			state = stateNotRun
		}
	} else if proposal, prior, err := claimProposalChoice(tx, in, verifiedBy); err != nil {
		return "", false, err
	} else if proposal != "" {
		duplicate = prior
		if duplicate != "" {
			state = stateNotRun
		}
	}
	in = tombstoned(tx, in, verifiedBy) // deleted already (whatever order things arrive in): no text stored
	refID, refFP := refCols(in.Ref)
	// The topic columns go in with the row: a follow-up UPDATE ran the
	// view and unread triggers a second time for the same keys.
	inserted, err := st.exec(tx, `INSERT OR IGNORE INTO inbox(id, sender, ts, kind, body, reply_to, received_at, session, status, state, verified_by,
		conv, lid, sub, replica, origin, emotion, target, content_hash, received_ms, pid, ref_id, ref_fp, agent_id, receiver_route, status_due,
		topic, topic_event, quote, topic_done)
		VALUES(?, ?, ?, ?, ?, nullif(?, ''), ?, nullif(?, ''), nullif(?, ''), ?, ?, ?, ?, nullif(?, ''), ?, nullif(?, ''), nullif(?, ''), nullif(?, ''), ?, ?, nullif(?, ''), ?, ?, nullif(?, ''),nullif(?,''), ?,
		nullif(?,''), nullif(?,''), nullif(?,''), ?)`,
		in.ID, in.From, in.TS, in.Kind, in.Body, in.ReplyTo, recvAt, in.Session, in.Status, state, verifiedBy,
		in.Conv, in.LID, in.Sub, in.Replica, in.Origin, in.Emotion, targetJSON(in.Target), hash, recvMS, in.PID, refID, refFP, in.AgentID, receiverRouteJSON(in.ReceiverRoute), due,
		in.Topic, topicEventJSON(in.TopicEvent), in.Quote, in.TopicDone)
	if err != nil {
		return "", false, err
	}
	if n, _ := inserted.RowsAffected(); n == 0 {
		return admittedAgain, false, nil // this envelope id is stored already
	}
	if retracted && state == stateNotRun {
		if _, err := tx.Exec(`UPDATE inbox SET detail=? WHERE id=?`, retiredRequestDetail, in.ID); err != nil {
			return "", false, err
		}
	} else if duplicate != "" {
		if _, err := tx.Exec(`UPDATE inbox SET detail=? WHERE id=?`, "that proposal was confirmed already, as task "+duplicate+": not run twice", in.ID); err != nil {
			return "", false, err
		}
	}
	if err := storeRequestFollowup(tx, "inbox", in.ID, in.Followup); err != nil {
		return "", false, err
	}
	if histID != "" {
		if _, err := tx.Exec(`UPDATE inbox SET send_group=?,send_group_conflict=? WHERE id=?`, histGroup, histGroupConflict, in.ID); err != nil {
			return "", false, err
		}
	}
	if err := mergeSendGroup(tx, in, verifiedBy); err != nil {
		return "", false, err
	}
	if in.Human != nil {
		if _, err := tx.Exec(`UPDATE inbox SET human=? WHERE id=?`, humanJSON(in.Human), in.ID); err != nil {
			return "", false, err
		}
	}
	if histRead.Valid {
		if _, err := tx.Exec(`UPDATE inbox SET read_at = ? WHERE id = ?`, histRead.Int64, in.ID); err != nil {
			return "", false, err
		}
	}
	if also != nil {
		if err := also(tx); err != nil {
			return "", false, err
		}
	}
	if histReaders.Valid && histHash == hash && in.EditReaders == nil {
		if _, err := tx.Exec(`UPDATE inbox SET edit_readers=? WHERE id=?`, histReaders.String, in.ID); err != nil {
			return "", false, err
		}
	}
	for _, a := range in.Attachments {
		if _, err := tx.Exec(`INSERT OR IGNORE INTO attachments(message_id, blob_id, name, size, sha256, ct_size, ct_sha256) VALUES(?, ?, ?, ?, ?, ?, ?)`,
			in.ID, a.Blob.ID, a.Name, a.Size, a.SHA256, a.Blob.Size, a.Blob.SHA256); err != nil {
			return "", false, err
		}
	}
	if err := recordRoomContext(tx, in, verifiedBy, in.To); err != nil {
		return "", false, err
	}
	if !retracted {
		if err := bindReplyReceiverInput(tx, in, verifiedBy); err != nil {
			return "", false, err
		}
	}
	if err := eraseLateIn(tx, in.ID); err != nil { // a turn sent before this chat was deleted here (convclear.go)
		return "", false, err
	}
	if _, err := st.exec(tx, eraseArrival, in.ID); err != nil { // a turn deleted here keeps no text (convclear.go)
		return "", false, err
	}
	if err := bindQueuedFollowup(tx, in, verifiedBy, state); err != nil {
		return "", false, err
	}
	if fromQuarantine {
		if _, err := tx.Exec(`DELETE FROM quarantine WHERE id = ?`, in.ID); err != nil {
			return "", false, err
		}
	}
	return admitted, true, nil
}

// addHistoryInbox stores in, a message forwarded as history by via (a
// device of this installation's own person), as claimed sent under key
// claimedFP: never verified under that key here, never run, never an
// alert. A message already held under that key and logical id (directly or
// as history) is kept as it is. also runs with it when it is new.
// carrier is the id of the envelope that brought it (released from
// quarantine with it, if held).
// at (unix ms) places it in the conversation as the forwarding device had
// it (0: now).
var historyInboxInsert = `INSERT OR IGNORE INTO inbox(id, sender, ts, kind, body, reply_to, received_at, status, state,
			conv, lid, sub, replica, origin, emotion, target, content_hash, received_ms, pid, claimed_fp, via, acked, ref_id, ref_fp, agent_id)
			VALUES(?, ?, ?, ?, ?, nullif(?, ''), ?, nullif(?, ''), '', ?, ?, nullif(?, ''), 1, nullif(?, ''), nullif(?, ''), nullif(?, ''), ?, ?, nullif(?, ''), ?, ?, 1, ?, ?, nullif(?, ''))`

const historyInboxTopic = `UPDATE inbox SET topic=nullif(?,''),topic_event=nullif(?,''),quote=nullif(?,''),topic_done=? WHERE id=?`

type historyInboxStatements struct {
	insert, topic, erase *sql.Stmt
}

func (s *store) historyInboxStatements() historyInboxStatements {
	return historyInboxStatements{s.db.hot(historyInboxInsert), s.db.hot(historyInboxTopic), s.db.hot(eraseArrival)}
}

func (s *store) addHistoryInbox(in envelope.Inner, at int64, claimedFP, via, carrier string, fromQuarantine bool, also func(*sql.Tx) error, guards ...func(*sql.Tx) error) (string, error) {
	return s.addHistoryInboxWithEntry(context.Background(), nil, in, at, claimedFP, via, carrier, fromQuarantine, also, guards...)
}

func (a *Agent) addHistoryInbox(ctx context.Context, in envelope.Inner, at int64, claimedFP, via, carrier string, fromQuarantine bool, also func(*sql.Tx) error, guards ...func(*sql.Tx) error) (string, error) {
	return a.store.addHistoryInboxWithEntry(ctx, archiveEntry(ctx, carrier), in, at, claimedFP, via, carrier, fromQuarantine, also, guards...)
}

func (s *store) addHistoryInboxWithEntry(ctx context.Context, entry *archiveImportEntry, in envelope.Inner, at int64, claimedFP, via, carrier string, fromQuarantine bool, also func(*sql.Tx) error, guards ...func(*sql.Tx) error) (string, error) {
	// Prepared once, before the transaction takes the one writer (store.go).
	st := s.historyInboxStatements()
	tx, err := entry.begin(ctx, s)
	if err != nil {
		return "", err
	}
	defer tx.Rollback()
	result, err := addHistoryInboxIn(tx, st, in, at, claimedFP, via, carrier, fromQuarantine, also, guards...)
	if err != nil {
		return "", err
	}
	return result, s.done(entry.commit(tx))
}

func addHistoryInboxIn(tx *sql.Tx, st historyInboxStatements, in envelope.Inner, at int64, claimedFP, via, carrier string, fromQuarantine bool, also func(*sql.Tx) error, guards ...func(*sql.Tx) error) (string, error) {
	if err := historyRecoveryCheck(tx, via, carrier); err != nil {
		return "", err
	}
	for _, guard := range guards {
		if err := guard(tx); err != nil {
			return "", err
		}
	}
	if err := receiverHistoryRoute(tx, in, claimedFP); err != nil {
		return "", err
	}
	var n int
	if err := tx.QueryRow(`SELECT count(*) FROM inbox WHERE coalesce(verified_by, claimed_fp) = ? AND lid = ?`, claimedFP, in.LID).Scan(&n); err != nil {
		return "", err
	}
	if n > 0 && in.SendGroup != "" {
		var stored string
		if err := tx.QueryRow(`SELECT coalesce(content_hash,'') FROM inbox WHERE coalesce(verified_by,claimed_fp)=? AND lid=?`, claimedFP, in.LID).Scan(&stored); err != nil {
			return "", err
		}
		if stored == contentHash(in) {
			if err := mergeSendGroup(tx, in, claimedFP); err != nil {
				return "", err
			}
		}
	}
	result := admittedAgain
	if n == 0 {
		if at <= 0 || at > time.Now().UnixMilli() {
			at = time.Now().UnixMilli()
		}
		in = tombstoned(tx, in, claimedFP) // history of a deleted message carries no text
		refID, refFP := refCols(in.Ref)
		res, err := execHot(tx, st.insert, historyInboxInsert,
			in.ID, in.From, in.TS, in.Kind, in.Body, in.ReplyTo, in.TS, in.Status,
			in.Conv, in.LID, in.Sub, in.Origin, in.Emotion, targetJSON(in.Target), contentHash(in), at, in.PID, claimedFP, via, refID, refFP, in.AgentID)
		if err != nil {
			return "", err
		}
		if _, err := execHot(tx, st.topic, historyInboxTopic, in.Topic, topicEventJSON(in.TopicEvent), in.Quote, in.TopicDone, in.ID); err != nil {
			return "", err
		}
		if n, _ := res.RowsAffected(); n > 0 {
			if err := storeRequestFollowup(tx, "inbox", in.ID, in.Followup); err != nil {
				return "", err
			}
			result = admitted
			if err := mergeSendGroup(tx, in, claimedFP); err != nil {
				return "", err
			}
			if in.Human != nil {
				if _, err := tx.Exec(`UPDATE inbox SET human=? WHERE id=?`, humanJSON(in.Human), in.ID); err != nil {
					return "", err
				}
			}
			if in.ReceiverRoute != nil {
				if _, err = tx.Exec(`UPDATE inbox SET receiver_route=? WHERE id=? AND claimed_fp=? AND conv=?`, receiverRouteJSON(in.ReceiverRoute), in.ID, claimedFP, in.Conv); err != nil {
					return "", err
				}
			}
			if also != nil {
				if err := also(tx); err != nil {
					return "", err
				}
			}
			for i, a := range in.Attachments { // the manifest only: the file comes on request (files.go)
				if _, err := tx.Exec(`INSERT OR IGNORE INTO attachments(message_id, blob_id, name, size, sha256, ct_size, ct_sha256) VALUES(?, ?, ?, ?, ?, 0, '')`,
					in.ID, fmt.Sprintf("%s%d", historyBlob, i), a.Name, a.Size, a.SHA256); err != nil {
					return "", err
				}
			}
			if _, err := execHot(tx, st.erase, eraseArrival, in.ID); err != nil { // history of a turn deleted here keeps no text (convclear.go)
				return "", err
			}
		}
	}
	if fromQuarantine {
		if _, err := tx.Exec(`DELETE FROM quarantine WHERE id = ?`, carrier); err != nil {
			return "", err
		}
		if _, err := tx.Exec(`DELETE FROM config WHERE k=?`, historyRecoveryCarrier+carrier); err != nil {
			return "", err
		}
	}
	// The visible original has its own ID and is never acknowledged to this
	// transport. Retain the exact admitted carrier disposition separately.
	if _, err := tx.Exec(`INSERT INTO history_receipts(id,acked) VALUES(?,0) ON CONFLICT(id) DO UPDATE SET acked=0`, carrier); err != nil {
		return "", err
	}
	return result, nil
}

// historyBlob starts the placeholder blob id of a file known from history
// only (its manifest): no ciphertext for this device exists yet.
const historyBlob = "history-"

func targetJSON(t *envelope.Target) string {
	if t == nil {
		return ""
	}
	data, _ := json.Marshal(t)
	return string(data)
}

// convOf returns the conversation of a stored message, "" for a message
// outside any (version 1) or an unknown id.
func (s *store) convOf(id string) (string, error) {
	var conv string
	err := s.db.QueryRow(`SELECT coalesce(conv, '') FROM inbox WHERE id = ?
		UNION ALL SELECT coalesce(conv, '') FROM outbox WHERE id = ? LIMIT 1`, id, id).Scan(&conv)
	if errors.Is(err, sql.ErrNoRows) {
		return "", nil
	}
	return conv, err
}

// knownMessage reports whether id is a stored message.
func (s *store) knownMessage(id string) (bool, error) {
	var n int
	err := s.db.QueryRow(`SELECT (SELECT count(*) FROM inbox WHERE id = ?) + (SELECT count(*) FROM outbox WHERE id = ?)`, id, id).Scan(&n)
	return n > 0, err
}

// holdAs quarantines env with reason, or changes the reason it is held for.
func (s *store) holdAs(env envelope.Envelope, reason string) error {
	return s.holdAsDiagnostic(env, reason, "")
}

// holdAsDiagnostic holds env with no logical record or copy key it knows
// of: a row that has them keeps them (heldcopy.go holdCopy).
func (s *store) holdAsDiagnostic(env envelope.Envelope, reason, why string) error {
	_, _, err := s.holdCopy(env, "", "", reason, why)
	return err
}

// heldPos is a position in the quarantine's (received_at, id) order.
type heldPos struct {
	at int64
	id string
}

// heldAfter returns up to limit envelopes held for reason after pos, in
// (received_at, id) order, and the position of the last one returned. The
// order is stable: re-holding a message changes its reason, not its place.
// A copy of a record still held is checked with that row (heldcopy.go).
func (s *store) heldAfter(reason string, pos heldPos, limit int) ([]envelope.Envelope, heldPos, error) {
	rows, err := s.db.Query(`SELECT envelope, received_at, id FROM quarantine q
		WHERE reason = ? AND (received_at > ? OR (received_at = ? AND id > ?)) AND `+heldOwnRow+` ORDER BY received_at, id LIMIT ?`,
		reason, pos.at, pos.at, pos.id, limit)
	if err != nil {
		return nil, pos, err
	}
	defer rows.Close()
	var out []envelope.Envelope
	for rows.Next() {
		var data string
		var env envelope.Envelope
		if err := rows.Scan(&data, &pos.at, &pos.id); err != nil {
			return nil, pos, err
		}
		if err := json.Unmarshal([]byte(data), &env); err != nil {
			return nil, pos, err
		}
		out = append(out, env)
	}
	return out, pos, rows.Err()
}

// heldForProof reports whether anything is held here for proof: a status
// told before the request it names came, say.
func (s *store) heldForProof() (bool, error) {
	var held bool
	err := s.db.QueryRow(`SELECT EXISTS(SELECT 1 FROM quarantine WHERE reason=?)`, reasonProof).Scan(&held)
	return held, err
}

// addConvOutbox records a sealed conversation message as queued (to send)
// or waiting (kept until the recipient can read it), with why, in one
// transaction with claim (if any), which decides that it may be stored.
// jobKey, if set, also records the message as a local request to this
// device's own agent (agentjob.go), verified by that key: one message in
// the conversation, one job, both or neither.
func (s *store) addConvOutbox(copies []outCopy, local envelope.Inner, claim func(*sql.Tx, string) error, jobKey string, selected ...*replyBinding) error {
	return s.addConvOutboxGuarded(copies, local, claim, jobKey, nil, selected...)
}

// beforeConvStore receives the exact committed copies after ordinary authority.
type beforeConvStore func(*sql.Tx, []outCopy, envelope.Inner) error

func (s *store) addConvOutboxGuarded(copies []outCopy, local envelope.Inner, claim func(*sql.Tx, string) error, jobKey string, before beforeConvStore, selected ...*replyBinding) error {
	tx, err := s.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if err := addConvOutboxTx(tx, copies, local, claim, jobKey, before, selected...); err != nil {
		return err
	}
	if err := s.done(tx.Commit()); err != nil {
		return err
	}
	if jobKey != "" && s.onJobReady != nil {
		s.onJobReady()
	}
	return nil
}

// addConvOutboxTx is addConvOutboxGuarded's work inside the caller's
// transaction: a queued drain stores a whole batch in one (queuedsend.go).
func addConvOutboxTx(tx *sql.Tx, copies []outCopy, local envelope.Inner, claim func(*sql.Tx, string) error, jobKey string, before beforeConvStore, selected ...*replyBinding) error {
	originals := copies
	if len(selected) > 0 && selected[0] != nil {
		originals = nil
		for _, c := range copies {
			if c.in.Sub == "" {
				originals = append(originals, c)
			}
		}
	}
	if len(selected) > 0 && selected[0] != nil && selected[0].setup != nil {
		copies = append(append([]outCopy(nil), copies...), *selected[0].setup)
	}
	now := time.Now()
	first := local.ID
	if len(copies) > 0 {
		first = copies[0].env.ID
	}
	if claim != nil {
		if err := claim(tx, first); err != nil {
			return err
		}
	}
	if before != nil {
		if err := before(tx, originals, local); err != nil {
			return err
		}
	}
	// A message accepted earlier keeps the place the person saw it take.
	lid := local.LID
	if lid == "" && len(copies) > 0 { // a group turn's copies each carry it
		lid = copies[0].in.LID
	}
	admission, e := queuedSendAdmission(tx, lid)
	if e != nil {
		return e
	} else if !admission.accepted.IsZero() {
		now = admission.accepted
	} else if i := slices.IndexFunc(copies, func(c outCopy) bool { return c.state == protocol.StateCustody }); i >= 0 {
		now = time.Unix(copies[i].in.TS, 0) // the relay sent these at their scheduled time (closeSchedule)
	}
	at := now
	for i, c := range copies {
		env, in := c.env, c.in
		if i > 0 && in.LID != copies[i-1].in.LID {
			at = at.Add(time.Millisecond) // a further message keeps its place after the one before
		}
		data, _ := json.Marshal(env)
		refID, refFP := refCols(in.Ref)
		var queuedReply sql.NullString
		var queuedNewTopic sql.NullBool
		if in.Kind == envelope.KindMessage && in.Sub == "" && in.LID == lid {
			queuedReply, queuedNewTopic = admission.replyTo, admission.newTopic
		}
		// A plain text DM has no pre-handover cancellation or file retry.
		// Leave its marker unknown, never a false proof that it wasn't sent.
		// Only a known DM qualifies. Group removal still needs the fence.
		textDM := env.Kind == envelope.KindMessage && in.Kind == env.Kind && in.Sub == "" &&
			in.PID == "" && in.Human == nil && in.Target == nil && in.ReceiverRoute == nil && len(env.Blobs) == 0
		// One statement per copy: each further update of the row ran the
		// outbox triggers again.
		if _, err := tx.Exec(`INSERT INTO outbox(id, recipient, body, envelope, state, error, created_at, reply_to, status, conv, lid, kind, origin, emotion, target, created_ms, pid, sub, ref_id, ref_fp, agent_id, required_cap, recipient_fp,group_admission,send_group,wire_send_group,topic,topic_event,quote,topic_done,recipient_person,queued_reply_to,queued_new_topic,handover_started)
			VALUES(?, ?, ?, ?, ?, nullif(?, ''), ?, nullif(?, ''), nullif(?, ''), nullif(?, ''), ?, ?, nullif(?, ''), nullif(?, ''), nullif(?, ''), ?, nullif(?, ''), nullif(?, ''), ?, ?, nullif(?, ''), nullif(?, ''), nullif(?, ''),nullif(?,''),?,?,nullif(?,''),nullif(?,''),nullif(?,''),?,(SELECT person FROM person_devices WHERE address=?),?,?,
			CASE WHEN ? AND EXISTS(SELECT 1 FROM conversations WHERE id=? AND kind='dm') THEN NULL ELSE 0 END)`,
			env.ID, env.To, in.Body, string(data), c.state, c.why, at.Unix(), in.ReplyTo, in.Status, in.Conv, in.LID,
			in.Kind, in.Origin, in.Emotion, targetJSON(in.Target), at.UnixMilli(), in.PID, in.Sub, refID, refFP, in.AgentID, copyRequirement(c), c.recipientFP, c.groupAdmission,
			local.SendGroup, in.SendGroup != "", in.Topic, topicEventJSON(in.TopicEvent), in.Quote, in.TopicDone, env.To, queuedReply, queuedNewTopic, textDM, in.Conv); err != nil {
			return err
		}
		if err := storeSharedTopicRequirement(tx, c); err != nil {
			return err
		}
		if err := storeRevisionFilesCap(tx, c); err != nil {
			return err
		}
		if err := storeAgentActionRequirements(tx, c); err != nil {
			return err
		}
		if err := storeRequestFollowup(tx, "outbox", env.ID, in.Followup); err != nil {
			return err
		}
		if i == 0 {
			if err := recordRoomContext(tx, in, jobKeyOrSelf(tx, in.From), in.From); err != nil {
				return err
			}
			if err := replyEndsReminder(tx, in.Conv, in.ReplyTo, in.Status); err != nil {
				return err
			}
			if err := turnClosesHeld(tx, in, now.UnixMilli()); err != nil {
				return err
			}
		}
		if in.Human != nil {
			if _, err := tx.Exec(`UPDATE outbox SET human=? WHERE id=?`, humanJSON(in.Human), env.ID); err != nil {
				return err
			}
		}
		for _, a := range in.Attachments { // as addOutbox: what was sent, and what must be uploaded first
			if _, err := tx.Exec(`INSERT INTO sent_attachments(message_id, blob_id, name, size, sha256) VALUES(?, ?, ?, ?, ?)`,
				env.ID, a.Blob.ID, a.Name, a.Size, a.SHA256); err != nil {
				return err
			}
		}
		for _, b := range env.Blobs {
			if localOnlyCopy(c) { // never posted: nothing to upload (dropLocalSpool)
				break
			}
			if _, err := tx.Exec(`INSERT INTO uploads(blob_id, message_id, state) VALUES(?, ?, ?)`, b.ID, env.ID, protocol.BlobUploading); err != nil {
				return err
			}
		}
	}
	if len(selected) > 0 {
		if err := bindReplyReceiver(tx, selected[0], originals); err != nil {
			return err
		}
	}
	if len(copies) > 0 {
		in := copies[0].in
		if in.Sub == envelope.SubRetraction && in.Ref != nil {
			if err := retireRetractedRequest(tx, ControlRef{Conv: in.Conv, ID: in.Ref.ID, Fingerprint: in.Ref.Fingerprint}); err != nil {
				return err
			}
		}
	}
	if jobKey != "" {
		in := local
		if len(copies) > 0 {
			in = copies[0].in
		}
		// Read and acknowledged: it was never received, only asked here.
		// Told as waiting here from the start (statusDue); onJobReady's
		// notifyDaemon wakes the daemon's status sender too.
		if _, err := tx.Exec(`INSERT INTO inbox(id, sender, ts, kind, body, reply_to, received_at, state, verified_by,
			conv, lid, origin, target, content_hash, received_ms, pid, local, acked, read_at, status_due)
			VALUES(?, ?, ?, ?, ?, nullif(?, ''), ?, ?, ?, ?, ?, nullif(?, ''), nullif(?, ''), ?, ?, ?, 1, 1, ?, ?)`,
			first, in.From, in.TS, in.Kind, in.Body, in.ReplyTo, now.Unix(), stateAgentWaiting, jobKey,
			in.Conv, in.LID, in.Origin, targetJSON(in.Target), contentHash(in), now.UnixMilli(), in.PID, now.Unix(), statusDue(stateAgentWaiting, in.Kind)); err != nil {
			return err
		}
	}
	if jobKey != "" {
		in := local
		if len(copies) > 0 {
			in = copies[0].in
		}
		if err := storeRequestFollowup(tx, "inbox", first, in.Followup); err != nil {
			return err
		}
		if _, err := tx.Exec(`UPDATE inbox SET topic=nullif(?,''),topic_event=nullif(?,''),quote=nullif(?,''),topic_done=?,human=nullif(?,'') WHERE id=?`, in.Topic, topicEventJSON(in.TopicEvent), in.Quote, in.TopicDone, humanJSON(in.Human), first); err != nil {
			return err
		}
	}
	if jobKey != "" {
		if _, err := tx.Exec(`UPDATE inbox SET send_group=? WHERE id=?`, local.SendGroup, first); err != nil {
			return err
		}
	}
	if local.Sub == envelope.SubRevision {
		local.Replica = false // the last member's own local-only copy can still amend its own run
		if err := queueRunningRequestEdit(tx, local, jobKeyOrSelf(tx, local.From)); err != nil {
			return err
		}
	}
	return settleSteeringResultIn(tx, first)
}

// turnClosesHeld closes the questions and tasks held for the person
// (stateConvHeld: nothing runs them) in the conversation of turn in, a turn
// the person sent, here or from another of their devices: they answered
// there. Only what had reached this device when the turn was written
// closes: written is that time in Unix milliseconds (now, for a turn sent
// here; the start of the second its device stamped, in.TS, for one from
// another device), so a turn written earlier and delivered late answers
// nothing that came after it. The turn's own copy is left as it is; a
// request to an agent, an agent's output, a control or a record closes
// nothing.
func turnClosesHeld(tx *sql.Tx, in envelope.Inner, written int64) error {
	if in.Conv == "" || in.Sub != "" || in.Target != nil || strings.HasPrefix(in.Origin, envelope.OriginAgentPrefix) {
		return nil
	}
	_, err := tx.Exec(`UPDATE inbox SET state = ?, detail = ? WHERE conv = ? AND state = ? AND id != ? AND coalesce(received_ms, received_at * 1000) <= ?`,
		stateManual, "answered in the conversation", in.Conv, stateConvHeld, in.ID, written)
	return err
}

// waitingCopy is a waiting conversation copy: its recipient and sub (a
// dedicated record needs its own capability before release).
type waitingCopy struct {
	to, sub, required, status, agentID, conv, pid, body string
	human                                               bool   // carries a captured audience (hgp1 besides its requirement)
	humanRaw                                            string // that audience, as stored (rm1 besides it for a room's: roomCopy)
	v                                                   int    // its envelope's version
}

// convWaiting returns the ids and recipients of waiting conversation
// messages.
func (s *store) convWaiting() (map[string]waitingCopy, error) {
	rows, err := s.db.Query(`SELECT id, recipient, coalesce(sub, ''), coalesce(required_cap, ''), coalesce(status, ''), coalesce(agent_id, ''), coalesce(conv, ''), coalesce(pid, ''), coalesce(body, ''), coalesce(human, ''), coalesce(json_extract(envelope, '$.v'), 0) FROM outbox WHERE state = ?`, stateConvWaiting)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := map[string]waitingCopy{}
	for rows.Next() {
		var id string
		var w waitingCopy
		if err := rows.Scan(&id, &w.to, &w.sub, &w.required, &w.status, &w.agentID, &w.conv, &w.pid, &w.body, &w.humanRaw, &w.v); err != nil {
			return nil, err
		}
		w.human = w.humanRaw != ""
		out[id] = w
	}
	return out, rows.Err()
}

// releaseWaiting queues a waiting conversation message for sending.
func (s *store) releaseWaiting(id string) error {
	_, err := s.db.Exec(`UPDATE outbox SET state = ?, error = NULL WHERE id = ? AND state = ?`, stateQueued, id, stateConvWaiting)
	return s.done(err)
}

// ConvMessage is one message of a conversation as this installation holds
// it, sent or received.
type ConvMessage struct {
	humanRaw          string                        // selected physical copy; decoded after logical-copy selection
	scanned           checkedRow                    // its row's columns as read, for the input boundary (promptcheck.go)
	Unread            bool                          `json:"unread,omitempty"`
	Attention         *protocol.AttentionGeneration `json:"attention,omitempty"`
	SendGroup         string                        `json:"send_group,omitempty"`
	Human             *envelope.HumanTurn           `json:"human,omitempty"`
	ExcerptPID        string                        `json:"excerpt_pid,omitempty"` // scope of a claimed snapshot; original PID stays PID
	ID                string                        `json:"id"`                    // this copy's envelope id
	LID               string                        `json:"lid"`                   // the logical id
	Dir               string                        `json:"dir"`                   // in or out
	From              string                        `json:"from"`
	Kind              string                        `json:"kind"`
	Body              string                        `json:"body"`
	ReplyTo           string                        `json:"reply_to,omitempty"`
	Quote             string                        `json:"quote,omitempty"`
	Topic             string                        `json:"topic,omitempty"`
	TopicEvent        *envelope.TopicEvent          `json:"topic_event,omitempty"`
	TopicDone         bool                          `json:"topic_done,omitempty"`
	Sent              int64                         `json:"sent"`
	Delivery          string                        `json:"delivery"`
	Sub               string                        `json:"sub,omitempty"`
	Replica           bool                          `json:"replica,omitempty"`
	OtherDM           bool                          `json:"other_dm,omitempty"` // from another DM with the same person (continuity): outside the requested DM's scope
	conv              string                        // the chat whose rows it came from, for RereadRead
	Origin            string                        `json:"origin,omitempty"`  // the sender's assertion ("" for none)
	Emotion           string                        `json:"emotion,omitempty"` // "" means none sent
	Target            *envelope.Target              `json:"target,omitempty"`
	PID               string                        `json:"pid,omitempty"`         // the agent participation it is for, from or about
	AgentID           string                        `json:"agent_id,omitempty"`    // the named answer/result author, asserted by its host
	Key               string                        `json:"key"`                   // the sender's key fingerprint (received: the key that verified it)
	Claimed           string                        `json:"claimed_key,omitempty"` // history only: the key the forwarding device says sent it (Key is then empty)
	State             string                        `json:"state"`                 // inbox: its response state; outbox: queued, waiting, custody, delivered, not_delivered, …
	Detail            string                        `json:"detail,omitempty"`
	SendStopped       bool                          `json:"send_stopped,omitempty"`
	DeliveryUncertain bool                          `json:"delivery_uncertain,omitempty"`
	AtMS              int64                         `json:"-"`  // local ordering precision; not a signed or portable timestamp
	At                int64                         `json:"at"` // received or created here, unix seconds (listed in that order, to the millisecond)
	liveContext       bool                          // exact retained DM proof, derived while selecting; never a clock comparison

	// An agent's turn (agentTurn) sent by its participation's exact host
	// key, as admission checks it (checkConversationAgent): for history,
	// the original key its own device vouched for. Never inferred from
	// Origin or AgentID; a claimed excerpt is never one. It speaks for the
	// turn as sent (Body): an edit, which any device of the host's person
	// may make, shows in Controls and is not the host key's. status is the
	// turn's own (an agent's progress is a message).
	VerifiedAgent bool `json:"verified_agent"`
	status        string

	// A request this device's agent runs (received, or asked here by this
	// device's own person): the job's state and detail here (agentjob.go).
	Job        string `json:"job,omitempty"`
	JobDetail  string `json:"job_detail,omitempty"`
	JobAttempt int64  `json:"-"` // current local job row; never inferred from an older status

	// Its files: received ones with where they were saved, sent ones as
	// sent (the sender keeps no plaintext to open).
	Attachments []FileInfo `json:"attachments,omitempty"`

	// Sent by this person: Via names the device it was sent from when that
	// is not this one; Copies are the copies this device sent, one per
	// device (State is then the least advanced one's).
	Via    string     `json:"via,omitempty"`
	Copies []ConvCopy `json:"copies,omitempty"`

	// History: forwarded by SyncedFrom, a device of this person; its
	// sender and key (Key is then empty) are that device's word, not
	// verified here, and it never runs anything.
	History    bool      `json:"history,omitempty"`
	SyncedFrom string    `json:"synced_from,omitempty"`
	Controls             // reactions, edits and deletion applied to it (controls.go)
	Exec       *ExecView `json:"exec,omitempty"` // a request: where its executor last said it stands (headless.go)
}

// Status is the original authenticated output status, independent of delivery.
func (m ConvMessage) Status() string { return m.status }

// convMessages lists conv's messages; a local request to this device's own
// agent is listed once, as the message sent, with its job.
// own names the devices of this installation's person (any step of its
// chain): received messages from them are this person's own, sent from
// another device.
type contextMessageSelection struct {
	PID      string
	Grant    []protocol.GrantRef
	Partial  bool
	Invite   string
	Decision string
	After    int64 // earliest original native outbox acceptance; no cross-table comparison
	// Only narrows reads to one warm turn or one awaited request.
	// Authority is still checked per row.
	Only *contextOnly
}

// contextOnly names candidate rows by index: received rows by physical id,
// sent messages by logical id (every copy).
type contextOnly struct {
	In, Out  []string
	awaitLID string // instead of explicit IDs, use the reply links in answerwait.go
}

func (s *store) convMessages(conv, self, selfFP string, own map[string]bool, selection ...*contextMessageSelection) ([]ConvMessage, error) {
	// Scope narrows candidate bodies, but never excludes a previously supplied
	// ref: verified revisions/deletions must be projected before deduplication.
	var selected *contextMessageSelection
	var candidates *contextOnly
	if len(selection) > 0 && selection[0] != nil {
		selected = selection[0]
		candidates = selected.Only
	}
	wait := candidates != nil && candidates.awaitLID != ""
	scoped := selected != nil && !wait
	partial := scoped && selected.Partial
	cursorIn, cursorOut := "", ""
	prefix, join, liveIn, liveOut := "", "", "0", "0"
	var args []any
	if wait {
		prefix = replyParents
		args = append(args, conv, candidates.awaitLID)
	} else if scoped {
		prefix = `WITH context_scope AS (SELECT ? AS reader_pid,? AS invite,? AS decision,? AS after) `
		join = ` CROSS JOIN context_scope c`
		args = append(args, selected.PID, selected.Invite, selected.Decision, selected.After)
		// Ordinary outbox rows are retained (erasure blanks bodies, not rows).
		// Compare the EARLIEST logical copy, including erased/late copies;
		// history/archive carriers cannot stand in for a native original.
		later := `c.after>0 AND (SELECT min(f.rowid) FROM outbox f WHERE f.conv=o.conv AND f.lid=o.lid)>c.after`
		captured := func(table string) string {
			return `EXISTS(SELECT 1 FROM json_each(` + table + `.human,'$.audience') a WHERE json_extract(a.value,'$.pid')=c.reader_pid AND json_extract(a.value,'$.invite')=c.invite AND json_extract(a.value,'$.decision')=c.decision)`
		}
		liveOut = `c.invite<>'' AND coalesce(o.sub,'')='' AND NOT EXISTS(SELECT 1 FROM room_context r WHERE r.conv=o.conv AND r.pid=c.reader_pid AND r.lid=o.lid AND r.fingerprint=?) AND (` + later + ` OR ` + captured("o") + `)`
		// A received copy proves no outbox order. Its exact captured audience,
		// or a reply to a later native LOCAL request, supplies separate proof.
		parent := `o.conv=i.conv AND o.pid=i.pid AND coalesce(o.sub,'')='' AND o.ref_id IS NULL AND ((o.kind='question' AND i.kind='answer') OR (o.kind='task' AND i.kind='result')) AND json_extract(o.target,'$.address')=i.sender AND json_extract(o.target,'$.fingerprint')=i.verified_by AND coalesce(json_extract(o.target,'$.agent_id'),'')=coalesce(i.agent_id,'') AND ` + later
		// Separate probes use the physical-ID and (conv,LID) indexes. An OR
		// predicate makes SQLite scan the conversation for every legacy reply.
		boundParent := `SELECT 1 FROM outbox o WHERE o.id=i.reply_to AND ` + parent + ` UNION ALL SELECT 1 FROM outbox o WHERE o.conv=i.conv AND o.lid=i.reply_to AND ` + parent
		liveIn = `c.invite<>'' AND coalesce(i.sub,'')='' AND i.replica=0 AND coalesce(i.via,'')='' AND i.verified_by IS NOT NULL AND NOT EXISTS(SELECT 1 FROM room_context r WHERE r.conv=i.conv AND r.pid=c.reader_pid AND r.lid=i.lid AND r.fingerprint=i.verified_by) AND (` + captured("i") + ` OR (i.kind IN ('answer','result') AND i.target IS NULL AND EXISTS(` + boundParent + `)))`
	}
	args = append(args, conv)
	if partial {
		granted, _ := json.Marshal(selected.Grant)
		cursorIn = ` AND (` + liveIn + ` OR i.pid=? OR EXISTS(SELECT 1 FROM room_context r WHERE r.conv=i.conv AND r.pid=? AND r.lid=i.lid AND r.fingerprint=i.verified_by)
		 OR EXISTS(SELECT 1 FROM json_each(?) x WHERE json_extract(x.value,'$.lid')=coalesce(i.lid,i.id) AND json_extract(x.value,'$.fingerprint')=coalesce(i.verified_by,i.claimed_fp,'')))`
		args = append(args, selected.PID, selected.PID, string(granted))
		cursorOut = ` AND (` + liveOut + ` OR o.pid=? OR EXISTS(SELECT 1 FROM room_context r WHERE r.conv=o.conv AND r.pid=? AND r.lid=o.lid AND r.fingerprint=?)
		 OR EXISTS(SELECT 1 FROM json_each(?) x WHERE json_extract(x.value,'$.lid')=coalesce(o.lid,o.id) AND json_extract(x.value,'$.fingerprint')=?))`
	}
	onlyIn, onlyOut := "", ""
	convIn := "conv = ?"
	var onlyInIDs, onlyOutIDs []byte
	if wait {
		convIn, onlyIn, onlyOut = "+conv = ?", replyIn, replyOut
	} else if candidates != nil {
		// Probes of the primary key and outbox_lid, never a conversation scan.
		onlyInIDs, _ = json.Marshal(append([]string{}, candidates.In...))
		onlyOutIDs, _ = json.Marshal(append([]string{}, candidates.Out...))
		onlyIn, onlyOut = ` AND i.id IN (SELECT value FROM json_each(?))`, ` AND o.lid IN (SELECT value FROM json_each(?))`
		convIn = "+conv = ?" // the conversation index would scan the room
		args = append(args, string(onlyInIDs))
	}
	args = append(args, self, selfFP)
	if scoped {
		args = append(args, selfFP) // liveOut in SELECT
	}
	args = append(args, conv, selfFP)
	if partial {
		granted, _ := json.Marshal(selected.Grant)
		args = append(args, selfFP, selected.PID, selected.PID, selfFP, string(granted), selfFP)
	}
	if onlyOutIDs != nil {
		args = append(args, string(onlyOutIDs))
	}
	persons, err := s.devicePersons()
	if err != nil {
		return nil, err
	}
	suspended := s.suspendedDevices()
	// A received request's agent_id is its local executor stamp. The
	// request remains its human sender's turn; only replies name an author.
	rows, err := s.db.Query(prefix+`
		SELECT id, lid, 'in', sender, coalesce(verified_by, ''), kind, body, coalesce(reply_to, ''), coalesce(sub, ''), replica, coalesce(origin, ''),
		       coalesce(emotion, ''), coalesce(target, ''), state, coalesce(detail, ''), received_at, received_ms AS ms, coalesce(pid, ''),
		       CASE WHEN pid IS NOT NULL AND state != '' THEN state ELSE '' END, CASE WHEN pid IS NOT NULL AND state != '' THEN coalesce(detail, '') ELSE '' END, CASE WHEN pid IS NOT NULL AND state != '' THEN attempts ELSE 0 END, coalesce(via, ''),
		       CASE WHEN verified_by IS NULL THEN coalesce(claimed_fp, '') ELSE '' END,
		       CASE WHEN kind IN ('question', 'task') THEN '' ELSE coalesce(agent_id, '') END, coalesce(status, ''), coalesce(quote,''), ts, '', coalesce(topic,''),coalesce(topic_event,''),topic_done,0,0,send_group,i.read_at IS NULL,coalesce(i.human,''),`+liveIn+`,`+inboxDelivery+`
		  FROM inbox i`+join+` WHERE `+convIn+` AND local = 0 AND ref_id IS NULL AND coalesce(sub, '') NOT IN `+recordSubs+`
		   AND NOT `+erasedIn+cursorIn+onlyIn+`
		UNION ALL
		SELECT o.id, o.lid, 'out', ?, ?, o.kind, o.body, coalesce(o.reply_to, ''), coalesce(o.sub, ''), 0, coalesce(o.origin, ''),
		       coalesce(o.emotion, ''), coalesce(o.target, ''), o.state, coalesce(o.error, ''), o.created_at, o.created_ms, coalesce(o.pid, ''),
		       coalesce(j.state, ''), coalesce(j.detail, ''), coalesce(j.attempts, 0), o.recipient, '', coalesce(o.agent_id, ''), coalesce(o.status, ''),coalesce(o.quote,''),json_extract(o.envelope,'$.ts'),coalesce(o.recipient_person,''),coalesce(o.topic,''),coalesce(o.topic_event,''),o.topic_done,o.send_stopped,o.send_stopped=1 AND o.state IN ('not_delivered','failed') AND NOT (o.handover_proven=1 AND coalesce(o.handover_started,1)=0),o.send_group,0,coalesce(o.human,''),`+liveOut+`,''
		  FROM outbox o LEFT JOIN inbox j ON j.id = o.id AND j.local = 1`+join+` WHERE o.conv = ? AND coalesce(o.sub, '') NOT IN ('read-sync', 'root-sync', 'history', 'file', 'drive-space', 'group-proof', 'group-context','group-invite','group-consent','group-withdrawal') AND o.ref_id IS NULL
		   AND NOT `+erasedOut+cursorOut+onlyOut+`
		ORDER BY ms, 1`, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	// Scan already takes the address of each message. Grow a slice of
	// those pointers and allocate the final value slice just once.
	var scanned []*ConvMessage
	sent := map[string]int{} // logical id of a message sent here: its index in scanned
	for rows.Next() {
		var m ConvMessage
		var target, to, person, topicEvent string
		var ms int64
		if err := rows.Scan(&m.ID, &m.LID, &m.Dir, &m.From, &m.Key, &m.Kind, &m.Body, &m.ReplyTo, &m.Sub, &m.Replica, &m.Origin,
			&m.Emotion, &target, &m.State, &m.Detail, &m.At, &ms, &m.PID, &m.Job, &m.JobDetail, &m.JobAttempt, &to, &m.Claimed, &m.AgentID, &m.status, &m.Quote, &m.Sent, &person, &m.Topic, &topicEvent, &m.TopicDone, &m.SendStopped, &m.DeliveryUncertain, &m.SendGroup, &m.Unread, &m.humanRaw, &m.liveContext, &m.Delivery); err != nil {
			return nil, err
		}
		m.scanned = scannedRow(m)
		m.AtMS = ms
		if m.AtMS == 0 {
			m.AtMS = m.At * 1000
		}
		if topicEvent != "" {
			json.Unmarshal([]byte(topicEvent), &m.TopicEvent)
		}
		if target != "" {
			m.Target = &envelope.Target{}
			json.Unmarshal([]byte(target), m.Target)
		}
		if m.Dir == "in" && to != "" { // history: forwarded by another device of this person
			m.History, m.SyncedFrom, to = true, to, ""
		}
		switch {
		case m.Dir == "out":
			if person == "" {
				person = persons[to]
			}
			c := ConvCopy{ID: m.ID, To: to, State: m.State, Detail: m.Detail, Own: own[to], Person: person, SendStopped: m.SendStopped, DeliveryUncertain: m.DeliveryUncertain, Suspended: suspended[to]}
			if i, ok := sent[m.LID]; ok {
				scanned[i].SendStopped = scanned[i].SendStopped || m.SendStopped
				scanned[i].DeliveryUncertain = scanned[i].DeliveryUncertain || m.DeliveryUncertain
				scanned[i].Copies = append(scanned[i].Copies, c)
				// The local job belongs to one copy. Keep its full result and
				// actionable id even when another copy sorted first.
				if m.Job != "" {
					scanned[i].ID, scanned[i].Job, scanned[i].JobDetail, scanned[i].JobAttempt = m.ID, m.Job, m.JobDetail, m.JobAttempt
					scanned[i].humanRaw = m.humanRaw
				}
				if rank(c.State) < rank(scanned[i].State) {
					scanned[i].State, scanned[i].Detail = c.State, c.Detail
				}
				// Its id is a copy to someone else when there is one, so a
				// status of the id shown is about them, never about one of
				// this person's own devices.
				if scanned[i].Job == "" && !c.Own && scanned[i].Copies[0].Own && scanned[i].ID == scanned[i].Copies[0].ID {
					scanned[i].ID = c.ID
					scanned[i].humanRaw = m.humanRaw
				}
				continue
			}
			m.Copies = []ConvCopy{c}
			sent[m.LID] = len(scanned)
		case own[m.From]:
			m.Dir, m.Via = "out", m.From
		}
		scanned = append(scanned, &m)
	}
	fileKey := func(m ConvMessage) string {
		if m.Via != "" {
			return "in/" + m.ID // received from another device of this person
		}
		return m.Dir + "/" + m.ID
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	rows.Close()
	var out []ConvMessage
	if len(scanned) != 0 {
		out = make([]ConvMessage, len(scanned))
		for i, m := range scanned {
			out[i] = *m
		}
	}
	// The devices a message sent here was not sealed for at all: listed
	// with it, and the first of another person's names its state.
	// A warm turn's candidates (Only) skip the room-wide reads: undelivered
	// copies are display only, and files are read per candidate.
	only := candidates != nil
	skipped := map[string][]ConvCopy{}
	if wait {
		skipped, err = s.skippedCopies(conv, candidates.awaitLID)
	} else if !only {
		skipped, err = s.skippedCopies(conv, "")
	}
	if err != nil {
		return nil, err
	}
	for lid, cs := range skipped {
		i, ok := sent[lid]
		if !ok {
			continue // not shown (deleted)
		}
		for _, c := range cs {
			c.Own = own[c.To]
			if c.Person == "" {
				c.Person = persons[c.To]
			}
			out[i].Copies = append(out[i].Copies, c)
		}
		out[i].State, out[i].Detail = notSentFirst(out[i].State, out[i].Detail, out[i].Copies)
	}
	var files, receivedFiles, sentFiles map[string][]FileInfo
	if partial || only {
		// Keep the exact chosen copy's manifest and file order. Batch the
		// indexed lookups so a native correction doesn't queue a separate
		// read for every previously delivered message.
		var inIDs, outIDs []string
		for _, m := range out {
			if m.Dir == "out" && m.Via == "" {
				outIDs = append(outIDs, m.ID)
			} else {
				inIDs = append(inIDs, m.ID)
			}
		}
		receivedFiles, sentFiles, err = s.pageFiles(inIDs, outIDs)
	} else {
		files, err = s.convFiles(conv)
	}
	if err != nil {
		return nil, err
	}
	for i := range out {
		// Preserve the exact chosen physical copy, including own-device inbox
		// history and job/counterparty ID selection. Discarded copies never
		// supply authority or introduce a new decoding failure.
		if out[i].humanRaw != "" {
			out[i].Human = &envelope.HumanTurn{}
			if err := json.Unmarshal([]byte(out[i].humanRaw), out[i].Human); err != nil {
				return nil, err
			}
			out[i].humanRaw = ""
		}
		if partial || only {
			if out[i].Dir == "out" && out[i].Via == "" {
				out[i].Attachments = sentFiles[out[i].ID]
			} else {
				out[i].Attachments = receivedFiles[out[i].ID]
			}
		} else {
			out[i].Attachments = files[fileKey(out[i])]
		}
		target := ""
		if out[i].Target != nil {
			target = out[i].Target.Address
		}
		if out[i].Via == "" || out[i].Dir != "out" {
			out[i].Delivery = deliveryFor(out[i].Copies, target)
		}
		for _, copy := range out[i].Copies {
			if copy.State == "custody" || copy.State == "delivered" {
				out[i].SendStopped, out[i].DeliveryUncertain = false, false
			}
		}
	}
	return out, nil
}

// convFiles returns the files of conv's messages by "in/ID" and "out/ID".
func (s *store) convFiles(conv string) (map[string][]FileInfo, error) {
	out := map[string][]FileInfo{}
	rows, err := s.db.Query(`
		SELECT 'in/' || a.message_id, a.blob_id, a.name, a.size, a.sha256, a.ct_size, a.ct_sha256, coalesce(a.saved_path, ''), a.rowid, 0
		  FROM attachments a JOIN inbox i ON i.id = a.message_id WHERE i.conv = ? AND i.local = 0
		UNION ALL
		SELECT 'out/' || f.message_id, f.blob_id, f.name, f.size, f.sha256, 0, '', '', f.rowid, 1
		  FROM sent_attachments f JOIN outbox o ON o.id = f.message_id WHERE o.conv = ?
		ORDER BY 10, 9`, conv, conv)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var key string
		var f FileInfo
		var rowid, sent int64
		if err := rows.Scan(&key, &f.BlobID, &f.Name, &f.Size, &f.SHA256, &f.ctSize, &f.ctSHA256, &f.SavedPath, &rowid, &sent); err != nil {
			return nil, err
		}
		out[key] = append(out[key], f)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	rows.Close()
	for key, files := range out { // known from history only: where its request stands
		for i, f := range files {
			if strings.HasPrefix(f.BlobID, historyBlob) {
				files[i].Availability = "requestable"
				var state string
				if s.db.QueryRow(`SELECT state FROM file_requests WHERE message_id = ? AND sha256 = ?`, strings.TrimPrefix(key, "in/"), f.SHA256).Scan(&state) == nil {
					files[i].Availability = state
				}
			}
		}
	}
	return out, nil
}

// Participation events are append-only: each signed event is stored once,
// by hash, and never changed; a participation's state is resolved from
// them when read (participation.go).

// Bounds of the events held. They limit what a member could pile up, and
// never keep a participation from being stopped: a dismissal that follows
// an event of the participation held here is always stored, once per
// author key (a retry is the same event), whatever else is held; only
// dismissals following an event not held (yet) share a bound.
const (
	maxInvitesPerConversation  = 1000 // participations of one DM
	maxEventsPerParticipation  = 16   // its invite, decisions and events of other kinds
	maxDismissPerParticipation = 16   // its dismissals following an event not held (yet)
	maxPendingPerConversation  = 256  // events of participations whose invite is not held (yet)
)

var errTooManyEvents = errors.New("too many participation events")

// addParticipationEvent stores a verified event (the author's device key
// verified it), once.
func (s *store) addParticipationEvent(ev protocol.ParticipationEvent, raw []byte) error {
	return s.addParticipationEventWith(ev, raw, nil)
}

// addParticipationEventWith stores ev as addParticipationEvent does, in one
// transaction with also, which runs first: its error stores nothing.
func (s *store) addParticipationEventWith(ev protocol.ParticipationEvent, raw []byte, also func(*sql.Tx) error) error {
	tx, err := s.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if also != nil {
		if err := also(tx); err != nil {
			return err
		}
	}
	if err := insertParticipationEvent(tx, ev, raw); err != nil {
		return err
	}
	return s.done(tx.Commit())
}

// insertParticipationEvent stores ev within tx, once, within the bounds.
func insertParticipationEvent(tx *sql.Tx, ev protocol.ParticipationEvent, raw []byte) error {
	var exists, invited int
	if err := tx.QueryRow(`SELECT
		(SELECT count(*) FROM participation_events WHERE hash = ?),
		(SELECT count(*) FROM participation_events WHERE conv = ? AND type = ? AND pid = ?)`,
		ev.Hash(), ev.Conv, protocol.EventInvite, ev.PID).Scan(&exists, &invited); err != nil {
		return err
	}
	if exists > 0 {
		return nil
	}
	const knownPrev = `EXISTS (SELECT 1 FROM participation_events p WHERE p.conv = d.conv AND p.pid = d.pid AND p.hash = d.prev)`
	if ev.Type == protocol.EventDismiss {
		var known, stops, pendingStops int
		if err := tx.QueryRow(`SELECT
			(SELECT count(*) FROM participation_events WHERE conv = ? AND pid = ? AND hash = ?),
			(SELECT count(*) FROM participation_events d WHERE d.conv = ? AND d.pid = ? AND d.type = ? AND d.author = ? AND `+knownPrev+`),
			(SELECT count(*) FROM participation_events d WHERE d.conv = ? AND d.pid = ? AND d.type = ? AND NOT `+knownPrev+`)`,
			ev.Conv, ev.PID, ev.Prev,
			ev.Conv, ev.PID, protocol.EventDismiss, ev.Author.Fingerprint,
			ev.Conv, ev.PID, protocol.EventDismiss).Scan(&known, &stops, &pendingStops); err != nil {
			return err
		}
		switch {
		case known > 0 && stops == 0:
			return storeParticipationEvent(tx, ev, raw) // a stop following what is held: always room
		case known > 0:
			return errTooManyEvents // this key already stopped it
		case pendingStops >= maxDismissPerParticipation:
			return errTooManyEvents
		}
	} else {
		var ofKind int
		if err := tx.QueryRow(`SELECT count(*) FROM participation_events WHERE conv = ? AND pid = ? AND type != ?`,
			ev.Conv, ev.PID, protocol.EventDismiss).Scan(&ofKind); err != nil {
			return err
		}
		if ofKind >= maxEventsPerParticipation {
			return errTooManyEvents
		}
	}
	switch {
	case ev.Type == protocol.EventInvite:
		var invites int
		if err := tx.QueryRow(`SELECT count(*) FROM participation_events WHERE conv = ? AND type = ?`, ev.Conv, protocol.EventInvite).Scan(&invites); err != nil {
			return err
		}
		if invites >= maxInvitesPerConversation {
			return errTooManyEvents
		}
	case invited == 0: // it waits for an invite not held here
		var pending int
		if err := tx.QueryRow(`SELECT count(*) FROM participation_events e WHERE e.conv = ? AND e.type != ? AND NOT EXISTS
			(SELECT 1 FROM participation_events i WHERE i.conv = e.conv AND i.type = ? AND i.pid = e.pid)`,
			ev.Conv, protocol.EventInvite, protocol.EventInvite).Scan(&pending); err != nil {
			return err
		}
		if pending >= maxPendingPerConversation {
			return errTooManyEvents
		}
	}
	return storeParticipationEvent(tx, ev, raw)
}

func storeParticipationEvent(tx *sql.Tx, ev protocol.ParticipationEvent, raw []byte) error {
	_, err := tx.Exec(`INSERT INTO participation_events(hash, conv, pid, type, author, event, received_at, prev) VALUES(?, ?, ?, ?, ?, ?, ?, ?)`,
		ev.Hash(), ev.Conv, ev.PID, ev.Type, ev.Author.Fingerprint, string(raw), time.Now().Unix(), ev.Prev)
	return err
}

// participationEvents returns the events held for a participation.
func (s *store) participationEvents(conv, pid string) ([]protocol.ParticipationEvent, error) {
	return participationEventsIn(s.db, conv, pid)
}

func participationEventsIn(q dbq, conv, pid string) ([]protocol.ParticipationEvent, error) {
	rows, err := q.Query(`SELECT event FROM participation_events WHERE conv = ? AND pid = ? ORDER BY hash`, conv, pid)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []protocol.ParticipationEvent
	for rows.Next() {
		var raw string
		var ev protocol.ParticipationEvent
		if err := rows.Scan(&raw); err != nil {
			return nil, err
		}
		if err := json.Unmarshal([]byte(raw), &ev); err != nil {
			return nil, err
		}
		out = append(out, ev)
	}
	return out, rows.Err()
}

// participationIDs lists the participations with events in conv, and the
// conversation of one participation id.
func (s *store) participationIDs(conv string) ([]string, error) {
	rows, err := s.db.Query(`SELECT DISTINCT pid FROM participation_events WHERE conv = ? ORDER BY pid`, conv)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []string
	for rows.Next() {
		var pid string
		if err := rows.Scan(&pid); err != nil {
			return nil, err
		}
		out = append(out, pid)
	}
	return out, rows.Err()
}

func (s *store) participationConv(pid string) (string, error) {
	var conv string
	err := s.db.QueryRow(`SELECT conv FROM participation_events WHERE pid = ? LIMIT 1`, pid).Scan(&conv)
	if errors.Is(err, sql.ErrNoRows) {
		return "", ErrNoParticipation
	}
	return conv, err
}

// convLIDKeys returns the sender key fingerprints of the messages of conv
// held with logical id lid (received ones by the key that verified them,
// sent ones by selfFP).
func (s *store) convLIDKeys(conv, lid, selfFP string) ([]string, error) {
	rows, err := s.db.Query(`SELECT DISTINCT verified_by FROM inbox WHERE conv = ? AND lid = ?
		UNION SELECT ? FROM outbox WHERE conv = ? AND lid = ?`, conv, lid, selfFP, conv, lid)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []string
	for rows.Next() {
		var fp string
		if err := rows.Scan(&fp); err != nil {
			return nil, err
		}
		out = append(out, fp)
	}
	return out, rows.Err()
}
