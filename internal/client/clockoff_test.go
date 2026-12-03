package client

import (
	"errors"
	"testing"
	"time"

	"github.com/misunders2d/agentnet/internal/protocol"
)

// A device whose clock runs a little fast still makes a device link
// (MEL-885): its expiry stays a minute under the Hub's limit, so 30 s of
// skew passes; a full MaxLinkTTL from that clock is refused as a clock fault.
// The skew is simulated by adding it to the expiry the device would send.
func TestDeviceLinkSurvivesFastClock(t *testing.T) {
	w := newWorld(t, "")
	runAgent(t, w.alice)
	persons(t, w.alice)
	o, err := w.alice.NewDeviceLink(tctx(t))
	if err != nil {
		t.Fatal(err)
	}
	if left := time.Until(o.Expires); left > linkTTL*time.Second {
		t.Fatalf("link lives %v, want at most %ds", left, linkTTL)
	}
	const fast = 30
	ok := protocol.DeviceInviteRequest{Offer: protocol.NewID(), Expires: time.Now().Unix() + fast + linkTTL}
	if err := w.alice.hub.do(tctx(t), "POST", "/v1/person/device-invite", ok, nil); err != nil {
		t.Fatalf("a clock %ds fast was refused: %v", fast, err)
	}
	old := protocol.DeviceInviteRequest{Offer: protocol.NewID(), Expires: time.Now().Unix() + fast + protocol.MaxLinkTTL}
	if err := w.alice.hub.do(tctx(t), "POST", "/v1/person/device-invite", old, nil); !errors.Is(err, ErrClockOff) {
		t.Fatalf("the full limit from a fast clock: %v, want ErrClockOff", err)
	}
}
