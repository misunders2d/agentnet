package client

import (
	"crypto/ed25519"
	"crypto/sha256"
	"encoding/base64"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strconv"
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
	var stale atomic.Bool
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
				// protocol.SignRequest's message, at a time ten minutes off.
				ts, nonce, sum := time.Now().Add(-10*time.Minute).Unix(), protocol.NewID(), sha256.Sum256(raw)
				msg := fmt.Appendf(nil, "agentnet-request-v1\n%s\n%s\n%s\n%d\n%s\n%x", a.Address, r.Method, r.URL.RequestURI(), ts, nonce, sum)
				r = r.Clone(r.Context())
				r.Header.Set(protocol.HeaderTime, strconv.FormatInt(ts, 10))
				r.Header.Set(protocol.HeaderNonce, nonce)
				r.Header.Set(protocol.HeaderSig, base64.StdEncoding.EncodeToString(ed25519.Sign(a.id.Sign, msg)))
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
	if _, err := w.alice.NewDeviceLink(tctx(t)); err != nil {
		t.Fatalf("a device link once the clock is right: %v", err)
	}
}
