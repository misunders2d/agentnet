package client

import (
	"encoding/json"
	"errors"
	"fmt"
	"maps"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/misunders2d/agentnet/internal/envelope"
	"github.com/misunders2d/agentnet/internal/protocol"
)

func historyCatchupFixture(t *testing.T, n int) (*world, *Agent, string, []string) {
	t.Helper()
	w := newWorld(t, "")
	stop := runAgent(t, w.alice)
	runAgent(t, w.bob)
	persons(t, w.alice, w.bob)
	conv := newDM(t, w.bob, w.alice)
	stop()
	_, root := rootOf(t, w.bob, conv)
	var ids []string
	for i := 0; i < n; i++ {
		in := envelope.Inner{Kind: envelope.KindMessage, Body: fmt.Sprintf("row-%03d", i), Conv: conv, Root: root, LID: protocol.NewID(), Origin: envelope.OriginUI}
		env := craft(t, w.bob, w.alice, in)
		if err := w.alice.verifyAndStore(tctx(t), env); err != nil {
			t.Fatal(err)
		}
		if _, err := w.alice.store.db.Exec(`UPDATE inbox SET received_ms=? WHERE id=?`, 1000+i, env.ID); err != nil {
			t.Fatal(err)
		}
		ids = append(ids, env.ID)
	}
	stop = runAgent(t, w.alice)
	phone, awaited, _ := linkPhone(t, w.alice, "catchup-phone")
	request := pendingLink(t, w.alice)
	stop()
	if err := w.alice.DecideLink(tctx(t), request.ID, true); err != nil {
		t.Fatal(err)
	}
	if result := <-awaited; result.err != nil {
		t.Fatal(result.err)
	}
	return w, phone, conv, ids
}

func historyCopiedItems(t *testing.T, a, phone *Agent) []HistoryItem {
	t.Helper()
	rows, err := a.store.db.Query(`SELECT envelope FROM outbox WHERE recipient=? AND sub='history' ORDER BY rowid`, phone.Address)
	if err != nil {
		t.Fatal(err)
	}
	defer rows.Close()
	var items []HistoryItem
	for rows.Next() {
		var raw string
		var env envelope.Envelope
		if err := rows.Scan(&raw); err != nil {
			t.Fatal(err)
		}
		if err := json.Unmarshal([]byte(raw), &env); err != nil {
			t.Fatal(err)
		}
		in, err := envelope.Open(env, phone.id, phone.Address, a.Self())
		if err != nil {
			t.Fatal(err)
		}
		var item HistoryItem
		if err := decodeStrict([]byte(in.Body), &item); err != nil {
			t.Fatal(err)
		}
		items = append(items, item)
	}
	if err := rows.Err(); err != nil {
		t.Fatal(err)
	}
	return items
}

func TestHistoryCatchupRecentTailRestart(t *testing.T) {
	w, phone, conv, ids := historyCatchupFixture(t, 57)
	stopPhone := runAgent(t, phone)
	defer stopPhone()
	waitNamedAgentCaps(t, phone)
	// This fixture drains individual history envelopes and proves their
	// storage receipts. An archive-capable reader instead stages a chunk;
	// that path has its own receipt-driven multi-chunk regression.
	signCapsAfter(t, phone, without(ownCaps, protocol.CapHistoryArchive))
	label, name, _ := protocol.SplitAddress(phone.Address)
	eventually(t, "signed per-carrier history reader", func() bool {
		var profile protocol.Profile
		err := phone.hub.do(tctx(t), "GET", "/v1/agents/"+label+"/"+name+"/profile", nil, &profile)
		return err == nil && profile.Supports(phone.Address, phone.Self().SignKey, protocol.CapOwnSyncV3) && !profile.Supports(phone.Address, phone.Self().SignKey, protocol.CapHistoryArchive)
	})
	a := w.alice
	more, err := a.pageByHand(tctx(t), phone.Self())
	if err != nil || !more {
		t.Fatalf("first page: %v %v", more, err)
	}
	items := historyCopiedItems(t, a, phone)
	first := len(items)
	if first < 1 || first > historyPage {
		t.Fatalf("first bounded page: %d", first)
	}
	if items[0].Body != "row-056" || items[first-1].Body != fmt.Sprintf("row-%03d", 57-first) {
		t.Fatalf("not newest page: first=%q last=%q of %d", items[0].Body, items[first-1].Body, first)
	}
	a.Close()
	a, err = Open(a.home)
	if err != nil {
		t.Fatal(err)
	}
	defer a.Close()
	_, root := rootOf(t, w.bob, conv)
	late := craft(t, w.bob, a, envelope.Inner{Kind: envelope.KindMessage, Body: "old timestamp arrives during backfill", Conv: conv, Root: root, LID: protocol.NewID(), Origin: envelope.OriginUI})
	if err := a.verifyAndStore(tctx(t), late); err != nil {
		t.Fatal(err)
	}
	if _, err := a.store.db.Exec(`UPDATE inbox SET received_ms=1 WHERE id=?`, late.ID); err != nil {
		t.Fatal(err)
	}
	if _, err := a.pageByHand(tctx(t), phone.Self()); err != nil {
		t.Fatal(err)
	}
	var archives int
	if err = a.store.db.QueryRow(`SELECT count(*) FROM outbox WHERE recipient=? AND (sub=? OR state IN ('archive_staged','archive_uploading','archive_accepted'))`, phone.Address, envelope.SubHistoryArchive).Scan(&archives); err != nil || archives != 0 {
		t.Fatalf("legacy fixture produced archives=%d err=%v", archives, err)
	}
	items = historyCopiedItems(t, a, phone)
	if len(items) <= first || items[first].Body != "old timestamp arrives during backfill" {
		t.Fatal("old timestamp waited behind older backfill")
	}
	var receiptSeq int64
	for rounds := 0; ; rounds++ {
		// Production remains bounded until this reader retains the first page.
		// Admit the signed carriers before supplying their proven receipts.
		queued, err := a.store.queued()
		if err != nil {
			t.Fatal(err)
		}
		for _, env := range queued {
			if env.To != phone.Address {
				continue
			}
			if err = phone.verifyAndStore(tctx(t), env); err != nil {
				t.Fatal(err)
			}
			state, err := phone.store.disposition(env.ID)
			if err != nil || state != protocol.StateDelivered {
				t.Fatalf("phone did not admit history: %s %v", state, err)
			}
			receiptSeq++
			raw, _ := json.Marshal(protocol.ReceiptEvent{Seq: receiptSeq, ID: env.ID, State: state})
			if err = a.dispatch(tctx(t), "receipt", string(raw)); err != nil {
				t.Fatal(err)
			}
		}
		more, err := a.pageByHand(tctx(t), phone.Self())
		if err != nil {
			t.Fatal(err)
		}
		if !more {
			break
		}
		if rounds > len(ids)+5 { // the smallest page takes one round per row
			t.Fatal("unchanged history did not settle")
		}
	}
	items = historyCopiedItems(t, a, phone)
	if len(items) != len(ids)+1 {
		rows, e := a.store.db.Query(`SELECT state,coalesce(sub,''),count(*) FROM outbox WHERE recipient=? GROUP BY state,sub`, phone.Address)
		if e == nil {
			for rows.Next() {
				var state, sub string
				var n int
				if rows.Scan(&state, &sub, &n) == nil {
					t.Logf("retained copies: state=%s sub=%s count=%d", state, sub, n)
				}
			}
			rows.Close()
		}
		t.Fatalf("missing/duplicate exact copies: %d", len(items))
	}
	var jobs int
	if err := a.store.db.QueryRow(`SELECT count(*) FROM inbox WHERE attempts>0`).Scan(&jobs); err != nil || jobs != 0 {
		t.Fatalf("history ran work: %d %v", jobs, err)
	}
	before := len(items)
	if more, err := a.pageByHand(tctx(t), phone.Self()); more || err != nil {
		t.Fatalf("settled wake: %v %v", more, err)
	}
	if got := len(historyCopiedItems(t, a, phone)); got != before {
		t.Fatalf("unchanged wake resent history: %d", got)
	}
	var pos string
	if err := a.store.db.QueryRow(`SELECT pos FROM history_jobs WHERE device=?`, phone.Address).Scan(&pos); err != nil || pos != `{"conv":"","ms":0,"id":""}` {
		t.Fatalf("legacy position overwritten: %s %v", pos, err)
	}
}

func TestHistoryCatchupExpiredCopyAndConflictingSource(t *testing.T) {
	w, phone, _, ids := historyCatchupFixture(t, 1)
	a := w.alice
	if _, err := a.pageByHand(tctx(t), phone.Self()); err != nil {
		t.Fatal(err)
	}
	var original string
	if err := a.store.db.QueryRow(`SELECT carrier FROM history_copies WHERE recipient_fp=?`, phone.Self().Fingerprint()).Scan(&original); err != nil {
		t.Fatal(err)
	}
	if _, err := a.store.db.Exec(`UPDATE outbox SET state='expired' WHERE id=?`, original); err != nil {
		t.Fatal(err)
	}
	a.convWork.historyDeferred = nil
	if _, err := a.pageByHand(tctx(t), phone.Self()); err != nil {
		t.Fatal(err)
	}
	var replacement string
	if err := a.store.db.QueryRow(`SELECT carrier FROM history_copies WHERE recipient_fp=?`, phone.Self().Fingerprint()).Scan(&replacement); err != nil || replacement == original {
		t.Fatalf("expired copy not replaced: %s %v", replacement, err)
	}
	if got := len(historyCopiedItems(t, a, phone)); got != 2 {
		t.Fatalf("replacement count: %d", got)
	}
	if _, err := a.store.db.Exec(`UPDATE outbox SET state='expired' WHERE id=?`, replacement); err != nil {
		t.Fatal(err)
	}
	if _, err := a.store.db.Exec(`UPDATE inbox SET body='conflicting source bytes' WHERE id=?`, ids[0]); err != nil {
		t.Fatal(err)
	}
	a.convWork.historyDeferred = nil
	if _, err := a.pageByHand(tctx(t), phone.Self()); err != nil {
		t.Fatalf("a held conflict failed the page: %v", err)
	}
	if got := len(historyCopiedItems(t, a, phone)); got != 2 {
		t.Fatalf("conflict queued another copy: %d", got)
	}
	// Only the conflicting source is deferred and held; its retained ledger
	// entry stays exactly as it was.
	key := "in/" + ids[0]
	held := a.convWork.historyHeld[phone.Self().Fingerprint()][key]
	if held == nil || held.dir != "in" || held.id != ids[0] {
		t.Fatalf("conflict not held at its exact source: %+v", a.convWork.historyHeld)
	}
	var ledger string
	if err := a.store.db.QueryRow(`SELECT hash||carrier FROM history_copies WHERE recipient_fp=?`, phone.Self().Fingerprint()).Scan(&ledger); err != nil || ledger != held.ledger+replacement {
		t.Fatalf("retained ledger entry changed: %q %v", ledger, err)
	}
	if n := count(t, a, fmt.Sprintf("history_deferred WHERE recipient_fp='%s' AND dir='in' AND id='%s'", phone.Self().Fingerprint(), ids[0])); n != 1 {
		t.Fatalf("held source not durably deferred: %d", n)
	}
	state := func() string {
		t.Helper()
		var out string
		if err := a.store.db.QueryRow(`SELECT (SELECT group_concat(conv||author||lid||hash||carrier,',') FROM history_copies WHERE recipient_fp=?1)||'|'||(SELECT phase||pos||tail||context_pos||context_done FROM history_catchup WHERE fingerprint=?1)||'|'||(SELECT group_concat(dir||id,',') FROM history_deferred WHERE recipient_fp=?1)`, phone.Self().Fingerprint()).Scan(&out); err != nil {
			t.Fatal(err)
		}
		return out
	}
	// Unchanged wakes neither reseed, copy, nor mark history due again.
	// Broad evidence (the production restart) retries at most once a minute,
	// keeps evidence noted inside that minute, and a retry that meets the
	// same conflict holds it again quietly.
	kept, seeds := state(), a.convWork.historySeeds.Load()
	a.kickMu.Lock()
	a.kick = func() {}
	a.kickMu.Unlock()
	now := time.Now()
	a.convWork.sweepRestarted = now.Add(-30 * time.Second)
	for i, at := range []time.Duration{-1, 0, 31 * time.Second, -1} {
		restarted := false
		if at >= 0 {
			restarted = a.restartDeferredHistory(now.Add(at))
			if restarted != (at > 0) {
				t.Fatalf("wake %d: restart at +%v: %v", i, at, restarted)
			}
		}
		if restarted {
			seeds++
		}
		a.convWork.take()
		if more := a.stepByHand(tctx(t)); more {
			t.Fatalf("wake %d: held conflict reported more work", i)
		}
		if a.convWork.bits.Load()&convHistory != 0 && !restarted && at != 0 {
			t.Fatalf("wake %d: held conflict marked history due again", i)
		}
		if got := a.convWork.historySeeds.Load(); got != seeds {
			t.Fatalf("wake %d: reseeded without a restart: %d -> %d", i, seeds, got)
		}
		if got := state(); got != kept {
			t.Fatalf("wake %d: held conflict changed ledger, cursor or deferred refs:\n%s\n%s", i, kept, got)
		}
		again := a.convWork.historyHeld[phone.Self().Fingerprint()][key]
		if again == nil || again.retry || restarted && !again.repeat {
			t.Fatalf("wake %d: not held again quietly: %+v", i, again)
		}
	}
	a.kickMu.Lock()
	a.kick = nil
	a.kickMu.Unlock()
	if got := len(historyCopiedItems(t, a, phone)); got != 2 {
		t.Fatalf("held conflict queued another copy: %d", got)
	}
	// An exact change to the held source row is retried on the next wake,
	// with no restart: the expired copy is replaced.
	if _, err := a.store.db.Exec(`UPDATE inbox SET body='row-000' WHERE id=?`, ids[0]); err != nil {
		t.Fatal(err)
	}
	if _, err := a.pageByHand(tctx(t), phone.Self()); err != nil {
		t.Fatalf("restored source: %v", err)
	}
	if a.convWork.historyHeld[phone.Self().Fingerprint()] != nil {
		t.Fatalf("restored source left a hold: %+v", a.convWork.historyHeld)
	}
	if got := len(historyCopiedItems(t, a, phone)); got != 3 {
		t.Fatalf("restored source not copied again: %d", got)
	}
}

// Evidence outside the held source row and its ledger entry (here the
// source's attachment rows) ends a hold through the production restart.
func TestHistoryCatchupHeldConflictOutsideEvidence(t *testing.T) {
	w, phone, _, ids := historyCatchupFixture(t, 1)
	a := w.alice
	if _, err := a.pageByHand(tctx(t), phone.Self()); err != nil {
		t.Fatal(err)
	}
	var carrier string
	if err := a.store.db.QueryRow(`SELECT carrier FROM history_copies WHERE recipient_fp=?`, phone.Self().Fingerprint()).Scan(&carrier); err != nil {
		t.Fatal(err)
	}
	if _, err := a.store.db.Exec(`UPDATE outbox SET state='expired' WHERE id=?`, carrier); err != nil {
		t.Fatal(err)
	}
	if _, err := a.store.db.Exec(`INSERT INTO attachments(message_id,blob_id,name,size,sha256,ct_size,ct_sha256) VALUES(?,'blob-outside','outside.txt',3,?,3,?)`, ids[0], strings.Repeat("a", 64), strings.Repeat("b", 64)); err != nil {
		t.Fatal(err)
	}
	if !a.restartDeferredHistory(time.Now()) {
		t.Fatal("unpaced restart refused")
	}
	if _, err := a.pageByHand(tctx(t), phone.Self()); err != nil {
		t.Fatal(err)
	}
	key := "in/" + ids[0]
	if a.convWork.historyHeld[phone.Self().Fingerprint()][key] == nil {
		t.Fatalf("attachment change not held as a ledger conflict: %+v", a.convWork.historyHeld)
	}
	if _, err := a.store.db.Exec(`DELETE FROM attachments WHERE message_id=?`, ids[0]); err != nil {
		t.Fatal(err)
	}
	// Neither watched row changed: an ordinary wake leaves it held.
	if _, err := a.pageByHand(tctx(t), phone.Self()); err != nil {
		t.Fatal(err)
	}
	if a.convWork.historyHeld[phone.Self().Fingerprint()][key] == nil || len(historyCopiedItems(t, a, phone)) != 1 {
		t.Fatal("an ordinary wake retried a held source whose watched rows did not change")
	}
	if !a.restartDeferredHistory(time.Now()) {
		t.Fatal("unpaced restart refused")
	}
	if _, err := a.pageByHand(tctx(t), phone.Self()); err != nil {
		t.Fatal(err)
	}
	if a.convWork.historyHeld[phone.Self().Fingerprint()] != nil {
		t.Fatalf("outside evidence did not end the hold: %+v", a.convWork.historyHeld)
	}
	if got := len(historyCopiedItems(t, a, phone)); got != 2 {
		t.Fatalf("expired copy not replaced after the hold ended: %d", got)
	}
}

// A held conflict on one device defers only that source: new history still
// reaches that device and every other one. A store error, including a stored
// value Scan cannot convert, propagates and leaves the cursor unchanged.
func TestHistoryCatchupHeldConflictOtherDeviceAndStoreError(t *testing.T) {
	w, phone, conv, ids := historyCatchupFixture(t, 1)
	a := w.alice
	if _, err := a.pageByHand(tctx(t), phone.Self()); err != nil {
		t.Fatal(err)
	}
	stop := runAgent(t, a)
	tablet, awaited, _ := linkPhone(t, a, "held-tablet")
	request := pendingLink(t, a)
	stop()
	if err := a.DecideLink(tctx(t), request.ID, true); err != nil {
		t.Fatal(err)
	}
	if result := <-awaited; result.err != nil {
		t.Fatal(result.err)
	}
	for i := 0; i < 20 && a.stepByHand(tctx(t)); i++ {
	}
	if got := len(historyCopiedItems(t, a, tablet)); got != 1 {
		t.Fatalf("tablet catch-up: %d", got)
	}
	var carrier, ledger string
	if err := a.store.db.QueryRow(`SELECT carrier,hash FROM history_copies WHERE recipient_fp=?`, phone.Self().Fingerprint()).Scan(&carrier, &ledger); err != nil {
		t.Fatal(err)
	}
	if _, err := a.store.db.Exec(`UPDATE outbox SET state='expired' WHERE id=?`, carrier); err != nil {
		t.Fatal(err)
	}
	if _, err := a.store.db.Exec(`UPDATE inbox SET body='conflicting source bytes' WHERE id=?`, ids[0]); err != nil {
		t.Fatal(err)
	}
	a.convWork.historyDeferred = nil
	a.stepByHand(tctx(t))
	if a.convWork.historyHeld[phone.Self().Fingerprint()]["in/"+ids[0]] == nil {
		t.Fatal("phone conflict not held")
	}
	// A message arriving after the conflict, for instance one sent before
	// the phone linked and reaching it only through catch-up, still reaches
	// the held phone and the tablet.
	_, root := rootOf(t, w.bob, conv)
	in := envelope.Inner{Kind: envelope.KindMessage, Body: "after the conflict", Conv: conv, Root: root, LID: protocol.NewID(), Origin: envelope.OriginUI}
	if err := a.verifyAndStore(tctx(t), craft(t, w.bob, a, in)); err != nil {
		t.Fatal(err)
	}
	for i := 0; i < 20 && a.stepByHand(tctx(t)); i++ {
	}
	for name, dev := range map[string]*Agent{"tablet": tablet, "held phone": phone} {
		items := historyCopiedItems(t, a, dev)
		if len(items) == 0 || items[len(items)-1].Body != "after the conflict" {
			t.Fatalf("%s missed new history: %+v", name, items)
		}
	}
	if a.convWork.historyHeld[phone.Self().Fingerprint()]["in/"+ids[0]] == nil {
		t.Fatal("conflict released without evidence")
	}
	var kept string
	if err := a.store.db.QueryRow(`SELECT hash FROM history_copies WHERE recipient_fp=? AND carrier=?`, phone.Self().Fingerprint(), carrier).Scan(&kept); err != nil || kept != ledger {
		t.Fatalf("conflicting ledger entry not kept: %q %v", kept, err)
	}

	// Store errors: the tablet is seeded and its lifecycle repair is done,
	// so the next reads happen while preparing the new source.
	var repair string
	if err := a.store.db.QueryRow(`SELECT v FROM config WHERE k=?`, "history-lifecycle-author-repair/"+tablet.Self().Fingerprint()).Scan(&repair); err != nil || !strings.Contains(repair, `"Done":true`) {
		t.Fatalf("lifecycle repair not done: %q %v", repair, err)
	}
	cursor := func() string {
		t.Helper()
		var out string
		if err := a.store.db.QueryRow(`SELECT phase||pos||tail||context_pos||context_done FROM history_catchup WHERE fingerprint=?`, tablet.Self().Fingerprint()).Scan(&out); err != nil {
			t.Fatal(err)
		}
		return out
	}
	deferredRefs := func() int {
		return count(t, a, fmt.Sprintf("history_deferred WHERE recipient_fp='%s'", tablet.Self().Fingerprint()))
	}
	in = envelope.Inner{Kind: envelope.KindMessage, Body: "store fails here", Conv: conv, Root: root, LID: protocol.NewID(), Origin: envelope.OriginUI}
	malformed := craft(t, w.bob, a, in)
	if err := a.verifyAndStore(tctx(t), malformed); err != nil {
		t.Fatal(err)
	}
	// A stored attachment size Scan cannot convert: a Go conversion error
	// with no SQLite code.
	if _, err := a.store.db.Exec(`INSERT INTO attachments(message_id,blob_id,name,size,sha256,ct_size,ct_sha256) VALUES(?,'blob-bad','bad.txt','not-a-size',?,3,?)`, malformed.ID, strings.Repeat("a", 64), strings.Repeat("b", 64)); err != nil {
		t.Fatal(err)
	}
	before, deferredBefore := cursor(), deferredRefs()
	if _, err := a.pageByHand(tctx(t), tablet.Self()); err == nil || !historyStoreFailure(err) {
		t.Fatalf("scan failure deferred as missing proof: %v", err)
	}
	if got := cursor(); got != before || deferredRefs() != deferredBefore {
		t.Fatalf("scan failure moved the cursor or deferred refs: %s -> %s", before, got)
	}
	if _, err := a.store.db.Exec(`DELETE FROM attachments WHERE message_id=?`, malformed.ID); err != nil {
		t.Fatal(err)
	}
	// An SQLite error in the same place propagates too.
	if _, err := a.store.db.Exec(`ALTER TABLE history_copies RENAME TO history_copies_unavailable`); err != nil {
		t.Fatal(err)
	}
	_, err := a.pageByHand(tctx(t), tablet.Self())
	if err == nil || !strings.Contains(err.Error(), "no such table") {
		t.Fatalf("store error deferred as missing proof: %v", err)
	}
	if got := cursor(); got != before || deferredRefs() != deferredBefore {
		t.Fatalf("store error moved the cursor or deferred refs: %s -> %s", before, got)
	}
}

func TestHistoryCatchupMissingContextDoesNotBlockOtherChat(t *testing.T) {
	w, approver, source, packet := groupHistoryLinkedFixture(t)
	stopApprover := runAgent(t, approver)
	stopSource := runAgent(t, source)
	publishGroupFixtureCaps(t, source, true)
	groupGovernanceAwait(t, packet, source)
	dm := newDM(t, w.bob, source)
	stopSource()
	var groupPayload []byte
	if err := source.store.db.QueryRow(`SELECT payload FROM group_context WHERE conv=?`, packet.State.Conv).Scan(&groupPayload); err != nil {
		t.Fatal(err)
	}
	_, dmRoot := rootOf(t, w.bob, dm)
	for _, in := range []envelope.Inner{{Conv: dm, Root: dmRoot, Body: "healthy DM"}, {Conv: packet.State.Conv, Root: json.RawMessage(mustJSON(packet.Root)), Body: "group awaits context"}} {
		in.Kind, in.LID, in.Origin = envelope.KindMessage, protocol.NewID(), envelope.OriginUI
		if err := source.verifyAndStore(tctx(t), craft(t, w.bob, source, in)); err != nil {
			t.Fatal(err)
		}
	}
	phone, awaited, _ := linkPhone(t, approver, "context-catchup-phone")
	request := pendingLink(t, approver)
	stopApprover()
	if err := approver.DecideLink(tctx(t), request.ID, true); err != nil {
		t.Fatal(err)
	}
	if result := <-awaited; result.err != nil {
		t.Fatal(result.err)
	}
	me, _, err := approver.Person()
	if err != nil {
		t.Fatal(err)
	}
	source.observeRef(tctx(t), &protocol.PersonRef{ID: me.Person, Seq: me.Seq, Hash: me.Roster})
	if err := source.reconcileHistory(); err != nil {
		t.Fatal(err)
	}
	if _, err := source.store.db.Exec(`DELETE FROM group_context WHERE conv=?`, packet.State.Conv); err != nil {
		t.Fatal(err)
	}
	if _, err := source.pageByHand(tctx(t), phone.Self()); err != nil {
		t.Fatal(err)
	}
	items := historyCopiedItems(t, source, phone)
	if len(items) != 1 || items[0].Body != "healthy DM" {
		t.Fatalf("bad group blocked healthy chat: %+v", items)
	}
	var pending int
	if err := source.store.db.QueryRow(`SELECT count(*) FROM history_deferred WHERE recipient_fp=?`, phone.Self().Fingerprint()).Scan(&pending); err != nil || pending < 1 {
		t.Fatalf("missing source silently discarded: %d %v", pending, err)
	}
	if more, err := source.pageByHand(tctx(t), phone.Self()); err != nil || more {
		t.Fatalf("unchanged proof retries forever: %v %v", more, err)
	}
	source.Close()
	source, err = Open(source.home)
	if err != nil {
		t.Fatal(err)
	}
	defer source.Close()
	if _, err := source.store.db.Exec(`INSERT INTO group_context(conv,payload) VALUES(?,?)`, packet.State.Conv, groupPayload); err != nil {
		t.Fatal(err)
	}
	if _, err := source.pageByHand(tctx(t), phone.Self()); err != nil {
		t.Fatal(err)
	}
	items = historyCopiedItems(t, source, phone)
	if len(items) != 2 {
		t.Fatalf("restored context never rechecked: %d", len(items))
	}
}

func TestHistoryCatchupAuthorityAndAtomicPage(t *testing.T) {
	w, phone, _, _ := historyCatchupFixture(t, 3)
	a := w.alice
	if err := a.store.pin(phone.Self()); err != nil {
		t.Fatal(err)
	}
	if _, err := a.store.db.Exec(`UPDATE peers SET pending=public WHERE address=?`, phone.Address); err != nil {
		t.Fatal(err)
	}
	a.stepByHand(tctx(t))
	if items := historyCopiedItems(t, a, phone); len(items) != 0 {
		t.Fatal("pending human key fell back to legacy queue authority")
	}
	if _, err := a.store.db.Exec(`UPDATE peers SET pending=NULL WHERE address=?`, phone.Address); err != nil {
		t.Fatal(err)
	}
	if _, err := a.store.db.Exec(`CREATE TRIGGER test_history_abort BEFORE INSERT ON outbox WHEN NEW.sub='history' BEGIN SELECT RAISE(ABORT,'synthetic history queue interruption'); END`); err != nil {
		t.Fatal(err)
	}
	if _, err := a.pageByHand(tctx(t), phone.Self()); err == nil {
		t.Fatal("interrupted queue reported success")
	}
	var n int
	if err := a.store.db.QueryRow(`SELECT count(*) FROM history_copies`).Scan(&n); err != nil || n != 0 {
		t.Fatalf("ledger escaped failed queue transaction: %d %v", n, err)
	}
	var pos, phase string
	if err := a.store.db.QueryRow(`SELECT pos,phase FROM history_catchup WHERE device=?`, phone.Address).Scan(&pos, &phase); err != nil || phase != "recent" || pos != `{"conv":"","ms":0,"id":""}` {
		t.Fatalf("failed page advanced progress: %s %s %v", phase, pos, err)
	}
	if _, err := a.store.db.Exec(`DROP TRIGGER test_history_abort`); err != nil {
		t.Fatal(err)
	}
	if _, err := a.pageByHand(tctx(t), phone.Self()); err != nil {
		t.Fatal(err)
	}
	historyRecoveryChangeRole(t, a, phone, "sender")
	a.stepByHand(tctx(t))
	if items := historyCopiedItems(t, a, phone); len(items) != 3 {
		t.Fatalf("role change replayed legacy snapshot: %d", len(items))
	}
	var raw string
	if err := a.store.db.QueryRow(`SELECT envelope FROM outbox WHERE recipient=? AND sub='history' LIMIT 1`, phone.Address).Scan(&raw); err != nil {
		t.Fatal(err)
	}
	var env envelope.Envelope
	if err := json.Unmarshal([]byte(raw), &env); err != nil {
		t.Fatal(err)
	}
	if allowed, err := a.mayDeliver(env); err != nil || allowed {
		t.Fatalf("queued catch-up escaped current-human delivery fence: %v %v", allowed, err)
	}
}

func TestHistoryCatchupConcurrentPagesDoNotRegress(t *testing.T) {
	w, phone, _, _ := historyCatchupFixture(t, 57)
	a := w.alice
	var initialQueued, initialStaged int
	if err := a.store.db.QueryRow(`SELECT count(*) FILTER (WHERE state='queued'),count(*) FILTER (WHERE state='archive_staged') FROM outbox WHERE recipient=? AND sub='history'`, phone.Address).Scan(&initialQueued, &initialStaged); err != nil {
		t.Fatal(err)
	}
	t.Logf("initial reader archive=%v queued=%d staged=%d", a.archivesFor(tctx(t), phone.Self()), initialQueued, initialStaged)
	// This fixture manually admits individual envelopes. Select that signed
	// transport explicitly, as TestHistoryCatchupRecentTailRestart does.
	stopPhone := runAgent(t, phone)
	defer stopPhone()
	waitNamedAgentCaps(t, phone)
	signCapsAfter(t, phone, without(ownCaps, protocol.CapHistoryArchive))
	label, name, _ := protocol.SplitAddress(phone.Address)
	eventually(t, "signed concurrent per-carrier history reader", func() bool {
		var profile protocol.Profile
		err := phone.hub.do(tctx(t), "GET", "/v1/agents/"+label+"/"+name+"/profile", nil, &profile)
		return err == nil && profile.Supports(phone.Address, phone.Self().SignKey, protocol.CapOwnSyncV3) && !profile.Supports(phone.Address, phone.Self().SignKey, protocol.CapHistoryArchive)
	})
	if a.archivesFor(tctx(t), phone.Self()) {
		t.Fatal("manual receipt fixture selected archive transport")
	}
	done := make(chan error, 2)
	for range 2 {
		go func() { _, err := a.pageByHand(tctx(t), phone.Self()); done <- err }()
	}
	for range 2 {
		if err := <-done; err != nil {
			t.Fatal(err)
		}
	}
	if got := len(historyCopiedItems(t, a, phone)); got < 1 || got > historyPage {
		t.Fatalf("concurrent pages escaped the unacknowledged window: %d", got)
	}
	// Grown pages under the same concurrency fill the window exactly, never past it.
	for range historyPage {
		for range 2 {
			go func() { _, err := a.pageByHand(tctx(t), phone.Self()); done <- err }()
		}
		for range 2 {
			if err := <-done; err != nil {
				t.Fatal(err)
			}
		}
	}
	if got := len(historyCopiedItems(t, a, phone)); got != historyPage {
		t.Fatalf("concurrent pages escaped the unacknowledged window: %d", got)
	}
	var queuedHistory, stagedHistory int
	if err := a.store.db.QueryRow(`SELECT count(*) FILTER (WHERE state='queued'),count(*) FILTER (WHERE state='archive_staged') FROM outbox WHERE recipient=? AND sub='history'`, phone.Address).Scan(&queuedHistory, &stagedHistory); err != nil {
		t.Fatal(err)
	}
	t.Logf("manual reader archive=false queued=%d staged=%d", queuedHistory, stagedHistory)
	if queuedHistory != historyPage || stagedHistory != 0 {
		t.Fatalf("manual receipt fixture transport: queued=%d staged=%d", queuedHistory, stagedHistory)
	}
	// Both producers share the same outstanding window. The reader must
	// actually admit that page before its receipts permit the remaining seven.
	queued, err := a.store.queued()
	if err != nil {
		t.Fatal(err)
	}
	var receiptSeq int64
	for _, env := range queued {
		if env.To != phone.Address {
			continue
		}
		if err := phone.verifyAndStore(tctx(t), env); err != nil {
			t.Fatal(err)
		}
		state, err := phone.store.disposition(env.ID)
		if err != nil || state != protocol.StateDelivered {
			t.Fatalf("phone did not admit history: %s %v", state, err)
		}
		receiptSeq++
		raw, _ := json.Marshal(protocol.ReceiptEvent{Seq: receiptSeq, ID: env.ID, State: state})
		if err := a.dispatch(tctx(t), "receipt", string(raw)); err != nil {
			t.Fatal(err)
		}
	}
	for range historyPage {
		if _, err := a.pageByHand(tctx(t), phone.Self()); err != nil {
			t.Fatal(err)
		}
	}
	if got := len(historyCopiedItems(t, a, phone)); got != 57 {
		t.Fatalf("serialized page regressed cursor: %d", got)
	}
	if _, err := a.store.db.Exec(`UPDATE history_jobs SET state='ended' WHERE device=?`, phone.Address); err != nil {
		t.Fatal(err)
	}
	if _, err := a.pageByHand(tctx(t), phone.Self()); !errors.Is(err, errHistoryRecoveryAuthority) {
		t.Fatalf("ended job restarted: %v", err)
	}
}

func TestHistoryCatchupNewestReplyIncludesOlderDependency(t *testing.T) {
	w, phone, conv, ids := historyCatchupFixture(t, 57)
	a := w.alice
	_, root := rootOf(t, w.bob, conv)
	latest := craft(t, w.bob, a, envelope.Inner{Kind: envelope.KindMessage, Body: "newest reply", Conv: conv, Root: root, LID: protocol.NewID(), ReplyTo: ids[0], Origin: envelope.OriginUI})
	if err := a.verifyAndStore(tctx(t), latest); err != nil {
		t.Fatal(err)
	}
	if _, err := a.pageByHand(tctx(t), phone.Self()); err != nil {
		t.Fatal(err)
	}
	items := historyCopiedItems(t, a, phone)
	if len(items) < 2 || len(items) > historyPage+1 || items[0].ID != ids[0] || items[1].ID != latest.ID {
		t.Fatalf("newest reply dependency not queued first: %d copies", len(items))
	}
	rows, err := a.historySourceRows(a.store.db, "dir='in' AND id=?", "conv,ms,id", 1, latest.ID)
	if err != nil || len(rows) != 1 {
		t.Fatalf("source: %v %v", rows, err)
	}
	copy, err := a.prepareHistorySource(phone.Self(), rows[0])
	if err != nil {
		t.Fatal(err)
	}
	if present, err := historyCopyPresent(a.store.db, phone.Self(), *copy); err != nil || !present {
		t.Fatalf("exact durable copy absent: %v %v", present, err)
	}
	if _, err := a.store.db.Exec(`UPDATE outbox SET recipient_fp='unrelated' WHERE id=(SELECT carrier FROM history_copies WHERE recipient_fp=? AND lid=?)`, phone.Self().Fingerprint(), rows[0].in.LID); err != nil {
		t.Fatal(err)
	}
	if present, err := historyCopyPresent(a.store.db, phone.Self(), *copy); err != nil || present {
		t.Fatalf("mismatched carrier counted as durable: %v %v", present, err)
	}
}

// A held source whose row is repaired is released even behind more than one
// page of unresolved deferred refs: the retry is recorded once and the sweep
// keeps its progress until it reaches the ref.
func TestHistoryCatchupHeldSourceBehindUnresolvedRefs(t *testing.T) {
	w, phone, _, ids := historyCatchupFixture(t, 1)
	a := w.alice
	if _, err := a.pageByHand(tctx(t), phone.Self()); err != nil {
		t.Fatal(err)
	}
	var carrier string
	if err := a.store.db.QueryRow(`SELECT carrier FROM history_copies WHERE recipient_fp=?`, phone.Self().Fingerprint()).Scan(&carrier); err != nil {
		t.Fatal(err)
	}
	if _, err := a.store.db.Exec(`UPDATE outbox SET state='expired' WHERE id=?`, carrier); err != nil {
		t.Fatal(err)
	}
	if _, err := a.store.db.Exec(`UPDATE inbox SET body='conflicting source bytes' WHERE id=?`, ids[0]); err != nil {
		t.Fatal(err)
	}
	a.convWork.historyDeferred = nil
	if _, err := a.pageByHand(tctx(t), phone.Self()); err != nil {
		t.Fatal(err)
	}
	if a.convWork.historyHeld[phone.Self().Fingerprint()]["in/"+ids[0]] == nil {
		t.Fatal("conflict not held")
	}
	// More than two pages of refs whose sources are not here sort first.
	for i := 0; i < 2*historyPage+1; i++ {
		if _, err := a.store.db.Exec(`INSERT INTO history_deferred(recipient_fp,dir,id) VALUES(?,'in',?)`, phone.Self().Fingerprint(), fmt.Sprintf("!unresolved-%03d", i)); err != nil {
			t.Fatal(err)
		}
	}
	if _, err := a.store.db.Exec(`UPDATE inbox SET body='row-000' WHERE id=?`, ids[0]); err != nil {
		t.Fatal(err)
	}
	for i := 0; i < 10 && a.convWork.historyHeld[phone.Self().Fingerprint()] != nil; i++ {
		if _, err := a.pageByHand(tctx(t), phone.Self()); err != nil {
			t.Fatal(err)
		}
	}
	if held := a.convWork.historyHeld[phone.Self().Fingerprint()]; held != nil {
		t.Fatalf("repaired source still held behind unresolved refs: %+v", held)
	}
	if got := len(historyCopiedItems(t, a, phone)); got != 2 {
		t.Fatalf("repaired source not copied again: %d", got)
	}
}

// A dependency read that fails to scan (a malformed parent received_ms) is
// a store failure: the reply's page fails and the tail cursor stays put.
func TestHistoryCatchupMalformedDependencyKeepsCursor(t *testing.T) {
	w, phone, conv, ids := historyCatchupFixture(t, 1)
	a := w.alice
	for i := 0; i < 10; i++ {
		more, err := a.pageByHand(tctx(t), phone.Self())
		if err != nil {
			t.Fatal(err)
		}
		if !more {
			break
		}
	}
	_, root := rootOf(t, w.bob, conv)
	in := envelope.Inner{Kind: envelope.KindMessage, Body: "reply to a malformed parent", Conv: conv, Root: root, LID: protocol.NewID(), Origin: envelope.OriginUI, ReplyTo: ids[0]}
	if err := a.verifyAndStore(tctx(t), craft(t, w.bob, a, in)); err != nil {
		t.Fatal(err)
	}
	if _, err := a.store.db.Exec(`UPDATE inbox SET received_ms='not-ms' WHERE id=?`, ids[0]); err != nil {
		t.Fatal(err)
	}
	cursor := func() string {
		t.Helper()
		var out string
		if err := a.store.db.QueryRow(`SELECT phase||pos||tail||context_pos||context_done FROM history_catchup WHERE fingerprint=?`, phone.Self().Fingerprint()).Scan(&out); err != nil {
			t.Fatal(err)
		}
		return out
	}
	before := cursor()
	if _, err := a.pageByHand(tctx(t), phone.Self()); err == nil || !historyStoreFailure(err) {
		t.Fatalf("malformed parent row deferred as missing proof: %v", err)
	}
	if got := cursor(); got != before {
		t.Fatalf("malformed parent row moved the cursor: %s -> %s", before, got)
	}
	if n := count(t, a, fmt.Sprintf("history_deferred WHERE recipient_fp='%s'", phone.Self().Fingerprint())); n != 0 {
		t.Fatalf("malformed parent row left %d deferred refs", n)
	}
}

// Held dependents sharing one conflicting source and ledger entry check that
// source and entry once per page, and each keeps its own durable ref.
func TestHistoryCatchupHeldDependentsShareOneCheck(t *testing.T) {
	w, phone, _, ids := historyCatchupFixture(t, 1)
	a := w.alice
	if _, err := a.pageByHand(tctx(t), phone.Self()); err != nil {
		t.Fatal(err)
	}
	var carrier string
	if err := a.store.db.QueryRow(`SELECT carrier FROM history_copies WHERE recipient_fp=?`, phone.Self().Fingerprint()).Scan(&carrier); err != nil {
		t.Fatal(err)
	}
	if _, err := a.store.db.Exec(`UPDATE outbox SET state='expired' WHERE id=?`, carrier); err != nil {
		t.Fatal(err)
	}
	if _, err := a.store.db.Exec(`UPDATE inbox SET body='conflicting source bytes' WHERE id=?`, ids[0]); err != nil {
		t.Fatal(err)
	}
	a.convWork.historyDeferred = nil
	if _, err := a.pageByHand(tctx(t), phone.Self()); err != nil {
		t.Fatal(err)
	}
	fp := phone.Self().Fingerprint()
	source := a.convWork.historyHeld[fp]["in/"+ids[0]]
	if source == nil {
		t.Fatal("conflict not held")
	}
	// Two dependents held on the very same source and ledger entry.
	for _, id := range []string{"!dependent-a", "!dependent-b"} {
		dependent := *source
		a.convWork.historyHeld[fp]["in/"+id] = &dependent
		if _, err := a.store.db.Exec(`INSERT INTO history_deferred(recipient_fp,dir,id) VALUES(?,'in',?)`, fp, id); err != nil {
			t.Fatal(err)
		}
	}
	checks := a.convWork.historyChecks.Load()
	if _, err := a.pageByHand(tctx(t), phone.Self()); err != nil {
		t.Fatal(err)
	}
	if got := a.convWork.historyChecks.Load() - checks; got != 1 {
		t.Fatalf("three holds on one source and ledger entry checked %d times", got)
	}
	if n := count(t, a, fmt.Sprintf("history_deferred WHERE recipient_fp='%s'", fp)); n != 3 {
		t.Fatalf("held refs lost their durable refs: %d", n)
	}
}

// The retry of a repaired held source and the sweep restart that reaches it
// are kept together: a page that fails to write leaves neither recorded, and
// the next healthy pages detect the repair again and release the source.
func TestHistoryCatchupHeldRetrySurvivesFailedPage(t *testing.T) {
	w, phone, conv, ids := historyCatchupFixture(t, 1)
	a := w.alice
	if _, err := a.pageByHand(tctx(t), phone.Self()); err != nil {
		t.Fatal(err)
	}
	fp := phone.Self().Fingerprint()
	var carrier string
	if err := a.store.db.QueryRow(`SELECT carrier FROM history_copies WHERE recipient_fp=?`, fp).Scan(&carrier); err != nil {
		t.Fatal(err)
	}
	if _, err := a.store.db.Exec(`UPDATE outbox SET state='expired' WHERE id=?`, carrier); err != nil {
		t.Fatal(err)
	}
	if _, err := a.store.db.Exec(`UPDATE inbox SET body='conflicting source bytes' WHERE id=?`, ids[0]); err != nil {
		t.Fatal(err)
	}
	a.convWork.historyDeferred = nil
	if _, err := a.pageByHand(tctx(t), phone.Self()); err != nil {
		t.Fatal(err)
	}
	if a.convWork.historyHeld[fp]["in/"+ids[0]] == nil {
		t.Fatal("conflict not held")
	}
	// The repair lands with a new message whose copy the page must write,
	// and that one write fails.
	if _, err := a.store.db.Exec(`UPDATE inbox SET body='row-000' WHERE id=?`, ids[0]); err != nil {
		t.Fatal(err)
	}
	_, root := rootOf(t, w.bob, conv)
	in := envelope.Inner{Kind: envelope.KindMessage, Body: "lands with the repair", Conv: conv, Root: root, LID: protocol.NewID(), Origin: envelope.OriginUI}
	if err := a.verifyAndStore(tctx(t), craft(t, w.bob, a, in)); err != nil {
		t.Fatal(err)
	}
	if _, err := a.store.db.Exec(`CREATE TRIGGER test_history_write_fails BEFORE INSERT ON outbox WHEN NEW.sub='history' BEGIN SELECT RAISE(ABORT,'synthetic history write failure'); END`); err != nil {
		t.Fatal(err)
	}
	if _, err := a.pageByHand(tctx(t), phone.Self()); err == nil || !strings.Contains(err.Error(), "synthetic history write failure") {
		t.Fatalf("injected write failure: %v", err)
	}
	if _, err := a.store.db.Exec(`DROP TRIGGER test_history_write_fails`); err != nil {
		t.Fatal(err)
	}
	for i := 0; i < 3; i++ {
		if _, err := a.pageByHand(tctx(t), phone.Self()); err != nil {
			t.Fatal(err)
		}
	}
	if held := a.convWork.historyHeld[fp]; held != nil {
		t.Fatalf("repaired source stranded after a failed page: %+v", held)
	}
	items := historyCopiedItems(t, a, phone)
	bodies := map[string]bool{}
	for _, it := range items {
		bodies[it.Body] = true
	}
	if len(items) != 3 || !bodies["lands with the repair"] || !bodies["row-000"] {
		t.Fatalf("after the failed page: %+v", items)
	}
}

// MEL-942: a returning linked device gets the most recently active chat's
// newest page first, whatever the conversation ids' alphabetical order.
// recentFirstWorld gives alice a linked phone with no history copied yet and
// two DMs: quiet (older rows) and active (newer rows).
func recentFirstWorld(t *testing.T) (w *world, phone *Agent, quiet, active string) {
	w = newWorld(t, "")
	carol := mustJoin(t, filepath.Join(t.TempDir(), "carol"), w.aliceInvites("carol"), "desk")
	stop := runAgent(t, w.alice)
	runAgent(t, w.bob)
	runAgent(t, carol)
	persons(t, w.alice, w.bob, carol)
	convs := map[string]*Agent{newDM(t, w.bob, w.alice): w.bob, newDM(t, carol, w.alice): carol}
	stop()
	ids := slices.Sorted(maps.Keys(convs))
	quiet, active = ids[0], ids[1] // the alphabetically first chat is the quiet one
	for conv, peer := range convs {
		_, root := rootOf(t, peer, conv)
		base := int64(1000)
		if conv == active {
			base = 900000
		}
		for i := range 3 {
			env := craft(t, peer, w.alice, envelope.Inner{Kind: envelope.KindMessage, Body: fmt.Sprintf("%s-%d", conv[:6], i), Conv: conv, Root: root, LID: protocol.NewID(), Origin: envelope.OriginUI})
			if err := w.alice.verifyAndStore(tctx(t), env); err != nil {
				t.Fatal(err)
			}
			if _, err := w.alice.store.db.Exec(`UPDATE inbox SET received_ms=? WHERE id=?`, base+int64(i), env.ID); err != nil {
				t.Fatal(err)
			}
		}
	}
	stop = runAgent(t, w.alice)
	var awaited chan linkOutcome
	phone, awaited, _ = linkPhone(t, w.alice, "catchup-phone")
	request := pendingLink(t, w.alice)
	stop()
	if err := w.alice.DecideLink(tctx(t), request.ID, true); err != nil {
		t.Fatal(err)
	}
	if result := <-awaited; result.err != nil {
		t.Fatal(result.err)
	}
	if _, err := w.alice.store.db.Exec(`DELETE FROM outbox WHERE recipient=? AND sub='history'`, phone.Address); err != nil {
		t.Fatal(err)
	}
	if _, err := w.alice.store.db.Exec(`DELETE FROM history_catchup WHERE device=?`, phone.Address); err != nil {
		t.Fatal(err)
	}
	if _, err := w.alice.store.db.Exec(`DELETE FROM history_copies WHERE recipient_fp=?`, phone.Self().Fingerprint()); err != nil {
		t.Fatal(err)
	}
	return w, phone, quiet, active
}

func TestHistoryCatchupVisitsRecentlyActiveConversationFirst(t *testing.T) {
	w, phone, quiet, active := recentFirstWorld(t)
	w.alice.convWork.historyLimit.Store(2) // one conversation's page per turn
	if _, err := w.alice.pageByHand(tctx(t), phone.Self()); err != nil {
		t.Fatal(err)
	}
	var first string
	if err := w.alice.store.db.QueryRow(`SELECT conv FROM outbox WHERE recipient=? AND sub='history' AND conv IN (?,?) ORDER BY rowid LIMIT 1`, phone.Address, quiet, active).Scan(&first); err != nil {
		t.Fatal(err)
	}
	if first != active {
		t.Fatalf("catch-up began with the quiet chat %s, not the active %s", first, active)
	}
}

// Even if the first pass can afford just one row per chat, the next
// page of the quieter chat must precede the active chat's deep history.
// Each turn reloads the persisted cursor and uses the real copy ledger.
func TestHistoryCatchupFillsRecentWindowsBeforeDeepHistory(t *testing.T) {
	t.Run("resume", func(t *testing.T) { historyWindows(t, false) })
	t.Run("lost hint", func(t *testing.T) { historyWindows(t, true) })
}

func historyWindows(t *testing.T, loseHint bool) {
	w, phone, quiet, active := recentFirstWorld(t)
	a, dev, ctx := w.alice, phone.Self(), tctx(t)
	stop := runPublished(t, phone)
	eventually(t, "sender selects signed archive reader", func() bool { return a.archivesFor(ctx, dev) })
	stop()
	a.pageEntries = 2
	restarted := false
	for range 20 {
		a.convWork.historyLimit.Store(1)
		more, err := a.historyCatchupPage(ctx, dev)
		if err != nil {
			t.Fatal(err)
		}
		if !more {
			break
		}
		// Interrupt the fill between chats. Losing only the optional
		// window hint may cause a rescan but cannot skip a chat's tail.
		if loseHint && !restarted {
			result, err := a.store.db.Exec(`UPDATE history_catchup SET pos=json_remove(pos,'$.window')
				WHERE device=? AND json_extract(pos,'$.rank')=1 AND json_extract(pos,'$.window')=2`, dev.Address)
			if err != nil {
				t.Fatal(err)
			}
			n, err := result.RowsAffected()
			if err != nil {
				t.Fatal(err)
			}
			restarted = n == 1
		}
	}
	progress, err := a.historyCatchupState(dev)
	if err != nil || restarted != loseHint || progress.phase != "done" {
		t.Fatalf("history walk did not resume and finish: %+v %v", progress, err)
	}
	var order string
	if err := a.store.db.QueryRow(`SELECT group_concat(CASE conv WHEN ? THEN 'A' ELSE 'Q' END,'' ORDER BY rowid)
		FROM outbox WHERE recipient=? AND sub='history' AND conv IN (?,?)`, active, phone.Address, active, quiet).Scan(&order); err != nil {
		t.Fatal(err)
	}
	if order != "AQAQAQ" {
		t.Fatalf("active/quiet copy order %s, want AQAQAQ", order)
	}
}

// Resume a backfill saved by an older build after the reader has already
// received or removed all the history in its first fifty chats.
func TestHistoryCatchupBoundsEmptyConversations(t *testing.T) {
	w, phone, conv, _ := historyCatchupFixture(t, 1)
	a, dev := w.alice, phone.Self()
	if _, err := a.historyCatchupState(dev); err != nil {
		t.Fatal(err)
	}
	ids := make([]string, historyPage)
	for i := range ids {
		ids[i] = fmt.Sprintf("%064x", i+1)
	}
	raw, err := json.Marshal(historyPos{Order: strings.Join(append(ids, conv), ",")})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := a.store.db.Exec(`UPDATE history_catchup SET phase='backfill',pos=? WHERE device=?`, string(raw), dev.Address); err != nil {
		t.Fatal(err)
	}
	if _, err := a.pageByHand(tctx(t), dev); err != nil {
		t.Fatal(err)
	}
	p, err := a.historyCatchupState(dev)
	if err != nil || p.phase != "backfill" || p.pos.Rank != historyPage {
		t.Fatalf("did not yield after %d empty chats: phase=%s rank=%d err=%v", historyPage, p.phase, p.pos.Rank, err)
	}
	if _, err := a.pageByHand(tctx(t), dev); err != nil {
		t.Fatal(err)
	}
	if got := historyCopiedItems(t, a, phone); len(got) != 1 || got[0].Body != "row-000" {
		t.Fatalf("expected the remaining chat exactly once, got %d copies", len(got))
	}
}

// A conversation listed only after catch-up ranked the chats (a group whose
// context arrived meanwhile) is still copied before catch-up finishes.
func TestHistoryCatchupWalksConversationListedLate(t *testing.T) {
	w, phone, quiet, _ := recentFirstWorld(t)
	db := w.alice.store.db
	for _, q := range []string{`CREATE TEMP TABLE late_conv AS SELECT * FROM conversations WHERE id=?`, `DELETE FROM conversations WHERE id=?`} {
		if _, err := db.Exec(q, quiet); err != nil {
			t.Fatal(err)
		}
	}
	if _, err := w.alice.pageByHand(tctx(t), phone.Self()); err != nil {
		t.Fatal(err)
	}
	// Stand where the ranked walk has just passed its last conversation
	// (one turn here walks it whole), then list the quiet chat.
	var pos string
	if err := db.QueryRow(`SELECT pos FROM history_catchup WHERE device=?`, phone.Address).Scan(&pos); err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(pos, `"rank":1`) || strings.Contains(pos, quiet) {
		t.Fatalf("ranked walk position %s", pos)
	}
	for _, q := range []string{`UPDATE history_catchup SET phase='backfill' WHERE device=?`, `INSERT INTO conversations SELECT * FROM late_conv`} {
		var args []any
		if strings.Contains(q, "?") {
			args = append(args, phone.Address)
		}
		if _, err := db.Exec(q, args...); err != nil {
			t.Fatal(err)
		}
	}
	for range 50 {
		more, err := w.alice.pageByHand(tctx(t), phone.Self())
		if err != nil {
			t.Fatal(err)
		}
		if !more {
			break
		}
	}
	var n int
	if err := db.QueryRow(`SELECT count(*) FROM history_copies WHERE recipient_fp=? AND conv=?`, phone.Self().Fingerprint(), quiet).Scan(&n); err != nil {
		t.Fatal(err)
	}
	if n != 3 {
		t.Fatalf("copied %d of the late-listed chat's 3 messages", n)
	}
}
