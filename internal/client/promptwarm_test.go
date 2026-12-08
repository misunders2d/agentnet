package client

import (
	"encoding/json"
	"fmt"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/misunders2d/agentnet/internal/envelope"
	"github.com/misunders2d/agentnet/internal/protocol"
)

// roomScans counts the statements a host runs that read a whole room
// (convMessages, convFiles, convControls and skippedCopies unscoped) while
// on: a warm turn's prompt must not need one.
type roomScans struct {
	want  atomic.Bool // set by the test around a turn
	armed atomic.Bool // within that turn's preparation
	mu    sync.Mutex
	found []string
}

func watchRoomScans(a *Agent) *roomScans {
	s := &roomScans{}
	f := func(q string) {
		if !s.armed.Load() {
			return
		}
		flat := strings.Join(strings.Fields(q), " ")
		for _, full := range []string{
			"FROM inbox i WHERE conv = ? AND local = 0",           // convMessages
			"WHERE conv = ? AND ref_id IS NOT NULL AND local = 0", // convControls
			"FROM skipped_copies WHERE (?1 = '' OR conv = ?1) AND (?2 = '' OR lid",
			"JOIN inbox i ON i.id = a.message_id WHERE i.conv = ?",         // convFiles
			"FROM inbox c JOIN inbox p ON p.id=c.reply_to WHERE c.conv IS", // every edit status (projectLocalEditStatuses)
			"FROM room_context WHERE conv=? AND pid=?",                     // every admitted ref, unless by candidate
		} {
			if strings.Contains(flat, full) && !strings.Contains(flat, "AND lid IN (SELECT value FROM json_each(?))") {
				s.mu.Lock()
				s.found = append(s.found, flat[:min(len(flat), 120)])
				s.mu.Unlock()
			}
		}
	}
	a.store.db.trace.Store(&f)
	// Only a prompt's preparation: from the worker's selection to its
	// context being ready.
	logf := a.Logf
	a.Logf = func(format string, args ...any) {
		line := fmt.Sprintf(format, args...)
		switch {
		case strings.Contains(line, ": worker selected:"):
			s.armed.Store(s.want.Load())
		case strings.Contains(line, ": context ready:"):
			s.armed.Store(false)
		}
		logf(format, args...)
	}
	return s
}

func (s *roomScans) take() []string {
	s.mu.Lock()
	defer s.mu.Unlock()
	out := s.found
	s.found = nil
	return out
}

// warmTurnWorld is a conversation where asker asks host's warm agent (pid).
type warmTurnWorld struct {
	st                *stub
	host, asker, peer *Agent
	conv, pid         string
	topic             string // a topic-scoped participation's topic ("" Main)
}

func warmTurnWorlds(t *testing.T, kind string) warmTurnWorld {
	t.Helper()
	st := installWarmHarness(t, "claude", "0")
	switch kind {
	case "dm", "dm_topic":
		w, conv, lids, _ := agentWorld(t)
		setResponder(t, w.bob, "claude", st.dir, time.Minute)
		if kind == "dm" {
			return warmTurnWorld{st: st, host: w.bob, asker: w.alice, peer: w.alice, conv: conv, pid: participate(t, w, conv, lids[:1], nil)}
		}
		main := ""
		p, err := w.alice.InviteAgentInScope(tctx(t), conv, w.bob.Address, "", lids[:1], nil, "topic warm", &main)
		if err != nil {
			t.Fatal(err)
		}
		eventually(t, "topic invitation", func() bool { return pollState(t, w.bob, p.PID).State == PartInvited })
		if _, err = w.bob.AcceptParticipation(tctx(t), p.PID); err != nil {
			t.Fatal(err)
		}
		eventually(t, "topic helper accepted", func() bool { return stateAt(t, w.alice, p.PID).Claimable() })
		return warmTurnWorld{st: st, host: w.bob, asker: w.alice, peer: w.alice, conv: conv, pid: p.PID}
	default: // group
		w, carol, packet, _ := groupTurnsFixture(t)
		conv := packet.State.Conv
		setResponder(t, w.bob, "claude", st.dir, time.Minute)
		reader := p6Member(t, w.alice, w.bob, conv)
		eventually(t, "third member knows helper", func() bool { return stateAt(t, carol, reader.PID).Claimable() })
		if err := w.bob.Approve(w.alice.Address); err != nil {
			t.Fatal(err)
		}
		return warmTurnWorld{st: st, host: w.bob, asker: w.alice, peer: carol, conv: conv, pid: reader.PID}
	}
}

func (tw warmTurnWorld) say(t *testing.T, body string, topic string) ConvSent {
	t.Helper()
	sent, err := tw.peer.SendConv(tctx(t), tw.conv, ConvOutgoing{Body: body, Topic: topic})
	if err != nil {
		t.Fatal(err)
	}
	eventually(t, "message at the host", func() bool {
		var n int
		tw.host.store.db.QueryRow(`SELECT count(*) FROM inbox WHERE conv=? AND lid=?`, tw.conv, sent.LID).Scan(&n)
		return n > 0
	})
	return sent
}

// A warm turn's prompt gives only what is new since the session's last turn,
// an edit of a message it was given as an edit, and reads no whole room.
func TestWarmTurnSendsOnlyNewContext(t *testing.T) {
	for _, kind := range []string{"dm", "dm_topic", "group"} {
		t.Run(kind, func(t *testing.T) {
			tw := warmTurnWorlds(t, kind)
			old := tw.say(t, "OLD_LINE_GIVEN_ONCE", "")
			stays := tw.say(t, "UNCHANGED_LINE_GIVEN_ONCE", "")
			scans := watchRoomScans(tw.host)
			scans.want.Store(true)
			convAsk(t, tw.asker, tw.conv, tw.pid, "FIRST_TURN")
			scans.want.Store(false)
			first := tw.st.prompt()
			if !strings.Contains(first, "OLD_LINE_GIVEN_ONCE") || !strings.Contains(first, "## Conversation shared with you") {
				t.Fatalf("cold first turn:\n%s", first)
			}
			if len(scans.take()) == 0 {
				t.Fatal("the room-scan detector saw no cold read: it detects nothing")
			}
			pool := warmPoolOf(t, tw.host)
			eventually(t, "kept warm", func() bool { return pool.idleCount() == 1 })

			tw.say(t, "NEW_LINE_SINCE", "")
			if kind == "dm_topic" {
				tw.say(t, "OTHER_TOPIC_LINE", protocol.NewID())
			}
			ref := ControlRef{Conv: tw.conv, ID: old.LID, Fingerprint: tw.peer.Self().Fingerprint()}
			if _, err := tw.peer.Revise(tctx(t), ref, "OLD_LINE_EDITED_SINCE"); err != nil {
				t.Fatal(err)
			}
			eventually(t, "edit at the host", func() bool {
				c, err := tw.host.controlsOf(ref)
				return err == nil && c.Edited
			})
			spawns := pool.spawns.Load()
			scans.want.Store(true)
			convAsk(t, tw.asker, tw.conv, tw.pid, "SECOND_TURN")
			scans.want.Store(false)
			second := tw.st.prompt()
			if got := scans.take(); len(got) != 0 {
				t.Fatalf("warm turn read the whole room:\n%s", strings.Join(got, "\n"))
			}
			if pool.spawns.Load() != spawns {
				t.Fatal("the second turn did not continue the warm worker")
			}
			for _, want := range []string{"SECOND_TURN", "## New in the conversation since your last turn", "NEW_LINE_SINCE", "OLD_LINE_EDITED_SINCE (edited)", "You are the agent of"} {
				if !strings.Contains(second, want) {
					t.Fatalf("warm turn lacks %q:\n%s", want, second)
				}
			}
			for _, never := range []string{"UNCHANGED_LINE_GIVEN_ONCE", "## Conversation shared with you", "OTHER_TOPIC_LINE", "FIRST_TURN\n"} {
				if strings.Contains(second, never) {
					t.Fatalf("warm turn repeats %q:\n%s", never, second)
				}
			}
			_ = stays

			// A third turn with nothing new gives nothing but the request.
			convAsk(t, tw.asker, tw.conv, tw.pid, "THIRD_TURN")
			third := tw.st.prompt()
			if strings.Contains(third, "NEW_LINE_SINCE") || strings.Contains(third, "OLD_LINE_EDITED_SINCE") {
				t.Fatalf("third warm turn repeats the second's context:\n%s", third)
			}
		})
	}
}

// A warm worker whose session context is not kept (here: dropped) gets the
// full prompt, never a delta it cannot place.
func TestWarmTurnWithoutContextIsCold(t *testing.T) {
	tw := warmTurnWorlds(t, "dm")
	tw.say(t, "OLD_LINE_GIVEN_ONCE", "")
	convAsk(t, tw.asker, tw.conv, tw.pid, "FIRST_TURN")
	pool := warmPoolOf(t, tw.host)
	eventually(t, "kept warm", func() bool { return pool.idleCount() == 1 })
	pool.mu.Lock()
	for _, w := range pool.idle {
		w.context = nil
	}
	pool.mu.Unlock()
	convAsk(t, tw.asker, tw.conv, tw.pid, "SECOND_TURN")
	if p := tw.st.prompt(); !strings.Contains(p, "## Conversation shared with you") || !strings.Contains(p, "OLD_LINE_GIVEN_ONCE") {
		t.Fatalf("no kept context, yet not the full prompt:\n%s", p)
	}
}

// A message moved into another topic since the last turn makes the next
// turn cold: the marks cannot prove what the agent may now see.
func TestWarmTurnAfterTopicMoveIsCold(t *testing.T) {
	tw := warmTurnWorlds(t, "dm")
	moved := tw.say(t, "LINE_TO_MOVE", "")
	convAsk(t, tw.asker, tw.conv, tw.pid, "FIRST_TURN")
	pool := warmPoolOf(t, tw.host)
	eventually(t, "kept warm", func() bool { return pool.idleCount() == 1 })
	if _, err := tw.peer.ChangeChatTopic(tctx(t), tw.conv, moved.LID, "create", "", 0); err != nil {
		t.Fatal(err)
	}
	eventually(t, "topic change at the host", func() bool {
		var n int
		tw.host.store.db.QueryRow(`SELECT count(*) FROM inbox WHERE conv=? AND topic_event IS NOT NULL`, tw.conv).Scan(&n)
		return n > 0
	})
	convAsk(t, tw.asker, tw.conv, tw.pid, "SECOND_TURN")
	if p := tw.st.prompt(); !strings.Contains(p, "## Conversation shared with you") {
		t.Fatalf("a topic change since, yet a warm delta:\n%s", p)
	}
}

// A warm worker refused only when taken (its launch changed) after its
// turn's delta was built: the turn is prepared again with the full prompt
// and still resumes the same native session.
func TestWarmTurnRefusedAtTakeRetriesCold(t *testing.T) {
	tw := warmTurnWorlds(t, "dm")
	tw.say(t, "OLD_LINE_GIVEN_ONCE", "")
	q1 := convAsk(t, tw.asker, tw.conv, tw.pid, "FIRST_TURN")
	ref := sessionOf(t, tw.host, q1)
	if ref == nil || ref.ID == "" {
		t.Fatalf("no saved session: %+v", ref)
	}
	pool := warmPoolOf(t, tw.host)
	eventually(t, "kept warm", func() bool { return pool.idleCount() == 1 })
	pool.mu.Lock()
	for _, w := range pool.idle {
		w.fp = "a launch since changed"
	}
	pool.mu.Unlock()
	convAsk(t, tw.asker, tw.conv, tw.pid, "SECOND_TURN")
	if p := tw.st.prompt(); !strings.Contains(p, "## Conversation shared with you") || !strings.Contains(p, "OLD_LINE_GIVEN_ONCE") || !strings.Contains(p, "SECOND_TURN") {
		t.Fatalf("refused warm worker, yet not the full prompt:\n%s", p)
	}
	if run := lastRun(tw.st); !strings.Contains(run, ref.ID) {
		t.Fatalf("the cold retry did not resume session %s: %s", ref.ID, run)
	}
}

// A device conversation's warm follow-up (no participation: an agent-only
// chat) gives the request, who asks and its bounded reply chain as it reads
// now, not the full instructions; a request outside that chain gets the
// full prompt.
func TestWarmDeviceTurnSendsOnlyTheRequest(t *testing.T) {
	st := installWarmHarness(t, "claude", "0")
	w := newWorld(t, "")
	setResponder(t, w.bob, "claude", st.dir, time.Minute)
	w.bob.Approve(w.alice.Address)
	runWith(t, w, w.bob, RunOptions{})
	runWith(t, w, w.alice, RunOptions{})
	pool := warmPoolOf(t, w.bob)
	log := watchLog(w.bob)
	ask := func(body, replyTo string) (string, string) {
		t.Helper()
		r, err := w.alice.SendMessage(tctx(t), Outgoing{To: w.bob.Address, Body: body, Kind: envelope.KindQuestion, ReplyTo: replyTo})
		if err != nil {
			t.Fatal(err)
		}
		var ans Message
		eventually(t, "answer to "+r.ID, func() bool { var ok bool; ans, ok = findReply(w.alice, r.ID); return ok })
		return r.ID, ans.ID
	}
	_, a1 := ask("FIRST_DEVICE_TURN", "")
	first := st.prompt()
	eventually(t, "kept warm", func() bool { return pool.idleCount() == 1 })
	_, a2 := ask("SECOND_DEVICE_TURN", a1)
	second := st.prompt()
	if pool.spawns.Load() != 1 {
		t.Fatal("the follow-up did not continue the warm worker")
	}
	if !strings.Contains(second, "SECOND_DEVICE_TURN") || !strings.Contains(second, "This continues your session with them") || !strings.Contains(second, "## Earlier messages") {
		t.Fatalf("warm device turn:\n%s", second)
	}
	if len(second) >= len(first) {
		t.Fatalf("warm device turn is not shorter (%d >= %d bytes)", len(second), len(first))
	}
	// A third turn continues too.
	ask("THIRD_DEVICE_TURN", a2)
	if third := st.prompt(); !strings.Contains(third, "This continues your session with them") || !strings.Contains(third, "THIRD_DEVICE_TURN") {
		t.Fatalf("third warm device turn:\n%s", third)
	}
	// MEL-901: replies to an answer still moving (queued, custody,
	// delivered) never prepare the turn again for its state alone.
	if log.has("prompt prepared again") {
		t.Fatalf("prepared again with nothing changed:\n%s", strings.Join(log.lines, "\n"))
	}
}

// Codex #6: an earlier note of a device conversation's reply chain (not a
// request), edited after the session's last turn, then a reply to the
// agent's last answer that does not quote it: the session holds the old
// text, so the warm turn gives the chain as it reads now, with the edit.
func TestWarmDeviceTurnAfterEarlierEdit(t *testing.T) {
	st := installWarmHarness(t, "claude", "0")
	w := newWorld(t, "")
	setResponder(t, w.bob, "claude", st.dir, time.Minute)
	w.bob.Approve(w.alice.Address)
	runWith(t, w, w.bob, RunOptions{})
	runWith(t, w, w.alice, RunOptions{})
	pool := warmPoolOf(t, w.bob)
	send := func(kind, body, replyTo string) string {
		t.Helper()
		r, err := w.alice.SendMessage(tctx(t), Outgoing{To: w.bob.Address, Body: body, Kind: kind, ReplyTo: replyTo})
		if err != nil {
			t.Fatal(err)
		}
		return r.ID
	}
	ask := func(body, replyTo string) string {
		t.Helper()
		id := send(envelope.KindQuestion, body, replyTo)
		var ans Message
		eventually(t, "answer to "+id, func() bool { var ok bool; ans, ok = findReply(w.alice, id); return ok })
		return ans.ID
	}
	note := send(envelope.KindMessage, "EARLIER_DEVICE_NOTE", "")
	eventually(t, "the note at the host", func() bool { return inboxCount(t, w.bob, `id=?`, note) == 1 })
	a1 := ask("FIRST_DEVICE_TURN", note)
	if p := st.prompt(); !strings.Contains(p, "EARLIER_DEVICE_NOTE") {
		t.Fatalf("the first turn's chain:\n%s", p)
	}
	eventually(t, "kept warm", func() bool { return pool.idleCount() == 1 })
	if _, err := w.alice.Revise(tctx(t), ControlRef{ID: note, Fingerprint: w.alice.Self().Fingerprint()}, "EARLIER_NOTE_EDITED"); err != nil {
		t.Fatal(err)
	}
	eventually(t, "the edit at the host", func() bool { return w.bob.store.legacyDisplay(note, w.alice.Address).Text == "EARLIER_NOTE_EDITED" })
	ask("SECOND_DEVICE_TURN", a1)
	if p := st.prompt(); !strings.Contains(p, "This continues your session with them") || !strings.Contains(p, "EARLIER_NOTE_EDITED") {
		t.Fatalf("a warm turn after an earlier note was edited:\n%s", p)
	}
}

// Codex round 5: the note in a phone's reply chain was written and later
// edited on the person's laptop. The phone's warm turn, a reply to the
// agent's answer, gives the chain as it reads now: the laptop's edit.
func TestWarmDeviceTurnAfterLinkedDeviceEdit(t *testing.T) {
	w, phone, _, _ := historyCatchupFixture(t, 0)
	a := w.bob
	store := func(env envelope.Envelope) {
		t.Helper()
		if err := a.verifyAndStore(tctx(t), env); err != nil {
			t.Fatal(err)
		}
	}
	note := sealTo(t, w.alice, a, envelope.Inner{Kind: envelope.KindMessage, Body: "LAPTOP_NOTE"})
	store(note)
	q1 := sealTo(t, phone, a, envelope.Inner{Kind: envelope.KindQuestion, Body: "PHONE_FIRST_TURN", ReplyTo: note.ID})
	store(q1)
	answer := sealTo(t, a, phone, envelope.Inner{Kind: envelope.KindAnswer, Status: envelope.StatusDone, ReplyTo: q1.ID, Body: "FIRST_ANSWER"})
	in, err := envelope.Open(answer, phone.id, phone.Address, a.Self())
	if err != nil {
		t.Fatal(err)
	}
	if err = a.store.addOutbox(answer, in, "", nil, boundOutgoing{fingerprint: phone.Self().Fingerprint()}); err != nil {
		t.Fatal(err)
	}
	j := job{ID: protocol.NewID(), From: phone.Address, Key: phone.Self().Fingerprint(), Kind: envelope.KindQuestion, Body: "PHONE_SECOND_TURN", ReplyTo: answer.ID}
	kept := &warmContext{asked: []string{q1.ID}, binding: deviceBinding(j, a.sender(tctx(t), j.From, j.Key, false))}
	j.run = &runDir{}
	prompt, err := a.deviceWarmPrompt(tctx(t), j, &Responder{}, "", promptLead{}, kept)
	if err != nil || !strings.Contains(prompt, "LAPTOP_NOTE") {
		t.Fatalf("the warm turn before the edit (%v):\n%s", err, prompt)
	}
	rev, _ := json.Marshal(envelope.Revision{Rev: 1, Text: "LAPTOP_NOTE_EDITED"})
	store(sealTo(t, w.alice, a, envelope.Inner{V: envelope.Version3, Kind: envelope.KindMessage, Sub: envelope.SubRevision, Body: string(rev),
		Ref: &envelope.Ref{ID: note.ID, Fingerprint: w.alice.Self().Fingerprint()}}))
	if d := a.store.legacyDisplay(note.ID, w.alice.Address); d.Text != "LAPTOP_NOTE_EDITED" {
		t.Fatalf("the laptop's edit at the host: %+v", d)
	}
	j.run = &runDir{}
	prompt, err = a.deviceWarmPrompt(tctx(t), j, &Responder{}, "", promptLead{}, kept)
	if err != nil || !strings.Contains(prompt, "This continues your session with them") || !strings.Contains(prompt, "LAPTOP_NOTE_EDITED") {
		t.Fatalf("the warm turn after the laptop's edit (%v):\n%s", err, prompt)
	}
}
