package client

import (
	"fmt"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/misunders2d/agentnet/internal/envelope"
	"github.com/misunders2d/agentnet/internal/protocol"
	"github.com/misunders2d/agentnet/internal/sqlitedb"
)

// idleStores opens a fresh store and one migrated from the step before
// idleLookupSchema, the two ways a device meets the idle-feedback steps.
func idleStores(t *testing.T) map[string]*store {
	t.Helper()
	step := slices.Index(schema, idleLookupSchema)
	if step < 0 || schema[step+1] != archiveCoverSchema {
		t.Fatal("idleLookupSchema and archiveCoverSchema are not appended together")
	}
	migrated := filepath.Join(t.TempDir(), "agent.db")
	old, err := sqlitedb.Open(migrated, schema[:step])
	if err != nil {
		t.Fatal(err)
	}
	old.Close()
	out := map[string]*store{}
	for name, path := range map[string]string{"fresh": filepath.Join(t.TempDir(), "agent.db"), "migrated": migrated} {
		s, err := openStore(path)
		if err != nil {
			t.Fatalf("%s: %v", name, err)
		}
		t.Cleanup(func() { s.db.Close() })
		out[name] = s
	}
	return out
}

// The lookups a catch-up repeats while the page is open read indexes, never
// the outbox rows with their inline envelopes (idleLookupSchema): history
// progress for each device from its covering index alone, a chat's controls
// and a reply receiver's waiting count by their own keys.
func TestIdleLookupPlans(t *testing.T) {
	for name, s := range idleStores(t) {
		// Rows of every kind, so a plan is not one only an empty table gets.
		if _, err := s.db.Exec(`WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i<3000)
			INSERT INTO outbox(id,recipient,recipient_fp,body,envelope,state,created_at,conv,lid,sub,ref_id)
			SELECT 'o'||i,'peer/x','f','',hex(randomblob(64)),'delivered',i,'c'||(i%3),'l'||i,CASE i%4 WHEN 0 THEN 'history' WHEN 1 THEN 'device-history' END,CASE WHEN i%5=0 THEN 'r'||i END FROM n`); err != nil {
			t.Fatal(err)
		}
		for _, c := range []struct {
			what, query string
			args        []any
			want        string
		}{
			{"HistoryProgress", historyCopyStates, nil, "SEARCH o USING COVERING INDEX outbox_carrier_state (id=?)"},
			{"deviceHistoryProgress", deviceHistoryCopyStates, nil, "SEARCH o USING COVERING INDEX outbox_carrier_state (id=?)"},
			{"convControls", convControlsSQL(convControlsIn, convControlsOut), []any{"c1", "self", "fp", "c1"}, "SEARCH o USING INDEX outbox_conv_ref (conv=? AND ref_id>?)"},
			{"legacyControls", legacyControlsQuery, []any{"peer/x", "self", "fp", "peer/x"}, "SEARCH o USING INDEX outbox_ref (ref_id>?)"},
			{"reply receiver", replyReceiverWaiting, []any{"b"}, "SEARCH o USING INDEX outbox_reply_receiver (reply_receiver=?)"},
			{"syncWindow", syncWindowQuery, []any{"peer/x", "f", "peer/x", "f"}, "COVERING INDEX outbox_archive_staged"},
			{"conversationPeers", conversationPeersQuery, nil, "COVERING INDEX outbox_direct_peer"},
			{"groupHistoryBatchPresent", groupHistoryBatchPresentQuery, []any{"c1", "peer/x", "f", protocol.CapGroup, protocol.CapTopicContext}, "INDEX outbox_group_carriers"},
		} {
			plan := queryPlan(t, s.db.reads, recordedQuery{c.query, c.args})
			if !strings.Contains(plan, c.want) {
				t.Errorf("%s %s: plan\n%s\nwant %s", name, c.what, plan, c.want)
			}
			if scansInOrOut.MatchString(plan) {
				t.Errorf("%s %s scans a table: %s", name, c.what, plan)
			}
		}
	}
}

// A device thread's controls are the rows device_thread_links names for its
// peer: native ones by sender or recipient, imported ones by the peer their
// history names, and no chat's.
func TestLegacyControlsMatchThreadLinks(t *testing.T) {
	s := idleStores(t)["fresh"]
	for _, q := range []string{
		`INSERT INTO inbox(id,sender,ts,kind,body,received_at,state,sub,ref_id,ref_fp,conv) VALUES
			('in-native','peer/x',1,'message','b',1,'','reaction','m','f',NULL),('in-other','peer/y',1,'message','b',1,'','reaction','m','f',NULL),('both','peer/x',1,'message','b',1,'','reaction','m','f',NULL),
			('in-imported','me/phone',1,'message','b',1,'','status','m','f',NULL),('in-moved','peer/x',1,'message','b',1,'','status','m','f',NULL),
			('in-chat','peer/x',1,'message','b',1,'','reaction','m','f','C'),('in-plain','peer/x',1,'message','b',1,'',NULL,NULL,NULL,NULL)`,
		`INSERT INTO outbox(id,recipient,body,envelope,state,created_at,sub,ref_id,ref_fp,conv) VALUES
			('out-native','peer/x','b','{}','delivered',1,'revision','m','f',NULL),('out-other','peer/y','b','{}','delivered',1,'revision','m','f',NULL),('both','peer/y','b','{}','delivered',1,'revision','m','f',NULL),
			('out-imported','me/phone','b','{}','delivered',1,'status','m','f',NULL),('out-moved','peer/x','b','{}','delivered',1,'status','m','f',NULL),
			('out-chat','peer/x','b','{}','delivered',1,'revision','m','f','C'),('out-plain','peer/x','b','{}','delivered',1,NULL,NULL,NULL,NULL)`,
		`INSERT INTO device_history_rows(storage,id,recipient,recipient_fp,peer,direction,author_fp,hash,reply_to,at) VALUES
			('in','in-imported','','','peer/x','in','','','',1),('in','in-moved','','','peer/y','in','','','',1),
			('out','out-imported','','','peer/x','out','','','',1),('out','out-moved','','','peer/y','out','','','',1),
			('in','out-other','','','peer/x','in','','','',1)`,
	} {
		if _, err := s.db.Exec(q); err != nil {
			t.Fatal(err)
		}
	}
	for peer, want := range map[string]string{
		"peer/x": "[in/both in/in-imported in/in-native out/out-imported out/out-native]", "peer/y": "[in/in-moved in/in-other out/both out/out-moved out/out-other]", "me/phone": "[]",
	} {
		rows, err := legacyControlsIn(s.db, peer, "self", "fp")
		if err != nil {
			t.Fatal(err)
		}
		var got, linked []string
		for _, r := range rows {
			storage := "in"
			if r.isOut {
				storage = "out"
			}
			got = append(got, storage+"/"+r.id)
			if r.isOut && (r.author != "self" || r.authorFP != "fp") {
				t.Errorf("%s: %+v", peer, r)
			}
		}
		links, err := s.db.Query(`SELECT l.storage||'/'||l.id FROM device_thread_links l WHERE l.peer=? AND l.id NOT LIKE '%plain'`, peer)
		if err != nil {
			t.Fatal(err)
		}
		for links.Next() {
			var id string
			if err := links.Scan(&id); err != nil {
				t.Fatal(err)
			}
			linked = append(linked, id)
		}
		links.Close()
		slices.Sort(got)
		slices.Sort(linked)
		if fmt.Sprint(got) != want || fmt.Sprint(linked) != want {
			t.Errorf("%s: controls %v, thread links %v, want %s", peer, got, linked, want)
		}
	}
}

// Where a history file's request stands is extra: when that lookup fails, the
// chat still opens and the file can still be requested.
func TestConvMessagesFilesWithoutRequestState(t *testing.T) {
	s := idleStores(t)["fresh"]
	for _, q := range []string{
		`INSERT INTO inbox(id,sender,ts,kind,body,received_at,received_ms,state,conv,lid,verified_by) VALUES('m','peer/x',1,'message','b',1,1000,'','C','m','f')`,
		`INSERT INTO attachments(message_id,blob_id,name,size,sha256,ct_size,ct_sha256) VALUES('m','` + historyBlob + `0','a',1,'x',0,''),('m','` + historyBlob + `1','b',1,'y',0,'')`,
		`INSERT INTO file_requests(message_id,sha256,state,updated_at) VALUES('m','y','requested',1)`,
	} {
		if _, err := s.db.Exec(q); err != nil {
			t.Fatal(err)
		}
	}
	want := func(states ...string) {
		t.Helper()
		msgs, err := s.convMessages("C", "me/desk", "fp", nil)
		if err != nil || len(msgs) != 1 || len(msgs[0].Attachments) != 2 {
			t.Fatalf("%v %+v", err, msgs)
		}
		for i, f := range msgs[0].Attachments {
			if f.Name != string("ab"[i]) || f.Availability != states[i] {
				t.Errorf("file %d: %s %q, want %q", i, f.Name, f.Availability, states[i])
			}
		}
	}
	want("requestable", "requested")
	if _, err := s.db.Exec(`DROP TABLE file_requests`); err != nil {
		t.Fatal(err)
	}
	want("requestable", "requestable")
}

// A history-archive part's uploads (sent_attachments, uploads; the part is an
// outbox row of no chat) mark history progress ("vh"), not every chat ("v*"),
// on fresh and migrated stores alike; a message of a chat still marks that
// chat, an unknown one still every chat, and the steps stay scoped.
func TestArchiveUploadsMarkHistory(t *testing.T) {
	for name, s := range idleStores(t) {
		a := &Agent{store: s}
		if !a.ViewKeysScoped() {
			t.Fatalf("%s: not scoped", name)
		}
		for _, q := range []string{
			`INSERT INTO outbox(id,recipient,body,envelope,state,created_at,sub) VALUES('part','admin/phone','','{}','archive_uploading',1,'history-archive')`,
			`INSERT INTO outbox(id,recipient,body,envelope,state,created_at,conv) VALUES('msg','peer/x','b','{}','queued',1,'C1')`,
		} {
			if _, err := s.db.Exec(q); err != nil {
				t.Fatal(err)
			}
		}
		_, before, err := a.ChatViewMark("C2")
		if err != nil {
			t.Fatal(err)
		}
		for _, c := range []struct {
			write string
			want  []string
		}{
			{`INSERT INTO sent_attachments(message_id,blob_id,name,size,sha256) VALUES('part','b1','part.zip',1,'x')`, []string{"vh"}},
			{`INSERT INTO uploads(blob_id,message_id,state) VALUES('b1','part','uploading')`, []string{"vh"}},
			{`UPDATE uploads SET state='done' WHERE blob_id='b1'`, []string{"vh"}},
			{`DELETE FROM sent_attachments WHERE message_id='part'`, []string{"vh"}},
			{`INSERT INTO uploads(blob_id,message_id,state) VALUES('b2','msg','uploading')`, []string{"vc:C1"}},
			{`INSERT INTO uploads(blob_id,message_id,state) VALUES('b3','gone','uploading')`, []string{"v*"}},
			{`INSERT INTO sent_attachments(message_id,blob_id,name,size,sha256) VALUES('gone','b3','x',1,'x')`, []string{"v*"}},
		} {
			_, mark, err := a.ViewDirtySince(0)
			if err != nil {
				t.Fatal(err)
			}
			if _, err = s.db.Exec(c.write); err != nil {
				t.Fatalf("%s: %s: %v", name, c.write, err)
			}
			if keys, _, _ := a.ViewDirtySince(mark); !slices.Equal(keys, c.want) {
				t.Errorf("%s: %s: keys %v, want %v", name, c.write, keys, c.want)
			}
			if c.want[0] == "vh" {
				if _, after, _ := a.ChatViewMark("C2"); after != before {
					t.Errorf("%s: %s moved another chat's mark", name, c.write)
				}
			} else {
				_, before, _ = a.ChatViewMark("C2")
			}
		}
	}
}

// A retried hold whose source conflicts again changes nothing (the same
// place, its deferred row already there) and writes nothing: no history progress mark and no change
// event. Rewriting the unchanged place woke the page on every sweep. (A paced
// restart, restartDeferredHistory, reseeds and walks the contexts again: that
// is progress, once a minute at most.)
func TestHistoryCatchupHeldSweepWritesNothing(t *testing.T) {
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
	key := "in/" + ids[0]
	restart := func() {
		t.Helper()
		if !a.restartDeferredHistory(time.Now()) {
			t.Fatal("unpaced restart refused")
		}
	}
	sweep := func() {
		t.Helper()
		if _, err := a.pageByHand(tctx(t), phone.Self()); err != nil {
			t.Fatal(err)
		}
		if a.convWork.historyHeld[phone.Self().Fingerprint()][key] == nil {
			t.Fatalf("not held: %+v", a.convWork.historyHeld)
		}
	}
	restart()
	sweep() // holds it
	sweep() // the walk the restart began ends
	var place string
	if err := a.store.db.QueryRow(`SELECT phase||pos||tail||context_pos||context_done FROM history_catchup WHERE fingerprint=?`, phone.Self().Fingerprint()).Scan(&place); err != nil {
		t.Fatal(err)
	}
	for i := 0; i < 3; i++ {
		// The retained ledger entry the hold watches changes, so the hold is
		// retried, and the source conflicts again: deferred again (already
		// deferred), at the same place.
		if res, err := a.store.db.Exec(`UPDATE history_copies SET hash=? WHERE recipient_fp=? AND source_id=?`, fmt.Sprintf("other-ledger-%d", i), phone.Self().Fingerprint(), ids[0]); err != nil {
			t.Fatal(err)
		} else if n, _ := res.RowsAffected(); n != 1 {
			t.Fatalf("ledger entries changed: %d", n)
		}
		_, mark, err := a.ViewDirtySince(0)
		if err != nil {
			t.Fatal(err)
		}
		seq, _ := a.Changed()
		sweep()
		if keys, _, _ := a.ViewDirtySince(mark); len(keys) != 0 {
			t.Fatalf("sweep %d of an unchanged held source marked %v", i, keys)
		}
		if now, _ := a.Changed(); now != seq {
			t.Fatalf("sweep %d of an unchanged held source announced a change (%d -> %d)", i, seq, now)
		}
	}
	var now string
	if err := a.store.db.QueryRow(`SELECT phase||pos||tail||context_pos||context_done FROM history_catchup WHERE fingerprint=?`, phone.Self().Fingerprint()).Scan(&now); err != nil {
		t.Fatal(err)
	}
	if now != place {
		t.Fatalf("the place moved %q -> %q", place, now)
	}
	var deferred int
	if err := a.store.db.QueryRow(`SELECT count(*) FROM history_deferred WHERE recipient_fp=? AND dir='in' AND id=?`, phone.Self().Fingerprint(), ids[0]).Scan(&deferred); err != nil || deferred != 1 {
		t.Fatalf("the held source is not deferred (%d, %v)", deferred, err)
	}
}

// A direct-history sweep of pending rows that stay pending (an original the
// phone may still receive itself) writes nothing: not the job's unchanged
// place, not the unchanged metadata row (which marked the peer's device
// thread), no commit and no change event.
func TestDeviceHistoryPendingSweepWritesNothing(t *testing.T) {
	w, phone, _, _ := historyCatchupFixture(t, 0)
	a := w.alice
	sent, err := a.SendMessage(tctx(t), Outgoing{To: phone.Address, Kind: envelope.KindQuestion, Body: "to the phone itself"})
	if err != nil {
		t.Fatal(err)
	}
	if _, err = a.store.db.Exec(`UPDATE outbox SET state=? WHERE id=?`, protocol.StateCustody, sent.ID); err != nil {
		t.Fatal(err)
	}
	page := func() {
		t.Helper()
		a.convWork.mu.Lock()
		a.convWork.historyDeferred = nil // an evidence wake: the pending sweep runs again
		a.convWork.mu.Unlock()
		if _, err := a.deviceHistoryPage(phone.Self()); err != nil {
			t.Fatal(err)
		}
	}
	for range 4 {
		page()
	}
	pending := func() int {
		var n int
		if err := a.store.db.QueryRow(`SELECT count(*) FROM device_history_pending WHERE recipient_fp=? AND storage='out' AND id=?`, phone.Self().Fingerprint(), sent.ID).Scan(&n); err != nil {
			t.Fatal(err)
		}
		return n
	}
	if pending() != 1 {
		t.Fatal("the original in custody is not pending")
	}
	for i := 0; i < 3; i++ {
		_, mark, err := a.ViewDirtySince(0)
		if err != nil {
			t.Fatal(err)
		}
		seq, _ := a.Changed()
		page()
		if keys, _, _ := a.ViewDirtySince(mark); len(keys) != 0 {
			t.Fatalf("sweep %d of unchanged pending rows marked %v", i, keys)
		}
		if now, _ := a.Changed(); now != seq {
			t.Fatalf("sweep %d of unchanged pending rows announced a change (%d -> %d)", i, seq, now)
		}
		if pending() != 1 {
			t.Fatalf("sweep %d dropped the pending original", i)
		}
	}
}

// syncInvitations with zero invitation views changed and zero copies queued
// must roll back without committing or announcing a change (MEL-928). An empty
// commit on every historyTurn fired unscoped SSE events and busted the overview
// cache every ~1.5 s while deferred rows remained.
func TestSyncInvitationsNoOpWritesNothing(t *testing.T) {
	w, _, _, _ := historyCatchupFixture(t, 0)
	a := w.alice
	for i := 0; i < 3; i++ {
		_, mark, err := a.ViewDirtySince(0)
		if err != nil {
			t.Fatal(err)
		}
		before, _ := a.ViewChanges()
		more, err := a.syncInvitations()
		if err != nil {
			t.Fatalf("pass %d: %v", i, err)
		}
		if more {
			t.Fatalf("pass %d: reported more=true with no invitations", i)
		}
		if keys, _, _ := a.ViewDirtySince(mark); len(keys) != 0 {
			t.Fatalf("pass %d: no-op syncInvitations marked %v", i, keys)
		}
		if after, _ := a.ViewChanges(); after != before {
			t.Fatalf("pass %d: no-op syncInvitations advanced ViewChanges %+v -> %+v", i, before, after)
		}
	}
}

// historyTurn's clean-store skip avoids re-reading unchanged upkeep syncs across
// consecutive turns, and immediately invalidates when any store write occurs
// (MEL-928).
func TestHistoryTurnUpkeepCleanSkipInvalidatesOnWrite(t *testing.T) {
	w, phone, _, _ := historyCatchupFixture(t, 0)
	a := w.alice
	ctx := tctx(t)
	// Drain initial upkeep so upkeepClean latches.
	for i := 0; i < 6; i++ {
		a.convWork.historyNotBefore.Store(0)
		a.historyTurn(ctx)
	}
	a.convWork.mu.Lock()
	clean := a.convWork.upkeepClean
	ver := a.convWork.upkeepVersion
	a.convWork.mu.Unlock()
	if !clean {
		t.Fatal("upkeepClean did not latch after idle historyTurn passes")
	}
	// A fresh store write (marking a message read) must advance store.version()
	// and invalidate the clean-skip on the next historyTurn.
	if _, err := a.SendMessage(ctx, Outgoing{To: phone.Address, Kind: envelope.KindMessage, Body: "invalidate upkeep cache"}); err != nil {
		t.Fatal(err)
	}
	nowVer, ok := a.store.version()
	if !ok || nowVer == ver {
		t.Fatalf("store.version() did not advance after write: before=%+v after=%+v ok=%v", ver, nowVer, ok)
	}
	// A pass that itself observes writes (verBefore != verAfter) must NOT latch
	// upkeepClean on that pass; only a genuinely unchanged pass may latch clean.
	a.convWork.mu.Lock()
	a.convWork.upkeepClean = false
	a.convWork.mu.Unlock()
	if _, err := a.SetReminder(a.lastOutboxID(t), time.Now().Add(time.Hour)); err != nil {
		t.Fatal(err)
	}
	a.runHistoryUpkeep() // syncReminders writes the carrier -> verAfter != verBefore
	a.convWork.mu.Lock()
	latchedOnWrite := a.convWork.upkeepClean
	a.convWork.mu.Unlock()
	if latchedOnWrite {
		t.Fatal("runHistoryUpkeep latched upkeepClean despite store version advancing during pass")
	}
	a.runHistoryUpkeep() // now genuinely unchanged -> latches clean
	a.convWork.mu.Lock()
	latchedOnIdle := a.convWork.upkeepClean
	a.convWork.mu.Unlock()
	if !latchedOnIdle {
		t.Fatal("runHistoryUpkeep did not latch upkeepClean on subsequent unchanged pass")
	}
}

func (a *Agent) lastOutboxID(t *testing.T) string {
	t.Helper()
	var id string
	if err := a.store.db.QueryRow(`SELECT id FROM outbox WHERE sub IS NULL ORDER BY rowid DESC LIMIT 1`).Scan(&id); err != nil {
		t.Fatal(err)
	}
	return id
}

// historySweepMemo must reuse entries only while store.version() and recipient
// match, and clear on any store write or restartSweeps() (MEL-928).
func TestHistorySweepMemoInvalidatesOnWriteAndRestart(t *testing.T) {
	var w historyCatchupWork
	v1 := storeVersion{changes: 10, dataVer: 1}
	v2 := storeVersion{changes: 11, dataVer: 1}
	m1 := w.sweepMemoFor("u/phone", "fp-1", v1, true)
	m1.markPresent("in/dep1")
	m1.markFailed("in/dep2", ErrGroupContextPending)
	if !m1.isPresent("in/dep1") || m1.failedErr("in/dep2") != ErrGroupContextPending {
		t.Fatal("memo did not retain present/failed dependency entries")
	}
	if got := w.sweepMemoFor("u/phone", "fp-1", v1, true); got != m1 {
		t.Fatal("same version+recipient did not reuse memo")
	}
	if got := w.sweepMemoFor("u/phone", "fp-1", v2, true); got == m1 || got.isPresent("in/dep1") || got.failedErr("in/dep2") != nil {
		t.Fatal("store version change did not invalidate memo")
	}
	m2 := w.sweepMemoFor("u/phone", "fp-1", v2, true)
	m2.markPresent("in/dep3")
	w.restartSweeps()
	if got := w.sweepMemoFor("u/phone", "fp-1", v2, true); got == m2 || got.isPresent("in/dep3") {
		t.Fatal("restartSweeps did not clear memo")
	}
	if got := w.sweepMemoFor("u/phone", "fp-1", v2, false); got != nil {
		t.Fatal("ok=false must fail closed to nil memo")
	}
}

// runDirectHistoryUpkeep must NOT latch directClean while a device has due
// direct-history rows waiting on ownSyncReader (e.g. reader not yet advertising
// CapDeviceHistory). When that reader becomes capable without any SQLite write
// on the sender, the next wake must still queue the direct-history copy.
func TestDirectHistoryUpkeepRetriesWhenReaderBecomesCapable(t *testing.T) {
	w, phone, _, _ := historyCatchupFixture(t, 0)
	a := w.alice
	ctx := tctx(t)
	if _, err := a.SendMessage(ctx, Outgoing{To: w.bob.Address, Kind: envelope.KindQuestion, Body: "direct history waiting for reader"}); err != nil {
		t.Fatal(err)
	}
	stopPhone := runPublished(t, phone)
	waitNamedAgentCaps(t, phone)
	signCapsAfter(t, phone, without(ownCaps, protocol.CapDeviceHistory))
	label, name, _ := protocol.SplitAddress(phone.Address)
	eventually(t, "sender sees reader without CapDeviceHistory", func() bool {
		var profile protocol.Profile
		err := a.hub.do(ctx, "GET", "/v1/agents/"+label+"/"+name+"/profile", nil, &profile)
		return err == nil && !profile.Supports(phone.Address, phone.Self().SignKey, protocol.CapDeviceHistory)
	})
	// Run historyTurn so historyDeferred is populated and direct upkeep sees due+incapable reader.
	for i := 0; i < 3; i++ {
		a.convWork.historyNotBefore.Store(0)
		a.historyTurn(ctx)
	}
	a.convWork.mu.Lock()
	cleanWhileDeferred := a.convWork.directClean
	a.convWork.mu.Unlock()
	if cleanWhileDeferred {
		t.Fatal("runDirectHistoryUpkeep latched directClean while reader lacked CapDeviceHistory")
	}
	deviceHistoryCount := func() int {
		var n int
		if err := a.store.db.QueryRow(`SELECT count(*) FROM outbox WHERE recipient=? AND sub='device-history'`, phone.Address).Scan(&n); err != nil {
			t.Fatal(err)
		}
		return n
	}
	if n := deviceHistoryCount(); n != 0 {
		t.Fatalf("unexpected device-history copy before reader capability: %d", n)
	}
	// Now advertise CapDeviceHistory on phone without writing to alice's SQLite store.
	signCapsAfter(t, phone, without(ownCaps, protocol.CapHistoryArchive))
	eventually(t, "sender sees reader with CapDeviceHistory", func() bool {
		var profile protocol.Profile
		err := a.hub.do(ctx, "GET", "/v1/agents/"+label+"/"+name+"/profile", nil, &profile)
		return err == nil && profile.Supports(phone.Address, phone.Self().SignKey, protocol.CapDeviceHistory)
	})
	stopPhone()
	a.runDirectHistoryUpkeep()
	if n := deviceHistoryCount(); n == 0 {
		t.Fatal("runDirectHistoryUpkeep skipped newly capable reader on unchanged store")
	}
}

// A missing input can skip its sweep only when neither a current register nor
// its legacy source is present. A write between passes must be visible.
func TestHistoryUpkeepInputs(t *testing.T) {
	s, err := openStore(filepath.Join(t.TempDir(), "agent.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer s.db.Close()
	check := func(table string, want upkeepSources) {
		t.Helper()
		if got, err := s.upkeepSources(); err != nil || got != want {
			t.Fatalf("sources after %s: %+v, want %+v, err %v", table, got, want, err)
		}
	}
	check("open", upkeepSources{})
	for _, tc := range []struct {
		table, values string
		want          upkeepSources
	}{
		{"conversations", "('c','{}','dm','peer',1)", upkeepSources{roots: true}},
		{"read_marks", "('me','c','fp','id')", upkeepSources{reads: true}},
		{"attention_marks", "('me','c','fp','id','read',1,'writer')", upkeepSources{reads: true}},
		{"own_invitation_views", "('i','self','fp',1,'{}')", upkeepSources{invitations: true}},
		{"group_invitations", "('i','out','c','p','a','f','{}','pending',NULL)", upkeepSources{invitations: true}},
		{"topic_titles", "('me','c','t','title',1,'writer')", upkeepSources{titles: true}},
		{"topic_state", "('peer','t','title',NULL,NULL,NULL,1)", upkeepSources{titles: true}},
		{"topic_locations", "('me','c','t','{}')", upkeepSources{locations: true}},
		{"reminder_marks", "('me','c','fp','id',1,'pending',1,'writer')", upkeepSources{reminders: true}},
		{"reminders", "(message,due_at,state,rev,created_at,updated_at) VALUES ('id',1,'pending',1,1,1)", upkeepSources{reminders: true}},
		{"person_blocks", "('me','p',1,1,'writer')", upkeepSources{blocks: true}},
		{"direct_topic_placements", "('me','peer','id','author','t',1,'writer',0,'','','')", upkeepSources{placements: true}},
		{"agent_models", "('key','id','{}',1)", upkeepSources{models: true}},
	} {
		values := tc.values
		if tc.table != "reminders" {
			values = "VALUES " + values
		}
		if _, err := s.db.Exec("INSERT INTO " + tc.table + " " + values); err != nil {
			t.Fatalf("%s: %v", tc.table, err)
		}
		check(tc.table, tc.want)
		if _, err := s.db.Exec("DELETE FROM " + tc.table); err != nil {
			t.Fatal(err)
		}
	}
	check("remove", upkeepSources{})
}
