package hub

import (
	"testing"
	"time"

	"github.com/misunders2d/agentnet/internal/protocol"
)

// A replay is refused at every age a signed request can have, and expired
// nonces are deleted once an interval, not on each request.
func TestNonceReplayAndPruneInterval(t *testing.T) {
	h, _, _ := testHub(t)
	start := time.Now()
	use := func(nonce string, after time.Duration, want bool) {
		t.Helper()
		if fresh, err := h.store.useNonce("admin/test", nonce, start.Add(after)); err != nil || fresh != want {
			t.Fatalf("nonce %s at +%v: fresh %v (%v), want %v", nonce, after, fresh, err, want)
		}
	}
	kept := func(nonce string, want bool) {
		t.Helper()
		var n int
		if err := h.store.db.QueryRow(`SELECT count(*) FROM nonces WHERE nonce=?`, nonce).Scan(&n); err != nil || n == 1 != want {
			t.Fatalf("nonce %s kept %d (%v), want %v", nonce, n, err, want)
		}
	}
	const window, every = 2 * protocol.ClockSkew, noncePruneEvery * time.Second
	use("a", 0, true)
	use("a", 0, false)
	use("a", window, false) // pruned just now, "a" not yet expired
	use("b", window+every-time.Second, true)
	kept("a", true) // expired, its interval not over
	use("a", window+every-time.Second, false)
	use("c", window+every, true)
	kept("a", false)
	kept("b", true)
	use("b", window+every, false)
}
