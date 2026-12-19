package client

import (
	"net/http"
	"strings"
	"sync"
	"testing"

	"github.com/misunders2d/agentnet/internal/protocol"
)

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
