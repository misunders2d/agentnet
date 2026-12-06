package client

import (
	"path/filepath"
	"slices"
	"testing"
	"time"

	"github.com/misunders2d/agentnet/internal/envelope"
	"github.com/misunders2d/agentnet/internal/protocol"
	"github.com/misunders2d/agentnet/internal/sqlitedb"
)

func TestGroupRequestRetractionRetiresLocalJob(t *testing.T) {
	w, _, packet, stops := groupTurnsFixture(t)
	conv := packet.State.Conv
	p := p6Member(t, w.alice, w.alice, conv)
	eventually(t, "peer knows participation", func() bool { return stateAt(t, w.bob, p.PID).Claimable() })
	stops[w.alice]()
	ctx := tctx(t)
	sent, err := w.alice.AskAgent(ctx, p.PID, envelope.KindTask, "waiting on this device")
	if err != nil {
		t.Fatal(err)
	}
	var localID string
	if err = w.alice.store.db.QueryRow(`SELECT id FROM inbox WHERE conv=? AND lid=? AND local=1`, conv, sent.LID).Scan(&localID); err != nil {
		t.Fatal(err)
	}
	if got := jobState(t, w.alice, localID); got != stateAgentWaiting {
		t.Fatalf("before deletion: %q", got)
	}
	main, err := w.alice.ChatMainTopicForMessages(conv, groupTurns(t, w.alice, conv))
	if err != nil || main == nil || len(main.PendingIDs) != 1 {
		t.Fatalf("missing pending request: %+v %v", main, err)
	}
	ref, err := w.alice.RefOf(conv, sent.ID, "out")
	if err != nil {
		t.Fatal(err)
	}
	if _, err = w.alice.Retract(ctx, ref, ""); err != nil {
		t.Fatal(err)
	}
	for _, a := range []*Agent{w.alice, w.bob} {
		eventually(t, "retraction clears the pending list", func() bool {
			m, ok := findLID(t, a, conv, sent.LID)
			if !ok || !m.Deleted {
				return false
			}
			main, err := a.ChatMainTopicForMessages(conv, groupTurns(t, a, conv))
			return err == nil && main != nil && !main.Pending && len(main.PendingIDs) == 0
		})
	}
	if got := jobState(t, w.alice, localID); got != stateNotRun {
		t.Fatalf("after deletion: %q", got)
	}
	if err := w.alice.Close(); err != nil {
		t.Fatal(err)
	}
	reopened, err := Open(w.alice.home)
	if err != nil {
		t.Fatal(err)
	}
	defer reopened.Close()
	if j, found, _, _, err := reopened.store.claimAgentPage("test", reopened.Address, reopened.Self().Fingerprint(), 0, agentPage); err != nil || found {
		t.Fatalf("restart claimed deleted work: %s %t %v", j.ID, found, err)
	}
	if got := jobState(t, reopened, localID); got != stateNotRun {
		t.Fatalf("after restart: %q", got)
	}
}

func TestReceivedRequestRetractionRetiresUnstartedWork(t *testing.T) {
	w, conv, _, stopBob := agentWorld(t)
	stopBob()
	sender := w.alice.Self()
	recipient, err := w.bob.Self().Recipient()
	if err != nil {
		t.Fatal(err)
	}
	retract := func(in envelope.Inner) envelope.Envelope {
		t.Helper()
		ret := envelope.Inner{V: envelope.Version3, ID: protocol.NewID(), From: in.From, To: in.To, TS: in.TS, Kind: envelope.KindMessage,
			Sub: envelope.SubRetraction, Body: "{}", Ref: &envelope.Ref{ID: in.ID, Fingerprint: sender.Fingerprint()}}
		if in.Conv != "" {
			ret.Conv, ret.LID, ret.Ref.ID = in.Conv, protocol.NewID(), in.LID
		}
		env, err := envelope.Seal(ret, w.alice.id.Sign, recipient)
		if err != nil {
			t.Fatal(err)
		}
		if err := w.bob.verifyAndStore(tctx(t), env); err != nil {
			t.Fatal(err)
		}
		return env
	}
	for _, state := range []string{statePending, stateHeld, stateAwaiting, stateAccepted, stateConvHeld, stateAgentWaiting, stateRunning, stateCancelReq} {
		t.Run(state, func(t *testing.T) {
			in := envelope.Inner{V: envelope.Version, ID: protocol.NewID(), From: w.alice.Address, To: w.bob.Address, TS: time.Now().Unix(), Kind: envelope.KindTask, Body: "retained request"}
			if state == stateConvHeld || state == stateAgentWaiting {
				in.V, in.Conv, in.LID, in.Topic = envelope.Version2, conv, protocol.NewID(), protocol.NewID()
				if _, err := w.bob.store.addConvInbox(in, sender.Fingerprint(), state, false, nil); err != nil {
					t.Fatal(err)
				}
			} else if err := w.bob.store.addInbox(in, sender.Fingerprint()); err != nil {
				t.Fatal(err)
			}
			attempts := 0
			want := stateNotRun
			if state == stateRunning || state == stateCancelReq {
				attempts, want = 1, state
			}
			if _, err := w.bob.store.db.Exec(`UPDATE inbox SET state=?,attempts=?,status_due=0 WHERE id=?`, state, attempts, in.ID); err != nil {
				t.Fatal(err)
			}
			assertState := func() {
				t.Helper()
				due := 0
				if want == stateNotRun {
					due = 1
				}
				var got, body string
				var gotDue, gotAttempts int
				err := w.bob.store.db.QueryRow(`SELECT state,body,status_due,attempts FROM inbox WHERE id=?`, in.ID).Scan(&got, &body, &gotDue, &gotAttempts)
				if err != nil || got != want || body != in.Body || gotDue != due || gotAttempts != attempts {
					t.Fatalf("received state=%q body=%q due=%d attempts=%d, want state=%q due=%d attempts=%d: %v", got, body, gotDue, gotAttempts, want, due, attempts, err)
				}
			}
			env := retract(in)
			assertState()
			if err := w.bob.verifyAndStore(tctx(t), env); err != nil {
				t.Fatal(err)
			}
			retract(in) // a second authorized control ID still changes nothing
			assertState()
			if in.Conv != "" {
				topics, err := w.bob.ChatTopics(conv)
				if err != nil || !slices.ContainsFunc(topics, func(topic ThreadSummary) bool {
					return topic.ID == in.Topic && !topic.Pending && len(topic.PendingIDs) == 0
				}) {
					t.Fatalf("deleted request in pending projection: %+v %v", topics, err)
				}
			}
		})
	}
}

func TestStoredRequestRetractionRepairsOnUpgrade(t *testing.T) {
	path := filepath.Join(t.TempDir(), "agent.db")
	// The store as it was just before the retraction step, whatever is appended later.
	step := slices.Index(schema, requestRetractionSchema)
	if step < 0 {
		t.Fatal("retraction schema step not found")
	}
	old, err := sqlitedb.Open(path, schema[:step])
	if err != nil {
		t.Fatal(err)
	}
	_, err = old.Exec(`INSERT INTO inbox(id,lid,sender,ts,kind,body,received_at,conv,verified_by,state,local)
		VALUES('job','lid','owner/laptop',1,'task','original',1,'chat','author-key','part_waiting',1),
		      ('other','lid','other/laptop',1,'task','other',1,'other-chat','other-key','part_waiting',0);
		INSERT INTO outbox(id,recipient,body,envelope,state,created_at,conv,sub,ref_id,ref_fp)
		VALUES('delete','owner/phone','{}','{}','delivered',1,'chat','retraction','lid','author-key');`)
	if err != nil {
		old.Close()
		t.Fatal(err)
	}
	if err := old.Close(); err != nil {
		t.Fatal(err)
	}
	s, err := openStore(path)
	if err != nil {
		t.Fatal(err)
	}
	defer s.db.Close()
	for id, want := range map[string]string{"job": stateNotRun, "other": stateAgentWaiting} {
		if got, err := s.jobState(id); err != nil || got != want {
			t.Fatalf("upgraded %s: %q want %q: %v", id, got, want, err)
		}
	}
}
