package client

import (
	"context"
	"encoding/json"
	"net/http"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/misunders2d/agentnet/internal/envelope"
	"github.com/misunders2d/agentnet/internal/protocol"
)

// sendRelayAway is how far away the relay is while a send is measured.
const sendRelayAway = 100 * time.Millisecond

// warmSend sends twice, until no member list came meanwhile (each list drops
// what is cached), and returns what a asked the Hub for the second one and
// how long it took with the Hub sendRelayAway.
func warmSend(t *testing.T, w *world, a *Agent, send func() ConvSent) (ConvSent, []string, time.Duration) {
	t.Helper()
	defer w.hub.SetHold(nil)
	for range 20 {
		at := a.MemberView().At
		w.hub.SetHold(nil)
		send()
		asksNothing(t, w, a) // its receipts and background work
		w.hub.SetHold(func(r *http.Request) {
			if r.Header.Get(protocol.HeaderAgent) == a.Address {
				time.Sleep(sendRelayAway)
			}
		})
		before, started := len(w.hub.Requests()), time.Now()
		sent := send()
		took := time.Since(started)
		var asked []string
		for _, r := range w.hub.Requests()[before:] {
			if r, own := strings.CutPrefix(r, a.Address+" "); own {
				asked = append(asked, r)
			}
		}
		if v := a.MemberView(); v.Current && v.At.Equal(at) {
			return sent, asked, took
		}
	}
	t.Fatal("member lists kept arriving")
	return ConvSent{}, nil, 0
}

// asksNothing waits until a has asked the Hub nothing for a second. A fixed wait let
// a slow machine's leftovers from the setup count as the measured send's.
func asksNothing(t *testing.T, w *world, a *Agent) {
	t.Helper()
	asked := func() (n int) {
		for _, r := range w.hub.Requests() {
			if strings.HasPrefix(r, a.Address+" ") {
				n++
			}
		}
		return n
	}
	n, since, from := asked(), time.Now(), time.Now()
	for time.Since(since) < time.Second {
		if time.Since(from) > 30*time.Second {
			t.Fatal("the agent kept asking the Hub with nothing to do")
		}
		time.Sleep(20 * time.Millisecond)
		if now := asked(); now != n {
			n, since = now, time.Now()
		}
	}
}

// wantOneTrip: the send asked nothing first, and every copy is with the Hub.
func wantOneTrip(t *testing.T, a *Agent, sent ConvSent, asked []string, took time.Duration) {
	t.Helper()
	posts := 0
	for _, r := range asked {
		if strings.HasPrefix(r, "GET /v1/persons/") || strings.HasPrefix(r, "GET /v1/agents/") || r == "GET /v1/version" {
			t.Errorf("a warm send asked %s", r)
		}
		if r == "POST /v1/messages" {
			posts++
		}
	}
	t.Logf("%d requests, %v to custody: %v", len(asked), took.Round(time.Millisecond), asked)
	if posts < len(sent.Copies) { // this device's other messages may go meanwhile
		t.Errorf("%d of %d copies posted", posts, len(sent.Copies))
	}
	for _, c := range sent.Copies {
		if c.State != protocol.StateCustody && c.State != protocol.StateDelivered {
			t.Errorf("copy for %s: %s", c.To, c.State)
		}
	}
}

// With the push stream's member list current, a send asks the Hub nothing
// first: its copies are its only requests, one round trip. Before, the same
// three sends each made three in a row (rosters, keys, the message).
func TestSendCurrencyWarmDM(t *testing.T) {
	w := newWorld(t, "")
	persons(t, w.alice, w.bob)
	runAgent(t, w.alice)
	runAgent(t, w.bob)
	waitNamedAgentCaps(t, w.alice)
	conv := newDM(t, w.alice, w.bob)
	sent, asked, took := warmSend(t, w, w.alice, func() ConvSent {
		s, err := w.alice.SendConv(tctx(t), conv, ConvOutgoing{Body: "warm"})
		if err != nil {
			t.Fatal(err)
		}
		return s
	})
	wantOneTrip(t, w.alice, sent, asked, took)
}

func TestSendCurrencyWarmGroup(t *testing.T) {
	w, _, p, _ := groupTurnsFixture(t)
	sent, asked, took := warmSend(t, w, w.alice, func() ConvSent {
		s, err := w.alice.SendConv(tctx(t), p.State.Conv, ConvOutgoing{Body: "warm"})
		if err != nil {
			t.Fatal(err)
		}
		return s
	})
	wantOneTrip(t, w.alice, sent, asked, took)
}

// An ask in the one person's room of their three devices; and it reads as
// delivered once its target has it, whatever their other device says.
func TestSendCurrencyWarmAsk(t *testing.T) {
	w := newWorld(t, "")
	persons(t, w.alice)
	runAgent(t, w.alice)
	publishGroupFixtureCaps(t, w.alice, true)
	conv, err := w.alice.MyAgentsRoom(tctx(t))
	if err != nil {
		t.Fatal(err)
	}
	var devices []*Agent
	var stops []func()
	for _, name := range []string{"phone", "tablet"} {
		device, awaited, _ := linkPhone(t, w.alice, name)
		if err := w.alice.DecideLink(tctx(t), pendingLink(t, w.alice).ID, true); err != nil {
			t.Fatal(err)
		}
		if out := <-awaited; out.err != nil {
			t.Fatal(out.err)
		}
		devices, stops = append(devices, device), append(stops, runAgent(t, device))
	}
	host := devices[0]
	publishGroupFixtureCaps(t, host, true)
	Harnesses["currencynone"] = harness{bin: filepath.Join(t.TempDir(), "missing"), question: []string{"--q"}, task: []string{"--t"}, stdin: true}
	t.Cleanup(func() { delete(Harnesses, "currencynone") })
	named, err := host.CreateLocalAgent("Pi", Responder{Harness: "currencynone", Dir: t.TempDir()})
	if err != nil {
		t.Fatal(err)
	}
	if err = host.PublishAgentCatalog(tctx(t)); err != nil {
		t.Fatal(err)
	}
	p, err := w.alice.InviteNamedAgent(tctx(t), conv, host.Address, named.ID, nil, nil, "")
	if err != nil {
		t.Fatal(err)
	}
	eventually(t, "agent joined", func() bool { return pollState(t, w.alice, p.PID).Claimable() })
	for _, stop := range stops { // nothing comes back from them
		stop()
	}
	sent, asked, took := warmSend(t, w, w.alice, func() ConvSent {
		s, err := w.alice.AskAgent(tctx(t), p.PID, envelope.KindQuestion, "warm?")
		if err != nil {
			t.Fatal(err)
		}
		return s
	})
	wantOneTrip(t, w.alice, sent, asked, took)

	delivery := func(address string) (string, string) {
		m, n := convMsg(t, w.alice, conv, func(m ConvMessage) bool { return m.LID == sent.LID })
		i := slices.IndexFunc(m.Copies, func(c ConvCopy) bool { return c.To == address })
		if n != 1 || i < 0 {
			t.Fatalf("%d messages, copies %+v", n, m.Copies)
		}
		return m.Delivery, m.Copies[i].State
	}
	runAgent(t, devices[1])
	eventually(t, "the tablet has it", func() bool {
		_, state := delivery(devices[1].Address)
		return state == protocol.StateDelivered
	})
	if got, state := delivery(host.Address); got != protocol.StateCustody || state != protocol.StateCustody {
		t.Fatalf("delivery %q with the host's copy in %q", got, state)
	}
	runAgent(t, host)
	eventually(t, "the host has it", func() bool {
		got, _ := delivery(host.Address)
		return got == protocol.StateDelivered
	})
}

// What the stream said stops counting at once when the stream is gone, the
// list is incomplete or unreadable, or a roster pinned here is not the one
// it names; a send then asks the Hub as before.
func TestSendCurrencyEnds(t *testing.T) {
	w := newWorld(t, "") // alice runs no daemon: lists are injected as the stream delivers them
	persons(t, w.alice, w.bob)
	runAgent(t, w.bob)
	a, conv := w.alice, newDM(t, w.alice, w.bob)
	me, _, err := a.store.selfPerson(a.Address)
	if err != nil {
		t.Fatal(err)
	}
	peer, _, err := a.store.personByAddress(w.bob.Address)
	if err != nil {
		t.Fatal(err)
	}
	fp := w.bob.Self().Fingerprint()
	list := func(change func(*protocol.Members)) {
		t.Helper()
		m, err := a.Members(tctx(t))
		if err != nil {
			t.Fatal(err)
		}
		if change != nil {
			change(&m)
		}
		raw, _ := json.Marshal(m)
		a.onMembers(raw)
	}
	listed := func(what string, own, other, key bool) {
		t.Helper()
		if o, p, k := a.listedPerson(me.info.Person), a.listedPerson(peer.info.Person), a.listedKey(w.bob.Address, fp); o != own || p != other || k != key {
			t.Fatalf("%s: own roster %t, bob's %t, bob's key %t; want %t %t %t", what, o, p, k, own, other, key)
		}
	}
	asks := func(what string, want ...string) {
		t.Helper()
		before := len(w.hub.Requests())
		if _, err := a.SendConv(tctx(t), conv, ConvOutgoing{Body: what}); err != nil {
			t.Fatalf("%s: %v", what, err)
		}
		var got []string
		for _, r := range w.hub.Requests()[before:] {
			r, own := strings.CutPrefix(r, a.Address+" GET ")
			if own && (strings.HasPrefix(r, "/v1/persons/") || strings.HasPrefix(r, "/v1/agents/") && !strings.HasSuffix(r, "/profile")) {
				got = append(got, r)
			}
		}
		slices.Sort(got)
		slices.Sort(want)
		if !slices.Equal(got, want) {
			t.Fatalf("%s: asked %v, want %v", what, got, want)
		}
	}
	key := "/v1/agents/" + w.bob.Address
	chain := func(p personRow) string { return "/v1/persons/" + p.info.Person + "/chain" }

	listed("no stream", false, false, false)
	asks("no stream", chain(me), chain(peer), key)
	list(nil)
	listed("current", true, true, true)
	asks("current")
	if a.listedKey(w.bob.Address, a.Self().Fingerprint()) || a.listedKey("carol/desk", fp) || a.listedPerson(protocol.NewID()) {
		t.Fatal("an unlisted key or person counts")
	}
	for what, end := range map[string]func(){
		"disconnected":    a.membersDisconnected,
		"network changed": a.NetworkChanged,
		"unreadable":      func() { a.onMembers([]byte(`{"members":`)) },
		"truncated":       func() { list(func(m *protocol.Members) { m.Truncated = true }) },
		"an older Hub's":  func() { listMembers(t, a, nil, a.Address, w.bob.Address) },
	} {
		list(nil)
		listed("before "+what, true, true, true)
		end()
		listed(what, false, false, false)
		asks(what, chain(me), chain(peer), key)
	}

	list(func(m *protocol.Members) { // two steps named for one person
		ref := *m.Members[slices.IndexFunc(m.Members, func(e protocol.Member) bool { return e.Address == w.bob.Address })].Person
		ref.Hash = strings.Repeat("0", len(ref.Hash))
		m.Members = append(m.Members, protocol.Member{Address: "bob/other", Presence: protocol.PresenceOffline, Joined: 1, Person: &ref})
	})
	listed("two steps named", true, false, false)

	// A new step of this person's roster, pinned here as it is published.
	list(nil)
	label := "Alice"
	if _, err := a.changePersonProfile(tctx(t), &label, nil); err != nil {
		t.Fatal(err)
	}
	listed("own new roster", false, true, true)
	asks("own new roster", chain(me))
	list(nil)
	listed("own new roster listed", true, true, true)

	// A new step of bob's, known here by the list.
	label = "Bob"
	if _, err := w.bob.changePersonProfile(tctx(t), &label, nil); err != nil {
		t.Fatal(err)
	}
	list(nil)
	listed("bob's new roster listed", true, false, false)
	asks("bob's new roster listed", chain(peer))
	listed("bob's new roster pinned", true, true, true)

	if _, err := a.store.db.Exec(`UPDATE persons SET state=? WHERE person=?`, personConflict, peer.info.Person); err != nil {
		t.Fatal(err)
	}
	listed("bob frozen", true, false, false)
}

// A revoked device leaves the list the Hub pushes, and gets no copy.
func TestSendCurrencyRevokedDevice(t *testing.T) {
	w, carol, p, _ := groupTurnsFixture(t)
	a, fp := w.alice, carol.Self().Fingerprint()
	eventually(t, "carol listed", func() bool { return a.listedKey(carol.Address, fp) })
	if err := a.Revoke(tctx(t), carol.Address); err != nil {
		t.Fatal(err)
	}
	eventually(t, "carol not listed", func() bool { return !a.listedKey(carol.Address, fp) })
	sent, err := a.SendConv(tctx(t), p.State.Conv, ConvOutgoing{Body: "not for carol"})
	if err != nil {
		t.Fatal(err)
	}
	for _, c := range sent.Copies {
		if c.To == carol.Address && !c.NotSent {
			t.Fatalf("a revoked device was sent a copy: %+v", c)
		}
	}
	if !slices.ContainsFunc(sent.Copies, func(c ConvCopy) bool { return c.To == w.bob.Address && !c.NotSent }) {
		t.Fatalf("bob got no copy: %+v", sent.Copies)
	}
}

// Governing a group asks the Hub for every roster, whatever the list says.
func TestSendCurrencyGovernanceStaysLive(t *testing.T) {
	w, _, p, _ := groupTurnsFixture(t)
	a, bob := w.alice, w.bob.Address
	row, _, err := a.store.personByAddress(bob)
	if err != nil {
		t.Fatal(err)
	}
	for what, govern := range map[string]func() error{
		"rename":  func() error { _, err := a.RenameGroup(tctx(t), p.State.Conv, "Renamed"); return err },
		"promote": func() error { _, err := a.PromoteGroupMember(tctx(t), p.State.Conv, row.info.Person); return err },
	} {
		for _, m := range p.State.Members {
			eventually(t, "every member listed", func() bool { return a.listedPerson(m.Person) })
		}
		before := len(w.hub.Requests())
		if err := govern(); err != nil {
			t.Fatalf("%s: %v", what, err)
		}
		asked := w.hub.Requests()[before:]
		for _, m := range p.State.Members {
			if !slices.Contains(asked, a.Address+" GET /v1/persons/"+m.Person+"/chain") {
				t.Errorf("%s did not ask for the roster of %s", what, m.Person)
			}
		}
	}
}

// A changed network reconnects the stream, and its new list counts again.
func TestNetworkChangedSendCurrency(t *testing.T) {
	w := newWorld(t, "")
	persons(t, w.alice)
	a := w.alice
	me, _, err := a.store.selfPerson(a.Address)
	if err != nil {
		t.Fatal(err)
	}
	runAgent(t, a)
	eventually(t, "listed", func() bool { return a.listedPerson(me.info.Person) })
	at := a.MemberView().At
	a.NetworkChanged()
	eventually(t, "listed again", func() bool { return a.MemberView().At.After(at) && a.listedPerson(me.info.Person) })
}

// Reacting, editing, deleting a message, and clearing a chat share the same
// stream-currency fast path: 0 roster/key/profile GETs when warm.
func TestSendCurrencyWarmInteractions(t *testing.T) {
	w := newWorld(t, "")
	persons(t, w.alice, w.bob)
	runAgent(t, w.alice)
	runAgent(t, w.bob)
	waitNamedAgentCaps(t, w.alice)
	conv := newDM(t, w.alice, w.bob)
	// Warm the stream caches (member list + bob's profile + relay features) with one turn.
	base, err := w.alice.SendConv(tctx(t), conv, ConvOutgoing{Body: "target"})
	if err != nil {
		t.Fatal(err)
	}
	time.Sleep(200 * time.Millisecond)
	ref := ControlRef{Conv: conv, ID: base.LID, Fingerprint: w.alice.Self().Fingerprint()}
	checkNoGETs := func(name string, act func() error) {
		t.Helper()
		for range 20 {
			at := w.alice.MemberView().At
			before := len(w.hub.Requests())
			if err := act(); err != nil {
				t.Fatalf("%s: %v", name, err)
			}
			var asked []string
			for _, r := range w.hub.Requests()[before:] {
				if r, own := strings.CutPrefix(r, w.alice.Address+" "); own {
					asked = append(asked, r)
				}
			}
			if v := w.alice.MemberView(); v.Current && v.At.Equal(at) {
				posts := 0
				for _, r := range asked {
					if strings.HasPrefix(r, "GET /v1/persons/") || strings.HasPrefix(r, "GET /v1/agents/") || r == "GET /v1/version" {
						t.Errorf("%s: warm interaction asked %s", name, r)
					}
					if r == "POST /v1/messages" {
						posts++
					}
				}
				if posts == 0 {
					t.Errorf("%s: expected at least one POST /v1/messages, got %v", name, asked)
				}
				return
			}
			time.Sleep(50 * time.Millisecond)
		}
		t.Fatalf("%s: member lists kept arriving", name)
	}
	checkNoGETs("react", func() error {
		_, err := w.alice.React(tctx(t), ref, "👍", false)
		return err
	})
	checkNoGETs("edit", func() error {
		_, err := w.alice.Revise(tctx(t), ref, "edited target")
		return err
	})
	checkNoGETs("delete", func() error {
		_, err := w.alice.Retract(tctx(t), ref, "")
		return err
	})
	// Admission/receive contexts and explicit live proofs always ask the Hub directory.
	before := len(w.hub.Requests())
	if _, err := w.alice.sendKeyLive(tctx(t), w.bob.Address); err != nil {
		t.Fatal(err)
	}
	if _, err := w.alice.sendKey(context.WithValue(tctx(t), relayIngressKey{}, struct{}{}), w.bob.Address); err != nil {
		t.Fatal(err)
	}
	dirHits := 0
	for _, r := range w.hub.Requests()[before:] {
		if r == w.alice.Address+" GET /v1/agents/"+w.bob.Address {
			dirHits++
		}
	}
	if dirHits != 2 {
		t.Fatalf("admission/live sendKey made %d directory GETs, want 2", dirHits)
	}
}
