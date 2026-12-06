package hub

import (
	"encoding/json"
	"net/http"
	"testing"

	"github.com/misunders2d/agentnet/internal/protocol"
)

// ackingPings acknowledges each ping of m's stream as it arrives, as a
// client's stream reader does, and passes every other event on in stream
// order. A test that pauses between events (a signed request, a presence
// change) then never leaves a ping unanswered past the stream's lease,
// however slow the build.
func ackingPings(t *testing.T, h *Hub, m member, version string, events <-chan pushEvent) <-chan pushEvent {
	t.Helper()
	out := make(chan pushEvent, 64) // a test's whole stream: forwarding never waits on the test
	go func() {
		defer close(out)
		for e := range events {
			if e.name != "ping" {
				out <- e
				continue
			}
			var p protocol.PingAck
			json.Unmarshal([]byte(e.data), &p)
			if c, b := m.callAs(t, h, version, "POST", "/v1/stream/ack", p); c != http.StatusNoContent {
				t.Errorf("ping acknowledgement: %d %s", c, b)
				return
			}
		}
	}()
	return out
}
