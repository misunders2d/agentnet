package hub

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"testing"
	"time"

	"github.com/misunders2d/agentnet/internal/envelope"
	"github.com/misunders2d/agentnet/internal/protocol"
)

// scheduleWorld: ann with a laptop and a phone, and bob.
type scheduleWorld struct {
	h                  *Hub
	laptop, phone, bob member
	person             protocol.PersonRoster
	now                time.Time
}

func newScheduleWorld(t *testing.T) *scheduleWorld {
	t.Helper()
	h, _, _ := testHub(t)
	w := &scheduleWorld{h: h, laptop: joinMember(t, h, "ann"), bob: joinMember(t, h, "bob"), now: time.Now().Truncate(time.Second)}
	w.person = personOf(t, h, w.laptop)
	personOf(t, h, w.bob)
	w.phone = adminLinkedDevice(t, h, w.laptop, &w.person, "ann/phone")
	h.scheduler.now = func() time.Time { return w.now }
	return w
}

func sealFor(t *testing.T, from, to member, ts int64, body string, blobs ...envelope.Blob) envelope.Envelope {
	t.Helper()
	r, err := to.id.Public(to.addr).Recipient()
	if err != nil {
		t.Fatal(err)
	}
	in := envelope.Inner{V: envelope.Version2, ID: protocol.NewID(), From: from.addr, To: to.addr, TS: ts, Kind: envelope.KindMessage,
		Body: body, Conv: conv(1), LID: protocol.NewID(), Root: json.RawMessage(`{"v":1}`), Origin: envelope.OriginUI}
	for _, b := range blobs {
		in.Attachments = append(in.Attachments, envelope.Attachment{Name: "a.txt", Size: 1, SHA256: digest([]byte("x")), Blob: b})
	}
	env, err := envelope.Seal(in, from.id.Sign, r)
	if err != nil {
		t.Fatal(err)
	}
	return env
}

func held(env envelope.Envelope, view bool) protocol.ScheduleCopy {
	raw, _ := json.Marshal(env)
	return protocol.ScheduleCopy{Envelope: raw, View: view}
}

func (w *scheduleWorld) stage(t *testing.T, m member, id string, rev int64, copies ...protocol.ScheduleCopy) (int, []byte) {
	t.Helper()
	return m.call(t, w.h, "POST", fmt.Sprintf("/v1/schedules/%s/copies?rev=%d", id, rev), protocol.ScheduleCopies{Copies: copies})
}

func (w *scheduleWorld) commit(t *testing.T, m member, id string, c protocol.ScheduleCommit) (int, protocol.Schedule) {
	t.Helper()
	c.V = 1
	code, body := m.call(t, w.h, "PUT", "/v1/schedules/"+id, c)
	var s protocol.Schedule
	json.Unmarshal(body, &s)
	return code, s
}

// schedule holds body for bob and the author's other device, due at due.
func (w *scheduleWorld) schedule(t *testing.T, m, other member, id string, base, due int64, body string) {
	t.Helper()
	if c, b := w.stage(t, m, id, base+1, held(sealFor(t, m, w.bob, due, body), false), held(sealFor(t, m, other, due, body), false), held(sealFor(t, m, other, due, `{"about":"it"}`), true)); c != http.StatusNoContent {
		t.Fatalf("stage: %d %s", c, b)
	}
	if c, s := w.commit(t, m, id, protocol.ScheduleCommit{Base: base, Due: due, Copies: 3}); c != http.StatusOK || s.Rev != base+1 || s.State != protocol.ScheduleHeld {
		t.Fatalf("commit: %d %+v", c, s)
	}
}

func (w *scheduleWorld) round(t *testing.T) time.Time {
	t.Helper()
	next, err := w.h.scheduler.round(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	return next
}

func (w *scheduleWorld) delivered(t *testing.T, m member) []string {
	t.Helper()
	msgs, err := w.h.store.pendingFor(m.addr, "", 0)
	if err != nil {
		t.Fatal(err)
	}
	var out []string
	for _, msg := range msgs {
		var env envelope.Envelope
		if err := json.Unmarshal(msg.Envelope, &env); err != nil {
			t.Fatal(err)
		}
		from, err := w.h.store.agent(env.From)
		if err != nil {
			t.Fatal(err)
		}
		in, err := envelope.Open(env, m.id, m.addr, from.Public)
		if err != nil {
			t.Fatal(err)
		}
		out = append(out, in.Body)
	}
	return out
}

func (w *scheduleWorld) state(t *testing.T, m member, id string) protocol.ScheduleDetail {
	t.Helper()
	c, body := m.call(t, w.h, "GET", "/v1/schedules/"+id, nil)
	if c != http.StatusOK {
		t.Fatalf("get: %d %s", c, body)
	}
	var d protocol.ScheduleDetail
	if err := json.Unmarshal(body, &d); err != nil {
		t.Fatal(err)
	}
	return d
}

func want(t *testing.T, what string, got, want any) {
	t.Helper()
	if fmt.Sprint(got) != fmt.Sprint(want) {
		t.Fatalf("%s: got %v, want %v", what, got, want)
	}
}

// The message goes out at its time with no device of its person connected,
// once, to everyone's devices, and never the private description.
func TestScheduleReleasedWithEveryDeviceOff(t *testing.T) {
	w := newScheduleWorld(t)
	id, due := protocol.NewID(), w.now.Add(time.Hour).Unix()
	w.schedule(t, w.phone, w.laptop, id, 0, due, "hello")
	want(t, "next", w.round(t).Unix(), due)
	want(t, "early", w.delivered(t, w.bob), []string{})
	d := w.state(t, w.laptop, id)
	want(t, "copies for the laptop", len(d.Copies), 2)
	want(t, "description first", d.Copies[0].View, true)

	w.now = w.now.Add(time.Hour)
	want(t, "nothing left", w.round(t).IsZero(), true)
	want(t, "bob", w.delivered(t, w.bob), []string{"hello"})
	want(t, "laptop", w.delivered(t, w.laptop), []string{"hello"})
	w.round(t)
	want(t, "once", w.delivered(t, w.bob), []string{"hello"})
	d = w.state(t, w.phone, id)
	want(t, "state", []any{d.State, len(d.Copies)}, []any{protocol.ScheduleSent, 0})
	if c, _ := w.laptop.call(t, w.h, "DELETE", "/v1/schedules/"+id+"?rev=1", nil); c != http.StatusConflict {
		t.Fatalf("cancelling a sent message: %d", c)
	}
}

// Any device of the person edits or cancels; the one that looked at an older
// revision is refused, and only the newest text ever goes out.
func TestScheduleChangedByAnotherDevice(t *testing.T) {
	w := newScheduleWorld(t)
	id, due := protocol.NewID(), w.now.Add(time.Hour).Unix()
	w.schedule(t, w.phone, w.laptop, id, 0, due, "first")
	w.schedule(t, w.laptop, w.phone, id, 1, due+60, "second")
	if c, _ := w.stage(t, w.phone, id, 2, held(sealFor(t, w.phone, w.bob, due, "late edit"), false)); c != http.StatusConflict {
		t.Fatalf("an edit of an older revision: %d", c)
	}
	if c, _ := w.phone.call(t, w.h, "DELETE", "/v1/schedules/"+id+"?rev=1", nil); c != http.StatusConflict {
		t.Fatalf("a cancel of an older revision: %d", c)
	}
	w.now = w.now.Add(time.Hour)
	w.round(t)
	want(t, "at the first time", w.delivered(t, w.bob), []string{})
	w.now = w.now.Add(time.Minute)
	w.round(t)
	want(t, "bob", w.delivered(t, w.bob), []string{"second"})

	// Both sealed a change of the same revision: the first commit wins.
	id = protocol.NewID()
	due = w.now.Add(time.Hour).Unix()
	w.schedule(t, w.phone, w.laptop, id, 0, due, "one")
	w.stage(t, w.phone, id, 2, held(sealFor(t, w.phone, w.bob, due, "from the phone"), false))
	w.stage(t, w.laptop, id, 2, held(sealFor(t, w.laptop, w.bob, due, "from the laptop"), false))
	if c, _ := w.commit(t, w.laptop, id, protocol.ScheduleCommit{Base: 1, Due: due, Copies: 1}); c != http.StatusOK {
		t.Fatal(c)
	}
	if c, _ := w.commit(t, w.phone, id, protocol.ScheduleCommit{Base: 1, Due: due, Copies: 1}); c != http.StatusConflict {
		t.Fatalf("a change that lost the race was held: %d", c)
	}
	w.now = w.now.Add(time.Hour)
	w.round(t)
	want(t, "bob", w.delivered(t, w.bob), []string{"second", "from the laptop"})

	id = protocol.NewID()
	w.schedule(t, w.phone, w.laptop, id, 0, w.now.Add(time.Hour).Unix(), "never")
	for range 2 { // the same cancel again: its answer was lost
		if c, b := w.laptop.call(t, w.h, "DELETE", "/v1/schedules/"+id+"?rev=1", nil); c != http.StatusOK {
			t.Fatalf("cancel: %d %s", c, b)
		}
	}
	w.now = w.now.Add(2 * time.Hour)
	w.round(t)
	want(t, "after the cancel", w.delivered(t, w.bob), []string{"second", "from the laptop"})
}

// A change still being uploaded at the due time is not part of the message:
// the committed revision goes out alone.
func TestScheduleNeverReleasesAnUnfinishedChange(t *testing.T) {
	w := newScheduleWorld(t)
	id, due := protocol.NewID(), w.now.Add(time.Hour).Unix()
	w.schedule(t, w.phone, w.laptop, id, 0, due, "committed")
	for _, m := range []member{w.phone, w.laptop} {
		if c, b := w.stage(t, m, id, 2, held(sealFor(t, m, w.bob, due, "unfinished"), false)); c != http.StatusNoContent {
			t.Fatalf("stage: %d %s", c, b)
		}
	}
	w.now = w.now.Add(time.Hour)
	w.round(t)
	want(t, "bob", w.delivered(t, w.bob), []string{"committed"})
	want(t, "laptop", w.delivered(t, w.laptop), []string{"committed"})

	id = protocol.NewID()
	if c, b := w.stage(t, w.phone, id, 1, held(sealFor(t, w.phone, w.bob, due, "abandoned"), false)); c != http.StatusNoContent {
		t.Fatalf("stage: %d %s", c, b)
	}
	if err := w.h.store.revoke(w.phone.addr); err != nil {
		t.Fatal(err)
	}
	var n int
	if err := w.h.store.db.QueryRow(`SELECT count(*) FROM held_copies WHERE author=?`, w.phone.addr).Scan(&n); err != nil || n != 0 {
		t.Fatalf("a removed device's unfinished copies stay: %d %v", n, err)
	}
}

// An answer lost on the way: the same copies and the same commit again
// change nothing; an incomplete set is never held.
func TestScheduleRetriesAndIncompleteSets(t *testing.T) {
	w := newScheduleWorld(t)
	id, due := protocol.NewID(), w.now.Add(time.Hour).Unix()
	copyBob := held(sealFor(t, w.phone, w.bob, due, "x"), false)
	for range 2 {
		if c, b := w.stage(t, w.phone, id, 1, copyBob); c != http.StatusNoContent {
			t.Fatalf("stage: %d %s", c, b)
		}
	}
	if c, _ := w.commit(t, w.phone, id, protocol.ScheduleCommit{Due: due, Copies: 2}); c != http.StatusConflict {
		t.Fatalf("an incomplete set was held: %d", c)
	}
	if c, _ := w.commit(t, w.phone, id, protocol.ScheduleCommit{Due: due + 1, Copies: 1}); c != http.StatusConflict {
		t.Fatalf("copies sealed for another time were held: %d", c)
	}
	for range 2 {
		if c, s := w.commit(t, w.phone, id, protocol.ScheduleCommit{Due: due, Copies: 1}); c != http.StatusOK || s.Rev != 1 {
			t.Fatalf("commit: %d %+v", c, s)
		}
	}
	w.now = w.now.Add(time.Hour)
	w.round(t)
	if c, s := w.commit(t, w.phone, id, protocol.ScheduleCommit{Due: due, Copies: 1}); c != http.StatusConflict {
		t.Fatalf("a sent message was held again: %d %+v", c, s)
	}
	want(t, "bob", w.delivered(t, w.bob), []string{"x"})
}

func TestScheduleRefusals(t *testing.T) {
	w := newScheduleWorld(t)
	id, due := protocol.NewID(), w.now.Add(time.Hour).Unix()
	w.schedule(t, w.phone, w.laptop, id, 0, due, "private")
	if c, _ := w.bob.call(t, w.h, "GET", "/v1/schedules/"+id, nil); c != http.StatusNotFound {
		t.Fatalf("another person read it: %d", c)
	}
	if c, _ := w.bob.call(t, w.h, "DELETE", "/v1/schedules/"+id+"?rev=1", nil); c != http.StatusNotFound {
		t.Fatalf("another person cancelled it: %d", c)
	}
	if c, _ := w.stage(t, w.bob, id, 2, held(sealFor(t, w.bob, w.laptop, due, "x"), false)); c != http.StatusNotFound {
		t.Fatalf("another person changed it: %d", c)
	}
	if c, _ := w.stage(t, w.phone, protocol.NewID(), 1, held(sealFor(t, w.laptop, w.bob, due, "x"), false)); c != http.StatusBadRequest {
		t.Fatalf("another device's envelope: %d", c)
	}
	if c, _ := w.stage(t, w.phone, protocol.NewID(), 1, held(sealFor(t, w.phone, w.bob, due, "x"), true)); c != http.StatusNotFound {
		t.Fatalf("a private description for another person: %d", c)
	}
	answer := sealTimed(t, w.phone, w.bob, envelope.KindAnswer, protocol.NewID(), due, "done")
	if c, _ := w.stage(t, w.phone, protocol.NewID(), 1, held(answer, false)); c != http.StatusBadRequest {
		t.Fatalf("a timed answer: %d", c)
	}
	own := sealTimed(t, w.phone, w.laptop, envelope.KindTask, protocol.NewID(), due, "x")
	if c, _ := w.stage(t, w.phone, protocol.NewID(), 1, held(own, true)); c != http.StatusBadRequest {
		t.Fatalf("a task as a private description: %d", c)
	}
	agent := joinMember(t, w.h, "loner") // on no person's roster
	if c, _ := w.stage(t, agent, protocol.NewID(), 1, held(sealFor(t, agent, w.bob, due, "x"), false)); c != http.StatusForbidden {
		t.Fatalf("a device without a person: %d", c)
	}
}

func sealTimed(t *testing.T, from, to member, kind, id string, ts int64, body string) envelope.Envelope {
	t.Helper()
	r, _ := to.id.Public(to.addr).Recipient()
	env, err := envelope.Seal(envelope.Inner{V: envelope.Version, ID: id, From: from.addr, To: to.addr, TS: ts, Kind: kind, Body: body}, from.id.Sign, r)
	if err != nil {
		t.Fatal(err)
	}
	return env
}

// A task for an agent waits like a message. The copy its device runs keeps the
// request's id in every revision, of either own device; no other message takes it.
func TestScheduleTaskChanged(t *testing.T) {
	w := newScheduleWorld(t)
	id, due := protocol.NewID(), w.now.Add(time.Hour).Unix()
	for i, by := range []member{w.phone, w.phone, w.laptop} {
		task := sealTimed(t, by, w.bob, envelope.KindTask, id, due, []string{"first", "second", "third"}[i])
		if i == 1 { // staged by the other device too, which loses
			if c, b := w.stage(t, w.laptop, id, 2, held(sealTimed(t, w.laptop, w.bob, envelope.KindTask, id, due, "late"), false)); c != http.StatusNoContent {
				t.Fatalf("staged by both: %d %s", c, b)
			}
		}
		if c, b := w.stage(t, by, id, int64(i+1), held(task, false)); c != http.StatusNoContent {
			t.Fatalf("revision %d: %d %s", i+1, c, b)
		}
		if c, b := w.commit(t, by, id, protocol.ScheduleCommit{Base: int64(i), Due: due, Copies: 1}); c != http.StatusOK {
			t.Fatalf("revision %d: %d %+v", i+1, c, b)
		}
	}
	if c, _ := w.stage(t, w.phone, protocol.NewID(), 1, held(sealTimed(t, w.phone, w.bob, envelope.KindTask, id, due, "x"), false)); c != http.StatusConflict {
		t.Fatalf("another message took its id: %d", c)
	}
	w.now = w.now.Add(time.Hour)
	w.round(t)
	want(t, "bob", w.delivered(t, w.bob), []string{"third"})
}

// A device removed after the message was sealed gets no copy and delays
// nobody; with no device of the other person left the message is not "sent".
func TestScheduleAfterDevicesWereRemoved(t *testing.T) {
	w := newScheduleWorld(t)
	carl := joinMember(t, w.h, "carl")
	personOf(t, w.h, carl)
	group, alone, due := protocol.NewID(), protocol.NewID(), w.now.Add(time.Hour).Unix()
	if c, b := w.stage(t, w.phone, group, 1, held(sealFor(t, w.phone, w.bob, due, "both"), false), held(sealFor(t, w.phone, carl, due, "both"), false)); c != http.StatusNoContent {
		t.Fatalf("stage: %d %s", c, b)
	}
	if c, _ := w.commit(t, w.phone, group, protocol.ScheduleCommit{Due: due, Copies: 2}); c != http.StatusOK {
		t.Fatal(c)
	}
	w.schedule(t, w.phone, w.laptop, alone, 0, due, "only bob")
	if err := w.h.store.revoke(w.bob.addr); err != nil {
		t.Fatal(err)
	}
	w.now = w.now.Add(time.Hour)
	w.round(t)
	want(t, "carl", w.delivered(t, carl), []string{"both"})
	d := w.state(t, w.laptop, alone)
	want(t, "only bob", []any{d.State, d.Why, len(d.Copies)}, []any{protocol.ScheduleStale, protocol.ScheduleStaleRecipients, 2})
	want(t, "laptop", w.delivered(t, w.laptop), []string{})
	var n int
	if err := w.h.store.db.QueryRow(`SELECT (SELECT count(*) FROM messages WHERE recipient=?)+(SELECT count(*) FROM held_copies WHERE recipient=? AND length(envelope)>0)`, w.bob.addr, w.bob.addr).Scan(&n); err != nil || n != 0 {
		t.Fatalf("a removed device still has copies: %d %v", n, err)
	}
}

// What a removed device scheduled waits for another device of its person;
// it goes out only sealed again. With no device left nothing waits.
func TestScheduleAfterItsDeviceWasRemoved(t *testing.T) {
	w := newScheduleWorld(t)
	id, due := protocol.NewID(), w.now.Add(time.Hour).Unix()
	w.schedule(t, w.phone, w.laptop, id, 0, due, "from the phone")
	next := step(w.person, w.laptop, nil, w.laptop.id.Public(w.laptop.addr))
	if c, e := put(t, w.h, w.laptop, next); c != http.StatusNoContent {
		t.Fatalf("remove the phone: %d %+v", c, e)
	}
	w.now = w.now.Add(time.Hour)
	w.round(t)
	want(t, "bob", w.delivered(t, w.bob), []string{})
	d := w.state(t, w.laptop, id)
	want(t, "state", []any{d.State, d.Why, len(d.Copies)}, []any{protocol.ScheduleStale, protocol.ScheduleStaleAuthor, 2})
	now := w.now.Unix()
	if c, b := w.stage(t, w.laptop, id, 2, held(sealFor(t, w.laptop, w.bob, now, "from the laptop"), false)); c != http.StatusNoContent {
		t.Fatalf("stage: %d %s", c, b)
	}
	if c, _ := w.commit(t, w.laptop, id, protocol.ScheduleCommit{Base: 1, Due: now, Copies: 1}); c != http.StatusOK {
		t.Fatal(c)
	}
	w.round(t)
	want(t, "bob", w.delivered(t, w.bob), []string{"from the laptop"})

	id = protocol.NewID()
	if c, b := w.stage(t, w.laptop, id, 1, held(sealFor(t, w.laptop, w.bob, now+60, "gone"), false)); c != http.StatusNoContent {
		t.Fatalf("stage: %d %s", c, b)
	}
	if c, _ := w.commit(t, w.laptop, id, protocol.ScheduleCommit{Due: now + 60, Copies: 1}); c != http.StatusOK {
		t.Fatal(c)
	}
	if c, b := w.laptop.call(t, w.h, "POST", "/v1/person/delete", protocol.DeletePersonRequest{Person: w.person.Person}); c != http.StatusOK {
		t.Fatalf("delete the account: %d %s", c, b)
	}
	w.now = w.now.Add(time.Hour)
	w.round(t)
	var n int
	if err := w.h.store.db.QueryRow(`SELECT (SELECT count(*) FROM held_copies)+(SELECT count(*) FROM held_sets WHERE state IN ('held','stale'))`).Scan(&n); err != nil || n != 0 {
		t.Fatalf("a deleted person still has waiting messages: %d %v", n, err)
	}
}

// Sealed for a group whose record moved on, it is not released: whoever was
// removed must not get it. Sealed again for the current record it goes out.
func TestScheduleFollowsTheGroupRecord(t *testing.T) {
	w := newScheduleWorld(t)
	realm := w.h.RealmID()
	author := w.laptop.id.Public(w.laptop.addr)
	commit := func(seq int64, prev string) protocol.GroupCommit {
		v := protocol.GroupCommit{Bootstrap: author.Fingerprint(), V: 1, Conv: conv(1), Realm: realm, Seq: seq, Prev: prev, Hash: protocol.PersonRoster{Person: protocol.NewID()}.Hash(),
			Admins: []string{w.person.Person}, Writer: w.laptop.addr, Actor: w.person.Person, ActorRoster: w.person.Hash(), Ciphertext: []byte("state")}
		v.Sign(w.laptop.id.Sign)
		if _, err := w.h.store.putGroupCommit(author, v, realm, ""); err != nil {
			t.Fatal(err)
		}
		return v
	}
	head := commit(0, "")
	group := func(c protocol.GroupCommit) *protocol.ScheduleGroup {
		return &protocol.ScheduleGroup{Conv: c.Conv, Bootstrap: c.Bootstrap, Hash: c.Hash}
	}
	id, due := protocol.NewID(), w.now.Add(time.Hour).Unix()
	w.stage(t, w.phone, id, 1, held(sealFor(t, w.phone, w.bob, due, "old members"), false))
	if c, _ := w.commit(t, w.phone, id, protocol.ScheduleCommit{Due: due, Copies: 1, Group: group(head)}); c != http.StatusOK {
		t.Fatal(c)
	}
	moved := commit(1, head.Hash)
	w.now = w.now.Add(time.Hour)
	w.round(t)
	want(t, "bob", w.delivered(t, w.bob), []string{})
	d := w.state(t, w.phone, id)
	want(t, "state", []any{d.State, d.Why}, []any{protocol.ScheduleStale, protocol.ScheduleStaleGroup})
	now := w.now.Unix()
	w.stage(t, w.laptop, id, 2, held(sealFor(t, w.laptop, w.bob, now, "current members"), false))
	if c, _ := w.commit(t, w.laptop, id, protocol.ScheduleCommit{Base: 1, Due: now, Copies: 1, Group: group(head)}); c != http.StatusConflict {
		t.Fatalf("held against an older group record: %d", c)
	}
	if c, _ := w.commit(t, w.laptop, id, protocol.ScheduleCommit{Base: 1, Due: now, Copies: 1, Group: group(moved)}); c != http.StatusOK {
		t.Fatal(c)
	}
	w.round(t)
	want(t, "bob", w.delivered(t, w.bob), []string{"current members"})
}

// Files of a waiting message survive the cleanup, are readable early only on
// the person's own devices, and reach the recipient with the message.
func TestScheduleKeepsItsFiles(t *testing.T) {
	w := newScheduleWorld(t)
	id, due := protocol.NewID(), w.now.Add(time.Hour).Unix()
	data := []byte("ciphertext of a file")
	blob := func(to member) envelope.Blob {
		return envelope.Blob{ID: w.phone.upload(t, w.h, to.addr, data), Size: int64(len(data)), SHA256: digest(data)}
	}
	forBob, forLaptop := blob(w.bob), blob(w.laptop)
	w.stage(t, w.phone, id, 1, held(sealFor(t, w.phone, w.bob, due, "file", forBob), false), held(sealFor(t, w.phone, w.laptop, due, "file", forLaptop), false))
	if c, _ := w.commit(t, w.phone, id, protocol.ScheduleCommit{Due: due, Copies: 2}); c != http.StatusOK {
		t.Fatal(c)
	}
	if _, err := w.h.store.db.Exec(`UPDATE blobs SET updated_at=1`); err != nil {
		t.Fatal(err)
	}
	m := &Maintenance{dir: w.h.cfg.DataDir, store: w.h.store}
	if a, err := m.Cleanup(time.Hour, time.Hour, time.Hour); err != nil || a.Files != 0 {
		t.Fatalf("cleanup removed %d files of a waiting message: %v", a.Files, err)
	}
	if u, err := m.Usage(); err != nil || u.Scheduled.Files != 2 || u.Unattached.Files != 0 {
		t.Fatalf("usage: %+v %v", u, err)
	}
	fetch := func(m member, b envelope.Blob) int {
		c, _ := m.call(t, w.h, "GET", "/v1/blobs/"+b.ID+"/data", nil)
		return c
	}
	want(t, "early", []int{fetch(w.laptop, forLaptop), fetch(w.bob, forBob), fetch(w.laptop, forBob)}, []int{200, 404, 404})
	w.now = w.now.Add(time.Hour)
	w.round(t)
	want(t, "sent", []int{fetch(w.laptop, forLaptop), fetch(w.bob, forBob)}, []int{200, 200})

	id = protocol.NewID()
	due = w.now.Add(time.Hour).Unix()
	gone := blob(w.bob)
	w.stage(t, w.phone, id, 1, held(sealFor(t, w.phone, w.bob, due, "file", gone), false))
	if c, _ := w.commit(t, w.phone, id, protocol.ScheduleCommit{Due: due, Copies: 1}); c != http.StatusOK {
		t.Fatal(c)
	}
	if c, _ := w.phone.call(t, w.h, "DELETE", "/v1/schedules/"+id+"?rev=1", nil); c != http.StatusOK {
		t.Fatal(c)
	}
	if u, err := m.Usage(); err != nil || u.Scheduled.Files != 0 || u.Unattached.Files != 1 {
		t.Fatalf("usage after the cancel: %+v %v", u, err)
	}
}

// Connected devices hear of a schedule and of its end; nobody else does.
func TestSchedulePushedToOwnDevices(t *testing.T) {
	w := newScheduleWorld(t)
	laptop, bob := pushStream(t, w.h, w.laptop), pushStream(t, w.h, w.bob)
	defer func() { // end them here, not at their next ping
		w.h.streams.disconnect(w.laptop.addr)
		w.h.streams.disconnect(w.bob.addr)
	}()
	open := func(events <-chan pushEvent) []protocol.Schedule {
		t.Helper()
		timeout := time.After(10 * time.Second)
		for {
			select {
			case e, ok := <-events:
				if !ok {
					t.Fatal("stream closed")
				}
				if e.name == "schedules" {
					var s protocol.Schedules
					if err := json.Unmarshal([]byte(e.data), &s); err != nil {
						t.Fatal(err)
					}
					return s.Schedules
				}
			case <-timeout:
				t.Fatal("no schedules event")
			}
		}
	}
	want(t, "at first", []int{len(open(laptop)), len(open(bob))}, []int{0, 0})
	id, due := protocol.NewID(), w.now.Add(time.Hour).Unix()
	w.schedule(t, w.phone, w.laptop, id, 0, due, "x")
	got := open(laptop)
	if len(got) != 1 || got[0].ID != id || got[0].Due != due || got[0].Author != w.phone.addr {
		t.Fatalf("pushed %+v", got)
	}
	w.now = w.now.Add(time.Hour)
	w.round(t)
	want(t, "after release", len(open(laptop)), 0)
	for e := range bob {
		if e.name == "schedules" {
			t.Fatalf("another person heard of it: %s", e.data)
		}
		if e.name == "message" {
			break
		}
	}
}

// A Hub that was stopped at the due time sends when it is back.
func TestScheduleSurvivesARestart(t *testing.T) {
	w := newScheduleWorld(t)
	id, due := protocol.NewID(), w.now.Add(-time.Minute).Unix()
	w.schedule(t, w.phone, w.laptop, id, 0, due, "late but sent")
	cfg := w.h.cfg
	if err := w.h.Close(); err != nil {
		t.Fatal(err)
	}
	h, err := Open(cfg)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { h.Close() })
	w.h = h
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan struct{})
	go func() { defer close(done); h.scheduler.run(ctx) }()
	defer func() { cancel(); <-done }()
	for deadline := time.Now().Add(10 * time.Second); len(w.delivered(t, w.bob)) == 0; time.Sleep(10 * time.Millisecond) {
		if time.Now().After(deadline) {
			t.Fatal("not sent after a restart")
		}
	}
	want(t, "bob", w.delivered(t, w.bob), []string{"late but sent"})
}

// Copies sealed again for a change not committed yet replace what the same
// device sent for it before; the other device's stay.
func TestScheduleStagedAgainFromTheStart(t *testing.T) {
	w := newScheduleWorld(t)
	id, due := protocol.NewID(), w.now.Add(time.Hour).Unix()
	if c, b := w.stage(t, w.laptop, id, 1, held(sealFor(t, w.laptop, w.bob, due, "the other device's"), false)); c != http.StatusNoContent {
		t.Fatalf("stage: %d %s", c, b)
	}
	for _, body := range []string{"sealed first", "sealed again"} {
		path := fmt.Sprintf("/v1/schedules/%s/copies?rev=1&first=1", id)
		if c, b := w.phone.call(t, w.h, "POST", path, protocol.ScheduleCopies{Copies: []protocol.ScheduleCopy{held(sealFor(t, w.phone, w.bob, due, body), false)}}); c != http.StatusNoContent {
			t.Fatalf("stage %q: %d %s", body, c, b)
		}
	}
	var n int
	if err := w.h.store.db.QueryRow(`SELECT count(*) FROM held_copies WHERE set_id=?`, id).Scan(&n); err != nil || n != 2 {
		t.Fatalf("%d copies wait, want one of each device: %v", n, err)
	}
	if c, s := w.commit(t, w.phone, id, protocol.ScheduleCommit{Due: due, Copies: 1}); c != http.StatusOK {
		t.Fatalf("commit: %d %+v", c, s)
	}
	w.now = w.now.Add(time.Hour)
	w.round(t)
	want(t, "bob", w.delivered(t, w.bob), []string{"sealed again"})
}

// The private descriptions alone would be sent to nobody.
func TestScheduleNeedsAMessage(t *testing.T) {
	w := newScheduleWorld(t)
	id, due := protocol.NewID(), w.now.Add(time.Hour).Unix()
	if c, b := w.stage(t, w.phone, id, 1, held(sealFor(t, w.phone, w.laptop, due, `{"about":"it"}`), true)); c != http.StatusNoContent {
		t.Fatalf("stage: %d %s", c, b)
	}
	if c, _ := w.commit(t, w.phone, id, protocol.ScheduleCommit{Due: due, Copies: 1}); c != http.StatusConflict {
		t.Fatalf("a schedule without any message was taken: %d", c)
	}
}

// Send now from a device whose clock is ahead goes out at once.
func TestScheduleNowDespiteAClockAhead(t *testing.T) {
	w := newScheduleWorld(t)
	id, due := protocol.NewID(), w.now.Add(4*time.Minute).Unix()
	if c, b := w.stage(t, w.phone, id, 1, held(sealFor(t, w.phone, w.bob, due, "now"), false)); c != http.StatusNoContent {
		t.Fatalf("stage: %d %s", c, b)
	}
	if c, s := w.commit(t, w.phone, id, protocol.ScheduleCommit{Due: due, Copies: 1, Now: true}); c != http.StatusOK || s.Due >= due {
		t.Fatalf("commit: %d %+v", c, s)
	}
	w.now = time.Now()
	w.round(t)
	want(t, "bob", w.delivered(t, w.bob), []string{"now"})
}

// A revision that could not go out says nothing about one committed since.
func TestScheduleRefusalNamesItsRevision(t *testing.T) {
	w := newScheduleWorld(t)
	id, due := protocol.NewID(), w.now.Add(time.Hour).Unix()
	w.schedule(t, w.phone, w.laptop, id, 0, due, "first")
	w.schedule(t, w.laptop, w.phone, id, 1, due, "second")
	if _, err := w.h.store.refuseRelease(id, 1, protocol.ScheduleStaleRecipients, w.now); err != nil {
		t.Fatal(err)
	}
	want(t, "the second", w.state(t, w.phone, id).State, protocol.ScheduleHeld)
	if _, err := w.h.store.refuseRelease(id, 2, protocol.ScheduleStaleRecipients, w.now); err != nil {
		t.Fatal(err)
	}
	want(t, "refused", w.state(t, w.phone, id).State, protocol.ScheduleStale)
	// Its author's device goes too: another device need not wait for it.
	if c, e := put(t, w.h, w.phone, step(w.person, w.phone, nil, w.phone.id.Public(w.phone.addr))); c != http.StatusNoContent {
		t.Fatalf("remove the laptop: %d %+v", c, e)
	}
	want(t, "why", w.state(t, w.phone, id).Why, protocol.ScheduleStaleAuthor)
}

// What is never committed has a limit, and what no device can take over ends.
func TestScheduleStorageIsBounded(t *testing.T) {
	w := newScheduleWorld(t)
	due := w.now.Add(time.Hour).Unix()
	if _, err := w.h.store.db.Exec(`WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i<?)
		INSERT INTO held_copies(id,set_id,rev,author,recipient,recipient_fp,recipient_person,ts,view,envelope,staged_at) SELECT 'c'||i,'s'||i,1,?,?,'','',0,0,x'00',? FROM n`,
		protocol.MaxOpenSchedules, w.phone.addr, w.bob.addr, time.Now().Unix()); err != nil {
		t.Fatal(err)
	}
	copy := held(sealFor(t, w.phone, w.bob, due, "one more"), false)
	if c, _ := w.stage(t, w.phone, protocol.NewID(), 1, copy); c != http.StatusTooManyRequests {
		t.Fatalf("staged without a limit: %d", c)
	}
	if _, err := w.h.store.db.Exec(`UPDATE held_copies SET staged_at=1`); err != nil {
		t.Fatal(err)
	}
	id := protocol.NewID()
	w.schedule(t, w.phone, w.laptop, id, 0, due, "of a lost phone")
	if c, e := put(t, w.h, w.laptop, step(w.person, w.laptop, nil, w.laptop.id.Public(w.laptop.addr))); c != http.StatusNoContent {
		t.Fatalf("remove the phone: %d %+v", c, e)
	}
	m := &Maintenance{dir: w.h.cfg.DataDir, store: w.h.store}
	cleanup := func() {
		t.Helper()
		if _, err := m.Cleanup(time.Hour, time.Hour, time.Hour); err != nil {
			t.Fatal(err)
		}
	}
	cleanup()
	want(t, "it waits", w.state(t, w.laptop, id).State, protocol.ScheduleStale)
	if _, err := w.h.store.db.Exec(`UPDATE held_sets SET due_at=1,updated_at=1`); err != nil {
		t.Fatal(err)
	}
	cleanup()
	want(t, "it ended", w.state(t, w.laptop, id).State, protocol.ScheduleCancelled)
}

// A file belongs to one waiting copy: no other message, and no second copy.
func TestScheduleFileHasOneOwner(t *testing.T) {
	w := newScheduleWorld(t)
	due, data := w.now.Add(time.Hour).Unix(), []byte("ciphertext")
	file := envelope.Blob{ID: w.phone.upload(t, w.h, w.bob.addr, data), Size: int64(len(data)), SHA256: digest(data)}
	twice, id := protocol.NewID(), protocol.NewID()
	w.stage(t, w.phone, twice, 1, held(sealFor(t, w.phone, w.bob, due, "a", file), false), held(sealFor(t, w.phone, w.bob, due, "b", file), false))
	if c, _ := w.commit(t, w.phone, twice, protocol.ScheduleCommit{Due: due, Copies: 2}); c != http.StatusConflict {
		t.Fatalf("one file in two copies: %d", c)
	}
	w.stage(t, w.phone, id, 1, held(sealFor(t, w.phone, w.bob, due, "a", file), false))
	if c, _ := w.commit(t, w.phone, id, protocol.ScheduleCommit{Due: due, Copies: 1}); c != http.StatusOK {
		t.Fatal(c)
	}
	if c, _ := w.phone.call(t, w.h, "POST", "/v1/messages", sealFor(t, w.phone, w.bob, due, "taken", file)); c != http.StatusConflict {
		t.Fatalf("another message took its file: %d", c)
	}
	w.now = w.now.Add(time.Hour)
	w.round(t)
	want(t, "bob", w.delivered(t, w.bob), []string{"a"})
}
