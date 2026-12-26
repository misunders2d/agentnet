package client

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"time"

	"github.com/misunders2d/agentnet/internal/envelope"
	"github.com/misunders2d/agentnet/internal/identity"
	"github.com/misunders2d/agentnet/internal/lockfile"
	"github.com/misunders2d/agentnet/internal/protocol"
)

// A reader registers only after advertising rd3. One dirty row per logical
// message absorbs all of its copies' transitions, including a receipt page.
// The cursor and its first batch commit together, so no tail can fall between.
const deliverySource = `coalesce(sub,'')='' AND ref_id IS NULL`

var deliveryQueueSchema = `
CREATE INDEX delivery_recent ON outbox(created_at,id,conv,lid) WHERE ` + deliverySource + `;
CREATE TABLE delivery_out(
 reader TEXT NOT NULL, conv TEXT NOT NULL, lid TEXT NOT NULL,
 dirty INTEGER NOT NULL DEFAULT 1, state TEXT NOT NULL DEFAULT '', carrier TEXT NOT NULL DEFAULT '',
 PRIMARY KEY(reader,conv,lid));
CREATE INDEX delivery_dirty ON delivery_out(reader,conv,lid) WHERE dirty=1;
CREATE INDEX delivery_carrier ON delivery_out(carrier);
CREATE TRIGGER delivery_expired AFTER UPDATE OF state ON outbox
 WHEN NEW.required_cap='rd3' AND NEW.state='expired' AND OLD.state!='expired' BEGIN
 UPDATE delivery_out SET dirty=1,state='',carrier='' WHERE carrier=NEW.id;
END;
` + deliverySuspended("INSERT", "in", "") + deliverySuspended("UPDATE", "set", " AND OLD.v IS NOT NEW.v")

// Nobody waits for a suspended device (deliveryFor): when the list of them
// changes, every unfinished mark is worked out again.
func deliverySuspended(event, name, changed string) string {
	return "CREATE TRIGGER delivery_suspended_" + name + " AFTER " + event + ` ON config
 WHEN NEW.k='suspended_devices'` + changed + ` BEGIN
 UPDATE delivery_out SET dirty=1 WHERE dirty=0 AND state!='delivered';
END;
`
}

func deliveryTrigger(event, name string) string {
	return "CREATE TRIGGER delivery_" + name + " AFTER " + event + ` ON outbox
 WHEN NEW.state IN ('custody','delivered') AND coalesce(NEW.sub,'')='' AND NEW.ref_id IS NULL BEGIN
 INSERT INTO delivery_out(reader,conv,lid)
 SELECT d.fingerprint,coalesce(NEW.conv,''),coalesce(nullif(NEW.lid,''),NEW.id)
 FROM person_devices d JOIN persons p ON p.person=d.person AND p.state='self'
 JOIN config c ON c.k='delivery-reader/'||d.fingerprint
 WHERE d.fingerprint<>'' ON CONFLICT(reader,conv,lid) DO UPDATE SET dirty=1
 WHERE delivery_out.state!='delivered' AND delivery_out.dirty=0;
END;`
}

type deliveryCursor struct {
	Before int64
	ID     string
	Left   int
}

type deliveryWork struct {
	conv, lid, state string
}

// One bounded page, live receipts first. Only the first physical copy is a
// backfill candidate, regardless of fanout. No envelope or body in the scan.
func deliveryPage(tx *sql.Tx, fp string) ([]deliveryWork, bool, error) {
	const limit = protocol.MaxReadRefs
	rows, err := tx.Query(`SELECT conv,lid,state FROM delivery_out WHERE reader=? AND dirty=1 LIMIT ?`, fp, limit)
	if err != nil {
		return nil, false, err
	}
	var work []deliveryWork
	for rows.Next() {
		var w deliveryWork
		if err = rows.Scan(&w.conv, &w.lid, &w.state); err != nil {
			rows.Close()
			return nil, false, err
		}
		work = append(work, w)
	}
	if err = errors.Join(rows.Err(), rows.Close()); err != nil || len(work) > 0 {
		return work, len(work) > 0, err
	}
	key := "delivery-reader/" + fp
	var raw string
	var c deliveryCursor
	err = tx.QueryRow("SELECT v FROM config WHERE k=?", key).Scan(&raw)
	switch {
	case errors.Is(err, sql.ErrNoRows):
		c = deliveryCursor{time.Now().Unix() + 1, "", 2000}
	case err != nil:
		return nil, false, err
	default:
		if err = json.Unmarshal([]byte(raw), &c); err != nil || c.Left == 0 {
			return nil, false, err
		}
	}
	n := min(limit, c.Left)
	rows, err = tx.Query(`SELECT created_at,id,coalesce(conv,''),coalesce(nullif(lid,''),id)
 FROM outbox o WHERE `+deliverySource+` AND (created_at,id)<(?,?) AND created_at>=?
 AND (conv IS NULL OR o.rowid=(SELECT min(f.rowid) FROM outbox f WHERE f.conv=o.conv AND f.lid=o.lid))
 ORDER BY created_at DESC,id DESC LIMIT ?`, c.Before, c.ID, time.Now().Add(-30*24*time.Hour).Unix(), n)
	if err != nil {
		return nil, false, err
	}
	for rows.Next() {
		var w deliveryWork
		if err = rows.Scan(&c.Before, &c.ID, &w.conv, &w.lid); err != nil {
			rows.Close()
			return nil, false, err
		}
		work = append(work, w)
	}
	if err = errors.Join(rows.Err(), rows.Close()); err != nil {
		return nil, false, err
	}
	c.Left -= len(work)
	if len(work) < n {
		c.Left = 0
	}
	data, _ := json.Marshal(c)
	if _, err = tx.Exec("INSERT OR REPLACE INTO config(k,v) VALUES(?,?)", key, string(data)); err != nil {
		return nil, false, err
	}
	for i, w := range work {
		err = tx.QueryRow("SELECT state FROM delivery_out WHERE reader=? AND conv=? AND lid=?", fp, w.conv, w.lid).Scan(&work[i].state)
		if err != nil && !errors.Is(err, sql.ErrNoRows) {
			return nil, false, err
		}
	}
	return work, c.Left > 0, nil
}

func (a *Agent) deliveryMark(tx *sql.Tx, w deliveryWork, own, suspended map[string]bool, persons map[string]string) (protocol.DeliveryMark, error) {
	d := protocol.DeliveryMark{ReadRef: protocol.ReadRef{Conv: w.conv, Fingerprint: a.Self().Fingerprint(), LID: w.lid}}
	if w.state == protocol.StateDelivered || !protocol.ValidID(w.lid) {
		return d, nil
	}
	if w.conv == "" {
		err := tx.QueryRow(`SELECT state FROM outbox WHERE id=? AND conv IS NULL AND `+deliverySource, w.lid).Scan(&d.State)
		if err != nil {
			return d, err
		}
		if d.State == protocol.StateCustody || d.State == protocol.StateDelivered {
			src, err := a.deviceHistorySource(tx, "out", w.lid)
			if err != nil {
				return d, err
			}
			d.Hash = deviceHistoryHash(src)
		}
		return d, nil
	}
	rows, err := tx.Query(`SELECT id,recipient,state,coalesce(recipient_person,''),0 FROM outbox
 WHERE conv=?1 AND lid=?2 AND `+deliverySource+`
 UNION ALL SELECT id,recipient,'not_delivered',person,1 FROM skipped_copies WHERE conv=?1 AND lid=?2`, w.conv, w.lid)
	if err != nil {
		return d, err
	}
	var copies []ConvCopy
	for rows.Next() {
		var c ConvCopy
		if err = rows.Scan(&c.ID, &c.To, &c.State, &c.Person, &c.NotSent); err != nil {
			rows.Close()
			return d, err
		}
		c.Own, c.Suspended = own[c.To], !c.NotSent && suspended[c.To]
		if c.Person == "" {
			c.Person = persons[c.To]
		}
		copies = append(copies, c)
	}
	if err = errors.Join(rows.Err(), rows.Close()); err != nil {
		return d, err
	}
	items, err := a.historySourceRows(tx, "dir='out' AND conv=? AND lid=?", "id", 1, w.conv, w.lid)
	if err != nil || len(items) == 0 {
		return d, err
	}
	target := ""
	if items[0].in.Target != nil {
		target = items[0].in.Target.Address
	}
	d.State = deliveryFor(copies, target)
	if d.State == protocol.StateCustody || d.State == protocol.StateDelivered {
		h, err := a.historySourceItem(tx, items[0])
		if err != nil {
			return d, err
		}
		d.Hash = contentHash(h.inner(w.conv))
	}
	return d, nil
}

func (a *Agent) wakeDeliveryMarks() {
	a.convWork.due(convHistory)
	if a.pacedSync() {
		a.kickAfter(50 * time.Millisecond)
	} else {
		// A separate CLI process may have completed the handover.
		notifyDaemon(a.home)
	}
}

// This runs outside the clean-store upkeep cache: a capability push can
// become sufficient even when nothing changed on disk.
func (a *Agent) syncDeliveries(ctx context.Context) bool {
	me, ok, err := a.store.selfPerson(a.Address)
	if err != nil || !ok || !me.roster.Human(a.Self().Fingerprint()) {
		return false
	}
	more := false
	for _, dev := range me.roster.Devices {
		fp := dev.Fingerprint()
		if dev.Address == a.Address || !me.roster.Human(fp) {
			continue
		}
		var pending bool
		err = a.store.db.QueryRow(`SELECT coalesce((SELECT json_extract(v,'$.Left') FROM config WHERE k=?),1)>0
 OR EXISTS(SELECT 1 FROM delivery_out WHERE reader=? AND dirty=1)`, "delivery-reader/"+fp, fp).Scan(&pending)
		if err != nil || !pending {
			continue
		}
		if full, e := syncStateWindowFull(a.store.db, dev); e != nil || full {
			continue
		}
		r := protocol.ReadSync{V: 3, Person: me.info.Person, Roster: me.info.Roster, Refs: []protocol.ReadRef{}}
		if readSyncAuthority(a.store.db, r, a.Address, a.Self().Fingerprint(), dev.Address, fp) != nil {
			continue
		}
		if err = a.requireParticipationCaps(ctx, dev, protocol.CapReadSyncV3); err != nil {
			a.convWork.readerWait.Store(true)
			continue
		}
		next, e := a.sealDeliveries(dev, r)
		if e != nil {
			a.Logf("copying delivery marks: %v", e)
			a.convWork.due(convHistory)
			continue
		}
		more = more || next
	}
	return more
}

func (a *Agent) sealDeliveries(dev identity.Public, r protocol.ReadSync) (bool, error) {
	release, err := lockfile.Wait(a.spoolLockPath())
	if err != nil {
		return false, err
	}
	defer release()
	fp := dev.Fingerprint()
	own, suspended := a.ownDevices(), a.store.suspendedDevices()
	persons, err := a.store.devicePersons()
	if err != nil {
		return false, err
	}
	tx, err := a.store.db.Begin()
	if err != nil {
		return false, err
	}
	defer tx.Rollback()
	if err = readSyncAuthority(tx, r, a.Address, a.Self().Fingerprint(), dev.Address, fp); err != nil {
		return false, err
	}
	if full, e := syncStateWindowFull(tx, dev); e != nil || full {
		return false, e
	}
	work, more, err := deliveryPage(tx, fp)
	if err != nil {
		return false, err
	}
	for _, w := range work {
		d, e := a.deliveryMark(tx, w, own, suspended, persons)
		if e != nil && !errors.Is(e, sql.ErrNoRows) && !errors.Is(e, errDeviceHistoryBlocked) {
			return false, e
		}
		if e == nil && d.Hash != "" && d.State != w.state {
			r.Deliveries = append(r.Deliveries, d)
		}
		if _, err = tx.Exec("UPDATE delivery_out SET dirty=0 WHERE reader=? AND conv=? AND lid=? AND dirty=1", fp, w.conv, w.lid); err != nil {
			return false, err
		}
	}
	if len(r.Deliveries) > 0 {
		raw, _ := json.Marshal(r)
		recipient, e := dev.Recipient()
		if e != nil {
			return false, e
		}
		in := envelope.Inner{V: envelope.Version2, ID: protocol.NewID(), From: a.Address, To: dev.Address, TS: time.Now().Unix(), Kind: envelope.KindMessage, Sub: envelope.SubReadSync, Replica: true, Body: string(raw)}
		env, e := envelope.Seal(in, a.id.Sign, recipient)
		if e != nil {
			return false, e
		}
		if err = insertCopies(tx, []outCopy{{env: env, in: in, state: stateQueued, required: protocol.CapReadSyncV3, recipientFP: fp}}); err != nil {
			return false, err
		}
		for _, d := range r.Deliveries {
			if _, err = tx.Exec(`INSERT OR REPLACE INTO delivery_out(reader,conv,lid,dirty,state,carrier) VALUES(?,?,?,0,?,?)`, fp, d.Conv, d.LID, d.State, env.ID); err != nil {
				return false, err
			}
		}
	}
	return more, a.store.done(tx.Commit())
}
