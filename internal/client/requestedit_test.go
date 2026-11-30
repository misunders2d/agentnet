package client

import (
	"context"
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/misunders2d/agentnet/internal/envelope"
	"github.com/misunders2d/agentnet/internal/protocol"
)

func TestEditQueuedRequestUsesNewestSignedTextOnce(t *testing.T) {
	w := newWorld(t, "")
	a := w.bob
	if err := a.Approve(w.alice.Address); err != nil {
		t.Fatal(err)
	}
	key := w.alice.Self().Fingerprint()
	original := envelope.Inner{
		V: envelope.Version, ID: protocol.NewID(), From: w.alice.Address,
		To: a.Address, TS: time.Now().Unix(), Kind: envelope.KindQuestion, Body: "Original instructions",
	}
	if err := a.store.addInbox(original, key); err != nil {
		t.Fatal(err)
	}
	edit := func(rev int64, text string) envelope.Inner {
		t.Helper()
		body, err := json.Marshal(envelope.Revision{Rev: rev, Text: text})
		if err != nil {
			t.Fatal(err)
		}
		return envelope.Inner{
			V: envelope.Version3, ID: protocol.NewID(), From: original.From, To: original.To,
			TS: original.TS, Kind: envelope.KindMessage, Sub: envelope.SubRevision, Body: string(body),
			Ref: &envelope.Ref{ID: original.ID, Fingerprint: key},
		}
	}
	latest := edit(2, "Most recent instructions")
	older := edit(1, "Earlier instructions")
	for _, update := range []envelope.Inner{latest, older} {
		if err := a.store.addControlInbox(update, key, false); err != nil {
			t.Fatal(err)
		}
	}
	started, found, err := a.store.claimJob("stub")
	if err != nil || !found || started.ID != original.ID || started.Body != "Most recent instructions" {
		t.Fatalf("first claim did not use the latest edit: %+v %t %v", started, found, err)
	}
	if err := a.store.addControlInbox(latest, key, false); err != nil {
		t.Fatal(err)
	}
	if err := a.store.addControlInbox(edit(1, "Out of order"), key, false); err != nil {
		t.Fatal(err)
	}
	var originalText string
	var corrections int
	if err := a.store.db.QueryRow(`SELECT body,(SELECT count(*) FROM inbox WHERE sub=?) FROM inbox WHERE id=?`,
		requestEditJob, original.ID).Scan(&originalText, &corrections); err != nil || originalText != original.Body || corrections != 0 {
		t.Fatalf("original changed or an already used edit was scheduled twice: %q %d %v", originalText, corrections, err)
	}
}

func TestEditRemoteGroupRequestSteersOrFollowsUp(t *testing.T) {
	for _, mode := range []string{"native", "native-unsupported", "finished", "finished-before-handover", "stopped"} {
		t.Run(mode, func(t *testing.T) {
			stub := installAgentStub(t)
			var faults *faults
			w, _, packet, _ := groupTurnsFixture(t, func(a *Agent) {
				if a.Address == "bob/laptop" && mode == "finished" {
					faults = injectFaults(a)
				}
			})
			a := w.bob
			p := p6Member(t, w.alice, a, packet.State.Conv)
			if err := a.Approve(w.alice.Address); err != nil {
				t.Fatal(err)
			}
			id := protocol.NewID()
			sent, retained, err := w.alice.AskAgentInTopicQueued(tctx(t), id, p.PID, envelope.KindQuestion, "Compare the two colors", "", nil, protocol.NewID(), 0)
			if err != nil || retained != nil || sent.LID != id {
				t.Fatalf("send original ask: %+v %+v %v", sent, retained, err)
			}
			waitState(t, a, id, stateAgentWaiting)
			parent, found, _, _, err := a.store.claimAgentPage("agentstub", a.Address, a.Self().Fingerprint(), 0, agentPage)
			if err != nil || !found || parent.ID != id {
				t.Fatalf("claim original: %+v %t %v", parent, found, err)
			}
			parent.nativeAttempt = 1
			responder := &Responder{Harness: "agentstub", Dir: stub.dir, Timeout: time.Minute}
			wantRuns := 1
			if mode == "finished" {
				stub.mode("echo")
				t.Setenv("AGENT_ANSWER", "Earlier result: blue had the clearer contrast")
				a.runJob(tctx(t), parent, responder, nil)
				waitState(t, a, id, stateAnswered)
				if stub.runs() != 1 {
					t.Fatal("original did not finish through the worker")
				}
				wantRuns = 2
			} else if mode == "stopped" {
				if err := a.endJob(id, stateCancelled, "", 1); err != nil {
					t.Fatal(err)
				}
			}
			ref := ControlRef{Conv: packet.State.Conv, ID: id, Fingerprint: w.alice.Self().Fingerprint()}
			if _, err = w.alice.Revise(tctx(t), ref, "Write the comparison in English"); err != nil {
				t.Fatal(err)
			}
			eventually(t, "signed edit admitted on the agent host", func() bool {
				ctrl, err := a.controlsOf(ref)
				return err == nil && ctrl.Edited
			})
			if mode == "stopped" {
				var count int
				if err := a.store.db.QueryRow(`SELECT count(*) FROM inbox WHERE sub=? AND reply_to=?`, requestEditJob, id).Scan(&count); err != nil || count != 0 {
					t.Fatalf("an edit restarted stopped work: %d %v", count, err)
				}
				return
			}
			if mode == "native" {
				pi, decoder, _ := piBridgeFixture(t)
				ctx, cancel := context.WithCancel(t.Context())
				done := make(chan struct{})
				go func() { defer close(done); a.watchNativeFollowups(ctx, parent, pi, nil) }()
				defer func() { cancel(); <-done }()
				input := make(chan map[string]any, 1)
				go func() {
					var request map[string]any
					_ = decoder.Decode(&request)
					input <- request
				}()
				select {
				case request := <-input:
					body, _ := request["message"].(string)
					if strings.Count(body, "Write the comparison in English") != 1 {
						t.Fatal("wrong native correction", request)
					}
					piEvent(pi, map[string]any{"type": "response", "id": request["id"], "command": "steer", "success": true, "data": map[string]string{"disposition": "queued"}})
					piEvent(pi, map[string]any{"type": "message_start", "message": map[string]string{"role": "user", "content": body}})
				case <-time.After(3 * time.Second):
					t.Fatal("edit did not reach native input")
				}
			} else {
				if mode == "native-unsupported" {
					ready := make(chan struct{})
					close(ready)
					a.watchNativeFollowups(tctx(t), parent, refusedFollowup{ready, steerUnsupported}, nil)
					var state string
					var attempts int
					if err := a.store.db.QueryRow(`SELECT state,attempts FROM inbox WHERE sub=? AND reply_to=?`, requestEditJob, id).Scan(&state, &attempts); err != nil || state != stateAgentWaiting || attempts != 1 {
						t.Fatalf("native refusal did not requeue the claimed edit: %s, %d attempts, %v", state, attempts, err)
					}
					if err := a.endJob(id, stateAnswered, "", 1); err != nil {
						t.Fatal(err)
					}
				}
				if mode == "finished-before-handover" {
					correction, ok, err := a.claimNativeFollowup(parent)
					if err != nil || !ok || correction.editOf != id {
						t.Fatalf("running edit did not reserve the handover: %+v %t %v", correction, ok, err)
					}
					if err := a.endJob(id, stateAnswered, "", 1); err != nil {
						t.Fatal(err)
					}
					if a.nativeFollowupCurrent(parent, correction.job) || !a.queueEditAfterCompletion(correction) || a.queueEditAfterCompletion(correction) {
						t.Fatal("unsent handover should move to the ordinary queue exactly once")
					}
				}
				child, found, _, _, err := a.store.claimAgentPage("agentstub", a.Address, a.Self().Fingerprint(), 0, agentPage)
				if err != nil || !found || child.editOf != id || child.Body != "Write the comparison in English" {
					t.Fatalf("follow-up was not bound to the original run: %+v %t %v", child, found, err)
				}
				if mode == "finished" {
					if faults == nil {
						t.Fatal("missing transport fault fixture")
					}
					t.Setenv("AGENT_ANSWER", "Corrected result in English")
					faults.add("POST", "/v1/messages", 1<<20, false)
				}
				a.runJob(tctx(t), child, responder, nil)
				if stub.runs() != wantRuns {
					var state, detail string
					queryErr := a.store.db.QueryRow(`SELECT state,coalesce(detail,'') FROM inbox WHERE id=?`, child.ID).Scan(&state, &detail)
					t.Fatalf("follow-up ran %d times, state %q, detail %q, lookup %v", stub.runs(), state, detail, queryErr)
				}
				if _, found, _, _, err := a.store.claimAgentPage("agentstub", a.Address, a.Self().Fingerprint(), 0, agentPage); err != nil || found {
					t.Fatalf("edit was claimable after its follow-up: %t %v", found, err)
				}
				if mode == "finished" && !strings.Contains(stub.last(), "Earlier result: blue had the clearer contrast") {
					t.Fatal("follow-up lost the original result")
				}
				if mode == "finished" {
					var result, state string
					err := a.store.db.QueryRow(`SELECT o.id,o.state FROM inbox i JOIN outbox o ON o.id=i.result_id WHERE i.id=?`, child.ID).Scan(&result, &state)
					if err != nil || state != stateQueued {
						t.Fatalf("edit answer did not stay queued during the outage: %s %v", state, err)
					}
					if held, err := a.holdEndedOutputs(result); err != nil || held != 0 {
						t.Fatalf("valid edit answer held at retry: %d %v", held, err)
					}
					faults.mu.Lock()
					faults.rules = nil
					faults.mu.Unlock()
					if err := a.FlushOutbox(tctx(t)); err != nil {
						t.Fatal(err)
					}
					eventually(t, "queued edit answer delivered to the requester", func() bool {
						var got bool
						err := w.alice.store.db.QueryRow(`SELECT EXISTS(SELECT 1 FROM inbox WHERE conv=? AND reply_to=? AND body LIKE ?)`, ref.Conv, ref.ID, "%Corrected result in English%").Scan(&got)
						return err == nil && got
					})
				}
			}
			want := "answered"
			if mode == "native" {
				want = "steered"
			}
			eventually(t, "requester sees the exact edit outcome", func() bool {
				controls, err := w.alice.controlsOf(ref)
				return err == nil && controls.EditExecution == want
			})
		})
	}
}

func editLocalGroupTopicSteersCodex(t *testing.T) {
	installCodexFollowupFixture(t)
	ready := filepath.Join(t.TempDir(), "codex-ready")
	t.Setenv("AGENTNET_CODEX_STEER_READY", ready)
	const fileName = "new-topic-evidence.txt"
	file := filepath.Join(t.TempDir(), fileName)
	if err := os.WriteFile(file, []byte("Evidence shared after the original turn started"), 0600); err != nil {
		t.Fatal(err)
	}
	staging, release := make(chan struct{}, 1), make(chan struct{})
	previous := afterRunFileStaged
	afterRunFileStaged = func(path string) {
		if strings.HasSuffix(path, fileName) {
			select {
			case staging <- struct{}{}:
			default:
			}
			<-release
		}
	}
	t.Cleanup(func() { afterRunFileStaged = previous })
	w, _, group, _ := groupTurnsFixture(t)
	defer close(release)
	a, conv := w.alice, group.State.Conv
	seed, err := a.SendConv(tctx(t), conv, ConvOutgoing{Topic: "new", Body: "Compare the two colors"})
	if err != nil {
		t.Fatal(err)
	}
	topic, err := topicReference(a.store.db, conv, seed.LID, a.Self().Fingerprint())
	if err != nil || topic == "" {
		t.Fatalf("fixture did not create a topic: %v", err)
	}
	agent, err := a.CreateLocalAgent("Codex", Responder{Harness: "codex", Dir: t.TempDir(), Timeout: 15 * time.Second})
	if err != nil {
		t.Fatal(err)
	}
	if err := a.PublishAgentCatalog(tctx(t)); err != nil {
		t.Fatal(err)
	}
	part, err := a.InviteAgentInScope(tctx(t), conv, a.Address, agent.ID, nil, nil, "", &topic)
	if err != nil {
		t.Fatal(err)
	}
	q, err := a.AskAgentInTopic(tctx(t), part.PID, envelope.KindQuestion, "Write the comparison in Russian", topic, nil)
	if err != nil {
		t.Fatal(err)
	}
	eventually(t, "Codex has an active turn for the local request", func() bool {
		_, err := os.Stat(ready)
		return err == nil
	})
	if _, err := a.SendConv(tctx(t), conv, ConvOutgoing{Topic: topic, Body: "New evidence", Files: []OutgoingFile{{Path: file}}}); err != nil {
		t.Fatal(err)
	}
	ref := ControlRef{Conv: conv, ID: q.LID, Fingerprint: a.Self().Fingerprint()}
	if _, err := a.Revise(WithQueuedSend(tctx(t), ""), ref, "Use English instead"); err != nil {
		t.Fatal(err)
	}
	var parentID, editID string
	if err := a.store.db.QueryRow(`SELECT p.id,c.id FROM inbox c JOIN inbox p ON p.id=c.reply_to
		WHERE c.sub=? AND p.conv=? AND p.lid=?`, requestEditJob, conv, q.LID).Scan(&parentID, &editID); err != nil {
		t.Fatal(err)
	}
	deadline := time.NewTimer(3 * time.Second)
	defer deadline.Stop()
	for _, changed := a.Changed(); jobState(t, a, parentID) == stateRunning; _, changed = a.Changed() {
		select {
		case <-staging:
			t.Fatalf("edit %s is %s, but unrelated file staging blocked turn/steer", editID, jobState(t, a, editID))
		case <-changed:
		case <-deadline.C:
			t.Fatal("the active Codex turn did not take the edit")
		}
	}
	assertNativeFollowupResult(t, a, a, job{ID: parentID, Conv: conv}, editID)
}
