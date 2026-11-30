package client

import (
	"encoding/json"
	"testing"

	"github.com/misunders2d/agentnet/internal/envelope"
)

// decisionAnswer is the host's answer to decision id as held at a: whether
// it came, and the refusal it carries.
func decisionAnswer(t *testing.T, a *Agent, id string) (bool, string) {
	t.Helper()
	var body string
	if a.store.db.QueryRow(`SELECT body FROM inbox WHERE sub = ? AND json_extract(body, '$.decision') = ?`, envelope.SubStatus, id).Scan(&body) != nil {
		return false, ""
	}
	var st envelope.Status
	if err := json.Unmarshal([]byte(body), &st); err != nil {
		t.Fatal(err)
	}
	return true, st.Refused
}

// Owner rule (2026-11-30): "any of my signed in devices should be able to
// confirm". An invitation for bob's agent is accepted from bob's phone,
// which does not run it: the host decides it exactly as if tapped there.
// Someone else's device cannot, and a replayed decision decides nothing
// again.
func TestInviteAcceptedFromAnotherOwnDevice(t *testing.T) {
	w, conv, lids, _ := agentWorld(t)
	phone := linked(t, w.bob)
	p, err := w.alice.InviteAgent(tctx(t), conv, w.bob.Address, lids[:1], nil, "please look")
	if err != nil {
		t.Fatal(err)
	}
	eventually(t, "the phone to see the invitation", func() bool { return pollState(t, phone, p.PID).State == PartInvited })
	info := stateAt(t, phone, p.PID)
	if info.HostHere || info.Host.Address != w.bob.Address || !phone.OwnAgentElsewhere(info) || w.alice.OwnAgentElsewhere(stateAt(t, w.alice, p.PID)) {
		t.Fatalf("the phone's view of the invitation: %+v", info)
	}
	page, err := phone.PageReview()
	if err != nil {
		t.Fatal(err)
	}
	if n := len(page.Conv); n != 1 || page.Conv[0].PID != p.PID || page.Conv[0].Reason != ReviewInvite {
		t.Fatalf("the phone's needs-you list: %+v", page.Conv)
	}
	if action, _, _, _ := phone.InviteDecisionSent(p.PID); action != "" {
		t.Fatal("a decision shows before one was sent")
	}

	// The inviter's device is not the agent owner's: refused, nothing decided.
	sent, err := w.alice.sendInviteDecision(tctx(t), w.bob.Address, w.bob.Self().Fingerprint(), p.PID, info.Invite, "accept")
	if err != nil {
		t.Fatal(err)
	}
	eventually(t, "the refusal", func() bool { ok, _ := decisionAnswer(t, w.alice, sent.ID); return ok })
	if _, why := decisionAnswer(t, w.alice, sent.ID); why == "" || stateAt(t, w.bob, p.PID).State != PartInvited {
		t.Fatalf("another person's device decided the invitation (refusal %q)", why)
	}

	// The owner's phone accepts it.
	sent, err = phone.DecideInviteRemote(tctx(t), p.PID, true)
	if err != nil {
		t.Fatal(err)
	}
	if action, refused, _, _ := phone.InviteDecisionSent(p.PID); action != "accept" || refused != "" {
		t.Fatalf("the sent decision shows as %q (refused %q)", action, refused)
	}
	if page, err = phone.PageReview(); err != nil || len(page.Conv) != 0 {
		t.Fatalf("a sent decision still needs the phone: %+v %v", page.Conv, err)
	}
	eventually(t, "the host to accept", func() bool { return stateAt(t, w.bob, p.PID).State == PartActive })
	eventually(t, "the inviter and the phone to see it accepted", func() bool {
		return pollState(t, w.alice, p.PID).State == PartActive && pollState(t, phone, p.PID).State == PartActive
	})
	eventually(t, "the answer", func() bool { ok, _ := decisionAnswer(t, phone, sent.ID); return ok })
	if _, why := decisionAnswer(t, phone, sent.ID); why != "" {
		t.Fatalf("the accepted decision was answered with a refusal: %q", why)
	}
	if page, err = phone.PageReview(); err != nil || len(page.Conv) != 0 {
		t.Fatalf("the accepted invitation still needs the phone: %+v %v", page.Conv, err)
	}

	// The same decision again: its recorded outcome, no second event.
	before, _ := w.bob.store.participationEvents(conv, p.PID)
	env, err := phone.store.outboxEnvelope(sent.ID)
	if err != nil {
		t.Fatal(err)
	}
	in, err := envelope.Open(env, w.bob.id, w.bob.Address, phone.Self())
	if err != nil {
		t.Fatal(err)
	}
	var d envelope.Decision
	_ = json.Unmarshal([]byte(in.Body), &d)
	if err = w.bob.admitInviteDecision(tctx(t), env, in, phone.Self(), d); err != nil {
		t.Fatal(err)
	}
	if after, _ := w.bob.store.participationEvents(conv, p.PID); len(after) != len(before) {
		t.Fatalf("a replayed decision signed again: %d events, was %d", len(after), len(before))
	}
}

// A decline from another own device declines it; a device that runs the
// agent decides directly instead.
func TestInviteDeclinedFromAnotherOwnDevice(t *testing.T) {
	w, conv, lids, _ := agentWorld(t)
	phone := linked(t, w.bob)
	p, err := w.alice.InviteAgent(tctx(t), conv, w.bob.Address, lids[:1], nil, "please look")
	if err != nil {
		t.Fatal(err)
	}
	eventually(t, "the phone to see the invitation", func() bool { return pollState(t, phone, p.PID).State == PartInvited })
	if _, err = w.bob.DecideInviteRemote(tctx(t), p.PID, false); err == nil {
		t.Fatal("the host sent itself a remote decision")
	}
	if _, err = phone.DecideInviteRemote(tctx(t), p.PID, false); err != nil {
		t.Fatal(err)
	}
	eventually(t, "the host to decline", func() bool { return stateAt(t, w.bob, p.PID).State == PartDeclined })
	eventually(t, "the phone to see it declined", func() bool { return pollState(t, phone, p.PID).State == PartDeclined })
}
