package client

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/misunders2d/agentnet/internal/envelope"
	"github.com/misunders2d/agentnet/internal/identity"
	"github.com/misunders2d/agentnet/internal/protocol"
	"github.com/misunders2d/agentnet/internal/sqlitedb"
)

// schema lists the SQL steps from each version to the next.
var schema = []string{`
CREATE TABLE config(k TEXT PRIMARY KEY, v TEXT NOT NULL);
CREATE TABLE peers(
  address TEXT PRIMARY KEY,
  public TEXT NOT NULL,
  pending TEXT,
  pinned_at INTEGER NOT NULL);
CREATE TABLE outbox(
  id TEXT PRIMARY KEY,
  recipient TEXT NOT NULL,
  body TEXT NOT NULL,
  envelope TEXT NOT NULL,
  state TEXT NOT NULL,
  error TEXT,
  created_at INTEGER NOT NULL);
CREATE TABLE inbox(
  id TEXT PRIMARY KEY,
  sender TEXT NOT NULL,
  ts INTEGER NOT NULL,
  kind TEXT NOT NULL,
  body TEXT NOT NULL,
  reply_to TEXT,
  received_at INTEGER NOT NULL,
  read_at INTEGER,
  acked INTEGER NOT NULL DEFAULT 0);
CREATE TABLE quarantine(
  id TEXT PRIMARY KEY,
  sender TEXT NOT NULL,
  reason TEXT NOT NULL,
  envelope TEXT NOT NULL,
  received_at INTEGER NOT NULL,
  acked INTEGER NOT NULL DEFAULT 0);
`, `
CREATE TABLE uploads(
  blob_id TEXT PRIMARY KEY,
  message_id TEXT NOT NULL,
  state TEXT NOT NULL);
CREATE TABLE attachments(
  message_id TEXT NOT NULL,
  blob_id TEXT NOT NULL,
  name TEXT NOT NULL,
  size INTEGER NOT NULL,
  sha256 TEXT NOT NULL,
  ct_size INTEGER NOT NULL,
  ct_sha256 TEXT NOT NULL,
  saved_path TEXT,
  PRIMARY KEY(message_id, blob_id));
`, `
ALTER TABLE inbox ADD COLUMN session TEXT;
ALTER TABLE outbox ADD COLUMN path TEXT;
CREATE TABLE routes(
  endpoint TEXT PRIMARY KEY,
  until INTEGER NOT NULL);
CREATE TABLE direct_blobs(
  id TEXT PRIMARY KEY,
  owner TEXT NOT NULL,
  size INTEGER NOT NULL,
  sha256 TEXT NOT NULL,
  received INTEGER NOT NULL DEFAULT 0,
  state TEXT NOT NULL,
  updated_at INTEGER NOT NULL);
`, `
ALTER TABLE inbox ADD COLUMN state TEXT NOT NULL DEFAULT '';
ALTER TABLE inbox ADD COLUMN status TEXT;
ALTER TABLE inbox ADD COLUMN responder TEXT;
ALTER TABLE inbox ADD COLUMN result_id TEXT;
ALTER TABLE inbox ADD COLUMN detail TEXT;
CREATE INDEX inbox_state ON inbox(state, received_at);
CREATE TABLE approvals(
  address TEXT PRIMARY KEY,
  added_at INTEGER NOT NULL);
`, `
ALTER TABLE outbox ADD COLUMN reply_to TEXT;
`, `
ALTER TABLE outbox ADD COLUMN follow_up TEXT;
ALTER TABLE outbox ADD COLUMN followed_by TEXT;
ALTER TABLE inbox ADD COLUMN notified INTEGER NOT NULL DEFAULT 0;
`, `
ALTER TABLE inbox ADD COLUMN arrival INTEGER;
UPDATE inbox SET arrival = rowid;
CREATE UNIQUE INDEX inbox_arrival ON inbox(arrival);
INSERT INTO config(k, v) SELECT 'arrival', coalesce(max(arrival), 0) FROM inbox;
ALTER TABLE outbox ADD COLUMN status TEXT;
CREATE TABLE sent_attachments(
  message_id TEXT NOT NULL,
  blob_id TEXT NOT NULL,
  name TEXT NOT NULL,
  size INTEGER NOT NULL,
  sha256 TEXT NOT NULL,
  PRIMARY KEY(message_id, blob_id));
CREATE TABLE attention(
  harness TEXT NOT NULL,
  session TEXT NOT NULL,
  pos INTEGER NOT NULL,
  seen_at INTEGER NOT NULL,
  PRIMARY KEY(harness, session));
`, `
CREATE TRIGGER inbox_arrival AFTER INSERT ON inbox WHEN NEW.arrival IS NULL
BEGIN
  UPDATE config SET v = CAST(v AS INTEGER) + 1 WHERE k = 'arrival';
  UPDATE inbox SET arrival = (SELECT CAST(v AS INTEGER) FROM config WHERE k = 'arrival') WHERE rowid = NEW.rowid;
END;
UPDATE inbox SET arrival = (SELECT CAST(v AS INTEGER) FROM config WHERE k = 'arrival') + r.n
  FROM (SELECT rowid AS rid, row_number() OVER (ORDER BY rowid) AS n FROM inbox WHERE arrival IS NULL) AS r
  WHERE inbox.rowid = r.rid;
UPDATE config SET v = (SELECT max(arrival) FROM inbox)
  WHERE k = 'arrival' AND (SELECT max(arrival) FROM inbox) > CAST(v AS INTEGER);
CREATE INDEX inbox_links ON inbox(sender, id, reply_to, received_at);
CREATE INDEX outbox_links ON outbox(recipient, id, reply_to, created_at);
`, `
ALTER TABLE inbox ADD COLUMN session_ref TEXT;
`, `
ALTER TABLE attention ADD COLUMN release_seen TEXT;
`, `
ALTER TABLE inbox ADD COLUMN review_sent INTEGER NOT NULL DEFAULT 0;
`, `
ALTER TABLE inbox ADD COLUMN verified_by TEXT;
CREATE TABLE task_grants(
  address TEXT PRIMARY KEY,
  fingerprint TEXT NOT NULL,
  public TEXT NOT NULL,
  added_at INTEGER NOT NULL);
`, `
CREATE TABLE persons(
  person TEXT PRIMARY KEY,
  address TEXT NOT NULL,
  fingerprint TEXT NOT NULL,
  hash TEXT NOT NULL,
  roster TEXT NOT NULL,
  label TEXT NOT NULL,
  state TEXT NOT NULL,
  conflict TEXT,
  pinned_at INTEGER NOT NULL);
CREATE UNIQUE INDEX persons_address ON persons(address);
CREATE TABLE conversations(
  id TEXT PRIMARY KEY,
  root TEXT NOT NULL,
  kind TEXT NOT NULL,
  peer TEXT NOT NULL,
  pinned_at INTEGER NOT NULL);
ALTER TABLE inbox ADD COLUMN conv TEXT;
ALTER TABLE inbox ADD COLUMN lid TEXT;
ALTER TABLE inbox ADD COLUMN sub TEXT;
ALTER TABLE inbox ADD COLUMN replica INTEGER NOT NULL DEFAULT 0;
ALTER TABLE inbox ADD COLUMN origin TEXT;
ALTER TABLE inbox ADD COLUMN emotion TEXT;
ALTER TABLE inbox ADD COLUMN target TEXT;
ALTER TABLE inbox ADD COLUMN content_hash TEXT;
ALTER TABLE inbox ADD COLUMN attempts INTEGER NOT NULL DEFAULT 0;
ALTER TABLE inbox ADD COLUMN last_attempt_at INTEGER;
ALTER TABLE inbox ADD COLUMN received_ms INTEGER;
CREATE UNIQUE INDEX inbox_logical ON inbox(verified_by, lid) WHERE lid IS NOT NULL;
CREATE INDEX inbox_conv ON inbox(conv, received_at) WHERE conv IS NOT NULL;
ALTER TABLE outbox ADD COLUMN conv TEXT;
ALTER TABLE outbox ADD COLUMN lid TEXT;
ALTER TABLE outbox ADD COLUMN kind TEXT;
ALTER TABLE outbox ADD COLUMN origin TEXT;
ALTER TABLE outbox ADD COLUMN emotion TEXT;
ALTER TABLE outbox ADD COLUMN target TEXT;
ALTER TABLE outbox ADD COLUMN created_ms INTEGER;
CREATE INDEX outbox_conv ON outbox(conv, created_at) WHERE conv IS NOT NULL;
`, `
ALTER TABLE persons ADD COLUMN public TEXT;
DROP INDEX inbox_links;
CREATE INDEX inbox_links ON inbox(sender, id, reply_to, received_at, conv);
DROP INDEX outbox_links;
CREATE INDEX outbox_links ON outbox(recipient, id, reply_to, created_at, conv);
`, `
CREATE TABLE participation_events(
  hash TEXT PRIMARY KEY,
  conv TEXT NOT NULL,
  pid TEXT NOT NULL,
  type TEXT NOT NULL,
  author TEXT NOT NULL,
  event TEXT NOT NULL,
  received_at INTEGER NOT NULL);
CREATE INDEX participation_events_pid ON participation_events(conv, pid);
CREATE INDEX participation_events_type ON participation_events(conv, type, pid);
ALTER TABLE inbox ADD COLUMN pid TEXT;
ALTER TABLE outbox ADD COLUMN pid TEXT;
ALTER TABLE outbox ADD COLUMN sub TEXT;
`, `
ALTER TABLE participation_events ADD COLUMN prev TEXT;
UPDATE participation_events SET prev = json_extract(event, '$.prev');
CREATE INDEX participation_events_prev ON participation_events(conv, pid, type, author);
`, `
ALTER TABLE inbox ADD COLUMN local INTEGER NOT NULL DEFAULT 0;
CREATE INDEX inbox_agent_jobs ON inbox(arrival) WHERE pid IS NOT NULL AND state IN ('part_waiting', 'accepted');
`, `
CREATE TABLE alert_senders(
  address TEXT PRIMARY KEY,
  fingerprint TEXT NOT NULL);
CREATE TABLE alert_mutes(
  conv TEXT PRIMARY KEY);
CREATE TABLE alerts(
  conv TEXT PRIMARY KEY,
  sender TEXT NOT NULL,
  last_id TEXT NOT NULL,
  count INTEGER NOT NULL,
  due_ms INTEGER NOT NULL);
CREATE INDEX alerts_due ON alerts(due_ms);
`, `
CREATE TABLE reminders(
  message TEXT PRIMARY KEY,
  conv TEXT,
  due_at INTEGER NOT NULL,
  state TEXT NOT NULL,
  rev INTEGER NOT NULL,
  notified_rev INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL);
CREATE INDEX reminders_due ON reminders(due_at) WHERE state = 'pending';
`, `
ALTER TABLE persons RENAME TO persons_v1;
ALTER TABLE conversations RENAME TO conversations_v1;
CREATE TABLE persons(
  person TEXT PRIMARY KEY,
  label TEXT NOT NULL,
  seq INTEGER NOT NULL,
  hash TEXT NOT NULL,
  record TEXT NOT NULL,
  state TEXT NOT NULL,
  conflict TEXT,
  pinned_at INTEGER NOT NULL);
CREATE TABLE person_chain(
  person TEXT NOT NULL,
  seq INTEGER NOT NULL,
  hash TEXT NOT NULL,
  record TEXT NOT NULL,
  PRIMARY KEY(person, seq));
CREATE INDEX person_chain_hash ON person_chain(person, hash);
CREATE TABLE person_devices(
  address TEXT PRIMARY KEY,
  person TEXT NOT NULL,
  fingerprint TEXT NOT NULL,
  added INTEGER NOT NULL);
CREATE INDEX person_devices_person ON person_devices(person);
CREATE TABLE conversations(
  id TEXT PRIMARY KEY,
  root TEXT NOT NULL,
  kind TEXT NOT NULL,
  peer TEXT NOT NULL,
  pinned_at INTEGER NOT NULL);
CREATE TABLE link_offers(
  offer TEXT PRIMARY KEY,
  secret BLOB NOT NULL,
  person TEXT NOT NULL,
  seq INTEGER NOT NULL,
  roster TEXT NOT NULL,
  expires INTEGER NOT NULL,
  used INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL);
CREATE TABLE device_links(
  offer TEXT PRIMARY KEY,
  address TEXT NOT NULL,
  public TEXT NOT NULL,
  join_sig BLOB NOT NULL,
  requested_at INTEGER NOT NULL,
  expires INTEGER NOT NULL,
  state TEXT NOT NULL,
  roster TEXT,
  detail TEXT,
  updated_at INTEGER NOT NULL);
`, `
ALTER TABLE inbox ADD COLUMN claimed_fp TEXT;
ALTER TABLE inbox ADD COLUMN via TEXT;
CREATE UNIQUE INDEX inbox_logical_any ON inbox(coalesce(verified_by, claimed_fp), lid) WHERE lid IS NOT NULL;
CREATE TABLE history_jobs(
  device TEXT PRIMARY KEY,
  fingerprint TEXT NOT NULL,
  pos TEXT NOT NULL,
  convs_total INTEGER NOT NULL,
  state TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL);
`, `
CREATE TABLE file_requests(
  message_id TEXT NOT NULL,
  sha256 TEXT NOT NULL,
  state TEXT NOT NULL,
  detail TEXT,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY(message_id, sha256));
CREATE TABLE file_serves(
  id TEXT PRIMARY KEY,
  device TEXT NOT NULL,
  conv TEXT NOT NULL,
  lid TEXT NOT NULL,
  sha256 TEXT NOT NULL,
  state TEXT NOT NULL,
  updated_at INTEGER NOT NULL);
`, `
ALTER TABLE inbox ADD COLUMN ref_id TEXT;
ALTER TABLE inbox ADD COLUMN ref_fp TEXT;
ALTER TABLE outbox ADD COLUMN ref_id TEXT;
ALTER TABLE outbox ADD COLUMN ref_fp TEXT;
CREATE INDEX inbox_ref ON inbox(ref_id, ref_fp) WHERE ref_id IS NOT NULL;
CREATE INDEX outbox_ref ON outbox(ref_id, ref_fp) WHERE ref_id IS NOT NULL;
`, `
CREATE TABLE operators(
  address TEXT PRIMARY KEY,
  fingerprint TEXT NOT NULL,
  public TEXT NOT NULL,
  added_at INTEGER NOT NULL);
CREATE TABLE reported(
  item TEXT NOT NULL,
  recipient TEXT NOT NULL,
  sent_at INTEGER NOT NULL,
  PRIMARY KEY(item, recipient));
`, TeamSchema, GroupClientSchema, GroupProofSchema, agentIdentitySchema, agentCapabilitySchema, groupTurnRecipientSchema, replyReceiverSchema, GroupLifecycleSchema, replySessionSchema, GroupHistorySchema, receiverRouteSchema, humanScopeSchema, convClearSchema, statusDueSchema, runGroupSchema, topicStateSchema, messagingSchema, deliveryPersonSchema, personGrantSchema, operatorPersonsSchema, deviceAdminNoticeSchema, roomSchema, roomReaderSchema, chatTopicSchema, groupInvitationCancellationSchema, readSyncSchema, chatAlertDefaultsSchema, queuedRetractionSchema, heldNoticeSchema, sendGroupSchema, continuationSchema, ownInvitationSchema, historyCatchupSchema, groupHistoryWitnessSchema, topicSyncSchema, `
CREATE INDEX outbox_conv_lid ON outbox(conv, lid);
`, historyReceiptSchema, deviceHistorySchema, proposalChoiceSchema, receiptGenerationSchema, requestFollowupSchema, answeredConversationStatusSchema, modelReportSchema, heldCopySchema, retainedConversationStatusSchema, heldLogicalSchema, waitingConversationStatusSchema, topicMarkSyncSchema, skippedCopySchema, historyArchiveSchema, `
ALTER TABLE quarantine ADD COLUMN relay_ingress INTEGER NOT NULL DEFAULT 0;
`, deviceHistoryOriginalPeerSchema, groupPublicationBindingSchema, agentActionSchema, nativeApprovalSchema, attentionMarkSchema, sharedTopicTitleSchema, scheduledSendSchema, conversationResourcesSchema, directTopicSchema, reminderSyncSchema, sendRetryProofSchema, topicTransferSchema, steeringLifecycleSchema, helperWaitSchema, outboxLogicalIDSchema, outboxConvSubSchema, unreadDirtySchema, continuityGenerationSchema, queuedSendSchema, viewDirtySchema, proposalLookupSchema, unackedReceiptSchema, topicLookupSchema, groupCarrierLapseSchema, ViewCoverSchema, queuedFollowupSchema, blockSyncSchema, requestEditIndex, claudeChatSchema, codexChatSchema, historySourceSchema, historySourcePickSchema, historyArchiveV2Schema, convDeletedAtSchema, deletedAccountSchema, requestRetractionSchema, carrierStateSchema, chatDeliveryEditSchema, followupAdmissionSchema, queuedReplyParentSchema, queuedNewTopicSchema, erasedLookupSchema, localDetailSchema, idleLookupSchema, archiveCoverSchema, topicResourcesSchema, idleLookupV2Schema, revisionFilesSchema, groupEditReadersSchema, historyPagesSchema, historyPageKeepSchema, outboxCatchupIndexSchema, viewInboxReceiptSchema, receiptLocalitySchema, sparseHistorySourceSchema, receiverSetupLookupSchema, replyExcerptSchema, heldScheduleSchema, deliverySyncSchema, guestHistorySchema}

// Each partial index contains just pending receipts. All entries have
// the same flag, so SQLite walks nearby rowids together instead of random
// message IDs. Each ACK page then rewrites fewer inbox and index pages.
const receiptLocalitySchema = `DROP INDEX inbox_unacked;
CREATE INDEX inbox_unacked ON inbox(acked) WHERE acked = 0;
DROP INDEX quarantine_unacked;
CREATE INDEX quarantine_unacked ON quarantine(acked) WHERE acked = 0;
DROP INDEX history_receipts_unacked;
CREATE INDEX history_receipts_unacked ON history_receipts(acked) WHERE acked = 0;`

// unsentReceipts runs on every wake. Without these it read all three tables
// whole (about 96 ms on 200k rows, 0.02 ms with them).
const unackedReceiptSchema = `CREATE INDEX inbox_unacked ON inbox(id) WHERE acked = 0;
CREATE INDEX quarantine_unacked ON quarantine(id) WHERE acked = 0;
CREATE INDEX history_receipts_unacked ON history_receipts(id) WHERE acked = 0;`

// A group context copy that stops counting as present
// (groupHistoryBatchPresent) gives continuity_generation a new token, so
// the next send in that group checks its devices again (groupsSynced).
const groupCarrierLapseSchema = `CREATE TRIGGER continuity_group_carrier_lapse AFTER UPDATE OF state ON outbox
WHEN OLD.sub IN ('group-proof','group-context')
 AND OLD.state IN ('queued','waiting','custody','delivered','quarantined','archive_staged','archive_accepted')
 AND NEW.state NOT IN ('queued','waiting','custody','delivered','quarantined','archive_staged','archive_accepted')
BEGIN UPDATE continuity_generation SET token=hex(randomblob(16)); END;`

// A reply's inherited topic and a topic's latest turn are looked up by
// (conv, topic) instead of loading the conversation (chattopics.go).
const topicLookupSchema = `CREATE INDEX inbox_conv_topic ON inbox(conv, topic) WHERE topic IS NOT NULL;
CREATE INDEX outbox_conv_topic ON outbox(conv, topic) WHERE topic IS NOT NULL;`

// Lookups by logical ID alone (a request's continuation and stop, proposal
// confirmation, sent copies) otherwise read every outbox row with its inline
// envelope, once per message shown: seconds per overview on a busy device
// (owner's daemon at a full core, November 1, 2026).
const outboxLogicalIDSchema = `CREATE INDEX outbox_lid ON outbox(lid);`

// Sync checks whether each copy mapping (history_copies, read_mark_copies,
// attention_mark_copies) still has a usable carrier by its state alone. The
// table row keeps state after the inline envelope, so each probe read the
// whole envelope: on the owner's store an idle sync turn read ~240 MB of read
// marks and a held history wake ~200 MB. Here the probe reads the index only.
const carrierStateSchema = `CREATE INDEX outbox_carrier_state ON outbox(id, state);`

// A conversation's view skips its history, sync and proof copies by sub. The
// table row keeps sub after the inline envelope, so filtering there read every
// copy's envelope: on the owner's store each list rebuild read ~68 MB and the
// biggest chat 15 MB. With sub in the index the skipped copies are never read.
const outboxConvSubSchema = `CREATE INDEX outbox_conv_sub ON outbox(conv, created_at, sub);`

// The erase sweep check (erasedTextHere) runs on every wake once a turn is
// erased. A received turn is looked up by (conv, lid) and a history copy by
// conv among history copies with text; without these it walked a
// conversation's whole inbox through inbox_history_pick and every outbox row
// of the conversation through outbox_conv_sub, reading each inline envelope.
// inbox_conv_lid also serves rows without a conversation (conv IS NULL).
const erasedLookupSchema = `CREATE INDEX inbox_conv_lid ON inbox(conv, lid);
CREATE INDEX outbox_history_conv ON outbox(conv) WHERE sub = 'history' AND body <> '';`

// A single (lid, conv) tree serves both logical-ID and per-chat lookups.
// Keep copies for the same peer, chat and second together before their
// random IDs. The carrier ID is unique, so one covering probe serves read
// marks and both history ledgers, including the original recipient checks.
const outboxCatchupIndexSchema = `DROP INDEX outbox_links;
CREATE INDEX outbox_links ON outbox(recipient, conv, created_at, id, reply_to);
DROP INDEX outbox_conv_lid;
DROP INDEX outbox_lid;
CREATE INDEX outbox_lid ON outbox(lid, conv);
DROP INDEX outbox_history_state;
DROP INDEX outbox_device_history_state;
DROP INDEX outbox_carrier_state;
CREATE INDEX outbox_carrier_state ON outbox(id, state, sub, recipient, recipient_fp);`

// Lookups a catch-up repeats while the page is open, measured on the owner's
// 589 MB store (409 MB outbox, 86k rows; ThinkPad idle at 25% CPU, December
// 2026). HistoryProgress and deviceHistoryProgress match each copy's carrier
// by (id, recipient, recipient_fp, sub) and count its state: through
// outbox_links (recipient, id) every probe read the row's inline envelope,
// 444.6 MB per read across six devices. One index per sub: a partial index
// on sub IN (...) is not chosen for sub = 'history'. convControls read every
// outbox row of a chat through outbox_conv_sub to keep those with a ref
// (80.1 MB for the biggest group), and the reply receiver's waiting count
// read the whole outbox.
const idleLookupSchema = `CREATE INDEX outbox_history_state ON outbox(id, recipient, recipient_fp, state) WHERE sub = 'history';
CREATE INDEX outbox_device_history_state ON outbox(id, recipient, recipient_fp, state) WHERE sub = 'device-history';
CREATE INDEX outbox_conv_ref ON outbox(conv, ref_id) WHERE conv IS NOT NULL AND ref_id IS NOT NULL;
CREATE INDEX outbox_reply_receiver ON outbox(reply_receiver) WHERE reply_receiver IS NOT NULL;`

// Follow-up covering partial indexes for the surviving idle read hotspots
// (MEL-928): syncWindowQuery's archive_staged count (18.4 MB -> 1.1 MB),
// historyDependencies' participation event lookups (8.6 MB -> 0.01 MB),
// conversationPeers' direct-thread peer enumeration (50.8 MB -> ~1.5 MB), and
// groupHistoryBatchPresent's carrier lookup (8.2 MB -> <0.05 MB).
const idleLookupV2Schema = `CREATE INDEX outbox_archive_staged ON outbox(recipient, recipient_fp, id) WHERE state = 'archive_staged';
CREATE INDEX inbox_conv_pid_event ON inbox(conv, pid, received_ms, id) WHERE sub = 'event' AND conv IS NOT NULL AND local = 0;
CREATE INDEX outbox_conv_pid_event ON outbox(conv, pid, created_ms, id) WHERE sub = 'event' AND conv IS NOT NULL;
CREATE INDEX inbox_direct_peer ON inbox(conv, sender, id) WHERE conv IS NULL;
CREATE INDEX outbox_direct_peer ON outbox(conv, recipient, id) WHERE conv IS NULL;
CREATE INDEX outbox_group_carriers ON outbox(conv, recipient, recipient_fp, sub) WHERE sub IN ('group-proof', 'group-context') AND conv IS NOT NULL;`

// Every write to logicalPersons' inputs gives continuity_generation a fresh
// random token, and a rollback restores the old one, so one token names one
// exact input state, a transaction's own uncommitted writes included. Copies
// of a file carry their token with the same contents.
const continuityGenerationSchema = `CREATE TABLE continuity_generation(id INTEGER PRIMARY KEY CHECK(id=1), token TEXT NOT NULL);
INSERT INTO continuity_generation VALUES(1, hex(randomblob(16)));
CREATE TRIGGER continuity_persons_insert AFTER INSERT ON persons BEGIN UPDATE continuity_generation SET token=hex(randomblob(16)); END;
CREATE TRIGGER continuity_persons_update AFTER UPDATE ON persons WHEN OLD.person IS NOT NEW.person OR OLD.record IS NOT NEW.record OR OLD.state IS NOT NEW.state OR OLD.conflict IS NOT NEW.conflict BEGIN UPDATE continuity_generation SET token=hex(randomblob(16)); END;
CREATE TRIGGER continuity_persons_delete AFTER DELETE ON persons BEGIN UPDATE continuity_generation SET token=hex(randomblob(16)); END;
CREATE TRIGGER continuity_config_insert AFTER INSERT ON config WHEN NEW.k GLOB 'continuity-head/*' OR NEW.k GLOB 'revoked-exact-device/*' BEGIN UPDATE continuity_generation SET token=hex(randomblob(16)); END;
CREATE TRIGGER continuity_config_update AFTER UPDATE ON config WHEN NEW.k GLOB 'continuity-head/*' OR NEW.k GLOB 'revoked-exact-device/*' OR OLD.k GLOB 'continuity-head/*' OR OLD.k GLOB 'revoked-exact-device/*' BEGIN UPDATE continuity_generation SET token=hex(randomblob(16)); END;
CREATE TRIGGER continuity_config_delete AFTER DELETE ON config WHEN OLD.k GLOB 'continuity-head/*' OR OLD.k GLOB 'revoked-exact-device/*' BEGIN UPDATE continuity_generation SET token=hex(randomblob(16)); END;`

// Outbox states. Hub states (custody, delivered) are stored as reported.
const (
	stateQueued = "queued" // not yet accepted by the Hub; retried
	stateFailed = "failed" // rejected by the Hub; not retried
)

type store struct {
	continuityDirty atomic.Bool
	viewScoped      atomic.Bool // ViewKeysScoped said yes
	db              *storeDB
	onChange        func() // set by the Agent: local state changed (changes.go)
	onJobReady      func() // local own-agent request committed; wake before remote delivery
	// committed, when set, runs on the committing goroutine right after each
	// commit that signals a change, before anything that follows the commit:
	// tests check there what a reader sees at that moment.
	committed atomic.Pointer[func()]
}

// storeDB is the store's one writer, which serialises every write and
// transaction, with one read-only connection beside it for plain reads. A UI
// read then never queues behind sync, catch-up or a send holding the writer
// (WAL: a read sees everything committed before it starts). Reads that depend
// on the connection itself, such as total_changes(), use the embedded writer.
// One reader, not more: each new connection parses the whole schema on its
// first statement, and a daemon's loops starting together each opened one,
// delaying its start and the capability record peers wait for. Reads nest no
// deeper than they did on the single connection before.
type storeDB struct {
	*sql.DB
	reads       *sql.DB
	checkpoints *sqlitedb.Checkpoints

	hotMu sync.Mutex
	hots  map[string]*sql.Stmt

	readMu    sync.Mutex
	readStmts map[string]*sql.Stmt // prepared; nil until the first, and once closed
	closed    bool

	// trace, when set (tests), sees every plain statement on this handle.
	trace atomic.Pointer[func(query string)]
}

func (d *storeDB) traced(query string) {
	if f := d.trace.Load(); f != nil {
		(*f)(query)
	}
}

func (d *storeDB) Exec(query string, args ...any) (sql.Result, error) {
	d.traced(query)
	return d.DB.Exec(query, args...)
}

// readsOn is a store on one handle for both, as a read-only snapshot opens it.
func readsOn(db *sql.DB) *storeDB { return &storeDB{DB: db, reads: db} }

// hot returns query prepared once on the writer, or nil when it cannot be.
// Preparing an insert or update of inbox compiles every trigger on it, and
// that parse was most of each stored message's cost (a 5000-message history
// import took minutes on Windows). Call it outside a transaction: the writer
// is one connection, which an open transaction holds.
func (d *storeDB) hot(query string) *sql.Stmt {
	d.hotMu.Lock()
	defer d.hotMu.Unlock()
	if st := d.hots[query]; st != nil {
		return st
	}
	st, err := d.DB.Prepare(query)
	if err != nil {
		return nil
	}
	if d.hots == nil {
		d.hots = map[string]*sql.Stmt{}
	}
	d.hots[query] = st
	return st
}

// execHot runs query on the writer, prepared once when it can be (hot's rule:
// never inside a transaction).
func (d *storeDB) execHot(query string, args ...any) (sql.Result, error) {
	if st := d.hot(query); st != nil {
		d.traced(query)
		return st.Exec(args...)
	}
	return d.Exec(query, args...)
}

// execHot runs query in tx, through st when it was prepared.
func execHot(tx *sql.Tx, st *sql.Stmt, query string, args ...any) (sql.Result, error) {
	if st != nil {
		return tx.Stmt(st).Exec(args...)
	}
	return tx.Exec(query, args...)
}

// maxReadStmts bounds the statements prepared keeps: texts built for a list
// of ids differ with its length. Past it a read is parsed each time.
const maxReadStmts = 256

// prepared returns query prepared once on the reader, or nil when it is to
// run directly. A daemon repeats the same reads for every message it sends
// or stores, and parsing them cost more than running them. Only the parsing
// is kept: every call reads the database again. A snapshot's own
// handle (readsOn) prepares nothing.
func (d *storeDB) prepared(ctx context.Context, query string) *sql.Stmt {
	if d.reads == d.DB {
		return nil
	}
	d.readMu.Lock()
	st, full := d.readStmts[query], d.closed || len(d.readStmts) >= maxReadStmts
	d.readMu.Unlock()
	if st != nil || full {
		return st
	}
	// Not under readMu: this waits for the one connection.
	st, err := d.reads.PrepareContext(ctx, query)
	if err != nil {
		return nil // run directly, it reports its own error
	}
	d.readMu.Lock()
	kept := d.readStmts[query]
	if kept == nil && !d.closed && len(d.readStmts) < maxReadStmts {
		if d.readStmts == nil {
			d.readStmts = map[string]*sql.Stmt{}
		}
		d.readStmts[query], kept = st, st
	}
	d.readMu.Unlock()
	if kept != st {
		st.Close() // another call kept its own meanwhile, or there is no room
	}
	return kept
}

func (d *storeDB) Query(query string, args ...any) (*sql.Rows, error) {
	d.traced(query)
	if st := d.prepared(context.Background(), query); st != nil {
		return st.Query(args...)
	}
	return d.reads.Query(query, args...)
}

func (d *storeDB) QueryRow(query string, args ...any) *sql.Row {
	d.traced(query)
	if st := d.prepared(context.Background(), query); st != nil {
		return st.QueryRow(args...)
	}
	return d.reads.QueryRow(query, args...)
}

func (d *storeDB) QueryContext(ctx context.Context, query string, args ...any) (*sql.Rows, error) {
	d.traced(query)
	if st := d.prepared(ctx, query); st != nil {
		return st.QueryContext(ctx, args...)
	}
	return d.reads.QueryContext(ctx, query, args...)
}

func (d *storeDB) QueryRowContext(ctx context.Context, query string, args ...any) *sql.Row {
	d.traced(query)
	if st := d.prepared(ctx, query); st != nil {
		return st.QueryRowContext(ctx, args...)
	}
	return d.reads.QueryRowContext(ctx, query, args...)
}

// BeginTx starts a read-only snapshot on a reader, anything else on the writer.
func (d *storeDB) BeginTx(ctx context.Context, opts *sql.TxOptions) (*sql.Tx, error) {
	if opts != nil && opts.ReadOnly {
		return d.reads.BeginTx(ctx, opts)
	}
	return d.DB.BeginTx(ctx, opts)
}

func (d *storeDB) Close() error {
	d.hotMu.Lock()
	for _, st := range d.hots {
		st.Close()
	}
	d.hots = nil
	d.hotMu.Unlock()
	d.readMu.Lock()
	d.readStmts, d.closed = nil, true // closing the reader closes them
	d.readMu.Unlock()
	err := errors.Join(d.checkpoints.Close(), d.DB.Close())
	if d.reads != d.DB {
		err = errors.Join(err, d.reads.Close())
	}
	return err
}

func openStore(path string) (*store, error) {
	writer, err := sqlitedb.Open(path, schema)
	if err != nil {
		return nil, err
	}
	reads, err := sqlitedb.OpenReader(path, 1)
	if err != nil {
		writer.Close()
		return nil, err
	}
	// The reader parses the schema now, not on the first read: a read under a
	// short deadline (a native request's) otherwise spent it there.
	var objects int
	if err := reads.QueryRow(`SELECT count(*) FROM sqlite_master`).Scan(&objects); err != nil {
		writer.Close()
		reads.Close()
		return nil, err
	}
	s := &store{db: &storeDB{DB: writer, reads: reads, checkpoints: sqlitedb.BackgroundCheckpoints(writer, path)}}
	s.continuityDirty.Store(true)
	return s, nil
}

func (s *store) setConfig(kv map[string]string) error {
	tx, err := s.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	changed := false
	continuityChanged := false
	for k, v := range kv {
		res, err := tx.Exec(`INSERT INTO config(k, v) VALUES(?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v WHERE config.v IS NOT excluded.v`, k, v)
		if err != nil {
			return err
		}
		n, err := res.RowsAffected()
		if err != nil {
			return err
		}
		if n > 0 {
			changed = true
			if strings.HasPrefix(k, continuityHeadPrefix) {
				continuityChanged = true
			}
		}
	}
	if err := tx.Commit(); err != nil {
		return err
	}
	if continuityChanged {
		s.continuityDirty.Store(true)
	}
	if !changed {
		return nil
	}
	return s.done(nil)
}

func (s *store) deleteConfig(k string) error {
	_, err := s.db.Exec(`DELETE FROM config WHERE k = ?`, k)
	return s.done(err)
}

func (s *store) config(k string) (string, error) {
	var v string
	err := s.db.QueryRow(`SELECT v FROM config WHERE k = ?`, k).Scan(&v)
	return v, err
}

// peer returns the pinned key and any different key the directory now offers.
func (s *store) peer(address string) (pinned identity.Public, pending *identity.Public, found bool, err error) {
	return peerIn(s.db, address)
}

func peerIn(q querier, address string) (pinned identity.Public, pending *identity.Public, found bool, err error) {
	var pub string
	var pend sql.NullString
	err = q.QueryRow(`SELECT public, pending FROM peers WHERE address = ?`, address).Scan(&pub, &pend)
	if errors.Is(err, sql.ErrNoRows) {
		return pinned, nil, false, nil
	}
	if err != nil {
		return
	}
	if err = json.Unmarshal([]byte(pub), &pinned); err != nil {
		return
	}
	if pend.Valid {
		pending = new(identity.Public)
		if err = json.Unmarshal([]byte(pend.String), pending); err != nil {
			return
		}
	}
	return pinned, pending, true, nil
}

// pin trusts p for its address. If that replaces a different key, tasks
// that were to run under a task grant go back to waiting for the person.
func (s *store) pin(p identity.Public) error {
	tx, err := s.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	old, found, err := pinnedKey(tx, p.Address)
	if err != nil {
		return err
	}
	data, _ := json.Marshal(p)
	if _, err := tx.Exec(`INSERT INTO peers(address, public, pinned_at) VALUES(?, ?, ?)
		ON CONFLICT(address) DO UPDATE SET public = excluded.public, pending = NULL, pinned_at = excluded.pinned_at`,
		p.Address, string(data), time.Now().Unix()); err != nil {
		return err
	}
	if found && old.Fingerprint() != p.Fingerprint() {
		if err := demoteGranted(tx, p.Address, "", "the sender's key changed"); err != nil {
			return err
		}
	}
	if err = demotePersonJobs(tx); err != nil {
		return err
	}
	return s.done(tx.Commit())
}

// setPending records a different key the directory offers for p's
// address. Until it is resolved, no task from there runs without asking.
func (s *store) setPending(p identity.Public) error {
	tx, err := s.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	pinned, found, err := pinnedKey(tx, p.Address)
	if err != nil {
		return err
	}
	if found && sameKeys(pinned, p) {
		return nil
	}
	data, _ := json.Marshal(p)
	if _, err := tx.Exec(`UPDATE peers SET pending = ? WHERE address = ?`, string(data), p.Address); err != nil {
		return err
	}
	if err := demoteGranted(tx, p.Address, "", "the sender's key may have changed"); err != nil {
		return err
	}
	if err = demotePersonJobs(tx); err != nil {
		return err
	}
	return s.done(tx.Commit())
}

// pinnedKey returns the key pinned for address, read within q.
func pinnedKey(q querier, address string) (identity.Public, bool, error) {
	var pub identity.Public
	var data string
	err := q.QueryRow(`SELECT public FROM peers WHERE address = ?`, address).Scan(&data)
	if errors.Is(err, sql.ErrNoRows) {
		return pub, false, nil
	}
	if err != nil {
		return pub, false, err
	}
	return pub, true, json.Unmarshal([]byte(data), &pub)
}

// addOutbox records a message, its attachment manifest and its pending
// uploads in one transaction, together with claim (if any), which marks what
// the message answers. followUp, if set, binds the first reply from the
// recipient to one background follow-up job (see initialState).
func (s *store) addOutbox(env envelope.Envelope, in envelope.Inner, followUp string, claim func(tx *sql.Tx, replyID string) error, selected ...boundOutgoing) error {
	if len(selected) > 0 && selected[0].binding != nil && selected[0].binding.remote != nil && selected[0].binding.remote.Role == "origin" {
		b := selected[0].binding
		return s.addConvOutbox([]outCopy{{in: in, env: env, state: stateReceiverWaiting, recipientFP: selected[0].fingerprint}}, envelope.Inner{}, claim, "", b)
	}
	data, _ := json.Marshal(env)
	tx, err := s.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if claim != nil {
		if err := claim(tx, env.ID); err != nil {
			return err
		}
	}
	recipientKey := "" // the exact key this was sealed to, when the sender knows it (SendMessage)
	if len(selected) > 0 {
		recipientKey = selected[0].fingerprint
	}
	if _, err := tx.Exec(`INSERT INTO outbox(id, recipient, body, envelope, state, created_at, reply_to, follow_up, status, target, agent_id, required_cap, recipient_fp)
		VALUES(?, ?, ?, ?, ?, ?, nullif(?, ''), nullif(?, ''), nullif(?, ''), nullif(?, ''), nullif(?, ''), nullif(?, ''), nullif(?, ''))`,
		env.ID, env.To, in.Body, string(data), stateQueued, storeNow().Unix(), in.ReplyTo, followUp, in.Status, targetJSON(in.Target), in.AgentID, agentRequirement(in), recipientKey); err != nil {
		return err
	}
	if _, err := tx.Exec(`UPDATE outbox SET topic=nullif(?,''),topic_event=nullif(?,''),quote=nullif(?,''),topic_done=? WHERE id=?`, in.Topic, topicEventJSON(in.TopicEvent), in.Quote, in.TopicDone, env.ID); err != nil {
		return err
	}
	if err := storeRequestFollowup(tx, "outbox", env.ID, in.Followup); err != nil {
		return err
	}
	if len(selected) > 0 && selected[0].binding != nil {
		if followUp != "" {
			return errors.New("explicit reply receiver cannot use legacy follow-up")
		}
		if err := bindReplyReceiver(tx, selected[0].binding, []outCopy{{in: in, env: env, recipientFP: selected[0].fingerprint}}); err != nil {
			return err
		}
	}
	if err := replyEndsReminder(tx, in.Conv, in.ReplyTo, in.Status); err != nil {
		return err
	}
	for _, a := range in.Attachments {
		if _, err := tx.Exec(`INSERT INTO sent_attachments(message_id, blob_id, name, size, sha256) VALUES(?, ?, ?, ?, ?)`,
			env.ID, a.Blob.ID, a.Name, a.Size, a.SHA256); err != nil {
			return err
		}
	}
	for _, b := range env.Blobs {
		if _, err := tx.Exec(`INSERT INTO uploads(blob_id, message_id, state) VALUES(?, ?, ?)`, b.ID, env.ID, protocol.BlobUploading); err != nil {
			return err
		}
	}
	if err := settleSteeringResultIn(tx, env.ID); err != nil {
		return err
	}
	return s.done(tx.Commit())
}

func (s *store) uploadStored(blobID string) (bool, error) {
	var state string
	err := s.db.QueryRow(`SELECT state FROM uploads WHERE blob_id = ?`, blobID).Scan(&state)
	if errors.Is(err, sql.ErrNoRows) {
		return true, nil // already released after custody
	}
	return state == protocol.BlobStored, err
}

func (s *store) setUploadStored(blobID string) error {
	_, err := s.db.Exec(`UPDATE uploads SET state = ? WHERE blob_id = ?`, protocol.BlobStored, blobID)
	return err
}

// releaseUploads forgets a message's uploads once the Hub holds the message.
func (s *store) releaseUploads(messageID string) error {
	_, err := s.db.Exec(deleteUploads, messageID)
	return err
}

const deleteUploads = `DELETE FROM uploads WHERE message_id = ?`

const updateOutboxState = `UPDATE outbox SET state = ?1, error = nullif(?2, ''), path = coalesce(nullif(?3, ''), path)
		WHERE id = ?4 AND NOT (state = 'not_delivered' AND ?1 IN ('queued','waiting','failed'))
		AND NOT (state IN ('delivered','expired') AND ?1 <> state)
		AND NOT (state='quarantined' AND ?1 NOT IN ('quarantined','delivered'))`

// setOutboxState records what became of a sent message. An output held back
// here (not_delivered) never goes back to be sent (queued, waiting) or
// failed; that it was handed over after all (a hand-over already under way)
// is recorded as reported.
func (s *store) setOutboxState(id, state, errText, path string) error {
	_, err := s.db.execHot(updateOutboxState, state, errText, path, id)
	return s.done(err)
}

// outboxState returns a sent message's last known state and path.
func (s *store) outboxState(id string) (state, path string, found bool, err error) {
	err = s.db.QueryRow(`SELECT state, coalesce(path, '') FROM outbox WHERE id = ?`, id).Scan(&state, &path)
	if errors.Is(err, sql.ErrNoRows) {
		return "", "", false, nil
	}
	return state, path, err == nil, err
}

// routeCooling reports whether a direct endpoint failed recently.
func (s *store) routeCooling(endpoint string, now time.Time) (bool, error) {
	var until int64
	err := s.db.QueryRow(`SELECT until FROM routes WHERE endpoint = ?`, endpoint).Scan(&until)
	if errors.Is(err, sql.ErrNoRows) {
		return false, nil
	}
	return err == nil && until > now.Unix(), err
}

func (s *store) coolRoute(endpoint string, until time.Time) error {
	_, err := s.db.Exec(`INSERT INTO routes(endpoint, until) VALUES(?, ?) ON CONFLICT(endpoint) DO UPDATE SET until = excluded.until`,
		endpoint, until.Unix())
	return err
}

func (s *store) queued(filesOnly ...bool) ([]envelope.Envelope, error) {
	return s.queuedWhere(len(filesOnly) > 0 && filesOnly[0], "")
}

func (s *store) queuedLane(filesOnly, syncOnly bool) ([]envelope.Envelope, error) {
	filter := " AND (coalesce(sub,'') NOT IN " + syncSubs + " OR replication_live=1)"
	if syncOnly {
		filter = " AND sub IN " + syncSubs + " AND replication_live=0"
	}
	return s.queuedWhere(filesOnly, filter)
}

func (s *store) queuedWhere(filesOnly bool, laneFilter string) ([]envelope.Envelope, error) {
	// A conversation message to a frozen (conflicting) person is not sent.
	filter, limit := "", ""
	if filesOnly {
		filter, limit = " AND sub IN ('file','device-file')", " LIMIT 1"
	}
	// File requests/offers do not belong to the readable-turn FIFO. Give
	// interactive retrieval priority over the accumulated history backlog.
	rows, err := s.db.Query(`SELECT envelope FROM outbox WHERE state = ? AND (conv IS NULL OR recipient NOT IN
		(SELECT d.address FROM person_devices d JOIN persons p ON p.person = d.person WHERE p.state = ?))`+laneFilter+filter+` ORDER BY CASE WHEN sub IN ('file','device-file') THEN 0 ELSE 1 END, created_at, rowid`+limit, stateQueued, personConflict)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []envelope.Envelope
	for rows.Next() {
		var data string
		var env envelope.Envelope
		if err := rows.Scan(&data); err != nil {
			return nil, err
		}
		if err := json.Unmarshal([]byte(data), &env); err != nil {
			return nil, err
		}
		out = append(out, env)
	}
	return out, rows.Err()
}

// seen reports whether an envelope id is already in the inbox or quarantine.
func (s *store) seen(id string) (bool, error) {
	return seenIn(s.db, id)
}

func seenIn(q querier, id string) (bool, error) {
	var n int
	err := q.QueryRow(`SELECT (SELECT count(*) FROM inbox WHERE id = ?) + (SELECT count(*) FROM quarantine WHERE id = ?) + (SELECT count(*) FROM history_receipts WHERE id = ?)`, id, id, id).Scan(&n)
	return n > 0, err
}

const insertInbox = `INSERT OR IGNORE INTO inbox(id, sender, ts, kind, body, reply_to, received_at, session, status, state, verified_by, target, agent_id, received_ms, quote, topic_done)
	VALUES(?, ?, ?, ?, ?, nullif(?, ''), ?, nullif(?, ''), nullif(?, ''), ?, nullif(?, ''), nullif(?, ''), nullif(?, ''), ?, nullif(?, ''), ?)`

// Response states of received questions and tasks. They are independent of
// read/unread: reading never makes anything run.
const (
	statePending   = "pending"   // eligible for the worker because the sender is approved
	stateAccepted  = "accepted"  // eligible for the worker because the local user accepted it
	stateHeld      = "held"      // question from a sender not approved for automatic answers
	stateConvHeld  = "conv_held" // a conversation (version 2) question or task for the person (no participation): never run
	stateAwaiting  = "awaiting"  // task waiting for the local human to accept
	stateRunning   = "running"   // the worker owns it
	stateCancelReq = "cancel_requested"
	stateAnswered  = "answered"  // the worker replied
	stateManual    = "manual"    // someone replied by hand
	stateDeclined  = "declined"  // the local human declined the task
	stateJobFailed = "failed"    // the worker ran and failed or timed out
	stateCancelled = "cancelled" // cancelled while running
	stateInterrupt = "interrupted"
	stateSummary   = "summarized"  // a follow-up job stored its summary in detail
	stateNeedHuman = "needs_human" // the responder said the local human must decide
	stateResolved  = "resolved"    // the local human dealt with a needs_human item

	// Requests to this device's agent in a DM (agentjob.go).
	stateAgentWaiting = "part_waiting"  // waits until it may run (claim-time authority)
	stateNotRun       = "not_run"       // never runs: its participation ended, or it is not for this agent
	stateNotDelivered = "not_delivered" // it ran, but its output was held back (also an outbox state); kept here
)

// reviewStates are the states that wait for the local human's decision
// (the arguments of inReview). An interrupted question or task is one:
// nothing reruns it on its own (a task may already have had effects), so
// the person runs it again (Accept) or closes it (Resolve, Reply, Decline).
// An interrupted follow-up is no request: nobody waits on it.
var reviewStates = []any{stateHeld, stateAwaiting, stateNeedHuman, stateConvHeld, stateInterrupt, envelope.KindQuestion, envelope.KindTask}

const inReview = `(state IN (?, ?, ?, ?) OR state = ? AND kind IN (?, ?) OR state IN ('running', 'cancel_requested') AND kind IN ('question', 'task')) AND NOT EXISTS (SELECT 1 FROM reply_receiver_inputs ri WHERE ri.inbox_id=inbox.id)`

// alertReviewStates are the review states that ask for attention by the
// legacy desktop review notification and the review notice to another
// agent: a DM question or task for the person (stateConvHeld) is not among
// them, as it is a person's DM turn, which follows the DM's own opt-in
// alerts (alerts.go). It stays in review (reviewStates) all the same. A
// request to this device's agent that needs the person (awaiting,
// needs_human, interrupted) keeps them. They are the arguments of
// inAlertReview.
var alertReviewStates = []any{stateHeld, stateAwaiting, stateNeedHuman, stateInterrupt, envelope.KindQuestion, envelope.KindTask}

const inAlertReview = `(state IN (?, ?, ?) OR state = ? AND kind IN (?, ?) OR state = 'running' AND kind IN ('question', 'task')) AND NOT EXISTS (SELECT 1 FROM reply_receiver_inputs ri WHERE ri.inbox_id=inbox.id)`

// inboxArgs are insertInbox's arguments. The arrival is kept to the
// millisecond too, as a conversation message's is, so that the inbox lists
// both kinds in the order they arrived.
func inboxArgs(in envelope.Inner, state, verifiedBy string) []any {
	now := storeNow() // the clock of stored device-thread times (topics.go)
	return []any{in.ID, in.From, in.TS, in.Kind, in.Body, in.ReplyTo, now.Unix(), in.Session, in.Status, state, verifiedBy, targetJSON(in.Target), in.AgentID, now.UnixMilli(), in.Quote, in.TopicDone}
}

// initialState decides whether a new message waits for anything.
// verifiedBy is the fingerprint of the key that verified in ("" if unknown).
func initialState(db querier, in envelope.Inner, verifiedBy string) (string, error) {
	if route := in.ReceiverRoute; route != nil && route.Op != "request" {
		if route.Op == "delegate" {
			return stateAwaiting, nil // local setup approval, never a model task
		}
		return stateNotRun, nil // catalog and ready carry no execution request
	}
	switch in.Kind {
	case envelope.KindQuestion:
		approved, err := questionApproved(db, in.From, verifiedBy)
		if err != nil {
			return "", err
		}
		if approved {
			return statePending, nil
		}
		return stateHeld, nil
	case envelope.KindTask:
		granted, err := taskGranted(db, in.From, verifiedBy)
		if err == nil && !granted && in.Conv == "" {
			granted, err = ownDeviceHolds(db, in.From, verifiedBy) // one of this person's own devices (selfconsent.go)
		}
		if err != nil || !granted {
			return stateAwaiting, err
		}
		return statePending, nil
	case envelope.KindMessage:
		if isReviewNotice(in) {
			return stateNeedHuman, nil
		}
	}
	return "", nil
}

// isReviewNotice reports whether in is exactly a review notice (see
// envelope.StatusReviewNotice). Its body is never parsed.
func isReviewNotice(in envelope.Inner) bool {
	return in.Kind == envelope.KindMessage && in.Status == envelope.StatusReviewNotice &&
		in.ReplyTo == "" && len(in.Attachments) == 0
}

// bindFollowUp makes a reply to a request sent with a follow-up eligible for
// the worker. Only a reply from that request's recipient counts, and only the
// first: the outbox row records which reply it went to, so further replies
// (or the same reply under another id) start nothing.
func bindFollowUp(tx *sql.Tx, in envelope.Inner) error {
	if in.ReplyTo == "" || in.Kind == envelope.KindQuestion || in.Kind == envelope.KindTask || isResponderProgress(in) {
		return nil
	}
	res, err := tx.Exec(`UPDATE outbox SET followed_by = ? WHERE id = ? AND recipient = ? AND follow_up IS NOT NULL AND followed_by IS NULL`,
		in.ID, in.ReplyTo, in.From)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 1 {
		_, err = tx.Exec(`UPDATE inbox SET state = ? WHERE id = ?`, statePending, in.ID)
	}
	return err
}

// followUp returns the follow-up instructions bound to reply id.
func (s *store) followUp(replyID string) (string, error) {
	var text string
	err := s.db.QueryRow(`SELECT follow_up FROM outbox WHERE followed_by = ?`, replyID).Scan(&text)
	return text, err
}

type querier interface {
	QueryRow(query string, args ...any) *sql.Row
}

// dbq reads the store, directly or within a transaction.
type dbq interface {
	querier
	Query(query string, args ...any) (*sql.Rows, error)
}

// insertInner stores a verified message and its attachment manifest.
// verifiedBy is the fingerprint of the key the caller verified it with.
func insertInner(tx *sql.Tx, in envelope.Inner, verifiedBy string) error {
	state, err := initialState(tx, in, verifiedBy)
	if err != nil {
		return err
	}
	retracted, err := requestAlreadyRetracted(tx, in, verifiedBy)
	if err != nil {
		return err
	}
	// A proposal confirmed a second time (another device of the asker, a
	// retry) is not run twice (proposal.go); the requester learns it from
	// the request's status.
	duplicate := ""
	if retracted {
		state = stateNotRun
	} else if proposal, prior, err := claimProposalChoice(tx, in, verifiedBy); err != nil {
		return err
	} else if proposal != "" {
		duplicate = prior
		if duplicate != "" {
			state = stateNotRun
		}
		if duplicate == "" && state == stateAwaiting {
			exact, err := exactChosenProposal(tx, in, verifiedBy)
			if err != nil {
				return err
			}
			if own, err := ownHumanDeviceHolds(tx, in.From, verifiedBy); err != nil {
				return err
			} else if own && exact {
				state = statePending
			}
		}
	}
	in = tombstoned(tx, in, verifiedBy) // a message deleted before it arrived here keeps no text
	res, err := tx.Exec(insertInbox, inboxArgs(in, state, verifiedBy)...)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return nil // already stored
	}
	if retracted {
		if _, err := tx.Exec(`UPDATE inbox SET detail=?,status_due=1 WHERE id=?`, retiredRequestDetail, in.ID); err != nil {
			return err
		}
	}
	if err := storeRequestFollowup(tx, "inbox", in.ID, in.Followup); err != nil {
		return err
	}
	if in.ReceiverRoute != nil {
		if _, err := tx.Exec(`UPDATE inbox SET receiver_route=? WHERE id=?`, receiverRouteJSON(in.ReceiverRoute), in.ID); err != nil {
			return err
		}
	}
	if duplicate != "" {
		if _, err := tx.Exec(`UPDATE inbox SET detail = ? WHERE id = ?`, "that proposal was confirmed already, as task "+duplicate+": not run twice", in.ID); err != nil {
			return err
		}
	}
	if state == stateNeedHuman { // a review notice: say locally what it is
		if _, err := tx.Exec(`UPDATE inbox SET detail = ? WHERE id = ?`, reviewNoticeDetail(in.From), in.ID); err != nil {
			return err
		}
		if err := supersedeNotices(tx, in); err != nil { // one card per host (reviewsupersede.go)
			return err
		}
	}
	// The inbox_arrival trigger numbers the row (see schema step 8), for
	// this and any older writer alike.
	if err := bindFollowUp(tx, in); err != nil {
		return err
	}
	if !retracted {
		if err := bindReplyReceiverInput(tx, in, verifiedBy); err != nil {
			return err
		}
	}
	if err := queueDeviceAlert(tx, in, verifiedBy); err != nil {
		return err
	}
	db := tx
	for _, a := range in.Attachments {
		if _, err := db.Exec(`INSERT OR IGNORE INTO attachments(message_id, blob_id, name, size, sha256, ct_size, ct_sha256) VALUES(?, ?, ?, ?, ?, ?, ?)`,
			in.ID, a.Blob.ID, a.Name, a.Size, a.SHA256, a.Blob.Size, a.Blob.SHA256); err != nil {
			return err
		}
	}
	return nil
}

// addInbox stores in, which the key with fingerprint verifiedBy verified.
func (s *store) addInbox(in envelope.Inner, verifiedBy string) error {
	return s.addReceivedInbox(in, verifiedBy, nil)
}

// addReceivedInbox may accept an exact question initiated on this installation.
// local is supplied only after verifying a self-addressed envelope with our own
// key. Its complete signed envelope must also exist in our local outbox. This
// accepts that request only; it creates no sender or person permission grant.
func (s *store) addReceivedInbox(in envelope.Inner, verifiedBy string, local *envelope.Envelope) error {
	tx, err := s.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	accept := false
	if local != nil && in.Kind == envelope.KindQuestion && in.ReceiverRoute == nil {
		encoded, err := json.Marshal(local)
		if err != nil {
			return err
		}
		// Replays never change an existing request's state or run it again.
		if err := tx.QueryRow(`SELECT EXISTS(SELECT 1 FROM outbox WHERE id=? AND recipient=? AND recipient_fp=? AND envelope=?)
			AND NOT EXISTS(SELECT 1 FROM inbox WHERE id=?)`, in.ID, in.To, verifiedBy, string(encoded), in.ID).Scan(&accept); err != nil {
			return err
		}
	}
	if err := insertInner(tx, in, verifiedBy); err != nil {
		return err
	}
	if accept {
		if _, err := tx.Exec(`UPDATE inbox SET state=? WHERE id=? AND state IN (?,?)`, stateAccepted, in.ID, stateHeld, statePending); err != nil {
			return err
		}
	}
	return s.done(tx.Commit())
}

// quarantine holds an envelope that failed verification, keyed by its id.
func (s *store) quarantine(id, sender, reason string, raw []byte) error {
	return s.quarantineDiagnostic(id, sender, reason, raw, "", "")
}

// logical: the record the copy carries (heldLogicalKey), "" before it opened.
func (s *store) quarantineDiagnostic(id, sender, reason string, raw []byte, why, logical string, relay ...bool) error {
	marked := len(relay) > 0 && relay[0]
	_, err := s.db.Exec(quarantineDiagnosticInsert, id, sender, reason, string(raw), time.Now().Unix(), heldFailureCode(reason, why), logical, marked)
	return s.done(err)
}

const quarantineDiagnosticInsert = `INSERT INTO quarantine(id, sender, reason, envelope, received_at, detail_code, logical,relay_ingress) VALUES(?, ?, ?, ?, ?, ?, ?,?) ON CONFLICT(id) DO UPDATE SET relay_ingress=max(quarantine.relay_ingress,excluded.relay_ingress) WHERE quarantine.envelope=excluded.envelope AND quarantine.relay_ingress<excluded.relay_ingress`

// held returns envelopes quarantined for sender with reason, oldest first.
// Rows stay in place until each is promoted.
// held lists the rows held for reason from sender, or from every sender
// when sender is "".
func (s *store) held(sender, reason string) ([]envelope.Envelope, error) {
	rows, err := s.db.Query(`SELECT envelope FROM quarantine WHERE (? = '' OR sender = ?) AND reason = ? ORDER BY received_at, id`, sender, sender, reason)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []envelope.Envelope
	for rows.Next() {
		var data string
		var env envelope.Envelope
		if err := rows.Scan(&data); err != nil {
			return nil, err
		}
		if err := json.Unmarshal([]byte(data), &env); err != nil {
			return nil, err
		}
		out = append(out, env)
	}
	return out, rows.Err()
}

// promote moves a verified message from quarantine to the inbox atomically;
// the new inbox row carries an unsent delivered receipt.
func (s *store) promote(in envelope.Inner, verifiedBy string) error {
	tx, err := s.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if err := insertInner(tx, in, verifiedBy); err != nil {
		return err
	}
	if _, err := tx.Exec(`DELETE FROM quarantine WHERE id = ?`, in.ID); err != nil {
		return err
	}
	return s.done(tx.Commit())
}

type receipt struct {
	id, state, table string
	generation       int64
	attachments      string // protocol.AckKeep or AckRelease for an on-demand page (pageAttachments), else ""
}

// unsentReceipts lists dispositions not yet acknowledged to the Hub.
func (s *store) unsentReceipts() ([]receipt, error) {
	rows, err := s.db.Query(`SELECT id, ?, 'inbox', receipt_gen, '' FROM inbox WHERE acked = 0 AND id NOT IN (SELECT id FROM history_archive_children) UNION ALL SELECT id, ?, 'quarantine', receipt_gen, '' FROM quarantine WHERE acked = 0 AND id NOT IN (SELECT id FROM history_archive_children) UNION ALL SELECT r.id, ?, 'history_receipts', r.receipt_gen, `+pageAttachments+` FROM history_receipts r WHERE r.acked = 0 AND r.id NOT IN (SELECT id FROM history_archive_children)`,
		protocol.StateDelivered, protocol.StateQuarantined, protocol.StateDelivered)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []receipt
	for rows.Next() {
		var r receipt
		if err := rows.Scan(&r.id, &r.state, &r.table, &r.generation, &r.attachments); err != nil {
			return nil, err
		}
		out = append(out, r)
	}
	return out, rows.Err()
}

// The descriptor's receipt covers each imported copy. Suppress its receipt
// only while the archive row exists. A real relay arrival removes that row
// and resets its receipt, so it can still get an ACK.
var archiveChildAcks = [...]string{
	`UPDATE inbox SET acked = 1 WHERE id = ? AND acked = 0 AND EXISTS(SELECT 1 FROM history_archive_children c WHERE c.id = ?)`,
	`UPDATE quarantine SET acked = 1 WHERE id = ? AND acked = 0 AND EXISTS(SELECT 1 FROM history_archive_children c WHERE c.id = ?)`,
	`UPDATE history_receipts SET acked = 1 WHERE id = ? AND acked = 0 AND EXISTS(SELECT 1 FROM history_archive_children c WHERE c.id = ?)`,
}

const archiveJobPos = `UPDATE history_archive_jobs SET pos=max(pos,?) WHERE id=?`

// resendReceipt marks id's receipt unsent again; used when the Hub pushes a
// message we already processed, which means it never recorded our receipt.
func (s *store) resendReceipt(id string) error {
	if _, err := s.db.Exec(`UPDATE inbox SET acked = 0 WHERE id = ?`, id); err != nil {
		return err
	}
	if _, err := s.db.Exec(`UPDATE quarantine SET acked = 0 WHERE id = ?`, id); err != nil {
		return err
	}
	_, err := s.db.Exec(`UPDATE history_receipts SET acked = 0 WHERE id = ?`, id)
	return err
}

// markAcked records that the Hub took rs, in one transaction.
func (s *store) markAcked(rs ...receipt) error {
	if len(rs) == 0 {
		return nil
	}
	tx, err := s.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	var stmts txStmts
	if len(rs) > 1 {
		stmts = txStmts{}
	}
	for _, r := range rs {
		switch r.table {
		case "inbox", "history_receipts":
			if r.state != protocol.StateDelivered {
				return errors.New("delivered receipt required for admitted row")
			}
		case "quarantine":
			if r.state != protocol.StateQuarantined {
				return errors.New("quarantined receipt required for held row")
			}
		default:
			return errors.New("unknown receipt source")
		}
		if _, err := stmts.exec(tx, `UPDATE `+r.table+` SET acked = 1 WHERE id = ? AND receipt_gen = ?`, r.id, r.generation); err != nil {
			return err
		}
	}
	return tx.Commit()
}

// Message is a received message as shown to the user.
type Message struct {
	ID          string           `json:"id"`
	From        string           `json:"from"`
	Kind        string           `json:"kind"`
	State       string           `json:"state,omitempty"`  // response state of a question or task
	Status      string           `json:"status,omitempty"` // outcome carried by an answer or result
	Responder   string           `json:"responder,omitempty"`
	AgentID     string           `json:"agent_id,omitempty"`
	Target      *envelope.Target `json:"target,omitempty"`
	Detail      string           `json:"detail,omitempty"`
	Sub         string           `json:"sub,omitempty"` // a conversation record's subtype: "event" is a participation event (its signed JSON is the body)
	Body        string           `json:"body"`
	ReplyTo     string           `json:"reply_to,omitempty"`
	SentAt      time.Time        `json:"sent_at"`
	ReceivedAt  time.Time        `json:"received_at"`
	Read        bool             `json:"read"`
	Attachments []FileInfo       `json:"attachments,omitempty"`
}

// FileInfo describes a received attachment from its encrypted manifest.
type FileInfo struct {
	BlobID    string `json:"blob_id"`
	Name      string `json:"name"` // as the sender named it; not a safe path
	Size      int64  `json:"size"`
	SHA256    string `json:"sha256"`
	SavedPath string `json:"saved_path,omitempty"`
	// A file known from history only: "requestable" (ask another device of
	// this person for it: RequestFile), "requested", or "unavailable" (no
	// device of this person could provide it). Empty: here, or fetched.
	Availability string `json:"availability,omitempty"`
	// Openable says this device can open the file now (OpenFile): a
	// received file it holds or can fetch, or a sent file it kept a copy
	// of. False for a sent file this device kept no copy of (sent before
	// copies were kept, or from another device) and for history-only files.
	Openable bool `json:"openable"`
	// Fetch is a received file not held here yet that is not kept in the
	// background (filewait.go): "wait" for a tap, or "fetching".
	Fetch string `json:"fetch,omitempty"`

	ctSize     int64
	ctSHA256   string
	sourceID   string
	sourceSent bool
}

// recordSubs are the received records between devices that are never a
// message: group proofs, contexts, invitations, consents and withdrawals,
// and Drive space records (a conversation's view leaves them out too).
const recordSubs = `('model-sync', 'device-history', 'device-file', 'topic-sync', 'topic-state-sync','direct-topic-sync', 'invitation-sync', 'read-sync', 'root-sync', 'history-archive', 'drive-space', 'group-proof', 'group-context', 'group-invite', 'group-consent', 'group-withdrawal')`

// inbox lists received messages; a local request to this device's own
// agent (agentjob.go) is not one, nor is a record between devices.
func (s *store) inbox(unreadOnly bool) ([]Message, error) {
	where := ` WHERE local = 0 AND ref_id IS NULL AND coalesce(sub, '') NOT IN ` + recordSubs
	if unreadOnly {
		where += ` AND read_at IS NULL`
	}
	return s.messages(where)
}

// inboxMessage returns one received message, or nil if there is none.
func (s *store) inboxMessage(id string) (*Message, error) {
	msgs, err := s.messages(` WHERE id = ?`, id)
	if err != nil || len(msgs) == 0 {
		return nil, err
	}
	return &msgs[0], nil
}

func (s *store) messages(where string, args ...any) ([]Message, error) {
	q := `SELECT id, sender, kind, body, coalesce(reply_to, ''), ts, received_at, read_at IS NOT NULL,
		state, coalesce(status, ''), coalesce(responder, ''), coalesce(detail, ''), coalesce(agent_id, ''), coalesce(target, ''), coalesce(sub, '') FROM inbox`
	// In arrival order: to the millisecond where it is known, then as
	// stored (an id is random, so it never orders one second's arrivals).
	rows, err := s.db.Query(q+where+` ORDER BY coalesce(received_ms, received_at * 1000), rowid`, args...)
	if err != nil {
		return nil, err
	}
	var out []Message
	for rows.Next() {
		var m Message
		var ts, recv int64
		var target string
		if err := rows.Scan(&m.ID, &m.From, &m.Kind, &m.Body, &m.ReplyTo, &ts, &recv, &m.Read,
			&m.State, &m.Status, &m.Responder, &m.Detail, &m.AgentID, &target, &m.Sub); err != nil {
			rows.Close()
			return nil, err
		}
		if target != "" {
			if err := json.Unmarshal([]byte(target), &m.Target); err != nil {
				rows.Close()
				return nil, err
			}
		}
		m.SentAt, m.ReceivedAt = time.Unix(ts, 0), time.Unix(recv, 0)
		out = append(out, m)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return nil, err
	}
	for i := range out {
		if out[i].Attachments, err = s.attachments(out[i].ID); err != nil {
			return nil, err
		}
	}
	return out, nil
}

func (s *store) attachments(messageID string) ([]FileInfo, error) {
	rows, err := s.db.Query(`SELECT blob_id, name, size, sha256, ct_size, ct_sha256, coalesce(saved_path, '')
		FROM attachments WHERE message_id = ? ORDER BY rowid`, messageID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []FileInfo
	for rows.Next() {
		var f FileInfo
		if err := rows.Scan(&f.BlobID, &f.Name, &f.Size, &f.SHA256, &f.ctSize, &f.ctSHA256, &f.SavedPath); err != nil {
			return nil, err
		}
		out = append(out, f)
	}
	return out, rows.Err()
}

func (s *store) setSaved(messageID, blobID, path string) error {
	_, err := s.db.Exec(`UPDATE attachments SET saved_path = ? WHERE message_id = ? AND blob_id = ?`, path, messageID, blobID)
	return s.done(err)
}

// markRead marks ids read in one transaction: one write, not one per id (640
// at once took 1.2 s of trigger work and as many commits, MEL-748).
func (s *store) markRead(ids []string) error { return s.markReadSpan(ids, nil) }

// markReadSpan is markRead recording the chat's view mark around its write
// in span, when set (readSpans).
func (s *store) markReadSpan(ids []string, span *readSpans) error {
	tx, err := s.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if err = span.begin(tx); err != nil {
		return err
	}
	stmt, err := tx.Prepare(`UPDATE inbox SET read_at = ? WHERE id = ? AND read_at IS NULL`)
	if err != nil {
		return err
	}
	defer stmt.Close()
	now := time.Now().Unix()
	for _, id := range ids {
		if _, err := stmt.Exec(now, id); err != nil {
			return err
		}
	}
	if err = span.end(tx); err != nil {
		return err
	}
	return s.done(tx.Commit())
}

// markRecordsRead marks read the records between devices that the inbox
// leaves out (recordSubs): none is a message to read, and listing the
// inbox cleared them when it still listed them.
func (s *store) markRecordsRead() error {
	_, err := s.db.Exec(`UPDATE inbox SET read_at = ? WHERE read_at IS NULL AND local = 0 AND ref_id IS NULL AND coalesce(sub, '') IN `+recordSubs, time.Now().Unix())
	return s.done(err)
}

func (s *store) inboxKind(id string) (sender, kind string, err error) {
	var conv bool
	err = s.db.QueryRow(`SELECT sender, kind, conv IS NOT NULL FROM inbox WHERE id = ?`, id).Scan(&sender, &kind, &conv)
	if err == nil && conv {
		err = ErrConversationItem
	}
	return
}

// disposition reports how a received message was filed.
func (s *store) disposition(id string) (string, error) {
	var n int
	if err := s.db.QueryRow(`SELECT (SELECT count(*) FROM inbox WHERE id = ?) + (SELECT count(*) FROM history_receipts WHERE id = ?)`, id, id).Scan(&n); err != nil {
		return "", err
	}
	if n > 0 {
		return protocol.StateDelivered, nil
	}
	if err := s.db.QueryRow(`SELECT count(*) FROM quarantine WHERE id = ?`, id).Scan(&n); err != nil {
		return "", err
	}
	if n > 0 {
		return protocol.StateQuarantined, nil
	}
	return "", errors.New("message not stored")
}

// job is a received question or task the worker has claimed.
type job struct {
	ID, From, Kind, Body, ReplyTo, Status, Quote string
	TopicDone                                    bool
	Attachments                                  int

	AgentID  string
	Executor *ExecutorStamp
	Receiver *ReplyReceiverBinding // explicit local continuation, separate from wire author

	// A request to this device's agent in a DM (agentjob.go).
	OwnHumanRequest  bool   // implicit current own-human approval, captured only for this run
	PermissionPerson string // a person grant's exact origin, for running membership fences
	Conv, PID, Key   string // Key: the fingerprint that verified it
	Target           *envelope.Target
	Local            bool // asked here, by this device's own person

	claimedAt     time.Time // successful claim commit, before dispatch
	nativeAttempt int64     // immutable attempt of this owned native process
	editOf        string    // private queue projection of an edit of this request
	run           *runDir   // its run folder while it runs (runfiles.go)
	bodyEdit      string    // the request edit Body is, "" for the original (requestedit.go)
	lastPrep      bool      // its last preparation: handed over even if stale (promptcheck.go)
}

// followUp reports whether j processes a reply to one of our requests,
// rather than answering a question or running a task.
func (j job) followUp() bool {
	return j.Kind != envelope.KindQuestion && j.Kind != envelope.KindTask
}

// claimJob gives the oldest eligible question or task to the worker,
// recording which responder took it. Only one caller can win a row. A
// question or task is eligible if the local user accepted it, or if it is
// pending and, at claim time, its sender is still approved (question) or
// still holds a task grant for the key that verified it (task).
func (s *store) claimJob(responder string, resolve ...func(dbq, job) (*ExecutorStamp, error)) (job, bool, error) {
	// An idle worker must not reserve the writer needed by incoming history.
	// This is only a conservative absence probe: claims and revoked-request
	// cleanup still run in the transaction whenever either can have work.
	var pending bool
	if err := s.db.QueryRow(`SELECT EXISTS(SELECT 1 FROM inbox WHERE replica=0 AND state IN ('pending','accepted','held','awaiting','conv_held','part_waiting'))`).Scan(&pending); err != nil || !pending {
		return job{}, false, err
	}
	tx, err := s.db.Begin()
	if err != nil {
		return job{}, false, err
	}
	defer tx.Rollback()
	revokedChanged, err := endRevokedRequests(tx)
	if err != nil {
		return job{}, false, err
	}
	// Idle wakes need no approval/grant query unless a non-replica direct
	// candidate exists. Keep this probe and the exact claim in one snapshot.
	var candidate bool
	if err = tx.QueryRow(`SELECT EXISTS(SELECT 1 FROM inbox WHERE conv IS NULL AND replica=0 AND (state IN (?,?) OR (attempts=0 AND ((state=? AND kind='question') OR (state=? AND kind='task')) AND `+ownTaskHolds+` )) LIMIT 1)`, stateAccepted, statePending, stateHeld, stateAwaiting).Scan(&candidate); err != nil {
		return job{}, false, err
	}
	if !candidate {
		err = tx.Commit()
		if err == nil && revokedChanged > 0 {
			s.changed()
		}
		return job{}, false, err
	}
	changed := revokedChanged > 0
	var afterID string
	var afterAt int64
	for {
		var j job
		var target, previousState string
		var receivedAt int64
		var followup sql.NullString
		err = tx.QueryRow(`SELECT id,sender,kind,body,coalesce(reply_to,''),coalesce(status,''),coalesce(target,''),coalesce(quote,''),coalesce(verified_by,''),state,received_at,request_followup,`+editJobParent+`
   FROM inbox WHERE conv IS NULL AND replica = 0 AND (receiver_route IS NULL OR json_extract(receiver_route,'$.op')='request') AND NOT EXISTS (SELECT 1 FROM reply_receiver_inputs x WHERE x.inbox_id=inbox.id) AND (state = ?
    OR (attempts=0 AND ((state = ? AND kind='question') OR (state = ? AND kind='task')) AND `+ownTaskHolds+`)
    OR (state = ? AND (sub='`+requestEditJob+`' OR kind NOT IN (?, ?) OR (kind = ? AND `+questionApprovalHolds+`)
     OR (kind = ? AND (`+taskGrantHolds+` OR `+ownTaskHolds+` OR `+ownProposalHolds+`)))))
    AND (? != '' OR coalesce(json_extract(target, '$.agent_id'),'') != '')
    AND (? = '' OR received_at > ? OR (received_at = ? AND id > ?))
    ORDER BY received_at, id LIMIT 1`,
			stateAccepted, stateHeld, stateAwaiting, statePending, envelope.KindQuestion, envelope.KindTask,
			envelope.KindQuestion, envelope.KindTask, responder, afterID, afterAt, afterAt, afterID).Scan(&j.ID, &j.From, &j.Kind, &j.Body, &j.ReplyTo, &j.Status, &target, &j.Quote, &j.Key, &previousState, &receivedAt, &followup, &j.editOf)
		if errors.Is(err, sql.ErrNoRows) {
			if err = tx.Commit(); err != nil {
				return job{}, false, err
			}
			if changed {
				s.changed()
			}
			return job{}, false, nil
		}
		if err != nil {
			return job{}, false, err
		}
		afterID, afterAt = j.ID, receivedAt
		if followup.Valid {
			ready, e := requestFollowupReadyIn(tx, j.ID)
			if e != nil {
				return job{}, false, e
			}
			if !ready {
				continue
			}
		}
		if j.editOf != "" {
			if ready, err := queuedFollowupReadyIn(tx, j.ID); err != nil {
				return job{}, false, err
			} else if !ready {
				continue
			}
			text, ok, err := editJobText(tx, j, false)
			if err != nil {
				return job{}, false, err
			}
			var allowed bool
			if ok {
				if err := tx.QueryRow(`SELECT (kind='question' AND `+questionApprovalHolds+` OR kind='task' AND (`+taskGrantHolds+` OR `+ownTaskHolds+`)) FROM inbox WHERE id=?`, j.ID).Scan(&allowed); err != nil {
					return job{}, false, err
				}
			}
			if !allowed {
				if err := closeUnrunEdit(tx, j.ID, previousState, "Edit follow-up could not run under the original attempt and current permissions"); err != nil {
					return job{}, false, err
				}
				changed = true
				continue
			}
			j.Body = text
		}
		if j.Kind == envelope.KindQuestion || j.Kind == envelope.KindTask {
			person, e := permissionPersonIn(tx, j.From, j.Key)
			if e != nil {
				return job{}, false, e
			}
			if person != "" {
				kind := "questions"
				if j.Kind == envelope.KindTask {
					kind = "tasks"
				}
				var granted bool
				e = tx.QueryRow(`SELECT `+kind+` FROM person_grants WHERE person=?`, person).Scan(&granted)
				if e != nil && !errors.Is(e, sql.ErrNoRows) {
					return job{}, false, e
				}
				var deviceApproved bool
				if !granted && j.Kind == envelope.KindQuestion {
					e = tx.QueryRow(`SELECT `+fmt.Sprintf(deviceQuestionFor, "?"), j.From).Scan(&deviceApproved)
					if e != nil {
						return job{}, false, e
					}
				}
				if !granted && !deviceApproved && previousState != stateAccepted {
					if j.Kind == envelope.KindTask {
						e = tx.QueryRow(`SELECT `+fmt.Sprintf(grantHoldsFor, "?", "?"), j.From, j.Key).Scan(&deviceApproved)
						if e != nil {
							return job{}, false, e
						}
					}
					if !deviceApproved {
						e = tx.QueryRow(`SELECT `+ownHumanQuestionHolds("?", "?"), j.From, j.Key, j.From, j.Key).Scan(&granted)
						if e != nil {
							return job{}, false, e
						}
						j.OwnHumanRequest = granted
					}
				}
				if granted {
					j.PermissionPerson = person
				}
			}
		}
		if target != "" {
			j.Target = &envelope.Target{}
			if json.Unmarshal([]byte(target), j.Target) != nil {
				return job{}, false, errors.New("invalid stored execution target")
			}
			j.AgentID = j.Target.AgentID
		}
		var stamp *ExecutorStamp
		if len(resolve) > 0 {
			stamp, err = resolve[0](tx, j)
		} else if j.AgentID != "" {
			err = ErrUnknownAgent
		}
		if errors.Is(err, errExecutorBusy) || errors.Is(err, ErrAgentHarnessAmbiguous) {
			wrote, e := noteExecutionWait(tx, j.ID, err.Error())
			if e != nil {
				return job{}, false, e
			}
			changed = changed || wrote
			continue
		}
		if err == nil && j.AgentID != "" && (stamp == nil || stamp.Record == nil || stamp.AgentID != j.AgentID || stamp.Record.Host != j.Target.Address || stamp.Record.HostKey != j.Target.Fingerprint) {
			err = ErrUnknownAgent
		}
		if err != nil && !errors.Is(err, ErrUnknownAgent) {
			return job{}, false, err
		}
		if err != nil || (len(resolve) > 0 && stamp == nil) {
			if err == nil {
				err = ErrUnknownAgent
			}
			if _, err = tx.Exec(`UPDATE inbox SET state=?, responder=?, detail=?, attempts=attempts+1, last_attempt_at=unixepoch() WHERE id=? AND state=?`, stateNotRun, responder, "not run: selected agent unavailable", j.ID, previousState); err != nil {
				return job{}, false, err
			}
			changed = true
			continue // no fallback; a removed identity cannot starve the next job
		}
		// A claimed job is its own run: a handover the live run refused
		// (whose mark kept it from being handed over again) never reports
		// it steered.
		if _, err = tx.Exec(`UPDATE inbox SET state=?, responder=?, detail=NULL, attempts=attempts+1, last_attempt_at=unixepoch(),
			steering_parent=NULL, steering_attempt=NULL WHERE id=? AND state=?`, stateRunning, responder, j.ID, previousState); err != nil {
			return job{}, false, err
		}
		changed = true
		if stamp != nil {
			raw, _ := json.Marshal(stamp)
			if _, err = tx.Exec(`UPDATE inbox SET executor=?,agent_id=?,responder=? WHERE id=? AND state=?`, string(raw), stamp.AgentID, stamp.Responder.Harness, j.ID, stateRunning); err != nil {
				return job{}, false, err
			}
			j.Executor = stamp
		}
		if err = tx.QueryRow(`SELECT count(*) FROM attachments WHERE message_id=?`, j.ID).Scan(&j.Attachments); err != nil {
			return job{}, false, err
		}
		if j.Body, j.bodyEdit, err = requestEditAtClaim(tx, j); err != nil {
			return job{}, false, err
		}
		if err = settleRequestFollowupIn(tx, j); err != nil {
			return job{}, false, err
		}
		if err = tx.Commit(); err != nil {
			return job{}, false, err
		}
		j.claimedAt = time.Now()
		s.changed()
		return j, true, nil
	}
}

func (s *store) jobState(id string) (string, error) {
	var state string
	err := s.db.QueryRow(`SELECT state FROM inbox WHERE id = ?`, id).Scan(&state)
	return state, err
}

// finishJob records a job's end without a reply. A new needs_human
// outcome is notified afresh. A Stop already stored at that commit wins over
// completed NEEDS-HUMAN output; daemon interruption retains its unknown outcome.
func (s *store) finishJob(id, state, detail string, selected ...int64) error {
	return s.finishJobAs("", id, state, detail, selected...)
}

// finishJobAs is finishJob by this device's key writer: a needs_human end
// then also raises the person's attention on the request (needsHumanUnread).
func (s *store) finishJobAs(writer, id, state, detail string, selected ...int64) error {
	var attempt int64
	if len(selected) > 0 {
		attempt = selected[0]
	}
	tx, err := s.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	res, err := tx.Exec(`UPDATE inbox
		SET state = CASE WHEN state = ? AND ? = ? THEN ? ELSE ? END,
		    detail = CASE WHEN state = ? AND ? = ? THEN 'cancelled by the recipient' ELSE nullif(?, '') END,
		    notified = 0, review_sent = 0 WHERE id = ? AND state IN (?, ?) AND (?<=0 OR attempts=?)`,
		stateCancelReq, state, stateNeedHuman, stateCancelled, state,
		stateCancelReq, state, stateNeedHuman, detail, id, stateRunning, stateCancelReq, attempt, attempt)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 1 {
		if _, err = tx.Exec(`DELETE FROM reported WHERE item = ?`, id); err != nil {
			return err
		}
		if err = settleSteeringIn(tx, id); err != nil {
			return err
		}
		// Acceptance may have returned after the parent already ended.
		var parent sql.NullString
		if err = tx.QueryRow(`SELECT steering_parent FROM inbox WHERE id=?`, id).Scan(&parent); err != nil {
			return err
		}
		if state == stateSteered && parent.Valid {
			if err = settleSteeringIn(tx, parent.String); err != nil {
				return err
			}
		}
		if writer != "" && state == stateNeedHuman {
			if err = needsHumanUnread(tx, id, writer); err != nil {
				return err
			}
		}
	}
	return s.done(tx.Commit())
}

// needsHumanUnread makes an agent's needs_human result, now shown as the
// agent's chat message on its request, unread for this person the way a
// "mark as unread" does (MarkUnread): a new attention generation on the
// request's exact chat/author/message tuple (arrivalUnread's). The badge
// counts it, the person's devices receive it by read sync (MEL-693), and
// reading it on any of them clears it. The decision notice already covers
// the native notification (notifyReview), so no second alert is queued. A
// Stop that won (cancelled) or an input bound to a native receiver gets none.
func needsHumanUnread(tx *sql.Tx, id, writer string) error {
	var ref protocol.ReadRef
	var ok bool
	err := tx.QueryRow(`SELECT coalesce(conv,''),coalesce(verified_by,claimed_fp,''),coalesce(nullif(lid,''),id),
		state=? AND kind IN (?,?) AND coalesce(sub,'')='' AND NOT EXISTS(SELECT 1 FROM reply_receiver_inputs WHERE inbox_id=inbox.id)
		FROM inbox WHERE id=?`, stateNeedHuman, envelope.KindQuestion, envelope.KindTask, id).Scan(&ref.Conv, &ref.Fingerprint, &ref.LID, &ok)
	if err != nil || !ok || !protocol.ValidFingerprint(ref.Fingerprint) || !protocol.ValidFingerprint(writer) {
		return err
	}
	owner, err := attentionOwner(tx)
	if err != nil || owner == "" {
		return err
	}
	marks, err := loadAttentionMarks(tx, owner, []protocol.ReadRef{ref})
	if err != nil {
		return err
	}
	old := marks[ref]
	if old.Rev >= protocol.MaxAttentionRevision {
		return nil
	}
	_, err = tx.Exec(`INSERT INTO attention_marks(owner,conv,fingerprint,lid,state,revision,writer) VALUES(?,?,?,?,'unread',?,?)
		ON CONFLICT(owner,conv,fingerprint,lid) DO UPDATE SET state='unread',revision=excluded.revision,writer=excluded.writer`,
		owner, ref.Conv, ref.Fingerprint, ref.LID, old.Rev+1, writer)
	return err
}

// unnotified returns the ids of items waiting for this person's decision
// HERE that no desktop notification has covered yet, and how many such
// items wait in all. A person's DM turn is not one (alertReviewStates),
// and neither is a review notice received from another machine: that is a
// report about decisions waiting THERE (unnotifiedNotices), never one
// waiting here.
func (s *store) unnotified() (ids []string, total int, err error) {
	args := append(append([]any{}, alertReviewStates...), envelope.KindMessage, envelope.StatusReviewNotice)
	// Every alternative below needs one of these states; saying so first
	// lets the state index answer instead of a scan of the whole inbox.
	rows, err := s.db.Query(`SELECT id, notified FROM inbox WHERE state IN (?, ?, ?, ?, 'running') AND ((`+inAlertReview+` AND NOT (`+receivedNotice+`) AND (state != 'running' OR detail LIKE 'Seems stuck:%' OR EXISTS(SELECT 1 FROM native_requests n WHERE n.request=inbox.id AND n.attempt=inbox.attempts AND n.state='pending' AND (n.deadline=0 OR n.deadline>unixepoch('subsec')*1000))))
 OR (state='running' AND replica=0 AND EXISTS(SELECT 1 FROM reply_receiver_inputs x WHERE x.inbox_id=inbox.id AND x.state='accepted') AND EXISTS(SELECT 1 FROM native_requests n WHERE n.request=inbox.id AND n.attempt=inbox.attempts AND n.state='pending' AND (n.deadline=0 OR n.deadline>unixepoch('subsec')*1000))))`, append([]any{stateHeld, stateAwaiting, stateNeedHuman, stateInterrupt}, args...)...)
	if err != nil {
		return nil, 0, err
	}
	defer rows.Close()
	for rows.Next() {
		var id string
		var notified bool
		if err := rows.Scan(&id, &notified); err != nil {
			return nil, 0, err
		}
		total++
		if !notified {
			ids = append(ids, id)
		}
	}
	return ids, total, rows.Err()
}

func (s *store) markNotified(ids []string) error {
	for _, id := range ids {
		if _, err := s.db.Exec(`UPDATE inbox SET notified = 1 WHERE id = ?`, id); err != nil {
			return err
		}
	}
	return nil
}

// interruptRunning marks jobs a previous daemon left running. They are not
// rerun automatically: a task may already have had effects. Their
// requesters are told (status_due; noteStatus).
func (s *store) interruptRunning() error {
	if _, err := s.db.Exec(`UPDATE native_requests SET state='ended',view='',params='',response='' WHERE state!='ended'`); err != nil {
		return err
	}
	_, err := s.db.Exec(`UPDATE inbox SET state = ?, detail = 'the daemon stopped while this was running', status_due = status_due + 1,
		run_pgid = NULL, run_start = NULL WHERE state IN (?, ?)`, stateInterrupt, stateRunning, stateCancelReq)
	return s.done(err)
}

// runGroupSchema keeps the process group of a running job's harness, and
// its leader's start (procStart), so a daemon starting after one that died
// can stop what is left of the run before marking it interrupted.
const runGroupSchema = `
ALTER TABLE inbox ADD COLUMN run_pgid INTEGER;
ALTER TABLE inbox ADD COLUMN run_start TEXT;
`

// setRunGroup records job id's harness process group (pgid 0: it ended).
func (s *store) setRunGroup(id string, pgid int, start string) error {
	_, err := s.db.Exec(`UPDATE inbox SET run_pgid = nullif(?, 0), run_start = nullif(?, '') WHERE id = ?`, pgid, start, id)
	return err
}

// threadText returns earlier messages of the conversation with peer that ends
// at replyTo (oldest first; max <= 0 returns the whole chain), following
// reply_to links through the inbox (messages from peer) and the outbox
// (messages to peer). It stops at any message that is not between this
// installation and peer, at a cycle, or whose earlier link is unknown, so a
// sender cannot pull in other conversations by naming their ids. Lines from
// peer are headed peerName (Sender.Name), this device's own "this device".
func (s *store) threadText(peer, replyTo string, max int, peerName string) ([]string, error) {
	entries, err := s.threadEntries(peer, replyTo, max, peerName)
	return chainText(entries), err
}

// threadEntries is threadText's lines with their parts (chainEntry).
func (s *store) threadEntries(peer, replyTo string, max int, peerName string) ([]chainEntry, error) {
	tx, err := s.db.BeginTx(context.Background(), &sql.TxOptions{ReadOnly: true})
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()
	return threadEntriesIn(tx, peer, "", replyTo, max, peerName, "", "")
}

func (s *store) outboxEnvelope(id string) (envelope.Envelope, error) {
	var data string
	var env envelope.Envelope
	if err := s.db.QueryRow(`SELECT envelope FROM outbox WHERE id = ?`, id).Scan(&data); err != nil {
		return env, err
	}
	return env, json.Unmarshal([]byte(data), &env)
}

// sentRow is one message this agent sent, for projections such as A2A tasks.
type sentRow struct {
	ID, To, Body, State, Path, Envelope string
	Created                             int64
}

func (s *store) sent(id string) (sentRow, error) {
	var r sentRow
	err := s.db.QueryRow(`SELECT id, recipient, body, state, coalesce(path, ''), envelope, created_at FROM outbox WHERE id = ?`, id).
		Scan(&r.ID, &r.To, &r.Body, &r.State, &r.Path, &r.Envelope, &r.Created)
	return r, err
}

// replyTo returns the first terminal answer/result or ordinary message from
// peer that replies to id. Nonterminal responder progress and replies from
// anyone else are ignored.
func (s *store) replyTo(id, peer string) (string, error) {
	var reply string
	err := s.db.QueryRow(`SELECT id FROM inbox WHERE reply_to = ? AND sender = ? AND kind IN (?, ?, ?) AND coalesce(status, '') != ? ORDER BY received_at, id LIMIT 1`,
		id, peer, envelope.KindAnswer, envelope.KindResult, envelope.KindMessage, envelope.StatusProgress).Scan(&reply)
	if errors.Is(err, sql.ErrNoRows) {
		return "", nil
	}
	return reply, err
}

const messagingSchema = `ALTER TABLE inbox ADD COLUMN quote TEXT; ALTER TABLE outbox ADD COLUMN quote TEXT; ALTER TABLE inbox ADD COLUMN topic_done INTEGER NOT NULL DEFAULT 0; ALTER TABLE outbox ADD COLUMN topic_done INTEGER NOT NULL DEFAULT 0;`

const deliveryPersonSchema = `ALTER TABLE outbox ADD COLUMN recipient_person TEXT;`
