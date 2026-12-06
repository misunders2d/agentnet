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
// refuses fails the test. Once the test ends no new acknowledgement starts,
// and the one under way finishes and reports before the cleanups registered
// earlier run: call this after registering the Hub's Close as a cleanup.
func ackingPings(t *testing.T, h *Hub, m member, version string, events <-chan pushEvent) <-chan pushEvent {
	t.Helper()
	var (
		mu       sync.Mutex
		ended    bool
		inFlight sync.WaitGroup
	)
	t.Cleanup(func() {
		mu.Lock()
		ended = true
		mu.Unlock()
		inFlight.Wait()
	})
	start := func() bool {
		mu.Lock()
		defer mu.Unlock()
		if ended {
			return false
		}
		inFlight.Add(1)
		return true
	}
	out := make(chan pushEvent, 64) // a test's whole stream: forwarding never waits on the test
	go func() {
		defer close(out)
		acking := true
		for e := range events {
			if e.name != "ping" {
				out <- e
				continue
			}
			if !acking || !start() {
				acking = false
				continue
			}
			var p protocol.PingAck
			json.Unmarshal([]byte(e.data), &p)
			if c, b := m.callAs(t, h, version, "POST", "/v1/stream/ack", p); c != http.StatusNoContent {
				acking = false
				t.Errorf("ping acknowledgement of %s: %d %s", m.addr, c, b)
			}
			inFlight.Done()
		}
	}()
	return out
}
