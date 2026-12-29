package client

import (
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"strings"
	"sync"
	"testing"

	"github.com/misunders2d/agentnet/internal/envelope"
	"github.com/misunders2d/agentnet/internal/protocol"
)

// relabel publishes, from a's own device, the next step of its person's
// roster with another label (an honest change) and pins it at a.
func relabel(t *testing.T, a *Agent, label string) {
	t.Helper()
	me, _, err := a.store.selfPerson(a.Address)
	if err != nil {
		t.Fatal(err)
	}
	r := protocol.PersonRoster{Person: me.info.Person, Label: label, Seq: me.info.Seq + 1, Prev: me.info.Roster, Devices: me.roster.Devices, By: a.Self().Fingerprint()}
	r.Sign(a.id.Sign)
	raw, _ := json.Marshal(r)
	if err := a.hub.doBytes(tctx(t), "PUT", "/v1/person", raw, nil); err != nil {
		t.Fatal(err)
	}
	if _, err := a.store.pinChain(r.Person, [][]byte{raw}, a.Self(), false); err != nil {
		t.Fatal(err)
	}
}

// A person's next roster step, named by the member list, is fetched and
// pinned (verified against the step before it); a validly signed other
// step at a pinned seq freezes the person, keeping what was pinned.
func TestRosterStepsFromMemberList(t *testing.T) {
	w := newWorld(t, "")
	persons(t, w.alice, w.bob)
	pub := w.alice.id.Public(w.alice.Address)
	before, err := w.bob.personOfKey(tctx(t), w.alice.Address, pub)
	if err != nil {
		t.Fatal(err)
	}
	relabel(t, w.alice, "Alice (new label)")
	var members protocol.Members
	if err := w.bob.hub.do(tctx(t), "GET", "/v1/agents", nil, &members); err != nil {
		t.Fatal(err)
	}
	data, _ := json.Marshal(members)
	w.bob.onMembers(data)
	w.bob.convSyncByHand(tctx(t))
	got, err := w.bob.personOfKey(tctx(t), w.alice.Address, pub)
	if err != nil || got.info.Person != before.info.Person || got.info.Seq != 1 || got.info.Label != "Alice (new label)" || got.info.State != personPinned {
		t.Fatalf("after the step: %+v %v", got.info, err)
	}
	if !w.bob.store.inChain(before.info.Person, before.info.Roster) {
		t.Fatal("the earlier step left the chain")
	}
	freeze(t, w.bob, w.alice) // alice's key signs another step 1
	got, err = w.bob.personOfKey(tctx(t), w.alice.Address, pub)
	if !errors.Is(err, errPersonConflict) || got.info.Label != "Alice (new label)" || got.info.Seq != 1 {
		t.Fatalf("a verified fork: state=%s %+v %v", got.info.State, got.info, err)
	}
}

// A frozen person freezes the DM: bob can no longer send in it, and a new
// message from alice is held as a conflict, not admitted.
func TestFrozenPersonFreezesDM(t *testing.T) {
	w := newWorld(t, "")
	runAgent(t, w.alice)
	runAgent(t, w.bob)
	persons(t, w.alice, w.bob)
	conv := newDM(t, w.alice, w.bob)
	if _, err := w.alice.SendConv(tctx(t), conv, ConvOutgoing{Body: "hello"}); err != nil {
		t.Fatal(err)
	}
	eventually(t, "bob to pin alice by admitting her message", func() bool { return len(convBodies(t, w.bob, conv)) == 1 })
	freeze(t, w.bob, w.alice)
	if _, err := w.bob.SendConv(tctx(t), conv, ConvOutgoing{Body: "still there?"}); !errors.Is(err, errPersonConflict) {
		t.Fatalf("bob sent into a frozen DM: %v", err)
	}
	s, err := w.alice.SendConv(tctx(t), conv, ConvOutgoing{Body: "after the change"})
	if err != nil {
		t.Fatal(err)
	}
	eventually(t, "alice's new message held as a conflict", func() bool { return heldReason(t, w.bob, s.ID) == reasonConflict })
	if n := len(convBodies(t, w.bob, conv)); n != 1 {
		t.Fatalf("bob's DM holds %d messages after the conflict", n)
	}
}

// Member references the Hub cannot back (another hash at the pinned seq, a
// seq it does not hold), members without one, and members nobody pinned
// change nothing: no conflict is made up and nobody is pinned for being
// listed.
func TestMemberListNeverFabricatesOrPins(t *testing.T) {
	w := newWorld(t, "")
	carol := mustJoin(t, t.TempDir(), w.aliceInvites("carol"), "desk")
	persons(t, w.alice, w.bob, carol)
	pub := w.alice.id.Public(w.alice.Address)
	pinned, err := w.bob.personOfKey(tctx(t), w.alice.Address, pub)
	if err != nil {
		t.Fatal(err)
	}
	var members protocol.Members
	if err := w.bob.hub.do(tctx(t), "GET", "/v1/agents", nil, &members); err != nil {
		t.Fatal(err)
	}
	for _, ref := range []*protocol.PersonRef{
		{ID: pinned.info.Person, Seq: 0, Hash: strings.Repeat("a", 64)},
		{ID: pinned.info.Person, Seq: 7, Hash: strings.Repeat("b", 64)},
		nil,
	} {
		for i := range members.Members {
			if members.Members[i].Address == w.alice.Address {
				members.Members[i].Person = ref
			}
		}
		data, _ := json.Marshal(members)
		w.bob.onMembers(data)
		w.bob.convSyncByHand(tctx(t))
		p, _, _ := w.bob.store.personByAddress(w.alice.Address)
		if p.info.State != personPinned || p.info.Roster != pinned.info.Roster {
			t.Fatalf("reference %+v changed the pinned person: %+v", ref, p.info)
		}
	}
	if _, ok, _ := w.bob.store.personByAddress(carol.Address); ok {
		t.Fatal("a listed member was pinned for being listed")
	}
}

// holdUnknownRoots holds n correctly signed messages from carol whose
// conversation bob cannot prove (not from its creator), all older than
// anything else held.
func holdUnknownRoots(t *testing.T, w *world, carol *Agent, conv string, raw json.RawMessage, n int) {
	t.Helper()
	for i := range n {
		env := craft(t, carol, w.bob, envelope.Inner{ID: fmt.Sprintf("%032x", i+1), Kind: envelope.KindMessage, Body: "unknown root sender",
			Conv: conv, LID: protocol.NewID(), Root: raw})
		if err := w.bob.verifyAndStore(tctx(t), env); err != nil {
			t.Fatal(err)
		}
		if got := heldReason(t, w.bob, env.ID); got != reasonProof {
			t.Fatalf("setup: %s", got)
		}
		w.bob.store.db.Exec(`UPDATE quarantine SET received_at = 0 WHERE id = ?`, env.ID)
	}
}

func setupProofQueue(t *testing.T, n int) (*world, *Agent, envelope.Envelope) {
	t.Helper()
	w := newWorld(t, "")
	stop := runAgent(t, w.bob)
	persons(t, w.alice, w.bob)
	conv := newDM(t, w.alice, w.bob)
	stop()
	carol := mustJoin(t, t.TempDir(), w.aliceInvites("carol"), "desk")
	_, raw := rootOf(t, w.alice, conv)
	for _, a := range []*Agent{w.alice, carol} {
		if _, err := w.bob.sendKey(tctx(t), a.Address); err != nil {
			t.Fatal(err)
		}
	}
	holdUnknownRoots(t, w, carol, conv, raw, n)
	valid := craft(t, w.alice, w.bob, envelope.Inner{Kind: envelope.KindMessage, Body: "proof now available", Conv: conv, LID: protocol.NewID(), Root: raw})
	if err := w.bob.store.holdAs(valid, reasonProof); err != nil {
		t.Fatal(err)
	}
	return w, carol, valid
}

// drain does what a recovery event does in the daemon: the look starts
// from the beginning and continues page by page until it reaches the end
// (the daemon kicks its own next sync; here the loop stands in for that).
// pages counts syncs that moved the look on or ended it; a transient failure
// leaves the look in place and the same page is looked at again (retryProof),
// which counts in repeats.
func drain(t *testing.T, a *Agent) (pages, repeats int) {
	t.Helper()
	at := func() heldLook {
		a.convWork.mu.Lock()
		defer a.convWork.mu.Unlock()
		return a.heldLookNow()
	}
	a.convWork.due(convRetry)
	for a.convWork.bits.Load()&(convRetry|convRetryMore) != 0 {
		before := at()
		a.convSyncByHand(tctx(t))
		if a.convWork.bits.Load()&(convRetry|convRetryMore) != 0 && at() == before {
			repeats++
		} else {
			pages++
		}
		if pages+repeats > 100 {
			t.Fatal("the look at held messages does not end")
		}
	}
	return pages, repeats
}

// R2 as root reproduced it: 50 messages that stay unprovable come first;
// the valid one after them is reached (here within three looks).
func TestProofQueueReachesLaterMessages(t *testing.T) {
	w, _, valid := setupProofQueue(t, 50)
	for range 3 {
		w.bob.retryProof(tctx(t))
	}
	if inboxCount(t, w.bob, "id = ?", valid.ID) != 1 {
		t.Fatal("valid message after 50 unresolved messages never re-examined across three recovery events")
	}
	if n := inboxCount(t, w.bob, `sender = ?`, "carol/desk"); n != 0 {
		t.Fatal("an unprovable message was admitted")
	}
	var held int
	w.bob.store.db.QueryRow(`SELECT count(*) FROM quarantine WHERE reason = ?`, reasonProof).Scan(&held)
	if held != 50 {
		t.Fatalf("%d unprovable messages still held, want 50", held)
	}
}

func TestProofQueueExactPageNeedsNoContinuation(t *testing.T) {
	for _, n := range []int{proofPage - 1, proofPage, proofPage + 1} {
		t.Run(fmt.Sprint(n), func(t *testing.T) {
			w, _, extra := setupProofQueue(t, n)
			a := w.bob
			if _, err := a.store.db.Exec(`DELETE FROM quarantine WHERE id=?`, extra.ID); err != nil {
				t.Fatal(err)
			}
			a.convWork.take()
			kicks := 0
			a.kick = func() { kicks++ }
			a.convWork.due(convRetry)
			wantRounds, wantWrites := 1, int64(0)
			if n > proofPage {
				wantRounds, wantWrites = 2, 2
			}
			before, ok := a.store.rowChanges()
			if !ok {
				t.Fatal("read initial write count")
			}
			rounds := 0
			for a.convWork.bits.Load()&(convRetry|convRetryMore) != 0 && rounds < 3 {
				a.convSyncByHand(tctx(t))
				rounds++
			}
			after, ok := a.store.rowChanges()
			if !ok || rounds != wantRounds || kicks != wantRounds-1 || after-before != wantWrites || a.convWork.bits.Load()&(convRetry|convRetryMore) != 0 {
				t.Fatalf("proof rounds=%d, continuation kicks=%d, writes=%d; want %d, %d, %d and no pending proof work",
					rounds, kicks, after-before, wantRounds, wantRounds-1, wantWrites)
			}
			var held int
			if err := a.store.db.QueryRow(`SELECT count(*) FROM quarantine WHERE reason=?`, reasonProof).Scan(&held); err != nil || held != n {
				t.Fatalf("proof rows retained=%d, want %d (%v)", held, n, err)
			}
		})
	}
}

// One page of the look asks the Hub about each device and person once. Fifty
// rows of one departed guest asked the same fifty times, 24 s on a relay
// 0.2 s away, while a new message waited behind them.
func TestProofQueueAsksTheHubOncePerPage(t *testing.T) {
	w, _, _ := setupProofQueue(t, proofPage)
	asked := map[string]int{}
	var mu sync.Mutex
	next := w.bob.hub.http.Transport
	w.bob.hub.http.Transport = roundTripFunc(func(r *http.Request) (*http.Response, error) {
		mu.Lock()
		asked[r.Method+" "+r.URL.Path]++
		mu.Unlock()
		return next.RoundTrip(r)
	})
	w.bob.retryProof(tctx(t))
	mu.Lock()
	defer mu.Unlock()
	if len(asked) == 0 {
		t.Fatal("the page asked the Hub nothing: this proves nothing")
	}
	for path, n := range asked {
		if n > proofPage/5 { // once; again only when the answer is older than roundTripFresh
			t.Errorf("%s asked %d times for one page", path, n)
		}
	}
}

// The place of a look at held messages is this pass's own note: saving it page
// by page must not wake every other pass (one laptop with 50 rows held for good
// ran all of them three times on each wake). It still survives a restart.
func TestHeldLookPlaceWakesNothing(t *testing.T) {
	w, _, _ := setupProofQueue(t, 0)
	b := w.bob
	before, _ := b.ViewChanges()
	b.convWork.mu.Lock()
	b.setHeldLook(heldLook{At: 7, ID: "row", Again: true})
	b.convWork.mu.Unlock()
	if after, _ := b.ViewChanges(); after != before {
		t.Errorf("saving the place told of a change: %+v, was %+v", after, before)
	}
	var kept heldLook
	if raw, err := b.store.config(heldLookKey); err != nil || json.Unmarshal([]byte(raw), &kept) != nil || kept != b.convWork.look {
		t.Fatalf("the place was not kept: %+v (%v)", kept, err)
	}
}

// One recovery event reaches every held message, a page per sync, even
// past many unprovable ones; after a restart part-way, the next event
// starts over and still gets there.
func TestProofQueueOneEventAndRestart(t *testing.T) {
	t.Parallel()
	w, _, valid := setupProofQueue(t, 130)
	if pages, repeats := drain(t, w.bob); pages != 3 || inboxCount(t, w.bob, "id = ?", valid.ID) != 1 {
		t.Fatalf("one event: %d pages (%d repeated after a transient failure), valid admitted %v", pages, repeats, inboxCount(t, w.bob, "id = ?", valid.ID) == 1)
	}

	w2, _, valid2 := setupProofQueue(t, 130)
	w2.bob.convWork.due(convRetry)
	w2.bob.convSyncByHand(tctx(t)) // the first page only, then the daemon stops
	w2.bob.Close()
	again, err := Open(w2.bobHome)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { again.Close() })
	again.Logf = t.Logf
	drain(t, again)
	if inboxCount(t, again, "id = ?", valid2.ID) != 1 {
		t.Fatal("after a restart the valid message was not reached")
	}
	var held int
	again.store.db.QueryRow(`SELECT count(*) FROM quarantine WHERE reason = ?`, reasonProof).Scan(&held)
	if held != 130 {
		t.Fatalf("%d unprovable messages still held, want 130", held)
	}
}

// A transient Hub failure while a page is looked at keeps the look in place:
// that page is looked at again, the look still ends after the same three
// pages and reaches the valid message (Windows CI saw one such extra sync).
func TestProofQueueTransientRepeatsOnePage(t *testing.T) {
	t.Parallel()
	w, _, valid := setupProofQueue(t, 130)
	f := injectFaults(w.bob)
	f.addAfter("GET", "/v1/agents/", 3, 1, false)
	pages, repeats := drain(t, w.bob)
	f.mu.Lock()
	unused := f.rules[0].times
	f.mu.Unlock()
	if unused != 0 || pages != 3 || repeats != 1 || inboxCount(t, w.bob, "id = ?", valid.ID) != 1 {
		t.Fatalf("one transient failure: fault unused %d, %d pages, %d repeated, valid admitted %v", unused, pages, repeats, inboxCount(t, w.bob, "id = ?", valid.ID) == 1)
	}
}
