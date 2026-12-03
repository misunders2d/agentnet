package client

import (
	"errors"
	"io"
	"net/http"
	"strings"
	"sync/atomic"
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

// A clock fault while publishing the person, before the invite, still says
// the clock is off, not that the person is not published yet (MEL-885).
// The Hub really refuses: the request is validly signed at a stale time.
func TestDeviceLinkClockSkewWhilePublishing(t *testing.T) {
	var stale, failPublish atomic.Bool
	var a *Agent
	old := wrapTransport
	wrapTransport = func(base http.RoundTripper) http.RoundTripper {
		return roundTripFunc(func(r *http.Request) (*http.Response, error) {
			if stale.Load() && r.Method == "PUT" && r.URL.Path == "/v1/person" {
				body, err := r.GetBody()
				if err != nil {
					return nil, err
				}
				raw, _ := io.ReadAll(body)
				r = r.Clone(r.Context())
				protocol.SignRequestAt(r, a.Address, a.id.Sign, raw, time.Now().Add(-10*time.Minute).Unix())
			}
			if failPublish.Load() && r.Method == "PUT" && r.URL.Path == "/v1/person" {
				return &http.Response{StatusCode: 500, Body: io.NopCloser(strings.NewReader(`{"error":"storage error"}`)), Header: http.Header{}, Request: r}, nil
			}
			return base.RoundTrip(r)
		})
	}
	t.Cleanup(func() { wrapTransport = old })
	w := newWorld(t, "")
	a = w.alice
	stale.Store(true)
	if _, err := w.alice.CreatePerson(tctx(t), "Alice"); !errors.Is(err, ErrNotPublished) {
		t.Fatalf("publishing on a stale clock: %v", err)
	}
	if _, err := w.alice.NewDeviceLink(tctx(t)); !errors.Is(err, ErrClockOff) {
		t.Fatalf("a device link while the clock is off: %v, want ErrClockOff", err)
	}
	stale.Store(false)
	// A relay failure while publishing keeps its cause: no "not published"
	// refusal, so the page says it generically.
	failPublish.Store(true)
	var he *HubError
	if _, err := w.alice.NewDeviceLink(tctx(t)); !errors.As(err, &he) || he.Status != 500 || errors.Is(err, ErrNotPublished) {
		t.Fatalf("a relay failure while publishing: %v", err)
	}
	failPublish.Store(false)
	if _, err := w.alice.NewDeviceLink(tctx(t)); err != nil {
		t.Fatalf("a device link once the clock is right: %v", err)
	}
}
