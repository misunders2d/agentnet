package client

import (
	"errors"
	"testing"
	"time"

	"github.com/misunders2d/agentnet/internal/protocol"
)

// A device whose clock runs a little fast still makes a device link
// (MEL-885): its expiry stays a minute under the Hub's limit, so 30 s fast
// passes; 90 s fast is refused as a clock fault, and a malformed invite
// keeps its own refusal.
func TestDeviceLinkSurvivesFastClock(t *testing.T) {
	w := newWorld(t, "")
	runAgent(t, w.alice)
	persons(t, w.alice)
	t.Cleanup(func() { testShift.Store(0) })
	testShift.Store(30)
	if _, err := w.alice.NewDeviceLink(tctx(t)); err != nil {
		t.Fatalf("a clock 30 s fast: %v", err)
	}
	testShift.Store(90)
	if _, err := w.alice.NewDeviceLink(tctx(t)); !errors.Is(err, ErrClockOff) {
		t.Fatalf("a clock 90 s fast: %v, want ErrClockOff", err)
	}
	testShift.Store(0)
	bad := protocol.DeviceInviteRequest{Offer: "not an id", Expires: time.Now().Unix() + linkTTL}
	var he *HubError
	if err := w.alice.hub.do(tctx(t), "POST", "/v1/person/device-invite", bad, nil); !errors.As(err, &he) || he.Status != 400 || errors.Is(err, ErrClockOff) {
		t.Fatalf("a malformed invite: %v", err)
	}
}
