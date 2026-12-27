package client

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"path/filepath"
	"strings"
	"sync"
	"syscall"
	"testing"
	"time"

	"github.com/misunders2d/agentnet/internal/envelope"
	"github.com/misunders2d/agentnet/internal/protocol"
	"github.com/misunders2d/agentnet/internal/sqlitedb"
)

// answerRT answers matching Hub requests itself (a status and a body), as a
// Hub that misbehaves for one path would; others pass through.
type answerRT struct {
	base http.RoundTripper
	mu   *sync.Mutex
	path *string // the path part answered here ("" passes everything)
	code int
	body string
}

func (rt answerRT) RoundTrip(r *http.Request) (*http.Response, error) {
	rt.mu.Lock()
	path := *rt.path
	rt.mu.Unlock()
	if path == "" || r.Method != "GET" || !strings.Contains(r.URL.Path, path) {
		return rt.base.RoundTrip(r)
	}
	return &http.Response{StatusCode: rt.code, Status: http.StatusText(rt.code), Header: http.Header{"Content-Type": {"application/json"}},
		Body: io.NopCloser(strings.NewReader(rt.body)), Request: r}, nil
}

// answerHub makes a's Hub answer GET requests whose path contains the part
// set with the returned function with code and body ("" stops it).
func answerHub(a *Agent, code int, body string) func(string) {
	var mu sync.Mutex
	path := ""
	a.hub.http.Transport = answerRT{a.hub.http.Transport, &mu, &path, code, body}
	return func(p string) {
		mu.Lock()
		path = p
		mu.Unlock()
	}
}

// dmToFresh is a DM from bob to carol, a device that has pinned no person
// yet and whose daemon is stopped: turns are handed to it directly, as its
// push stream would.
func dmToFresh(t *testing.T) (w *world, carol *Agent, turn func(string) envelope.Envelope) {
	t.Helper()
	w = newWorld(t, "")
	runAgent(t, w.bob)
	carol = mustJoin(t, filepath.Join(t.TempDir(), "carol"), w.aliceInvites("carol"), "desk")
	stopCarol := runAgent(t, carol)
	persons(t, w.bob, carol)
	conv := newDM(t, w.bob, carol)
	stopCarol()
	if _, pinned, _ := carol.store.personByAddress(w.bob.Address); pinned {
		t.Fatal("carol pinned bob's person before any turn")
	}
	_, root := rootOf(t, w.bob, conv)
	return w, carol, func(body string) envelope.Envelope {
		return craft(t, w.bob, carol, envelope.Inner{Kind: envelope.KindMessage, Body: body, Conv: conv, Root: root, LID: protocol.NewID(), Origin: envelope.OriginUI})
	}
}

// Receiving treats only typed failures as transient: a plain error (a failed
// check, a record this program cannot read) fails the same way again.
func TestTransientIsTyped(t *testing.T) {
	for _, c := range []struct {
		err  error
		want bool
	}{
		{errors.New("invalid topic action"), false},
		{errors.New("database or disk is full"), false},
		{fmt.Errorf("storing: %w", syscall.ENOSPC), true},
		{fmt.Errorf("%w: a step", errPersonRecord), false},
		{&HubError{Status: 404}, false},
		{&HubError{Status: 503}, true},
		{&HubError{Status: http.StatusTooManyRequests}, true},
		{&HubError{Status: http.StatusUpgradeRequired, Msg: "update_required"}, true},
		{&url.Error{Op: "Get", URL: "https://hub", Err: errInjected}, true},
		{fmt.Errorf("asking: %w", context.DeadlineExceeded), true},
		{errors.Join(errPermanent, &HubError{Status: 503}), false},
		{nil, false},
	} {
		if got := transient(c.err); got != c.want {
			t.Errorf("transient(%v) = %v", c.err, got)
		}
	}
}

// RS-1/FLOOD-5: an admission error that is neither a hold nor transient
// (here the Hub's answer for the sender's person is unreadable) holds the
// message for pending proof with a quarantined receipt; it never ends the
// push stream, which would bring the same message back first forever.
func TestAdmissionErrorIsHeldNotStreamEnding(t *testing.T) {
	w, carol, turn := dmToFresh(t)
	answer := answerHub(carol, http.StatusOK, "<html>not the Hub</html>")
	_, name, _ := protocol.SplitAddress(w.bob.Address)
	answer("/" + name + "/profile")
	env := turn("an unreadable profile answer")
	raw, _ := json.Marshal(env)
	healthy, err := readStream(strings.NewReader("event: message\ndata: "+string(raw)+"\n\nevent: ping\ndata: {}\n\n"), nil, func(ev, data string) error { return carol.dispatch(tctx(t), ev, data) }, nil)
	if !healthy || err != io.EOF {
		t.Fatalf("the stream ended on an admission error: healthy %v, %v", healthy, err)
	}
	if r := heldReason(t, carol, env.ID); r != reasonProof {
		t.Fatalf("held as %q", r)
	}
	if s, err := carol.store.disposition(env.ID); err != nil || s != protocol.StateQuarantined {
		t.Fatalf("receipt %q %v", s, err)
	}
	// Proof that comes later admits it (the ordinary proof queue).
	answer("")
	carol.retryProof(tctx(t))
	if !inboxHas(t, carol, env.ID) {
		t.Fatalf("not admitted once its proof came: %s", heldReason(t, carol, env.ID))
	}
	if s, _ := carol.store.disposition(env.ID); s != protocol.StateDelivered {
		t.Fatalf("receipt after admission %q", s)
	}
}

// RS-1: a transient failure leaves a conversation message unacknowledged so
// the Hub pushes it again, but only receiveAttempts times in a row; then it
// is set aside for pending proof instead of blocking everything after it.
func TestTransientAdmissionFailureIsSetAside(t *testing.T) {
	w, carol, turn := dmToFresh(t)
	answer := answerHub(carol, http.StatusServiceUnavailable, `{"error":"busy"}`)
	_, name, _ := protocol.SplitAddress(w.bob.Address)
	answer("/" + name + "/profile")
	env := turn("a busy Hub")
	// A stopping daemon's cancelled request is never counted against a message.
	stopping, cancel := context.WithCancel(context.Background())
	cancel()
	for range receiveAttempts + 1 {
		if err := carol.storeReceived(stopping, env); err == nil {
			t.Fatal("a cancelled admission was set aside")
		}
	}
	for i := 1; i < receiveAttempts; i++ {
		if err := carol.storeReceived(tctx(t), env); err == nil || !transient(err) {
			t.Fatalf("attempt %d: %v", i, err)
		}
		if seen, _ := carol.store.seen(env.ID); seen {
			t.Fatalf("attempt %d: set aside early", i)
		}
	}
	if err := carol.storeReceived(tctx(t), env); err != nil {
		t.Fatalf("attempt %d still ends the stream: %v", receiveAttempts, err)
	}
	if r := heldReason(t, carol, env.ID); r != reasonProof {
		t.Fatalf("set aside as %q", r)
	}
	answer("")
	carol.retryProof(tctx(t))
	if !inboxHas(t, carol, env.ID) {
		t.Fatal("a set-aside message was not admitted once the Hub answered")
	}
}

func TestReceivedRetractionRetriesAfterStorageFailure(t *testing.T) {
	for _, tc := range []struct {
		name     string
		failures int
	}{
		{"relay redelivery", 1},
		{"durable hold", receiveAttempts},
	} {
		t.Run(tc.name, func(t *testing.T) {
			w := newWorld(t, "")
			ctx := tctx(t)
			receiver := w.bob
			original := sealTo(t, w.alice, receiver, envelope.Inner{Kind: envelope.KindMessage, Body: "ordinary text"})
			if err := receiver.accept(ctx, original); err != nil {
				t.Fatal(err)
			}
			receiver.convWork.take()
			deletion := sealTo(t, w.alice, receiver, envelope.Inner{V: envelope.Version3, Kind: envelope.KindMessage,
				Sub: envelope.SubRetraction, Body: `{}`, Ref: &envelope.Ref{ID: original.ID, Fingerprint: w.alice.Self().Fingerprint()}})
			// The relay request budget can expire while local storage is busy.
			ingress := withReaderBudget(withRelayIngress(ctx, deletion.ID), time.Now())
			writeErr := fmt.Errorf("fixture write: %w", syscall.ENOSPC)
			for i := 1; i <= tc.failures && i < receiveAttempts; i++ {
				if err := receiver.admissionFailed(ingress, deletion, writeErr); !errors.Is(err, writeErr) {
					t.Fatalf("attempt %d did not keep relay custody: %v", i, err)
				}
				if seen, err := receiver.store.seen(deletion.ID); err != nil || seen {
					t.Fatalf("attempt %d disposition stored prematurely: %v %v", i, seen, err)
				}
			}
			if tc.failures == receiveAttempts {
				if err := receiver.admissionFailed(ingress, deletion, writeErr); err != nil {
					t.Fatalf("could not set aside deletion: %v", err)
				}
				var raw, reason string
				var relay bool
				want, _ := json.Marshal(deletion)
				if err := receiver.store.db.QueryRow(`SELECT envelope, reason, relay_ingress FROM quarantine WHERE id=?`, deletion.ID).Scan(&raw, &reason, &relay); err != nil || raw != string(want) || reason != reasonProof || !relay {
					t.Fatalf("hold lost ciphertext or provenance: reason=%q relay=%v err=%v", reason, relay, err)
				}
				if state, err := receiver.store.disposition(deletion.ID); err != nil || state != protocol.StateQuarantined {
					t.Fatalf("held receipt: %q %v", state, err)
				}
				receiver.syncByHand(ctx) // scheduled recovery, with storage now writable
			} else {
				if err := receiver.accept(ctx, deletion); err != nil {
					t.Fatal(err)
				}
			}
			// Recovery commits before replay, even after a quarantined receipt.
			if !inboxHas(t, receiver, deletion.ID) || heldReason(t, receiver, deletion.ID) != "" {
				t.Fatal("deletion was not promoted after recovery")
			}
			if err := receiver.accept(ctx, deletion); err != nil {
				t.Fatal(err)
			}
			if state, err := receiver.store.disposition(deletion.ID); err != nil || state != protocol.StateDelivered {
				t.Fatalf("recovered receipt: %q %v", state, err)
			}
			if msg := legacyView(t, receiver, original.ID); !msg.Deleted || msg.Body != "" {
				t.Fatalf("deletion was not applied: %+v", msg)
			}
		})
	}
}

func TestConversationRetractionRetriesWhenRedactionCannotBeStored(t *testing.T) {
	w, carol, conv, _, guest, _ := roomDM(t)
	ctx := tctx(t)
	const original = "ordinary text for the storage fixture"
	sent, err := carol.SendConv(ctx, conv, ConvOutgoing{Body: original})
	if err != nil {
		t.Fatal(err)
	}
	eventually(t, "bob holds the conversation turn", func() bool {
		_, ok := findLID(t, w.bob, conv, sent.LID)
		return ok
	})
	recipient, err := w.bob.Self().Recipient()
	if err != nil {
		t.Fatal(err)
	}
	env, err := envelope.Seal(envelope.Inner{
		V: envelope.Version3, ID: protocol.NewID(), From: carol.Address, To: w.bob.Address, TS: time.Now().Unix(),
		Kind: envelope.KindMessage, Sub: envelope.SubRetraction, Body: `{}`, Conv: conv, LID: protocol.NewID(),
		Ref: &envelope.Ref{ID: sent.LID, Fingerprint: carol.Self().Fingerprint()}, Human: captured(t, carol, guest.PID, guest.PID),
	}, carol.id.Sign, recipient)
	if err != nil {
		t.Fatal(err)
	}
	// Cap only this fixture database. Force a typed SQLite capacity result
	// inside the redaction transaction, with room left for other writes.
	db := w.bob.store.db
	if _, err := db.Exec(`CREATE TABLE write_pressure(body BLOB);
		CREATE TRIGGER fail_fixture_redaction BEFORE UPDATE OF body ON inbox
		WHEN OLD.body = 'ordinary text for the storage fixture'
		BEGIN INSERT INTO write_pressure VALUES(zeroblob(2097152)); END`); err != nil {
		t.Fatal(err)
	}
	var pages int
	if err := db.QueryRow("PRAGMA page_count").Scan(&pages); err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec(fmt.Sprintf("PRAGMA max_page_count = %d", pages+16)); err != nil {
		t.Fatal(err)
	}
	if err := w.bob.storeReceived(ctx, env); !sqlitedb.Full(err) {
		t.Fatalf("expected relay to retain the deletion, got %v", err)
	}
	if seen, err := w.bob.store.seen(env.ID); err != nil || seen {
		t.Fatalf("failed write left a disposition: seen=%v err=%v", seen, err)
	}
	if m, ok := findLID(t, w.bob, conv, sent.LID); !ok || m.Body != original || m.Deleted {
		t.Fatal("failed write changed the original")
	}
	if _, err := db.Exec("DROP TRIGGER fail_fixture_redaction"); err != nil {
		t.Fatal(err)
	}
	if err := w.bob.storeReceived(ctx, env); err != nil {
		t.Fatal(err)
	}
	if state, err := w.bob.store.disposition(env.ID); err != nil || state != protocol.StateDelivered {
		t.Fatalf("committed deletion receipt: %q %v", state, err)
	}
	var body string
	if err := db.QueryRow("SELECT body FROM inbox WHERE conv = ? AND lid = ? AND verified_by = ?", conv, sent.LID, carol.Self().Fingerprint()).Scan(&body); err != nil || body != "" {
		t.Fatalf("redelivery did not redact the stored body: body=%q err=%v", body, err)
	}
}

// updateRequiredBody is the latest-only Hub's refusal of an outdated build.
const updateRequiredBody = `{"error":"update_required","latest":"v0.8.18"}`

// refusedEveryTime admits env at a again and again, more often than
// receiveAttempts, while the Hub refuses this build until it updates: every
// try returns the refusal and nothing is stored, neither a hold nor a receipt.
func refusedEveryTime(t *testing.T, a *Agent, env envelope.Envelope) {
	t.Helper()
	for i := range receiveAttempts + 1 {
		if err := a.storeReceived(tctx(t), env); !refusedUntilUpdate(err) {
			t.Fatalf("try %d: %v", i+1, err)
		}
	}
	if seen, err := a.store.seen(env.ID); err != nil || seen {
		t.Fatalf("stored while refused (held as %q): %v", heldReason(t, a, env.ID), err)
	}
	if s, err := a.store.disposition(env.ID); err == nil {
		t.Fatalf("receipt %q while refused", s)
	}
}

// A device the latest-only Hub refuses with 426 update_required keeps the
// messages it was admitting in the Hub's custody: they are delivered after
// it updates. Before, the refusal was taken for a failure of the message: a
// version 1 message was held as invalid with a quarantined receipt (lost),
// a conversation message held with a false quarantined receipt.
func TestUpdateRequiredDuringAdmissionKeepsCustody(t *testing.T) {
	t.Run("granted question", func(t *testing.T) {
		w, r := p7Person(t)
		if err := w.bob.Approve(r.Person); err != nil {
			t.Fatal(err)
		}
		answer := answerHub(w.bob, http.StatusUpgradeRequired, updateRequiredBody)
		answer("/chain")
		env := sealTo(t, w.alice, w.bob, envelope.Inner{Kind: envelope.KindQuestion, Body: "q"})
		refusedEveryTime(t, w.bob, env)
		answer("") // updated
		if err := w.bob.storeReceived(tctx(t), env); err != nil || !inboxHas(t, w.bob, env.ID) {
			t.Fatalf("not received after the update: %v (held as %q)", err, heldReason(t, w.bob, env.ID))
		}
	})
	t.Run("unpinned sender", func(t *testing.T) {
		w := newWorld(t, "")
		env := sealTo(t, w.alice, w.bob, envelope.Inner{Kind: envelope.KindMessage, Body: "hello"})
		answer := answerHub(w.bob, http.StatusUpgradeRequired, updateRequiredBody)
		answer("/v1/agents/")
		refusedEveryTime(t, w.bob, env)
		answer("")
		if err := w.bob.storeReceived(tctx(t), env); err != nil || !inboxHas(t, w.bob, env.ID) {
			t.Fatalf("not received after the update: %v (held as %q)", err, heldReason(t, w.bob, env.ID))
		}
	})
	t.Run("conversation", func(t *testing.T) {
		w, carol, turn := dmToFresh(t)
		answer := answerHub(carol, http.StatusUpgradeRequired, updateRequiredBody)
		_, name, _ := protocol.SplitAddress(w.bob.Address)
		answer("/" + name + "/profile")
		env := turn("while refused")
		refusedEveryTime(t, carol, env)
		answer("")
		if err := carol.storeReceived(tctx(t), env); err != nil || !inboxHas(t, carol, env.ID) {
			t.Fatalf("not received after the update: %v (held as %q)", err, heldReason(t, carol, env.ID))
		}
	})
}

// FLOOD-5: a DM history copy whose topic event this version does not know
// is held as invalid, as the group path holds it; before, its raw error
// ended the stream and the Hub pushed it again first forever.
func TestDMHistoryUnknownTopicActionIsHeld(t *testing.T) {
	w := newWorld(t, "")
	runAgent(t, w.alice)
	runAgent(t, w.bob)
	persons(t, w.alice, w.bob)
	phone := linked(t, w.alice)
	waitNamedAgentCaps(t, phone)
	conv := newDM(t, w.bob, w.alice)
	sendConv(t, w.bob, conv, ConvOutgoing{Body: "m0"})
	// Bob seals alice's and the phone's copies separately; either may land
	// first, and the history copy below is built from alice's stored root.
	eventually(t, "m0 on alice and the phone", func() bool {
		return len(convBodies(t, w.alice, conv)) == 1 && len(convBodies(t, phone, conv)) == 1
	})
	_, raw := rootOf(t, w.alice, conv)
	item := HistoryItem{V: 1, From: w.bob.Address, FromKey: w.bob.Self().Fingerprint(), ID: protocol.NewID(), LID: protocol.NewID(), TS: time.Now().Unix(),
		Kind: envelope.KindMessage, Body: "future", Origin: envelope.OriginUI, At: time.Now().UnixMilli(),
		Topic: protocol.NewID(), TopicEvent: &envelope.TopicEvent{Action: "archive"}}
	c, err := w.alice.historyCopy(phone.id.Public(phone.Address), conv, raw, item)
	if err != nil {
		t.Fatal(err)
	}
	if err = phone.storeReceived(tctx(t), c.env); err != nil {
		t.Fatalf("a newer topic action ended the stream: %v", err)
	}
	if r := heldReason(t, phone, c.env.ID); r != reasonInvalid {
		t.Fatalf("held as %q", r)
	}
}

// RS-1 (group): a group turn whose admission refreshes every member's
// person record, while one other member is frozen on the reader, waits for
// proof; before, errPersonConflict ended the reader's stream for good.
func TestGroupTurnWithFrozenOtherMemberIsHeld(t *testing.T) {
	w, carol, p, stops := groupTurnsFixture(t)
	stops[w.bob]()
	freeze(t, w.bob, carol)
	sent, err := w.alice.SendConv(tctx(t), p.State.Conv, ConvOutgoing{Body: "while carol is frozen at bob"})
	if err != nil {
		t.Fatal(err)
	}
	var id string
	for _, c := range sent.Copies {
		if c.To == w.bob.Address {
			id = c.ID
		}
	}
	if id == "" {
		t.Fatalf("no copy for bob: %+v", sent.Copies)
	}
	env := groupTurnEnvelope(t, w.alice, id)
	if err := w.bob.storeReceived(tctx(t), env); err != nil {
		t.Fatalf("a frozen other member ended the stream: %v", err)
	}
	if r := heldReason(t, w.bob, env.ID); r != reasonProof {
		t.Fatalf("held as %q", r)
	}
}

// RS-3: new evidence never moves the look at held messages back to the
// first row. With a look started by evidence before every page (as members
// pushes and wakes do), a held message past the first pages is still
// looked at and admitted once its proof is here.
func TestHeldLookReachesRowsPastFirstPage(t *testing.T) {
	w, carol, turn := dmToFresh(t)
	// Messages that stay held, before the one whose proof will come.
	filler := turn("filler")
	raw, _ := json.Marshal(filler)
	for i := range 2*proofPage + 10 {
		if _, err := carol.store.db.Exec(`INSERT INTO quarantine(id, sender, reason, envelope, received_at) VALUES(?, ?, ?, ?, ?)`,
			protocol.NewID(), w.bob.Address, reasonProof, strings.Replace(string(raw), filler.ID, protocol.NewID(), 1), 1000+i); err != nil {
			t.Fatal(err)
		}
	}
	answer := answerHub(carol, http.StatusNotFound, `{"error":"no person"}`)
	_, name, _ := protocol.SplitAddress(w.bob.Address)
	answer("/" + name + "/profile")
	env := turn("held past the first pages")
	if err := carol.storeReceived(tctx(t), env); err != nil || heldReason(t, carol, env.ID) != reasonProof {
		t.Fatalf("not held for proof: %v %q", err, heldReason(t, carol, env.ID))
	}
	answer("")
	for range 6 {
		carol.convWork.due(convRetry) // evidence before every page
		carol.convSyncByHand(tctx(t))
		if inboxHas(t, carol, env.ID) {
			return
		}
	}
	t.Fatal("a held message past the first page was never looked at again")
}

// RS-3: the look at held messages keeps its place across a restart, and
// evidence during it adds one more full look once it ends.
func TestHeldLookIsKept(t *testing.T) {
	w := newWorld(t, "")
	a := w.alice
	env := sealTo(t, w.bob, a, envelope.Inner{Kind: envelope.KindMessage, Body: "x"})
	raw, _ := json.Marshal(env)
	for i := range proofPage + 5 {
		if _, err := a.store.db.Exec(`INSERT INTO quarantine(id, sender, reason, envelope, received_at) VALUES(?, ?, ?, ?, ?)`,
			protocol.NewID(), w.bob.Address, reasonProof, string(raw), 1000+i); err != nil {
			t.Fatal(err)
		}
	}
	if !a.retryProof(tctx(t)) {
		t.Fatal("one page of more")
	}
	a.heldEvidence()
	reopened, err := Open(a.home)
	if err != nil {
		t.Fatal(err)
	}
	defer reopened.Close()
	reopened.convWork.mu.Lock()
	l := reopened.heldLookNow()
	reopened.convWork.mu.Unlock()
	if l.pos() == (heldPos{}) || !l.Again {
		t.Fatalf("a restart lost the look's place: %+v", l)
	}
	if !reopened.retryProof(tctx(t)) {
		t.Fatal("the end of a look with evidence during it did not start another")
	}
	reopened.convWork.mu.Lock()
	l = reopened.heldLookNow()
	reopened.convWork.mu.Unlock()
	if l != (heldLook{}) {
		t.Fatalf("the next look does not start at the first row: %+v", l)
	}
}

// RS-3: a wake the daemon sends itself for its own work (a job ready,
// history copies queued) is no evidence for held messages; a wake from
// another process still is.
func TestDaemonSelfWakeStartsNoHeldLook(t *testing.T) {
	w := newWorld(t, "")
	a := w.alice
	a.statusLive.Store(true) // as while statusLoop runs: a wake does not wake again
	stop, err := a.startWorker(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	defer stop()
	a.convWork.take()
	a.store.onJobReady() // the daemon's own work
	eventually(t, "the self-wake served", func() bool { return a.convWork.bits.Load()&convHistory != 0 })
	if a.convWork.take()&convRetry != 0 {
		t.Fatal("the daemon's own wake started another look at held messages")
	}
	cli, err := Open(a.home) // another process on this home, like the CLI
	if err != nil {
		t.Fatal(err)
	}
	defer cli.Close()
	cli.store.onJobReady()
	eventually(t, "another process's wake", func() bool { return a.convWork.bits.Load()&convRetry != 0 })
	// Every assistant's hook wakes the daemon. One that stored nothing a proof
	// reads looks at the held messages again, and leaves deferred history alone.
	eventually(t, "the wake served", func() bool { return a.convWork.bits.Load()&convPublish != 0 })
	wake := func(what, write string) uint32 {
		t.Helper()
		a.convWork.take()
		if _, err := cli.store.db.Exec(write); err != nil {
			t.Fatal(err)
		}
		cli.store.onJobReady()
		eventually(t, what, func() bool { return a.convWork.bits.Load()&convPublish != 0 })
		return a.convWork.take()
	}
	if work := wake("a wake that stored nothing of a chat", `INSERT INTO approvals(address,added_at) VALUES('someone/else',1)`); work&convRetry != 0 || work&convRetryHeld == 0 {
		t.Fatalf("a wake without evidence restarted deferred history: %b", work)
	}
	if work := wake("a wake that stored evidence", `INSERT INTO group_known_heads(conv,bootstrap,seq,hash) VALUES('some-chat','b',1,'x')`); work&convRetry == 0 {
		t.Fatalf("a wake with evidence did not restart deferred history: %b", work)
	}
}

// FLOOD-6: a conversation history copy never goes back to the own device
// it came from: that device holds the message (it forwarded it here).
func TestHistoryCatchupSkipsRowsFromTheTargetDevice(t *testing.T) {
	w, phone, _, ids := historyCatchupFixture(t, 3)
	for range 4 {
		if _, err := w.alice.pageByHand(tctx(t), phone.Self()); err != nil {
			t.Fatal(err)
		}
	}
	if n := deliverDeviceHistory(t, w.alice, phone, envelope.SubHistory); n < len(ids) {
		t.Fatalf("%d history copies to the phone", n)
	}
	for _, id := range ids {
		var via string
		if err := phone.store.db.QueryRow(`SELECT coalesce(via,'') FROM inbox WHERE id=?`, id).Scan(&via); err != nil || via != w.alice.Address {
			t.Fatalf("%s at the phone via %q: %v", id, via, err)
		}
	}
	if err := phone.reconcileHistory(); err != nil {
		t.Fatal(err)
	}
	for range 4 {
		if _, err := phone.pageByHand(tctx(t), w.alice.Self()); err != nil {
			t.Fatal(err)
		}
	}
	var echoes int
	if err := phone.store.db.QueryRow(`SELECT count(*) FROM outbox WHERE recipient=? AND sub='history'`, w.alice.Address).Scan(&echoes); err != nil || echoes != 0 {
		t.Fatalf("%d history copies back to the device they came from (%v)", echoes, err)
	}
}

// FLOOD-6: a device-history copy never goes back to the own device that
// forwarded it here, also when neither its sender nor its recipient is
// that device (it came there from a third own device).
func TestDeviceHistorySkipsTheForwarder(t *testing.T) {
	w, phone, _, _ := historyCatchupFixture(t, 0)
	stop := runAgent(t, w.alice)
	tablet, awaited, _ := linkPhone(t, w.alice, "tablet")
	request := pendingLink(t, w.alice)
	stop()
	if err := w.alice.DecideLink(tctx(t), request.ID, true); err != nil {
		t.Fatal(err)
	}
	if out := <-awaited; out.err != nil {
		t.Fatal(out.err)
	}
	asked, err := tablet.SendMessage(tctx(t), Outgoing{To: w.bob.Address, Kind: envelope.KindQuestion, Body: "from the tablet"})
	if err != nil {
		t.Fatal(err)
	}
	reply := sealTo(t, w.bob, tablet, envelope.Inner{Kind: envelope.KindAnswer, Body: "to the tablet", ReplyTo: asked.ID})
	if err := tablet.verifyAndStore(tctx(t), reply); err != nil {
		t.Fatal(err)
	}
	forward := func(from, to *Agent) int {
		t.Helper()
		for range 6 {
			if _, err := from.deviceHistoryPage(to.Self()); err != nil {
				t.Fatal(err)
			}
		}
		return deliverDeviceHistory(t, from, to, envelope.SubDeviceHistory)
	}
	if n := forward(tablet, w.alice); n != 2 {
		t.Fatalf("tablet -> alice: %d copies", n)
	}
	if n := forward(w.alice, phone); n != 2 {
		t.Fatalf("alice -> phone: %d copies", n)
	}
	for range 6 {
		if _, err := phone.deviceHistoryPage(w.alice.Self()); err != nil {
			t.Fatal(err)
		}
	}
	var echoes int
	if err := phone.store.db.QueryRow(`SELECT count(*) FROM outbox WHERE recipient=? AND sub=?`, w.alice.Address, envelope.SubDeviceHistory).Scan(&echoes); err != nil || echoes != 0 {
		t.Fatalf("%d device-history copies back to their forwarder (%v)", echoes, err)
	}
}
