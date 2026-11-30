package client

import (
	"encoding/json"
	"testing"
	"time"

	"github.com/misunders2d/agentnet/internal/protocol"
)

// MEL-863 (owner rule 2026-11-30: one person's lost, changed or revoked
// device never stalls a chat). Sergey dismissed an outside guest from his
// phone, later removed that phone, and every send in the DM then failed with
// "human: audience evidence is pending": the old phone's dismissal no longer
// counted, so the guest was active again with held evidence. A verified
// dismissal by a since-removed own device stays final in a DM, exactly as in
// a group (TestDismissedParticipationSurvivesRetiredInviter), and the guest
// never regains access.
func TestDMDismissalSurvivesRemovedDismisser(t *testing.T) {
	w, carol, conv, _, _ := humanWorld(t)
	phone := linked(t, w.alice)
	stopPhone := runAgent(t, phone)
	p, err := w.alice.InviteHuman(tctx(t), conv, carol.Address, nil, "")
	if err != nil {
		t.Fatal(err)
	}
	eventually(t, "human invite", func() bool { return pollState(t, carol, p.PID).State == PartInvited })
	if _, err = carol.AcceptParticipation(tctx(t), p.PID); err != nil {
		t.Fatal(err)
	}
	eventually(t, "guest active at alice", func() bool { return pollState(t, w.alice, p.PID).HumanActive() })
	active := stateAt(t, w.alice, p.PID)
	me, _, err := phone.store.selfPerson(phone.Address)
	if err != nil {
		t.Fatal(err)
	}
	end := protocol.ParticipationEvent{V: 1, Conv: conv, PID: p.PID, Type: protocol.EventDismiss, Prev: active.Decision, TS: time.Now().Unix(),
		Author: protocol.EventAuthor{Person: me.info.Person, Roster: me.info.Roster, Address: phone.Address, Fingerprint: me.info.Fingerprint}}
	end.Sign(phone.id.Sign)
	raw, _ := json.Marshal(end)
	if err = w.alice.store.addParticipationEvent(end, raw); err != nil {
		t.Fatal(err)
	}
	if got := stateAt(t, w.alice, p.PID); got.State != PartDismissed {
		t.Fatalf("phone's dismissal before removal: %+v", got)
	}
	stopPhone()
	if err = w.alice.RemoveDevice(tctx(t), phone.Address); err != nil {
		t.Fatal(err)
	}
	got := stateAt(t, w.alice, p.PID)
	if got.State != PartDismissed || got.Held != 0 || got.Dismissal != end.Hash() || got.Following() || got.Claimable() || got.HumanActive() || len(got.TaskKeys)+len(got.Grant) != 0 {
		t.Fatalf("removed phone's dismissal stopped counting: %+v", got)
	}
	if _, err = w.alice.SendConv(tctx(t), conv, ConvOutgoing{Body: "after the phone left"}); err != nil {
		t.Fatalf("one removed device stalled the DM: %v", err)
	}
	// When the removed phone's key cannot be confirmed here (a key change is
	// pending for its address), its dismissal still does not count and the
	// guest stays active with held evidence: never Following. The DM still
	// sends; only the guest is left out.
	if res, err := w.alice.store.db.Exec(`UPDATE peers SET pending='{}' WHERE address=?`, phone.Address); err != nil {
		t.Fatal(err)
	} else if n, _ := res.RowsAffected(); n != 1 {
		t.Fatalf("pinned phone rows: %d", n)
	}
	held := stateAt(t, w.alice, p.PID)
	if held.State != PartActive || held.Held == 0 || held.Following() || held.Claimable() || held.HumanActive() {
		t.Fatalf("unverifiable dismissal must keep the guest out: %+v", held)
	}
	if _, err = w.alice.SendConv(tctx(t), conv, ConvOutgoing{Body: "still sending"}); err != nil {
		t.Fatalf("held guest evidence stalled the DM: %v", err)
	}
	if n := humanBodyCount(t, carol, conv, "still sending"); n != 0 {
		t.Fatalf("held guest received %d copies", n)
	}
}
