package client

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"reflect"
	"testing"
	"time"

	"github.com/misunders2d/agentnet/internal/envelope"
	"github.com/misunders2d/agentnet/internal/protocol"
)

func BenchmarkChatTopicAssignmentsReplyChain(b *testing.B) {
	for _, n := range []int{640, 6400} {
		b.Run(fmt.Sprint(n), func(b *testing.B) {
			msgs := make([]ConvMessage, n)
			for i := range msgs {
				msgs[i] = ConvMessage{LID: fmt.Sprintf("logical-%d", i), ID: fmt.Sprintf("copy-%d", i)}
				if i > 0 {
					msgs[i].ReplyTo = msgs[i-1].ID
				}
			}
			msgs[0].Topic = "first-topic"
			b.ReportAllocs()
			for b.Loop() {
				if got := ChatTopicAssignments(msgs); len(got) != n || got[msgs[n-1].LID] != "first-topic" {
					b.Fatalf("reply chain does not inherit the topic: %d assignments", len(got))
				}
			}
		})
	}
}

func TestChatTopicAssignmentsResolvesOriginalAncestry(t *testing.T) {
	msgs := []ConvMessage{
		{LID: "leaf", ReplyTo: "parent-copy"},
		{LID: "parent", ReplyTo: "root", Copies: []ConvCopy{{ID: "parent-copy"}}},
		{LID: "root"},
		{LID: "promotion", Topic: "root", TopicEvent: &envelope.TopicEvent{Action: "create"}},
		{LID: "explicit", Topic: "other", ReplyTo: "parent"},
		{LID: "broken", ReplyTo: "missing"},
		{LID: "cycle-a", ReplyTo: "cycle-b-copy"},
		{LID: "cycle-b", ID: "cycle-b-copy", ReplyTo: "cycle-a"},
		{LID: "cycle-descendant", ReplyTo: "cycle-b"},
	}
	want := map[string]string{"leaf": "root", "parent": "root", "root": "root", "promotion": "root", "explicit": "other"}
	if got := ChatTopicAssignments(msgs); !reflect.DeepEqual(got, want) {
		t.Fatalf("assignments got %v want %v", got, want)
	}
}

func TestMessagingConversationPlacesLateMessageBySendTime(t *testing.T) {
	w := newWorld(t, "")
	persons(t, w.alice, w.bob)
	runAgent(t, w.alice)
	runAgent(t, w.bob)
	conv := newDM(t, w.alice, w.bob)
	_, root := rootOf(t, w.alice, conv)
	now := time.Now().Unix()
	for _, turn := range []struct {
		body string
		sent int64
	}{{"current", now}, {"late old message", now - 60}} {
		env := craft(t, w.alice, w.bob, envelope.Inner{
			Kind: envelope.KindMessage, Body: turn.body, TS: turn.sent,
			Conv: conv, Root: root, LID: protocol.NewID(), Origin: envelope.OriginUI,
		})
		if err := w.bob.verifyAndStore(tctx(t), env); err != nil {
			t.Fatal(err)
		}
	}
	msgs, err := w.bob.MessagingConversationMessages(conv)
	if err != nil || len(msgs) != 2 {
		t.Fatalf("projected %d messages: %v", len(msgs), err)
	}
	if msgs[0].Body != "late old message" || msgs[1].Body != "current" {
		t.Fatalf("chat followed arrival order: %q, %q", msgs[0].Body, msgs[1].Body)
	}
}

// A quick burst within one signed second keeps the order it arrived in here,
// whatever its random logical ids (MEL-941 deterministic tie-break).
func TestMessagingConversationKeepsSameSecondBurstOrder(t *testing.T) {
	w := newWorld(t, "")
	persons(t, w.alice, w.bob)
	runAgent(t, w.alice)
	runAgent(t, w.bob)
	conv := newDM(t, w.alice, w.bob)
	_, root := rootOf(t, w.alice, conv)
	sent := time.Now().Unix()
	want := []string{"one", "two", "three", "four", "five"}
	for _, body := range want {
		env := craft(t, w.alice, w.bob, envelope.Inner{
			Kind: envelope.KindMessage, Body: body, TS: sent,
			Conv: conv, Root: root, LID: protocol.NewID(), Origin: envelope.OriginUI,
		})
		if err := w.bob.verifyAndStore(tctx(t), env); err != nil {
			t.Fatal(err)
		}
		time.Sleep(3 * time.Millisecond)
	}
	msgs, err := w.bob.MessagingConversationMessages(conv)
	if err != nil || len(msgs) != len(want) {
		t.Fatalf("projected %d messages: %v", len(msgs), err)
	}
	for i, m := range msgs {
		if m.Body != want[i] {
			t.Fatalf("same-second burst reordered at %d: %q", i, m.Body)
		}
	}
}

func TestChatDisplayKeepsLocallyAcceptedTurnInPlace(t *testing.T) {
	messages := []ConvMessage{
		{LID: "local", Dir: "out", At: 1, AtMS: 1000, Sent: 4},
		{LID: "remote", Dir: "in", At: 3, AtMS: 3000, Sent: 2},
		{LID: "linked", Dir: "out", Via: "self/phone", At: 5, AtMS: 5000, Sent: 3},
	}
	sortChatDisplay(messages)
	if messages[0].LID != "local" || messages[1].LID != "remote" || messages[2].LID != "linked" {
		t.Fatalf("wrong display order: %q, %q, %q", messages[0].LID, messages[1].LID, messages[2].LID)
	}
}

func TestChatDisplayKeepsUnrelatedNewerMessageAfterReply(t *testing.T) {
	messages := []ConvMessage{
		{LID: "reply", ReplyTo: "parent-copy", Sent: 42, AtMS: 42100},
		{LID: "root", Sent: 42, AtMS: 42150},
		{LID: "parent", ReplyTo: "root", Copies: []ConvCopy{{ID: "parent-copy"}}, Sent: 42, AtMS: 42200},
		{LID: "newest", Sent: 42, AtMS: 42300},
	}
	sortChatDisplay(messages)
	for i, want := range []string{"root", "parent", "reply", "newest"} {
		if messages[i].LID != want {
			t.Fatalf("display row %d = %q, want %q", i, messages[i].LID, want)
		}
	}
}

func TestChatTopicVectors(t *testing.T) {
	b, err := os.ReadFile("testdata/topic_vectors.json")
	if err != nil {
		t.Fatal(err)
	}
	var v struct {
		Now       int64 `json:"now"`
		ChatCases []struct {
			Name     string
			Messages []json.RawMessage
			Local    map[string]topicLocal
			Assigned map[string]string
			Want     []struct {
				ID, State, DoneBy string
				Count             int
				Pending           bool
				PendingIDs        []string
				Waiting           *bool // given: Waiting needs evidence of work, not Pending alone
				Unconfirmed       *int
			}
		} `json:"chat_cases"`
	}
	if err = json.Unmarshal(b, &v); err != nil {
		t.Fatal(err)
	}
	if len(v.ChatCases) < 8 {
		t.Fatal("missing chat vectors")
	}
	for _, c := range v.ChatCases {
		t.Run(c.Name, func(t *testing.T) {
			msgs := []ConvMessage{}
			for _, raw := range c.Messages {
				var m ConvMessage
				var status struct{ Status string }
				json.Unmarshal(raw, &m)
				json.Unmarshal(raw, &status)
				m.status = status.Status
				msgs = append(msgs, m)
			}
			if got := ChatTopicAssignments(msgs); !reflect.DeepEqual(got, c.Assigned) {
				t.Fatalf("assignments got %v want %v", got, c.Assigned)
			}
			got := summarizeChatTopics("chat", msgs, c.Local, v.Now)
			if len(got) != len(c.Want) {
				t.Fatalf("topics %v want %v", got, c.Want)
			}
			for i, w := range c.Want {
				g := got[i]
				if g.ID != w.ID || g.State != w.State || g.DoneBy != w.DoneBy || g.Count != w.Count || g.Pending != w.Pending {
					t.Fatalf("got %+v want %+v", g, w)
				}
				if w.PendingIDs != nil && !reflect.DeepEqual(append([]string{}, g.PendingIDs...), w.PendingIDs) {
					t.Fatalf("pending IDs got %v want %v", g.PendingIDs, w.PendingIDs)
				}
				if w.Waiting != nil && g.Waiting != *w.Waiting {
					t.Fatalf("waiting %v want %v", g.Waiting, *w.Waiting)
				}
				if w.Unconfirmed != nil && g.Unconfirmed != *w.Unconfirmed {
					t.Fatalf("unconfirmed %d want %d", g.Unconfirmed, *w.Unconfirmed)
				}
			}
		})
	}
}

func testChatTopicJourney(t *testing.T, a, b *Agent, conv string) {
	t.Helper()
	sendNumber := 0
	send := func(from *Agent, m ConvOutgoing) ConvSent {
		sendNumber++
		ctx, started := tctx(t), time.Now()
		deadline, _ := ctx.Deadline()
		r, e := from.SendConv(ctx, conv, m)
		if e != nil {
			t.Fatalf("topic send %d: elapsed=%v remaining=%v context=%v: %v", sendNumber, time.Since(started), time.Until(deadline), ctx.Err(), e)
		}
		return r
	}
	topics := func(from *Agent) []ThreadSummary {
		r, e := from.ChatTopics(conv)
		if e != nil {
			t.Fatal(e)
		}
		return r
	}
	wait := func(from *Agent, id string, count int, state string) {
		eventually(t, "topic converges "+state, func() bool {
			for _, x := range topics(from) {
				if x.ID == id {
					return x.Count == count && x.State == state
				}
			}
			return false
		})
	}
	main := send(a, ConvOutgoing{Body: "Main flow seed"})
	eventually(t, "main arrives", func() bool {
		_, n := convMsg(t, b, conv, func(m ConvMessage) bool { return m.LID == main.LID })
		return n == 1
	})
	send(b, ConvOutgoing{Body: "Ordinary reply stays main", ReplyTo: main.LID})
	eventually(t, "main reply arrives", func() bool { m, e := a.ConversationMessages(conv); return e == nil && len(m) >= 2 })
	if len(topics(a)) != 0 {
		t.Fatal("ordinary reply invented a topic")
	}
	if _, e := a.ChangeChatTopic(tctx(t), conv, main.LID, "create", "", 0); e != nil {
		t.Fatalf("create topic: %v", e)
	}
	wait(b, main.LID, 2, TopicActive)
	if covered, e := b.ChangeChatTopic(tctx(t), conv, main.LID, "done", "", 2); e != nil || !covered {
		t.Fatalf("shared mark %v %v", covered, e)
	}
	wait(a, main.LID, 2, TopicDone)
	if topics(a)[0].DoneBy != "person" {
		t.Fatal("shared action not attributed")
	}
	follow := send(a, ConvOutgoing{Body: "New message reopens", ReplyTo: main.LID})
	wait(b, main.LID, 3, TopicActive)
	m, n := convMsg(t, a, conv, func(m ConvMessage) bool { return m.LID == follow.LID })
	if n != 1 {
		t.Fatalf("follow-up copies: %d", n)
	}
	if m.Topic != main.LID {
		t.Fatalf("reply lost topic: %+v", m)
	}
	send(a, ConvOutgoing{Body: "Opt-in new topic", Topic: "new"})
	eventually(t, "two topic flows", func() bool { return len(topics(b)) == 2 })
	if _, e := a.ChangeChatTopic(tctx(t), conv, main.LID, "delete", "", 0); e != nil {
		t.Fatalf("delete topic: %v", e)
	}
	if len(topics(a)) != 1 {
		t.Fatal("delete affected another topic or main")
	}
	if len(topics(b)) != 2 {
		t.Fatal("delete erased the other person's copy")
	}
	var freshTopic string
	for _, x := range topics(a) {
		freshTopic = x.ID
	}
	if _, e := a.ChangeChatTopic(tctx(t), conv, freshTopic, "archive", "", 0); e != nil {
		t.Fatalf("archive topic: %v", e)
	}
	if topics(a)[0].State != TopicArchived || topics(b)[0].State == TopicArchived {
		t.Fatal("archive scope")
	}
	// A typed agent close is accepted only on a real completed agent turn.
	if e := envelope.CheckTopic(envelope.Inner{V: 2, Topic: freshTopic, TopicDone: true, Kind: "message"}); e == nil {
		t.Fatal("ordinary turn closes a topic")
	}
}
func TestChatTopicDMJourney(t *testing.T) {
	w, conv, _ := dmFiles(t)
	testChatTopicJourney(t, w.alice, w.bob, conv)
}
func TestChatTopicGroupJourney(t *testing.T) {
	w, _, g, _ := groupTurnsFixture(t)
	testChatTopicJourney(t, w.alice, w.bob, g.State.Conv)
}

func TestChatTopicHistoryAndOwnDeviceErasure(t *testing.T) {
	w, conv, _ := dmFiles(t)
	main, err := w.alice.SendConv(tctx(t), conv, ConvOutgoing{Body: "Main stays"})
	if err != nil {
		t.Fatal(err)
	}
	seed, err := w.alice.SendConv(tctx(t), conv, ConvOutgoing{Body: "Topic retained", Topic: "new"})
	if err != nil {
		t.Fatal(err)
	}
	topics, err := w.alice.ChatTopics(conv)
	if err != nil || len(topics) != 1 {
		t.Fatalf("seed topics: %v %v", topics, err)
	}
	id := topics[0].ID
	// Match the two stale own-device badges: 19 and 4 stored incoming
	// copies, all displayed as this person's outgoing turns.
	for i := 1; i < 19; i++ {
		if _, err = w.alice.SendConv(tctx(t), conv, ConvOutgoing{Body: "Another own turn", Topic: id}); err != nil {
			t.Fatal(err)
		}
	}
	other, err := w.alice.SendConv(tctx(t), conv, ConvOutgoing{Body: "Other topic", Topic: "new"})
	if err != nil {
		t.Fatal(err)
	}
	otherTopic := convMsgByID(t, w.alice, conv, other.ID).Topic
	for i := 1; i < 4; i++ {
		if _, err = w.alice.SendConv(tctx(t), conv, ConvOutgoing{Body: "Other own turn", Topic: otherTopic}); err != nil {
			t.Fatal(err)
		}
	}
	if _, err = w.alice.ChangeChatTopic(tctx(t), conv, id, "done", "", 19); err != nil {
		t.Fatal(err)
	}
	original, err := w.alice.ConversationMessages(conv)
	if err != nil {
		t.Fatal(err)
	}
	// Storage time may differ from the signed time; retained topics must
	// preserve their causal/lifecycle timestamps across a history snapshot.
	if _, err = w.alice.store.db.Exec(`UPDATE outbox SET created_at=created_at+60 WHERE conv=? AND topic IS NOT NULL`, conv); err != nil {
		t.Fatal(err)
	}
	// What converges is checked here, not the pace: catch-up pages following
	// their cost have their own tests (historypacing_test.go). Under -race a
	// cost-paced start sent these 25 rows as ~11 one-to-three-row archive
	// rounds, each with its rest, past the 15 s wait (CI client-6).
	turnsByHand(w.alice)
	phone := linked(t, w.alice)
	convergenceStarted, converged := time.Now(), false
	var observed []ThreadSummary
	var observedErr error
	defer func() {
		if !t.Failed() || converged {
			return
		}
		t.Logf("phase=closed-linked-topic elapsed=%v topics=%d read_error=%t", time.Since(convergenceStarted), len(observed), observedErr != nil)
		for _, topic := range observed {
			if topic.ID == id || topic.ID == otherTopic {
				t.Logf("closed_topic=%t state=%s count=%d unread=%d", topic.ID == id, topic.State, topic.Count, topic.Unread)
			}
		}
		// Failure-only scalar reads have a separate bounded diagnostic budget.
		// They neither wait for convergence nor retry a business operation.
		ctx, cancel := context.WithTimeout(context.Background(), time.Second)
		defer cancel()
		var jobs, retained, done, failed, pos int
		e := phone.store.db.QueryRowContext(ctx, `SELECT count(*),coalesce(sum(retained),0),coalesce(sum(done),0),coalesce(sum(error<>''),0),coalesce(max(pos),0) FROM history_archive_jobs`).Scan(&jobs, &retained, &done, &failed, &pos)
		t.Logf("linked archive: jobs=%d retained=%d done=%d failed=%d max_pos=%d read_error=%t", jobs, retained, done, failed, pos, e != nil)
		var donorJobs, donorDone int
		e = w.alice.store.db.QueryRowContext(ctx, `SELECT count(*),coalesce(sum(state='done'),0) FROM history_jobs WHERE device=?`, phone.Address).Scan(&donorJobs, &donorDone)
		t.Logf("donor history: jobs=%d done=%d read_error=%t", donorJobs, donorDone, e != nil)
	}()
	eventually(t, "closed topic on linked device", func() bool {
		ts, e := phone.ChatTopics(conv)
		observed, observedErr = ts, e
		if e != nil || len(ts) != 2 {
			return false
		}
		counts := map[string]int{}
		for _, topic := range ts {
			if topic.ID == id && topic.State != TopicDone {
				return false
			}
			counts[topic.ID] = topic.Count
		}
		return counts[id] == 19 && counts[otherTopic] == 4
	})
	converged = true
	retained, err := phone.ConversationMessages(conv)
	if err != nil {
		t.Fatal(err)
	}
	for _, want := range original {
		if want.Topic == "" {
			continue
		}
		found := false
		for _, got := range retained {
			if got.LID == want.LID {
				found = true
				if got.Dir != "out" || got.Via != w.alice.Address {
					t.Fatalf("own-device history is not outgoing: %+v", got)
				}
				if got.Sent != want.Sent || got.Topic != want.Topic || !reflect.DeepEqual(got.TopicEvent, want.TopicEvent) {
					t.Fatalf("retained topic differs: got %+v want %+v", got, want)
				}
			}
		}
		if !found {
			t.Fatalf("missing retained turn %s", want.LID)
		}
	}
	assertUnread := func(want map[string]int) {
		t.Helper()
		ts, e := phone.ChatTopics(conv)
		if e != nil {
			t.Fatal(e)
		}
		got := map[string]int{}
		for _, topic := range ts {
			got[topic.ID] = topic.Unread
		}
		if !reflect.DeepEqual(got, want) {
			t.Errorf("linked topic unread: got %v, want %v", got, want)
		}
	}
	assertUnread(map[string]int{id: 0, otherTopic: 0})
	// Genuine incoming turns remain unread. An exact read on one device
	// clears only that turn on the linked reader, not the newer unseen one.
	for _, body := range []string{"Read this foreign turn", "New unseen foreign turn"} {
		if _, err = w.bob.SendConv(tctx(t), conv, ConvOutgoing{Body: body, Topic: id}); err != nil {
			t.Fatal(err)
		}
	}
	eventually(t, "foreign turns reach both own devices", func() bool {
		_, a := convMsg(t, w.alice, conv, func(m ConvMessage) bool { return m.From == w.bob.Address && m.Topic == id })
		_, p := convMsg(t, phone, conv, func(m ConvMessage) bool { return m.From == w.bob.Address && m.Topic == id })
		return a == 2 && p == 2
	})
	assertUnread(map[string]int{id: 2, otherTopic: 0})
	readID, _ := readState(t, w.alice, conv, "Read this foreign turn")
	if err = w.alice.MarkRead([]string{readID}); err != nil {
		t.Fatal(err)
	}
	eventually(t, "exact topic read reaches linked device", func() bool {
		_, read := readState(t, phone, conv, "Read this foreign turn")
		return read
	})
	if _, read := readState(t, phone, conv, "New unseen foreign turn"); read {
		t.Fatal("new unseen foreign turn marked read")
	}
	assertUnread(map[string]int{id: 1, otherTopic: 0})
	if _, err = w.alice.ChangeChatTopic(tctx(t), conv, id, "delete", "", 0); err != nil {
		t.Fatal(err)
	}
	eventually(t, "erased on own linked device", func() bool {
		msgs, e := phone.ConversationMessages(conv)
		return e == nil && len(msgs) == 5 && msgs[0].LID == main.LID
	})
	eventually(t, "other person retains topic", func() bool {
		_, n := convMsg(t, w.bob, conv, func(m ConvMessage) bool { return m.LID == seed.LID })
		return n == 1
	})
}

func TestChatTopicOwnAgentAnswerUnread(t *testing.T) {
	stub := installAgentStub(t)
	w, conv, _ := dmFiles(t)
	setResponder(t, w.alice, "agentstub", stub.dir, time.Minute)
	p, err := w.alice.InviteAgent(tctx(t), conv, w.alice.Address, nil, nil, "")
	if err != nil || !p.Claimable() {
		t.Fatalf("own agent: %+v %v", p, err)
	}
	q, err := w.alice.AskAgentInTopic(tctx(t), p.PID, envelope.KindQuestion, "Own agent topic", "new", nil)
	if err != nil {
		t.Fatal(err)
	}
	answer := replyAt(t, w.alice, conv, q.ID)
	phone := linked(t, w.alice)
	eventually(t, "own agent answer reaches linked device", func() bool {
		m, n := convMsg(t, phone, conv, func(m ConvMessage) bool { return m.LID == answer.LID })
		return n == 1 && m.VerifiedAgent
	})
	m, _ := convMsg(t, phone, conv, func(m ConvMessage) bool { return m.LID == answer.LID })
	if m.Kind != envelope.KindAnswer || m.Dir != "out" || m.Via != w.alice.Address {
		t.Fatalf("own agent answer direction: %+v", m)
	}
	topics, err := phone.ChatTopics(conv)
	if err != nil || len(topics) != 1 || topics[0].Count != 2 || topics[0].Unread != 0 {
		t.Fatalf("own agent topic unread: %+v %v", topics, err)
	}
}

// Topic metadata participates in logical-copy and selected-history commitments.
func TestChatTopicContentCommitment(t *testing.T) {
	in := envelope.Inner{V: 2, Conv: "chat", LID: "turn", Kind: envelope.KindMessage, Body: "unchanged"}
	base := contentHash(in)
	in.Topic = "flow"
	topic := contentHash(in)
	if topic == base {
		t.Fatal("topic not committed")
	}
	in.TopicEvent = &envelope.TopicEvent{Action: "done", Seen: []string{"turn"}}
	marked := contentHash(in)
	if marked == topic {
		t.Fatal("shared mark not committed")
	}
	in.TopicEvent.Seen = []string{"other"}
	if contentHash(in) == marked {
		t.Fatal("seen set not committed")
	}
	in.TopicEvent = nil
	in.Kind = envelope.KindAnswer
	in.Status = envelope.StatusDone
	answer := contentHash(in)
	in.TopicDone = true
	if contentHash(in) == answer {
		t.Fatal("explicit close not committed")
	}
}

func TestChatTopicGroupAgentReply(t *testing.T) {
	stub := installAgentStub(t)
	w, carol, packet, _ := groupTurnsFixture(t)
	setResponder(t, w.bob, "agentstub", stub.dir, 60*time.Second)
	conv := packet.State.Conv
	p := p6Member(t, w.alice, w.bob, conv)
	eventually(t, "third member holds group membership", func() bool { return stateAt(t, carol, p.PID).Claimable() })
	ask := func(topic string) ConvMessage {
		q, e := carol.AskAgentInTopic(tctx(t), p.PID, envelope.KindQuestion, "Please check this topic.", topic, nil)
		if e != nil {
			t.Fatal(e)
		}
		waitState(t, w.bob, q.LID, stateAwaiting)
		if e = w.bob.Accept(q.LID); e != nil {
			t.Fatal(e)
		}
		return replyAt(t, carol, conv, q.LID)
	}
	ordinary := ask("new")
	if ordinary.Topic == "" || ordinary.TopicDone {
		t.Fatalf("ordinary group reply: %+v", ordinary)
	}
	topics, e := carol.ChatTopics(conv)
	if e != nil || len(topics) != 1 || topics[0].State != TopicActive || topics[0].Pending {
		t.Fatalf("group topic: %+v %v", topics, e)
	}
	stub.mode("closed")
	done := ask(ordinary.Topic)
	if done.Topic != ordinary.Topic || !done.TopicDone {
		t.Fatalf("closed group reply: %+v", done)
	}
	topics, e = carol.ChatTopics(conv)
	if e != nil || len(topics) != 1 || topics[0].State != TopicDone || topics[0].DoneBy != DoneByAgent {
		t.Fatalf("finished group topic: %+v %v", topics, e)
	}
}

func TestChatMainPreferencesAndExactErasure(t *testing.T) {
	w, conv, _ := dmFiles(t)
	a := w.alice
	ctx := tctx(t)
	send := func(m ConvOutgoing) ConvMessage {
		t.Helper()
		r, err := a.SendConv(ctx, conv, m)
		if err != nil {
			t.Fatal(err)
		}
		return convMsgByID(t, a, conv, r.ID)
	}
	first := send(ConvOutgoing{Body: "Main original"})
	reply := send(ConvOutgoing{Body: "Main reply", ReplyTo: first.LID})
	seed := send(ConvOutgoing{Body: "Promoted seed"})
	child := send(ConvOutgoing{Body: "Promoted child", ReplyTo: seed.LID})
	if _, err := a.ChangeChatTopic(ctx, conv, seed.LID, "create", "", 0); err != nil {
		t.Fatal(err)
	}
	native := send(ConvOutgoing{Body: "Native topic", Topic: "new"})
	summary := func() *ThreadSummary {
		t.Helper()
		msgs, err := a.ConversationMessages(conv)
		if err != nil {
			t.Fatal(err)
		}
		v, err := a.ChatMainTopicForMessages(conv, msgs)
		if err != nil {
			t.Fatal(err)
		}
		return v
	}
	change := func(what, title string, count int) {
		t.Helper()
		if _, err := a.ChangeChatMainTopic(ctx, conv, what, title, count); err != nil {
			t.Fatal(err)
		}
	}
	if v := summary(); v == nil || v.ID != "" || v.Count != 2 {
		t.Fatalf("main: %+v", v)
	}
	change("rename", "Private Main", 2)
	if v := summary(); v.Title != "Private Main" || !v.Renamed {
		t.Fatalf("renamed: %+v", v)
	}
	third := send(ConvOutgoing{Body: "New Main message"})
	change("archive", "", 2)
	if v := summary(); v.State != TopicActive || v.Count != 3 {
		t.Fatalf("stale archive: %+v", v)
	}
	before, err := a.ConversationMessages(conv)
	if err != nil {
		t.Fatal(err)
	}
	change("archive", "", 3)
	if v := summary(); v.State != TopicArchived {
		t.Fatalf("archive: %+v", v)
	}
	change("reopen", "", 3)
	if v := summary(); v.State != TopicActive {
		t.Fatalf("reopen: %+v", v)
	}
	automatic := summary().AutoTitle
	change("rename", "", 3)
	if v := summary(); v.Title != automatic || v.Renamed {
		t.Fatalf("reset: %+v", v)
	}
	after, err := a.ConversationMessages(conv)
	if err != nil {
		t.Fatal(err)
	}
	if len(before) != len(after) || !reflect.DeepEqual(ChatTopicAssignments(before), ChatTopicAssignments(after)) {
		t.Fatal("private preferences created public turns or assignments")
	}
	for _, what := range []string{"done", "create"} {
		if _, err := a.ChangeChatMainTopic(ctx, conv, what, "", 0); err == nil {
			t.Fatalf("root allowed %s", what)
		}
	}
	change("archive", "", 3)
	change("delete", "", 3)
	if v := summary(); v != nil {
		t.Fatalf("deleted main: %+v", v)
	}
	rows, err := a.store.db.Query(`SELECT key,lid FROM conv_erased WHERE conv=?`, conv)
	if err != nil {
		t.Fatal(err)
	}
	erased := map[string]string{}
	for rows.Next() {
		var key, lid string
		if err := rows.Scan(&key, &lid); err != nil {
			t.Fatal(err)
		}
		erased[lid] = key
	}
	if err := rows.Err(); err != nil {
		t.Fatal(err)
	}
	rows.Close()
	if !reflect.DeepEqual(erased, map[string]string{first.LID: a.Self().Fingerprint(), reply.LID: a.Self().Fingerprint(), third.LID: a.Self().Fingerprint()}) {
		t.Fatalf("erased wrong turns: %v", erased)
	}
	for _, m := range []ConvMessage{seed, child, native} {
		if got := convMsgByID(t, a, conv, m.ID); got.Body != m.Body {
			t.Fatalf("sibling changed: %+v", got)
		}
	}
	if _, _, ok, err := a.store.conversation(conv); err != nil || !ok {
		t.Fatalf("root changed: %v %v", ok, err)
	}
	topics, err := a.ChatTopics(conv)
	if err != nil || len(topics) != 2 {
		t.Fatalf("native siblings: %+v %v", topics, err)
	}
	send(ConvOutgoing{Body: "A new Main after deletion"})
	if v := summary(); v == nil || v.Count != 1 || v.State != TopicActive {
		t.Fatalf("new Main hidden by deleted archive: %+v", v)
	}
}

func TestChatDepthsKeepAliasesCyclesAndInput(t *testing.T) {
	msgs := []ConvMessage{
		{LID: "a", ID: "a1", Copies: []ConvCopy{{ID: "a2"}}},
		{LID: "b", ID: "b1", ReplyTo: "a2"},
		{LID: "c", ID: "c1", ReplyTo: "b1"},
		{LID: "d", ID: "d1", ReplyTo: "e"},
		{LID: "e", ID: "e1", ReplyTo: "d"},
		{LID: "f", ID: "f1", ReplyTo: "absent"},
	}
	depths := chatDepths(msgs)
	want := map[string]int{"a": 0, "b": 1, "c": 2, "d": 2, "e": 1, "f": 0}
	if !reflect.DeepEqual(depths, want) || msgs[1].ReplyTo != "a2" {
		t.Fatalf("depths %v, reply %q", depths, msgs[1].ReplyTo)
	}
	if alias := replyAliases(msgs[:1]); alias != nil {
		t.Fatal("no reply in the page requires alias resolution")
	}
}

// MEL-952: the list places a chat by its newest turn's own time. A late
// arrival does not move it up, and a clock ahead of ours counts from arrival.
func TestChatActivityFollowsSignedSend(t *testing.T) {
	for name, c := range map[string]struct {
		shown []ConvMessage
		want  int64
	}{
		"late arrival":       {[]ConvMessage{{Dir: "in", Sent: 60, At: 240}}, 60},
		"clock ahead":        {[]ConvMessage{{Dir: "in", Sent: 9000, At: 300}}, 300},
		"after clock ahead":  {[]ConvMessage{{Dir: "out", Sent: 420, At: 420}, {Dir: "in", Sent: 9000, At: 300}}, 420},
		"local queued send":  {[]ConvMessage{{Dir: "out", Sent: 500, At: 100}}, 100},
		"own linked device":  {[]ConvMessage{{Dir: "out", Via: "self/phone", Sent: 80, At: 200}}, 80},
		"nothing shown here": {nil, 0},
	} {
		if got := ChatActivity(c.shown); got != c.want {
			t.Errorf("%s: activity %d, want %d", name, got, c.want)
		}
	}
}
