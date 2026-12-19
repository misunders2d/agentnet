package hub

import (
	"context"
	"database/sql"
	"errors"
	"testing"
	"time"

	"github.com/misunders2d/agentnet/internal/protocol"
)

// holdStore takes the store's one connection, so receipts queue behind a
// leader waiting in Begin; the returned func releases it.
func holdStore(t *testing.T, h *Hub) func() {
	t.Helper()
	conn, err := h.store.db.Conn(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	return func() { conn.Close() }
}

type queuedDisposition struct {
	done chan dispositionResult
}

// enqueueDisposition starts one receipt and waits until it is queued, so
// receipts enter a batch in the order the test starts them.
func enqueueDisposition(t *testing.T, h *Hub, id, recipient, state, attachments string) queuedDisposition {
	t.Helper()
	q := &h.store.dispositions
	q.mu.Lock()
	before := len(q.waiting)
	q.mu.Unlock()
	out := queuedDisposition{done: make(chan dispositionResult, 1)}
	go func() {
		var r dispositionResult
		r.current, r.sender, r.changed, r.err = h.store.setDisposition(id, recipient, state, attachments)
		out.done <- r
	}()
	deadline := time.Now().Add(5 * time.Second)
	for {
		q.mu.Lock()
		n := len(q.waiting)
		q.mu.Unlock()
		if n > before {
			return out
		}
		if time.Now().After(deadline) {
			t.Fatalf("receipt %s never queued", id)
		}
		time.Sleep(time.Millisecond)
	}
}

func (q queuedDisposition) wait(t *testing.T) dispositionResult {
	t.Helper()
	select {
	case r := <-q.done:
		return r
	case <-time.After(10 * time.Second):
		t.Fatal("receipt never answered")
		return dispositionResult{}
	}
}

func messageStateOf(t *testing.T, h *Hub, id string) string {
	t.Helper()
	var state string
	if err := h.store.db.QueryRow(`SELECT state FROM messages WHERE id=?`, id).Scan(&state); err != nil {
		t.Fatal(err)
	}
	return state
}

func receiptRows(t *testing.T, h *Hub, sender string) (ids []string, seqs []int64) {
	t.Helper()
	rows, err := h.store.db.Query(`SELECT id, seq FROM receipts WHERE sender=? ORDER BY seq`, sender)
	if err != nil {
		t.Fatal(err)
	}
	defer rows.Close()
	for rows.Next() {
		var id string
		var seq int64
		if err := rows.Scan(&id, &seq); err != nil {
			t.Fatal(err)
		}
		ids, seqs = append(ids, id), append(seqs, seq)
	}
	if err := rows.Err(); err != nil {
		t.Fatal(err)
	}
	return
}

// TestDispositionBatchKeepsEachOutcome: receipts that queue together, more
// than one batch holds, commit with exactly the outcomes they would have
// alone and in arrival order: a repeated ack changes nothing, keep then
// release and release then keep both end released, receipt sequence numbers
// stay contiguous per sender, and every answer reports committed state.
func TestDispositionBatchKeepsEachOutcome(t *testing.T) {
	h, owner, phone, _ := keptWorld(t)
	keepFirst, keepFirstBlob := keptCopy(t, h, owner, phone, protocol.MessageLaneSync)
	releaseFirst, releaseFirstBlob := keptCopy(t, h, owner, phone, protocol.MessageLaneSync)
	kept, keptBlob := keptCopy(t, h, owner, phone, protocol.MessageLaneSync)
	var plain []string
	for range dispositionBatch + 3 {
		id, _ := keptCopy(t, h, owner, phone, protocol.MessageLaneLive)
		plain = append(plain, id)
	}

	release := holdStore(t, h)
	type ack struct{ id, state, attachments string }
	acks := []ack{
		{keepFirst, protocol.StateDelivered, protocol.AckKeep},
		{keepFirst, protocol.StateDelivered, protocol.AckRelease},
		{releaseFirst, protocol.StateDelivered, protocol.AckRelease},
		{releaseFirst, protocol.StateDelivered, protocol.AckKeep},
		{kept, protocol.StateQuarantined, ""},
		{kept, protocol.StateDelivered, protocol.AckKeep},
		{kept, protocol.StateQuarantined, ""}, // never downgrades delivered
	}
	for _, id := range plain {
		acks = append(acks, ack{id, protocol.StateDelivered, ""})
	}
	acks = append(acks, ack{plain[0], protocol.StateDelivered, ""}) // repeated
	queued := make([]queuedDisposition, len(acks))
	for i, a := range acks {
		queued[i] = enqueueDisposition(t, h, a.id, phone.addr, a.state, a.attachments)
	}
	release()

	wantChanged := []bool{true, false, true, false, true, true, false}
	for range plain {
		wantChanged = append(wantChanged, true)
	}
	wantChanged = append(wantChanged, false)
	wantState := []string{protocol.StateDelivered, protocol.StateDelivered, protocol.StateDelivered, protocol.StateDelivered,
		protocol.StateQuarantined, protocol.StateDelivered, protocol.StateDelivered}
	for range len(plain) + 1 {
		wantState = append(wantState, protocol.StateDelivered)
	}
	var changedIDs []string
	for i, q := range queued {
		r := q.wait(t)
		if r.err != nil || r.changed != wantChanged[i] || r.current != wantState[i] || r.sender != owner.addr {
			t.Fatalf("ack %d (%+v): %+v, want changed=%v state=%s", i, acks[i], r, wantChanged[i], wantState[i])
		}
		if r.changed {
			changedIDs = append(changedIDs, acks[i].id)
		}
	}
	ids, seqs := receiptRows(t, h, owner.addr)
	if len(ids) != len(changedIDs) {
		t.Fatalf("receipts %v, want %v", ids, changedIDs)
	}
	for i := range ids {
		if ids[i] != changedIDs[i] || seqs[i] != int64(i+1) {
			t.Fatalf("receipt %d: %s seq %d, want %s seq %d", i, ids[i], seqs[i], changedIDs[i], i+1)
		}
	}
	for blob, want := range map[string]int{keepFirstBlob: blobReleased, releaseFirstBlob: blobReleased, keptBlob: blobKept} {
		if got := keptState(t, h, blob); got != want {
			t.Fatalf("blob %s kept=%d, want %d", blob, got, want)
		}
	}
	q := &h.store.dispositions
	q.mu.Lock()
	defer q.mu.Unlock()
	if q.leading || len(q.waiting) != 0 {
		t.Fatalf("queue left leading=%v waiting=%d", q.leading, len(q.waiting))
	}
}

// TestDispositionBatchFailsAlone: in one batch an unknown message, another
// recipient's ack and a revoked recipient get their own answers, and a
// receipt failing after its state change (a stored envelope keepAttachments
// cannot read) is rolled back whole, while its neighbours commit. Once the
// envelope is whole again the same receipt succeeds.
func TestDispositionBatchFailsAlone(t *testing.T) {
	h, owner, phone, sender := keptWorld(t)
	before, _ := keptCopy(t, h, owner, phone, protocol.MessageLaneSync)
	broken, brokenBlob := keptCopy(t, h, owner, phone, protocol.MessageLaneSync)
	after, afterBlob := keptCopy(t, h, owner, phone, protocol.MessageLaneSync)
	gone := joinMember(t, h, "gone")
	toGone, _ := keptCopy(t, h, owner, gone, protocol.MessageLaneLive)
	var envelopeBytes []byte
	if err := h.store.db.QueryRow(`SELECT envelope FROM messages WHERE id=?`, broken).Scan(&envelopeBytes); err != nil {
		t.Fatal(err)
	}
	if _, err := h.store.db.Exec(`UPDATE messages SET envelope=? WHERE id=?`, []byte("{"), broken); err != nil {
		t.Fatal(err)
	}
	if _, err := h.store.db.Exec(`UPDATE agents SET revoked_at=? WHERE address=?`, time.Now().Unix(), gone.addr); err != nil {
		t.Fatal(err)
	}

	release := holdStore(t, h)
	qBefore := enqueueDisposition(t, h, before, phone.addr, protocol.StateDelivered, protocol.AckKeep)
	qUnknown := enqueueDisposition(t, h, protocol.NewID(), phone.addr, protocol.StateDelivered, "")
	qForeign := enqueueDisposition(t, h, after, sender.addr, protocol.StateDelivered, protocol.AckKeep)
	qRevoked := enqueueDisposition(t, h, toGone, gone.addr, protocol.StateDelivered, "")
	qBroken := enqueueDisposition(t, h, broken, phone.addr, protocol.StateDelivered, protocol.AckKeep)
	qAfter := enqueueDisposition(t, h, after, phone.addr, protocol.StateDelivered, protocol.AckKeep)
	release()

	if r := qBefore.wait(t); r.err != nil || !r.changed || r.current != protocol.StateDelivered {
		t.Fatalf("before: %+v", r)
	}
	if r := qUnknown.wait(t); !errors.Is(r.err, errNotFound) || r.changed {
		t.Fatalf("unknown: %+v", r)
	}
	if r := qForeign.wait(t); !errors.Is(r.err, errNotFound) || r.changed {
		t.Fatalf("another recipient: %+v", r)
	}
	if r := qRevoked.wait(t); !errors.Is(r.err, errRevoked) || r.changed {
		t.Fatalf("revoked: %+v", r)
	}
	if r := qBroken.wait(t); r.err == nil || errors.Is(r.err, errNotFound) || errors.Is(r.err, errRevoked) {
		t.Fatalf("broken: %+v", r)
	}
	if r := qAfter.wait(t); r.err != nil || !r.changed || r.current != protocol.StateDelivered {
		t.Fatalf("after: %+v", r)
	}
	if s := messageStateOf(t, h, broken); s != protocol.StateCustody {
		t.Fatalf("broken receipt left state %s", s)
	}
	if s := messageStateOf(t, h, toGone); s != protocol.StateCustody {
		t.Fatalf("revoked receipt left state %s", s)
	}
	ids, _ := receiptRows(t, h, owner.addr)
	if len(ids) != 2 || ids[0] != before || ids[1] != after {
		t.Fatalf("receipts %v, want [%s %s]", ids, before, after)
	}
	if keptState(t, h, brokenBlob) != blobOrdinary || keptState(t, h, afterBlob) != blobKept {
		t.Fatalf("kept: broken=%d after=%d", keptState(t, h, brokenBlob), keptState(t, h, afterBlob))
	}

	if _, err := h.store.db.Exec(`UPDATE messages SET envelope=? WHERE id=?`, envelopeBytes, broken); err != nil {
		t.Fatal(err)
	}
	if _, _, changed, err := h.store.setDisposition(broken, phone.addr, protocol.StateDelivered, protocol.AckKeep); err != nil || !changed {
		t.Fatalf("retry after repair: changed=%v %v", changed, err)
	}
	if keptState(t, h, brokenBlob) != blobKept {
		t.Fatalf("retry kept=%d", keptState(t, h, brokenBlob))
	}
	ids, seqs := receiptRows(t, h, owner.addr)
	if len(ids) != 3 || ids[2] != broken || seqs[2] != 3 {
		t.Fatalf("receipts after retry %v %v", ids, seqs)
	}
}

// TestDispositionAloneCommitsAtOnce: a receipt with nobody else waiting
// commits without waiting for company, and the queue is idle after it.
func TestDispositionAloneCommitsAtOnce(t *testing.T) {
	h, owner, phone, _ := keptWorld(t)
	id, _ := keptCopy(t, h, owner, phone, protocol.MessageLaneLive)
	start := time.Now()
	if _, _, changed, err := h.store.setDisposition(id, phone.addr, protocol.StateDelivered); err != nil || !changed {
		t.Fatalf("ack: changed=%v %v", changed, err)
	}
	if took := time.Since(start); took > 2*time.Second {
		t.Fatalf("lone receipt took %v", took)
	}
	var n int
	if err := h.store.db.QueryRow(`SELECT count(*) FROM receipts WHERE id=?`, id).Scan(&n); err != nil && !errors.Is(err, sql.ErrNoRows) || n != 1 {
		t.Fatalf("receipt rows %d %v", n, err)
	}
	q := &h.store.dispositions
	q.mu.Lock()
	defer q.mu.Unlock()
	if q.leading || len(q.waiting) != 0 {
		t.Fatalf("queue left leading=%v waiting=%d", q.leading, len(q.waiting))
	}
}
