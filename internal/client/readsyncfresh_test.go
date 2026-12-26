package client

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"slices"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/misunders2d/agentnet/internal/envelope"
	"github.com/misunders2d/agentnet/internal/protocol"
)

// runHuman runs a as the Android app does: transport only, no worker and so
// no local wake-up socket.
func runHuman(t *testing.T, a *Agent) func() {
	t.Helper()
	a.Logf = t.Logf
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan struct{})
	go func() { a.Run(ctx, RunOptions{HumanOnly: true}); close(done) }()
	stop := func() { cancel(); <-done }
	t.Cleanup(stop)
	eventually(t, "the push stream of "+a.Address, func() bool { return a.streamConnected.Load() })
	return stop
}

// readSyncCarriers lists a's read marks for to as "state live", oldest first.
func readSyncCarriers(t *testing.T, a, to *Agent) []string {
	t.Helper()
	rows, err := a.store.db.Query(`SELECT state||CASE replication_live WHEN 1 THEN ' live' ELSE ' sync' END FROM outbox WHERE sub=? AND recipient=? ORDER BY rowid`, envelope.SubReadSync, to.Address)
	if err != nil {
		t.Fatal(err)
	}
	defer rows.Close()
	var out []string
	for rows.Next() {
		var s string
		if err := rows.Scan(&s); err != nil {
			t.Fatal(err)
		}
		out = append(out, s)
	}
	return out
}

// A message read on one device is told to this person's other devices at
// once: ahead of, and not behind, everything the background lane still owes
// them. The owner read all on one laptop and saw dozens of unread messages
// on the next one he opened, for minutes (December 25, 2026).
func TestReadMarksOvertakeBackgroundCopies(t *testing.T) {
	w := newWorld(t, "")
	stopAlice := runAgent(t, w.alice)
	runAgent(t, w.bob)
	persons(t, w.alice, w.bob)
	phone, awaited, _ := linkPhone(t, w.alice, "phone")
	req := pendingLink(t, w.alice)
	if err := w.alice.DecideLink(tctx(t), req.ID, true); err != nil {
		t.Fatal(err)
	}
	if out := <-awaited; out.err != nil {
		t.Fatal(out.err)
	}
	stopPhone := runPublished(t, phone)
	conv := newDM(t, w.bob, w.alice)
	if _, err := w.bob.SendConv(tctx(t), conv, ConvOutgoing{Body: "before"}); err != nil {
		t.Fatal(err)
	}
	eventually(t, "both devices hold the chat", func() bool {
		return len(convBodies(t, w.alice, conv)) == 1 && len(convBodies(t, phone, conv)) == 1
	})
	stopPhone() // the other laptop is off
	stopAlice()

	const turns = 12
	runHuman(t, w.alice)
	for i := range turns {
		if _, err := w.bob.SendConv(tctx(t), conv, ConvOutgoing{Body: fmt.Sprintf("turn-%02d", i)}); err != nil {
			t.Fatal(err)
		}
	}
	eventually(t, "all turns here", func() bool { return len(convBodies(t, w.alice, conv)) == turns+1 })

	// The background lane is stuck: a full window of state copies the other
	// device has not acknowledged, one more queued, and its pass held.
	if _, err := w.alice.store.db.Exec(`WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i<=?)
		INSERT INTO outbox(id,recipient,recipient_fp,body,envelope,state,created_at,sub)
		SELECT 'stuck-'||i,?,?,'','{}',CASE WHEN i<=? THEN 'custody' ELSE 'queued' END,1,'topic-sync' FROM n`,
		historyPage, phone.Address, phone.Self().Fingerprint(), historyPage); err != nil {
		t.Fatal(err)
	}
	w.alice.initFlushLanes()
	w.alice.syncFlushLock <- struct{}{}
	defer func() { <-w.alice.syncFlushLock }()
	w.alice.kickNow()

	var ids []string
	for i := range turns {
		id, read := readState(t, w.alice, conv, fmt.Sprintf("turn-%02d", i))
		if read {
			t.Fatal("read before it was read")
		}
		ids = append(ids, id)
	}
	started := time.Now()
	if err := w.alice.MarkRead(ids); err != nil {
		t.Fatal(err)
	}
	for {
		if got := readSyncCarriers(t, w.alice, phone); slices.Contains(got, "custody live") {
			break
		} else if time.Since(started) > 5*time.Second {
			t.Fatalf("read marks not on the relay's live lane after 5 s: %v", got)
		}
		time.Sleep(10 * time.Millisecond)
	}
	t.Logf("read to relay: %v", time.Since(started))

	// The other device starts: each turn finds its mark already there (also
	// the second copy of it that this person's other device mirrors).
	for _, q := range []string{
		`CREATE TABLE test_arrivals(body TEXT, known INTEGER)`,
		`CREATE TRIGGER test_arrival AFTER INSERT ON inbox WHEN NEW.body LIKE 'turn-%' BEGIN
			INSERT INTO test_arrivals SELECT NEW.body, EXISTS(SELECT 1 FROM read_marks WHERE conv=NEW.conv AND lid=NEW.lid); END`,
	} {
		if _, err := phone.store.db.Exec(q); err != nil {
			t.Fatal(err)
		}
	}
	runAgent(t, phone)
	eventually(t, "every turn on the other device", func() bool { return count(t, phone, "(SELECT DISTINCT body FROM test_arrivals)") == turns })
	if late := count(t, phone, "test_arrivals WHERE known=0"); late != 0 {
		t.Fatalf("%d copies of turns arrived before their read mark", late)
	}
	if unread := count(t, phone, "inbox WHERE body LIKE 'turn-%' AND read_at IS NULL"); unread != 0 {
		t.Fatalf("%d read turns shown unread", unread)
	}
	// The receiver does not send them round again on the live lane.
	eventually(t, "the mark's receipt", func() bool {
		return slices.Contains(readSyncCarriers(t, w.alice, phone), "delivered live")
	})
	if back := readSyncCarriers(t, phone, w.alice); slices.ContainsFunc(back, func(s string) bool { return strings.HasSuffix(s, " live") }) {
		t.Fatalf("received marks went back on the live lane: %v", back)
	}

	// An idle wake looks for no read marks (MEL-928).
	before := w.alice.freshReads.passes.Load()
	for range 5 {
		if err := w.alice.dispatch(tctx(t), "ping", `{}`); err != nil {
			t.Fatal(err)
		}
	}
	time.Sleep(200 * time.Millisecond)
	if after := w.alice.freshReads.passes.Load(); after != before {
		t.Fatalf("5 idle pings started %d read mark passes", after-before)
	}
}

// Only marks made here lately go live, a bounded number per device; older
// ones, a new device's backlog and whatever does not fit stay with upkeep.
func TestFreshReadMarksBounded(t *testing.T) {
	w := newWorld(t, "")
	stop := runAgent(t, w.alice)
	runAgent(t, w.bob)
	persons(t, w.alice, w.bob)
	phone := linked(t, w.alice)
	stop()
	a := w.alice
	me, _, err := a.store.selfPerson(a.Address)
	if err != nil {
		t.Fatal(err)
	}
	mark := func(n int) {
		t.Helper()
		for range n {
			if _, err := a.store.db.Exec(`INSERT INTO read_marks(owner,conv,fingerprint,lid) VALUES(?,'',?,?)`, me.info.Person, w.bob.Self().Fingerprint(), protocol.NewID()); err != nil {
				t.Fatal(err)
			}
		}
	}
	mark(freshReadLimit + 10)
	if sealed, left, err := a.syncFreshReadMarks(); err != nil || !sealed || !left {
		t.Fatal(sealed, left, err)
	}
	copied := func() int { return count(t, a, "read_mark_copies") }
	if n := copied(); n != freshReadLimit {
		t.Fatalf("%d marks sent live, want the newest %d", n, freshReadLimit)
	}
	carriers := readSyncCarriers(t, a, phone)
	if len(carriers) != freshReadLimit/protocol.MaxReadRefs || slices.Contains(carriers, "queued sync") {
		t.Fatalf("carriers: %v", carriers)
	}
	if sealed, left, err := a.syncFreshReadMarks(); err != nil || sealed || left {
		t.Fatalf("unchanged marks sent again: %v %v %v", sealed, left, err)
	}
	// Live marks take no room from the other state copies.
	if full, err := syncStateWindowFull(a.store.db, phone.Self()); err != nil || full {
		t.Fatalf("live marks fill the state window: %v %v", full, err)
	}
	// A device that has acknowledged nothing for long gets no more live ones;
	// upkeep still sends the mark, on its own lane.
	if _, err := a.store.db.Exec(`WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i<?)
		INSERT INTO outbox(id,recipient,recipient_fp,body,envelope,state,created_at,sub,replication_live)
		SELECT 'live-'||i,?,?,'','{}','custody',1,'read-sync',1 FROM n`, freshReadWindow, phone.Address, phone.Self().Fingerprint()); err != nil {
		t.Fatal(err)
	}
	mark(1)
	a.convWork.take()
	a.wakeFreshReads()
	a.postFreshReads() // as the push run's kick
	eventually(t, "upkeep told of a mark that did not fit", func() bool { return a.convWork.take()&convHistory != 0 })
	if _, err := a.syncReadMarks(); err != nil {
		t.Fatal(err)
	}
	if n, want := copied(), freshReadLimit+11; n != want {
		t.Fatalf("%d of %d marks sent", n, want)
	}
}

// A mark another own device sent never goes out again as this device's own,
// also when it lands while a pass runs; and a mark made here is never taken for
// a received one whose transaction did not commit, though it gets its rowid.
func TestFreshReadMarksReceivedMeanwhile(t *testing.T) {
	var f freshReads
	rows, err := f.rows(4)
	if err != nil || rows.top != 4 {
		t.Fatal(rows, err)
	}
	f.done(4)
	f.wasReceived([]int64{5, 6})
	f.notReceived([]int64{5})
	if rows, err = f.rows(6); err != nil || rows.after != 4 || rows.received != "[6]" {
		t.Fatalf("%+v %v", rows, err)
	}
	for name, s := range idleStores(t) {
		var last int64
		for range 2 {
			res, err := s.db.Exec(`INSERT INTO read_marks(owner,conv,fingerprint,lid) VALUES('p','','f',?)`, protocol.NewID())
			if err != nil {
				t.Fatal(err)
			}
			last, _ = res.LastInsertId()
		}
		var n int
		if err := s.db.QueryRow(`SELECT count(*) FROM (`+freshReadMarksPending+`)`, "p", false, "fp", "self", "p", "fp", last-2, last-1, "[]", 9).Scan(&n); err != nil || n != 1 {
			t.Fatalf("%s: a pass up to the first of two rows saw %d: %v", name, n, err)
		}
	}
}

// Looking for fresh marks reads the new rows alone, never every mark of this
// person: it runs on each read.
func TestFreshReadMarksPlan(t *testing.T) {
	for name, s := range idleStores(t) {
		plan := queryPlan(t, s.db.reads, recordedQuery{freshReadMarksPending, []any{"p", false, "fp", "self", "p", "fp", 5, 9, "[]", protocol.MaxReadRefs}})
		if !strings.Contains(plan, "SEARCH r USING INTEGER PRIMARY KEY (rowid>? AND rowid<?)") {
			t.Errorf("%s: %s", name, plan)
		}
	}
}

type readerAsk struct{}

// A read mark from another own device asks the relay nothing while the
// stream's member list names the pinned roster; without that list it asks.
func TestReadMarkAdmissionTrustsCurrentMemberList(t *testing.T) {
	w := newWorld(t, "")
	a := w.alice
	// Before it runs: the daemon uses its transport from then on.
	base := a.hub.http.Transport
	var asked atomic.Int64
	a.hub.http.Transport = roundTripFunc(func(r *http.Request) (*http.Response, error) {
		if r.Context().Value(readerAsk{}) != nil {
			asked.Add(1)
		}
		return base.RoundTrip(r)
	})
	stop := runAgent(t, w.alice)
	runAgent(t, w.bob)
	persons(t, w.alice, w.bob)
	phone := linked(t, w.alice)
	me, _, err := a.store.selfPerson(a.Address)
	if err != nil {
		t.Fatal(err)
	}
	eventually(t, "a current member list", func() bool { return a.listedPerson(me.info.Person) })
	admit := func() {
		t.Helper()
		lid := protocol.NewID()
		raw, _ := json.Marshal(protocol.ReadSync{V: 1, Person: me.info.Person, Roster: me.info.Roster, Refs: []protocol.ReadRef{{Fingerprint: w.bob.Self().Fingerprint(), LID: lid}}})
		env := craft(t, phone, a, envelope.Inner{Kind: envelope.KindMessage, Sub: envelope.SubReadSync, Replica: true, Body: string(raw)})
		if err := a.verifyAndStore(context.WithValue(tctx(t), readerAsk{}, true), env); err != nil {
			t.Fatal(err)
		}
		if count(t, a, "read_marks WHERE lid='"+lid+"'") != 1 {
			t.Fatal("mark not stored")
		}
	}
	admit() // the first message from a device also looks its key up, once
	asked.Store(0)
	admit()
	if n := asked.Load(); n != 0 {
		t.Fatalf("%d relay requests for a mark the member list vouches for", n)
	}
	stop()
	admit()
	if asked.Load() == 0 {
		t.Fatal("a mark was admitted on a list no stream keeps current")
	}
}

// The other side of that: sending a read mark to another own device asks for
// no roster while the member list names the pinned one. A send in the same
// moment then stays one trip (TestSendCurrencyWarmAsk). Without a current
// list it asks.
func TestReadMarkDeliveryTrustsCurrentMemberList(t *testing.T) {
	w := newWorld(t, "")
	a := w.alice
	stop := runAgent(t, a)
	runAgent(t, w.bob)
	persons(t, a, w.bob)
	phone := linked(t, a)
	conv := newDM(t, w.bob, a)
	if _, err := w.bob.SendConv(tctx(t), conv, ConvOutgoing{Body: "read me"}); err != nil {
		t.Fatal(err)
	}
	eventually(t, "the message", func() bool { return len(convBodies(t, a, conv)) == 1 })
	stop() // the mark stays queued, and lists come only from here
	id, _ := readState(t, a, conv, "read me")
	if err := a.MarkRead([]string{id}); err != nil {
		t.Fatal(err)
	}
	if _, err := a.syncReadMarks(); err != nil {
		t.Fatal(err)
	}
	var raw string
	if err := a.store.db.QueryRow(`SELECT envelope FROM outbox WHERE sub=? AND recipient=? AND state=?`, envelope.SubReadSync, phone.Address, stateQueued).Scan(&raw); err != nil {
		t.Fatal(err)
	}
	var env envelope.Envelope
	if err := json.Unmarshal([]byte(raw), &env); err != nil {
		t.Fatal(err)
	}
	if _, err := a.sendKey(tctx(t), phone.Address); err != nil { // as deliver does first
		t.Fatal(err)
	}
	rosters := func() (n int) {
		t.Helper()
		before := len(w.hub.Requests())
		if _, allowed, err := a.mayDeliverReadSync(env); err != nil || !allowed {
			t.Fatalf("allowed %t: %v", allowed, err)
		}
		for _, r := range w.hub.Requests()[before:] {
			if strings.HasPrefix(r, a.Address+" GET /v1/persons/") {
				n++
			}
		}
		return n
	}
	if rosters() == 0 {
		t.Fatal("a mark left on a list no stream keeps current")
	}
	m, err := a.Members(tctx(t))
	if err != nil {
		t.Fatal(err)
	}
	list, _ := json.Marshal(m)
	a.onMembers(list)
	if n := rosters(); n != 0 {
		t.Fatalf("%d roster requests for a mark the member list vouches for", n)
	}
}
