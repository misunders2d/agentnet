package client

import (
	"slices"
	"testing"
	"time"

	"github.com/misunders2d/agentnet/internal/envelope"
	"github.com/misunders2d/agentnet/internal/protocol"
)

// bringOwn: host's person brings their own agent into conv, naming keys as
// allowed to ask and task it; other sees it active.
func bringOwn(t *testing.T, host, other *Agent, conv string, topic *string, keys ...string) string {
	t.Helper()
	p, err := host.InviteAgentInScope(tctx(t), conv, host.Address, "", nil, keys, "", topic)
	if err != nil {
		t.Fatal(err)
	}
	if stateAt(t, host, p.PID).State == PartInvited { // no agent is chosen on this fixture's host
		if _, err := host.AcceptParticipation(tctx(t), p.PID); err != nil {
			t.Fatal(err)
		}
	}
	eventually(t, "the agent active at "+other.Address, func() bool { return stateAt(t, other, p.PID).Claimable() })
	return p.PID
}

func askOf(t *testing.T, a *Agent, pid, kind, topic string) string {
	t.Helper()
	q, err := a.AskAgentInTopic(tctx(t), pid, kind, kind+" from "+a.Address, topic, nil)
	if err != nil {
		t.Fatal(err)
	}
	return q.ID
}

// Owner, December 24, 2026: "people not allowed to talk to agents should not
// be able to talk to them - regardless of which chat that is. group, dm,
// topic etc." A question waits exactly like a task, until that person's own
// invitation names the asker, a standing permission, or one accept.
func TestMemberWithoutPermissionCannotUseAgent(t *testing.T) {
	topic := protocol.NewID()
	for _, scope := range []string{"dm", "dm topic", "group"} {
		t.Run(scope, func(t *testing.T) {
			t.Parallel()
			var w *world
			var conv, in string
			var at *string
			if scope == "group" {
				var packet GroupContext
				w, _, packet, _ = groupTurnsFixture(t)
				conv = packet.State.Conv
			} else {
				w, conv, _, _ = agentWorld(t)
				if scope == "dm topic" {
					in, at = topic, &topic
				}
			}
			pid := bringOwn(t, w.bob, w.alice, conv, at)
			alice, bob := w.alice.Self().Fingerprint(), w.bob
			verdict := func(kind, pid string) int {
				t.Helper()
				id := askOf(t, w.alice, pid, kind, in)
				var key string
				eventually(t, "the request at bob's", func() bool {
					return bob.store.db.QueryRow(`SELECT id FROM inbox WHERE (id=? OR lid=(SELECT lid FROM inbox WHERE id=?)) AND replica=0`, id, id).Scan(&key) == nil
				})
				var state string
				if err := bob.store.db.QueryRow(`SELECT state FROM inbox WHERE id=?`, key).Scan(&state); err != nil || state == stateRunning {
					t.Fatalf("%s: %s %v", kind, state, err)
				}
				v, err := standingVerdict(bob.store.db, key)
				if err != nil {
					t.Fatal(err)
				}
				return v
			}
			for _, kind := range []string{envelope.KindQuestion, envelope.KindTask} {
				if v := verdict(kind, pid); v != verdictAsk {
					t.Fatalf("an unapproved member's %s: verdict %d, want it held", kind, v)
				}
			}
			if err := bob.Approve(w.alice.Address); err != nil {
				t.Fatal(err)
			}
			if q, k := verdict(envelope.KindQuestion, pid), verdict(envelope.KindTask, pid); q != verdictRun || k != verdictAsk {
				t.Fatalf("with a question permission: question %d, task %d", q, k)
			}
			if err := bob.Unapprove(w.alice.Address); err != nil {
				t.Fatal(err)
			}
			if _, err := bob.DismissParticipation(tctx(t), pid); err != nil {
				t.Fatal(err)
			}
			eventually(t, "dismissed at alice's", func() bool { return stateAt(t, w.alice, pid).State == PartDismissed })
			named := bringOwn(t, bob, w.alice, conv, at, alice)
			for _, kind := range []string{envelope.KindQuestion, envelope.KindTask} {
				if v := verdict(kind, named); v != verdictRun {
					t.Fatalf("a named member's %s: verdict %d, want it to run", kind, v)
				}
			}
			// A key change waiting for bob ends what the invitation gave.
			if _, err := bob.store.db.Exec(`UPDATE peers SET pending=public WHERE address=?`, w.alice.Address); err != nil {
				t.Fatal(err)
			}
			var stored int
			if err := bob.store.db.QueryRow(`SELECT count(*) FROM inbox WHERE conv=? AND pid=? AND replica=0`, conv, named).Scan(&stored); err != nil || stored == 0 {
				t.Fatalf("no request to check: %d %v", stored, err)
			}
			if ok, err := stateAt(t, bob, named).allows(bob.store.db, w.alice.Address, alice); err != nil || ok {
				t.Fatalf("a member whose key change waits is still allowed: %v", err)
			}
		})
	}
}

// Owner, December 24, 2026: inviting another person's agent gives nobody the
// right to use it. The inviter's choice is not sent, and an older app's
// invitation that names keys counts for nothing.
func TestOnlyTheAgentsPersonNamesWhoMayUseIt(t *testing.T) {
	w, conv, _, _ := agentWorld(t)
	alice := w.alice.Self().Fingerprint()
	p, err := w.alice.InviteAgent(tctx(t), conv, w.bob.Address, nil, []string{alice}, "")
	if err != nil {
		t.Fatal(err)
	}
	sent, err := w.alice.store.participationEvents(conv, p.PID)
	if err != nil || len(sent) == 0 || slices.ContainsFunc(sent, func(e protocol.ParticipationEvent) bool { return len(e.TaskKeys) != 0 }) {
		t.Fatalf("the inviter's choice was sent: %+v %v", sent, err)
	}
	old := sent[0]
	old.PID, old.TaskKeys = protocol.NewID(), []string{alice}
	old.Sign(w.alice.id.Sign)
	if err := w.alice.recordAndSend(tctx(t), old); err != nil {
		t.Fatal(err)
	}
	eventually(t, "the older invitation", func() bool { return pollState(t, w.bob, old.PID).State == PartInvited })
	for _, a := range []*Agent{w.alice, w.bob} {
		if got := stateAt(t, a, old.PID).TaskKeys; len(got) != 0 {
			t.Fatalf("%s counts a stranger's grant: %v", a.Address, got)
		}
	}
}

// Someone allowed one agent once cannot reach the person's other agents
// through it: the tag waits for the owner on the device that hosts them.
func TestAgentTagCarriesItsRequestersPermission(t *testing.T) {
	w, server, conv, laptopPID, serverPID, _ := ownAgentsWorld(t)
	log := installTagScript(t, serverPID, serverPID, laptopPID, false)
	ask, err := w.bob.AskAgent(tctx(t), laptopPID, envelope.KindQuestion, "BOB_ASKS: get the disk checked")
	if err != nil {
		t.Fatal(err)
	}
	waitState(t, w.alice, ask.ID, stateAwaiting)
	if err := w.alice.Accept(ask.ID); err != nil {
		t.Fatal(err)
	}
	var id, state string
	eventually(t, "the tag held for the owner", func() bool {
		err := server.store.db.QueryRow(`SELECT id, state FROM inbox WHERE conv=? AND pid=? AND body LIKE '%TAGGED_WORK%' AND replica=0`, conv, serverPID).Scan(&id, &state)
		return err == nil && state == stateAwaiting
	})
	if got := tagRuns(t, log, ""); got != 1 {
		t.Fatalf("runs = %d, want 1: only the accepted request", got)
	}
	if err := server.Accept(id); err != nil {
		t.Fatal(err)
	}
	tagReport(t, w.bob, conv, ask.ID)
}

// An edit of a request accepted once is not covered by that accept.
func TestEditAfterOneAcceptWaitsAgain(t *testing.T) {
	stub := installAgentStub(t)
	w, conv, _, stopBob := agentWorld(t)
	pid := bringOwn(t, w.bob, w.alice, conv, nil)
	ask, err := w.alice.AskAgent(tctx(t), pid, envelope.KindQuestion, "HARMLESS")
	if err != nil {
		t.Fatal(err)
	}
	ref := ControlRef{Conv: conv, ID: ask.LID, Fingerprint: w.alice.Self().Fingerprint()}
	eventually(t, "the question at bob's", func() bool { return jobState(t, w.bob, ask.ID) != "" })
	if _, err := w.bob.store.db.Exec(`UPDATE inbox SET state=? WHERE id=?`, stateAccepted, ask.ID); err != nil { // accepted, no worker free yet
		t.Fatal(err)
	}
	if _, err := w.alice.Revise(tctx(t), ref, "SOMETHING_ELSE"); err != nil {
		t.Fatal(err)
	}
	waitState(t, w.bob, ask.ID, stateAwaiting)

	// While it runs, or waits for other agents, an edit is refused and never
	// becomes the text a later attempt gives.
	if _, err := w.bob.store.db.Exec(`UPDATE inbox SET state=?,attempts=1 WHERE id=?`, stateHelpersWaiting, ask.ID); err != nil {
		t.Fatal(err)
	}
	if _, err := w.alice.Revise(tctx(t), ref, "NOT_ALLOWED_EITHER"); err != nil {
		t.Fatal(err)
	}
	eventually(t, "the edit refused", func() bool {
		var n int
		w.bob.store.db.QueryRow(`SELECT count(*) FROM inbox WHERE reply_to=? AND sub=? AND state=? AND detail=?`, ask.ID, requestEditJob, stateNotRun, editNotApprovedDetail).Scan(&n)
		return n == 1
	})
	if _, text, _ := currentRequestEdit(w.bob.store.db, ask.ID); text == "NOT_ALLOWED_EITHER" {
		t.Fatal("a refused edit is still the request's text for its next attempt")
	}
	stopBob()
	time.Sleep(200 * time.Millisecond)
	if stub.runs() != 0 {
		t.Fatalf("runs = %d", stub.runs())
	}
}
