package client

import (
	"encoding/json"
	"path/filepath"
	"testing"
	"time"

	"github.com/misunders2d/agentnet/internal/envelope"
)

func TestHistoryCatchupPreservesOriginalGroupMetadataAndRevision(t *testing.T) {
	w, _, packet, stops := groupTurnsFixture(t)
	a, conv := w.alice, packet.State.Conv
	p6Member(t, a, w.bob, conv)
	phone, awaited, _ := linkPhone(t, a, "source-metadata-phone")
	request := pendingLink(t, a)
	stops[a]()
	if err := a.DecideLink(tctx(t), request.ID, true); err != nil {
		t.Fatal(err)
	}
	if result := <-awaited; result.err != nil {
		t.Fatal(result.err)
	}
	sent, err := a.SendConv(tctx(t), conv, ConvOutgoing{Body: "original topic message", Topic: "new"})
	if err != nil {
		t.Fatal(err)
	}
	ref, err := a.RefOf(conv, sent.ID, "out")
	if err != nil {
		t.Fatal(err)
	}
	if _, err = a.Revise(tctx(t), ref, "visible revised topic message"); err != nil {
		t.Fatal(err)
	}
	rows, err := a.historySourceRows(a.store.db, "conv=? AND lid=? AND dir='out'", "conv,ms,id", 1, conv, sent.LID)
	if err != nil || len(rows) != 1 {
		t.Fatalf("original source: %d %v", len(rows), err)
	}
	original, err := a.historySourceItem(a.store.db, rows[0])
	if err != nil {
		t.Fatal(err)
	}
	if original.Topic == "" || original.Human == nil {
		t.Fatalf("fixture lacks signed metadata: topic=%t audience=%t", original.Topic != "", original.Human != nil)
	}
	selected, err := a.groupHistorySources(a.store.db, conv, sent.LID, a.Self().Fingerprint(), 0, 2)
	if err != nil || len(selected) != 1 {
		t.Fatalf("selected source: %d %v", len(selected), err)
	}
	legacy := HistoryItem{V: 1, Kind: envelope.KindMessage, From: original.From, FromKey: original.FromKey, ID: original.ID, LID: original.LID, TS: original.TS, At: original.At, Body: "visible revised topic message", ReplyTo: original.ReplyTo, Origin: original.Origin, Emotion: original.Emotion, ReceiverRoute: original.ReceiverRoute, Attachments: original.Attachments}
	if historyRef(conv, selected[0].item) != historyRef(conv, legacy) {
		t.Fatal("existing signed selected projection changed")
	}
	for pages := 0; ; pages++ {
		more, e := a.pageByHand(tctx(t), phone.Self())
		if e != nil || pages > 10 {
			t.Fatalf("catch-up: %d %v", pages, e)
		}
		if !more {
			break
		}
	}
	var found, edit bool
	for _, item := range historyCopiedItems(t, a, phone) {
		if item.LID == sent.LID {
			if historyRef(conv, item) != historyRef(conv, original) || item.Body != original.Body {
				t.Fatal("own original was projected or lost signed metadata")
			}
			if item.Topic != original.Topic || item.Human == nil {
				t.Fatal("own original topic/audience missing")
			}
			found = true
		}
		if item.Sub == envelope.SubRevision && item.Ref != nil && item.Ref.ID == sent.LID {
			var change envelope.Revision
			if json.Unmarshal([]byte(item.Body), &change) != nil || change.Text != "visible revised topic message" {
				t.Fatal("separate revision changed")
			}
			edit = true
		}
	}
	if !found || !edit {
		t.Fatalf("original/revision separate copies: %v/%v", found, edit)
	}
}

func TestHistoryCatchupIntentionalExclusionDoesNotStayDeferred(t *testing.T) {
	_, a, phone, packet := groupHistoryLinkedFixture(t)
	sent, err := a.SendConv(tctx(t), packet.State.Conv, ConvOutgoing{Body: "then deliberately retracted"})
	if err != nil {
		t.Fatal(err)
	}
	ref, err := a.RefOf(packet.State.Conv, sent.ID, "out")
	if err != nil {
		t.Fatal(err)
	}
	if _, err = a.Retract(tctx(t), ref, "removed by its author"); err != nil {
		t.Fatal(err)
	}
	rows, err := a.historySourceRows(a.store.db, "dir='out' AND conv=? AND lid=?", "conv,ms,id", 1, packet.State.Conv, sent.LID)
	if err != nil || len(rows) != 1 {
		t.Fatalf("retained source: %d %v", len(rows), err)
	}
	if copy, err := a.prepareHistorySource(phone.Self(), rows[0]); err != nil || copy != nil {
		t.Fatalf("source must be deliberately excluded: %v %v", copy != nil, err)
	}
	if _, err = a.store.db.Exec(`INSERT INTO history_deferred(recipient_fp,dir,id) VALUES(?,'out',?)`, phone.Self().Fingerprint(), rows[0].in.ID); err != nil {
		t.Fatal(err)
	}
	for pages := 0; ; pages++ {
		more, e := a.pageByHand(tctx(t), phone.Self())
		if e != nil || pages > 10 {
			t.Fatalf("catch-up: %d %v", pages, e)
		}
		if !more {
			break
		}
	}
	var n int
	if err = a.store.db.QueryRow(`SELECT count(*) FROM history_deferred WHERE recipient_fp=? AND dir='out' AND id=?`, phone.Self().Fingerprint(), rows[0].in.ID).Scan(&n); err != nil || n != 0 {
		t.Fatalf("intentional exclusion remained deferred: %d %v", n, err)
	}
	for _, item := range historyCopiedItems(t, a, phone) {
		if item.LID == sent.LID {
			t.Fatal("retracted original copied")
		}
	}
}

func TestHistoryCatchupIdleGroupHold(t *testing.T) {
	_, a, phone, packet := groupHistoryLinkedFixture(t)
	dev := phone.Self()
	sent, err := a.SendConv(tctx(t), packet.State.Conv, ConvOutgoing{Body: "idle hold fixture"})
	if err != nil {
		t.Fatal(err)
	}
	drain := func() {
		t.Helper()
		for i := 0; i < 20; i++ {
			more, err := a.pageByHand(tctx(t), dev)
			if err != nil {
				t.Fatal(err)
			}
			if !more {
				return
			}
		}
		t.Fatal("history did not settle")
	}
	wakes := func(label string, maxChecks int64) {
		t.Helper()
		const n = 5
		before, started := a.convWork.historyChecks.Load(), time.Now()
		for i := 0; i < n; i++ {
			if more, err := a.pageByHand(tctx(t), dev); more || err != nil {
				t.Fatalf("idle wake %d: more=%v err=%v", i, more, err)
			}
		}
		checks := a.convWork.historyChecks.Load() - before
		t.Logf("%s: %d wakes in %v, %d held checks", label, n, time.Since(started), checks)
		if checks > maxChecks {
			t.Fatalf("%s: ran %d held checks, want at most %d", label, checks, maxChecks)
		}
	}
	drain()
	wakes("settled", 0)
	var carrier, hash, source string
	if err := a.store.db.QueryRow("SELECT carrier,hash,source_id FROM history_copies WHERE recipient_fp=? AND lid=?", dev.Fingerprint(), sent.LID).Scan(&carrier, &hash, &source); err != nil {
		t.Fatal(err)
	}
	exec := func(query string, args ...any) {
		t.Helper()
		if _, err := a.store.db.Exec(query, args...); err != nil {
			t.Fatal(err)
		}
	}
	exec("UPDATE outbox SET state='expired' WHERE id=?", carrier)
	exec("UPDATE history_copies SET hash='conflicting hash' WHERE carrier=?", carrier)
	a.restartDeferredHistory(time.Now())
	drain()
	key := "out/" + source
	if a.convWork.historyHeld[dev.Fingerprint()][key] == nil {
		t.Fatal("group source was not held")
	}
	// An independent writer does not advance our connection's total_changes.
	other, err := openStore(filepath.Join(a.home, "agent.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer other.db.Close()
	wakes("held", 1)
	if _, err := other.db.Exec("UPDATE history_copies SET hash=? WHERE carrier=?", hash, carrier); err != nil {
		t.Fatal(err)
	}
	drain()
	if a.convWork.historyHeld[dev.Fingerprint()][key] != nil {
		t.Fatal("late ledger repair did not release the hold")
	}
	var replacement string
	if err := a.store.db.QueryRow("SELECT carrier FROM history_copies WHERE recipient_fp=? AND lid=?", dev.Fingerprint(), sent.LID).Scan(&replacement); err != nil || replacement == carrier {
		t.Fatalf("late repair did not replace the expired carrier: %v", err)
	}
}
