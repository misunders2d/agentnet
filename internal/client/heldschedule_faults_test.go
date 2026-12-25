package client

import (
	"errors"
	"io"
	"net/http"
	"os"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/misunders2d/agentnet/internal/envelope"
	"github.com/misunders2d/agentnet/internal/protocol"
)

// refuseRT answers matching requests as the relay would refuse them.
type refuseRT struct {
	base         http.RoundTripper
	method, part string
	status       int
	code         string
}

func (rt *refuseRT) RoundTrip(r *http.Request) (*http.Response, error) {
	if r.Method == rt.method && strings.Contains(r.URL.Path, rt.part) {
		if r.Body != nil {
			r.Body.Close()
		}
		return &http.Response{StatusCode: rt.status, Header: http.Header{"Content-Type": {"application/json"}}, Request: r,
			Body: io.NopCloser(strings.NewReader(`{"error":"refused","code":"` + rt.code + `"}`))}, nil
	}
	return rt.base.RoundTrip(r)
}

func fileSchedule(t *testing.T, conv string) ScheduledSendInput {
	t.Helper()
	path, _ := writeFile(t, t.TempDir(), "plan.bin", 5000)
	in := scheduleIn(conv, "with a file", time.Hour)
	in.Files = []OutgoingFile{{Path: path}}
	return in
}

// A file the relay will not take is the person's to change, not a request
// repeated for ever.
func TestHeldScheduleFileRefused(t *testing.T) {
	w, conv := scheduledWorld(t)
	w.alice.hub.http.Transport = &refuseRT{w.alice.hub.http.Transport, "POST", "/v1/blobs", http.StatusRequestEntityTooLarge, protocol.CodeFileTooLarge}
	runAgent(t, w.alice)
	s, err := w.alice.ScheduleSend(fileSchedule(t, conv))
	if err != nil {
		t.Fatal(err)
	}
	eventually(t, "it waits for the person", func() bool { return scheduleOf(t, w.alice, s.ID).State == ScheduledNeedsReview })
	eventually(t, "nothing sealed stays", func() bool {
		var n int
		err := w.alice.store.db.QueryRow(`SELECT (SELECT count(*) FROM held_seals)+(SELECT count(*) FROM held_spool)`).Scan(&n)
		return err == nil && n == 0
	})
}

// The encrypted file is gone from here: it is encrypted again.
func TestHeldScheduleFileLostHere(t *testing.T) {
	w, conv := scheduledWorld(t)
	f := injectFaults(w.alice)
	f.add("POST", "/copies", 2, false)
	f.add("POST", "/v1/blobs", 1, false)
	runAgent(t, w.alice)
	s, err := w.alice.ScheduleSend(fileSchedule(t, conv))
	if err != nil {
		t.Fatal(err)
	}
	eventually(t, "the encrypted file is lost", func() bool {
		var blob string
		return w.alice.store.db.QueryRow(`SELECT blob_id FROM held_spool LIMIT 1`).Scan(&blob) == nil && os.Remove(w.alice.spoolPath(blob)) == nil
	})
	heldOnRelay(t, w.alice, s.ID)
}

// Cancelled before the relay ever had it: its encrypted copies go too.
func TestHeldScheduleCancelledHereLeavesNothing(t *testing.T) {
	w, conv := scheduledWorld(t)
	f := injectFaults(w.alice)
	f.add("POST", "/copies", 1000, false)
	runAgent(t, w.alice)
	s, err := w.alice.ScheduleSend(fileSchedule(t, conv))
	if err != nil {
		t.Fatal(err)
	}
	left := func() (n int) {
		if err := w.alice.store.db.QueryRow(`SELECT (SELECT count(*) FROM held_seals)+(SELECT count(*) FROM held_spool)`).Scan(&n); err != nil {
			t.Fatal(err)
		}
		return n
	}
	eventually(t, "it is sealed", func() bool { return left() > 0 })
	if _, err = w.alice.CancelScheduledSend(s.ID, scheduleOf(t, w.alice, s.ID).Rev); err != nil {
		t.Fatal(err)
	}
	eventually(t, "nothing sealed stays", func() bool { return left() == 0 })
}

// One schedule the relay keeps failing on does not delay a cancel of another.
func TestHeldScheduleFailureDelaysNoOther(t *testing.T) {
	w, conv := scheduledWorld(t)
	f := injectFaults(w.alice)
	runAgent(t, w.alice)
	good, err := w.alice.ScheduleSend(scheduleIn(conv, "fine", time.Hour))
	if err != nil {
		t.Fatal(err)
	}
	heldOnRelay(t, w.alice, good.ID)
	in := scheduleIn(conv, "failing", time.Hour)
	in.ID = protocol.NewID()
	f.add("POST", "/v1/schedules/"+in.ID, 1000, false)
	if _, err = w.alice.ScheduleSend(in); err != nil {
		t.Fatal(err)
	}
	time.Sleep(3500 * time.Millisecond) // retried after 1 s and 2 s; the next is 4 s away
	if _, err = w.alice.CancelScheduledSend(good.ID, scheduleOf(t, w.alice, good.ID).Rev); err != nil {
		t.Fatal(err)
	}
	asked := time.Now()
	eventually(t, "the cancel to reach the relay", func() bool { return scheduleOf(t, w.alice, good.ID).Sync == "" })
	if took := time.Since(asked); took > 1500*time.Millisecond {
		t.Fatalf("the cancel waited %v for another schedule's retry", took)
	}
}

// When nobody else can be sent the message yet, the relay cannot send it: this
// device keeps it, and never says that the server has it.
func TestHeldScheduleForAReaderThatMustUpdate(t *testing.T) {
	w, conv, _ := heldWorld(t)
	phone := linked(t, w.alice)
	theChatOn(t, phone, conv)
	p3Caps(t, w.bob, []string{})
	s, err := w.alice.ScheduleSend(scheduleIn(conv, "for an old app", 3*time.Second))
	if err != nil {
		t.Fatal(err)
	}
	eventually(t, "it is sent from here", func() bool {
		got := scheduleOf(t, w.alice, s.ID)
		if got.Sync == ScheduleOnRelay {
			t.Fatal("the server was said to have a message it can send to nobody else")
		}
		return got.State == ScheduledSent
	})
	msgs, err := w.alice.ConversationMessages(conv)
	if err != nil {
		t.Fatal(err)
	}
	i := slices.IndexFunc(msgs, func(m ConvMessage) bool { return m.LID == s.ID })
	if i < 0 || !slices.ContainsFunc(msgs[i].Copies, func(c ConvCopy) bool { return c.To == w.bob.Address && c.State == stateConvWaiting }) {
		t.Fatalf("bob's copy does not wait for its reader: %+v", msgs)
	}
}

// Another device changed it and was removed: this one cannot read that change.
// It says so, and what the person saves here is what goes out.
func TestHeldScheduleChangedOnARemovedDevice(t *testing.T) {
	w, conv, stop := heldWorld(t)
	phone := linked(t, w.alice)
	theChatOn(t, phone, conv)
	s, err := w.alice.ScheduleSend(scheduleIn(conv, "from the laptop", time.Hour))
	if err != nil {
		t.Fatal(err)
	}
	heldOnRelay(t, w.alice, s.ID)
	seen := heldOnRelay(t, phone, s.ID)
	stop()
	if _, err = phone.EditScheduledSend(s.ID, seen.Rev, scheduleIn(conv, "from the lost phone", time.Hour)); err != nil {
		t.Fatal(err)
	}
	eventually(t, "the phone's change", func() bool {
		got := scheduleOf(t, phone, s.ID)
		return got.heldAuthor == phone.Address && got.Sync == ScheduleOnRelay
	})
	if err = w.alice.RemoveDevice(tctx(t), phone.Address); err != nil {
		t.Fatal(err)
	}
	runAgent(t, w.alice)
	eventually(t, "it waits for the person", func() bool {
		got := scheduleOf(t, w.alice, s.ID)
		return got.State == ScheduledNeedsReview && strings.Contains(got.Detail, "no longer yours") && got.Body == "from the laptop"
	})
	if _, err = w.alice.EditScheduledSend(s.ID, scheduleOf(t, w.alice, s.ID).Rev, scheduleIn(conv, "saved again", 2*time.Second)); err != nil {
		t.Fatal(err)
	}
	eventually(t, "bob to receive it", func() bool { return countBody(t, w.bob, conv, "in:saved again") == 1 })
}

// The author's own words name the revision they are about: a relay cannot show
// an older version as the newest.
func TestScheduleViewNamesItsRevision(t *testing.T) {
	w, conv, _ := heldWorld(t)
	phone := linked(t, w.alice)
	theChatOn(t, phone, conv)
	s, err := w.alice.ScheduleSend(scheduleIn(conv, "first words", time.Hour))
	if err != nil {
		t.Fatal(err)
	}
	heldOnRelay(t, phone, s.ID)
	var first protocol.ScheduleDetail
	if err = phone.hub.do(tctx(t), "GET", schedulePath(s.ID), nil, &first); err != nil {
		t.Fatal(err)
	}
	if v, err := phone.openScheduleView(first); err != nil || v.Body != "first words" {
		t.Fatalf("%+v %v", v, err)
	}
	first.Rev++
	if v, err := phone.openScheduleView(first); !errors.Is(err, errHeldUnread) {
		t.Fatalf("an older description passed for a newer revision: %+v %v", v, err)
	}
}

// A long text stays in the description when that device has no other copy.
func TestScheduleViewKeepsALongTextNobodyElseHas(t *testing.T) {
	w, conv, _ := heldWorld(t)
	phone := linked(t, w.alice)
	theChatOn(t, phone, conv)
	h := &heldHold{row: ScheduledSend{ID: protocol.NewID(), Conv: conv, Body: strings.Repeat("a", heldViewBody+1), Timezone: "UTC"}, rev: 1, due: time.Now().Add(time.Hour).Unix()}
	for _, relayed := range []bool{true, false} {
		views, err := w.alice.scheduleViews(h, []heldCopy{{outCopy: outCopy{env: envelope.Envelope{To: phone.Address}}, relay: relayed}})
		if err != nil || len(views) != 1 {
			t.Fatalf("%d views: %v", len(views), err)
		}
		in, err := envelope.Open(views[0].env, phone.id, phone.Address, w.alice.Self())
		if err != nil {
			t.Fatal(err)
		}
		v, err := protocol.ParseScheduleView([]byte(in.Body))
		if err != nil || v.BodyInCopy != relayed || (v.Body == "") != relayed {
			t.Fatalf("ordinary copy %v: body in copy %v, %d bytes: %v", relayed, v.BodyInCopy, len(v.Body), err)
		}
	}
}

// Who could read a group message is who was there when it was sealed, not who
// joined before this device heard that it was sent.
func TestHeldScheduleReadersAreThoseOfItsTime(t *testing.T) {
	w, _, p, stops := groupTurnsFixture(t)
	conv := p.State.Conv
	s, err := w.alice.ScheduleSend(scheduleIn(conv, "before dana", 3*time.Second))
	if err != nil {
		t.Fatal(err)
	}
	heldOnRelay(t, w.alice, s.ID)
	stops[w.alice]()
	eventually(t, "bob to receive it", func() bool { return countBody(t, w.bob, conv, "in:before dana") == 1 })
	dana := proofReader(t, w, "dana")
	addScheduledMember(t, w, p, dana)
	runAgent(t, w.alice)
	eventually(t, "alice to show it sent", func() bool { return scheduleOf(t, w.alice, s.ID).State == ScheduledSent })
	person, _, err := dana.store.selfPerson(dana.Address)
	if err != nil {
		t.Fatal(err)
	}
	var all, late int
	if err = w.alice.store.db.QueryRow(`SELECT count(*),coalesce(sum(person=?),0) FROM room_turn_readers WHERE conv=? AND lid=?`, person.roster.Person, conv, s.ID).Scan(&all, &late); err != nil {
		t.Fatal(err)
	}
	if all != 3 || late != 0 {
		t.Fatalf("%d readers kept, dana among them: %v", all, late != 0)
	}
}

// Changed before the other device's file is here: the file follows, and goes
// out with the change.
func TestHeldScheduleChangedBeforeItsFileCame(t *testing.T) {
	w, conv, _ := heldWorld(t)
	phone := linked(t, w.alice)
	theChatOn(t, phone, conv)
	f := injectFaults(phone)
	f.add("GET", "/v1/blobs/", 2, false)
	s, err := w.alice.ScheduleSend(fileSchedule(t, conv))
	if err != nil {
		t.Fatal(err)
	}
	seen := heldOnRelay(t, phone, s.ID)
	if _, err = phone.EditScheduledSend(s.ID, seen.Rev, scheduleIn(conv, "new words", 6*time.Second)); err != nil {
		t.Fatal(err)
	}
	eventually(t, "bob to receive it with its file", func() bool {
		msgs, _ := w.bob.ConversationMessages(conv)
		return slices.ContainsFunc(msgs, func(m ConvMessage) bool { return m.LID == s.ID && m.Body == "new words" && len(m.Attachments) == 1 })
	})
}
