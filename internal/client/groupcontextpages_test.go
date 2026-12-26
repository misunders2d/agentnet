package client

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"reflect"
	"strings"
	"testing"

	"github.com/misunders2d/agentnet/internal/envelope"
	"github.com/misunders2d/agentnet/internal/protocol"
)

// A room keeps the records of every agent it ever had. Past one carrier they
// go out in pages, each within the bound and with every agent's records whole.
func TestGroupContextPagesFitTheBound(t *testing.T) {
	packet := GroupContext{Root: protocol.ConvRoot{Kind: protocol.ConvKindGroup}, State: protocol.GroupState{Conv: "synthetic", Seq: 3}}
	var events []protocol.ParticipationEvent
	for pid := range 400 {
		for _, kind := range []string{protocol.EventInvite, protocol.EventAccept, protocol.EventDismiss} {
			events = append(events, protocol.ParticipationEvent{Conv: "synthetic", PID: fmt.Sprint(pid), Type: kind, Note: strings.Repeat("n", 300)})
		}
	}
	pages, err := groupContextPages(packet, events, protocol.MaxGroupState)
	if err != nil {
		t.Fatal(err)
	}
	if len(pages) < 2 {
		t.Fatalf("%d records fit %d page", len(events), len(pages))
	}
	var got []protocol.ParticipationEvent
	owner := map[string]int{}
	for i, raw := range pages {
		if len(raw) > protocol.MaxGroupState {
			t.Fatalf("page %d holds %d bytes", i, len(raw))
		}
		var page GroupContext
		if err = json.Unmarshal(raw, &page); err != nil {
			t.Fatal(err)
		}
		if page.State.Hash() != packet.State.Hash() {
			t.Fatalf("page %d carries another state", i)
		}
		for _, ev := range page.Memberships {
			if at, ok := owner[ev.PID]; ok && at != i {
				t.Fatalf("agent %s split over pages %d and %d", ev.PID, at, i)
			}
			owner[ev.PID] = i
		}
		got = append(got, page.Memberships...)
	}
	if !reflect.DeepEqual(got, events) {
		t.Fatal("pages lost, repeated or reordered records")
	}

	// Within the bound nothing changes: one page, the same bytes as before.
	packet.Memberships = events[:6]
	want, _ := json.Marshal(packet)
	if pages, err = groupContextPages(packet, events[:6], len(want)); err != nil || len(pages) != 1 || string(pages[0]) != string(want) {
		t.Fatalf("records that fit exactly: %d pages %v", len(pages), err)
	}
	if pages, err = groupContextPages(packet, events[:6], len(want)-1); err != nil || len(pages) != 2 {
		t.Fatalf("records one byte over: %d pages %v", len(pages), err)
	}
	if pages, err = groupContextPages(packet, nil, protocol.MaxGroupState); err != nil || len(pages) != 1 {
		t.Fatalf("a room without agents: %d pages %v", len(pages), err)
	}
	if _, err = groupContextPages(packet, events[:3], 700); err == nil {
		t.Fatal("one agent's records past the bound were sent")
	}
}

// A member who joins a room whose agents need several pages learns them all.
func TestLateJoinerLearnsAgentsFromEveryPage(t *testing.T) {
	installAgentStub(t)
	w, _, packet, _ := groupTurnsFixture(t)
	conv := packet.State.Conv
	first := p6Member(t, w.alice, w.bob, conv)
	second := p6Member(t, w.alice, w.alice, conv)
	dave := proofReader(t, w, "dave")
	runAgent(t, dave)
	publishGroupFixtureCaps(t, dave, true)

	// Room for either agent's records beside the state, never for both.
	memberships, err := roomMembershipProof(w.alice.store.db, packet)
	if err != nil {
		t.Fatal(err)
	}
	whole := packet
	whole.Proof, whole.Memberships = nil, memberships
	raw, _ := json.Marshal(whole)
	old := groupContextPageBound
	t.Cleanup(func() { groupContextPageBound = old })
	groupContextPageBound = len(raw) // Dave's own admission no longer fits beside both
	groupInteractionRejoin(t, w.alice, dave, packet)

	var copies int
	if err = w.alice.store.db.QueryRow(`SELECT count(*) FROM outbox WHERE conv=? AND recipient=? AND sub=?`, conv, dave.Address, envelope.SubGroupContext).Scan(&copies); err != nil || copies != 2 {
		t.Fatalf("context pages for the late member: %d %v", copies, err)
	}
	for _, pid := range []string{first.PID, second.PID} {
		eventually(t, "late member knows every agent", func() bool {
			p, e := dave.Participation(pid)
			return e == nil && p.Member && p.Claimable()
		})
	}
	// The same page lost twice: two copies of the other one never stand for it.
	next, err := w.alice.GroupContext(conv)
	if err != nil {
		t.Fatal(err)
	}
	payloads, err := groupDeliveryPayloads(w.alice.store.db, next)
	if err != nil {
		t.Fatal(err)
	}
	present := func() bool {
		t.Helper()
		ok, e := w.alice.groupHistoryBatchPresent(w.alice.store.db, dave.Self(), next, payloads)
		if e != nil {
			t.Fatal(e)
		}
		return ok
	}
	if !present() {
		t.Fatal("the sent pages are not recognised")
	}
	lost := sha256.Sum256(payloads[len(payloads)-1].raw)
	for attempt := range 2 {
		if _, err = w.alice.store.db.Exec(`UPDATE outbox SET state='expired' WHERE recipient=? AND id IN (SELECT message_id FROM sent_attachments WHERE sha256=?)`, dave.Address, hex.EncodeToString(lost[:])); err != nil {
			t.Fatal(err)
		}
		if present() {
			t.Fatalf("attempt %d: a lost page counts as sent", attempt)
		}
		again, e := w.alice.groupDeliveryTo(tctx(t), next, payloads, dave.Self())
		if e != nil {
			t.Fatal(e)
		}
		if e = w.alice.store.addConvOutbox(again, envelope.Inner{}, nil, ""); e != nil {
			t.Fatal(e)
		}
		if !present() {
			t.Fatalf("attempt %d: the pages sent again are not recognised", attempt)
		}
	}
}
