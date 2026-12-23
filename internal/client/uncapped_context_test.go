package client

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/misunders2d/agentnet/internal/envelope"
	"github.com/misunders2d/agentnet/internal/protocol"
)

// seedBulkConvRows clones a real stored inbox or outbox row of conv (and its
// room_context admission for pid) into count distinct authorized rows inside
// one transaction,
// avoiding hundreds of full network sends.
func seedBulkConvRows(t *testing.T, a *Agent, conv, pid, table, seedID, authorFP string, count int, prefix string) {
	t.Helper()
	db := a.store.db
	rows, err := db.Query(`SELECT name FROM pragma_table_info(?)`, table)
	if err != nil {
		t.Fatal(err)
	}
	var cols []string
	for rows.Next() {
		var name string
		if err := rows.Scan(&name); err != nil {
			rows.Close()
			t.Fatal(err)
		}
		cols = append(cols, name)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		t.Fatal(err)
	}
	var seedMS int64
	if table == "inbox" {
		if err := db.QueryRow(`SELECT coalesce(received_ms, received_at*1000) FROM inbox WHERE id=? LIMIT 1`, seedID).Scan(&seedMS); err != nil {
			t.Fatalf("seed %s ms: %v", table, err)
		}
	} else {
		if err := db.QueryRow(`SELECT coalesce(created_ms, created_at*1000) FROM outbox WHERE id=? LIMIT 1`, seedID).Scan(&seedMS); err != nil {
			t.Fatalf("seed %s ms: %v", table, err)
		}
	}
	tx, err := db.DB.Begin()
	if err != nil {
		t.Fatal(err)
	}
	defer tx.Rollback()
	for i := range count {
		id := protocol.NewID()
		ms := seedMS + int64(i+1)
		body := fmt.Sprintf("%s_%03d: realistic authorized message body for uncapped context check", prefix, i)
		set := map[string]string{
			"id":   lit(id),
			"lid":  lit(id),
			"body": lit(body),
		}
		if table == "inbox" {
			set["arrival"] = "NULL"
			set["received_ms"] = strconv.FormatInt(ms, 10)
			set["received_at"] = strconv.FormatInt(ms/1000, 10)
		} else {
			set["state"] = lit("delivered")
			set["created_ms"] = strconv.FormatInt(ms, 10)
			set["created_at"] = strconv.FormatInt(ms/1000, 10)
		}
		sel := make([]string, len(cols))
		for j, c := range cols {
			if v, ok := set[c]; ok {
				sel[j] = v
			} else {
				sel[j] = c
			}
		}
		q := `INSERT INTO ` + table + `(` + strings.Join(cols, ",") + `) SELECT ` + strings.Join(sel, ",") + ` FROM ` + table + ` WHERE id=? LIMIT 1`
		if _, err := tx.Exec(q, seedID); err != nil {
			t.Fatalf("clone %s %d: %v", table, i, err)
		}
		if pid != "" {
			if _, err := tx.Exec(`INSERT OR IGNORE INTO room_context(conv,pid,lid,fingerprint) VALUES(?,?,?,?)`, conv, pid, id, authorFP); err != nil {
				t.Fatalf("clone room_context %d: %v", i, err)
			}
		}
	}
	if err := tx.Commit(); err != nil {
		t.Fatal(err)
	}
}

// askUncappedContext waits on the asker's reply index before reading the
// whole verified conversation. Both checks share the existing reply deadline.
func askUncappedContext(t *testing.T, tw warmTurnWorld, body string) {
	t.Helper()
	q, err := tw.asker.AskAgent(tctx(t), tw.pid, envelope.KindQuestion, body)
	if err != nil {
		t.Fatal(err)
	}
	eventually(t, "the reply to "+q.ID+" at "+tw.asker.Address, func() bool {
		// This fixture's agent runs on another device, so its reply arrives in the inbox.
		// A stored candidate only triggers verification of the full view.
		var ready bool
		if err := tw.asker.store.db.QueryRow(`SELECT EXISTS(SELECT 1 FROM inbox
			WHERE reply_to IN (?, ?) AND +conv=? AND kind IN (?, ?))`,
			q.ID, q.LID, tw.conv, envelope.KindAnswer, envelope.KindResult).Scan(&ready); err != nil {
			t.Fatal(err)
		}
		if !ready {
			return false
		}
		lid, _ := groupReplyLID(tw.asker.store.db, tw.conv, q.ID)
		_, n := convMsg(t, tw.asker, tw.conv, func(m ConvMessage) bool {
			return (m.Kind == envelope.KindAnswer || m.Kind == envelope.KindResult) &&
				(m.ReplyTo == q.ID || lid != "" && m.ReplyTo == lid)
		})
		return n == 1
	})
}

// TestUncappedAgentContextOver300Messages verifies full prompts, warm deltas,
// actual harness input-boundary checks and mid-run native follow-ups stay
// uncapped past the old 64 KiB cursor boundary (~294 messages) across DM and
// group scopes without arbitrary cutoffs, silent replay, cold fallback or leaks.
func TestUncappedAgentContextOver300Messages(t *testing.T) {
	for _, kind := range []string{"dm_topic", "group"} {
		t.Run(kind, func(t *testing.T) {
			tw := warmTurnWorlds(t, kind)
			msg0, err := tw.host.SendConv(tctx(t), tw.conv, ConvOutgoing{Body: "AUTH_HIST_000: real editable message"})
			if err != nil {
				t.Fatal(err)
			}
			msg1, err := tw.host.SendConv(tctx(t), tw.conv, ConvOutgoing{Body: "AUTH_HIST_001: real retractable message"})
			if err != nil {
				t.Fatal(err)
			}
			seedIn := tw.say(t, "SEED_PEER_BEFORE_BULK", "")
			var seedInID string
			if err := tw.host.store.db.QueryRow(`SELECT id FROM inbox WHERE conv=? AND lid=? AND replica=0 LIMIT 1`, tw.conv, seedIn.LID).Scan(&seedInID); err != nil {
				t.Fatalf("seed inbox row: %v", err)
			}
			// Bulk-clone 320 real-shape authorized messages (160 outbox + 160 inbox)
			// past the old 64 KiB cursor limit without 320 full network sends.
			seedBulkConvRows(t, tw.host, tw.conv, tw.pid, "outbox", msg1.ID, tw.host.Self().Fingerprint(), 160, "BULK_OUT")
			seedBulkConvRows(t, tw.host, tw.conv, tw.pid, "inbox", seedInID, tw.peer.Self().Fingerprint(), 160, "BULK_IN")
			tw.say(t, "PEER_BEFORE_TURN_1", "")
			if kind == "dm_topic" {
				tw.say(t, "OTHER_TOPIC_SECRET", protocol.NewID())
			}

			scans := watchRoomScans(tw.host)
			scans.want.Store(true)
			askUncappedContext(t, tw, "FIRST_TURN_OVER_300")
			scans.want.Store(false)
			first := tw.st.prompt()
			for _, want := range []string{
				"## Conversation shared with you",
				"AUTH_HIST_000: real editable message",
				"AUTH_HIST_001: real retractable message",
				"BULK_OUT_000:",
				"BULK_OUT_159:",
				"BULK_IN_000:",
				"BULK_IN_159:",
				"PEER_BEFORE_TURN_1",
			} {
				if !strings.Contains(first, want) {
					t.Fatalf("cold turn missing %q (len=%d)", want, len(first))
				}
			}
			for _, never := range []string{"OTHER_TOPIC_SECRET", "left out to stay within"} {
				if strings.Contains(first, never) {
					t.Fatalf("cold turn unexpectedly included %q", never)
				}
			}
			pool := warmPoolOf(t, tw.host)
			eventually(t, "kept warm after >300 messages", func() bool { return pool.idleCount() == 1 })

			tw.say(t, "NEW_WARM_MSG_321", "")
			tw.say(t, "NEW_WARM_MSG_322", "")
			if kind == "dm_topic" {
				tw.say(t, "OTHER_TOPIC_AFTER_WARM", protocol.NewID())
			}
			msg0Ref := ControlRef{Conv: tw.conv, ID: msg0.LID, Fingerprint: tw.host.Self().Fingerprint()}
			if _, err := tw.host.Revise(tctx(t), msg0Ref, "AUTH_HIST_000_EDITED"); err != nil {
				t.Fatal(err)
			}
			if _, err := tw.host.Retract(tctx(t), ControlRef{Conv: tw.conv, ID: msg1.LID, Fingerprint: tw.host.Self().Fingerprint()}, ""); err != nil {
				t.Fatal(err)
			}

			// Exercise the actual harness input boundary on the warm turn over >300
			// messages: edit msg0 at the first boundary check so checkPromptInput
			// must reject the stale prompt, rebuild cleanly, and hand only the new
			// delta to the same warm worker.
			var boundaryChecks atomic.Int32
			var editOnce sync.Once
			tw.host.promptHook = func(stage string, j job) {
				if stage != "check" || !strings.Contains(j.Body, "SECOND_WARM_TURN_OVER_300") {
					return
				}
				boundaryChecks.Add(1)
				editOnce.Do(func() {
					// Match Live.EditMessage. Commit the signed change before
					// checking the prompt, leaving peer delivery to the daemon.
					ctx := WithQueuedSend(tctx(t), "")
					if _, err := tw.host.Revise(ctx, msg0Ref, "AUTH_HIST_000_BOUNDARY_EDITED"); err != nil {
						t.Errorf("boundary revise: %v", err)
					}
				})
			}
			defer func() { tw.host.promptHook = nil }()

			spawns := pool.spawns.Load()
			scans.take()
			scans.want.Store(true)
			askUncappedContext(t, tw, "SECOND_WARM_TURN_OVER_300")
			scans.want.Store(false)
			second := tw.st.prompt()
			if boundaryChecks.Load() < 2 {
				t.Fatalf("expected input boundary rebuild over >300 messages, got %d check(s)", boundaryChecks.Load())
			}
			if got := scans.take(); len(got) != 0 {
				t.Fatalf("warm turn over >300 messages read whole room:\n%s", strings.Join(got, "\n"))
			}
			if pool.spawns.Load() != spawns {
				t.Fatal("warm turn fell back to a new cold worker")
			}
			for _, want := range []string{
				"SECOND_WARM_TURN_OVER_300",
				"## New in the conversation since your last turn",
				"NEW_WARM_MSG_321",
				"NEW_WARM_MSG_322",
				"AUTH_HIST_000_BOUNDARY_EDITED (edited)",
			} {
				if !strings.Contains(second, want) {
					t.Fatalf("warm turn missing %q:\n%s", want, second)
				}
			}
			for _, never := range []string{
				"## Conversation shared with you",
				"AUTH_HIST_000: real editable message",
				"AUTH_HIST_000_EDITED",
				"AUTH_HIST_001: real retractable message",
				"BULK_OUT_000:",
				"BULK_OUT_159:",
				"BULK_IN_000:",
				"BULK_IN_159:",
				"PEER_BEFORE_TURN_1",
				"OTHER_TOPIC_SECRET",
				"OTHER_TOPIC_AFTER_WARM",
			} {
				if strings.Contains(second, never) {
					t.Fatalf("warm turn repeated or leaked %q", never)
				}
			}
		})
	}

	t.Run("native_followup", func(t *testing.T) {
		a, parent, ref := nativeFollowupFixture(t)
		if _, err := a.store.db.Exec(`UPDATE inbox SET attempts=1 WHERE id=?`, parent.ID); err != nil {
			t.Fatal(err)
		}
		seed, err := a.SendConv(tctx(t), parent.Conv, ConvOutgoing{Body: "STEER_SEED: real authorized seed"})
		if err != nil {
			t.Fatal(err)
		}
		const total = 320
		seedBulkConvRows(t, a, parent.Conv, parent.PID, "outbox", seed.ID, a.Self().Fingerprint(), total, "STEER_HIST")
		parent.run = a.newRun(parent, false)
		defer parent.run.remove()
		prompt, err := a.agentPrompt(parent, &Responder{Dir: t.TempDir()}, "", promptLead{}, tctx(t))
		if err != nil {
			t.Fatalf("agentPrompt over %d messages failed: %v", total, err)
		}
		if len(parent.run.context) < total {
			t.Fatalf("cursor tracked %d entries, want at least %d", len(parent.run.context), total)
		}
		for _, want := range []string{"STEER_HIST_000:", "STEER_HIST_160:", "STEER_HIST_319:"} {
			if !strings.Contains(prompt, want) {
				t.Fatalf("full prompt missing %q", want)
			}
		}

		handover := cursorHandover(t, a, parent, ref)
		fresh, err := a.SendConv(tctx(t), parent.Conv, ConvOutgoing{Body: "LIVE_STEER_FRESH_321"})
		if err != nil {
			t.Fatal(err)
		}
		if _, err := a.SendConv(tctx(t), parent.Conv, ConvOutgoing{Topic: "new", Body: "LIVE_STEER_OTHER_TOPIC"}); err != nil {
			t.Fatal(err)
		}

		scans := traceRoomScans(a)
		scans.armed.Store(true)
		first := handover(true)
		if !strings.Contains(first, "LIVE_STEER_FRESH_321") {
			t.Fatalf("first steer missing fresh evidence:\n%s", first)
		}
		for _, never := range []string{"STEER_HIST_000:", "STEER_HIST_160:", "STEER_HIST_319:", "LIVE_STEER_OTHER_TOPIC"} {
			if strings.Contains(first, never) {
				t.Fatalf("first steer duplicated or leaked %q", never)
			}
		}

		second := handover(true)
		for _, never := range []string{"LIVE_STEER_FRESH_321", "STEER_HIST_000:", "STEER_HIST_319:", "LIVE_STEER_OTHER_TOPIC"} {
			if strings.Contains(second, never) {
				t.Fatalf("second steer duplicated or leaked %q", never)
			}
		}
		if !parent.run.context.textSent(ConvMessage{LID: fresh.LID, Key: a.Self().Fingerprint(), Body: "LIVE_STEER_FRESH_321"}) {
			t.Fatal("accepted handover did not record fresh message in cursor")
		}

		unacked, err := a.SendConv(tctx(t), parent.Conv, ConvOutgoing{Body: "LIVE_STEER_UNACKED_322"})
		if err != nil {
			t.Fatal(err)
		}
		third := handover(false)
		scans.armed.Store(false)
		if got := scans.take(); len(got) != 0 {
			t.Fatalf("native follow-up over >300 messages read the whole room:\n%s", strings.Join(got, "\n"))
		}
		if !strings.Contains(third, "LIVE_STEER_UNACKED_322") {
			t.Fatalf("third steer missing unacked fresh message:\n%s", third)
		}
		if parent.run.context.textSent(ConvMessage{LID: unacked.LID, Key: a.Self().Fingerprint(), Body: "LIVE_STEER_UNACKED_322"}) {
			t.Fatal("unacknowledged native handover advanced cursor")
		}
	})
}

func TestUncappedRequestFollowupOver64And64KiB(t *testing.T) {
	w := newWorld(t, "")
	store := func(sender *Agent, in envelope.Inner) string {
		t.Helper()
		if in.ID == "" {
			in.ID = protocol.NewID()
		}
		in.V, in.From, in.To, in.TS = envelope.Version, sender.Address, w.bob.Address, time.Now().Unix()
		r, _ := w.bob.Self().Recipient()
		e, err := envelope.Seal(in, sender.id.Sign, r)
		if err != nil {
			t.Fatal(err)
		}
		if err = w.bob.verifyAndStore(tctx(t), e); err != nil {
			t.Fatal(err)
		}
		return in.ID
	}
	origBody := "ORIG_START " + strings.Repeat("O", 2048) + " ORIG_END"
	original := store(w.alice, envelope.Inner{Kind: envelope.KindQuestion, Body: origBody})
	if _, err := w.bob.store.db.Exec(`UPDATE inbox SET state=? WHERE id=?`, stateAnswered, original); err != nil {
		t.Fatal(err)
	}
	ref := &envelope.FollowupRef{Ref: envelope.Ref{ID: original, Fingerprint: w.alice.Self().Fingerprint()}}
	const corrections = 70
	for i := range corrections {
		body := fmt.Sprintf("CORR_%02d_START %s CORR_%02d_END", i, strings.Repeat("c", 1100), i)
		store(w.alice, envelope.Inner{Kind: envelope.KindQuestion, Body: body, ReplyTo: original, Followup: ref})
	}
	// Wrong-kind row must still be excluded by authorization filter.
	store(w.alice, envelope.Inner{Kind: envelope.KindTask, Body: "WRONG_KIND_CORRECTION", ReplyTo: original, Followup: ref})

	latest := store(w.alice, envelope.Inner{Kind: envelope.KindQuestion, Body: "FINAL_CORRECTION", ReplyTo: original, Followup: ref})
	j := job{ID: latest, From: w.alice.Address, Key: ref.Fingerprint, Kind: envelope.KindQuestion, Body: "FINAL_CORRECTION", ReplyTo: original}
	prompt, err := w.bob.requestFollowupPrompt(j)
	if err != nil {
		t.Fatalf("requestFollowupPrompt over %d corrections / >64 KiB failed: %v", corrections, err)
	}
	if len(prompt) <= 64<<10 {
		t.Fatalf("expected prompt > 64 KiB, got %d bytes", len(prompt))
	}
	for _, want := range []string{"ORIG_START", "ORIG_END", "CORR_00_START", "CORR_00_END", "CORR_69_START", "CORR_69_END"} {
		if !strings.Contains(prompt, want) {
			t.Fatalf("follow-up prompt missing %q", want)
		}
	}
	if strings.Contains(prompt, "WRONG_KIND_CORRECTION") {
		t.Fatal("follow-up prompt leaked wrong-kind correction")
	}
}

func TestUncappedContinuationOver64KiB(t *testing.T) {
	w := newWorld(t, "")
	reqID := protocol.NewID()
	if _, err := w.bob.store.db.Exec(`INSERT INTO inbox(id,sender,verified_by,ts,kind,body,state,attempts,received_at,received_ms,local,replica) VALUES(?,?,?,unixepoch(),?,?,?,?,unixepoch(),unixepoch()*1000,0,0)`,
		reqID, w.alice.Address, w.alice.Self().Fingerprint(), envelope.KindQuestion, "original", stateRunning, 8); err != nil {
		t.Fatal(err)
	}
	for attempt := 1; attempt <= 7; attempt++ {
		q := fmt.Sprintf("CLARIFY_%d %s", attempt, strings.Repeat("q", 6000))
		ans := fmt.Sprintf("ANSWER_%d %s", attempt, strings.Repeat("a", 6000))
		if _, err := w.bob.store.db.Exec(`INSERT INTO request_continuations(id,request,attempt,clarification,answer) VALUES(?,?,?,?,?)`,
			protocol.NewID(), reqID, attempt, q, ans); err != nil {
			t.Fatal(err)
		}
	}
	prompt, err := w.bob.continuationPrompt(reqID)
	if err != nil {
		t.Fatalf("continuationPrompt >64 KiB failed: %v", err)
	}
	if len(prompt) <= 64<<10 {
		t.Fatalf("expected continuation prompt > 64 KiB, got %d bytes", len(prompt))
	}
	for _, want := range []string{"CLARIFY_1", "ANSWER_1", "CLARIFY_7", "ANSWER_7"} {
		if !strings.Contains(prompt, want) {
			t.Fatalf("continuation prompt missing %q", want)
		}
	}
}

func TestUncappedReplyReceiverContextOver64KiB(t *testing.T) {
	w := newWorld(t, "")
	bindingID := protocol.NewID()
	if _, err := w.bob.store.db.Exec(`INSERT INTO reply_receivers(id,conv,request_ref,receiver,created_at) VALUES(?,?,?,?,unixepoch())`,
		bindingID, "", protocol.NewID(), `{"kind":"managed_agent"}`); err != nil {
		t.Fatal(err)
	}
	for i := range 5 {
		inID := protocol.NewID()
		body := fmt.Sprintf("RECV_IN_%d_START %s RECV_IN_%d_END", i, strings.Repeat("r", 16000), i)
		if _, err := w.bob.store.db.Exec(`INSERT INTO inbox(id,sender,verified_by,ts,kind,body,state,received_at,received_ms,local,replica) VALUES(?,?,?,unixepoch(),?,?,?,unixepoch(),unixepoch()*1000+?,0,0)`,
			inID, w.alice.Address, w.alice.Self().Fingerprint(), envelope.KindAnswer, body, statePending, i); err != nil {
			t.Fatal(err)
		}
		if _, err := w.bob.store.db.Exec(`INSERT INTO reply_receiver_inputs(binding,inbox_id,state) VALUES(?,?,'pending')`,
			bindingID, inID); err != nil {
			t.Fatal(err)
		}
	}
	ctxFile := filepath.Join(t.TempDir(), "large-context.txt")
	ctxBody := "CTX_FILE_HEAD\n" + strings.Repeat("x", 70<<10) + "\nCTX_FILE_TAIL"
	if err := os.WriteFile(ctxFile, []byte(ctxBody), 0600); err != nil {
		t.Fatal(err)
	}
	j := job{
		ID:       protocol.NewID(),
		Kind:     envelope.KindQuestion,
		AgentID:  "agent-uncapped",
		Receiver: &ReplyReceiverBinding{ID: bindingID, Receiver: ReplyReceiver{Instructions: "LOCAL_INSTRUCTIONS"}},
	}
	prompt, err := w.bob.receiverPrompt(tctx(t), j, &Responder{Context: []string{ctxFile}}, "")
	if err != nil {
		t.Fatalf("receiverPrompt >64 KiB failed: %v", err)
	}
	for _, want := range []string{"CTX_FILE_HEAD", "CTX_FILE_TAIL", "RECV_IN_0_START", "RECV_IN_0_END", "RECV_IN_4_START", "RECV_IN_4_END"} {
		if !strings.Contains(prompt, want) {
			t.Fatalf("receiver prompt missing %q", want)
		}
	}
}

func TestUncappedDeviceReplyChainQuoteAndCycleSafety(t *testing.T) {
	t.Run("long_chain_and_quote_and_same_peer_cycle", func(t *testing.T) {
		w := newWorld(t, "")
		storeIn := func(from *Agent, in envelope.Inner) string {
			t.Helper()
			e := sealTo(t, from, w.bob, in)
			if err := w.bob.verifyAndStore(tctx(t), e); err != nil {
				t.Fatal(err)
			}
			return e.ID
		}
		storeOut := func(to *Agent, in envelope.Inner) string {
			t.Helper()
			e := sealTo(t, w.bob, to, in)
			opened, err := envelope.Open(e, to.id, to.Address, w.bob.Self())
			if err != nil {
				t.Fatal(err)
			}
			if err := w.bob.store.addOutbox(e, opened, "", nil, boundOutgoing{fingerprint: to.Self().Fingerprint()}); err != nil {
				t.Fatal(err)
			}
			return e.ID
		}

		// 10-turn chain (> old 4-turn limit).
		var prev string
		for i := range 10 {
			if i%2 == 0 {
				prev = storeIn(w.alice, envelope.Inner{Kind: envelope.KindQuestion, ReplyTo: prev, Body: fmt.Sprintf("CHAIN_TURN_%02d", i)})
			} else {
				prev = storeOut(w.alice, envelope.Inner{Kind: envelope.KindAnswer, Status: envelope.StatusDone, ReplyTo: prev, Body: fmt.Sprintf("CHAIN_TURN_%02d", i)})
			}
		}
		// >1 KiB quoted message with multibyte UTF-8 near byte 1024.
		quoteBody := "QUOTE_START " + strings.Repeat("б", 600) + " " + strings.Repeat("z", 2048) + " QUOTE_END"
		quotedID := storeIn(w.alice, envelope.Inner{Kind: envelope.KindMessage, Body: quoteBody})
		latest := storeIn(w.alice, envelope.Inner{Kind: envelope.KindQuestion, ReplyTo: prev, Quote: quotedID, Body: "LATEST_DIRECT_QUESTION"})
		j := job{
			ID:      latest,
			From:    w.alice.Address,
			Key:     w.alice.Self().Fingerprint(),
			Kind:    envelope.KindQuestion,
			Body:    "LATEST_DIRECT_QUESTION",
			ReplyTo: prev,
			Quote:   quotedID,
		}
		prompt, err := w.bob.promptWith(tctx(t), j, &Responder{Dir: t.TempDir()}, "", promptLead{})
		if err != nil {
			t.Fatalf("promptWith failed: %v", err)
		}
		for i := range 10 {
			want := fmt.Sprintf("CHAIN_TURN_%02d", i)
			if !strings.Contains(prompt, want) {
				t.Fatalf("device prompt missing %q", want)
			}
		}
		if strings.Index(prompt, "CHAIN_TURN_00") >= strings.Index(prompt, "CHAIN_TURN_09") {
			t.Fatal("device reply chain is not oldest-first")
		}
		if !strings.Contains(prompt, "QUOTE_START") || !strings.Contains(prompt, "QUOTE_END") || !strings.Contains(prompt, quoteBody) {
			t.Fatal("device quote was truncated or missing")
		}

		// store.threadEntries cycle safety (2-node cycle and self-cycle).
		cycA, cycB, cycSelf := protocol.NewID(), protocol.NewID(), protocol.NewID()
		if _, err := w.bob.store.db.Exec(`INSERT INTO inbox(id,sender,verified_by,ts,kind,body,reply_to,state,received_at,received_ms,local,replica) VALUES(?,?,?,unixepoch(),?,?,?,?,unixepoch(),unixepoch()*1000,0,0),(?,?,?,unixepoch(),?,?,?,?,unixepoch(),unixepoch()*1000,0,0),(?,?,?,unixepoch(),?,?,?,?,unixepoch(),unixepoch()*1000,0,0)`,
			cycA, w.alice.Address, w.alice.Self().Fingerprint(), envelope.KindMessage, "CYCLE_A", cycB, statePending,
			cycB, w.alice.Address, w.alice.Self().Fingerprint(), envelope.KindMessage, "CYCLE_B", cycA, statePending,
			cycSelf, w.alice.Address, w.alice.Self().Fingerprint(), envelope.KindMessage, "CYCLE_SELF", cycSelf, statePending); err != nil {
			t.Fatal(err)
		}
		got, err := w.bob.store.threadEntries(w.alice.Address, cycA, 0, "Alice")
		if err != nil || len(got) != 2 {
			t.Fatalf("2-node cycle: got %d entries, err=%v", len(got), err)
		}
		gotSelf, err := w.bob.store.threadEntries(w.alice.Address, cycSelf, 0, "Alice")
		if err != nil || len(gotSelf) != 1 {
			t.Fatalf("self-cycle: got %d entries, err=%v", len(gotSelf), err)
		}

		// Same-peer boundary: reply_to pointing to another peer stops cleanly.
		otherID, childID := protocol.NewID(), protocol.NewID()
		if _, err := w.bob.store.db.Exec(`INSERT INTO inbox(id,sender,verified_by,ts,kind,body,reply_to,state,received_at,received_ms,local,replica) VALUES(?,?,?,unixepoch(),?,?,?,?,unixepoch(),unixepoch()*1000,0,0),(?,?,?,unixepoch(),?,?,?,?,unixepoch(),unixepoch()*1000,0,0)`,
			otherID, "admin/carol", "", envelope.KindMessage, "OTHER_PEER_SECRET", "", statePending,
			childID, w.alice.Address, w.alice.Self().Fingerprint(), envelope.KindMessage, "ALICE_CHILD", otherID, statePending); err != nil {
			t.Fatal(err)
		}
		iso, err := w.bob.store.threadEntries(w.alice.Address, childID, 0, "Alice")
		if err != nil || len(iso) != 1 || strings.Contains(strings.Join(chainText(iso), "\n"), "OTHER_PEER_SECRET") {
			t.Fatalf("same-peer traversal leaked foreign peer: %+v %v", iso, err)
		}
	})

	t.Run("cross_device_long_chain_cycle_and_isolation", func(t *testing.T) {
		w, phone, _, _ := historyCatchupFixture(t, 0)
		a := w.bob
		var prev string
		for i := range 8 {
			sender := w.alice
			if i%2 == 1 {
				sender = phone
			}
			e := sealTo(t, sender, a, envelope.Inner{Kind: envelope.KindQuestion, ReplyTo: prev, Body: fmt.Sprintf("DEV_CHAIN_%02d", i)})
			if err := a.verifyAndStore(tctx(t), e); err != nil {
				t.Fatal(err)
			}
			prev = e.ID
		}
		lines, err := a.deviceThreadContext(job{From: phone.Address, Key: phone.Self().Fingerprint(), ReplyTo: prev}, 0, phone.Address)
		if err != nil || len(lines) != 8 {
			t.Fatalf("cross-device chain len=%d err=%v", len(lines), err)
		}
		if !strings.Contains(lines[0], "DEV_CHAIN_00") || !strings.Contains(lines[7], "DEV_CHAIN_07") {
			t.Fatalf("cross-device chain order wrong: %v", lines)
		}

		// Introduce a cycle between the first and last nodes in inbox.
		var firstID string
		if err := a.store.db.QueryRow(`SELECT id FROM inbox WHERE body='DEV_CHAIN_00'`).Scan(&firstID); err != nil {
			t.Fatal(err)
		}
		if _, err := a.store.db.Exec(`UPDATE inbox SET reply_to=? WHERE id=?`, prev, firstID); err != nil {
			t.Fatal(err)
		}
		cycled, err := a.deviceThreadContext(job{From: phone.Address, Key: phone.Self().Fingerprint(), ReplyTo: prev}, 0, phone.Address)
		if err != nil || len(cycled) != 8 {
			t.Fatalf("cross-device cycle len=%d err=%v", len(cycled), err)
		}

		// Foreign peer linked via reply_to is never traversed.
		foreignID := protocol.NewID()
		if _, err := a.store.db.Exec(`INSERT INTO inbox(id,sender,verified_by,ts,kind,body,reply_to,state,received_at,received_ms,local,replica) VALUES(?,?,?,unixepoch(),?,?,?,?,unixepoch(),unixepoch()*1000,0,0)`,
			foreignID, a.Address, a.Self().Fingerprint(), envelope.KindMessage, "FOREIGN_PERSON_SECRET", "", statePending); err != nil {
			t.Fatal(err)
		}
		linked := sealTo(t, phone, a, envelope.Inner{Kind: envelope.KindQuestion, ReplyTo: foreignID, Body: "PHONE_LINKED_TO_FOREIGN"})
		if err := a.verifyAndStore(tctx(t), linked); err != nil {
			t.Fatal(err)
		}
		iso, err := a.deviceThreadContext(job{From: phone.Address, Key: phone.Self().Fingerprint(), ReplyTo: linked.ID}, 0, phone.Address)
		if err != nil || len(iso) != 1 || strings.Contains(strings.Join(iso, "\n"), "FOREIGN_PERSON_SECRET") {
			t.Fatalf("deviceThreadContext leaked foreign person: %v %v", iso, err)
		}
	})
}

func TestReadContextFileUncappedAndRejectsNonRegular(t *testing.T) {
	dir := t.TempDir()
	large := filepath.Join(dir, "context.md")
	want := "LARGE_CTX_HEAD\n" + strings.Repeat("line of authorized context\n", 3000) + "LARGE_CTX_TAIL\n"
	if len(want) <= 64<<10 {
		t.Fatalf("fixture too small: %d", len(want))
	}
	if err := os.WriteFile(large, []byte(want), 0600); err != nil {
		t.Fatal(err)
	}
	got, err := readContextFile(large)
	if err != nil {
		t.Fatalf("readContextFile(large): %v", err)
	}
	if got != want {
		t.Fatalf("readContextFile truncated or altered content: got %d bytes, want %d", len(got), len(want))
	}

	// Symlink to a regular file works without truncation.
	link := filepath.Join(dir, "context-link.md")
	if err := os.Symlink(large, link); err == nil {
		gotLink, err := readContextFile(link)
		if err != nil || gotLink != want {
			t.Fatalf("symlink regular file failed: len=%d err=%v", len(gotLink), err)
		}
	}

	// Directory is rejected by both readContextFile and responder validation.
	if _, err := readContextFile(dir); err == nil || !strings.Contains(err.Error(), "not a regular file") {
		t.Fatalf("directory accepted as context file: %v", err)
	}
	w := newWorld(t, "")
	if err := w.bob.SetResponder(&Responder{Harness: "claude", Dir: dir, Context: []string{dir}}); err == nil || !strings.Contains(err.Error(), "not a regular file") {
		t.Fatalf("SetResponder accepted directory context file: %v", err)
	}
	if err := w.bob.SetResponder(&Responder{Harness: "claude", Dir: dir, Context: []string{large}}); err != nil {
		t.Fatalf("SetResponder rejected valid large context file: %v", err)
	}
}

// TestDirectContextDisplayAndScopeIsolation verifies expanding direct history
// and quotes never exposes deleted, edited-away, locally erased or out-of-scope
// originals across deviceQuoteIn, legacy threadEntries fallback and same-person
// deviceThreadEntries, while preserving intended same-person history.
func TestDirectContextDisplayAndScopeIsolation(t *testing.T) {
	t.Run("device_quote_edits_deletes_erasure_and_out_of_scope", func(t *testing.T) {
		w := newWorld(t, "")
		a := w.bob
		storeIn := func(from *Agent, in envelope.Inner) string {
			t.Helper()
			e := sealTo(t, from, a, in)
			if err := a.verifyAndStore(tctx(t), e); err != nil {
				t.Fatal(err)
			}
			return e.ID
		}
		storeOut := func(to *Agent, in envelope.Inner) string {
			t.Helper()
			e := sealTo(t, a, to, in)
			opened, err := envelope.Open(e, to.id, to.Address, a.Self())
			if err != nil {
				t.Fatal(err)
			}
			if err := a.store.addOutbox(e, opened, "", nil, boundOutgoing{fingerprint: to.Self().Fingerprint()}); err != nil {
				t.Fatal(err)
			}
			return e.ID
		}
		quoteFor := func(quoteID string) string {
			t.Helper()
			q, err := a.deviceQuoteIn(a.store.db, job{ID: protocol.NewID(), From: w.alice.Address, Key: w.alice.Self().Fingerprint(), Kind: envelope.KindQuestion, Quote: quoteID})
			if err != nil {
				t.Fatalf("deviceQuoteIn(%s): %v", quoteID, err)
			}
			return q
		}

		// 1) Edited inbox message: never leaks edited-away body, and input boundary catches late edits.
		editedIn := storeIn(w.alice, envelope.Inner{Kind: envelope.KindMessage, Body: "INBOX_SECRET_BEFORE_EDIT"})
		reqID := storeIn(w.alice, envelope.Inner{Kind: envelope.KindQuestion, Body: "ask about edited quote", Quote: editedIn})
		if _, err := a.store.db.Exec(`UPDATE inbox SET state=?, attempts=1 WHERE id=?`, stateRunning, reqID); err != nil {
			t.Fatal(err)
		}
		j := job{ID: reqID, From: w.alice.Address, Key: w.alice.Self().Fingerprint(), Kind: envelope.KindQuestion, Body: "ask about edited quote", Quote: editedIn, nativeAttempt: 1}
		j.run = a.newRun(j, false)
		t.Cleanup(func() { _ = j.run.remove() })
		prompt, err := a.promptWith(tctx(t), j, &Responder{Dir: t.TempDir()}, "", promptLead{})
		if err != nil || !strings.Contains(prompt, "INBOX_SECRET_BEFORE_EDIT") {
			t.Fatalf("initial prompt (%v):\n%s", err, prompt)
		}
		rev1, _ := json.Marshal(envelope.Revision{Rev: 1, Text: "INBOX_PUBLIC_AFTER_EDIT"})
		revID := storeIn(w.alice, envelope.Inner{V: envelope.Version3, Kind: envelope.KindMessage, Sub: envelope.SubRevision, Body: string(rev1), Ref: &envelope.Ref{ID: editedIn, Fingerprint: w.alice.Self().Fingerprint()}})
		if g, err := a.checkPromptInput(j, j.run.check); err != nil || g.why != "the quoted message changed" {
			t.Fatalf("checkPromptInput missed quoted edit: %+v, %v", g, err)
		}
		if got := quoteFor(editedIn); !strings.Contains(got, "INBOX_PUBLIC_AFTER_EDIT") || strings.Contains(got, "INBOX_SECRET_BEFORE_EDIT") {
			t.Fatalf("edited inbox quote leaked original or missed edit: %q", got)
		}
		// Control envelope itself is never quotable.
		if got := quoteFor(revID); got != "" {
			t.Fatalf("control envelope leaked as quote: %q", got)
		}

		// 2) Retracted inbox question (raw inbox.body is retained for questions, never blanked).
		retractedQ := storeIn(w.alice, envelope.Inner{Kind: envelope.KindQuestion, Body: "RETRACTED_QUESTION_SECRET"})
		retBody, _ := json.Marshal(envelope.Retraction{Reason: "retracted"})
		storeIn(w.alice, envelope.Inner{V: envelope.Version3, Kind: envelope.KindMessage, Sub: envelope.SubRetraction, Body: string(retBody), Ref: &envelope.Ref{ID: retractedQ, Fingerprint: w.alice.Self().Fingerprint()}})
		if got := quoteFor(retractedQ); !strings.Contains(got, "(deleted by its author)") || strings.Contains(got, "RETRACTED_QUESTION_SECRET") {
			t.Fatalf("retracted question leaked raw body: %q", got)
		}

		// 3) Edited & retracted outbox messages sent by this device.
		editedOut := storeOut(w.alice, envelope.Inner{Kind: envelope.KindAnswer, Status: envelope.StatusDone, Body: "OUTBOX_SECRET_BEFORE_EDIT"})
		if _, err := a.Revise(tctx(t), ControlRef{ID: editedOut, Fingerprint: a.Self().Fingerprint()}, "OUTBOX_PUBLIC_AFTER_EDIT"); err != nil {
			t.Fatal(err)
		}
		if got := quoteFor(editedOut); !strings.Contains(got, "OUTBOX_PUBLIC_AFTER_EDIT") || strings.Contains(got, "OUTBOX_SECRET_BEFORE_EDIT") {
			t.Fatalf("edited outbox quote leaked original: %q", got)
		}
		retractedOut := storeOut(w.alice, envelope.Inner{Kind: envelope.KindAnswer, Status: envelope.StatusDone, Body: "OUTBOX_RETRACTED_SECRET"})
		if _, err := a.Retract(tctx(t), ControlRef{ID: retractedOut, Fingerprint: a.Self().Fingerprint()}, "retracted"); err != nil {
			t.Fatal(err)
		}
		if got := quoteFor(retractedOut); !strings.Contains(got, "(deleted by its author)") || strings.Contains(got, "OUTBOX_RETRACTED_SECRET") {
			t.Fatalf("retracted outbox quote leaked body: %q", got)
		}

		// 4) Locally erased (conv_erased) inbox & outbox rows never leak raw text.
		erasedIn := storeIn(w.alice, envelope.Inner{Kind: envelope.KindMessage, Body: "ERASED_INBOX_SECRET"})
		if _, err := a.store.db.Exec(`INSERT INTO conv_erased(conv,key,lid,deletion) VALUES('',?,?,?)`, w.alice.Self().Fingerprint(), erasedIn, protocol.NewID()); err != nil {
			t.Fatal(err)
		}
		if got := quoteFor(erasedIn); !strings.Contains(got, "(deleted here)") || strings.Contains(got, "ERASED_INBOX_SECRET") {
			t.Fatalf("erased inbox quote leaked body: %q", got)
		}
		erasedOut := storeOut(w.alice, envelope.Inner{Kind: envelope.KindMessage, Body: "ERASED_OUTBOX_SECRET"})
		if _, err := a.store.db.Exec(`INSERT INTO conv_erased(conv,key,lid,deletion) VALUES('',?,?,?)`, a.Self().Fingerprint(), erasedOut, protocol.NewID()); err != nil {
			t.Fatal(err)
		}
		if got := quoteFor(erasedOut); !strings.Contains(got, "(deleted here)") || strings.Contains(got, "ERASED_OUTBOX_SECRET") {
			t.Fatalf("erased outbox quote leaked body: %q", got)
		}

		// 5) Out-of-scope originals: same address in another conv, different key, revoked key.
		otherConvID := protocol.NewID()
		if _, err := a.store.db.Exec(`INSERT INTO inbox(id,lid,conv,sender,verified_by,ts,kind,body,state,received_at,received_ms,local,replica) VALUES(?,?,?,?,?,unixepoch(),'message','OTHER_CONV_SECRET','',unixepoch(),unixepoch()*1000,0,0)`,
			otherConvID, otherConvID, "conv-other-123", w.alice.Address, w.alice.Self().Fingerprint()); err != nil {
			t.Fatal(err)
		}
		if got := quoteFor(otherConvID); got != "" {
			t.Fatalf("other-conversation message leaked as direct quote: %q", got)
		}
		diffKeyID := protocol.NewID()
		if _, err := a.store.db.Exec(`INSERT INTO inbox(id,sender,verified_by,ts,kind,body,state,received_at,received_ms,local,replica) VALUES(?,?,?,unixepoch(),'message','DIFFERENT_KEY_SECRET','',unixepoch(),unixepoch()*1000,0,0)`,
			diffKeyID, w.alice.Address, "aaaaaaaa-aaaaaaaa-aaaaaaaa-aaaaaaaa"); err != nil {
			t.Fatal(err)
		}
		if got := quoteFor(diffKeyID); got != "" {
			t.Fatalf("different-key message leaked as direct quote: %q", got)
		}
		// Revoking the sender key blocks direct quote access completely.
		if _, err := a.store.db.Exec(`INSERT INTO config(k,v) VALUES(?,?)`, revokedDevicePrefix+w.alice.Address+"/"+w.alice.Self().Fingerprint(), w.alice.Address); err != nil {
			t.Fatal(err)
		}
		if got := quoteFor(editedIn); got != "" {
			t.Fatalf("revoked key still resolved direct quote: %q", got)
		}
	})

	t.Run("legacy_fallback_thread_entries_isolation_and_display", func(t *testing.T) {
		w := newWorld(t, "")
		a := w.bob
		fp := w.alice.Self().Fingerprint()
		storeIn := func(in envelope.Inner) string {
			t.Helper()
			e := sealTo(t, w.alice, a, in)
			if err := a.verifyAndStore(tctx(t), e); err != nil {
				t.Fatal(err)
			}
			return e.ID
		}
		storeOut := func(in envelope.Inner) string {
			t.Helper()
			e := sealTo(t, a, w.alice, in)
			opened, err := envelope.Open(e, w.alice.id, w.alice.Address, a.Self())
			if err != nil {
				t.Fatal(err)
			}
			if err := a.store.addOutbox(e, opened, "", nil, boundOutgoing{fingerprint: fp}); err != nil {
				t.Fatal(err)
			}
			return e.ID
		}

		// Other-conv message with same peer address must never enter legacy direct thread.
		otherConvID := protocol.NewID()
		if _, err := a.store.db.Exec(`INSERT INTO inbox(id,lid,conv,sender,verified_by,ts,kind,body,state,received_at,received_ms,local,replica) VALUES(?,?,?,?,?,unixepoch(),'message','OTHER_CONV_CHAIN_SECRET','',unixepoch(),unixepoch()*1000,0,0)`,
			otherConvID, otherConvID, "conv-other-456", w.alice.Address, fp); err != nil {
			t.Fatal(err)
		}
		childOfOtherConv := storeIn(envelope.Inner{Kind: envelope.KindQuestion, ReplyTo: otherConvID, Body: "DIRECT_CHILD_OF_OTHER_CONV"})
		lines, err := a.deviceThreadContext(job{From: w.alice.Address, Key: fp, ReplyTo: childOfOtherConv}, 0, "Alice")
		if err != nil || len(lines) != 1 || strings.Contains(strings.Join(lines, "\n"), "OTHER_CONV_CHAIN_SECRET") {
			t.Fatalf("legacy fallback leaked other-conv message: %v %v", lines, err)
		}

		// Different key at same address must never enter legacy direct thread.
		diffKeyID := protocol.NewID()
		if _, err := a.store.db.Exec(`INSERT INTO inbox(id,sender,verified_by,ts,kind,body,state,received_at,received_ms,local,replica) VALUES(?,?,?,unixepoch(),'message','DIFF_KEY_CHAIN_SECRET','',unixepoch(),unixepoch()*1000,0,0)`,
			diffKeyID, w.alice.Address, "bbbbbbbb-bbbbbbbb-bbbbbbbb-bbbbbbbb"); err != nil {
			t.Fatal(err)
		}
		childOfDiffKey := storeIn(envelope.Inner{Kind: envelope.KindQuestion, ReplyTo: diffKeyID, Body: "DIRECT_CHILD_OF_DIFF_KEY"})
		lines, err = a.deviceThreadContext(job{From: w.alice.Address, Key: fp, ReplyTo: childOfDiffKey}, 0, "Alice")
		if err != nil || len(lines) != 1 || strings.Contains(strings.Join(lines, "\n"), "DIFF_KEY_CHAIN_SECRET") {
			t.Fatalf("legacy fallback leaked different-key message: %v %v", lines, err)
		}

		// Erased inbox/outbox and edited/retracted outbox messages stay redacted/updated.
		erasedIn := storeIn(envelope.Inner{Kind: envelope.KindMessage, Body: "CHAIN_ERASED_IN_SECRET"})
		editedOut := storeOut(envelope.Inner{Kind: envelope.KindAnswer, Status: envelope.StatusDone, ReplyTo: erasedIn, Body: "CHAIN_OUT_BEFORE_EDIT"})
		retractedOut := storeOut(envelope.Inner{Kind: envelope.KindAnswer, Status: envelope.StatusDone, ReplyTo: editedOut, Body: "CHAIN_OUT_RETRACTED_SECRET"})
		if _, err := a.store.db.Exec(`INSERT INTO conv_erased(conv,key,lid,deletion) VALUES('',?,?,?)`, fp, erasedIn, protocol.NewID()); err != nil {
			t.Fatal(err)
		}
		if _, err := a.Revise(tctx(t), ControlRef{ID: editedOut, Fingerprint: a.Self().Fingerprint()}, "CHAIN_OUT_AFTER_EDIT"); err != nil {
			t.Fatal(err)
		}
		if _, err := a.Retract(tctx(t), ControlRef{ID: retractedOut, Fingerprint: a.Self().Fingerprint()}, "removed"); err != nil {
			t.Fatal(err)
		}

		lines, err = a.deviceThreadContext(job{From: w.alice.Address, Key: fp, ReplyTo: retractedOut}, 0, "Alice")
		if err != nil || len(lines) != 3 {
			t.Fatalf("legacy chain display len=%d err=%v lines=%v", len(lines), err, lines)
		}
		joined := strings.Join(lines, "\n")
		for _, want := range []string{"(deleted here)", "CHAIN_OUT_AFTER_EDIT", "(deleted by its author)"} {
			if !strings.Contains(joined, want) {
				t.Fatalf("legacy chain missing %q:\n%s", want, joined)
			}
		}
		for _, never := range []string{"CHAIN_ERASED_IN_SECRET", "CHAIN_OUT_BEFORE_EDIT", "CHAIN_OUT_RETRACTED_SECRET"} {
			if strings.Contains(joined, never) {
				t.Fatalf("legacy chain leaked %q:\n%s", never, joined)
			}
		}

		// Revoked key yields no legacy fallback history.
		if _, err := a.store.db.Exec(`INSERT INTO config(k,v) VALUES(?,?)`, revokedDevicePrefix+w.alice.Address+"/"+fp, w.alice.Address); err != nil {
			t.Fatal(err)
		}
		revokedLines, err := a.deviceThreadContext(job{From: w.alice.Address, Key: fp, ReplyTo: retractedOut}, 0, "Alice")
		if err != nil || len(revokedLines) != 0 {
			t.Fatalf("revoked key returned legacy fallback history: %v %v", revokedLines, err)
		}
	})

	t.Run("same_person_cross_device_display_and_no_out_of_scope_fallback", func(t *testing.T) {
		w, phone, _, _ := historyCatchupFixture(t, 0)
		a := w.bob
		store := func(env envelope.Envelope) {
			t.Helper()
			if err := a.verifyAndStore(tctx(t), env); err != nil {
				t.Fatal(err)
			}
		}
		storeOut := func(to *Agent, in envelope.Inner) string {
			t.Helper()
			e := sealTo(t, a, to, in)
			opened, err := envelope.Open(e, to.id, to.Address, a.Self())
			if err != nil {
				t.Fatal(err)
			}
			if err := a.store.addOutbox(e, opened, "", nil, boundOutgoing{fingerprint: to.Self().Fingerprint()}); err != nil {
				t.Fatal(err)
			}
			return e.ID
		}

		// Same-person cross-device quote from phone to laptop's note stays allowed
		// and reflects laptop's edits and retractions without leaking raw text.
		laptopNote := sealTo(t, w.alice, a, envelope.Inner{Kind: envelope.KindMessage, Body: "LAPTOP_QUOTE_BEFORE_EDIT"})
		store(laptopNote)
		phoneAsk := sealTo(t, phone, a, envelope.Inner{Kind: envelope.KindQuestion, Body: "ask from phone", Quote: laptopNote.ID})
		store(phoneAsk)
		phoneJob := job{ID: phoneAsk.ID, From: phone.Address, Key: phone.Self().Fingerprint(), Kind: envelope.KindQuestion, Quote: laptopNote.ID}
		if got, err := a.deviceQuoteIn(a.store.db, phoneJob); err != nil || !strings.Contains(got, "LAPTOP_QUOTE_BEFORE_EDIT") {
			t.Fatalf("same-person cross-device quote failed: %q %v", got, err)
		}
		rev, _ := json.Marshal(envelope.Revision{Rev: 1, Text: "LAPTOP_QUOTE_AFTER_EDIT"})
		store(sealTo(t, w.alice, a, envelope.Inner{V: envelope.Version3, Kind: envelope.KindMessage, Sub: envelope.SubRevision, Body: string(rev), Ref: &envelope.Ref{ID: laptopNote.ID, Fingerprint: w.alice.Self().Fingerprint()}}))
		if got, err := a.deviceQuoteIn(a.store.db, phoneJob); err != nil || !strings.Contains(got, "LAPTOP_QUOTE_AFTER_EDIT") || strings.Contains(got, "LAPTOP_QUOTE_BEFORE_EDIT") {
			t.Fatalf("same-person cross-device quote leaked edited-away text: %q %v", got, err)
		}

		// Edited outbox reply and edited history replica (verified_by IS NULL,
		// claimed_fp set) in same-person deviceThreadEntries.
		replicaMsg := sealTo(t, w.alice, a, envelope.Inner{Kind: envelope.KindMessage, Body: "REPLICA_BEFORE_EDIT"})
		store(replicaMsg)
		revRep, _ := json.Marshal(envelope.Revision{Rev: 1, Text: "REPLICA_AFTER_EDIT"})
		revRepEnv := sealTo(t, w.alice, a, envelope.Inner{V: envelope.Version3, Kind: envelope.KindMessage, Sub: envelope.SubRevision, Body: string(revRep), Ref: &envelope.Ref{ID: replicaMsg.ID, Fingerprint: w.alice.Self().Fingerprint()}})
		store(revRepEnv)
		if _, err := a.store.db.Exec(`UPDATE inbox SET replica=1, verified_by=NULL, claimed_fp=? WHERE id IN (?,?)`, w.alice.Self().Fingerprint(), replicaMsg.ID, revRepEnv.ID); err != nil {
			t.Fatal(err)
		}
		outReply := storeOut(w.alice, envelope.Inner{Kind: envelope.KindAnswer, Status: envelope.StatusDone, ReplyTo: replicaMsg.ID, Body: "SAME_PERSON_OUT_BEFORE_EDIT"})
		if _, err := a.Revise(tctx(t), ControlRef{ID: outReply, Fingerprint: a.Self().Fingerprint()}, "SAME_PERSON_OUT_AFTER_EDIT"); err != nil {
			t.Fatal(err)
		}

		lines, err := a.deviceThreadContext(job{From: phone.Address, Key: phone.Self().Fingerprint(), ReplyTo: outReply}, 0, phone.Address)
		if err != nil || len(lines) != 2 {
			t.Fatalf("same-person chain len=%d err=%v lines=%v", len(lines), err, lines)
		}
		joined := strings.Join(lines, "\n")
		for _, want := range []string{"REPLICA_AFTER_EDIT", "SAME_PERSON_OUT_AFTER_EDIT"} {
			if !strings.Contains(joined, want) {
				t.Fatalf("same-person chain missing %q:\n%s", want, joined)
			}
		}
		for _, never := range []string{"REPLICA_BEFORE_EDIT", "SAME_PERSON_OUT_BEFORE_EDIT"} {
			if strings.Contains(joined, never) {
				t.Fatalf("same-person chain leaked %q:\n%s", never, joined)
			}
		}

		// Cross-device quote of an edited outbox reply (with empty j.Key to also
		// exercise deviceRequestKeyIn lookup through the shared selector).
		phoneAskOut := sealTo(t, phone, a, envelope.Inner{Kind: envelope.KindQuestion, Body: "ask about outbox reply", Quote: outReply})
		store(phoneAskOut)
		if got, err := a.deviceQuoteIn(a.store.db, job{ID: phoneAskOut.ID, From: phone.Address, Kind: envelope.KindQuestion, Quote: outReply}); err != nil || !strings.Contains(got, "SAME_PERSON_OUT_AFTER_EDIT") || strings.Contains(got, "SAME_PERSON_OUT_BEFORE_EDIT") {
			t.Fatalf("same-person cross-device outbox quote failed: %q %v", got, err)
		}

		// Out-of-scope original (same address in another conv OR unrelated key at
		// phone's address) must NOT trigger a fallback leak in deviceThreadEntries
		// or deviceQuoteIn.
		otherConvID := protocol.NewID()
		if _, err := a.store.db.Exec(`INSERT INTO inbox(id,lid,conv,sender,verified_by,ts,kind,body,state,received_at,received_ms,local,replica) VALUES(?,?,?,?,?,unixepoch(),'message','PERSON_OTHER_CONV_SECRET','',unixepoch(),unixepoch()*1000,0,0)`,
			otherConvID, otherConvID, "conv-other-789", phone.Address, phone.Self().Fingerprint()); err != nil {
			t.Fatal(err)
		}
		rogueKeyID := protocol.NewID()
		if _, err := a.store.db.Exec(`INSERT INTO inbox(id,sender,verified_by,ts,kind,body,state,received_at,received_ms,local,replica) VALUES(?,?,?,unixepoch(),'message','PERSON_ROGUE_KEY_SECRET','',unixepoch(),unixepoch()*1000,0,0)`,
			rogueKeyID, phone.Address, "cccccccc-cccccccc-cccccccc-cccccccc"); err != nil {
			t.Fatal(err)
		}
		for _, badID := range []string{otherConvID, rogueKeyID} {
			if got, err := a.deviceThreadContext(job{From: phone.Address, Key: phone.Self().Fingerprint(), ReplyTo: badID}, 0, phone.Address); err != nil || len(got) != 0 {
				t.Fatalf("same-person deviceThreadContext leaked out-of-scope %s: %v %v", badID, got, err)
			}
			if got, err := a.deviceQuoteIn(a.store.db, job{From: phone.Address, Key: phone.Self().Fingerprint(), Quote: badID}); err != nil || got != "" {
				t.Fatalf("same-person deviceQuoteIn leaked out-of-scope %s: %q %v", badID, got, err)
			}
		}

		// Cross-device quote freshness: checkPromptInput catches late edits and
		// local erasure of a same-person quoted message.
		freshNote := sealTo(t, w.alice, a, envelope.Inner{Kind: envelope.KindMessage, Body: "CROSS_DEV_FRESH_BEFORE"})
		store(freshNote)
		freshReq := sealTo(t, phone, a, envelope.Inner{Kind: envelope.KindQuestion, Body: "ask about cross-device quote", Quote: freshNote.ID})
		store(freshReq)
		if _, err := a.store.db.Exec(`UPDATE inbox SET state=?, attempts=1 WHERE id=?`, stateRunning, freshReq.ID); err != nil {
			t.Fatal(err)
		}
		freshJob := job{ID: freshReq.ID, From: phone.Address, Key: phone.Self().Fingerprint(), Kind: envelope.KindQuestion, Body: "ask about cross-device quote", Quote: freshNote.ID, nativeAttempt: 1}
		freshJob.run = a.newRun(freshJob, false)
		t.Cleanup(func() { _ = freshJob.run.remove() })
		prompt, err := a.promptWith(tctx(t), freshJob, &Responder{Dir: t.TempDir()}, "", promptLead{})
		if err != nil || !strings.Contains(prompt, "CROSS_DEV_FRESH_BEFORE") {
			t.Fatalf("cross-device quote prompt failed (%v):\n%s", err, prompt)
		}
		revFresh, _ := json.Marshal(envelope.Revision{Rev: 1, Text: "CROSS_DEV_FRESH_AFTER"})
		store(sealTo(t, w.alice, a, envelope.Inner{V: envelope.Version3, Kind: envelope.KindMessage, Sub: envelope.SubRevision, Body: string(revFresh), Ref: &envelope.Ref{ID: freshNote.ID, Fingerprint: w.alice.Self().Fingerprint()}}))
		if g, err := a.checkPromptInput(freshJob, freshJob.run.check); err != nil || g.why != "the quoted message changed" {
			t.Fatalf("checkPromptInput missed cross-device quote edit: %+v, %v", g, err)
		}
		// After updating baseline to the edited quote, local erasure also triggers staleness.
		promptAfterEdit, err := a.promptWith(tctx(t), freshJob, &Responder{Dir: t.TempDir()}, "", promptLead{})
		if err != nil || !strings.Contains(promptAfterEdit, "CROSS_DEV_FRESH_AFTER") || strings.Contains(promptAfterEdit, "CROSS_DEV_FRESH_BEFORE") {
			t.Fatalf("cross-device edited quote prompt (%v):\n%s", err, promptAfterEdit)
		}
		if _, err := a.store.db.Exec(`INSERT INTO conv_erased(conv,key,lid,deletion) VALUES('',?,?,?)`, w.alice.Self().Fingerprint(), freshNote.ID, protocol.NewID()); err != nil {
			t.Fatal(err)
		}
		if g, err := a.checkPromptInput(freshJob, freshJob.run.check); err != nil || g.why != "the quoted message changed" {
			t.Fatalf("checkPromptInput missed cross-device quote local erasure: %+v, %v", g, err)
		}
		if got, err := a.deviceQuoteIn(a.store.db, freshJob); err != nil || !strings.Contains(got, "(deleted here)") || strings.Contains(got, "CROSS_DEV_FRESH_AFTER") {
			t.Fatalf("cross-device locally erased quote leaked body: %q %v", got, err)
		}
	})

	t.Run("unverifiable_historical_row_stops_chain_and_keeps_fail_closed_errors", func(t *testing.T) {
		w, phone, _, _ := historyCatchupFixture(t, 0)
		a := w.bob
		store := func(env envelope.Envelope) {
			t.Helper()
			if err := a.verifyAndStore(tctx(t), env); err != nil {
				t.Fatal(err)
			}
		}
		storeOut := func(to *Agent, in envelope.Inner) string {
			t.Helper()
			e := sealTo(t, a, to, in)
			opened, err := envelope.Open(e, to.id, to.Address, a.Self())
			if err != nil {
				t.Fatal(err)
			}
			if err := a.store.addOutbox(e, opened, "", nil, boundOutgoing{fingerprint: to.Self().Fingerprint()}); err != nil {
				t.Fatal(err)
			}
			return e.ID
		}

		// Valid ancestor sitting behind an unverifiable historical row: the walk
		// must stop before the bad row and never jump past it to this ancestor.
		behindBad := sealTo(t, w.alice, a, envelope.Inner{Kind: envelope.KindQuestion, Body: "BEHIND_UNVERIFIABLE_SECRET"})
		store(behindBad)

		// Old direct original with missing key (verified_by=NULL, claimed_fp=NULL)
		// chained to behindBad, sitting 6 verified turns back (beyond old 4-turn cap).
		missingKeyID := protocol.NewID()
		if _, err := a.store.db.Exec(`INSERT INTO inbox(id,sender,verified_by,claimed_fp,ts,kind,body,reply_to,state,received_at,received_ms,local,replica) VALUES(?,?,NULL,NULL,unixepoch(),?,?,?,?,unixepoch(),unixepoch()*1000,0,0)`,
			missingKeyID, w.alice.Address, envelope.KindQuestion, "OLD_MISSING_KEY_SECRET", behindBad.ID, stateAnswered); err != nil {
			t.Fatal(err)
		}
		// Build 6 newer verified turns across Alice's laptop, phone and host replies.
		prev := missingKeyID
		for i := range 6 {
			switch i % 3 {
			case 0:
				e := sealTo(t, w.alice, a, envelope.Inner{Kind: envelope.KindQuestion, ReplyTo: prev, Body: fmt.Sprintf("VERIFIED_TURN_%02d", i)})
				store(e)
				prev = e.ID
			case 1:
				prev = storeOut(w.alice, envelope.Inner{Kind: envelope.KindAnswer, Status: envelope.StatusDone, ReplyTo: prev, Body: fmt.Sprintf("VERIFIED_TURN_%02d", i)})
			case 2:
				e := sealTo(t, phone, a, envelope.Inner{Kind: envelope.KindQuestion, ReplyTo: prev, Body: fmt.Sprintf("VERIFIED_TURN_%02d", i)})
				store(e)
				prev = e.ID
			}
		}

		// Valid current request replying to turn 5 and quoting missingKeyID must
		// succeed with only the 6 newer verified turns, never exposing the bad row
		// or jumping past it to behindBad.
		cur := sealTo(t, phone, a, envelope.Inner{Kind: envelope.KindQuestion, ReplyTo: prev, Quote: missingKeyID, Body: "CURRENT_VALID_REQUEST"})
		store(cur)
		if _, err := a.store.db.Exec(`UPDATE inbox SET state=?, attempts=1 WHERE id=?`, stateRunning, cur.ID); err != nil {
			t.Fatal(err)
		}
		curJob := job{ID: cur.ID, From: phone.Address, Key: phone.Self().Fingerprint(), Kind: envelope.KindQuestion, Body: "CURRENT_VALID_REQUEST", ReplyTo: prev, Quote: missingKeyID, nativeAttempt: 1}
		curJob.run = a.newRun(curJob, false)
		t.Cleanup(func() { _ = curJob.run.remove() })
		lines, err := a.deviceThreadContext(curJob, 0, phone.Address)
		if err != nil {
			t.Fatalf("deviceThreadContext aborted on old missing-key row: %v", err)
		}
		if len(lines) != 6 {
			t.Fatalf("expected 6 verified newer turns, got %d: %v", len(lines), lines)
		}
		joined := strings.Join(lines, "\n")
		for i := range 6 {
			want := fmt.Sprintf("VERIFIED_TURN_%02d", i)
			if !strings.Contains(joined, want) {
				t.Fatalf("chain missing %q:\n%s", want, joined)
			}
		}
		if strings.Index(joined, "VERIFIED_TURN_00") >= strings.Index(joined, "VERIFIED_TURN_05") {
			t.Fatalf("chain order not oldest-first:\n%s", joined)
		}
		for _, never := range []string{"OLD_MISSING_KEY_SECRET", "BEHIND_UNVERIFIABLE_SECRET"} {
			if strings.Contains(joined, never) {
				t.Fatalf("chain leaked %q:\n%s", never, joined)
			}
		}
		if gotQuote, err := a.deviceQuoteIn(a.store.db, curJob); err != nil || gotQuote != "" {
			t.Fatalf("quote of missing-key row: %q err=%v", gotQuote, err)
		}
		prompt, err := a.promptWith(tctx(t), curJob, &Responder{Dir: t.TempDir()}, "", promptLead{})
		if err != nil {
			t.Fatalf("promptWith aborted on old missing-key row: %v", err)
		}
		for _, want := range []string{"CURRENT_VALID_REQUEST", "VERIFIED_TURN_00", "VERIFIED_TURN_05", "earlier request, no execution authority"} {
			if !strings.Contains(prompt, want) {
				t.Fatalf("prompt missing %q", want)
			}
		}
		for _, never := range []string{"OLD_MISSING_KEY_SECRET", "BEHIND_UNVERIFIABLE_SECRET"} {
			if strings.Contains(prompt, never) {
				t.Fatalf("prompt leaked %q", never)
			}
		}
		if g, err := a.checkPromptInput(curJob, curJob.run.check); err != nil || g.why != "" || g.gone {
			t.Fatalf("checkPromptInput failed on valid request above missing-key row: %+v, %v", g, err)
		}

		// Old direct original with unusable/malformed key also stops cleanly
		// without exposing itself or jumping past to behindBad.
		badKeyID := protocol.NewID()
		if _, err := a.store.db.Exec(`INSERT INTO inbox(id,sender,verified_by,claimed_fp,ts,kind,body,reply_to,state,received_at,received_ms,local,replica) VALUES(?,?,?,NULL,unixepoch(),?,?,?,?,unixepoch(),unixepoch()*1000,0,0)`,
			badKeyID, w.alice.Address, "not-a-valid-fingerprint", envelope.KindQuestion, "OLD_BAD_KEY_SECRET", behindBad.ID, stateAnswered); err != nil {
			t.Fatal(err)
		}
		afterBadKey := sealTo(t, phone, a, envelope.Inner{Kind: envelope.KindQuestion, ReplyTo: badKeyID, Body: "NEWER_AFTER_BAD_KEY"})
		store(afterBadKey)
		badKeyLines, err := a.deviceThreadContext(job{From: phone.Address, Key: phone.Self().Fingerprint(), ReplyTo: afterBadKey.ID}, 0, phone.Address)
		if err != nil || len(badKeyLines) != 1 || !strings.Contains(badKeyLines[0], "NEWER_AFTER_BAD_KEY") {
			t.Fatalf("bad-key chain: lines=%v err=%v", badKeyLines, err)
		}
		for _, never := range []string{"OLD_BAD_KEY_SECRET", "BEHIND_UNVERIFIABLE_SECRET"} {
			if strings.Contains(badKeyLines[0], never) {
				t.Fatalf("bad-key chain leaked %q", never)
			}
		}
		if gotQuote, err := a.deviceQuoteIn(a.store.db, job{From: phone.Address, Key: phone.Self().Fingerprint(), Quote: badKeyID}); err != nil || gotQuote != "" {
			t.Fatalf("quote of bad-key row: %q err=%v", gotQuote, err)
		}

		// Half-blocked duplicate ID (valid outbox row + blocked inbox row with the
		// same ID) stops before that ID rather than exposing a conflicted row.
		halfBlockedID := storeOut(w.alice, envelope.Inner{Kind: envelope.KindAnswer, Status: envelope.StatusDone, ReplyTo: behindBad.ID, Body: "HALF_BLOCKED_OUTBOX_SECRET"})
		if _, err := a.store.db.Exec(`INSERT INTO inbox(id,sender,verified_by,claimed_fp,ts,kind,body,reply_to,state,received_at,received_ms,local,replica) VALUES(?,?,NULL,NULL,unixepoch(),?,?,?,?,unixepoch(),unixepoch()*1000,0,0)`,
			halfBlockedID, w.alice.Address, envelope.KindQuestion, "HALF_BLOCKED_INBOX_SECRET", behindBad.ID, stateAnswered); err != nil {
			t.Fatal(err)
		}
		afterHalf := sealTo(t, phone, a, envelope.Inner{Kind: envelope.KindQuestion, ReplyTo: halfBlockedID, Body: "NEWER_AFTER_HALF_BLOCKED"})
		store(afterHalf)
		halfLines, err := a.deviceThreadContext(job{From: phone.Address, Key: phone.Self().Fingerprint(), ReplyTo: afterHalf.ID}, 0, phone.Address)
		if err != nil || len(halfLines) != 1 || !strings.Contains(halfLines[0], "NEWER_AFTER_HALF_BLOCKED") {
			t.Fatalf("half-blocked chain: lines=%v err=%v", halfLines, err)
		}
		if gotQuote, err := a.deviceQuoteIn(a.store.db, job{From: phone.Address, Key: phone.Self().Fingerprint(), Quote: halfBlockedID}); err != nil || gotQuote != "" {
			t.Fatalf("half-blocked quote: %q err=%v", gotQuote, err)
		}

		// Ambiguous original (different valid inbox and outbox rows sharing an ID
		// for the same person) remains fail-closed for both chain and quote.
		ambigID := storeOut(w.alice, envelope.Inner{Kind: envelope.KindAnswer, Status: envelope.StatusDone, Body: "AMBIG_OUTBOX_BODY"})
		if _, err := a.store.db.Exec(`INSERT INTO inbox(id,sender,verified_by,ts,kind,body,state,received_at,received_ms,local,replica) VALUES(?,?,?,unixepoch(),?,?,?,unixepoch(),unixepoch()*1000,0,0)`,
			ambigID, w.alice.Address, w.alice.Self().Fingerprint(), envelope.KindQuestion, "AMBIG_INBOX_BODY", stateAnswered); err != nil {
			t.Fatal(err)
		}
		if _, err := a.deviceThreadContext(job{From: phone.Address, Key: phone.Self().Fingerprint(), ReplyTo: ambigID}, 0, phone.Address); err == nil || !strings.Contains(err.Error(), "ambiguous original") {
			t.Fatalf("ambiguous original did not fail closed in chain: %v", err)
		}
		if _, err := a.deviceQuoteIn(a.store.db, job{From: phone.Address, Key: phone.Self().Fingerprint(), Quote: ambigID}); err == nil || !strings.Contains(err.Error(), "ambiguous original") {
			t.Fatalf("ambiguous original did not fail closed in quote: %v", err)
		}

		// Real store/decode error (corrupt JSON in target column) remains fail-closed
		// for both chain and quote.
		corruptID := protocol.NewID()
		if _, err := a.store.db.Exec(`INSERT INTO inbox(id,sender,verified_by,ts,kind,body,target,state,received_at,received_ms,local,replica) VALUES(?,?,?,unixepoch(),?,?,?,?,unixepoch(),unixepoch()*1000,0,0)`,
			corruptID, w.alice.Address, w.alice.Self().Fingerprint(), envelope.KindQuestion, "CORRUPT_TARGET_BODY", "{not-json", stateAnswered); err != nil {
			t.Fatal(err)
		}
		if _, err := a.deviceThreadContext(job{From: phone.Address, Key: phone.Self().Fingerprint(), ReplyTo: corruptID}, 0, phone.Address); err == nil {
			t.Fatal("real store error did not fail closed in chain")
		}
		if _, err := a.deviceQuoteIn(a.store.db, job{From: phone.Address, Key: phone.Self().Fingerprint(), Quote: corruptID}); err == nil {
			t.Fatal("real store error did not fail closed in quote")
		}
	})
}

// lit is s as an SQL text literal.
func lit(s string) string { return "'" + strings.ReplaceAll(s, "'", "''") + "'" }
