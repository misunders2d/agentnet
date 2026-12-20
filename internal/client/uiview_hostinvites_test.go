package client

import (
	"encoding/json"
	"fmt"
	"testing"
	"time"

	"github.com/misunders2d/agentnet/internal/protocol"
)

func TestHostInvitesGroupHistory(t *testing.T) {
	stub := installAgentStub(t)
	w, _, packet, _ := groupTurnsFixture(t)
	conv := packet.State.Conv
	record, err := w.bob.CreateLocalAgent("Group helper", Responder{Harness: "agentstub", Dir: stub.dir})
	if err != nil {
		t.Fatal(err)
	}
	if err := w.bob.PublishAgentCatalog(tctx(t)); err != nil {
		t.Fatal(err)
	}
	p, err := w.alice.InviteNamedAgent(tctx(t), conv, w.bob.Address, record.ID, nil, nil, "group help")
	if err != nil {
		t.Fatal(err)
	}
	eventually(t, "invite at bob", func() bool { return stateAt(t, w.bob, p.PID).State == PartInvited })
	if _, err := w.bob.DeclineParticipation(tctx(t), p.PID); err != nil {
		t.Fatal(err)
	}
	events, err := w.bob.store.participationEvents(conv, p.PID)
	if err != nil {
		t.Fatal(err)
	}
	var invite, decline protocol.ParticipationEvent
	for _, e := range events {
		switch e.Type {
		case protocol.EventInvite:
			invite = e
		case protocol.EventDecline:
			decline = e
		}
	}
	if invite.Type == "" || decline.Type == "" {
		t.Fatal("fixture missing invite or decline")
	}

	const settled, waiting = 300, 12
	const arrival = 1_700_000_000
	tx, err := w.bob.store.db.Begin()
	if err != nil {
		t.Fatal(err)
	}
	defer tx.Rollback()
	insert := func(e protocol.ParticipationEvent, at int64) {
		t.Helper()
		raw, err := json.Marshal(e)
		if err != nil {
			t.Fatal(err)
		}
		if err := storeParticipationEvent(tx, e, raw); err != nil {
			t.Fatal(err)
		}
		if _, err := tx.Exec("UPDATE participation_events SET received_at=? WHERE hash=?", at, e.Hash()); err != nil {
			t.Fatal(err)
		}
	}
	for i := range settled + waiting + 1 {
		ev := invite
		ev.PID = fmt.Sprintf("%032x", i+1)
		if i == settled+waiting {
			scope := *ev.Group
			scope.Hash = "invalid proof"
			ev.Group = &scope
		}
		ev.Sign(w.alice.id.Sign)
		at := int64(arrival + i/2)
		insert(ev, at)
		if i < settled {
			end := decline
			end.PID, end.Prev = ev.PID, ev.Hash()
			end.Sign(w.bob.id.Sign)
			insert(end, at+1000)
		}
	}
	if err := tx.Commit(); err != nil {
		t.Fatal(err)
	}

	const samples = 5
	started := time.Now()
	for range samples {
		got, err := w.bob.hostInvites()
		if err != nil || len(got) != waiting {
			t.Fatalf("review has %d invitations, want %d: %v", len(got), waiting, err)
		}
		for i, row := range got {
			if row.PID != fmt.Sprintf("%032x", settled+i+1) || row.Conv != conv ||
				row.From != w.alice.Address || row.Body != "group help" ||
				row.Reason != ReviewInvite || row.At.Unix() != int64(arrival+(settled+i)/2) {
				t.Fatalf("review row %d: %+v", i, row)
			}
		}
	}
	t.Logf("%d settled, %d waiting, 1 invalid proof: %v per hostInvites (%d reads)", settled+1, waiting, time.Since(started)/samples, samples)

	// New writes must be visible on the next read.
	pid := fmt.Sprintf("%032x", settled+1)
	if _, err := w.bob.DeclineParticipation(tctx(t), pid); err != nil {
		t.Fatal(err)
	}
	got, err := w.bob.hostInvites()
	if err != nil || len(got) != waiting-1 || got[0].PID == pid {
		t.Fatalf("review after decline: %+v, %v", got, err)
	}
}
