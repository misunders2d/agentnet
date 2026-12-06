package client

import (
	"strings"
	"testing"
	"time"

	"github.com/misunders2d/agentnet/internal/envelope"
)

var editWindowScopes = []string{"remote-dm", "own-device-dm", "own-other-device-group"}

// editWindowWorld is a chat with the host's agent and no responder
// configured, so requests wait until the test claims them: another person in
// a DM, the host's own device in a DM, or another device of the host's own
// person in a group (its revision reaches the host as an own-device replica).
func editWindowWorld(t *testing.T, scope string) (host, asker *Agent, conv, pid string) {
	t.Helper()
	if scope == "own-other-device-group" {
		w, _, group, _ := groupTurnsFixture(t)
		host, conv = w.alice, group.State.Conv
		// Self-consent needs the host's enabled agent; the worker is then
		// fenced so requests wait for the test's own claim.
		if _, ok := Harnesses["agentstub"]; !ok {
			installAgentStub(t)
		}
		setResponder(t, host, "agentstub", t.TempDir(), time.Minute)
		phone := linkedVia(t, host, "phone", approveLink(host))
		publishGroupFixtureCaps(t, phone, true)
		eventually(t, "phone current group", func() bool {
			p, e := phone.GroupContext(conv)
			return e == nil && p.State.Hash() == group.State.Hash()
		})
		part, err := host.InviteAgent(tctx(t), conv, host.Address, nil, nil, "own edits")
		if err != nil {
			t.Fatal(err)
		}
		eventually(t, "phone active agent", func() bool {
			p, e := phone.Participation(part.PID)
			return e == nil && p.Claimable() && p.Scope != ""
		})
		resume, err := host.PauseForAppUpdate()
		if err != nil {
			t.Fatal(err)
		}
		t.Cleanup(resume)
		return host, phone, conv, part.PID
	}
	w, conv, lids, _ := agentWorld(t)
	pid = participate(t, w, conv, lids[:1], nil)
	asker = w.alice
	if scope == "own-device-dm" {
		asker = w.bob
	}
	return w.bob, asker, conv, pid
}

func editWindowAsk(t *testing.T, host, asker *Agent, conv, pid string) (id, lid string) {
	t.Helper()
	sent, err := asker.AskAgent(tctx(t), pid, envelope.KindQuestion, "ORIGINAL_REQUEST_TEXT")
	if err != nil {
		t.Fatal(err)
	}
	eventually(t, "request waiting at the agent host", func() bool {
		var n int
		host.store.db.QueryRow(`SELECT count(*) FROM inbox WHERE conv=? AND coalesce(lid,id)=? AND kind='question' AND replica=0 AND state=?`, conv, sent.LID, stateAgentWaiting).Scan(&n)
		return n == 1
	})
	if err := host.store.db.QueryRow(`SELECT id FROM inbox WHERE conv=? AND coalesce(lid,id)=? AND kind='question' AND replica=0`, conv, sent.LID).Scan(&id); err != nil {
		t.Fatal(err)
	}
	return id, sent.LID
}

func editWindowRevise(t *testing.T, host, asker *Agent, conv, lid string) {
	t.Helper()
	ref := ControlRef{Conv: conv, ID: lid, Fingerprint: asker.Self().Fingerprint()}
	if _, err := asker.Revise(tctx(t), ref, "EDITED_REQUEST_TEXT"); err != nil {
		t.Fatal(err)
	}
	eventually(t, "signed edit admitted on the agent host", func() bool {
		ctrl, err := host.controlsOf(ref)
		return err == nil && ctrl.Edited
	})
}

// An edit made while a request waits is what its first prompt carries.
func TestEditBeforeRunQueuedReachesPrompt(t *testing.T) {
	for _, scope := range editWindowScopes {
		t.Run(scope, func(t *testing.T) {
			host, asker, conv, pid := editWindowWorld(t, scope)
			id, lid := editWindowAsk(t, host, asker, conv, pid)
			editWindowRevise(t, host, asker, conv, lid)
			j, found, _, _, err := host.store.claimAgentPage("agentstub", host.Address, host.Self().Fingerprint(), 0, agentPage)
			if err != nil || !found || j.ID != id {
				t.Fatalf("claim: %+v %t %v", j, found, err)
			}
			if j.Body != "EDITED_REQUEST_TEXT" {
				t.Fatalf("queued edit dropped: the claim carries %q", j.Body)
			}
		})
	}
}

// An edit made after the claim but before native handoff is what the
// prompt carries, once: it is not steered into the run a second time.
func TestEditBeforeRunSelectedReachesPrompt(t *testing.T) {
	for _, scope := range editWindowScopes {
		t.Run(scope, func(t *testing.T) {
			stub := installAgentStub(t)
			a, asker, conv, pid := editWindowWorld(t, scope)
			id, lid := editWindowAsk(t, a, asker, conv, pid)
			j, found, _, _, err := a.store.claimAgentPage("agentstub", a.Address, a.Self().Fingerprint(), 0, agentPage)
			if err != nil || !found || j.ID != id || j.Body != "ORIGINAL_REQUEST_TEXT" {
				t.Fatalf("claim: %+v %t %v", j, found, err)
			}
			editWindowRevise(t, a, asker, conv, lid)
			var edits int
			if err := a.store.db.QueryRow(`SELECT count(*) FROM inbox WHERE sub=? AND reply_to=?`, requestEditJob, id).Scan(&edits); err != nil || edits != 1 {
				t.Fatalf("selected-window edit queued no edit job: %d %v", edits, err)
			}
			responder := &Responder{Harness: "agentstub", Dir: stub.dir, Timeout: time.Minute}
			j.nativeAttempt = 1
			a.runJob(tctx(t), j, responder, nil)
			prompt := stub.last()
			if !strings.Contains(prompt, "EDITED_REQUEST_TEXT") || strings.Contains(prompt, "ORIGINAL_REQUEST_TEXT\n") {
				t.Fatalf("selected-window edit did not reach the prompt:\n%s", prompt)
			}
			// The carried edit never runs again as its own follow-up.
			if child, found, _, _, err := a.store.claimAgentPage("agentstub", a.Address, a.Self().Fingerprint(), 0, agentPage); err != nil || found {
				t.Fatalf("carried edit claimable again: %+v %t %v", child, found, err)
			}
			if stub.runs() != 1 {
				t.Fatalf("edit ran %d times", stub.runs())
			}
		})
	}
}

// An edit made after handoff takes the steering path: its job is claimed
// for the running attempt with the revised text.
func TestEditBeforeRunRunningSteers(t *testing.T) {
	for _, scope := range editWindowScopes {
		t.Run(scope, func(t *testing.T) {
			installAgentStub(t)
			a, asker, conv, pid := editWindowWorld(t, scope)
			id, lid := editWindowAsk(t, a, asker, conv, pid)
			parent, found, _, _, err := a.store.claimAgentPage("agentstub", a.Address, a.Self().Fingerprint(), 0, agentPage)
			if err != nil || !found || parent.ID != id {
				t.Fatalf("claim: %+v %t %v", parent, found, err)
			}
			parent.nativeAttempt = 1
			editWindowRevise(t, a, asker, conv, lid)
			correction, ok, err := a.claimNativeFollowup(parent)
			if err != nil || !ok || correction.editOf != id || correction.Body != "EDITED_REQUEST_TEXT" {
				t.Fatalf("running edit did not take the steering path: %+v %t %v", correction, ok, err)
			}
		})
	}
}
