package ui

import (
	"testing"
	"time"

	"github.com/misunders2d/agentnet/internal/client"
)

// Chat time has whole seconds. Within one, a waiting message keeps the order
// things happened here, as it does once stored: it never jumps when it goes out.
func TestWaitingMessageKeepsItsPlaceWithinASecond(t *testing.T) {
	second := time.Unix(1_800_000_000, 0)
	inbound := func(ms int64) client.ConvMessage {
		return client.ConvMessage{Dir: "in", At: second.Unix(), Sent: second.Unix(), AtMS: second.UnixMilli() + ms}
	}
	shown := []client.ConvMessage{inbound(100), inbound(700), inbound(1050)}
	queued := []client.ScheduledSend{{ID: "waiting", Created: second.Add(400 * time.Millisecond)}}
	got := pageOrder(shown, queued)
	want := []pageSlot{{0, -1}, {-1, 0}, {1, -1}, {2, -1}}
	if len(got) != len(want) {
		t.Fatalf("slots %v", got)
	}
	for i := range want {
		if got[i] != want[i] {
			t.Fatalf("slots %v, want %v", got, want)
		}
	}
}
