package hub

import (
	"encoding/json"
	"net/http"
	"sync"
	"testing"

	"github.com/misunders2d/agentnet/internal/protocol"
)

// ackingPings acknowledges each ping of m's stream as it arrives, as a
// client's stream reader does, and passes every other event on in stream
// order. A test that pauses between events (a signed request, a presence
// change, reading another stream) then never leaves a ping unanswered past
// the stream's lease, however slow the build. An acknowledgement the Hub
// refuses fails the test, unless the test has ended: its Hub then closes.
// Call it after registering the Hub's Close as a cleanup, so the Hub closes
// only once these acknowledgements stop.
func ackingPings(t *testing.T, h *Hub, m member, version string, events <-chan pushEvent) <-chan pushEvent {
	t.Helper()
	var mu sync.Mutex
	ended := false
	t.Cleanup(func() { mu.Lock(); ended = true; mu.Unlock() })
	out := make(chan pushEvent, 64) // a test's whole stream: forwarding never waits on the test
	go func() {
		defer close(out)
		acking := true
		for e := range events {
			if e.name != "ping" {
				out <- e
				continue
			}
			if !acking {
				continue
			}
			var p protocol.PingAck
			json.Unmarshal([]byte(e.data), &p)
			if c, b := m.callAs(t, h, version, "POST", "/v1/stream/ack", p); c != http.StatusNoContent {
				acking = false
				mu.Lock()
				if !ended {
					t.Errorf("ping acknowledgement of %s: %d %s", m.addr, c, b)
				}
				mu.Unlock()
			}
		}
	}()
	return out
}
