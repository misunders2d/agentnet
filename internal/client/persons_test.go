package client

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/misunders2d/agentnet/internal/protocol"
)

// forkedStep is owner's current roster step relabelled and signed again by
// owner's key at the same seq: a verified fork, as a Hub serving a
// different chain would show it.
func forkedStep(t *testing.T, owner *Agent, label string) (person string, raw []byte) {
	t.Helper()
	me, ok, err := owner.store.selfPerson(owner.Address)
	if err != nil || !ok {
		t.Fatalf("no person on %s: %v", owner.Address, err)
	}
	r := me.roster
	r.Label = label
	r.Sign(owner.id.Sign)
	raw, _ = json.Marshal(r)
	return me.info.Person, raw
}

// freeze shows at a fork of owner's person, which at has pinned: it
// freezes it there.
func freeze(t *testing.T, at, owner *Agent) {
	t.Helper()
	person, raw := forkedStep(t, owner, "someone else")
	if _, err := at.store.pinChain(person, [][]byte{raw}, at.Self(), false); !errors.Is(err, errPersonConflict) {
		t.Fatalf("freeze: %v", err)
	}
}

// An unchanged signed roster is a read, even when another local client
// owns the WAL writer reservation. It still cannot unfreeze a person.
func TestPersonChainUnchangedDoesNotWaitForWriter(t *testing.T) {
	for _, tc := range []struct {
		state string
		want  error
	}{{personPinned, nil}, {personConflict, errPersonConflict}} {
		t.Run(tc.state, func(t *testing.T) {
			w := newWorld(t, "")
			persons(t, w.alice, w.bob)
			person, err := w.bob.personOfKey(tctx(t), w.alice.Address, w.alice.Self())
			if err != nil {
				t.Fatal(err)
			}
			if _, err := w.bob.store.db.Exec(`UPDATE persons SET state=? WHERE person=?`, tc.state, person.info.Person); err != nil {
				t.Fatal(err)
			}
			writer, err := openStore(filepath.Join(w.bob.home, "agent.db"))
			if err != nil {
				t.Fatal(err)
			}
			defer writer.db.Close()
			if _, err := w.bob.store.db.Exec(`PRAGMA busy_timeout=0`); err != nil {
				t.Fatal(err)
			}
			tx, err := writer.db.Begin()
			if err != nil {
				t.Fatal(err)
			}
			defer tx.Rollback()
			got, err := w.bob.store.pinChain(person.info.Person, nil, w.bob.Self(), false)
			if !errors.Is(err, tc.want) || got != (pinResult{}) {
				t.Fatalf("unchanged roster with active writer: %+v %v, want %v", got, err, tc.want)
			}
		})
	}
}

// linkPhone makes a device link code on at and joins a new device "phone"
// with it; the phone waits for approval (AwaitLink) in the background.
func linkPhone(t *testing.T, at *Agent, name string) (phone *Agent, awaited chan linkOutcome, code string) {
	t.Helper()
	o, err := at.NewDeviceLink(tctx(t))
	if err != nil {
		t.Fatal(err)
	}
	home := t.TempDir()
	seedFixtureStore(t, home)
	phone, err = JoinAndLink(tctx(t), home, o.Code, name)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { phone.Close() })
	faultPoint(phone)
	if s := phone.LinkState(); s.State != LinkPending || s.Approver != at.Address {
		t.Fatalf("link state %+v", s)
	}
	awaited = make(chan linkOutcome, 1)
	ctx, cancel := context.WithTimeout(context.Background(), time.Minute)
	t.Cleanup(cancel)
	go func() { s, err := phone.AwaitLink(ctx); awaited <- linkOutcome{s, err} }()
	return phone, awaited, o.Code
}

type linkOutcome struct {
	s   LinkStatus
	err error
}

func pendingLink(t *testing.T, at *Agent) LinkRequest {
	t.Helper()
	var got LinkRequest
	eventually(t, "the link request at "+at.Address, func() bool {
		links, _ := at.PendingLinks()
		for _, l := range links {
			if l.State == LinkPending {
				got = l
				return true
			}
		}
		return false
	})
	return got
}

// T1/T2: alice links her phone to her person from her laptop: one QR code,
// her approval there, then the same person on both devices; bob's DM
// reaches both, the phone answers in it, and the laptop shows that answer
// as hers.
func TestDeviceLinkJourney(t *testing.T) {
	w := newWorld(t, "")
	runAgent(t, w.alice)
	runAgent(t, w.bob)
	persons(t, w.alice, w.bob)
	conv := newDM(t, w.bob, w.alice)
	phone, awaited, code := linkPhone(t, w.alice, "phone")
	req := pendingLink(t, w.alice)
	if req.Address != phone.Address || req.Fingerprint != phone.Self().Fingerprint() || req.Name != "phone" {
		t.Fatalf("request %+v", req)
	}
	// Pending: no member, nothing to send or read.
	if _, err := phone.SendMessage(tctx(t), Outgoing{To: w.bob.Address, Body: "too early"}); err == nil {
		t.Fatal("a pending device sent a message")
	}
	if err := w.alice.DecideLink(tctx(t), req.ID, true); err != nil {
		t.Fatal(err)
	}
	var out linkOutcome
	select {
	case out = <-awaited:
	case <-time.After(30 * time.Second):
		t.Fatal("the phone never heard it was linked")
	}
	if out.err != nil || out.s.State != LinkLinked {
		t.Fatalf("phone: %+v %v", out.s, out.err)
	}
	me, _, _ := w.alice.Person()
	p, ok, err := phone.Person()
	if err != nil || !ok || p.Person != me.Person || len(p.Devices) != 2 || p.Address != phone.Address {
		t.Fatalf("phone person %+v %v", p, err)
	}
	if role, _ := phone.Role(); role != "person" {
		t.Fatalf("role %q", role)
	}
	// The code is used up.
	tabletHome := t.TempDir()
	seedFixtureStore(t, tabletHome)
	var he *HubError
	if _, err := JoinAndLink(tctx(t), tabletHome, code, "tablet"); !errors.As(err, &he) || he.Status != http.StatusForbidden {
		t.Fatalf("expected the Hub to refuse the used code, got %v", err)
	}
	runAgent(t, phone)
	if _, err := w.bob.SendConv(tctx(t), conv, ConvOutgoing{Body: "to both of you"}); err != nil {
		t.Fatal(err)
	}
	eventually(t, "bob's message on the phone", func() bool { return strings.Join(convBodies(t, phone, conv), "|") == "in:to both of you" })
	eventually(t, "and on the laptop", func() bool { return strings.Join(convBodies(t, w.alice, conv), "|") == "in:to both of you" })
	sent, err := phone.SendConv(tctx(t), conv, ConvOutgoing{Body: "from my phone"})
	if err != nil || len(sent.Copies) != 2 {
		t.Fatalf("phone reply: %+v %v", sent, err)
	}
	eventually(t, "bob has the phone's answer once", func() bool {
		return strings.Join(convBodies(t, w.bob, conv), "|") == "out:to both of you|in:from my phone"
	})
	eventually(t, "the laptop shows it as alice's own", func() bool {
		msgs, _ := w.alice.ConversationMessages(conv)
		return len(msgs) == 2 && msgs[1].Dir == "out" && msgs[1].Via == phone.Address && msgs[1].Body == "from my phone"
	})
	// Removing the phone from the person revokes it (a link admitted it).
	if err := w.alice.RemoveDevice(tctx(t), phone.Address); err != nil {
		t.Fatal(err)
	}
	if me, _, _ := w.alice.Person(); len(me.Devices) != 1 || me.Seq != 2 {
		t.Fatalf("after removal: %+v", me)
	}
	if err := phone.hub.do(tctx(t), "GET", "/v1/agents", nil, nil); !errors.Is(err, ErrRevoked) {
		t.Fatalf("the removed phone: %v", err)
	}
	if err := w.alice.RemoveDevice(tctx(t), w.alice.Address); err == nil {
		t.Fatal("the last device was removed")
	}
}

// A code whose secret is changed, a refusal, an expired code and a person
// whose devices changed meanwhile never link a device.
func TestDeviceLinkRefusals(t *testing.T) {
	w := newWorld(t, "")
	runAgent(t, w.alice)
	persons(t, w.alice)
	// A damaged secret: the request does not match the offer and uses
	// nothing up.
	o, err := w.alice.NewDeviceLink(tctx(t))
	if err != nil {
		t.Fatal(err)
	}
	forged, _ := protocol.DecodeLinkOffer(o.Code)
	forged.Secret[0] ^= 1
	// Use the same empty store as linkPhone. Schema creation under -race
	// can exhaust the request deadline before the forged offer reaches the Hub.
	forgedHome := t.TempDir()
	seedFixtureStore(t, forgedHome)
	forgedDevice, err := JoinAndLink(tctx(t), forgedHome, forged.Encode(), "forged")
	if err != nil {
		t.Fatal(err)
	}
	forgedDevice.Close() // the caller owns the agent JoinAndLink opens (its database stays open until closed)
	time.Sleep(500 * time.Millisecond)
	if links, _ := w.alice.PendingLinks(); len(links) != 0 {
		t.Fatalf("a forged request was taken: %+v", links)
	}
	// Refused: the device hears it.
	phone, awaited, _ := linkPhone(t, w.alice, "refused")
	req := pendingLink(t, w.alice)
	if err := w.alice.DecideLink(tctx(t), req.ID, false); err != nil {
		t.Fatal(err)
	}
	if out := <-awaited; !errors.Is(out.err, ErrLinkRefused) || out.s.State != LinkRefused {
		t.Fatalf("refused phone: %+v %v", out.s, out.err)
	}
	if _, ok, _ := phone.Person(); ok {
		t.Fatal("a refused device has a person")
	}
	// Expired before the decision.
	_, _, _ = linkPhone(t, w.alice, "late")
	req = pendingLink(t, w.alice)
	w.alice.store.db.Exec(`UPDATE device_links SET expires = ? WHERE offer = ?`, time.Now().Unix()-1, req.ID)
	if err := w.alice.DecideLink(tctx(t), req.ID, true); !errors.Is(err, ErrLinkExpired) {
		t.Fatalf("an expired request: %v", err)
	}
	// The person's devices changed meanwhile: stale, never a competing step.
	_, _, _ = linkPhone(t, w.alice, "stale")
	req = pendingLink(t, w.alice)
	relabel(t, w.alice, "Alice again")
	if err := w.alice.DecideLink(tctx(t), req.ID, true); !errors.Is(err, ErrLinkStale) {
		t.Fatalf("a stale request: %v", err)
	}
	me, _, _ := w.alice.Person()
	if len(me.Devices) != 1 {
		t.Fatalf("devices %+v", me.Devices)
	}
}

// T4: a standalone service is enrolled without a person; it never becomes
// one by itself, and a DM with it is refused (it is reached as itself).
func TestServiceStaysStandalone(t *testing.T) {
	w := newWorld(t, "")
	persons(t, w.alice)
	if role, err := w.bob.Role(); role != "" || err != nil {
		t.Fatalf("role before a choice %q %v", role, err)
	}
	if err := w.bob.SetService(); err != nil {
		t.Fatal(err)
	}
	if role, err := w.bob.Role(); role != "service" || err != nil {
		t.Fatalf("role %q %v", role, err)
	}
	if _, err := w.bob.CreatePerson(tctx(t), "Bob"); !errors.Is(err, ErrService) {
		t.Fatalf("a service made a person: %v", err)
	}
	if _, err := w.alice.CreateDM(tctx(t), w.bob.Address); !errors.Is(err, ErrNoPerson) {
		t.Fatalf("a DM with a service: %v", err)
	}
	if err := w.alice.SetService(); err == nil {
		t.Fatal("a person's device became a service")
	}
}

// A device waiting for its link approval is set up by that approval only:
// it creates no second person (its daemon then froze on the approval, for
// good) and does not become a service; approved, it is its person's device.
func TestPendingDeviceCreatesNoPersonOrService(t *testing.T) {
	w := newWorld(t, "")
	runAgent(t, w.alice)
	persons(t, w.alice)
	watch, awaited, _ := linkPhone(t, w.alice, "watch")
	if _, err := watch.CreatePerson(tctx(t), "Watch"); !errors.Is(err, ErrLinkWaiting) {
		t.Fatalf("a pending device created a person: %v", err)
	}
	if err := watch.SetService(); !errors.Is(err, ErrLinkWaiting) {
		t.Fatalf("a pending device became a service: %v", err)
	}
	if _, ok, err := watch.Person(); err != nil || ok {
		t.Fatalf("pending device's person: %v %v", ok, err)
	}
	if role, err := watch.Role(); err != nil || role != "" {
		t.Fatalf("pending device's role %q %v", role, err)
	}
	req := pendingLink(t, w.alice)
	if err := w.alice.DecideLink(tctx(t), req.ID, true); err != nil {
		t.Fatal(err)
	}
	if out := <-awaited; out.err != nil || out.s.State != LinkLinked {
		t.Fatalf("link %+v %v", out.s, out.err)
	}
	mine, _, _ := w.alice.Person()
	if p, ok, err := watch.Person(); err != nil || !ok || p.Person != mine.Person {
		t.Fatalf("linked device's person %+v %v %v", p, ok, err)
	}
}

// A link that completes between the two checks of CreatePerson or
// SetService still refuses them: the daemon pins the person before it marks
// the link linked, so the link is read first and a device that no longer
// waits already shows its person.
func TestPendingDeviceSetupRacesLinkCompletion(t *testing.T) {
	for _, what := range []string{"person", "service"} {
		t.Run(what, func(t *testing.T) {
			w := newWorld(t, "")
			runAgent(t, w.alice)
			persons(t, w.alice)
			watch, awaited, _ := linkPhone(t, w.alice, "watch")
			var once sync.Once
			approve := func() {
				once.Do(func() {
					req := pendingLink(t, w.alice)
					if err := w.alice.DecideLink(tctx(t), req.ID, true); err != nil {
						t.Error(err)
						return
					}
					if out := <-awaited; out.err != nil || out.s.State != LinkLinked {
						t.Errorf("link %+v %v", out.s, out.err)
					}
				})
			}
			betweenSetupChecks = approve // the device's daemon finishes the link right then
			t.Cleanup(func() { betweenSetupChecks = func() {} })
			var err error
			if what == "person" {
				_, err = watch.CreatePerson(tctx(t), "Watch")
			} else {
				err = watch.SetService()
			}
			betweenSetupChecks = func() {}
			approve()
			mine, _, _ := w.alice.Person()
			if p, ok, err := watch.Person(); err != nil || !ok || p.Person != mine.Person {
				t.Fatalf("linked device's person %+v %v %v", p, ok, err)
			}
			role, _ := watch.store.config("role")
			if !errors.Is(err, ErrLinkWaiting) || role == "service" {
				t.Fatalf("set up as a %s while its link completed: %v (role %q)", what, err, role)
			}
		})
	}
}

// A DM the new device starts, with someone its person's other device never
// met, reaches that other device as the person's own conversation.
func TestLinkedDeviceStartsDM(t *testing.T) {
	w := newWorld(t, "")
	runAgent(t, w.alice)
	runAgent(t, w.bob)
	persons(t, w.alice, w.bob)
	phone := linked(t, w.alice)
	conv := newDM(t, phone, w.bob)
	if _, err := phone.SendConv(tctx(t), conv, ConvOutgoing{Body: "from my phone"}); err != nil {
		t.Fatal(err)
	}
	eventually(t, "the laptop to hold the phone's DM as its own", func() bool {
		convs, _ := w.alice.Conversations()
		msgs, _ := w.alice.ConversationMessages(conv)
		return len(convs) == 1 && convs[0].ID == conv && len(msgs) == 1 && msgs[0].Dir == "out" && msgs[0].Via == phone.Address
	})
	eventually(t, "bob has it", func() bool { return strings.Join(convBodies(t, w.bob, conv), "|") == "in:from my phone" })
}

// A device waiting in its daemon hears a refusal: its link ends refused.
func TestDaemonHearsRefusal(t *testing.T) {
	w := newWorld(t, "")
	runAgent(t, w.alice)
	persons(t, w.alice)
	o, err := w.alice.NewDeviceLink(tctx(t))
	if err != nil {
		t.Fatal(err)
	}
	home := t.TempDir()
	seedFixtureStore(t, home)
	tablet, err := JoinAndLink(tctx(t), home, o.Code, "tablet")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { tablet.Close() })
	stop := runAgent(t, tablet)
	req := pendingLink(t, w.alice)
	if err := w.alice.DecideLink(tctx(t), req.ID, false); err != nil {
		t.Fatal(err)
	}
	eventually(t, "the tablet refused", func() bool { return tablet.LinkState().State == LinkRefused })
	stop()
	// The home says so, and its daemon's next run ends at once with the
	// refusal instead of reconnecting forever (the app then offers to
	// start again).
	if s, err := EnrollmentState(home); err != nil || s != EnrollRefused {
		t.Fatalf("a refused device's home: %s %v", s, err)
	}
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	tablet.Logf = t.Logf
	if err := tablet.Run(ctx, RunOptions{}); !errors.Is(err, ErrLinkRefused) || ctx.Err() != nil {
		t.Fatalf("a refused device's daemon: %v (ctx %v)", err, ctx.Err())
	}
}

// HubRole is the relay's word on this installation's role, from its own
// profile only; it is never read off the label in an address, and an
// unreachable relay gives unknown with the error.
func TestHubRole(t *testing.T) {
	w := newWorld(t, "")
	if role, err := w.alice.HubRole(tctx(t)); err != nil || role != protocol.RoleAdmin {
		t.Fatalf("alice (the bootstrap admin): %q %v", role, err)
	}
	if role, err := w.bob.HubRole(tctx(t)); err != nil || role != protocol.RoleMember {
		t.Fatalf("bob (invited as a member): %q %v", role, err)
	}
	// An older relay's profile (no role field), or one with a value this
	// program does not know: unknown, and no error.
	base := w.bob.hub.http.Transport
	for _, body := range []string{`{"sessions":[],"live":false}`, `{"self_role":"owner"}`} {
		w.bob.hub.http.Transport = cannedRT{base, "/profile", body}
		if role, err := w.bob.HubRole(tctx(t)); err != nil || role != HubRoleUnknown {
			t.Fatalf("profile %s: %q %v", body, role, err)
		}
	}
	w.bob.hub.http.Transport = base
	w.hub.Stop()
	if role, err := w.bob.HubRole(tctx(t)); err == nil || role != HubRoleUnknown {
		t.Fatalf("with the relay down: %q %v", role, err)
	}
}

func TestHubRoleDoesNotWaitForMemberPush(t *testing.T) {
	w := newWorld(t, "")
	runAgent(t, w.alice)
	persons(t, w.alice, w.bob)
	phone, awaited, _ := linkPhone(t, w.alice, "role-phone")
	req := pendingLink(t, w.alice)
	if err := w.alice.DecideLink(tctx(t), req.ID, true); err != nil {
		t.Fatal(err)
	}
	if result := <-awaited; result.err != nil {
		t.Fatal(result.err)
	}
	// The phone has a complete discovery snapshot but no running daemon to
	// deliver the next push. Role changes must already be visible at the Hub.
	for _, admin := range []bool{true, false} {
		phone.onMembers([]byte(`{"members":[],"truncated":false}`))
		if _, err := phone.HubRole(tctx(t)); err != nil {
			t.Fatal(err)
		}
		if err := w.alice.SetDeviceAdmin(tctx(t), phone.Address, admin); err != nil {
			t.Fatal(err)
		}
		want := protocol.RoleMember
		if admin {
			want = protocol.RoleAdmin
		}
		if role, err := phone.HubRole(tctx(t)); err != nil || role != want {
			t.Errorf("role before the next member push: %q %v, want %q", role, err, want)
		}
	}
	w.hub.Stop()
	if role, err := phone.HubRole(tctx(t)); err == nil || role != HubRoleUnknown {
		t.Fatalf("cached role with the Hub unreachable: %q %v", role, err)
	}
}

// A phone linked to the admin's person is a member until the person
// grants it the role from the admin device; the grant is only for another
// device of their own person, and a member's grant is refused.
func TestSetDeviceAdmin(t *testing.T) {
	w := newWorld(t, "")
	runAgent(t, w.alice)
	runAgent(t, w.bob)
	persons(t, w.alice, w.bob)
	phone := linked(t, w.alice)
	ctx := tctx(t)
	if role, err := phone.HubRole(ctx); err != nil || role != protocol.RoleMember {
		t.Fatalf("the linked phone before any grant: %q %v", role, err)
	}
	for _, bad := range []string{w.alice.Address, w.bob.Address} {
		if err := w.alice.SetDeviceAdmin(ctx, bad, true); err == nil {
			t.Fatalf("granted %s, not another device of alice's person", bad)
		}
	}
	if err := phone.SetDeviceAdmin(ctx, w.alice.Address, false); err == nil || !strings.Contains(err.Error(), "admin") {
		t.Fatalf("the phone without the role changed alice's: %v", err)
	}
	if err := w.alice.SetDeviceAdmin(ctx, phone.Address, true); err != nil {
		t.Fatal(err)
	}
	if role, err := phone.HubRole(ctx); err != nil || role != protocol.RoleAdmin {
		t.Fatalf("the granted phone: %q %v", role, err)
	}
	if err := w.alice.SetDeviceAdmin(ctx, phone.Address, false); err != nil {
		t.Fatal(err)
	}
	if role, _ := phone.HubRole(ctx); role != protocol.RoleMember {
		t.Fatalf("taken back: %q", role)
	}
	bobPhone := linked(t, w.bob)
	if err := w.bob.SetDeviceAdmin(ctx, bobPhone.Address, true); err == nil || !strings.Contains(err.Error(), "admin") {
		t.Fatalf("a member granted the role: %v", err)
	}
}

// cannedRT answers requests whose path contains match with body (200),
// as an older relay would; everything else goes through.
type cannedRT struct {
	base  http.RoundTripper
	match string
	body  string
}

func (c cannedRT) RoundTrip(r *http.Request) (*http.Response, error) {
	if !strings.Contains(r.URL.Path, c.match) {
		return c.base.RoundTrip(r)
	}
	return &http.Response{StatusCode: 200, Header: http.Header{"Content-Type": {"application/json"}},
		Body: io.NopCloser(strings.NewReader(c.body)), Request: r}, nil
}

// BUG-39a: a Hub admin's revoke of one device of a person shows where it
// matters: trust refuses the revoked key, and a group invitation to that
// person names the revoked device and what its person does about it.
func TestRevokedDeviceRefusedPlainly(t *testing.T) {
	w := newWorld(t, "")
	runAgent(t, w.alice)
	runAgent(t, w.bob)
	persons(t, w.alice, w.bob)
	phone := linked(t, w.bob)
	if err := w.alice.Revoke(tctx(t), phone.Address); err != nil {
		t.Fatal(err)
	}
	if fp, err := w.alice.Trust(tctx(t), phone.Address); err == nil || !strings.Contains(err.Error(), "revoked") {
		t.Fatalf("trusted a revoked device: %q %v", fp, err)
	}
	group, err := w.alice.CreateGroup(tctx(t), "Team")
	if err != nil {
		t.Fatal(err)
	}
	bob, _, err := w.bob.Person()
	if err != nil {
		t.Fatal(err)
	}
	if _, err = w.alice.InviteGroup(tctx(t), group.Root.ID(), bob.Person, nil); err == nil || !strings.Contains(err.Error(), "person remove "+phone.Address) {
		t.Fatalf("invitation to a person with a revoked device: %v", err)
	}
}
