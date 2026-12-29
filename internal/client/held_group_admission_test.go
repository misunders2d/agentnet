package client

import (
	"encoding/json"
	"strings"
	"testing"

	"github.com/misunders2d/agentnet/internal/envelope"
)

func TestHeldGroupAdmissionRefusesBeforeInboxWrite(t *testing.T) {
	w, carol, packet, stops := groupTurnsFixture(t)
	guest := proofReader(t, w, "held-group-guest")
	stopGuest := runAgent(t, guest)
	publishGroupFixtureCaps(t, guest, true)
	for _, a := range []*Agent{w.alice, w.bob, carol, guest} {
		roomReader(t, a)
	}
	ctx := tctx(t)
	conv := packet.State.Conv
	invite, e := w.alice.InviteHuman(ctx, conv, guest.Address, nil, "synthetic audience")
	if e != nil {
		t.Fatal(e)
	}
	eventually(t, "guest invitation", func() bool { p, e := guest.Participation(invite.PID); return e == nil && p.State == PartInvited })
	if _, e = guest.AcceptParticipation(ctx, invite.PID); e != nil {
		t.Fatal(e)
	}
	eventually(t, "guest accepted", func() bool { p, e := w.alice.Participation(invite.PID); return e == nil && p.HumanActive() })
	stopGuest()
	stops[w.alice]()
	sent, e := w.alice.SendConv(ctx, conv, ConvOutgoing{Body: strings.Repeat("synthetic ", 450)})
	if e != nil {
		t.Fatal(e)
	}
	var raw string
	if e = w.alice.store.db.QueryRow("SELECT envelope FROM outbox WHERE lid=? AND recipient=?", sent.LID, guest.Address).Scan(&raw); e != nil {
		t.Fatal(e)
	}
	var env envelope.Envelope
	if e = json.Unmarshal([]byte(raw), &env); e != nil {
		t.Fatal(e)
	}
	in, e := envelope.Open(env, guest.id, guest.Address, w.alice.Self())
	if e != nil || in.Human == nil {
		t.Fatalf("captured proof missing: %v", e)
	}
	if _, e = w.alice.DismissParticipation(ctx, invite.PID); e != nil {
		t.Fatal(e)
	}
	if e = w.alice.store.db.QueryRow("SELECT envelope FROM outbox WHERE pid=? AND sub='event' AND recipient=? AND json_extract(body,'$.type')='dismiss'", invite.PID, guest.Address).Scan(&raw); e != nil {
		t.Fatal(e)
	}
	var end envelope.Envelope
	if e = json.Unmarshal([]byte(raw), &end); e != nil {
		t.Fatal(e)
	}
	if e = guest.accept(ctx, end); e != nil {
		t.Fatal(e)
	}
	if p, e := guest.Participation(invite.PID); e != nil || p.State != PartDismissed {
		t.Fatalf("end absent: %v %v", p.State, e)
	}
	if e = guest.accept(ctx, env); e != nil {
		t.Fatal(e)
	}
	var reason, detail string
	if e = guest.store.db.QueryRow("SELECT reason,detail_code FROM quarantine WHERE id=?", env.ID).Scan(&reason, &detail); e != nil || reason != reasonProof {
		t.Fatalf("not held: %v %v", reason, e)
	}
	for range 3 {
		if _, checked, e := guest.recheckHeld(ctx, env, nil); e != nil || !checked {
			t.Fatalf("retry: %v %v", checked, e)
		}
		if inboxCount(t, guest, "id=?", in.ID) != 0 {
			t.Fatal("ended reader was admitted")
		}
	}
	if _, e = guest.store.db.Exec(`CREATE TRIGGER reject_attempted_held_inbox BEFORE INSERT ON inbox BEGIN SELECT RAISE(FAIL, 'attempted inbox write'); END`); e != nil {
		t.Fatal(e)
	}
	me, _, e := guest.store.selfPerson(guest.Address)
	if e != nil {
		t.Fatal(e)
	}
	sp, ok, e := guest.store.personByID(packet.State.Actor)
	if e != nil || !ok {
		t.Fatalf("sender proof: %v", e)
	}
	var refused string
	e = guest.admitGroupTurn(ctx, env, in, packet.Root, me, sp, w.alice.Self(), true, func(reason, why string) error { refused = why; return nil })
	if e != nil || (refused != "human: captured consent differs from local proof" && refused != "human: author or reader participation ended or is held") {
		t.Fatalf("expected captured-audience refusal before insert, got %q, %v", refused, e)
	}

}
