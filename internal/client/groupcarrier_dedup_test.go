package client

import (
	"context"
	"encoding/json"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/misunders2d/agentnet/internal/envelope"
	"github.com/misunders2d/agentnet/internal/protocol"
)

func seedGroupTopicSnapshotMembership(t *testing.T, a *Agent, packet GroupContext) {
	t.Helper()
	conv := packet.State.Conv
	me, ok, err := a.store.selfPerson(a.Address)
	if err != nil || !ok {
		t.Fatalf("selfPerson: %v %v", ok, err)
	}
	member, ok := packet.State.Member(me.info.Person)
	if !ok {
		t.Fatalf("self not member of %s", conv)
	}
	adHash := member.Admission.Hash()
	topic := protocol.NewID()
	ref := protocol.GrantRef{LID: protocol.NewID(), Fingerprint: a.Self().Fingerprint()}
	pid := protocol.NewID()
	author := protocol.EventAuthor{
		Person: me.info.Person, Roster: me.info.Roster, Address: a.Address,
		Fingerprint: a.Self().Fingerprint(), GroupAdmission: adHash,
	}
	inv := protocol.ParticipationEvent{
		V: 1, Conv: conv, PID: pid, Type: protocol.EventInvite, TS: time.Now().Unix(),
		Author:    author,
		Host:      &protocol.ParticipationHost{Person: me.info.Person, Address: a.Address, Fingerprint: a.Self().Fingerprint()},
		Audience:  protocol.AudienceRoom,
		Topic:     &topic,
		Grant:     []protocol.GrantRef{ref},
		Snapshots: []protocol.GrantSnapshot{{LID: ref.LID, Fingerprint: ref.Fingerprint, Hash: strings.Repeat("a", 64)}},
		Group:     &protocol.ParticipationGroup{Seq: packet.State.Seq, Hash: packet.State.Hash(), HostRole: "member", HostAdmission: adHash},
	}
	inv.Sign(a.id.Sign)
	if err := inv.Validate(); err != nil {
		t.Fatalf("inv.Validate: %v", err)
	}
	acc := protocol.ParticipationEvent{
		V: 1, Conv: conv, PID: pid, Type: protocol.EventAccept, Prev: inv.Hash(), TS: time.Now().Unix(),
		Author: author,
	}
	acc.Sign(a.id.Sign)
	if err := acc.Validate(); err != nil {
		t.Fatalf("acc.Validate: %v", err)
	}
	for _, ev := range []protocol.ParticipationEvent{inv, acc} {
		raw, err := json.Marshal(ev)
		if err != nil {
			t.Fatal(err)
		}
		if _, err := a.store.db.Exec(
			`INSERT INTO participation_events(hash,conv,pid,type,author,event,received_at,prev) VALUES(?,?,?,?,?,?,?,?)`,
			ev.Hash(), conv, pid, ev.Type, ev.Author.Fingerprint, string(raw), time.Now().Unix(), ev.Prev,
		); err != nil {
			t.Fatal(err)
		}
	}
}

// Regression: when a group carries participation topic snapshots, group-context
// is stored with required_cap=tpc1 (CapTopicContext). groupHistoryBatchPresent
// must match each carrier's exact required_cap so catch-up pages do not
// re-seal and re-upload duplicate proof/context pairs forever, while still
// refusing a stale grp1-only context when tpc1 is required.
func TestGroupHistoryBatchPresentTopicContextDedup(t *testing.T) {
	w, packet := groupOrdinaryPublication(t)
	ctx := tctx(t)
	stopAlice := runAgent(t, w.alice)
	phone := linkedVia(t, w.alice, "phone", func(ctx context.Context, id string) error {
		return w.alice.DecideLink(ctx, id, true)
	})
	stopAlice()
	seedGroupTopicSnapshotMembership(t, w.alice, packet)

	batches, err := w.alice.prepareGroupHistoryCarriers(ctx, phone.Self(), packet.State.Conv)
	if err != nil {
		t.Fatal(err)
	}
	if len(batches) != 1 || len(batches[0].copies) != 2 {
		t.Fatalf("expected 1 batch with proof+context copies, got %d batches (%d copies)", len(batches), len(batches[0].copies))
	}
	var gotProofCap, gotContextCap string
	for _, c := range batches[0].copies {
		if c.in.Sub == envelope.SubGroupProof {
			gotProofCap = c.required
		}
		if c.in.Sub == envelope.SubGroupContext {
			gotContextCap = c.required
		}
	}
	if gotProofCap != protocol.CapGroup || gotContextCap != protocol.CapTopicContext {
		t.Fatalf("carrier required caps = (%q, %q), want (%q, %q)", gotProofCap, gotContextCap, protocol.CapGroup, protocol.CapTopicContext)
	}
	if err := w.alice.store.addConvOutbox(batches[0].copies, envelope.Inner{}, nil, ""); err != nil {
		t.Fatal(err)
	}

	// Second catch-up page must see the existing tpc1 batch and queue nothing.
	again, err := w.alice.prepareGroupHistoryCarriers(ctx, phone.Self(), packet.State.Conv)
	if err != nil {
		t.Fatal(err)
	}
	if len(again) != 1 || len(again[0].copies) != 0 {
		t.Fatalf("repeat catch-up re-sealed %d duplicate carriers", len(again[0].copies))
	}

	// Fail-closed: an old grp1-only context must not satisfy a tpc1 requirement.
	if _, err := w.alice.store.db.Exec(
		`UPDATE outbox SET required_cap=? WHERE conv=? AND recipient=? AND sub=?`,
		protocol.CapGroup, packet.State.Conv, phone.Address, envelope.SubGroupContext,
	); err != nil {
		t.Fatal(err)
	}
	downgraded, err := w.alice.prepareGroupHistoryCarriers(ctx, phone.Self(), packet.State.Conv)
	if err != nil {
		t.Fatal(err)
	}
	if len(downgraded) != 1 || len(downgraded[0].copies) == 0 {
		t.Fatal("grp1 context falsely satisfied a tpc1 group-context requirement")
	}
	w.alice.releaseGroupCopies(downgraded[0].copies)
}

// Regression: syncContinuityGroups must queue a topic-snapshot group's
// group-proof (grp1) and group-context (tpc1) exactly once for a recovered
// person's new device, even across repeated continuity_generation bumps.
func TestSyncContinuityGroupsTopicContextNoLoop(t *testing.T) {
	w := newMEL736OneWorld(t)
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Minute)
	t.Cleanup(cancel)
	w.ctx = ctx
	oldDevice := mel736OneJoin(t, w, "lost")
	peer := w.admin
	if _, e := peer.CreatePerson(ctx, "Colleague"); e != nil {
		t.Fatal(e)
	}
	stopOld := runAgent(t, oldDevice)
	stopPeer := runAgent(t, peer)
	defer stopPeer()
	waitNamedAgentCaps(t, oldDevice)
	waitNamedAgentCaps(t, peer)

	old, _, _ := oldDevice.store.selfPerson(oldDevice.Address)
	me, _, _ := peer.store.selfPerson(peer.Address)
	realm, _ := peer.RealmID()
	root := protocol.ConvRoot{
		V: protocol.GroupRootVersion, Kind: protocol.ConvKindGroup,
		Creator: protocol.ConvCreator{Person: me.roster.Person, Roster: me.roster.Hash(), Address: peer.Address, Fingerprint: peer.Self().Fingerprint()},
		Members: []protocol.ConvMember{{Person: old.roster.Person, Roster: old.roster.Hash()}, {Person: me.roster.Person, Roster: me.roster.Hash()}},
		Nonce:   protocol.NewID(), Created: time.Now().Unix(), Realm: realm, Title: "Topic Group", Admins: []string{me.roster.Person},
	}
	slices.SortFunc(root.Members, func(a, b protocol.ConvMember) int { return strings.Compare(a.Person, b.Person) })
	root.Sign(peer.id.Sign)
	state := protocol.GroupState{V: 1, Conv: root.ID(), Realm: realm, Title: root.Title}
	for _, m := range root.Members {
		by := peer
		if m.Person == old.roster.Person {
			by = oldDevice
		}
		ad, e := by.SignGroupAdmission(root, 0, "", nil)
		if e != nil {
			t.Fatal(e)
		}
		state.Members = append(state.Members, protocol.GroupMember{ConvMember: m, Admin: by == peer, Admission: ad})
	}
	packet, e := peer.SignGroupState(ctx, GroupContext{Root: root, State: state})
	if e != nil {
		t.Fatal(e)
	}
	commit, e := peer.BuildGroupCommit(ctx, packet)
	if e != nil {
		t.Fatal(e)
	}
	if _, e = peer.PublishGroup(ctx, commit, packet); e != nil {
		t.Fatal(e)
	}
	eventually(t, "old device receives group", func() bool { _, e := oldDevice.GroupContext(root.ID()); return e == nil })
	seedGroupTopicSnapshotMembership(t, peer, packet)

	// Recover oldDevice into a fresh person via Google re-enrollment continuity.
	stopPeer()
	stopOld()
	if e := peer.ChangeGoogleAccess(ctx, protocol.GoogleAccessChange{Email: old.roster.Email, Remove: true}); e != nil {
		t.Fatal(e)
	}
	if e := peer.ChangeGoogleAccess(ctx, protocol.GoogleAccessChange{Email: old.roster.Email}); e != nil {
		t.Fatal(e)
	}
	fresh := mel736OneJoin(t, w, "fresh")
	stopFresh := runAgent(t, fresh)
	defer stopFresh()
	waitNamedAgentCaps(t, fresh)
	next, _, _ := fresh.Person()
	if _, e := peer.refreshPerson(ctx, next.Person, false); e != nil {
		t.Fatal(e)
	}
	if e := peer.refreshContinuity(ctx); e != nil {
		t.Fatal(e)
	}

	// Run syncContinuityGroups 3 times, forcing continuity_generation to change
	// every time (as unrelated person roster updates do in production).
	for range 3 {
		if _, e := peer.store.db.Exec(`UPDATE continuity_generation SET token=hex(randomblob(16))`); e != nil {
			t.Fatal(e)
		}
		if e := peer.syncContinuityGroups(ctx, root.ID()); e != nil {
			t.Fatal(e)
		}
	}

	var proofs, contexts int
	var ctxCap string
	if e := peer.store.db.QueryRow(`SELECT count(*) FROM outbox WHERE conv=? AND recipient=? AND sub=?`, root.ID(), fresh.Address, envelope.SubGroupProof).Scan(&proofs); e != nil {
		t.Fatal(e)
	}
	if e := peer.store.db.QueryRow(`SELECT count(*), coalesce(max(required_cap),'') FROM outbox WHERE conv=? AND recipient=? AND sub=?`, root.ID(), fresh.Address, envelope.SubGroupContext).Scan(&contexts, &ctxCap); e != nil {
		t.Fatal(e)
	}
	if proofs != 1 || contexts != 1 || ctxCap != protocol.CapTopicContext {
		t.Fatalf("syncContinuityGroups looped or wrong cap: proofs=%d contexts=%d cap=%q (want 1, 1, %q)", proofs, contexts, ctxCap, protocol.CapTopicContext)
	}
}

// Regression: setConfig with an unchanged continuity-head value must be a SQL
// no-op so continuity_config_insert does not rotate continuity_generation,
// invalidate logicalPersons/groupsSynced, or mark view_dirty on every wake.
func TestSetConfigUnchangedContinuityHeadNoChurn(t *testing.T) {
	s, err := openStore(t.TempDir() + "/agent.db")
	if err != nil {
		t.Fatal(err)
	}
	defer s.db.Close()
	changes := 0
	s.onChange = func() { changes++ }

	key := continuityHeadPrefix + protocol.NewID()
	head1 := strings.Repeat("1", 64)
	if err := s.setConfig(map[string]string{key: head1}); err != nil {
		t.Fatal(err)
	}
	if changes != 1 {
		t.Fatalf("initial setConfig changes = %d, want 1", changes)
	}
	s.continuityDirty.Store(false)
	var tok1 string
	var rowid1 int64
	if err := s.db.QueryRow(`SELECT token FROM continuity_generation`).Scan(&tok1); err != nil {
		t.Fatal(err)
	}
	if err := s.db.QueryRow(`SELECT rowid FROM config WHERE k=?`, key).Scan(&rowid1); err != nil {
		t.Fatal(err)
	}

	// Repeating the same value must not rotate the token, replace the row, or signal change.
	if err := s.setConfig(map[string]string{key: head1}); err != nil {
		t.Fatal(err)
	}
	var tok2 string
	var rowid2 int64
	if err := s.db.QueryRow(`SELECT token FROM continuity_generation`).Scan(&tok2); err != nil {
		t.Fatal(err)
	}
	if err := s.db.QueryRow(`SELECT rowid FROM config WHERE k=?`, key).Scan(&rowid2); err != nil {
		t.Fatal(err)
	}
	if tok2 != tok1 || rowid2 != rowid1 || s.continuityDirty.Load() || changes != 1 {
		t.Fatalf("unchanged setConfig churned: tok changed=%v rowid %d->%d dirty=%v changes=%d", tok2 != tok1, rowid1, rowid2, s.continuityDirty.Load(), changes)
	}

	// An actual value change must still rotate continuity_generation and signal change.
	head2 := strings.Repeat("2", 64)
	if err := s.setConfig(map[string]string{key: head2}); err != nil {
		t.Fatal(err)
	}
	var tok3 string
	if err := s.db.QueryRow(`SELECT token FROM continuity_generation`).Scan(&tok3); err != nil {
		t.Fatal(err)
	}
	if tok3 == tok1 || !s.continuityDirty.Load() || changes != 2 {
		t.Fatalf("changed setConfig did not rotate: tok changed=%v dirty=%v changes=%d", tok3 != tok1, s.continuityDirty.Load(), changes)
	}
}
