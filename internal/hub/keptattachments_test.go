package hub

import (
	"bytes"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/misunders2d/agentnet/internal/envelope"
	"github.com/misunders2d/agentnet/internal/identity"
	"github.com/misunders2d/agentnet/internal/protocol"
)

// keptWorld is one person with two devices (owner, phone) and another
// person (sender), on a Hub whose cleanup the test runs in place.
func keptWorld(t *testing.T) (*Hub, member, member, member) {
	t.Helper()
	h, _, _ := testHub(t)
	owner, sender := joinMember(t, h, "owner"), joinMember(t, h, "sender")
	first := personOf(t, h, owner)
	phoneID, _ := identity.Generate()
	phone := member{phoneID, "owner/android-2"}
	offer := protocol.NewID()
	secret := deviceInvite(t, h, owner, offer)
	if code, e := joinLinked(t, h, secret, phone.addr, offer, first, phoneID); code != http.StatusCreated {
		t.Fatalf("link: %d %+v", code, e)
	}
	current := step(first, owner, &phone, owner.id.Public(owner.addr), phone.id.Public(phone.addr))
	if code, e := put(t, h, owner, current); code != http.StatusNoContent {
		t.Fatalf("activate: %d %+v", code, e)
	}
	return h, owner, phone, sender
}

// keptCopy posts from->to on lane with one attached blob; it returns the
// message and blob ids.
func keptCopy(t *testing.T, h *Hub, from, to member, lane string) (string, string) {
	t.Helper()
	data := []byte("page ciphertext " + protocol.NewID())
	blob := from.upload(t, h, to.addr, data)
	env := laneTestEnvelope(t, from, to, envelope.Attachment{Blob: envelope.Blob{ID: blob, Size: int64(len(data)), SHA256: digest(data)}, Name: "page", Size: 1, SHA256: digest([]byte("p"))})
	lanePost(t, h, from, env, lane)
	return env.ID, blob
}

func ackWith(t *testing.T, h *Hub, m member, id, state, attachments string) int {
	t.Helper()
	path := "/v1/messages/" + id + "/ack"
	if attachments != "" {
		path += "?" + protocol.AckAttachmentsQuery + "=" + attachments
	}
	c, _ := m.call(t, h, "POST", path, protocol.AckRequest{State: state})
	return c
}

func keptState(t *testing.T, h *Hub, blob string) int {
	t.Helper()
	var kept int
	if err := h.store.db.QueryRow(`SELECT kept FROM blobs WHERE id=?`, blob).Scan(&kept); err != nil {
		t.Fatal(err)
	}
	return kept
}

func blobExists(t *testing.T, h *Hub, blob string) bool {
	t.Helper()
	var n int
	if err := h.store.db.QueryRow(`SELECT count(*) FROM blobs WHERE id=?`, blob).Scan(&n); err != nil {
		t.Fatal(err)
	}
	return n == 1
}

// cleanupNow runs `hub cleanup` with every delivered copy past its age.
func cleanupNow(t *testing.T, h *Hub) Amount {
	t.Helper()
	m := &Maintenance{dir: h.cfg.DataDir, store: h.store}
	removed, err := m.Cleanup(-time.Hour, -time.Hour, time.Hour)
	if err != nil {
		t.Fatal(err)
	}
	return removed
}

// TestKeptAttachmentsBoundAndReleased: a reader keeps an own-device sync
// copy's attachment past delivery; cleanup spares it until the reader
// releases it. Keep binds to the exact message, recipient, owner, sync lane
// and same person; release is final; a stale keep, another recipient's ack,
// a quarantined ack or a malformed parameter change nothing else.
func TestKeptAttachmentsBoundAndReleased(t *testing.T) {
	h, owner, phone, sender := keptWorld(t)
	page, pageBlob := keptCopy(t, h, owner, phone, protocol.MessageLaneSync)
	other, otherBlob := keptCopy(t, h, owner, phone, protocol.MessageLaneSync)
	live, liveBlob := keptCopy(t, h, owner, phone, protocol.MessageLaneLive)
	foreign, foreignBlob := keptCopy(t, h, sender, phone, protocol.MessageLaneSync)
	toSender, toSenderBlob := keptCopy(t, h, owner, sender, protocol.MessageLaneSync)
	ordinary, ordinaryBlob := keptCopy(t, h, owner, phone, protocol.MessageLaneSync)
	orphan := owner.upload(t, h, phone.addr, []byte("never attached"))

	if c := ackWith(t, h, phone, page, protocol.StateDelivered, "maybe"); c != http.StatusBadRequest {
		t.Fatalf("malformed attachments parameter: %d", c)
	}
	if c := ackWith(t, h, phone, page, protocol.StateDelivered, protocol.AckKeep+"&"+protocol.AckAttachmentsQuery+"="+protocol.AckKeep); c != http.StatusBadRequest {
		t.Fatalf("repeated attachments parameter: %d", c)
	}
	// Another person cannot keep or release the phone's copy.
	if c := ackWith(t, h, sender, page, protocol.StateDelivered, protocol.AckKeep); c != http.StatusNotFound {
		t.Fatalf("another recipient's keep: %d", c)
	}
	for _, id := range []string{page, other, live, foreign} {
		if c := ackWith(t, h, phone, id, protocol.StateDelivered, protocol.AckKeep); c != http.StatusOK {
			t.Fatalf("keep ack %s: %d", id, c)
		}
	}
	if c := ackWith(t, h, sender, toSender, protocol.StateQuarantined, protocol.AckKeep); c != http.StatusOK {
		t.Fatalf("quarantined keep ack: %d", c)
	}
	if c := ackWith(t, h, phone, ordinary, protocol.StateDelivered, ""); c != http.StatusOK {
		t.Fatalf("plain ack: %d", c)
	}
	want := map[string]int{pageBlob: blobKept, otherBlob: blobKept, liveBlob: blobOrdinary, foreignBlob: blobOrdinary, toSenderBlob: blobOrdinary, ordinaryBlob: blobOrdinary}
	for blob, w := range want {
		if got := keptState(t, h, blob); got != w {
			t.Fatalf("blob %s kept=%d, want %d", blob, got, w)
		}
	}
	m := &Maintenance{dir: h.cfg.DataDir, store: h.store}
	if u, err := m.Usage(); err != nil || u.Kept.Files != 2 {
		t.Fatalf("usage: %+v %v", u, err)
	}

	// Cleanup spares only the kept pages; ordinary, live, foreign,
	// quarantined and never-attached ciphertext is reclaimed as before.
	if removed := cleanupNow(t, h); removed.Files != 5 {
		t.Fatalf("cleanup removed %d files, want 5", removed.Files)
	}
	for blob, w := range map[string]bool{pageBlob: true, otherBlob: true, liveBlob: false, foreignBlob: false, toSenderBlob: false, ordinaryBlob: false, orphan: false} {
		if got := blobExists(t, h, blob); got != w {
			t.Fatalf("blob %s present=%v after cleanup, want %v", blob, got, w)
		}
	}
	// The source is not needed: the reader still fetches its kept page.
	if c, _ := phone.call(t, h, "GET", "/v1/blobs/"+pageBlob+"/data", nil); c != http.StatusOK {
		t.Fatalf("kept page fetch: %d", c)
	}
	// A fetch releases nothing; another person's release changes nothing.
	if c := ackWith(t, h, sender, page, protocol.StateDelivered, protocol.AckRelease); c != http.StatusNotFound || keptState(t, h, pageBlob) != blobKept {
		t.Fatalf("another recipient's release: %d kept=%d", c, keptState(t, h, pageBlob))
	}

	// Release ends one page only; a late or replayed keep never pins it again.
	if c := ackWith(t, h, phone, page, protocol.StateDelivered, protocol.AckRelease); c != http.StatusOK {
		t.Fatalf("release: %d", c)
	}
	if c := ackWith(t, h, phone, page, protocol.StateDelivered, protocol.AckKeep); c != http.StatusOK {
		t.Fatalf("late keep: %d", c)
	}
	if keptState(t, h, pageBlob) != blobReleased || keptState(t, h, otherBlob) != blobKept {
		t.Fatalf("after release: page kept=%d other kept=%d", keptState(t, h, pageBlob), keptState(t, h, otherBlob))
	}
	if removed := cleanupNow(t, h); removed.Files != 1 || blobExists(t, h, pageBlob) || !blobExists(t, h, otherBlob) {
		t.Fatalf("cleanup after release removed %d; page present=%v other present=%v", removed.Files, blobExists(t, h, pageBlob), blobExists(t, h, otherBlob))
	}
	if c := ackWith(t, h, phone, page, protocol.StateDelivered, protocol.AckRelease); c != http.StatusOK {
		t.Fatalf("release after cleanup: %d", c)
	}

	// A reader revoked or removed (its custody expires) releases what it kept.
	if _, err := h.store.db.Exec(`UPDATE agents SET revoked_at=?,revoked_reason='removed' WHERE address=?`, time.Now().Unix(), phone.addr); err != nil {
		t.Fatal(err)
	}
	if removed := cleanupNow(t, h); removed.Files != 1 || blobExists(t, h, otherBlob) {
		t.Fatalf("cleanup after the reader left removed %d; other present=%v", removed.Files, blobExists(t, h, otherBlob))
	}
}

// TestKeptAttachmentsAfterPlainAck: a keep on a copy the reader already
// acknowledged without one still keeps it (pages catalogued by an interim
// build); a keep after a release does not, and a replayed request is refused
// by its nonce.
func TestKeptAttachmentsAfterPlainAck(t *testing.T) {
	h, owner, phone, _ := keptWorld(t)
	page, blob := keptCopy(t, h, owner, phone, protocol.MessageLaneSync)
	if c := ackWith(t, h, phone, page, protocol.StateDelivered, ""); c != http.StatusOK {
		t.Fatalf("plain ack: %d", c)
	}
	path := "/v1/messages/" + page + "/ack?" + protocol.AckAttachmentsQuery + "="
	body := []byte(`{"state":"delivered"}`)
	keep := signed(t, phone.id, phone.addr, "POST", path+protocol.AckKeep, body)
	replay := httptest.NewRequest("POST", path+protocol.AckKeep, bytes.NewReader(body))
	replay.Header = keep.Header.Clone()
	if w := serve(h, keep); w.Code != http.StatusOK || keptState(t, h, blob) != blobKept {
		t.Fatalf("keep after a plain ack: %d kept=%d", w.Code, keptState(t, h, blob))
	}
	if c := ackWith(t, h, phone, page, protocol.StateDelivered, protocol.AckRelease); c != http.StatusOK || keptState(t, h, blob) != blobReleased {
		t.Fatalf("release: %d kept=%d", c, keptState(t, h, blob))
	}
	if w := serve(h, replay); w.Code != http.StatusUnauthorized || keptState(t, h, blob) != blobReleased {
		t.Fatalf("replayed keep: %d kept=%d", w.Code, keptState(t, h, blob))
	}
	if c := ackWith(t, h, phone, page, protocol.StateDelivered, protocol.AckKeep); c != http.StatusOK || keptState(t, h, blob) != blobReleased {
		t.Fatalf("fresh keep after release: %d kept=%d", c, keptState(t, h, blob))
	}
}

func TestKeptAttachmentsAfterRosterRemoval(t *testing.T) {
	h, owner, phone, _ := keptWorld(t)
	page, blob := keptCopy(t, h, owner, phone, protocol.MessageLaneSync)
	if c := ackWith(t, h, phone, page, protocol.StateDelivered, protocol.AckKeep); c != http.StatusOK || keptState(t, h, blob) != blobKept {
		t.Fatalf("keep: %d kept=%d", c, keptState(t, h, blob))
	}
	// Removing an invite-enrolled device clears the roster binding without
	// revoking its Hub membership.
	if _, err := h.store.db.Exec(`UPDATE agents SET person_id=NULL WHERE address=?`, phone.addr); err != nil {
		t.Fatal(err)
	}
	if removed := cleanupNow(t, h); removed.Files != 1 || blobExists(t, h, blob) {
		t.Fatalf("cleanup after removing an unrevoked reader: %+v, blob present=%v", removed, blobExists(t, h, blob))
	}
}
