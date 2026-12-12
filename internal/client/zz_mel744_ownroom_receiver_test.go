package client

import (
	"strings"
	"testing"

	"github.com/misunders2d/agentnet/internal/envelope"
	"github.com/misunders2d/agentnet/internal/protocol"
)

// MEL-744: from a Pi or OMP session, `agentnet task --agent ID own-host TEXT`
// posts in the person's My agents room, in the session's topic, and its
// result returns to the asking live session. Topic-only copies otherwise
// still refuse a selected agent or session as reply receiver: another
// group, a visitor (another person's agent), a mismatched topic, an
// unregistered or foreign session, a managed agent or an on-close handoff.
func TestMEL744OwnRoomLiveSessionReceivesResult(t *testing.T) {
	stub := installAgentStub(t)
	Harnesses["roomasker"] = Harnesses["agentstub"] // one enabled agent per harness per device
	t.Cleanup(func() { delete(Harnesses, "roomasker") })
	w := newWorld(t, "")
	persons(t, w.alice)
	runAgent(t, w.alice)
	phone := linked(t, w.alice) // the person's other device ("admin/zenbook")
	publishGroupFixtureCaps(t, w.alice, true)
	publishGroupFixtureCaps(t, phone, true)
	a := w.alice
	asker, err := a.CreateLocalAgent("asker", Responder{Harness: "roomasker", Dir: stub.dir})
	if err != nil {
		t.Fatal(err)
	}
	desk, err := phone.CreateLocalAgent("desk", Responder{Harness: "agentstub", Dir: stub.dir})
	if err != nil {
		t.Fatal(err)
	}
	for _, d := range []*Agent{a, phone} {
		if err = d.PublishAgentCatalog(tctx(t)); err != nil {
			t.Fatal(err)
		}
	}
	from, err := a.SessionAgent("", asker.ID)
	if err != nil {
		t.Fatal(err)
	}
	owner, call := nativeReceiverFixture(t, a, "pi")
	live := ReplyReceiver{Kind: "live_session", SessionHandle: owner.Handle}
	task := AgentRoomAsk{From: from, SessionKey: "pi/" + owner.Handle, Host: phone.Address, AgentID: desk.ID, Kind: envelope.KindTask, Body: "rebase the fix branch", Receiver: &live}
	sent, err := a.SendAgentRoomAsk(tctx(t), task)
	if err != nil {
		t.Fatalf("own agent's live session refused in the own My agents room: %v", err)
	}
	room, err := a.MyAgentsRoom(tctx(t))
	if err != nil || sent.Conv != room || sent.Topic == "" {
		t.Fatalf("task outside the My agents room topic: %+v %v", sent, err)
	}
	result := replyAt(t, a, room, sent.ID)
	var b ReplyReceiverBinding
	eventually(t, "the result bound to the asking session", func() bool {
		b = groupReceiverBound(t, a, sent.LID)
		return len(b.Inputs) == 1
	})
	if b.Receiver.Kind != "live_session" || b.Receiver.SessionHandle != owner.Handle {
		t.Fatalf("bound to another receiver: %+v", b.Receiver)
	}
	d, err := a.TakeReplyReceiverInput(call)
	if err != nil || d == nil || d.InputID != result.ID {
		t.Fatalf("asking session did not take the result %s: %+v %v", result.ID, d, err)
	}

	// The exact triple, checked again inside the sending transaction.
	prepared := func(r ReplyReceiver, conv string) *replyBinding {
		t.Helper()
		pb, e := a.prepareReplyReceiver(&r)
		if e != nil {
			t.Fatal(e)
		}
		if e = a.allowOwnRoomSession(conv, pb); e != nil {
			t.Fatal(e)
		}
		return pb
	}
	in := envelope.Inner{Conv: room, PID: sent.To, Topic: sent.Topic, Kind: envelope.KindTask}
	if err = checkTopicReplyReceiver(a.store.db, prepared(live, room), in); err != nil {
		t.Fatalf("control: exact triple refused: %v", err)
	}
	refused := func(what string, pb *replyBinding, in envelope.Inner) {
		t.Helper()
		if e := checkTopicReplyReceiver(a.store.db, pb, in); e == nil || !strings.Contains(e.Error(), "Topic-only sharing") {
			t.Fatalf("%s: not refused: %v", what, e)
		}
	}
	mismatched := in
	mismatched.Topic = protocol.NewID()
	refused("mismatched topic", prepared(live, room), mismatched)
	if ok, e := prepared(live, room).ownRoom(a.store.db, mismatched); ok || e != nil {
		t.Fatalf("own-room check admitted a mismatched topic: %t %v", ok, e)
	}
	// A spoofed or stale handle passed past registration still fails here.
	spoofed := prepared(live, room)
	spoofed.receiver.SessionHandle = "not-registered"
	refused("unregistered session", spoofed, in)
	handoff := prepared(live, room)
	handoff.receiver.OnClose = &ManagedReplyHandoff{AgentID: asker.ID, Instructions: "continue", Mode: envelope.KindTask}
	refused("on-close handoff", handoff, in)
	local, err := a.CreateLocalAgent("local continuation", Responder{Harness: "agentstub", Dir: stub.dir})
	if err != nil {
		t.Fatal(err)
	}
	managed := prepared(ReplyReceiver{Kind: "managed_agent", AgentID: local.ID, Instructions: "continue locally", Mode: envelope.KindQuestion}, room)
	if managed.ownRoom != nil {
		t.Fatal("managed agent receiver armed the own-room exception")
	}
	refused("managed agent receiver", managed, in)

	// The asked participation as a visitor, another person's device, a guest,
	// or invited by another person: each fails closed.
	for _, c := range []struct{ what, path, value string }{
		{"visitor", "$.group.host_role", "visitor"},
		{"another person's device", "$.host.address", "bob/desk"},
		{"another key", "$.host.fingerprint", "00000000-11111111-22222222-33333333"},
		{"guest", "$.parent", strings.Repeat("a", 64)},
		{"invited by another person", "$.author.address", "bob/desk"},
	} {
		tx, e := a.store.db.Begin()
		if e != nil {
			t.Fatal(e)
		}
		if _, e = tx.Exec(`UPDATE participation_events SET event=json_set(event,?,?) WHERE conv=? AND pid=? AND type IN ('invite','scope')`, c.path, c.value, room, sent.To); e != nil {
			tx.Rollback()
			t.Fatal(e)
		}
		pb := prepared(live, room)
		ok, e := pb.ownRoom(tx, in)
		tx.Rollback()
		if ok || e != nil {
			t.Fatalf("%s admitted: %t %v", c.what, ok, e)
		}
	}

	// Through the real send path: nothing is bound when refused.
	bindings := func() int {
		var n int
		if e := a.store.db.QueryRow(`SELECT count(*) FROM reply_receivers`).Scan(&n); e != nil {
			t.Fatal(e)
		}
		return n
	}
	before := bindings()
	mtask := task
	mtask.Receiver = &ReplyReceiver{Kind: "managed_agent", AgentID: local.ID, Instructions: "continue locally", Mode: envelope.KindQuestion}
	if _, err = a.SendAgentRoomAsk(tctx(t), mtask); err == nil || !strings.Contains(err.Error(), "Topic-only sharing") {
		t.Fatalf("managed agent receiver in the room topic: %v", err)
	}
	foreign, _ := nativeReceiverFixture(t, phone, "pi") // registered in another home
	for _, handle := range []string{"not-registered", foreign.Handle} {
		stask := task
		stask.Receiver = &ReplyReceiver{Kind: "live_session", SessionHandle: handle}
		if _, err = a.SendAgentRoomAsk(tctx(t), stask); err == nil || !strings.Contains(err.Error(), "not registered") {
			t.Fatalf("session %q not registered here: %v", handle, err)
		}
	}
	// Registered-but-inactive live session in this home is refused too.
	inactive, closeInactive := nativeReceiverFixture(t, a, "pi")
	if err = a.CloseReplySession(closeInactive); err != nil {
		t.Fatal(err)
	}
	itask := task
	itask.Receiver = &ReplyReceiver{Kind: "live_session", SessionHandle: inactive.Handle}
	if _, err = a.SendAgentRoomAsk(tctx(t), itask); err == nil || !strings.Contains(err.Error(), "Topic-only sharing") {
		t.Fatalf("inactive live session receiver accepted: %v", err)
	}
	// Another group's topic-only participation keeps the refusal.
	other, err := a.CreateGroup(tctx(t), "Release room")
	if err != nil {
		t.Fatal(err)
	}
	conv := other.State.Conv
	topic := protocol.NewID()
	keys, err := a.ownHumanTaskKeys()
	if err != nil {
		t.Fatal(err)
	}
	part, err := a.InviteAgentInScope(tctx(t), conv, phone.Address, desk.ID, nil, keys, "", &topic)
	if err != nil {
		t.Fatal(err)
	}
	eventually(t, "the desk agent joins the other group's topic", func() bool {
		p, e := a.Participation(part.PID)
		return e == nil && p.Claimable()
	})
	if pb := prepared(live, conv); pb.ownRoom != nil {
		t.Fatal("another group armed the own-room exception")
	}
	if _, err = a.AskAgentInTopic(tctx(t), part.PID, envelope.KindTask, "outside the own room", topic, &live); err == nil || !strings.Contains(err.Error(), "Topic-only sharing") {
		t.Fatalf("another group's topic accepted a live session receiver: %v", err)
	}
	if after := bindings(); after != before {
		t.Fatalf("a refused send bound a receiver: %d -> %d", before, after)
	}
}
