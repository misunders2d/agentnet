package client

import (
	"database/sql"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"slices"
	"strings"
	"sync"
	"testing"

	"github.com/misunders2d/agentnet/internal/envelope"
	"github.com/misunders2d/agentnet/internal/identity"
	"github.com/misunders2d/agentnet/internal/protocol"
)

// MEL-937: a newly linked device must admit a group-context whose
// packet.Memberships contains historical events signed by a now-removed/revoked
// device, verifying each event against its exact authenticated person_chain
// step ev.Author.Roster without granting the removed device any current
// authority or future access.
func TestRoomMembershipHistoricalRemovedDevice(t *testing.T) {
	w, a, old, packet := groupHistoryLinkedFixture(t)
	conv := packet.State.Conv
	stopA := runAgent(t, a)
	defer stopA()
	stopOld := runAgent(t, old)
	publishGroupFixtureCaps(t, old, true)
	groupGovernanceAwait(t, packet, old)

	// 1. Old own device invites a member agent (Bob) and Bob accepts.
	memberPart := p6Member(t, old, w.bob, conv)
	eventually(t, "alice sees active member agent invited by old device", func() bool {
		return stateAt(t, a, memberPart.PID).Claimable()
	})

	// 2. Old own device also invites an outside host (which has a sibling
	//    device so outside-old can later be removed and revoked too), outside-old
	//    accepts, and old dismisses it.
	outsideOld := proofReader(t, w, "hist-outside-old")
	stopOutsideOld := runAgent(t, outsideOld)
	publishGroupFixtureCaps(t, outsideOld, true)
	outsideKeep, awaitOut, _ := linkPhone(t, outsideOld, "hist-outside-keep")
	outLink := pendingLink(t, outsideOld)
	if err := outsideOld.DecideLink(tctx(t), outLink.ID, true); err != nil {
		t.Fatal(err)
	}
	if res := <-awaitOut; res.err != nil {
		t.Fatal(res.err)
	}
	stopOutsideKeep := runAgent(t, outsideKeep)
	defer stopOutsideKeep()
	publishGroupFixtureCaps(t, outsideKeep, true)

	outsidePart := p6Member(t, old, outsideOld, conv)
	eventually(t, "alice sees active outside agent", func() bool {
		return stateAt(t, a, outsidePart.PID).Claimable()
	})
	if _, err := outsideOld.DismissParticipation(tctx(t), outsidePart.PID); err != nil {
		t.Fatal(err)
	}
	eventually(t, "alice sees outside dismissal", func() bool {
		return pollState(t, a, outsidePart.PID).State == PartDismissed
	})

	// Capture the historical signed membership proof before devices are removed.
	proof, err := roomMembershipProof(a.store.db, packet)
	if err != nil {
		t.Fatal(err)
	}
	if !slices.ContainsFunc(proof, func(ev protocol.ParticipationEvent) bool {
		return ev.PID == memberPart.PID && ev.Type == protocol.EventInvite && ev.Author.Address == old.Address
	}) {
		t.Fatal("fixture proof missing historical invite by old device")
	}
	if !slices.ContainsFunc(proof, func(ev protocol.ParticipationEvent) bool {
		return ev.PID == outsidePart.PID && ev.Type == protocol.EventAccept && ev.Author.Address == outsideOld.Address
	}) {
		t.Fatal("fixture proof missing historical accept by outside-old device")
	}

	// Remove old (a linked device: RemoveDevice revokes it on the Hub too).
	stopOld()
	if err := a.RemoveDevice(tctx(t), old.Address); err != nil {
		t.Fatal(err)
	}
	stopOutsideOld()
	if err := outsideKeep.RemoveDevice(tctx(t), outsideOld.Address); err != nil {
		t.Fatal(err)
	}
	if err := a.Revoke(tctx(t), outsideOld.Address); err != nil {
		t.Fatal(err)
	}

	// Link a brand-new own device that has never seen old or outsideOld.
	fresh, awaitFresh, _ := linkPhone(t, a, "hist-fresh-reader")
	freshLink := pendingLink(t, a)
	if err := a.DecideLink(tctx(t), freshLink.ID, true); err != nil {
		t.Fatal(err)
	}
	if res := <-awaitFresh; res.err != nil {
		t.Fatal(res.err)
	}
	stopFresh := runAgent(t, fresh)
	defer stopFresh()
	publishGroupFixtureCaps(t, fresh, true)

	// Confirm fresh has no peer pin for either revoked historical device.
	for _, revoked := range []string{old.Address, outsideOld.Address} {
		if _, _, found, err := fresh.store.peer(revoked); err != nil || found {
			t.Fatalf("fresh unexpectedly pinned revoked device %s: found=%v err=%v", revoked, found, err)
		}
	}

	// Deliver group-proof and group-context carrying the historical memberships
	// (including events signed by both now-removed/revoked devices) to fresh.
	payloads, err := groupDeliveryPayloads(a.store.db, packet)
	if err != nil {
		t.Fatal(err)
	}
	carried := packet
	carried.Memberships = proof
	rawCtx, err := json.Marshal(carried)
	if err != nil {
		t.Fatal(err)
	}
	for i := range payloads {
		if payloads[i].sub == envelope.SubGroupContext {
			payloads[i].raw = rawCtx
		}
	}
	copies, err := a.groupDeliveryTo(tctx(t), carried, payloads, fresh.Self())
	if err != nil {
		t.Fatal(err)
	}
	if err = a.store.addConvOutbox(copies, envelope.Inner{}, nil, ""); err != nil {
		t.Fatal(err)
	}
	if err = a.FlushOutbox(tctx(t)); err != nil {
		t.Fatal(err)
	}

	eventually(t, "fresh linked device admits group-context with historical revoked signers", func() bool {
		got, e := fresh.GroupContext(conv)
		return e == nil && got.State.Seq == packet.State.Seq
	})

	// Historical records were persisted, while removed/revoked devices gain no
	// current pin, no current authority, and no future access.
	var storedEvents int
	if err = fresh.store.db.QueryRow(`SELECT count(*) FROM participation_events WHERE conv=?`, conv).Scan(&storedEvents); err != nil || storedEvents < len(proof) {
		t.Fatalf("stored historical participation events: got=%d want>=%d err=%v", storedEvents, len(proof), err)
	}
	for _, revoked := range []string{old.Address, outsideOld.Address} {
		if _, _, found, err := fresh.store.peer(revoked); err != nil || found {
			t.Fatalf("admitting historical proof pinned revoked device %s: found=%v err=%v", revoked, found, err)
		}
	}
	self, ok, err := fresh.store.selfPerson(fresh.Address)
	if err != nil || !ok {
		t.Fatalf("fresh self person: ok=%v err=%v", ok, err)
	}
	if self.has(old.Address, old.Self().Fingerprint()) {
		t.Fatal("removed own device regained current person membership")
	}
	if allowed, err := roomMembershipSender(fresh.store.db, carried, old.Self()); err != nil || allowed {
		t.Fatalf("removed device counted as live membership witness: allowed=%v err=%v", allowed, err)
	}
	if err := groupTurnCheck(fresh.store.db, carried, old.Address, old.Self().Fingerprint()); err == nil {
		t.Fatal("removed device passed live groupTurnCheck")
	}
	if p, err := fresh.Participation(outsidePart.PID); err == nil && p.Following() {
		t.Fatalf("revoked outside host resolved as following: %+v", p)
	}
	if targets, err := fresh.groupVisitorTargets(conv); err != nil || len(targets) != 0 {
		t.Fatalf("revoked outside host remains a visitor target: %d %v", len(targets), err)
	}
	if p, err := fresh.Participation(memberPart.PID); err == nil && slices.Contains(p.TaskKeys, old.Self().Fingerprint()) {
		t.Fatalf("removed inviter retained live task key authority: %+v", p.TaskKeys)
	}
	turn, err := fresh.SendConv(tctx(t), conv, ConvOutgoing{Body: "AFTER_HISTORICAL_MEMBERSHIP_ADMIT"})
	if err != nil {
		t.Fatal(err)
	}
	for _, revoked := range []string{old.Address, outsideOld.Address} {
		var n int
		if err = fresh.store.db.QueryRow(`SELECT count(*) FROM outbox WHERE lid=? AND recipient=?`, turn.LID, revoked).Scan(&n); err != nil || n != 0 {
			t.Fatalf("future turn sealed to revoked/removed device %s: n=%d err=%v", revoked, n, err)
		}
	}
}

// MEL-937: historical membership import must not perform live directory lookups
// for outside hosts. Unavailable or rekeyed directory entries for removed hosts
// must not block import or pin a replacement key, removed hosts must never
// regain live delivery, and a valid current outside host must keep working.
func TestRoomMembershipHistoricalDirectoryNotQueried(t *testing.T) {
	w, a, old, packet := groupHistoryLinkedFixture(t)
	conv := packet.State.Conv
	stopA := runAgent(t, a)
	defer stopA()
	stopOld := runAgent(t, old)
	publishGroupFixtureCaps(t, old, true)
	groupGovernanceAwait(t, packet, old)

	linkSibling := func(primary *Agent, label string) (*Agent, func()) {
		t.Helper()
		sibling, awaitSib, _ := linkPhone(t, primary, label)
		link := pendingLink(t, primary)
		if err := primary.DecideLink(tctx(t), link.ID, true); err != nil {
			t.Fatal(err)
		}
		if res := <-awaitSib; res.err != nil {
			t.Fatal(res.err)
		}
		stopSib := runAgent(t, sibling)
		publishGroupFixtureCaps(t, sibling, true)
		return sibling, stopSib
	}

	// 1. Removed & revoked dismissed outside host (directory will return 503).
	outsideUnavailable := proofReader(t, w, "hist-dir-unavail")
	stopUnavail := runAgent(t, outsideUnavailable)
	publishGroupFixtureCaps(t, outsideUnavailable, true)
	unavailKeep, stopUnavailKeep := linkSibling(outsideUnavailable, "hist-dir-unavail-keep")
	defer stopUnavailKeep()

	unavailPart := p6Member(t, old, outsideUnavailable, conv)
	eventually(t, "alice sees outsideUnavailable active", func() bool {
		return stateAt(t, a, unavailPart.PID).Claimable()
	})
	if _, err := outsideUnavailable.DismissParticipation(tctx(t), unavailPart.PID); err != nil {
		t.Fatal(err)
	}
	eventually(t, "alice sees outsideUnavailable dismissal", func() bool {
		return pollState(t, a, unavailPart.PID).State == PartDismissed
	})

	// 2. Undismissed outside host captured before removal/revocation (directory
	//    will serve a freshly rekeyed replacement entry).
	outsideRekeyed := proofReader(t, w, "hist-dir-rekeyed")
	stopRekeyed := runAgent(t, outsideRekeyed)
	publishGroupFixtureCaps(t, outsideRekeyed, true)
	rekeyedKeep, stopRekeyedKeep := linkSibling(outsideRekeyed, "hist-dir-rekeyed-keep")
	defer stopRekeyedKeep()

	rekeyedPart := p6Member(t, a, outsideRekeyed, conv)
	eventually(t, "alice sees outsideRekeyed active", func() bool {
		return stateAt(t, a, rekeyedPart.PID).Claimable()
	})

	// 3. Valid current active outside host (directory blocked during import,
	//    then restored for normal live delivery).
	outsideCurrent := proofReader(t, w, "hist-dir-current")
	stopCurrent := runAgent(t, outsideCurrent)
	defer stopCurrent()
	publishGroupFixtureCaps(t, outsideCurrent, true)

	currentPart := p6Member(t, a, outsideCurrent, conv)
	eventually(t, "alice sees outsideCurrent active", func() bool {
		return stateAt(t, a, currentPart.PID).Claimable()
	})

	// Capture membership proof containing all three outside hosts.
	proof, err := roomMembershipProof(a.store.db, packet)
	if err != nil {
		t.Fatal(err)
	}
	for _, want := range []struct {
		pid  string
		addr string
	}{
		{unavailPart.PID, outsideUnavailable.Address},
		{rekeyedPart.PID, outsideRekeyed.Address},
		{currentPart.PID, outsideCurrent.Address},
	} {
		if !slices.ContainsFunc(proof, func(ev protocol.ParticipationEvent) bool {
			return ev.PID == want.pid && ev.Type == protocol.EventAccept && ev.Author.Address == want.addr
		}) {
			t.Fatalf("fixture proof missing EventAccept for %s (%s)", want.pid, want.addr)
		}
	}

	// Remove/revoke old, outsideUnavailable, and outsideRekeyed.
	stopOld()
	if err := a.RemoveDevice(tctx(t), old.Address); err != nil {
		t.Fatal(err)
	}
	stopUnavail()
	if err := unavailKeep.RemoveDevice(tctx(t), outsideUnavailable.Address); err != nil {
		t.Fatal(err)
	}
	if err := a.Revoke(tctx(t), outsideUnavailable.Address); err != nil {
		t.Fatal(err)
	}
	stopRekeyed()
	if err := rekeyedKeep.RemoveDevice(tctx(t), outsideRekeyed.Address); err != nil {
		t.Fatal(err)
	}
	if err := a.Revoke(tctx(t), outsideRekeyed.Address); err != nil {
		t.Fatal(err)
	}

	// Link a brand-new own device that has never seen any of these hosts.
	fresh, awaitFresh, _ := linkPhone(t, a, "hist-dir-fresh")
	freshLink := pendingLink(t, a)
	// Approve with the sender daemon stopped so its automatic link snapshot
	// cannot independently replay invitations through participation history.
	stopA()
	if err := a.DecideLink(tctx(t), freshLink.ID, true); err != nil {
		t.Fatal(err)
	}
	if res := <-awaitFresh; res.err != nil {
		t.Fatal(res.err)
	}

	dirPath := func(addr string) string {
		label, name, err := protocol.SplitAddress(addr)
		if err != nil {
			t.Fatal(err)
		}
		return "/v1/agents/" + label + "/" + name
	}
	oldDirPath := dirPath(old.Address)
	unavailDirPath := dirPath(outsideUnavailable.Address)
	rekeyedDirPath := dirPath(outsideRekeyed.Address)
	currentDirPath := dirPath(outsideCurrent.Address)

	replacementID, err := identity.Generate()
	if err != nil {
		t.Fatal(err)
	}
	rekeyedRaw, err := json.Marshal(protocol.DirectoryEntry{Public: replacementID.Public(outsideRekeyed.Address)})
	if err != nil {
		t.Fatal(err)
	}

	var mu sync.Mutex
	lookups := map[string]int{}
	blockCurrentDir := true
	baseRT := fresh.hub.http.Transport
	fresh.hub.http.Transport = roundTripFunc(func(req *http.Request) (*http.Response, error) {
		if req.Method == http.MethodGet {
			switch req.URL.Path {
			case oldDirPath:
				mu.Lock()
				lookups[oldDirPath]++
				mu.Unlock()
				return &http.Response{
					StatusCode: http.StatusNotFound,
					Header:     http.Header{"Content-Type": {"application/json"}},
					Body:       io.NopCloser(strings.NewReader(`{"error":"not found"}`)),
				}, nil
			case unavailDirPath:
				mu.Lock()
				lookups[unavailDirPath]++
				mu.Unlock()
				return &http.Response{
					StatusCode: http.StatusServiceUnavailable,
					Header:     http.Header{"Content-Type": {"application/json"}},
					Body:       io.NopCloser(strings.NewReader(`{"error":"directory unavailable"}`)),
				}, nil
			case rekeyedDirPath:
				mu.Lock()
				lookups[rekeyedDirPath]++
				mu.Unlock()
				return &http.Response{
					StatusCode: http.StatusOK,
					Header:     http.Header{"Content-Type": {"application/json"}},
					Body:       io.NopCloser(strings.NewReader(string(rekeyedRaw))),
				}, nil
			case currentDirPath:
				mu.Lock()
				lookups[currentDirPath]++
				blocked := blockCurrentDir
				mu.Unlock()
				if blocked {
					return &http.Response{
						StatusCode: http.StatusServiceUnavailable,
						Header:     http.Header{"Content-Type": {"application/json"}},
						Body:       io.NopCloser(strings.NewReader(`{"error":"directory unavailable"}`)),
					}, nil
				}
			}
		}
		return baseRT.RoundTrip(req)
	})
	defer func() { fresh.hub.http.Transport = baseRT }()

	stopFresh := runAgent(t, fresh)
	defer stopFresh()
	publishGroupFixtureCaps(t, fresh, true)

	// Deliver group-proof and group-context carrying all three memberships.
	payloads, err := groupDeliveryPayloads(a.store.db, packet)
	if err != nil {
		t.Fatal(err)
	}
	carried := packet
	carried.Memberships = proof
	rawCtx, err := json.Marshal(carried)
	if err != nil {
		t.Fatal(err)
	}
	for i := range payloads {
		if payloads[i].sub == envelope.SubGroupContext {
			payloads[i].raw = rawCtx
		}
	}
	copies, err := a.groupDeliveryTo(tctx(t), carried, payloads, fresh.Self())
	if err != nil {
		t.Fatal(err)
	}
	if err = a.store.addConvOutbox(copies, envelope.Inner{}, nil, ""); err != nil {
		t.Fatal(err)
	}
	if err = a.FlushOutbox(tctx(t)); err != nil {
		t.Fatal(err)
	}

	eventually(t, "fresh admits the injected proof and context carriers", func() bool {
		for _, copy := range copies {
			var admitted bool
			if err := fresh.store.db.QueryRow(`SELECT EXISTS(SELECT 1 FROM inbox WHERE id=?)`, copy.env.ID).Scan(&admitted); err != nil || !admitted {
				return false
			}
		}
		got, e := fresh.GroupContext(conv)
		return e == nil && got.State.Seq == packet.State.Seq
	})

	mu.Lock()
	for _, p := range []string{oldDirPath, unavailDirPath, rekeyedDirPath, currentDirPath} {
		if n := lookups[p]; n != 0 {
			mu.Unlock()
			t.Fatalf("historical membership import queried directory %s %d times, want 0", p, n)
		}
	}
	mu.Unlock()

	// Removed/revoked hosts gain no peer pin (and no rekeyed replacement pin)
	// and no current following/visitor status.
	for _, removed := range []string{old.Address, outsideUnavailable.Address, outsideRekeyed.Address} {
		if _, _, found, err := fresh.store.peer(removed); err != nil || found {
			t.Fatalf("historical import pinned peer %s: found=%v err=%v", removed, found, err)
		}
	}
	for _, removedPID := range []string{unavailPart.PID, rekeyedPart.PID} {
		if p, err := fresh.Participation(removedPID); err == nil && (p.Following() || p.Claimable()) {
			t.Fatalf("removed outside host %s resolved as active/following: %+v", removedPID, p)
		}
	}

	// Valid current outside host is active and is the only visitor target.
	if p, err := fresh.Participation(currentPart.PID); err != nil || p.State != PartActive || !p.Following() {
		t.Fatalf("valid current outside host not active/following: %+v err=%v", p, err)
	}
	targets, err := fresh.groupVisitorTargets(conv)
	if err != nil {
		t.Fatal(err)
	}
	if len(targets) != 1 || targets[0].pid != currentPart.PID || targets[0].key.Address != outsideCurrent.Address || targets[0].key.Fingerprint() != outsideCurrent.Self().Fingerprint() {
		t.Fatalf("groupVisitorTargets=%+v, want only %s (%s)", targets, currentPart.PID, outsideCurrent.Address)
	}

	// Allow normal live directory lookup for outsideCurrent while keeping
	// removed hosts' directories failing/rekeyed. Live SendConv must deliver
	// to outsideCurrent and never seal to removed hosts.
	mu.Lock()
	blockCurrentDir = false
	mu.Unlock()

	const liveBody = "LIVE_VISITOR_AFTER_HISTORICAL_IMPORT"
	turn, err := fresh.SendConv(tctx(t), conv, ConvOutgoing{Body: liveBody})
	if err != nil {
		t.Fatal(err)
	}
	for _, removed := range []string{old.Address, outsideUnavailable.Address, outsideRekeyed.Address} {
		var n int
		if err = fresh.store.db.QueryRow(`SELECT count(*) FROM outbox WHERE lid=? AND recipient=?`, turn.LID, removed).Scan(&n); err != nil || n != 0 {
			t.Fatalf("live turn sealed to removed/revoked device %s: n=%d err=%v", removed, n, err)
		}
	}
	var currentOut int
	if err = fresh.store.db.QueryRow(`SELECT count(*) FROM outbox WHERE lid=? AND recipient=?`, turn.LID, outsideCurrent.Address).Scan(&currentOut); err != nil || currentOut != 1 {
		t.Fatalf("live turn outbox copies for valid current outside host=%d err=%v, want 1", currentOut, err)
	}
	eventually(t, "valid current outside host receives live turn", func() bool {
		var n int
		return outsideCurrent.store.db.QueryRow(`SELECT count(*) FROM inbox WHERE conv=? AND lid=? AND body=?`, conv, turn.LID, liveBody).Scan(&n) == nil && n == 1
	})

	mu.Lock()
	gotUnavail, gotRekeyed, gotCurrent := lookups[unavailDirPath], lookups[rekeyedDirPath], lookups[currentDirPath]
	mu.Unlock()
	if gotUnavail != 0 || gotRekeyed != 0 {
		t.Fatalf("removed hosts queried during live send: unavail=%d rekeyed=%d, want 0", gotUnavail, gotRekeyed)
	}
	if gotCurrent == 0 {
		t.Fatal("expected normal live directory check for valid current outside host on SendConv")
	}
}

func TestRoomMembershipHistoricalNegative(t *testing.T) {
	w, a, old, packet := groupHistoryLinkedFixture(t)
	conv := packet.State.Conv
	stopA := runAgent(t, a)
	defer stopA()
	stopOld := runAgent(t, old)
	publishGroupFixtureCaps(t, old, true)
	groupGovernanceAwait(t, packet, old)

	memberPart := p6Member(t, old, w.bob, conv)
	eventually(t, "alice sees active member agent", func() bool {
		return stateAt(t, a, memberPart.PID).Claimable()
	})
	proof, err := roomMembershipProof(a.store.db, packet)
	if err != nil {
		t.Fatal(err)
	}
	if len(proof) < 2 {
		t.Fatalf("unexpected fixture proof length: %d", len(proof))
	}

	stopOld()
	if err := a.RemoveDevice(tctx(t), old.Address); err != nil {
		t.Fatal(err)
	}

	fresh, awaitFresh, _ := linkPhone(t, a, "hist-neg-reader")
	freshLink := pendingLink(t, a)
	if err := a.DecideLink(tctx(t), freshLink.ID, true); err != nil {
		t.Fatal(err)
	}
	if res := <-awaitFresh; res.err != nil {
		t.Fatal(res.err)
	}
	stopFresh := runAgent(t, fresh)
	defer stopFresh()
	publishGroupFixtureCaps(t, fresh, true)

	// Install the group proof and base context (without memberships) on fresh.
	payloads, err := groupDeliveryPayloads(a.store.db, packet)
	if err != nil {
		t.Fatal(err)
	}
	base := packet
	base.Memberships = nil
	rawBase, _ := json.Marshal(base)
	for i := range payloads {
		if payloads[i].sub == envelope.SubGroupContext {
			payloads[i].raw = rawBase
		}
	}
	copies, err := a.groupDeliveryTo(tctx(t), base, payloads, fresh.Self())
	if err != nil {
		t.Fatal(err)
	}
	if err = a.store.addConvOutbox(copies, envelope.Inner{}, nil, ""); err != nil {
		t.Fatal(err)
	}
	if err = a.FlushOutbox(tctx(t)); err != nil {
		t.Fatal(err)
	}
	eventually(t, "fresh installs base group context", func() bool {
		got, e := fresh.GroupContext(conv)
		return e == nil && got.State.Seq == packet.State.Seq
	})

	selfAfter, _, err := fresh.store.selfPerson(fresh.Address)
	if err != nil {
		t.Fatal(err)
	}
	bobPerson, _, err := w.bob.store.selfPerson(w.bob.Address)
	if err != nil {
		t.Fatal(err)
	}

	cloneProof := func() []protocol.ParticipationEvent {
		out := make([]protocol.ParticipationEvent, len(proof))
		for i, ev := range proof {
			ev.Sig = slices.Clone(ev.Sig)
			out[i] = ev
		}
		return out
	}

	cases := []struct {
		name     string
		mutate   func(evs []protocol.ParticipationEvent) []protocol.ParticipationEvent
		setupTx  func(tx *sql.Tx) error
		wantErr  string
		wantPend bool
	}{
		{
			name: "post-removal-roster-for-removed-device",
			mutate: func(evs []protocol.ParticipationEvent) []protocol.ParticipationEvent {
				for i := range evs {
					if evs[i].Type == protocol.EventInvite {
						evs[i].Author.Roster = selfAfter.info.Roster
						evs[i].Sign(old.id.Sign)
					}
				}
				return evs
			},
			wantErr: "signature differs",
		},
		{
			name: "wrong-key-for-bound-roster",
			mutate: func(evs []protocol.ParticipationEvent) []protocol.ParticipationEvent {
				for i := range evs {
					if evs[i].Type == protocol.EventInvite {
						// Signed by a different key (fresh) while claiming old's address/fp in R0.
						evs[i].Sign(fresh.id.Sign)
					}
				}
				return evs
			},
			wantErr: "signature differs",
		},
		{
			name: "invalid-signature",
			mutate: func(evs []protocol.ParticipationEvent) []protocol.ParticipationEvent {
				for i := range evs {
					if evs[i].Type == protocol.EventInvite {
						evs[i].Sig[0] ^= 0xff
					}
				}
				return evs
			},
			wantErr: "signature differs",
		},
		{
			name: "absent-history-roster",
			mutate: func(evs []protocol.ParticipationEvent) []protocol.ParticipationEvent {
				for i := range evs {
					if evs[i].Type == protocol.EventInvite {
						evs[i].Author.Roster = strings.Repeat("a", 64)
						evs[i].Sign(old.id.Sign)
					}
				}
				return evs
			},
			wantPend: true,
		},
		{
			name: "unrelated-identity-person-mismatch",
			mutate: func(evs []protocol.ParticipationEvent) []protocol.ParticipationEvent {
				for i := range evs {
					if evs[i].Type == protocol.EventInvite {
						evs[i].Author.Person = bobPerson.info.Person
						evs[i].Sign(old.id.Sign)
					}
				}
				return evs
			},
			wantPend: true,
		},
		{
			name:   "frozen-person-conflict",
			mutate: func(evs []protocol.ParticipationEvent) []protocol.ParticipationEvent { return evs },
			setupTx: func(tx *sql.Tx) error {
				_, err := tx.Exec(`UPDATE persons SET state=? WHERE person=?`, personConflict, bobPerson.info.Person)
				return err
			},
			wantPend: true,
		},
		{
			name:   "corrupted-person-chain-row",
			mutate: func(evs []protocol.ParticipationEvent) []protocol.ParticipationEvent { return evs },
			setupTx: func(tx *sql.Tx) error {
				var oldRosterHash string
				for _, ev := range proof {
					if ev.Type == protocol.EventInvite {
						oldRosterHash = ev.Author.Roster
						break
					}
				}
				// Replace the stored step's JSON with the newer roster so hash != ev.Author.Roster.
				var newerRaw string
				if err := tx.QueryRow(`SELECT record FROM person_chain WHERE person=? AND hash=?`, selfAfter.info.Person, selfAfter.info.Roster).Scan(&newerRaw); err != nil {
					return err
				}
				_, err := tx.Exec(`UPDATE person_chain SET record=? WHERE person=? AND hash=?`, newerRaw, selfAfter.info.Person, oldRosterHash)
				return err
			},
			wantErr: "roster binding differs",
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			tx, err := fresh.store.db.Begin()
			if err != nil {
				t.Fatal(err)
			}
			defer tx.Rollback()
			if tc.setupTx != nil {
				if err := tc.setupTx(tx); err != nil {
					t.Fatal(err)
				}
			}
			candidate := packet
			candidate.Memberships = tc.mutate(cloneProof())
			err = admitRoomMembershipProof(tx, candidate)
			if err == nil {
				t.Fatalf("case %s unexpectedly admitted", tc.name)
			}
			if tc.wantPend && !errors.Is(err, ErrGroupContextPending) {
				t.Fatalf("case %s: got %v, want ErrGroupContextPending", tc.name, err)
			}
			if tc.wantErr != "" && !strings.Contains(err.Error(), tc.wantErr) {
				t.Fatalf("case %s: got %v, want substring %q", tc.name, err, tc.wantErr)
			}
			var n int
			if qerr := tx.QueryRow(`SELECT count(*) FROM participation_events WHERE conv=?`, conv).Scan(&n); qerr != nil || n != 0 {
				t.Fatalf("case %s installed %d rows before rollback (err=%v)", tc.name, n, qerr)
			}
		})
	}
}
