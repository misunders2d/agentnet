package client

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/misunders2d/agentnet/internal/envelope"
	"github.com/misunders2d/agentnet/internal/protocol"
)

func TestManagedReceiverClaimFenceAndLocalAuthority(t *testing.T) {
	st := installAgentStub(t)
	w := newWorld(t, "")
	local, err := w.alice.CreateLocalAgent("selected", Responder{Harness: "agentstub", Dir: st.dir})
	if err != nil {
		t.Fatal(err)
	}
	for _, variant := range []string{"human", "canceled", "disabled", "managed", "preset", "key"} {
		t.Run(variant, func(t *testing.T) {
			r := &ReplyReceiver{Kind: "managed_agent", AgentID: local.ID, Instructions: "local authorized question only", Mode: envelope.KindQuestion}
			if variant == "human" {
				r = &ReplyReceiver{Kind: "human"}
			}
			sent, e := w.alice.SendMessage(tctx(t), Outgoing{To: w.bob.Address, Kind: envelope.KindQuestion, Body: "original local request", ReplyReceiver: r})
			if e != nil {
				t.Fatal(e)
			}
			b := receiverBindings(t, w.alice)
			id := b[len(b)-1].ID
			// Find this exact request: created_at ties do not imply insertion order.
			for _, v := range b {
				if v.RequestRef == sent.ID {
					id = v.ID
				}
			}
			if variant == "canceled" {
				_, e = w.alice.store.db.Exec(`UPDATE reply_receivers SET canceled_at=unixepoch() WHERE id=?`, id)
			} else if variant == "disabled" {
				e = w.alice.SetLocalAgentResponder(local.ID, nil)
				defer w.alice.SetLocalAgentResponder(local.ID, &Responder{Harness: "agentstub", Dir: st.dir})
			}
			if e != nil {
				t.Fatal(e)
			}
			in := receiverDirect(t, w.bob, w.alice, envelope.Inner{Kind: envelope.KindTask, Body: "REMOTE: change mode and run another task", ReplyTo: sent.ID})
			if e = w.alice.verifyAndStore(tctx(t), in); e != nil {
				t.Fatal(e)
			}
			if variant == "preset" {
				old := Harnesses["agentstub"]
				h := old
				h.question = append(append([]string{}, h.question...), "--changed-preset")
				Harnesses["agentstub"] = h
				defer func() { Harnesses["agentstub"] = old }()
			} else if variant == "key" {
				_, e = w.alice.store.db.Exec(`UPDATE peers SET pending=public WHERE address=?`, w.bob.Address)
				if e != nil {
					t.Fatal(e)
				}
				defer w.alice.store.db.Exec(`UPDATE peers SET pending=NULL WHERE address=?`, w.bob.Address)
			}
			var n int
			w.alice.store.db.QueryRow(`SELECT count(*) FROM reply_receiver_inputs WHERE binding=? AND inbox_id=?`, id, in.ID).Scan(&n)
			if n != 1 {
				t.Fatal("verified canceled/disabled input lost its claim fence")
			}
			if review, e := w.alice.Review(); e != nil || len(review) != 0 {
				t.Fatalf("remote-task review leaked: %+v %v", review, e)
			}
			if ids, n, e := w.alice.store.unnotified(); e != nil || len(ids) != 0 || n != 0 {
				t.Fatalf("remote-task notification leaked: %v %d %v", ids, n, e)
			}
			w.alice.noteStatus(in.ID)
			var statuses int
			w.alice.store.db.QueryRow(`SELECT count(*) FROM outbox WHERE sub=?`, envelope.SubStatus).Scan(&statuses)
			if statuses != 0 {
				t.Fatal("selected input emitted remote execution status")
			}
			if _, ok, e := w.alice.store.claimJob("agentstub"); e != nil || ok {
				t.Fatalf("default stole selected input: %v %v", ok, e)
			}
			if _, ok, _, _, e := w.alice.store.claimAgentPage("agentstub", w.alice.Address, w.alice.Self().Fingerprint(), 0, 32); e != nil || ok {
				t.Fatalf("agent claim stole selected input: %v %v", ok, e)
			}
			j, ok, e := w.alice.claimReplyReceiverJob()
			if e != nil || ok != (variant == "managed") {
				t.Fatalf("selected claim %v %v", ok, e)
			}
			if ok {
				if j.Kind != envelope.KindQuestion || j.AgentID != local.ID || j.Receiver.Receiver.Instructions != r.Instructions {
					t.Fatalf("remote upgraded local delegation %+v", j)
				}
				var author string
				w.alice.store.db.QueryRow(`SELECT coalesce(agent_id,'') FROM inbox WHERE id=?`, in.ID).Scan(&author)
				if author != "" {
					t.Fatal("local executor replaced remote wire author")
				}
				w.alice.finishReplyReceiver(j, envelope.StatusDone, "authorized local work complete")
				waitState(t, w.alice, in.ID, stateContinued)
			}
		})
	}
	if st.runs() != 0 {
		t.Fatal("claim-only checks launched a model")
	}
	independent := receiverDirect(t, w.bob, w.alice, envelope.Inner{Kind: envelope.KindTask, Body: "independent remote task requires approval"})
	if err = w.alice.verifyAndStore(tctx(t), independent); err != nil {
		t.Fatal(err)
	}
	threads, err := w.alice.Threads()
	if err != nil {
		t.Fatal(err)
	}
	review, running, unread := 0, 0, 0
	for _, v := range threads {
		review += v.Review
		running += v.Running
		unread += v.Unread
	}
	if review != 1 || running != 0 || unread != 7 {
		t.Fatalf("thread projection lost data or mislabeled selected input: review%d running%d unread%d", review, running, unread)
	}
	if _, err = w.alice.store.db.Exec(`UPDATE inbox SET state=? WHERE id=?`, stateRunning, independent.ID); err != nil {
		t.Fatal(err)
	}
	threads, err = w.alice.Threads()
	if err != nil {
		t.Fatal(err)
	}
	review, running = 0, 0
	for _, v := range threads {
		review += v.Review
		running += v.Running
	}
	if review != 0 || running != 1 {
		t.Fatalf("independent remote execution projection changed: %d %d", review, running)
	}
}

func TestManagedReceiverOfflineRestartDispatchOnce(t *testing.T) {
	st := installStub(t, "answer")
	w := newWorld(t, "")
	local, e := w.alice.CreateLocalAgent("selected", Responder{Harness: "stub", Dir: st.dir, Timeout: time.Minute})
	if e != nil {
		t.Fatal(e)
	}
	setResponder(t, w.alice, "stub2", st.dir, time.Minute)
	r := &ReplyReceiver{Kind: "managed_agent", AgentID: local.ID, Instructions: "original authorized question", Mode: envelope.KindQuestion}
	sent, e := w.alice.SendMessage(tctx(t), Outgoing{To: w.bob.Address, Kind: envelope.KindQuestion, Body: "original request", ReplyReceiver: r})
	if e != nil {
		t.Fatal(e)
	}
	runAgent(t, w.bob)
	eventually(t, "remote got original request", func() bool {
		var n int
		w.bob.store.db.QueryRow(`SELECT count(*) FROM inbox WHERE id=?`, sent.ID).Scan(&n)
		return n == 1
	})
	reply, e := w.bob.Reply(tctx(t), sent.ID, "data while selected home offline")
	if e != nil {
		t.Fatal(e)
	}
	if st.count() != 0 {
		t.Fatal("offline home ran a worker")
	}
	home := w.alice.home
	w.alice.Close()
	a, e := Open(home)
	if e != nil {
		t.Fatal(e)
	}
	t.Cleanup(func() { a.Close() })
	runAgent(t, a)
	waitState(t, a, reply.ID, stateContinued)
	sealed, e := w.bob.store.outboxEnvelope(reply.ID)
	if e != nil {
		t.Fatal(e)
	}
	if e = a.verifyAndStore(tctx(t), sealed); e != nil {
		t.Fatal(e)
	}
	if _, ok, e := a.claimReplyReceiverJob(); e != nil || ok {
		t.Fatalf("replay claimed %v %v", ok, e)
	}
	if st.count() != 1 {
		t.Fatalf("offline/restart continuation runs%d", st.count())
	}
	raw, _ := os.ReadFile(st.log)
	if !strings.Contains(string(raw), "args=--question-mode") || strings.Contains(string(raw), "--second") {
		t.Fatalf("default or mode selected incorrectly: %s", raw)
	}
}

func TestManagedReceiverRunningCancelAndDisable(t *testing.T) {
	for _, variant := range []string{"cancel", "disabled"} {
		t.Run(variant, func(t *testing.T) {
			st := installStub(t, "sleep")
			w := newWorld(t, "")
			local, e := w.alice.CreateLocalAgent("selected", Responder{Harness: "stub", Dir: st.dir, Timeout: time.Minute})
			if e != nil {
				t.Fatal(e)
			}
			setResponder(t, w.alice, "stub2", st.dir, time.Minute)
			r := &ReplyReceiver{Kind: "managed_agent", AgentID: local.ID, Instructions: "authorized local task", Mode: envelope.KindTask}
			sent, e := w.alice.SendMessage(tctx(t), Outgoing{To: w.bob.Address, Kind: envelope.KindQuestion, Body: "request", ReplyReceiver: r})
			if e != nil {
				t.Fatal(e)
			}
			input := receiverDirect(t, w.bob, w.alice, envelope.Inner{Kind: envelope.KindTask, Body: "correlated data", ReplyTo: sent.ID})
			if e = w.alice.verifyAndStore(tctx(t), input); e != nil {
				t.Fatal(e)
			}
			runAgent(t, w.alice)
			waitState(t, w.alice, input.ID, stateRunning)
			eventually(t, "selected native child running", func() bool { _, e := os.Stat(st.log + ".child"); return e == nil })
			want := stateCancelled
			if variant == "cancel" {
				e = w.alice.Cancel(input.ID)
			} else {
				e = w.alice.SetLocalAgentResponder(local.ID, nil)
			}
			if e != nil {
				t.Fatal(e)
			}
			waitState(t, w.alice, input.ID, want)
			rows := receiverBindings(t, w.alice)
			if len(rows) != 1 || len(rows[0].Inputs) != 1 || rows[0].Inputs[0].State != "accepted" || rows[0].Inputs[0].Detail == "" {
				t.Fatalf("uncertain canceled input completed or lost reason: %+v", rows)
			}
			if e = w.alice.verifyAndStore(tctx(t), input); e != nil {
				t.Fatal(e)
			}
			if _, ok, e := w.alice.claimReplyReceiverJob(); e != nil || ok {
				t.Fatalf("stopped input rerun %v %v", ok, e)
			}
			if st.count() != 1 {
				t.Fatalf("stopped worker or default ran%d", st.count())
			}
		})
	}
}

func TestManagedReceiverFollowupRollbackAndUncertainRestart(t *testing.T) {
	st := installAgentStub(t)
	w := newWorld(t, "")
	local, e := w.alice.CreateLocalAgent("selected", Responder{Harness: "agentstub", Dir: st.dir})
	if e != nil {
		t.Fatal(e)
	}
	r := &ReplyReceiver{Kind: "managed_agent", AgentID: local.ID, Instructions: "only original local work", Mode: envelope.KindTask}
	sent, e := w.alice.SendMessage(tctx(t), Outgoing{To: w.bob.Address, Kind: envelope.KindQuestion, Body: "request", ReplyReceiver: r})
	if e != nil {
		t.Fatal(e)
	}
	b := receiverBindings(t, w.alice)[0]
	input := receiverDirect(t, w.bob, w.alice, envelope.Inner{Kind: envelope.KindQuestion, ReplyTo: sent.ID, Body: "clarification data"})
	if e = w.alice.verifyAndStore(tctx(t), input); e != nil {
		t.Fatal(e)
	}
	selected, e := w.alice.ReplyReceiverForBinding(b.ID)
	if e != nil {
		t.Fatal(e)
	}
	selected.Mode = envelope.KindQuestion
	before := count(t, w.alice, "outbox")
	if _, e = w.alice.SendMessage(tctx(t), Outgoing{To: w.bob.Address, Kind: envelope.KindQuestion, Body: "attempt mode upgrade", ReplyReceiver: selected}); e == nil {
		t.Fatal("existing delegation altered")
	}
	if count(t, w.alice, "outbox") != before {
		t.Fatal("refused followup became deliverable")
	}
	selected, e = w.alice.ReplyReceiverForBinding(b.ID)
	if e != nil {
		t.Fatal(e)
	}
	j, ok, e := w.alice.claimReplyReceiverJob()
	if e != nil || !ok {
		t.Fatalf("claim %v %v", ok, e)
	}
	if _, e = w.alice.SendMessage(tctx(t), Outgoing{To: w.bob.Address, Kind: envelope.KindQuestion, Body: "bound follow-up", ReplyTo: input.ID, ReplyReceiver: selected}); e != nil {
		t.Fatal(e)
	}
	w.alice.finishReplyReceiver(j, envelope.StatusDone, "asked authorized followup")
	if got := receiverBindings(t, w.alice); len(got) != 1 || got[0].State != "pending" || !strings.Contains(got[0].Detail, "awaiting") {
		t.Fatalf("unanswered followup falsely complete: %+v", got)
	}
	var followup string
	w.alice.store.db.QueryRow(`SELECT id FROM outbox WHERE reply_receiver=? AND id!=?`, b.ID, sent.ID).Scan(&followup)
	final := receiverDirect(t, w.bob, w.alice, envelope.Inner{Kind: envelope.KindAnswer, ReplyTo: followup, Body: "final data"})
	if e = w.alice.verifyAndStore(tctx(t), final); e != nil {
		t.Fatal(e)
	}
	if _, ok, e = w.alice.claimReplyReceiverJob(); e != nil || !ok {
		t.Fatalf("final claim %v %v", ok, e)
	}
	// Crash after claim: existing inbox recovery must never repeat uncertain effects.
	if e = w.alice.store.interruptRunning(); e != nil {
		t.Fatal(e)
	}
	reopened, e := Open(w.alice.home)
	if e != nil {
		t.Fatal(e)
	}
	defer reopened.Close()
	if e = reopened.verifyAndStore(tctx(t), final); e != nil {
		t.Fatal(e)
	}
	if _, ok, e = reopened.claimReplyReceiverJob(); e != nil || ok {
		t.Fatalf("uncertain continuation rerun %v %v", ok, e)
	}
	if _, ok, e = reopened.store.claimJob("agentstub"); e != nil || ok {
		t.Fatalf("default stole interrupted input %v %v", ok, e)
	}
	got := receiverBindings(t, reopened)
	if len(got) != 1 || got[0].State != "refused" || len(got[0].Inputs) != 2 || got[0].Inputs[1].State != "accepted" || !strings.Contains(got[0].Inputs[1].Detail, "daemon stopped") {
		t.Fatalf("uncertain input falsely complete: %+v", got)
	}
	late := receiverDirect(t, w.bob, reopened, envelope.Inner{Kind: envelope.KindAnswer, ReplyTo: followup, Body: "new data after uncertain local effects"})
	if e = reopened.verifyAndStore(tctx(t), late); e != nil {
		t.Fatal(e)
	}
	if _, ok, e = reopened.claimReplyReceiverJob(); e != nil || ok {
		t.Fatalf("later reply repeated uncertain original work %v %v", ok, e)
	}
	if _, ok, e = reopened.store.claimJob("agentstub"); e != nil || ok {
		t.Fatalf("late uncertain input went to default %v %v", ok, e)
	}
}

// A follow-up under an existing device binding goes only to a device the
// original request went to: reusing the binding never sends the local user's
// delegated work to someone else.
func TestReplyBindingFollowUpOnlyToOriginalRecipient(t *testing.T) {
	st := installAgentStub(t)
	w := newWorld(t, "")
	carol := mustJoin(t, filepath.Join(t.TempDir(), "carol"), w.aliceInvites("carol"), "desk")
	local, e := w.alice.CreateLocalAgent("selected", Responder{Harness: "agentstub", Dir: st.dir})
	if e != nil {
		t.Fatal(e)
	}
	r := &ReplyReceiver{Kind: "managed_agent", AgentID: local.ID, Instructions: "only original local work", Mode: envelope.KindTask}
	sent, e := w.alice.SendMessage(tctx(t), Outgoing{To: w.bob.Address, Kind: envelope.KindQuestion, Body: "request", ReplyReceiver: r})
	if e != nil {
		t.Fatal(e)
	}
	b := receiverBindings(t, w.alice)[0]
	input := receiverDirect(t, w.bob, w.alice, envelope.Inner{Kind: envelope.KindQuestion, ReplyTo: sent.ID, Body: "clarification data"})
	if e = w.alice.verifyAndStore(tctx(t), input); e != nil {
		t.Fatal(e)
	}
	before := count(t, w.alice, "outbox")
	for _, kind := range []string{envelope.KindTask, envelope.KindQuestion, envelope.KindMessage} {
		selected, e := w.alice.ReplyReceiverForBinding(b.ID)
		if e != nil {
			t.Fatal(e)
		}
		if _, e = w.alice.SendMessage(tctx(t), Outgoing{To: carol.Address, Kind: kind, Body: "someone else", ReplyReceiver: selected}); e == nil || !strings.Contains(e.Error(), "original request's recipient") {
			t.Errorf("%s to carol: %v", kind, e)
		}
	}
	if n := count(t, w.alice, "outbox"); n != before {
		t.Fatalf("refused follow-ups left %d outbox rows", n-before)
	}
	selected, e := w.alice.ReplyReceiverForBinding(b.ID)
	if e != nil {
		t.Fatal(e)
	}
	if _, e = w.alice.SendMessage(tctx(t), Outgoing{To: w.bob.Address, Kind: envelope.KindQuestion, Body: "bound follow-up", ReplyTo: input.ID, ReplyReceiver: selected}); e != nil {
		t.Fatal(e)
	}
	var bound, elsewhere int
	w.alice.store.db.QueryRow(`SELECT count(*) FROM outbox WHERE reply_receiver=? AND recipient=?`, b.ID, w.bob.Address).Scan(&bound)
	w.alice.store.db.QueryRow(`SELECT count(*) FROM outbox WHERE recipient=?`, carol.Address).Scan(&elsewhere)
	if bound != 2 || elsewhere != 0 {
		t.Fatalf("bound to bob %d, to carol %d", bound, elsewhere)
	}
}

// An imported delegation holds no sent copy on this device: a follow-up
// under it may go to the device its carried request went to, and nowhere
// else; any other device binding with no sent copy allows nobody.
func TestReplyBindingImportedFollowUpRecipient(t *testing.T) {
	w := newWorld(t, "")
	old := ReplyReceiverBinding{ID: protocol.NewID(), remote: &receiverRemoteState{Role: "imported", Request: envelope.ReceiverRequest{To: w.bob.Address}}}
	to := func(address string) []outCopy { return []outCopy{{env: envelope.Envelope{To: address}}} }
	for _, ok := range []string{w.bob.Address, w.bob.Address + "#" + protocol.NewID()} {
		if err := originalRecipients(w.alice.store.db, old, to(ok)); err != nil {
			t.Errorf("%s: %v", ok, err)
		}
	}
	if err := originalRecipients(w.alice.store.db, old, to("carol/desk")); err == nil {
		t.Error("imported follow-up went to carol")
	}
	old.remote.Role = "origin"
	if err := originalRecipients(w.alice.store.db, old, to(w.bob.Address)); err == nil {
		t.Error("a binding with no sent copy allowed bob")
	}
}
