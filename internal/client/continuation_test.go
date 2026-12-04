package client

import (
	"context"
	"encoding/json"
	"github.com/misunders2d/agentnet/internal/envelope"
	"github.com/misunders2d/agentnet/internal/protocol"
	"os"
	"strings"
	"testing"
	"time"
)

func TestContinueRequestDirectWorker(t *testing.T) {
	for _, kind := range []string{envelope.KindQuestion, envelope.KindTask} {
		t.Run(kind, func(t *testing.T) {
			st := installStub(t, "answer")
			w := newWorld(t, "")
			fakeNotify(w.bob)
			setResponder(t, w.bob, "stubhuman", st.dir, time.Minute)
			if e := w.bob.Approve(w.alice.Address); e != nil {
				t.Fatal(e)
			}
			if _, e := w.bob.sendKey(tctx(t), w.alice.Address); e != nil {
				t.Fatal(e)
			}
			if _, e := w.bob.GrantTasks(w.alice.Address); e != nil {
				t.Fatal(e)
			}
			runWith(t, w, w.bob, RunOptions{})
			runWith(t, w, w.alice, RunOptions{})
			q, e := w.alice.SendMessage(tctx(t), Outgoing{To: w.bob.Address, Body: "original bound work", Kind: kind})
			if e != nil {
				t.Fatal(e)
			}
			waitState(t, w.bob, q.ID, stateNeedHuman)
			view, e := w.bob.ContinuationFor(q.ID, "", nil)
			if e != nil || view == nil || view.Attempt != 1 || view.Host != "" {
				t.Fatalf("%+v %v", view, e)
			}
			ordinary, e := w.alice.SendMessage(tctx(t), Outgoing{To: w.bob.Address, Body: "ordinary quoted answer", ReplyTo: q.ID})
			if e != nil {
				t.Fatal(e)
			}
			eventually(t, "ordinary quote stored", func() bool {
				var n int
				return w.bob.store.db.QueryRow(`SELECT count(*) FROM inbox WHERE id=?`, ordinary.ID).Scan(&n) == nil && n == 1
			})
			if state, _ := w.bob.store.jobState(q.ID); state != stateNeedHuman || st.count() != 1 {
				t.Fatal("ordinary quote continued work", state, st.count())
			}
			setResponder(t, w.bob, "stub", st.dir, time.Minute)
			token := protocol.NewID()
			if e = w.bob.ContinueRequest(q.ID, token, 1, "use release budget", view.Key); e != nil {
				t.Fatal(e)
			}
			waitState(t, w.bob, q.ID, stateAnswered)
			prompt, e := os.ReadFile(st.log + ".stdin")
			if e != nil {
				t.Fatal(e)
			}
			for _, want := range []string{"original bound work", "which budget applies?", "use release budget", "continuation of the same original request", "do not replay successful effects"} {
				if !strings.Contains(string(prompt), want) {
					t.Fatalf("missing %q in %s", want, prompt)
				}
			}
			for i := 0; i < 3; i++ {
				if e = w.bob.ContinueRequest(q.ID, token, 1, "use release budget", view.Key); e != nil {
					t.Fatal(e)
				}
			}
			if st.count() != 2 {
				t.Fatal("duplicate repeated effects", st.count())
			}
			if e = w.bob.ContinueRequest(q.ID, token, 1, "different answer"); e == nil {
				t.Fatal("token reused for different answer")
			}
			if e = w.bob.ContinueRequest(q.ID, protocol.NewID(), 1, "old attempt"); e == nil {
				t.Fatal("completed request continued")
			}
			var gotKind, body string
			if e = w.bob.store.db.QueryRow(`SELECT kind,body FROM inbox WHERE id=?`, q.ID).Scan(&gotKind, &body); e != nil || gotKind != kind || body != "original bound work" {
				t.Fatal(gotKind, body, e)
			}
			if _, e = w.bob.store.db.Exec(`UPDATE inbox SET body='' WHERE id=?`, q.ID); e != nil {
				t.Fatal(e)
			}
			var saved int
			if e = w.bob.store.db.QueryRow(`SELECT count(*) FROM request_continuations WHERE request=?`, q.ID).Scan(&saved); e != nil || saved != 0 {
				t.Fatal("erased request retained private continuation", saved, e)
			}
		})
	}
}

// The scheduler can read the default before the owner changes it and answers
// a clarification. The authority claim must use the setting committed then,
// while a stamp already claimed remains immutable.
func TestContinueRequestUsesDefaultAtClaim(t *testing.T) {
	for _, manual := range []bool{false, true} {
		name := "changed"
		if manual {
			name = "manual"
		}
		t.Run(name, func(t *testing.T) {
			st := installStub(t, "answer")
			w := newWorld(t, "")
			fakeNotify(w.bob)
			setResponder(t, w.bob, "stubhuman", st.dir, time.Minute)
			if err := w.bob.Approve(w.alice.Address); err != nil {
				t.Fatal(err)
			}
			request := sealTo(t, w.alice, w.bob, envelope.Inner{Kind: envelope.KindQuestion, Body: "original bound work"})
			if err := w.bob.verifyAndStore(tctx(t), request); err != nil {
				t.Fatal(err)
			}
			if !w.bob.runNext(tctx(t), nil) {
				t.Fatal("first attempt was not claimed")
			}
			if state, _ := w.bob.store.jobState(request.ID); state != stateNeedHuman {
				t.Fatal("first attempt did not need clarification", state)
			}
			old, err := w.bob.Responder()
			if err != nil || old == nil {
				t.Fatal(err)
			}
			resolve := w.bob.availableResolver(old, "")
			if err = w.bob.ContinueRequest(request.ID, protocol.NewID(), 1, "use release budget"); err != nil {
				t.Fatal(err)
			}
			if manual {
				if err = w.bob.SetResponder(nil); err != nil {
					t.Fatal(err)
				}
			} else {
				setResponder(t, w.bob, "stub", st.dir, time.Minute)
			}
			w.bob.workerLanes.Lock()
			j, claimed, err := w.bob.store.claimJob(old.Harness, resolve)
			w.bob.workerLanes.Unlock()
			if err != nil {
				t.Fatal(err)
			}
			if manual {
				state, err := w.bob.store.jobState(request.ID)
				if claimed || err != nil || state != stateAccepted {
					t.Fatalf("manual choice did not leave continuation pending: claimed=%v state=%s err=%v", claimed, state, err)
				}
			} else {
				if !claimed || j.Executor == nil || j.Executor.Responder.Harness != "stub" {
					t.Fatalf("continued request retained stale executor: claimed=%v executor=%+v", claimed, j.Executor)
				}
				setResponder(t, w.bob, "stubhuman", st.dir, time.Minute)
				if j.Executor.Responder.Harness != "stub" {
					t.Fatal("post-claim choice changed immutable executor")
				}
			}
			if st.count() != 1 {
				t.Fatal("claim test ran work again", st.count())
			}
		})
	}
}

func TestContinueRequestGroupExactContext(t *testing.T) {
	st := installStub(t, "answer")
	w, _, packet, stops := groupTurnsFixture(t)
	conv := packet.State.Conv
	from := p6Member(t, w.alice, w.alice, conv)
	for _, stop := range stops {
		stop()
	}
	setResponder(t, w.alice, "stub", st.dir, time.Minute)
	for _, kind := range []string{envelope.KindQuestion, envelope.KindTask} {
		q, e := w.alice.AskAgent(tctx(t), from.PID, kind, "bound group work")
		if e != nil {
			t.Fatal(e)
		}
		var actual string
		if e = w.alice.store.db.QueryRow(`SELECT id FROM inbox WHERE lid=? AND local=1`, q.LID).Scan(&actual); e != nil {
			t.Fatal(e)
		}
		if _, e = w.alice.store.db.Exec(`UPDATE inbox SET state=?,attempts=1,detail='Which branch?' WHERE id=?`, stateNeedHuman, actual); e != nil {
			t.Fatal(e)
		}
		view, e := w.alice.ContinuationFor(q.LID, w.alice.Self().Fingerprint(), nil)
		if e != nil || view == nil || view.ID != actual {
			t.Fatalf("%+v %v", view, e)
		}
		if e = w.alice.ContinueRequest(actual, protocol.NewID(), 2, "stale answer"); e == nil {
			t.Fatal("stale attempt accepted")
		}
		token := protocol.NewID()
		if e = w.alice.ContinueRequest(actual, token, 1, "release branch"); e != nil {
			t.Fatal(e)
		}
		if _, e = w.alice.store.db.Exec(`UPDATE inbox SET state=?,attempts=2 WHERE id=?`, stateRunning, actual); e != nil {
			t.Fatal(e)
		}
		prompt, e := w.alice.agentPrompt(job{ID: actual, From: w.alice.Address, Key: w.alice.Self().Fingerprint(), Kind: kind, Body: "bound group work", Conv: conv, PID: from.PID, Local: true}, &Responder{Harness: "stub", Dir: st.dir}, "", promptLead{}, context.Background())
		if e != nil || !strings.Contains(prompt, "Which branch?") || !strings.Contains(prompt, "release branch") {
			t.Fatalf("%s %v", prompt, e)
		}
		if _, e = w.alice.store.db.Exec(`UPDATE inbox SET state=? WHERE id=?`, stateCancelled, actual); e != nil {
			t.Fatal(e)
		}
		if e = w.alice.ContinueRequest(actual, protocol.NewID(), 2, "cannot restart cancelled"); e == nil {
			t.Fatal("cancelled request continued")
		}
	}
}

func TestContinueRequestOwnPhoneDecision(t *testing.T) {
	st := installStub(t, "answer")
	w := newWorld(t, "")
	if _, e := w.alice.CreatePerson(tctx(t), "Alice"); e != nil {
		t.Fatal(e)
	}
	runWith(t, w, w.alice, RunOptions{})
	phone := linkedVia(t, w.alice, "phone", func(ctx context.Context, id string) error { return w.alice.DecideLink(ctx, id, true) })
	q, e := phone.SendMessage(tctx(t), Outgoing{To: w.alice.Address, Kind: envelope.KindQuestion, Body: "original phone question"})
	if e != nil {
		t.Fatal(e)
	}
	eventually(t, "host stores phone question", func() bool { _, e := w.alice.store.jobState(q.ID); return e == nil })
	if _, e = w.alice.store.db.Exec(`UPDATE inbox SET state=?,attempts=1,detail='Which budget?' WHERE id=?`, stateNeedHuman, q.ID); e != nil {
		t.Fatal(e)
	}
	setResponder(t, w.alice, "stub", st.dir, time.Minute)
	descriptor, e := phone.ContinuationFor(q.ID, phone.Self().Fingerprint(), &ExecView{Host: w.alice.Address, State: stateNeedHuman, Attempt: 1})
	if e != nil || descriptor == nil || descriptor.Host != w.alice.Address {
		t.Fatalf("own phone descriptor %+v %v", descriptor, e)
	}
	// Signed control admission, no operator grant and no report; exact own human key.
	body, _ := json.Marshal(envelope.Decision{Action: "continue", Expect: stateNeedHuman, Attempt: 1, Text: "release budget"})
	in := envelope.Inner{V: envelope.Version3, ID: protocol.NewID(), From: phone.Address, To: w.alice.Address, TS: time.Now().Unix(), Kind: envelope.KindMessage, Sub: envelope.SubDecision, Body: string(body), Ref: &envelope.Ref{ID: q.ID, Fingerprint: phone.Self().Fingerprint()}}
	recipient, _ := w.alice.Self().Recipient()
	env, e := envelope.Seal(in, phone.id.Sign, recipient)
	if e != nil {
		t.Fatal(e)
	}
	sent, e := phone.Decide(WithQueuedSend(tctx(t), in.ID), w.alice.Address, q.ID, phone.Self().Fingerprint(), "continue", stateNeedHuman, 1, "release budget", "")
	if e != nil || sent.ID != in.ID {
		t.Fatalf("queued own continuation %+v %v", sent, e)
	}
	waitState(t, w.alice, q.ID, stateAnswered)
	env, e = phone.store.outboxEnvelope(in.ID)
	if e != nil {
		t.Fatal(e)
	}
	in, e = envelope.Open(env, w.alice.id, w.alice.Address, phone.Self())
	if e != nil {
		t.Fatal(e)
	}
	if e = w.alice.admitDecision(tctx(t), env, in, phone.Self()); e != nil {
		t.Fatal(e)
	}
	if st.count() != 1 {
		t.Fatal("decision replay reran effects", st.count())
	}
	// Current foreign key cannot apply a continuation, even knowing every binding.
	if _, e = w.alice.store.db.Exec(`UPDATE inbox SET state=?,attempts=2,detail='Second clarification' WHERE id=?`, stateNeedHuman, q.ID); e != nil {
		t.Fatal(e)
	}
	in.ID = protocol.NewID()
	in.From = w.bob.Address
	body, _ = json.Marshal(envelope.Decision{Action: "continue", Expect: stateNeedHuman, Attempt: 2, Text: "foreign answer"})
	in.Body = string(body)
	env, e = envelope.Seal(in, w.bob.id.Sign, recipient)
	if e != nil {
		t.Fatal(e)
	}
	if e = w.alice.admitDecision(tctx(t), env, in, w.bob.Self()); e != nil {
		t.Fatal(e)
	}
	if state, _ := w.alice.store.jobState(q.ID); state != stateNeedHuman {
		t.Fatal("foreign decision applied", state)
	}

	agentHost := linkedVia(t, w.alice, "worker", w.alice.ApproveAgentLink)
	in.ID = protocol.NewID()
	in.From = agentHost.Address
	env, e = envelope.Seal(in, agentHost.id.Sign, recipient)
	if e != nil {
		t.Fatal(e)
	}
	if e = w.alice.admitDecision(tctx(t), env, in, agentHost.Self()); e != nil {
		t.Fatal(e)
	}
	if state, _ := w.alice.store.jobState(q.ID); state != stateNeedHuman {
		t.Fatal("own agent-host made human continuation", state)
	}
	if e = w.alice.RemoveDevice(tctx(t), phone.Address); e != nil {
		t.Fatal(e)
	}
	in.ID = protocol.NewID()
	in.From = phone.Address
	env, e = envelope.Seal(in, phone.id.Sign, recipient)
	if e != nil {
		t.Fatal(e)
	}
	if e = w.alice.admitDecision(tctx(t), env, in, phone.Self()); e != nil {
		t.Fatal(e)
	}
	if state, _ := w.alice.store.jobState(q.ID); state != stateNeedHuman {
		t.Fatal("removed own phone continued request", state)
	}
}

// The agent's own question ended its turn cleanly, so the person's answer
// continues that saved native session (owner, 2026-11-11; MEL-746), not a
// fresh thread.
func TestContinueRequestCodexResumesAgentQuestionSession(t *testing.T) {
	st := sessionStub(t)
	h := Harnesses["xstyle"]
	h.question = append([]string(nil), Harnesses["codex"].question...)
	Harnesses["xstyle"] = h
	w := newWorld(t, "")
	t.Setenv("STUB_NATIVE_ANSWER", needsHumanMarker+"\nWhich branch?")
	t.Setenv("STUB_THREAD", "prior-worker-thread")
	setResponder(t, w.bob, "xstyle", st.dir, time.Minute)
	w.bob.Approve(w.alice.Address)
	runWith(t, w, w.bob, RunOptions{})
	runWith(t, w, w.alice, RunOptions{})
	q, e := w.alice.SendMessage(tctx(t), Outgoing{To: w.bob.Address, Kind: envelope.KindQuestion, Body: "original question"})
	if e != nil {
		t.Fatal(e)
	}
	waitState(t, w.bob, q.ID, stateNeedHuman)
	old := sessionOf(t, w.bob, q.ID)
	if old == nil || old.ID != "prior-worker-thread" {
		t.Fatal(old)
	}
	t.Setenv("STUB_NATIVE_ANSWER", "completed clarification")
	t.Setenv("STUB_THREAD", "new-worker-thread")
	if e = w.bob.ContinueRequest(q.ID, protocol.NewID(), 1, "release branch"); e != nil {
		t.Fatal(e)
	}
	waitState(t, w.bob, q.ID, stateAnswered)
	runs := st.runs()
	if len(runs) != 2 || strings.Contains(runs[1], "--sandbox") || strings.Contains(runs[1], "approval_policy") {
		t.Fatal(runs)
	}
	rpc, e := os.ReadFile(st.log + ".rpc")
	if e != nil || strings.Count(string(rpc), "thread/start") != 1 || !strings.Contains(string(rpc), "thread/resume") || !strings.Contains(string(rpc), "prior-worker-thread") {
		t.Fatalf("continuation did not resume the agent's session: %s %v", rpc, e)
	}
	prompt, e := os.ReadFile(st.log + ".prompt")
	if e != nil || !strings.Contains(string(prompt), "continuation of the same original request") || !strings.Contains(string(prompt), "release branch") {
		t.Fatalf("%s %v", prompt, e)
	}
}

func TestContinueRequestQueuedCapabilityDowngrade(t *testing.T) {
	for _, tc := range []struct{ action, capability, text string }{
		{"continue", protocol.CapContinuation, "answer"},
		{"resolve", protocol.CapOwnSyncV3, ""},
	} {
		t.Run(tc.action, func(t *testing.T) {
			w := newWorld(t, "")
			runWith(t, w, w.bob, RunOptions{})
			key, e := w.alice.sendKey(tctx(t), w.bob.Address)
			if e != nil {
				t.Fatal(e)
			}
			body, _ := json.Marshal(envelope.Decision{Action: tc.action, Expect: stateNeedHuman, Attempt: 1, Text: tc.text})
			in := envelope.Inner{V: envelope.Version3, ID: protocol.NewID(), From: w.alice.Address, To: w.bob.Address, TS: time.Now().Unix(), Kind: envelope.KindMessage, Sub: envelope.SubDecision, Body: string(body), Ref: &envelope.Ref{ID: protocol.NewID(), Fingerprint: w.alice.Self().Fingerprint()}}
			recipient, _ := key.Recipient()
			env, e := envelope.Seal(in, w.alice.id.Sign, recipient)
			if e != nil {
				t.Fatal(e)
			}
			if e = w.alice.store.addContinuationOutbox(env, in, key.Fingerprint(), tc.capability); e != nil {
				t.Fatal(e)
			}
			signCapsAfter(t, w.bob, without(ownCaps, tc.capability))
			result, e := w.alice.deliver(tctx(t), env, nil)
			if e == nil && (result.State != stateConvWaiting || !strings.HasPrefix(result.Detail, WaitPeerUpdate)) {
				t.Fatalf("decision did not wait for unsupported host: %+v", result)
			}
			if inboxHas(t, w.bob, env.ID) {
				t.Fatal("old host admitted unsupported continuation")
			}
			var held int
			if e = w.bob.store.db.QueryRow(`SELECT count(*) FROM quarantine WHERE id=?`, env.ID).Scan(&held); e != nil || held != 0 {
				t.Fatal("unsupported control reached old reader quarantine", held, e)
			}
			if e = w.alice.store.addContinuationOutbox(env, in, strings.Repeat("0", 64), tc.capability); e == nil {
				t.Fatal("captured reader key changed on retry")
			}
		})
	}
}
