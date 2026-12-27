package client

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"github.com/misunders2d/agentnet/internal/envelope"
	"github.com/misunders2d/agentnet/internal/identity"
	"github.com/misunders2d/agentnet/internal/lockfile"
	"github.com/misunders2d/agentnet/internal/protocol"
	"strings"
	"time"
)

// Append-only exact references, scoped to the installation's verified owner.
// Capturing UPDATE read_at covers every existing local read entry point.
const readSyncSchema = `
CREATE INDEX inbox_read_ref ON inbox(coalesce(conv,''),coalesce(verified_by,claimed_fp),coalesce(nullif(lid,''),id)) WHERE local=0 AND ref_id IS NULL;
CREATE TABLE read_marks(owner TEXT NOT NULL, conv TEXT NOT NULL, fingerprint TEXT NOT NULL, lid TEXT NOT NULL,
 PRIMARY KEY(owner,conv,fingerprint,lid));
CREATE TABLE read_mark_copies(owner TEXT NOT NULL, recipient_fp TEXT NOT NULL, conv TEXT NOT NULL, fingerprint TEXT NOT NULL, lid TEXT NOT NULL, carrier TEXT NOT NULL,
 PRIMARY KEY(owner,recipient_fp,conv,fingerprint,lid));
INSERT OR IGNORE INTO read_marks SELECT p.person,coalesce(i.conv,''),coalesce(i.verified_by,i.claimed_fp),coalesce(nullif(i.lid,''),i.id) FROM inbox i JOIN persons p ON p.state='self' WHERE i.read_at IS NOT NULL AND i.local=0 AND i.ref_id IS NULL AND length(coalesce(i.verified_by,i.claimed_fp,''))=35 AND coalesce(i.sub,'') NOT IN ('read-sync','root-sync','drive-space','group-proof','group-context','group-invite','group-consent','group-withdrawal');
CREATE TRIGGER capture_read_owner AFTER INSERT ON persons WHEN NEW.state='self'
BEGIN
 INSERT OR IGNORE INTO read_marks SELECT NEW.person,coalesce(conv,''),coalesce(verified_by,claimed_fp),coalesce(nullif(lid,''),id) FROM inbox WHERE read_at IS NOT NULL AND local=0 AND ref_id IS NULL AND length(coalesce(verified_by,claimed_fp,''))=35 AND coalesce(sub,'') NOT IN ('read-sync','root-sync','drive-space','group-proof','group-context','group-invite','group-consent','group-withdrawal');
END;
CREATE TRIGGER capture_read_owner_state AFTER UPDATE OF state ON persons WHEN NEW.state='self' AND OLD.state!='self'
BEGIN
 INSERT OR IGNORE INTO read_marks SELECT NEW.person,coalesce(conv,''),coalesce(verified_by,claimed_fp),coalesce(nullif(lid,''),id) FROM inbox WHERE read_at IS NOT NULL AND local=0 AND ref_id IS NULL AND length(coalesce(verified_by,claimed_fp,''))=35 AND coalesce(sub,'') NOT IN ('read-sync','root-sync','drive-space','group-proof','group-context','group-invite','group-consent','group-withdrawal');
END;
CREATE TRIGGER capture_read AFTER UPDATE OF read_at ON inbox
WHEN NEW.read_at IS NOT NULL AND NEW.local=0 AND NEW.ref_id IS NULL AND length(coalesce(NEW.verified_by,NEW.claimed_fp,''))=35 AND coalesce(NEW.sub,'') NOT IN ('read-sync','root-sync','drive-space','group-proof','group-context','group-invite','group-consent','group-withdrawal')
BEGIN
 INSERT OR IGNORE INTO read_marks SELECT person,coalesce(NEW.conv,''),coalesce(NEW.verified_by,NEW.claimed_fp),coalesce(nullif(NEW.lid,''),NEW.id) FROM persons WHERE state='self';
END;
CREATE TRIGGER apply_read_mark AFTER INSERT ON read_marks
WHEN EXISTS(SELECT 1 FROM persons WHERE state='self' AND person=NEW.owner)
BEGIN
 UPDATE inbox SET read_at=coalesce(read_at,unixepoch()) WHERE local=0 AND ref_id IS NULL AND coalesce(conv,'')=NEW.conv AND coalesce(verified_by,claimed_fp)=NEW.fingerprint AND coalesce(nullif(lid,''),id)=NEW.lid;
END;
CREATE TRIGGER apply_read_arrival AFTER INSERT ON inbox
WHEN NEW.read_at IS NULL AND NEW.local=0 AND NEW.ref_id IS NULL
BEGIN
 UPDATE inbox SET read_at=unixepoch() WHERE id=NEW.id AND EXISTS(SELECT 1 FROM read_marks r JOIN persons p ON p.person=r.owner AND p.state='self' WHERE r.conv=coalesce(NEW.conv,'') AND r.fingerprint=coalesce(NEW.verified_by,NEW.claimed_fp) AND r.lid=coalesce(nullif(NEW.lid,''),NEW.id));
END;
CREATE TRIGGER apply_read_verified AFTER UPDATE OF verified_by,claimed_fp,conv,lid ON inbox
WHEN NEW.read_at IS NULL AND NEW.local=0 AND NEW.ref_id IS NULL
BEGIN
 UPDATE inbox SET read_at=unixepoch() WHERE id=NEW.id AND EXISTS(SELECT 1 FROM read_marks r JOIN persons p ON p.person=r.owner AND p.state='self' WHERE r.conv=coalesce(NEW.conv,'') AND r.fingerprint=coalesce(NEW.verified_by,NEW.claimed_fp) AND r.lid=coalesce(nullif(NEW.lid,''),NEW.id));
END;
`

func readSyncAuthority(q dbq, r protocol.ReadSync, from, fromFP, to, toFP string) error {
	return ownSyncAuthority(q, r, from, fromFP, to, toFP, true)
}

// ownSyncAuthority is readSyncAuthority; humanRecipient false also admits the
// person's own agent hosts as recipients (block marks, which they enforce).
// The writer is always a current own human device.
func ownSyncAuthority(q dbq, r protocol.ReadSync, from, fromFP, to, toFP string, humanRecipient bool) error {
	me, ok, err := scanPersonIn(q, "state = ?", personSelf)
	if err != nil {
		return err
	}
	if !ok || r.Person != me.info.Person || from == to || !me.has(from, fromFP) || !me.has(to, toFP) || !me.roster.Human(fromFP) || humanRecipient && !me.roster.Human(toFP) {
		return errors.New("read sync: only current own-human devices may share read state")
	}
	for _, endpoint := range []struct{ address, fp string }{{from, fromFP}, {to, toFP}} {
		if revoked, e := revokedDeviceKnown(q, endpoint.address, endpoint.fp); e != nil {
			return e
		} else if revoked {
			return errors.New("read sync: revoked device")
		}
		var raw string
		var pending sql.NullString
		e := q.QueryRow(`SELECT public,pending FROM peers WHERE address=?`, endpoint.address).Scan(&raw, &pending)
		if errors.Is(e, sql.ErrNoRows) {
			continue
		}
		if e != nil {
			return e
		}
		var key identity.Public
		if pending.Valid || json.Unmarshal([]byte(raw), &key) != nil || key.Fingerprint() != endpoint.fp {
			return errors.New("read sync: device key changed or pending")
		}
	}
	bound, err := inChainIn(q, r.Person, r.Roster)
	if err != nil {
		return err
	}
	if !bound {
		return errors.New("read sync: unverified roster")
	}
	return nil
}

// readMarksPending is one reader's next batch of marks with no usable
// carrier. It runs per reader on every sync turn, so each carrier probe reads
// the state index only, never the carrier's envelope (outbox_carrier_state).
// An expired carrier or a newly linked reader has no usable carrier, so its
// marks come back here without any extra bookkeeping. Carrier IDs are unique.
// Unary + keeps SQLite from turning the state filter into multiple seeks
// for the same ID. The covering index supplies the state after one seek.
const readMarksPending = attentionMarksPending + `
 UNION ALL ` + plainReadsPending + readMarksOrder

const readMarksOrder = ` ORDER BY priority,conv,fingerprint,lid LIMIT ?`
const attentionMarksPending = `SELECT m.conv AS conv,m.fingerprint AS fingerprint,m.lid AS lid,m.state,m.revision,m.writer,0 AS priority FROM attention_marks m WHERE m.owner=? AND NOT ? AND NOT EXISTS(SELECT 1 FROM attention_mark_copies c JOIN outbox o INDEXED BY outbox_carrier_state ON o.id=c.carrier WHERE c.owner=m.owner AND c.recipient_fp=? AND c.conv=m.conv AND c.fingerprint=m.fingerprint AND c.lid=m.lid AND c.revision=m.revision AND c.writer=m.writer AND +o.state IN ('queued','waiting','custody','delivered','quarantined'))`
const plainReadsPending = `SELECT r.conv,r.fingerprint,r.lid,'',0,'',1 FROM read_marks r WHERE r.owner=? AND NOT EXISTS(SELECT 1 FROM read_mark_copies c JOIN outbox o INDEXED BY outbox_carrier_state ON o.id=c.carrier WHERE c.owner=r.owner AND c.recipient_fp=? AND c.conv=r.conv AND c.fingerprint=r.fingerprint AND c.lid=r.lid AND +o.state IN ('queued','waiting','custody','delivered','quarantined'))`

// syncReadMarks copies every mark some own device lacks, on the background
// lane. Marks just made here go ahead of it (syncFreshReadMarks).
//
// Finding none reads every mark once per device, 20 MB with a long history:
// it is not asked again until a mark, a copy or a device changed.
func (a *Agent) syncReadMarks() (more bool, err error) {
	l := &a.readMarksLook
	l.mu.Lock()
	defer l.mu.Unlock()
	moved, next, err := a.movedSince(l.mark)
	if err != nil {
		return false, err
	}
	l.mark = next
	if l.clean && !moved.any {
		return false, nil
	}
	l.clean = false
	n, more, err := a.sealReadMarks(nil)
	l.clean = err == nil && !more && n == 0
	return more, err
}

// sealReadMarks queues the next batch for each own human device: any mark, or
// only those of fresh, for the live lane. It returns how many carriers it
// queued and whether more wait.
func (a *Agent) sealReadMarks(fresh *freshReadRows) (queued int, more bool, err error) {
	release, err := lockfile.Wait(a.spoolLockPath())
	if err != nil {
		return 0, false, err
	}
	defer release()
	me, ok, err := a.store.selfPerson(a.Address)
	if err != nil || !ok {
		return 0, false, err
	}
	if !me.has(a.Address, a.Self().Fingerprint()) || !me.roster.Human(a.Self().Fingerprint()) {
		return 0, false, nil
	}
	var copies []outCopy
	for _, dev := range me.roster.Devices {
		if dev.Address == a.Address || !me.roster.Human(dev.Fingerprint()) {
			continue
		}
		if fresh != nil {
			if full, e := freshReadWindowFull(a.store.db, dev); e != nil {
				return 0, false, e
			} else if full {
				fresh.left = true
				continue
			}
		} else if full, e := syncStateWindowFull(a.store.db, dev); e != nil {
			return 0, false, e
		} else if full {
			continue
		}
		key, pending, found, e := a.store.peer(dev.Address)
		if e != nil {
			return 0, false, e
		}
		if pending != nil || found && key.Fingerprint() != dev.Fingerprint() {
			continue
		}
		// Keep one immutable attention carrier until this exact reader can
		// accept it. Later generations stay canonical; V1 refs still flow.
		var attentionPending bool
		if e = a.store.db.QueryRow(`SELECT EXISTS(SELECT 1 FROM outbox WHERE recipient=? AND recipient_fp=? AND sub=? AND required_cap=? AND state IN ('queued','waiting'))`, dev.Address, dev.Fingerprint(), envelope.SubReadSync, protocol.CapReadSyncV2).Scan(&attentionPending); e != nil {
			return 0, false, e
		}
		// Batch up to 64 exact references; indexed copy mappings point to existing outbox rows
		// are the reconciliation marker. Quarantine retains that exact encrypted
		// carrier for receiver recovery; resealing the same full batch would
		// make convSync immediately schedule it forever.
		query, args := readMarksPending, []any{me.info.Person, attentionPending, dev.Fingerprint(), me.info.Person, dev.Fingerprint(), protocol.MaxReadRefs}
		if fresh != nil {
			query, args = freshReadMarksPending, []any{me.info.Person, attentionPending, dev.Fingerprint(), a.Self().Fingerprint(), me.info.Person, dev.Fingerprint(), fresh.after, fresh.top, fresh.received, protocol.MaxReadRefs}
		}
		rows, e := a.store.db.Query(query, args...)
		if e != nil {
			return 0, false, e
		}
		var refs []protocol.ReadRef
		var marks []protocol.AttentionMark
		for rows.Next() {
			var m protocol.AttentionMark
			var priority int
			if e = rows.Scan(&m.Conv, &m.Fingerprint, &m.LID, &m.State, &m.Rev, &m.Writer, &priority); e != nil {
				break
			}
			if priority == 0 {
				marks = append(marks, m)
			} else {
				refs = append(refs, m.ReadRef)
			}
		}
		rowErr := rows.Err()
		rows.Close()
		if e != nil {
			return 0, false, e
		}
		if rowErr != nil {
			return 0, false, rowErr
		}
		if len(refs) == 0 && len(marks) == 0 {
			continue
		}
		r := protocol.ReadSync{V: 1, Person: me.info.Person, Roster: me.info.Roster, Refs: refs}
		required := protocol.CapReadSync
		if len(marks) > 0 {
			r.V = 2
			r.Refs = nil
			r.Marks = marks
			required = protocol.CapReadSyncV2
		}
		if e = readSyncAuthority(a.store.db, r, a.Address, a.Self().Fingerprint(), dev.Address, dev.Fingerprint()); e != nil {
			continue
		}
		raw, _ := json.Marshal(r)
		recipient, e := dev.Recipient()
		if e != nil {
			return 0, false, e
		}
		in := envelope.Inner{V: envelope.Version2, ID: protocol.NewID(), From: a.Address, To: dev.Address, TS: time.Now().Unix(), Kind: envelope.KindMessage, Sub: envelope.SubReadSync, Replica: true, Body: string(raw)}
		env, e := envelope.Seal(in, a.id.Sign, recipient)
		if e != nil {
			return 0, false, e
		}
		copies = append(copies, outCopy{env: env, in: in, state: stateQueued, live: fresh != nil, required: required, recipientFP: dev.Fingerprint()})
		if len(copies) == historyPage {
			break
		}
	}
	if len(copies) == 0 {
		return 0, false, nil
	}
	tx, err := a.store.db.Begin()
	if err != nil {
		return 0, false, err
	}
	defer tx.Rollback()
	for _, c := range copies {
		r, e := protocol.ParseReadSync([]byte(c.in.Body))
		if e != nil {
			return 0, false, e
		}
		if e = readSyncAuthority(tx, r, a.Address, a.Self().Fingerprint(), c.in.To, c.recipientFP); e != nil {
			return 0, false, e
		}
	}
	if err = insertCopies(tx, copies); err != nil {
		return 0, false, err
	}
	for _, c := range copies {
		r, _ := protocol.ParseReadSync([]byte(c.in.Body))
		if len(r.Refs) == protocol.MaxReadRefs || len(r.Marks) > 0 {
			more = true
		}
		for _, ref := range r.Refs {
			if _, err = tx.Exec(`INSERT OR REPLACE INTO read_mark_copies(owner,recipient_fp,conv,fingerprint,lid,carrier) VALUES(?,?,?,?,?,?)`, r.Person, c.recipientFP, ref.Conv, ref.Fingerprint, ref.LID, c.env.ID); err != nil {
				return 0, false, err
			}
		}
		for _, m := range r.Marks {
			if _, err = tx.Exec(`INSERT INTO attention_mark_copies(owner,recipient_fp,conv,fingerprint,lid,revision,writer,carrier) VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(owner,recipient_fp,conv,fingerprint,lid) DO UPDATE SET revision=excluded.revision,writer=excluded.writer,carrier=excluded.carrier`, r.Person, c.recipientFP, m.Conv, m.Fingerprint, m.LID, m.Rev, m.Writer, c.env.ID); err != nil {
				return 0, false, err
			}
		}

	}
	err = a.store.done(tx.Commit())
	return len(copies), more || len(copies) == historyPage, err
}

func (a *Agent) admitReadSync(ctx context.Context, env envelope.Envelope, in envelope.Inner, sender identity.Public, held bool, hold func(string, string) error) error {
	r, err := protocol.ParseReadSync([]byte(in.Body))
	if err != nil {
		return hold(reasonInvalid, err.Error())
	}
	me, ok, err := a.store.selfPerson(a.Address)
	if err != nil {
		return err
	}
	if !ok || r.Person != me.info.Person {
		return hold(reasonInvalid, "read sync belongs to another person")
	}
	// The connected stream's member list already names this person's newest
	// roster; asking the relay again for each carrier held up every message
	// behind it. Anything the pinned roster does not prove still asks.
	if !a.listedPerson(r.Person) || readSyncAuthority(a.store.db, r, env.From, sender.Fingerprint(), a.Address, a.Self().Fingerprint()) != nil {
		if err = a.refreshRecipientPerson(ctx, env.From, map[string]error{}); err != nil {
			return err
		}
	}
	tx, err := a.store.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if err = readSyncAuthority(tx, r, env.From, sender.Fingerprint(), a.Address, a.Self().Fingerprint()); err != nil {
		tx.Rollback()
		return hold(reasonInvalid, err.Error())
	}
	if err = saveDeliveryMarks(tx, r, env.From, sender.Fingerprint()); err != nil {
		tx.Rollback()
		if errors.Is(err, errDeliveryWriter) {
			return hold(reasonInvalid, err.Error())
		}
		return err
	}
	var received []int64
	for _, ref := range r.Refs {
		res, err := tx.Exec(`INSERT OR IGNORE INTO read_marks(owner,conv,fingerprint,lid) VALUES(?,?,?,?)`, r.Person, ref.Conv, ref.Fingerprint, ref.LID)
		if err != nil {
			return err
		}
		if n, err := res.RowsAffected(); err != nil {
			return err
		} else if n == 1 {
			row, err := res.LastInsertId()
			if err != nil {
				return err
			}
			received = append(received, row)
		}
	}
	if err = saveAttentionMarks(tx, r.Person, r.Marks); err != nil {
		tx.Rollback()
		if errors.Is(err, errAttentionConflict) {
			return hold(reasonConflict, err.Error())
		}
		return err
	}

	if held {
		if _, err = tx.Exec(`DELETE FROM quarantine WHERE id=?`, env.ID); err != nil {
			return err
		}
	}
	if err = receiptCarrier(tx, env.ID); err != nil {
		return err
	}
	a.freshReads.wasReceived(received)
	if err = a.store.done(tx.Commit()); err != nil {
		a.freshReads.notReceived(received)
		return err
	}
	a.convWork.due(convHistory)
	a.kickNow()
	return nil
}

func (a *Agent) mayDeliverReadSync(env envelope.Envelope) (bool, bool, error) {
	var sub, body, fp, state string
	err := a.store.db.QueryRow(`SELECT coalesce(sub,''),body,coalesce(recipient_fp,''),state FROM outbox WHERE id=?`, env.ID).Scan(&sub, &body, &fp, &state)
	if errors.Is(err, sql.ErrNoRows) || err == nil && sub != envelope.SubReadSync {
		return false, false, nil
	}
	if err != nil {
		return true, false, err
	}
	if state != stateQueued {
		return true, false, nil
	}
	r, err := protocol.ParseReadSync([]byte(body))
	if err == nil {
		// As at admission: a roster the connected stream's member list names is
		// this person's newest. Anything it does not prove still asks the relay.
		authority := func() error {
			return readSyncAuthority(a.store.db, r, env.From, a.Self().Fingerprint(), env.To, fp)
		}
		if !a.listedPerson(r.Person) || authority() != nil {
			if err = a.refreshRecipientPerson(context.Background(), env.To, map[string]error{}); err != nil {
				return true, false, err
			}
		}
		err = authority()
	}
	key, pending, found, e := a.store.peer(env.To)
	if e != nil {
		return true, false, e
	}
	if err != nil || !found || pending != nil || key.Fingerprint() != fp {
		return true, false, a.store.setOutboxState(env.ID, stateNotDelivered, "read sync owner or device authority changed", "")
	}
	required := protocol.CapReadSync
	if r.V == 3 {
		required = protocol.CapReadSyncV3
	} else if len(r.Marks) > 0 {
		required = protocol.CapReadSyncV2
	}
	if err = a.requireParticipationCaps(context.Background(), key, required); err != nil {
		if errors.Is(err, errAgentIdentityUnsupported) {
			return true, false, a.store.setOutboxState(env.ID, stateConvWaiting, WaitPeerUpdate+err.Error(), "")
		}
		return true, false, err
	}
	return true, true, nil
}

// markVisibleSentRead records an explicit read of locally signed device messages.
// The same original may be incoming on another current own-human device.
func (a *Agent) markVisibleSentRead(ids []string, span *readSpans) error {
	tx, err := a.store.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if err = span.begin(tx); err != nil {
		return err
	}
	me, ok, err := scanPersonIn(tx, "state = ?", personSelf)
	if err != nil {
		return err
	}
	fp := a.Self().Fingerprint()
	if !ok || !me.has(a.Address, fp) || !me.roster.Human(fp) {
		return nil
	}
	for _, id := range ids {
		var raw, recipient string
		err = tx.QueryRow(`SELECT envelope,recipient FROM outbox o WHERE id=? AND conv IS NULL AND ref_id IS NULL AND coalesce(sub,'')='' AND NOT EXISTS(SELECT 1 FROM inbox i WHERE i.id=o.id) AND NOT (`+privateReceiverSetupOutbox+`) AND NOT EXISTS(SELECT 1 FROM device_history_rows h WHERE h.storage='out' AND h.id=o.id AND (h.author_fp!=? OR h.direction!='out' OR h.recipient!=o.recipient OR h.recipient_fp!=coalesce(o.recipient_fp,'')))`, id, fp).Scan(&raw, &recipient)
		if errors.Is(err, sql.ErrNoRows) {
			continue
		}
		if err != nil {
			return err
		}
		var env envelope.Envelope
		if json.Unmarshal([]byte(raw), &env) != nil || env.ID != id || env.From != a.Address || env.To != recipient || env.V == envelope.Version3 || env.VerifySig(a.Self().SignKey) != nil {
			continue
		}
		if _, err = tx.Exec(`INSERT OR IGNORE INTO read_marks(owner,conv,fingerprint,lid) VALUES(?,'',?,?)`, me.info.Person, fp, id); err != nil {
			return err
		}
	}
	if err = span.end(tx); err != nil {
		return err
	}
	return a.store.done(tx.Commit())
}

// Only explicit attention gets a latest register. Legacy read triggers and
// timestamps remain append-only and cannot erase a deliberate unread mark.
const attentionMarkSchema = `
CREATE TABLE attention_marks(owner TEXT NOT NULL,conv TEXT NOT NULL,fingerprint TEXT NOT NULL,lid TEXT NOT NULL,state TEXT NOT NULL CHECK(state IN ('read','unread')),revision INTEGER NOT NULL,writer TEXT NOT NULL,PRIMARY KEY(owner,conv,fingerprint,lid));
CREATE TABLE attention_mark_copies(owner TEXT NOT NULL,recipient_fp TEXT NOT NULL,conv TEXT NOT NULL,fingerprint TEXT NOT NULL,lid TEXT NOT NULL,revision INTEGER NOT NULL,writer TEXT NOT NULL,carrier TEXT NOT NULL,PRIMARY KEY(owner,recipient_fp,conv,fingerprint,lid));
`

var errAttentionConflict = errors.New("read sync: conflicting exact attention generation")
var errAttentionScopeChanged = errors.New("attention: this chat changed; try again")

func loadAttentionMarks(q dbq, owner string, refs []protocol.ReadRef) (map[protocol.ReadRef]protocol.AttentionMark, error) {
	out := map[protocol.ReadRef]protocol.AttentionMark{}
	if owner == "" {
		return out, nil
	}
	for start := 0; start < len(refs); start += 128 {
		// Keep the bounded reference batch outermost: an ordinary JOIN lets
		// SQLite rescan the input for every mark owned by this person. Keep
		// each object in JSONB for all three key lookups (both SQLite builds).
		raw, _ := json.Marshal(refs[start:min(start+128, len(refs))])
		rows, err := q.Query(`SELECT m.conv,m.fingerprint,m.lid,m.state,m.revision,m.writer FROM jsonb_each(?) w CROSS JOIN attention_marks m ON m.owner=? AND m.conv=json_extract(w.value,'$.conv') AND m.fingerprint=json_extract(w.value,'$.fingerprint') AND m.lid=json_extract(w.value,'$.lid')`, string(raw), owner)
		if err != nil {
			return nil, err
		}
		for rows.Next() {
			var m protocol.AttentionMark
			if err = rows.Scan(&m.Conv, &m.Fingerprint, &m.LID, &m.State, &m.Rev, &m.Writer); err != nil {
				rows.Close()
				return nil, err
			}
			out[m.ReadRef] = m
		}
		err = rows.Err()
		rows.Close()
		if err != nil {
			return nil, err
		}
	}
	return out, nil
}

func saveAttentionMark(tx *sql.Tx, owner string, m protocol.AttentionMark) error {
	return saveAttentionMarks(tx, owner, []protocol.AttentionMark{m})
}

func saveAttentionMarks(tx *sql.Tx, owner string, marks []protocol.AttentionMark) error {
	refs := make([]protocol.ReadRef, 0, len(marks))
	for _, m := range marks {
		refs = append(refs, m.ReadRef)
	}
	current, err := loadAttentionMarks(tx, owner, refs)
	if err != nil {
		return err
	}
	for _, m := range marks {
		old := current[m.ReadRef]
		if old.Rev > 0 {
			if m.Rev < old.Rev || m.Rev == old.Rev && m.Writer < old.Writer {
				continue
			}
			if m.AttentionGeneration == old.AttentionGeneration {
				if old.State != m.State {
					return errAttentionConflict
				}
				continue
			}
		}
		if _, err = tx.Exec(`INSERT INTO attention_marks(owner,conv,fingerprint,lid,state,revision,writer) VALUES(?,?,?,?,?,?,?) ON CONFLICT(owner,conv,fingerprint,lid) DO UPDATE SET state=excluded.state,revision=excluded.revision,writer=excluded.writer`, owner, m.Conv, m.Fingerprint, m.LID, m.State, m.Rev, m.Writer); err != nil {
			return err
		}
		current[m.ReadRef] = m
	}
	return nil
}

func attentionUnread(mark protocol.AttentionMark, legacy bool) bool {
	if mark.Rev > 0 {
		return mark.State == "unread"
	}
	return legacy
}
func attentionGeneration(mark protocol.AttentionMark) *protocol.AttentionGeneration {
	if mark.State != "unread" {
		return nil
	}
	g := mark.AttentionGeneration
	return &g
}
func convAttentionRef(conv string, m ConvMessage) protocol.ReadRef {
	key := m.Key
	if key == "" {
		key = m.Claimed
	}
	return protocol.ReadRef{Conv: conv, Fingerprint: key, LID: m.LID}
}
func normalAttentionMessage(kind string) bool {
	return kind == envelope.KindMessage || kind == envelope.KindQuestion || kind == envelope.KindTask || kind == envelope.KindAnswer || kind == envelope.KindResult
}
func convAttentionEligible(m ConvMessage) bool {
	return !m.Deleted && m.Sub == "" && m.TopicEvent == nil && normalAttentionMessage(m.Kind)
}
func directAttentionEligible(m ConversationMessage) bool {
	return !m.Deleted && m.attentionSub == "" && normalAttentionMessage(m.Kind) && !(m.Kind == envelope.KindMessage && m.Status == envelope.StatusReviewNotice && m.ReplyTo == "" && len(m.Attachments) == 0)
}
func attentionOwner(q dbq) (string, error) {
	var owner string
	err := q.QueryRow(`SELECT person FROM persons WHERE state=?`, personSelf).Scan(&owner)
	if errors.Is(err, sql.ErrNoRows) {
		return "", nil
	}
	return owner, err
}
func (a *Agent) projectConvAttention(conv string, msgs []ConvMessage) error {
	owner, err := attentionOwner(a.store.db)
	if err != nil {
		return err
	}
	refs := make([]protocol.ReadRef, 0, len(msgs))
	for _, m := range msgs {
		if convAttentionEligible(m) {
			refs = append(refs, convAttentionRef(conv, m))
		}
	}
	marks, err := loadAttentionMarks(a.store.db, owner, refs)
	if err != nil {
		return err
	}
	for i := range msgs {
		m := &msgs[i]
		m.Attention = nil
		if !convAttentionEligible(*m) {
			m.Unread = false
			continue
		}
		mark := marks[convAttentionRef(conv, *m)]
		m.Unread = attentionUnread(mark, (m.Dir == "in" || ownAgentTagsOwner(*m, owner)) && m.Unread)
		m.Attention = attentionGeneration(mark)
	}
	return nil
}

// ownAgentTagsOwner: an agent's needs_human result posted as its reply
// (finishAgentNeedsHuman, status needs_human) by this person's own agent on
// another of their devices, tagging this person, is an arrival for them like
// any agent reply tagging them, though convMessages lists own devices' rows
// as sent. Every other own-device row stays read: such rows were always
// listed as sent, so no device ever read them and no read mark exists for
// them. Counting an ordinary own-agent answer would resurrect all of that
// already-seen history as unread on every device at once (v0.11.1).
func ownAgentTagsOwner(m ConvMessage, owner string) bool {
	return owner != "" && m.Via != "" && m.PID != "" && envelope.AgentOrigin(m.Origin) && m.status == envelope.StatusNeedsHuman &&
		(m.Kind == envelope.KindAnswer || m.Kind == envelope.KindResult) && strings.Contains(m.Body, "](agentnet:person/"+owner+")")
}
func (a *Agent) projectDirectAttention(msgs []ConversationMessage) error {
	owner, err := attentionOwner(a.store.db)
	if err != nil {
		return err
	}
	refs := make([]protocol.ReadRef, 0, len(msgs))
	for _, m := range msgs {
		if directAttentionEligible(m) {
			refs = append(refs, protocol.ReadRef{Fingerprint: m.FromKey, LID: m.ID})
		}
	}
	marks, err := loadAttentionMarks(a.store.db, owner, refs)
	if err != nil {
		return err
	}
	for i := range msgs {
		m := &msgs[i]
		m.Attention = nil
		if !directAttentionEligible(*m) {
			m.Unread = false
			continue
		}
		mark := marks[protocol.ReadRef{Fingerprint: m.FromKey, LID: m.ID}]
		m.Unread = attentionUnread(mark, m.Dir == "in" && m.Read != nil && !*m.Read)
		m.Attention = attentionGeneration(mark)
		if m.Read != nil {
			read := !m.Unread
			m.Read = &read
		}
	}
	return nil
}

// attentionScope resolves only the same complete admitted snapshot used by
// normal views. It never fetches unknown history or trusts caller author keys.
func (a *Agent) attentionScope(anchor string) (map[string]protocol.ReadRef, error) {
	var conv string
	err := a.store.db.QueryRow(`SELECT coalesce(conv,'') FROM inbox WHERE id=? UNION ALL SELECT coalesce(conv,'') FROM outbox WHERE id=? LIMIT 1`, anchor, anchor).Scan(&conv)
	if errors.Is(err, sql.ErrNoRows) {
		anchor, err = a.directTopicAnchor(anchor)
	}
	if err != nil {
		return nil, err
	}
	out := map[string]protocol.ReadRef{}
	if conv != "" {
		msgs, e := a.conversationMessages(conv, "")
		if e != nil {
			return nil, e
		}
		assigned := ChatTopicAssignments(msgs)
		topic := ""
		found := false
		for _, m := range msgs {
			if m.ID == anchor && convAttentionEligible(m) {
				topic = assigned[m.LID]
				found = true
				break
			}
			for _, c := range m.Copies {
				if c.ID == anchor && convAttentionEligible(m) {
					topic = assigned[m.LID]
					found = true
					break
				}
			}
		}
		if !found {
			return nil, ErrNoMessage
		}
		for _, m := range msgs {
			if !convAttentionEligible(m) || assigned[m.LID] != topic {
				continue
			}
			ref := convAttentionRef(conv, m)
			out[m.ID] = ref
			for _, c := range m.Copies {
				out[c.ID] = ref
			}
		}
	} else {
		resolved, e := a.directTopicAnchor(anchor)
		if e != nil {
			return nil, e
		}
		anchor = resolved
		view, e := a.conversation(anchor, 0, 0, false, true, nil)
		if e != nil {
			return nil, e
		}
		for _, m := range view.Messages {
			if directAttentionEligible(m) {
				out[m.ID] = protocol.ReadRef{Fingerprint: m.FromKey, LID: m.ID}
			}
		}
	}
	if _, ok := out[anchor]; !ok {
		return nil, ErrNoMessage
	}
	return out, nil
}

// Existing canonical views read through the store's single connection. Validate
// that snapshot after acquiring the write transaction, so an erasure, topic
// move or new control cannot slip between scope validation and the action.
// Only a write to these chats can do that: catch-up in another chat must not
// refuse the action (MEL-748). view_dirty covers every connection.
func (a *Agent) attentionActionScope(resolve func() (map[string]protocol.ReadRef, error)) (*sql.Tx, map[string]protocol.ReadRef, error) {
	for attempt := 0; attempt < 3; attempt++ {
		var mark int64
		if err := a.store.db.QueryRow(`SELECT coalesce(max(seq),0) FROM view_dirty`).Scan(&mark); err != nil {
			return nil, nil, err
		}
		scope, err := resolve()
		if err != nil {
			return nil, nil, err
		}
		tx, err := a.store.db.Begin()
		if err != nil {
			return nil, nil, err
		}
		moved, err := attentionScopeMoved(tx, mark, scope)
		if err != nil {
			tx.Rollback()
			return nil, nil, err
		}
		if !moved {
			return tx, scope, nil
		}
		tx.Rollback()
	}
	return nil, nil, errAttentionScopeChanged
}

// attentionScopeMoved says whether anything since mark can change what scope
// holds. A device thread's rows are marked by peer and its refs do not name one,
// so any peer's write counts for them. A scope is built from message rows that
// have no sub, never carriers (those mark only h), from the erased and topic
// tables and from own devices: all marked. Files and requests read on the way
// change no ref.
func attentionScopeMoved(q dbq, mark int64, scope map[string]protocol.ReadRef) (bool, error) {
	convs := map[string]bool{}
	for _, ref := range scope {
		convs[ref.Conv] = true
	}
	rows, err := q.Query(`SELECT key FROM view_dirty WHERE seq>?`, mark)
	if err != nil {
		return false, err
	}
	defer rows.Close()
	moved := false
	for rows.Next() {
		var key string
		if err := rows.Scan(&key); err != nil {
			return false, err
		}
		switch {
		case key == "h", strings.HasPrefix(key, "v"): // "v": ViewCoverSchema's, of tables no scope reads
		case strings.HasPrefix(key, "c:"):
			moved = moved || convs[key[2:]]
		case strings.HasPrefix(key, "p:"):
			moved = moved || convs[""]
		default:
			moved = true
		}
	}
	return moved, rows.Err()
}

// MarkUnread applies exactly this admitted topic snapshot, atomically. Its
// caller expands “from here”; later arrivals are never silently included.
func (a *Agent) MarkUnread(anchor string, ids []string) error {
	tx, scope, err := a.attentionActionScope(func() (map[string]protocol.ReadRef, error) { return a.attentionScope(anchor) })
	if err != nil {
		return err
	}
	defer tx.Rollback()
	refs := []protocol.ReadRef{}
	seen := map[protocol.ReadRef]bool{}
	hasAnchor := false
	for _, id := range ids {
		if id == anchor {
			hasAnchor = true
		}
		ref, ok := scope[id]
		if !ok || !protocol.ValidFingerprint(ref.Fingerprint) {
			return errors.New("unread: message is unavailable or outside this topic")
		}
		if !seen[ref] {
			refs = append(refs, ref)
			seen[ref] = true
		}
	}
	if !hasAnchor {
		return errors.New("unread: include the selected message")
	}
	owner, err := attentionOwner(tx)
	if err != nil {
		return err
	}
	allowed, err := a.nativeOwnerHumanIn(tx, a.Address, a.Self().Fingerprint())
	if err != nil {
		return err
	}
	if owner == "" || !allowed {
		return errors.New("unread: current own-human identity required")
	}
	marks, err := loadAttentionMarks(tx, owner, refs)
	if err != nil {
		return err
	}
	stmt, err := tx.Prepare(`INSERT INTO attention_marks(owner,conv,fingerprint,lid,state,revision,writer) VALUES(?,?,?,?,'unread',?,?) ON CONFLICT(owner,conv,fingerprint,lid) DO UPDATE SET state='unread',revision=excluded.revision,writer=excluded.writer`)
	if err != nil {
		return err
	}
	defer stmt.Close()
	for _, ref := range refs {
		old := marks[ref]
		if old.Rev == protocol.MaxAttentionRevision {
			return errors.New("unread: revision limit reached")
		}
		if _, err = stmt.Exec(owner, ref.Conv, ref.Fingerprint, ref.LID, old.Rev+1, a.Self().Fingerprint()); err != nil {
			return err
		}
	}
	if err = a.store.done(tx.Commit()); err == nil {
		a.wakeFreshReads()
		a.topicTitlesChanged()
	}
	return err
}

// MarkReadWithAttention keeps ordinary read behavior. Only a complete matching
// observed generation can clear deliberate unread; omitted/stale tokens cannot.
func (a *Agent) MarkReadWithAttention(ids []string, attention map[string]protocol.AttentionGeneration) error {
	return a.markReadWithAttention(ids, attention, nil)
}

// ReadSpan is a chat's view mark (ChatViewMark) across this device's read
// write: Before as its first write began, After as its last ended. OK says
// nothing else moved it in between, so a view of the chat kept at Before is
// the read state alone away from After (TDLib likewise changes only the
// dialog's read fields for a read, never its history: read_history_inbox,
// MessagesManager.cpp:9618 at 03220f6, sets last_read_inbox_message_id and
// the unread counts in set_dialog_last_read_inbox_message_id, :9981).
type ReadSpan struct {
	Before, After int64
	OK            bool
}

// MarkReadWatching is MarkReadWithAttention, also saying how conv's view
// mark moved across the write.
func (a *Agent) MarkReadWatching(ids []string, attention map[string]protocol.AttentionGeneration, conv string) (ReadSpan, error) {
	keys, _, err := a.ChatViewMark(conv)
	if err != nil {
		return ReadSpan{}, err
	}
	span := &readSpans{keys: keys, ok: true}
	if err = a.markReadWithAttention(ids, attention, span); err != nil {
		return ReadSpan{}, err
	}
	return ReadSpan{span.before, span.after, span.ok && span.writes > 0}, nil
}

// readSpans records a chat's view mark at each read write's start and end,
// inside its transaction; ok stays true while each write starts where the
// one before it ended. A nil readSpans records nothing.
type readSpans struct {
	keys                  []string
	before, after, opened int64
	writes                int
	ok                    bool
}

func (r *readSpans) begin(tx dbq) (err error) {
	if r == nil {
		return nil
	}
	r.opened, err = chatMarkIn(tx, r.keys)
	if r.writes == 0 {
		r.before = r.opened
	} else if r.opened != r.after {
		r.ok = false
	}
	return err
}

func (r *readSpans) end(tx dbq) (err error) {
	if r == nil {
		return nil
	}
	r.after, err = chatMarkIn(tx, r.keys)
	r.writes++
	return err
}

// RereadRead applies the read state now stored to the messages of msgs that a
// read of ids could change, as MessagingConversationMessages projected them:
// each received row's read_at, then the attention marks by the projection's
// own overlay (projectConvAttention). A read writes the read_at of ids, read
// marks every copy of their logical message takes (apply_read_mark, one
// conv, key and lid) and their attention marks (markReadWithAttention), so
// the messages sharing a marked message's lid are all it can change; the
// rest of msgs is not read again. ids empty reads every message again.
func (a *Agent) RereadRead(msgs []ConvMessage, ids []string) error {
	marked := map[string]bool{}
	for _, id := range ids {
		marked[id] = true
	}
	lids := map[string]bool{}
	for _, m := range msgs {
		if marked[m.ID] {
			lids[m.LID] = true
		}
	}
	byConv := map[string][]int{}
	for i, m := range msgs {
		if m.conv != "" && (len(ids) == 0 || lids[m.LID] || marked[m.ID]) { // continuity notices carry no read state
			byConv[m.conv] = append(byConv[m.conv], i)
		}
	}
	for conv, at := range byConv {
		unread := map[string]bool{}
		want := make([]string, len(at))
		for j, i := range at {
			want[j] = msgs[i].ID
		}
		selected, err := json.Marshal(want)
		if err != nil {
			return err
		}
		rows, err := a.store.db.Query(`SELECT id FROM inbox WHERE conv=? AND read_at IS NULL AND id IN (SELECT value FROM json_each(?))`, conv, string(selected))
		if err != nil {
			return err
		}
		for rows.Next() {
			var id string
			if err := rows.Scan(&id); err != nil {
				rows.Close()
				return err
			}
			unread[id] = true
		}
		if err := rows.Close(); err != nil {
			return err
		}
		part := make([]ConvMessage, len(at))
		for j, i := range at {
			part[j] = msgs[i]
			received := part[j].Dir == "in" || part[j].Via != "" // an inbox row (convMessages); a sent one is never unread
			part[j].Unread = received && unread[part[j].ID]
		}
		if err := a.projectConvAttention(conv, part); err != nil {
			return err
		}
		for j, i := range at {
			msgs[i].Unread, msgs[i].Attention = part[j].Unread, part[j].Attention
		}
	}
	return nil
}

func (a *Agent) markReadWithAttention(ids []string, attention map[string]protocol.AttentionGeneration, span *readSpans) error {
	if len(attention) > 0 {
		selected := map[string]bool{}
		for _, id := range ids {
			selected[id] = true
		}
		for id, g := range attention {
			if !selected[id] || !g.Valid() {
				return errors.New("read: invalid attention generation or message")
			}
		}
		tx, resolved, err := a.attentionActionScope(func() (map[string]protocol.ReadRef, error) {
			resolved := map[string]protocol.ReadRef{}
			// Resolve each involved scope once; multiple IDs in that scope reuse it.
			for id := range attention {
				if _, ok := resolved[id]; ok {
					continue
				}
				scope, err := a.attentionScope(id)
				if err != nil {
					return nil, err
				}
				for k, v := range scope {
					resolved[k] = v
				}
			}
			return resolved, nil
		})
		if err != nil {
			return a.markReadAfterAttention(ids, err, span)
		}
		defer tx.Rollback()
		if err = span.begin(tx); err != nil {
			return err
		}
		owner, err := attentionOwner(tx)
		if err != nil {
			return err
		}
		allowed, err := a.nativeOwnerHumanIn(tx, a.Address, a.Self().Fingerprint())
		if err != nil {
			return err
		}
		changed := false
		if allowed && owner != "" {
			refs := make([]protocol.ReadRef, 0, len(attention))
			for id := range attention {
				refs = append(refs, resolved[id])
			}
			marks, e := loadAttentionMarks(tx, owner, refs)
			if e != nil {
				return e
			}
			for id, g := range attention {
				ref, ok := resolved[id]
				if !ok {
					return ErrNoMessage
				}
				old := marks[ref]
				if old.State != "unread" || old.AttentionGeneration != g {
					continue
				}
				if g.Rev == protocol.MaxAttentionRevision {
					return errors.New("read: revision limit reached")
				}
				result, e := tx.Exec(`UPDATE attention_marks SET state='read',revision=revision+1,writer=? WHERE owner=? AND conv=? AND fingerprint=? AND lid=? AND state='unread' AND revision=? AND writer=?`, a.Self().Fingerprint(), owner, ref.Conv, ref.Fingerprint, ref.LID, g.Rev, g.Writer)
				if e != nil {
					return e
				}
				n, e := result.RowsAffected()
				if e != nil {
					return e
				}
				changed = changed || n > 0
			}
		}
		if err = span.end(tx); err != nil {
			return err
		}
		if err = tx.Commit(); err != nil {
			return err
		}
		if changed {
			a.store.changed()
			a.topicTitlesChanged()
		}

	}
	return a.markReadAfterAttention(ids, nil, span)
}

// Snapshot contention defers only the generation CAS. Legacy read state still
// advances; every other attention failure keeps its old refusal.
func (a *Agent) markReadAfterAttention(ids []string, attentionErr error, span *readSpans) error {
	if attentionErr != nil && !errors.Is(attentionErr, errAttentionScopeChanged) {
		return attentionErr
	}
	if err := a.store.markReadSpan(ids, span); err != nil {
		return err
	}
	if err := a.markVisibleSentRead(ids, span); err != nil {
		return err
	}
	// The daemon copies the marks to this person's other devices (historyTurn
	// syncReadMarks), these ahead of everything else (postFreshReads). Served
	// in this process, its wake is its own: the store already told the page
	// which chat moved, and a foreign wake would make that change unscoped
	// and drop every kept chat (ui chatMessages).
	a.wakeFreshReads()
	a.notifyOwnWork()
	return nil
}
