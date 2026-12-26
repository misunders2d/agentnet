package client

import (
	"encoding/json"
	"fmt"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/misunders2d/agentnet/internal/envelope"
	"github.com/misunders2d/agentnet/internal/protocol"
)

func stubAgent(t *testing.T, stub *agentStub, host *Agent) {
	t.Helper()
	if err := host.SetResponder(&Responder{Harness: "agentstub", Dir: stub.dir}); err != nil {
		t.Fatal(err)
	}
}

// answered waits until a shows exactly one answer, attached to the request
// with logical id lid, and that request once.
func answered(t *testing.T, a *Agent, conv, lid string) {
	t.Helper()
	eventually(t, a.Address+" to show the request and its one answer", func() bool {
		msgs, err := a.ConversationMessages(conv)
		if err != nil {
			t.Fatal(err)
		}
		asked, answers := 0, 0
		for _, m := range msgs {
			if m.LID == lid {
				asked++
			}
			if (m.Kind == envelope.KindAnswer || m.Kind == envelope.KindResult) && m.ReplyTo == lid {
				answers++
			}
		}
		return asked == 1 && answers == 1
	})
}

// A question or task for somebody's agent, changed once and sent by the relay
// with the asking device off: the agent runs once, and everyone sees its
// answer to that very message.
func TestHeldAskIsSentWithItsDeviceOff(t *testing.T) {
	for _, kind := range []string{envelope.KindQuestion, envelope.KindTask} {
		t.Run("group "+kind, func(t *testing.T) {
			stub := installAgentStub(t)
			w, carol, p, stops := groupTurnsFixture(t)
			stubAgent(t, stub, w.bob)
			allowAsker(t, w.bob, w.alice, true)
			heldAskOff(t, stub, w, p.State.Conv, kind, p6Member(t, w.alice, w.bob, p.State.Conv).PID, stops[w.alice], carol)
		})
		t.Run("direct chat "+kind, func(t *testing.T) {
			stub := installAgentStub(t)
			w, conv, stop := heldWorld(t)
			// Bob knows alice's key from her first message; only then can he allow her tasks.
			eventually(t, "bob to have the first message", func() bool {
				_, n := convMsg(t, w.bob, conv, func(m ConvMessage) bool { return m.Body == "hello" })
				return n == 1
			})
			stubAgent(t, stub, w.bob)
			heldAskOff(t, stub, w, conv, kind, participate(t, w, conv, nil, []string{w.alice.Self().Fingerprint()}), stop)
		})
	}
	t.Run("direct chat with a guest", func(t *testing.T) {
		w, carol, conv, _, stub := humanWorld(t)
		stubAgent(t, stub, w.bob)
		guest, err := w.alice.InviteHuman(tctx(t), conv, carol.Address, nil, "")
		if err != nil {
			t.Fatal(err)
		}
		eventually(t, "the invitation", func() bool { return pollState(t, carol, guest.PID).State == PartInvited })
		if _, err = carol.AcceptParticipation(tctx(t), guest.PID); err != nil {
			t.Fatal(err)
		}
		eventually(t, "the acceptance", func() bool { return stateAt(t, w.alice, guest.PID).HumanActive() })
		pid := participate(t, w, conv, nil, nil)
		heldAskOff(t, stub, w, conv, envelope.KindQuestion, pid, nil, carol)
	})
}

func heldAskOff(t *testing.T, stub *agentStub, w *world, conv, kind, pid string, stop func(), others ...*Agent) {
	t.Helper()
	in := scheduleIn(conv, "FIRST_WORDS", time.Hour)
	in.ID = protocol.NewID()
	s, err := w.alice.ScheduleAsk(in, pid, kind, protocol.NewID())
	if err != nil {
		t.Fatal(err)
	}
	if s.ID != in.ID || s.AskPID != "" && s.AskPID != pid {
		t.Fatalf("saved %+v", s)
	}
	if got := scheduleOf(t, w.alice, s.ID); got.AskPID != pid {
		t.Fatalf("the list does not say whom it asks: %+v", got)
	}
	held := heldOnRelay(t, w.alice, s.ID)
	if _, err = w.alice.EditScheduledSend(s.ID, held.Rev, scheduleIn(conv, "SECOND_WORDS", 4*time.Second)); err != nil {
		t.Fatal(err)
	}
	eventually(t, "the change on the relay", func() bool {
		got := scheduleOf(t, w.alice, s.ID)
		return got.heldRev > held.heldRev && got.Sync == ScheduleOnRelay
	})
	if stub.runs() != 0 {
		t.Fatal("the agent ran before the time")
	}
	if stop != nil {
		stop()
	}
	answered(t, w.bob, conv, s.ID)
	for _, a := range others {
		answered(t, a, conv, s.ID)
	}
	if stub.runs() != 1 || !strings.Contains(stub.last(), "SECOND_WORDS") || strings.Contains(stub.last(), "FIRST_WORDS") {
		t.Fatalf("the agent ran %d times with %s", stub.runs(), stub.last())
	}
	if stop != nil {
		runAgent(t, w.alice)
	}
	answered(t, w.alice, conv, s.ID)
	if got := scheduleOf(t, w.alice, s.ID); got.State != ScheduledSent {
		t.Fatalf("after it was sent: %+v", got)
	}
}

// The scheduling device's own agent, in a chat with somebody else: it runs once,
// at the time and not before, also when that device was off then.
func TestHeldAskOfThisDevicesAgent(t *testing.T) {
	for _, off := range []bool{false, true} {
		t.Run(fmt.Sprintf("off=%v", off), func(t *testing.T) {
			stub := installAgentStub(t)
			w, carol, p, stops := groupTurnsFixture(t)
			conv := p.State.Conv
			stubAgent(t, stub, w.alice)
			own := p6Member(t, w.alice, w.alice, conv)
			s, err := w.alice.ScheduleAsk(scheduleIn(conv, "MY_OWN_AGENT", 4*time.Second), own.PID, envelope.KindTask, "")
			if err != nil {
				t.Fatal(err)
			}
			heldOnRelay(t, w.alice, s.ID)
			var jobs int
			if err = w.alice.store.db.QueryRow(`SELECT count(*) FROM inbox WHERE conv=? AND lid=?`, conv, s.ID).Scan(&jobs); err != nil || jobs != 0 || stub.runs() != 0 {
				t.Fatalf("before its time: %d jobs, %d runs, %v", jobs, stub.runs(), err)
			}
			if off {
				stops[w.alice]()
				eventually(t, "the request without its device", func() bool { return countBody(t, w.bob, conv, "in:MY_OWN_AGENT") == 1 })
				if stub.runs() != 0 {
					t.Fatal("it ran with its device off")
				}
				runAgent(t, w.alice)
			}
			for _, a := range []*Agent{w.alice, w.bob, carol} {
				answered(t, a, conv, s.ID)
			}
			if stub.runs() != 1 {
				t.Fatalf("it ran %d times", stub.runs())
			}
		})
	}
}

// Another own device shows whom it asks, and changing it there keeps that: it
// is sealed again as the same request with the first device off.
func TestHeldAskChangedOnAnotherDevice(t *testing.T) {
	stub := installAgentStub(t)
	w, conv, stop := heldWorld(t)
	stubAgent(t, stub, w.bob)
	phone := linked(t, w.alice)
	theChatOn(t, phone, conv)
	pid := participate(t, w, conv, nil, nil)
	me, _, err := w.alice.store.selfPerson(w.alice.Address)
	if err != nil {
		t.Fatal(err)
	}
	if err = w.bob.Approve(me.info.Person); err != nil { // the person, not only the laptop
		t.Fatal(err)
	}
	eventually(t, "the agent on the phone", func() bool { p, err := phone.Participation(pid); return err == nil && p.Claimable() })
	s, err := w.alice.ScheduleAsk(scheduleIn(conv, "ASKED_ON_THE_LAPTOP", time.Hour), pid, envelope.KindQuestion, "")
	if err != nil {
		t.Fatal(err)
	}
	seen := heldOnRelay(t, phone, s.ID)
	if seen.AskPID != pid || !sameScheduledAsk(seen.Ask, scheduleOf(t, w.alice, s.ID).Ask) {
		t.Fatalf("the phone shows %+v asking %+v", seen, seen.Ask)
	}
	stop()
	if _, err = phone.EditScheduledSend(s.ID, seen.Rev, scheduleIn(conv, "CHANGED_ON_THE_PHONE", 3*time.Second)); err != nil {
		t.Fatal(err)
	}
	answered(t, w.bob, conv, s.ID)
	answered(t, phone, conv, s.ID)
	if stub.runs() != 1 || !strings.Contains(stub.last(), "CHANGED_ON_THE_PHONE") {
		t.Fatalf("the agent ran %d times with %s", stub.runs(), stub.last())
	}
	runAgent(t, w.alice)
	answered(t, w.alice, conv, s.ID)
}

// An agent that left the chat is not asked: a device that is on takes the
// message back and says so, and with every device off the agent's side
// refuses it.
func TestHeldAskOfAnAgentThatLeft(t *testing.T) {
	for _, off := range []bool{false, true} {
		t.Run(fmt.Sprintf("off=%v", off), func(t *testing.T) {
			stub := installAgentStub(t)
			w, carol, p, stops := groupTurnsFixture(t)
			conv := p.State.Conv
			stubAgent(t, stub, w.bob)
			allowAsker(t, w.bob, w.alice, true)
			member := p6Member(t, w.alice, w.bob, conv)
			s, err := w.alice.ScheduleAsk(scheduleIn(conv, "FOR_ONE_WHO_LEFT", 6*time.Second), member.PID, envelope.KindTask, "")
			if err != nil {
				t.Fatal(err)
			}
			heldOnRelay(t, w.alice, s.ID)
			if off {
				stops[w.alice]()
			}
			if _, err = w.bob.DismissParticipation(tctx(t), member.PID); err != nil {
				t.Fatal(err)
			}
			if off {
				time.Sleep(time.Until(s.Due) + 1500*time.Millisecond)
				runAgent(t, w.alice)
				eventually(t, "alice to learn that it went out", func() bool { return scheduleOf(t, w.alice, s.ID).State == ScheduledSent })
				if state := jobState(t, w.bob, s.ID); state != "" {
					t.Fatalf("the agent's side took it: %s", state)
				}
			} else {
				eventually(t, "alice to be told", func() bool { return scheduleOf(t, w.alice, s.ID).State == ScheduledNeedsReview })
				got := scheduleOf(t, w.alice, s.ID)
				if !strings.Contains(got.Detail, "no longer") || !strings.Contains(got.Detail, "not sent") || strings.Contains(got.Detail, "still goes out") {
					t.Fatalf("it says %q", got.Detail)
				}
				time.Sleep(time.Until(s.Due) + 1500*time.Millisecond)
				for _, a := range []*Agent{w.bob, carol} {
					if n := countBody(t, a, conv, "in:FOR_ONE_WHO_LEFT"); n != 0 {
						t.Fatalf("%s got a message for an agent that left", a.Address)
					}
				}
				if got = scheduleOf(t, w.alice, s.ID); got.State != ScheduledNeedsReview {
					t.Fatalf("later: %+v", got)
				}
				if got, err = w.alice.CancelScheduledSend(s.ID, got.Rev); err != nil || got.State != ScheduledCancelled || got.Sync != "" {
					t.Fatalf("cancel: %+v %v", got, err)
				}
			}
			if stub.runs() != 0 {
				t.Fatal("an agent that left the chat ran")
			}
		})
	}
}

// A message that opens a topic, plain or for an agent: the topic starts with it.
func TestHeldScheduleOpensATopic(t *testing.T) {
	stub := installAgentStub(t)
	w, carol, p, stops := groupTurnsFixture(t)
	conv := p.State.Conv
	stubAgent(t, stub, w.bob)
	allowAsker(t, w.bob, w.alice, true)
	member := p6Member(t, w.alice, w.bob, conv)
	plain, ask := scheduleIn(conv, "OPENS_A_TOPIC", 5*time.Second), scheduleIn(conv, "ASKS_IN_A_NEW_TOPIC", 5*time.Second)
	plain.Topic, ask.Topic = protocol.NewID(), protocol.NewID()
	first, err := w.alice.ScheduleSend(plain)
	if err != nil {
		t.Fatal(err)
	}
	second, err := w.alice.ScheduleAsk(ask, member.PID, envelope.KindQuestion, "")
	if err != nil {
		t.Fatal(err)
	}
	heldOnRelay(t, w.alice, first.ID)
	heldOnRelay(t, w.alice, second.ID)
	stops[w.alice]()
	for _, a := range []*Agent{w.bob, carol} {
		eventually(t, a.Address+" to have both topics", func() bool {
			_, one := convMsg(t, a, conv, func(m ConvMessage) bool { return m.LID == first.ID && m.Topic == plain.Topic && m.ReplyTo == "" })
			_, two := convMsg(t, a, conv, func(m ConvMessage) bool { return m.LID == second.ID && m.Topic == ask.Topic && m.ReplyTo == "" })
			_, reply := convMsg(t, a, conv, func(m ConvMessage) bool {
				return m.Kind == envelope.KindAnswer && m.ReplyTo == second.ID && m.Topic == ask.Topic
			})
			return one == 1 && two == 1 && reply == 1
		})
	}
}

// Pressing Save twice, or its answer lost, is one schedule; the same id for
// another agent is refused.
func TestScheduleAskRetry(t *testing.T) {
	w, conv, _ := heldWorld(t)
	pid := participate(t, w, conv, nil, nil)
	in := scheduleIn(conv, "once", time.Hour)
	in.ID = protocol.NewID()
	group := protocol.NewID()
	first, err := w.alice.ScheduleAsk(in, pid, envelope.KindQuestion, group)
	if err != nil {
		t.Fatal(err)
	}
	again, err := w.alice.ScheduleAsk(in, pid, envelope.KindQuestion, group)
	if err != nil || again.ID != first.ID {
		t.Fatalf("again: %+v %v", again, err)
	}
	if _, err = w.alice.ScheduleAsk(in, pid, envelope.KindTask, group); err == nil {
		t.Fatal("a task took a question's id")
	}
	if _, err = w.alice.ScheduleSend(in); err == nil {
		t.Fatal("a message took a question's id")
	}
	all, err := w.alice.ScheduledSends(false)
	if err != nil || len(all) != 1 {
		t.Fatalf("%d schedules, %v", len(all), err)
	}
	raw, _ := json.Marshal(all[0])
	if !strings.Contains(string(raw), `"ask_pid":"`+pid+`"`) || strings.Contains(string(raw), "host_") {
		t.Fatalf("shown as %s", raw)
	}
	if _, err = w.alice.DismissParticipation(tctx(t), pid); err != nil {
		t.Fatal(err)
	}
	if _, err = w.alice.ScheduleAsk(in, pid, envelope.KindQuestion, group); err != nil {
		t.Fatalf("the same save after the agent left: %v", err)
	}
	in.ID = ""
	if _, err = w.alice.ScheduleAsk(in, pid, envelope.KindQuestion, group); err == nil {
		t.Fatal("scheduled for an agent that left")
	}
	if !slices.ContainsFunc(all, func(s ScheduledSend) bool { return s.ID == first.ID }) {
		t.Fatal("the schedule is gone")
	}
}
