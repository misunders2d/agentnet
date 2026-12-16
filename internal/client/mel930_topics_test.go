package client

import (
	"path/filepath"
	"reflect"
	"testing"
	"time"

	"github.com/misunders2d/agentnet/internal/envelope"
)

// MEL-930: two needs_human jobs in one person DM topic, a later answer to a
// different request in the same topic never dismisses them, explicit Resolve
// clears only the exact request without rerunning, and state survives reopen.
func TestMEL930NeedsHumanTwoRequestsAndUnrelatedAnswer(t *testing.T) {
	path := filepath.Join(t.TempDir(), "agent.db")
	s, err := openStore(path)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = s.db.Close() }()

	conv := "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
	topic := "11111111111111111111111111111111"
	req1 := "00000000000000000000000000000001"
	clar1 := "00000000000000000000000000000002"
	req2 := "00000000000000000000000000000003"
	req3 := "00000000000000000000000000000004"
	ans3 := "00000000000000000000000000000005"

	mustExec := func(q string, args ...any) {
		t.Helper()
		if _, err := s.db.Exec(q, args...); err != nil {
			t.Fatal(err)
		}
	}
	// Two local needs_human jobs (one with a clarification reply, one without).
	for i, id := range []string{req1, req2} {
		at := int64(i*10 + 1)
		mustExec(`INSERT INTO outbox(id,lid,recipient,kind,body,envelope,state,created_at,created_ms,conv,topic,pid) VALUES(?,?,'own/laptop','question',?,'{"ts":1}','delivered',?,?,?,?, 'pid1')`,
			id, id, "old question "+id, at, at*1000, conv, topic)
		mustExec(`INSERT INTO inbox(id,lid,sender,ts,kind,body,received_at,received_ms,conv,topic,pid,local,state,detail,attempts) VALUES(?,?,'own/laptop',?,'question',?,?,?, ?,?,'pid1',1,?,'Need human choice',1)`,
			id, id, at, "old question "+id, at, at*1000, conv, topic, stateNeedHuman)
	}
	// Clarification reply to req1 does not clear req1.
	mustExec(`INSERT INTO inbox(id,lid,sender,ts,kind,body,reply_to,status,received_at,received_ms,conv,topic,pid,local,state) VALUES(?,?,'own/laptop',5,'answer','Which dock?',?,?,5,5000,?,?,'pid1',0,'')`,
		clar1, clar1, req1, "needs_human", conv, topic)
	// Later separate request in the same topic that finishes cleanly.
	mustExec(`INSERT INTO outbox(id,lid,recipient,kind,body,envelope,state,created_at,created_ms,conv,topic,pid) VALUES(?,?,'own/laptop','question','later question','{"ts":20}','delivered',20,20000,?,?,'pid1')`,
		req3, req3, conv, topic)
	mustExec(`INSERT INTO inbox(id,lid,sender,ts,kind,body,received_at,received_ms,conv,topic,pid,local,state,attempts) VALUES(?,?,'own/laptop',20,'question','later question',20,20000,?,?,'pid1',1,?,1)`,
		req3, req3, conv, topic, stateAnswered)
	mustExec(`INSERT INTO inbox(id,lid,sender,ts,kind,body,reply_to,status,received_at,received_ms,conv,topic,pid,local,state) VALUES(?,?,'own/laptop',21,'answer','Later answer',?,?,21,21000,?,?,'pid1',0,'')`,
		ans3, ans3, req3, "done", conv, topic)

	check := func(wantReview int, wantPending []string) {
		t.Helper()
		msgs, err := s.convMessages(conv, "own/laptop", "own-key", nil)
		if err != nil {
			t.Fatal(err)
		}
		ts := summarizeChatTopics(conv, msgs, nil, 100000)
		if len(ts) != 1 {
			t.Fatalf("topics %+v", ts)
		}
		if ts[0].Review != wantReview || ts[0].Pending != (len(wantPending) > 0) || !reflect.DeepEqual(ts[0].PendingIDs, wantPending) {
			t.Fatalf("got review=%d pending=%v ids=%v; want review=%d ids=%v", ts[0].Review, ts[0].Pending, ts[0].PendingIDs, wantReview, wantPending)
		}
	}

	// Both old needs_human jobs stay open despite later final answer to req3.
	check(2, []string{req1, req2})

	// Survives store reopen.
	if err := s.db.Close(); err != nil {
		t.Fatal(err)
	}
	s, err = openStore(path)
	if err != nil {
		t.Fatal(err)
	}
	check(2, []string{req1, req2})

	// Resolve req1 explicitly without rerunning: req2 remains pending & needs you.
	a := &Agent{store: s, Address: "own/laptop", home: t.TempDir()}
	if err := a.Resolve(req1); err != nil {
		t.Fatalf("Resolve(req1): %v", err)
	}
	var attempts int
	if err := s.db.QueryRow(`SELECT attempts FROM inbox WHERE id=?`, req1).Scan(&attempts); err != nil || attempts != 1 {
		t.Fatalf("Resolve must not rerun req1: attempts=%d err=%v", attempts, err)
	}
	check(1, []string{req2})

	// Reopen preserves single remaining genuine pending request.
	if err := s.db.Close(); err != nil {
		t.Fatal(err)
	}
	s, err = openStore(path)
	if err != nil {
		t.Fatal(err)
	}
	a.store = s
	check(1, []string{req2})

	// Resolve req2 (last decision): review and pending clear completely.
	if err := a.Resolve(req2); err != nil {
		t.Fatalf("Resolve(req2): %v", err)
	}
	check(0, nil)
}

// MEL-930: on a linked device (no local job), a needs_human clarification reply
// does not close pending, a later answer to a different request does not close
// it, and only a verified linked completion clears it across reopen.
func TestMEL930LinkedClarificationVsCompletionAndReopen(t *testing.T) {
	path := filepath.Join(t.TempDir(), "linked.db")
	s, err := openStore(path)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = s.db.Close() }()

	conv := "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"
	topic := "22222222222222222222222222222222"
	req1 := "10000000000000000000000000000001"
	clar1 := "10000000000000000000000000000002"
	req2 := "10000000000000000000000000000003"
	ans2 := "10000000000000000000000000000004"
	final1 := "10000000000000000000000000000005"

	add := func(id, kind, reply, status string, at int64) {
		t.Helper()
		_, err := s.db.Exec(`INSERT INTO inbox(id,lid,sender,ts,kind,body,reply_to,status,received_at,received_ms,conv,topic,claimed_fp,via)
			VALUES(?,?,'own/laptop',?,?,'synthetic linked history',?,?,?,?,'`+conv+`','`+topic+`','laptop-key','own/laptop')`,
			id, id, at, kind, reply, status, at, at*1000)
		if err != nil {
			t.Fatal(err)
		}
	}
	check := func(want []string) {
		t.Helper()
		msgs, err := s.convMessages(conv, "own/phone", "phone-key", nil)
		if err != nil {
			t.Fatal(err)
		}
		ts := summarizeChatTopics(conv, msgs, nil, 100000)
		if len(ts) != 1 || ts[0].Pending != (len(want) > 0) || !reflect.DeepEqual(ts[0].PendingIDs, want) {
			t.Fatalf("linked summary %+v want pending ids %v", ts, want)
		}
	}

	add(req1, "question", "", "", 1)
	add(clar1, "answer", req1, "needs_human", 2)
	add(req2, "question", "", "", 3)
	add(ans2, "answer", req2, "done", 4)
	// Clarification on req1 and final answer on req2 never clear req1.
	check([]string{req1})

	if err := s.db.Close(); err != nil {
		t.Fatal(err)
	}
	s, err = openStore(path)
	if err != nil {
		t.Fatal(err)
	}
	check([]string{req1})

	// Verified linked completion for req1 clears it.
	add(final1, "answer", req1, "done", 5)
	check(nil)
}

// MEL-930: realistic linked-device sync regression using the real daemon/hub
// sync harness. Two needs_human requests in one DM topic stay open despite
// clarification replies, an informational message, and a later separate
// answered request in the same topic. Explicit Resolve on req1 converges on
// the linked device and across restarts of both devices while req2 stays open
// with zero replay; verified completion of req2 then clears the topic cleanly
// across restart with zero replay.
func TestMEL930LinkedDeviceResolveAndCompletionAcrossRestart(t *testing.T) {
	st := installAgentStub(t)
	st.mode("needs")

	w, conv, lids, stopBob := agentWorld(t)
	phone, awaited, _ := linkPhone(t, w.bob, "phone")
	if err := w.bob.DecideLink(tctx(t), pendingLink(t, w.bob).ID, true); err != nil {
		t.Fatal(err)
	}
	if out := <-awaited; out.err != nil {
		t.Fatal(out.err)
	}
	stopPhone := runAgent(t, phone)

	setResponder(t, w.bob, "agentstub", st.dir, time.Minute)
	pid := participate(t, w, conv, lids[:1], nil)
	eventually(t, "phone sees active participation", func() bool { return stateAt(t, phone, pid).Claimable() })
	reaching(t, w.bob, conv, phone)

	bob := w.bob
	restart := func(a *Agent, stop func()) (*Agent, func()) {
		t.Helper()
		stop()
		if err := a.Close(); err != nil {
			t.Fatal(err)
		}
		b, err := Open(a.home)
		if err != nil {
			t.Fatal(err)
		}
		fakeNotify(b)
		return b, runAgent(t, b)
	}

	// Ask two separate questions in one new DM topic; stub returns NEEDS-HUMAN
	// (which posts a real status="needs_human" clarification reply and keeps
	// the host job at stateNeedHuman).
	req1, err := w.alice.AskAgentInTopic(tctx(t), pid, envelope.KindQuestion, "First carrier request", "new", nil)
	if err != nil {
		t.Fatal(err)
	}
	var bobM1 ConvMessage
	eventually(t, "bob runs req1 into needs_human", func() bool {
		m, n := convMsg(t, bob, conv, func(m ConvMessage) bool { return m.LID == req1.LID })
		if n != 1 || m.Job != stateNeedHuman || m.Topic == "" {
			return false
		}
		bobM1 = m
		return true
	})
	topic := bobM1.Topic

	req2, err := w.alice.AskAgentInTopic(tctx(t), pid, envelope.KindQuestion, "Second customs request", topic, nil)
	if err != nil {
		t.Fatal(err)
	}
	var bobM2 ConvMessage
	eventually(t, "bob runs req2 into needs_human", func() bool {
		m, n := convMsg(t, bob, conv, func(m ConvMessage) bool { return m.LID == req2.LID })
		if n != 1 || m.Job != stateNeedHuman {
			return false
		}
		bobM2 = m
		return true
	})
	eventually(t, "phone receives both requests, needs_human statuses and clarification replies", func() bool {
		for _, lid := range []string{req1.LID, req2.LID} {
			m, n := convMsg(t, phone, conv, func(m ConvMessage) bool { return m.LID == lid })
			if n != 1 || m.Exec == nil || m.Exec.State != stateNeedHuman {
				return false
			}
			_, replies := convMsg(t, phone, conv, func(m ConvMessage) bool { return m.ReplyTo == lid && m.Status() == envelope.StatusNeedsHuman })
			if replies < 1 {
				return false
			}
		}
		return true
	})
	if got := st.runs(); got != 2 {
		t.Fatalf("stub runs = %d, want 2", got)
	}

	// An ordinary informational message AND a later separate request with a
	// verified final answer in the same topic must NOT clear req1 or req2.
	info, err := w.alice.SendConv(tctx(t), conv, ConvOutgoing{Topic: topic, Body: "Thanks, FYI dock B is open now"})
	if err != nil {
		t.Fatal(err)
	}
	st.mode("emotion")
	req3, err := w.alice.AskAgentInTopic(tctx(t), pid, envelope.KindQuestion, "Third unrelated status check", topic, nil)
	if err != nil {
		t.Fatal(err)
	}
	eventually(t, "bob answers req3 and phone receives info + req3 final answer", func() bool {
		m3, n3 := convMsg(t, bob, conv, func(m ConvMessage) bool { return m.LID == req3.LID })
		if n3 != 1 || m3.Job != stateAnswered {
			return false
		}
		_, nInfo := convMsg(t, phone, conv, func(m ConvMessage) bool { return m.LID == info.LID })
		_, nAns := convMsg(t, phone, conv, func(m ConvMessage) bool { return m.ReplyTo == req3.LID && m.Status() == envelope.StatusDone })
		return nInfo == 1 && nAns == 1
	})
	if got := st.runs(); got != 3 {
		t.Fatalf("stub runs = %d, want 3", got)
	}

	idFor := func(a *Agent, lid string) string {
		t.Helper()
		m, n := convMsg(t, a, conv, func(m ConvMessage) bool { return m.LID == lid })
		if n != 1 {
			t.Fatalf("%s: expected 1 message for lid %s, got %d", a.Address, lid, n)
		}
		return m.ID
	}
	topicOf := func(a *Agent) ThreadSummary {
		t.Helper()
		msgs, err := a.ConversationMessages(conv)
		if err != nil {
			t.Fatal(err)
		}
		for _, ts := range summarizeChatTopics(conv, msgs, nil, time.Now().Unix()) {
			if ts.ID == topic {
				return ts
			}
		}
		t.Fatalf("%s: topic %s missing", a.Address, topic)
		return ThreadSummary{}
	}
	assertTopic := func(a *Agent, wantReview int, wantLIDs []string) {
		t.Helper()
		ts := topicOf(a)
		var wantIDs []string
		for _, lid := range wantLIDs {
			wantIDs = append(wantIDs, idFor(a, lid))
		}
		if ts.Review != wantReview || ts.Pending != (len(wantIDs) > 0) || !reflect.DeepEqual(ts.PendingIDs, wantIDs) {
			t.Fatalf("%s topic: got review=%d pending=%v ids=%v; want review=%d ids=%v",
				a.Address, ts.Review, ts.Pending, ts.PendingIDs, wantReview, wantIDs)
		}
	}

	assertTopic(bob, 2, []string{req1.LID, req2.LID})
	assertTopic(phone, 0, []string{req1.LID, req2.LID})

	// Explicitly resolve ONLY req1 on host: sends status (no reply, no rerun),
	// converges on linked phone, and leaves req2 open.
	if err := bob.Resolve(bobM1.ID); err != nil {
		t.Fatalf("Resolve(req1): %v", err)
	}
	eventually(t, "phone receives resolved status for req1", func() bool {
		m, n := convMsg(t, phone, conv, func(m ConvMessage) bool { return m.LID == req1.LID })
		return n == 1 && m.Exec != nil && m.Exec.State == stateResolved
	})
	assertTopic(bob, 1, []string{req2.LID})
	assertTopic(phone, 0, []string{req2.LID})
	if got := st.runs(); got != 3 {
		t.Fatalf("Resolve must not rerun req1: stub runs = %d, want 3", got)
	}

	// Restart BOTH host and linked phone: resolved req1 stays closed,
	// outstanding req2 stays open, and nothing replays.
	bob, stopBob = restart(bob, stopBob)
	phone, stopPhone = restart(phone, stopPhone)
	eventually(t, "restarted devices flush cleanly", func() bool {
		return bob.FlushOutbox(tctx(t)) == nil && phone.FlushOutbox(tctx(t)) == nil
	})
	time.Sleep(250 * time.Millisecond)
	assertTopic(bob, 1, []string{req2.LID})
	assertTopic(phone, 0, []string{req2.LID})
	if got := st.runs(); got != 3 {
		t.Fatalf("restart replayed work: stub runs = %d, want 3", got)
	}
	var req1Attempts int
	if err := bob.store.db.QueryRow(`SELECT attempts FROM inbox WHERE id=?`, bobM1.ID).Scan(&req1Attempts); err != nil || req1Attempts != 1 {
		t.Fatalf("req1 attempts after resolve+restart = %d (%v), want 1", req1Attempts, err)
	}

	// Verified completion of req2 (host accepts/reruns -> final answer) clears
	// req2 on BOTH host and linked phone and stays cleared after restart with
	// zero replay.
	st.mode("emotion")
	if err := bob.Accept(bobM2.ID); err != nil {
		t.Fatalf("Accept(req2): %v", err)
	}
	eventually(t, "req2 completes and phone receives verified final answer", func() bool {
		m2, n2 := convMsg(t, bob, conv, func(m ConvMessage) bool { return m.LID == req2.LID })
		if n2 != 1 || m2.Job != stateAnswered {
			return false
		}
		_, nAns := convMsg(t, phone, conv, func(m ConvMessage) bool { return m.ReplyTo == req2.LID && m.Status() == envelope.StatusDone })
		return nAns == 1
	})
	assertTopic(bob, 0, nil)
	assertTopic(phone, 0, nil)
	if got := st.runs(); got != 4 {
		t.Fatalf("stub runs after req2 completion = %d, want 4", got)
	}

	bob, stopBob = restart(bob, stopBob)
	phone, stopPhone = restart(phone, stopPhone)
	eventually(t, "second restart flushes cleanly", func() bool {
		return bob.FlushOutbox(tctx(t)) == nil && phone.FlushOutbox(tctx(t)) == nil
	})
	time.Sleep(250 * time.Millisecond)
	assertTopic(bob, 0, nil)
	assertTopic(phone, 0, nil)
	if got := st.runs(); got != 4 {
		t.Fatalf("second restart replayed completed work: stub runs = %d, want 4", got)
	}
	_ = stopBob
	_ = stopPhone
}
