package hub

import (
	"encoding/json"
	"slices"
	"testing"

	"github.com/misunders2d/agentnet/internal/protocol"
)

func TestAckPageRecipientReplayAndRollback(t *testing.T) {
	h, from, to, other := blobHub(t, 1<<30)
	first, second := sendMessage(t, h, from, to), sendMessage(t, h, other, to)
	foreign := sendMessage(t, h, from, other)
	path := "/v1/messages/" + first + "/ack"
	ack := func(query, state string, also []string, want int) {
		t.Helper()
		code, body := to.call(t, h, "POST", path+query, protocol.AckRequest{State: state, Also: also})
		if code != want {
			t.Fatalf("HTTP %d, want %d: %s", code, want, body)
		}
		if want == 200 {
			var result protocol.AckPageResult
			if err := json.Unmarshal(body, &result); err != nil || !slices.Equal(result.Processed, append([]string{first}, also...)) {
				t.Fatalf("processed ids: %s, %v", body, err)
			}
		}
	}
	states := func(id, want string) {
		t.Helper()
		var got string
		if err := h.store.db.QueryRow("SELECT state FROM messages WHERE id=?", id).Scan(&got); err != nil || got != want {
			t.Fatalf("state %q want %q: %v", got, want, err)
		}
	}
	ids := []string{protocol.NewID(), foreign, second, first}
	ack("?attachments=release", "delivered", ids, 400)
	ack("", "delivered", []string{second, "bad"}, 400)
	ack("", "delivered", slices.Repeat([]string{second}, protocol.MaxAckPage), 400)
	states(first, "custody")
	exec := func(sql string) {
		t.Helper()
		if _, err := h.store.db.Exec(sql); err != nil {
			t.Fatal(err)
		}
	}
	exec(`CREATE TRIGGER failed_page BEFORE INSERT ON receipts WHEN NEW.id='` + second + `' BEGIN SELECT RAISE(ABORT,'test'); END`)
	ack("", "delivered", ids, 500)
	exec("DROP TRIGGER failed_page")
	states(first, "custody")
	states(second, "custody")
	if rows, err := h.store.receiptsFor(from.addr, 0); err != nil || len(rows) > 0 {
		t.Fatalf("rollback: %+v %v", rows, err)
	}
	for _, state := range []string{"quarantined", "quarantined", "delivered", "quarantined"} {
		ack("", state, ids, 200)
	}
	states(first, "delivered")
	states(second, "delivered")
	states(foreign, "custody")
	for sender, id := range map[string]string{from.addr: first, other.addr: second} {
		rows, err := h.store.receiptsFor(sender, 0)
		if err != nil || len(rows) != 2 || rows[0].ID != id || rows[1].ID != id || rows[0].State != "quarantined" || rows[1].State != "delivered" || rows[0].Seq >= rows[1].Seq {
			t.Fatalf("sender receipts: %+v %v", rows, err)
		}
	}
	exec("UPDATE agents SET revoked_at=1 WHERE address='" + to.addr + "'")
	ack("", "delivered", ids, 403)
}
