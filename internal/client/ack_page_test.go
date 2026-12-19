package client

import (
	"net/http"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"testing"

	"github.com/misunders2d/agentnet/internal/protocol"
	"github.com/misunders2d/agentnet/internal/sqlitedb"
)

// The two halves of the inbox have interleaved IDs. An ID-ordered scan
// would dirty the same database pages again on the second ACK.
func TestReceiptPageLocalityAfterUpgrade(t *testing.T) {
	path := filepath.Join(t.TempDir(), "client.db")
	db, err := sqlitedb.Open(path, schema[:slices.Index(schema, receiptLocalitySchema)])
	if err != nil {
		t.Fatal(err)
	}
	const size = protocol.MaxAckPage
	_, err = db.Exec(`WITH RECURSIVE n(x) AS (SELECT 0 UNION ALL SELECT x+1 FROM n WHERE x+1 < ?)
		INSERT INTO inbox(id,sender,ts,kind,body,received_at,acked)
		SELECT printf('%031x%d',x%?,x/?),'a/b',x,'message','queued',x,0 FROM n`, 2*size, size, size)
	if err != nil {
		t.Fatal(err)
	}
	if err = db.Close(); err != nil {
		t.Fatal(err)
	}
	s, err := openStore(path)
	if err != nil {
		t.Fatal(err)
	}
	defer s.db.Close()
	rows, err := s.unsentReceipts()
	if err != nil || len(rows) != 2*size {
		t.Fatalf("pending after upgrade: %d, %v", len(rows), err)
	}
	for page := range slices.Chunk(rows, size) {
		for _, r := range page {
			if r.id[31] != page[0].id[31] {
				t.Fatal("one ACK page spans both halves of the inbox")
			}
		}
		if err := s.markAcked(page...); err != nil {
			t.Fatal(err)
		}
	}
	if pending, err := s.unsentReceipts(); err != nil || len(pending) != 0 {
		t.Fatalf("pending after ACK: %d, %v", len(pending), err)
	}
}

func TestAckPageMixedDispositions(t *testing.T) {
	w := newWorld(t, "")
	page := make([]receipt, protocol.MaxAckPage)
	for i := range page {
		page[i] = receipt{id: protocol.NewID(), state: protocol.StateDelivered}
	}
	page[1].state, page[3].state = protocol.StateQuarantined, protocol.StateQuarantined
	page[2].attachments, page[4].attachments = protocol.AckKeep, protocol.AckRelease
	var mu sync.Mutex
	var posts int
	files := make(map[string]string)
	w.hub.SetHold(func(r *http.Request) {
		if !strings.HasSuffix(r.URL.Path, "/ack") {
			return
		}
		mu.Lock()
		defer mu.Unlock()
		posts++
		if disposition := r.URL.Query().Get(protocol.AckAttachmentsQuery); disposition != "" {
			files[r.URL.Path] = disposition
		}
	})
	acked, err := w.alice.ackPage(tctx(t), page)
	w.hub.SetHold(nil)
	if err != nil || len(acked) != len(page) {
		t.Fatalf("acked %d of %d: %v", len(acked), len(page), err)
	}
	mu.Lock()
	if posts != 4 || len(files) != 2 || files["/v1/messages/"+page[2].id+"/ack"] != protocol.AckKeep || files["/v1/messages/"+page[4].id+"/ack"] != protocol.AckRelease {
		t.Errorf("got %d requests and %d attachment instructions, want two ordinary pages and two separate instructions", posts, len(files))
	}
	mu.Unlock()
	// Losing the second response must preserve the first group's proof
	// without claiming the quarantines or either attachment instruction.
	injectFaults(w.alice).add("POST", "/v1/messages/"+page[1].id+"/ack", 1, true)
	got, err := w.alice.ackPage(tctx(t), page)
	if err == nil || len(got) != len(page)-4 || slices.ContainsFunc(got, func(r receipt) bool {
		return r.state != protocol.StateDelivered || r.attachments != ""
	}) {
		t.Fatalf("after losing the second answer: %d confirmed, %v", len(got), err)
	}
}

func TestAckPageBoundsAndNewerReceipt(t *testing.T) {
	w := newWorld(t, "")
	a := w.alice
	tx, err := a.store.db.Begin()
	if err != nil {
		t.Fatal(err)
	}
	defer tx.Rollback()
	for range 2*protocol.MaxAckPage + 1 {
		if _, err = tx.Exec("INSERT INTO history_receipts(id,acked) VALUES(?,0)", protocol.NewID()); err != nil {
			t.Fatal(err)
		}
	}
	if err = tx.Commit(); err != nil {
		t.Fatal(err)
	}
	pending := func() []receipt {
		t.Helper()
		rs, err := a.store.unsentReceipts()
		if err != nil {
			t.Fatal(err)
		}
		return rs
	}
	rows := pending()
	var once sync.Once
	w.hub.SetHold(func(r *http.Request) {
		if strings.HasSuffix(r.URL.Path, "/ack") {
			once.Do(func() {
				if err := a.store.resendReceipt(rows[1].id); err != nil {
					t.Error(err)
				}
			})
		}
	})
	count := func() int {
		n := 0
		for _, r := range w.hub.Requests() {
			if strings.HasPrefix(r, a.Address+" POST /v1/messages/") && strings.HasSuffix(r, "/ack") {
				n++
			}
		}
		return n
	}
	if err = a.flushReceipts(tctx(t)); err != nil {
		t.Fatal(err)
	}
	w.hub.SetHold(nil)
	if rs := pending(); count() != 3 || len(rs) != 1 || rs[0].id != rows[1].id || rs[0].generation == rows[1].generation {
		t.Fatalf("got %d posts and %d pending, want two pages plus one individual POST and the newly reset receipt", count(), len(rs))
	}
	if err = a.flushReceipts(tctx(t)); err != nil || count() != 4 || len(pending()) != 0 {
		t.Fatalf("replay: %v, %d requests", err, count())
	}
	// A peer without page support gets the original individually signed IDs.
	a.hub.http.Transport = cannedRT{base: a.hub.http.Transport, match: "/v1/version", body: `{"features":[]}`}
	if got, err := a.ackPage(tctx(t), rows[:5]); err != nil || len(got) != 5 || count() != 9 {
		t.Fatalf("legacy relay: %v, %d acknowledgments in %d total requests", err, len(got), count())
	}
}
