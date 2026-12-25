package client

import (
	"encoding/json"
	"net/http"
	"os"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/misunders2d/agentnet/internal/envelope"
	"github.com/misunders2d/agentnet/internal/protocol"
	"github.com/misunders2d/agentnet/internal/testhub"
)

// heldWorld is a DM whose relay holds schedules, with alice's stop function.
func heldWorld(t *testing.T) (*world, string, func()) {
	t.Helper()
	w, conv := scheduledWorld(t)
	stop := runAgent(t, w.alice)
	// A chat with a message in it, so that a device linked later has it.
	if _, err := w.alice.SendConv(tctx(t), conv, ConvOutgoing{Body: "hello"}); err != nil {
		t.Fatal(err)
	}
	return w, conv, stop
}

func scheduleIn(conv, body string, in time.Duration) ScheduledSendInput {
	return ScheduledSendInput{Conv: conv, Body: body, Due: time.Now().Add(in + time.Second - 1).Truncate(time.Second), Timezone: "Europe/Kyiv"}
}

func heldOnRelay(t *testing.T, a *Agent, id string) ScheduledSend {
	t.Helper()
	eventually(t, a.Address+" shows the schedule on the relay", func() bool {
		s, ok, err := a.ScheduledSend(id)
		return err == nil && ok && s.State == ScheduledPending && s.Sync == ScheduleOnRelay
	})
	return scheduleOf(t, a, id)
}

func countBody(t *testing.T, a *Agent, conv, line string) int {
	t.Helper()
	n := 0
	for _, b := range convBodies(t, a, conv) {
		if b == line {
			n++
		}
	}
	return n
}

// The person's laptop may be off when its message is due: the relay sends it,
// once, and the laptop shows it as sent when it is back.
func TestHeldScheduleIsSentWithItsDeviceOff(t *testing.T) {
	w, conv, stop := heldWorld(t)
	s, err := w.alice.ScheduleSend(scheduleIn(conv, "from a laptop that is off", 3*time.Second))
	if err != nil {
		t.Fatal(err)
	}
	if s.Sync != ScheduleOnDevice {
		t.Fatalf("a schedule just saved is %q", s.Sync)
	}
	heldOnRelay(t, w.alice, s.ID)
	stop()
	eventually(t, "bob to receive it", func() bool { return countBody(t, w.bob, conv, "in:from a laptop that is off") == 1 })
	if now := time.Now(); now.Before(s.Due.Truncate(time.Second)) {
		t.Fatalf("it went out %v early", s.Due.Sub(now))
	}
	runAgent(t, w.alice)
	eventually(t, "alice to show it sent", func() bool { return scheduleOf(t, w.alice, s.ID).State == ScheduledSent })
	eventually(t, "its receipt", func() bool {
		var st string
		_ = w.alice.store.db.QueryRow(`SELECT state FROM outbox WHERE lid=?`, s.ID).Scan(&st)
		return st == protocol.StateDelivered
	})
	if n := countBody(t, w.alice, conv, "out:from a laptop that is off"); n != 1 {
		t.Fatalf("alice shows it %d times", n)
	}
	if n := countBody(t, w.bob, conv, "in:from a laptop that is off"); n != 1 {
		t.Fatalf("bob has it %d times", n)
	}
}

// Every own device lists it, any may change or cancel it, and it goes out once
// whichever device is on.
func TestHeldScheduleOnEveryOwnDevice(t *testing.T) {
	w, conv, stop := heldWorld(t)
	phone := linked(t, w.alice)
	theChatOn(t, phone, conv)
	s, err := w.alice.ScheduleSend(scheduleIn(conv, "first words", time.Hour))
	if err != nil {
		t.Fatal(err)
	}
	seen := heldOnRelay(t, phone, s.ID)
	if seen.Body != "first words" || seen.Conv != conv || seen.Due.Unix() != s.Due.Unix() || seen.Timezone != s.Timezone {
		t.Fatalf("the phone shows %+v", seen)
	}
	// Changed on the phone, seen on the laptop.
	in := scheduleIn(conv, "second words", 2*time.Hour)
	if _, err = phone.EditScheduledSend(s.ID, seen.Rev, in); err != nil {
		t.Fatal(err)
	}
	eventually(t, "the change on the laptop", func() bool {
		now := scheduleOf(t, w.alice, s.ID)
		return now.Body == "second words" && now.Sync == ScheduleOnRelay
	})
	// The laptop is off; the phone sends it now.
	stop()
	now := heldOnRelay(t, phone, s.ID)
	if _, err = phone.SendScheduledNow(tctx(t), s.ID, now.Rev); err != nil {
		t.Fatal(err)
	}
	eventually(t, "bob to receive it", func() bool { return countBody(t, w.bob, conv, "in:second words") == 1 })
	eventually(t, "the phone to show it sent", func() bool { return scheduleOf(t, phone, s.ID).State == ScheduledSent })
	runAgent(t, w.alice)
	eventually(t, "the laptop to show it sent", func() bool {
		return scheduleOf(t, w.alice, s.ID).State == ScheduledSent && countBody(t, w.alice, conv, "out:second words") == 1
	})
	if got := convBodies(t, w.bob, conv); slices.Contains(got, "in:first words") {
		t.Fatalf("the replaced words went out: %v", got)
	}
	for _, a := range []*Agent{w.alice, phone} {
		if n := countBody(t, a, conv, "out:second words"); n != 1 {
			t.Fatalf("%s shows it %d times", a.Address, n)
		}
	}
}

func TestHeldScheduleCancelledOnAnotherDevice(t *testing.T) {
	w, conv, stop := heldWorld(t)
	phone := linked(t, w.alice)
	theChatOn(t, phone, conv)
	s, err := w.alice.ScheduleSend(scheduleIn(conv, "never mind", 4*time.Second))
	if err != nil {
		t.Fatal(err)
	}
	seen := heldOnRelay(t, phone, s.ID)
	stop()
	if _, err = phone.CancelScheduledSend(s.ID, seen.Rev); err != nil {
		t.Fatal(err)
	}
	eventually(t, "the cancel on the relay", func() bool {
		now := scheduleOf(t, phone, s.ID)
		return now.State == ScheduledCancelled && now.Sync == ""
	})
	time.Sleep(time.Until(s.Due) + 1500*time.Millisecond)
	runAgent(t, w.alice)
	eventually(t, "the cancel on the laptop", func() bool { return scheduleOf(t, w.alice, s.ID).State == ScheduledCancelled })
	if n := countBody(t, w.bob, conv, "in:never mind"); n != 0 {
		t.Fatal("a cancelled message went out")
	}
}

func theChatOn(t *testing.T, a *Agent, conv string) {
	t.Helper()
	eventually(t, "the chat on "+a.Address, func() bool { _, err := a.ScheduleAudience(conv, ""); return err == nil })
}

// Files are the relay's too, and the other own device keeps them, so it can
// change the message with its first device off.
func TestHeldScheduleFiles(t *testing.T) {
	w, conv, stop := heldWorld(t)
	phone := linked(t, w.alice)
	theChatOn(t, phone, conv)
	path, data := writeFile(t, t.TempDir(), "plan.bin", 200<<10)
	in := scheduleIn(conv, "with a file", time.Hour)
	in.Files = []OutgoingFile{{Path: path, Name: "plan.bin"}}
	s, err := w.alice.ScheduleSend(in)
	if err != nil {
		t.Fatal(err)
	}
	heldOnRelay(t, w.alice, s.ID)
	var spooled int
	if err = w.alice.store.db.QueryRow(`SELECT count(*) FROM held_spool`).Scan(&spooled); err != nil || spooled != 0 {
		t.Fatalf("%d encrypted files stay on the laptop after the relay has them: %v", spooled, err)
	}
	seen := heldOnRelay(t, phone, s.ID)
	if len(seen.Files) != 1 || seen.Files[0].Name != "plan.bin" {
		t.Fatalf("files on the phone: %+v", seen.Files)
	}
	eventually(t, "the file on the phone", func() bool { _, err := os.Stat(phone.keptPath(seen.Files[0].SHA256)); return err == nil })
	stop()
	in = scheduleIn(conv, "with the same file", 3*time.Second)
	if _, err = phone.EditScheduledSend(s.ID, scheduleOf(t, phone, s.ID).Rev, in); err != nil {
		t.Fatal(err)
	}
	eventually(t, "bob to receive it", func() bool { return countBody(t, w.bob, conv, "in:with the same file") == 1 })
	dir := t.TempDir()
	eventually(t, "bob to have the file", func() bool {
		msgs, _ := w.bob.ConversationMessages(conv)
		for _, m := range msgs {
			if m.LID != s.ID {
				continue
			}
			if out, err := w.bob.Download(tctx(t), m.ID, dir, true); err == nil && len(out) == 1 {
				raw, err := os.ReadFile(out[0])
				return err == nil && slices.Equal(raw, data)
			}
		}
		return false
	})
}

// The commit reached the relay and its answer was lost: one message goes out.
func TestHeldScheduleAnswerLost(t *testing.T) {
	for _, reached := range []bool{true, false} {
		t.Run(map[bool]string{true: "reached", false: "not reached"}[reached], func(t *testing.T) {
			w, conv := scheduledWorld(t)
			f := injectFaults(w.alice)
			f.add("PUT", "/v1/schedules/", 2, reached)
			runAgent(t, w.alice)
			s, err := w.alice.ScheduleSend(scheduleIn(conv, "once only", 5*time.Second))
			if err != nil {
				t.Fatal(err)
			}
			heldOnRelay(t, w.alice, s.ID)
			eventually(t, "it is sent", func() bool { return scheduleOf(t, w.alice, s.ID).State == ScheduledSent })
			eventually(t, "bob to receive it", func() bool { return countBody(t, w.bob, conv, "in:once only") >= 1 })
			if a, b := countBody(t, w.alice, conv, "out:once only"), countBody(t, w.bob, conv, "in:once only"); a != 1 || b != 1 {
				t.Fatalf("alice shows %d, bob has %d", a, b)
			}
		})
	}
}

type noSchedulesRT struct{ base http.RoundTripper }

func (rt noSchedulesRT) RoundTrip(r *http.Request) (*http.Response, error) {
	resp, err := rt.base.RoundTrip(r)
	if err == nil {
		resp.Header.Del(protocol.SchedulesHeader)
	}
	return resp, err
}

// A relay that cannot hold schedules: this device sends it, as before.
func TestHeldScheduleWithoutRelaySupport(t *testing.T) {
	w, conv := scheduledWorld(t)
	w.alice.hub.http.Transport = noSchedulesRT{w.alice.hub.http.Transport}
	runAgent(t, w.alice)
	s, err := w.alice.ScheduleSend(scheduleIn(conv, "from this device", 1500*time.Millisecond))
	if err != nil {
		t.Fatal(err)
	}
	eventually(t, "it is sent", func() bool { return scheduleOf(t, w.alice, s.ID).State == ScheduledSent })
	eventually(t, "bob to receive it", func() bool { return countBody(t, w.bob, conv, "in:from this device") == 1 })
	if got := scheduleOf(t, w.alice, s.ID); got.heldRev != 0 || got.tried != 0 {
		t.Fatalf("given to a relay that cannot hold it: %+v", got)
	}
}

// Changed on both devices at once: the relay takes one, both show that one.
func TestHeldScheduleChangedOnTwoDevicesAtOnce(t *testing.T) {
	w, conv, stop := heldWorld(t)
	phone := linked(t, w.alice)
	theChatOn(t, phone, conv)
	s, err := w.alice.ScheduleSend(scheduleIn(conv, "original", time.Hour))
	if err != nil {
		t.Fatal(err)
	}
	heldOnRelay(t, w.alice, s.ID)
	seen := heldOnRelay(t, phone, s.ID)
	stop()
	if _, err = w.alice.EditScheduledSend(s.ID, scheduleOf(t, w.alice, s.ID).Rev, scheduleIn(conv, "from the laptop", time.Hour)); err != nil {
		t.Fatal(err)
	}
	if got := scheduleOf(t, w.alice, s.ID); got.Sync != ScheduleSaving {
		t.Fatalf("a change made offline is %q", got.Sync)
	}
	if _, err = phone.EditScheduledSend(s.ID, seen.Rev, scheduleIn(conv, "from the phone", time.Hour)); err != nil {
		t.Fatal(err)
	}
	heldOnRelay(t, phone, s.ID)
	runAgent(t, w.alice)
	eventually(t, "the laptop to show what counts", func() bool {
		got := scheduleOf(t, w.alice, s.ID)
		return got.Body == "from the phone" && got.Sync == ScheduleOnRelay && got.Detail != ""
	})
	if _, err = w.alice.SendScheduledNow(tctx(t), s.ID, scheduleOf(t, w.alice, s.ID).Rev); err != nil {
		t.Fatal(err)
	}
	eventually(t, "bob to receive it", func() bool { return countBody(t, w.bob, conv, "in:from the phone") == 1 })
	if countBody(t, w.bob, conv, "in:from the laptop") != 0 || countBody(t, w.bob, conv, "in:original") != 0 {
		t.Fatal("a replaced version went out")
	}
}

// Cancelled offline on one device while the message went out: it says so.
func TestHeldScheduleCancelTooLate(t *testing.T) {
	w, conv, stop := heldWorld(t)
	s, err := w.alice.ScheduleSend(scheduleIn(conv, "too late", 2*time.Second))
	if err != nil {
		t.Fatal(err)
	}
	seen := heldOnRelay(t, w.alice, s.ID)
	stop()
	if got, err := w.alice.CancelScheduledSend(s.ID, seen.Rev); err != nil || got.Sync != ScheduleCancelling {
		t.Fatalf("cancel offline: %+v %v", got, err)
	}
	listed, err := w.alice.ScheduledSends(false)
	if err != nil || !slices.ContainsFunc(listed, func(x ScheduledSend) bool { return x.ID == s.ID }) {
		t.Fatalf("a cancel the relay does not know yet is not listed: %v", err)
	}
	eventually(t, "bob to receive it", func() bool { return countBody(t, w.bob, conv, "in:too late") == 1 })
	runAgent(t, w.alice)
	eventually(t, "alice to learn it went out", func() bool {
		got := scheduleOf(t, w.alice, s.ID)
		return got.State == ScheduledSent && strings.Contains(got.Detail, "before the last change")
	})
	if n := countBody(t, w.alice, conv, "out:too late"); n != 1 {
		t.Fatalf("alice shows it %d times", n)
	}
}

// A device bob linked after the message was scheduled gets it too.
func TestHeldScheduleReachesANewDevice(t *testing.T) {
	w, conv, stop := heldWorld(t)
	s, err := w.alice.ScheduleSend(scheduleIn(conv, "for the new phone too", 8*time.Second))
	if err != nil {
		t.Fatal(err)
	}
	first := heldOnRelay(t, w.alice, s.ID)
	phone := linked(t, w.bob)
	eventually(t, "it is sealed again", func() bool {
		got := scheduleOf(t, w.alice, s.ID)
		return got.heldRev > first.heldRev && got.Sync == ScheduleOnRelay
	})
	stop()
	eventually(t, "both of bob's devices to receive it", func() bool {
		return countBody(t, w.bob, conv, "in:for the new phone too") == 1 && countBody(t, phone, conv, "in:for the new phone too") == 1
	})
}

// The relay itself was down at the time: it goes out when it is back.
func TestHeldScheduleRelayDownAtItsTime(t *testing.T) {
	w, conv, stop := heldWorld(t)
	s, err := w.alice.ScheduleSend(scheduleIn(conv, "a little late", 2*time.Second))
	if err != nil {
		t.Fatal(err)
	}
	heldOnRelay(t, w.alice, s.ID)
	stop()
	dir, addr := w.hub.Dir, w.hub.Addr
	w.hub.Stop()
	time.Sleep(time.Until(s.Due) + 1200*time.Millisecond)
	w.hub = testhub.Start(t, dir, addr, "")
	eventually(t, "bob to receive it", func() bool { return countBody(t, w.bob, conv, "in:a little late") == 1 })
}

// Groups, topics and replies are held the same way.
func TestHeldScheduleInAGroupTopicAndReply(t *testing.T) {
	w, carol, p, stops := groupTurnsFixture(t)
	conv := p.State.Conv
	root, err := w.alice.SendConv(tctx(t), conv, ConvOutgoing{Body: "a topic", Topic: "new"})
	if err != nil {
		t.Fatal(err)
	}
	var topic, lid string
	eventually(t, "the topic", func() bool {
		msgs, _ := w.alice.ConversationMessages(conv)
		for _, m := range msgs {
			if m.LID == root.LID {
				topic, lid = m.Topic, m.LID
			}
		}
		return topic != ""
	})
	in := scheduleIn(conv, "in the topic", 4*time.Second)
	in.Topic, in.ReplyTo = topic, lid
	s, err := w.alice.ScheduleSend(in)
	if err != nil {
		t.Fatal(err)
	}
	plain, err := w.alice.ScheduleSend(scheduleIn(conv, "in the group", 4*time.Second))
	if err != nil {
		t.Fatal(err)
	}
	heldOnRelay(t, w.alice, s.ID)
	heldOnRelay(t, w.alice, plain.ID)
	stops[w.alice]()
	for _, a := range []*Agent{w.bob, carol} {
		eventually(t, a.Address+" to receive both", func() bool {
			msgs, _ := a.ConversationMessages(conv)
			n := 0
			for _, m := range msgs {
				if m.LID == s.ID && m.Topic == topic && m.ReplyTo == lid || m.LID == plain.ID && m.Topic == "" {
					n++
				}
			}
			return n == 2
		})
	}
}

// A guest of a DM schedules as the guest it is.
func TestHeldScheduleFromAGuest(t *testing.T) {
	w, carol, conv, _, _ := humanWorld(t)
	p, err := w.alice.InviteHuman(tctx(t), conv, carol.Address, nil, "")
	if err != nil {
		t.Fatal(err)
	}
	eventually(t, "the invitation", func() bool { return pollState(t, carol, p.PID).State == PartInvited })
	if _, err = carol.AcceptParticipation(tctx(t), p.PID); err != nil {
		t.Fatal(err)
	}
	eventually(t, "the acceptance", func() bool { return stateAt(t, w.alice, p.PID).HumanActive() })
	mine, err := carol.ScheduleSend(scheduleIn(conv, "from the guest", 3*time.Second))
	if err != nil {
		t.Fatal(err)
	}
	theirs, err := w.alice.ScheduleSend(scheduleIn(conv, "to the guest too", 3*time.Second))
	if err != nil {
		t.Fatal(err)
	}
	heldOnRelay(t, carol, mine.ID)
	heldOnRelay(t, w.alice, theirs.ID)
	eventually(t, "everyone to have both once", func() bool {
		for _, a := range []*Agent{w.alice, w.bob, carol} {
			if humanBodyCount(t, a, conv, "from the guest") != 1 || humanBodyCount(t, a, conv, "to the guest too") != 1 {
				return false
			}
		}
		return true
	})
}

// The device that scheduled it was removed: what it sealed no longer counts,
// and the person's other device seals it again.
func TestHeldScheduleOfARemovedDevice(t *testing.T) {
	w, conv, _ := heldWorld(t)
	phone := linked(t, w.alice)
	theChatOn(t, phone, conv)
	s, err := phone.ScheduleSend(scheduleIn(conv, "from the lost phone", time.Hour))
	if err != nil {
		t.Fatal(err)
	}
	seen := heldOnRelay(t, w.alice, s.ID)
	if err = w.alice.RemoveDevice(tctx(t), phone.Address); err != nil {
		t.Fatal(err)
	}
	eventually(t, "the laptop to seal it", func() bool {
		got := scheduleOf(t, w.alice, s.ID)
		return got.heldAuthor == w.alice.Address && got.heldRev > seen.heldRev && got.Sync == ScheduleOnRelay
	})
	if got, err := sendNow(t, w.alice, s.ID, scheduleOf(t, w.alice, s.ID).Rev); err != nil || got.State != ScheduledSent {
		t.Fatalf("%+v %v", got, err)
	}
	eventually(t, "bob to receive it", func() bool { return countBody(t, w.bob, conv, "in:from the lost phone") == 1 })
}

// The author's device is off when a recipient's devices change: another own
// device seals the message again, after giving the author's the first turn.
func TestHeldScheduleSealedAgainByAnotherDevice(t *testing.T) {
	previous := heldOthersWait
	heldOthersWait = 300 * time.Millisecond
	t.Cleanup(func() { heldOthersWait = previous }) // after every daemon stopped
	w, _, p, stops := groupTurnsFixture(t)
	conv := p.State.Conv
	phone := linked(t, w.alice)
	publishGroupFixtureCaps(t, phone, true)
	theChatOn(t, phone, conv)
	s, err := phone.ScheduleSend(scheduleIn(conv, "to the group as it is", time.Hour))
	if err != nil {
		t.Fatal(err)
	}
	seen := heldOnRelay(t, w.alice, s.ID)
	stops[w.alice]()
	// The laptop edits: now it is the author, and goes off.
	stop := runAgent(t, w.alice)
	if _, err = w.alice.EditScheduledSend(s.ID, seen.Rev, scheduleIn(conv, "from the laptop", time.Hour)); err != nil {
		t.Fatal(err)
	}
	eventually(t, "the phone to show the change", func() bool {
		got := scheduleOf(t, phone, s.ID)
		return got.Body == "from the laptop" && got.heldAuthor == w.alice.Address
	})
	stop()
	before := scheduleOf(t, phone, s.ID)
	current, err := w.alice.GroupContext(conv)
	if err != nil {
		t.Fatal(err)
	}
	next := current
	next.Proof = nil
	next.State.Seq++
	next.State.Prev = current.State.Hash()
	next.State.Title = "Renamed meanwhile"
	if next, err = w.alice.SignGroupState(tctx(t), next); err != nil {
		t.Fatal(err)
	}
	commit, err := w.alice.BuildGroupCommit(tctx(t), next)
	if err != nil {
		t.Fatal(err)
	}
	if _, err = w.alice.PublishGroup(tctx(t), commit, next); err != nil {
		t.Fatal(err)
	}
	eventually(t, "the phone to seal it", func() bool {
		got := scheduleOf(t, phone, s.ID)
		return got.heldAuthor == phone.Address && got.heldRev > before.heldRev && got.Sync == ScheduleOnRelay
	})
}

// Someone joined the group after the message was scheduled: the person decides.
func TestHeldScheduleAudienceGrowth(t *testing.T) {
	w, _, p, _ := groupTurnsFixture(t)
	s, err := w.alice.ScheduleSend(scheduleIn(p.State.Conv, "before dana joined", 4*time.Second))
	if err != nil {
		t.Fatal(err)
	}
	heldOnRelay(t, w.alice, s.ID)
	dana := proofReader(t, w, "dana")
	addScheduledMember(t, w, p, dana)
	eventually(t, "it waits for the person", func() bool {
		got := scheduleOf(t, w.alice, s.ID)
		return got.State == ScheduledNeedsReview && strings.Contains(got.Detail, "audience changed")
	})
	time.Sleep(time.Until(s.Due) + 1200*time.Millisecond)
	if n := countBody(t, w.bob, p.State.Conv, "in:before dana joined"); n != 0 {
		t.Fatal("it went out for the group as it was, without the person's review")
	}
	got := scheduleOf(t, w.alice, s.ID)
	audience, err := w.alice.ScheduleAudience(p.State.Conv, "")
	if err != nil {
		t.Fatal(err)
	}
	in := scheduleIn(p.State.Conv, "before dana joined", 2*time.Second)
	in.Audience = &audience
	if _, err = w.alice.EditScheduledSend(s.ID, got.Rev, in); err != nil {
		t.Fatal(err)
	}
	eventually(t, "bob to receive the reviewed message", func() bool { return countBody(t, w.bob, p.State.Conv, "in:before dana joined") == 1 })
}

// The private description is read from the relay only: sent as a message it is
// never a schedule and never shown.
func TestScheduleViewIsNeverAMessage(t *testing.T) {
	w, conv, _ := heldWorld(t)
	id := protocol.NewID()
	raw, _ := json.Marshal(protocol.ScheduleView{V: 1, ID: id, Rev: 1, Conv: conv, Body: "planted", Due: time.Now().Add(time.Hour).Unix(), Timezone: "UTC", Persons: []string{}, PIDs: []string{}})
	env := craft(t, w.bob, w.alice, envelope.Inner{Kind: envelope.KindMessage, Sub: envelope.SubScheduleView, Replica: true, Body: string(raw)})
	if err := w.bob.hub.do(tctx(t), "POST", "/v1/messages", env, nil); err != nil {
		t.Fatal(err)
	}
	eventually(t, "it is held", func() bool { return heldReason(t, w.alice, env.ID) != "" })
	if _, found, err := w.alice.ScheduledSend(id); err != nil || found {
		t.Fatalf("a delivered description became a schedule: %v %v", found, err)
	}
}

// Encrypted files of a change the relay does not have yet survive a cleanup.
func TestHeldScheduleFilesSurviveCleanup(t *testing.T) {
	w, conv := scheduledWorld(t)
	f := injectFaults(w.alice)
	f.add("POST", "/copies", 1000, false)
	stop := runAgent(t, w.alice)
	path, _ := writeFile(t, t.TempDir(), "kept.bin", 5000)
	in := scheduleIn(conv, "kept file", time.Hour)
	in.Files = []OutgoingFile{{Path: path}}
	s, err := w.alice.ScheduleSend(in)
	if err != nil {
		t.Fatal(err)
	}
	var blob string
	eventually(t, "the encrypted file", func() bool {
		_ = w.alice.store.db.QueryRow(`SELECT blob_id FROM held_spool LIMIT 1`).Scan(&blob)
		return blob != ""
	})
	stop()
	old := time.Now().Add(-100 * time.Hour)
	if err = os.Chtimes(w.alice.spoolPath(blob), old, old); err != nil {
		t.Fatal(err)
	}
	if _, err = w.alice.Cleanup(false); err != nil {
		t.Fatal(err)
	}
	if _, err = os.Stat(w.alice.spoolPath(blob)); err != nil {
		t.Fatalf("cleanup removed a file the relay still needs: %v", err)
	}
	if _, err = w.alice.CancelScheduledSend(s.ID, scheduleOf(t, w.alice, s.ID).Rev); err != nil {
		t.Fatal(err)
	}
}
