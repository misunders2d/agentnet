package client

import (
	"strings"
	"testing"
	"time"

	"github.com/misunders2d/agentnet/internal/envelope"
)

// denialLeaks are the host details the stub's denial report carries
// (installStub "nativedeny"): a coworker's chat never shows any of them.
var denialLeaks = []string{"Bash", "id_ed25519", "TOKEN-SECRET-42", "Deploy report"}

// askDenied asks host's own agent in conv a question its harness ends with
// a native permission denial and its final report, and returns the job.
func askDenied(t *testing.T, host *Agent, conv string, stops ...func()) string {
	t.Helper()
	p := p6Member(t, host, host, conv)
	for _, stop := range stops {
		stop()
	}
	q, err := host.AskAgent(tctx(t), p.PID, envelope.KindQuestion, "deploy the release")
	if err != nil {
		t.Fatal(err)
	}
	var id string
	if err := host.store.db.QueryRow(`SELECT id FROM inbox WHERE lid=? AND local=1`, q.LID).Scan(&id); err != nil {
		t.Fatal(err)
	}
	if !host.runNext(tctx(t), nil) {
		t.Fatal("worker did not claim the request")
	}
	if got := jobState(t, host, id); got != stateNeedHuman {
		t.Fatalf("denied run ended %s", got)
	}
	return id
}

// replyBodies are the needs-you chat replies host stored to send in conv.
func replyBodies(t *testing.T, host *Agent, conv string) []string {
	t.Helper()
	rows, err := host.store.db.Query(`SELECT DISTINCT body FROM outbox WHERE conv=? AND status=?`, conv, envelope.StatusNeedsHuman)
	if err != nil {
		t.Fatal(err)
	}
	defer rows.Close()
	var out []string
	for rows.Next() {
		var b string
		if err := rows.Scan(&b); err != nil {
			t.Fatal(err)
		}
		out = append(out, b)
	}
	if len(out) == 0 {
		t.Fatal("no needs-you reply was posted")
	}
	return out
}

// v0.11.28 review P0: a Claude denial's notice and final report can quote
// denied commands, paths or secrets. In a chat with anyone but the owner
// the chat gets only a fixed line while the owner keeps the full notice
// (inbox.detail, the owner-only review notice); in the owner's own room the
// owner gets it all in the chat (the Contabo incident's fix).
func TestClaudeStreamDenialChatPrivacy(t *testing.T) {
	t.Run("coworkers", func(t *testing.T) {
		st := installStub(t, "nativedeny")
		w, _, packet, stops := groupTurnsFixture(t)
		conv := packet.State.Conv
		setResponder(t, w.alice, "stub", st.dir, time.Minute)
		if w.alice.ownerOnlyConv(conv) {
			t.Fatal("a group with other people counted as owner-only")
		}
		phone := linked(t, w.alice) // the owner's other device, for the review notice below
		var stopAll []func()
		for _, stop := range stops {
			stopAll = append(stopAll, stop)
		}
		id := askDenied(t, w.alice, conv, stopAll...)
		for _, body := range replyBodies(t, w.alice, conv) {
			if !strings.Contains(body, nativeWaitChatLine) {
				t.Fatalf("chat reply is not the fixed line: %q", body)
			}
			for _, leak := range denialLeaks {
				if strings.Contains(body, leak) {
					t.Fatalf("chat reply leaked %q: %q", leak, body)
				}
			}
		}
		detail := inboxDetail(t, w.alice, id)
		for _, want := range []string{nativeStatusPrefix + "Your Claude permission setup denied", "(denied: Bash)", "TOKEN-SECRET-42"} {
			if !strings.Contains(detail, want) {
				t.Fatalf("owner's detail lost %q: %q", want, detail)
			}
		}
		// The chat had only the fixed line, so the owner's other device is
		// still sent the full notice privately (not "already in the chat").
		// A non-owner steward granted on the host must NOT receive native
		// denial details in their encrypted review notice.
		if _, err := w.alice.GrantOperatorPerson(tctx(t), w.bob.Address); err != nil {
			t.Fatal(err)
		}
		w.alice.sendReviewNotice(tctx(t))
		var notice string
		if err := w.alice.store.db.QueryRow(`SELECT coalesce(max(body),'') FROM outbox WHERE recipient=? AND status=?`, phone.Address, envelope.StatusReviewNotice).Scan(&notice); err != nil {
			t.Fatal(err)
		}
		if !strings.Contains(notice, "TOKEN-SECRET-42") || !strings.Contains(notice, id) {
			t.Fatalf("owner's device was not sent the full notice: %q", notice)
		}
		var stewardNotice string
		if err := w.alice.store.db.QueryRow(`SELECT coalesce(max(body),'') FROM outbox WHERE recipient=? AND status=?`, w.bob.Address, envelope.StatusReviewNotice).Scan(&stewardNotice); err != nil {
			t.Fatal(err)
		}
		if stewardNotice == "" {
			t.Fatal("steward was not sent a review notice")
		}
		for _, leak := range denialLeaks {
			if strings.Contains(stewardNotice, leak) {
				t.Fatalf("steward review notice leaked %q: %q", leak, stewardNotice)
			}
		}
	})
	t.Run("owner-only-race-fallback", func(t *testing.T) {
		st := installStub(t, "nativedeny")
		w, _, packet, stops := groupTurnsFixture(t)
		conv := packet.State.Conv
		setResponder(t, w.alice, "stub", st.dir, time.Minute)
		phone := linked(t, w.alice)
		publishGroupFixtureCaps(t, phone, true)
		room, err := w.alice.MyAgentsRoom(tctx(t))
		if err != nil {
			t.Fatal(err)
		}
		tx, err := w.alice.store.db.Begin()
		if err != nil {
			t.Fatal(err)
		}
		// Atomic delivery guard accepts owner-only copies and rejects any copy
		// addressed to a non-owner device (e.g. a member who joined mid-send).
		if !w.alice.ownerOnlyDeliveryIn(tx, room, []outCopy{{env: envelope.Envelope{To: phone.Address}}}) {
			tx.Rollback()
			t.Fatal("ownerOnlyDeliveryIn rejected owner's own device")
		}
		if w.alice.ownerOnlyDeliveryIn(tx, room, []outCopy{{env: envelope.Envelope{To: w.bob.Address}}}) {
			tx.Rollback()
			t.Fatal("ownerOnlyDeliveryIn allowed a non-owner recipient copy")
		}
		tx.Rollback()
		// Simulate the exact race: ownerOnly=true enters postAgentNeedsHuman,
		// but by commit time conv includes a non-owner member (Bob). The atomic
		// beforeStore check must reject full denial text and fall back to the
		// neutral fixed line so nothing private is stored for Bob.
		p := p6Member(t, w.alice, w.alice, conv)
		for _, stop := range stops {
			stop()
		}
		q, err := w.alice.AskAgent(tctx(t), p.PID, envelope.KindQuestion, "deploy the release")
		if err != nil {
			t.Fatal(err)
		}
		var id string
		if err := w.alice.store.db.QueryRow(`SELECT id FROM inbox WHERE lid=? AND local=1`, q.LID).Scan(&id); err != nil {
			t.Fatal(err)
		}
		j, found, _, _, err := w.alice.store.claimAgentPage("stub", w.alice.Address, w.alice.Self().Fingerprint(), 0, 10)
		if err != nil || !found || j.ID != id {
			t.Fatalf("claimAgentPage: found=%v id=%q want=%q err=%v", found, j.ID, id, err)
		}
		resp := &Responder{Harness: "stub"}
		secretNotice := nativeStatusPrefix + "Your Claude permission setup denied (denied: Bash).\n\nDeploy report TOKEN-SECRET-42"
		w.alice.postAgentNeedsHuman(tctx(t), j, resp, secretNotice, secretNotice, "neutral", nil, true)
		if got := jobState(t, w.alice, id); got != stateNeedHuman {
			t.Fatalf("race fallback ended %s (detail=%q)", got, inboxDetail(t, w.alice, id))
		}
		for _, body := range replyBodies(t, w.alice, conv) {
			if !strings.Contains(body, nativeWaitChatLine) {
				t.Fatalf("race fallback did not post fixed line: %q", body)
			}
			for _, leak := range denialLeaks {
				if strings.Contains(body, leak) {
					t.Fatalf("race fallback leaked %q: %q", leak, body)
				}
			}
		}
		if detail := inboxDetail(t, w.alice, id); !strings.Contains(detail, "TOKEN-SECRET-42") {
			t.Fatalf("race fallback lost owner detail: %q", detail)
		}
	})
	t.Run("owner-only", func(t *testing.T) {
		st := installStub(t, "nativedeny")
		w := newWorld(t, "")
		persons(t, w.alice)
		stop := runAgent(t, w.alice)
		phone := linked(t, w.alice)
		publishGroupFixtureCaps(t, w.alice, true)
		publishGroupFixtureCaps(t, phone, true)
		setResponder(t, w.alice, "stub", st.dir, time.Minute)
		room, err := w.alice.MyAgentsRoom(tctx(t))
		if err != nil {
			t.Fatal(err)
		}
		if !w.alice.ownerOnlyConv(room) {
			t.Fatal("the owner's own room did not count as owner-only")
		}
		id := askDenied(t, w.alice, room, stop)
		var full bool
		for _, body := range replyBodies(t, w.alice, room) {
			full = full || strings.Contains(body, "TOKEN-SECRET-42") && strings.Contains(body, "(denied: Bash)")
			if strings.Contains(body, nativeWaitChatLine) {
				t.Fatalf("owner-only chat got only the fixed line: %q", body)
			}
		}
		if !full {
			t.Fatal("owner did not get the full denial report in their own room")
		}
		if detail := inboxDetail(t, w.alice, id); !strings.Contains(detail, "TOKEN-SECRET-42") {
			t.Fatalf("owner's detail lost the report: %q", detail)
		}
	})
}

func inboxDetail(t *testing.T, a *Agent, id string) string {
	t.Helper()
	var detail string
	if err := a.store.db.QueryRow(`SELECT coalesce(detail,'') FROM inbox WHERE id=?`, id).Scan(&detail); err != nil {
		t.Fatal(err)
	}
	return detail
}
