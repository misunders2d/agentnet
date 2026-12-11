package client

import (
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/misunders2d/agentnet/internal/envelope"
	"github.com/misunders2d/agentnet/internal/protocol"
)

// An ask is accepted like a message: at once, whatever the relay does, and
// sent once, under its id, when it can be. What this device can already tell is
// wrong with it is refused at once and leaves nothing behind.
func TestQueuedAskOutlivesASlowRelayAndRefusesLocally(t *testing.T) {
	w, _, packet, _ := groupTurnsFixture(t)
	conv := packet.State.Conv
	p := p6Member(t, w.alice, w.bob, conv)
	if err := w.bob.Approve(w.alice.Address); err != nil {
		t.Fatal(err)
	}
	parent, err := w.alice.SendConv(tctx(t), conv, ConvOutgoing{Kind: envelope.KindMessage, Origin: envelope.OriginUI, Body: "to reply to"})
	if err != nil {
		t.Fatal(err)
	}
	path := filepath.Join(t.TempDir(), "note.txt")
	if err := os.WriteFile(path, []byte("attached"), 0o600); err != nil {
		t.Fatal(err)
	}
	free := stallPersonChains(t, w, w.alice)
	w.alice.membersDisconnected() // without a current member list a send asks the stalled relay
	id, me := protocol.NewID(), &ReplyReceiver{Kind: "human"}
	ask := func(id, pid, kind, body, replyTo string, r *ReplyReceiver) (QueuedSendResult, error) {
		t.Helper()
		started := time.Now()
		res, err := w.alice.AskAgentReplyInTopicQueued(id, pid, kind, body, "", replyTo, r, "", 0, OutgoingFile{Path: path, Name: "note.txt"})
		if took := time.Since(started); took > time.Second {
			t.Fatalf("the ask waited %v for the relay", took)
		}
		return res, err
	}
	res, err := ask(id, p.PID, envelope.KindQuestion, "which branch?", parent.LID, me)
	if err != nil || res.Row.ID != id || res.Row.State != ScheduledPending || res.Row.Ask == nil || res.Row.Ask.PID != p.PID {
		t.Fatalf("accepted as %+v %v", res.Row, err)
	}
	if s := queuedRow(t, w.alice, id); s.Body != "which branch?" || s.ReplyTo != parent.LID || len(s.Files) != 1 {
		t.Fatalf("the kept ask: %+v", s)
	}
	for what, bad := range map[string]func(id string) error{
		"unknown agent": func(id string) error {
			_, e := ask(id, protocol.NewID(), envelope.KindQuestion, "x", "", nil)
			return e
		},
		"a message": func(id string) error { _, e := ask(id, p.PID, envelope.KindMessage, "x", "", nil); return e },
		"unknown reply": func(id string) error {
			_, e := ask(id, p.PID, envelope.KindTask, "x", protocol.NewID(), nil)
			return e
		},
		"unknown receiver": func(id string) error {
			_, e := ask(id, p.PID, envelope.KindTask, "x", "", &ReplyReceiver{Kind: "nobody"})
			return e
		},
		"another send's id": func(string) error { _, e := ask(id, p.PID, envelope.KindQuestion, "other words", "", nil); return e },
	} {
		id := protocol.NewID()
		if err := bad(id); err == nil {
			t.Fatalf("%s: accepted", what)
		}
		if _, found, err := w.alice.ScheduledSend(id); err != nil || found {
			t.Fatalf("%s: a row was kept (%v)", what, err)
		}
	}
	if n := queuedLIDCopies(t, w.alice, id); n != 0 {
		t.Fatalf("sealed %d copies without the relay's checks", n)
	}
	free()
	if _, err := ask(id, p.PID, envelope.KindQuestion, "which branch?", parent.LID, me); err != nil {
		t.Fatalf("the same ask again: %v", err)
	}
	eventually(t, "the ask at bob", func() bool { _, found, _ := w.alice.ScheduledSend(id); return !found })
	waitState(t, w.bob, id, stateAgentWaiting)
	if _, err := ask(id, p.PID, envelope.KindQuestion, "which branch?", parent.LID, me); err != nil {
		t.Fatalf("the sent ask again: %v", err)
	}
	var jobs int
	if err := w.bob.store.db.QueryRow(`SELECT count(*) FROM inbox WHERE lid=? AND replica=0`, id).Scan(&jobs); err != nil || jobs != 1 {
		t.Fatalf("bob holds %d jobs: %v", jobs, err)
	}
}
