package client

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"sort"
	"strings"
	"time"

	"github.com/misunders2d/agentnet/internal/envelope"
	"github.com/misunders2d/agentnet/internal/identity"
	"github.com/misunders2d/agentnet/internal/protocol"
)

// Deleting a conversation (owner decision 2026-10-03: from all of the
// person's own devices). The person's copy of one conversation is erased on
// every device of that person; the other people in it keep theirs, and
// nothing about membership, guests, approvals or running work changes.
//
// What is erased is named exactly: every turn (logical id and sender key)
// of the conversation the deleting device holds. The names travel as a
// version 3 control (sub "clear") to the person's other devices only, held
// for each until it reads clr1 (protocol.CapConvClear), or rem3 for a
// device chat (protocol.CapDeviceClear); a device linked
// later gets every name erased here (replayErased), and one the deleting
// device did not know of gets them from a device that did (forwardClear).
// Each device keeps every erased name (conv_erased), so a copy of an erased
// turn that arrives later, by retry, restart, another device's history or a
// late delivery, is kept only as a skeleton: its ids still stop duplicates,
// nothing shows it.
//
// Nothing else is inferred from names: a turn the deleting device never held
// is not named. Time decides one thing only (owner decision B, 2026-11-30,
// convDeletedAtSchema): a turn sent before the conversation was deleted that
// arrives later is erased on arrival, so it never lists the chat again.
//
// A DM or group with no turn yet (started, nothing said) is deleted too, as
// TDLib's delete_dialog_history removes an empty chat from the list (owner,
// 2026-11-27, for groups too): the deletion then names one marker turn,
// keyed by this device and the deletion's own id, which matches no message
// anywhere. It travels and is replayed like any named turn, so every own
// device leaves the chat out until a turn arrives. The people, membership,
// keys, grants, blocks and agents stay as they are.
//
// A body that unfinished work still needs (a request the worker or a person
// still has to deal with, a reply a selected receiver has not taken, a copy
// not yet sent) is hidden at once and erased by the local change that ends
// that work (eraseLoop, on the daemon's change feed, as the worker's).
//
// A device chat (threads with no conversation: a DM with a person or an
// agent, owner decision 2026-11-27) is deleted the same way: its turns are
// named in a clear with no conversation, held for each own device until it
// reads rem3 (protocol.CapDeviceClear) — an older device refuses such a clear
// as malformed, so it never receives one. The other person keeps theirs.
//
// Deleting one topic (DeleteThread) erases exactly that reply-linked thread;
// deleting the chat (DeleteDeviceChat) erases every topic of its row.
const convClearSchema = `
CREATE TABLE conv_erased(
  conv TEXT NOT NULL,
  key TEXT NOT NULL,
  lid TEXT NOT NULL,
  deletion TEXT NOT NULL,
  shared INTEGER NOT NULL DEFAULT 1,
  PRIMARY KEY(conv, key, lid));
CREATE INDEX conv_erased_unshared ON conv_erased(deletion) WHERE shared = 0;
`

// convDeletedAtSchema keeps when each conversation was last deleted here
// (owner decision B, 2026-11-30): a deleted chat comes back only for a turn
// sent after the deletion. An older turn that arrives late (an offline
// device, a retry, history) is erased on arrival (eraseLateIn) and never
// lists the chat again. "At" is this device's clock when it deleted, or the
// signed time of the deletion another own device sent; a turn's time is its
// sender's signed time, so clocks that disagree by more than the gap between
// a deletion and a new turn could hide that turn.
const convDeletedAtSchema = `CREATE TABLE conv_deleted_at(
  conv TEXT PRIMARY KEY,
  at INTEGER NOT NULL);
`

// noteDeletedAt keeps the latest deletion time of conv.
func noteDeletedAt(tx *sql.Tx, conv string, at int64) error {
	if conv == "" {
		return nil // device chats name their turns only
	}
	_, err := tx.Exec(`INSERT INTO conv_deleted_at(conv, at) VALUES(?, ?) ON CONFLICT(conv) DO UPDATE SET at = max(at, excluded.at)`, conv, at)
	return err
}

// noteErasedTurnsAt keeps, as conv's deletion time on a device told of a
// deletion, the newest signed time of conv's turns erased here. A device's
// own deletion keeps its clock instead (DeleteConversation). A sender's
// time is its own claim: one later than this device received it, or later
// than the clear (clearTS, signed by an own device), is not taken, so a
// turn dated in the future cannot hide the turns that follow it.
func noteErasedTurnsAt(tx *sql.Tx, conv, selfFP string, clearTS int64) error {
	var at sql.NullInt64
	if err := tx.QueryRow(`SELECT max(t) FROM (SELECT i.ts AS t FROM inbox i WHERE i.conv = ? AND i.local = 0 AND i.ts <= i.received_at AND `+erasedIn+`
		UNION ALL SELECT o.created_at FROM outbox o WHERE o.conv = ? AND `+erasedOut+`)`, conv, conv, selfFP).Scan(&at); err != nil || !at.Valid {
		return err
	}
	return noteDeletedAt(tx, conv, min(at.Int64, clearTS))
}

// eraseLateIn erases inbox row id, just stored, when it is a turn of a
// conversation deleted here after the turn was sent (convDeletedAtSchema).
// The name is kept as told (shared): each own device applies its own copy
// of the deletion time.
func eraseLateIn(tx *sql.Tx, id string) error {
	_, err := tx.Exec(`INSERT OR IGNORE INTO conv_erased(conv, key, lid, deletion, shared)
		SELECT i.conv, coalesce(i.verified_by, i.claimed_fp), i.lid, ?, 1 FROM inbox i JOIN conv_deleted_at d ON d.conv = i.conv
		 WHERE i.id = ? AND i.local = 0 AND i.lid IS NOT NULL AND coalesce(i.verified_by, i.claimed_fp) IS NOT NULL
		   AND coalesce(i.sub, '') IN `+erasableSubs+` AND i.ts < d.at`, protocol.NewID(), id)
	return err
}

// erasableSubs are the rows whose text a deletion removes: turns, shared
// excerpts and message controls. Membership, proof, status, decision, file,
// history, drive and deletion rows stay as they are.
const erasableSubs = `('', 'excerpt', 'reaction', 'revision', 'retraction')`

// erasedIn matches inbox rows (alias i) whose turn is erased here;
// erasedInFor names the inbox table or alias t.
var erasedIn = erasedInFor("i")

func erasedInFor(t string) string {
	return `EXISTS (SELECT 1 FROM conv_erased e WHERE e.conv = coalesce(` + t + `.conv, '') AND e.key = coalesce(` + t + `.verified_by, ` + t + `.claimed_fp, '')
	AND e.lid = CASE WHEN ` + t + `.conv IS NULL THEN ` + t + `.id ELSE ` + t + `.lid END)`
}

// erasedOut matches outbox rows (alias o) whose turn is erased here; its one
// argument is this device's own key.
const erasedOut = `EXISTS (SELECT 1 FROM conv_erased e WHERE e.conv = coalesce(o.conv, '') AND e.key = ?
	AND e.lid = CASE WHEN o.conv IS NULL THEN o.id ELSE o.lid END)`

// inConv matches rows (alias t) of conv, "" for rows without one, as a term
// an index on conv serves (coalescing conv first reads every row). It takes
// conv as its one argument either way.
func inConv(t, conv string) string {
	if conv == "" {
		return `(` + t + `.conv IS NULL OR ` + t + `.conv = ?)`
	}
	return t + `.conv = ?`
}

// retainedIn matches inbox rows (alias i) whose text unfinished work needs:
// a request the worker may still run or a person may still accept, decline
// or resolve, and a reply a selected receiver has not taken. A question or
// task for the person in a DM (conv_held) never runs: it is not kept.
const retainedIn = `(i.kind IN ('question', 'task') AND i.state IN ('pending', 'accepted', 'held', 'awaiting', 'running', 'cancel_requested', 'part_waiting', 'helpers_waiting', 'needs_human')
	OR EXISTS (SELECT 1 FROM reply_receiver_inputs x WHERE x.inbox_id = i.id AND x.state = 'pending'))`

// retainedOut matches outbox rows (alias o) not yet handed over.
const retainedOut = `o.state IN ('queued', 'waiting')`

// ConversationDeleted is what a deletion did here.
type ConversationDeleted struct {
	Deletion string `json:"deletion"`
	Erased   int    `json:"erased"`            // turns erased here
	Kept     int    `json:"kept,omitempty"`    // of those, hidden but kept until their work ends
	Devices  int    `json:"devices,omitempty"` // other devices of this person it is queued for (each applies it when it can read it)
	Peers    int    `json:"peers,omitempty"`   // device threads: how many peers' threads it erased
}

// ErrNothingToDelete refuses a deletion that would erase nothing.
var ErrNothingToDelete = errors.New("nothing here to delete")

// ErrNoConversation means no conversation with that id is held here.
var ErrNoConversation = errors.New("no such conversation here")

// convTurns names the erasable turns of conv held here and not erased yet.
func convTurns(q dbq, conv, selfFP string) ([]envelope.Ref, error) {
	rows, err := q.Query(`
		SELECT coalesce(i.verified_by, i.claimed_fp), i.lid FROM inbox i
		 WHERE i.conv = ? AND i.local = 0 AND i.lid IS NOT NULL AND coalesce(i.verified_by, i.claimed_fp) IS NOT NULL AND coalesce(i.sub, '') IN `+erasableSubs+` AND NOT `+erasedIn+`
		UNION
		SELECT ?, o.lid FROM outbox o
		 WHERE o.conv = ? AND o.lid IS NOT NULL AND coalesce(o.sub, '') IN `+erasableSubs+` AND NOT `+erasedOut+`
		ORDER BY 1, 2`, conv, selfFP, conv, selfFP)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []envelope.Ref
	for rows.Next() {
		var r envelope.Ref
		if err := rows.Scan(&r.Fingerprint, &r.ID); err != nil {
			return nil, err
		}
		out = append(out, r)
	}
	return out, rows.Err()
}

// DeleteConversation erases this person's copy of conversation conv here:
// every turn of it held here, by name, and queues those names for this
// person's other devices.
func (a *Agent) DeleteConversation(ctx context.Context, conv string) (ConversationDeleted, error) {
	if _, _, found, err := a.store.conversation(conv); err != nil {
		return ConversationDeleted{}, err
	} else if !found {
		return ConversationDeleted{}, ErrNoConversation
	}
	selfFP := a.Self().Fingerprint()
	// A recovered person's chat shows its earlier DMs too: read its family
	// only when this row holds no turn, before the transaction.
	var family []ConversationInfo
	empty := false
	if turns, err := convTurns(a.store.db, conv, selfFP); err != nil {
		return ConversationDeleted{}, err
	} else if empty = len(turns) == 0; empty {
		if family, err = a.continuityDMs(conv); err != nil {
			return ConversationDeleted{}, err
		}
	}
	out := ConversationDeleted{Deletion: protocol.NewID()}
	tx, err := a.store.db.Begin()
	if err != nil {
		return out, err
	}
	defer tx.Rollback()
	turns, err := convTurns(tx, conv, selfFP)
	if err != nil {
		return out, err
	}
	marker := false
	if len(turns) == 0 {
		// A DM or group that never had a turn here: its deletion names a
		// marker turn of its own (see the top of this file). One deleted
		// already has nothing to delete. The "My agents" room is hidden the
		// same way: its agents still find it (MyAgentsRoomIn).
		if !empty { // its turns went meanwhile
			return out, ErrNothingToDelete
		}
		// A recovered person's chat is one row over the person's DMs
		// (continuityFamily). With no turn in any of them it leaves the list
		// (owner decision D, 2026-11-30): each one not deleted yet gets a
		// marker deletion of its own (shareErased sends one conversation
		// per deletion); a turn in any of them lists the row again
		// (projectContinuityDMs). Nothing is erased: their history stays.
		hide := []string{conv}
		if len(family) > 1 {
			hide = hide[:0]
			for _, f := range family {
				if t, err := convTurns(tx, f.ID, selfFP); err != nil {
					return out, err
				} else if len(t) > 0 {
					return out, ErrNothingToDelete
				}
				hide = append(hide, f.ID)
			}
		}
		deletion := out.Deletion
		for _, id := range hide {
			var erased int
			if err := tx.QueryRow(`SELECT count(*) FROM conv_erased WHERE conv = ?`, id).Scan(&erased); err != nil {
				return out, err
			}
			if erased > 0 {
				continue
			}
			if _, err := tx.Exec(`INSERT INTO conv_erased(conv, key, lid, deletion, shared) VALUES(?, ?, ?, ?, 0)`, id, selfFP, deletion, deletion); err != nil {
				return out, err
			}
			marker, deletion = true, protocol.NewID()
		}
		if !marker {
			return out, ErrNothingToDelete
		}
	}
	for _, t := range turns {
		if _, err := tx.Exec(`INSERT OR IGNORE INTO conv_erased(conv, key, lid, deletion, shared) VALUES(?, ?, ?, ?, 0)`, conv, t.Fingerprint, t.ID, out.Deletion); err != nil {
			return out, err
		}
	}
	if err := noteDeletedAt(tx, conv, time.Now().Unix()); err != nil {
		return out, err
	}
	if err := eraseCoveredIn(tx, conv, selfFP); err != nil {
		return out, err
	}
	if !marker {
		out.Erased = len(turns)
	}
	if out.Kept, err = retainedCount(tx, conv, selfFP); err != nil {
		return out, err
	}
	if err := a.store.done(tx.Commit()); err != nil {
		return out, err
	}
	a.dropErasedFiles(conv)
	out.Devices, err = a.shareErased(ctx)
	notifyDaemon(a.home)
	return out, err
}

// DeleteThread erases exactly the device thread with peer whose earliest
// message is id (ThreadSummary.ID), here: one topic of a device chat. Other
// threads with the same peer stay.
func (a *Agent) DeleteThread(peer, id string) (ConversationDeleted, error) {
	groups, rows, err := a.peerThreadGroups(peer)
	if err != nil {
		return ConversationDeleted{}, err
	}
	for _, g := range groups {
		if len(g) > 0 && directTopicID(g, rows) == id {
			return a.eraseDeviceThreads(map[string]peerThreads{peer: {groups: [][]string{g}, rows: rows}})
		}
	}
	return ConversationDeleted{}, ErrNoMessage
}

// DeleteDeviceChat erases the whole device chat that the thread with peer
// whose earliest message is id belongs to: every topic the chat list shows
// in that one row (the same topicAgentKey: one agent's chat, or the human
// chat with peer), archived ones included. Review-notice-only threads are
// not part of the row and stay.
func (a *Agent) DeleteDeviceChat(peer, id string) (ConversationDeleted, error) {
	all, err := a.Threads()
	if err != nil {
		return ConversationDeleted{}, err
	}
	key := ""
	for _, t := range all {
		if t.Peer == peer && t.ID == id && !t.NoticeOnly { // as the engine: a notice-only thread is not a chat row
			key = topicAgentKey(t)
		}
	}
	if key == "" {
		return ConversationDeleted{}, ErrNoMessage
	}
	want := map[string]map[string]bool{}
	for _, t := range all {
		if !t.NoticeOnly && topicAgentKey(t) == key {
			if want[t.Peer] == nil {
				want[t.Peer] = map[string]bool{}
			}
			want[t.Peer][t.ID] = true
		}
	}
	threads := map[string]peerThreads{}
	for p, ids := range want {
		groups, rows, err := a.peerThreadGroups(p)
		if err != nil {
			return ConversationDeleted{}, err
		}
		pt := peerThreads{rows: rows}
		for _, g := range groups {
			if len(g) > 0 && ids[directTopicID(g, rows)] {
				pt.groups = append(pt.groups, g)
			}
		}
		if len(pt.groups) > 0 {
			threads[p] = pt
		}
	}
	if len(threads) == 0 {
		return ConversationDeleted{}, ErrNoMessage
	}
	return a.eraseDeviceThreads(threads)
}

// peerThreads are some reply-linked threads with one peer and the rows
// peerThreadGroups read with them.
type peerThreads struct {
	groups [][]string
	rows   map[string]threadRow
}

// eraseDeviceThreads erases the named device threads here as one deletion,
// with the controls on their messages.
func (a *Agent) eraseDeviceThreads(threads map[string]peerThreads) (ConversationDeleted, error) {
	selfFP := a.Self().Fingerprint()
	out := ConversationDeleted{Deletion: protocol.NewID()}
	tx, err := a.store.db.Begin()
	if err != nil {
		return out, err
	}
	defer tx.Rollback()
	peers := make([]string, 0, len(threads))
	for peer := range threads {
		peers = append(peers, peer)
	}
	sort.Strings(peers) // one order every time
	out.Peers = len(peers)
	for _, peer := range peers {
		pt := threads[peer]
		for _, thread := range pt.groups {
			for _, m := range thread {
				key := selfFP
				err := tx.QueryRow(`SELECT author_fp FROM device_history_rows WHERE id=? LIMIT 1`, m).Scan(&key)
				if err != nil && !errors.Is(err, sql.ErrNoRows) {
					return out, err
				}
				if errors.Is(err, sql.ErrNoRows) && pt.rows[m].in {
					if err := tx.QueryRow(`SELECT coalesce(verified_by,claimed_fp) FROM inbox WHERE id = ? AND conv IS NULL`, m).Scan(&key); err != nil {
						return out, err
					}
				}
				if _, err := tx.Exec(`INSERT OR IGNORE INTO conv_erased(conv, key, lid, deletion, shared) VALUES('', ?, ?, ?, 0)`, key, m, out.Deletion); err != nil {
					return out, err
				}
				out.Erased++
			}
			if err := forgetTopics(tx, peer, thread); err != nil { // its name and marks go with it (topics.go)
				return out, err
			}
		}
	}
	// Controls on its messages are erased with them.
	if _, err := tx.Exec(`INSERT OR IGNORE INTO conv_erased(conv, key, lid, deletion, shared)
		SELECT '', coalesce(i.verified_by,i.claimed_fp), i.id, ?, 0 FROM inbox i JOIN conv_erased t ON t.conv = '' AND t.lid = i.ref_id AND t.key = i.ref_fp
		 WHERE i.conv IS NULL AND i.ref_id IS NOT NULL AND coalesce(i.verified_by,i.claimed_fp) IS NOT NULL AND t.deletion = ?
		UNION SELECT '', ?, o.id, ?, 0 FROM outbox o JOIN conv_erased t ON t.conv = '' AND t.lid = o.ref_id AND t.key = o.ref_fp
		 WHERE o.conv IS NULL AND o.ref_id IS NOT NULL AND t.deletion = ?`, out.Deletion, out.Deletion, selfFP, out.Deletion, out.Deletion); err != nil {
		return out, err
	}
	if err := eraseCoveredIn(tx, "", selfFP); err != nil {
		return out, err
	}
	if out.Kept, err = retainedCount(tx, "", selfFP); err != nil {
		return out, err
	}
	if err := a.store.done(tx.Commit()); err != nil {
		return out, err
	}
	a.dropErasedFiles("")
	// The person's other devices erase the same turns (shared state follows
	// the person, AGENTS.md); each applies it once it reads rem3.
	out.Devices, err = a.shareErased(context.Background())
	notifyDaemon(a.home)
	return out, err
}

// eraseCoveredIn blanks what erased turns of conv ("" for device threads)
// still say here, except what unfinished work needs (retainedIn/Out). Ids,
// states and receipts stay: they stop duplicates and keep authority.
func eraseCoveredIn(tx *sql.Tx, conv, selfFP string) error {
	if _, err := tx.Exec(`UPDATE inbox SET body = '' WHERE id IN (SELECT i.id FROM inbox i WHERE `+inConv("i", conv)+` AND i.local = 0
		AND coalesce(i.sub, '') IN `+erasableSubs+` AND i.body <> '' AND `+erasedIn+` AND NOT `+retainedIn+`)`, conv); err != nil {
		return err
	}
	// This device's own requests to its own agent (convstore: local rows, the
	// job of a sent turn) follow the sent turn.
	if _, err := tx.Exec(`UPDATE inbox SET body = '' WHERE id IN (SELECT i.id FROM inbox i JOIN outbox o ON o.id = i.id WHERE i.local = 1 AND `+inConv("o", conv)+`
		AND i.body <> '' AND `+erasedOut+` AND NOT `+retainedIn+`)`, conv, selfFP); err != nil {
		return err
	}
	if _, err := tx.Exec(`UPDATE outbox SET body = '' WHERE id IN (SELECT o.id FROM outbox o WHERE `+inConv("o", conv)+`
		AND coalesce(o.sub, '') IN `+erasableSubs+` AND o.body <> '' AND `+erasedOut+` AND NOT `+retainedOut+`)`, conv, selfFP); err != nil {
		return err
	}
	// History copies this device forwarded or queued of an erased turn.
	_, err := tx.Exec(`UPDATE outbox SET body = '' WHERE id IN (SELECT o.id FROM outbox o WHERE o.conv = ? AND o.sub = 'history' AND o.body <> '' AND NOT `+retainedOut+`
		AND EXISTS (SELECT 1 FROM conv_erased e WHERE e.conv = o.conv AND e.key = json_extract(o.body, '$.from_key') AND e.lid = json_extract(o.body, '$.lid')))`, conv)
	return err
}

// eraseArrivalIn keeps only the skeleton of inbox row id, just stored,
// when its turn is erased here and no unfinished work needs its text: a
// late copy of an erased turn never shows (views leave erased turns out) and
// keeps no text.
func eraseArrivalIn(tx *sql.Tx, id string) error {
	if err := eraseLateIn(tx, id); err != nil {
		return err
	}
	_, err := tx.Exec(eraseArrival, id)
	return err
}

var eraseArrival = `UPDATE inbox SET body = '' WHERE id IN (SELECT i.id FROM inbox i WHERE i.id = ? AND i.local = 0
		AND coalesce(i.sub, '') IN ` + erasableSubs + ` AND i.body <> '' AND ` + erasedIn + ` AND NOT ` + retainedIn + `)`

// residualCount counts erased rows of conv whose text no unfinished work
// needs any more but is still here: what eraseCoveredIn would blank now
// (a request whose work has ended, a reply taken, a copy handed over).
// Sent rows are found from conv's erased turns (`erasedOut` read from the
// other side): a row without a conversation by id, any other by
// conversation and logical id. Each row matches one erased turn at most, so
// the count equals a scan of every sent row, which a large store cannot
// afford.
func residualCount(q querier, conv, selfFP string) (int, error) {
	var n int
	err := q.QueryRow(`SELECT
		(SELECT count(*) FROM inbox i WHERE `+inConv("i", conv)+` AND i.local = 0 AND coalesce(i.sub, '') IN `+erasableSubs+` AND i.body <> '' AND `+erasedIn+` AND NOT `+retainedIn+`)
		+ (SELECT count(*) FROM inbox i JOIN outbox o ON o.id = i.id WHERE i.local = 1 AND `+inConv("o", conv)+` AND i.body <> '' AND `+erasedOut+` AND NOT `+retainedIn+`)
		+ (SELECT count(*) FROM conv_erased e JOIN outbox o ON o.id = e.lid AND o.conv IS NULL
		   WHERE e.conv = ? AND e.conv = '' AND e.key = ? AND coalesce(o.sub, '') IN `+erasableSubs+` AND o.body <> '' AND NOT `+retainedOut+`)
		+ (SELECT count(*) FROM conv_erased e JOIN outbox o ON o.conv = e.conv AND o.lid = e.lid
		   WHERE e.conv = ? AND e.key = ? AND coalesce(o.sub, '') IN `+erasableSubs+` AND o.body <> '' AND NOT `+retainedOut+`)
		+ (SELECT count(*) FROM outbox o WHERE o.conv = ? AND o.sub = 'history' AND o.body <> '' AND NOT `+retainedOut+`
		   AND EXISTS (SELECT 1 FROM conv_erased e WHERE e.conv = o.conv AND e.key = json_extract(o.body, '$.from_key') AND e.lid = json_extract(o.body, '$.lid')))`,
		conv, conv, selfFP, conv, selfFP, conv, selfFP, conv).Scan(&n)
	return n, err
}

// retainedCount counts erased turns of conv kept for unfinished work.
func retainedCount(q querier, conv, selfFP string) (int, error) {
	var n, m int
	if err := q.QueryRow(`SELECT count(*) FROM inbox i WHERE `+inConv("i", conv)+` AND i.local = 0 AND i.body <> '' AND `+erasedIn+` AND `+retainedIn, conv).Scan(&n); err != nil {
		return 0, err
	}
	if err := q.QueryRow(`SELECT count(DISTINCT CASE WHEN o.conv IS NULL THEN o.id ELSE o.lid END) FROM outbox o WHERE `+inConv("o", conv)+` AND coalesce(o.sub, '') IN `+erasableSubs+`
		AND o.body <> '' AND `+erasedOut+` AND `+retainedOut, conv, selfFP).Scan(&m); err != nil {
		return 0, err
	}
	return n + m, nil
}

// dropErasedFiles removes this device's cached and kept file copies of the
// erased turns of conv whose text is gone: a cached download (ciphertext for
// this device), and a kept copy of a sent file unless a sent turn not erased
// still has it. Saved files are the person's and stay. It reports whether
// such a file, or a download of one, is still here after trying.
func (a *Agent) dropErasedFiles(conv string) (left bool) {
	release, err := a.scheduledFilesLock()
	if err != nil {
		return true
	}
	defer release()
	// Kept history pages the deletion passed will never be imported.
	left = a.dropKeptPages() != nil
	selfFP := a.Self().Fingerprint()
	if rows, err := a.store.db.Query(`SELECT a.blob_id FROM attachments a JOIN inbox i ON i.id = a.message_id
		WHERE `+inConv("i", conv)+` AND i.local = 0 AND i.body = '' AND `+erasedIn+` AND NOT `+retainedIn, conv); err == nil {
		var blobs []string
		for rows.Next() {
			var blob string
			if rows.Scan(&blob) == nil && !strings.HasPrefix(blob, historyBlob) {
				blobs = append(blobs, blob)
			}
		}
		rows.Close()
		for _, blob := range blobs {
			os.Remove(a.downloadPath(blob))
			os.Remove(a.downloadPath(blob) + ".part")
			left = left || anyPresent(a.downloadPath(blob), a.downloadPath(blob)+".part", a.downloadPath(blob)+".direct")
		}
	} else {
		left = true
	}
	// Sent rows of conv's erased turns, found from conv_erased as in
	// residualCount: the same rows as an outbox scan, without reading it.
	rows, err := a.store.db.Query(`SELECT DISTINCT s.sha256 FROM (
		  SELECT o.id, o.body, o.state FROM conv_erased e JOIN outbox o ON o.id = e.lid AND o.conv IS NULL WHERE e.conv = ? AND e.conv = '' AND e.key = ?
		  UNION ALL SELECT o.id, o.body, o.state FROM conv_erased e JOIN outbox o ON o.conv = e.conv AND o.lid = e.lid WHERE e.conv = ? AND e.key = ?
		) o JOIN sent_attachments s ON s.message_id = o.id
		WHERE o.body = '' AND NOT `+retainedOut+`
		AND NOT `+scheduledKeptReference+`
		AND NOT EXISTS (SELECT 1 FROM sent_attachments s2 JOIN outbox o2 ON o2.id = s2.message_id WHERE s2.sha256 = s.sha256
		  AND NOT EXISTS (SELECT 1 FROM conv_erased e WHERE e.conv = coalesce(o2.conv, '') AND e.key = ? AND e.lid = CASE WHEN o2.conv IS NULL THEN o2.id ELSE o2.lid END))`,
		conv, selfFP, conv, selfFP, selfFP)
	if err != nil {
		return true
	}
	var shas []string
	for rows.Next() {
		var sha string
		if rows.Scan(&sha) == nil {
			shas = append(shas, sha)
		}
	}
	rows.Close()
	for _, sha := range shas {
		os.Remove(a.keptPath(sha))
		left = left || anyPresent(a.keptPath(sha))
	}
	return left
}

// anyPresent reports whether any of paths exists (or cannot be checked).
func anyPresent(paths ...string) bool {
	for _, p := range paths {
		if _, err := os.Stat(p); !os.IsNotExist(err) {
			return true
		}
	}
	return false
}

// admitClear admits a deletion from another device of this installation's
// own person; from anyone else it is refused (held invalid), never applied.
// It is no conversation act: membership is not asked, nothing is decided.
// It erases exactly the turns it names, nothing else.
func (a *Agent) admitClear(ctx context.Context, env envelope.Envelope, in envelope.Inner, sender identity.Public, fromQuarantine bool, hold func(string, string) error) error {
	var part envelope.Clear
	if err := json.Unmarshal([]byte(in.Body), &part); err != nil || in.Ref == nil {
		return hold(reasonInvalid, "a malformed conversation deletion")
	}
	me, ok, err := a.store.selfPerson(a.Address)
	if err != nil {
		return err
	}
	if !ok || !me.has(env.From, sender.Fingerprint()) || env.From == a.Address {
		return hold(reasonInvalid, "a conversation deletion comes only from another current device of this person")
	}
	// The names are kept even while the conversation is not here: a device
	// linked after the deletion never gets a chat that has nothing later
	// (syncRoots, history), and a named turn that arrives later, from any
	// device, is kept as a skeleton. Holding it would leave it held for good.
	// A device chat (no conversation, rem3) names its turns alone.
	selfFP := a.Self().Fingerprint()
	tx, err := a.store.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	now := time.Now()
	// The row is this carrier's own (its envelope ID): its delivered receipt
	// is due (acked 0), or the relay keeps it in custody and pushes it again
	// on every connection (MIXED-1).
	res, err := tx.Exec(`INSERT OR IGNORE INTO inbox(id, sender, ts, kind, body, received_at, state, verified_by, conv, lid, sub, replica, received_ms, ref_id, ref_fp, read_at, acked)
		VALUES(?, ?, ?, ?, ?, ?, '', ?, ?, ?, ?, 1, ?, ?, ?, ?, 0)`,
		in.ID, in.From, in.TS, in.Kind, in.Body, now.Unix(), sender.Fingerprint(), in.Conv, in.LID, in.Sub, now.UnixMilli(), in.Ref.ID, in.Ref.Fingerprint, now.Unix())
	if err != nil {
		return err
	}
	if fromQuarantine {
		if _, err := tx.Exec(`DELETE FROM quarantine WHERE id = ?`, in.ID); err != nil {
			return err
		}
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return tx.Commit() // this copy is applied already
	}
	turns := append([]envelope.Ref{*in.Ref}, part.Turns...)
	for _, t := range turns {
		if _, err := tx.Exec(`INSERT OR IGNORE INTO conv_erased(conv, key, lid, deletion) VALUES(?, ?, ?, ?)`, in.Conv, t.Fingerprint, t.ID, part.Deletion); err != nil {
			return err
		}
	}
	if in.Conv == "" { // a device chat's topics: their names and marks go with them (forgetTopics)
		for _, t := range turns {
			if _, err := tx.Exec(`DELETE FROM topic_state WHERE topic = ?`, t.ID); err != nil {
				return err
			}
		}
	}
	// Not the clear's own time: a replayed or forwarded clear (replayErased,
	// forwardClear) is sent later and would hide turns sent after the
	// deletion. The newest erased turn here is never later than it.
	if err := noteErasedTurnsAt(tx, in.Conv, selfFP, in.TS); err != nil {
		return err
	}
	if err := eraseCoveredIn(tx, in.Conv, selfFP); err != nil {
		return err
	}
	if err := a.store.done(tx.Commit()); err != nil {
		return err
	}
	a.dropErasedFiles(in.Conv)
	a.forwardClear(me, in, turns)
	return nil
}

// clearPart is one part of a deletion to send.
type clearPart struct {
	conv, lid string
	ref       envelope.Ref
	body      envelope.Clear
}

// clearParts splits the turns of one deletion into parts: each names its
// first turn as Ref and the rest as Turns, and stands alone.
func clearParts(conv, deletion string, turns []envelope.Ref) []clearPart {
	var parts []clearPart
	for start := 0; start < len(turns); start += envelope.MaxClearTurns + 1 {
		chunk := turns[start:min(start+envelope.MaxClearTurns+1, len(turns))]
		parts = append(parts, clearPart{conv: conv, lid: protocol.NewID(), ref: chunk[0], body: envelope.Clear{Deletion: deletion, Turns: chunk[1:]}})
	}
	for i := range parts {
		parts[i].body.Part, parts[i].body.Parts = i+1, len(parts)
	}
	return parts
}

// clearCopies seals parts for devs (other devices of this person), each
// held until that device reads clr1, or rem3 for a device chat (conv
// ""). The fan names this person's roster:
// the copies go to its devices only.
func (a *Agent) clearCopies(me personRow, devs []identity.Public, parts []clearPart) ([]outCopy, error) {
	var copies []outCopy
	fan := []envelope.Fan{{Person: me.info.Person, Roster: me.info.Roster}}
	for _, p := range parts {
		body, _ := json.Marshal(p.body)
		ref := p.ref
		for _, dev := range devs {
			recipient, err := dev.Recipient()
			if err != nil {
				return nil, err
			}
			in := envelope.Inner{V: envelope.Version3, ID: protocol.NewID(), From: a.Address, To: dev.Address, TS: time.Now().Unix(),
				Kind: envelope.KindMessage, Sub: envelope.SubClear, Body: string(body), Ref: &ref, Conv: p.conv, LID: p.lid, Replica: true, Fan: fan}
			env, err := envelope.Seal(in, a.id.Sign, recipient)
			if err != nil {
				return nil, err
			}
			required := protocol.CapConvClear
			if p.conv == "" { // a device chat: older devices refuse it as malformed (envelope.go)
				required = protocol.CapDeviceClear
			}
			copies = append(copies, outCopy{env: env, in: in, state: stateQueued, required: required, recipientFP: dev.Fingerprint()})
		}
	}
	return copies, nil
}

// otherDevices are this person's current devices besides this one.
func (a *Agent) otherDevices(me personRow) []identity.Public {
	var out []identity.Public
	for _, d := range me.roster.Devices {
		if d.Address != a.Address {
			out = append(out, d)
		}
	}
	return out
}

// shareErased queues every deletion made here whose turns this person's
// other devices have not been told, marking them told in the same
// transaction; after a crash the next wake does it. It reports how many
// devices the last one was queued for.
func (a *Agent) shareErased(ctx context.Context) (int, error) {
	me, ok, err := a.store.selfPerson(a.Address)
	if err != nil || !ok {
		return 0, err
	}
	rows, err := a.store.db.Query(`SELECT DISTINCT deletion, conv FROM conv_erased WHERE shared = 0 ORDER BY deletion`)
	if err != nil {
		return 0, err
	}
	type pending struct{ deletion, conv string }
	var all []pending
	for rows.Next() {
		var p pending
		if err := rows.Scan(&p.deletion, &p.conv); err != nil {
			rows.Close()
			return 0, err
		}
		all = append(all, p)
	}
	rows.Close()
	devs := a.otherDevices(me)
	for _, p := range all {
		var turns []envelope.Ref
		trows, err := a.store.db.Query(`SELECT key, lid FROM conv_erased WHERE deletion = ? AND shared = 0 ORDER BY key, lid`, p.deletion)
		if err != nil {
			return 0, err
		}
		for trows.Next() {
			var r envelope.Ref
			if err := trows.Scan(&r.Fingerprint, &r.ID); err != nil {
				trows.Close()
				return 0, err
			}
			turns = append(turns, r)
		}
		trows.Close()
		copies, err := a.clearCopies(me, devs, clearParts(p.conv, p.deletion, turns))
		if err != nil {
			return 0, err
		}
		mark := func(tx *sql.Tx, _ string) error {
			res, err := tx.Exec(`UPDATE conv_erased SET shared = 1 WHERE deletion = ? AND shared = 0`, p.deletion)
			if err != nil {
				return err
			}
			if n, _ := res.RowsAffected(); n != int64(len(turns)) {
				return errShared // another sweep queued it meanwhile: these copies are not stored
			}
			return nil
		}
		if len(copies) == 0 { // no other device yet: a device linked later is told by replayErased
			err = inTx(a.store.db, mark)
		} else {
			err = a.store.addConvOutbox(copies, envelope.Inner{}, mark, "")
		}
		if err != nil && !errors.Is(err, errShared) {
			return 0, err
		}
	}
	if len(all) > 0 {
		a.kickNow() // queued copies go out with the outbox, each when its device reads clr1 (rem3 for a device chat)
	}
	return len(devs), nil
}

// errShared stops queuing a deletion another sweep queued meanwhile.
var errShared = errors.New("conversation deletion queued already")

// inTx runs f in a transaction of its own.
func inTx(db *storeDB, f func(*sql.Tx, string) error) error {
	tx, err := db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if err := f(tx, ""); err != nil {
		return err
	}
	return tx.Commit()
}

// forwardClear tells this person's devices that the deleting device did
// not know of (its fan named an older roster) the same turns, as this
// device's own deletion.
func (a *Agent) forwardClear(me personRow, in envelope.Inner, turns []envelope.Ref) {
	var sentTo string
	for _, f := range in.Fan {
		if f.Person == me.info.Person {
			sentTo = f.Roster
		}
	}
	if sentTo == "" || sentTo == me.info.Roster {
		return
	}
	old, ok, err := a.store.chainStep(me.info.Person, sentTo)
	if err != nil || !ok {
		return
	}
	var devs []identity.Public
	for _, d := range me.roster.Devices {
		if d.Address != a.Address && d.Address != in.From && !old.Has(d.Address, d.Fingerprint()) {
			devs = append(devs, d)
		}
	}
	if len(devs) > 0 {
		a.sendErased(me, devs, in.Conv, turns)
	}
}

// replayErased tells dev, a device of this person just linked here, every
// turn erased here, conversation by conversation.
func (a *Agent) replayErased(dev identity.Public) {
	me, ok, err := a.store.selfPerson(a.Address)
	if err != nil || !ok {
		return
	}
	rows, err := a.store.db.Query(`SELECT conv, key, lid FROM conv_erased ORDER BY conv, key, lid`)
	if err != nil {
		return
	}
	byConv := map[string][]envelope.Ref{}
	var convs []string
	for rows.Next() {
		var conv string
		var r envelope.Ref
		if rows.Scan(&conv, &r.Fingerprint, &r.ID) != nil {
			continue
		}
		if _, ok := byConv[conv]; !ok {
			convs = append(convs, conv)
		}
		byConv[conv] = append(byConv[conv], r)
	}
	rows.Close()
	for _, conv := range convs {
		a.sendErased(me, []identity.Public{dev}, conv, byConv[conv])
	}
}

// sendErased queues turns of conv to devs as a deletion of this device's
// own.
func (a *Agent) sendErased(me personRow, devs []identity.Public, conv string, turns []envelope.Ref) {
	copies, err := a.clearCopies(me, devs, clearParts(conv, protocol.NewID(), turns))
	if err == nil && len(copies) > 0 {
		err = a.store.addConvOutbox(copies, envelope.Inner{}, nil, "")
	}
	if err != nil {
		a.Logf("conversation deletion of %s: %v", conv, err)
		return
	}
	a.kickNow()
}

// eraseLoop runs sweepErased now (a restart after a crash) and after a local
// content change only when the sweep has work, so a store with nothing to
// erase is never swept:
//   - a turn was erased since the last look (any deletion path, this device
//     or another of the person's devices);
//   - an erased turn's text is here and no unfinished work needs it: a late
//     or retried copy, history, or a request whose work has ended, a reply
//     taken, a copy handed over;
//   - the last sweep left something: a deletion not yet told to the person's
//     other devices, a file of an erased turn still here, or a failure.
//
// Typing and presence pulses change nothing stored and never wake it. No
// timer.
func (a *Agent) eraseLoop(ctx context.Context) {
	var swept uint64
	var mark eraseMark
	first, held := true, false
	for {
		view, changed := a.ViewChanges() // before looking, so no change is missed
		if first || view.Content != swept {
			swept = view.Content
			next, due := a.eraseDue(mark, first || held)
			if due {
				held = a.sweepErased(ctx)
			}
			mark, first = next, false
		}
		select {
		case <-ctx.Done():
			return
		case <-changed:
		}
	}
}

// eraseMark is what the last look saw. conv_erased only grows, so its count
// and newest row tell whether a turn was erased since. moved is the newest
// write to a chat or thread it knew, and waiting the messages held for a reply
// session, whose release moves no such mark.
type eraseMark struct {
	erased, erasedMax int64
	waiting           string
	moved             int64
}

// eraseDue reports whether a sweep has work: when held, a turn was erased
// since last, an erased turn's text is here that no work needs, or a read
// fails.
func (a *Agent) eraseDue(last eraseMark, held bool) (eraseMark, bool) {
	var cur eraseMark
	if err := a.store.db.QueryRow(`SELECT count(*), coalesce(max(rowid), 0) FROM conv_erased`).Scan(&cur.erased, &cur.erasedMax); err != nil {
		return last, true
	}
	if err := a.store.db.QueryRow(`SELECT coalesce(group_concat(inbox_id), '') FROM (SELECT inbox_id FROM reply_receiver_inputs WHERE state = 'pending' ORDER BY inbox_id)`).Scan(&cur.waiting); err != nil {
		return last, true
	}
	moved, next, err := a.movedSince(last.moved)
	if err != nil {
		return last, true
	}
	cur.moved = next
	if held || cur.erased != last.erased || cur.erasedMax != last.erasedMax {
		return cur, true
	}
	if cur.erased == 0 {
		return cur, false
	}
	selfFP := a.Self().Fingerprint()
	var left bool
	if moved.all || cur.waiting != last.waiting {
		left, err = erasedTextHere(a.store.db, selfFP)
	} else {
		// Text comes back or is let go only by a write to its own row.
		if moved.threads {
			moved.convs = append(moved.convs, "")
		}
		if len(moved.convs) > 0 {
			left, err = erasedTurnText(a.store.db, selfFP, moved.convs)
		}
		if err == nil && !left && moved.copies {
			left, err = erasedCopyText(a.store.db)
		}
	}
	return cur, err != nil || left
}

// erasedTextHere reports whether any erased turn still holds text that no
// unfinished work needs: what a sweep would erase, over every conversation.
// It is driven from conv_erased (CROSS JOIN keeps that order) and looks rows
// up by index, so it never reads all of inbox or outbox. Rows match as in
// erasedIn and erasedOut: without a conversation by id, any other by
// conversation and logical id.
func erasedTextHere(q querier, selfFP string) (bool, error) {
	if left, err := erasedTurnText(q, selfFP, nil); err != nil || left {
		return left, err
	}
	return erasedCopyText(q)
}

// erasedTurnText is erasedTextHere for the turns themselves: of convs (""
// names the device threads), nil for every conversation.
func erasedTurnText(q querier, selfFP string, convs []string) (bool, error) {
	within, args := "", []any{selfFP}
	if convs != nil {
		within, args = ` AND e.conv IN (SELECT value FROM json_each(?2))`, append(args, jsonList(convs))
	}
	var left bool
	err := q.QueryRow(`SELECT EXISTS (SELECT 1 FROM conv_erased e CROSS JOIN inbox i ON i.id = e.lid AND i.conv IS NULL
		  WHERE e.conv = ''`+within+` AND i.local = 0 AND coalesce(i.sub, '') IN `+erasableSubs+` AND i.body <> '' AND coalesce(i.verified_by, i.claimed_fp, '') = e.key AND NOT `+retainedIn+`)
		OR EXISTS (SELECT 1 FROM conv_erased e CROSS JOIN inbox i ON i.conv = e.conv AND i.lid = e.lid
		  WHERE i.local = 0`+within+` AND coalesce(i.sub, '') IN `+erasableSubs+` AND i.body <> '' AND coalesce(i.verified_by, i.claimed_fp, '') = e.key AND NOT `+retainedIn+`)
		OR EXISTS (SELECT 1 FROM conv_erased e CROSS JOIN outbox o ON o.id = e.lid AND o.conv IS NULL WHERE e.conv = ''`+within+` AND e.key = ?1 AND (`+erasedSentText+`))
		OR EXISTS (SELECT 1 FROM conv_erased e CROSS JOIN outbox o ON o.conv = e.conv AND o.lid = e.lid WHERE e.key = ?1`+within+` AND (`+erasedSentText+`))`,
		args...).Scan(&left)
	return left, err
}

// erasedCopyText is erasedTextHere for the history copies this device sent.
func erasedCopyText(q querier) (bool, error) {
	var left bool
	err := q.QueryRow(`SELECT EXISTS (SELECT 1 FROM outbox o WHERE o.sub = 'history' AND o.body <> '' AND NOT ` + retainedOut + ` AND o.conv IN (SELECT conv FROM conv_erased)
		  AND EXISTS (SELECT 1 FROM conv_erased e WHERE e.conv = o.conv AND e.key = json_extract(o.body, '$.from_key') AND e.lid = json_extract(o.body, '$.lid')))`).Scan(&left)
	return left, err
}

// erasedSentText matches a sent row (alias o) of an erased turn whose text,
// or its own received copy's, is still here and no work needs it.
const erasedSentText = `coalesce(o.sub, '') IN ` + erasableSubs + ` AND o.body <> '' AND NOT ` + retainedOut + `
	OR EXISTS (SELECT 1 FROM inbox i WHERE i.id = o.id AND i.local = 1 AND i.body <> '' AND NOT ` + retainedIn + `)`

// sweepErased erases what erased turns kept for work that has since ended,
// drops their files and queues what is still untold (after a crash). It
// reports whether anything is still held: an untold deletion or a file still
// here (or a failure). Text kept for unfinished work is not: eraseDue finds
// it once the work ends.
func (a *Agent) sweepErased(ctx context.Context) (held bool) {
	a.eraseSweeps.Add(1)
	selfFP := a.Self().Fingerprint()
	rows, err := a.store.db.Query(`SELECT DISTINCT conv FROM conv_erased`)
	if err != nil {
		return true
	}
	var convs []string
	for rows.Next() {
		var c string
		if rows.Scan(&c) == nil {
			convs = append(convs, c)
		}
	}
	rows.Close()
	if len(convs) == 0 {
		return false
	}
	for _, conv := range convs {
		if left, err := residualCount(a.store.db, conv, selfFP); err != nil {
			held = true
		} else if left > 0 {
			tx, err := a.store.db.Begin()
			if err != nil {
				return true
			}
			if err := eraseCoveredIn(tx, conv, selfFP); err != nil {
				tx.Rollback()
				held = true
				continue
			}
			if a.store.done(tx.Commit()) != nil {
				held = true
				continue
			}
		}
		if a.dropErasedFiles(conv) { // also what a crash after the erasing commit left
			held = true
		}
	}
	if _, err := a.shareErased(ctx); err != nil {
		a.Logf("conversation deletions: %v", err)
		held = true
	}
	// Untold deletions hold the sweep until shared, but only with a person:
	// with none there is no other device to tell yet, and holding would
	// re-sweep on every change (they are shared once this device has one).
	var untold bool
	if _, mine, err := a.store.selfPerson(a.Address); err != nil {
		held = true
	} else if mine {
		if err := a.store.db.QueryRow(`SELECT EXISTS (SELECT 1 FROM conv_erased WHERE shared = 0)`).Scan(&untold); err != nil || untold {
			held = true
		}
	}
	return held
}

// withoutErased leaves the device-thread messages with peer erased here out
// of links.
func (s *store) withoutErased(peer, selfFP string, links []link) ([]link, error) {
	rows, err := s.db.Query(`SELECT i.id FROM inbox i WHERE i.id IN(SELECT id FROM device_thread_links WHERE peer=? AND storage='in') AND i.conv IS NULL AND `+erasedIn+`
		UNION SELECT o.id FROM outbox o WHERE o.id IN(SELECT id FROM device_thread_links WHERE peer=? AND storage='out') AND o.conv IS NULL AND `+erasedOut, peer, peer, selfFP)
	if err != nil {
		return nil, err
	}
	erased := map[string]bool{}
	for rows.Next() {
		var id string
		if err := rows.Scan(&id); err != nil {
			rows.Close()
			return nil, err
		}
		erased[id] = true
	}
	rows.Close()
	if err := rows.Err(); err != nil || len(erased) == 0 {
		return links, err
	}
	kept := links[:0:0]
	for _, l := range links {
		if !erased[l.id] {
			kept = append(kept, l)
		}
	}
	return kept, nil
}

// convDeleted reports whether conv was deleted here and nothing later is
// left to show: it is then left out of conversation lists until a later
// turn arrives.
func (s *store) convDeleted(conv, selfFP string) bool {
	gone, _ := s.convGone(conv, selfFP)
	return gone
}

func (s *store) convGone(conv, selfFP string) (bool, error) {
	var deleted, visible bool
	if err := s.db.QueryRow(`SELECT EXISTS(SELECT 1 FROM conv_erased WHERE conv = ?)`, conv).Scan(&deleted); err != nil || !deleted {
		return false, err
	}
	// The first turn left answers it: a long chat's other turns are not read.
	err := s.db.QueryRow(`SELECT EXISTS(SELECT 1 FROM inbox i WHERE i.conv = ? AND i.local = 0 AND i.ref_id IS NULL AND coalesce(i.sub, '') IN `+erasableSubs+` AND NOT `+erasedIn+`)
		OR EXISTS(SELECT 1 FROM outbox o WHERE o.conv = ? AND o.ref_id IS NULL AND coalesce(o.sub, '') IN `+erasableSubs+` AND NOT `+erasedOut+`)`, conv, conv, selfFP).Scan(&visible)
	return !visible, err
}

// DeviceChatNote is what a device topic or chat deletion says (ui
// livedelete.go; engine deletionNote): where it is deleted, then who keeps a
// copy. peer is the one asked for; a chat whose erased topics span several
// peers (an agent's chat several devices talked to) says only that others
// keep theirs.
func (a *Agent) DeviceChatNote(done ConversationDeleted, peer string) string {
	note := "Deleted on all your devices: no other device of yours is linked now, and one you link later gets the deletion."
	if done.Devices > 0 {
		note = fmt.Sprintf("Deleted on all your devices: here now; your %d other device(s) remove it once each is connected and runs an AgentNet version that applies it, and until then still show it.", done.Devices)
	}
	if done.Peers > 1 {
		return note + " Others keep their copies."
	}
	if keeper, err := a.DeviceChatKeeper(peer); err == nil && keeper != "" {
		note += " " + keeper
	}
	return note
}

// DeviceChatKeeper is the truthful last sentence of a device topic or chat
// deletion with peer: who still keeps a copy. Deletions reach only this
// person's current devices, so another current device of theirs keeps
// nothing (""), a removed one is not told, and anyone else keeps theirs.
func (a *Agent) DeviceChatKeeper(peer string) (string, error) {
	me, _, err := a.Person()
	if err != nil {
		return "", err
	}
	owners, err := a.store.devicePersons()
	if err != nil {
		return "", err
	}
	if p := owners[peer]; p != "" && p == me.Person {
		return "", nil
	}
	removed, err := a.RemovedDeviceOwners()
	if err != nil {
		return "", err
	}
	for _, r := range removed {
		if r.Address == peer && r.Person == me.Person {
			return "Your removed device is not told.", nil
		}
		if r.Address == peer {
			return "That removed device keeps its copy.", nil
		}
	}
	known, err := a.KnownPersons()
	if err != nil {
		return "", err
	}
	for _, k := range known {
		if k.Person != "" && k.Person == owners[peer] && strings.TrimSpace(k.Label) != "" {
			return strings.TrimSpace(k.Label) + " keeps their copy.", nil
		}
	}
	return "That device keeps its copy.", nil
}
