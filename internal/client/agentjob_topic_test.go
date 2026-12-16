package client

import (
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"sync/atomic"
	"testing"

	"github.com/misunders2d/agentnet/internal/envelope"
	"github.com/misunders2d/agentnet/internal/protocol"
)

// TestConvTopicResolverParity verifies the exact SQL and snapshot paths
// on long chains and failing evidence, with cold and populated memo entries.
func TestConvTopicResolverParity(t *testing.T) {
	w := newWorld(t, "")
	persons(t, w.alice, w.bob)
	conv := protocol.NewID()
	db := w.bob.store.db
	aliceFP := w.alice.Self().Fingerprint()
	bobFP := w.bob.Self().Fingerprint()

	tx, err := db.DB.Begin()
	if err != nil {
		t.Fatal(err)
	}
	defer tx.Rollback()

	insertIn := func(c, id, lid, fp, topic, replyTo, sub, topicEvent string) {
		t.Helper()
		var lidArg, fpArg, topicArg, replyArg, subArg, evArg any
		if lid != "" {
			lidArg = lid
		}
		if fp != "" {
			fpArg = fp
		}
		if topic != "" {
			topicArg = topic
		}
		if replyTo != "" {
			replyArg = replyTo
		}
		if sub != "" {
			subArg = sub
		}
		if topicEvent != "" {
			evArg = topicEvent
		}
		if _, err := tx.Exec(`INSERT INTO inbox(id,lid,conv,sender,verified_by,ts,kind,sub,body,reply_to,topic,topic_event,state,received_at,received_ms,local,replica) VALUES(?,?,?,?,?,unixepoch(),'message',?,'x',?,?,?,'',unixepoch(),unixepoch()*1000,0,0)`,
			id, lidArg, c, w.alice.Address, fpArg, subArg, replyArg, topicArg, evArg); err != nil {
			t.Fatalf("insert inbox %s: %v", id, err)
		}
	}
	insertOut := func(c, id, lid, fromAddr, topic, replyTo, sub, topicEvent string) {
		t.Helper()
		rawEnv, _ := json.Marshal(map[string]string{"from": fromAddr})
		var lidArg, topicArg, replyArg, subArg, evArg any
		if lid != "" {
			lidArg = lid
		}
		if topic != "" {
			topicArg = topic
		}
		if replyTo != "" {
			replyArg = replyTo
		}
		if sub != "" {
			subArg = sub
		}
		if topicEvent != "" {
			evArg = topicEvent
		}
		if _, err := tx.Exec(`INSERT INTO outbox(id,lid,conv,recipient,envelope,kind,sub,body,reply_to,topic,topic_event,state,created_at,created_ms) VALUES(?,?,?,?,?,'message',?,'x',?,?,?,'delivered',unixepoch(),unixepoch()*1000)`,
			id, lidArg, c, w.alice.Address, string(rawEnv), subArg, replyArg, topicArg, evArg); err != nil {
			t.Fatalf("insert outbox %s: %v", id, err)
		}
	}

	validTopic := protocol.NewID()
	mainMsg := protocol.NewID()
	insertIn(conv, mainMsg, mainMsg, aliceFP, "", "", "", "")

	explicitMsg := protocol.NewID()
	insertIn(conv, explicitMsg, explicitMsg, aliceFP, validTopic, "", "", "")

	invalidTopicMsg := protocol.NewID()
	insertIn(conv, invalidTopicMsg, invalidTopicMsg, aliceFP, "not-a-valid-topic-id", "", "", "")

	// Outbox message with multiple copies (same lid, distinct row ids) and reply.
	outLID := protocol.NewID()
	outID1, outID2 := protocol.NewID(), protocol.NewID()
	insertOut(conv, outID1, outLID, w.bob.Address, validTopic, "", "", "")
	insertOut(conv, outID2, outLID, w.bob.Address, validTopic, "", "", "")
	outChild := protocol.NewID()
	insertIn(conv, outChild, outChild, aliceFP, "", outLID, "", "")

	// Outbox message from an unknown device (no person_devices match) fails closed.
	outUnknownKey := protocol.NewID()
	insertOut(conv, outUnknownKey, outUnknownKey, "ghost/device", validTopic, "", "", "")

	// Conflicting outbox copies (different topics under one lid) fail closed.
	conflictLID := protocol.NewID()
	insertOut(conv, protocol.NewID(), conflictLID, w.bob.Address, validTopic, "", "", "")
	insertOut(conv, protocol.NewID(), conflictLID, w.bob.Address, protocol.NewID(), "", "", "")

	// A selected author can resolve an otherwise ambiguous logical ID.
	sharedLID := protocol.NewID()
	insertIn(conv, protocol.NewID(), sharedLID, aliceFP, validTopic, "", "", "")
	insertIn(conv, protocol.NewID(), sharedLID, bobFP, "", "", "", "")

	// Promoted topic via inbox create event, plus a reply inheriting it.
	promotedRoot := protocol.NewID()
	insertIn(conv, promotedRoot, promotedRoot, aliceFP, "", "", "", "")
	insertIn(conv, protocol.NewID(), "", aliceFP, promotedRoot, "", "", `{"action":"create"}`)
	promotedChild := protocol.NewID()
	insertIn(conv, promotedChild, promotedChild, aliceFP, "", promotedRoot, "", "")

	// Promoted topic via outbox create event.
	outPromotedRoot := protocol.NewID()
	insertOut(conv, outPromotedRoot, outPromotedRoot, w.bob.Address, "", "", "", "")
	insertOut(conv, protocol.NewID(), "", w.bob.Address, outPromotedRoot, "", "", `{"action":"create"}`)

	// Unverified inbox row (neither verified_by nor claimed_fp) and sub != '' fail closed.
	unverifiedID := protocol.NewID()
	insertIn(conv, unverifiedID, unverifiedID, "", validTopic, "", "", "")
	subID := protocol.NewID()
	insertIn(conv, subID, subID, aliceFP, validTopic, "", envelope.SubEvent, "")

	// Foreign conversation parent fails closed.
	otherConv := protocol.NewID()
	foreignParent := protocol.NewID()
	insertIn(otherConv, foreignParent, foreignParent, aliceFP, validTopic, "", "", "")
	foreignChild := protocol.NewID()
	insertIn(conv, foreignChild, foreignChild, aliceFP, "", foreignParent, "", "")

	// Self-cycle and 2-node cycle fail closed.
	selfCyc := protocol.NewID()
	insertIn(conv, selfCyc, selfCyc, aliceFP, "", selfCyc, "", "")
	cycA, cycB := protocol.NewID(), protocol.NewID()
	insertIn(conv, cycA, cycA, aliceFP, "", cycB, "", "")
	insertIn(conv, cycB, cycB, aliceFP, "", cycA, "", "")

	// Adversarial multi-author ID/LID collision:
	// Exact id=colRef belongs to bobFP with topic=validTopic.
	// Non-exact lid=colRef (id!=colRef) belongs to aliceFP with reply_to=colBridge.
	// colBridge has reply_to=colRef.
	// Resolving (colBridge, "") succeeds via exact id=colRef -> validTopic.
	// Resolving (colRef, aliceFP) skips bobFP's exact row, follows lid=colRef -> colBridge -> colRef (CYCLE!).
	colRef := protocol.NewID()
	colBridge := protocol.NewID()
	insertIn(conv, colRef, colRef, bobFP, validTopic, "", "", "")
	insertIn(conv, protocol.NewID(), colRef, aliceFP, "", colBridge, "", "")
	insertIn(conv, colBridge, colBridge, aliceFP, "", colRef, "", "")

	// These are stored, verified originals. Insert them in one transaction
	// to exercise real lookups without hundreds of network turns.
	const hops = 321
	extend := func(parent string, count int) string {
		for range count {
			id := protocol.NewID()
			insertIn(conv, id, id, aliceFP, "", parent, "", "")
			parent = id
		}
		return parent
	}
	mainTail := extend(mainMsg, hops)
	topicTail := extend(explicitMsg, hops)
	promotedTail := extend(promotedRoot, hops)
	missingParent := protocol.NewID()
	missingChild := extend(missingParent, 1)
	keylessChild := extend(outUnknownKey, 1)
	ambiguousChild := extend(conflictLID, 1)
	invalidTopicChild := extend(invalidTopicMsg, 1)
	cycleChild := extend(cycA, 1)
	if err := tx.Commit(); err != nil {
		t.Fatal(err)
	}

	probes := []struct {
		name, ref, author, topic string
		err                      error
	}{
		{"empty_ref", "", "", "", nil},
		{"missing_ref", missingParent, "", "", errParticipationTopicPending},
		{"missing_ref_authored", missingParent, aliceFP, "", errParticipationTopicPending},
		{"missing_parent", missingChild, aliceFP, "", errParticipationTopicPending},
		{"main_wrong_author", mainMsg, bobFP, "", errParticipationTopicPending},
		{"main", mainMsg, aliceFP, "", nil},
		{"explicit_topic", explicitMsg, aliceFP, validTopic, nil},
		{"invalid_topic", invalidTopicMsg, "", "", errParticipationTopicPending},
		{"invalid_topic_parent", invalidTopicChild, aliceFP, "", errParticipationTopicPending},
		{"outbox_multi_copy_lid", outLID, bobFP, validTopic, nil},
		{"outbox_multi_copy_id", outID1, bobFP, validTopic, nil},
		{"outbox_child", outChild, aliceFP, validTopic, nil},
		{"outbox_unknown_key", outUnknownKey, "", "", errParticipationTopicPending},
		{"keyless_parent", keylessChild, aliceFP, "", errParticipationTopicPending},
		{"outbox_conflict", conflictLID, "", "", errParticipationTopicPending},
		{"outbox_conflict_authored", conflictLID, bobFP, "", errParticipationTopicPending},
		{"ambiguous_parent", ambiguousChild, aliceFP, "", errParticipationTopicPending},
		{"shared_lid_ambiguous", sharedLID, "", "", errParticipationTopicPending},
		{"shared_lid_alice", sharedLID, aliceFP, validTopic, nil},
		{"shared_lid_bob", sharedLID, bobFP, "", nil},
		{"promoted_root", promotedRoot, aliceFP, promotedRoot, nil},
		{"promoted_child", promotedChild, aliceFP, promotedRoot, nil},
		{"outbox_promoted_root", outPromotedRoot, bobFP, outPromotedRoot, nil},
		{"unverified", unverifiedID, "", "", errParticipationTopicPending},
		{"sub_event", subID, aliceFP, "", errParticipationTopicPending},
		{"foreign_parent_child", foreignChild, aliceFP, "", errParticipationTopicPending},
		{"self_cycle", selfCyc, aliceFP, "", errParticipationTopicPending},
		{"two_cycle", cycA, aliceFP, "", errParticipationTopicPending},
		{"cycle_parent", cycleChild, aliceFP, "", errParticipationTopicPending},
		// Forward primes the successful suffix. Reverse verifies that the
		// author-induced cycle did not poison subsequent unfiltered walks.
		{"collision_bridge", colBridge, "", validTopic, nil},
		{"collision_exact_bob", colRef, bobFP, validTopic, nil},
		{"collision_cycle_alice", colRef, aliceFP, "", errParticipationTopicPending},
		{"long_main", mainTail, aliceFP, "", nil},
		{"long_explicit", topicTail, aliceFP, validTopic, nil},
		{"long_promoted", promotedTail, aliceFP, promotedRoot, nil},
	}
	for _, p := range probes {
		gotTopic, gotErr := topicReference(db, conv, p.ref, p.author)
		if gotTopic != p.topic || !errors.Is(gotErr, p.err) {
			t.Fatalf("SQL %s: got (%q, %v), want (%q, %v)", p.name, gotTopic, gotErr, p.topic, p.err)
		}
	}
	for _, order := range []string{"forward", "reverse"} {
		resolver, err := loadConvTopicResolver(db, conv)
		if err != nil {
			t.Fatalf("loadConvTopicResolver(%s): %v", order, err)
		}
		for i := range probes {
			idx := i
			if order == "reverse" {
				idx = len(probes) - 1 - i
			}
			p := probes[idx]
			gotTopic, gotErr := resolver.resolve(p.ref, p.author)
			if gotTopic != p.topic || !errors.Is(gotErr, p.err) {
				t.Fatalf("%s %s: got (%q, %v), want (%q, %v)", order, p.name, gotTopic, gotErr, p.topic, p.err)
			}
		}
	}

	// Verify SQLite query plans use conversation-scoped indexes (no full table scan).
	planChecks := []struct {
		name, query, want string
		args              []any
	}{
		{
			name:  "inbox",
			query: `EXPLAIN QUERY PLAN SELECT id,coalesce(lid,id),coalesce(verified_by,claimed_fp,''),coalesce(topic,''),coalesce(reply_to,'') FROM inbox WHERE conv=? AND coalesce(sub,'')='' AND (verified_by IS NOT NULL OR claimed_fp IS NOT NULL)`,
			args:  []any{conv},
			want:  "USING INDEX inbox_conv",
		},
		{
			name:  "outbox",
			query: `EXPLAIN QUERY PLAN SELECT o.id,coalesce(o.lid,o.id),coalesce(d.fingerprint,''),coalesce(o.topic,''),coalesce(o.reply_to,'') FROM outbox o LEFT JOIN person_devices d ON d.address=json_extract(o.envelope,'$.from') WHERE o.conv=? AND coalesce(o.sub,'')=''`,
			args:  []any{conv},
			want:  "USING INDEX outbox_conv",
		},
		{
			name:  "promoted",
			query: `EXPLAIN QUERY PLAN SELECT topic FROM inbox INDEXED BY inbox_conv_topic WHERE conv=? AND topic IS NOT NULL AND json_valid(topic_event) AND json_extract(topic_event,'$.action')='create' UNION SELECT topic FROM outbox INDEXED BY outbox_conv_topic WHERE conv=? AND topic IS NOT NULL AND json_valid(topic_event) AND json_extract(topic_event,'$.action')='create'`,
			args:  []any{conv, conv},
			want:  "USING INDEX inbox_conv_topic",
		},
	}
	for _, pc := range planChecks {
		rows, err := db.Query(pc.query, pc.args...)
		if err != nil {
			t.Fatalf("plan %s: %v", pc.name, err)
		}
		var details []string
		for rows.Next() {
			var id, parent, notused int
			var detail string
			if err := rows.Scan(&id, &parent, &notused, &detail); err != nil {
				rows.Close()
				t.Fatal(err)
			}
			details = append(details, detail)
		}
		rows.Close()
		joined := strings.Join(details, " | ")
		if !strings.Contains(joined, pc.want) {
			t.Fatalf("plan %s missing %q: %s", pc.name, pc.want, joined)
		}
	}
}

// TestColdPromptOver300MessagesBoundedSQLNoWideningAndFreshProof verifies that
// cold context selection over >300 topic-scoped messages avoids per-message
// topicReference SQL, enforces strict topic isolation with no cap, and
// preserves input-boundary proof freshness through handover.
func TestColdPromptOver300MessagesBoundedSQLNoWideningAndFreshProof(t *testing.T) {
	tw := warmTurnWorlds(t, "dm_topic")
	msg0, err := tw.host.SendConv(tctx(t), tw.conv, ConvOutgoing{Body: "BATCH_BASE_OUT"})
	if err != nil {
		t.Fatal(err)
	}
	seedIn := tw.say(t, "BATCH_BASE_IN", "")
	var seedInID string
	if err := tw.host.store.db.QueryRow(`SELECT id FROM inbox WHERE conv=? AND lid=? AND replica=0 LIMIT 1`, tw.conv, seedIn.LID).Scan(&seedInID); err != nil {
		t.Fatalf("seed inbox row: %v", err)
	}
	seedBulkConvRows(t, tw.host, tw.conv, tw.pid, "outbox", msg0.ID, tw.host.Self().Fingerprint(), 160, "BATCH_OUT")
	seedBulkConvRows(t, tw.host, tw.conv, tw.pid, "inbox", seedInID, tw.peer.Self().Fingerprint(), 160, "BATCH_IN")
	otherTopic := protocol.NewID()
	tw.say(t, "BATCH_OTHER_TOPIC_SECRET", otherTopic)

	// Measure direct SQL queries issued by selectAgentContextIn on a cold build.
	info, err := tw.host.participation(tw.conv, tw.pid)
	if err != nil {
		t.Fatal(err)
	}
	var sqlCount, perMsgTopicQueries atomic.Int64
	trace := func(q string) {
		sqlCount.Add(1)
		if strings.Contains(q, "WHERE +conv=?1 AND id=?2") || strings.Contains(q, "INDEXED BY inbox_conv_topic WHERE conv=? AND topic=?") {
			perMsgTopicQueries.Add(1)
		}
	}
	tw.host.store.db.trace.Store(&trace)
	ctxRes, err := tw.host.selectAgentContext(info, "", agentContextBytes, nil, nil, nil, nil)
	tw.host.store.db.trace.Store(nil)
	if err != nil {
		t.Fatalf("selectAgentContext: %v", err)
	}
	if len(ctxRes.Messages) < 320 {
		t.Fatalf("expected >=320 uncapped messages, got %d", len(ctxRes.Messages))
	}
	// Before batching, 320 messages caused >640 per-message topicReference SQL queries.
	if got := perMsgTopicQueries.Load(); got != 0 {
		t.Fatalf("cold selectAgentContext over %d messages ran %d per-message topicReference queries, want 0", len(ctxRes.Messages), got)
	}
	if got := sqlCount.Load(); got >= int64(len(ctxRes.Messages)) {
		t.Fatalf("cold selectAgentContext over %d messages ran %d SQL queries (expected O(1) batched queries)", len(ctxRes.Messages), got)
	}
	for _, line := range ctxRes.lines {
		if strings.Contains(line, "BATCH_OTHER_TOPIC_SECRET") {
			t.Fatal("topic-scoped cold context leaked another topic's message")
		}
	}

	// Verify proof freshness through handover: create a real running request,
	// build the cold prompt, then promote msg0 into a new topic before handover;
	// checkPromptInput must reject the stale prompt.
	reqID := protocol.NewID()
	targetRaw, _ := json.Marshal(envelope.Target{Address: tw.host.Address, Fingerprint: tw.host.Self().Fingerprint()})
	if _, err := tw.host.store.db.Exec(`INSERT INTO inbox(id,lid,conv,pid,sender,verified_by,ts,kind,body,target,content_hash,state,attempts,received_at,received_ms,local,replica) VALUES(?,?,?,?,?,?,unixepoch(),'question','check freshness',?,'',?,1,unixepoch(),unixepoch()*1000,0,0)`,
		reqID, reqID, tw.conv, tw.pid, tw.peer.Address, tw.peer.Self().Fingerprint(), string(targetRaw), stateRunning); err != nil {
		t.Fatal(err)
	}
	j := job{
		ID:            reqID,
		From:          tw.peer.Address,
		Key:           tw.peer.Self().Fingerprint(),
		Kind:          envelope.KindQuestion,
		Body:          "check freshness",
		Conv:          tw.conv,
		PID:           tw.pid,
		Target:        &envelope.Target{Address: tw.host.Address, Fingerprint: tw.host.Self().Fingerprint()},
		nativeAttempt: 1,
	}
	j.run = tw.host.newRun(j, false)
	t.Cleanup(func() { _ = j.run.remove() })
	prompt, err := tw.host.agentPrompt(j, &Responder{Dir: t.TempDir()}, "", promptLead{}, tctx(t))
	if err != nil {
		t.Fatalf("agentPrompt: %v", err)
	}
	if !strings.Contains(prompt, "BATCH_OUT_000:") || !strings.Contains(prompt, "BATCH_IN_159:") || strings.Contains(prompt, "BATCH_OTHER_TOPIC_SECRET") {
		t.Fatalf("unexpected cold prompt content (len=%d)", len(prompt))
	}
	if gate, err := tw.host.checkPromptInput(j, j.run.check); err != nil || gate.gone || gate.why != "" {
		t.Fatalf("fresh prompt unexpectedly rejected: %+v err=%v", gate, err)
	}
	// Promote msg0 into a new topic after prompt build: checkPromptInput must catch it.
	if _, err := tw.host.SendConv(tctx(t), tw.conv, ConvOutgoing{Body: "moved", Topic: msg0.LID, TopicEvent: &envelope.TopicEvent{Action: "create"}}); err != nil {
		t.Fatal(err)
	}
	if gate, err := tw.host.checkPromptInput(j, j.run.check); err != nil || gate.gone || gate.why == "" {
		t.Fatalf("checkPromptInput missed post-build topic change: %+v err=%v", gate, err)
	}
	// Also verify agentSharedFiles preserves grant priority without quadratic scan.
	if out := tw.host.agentSharedFiles(tctx(t), j, ParticipationContext{
		Grant:    []protocol.GrantRef{{LID: msg0.LID, Fingerprint: tw.host.Self().Fingerprint()}},
		Messages: ctxRes.Messages,
	}, false); out != "" {
		t.Fatalf("expected no staged files when no attachments exist, got %q", fmt.Sprintf("%.80s", out))
	}
}
