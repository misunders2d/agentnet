package client

import (
	"encoding/json"
	"fmt"
	"strings"
	"testing"
	"time"

	"github.com/misunders2d/agentnet/internal/envelope"
	"github.com/misunders2d/agentnet/internal/protocol"
)

func awaitSiblingChecks(t *testing.T, a *Agent, conv, body string) {
	t.Helper()
	eventually(t, "two checks on "+a.Address, func() bool {
		msgs, err := a.MessagingConversationMessages(conv)
		if err != nil {
			return false
		}
		for _, m := range msgs {
			if m.Body == body && m.Dir == "out" && m.Via != "" && m.Delivery == protocol.StateDelivered {
				return len(m.Copies) == 0
			}
		}
		return false
	})
}

func TestDeliverySyncBothDirections(t *testing.T) {
	w := newWorld(t, "")
	runAgent(t, w.alice)
	runAgent(t, w.bob)
	persons(t, w.alice, w.bob)
	phone := linked(t, w.alice)
	conv := newDM(t, w.alice, w.bob)
	if _, err := w.alice.SendConv(tctx(t), conv, ConvOutgoing{Body: "from laptop"}); err != nil {
		t.Fatal(err)
	}
	awaitSiblingChecks(t, phone, conv, "from laptop")
	if _, err := phone.SendConv(tctx(t), conv, ConvOutgoing{Body: "from phone", Topic: "new"}); err != nil {
		t.Fatal(err)
	}
	awaitSiblingChecks(t, w.alice, conv, "from phone")
}

func TestDeliverySyncGroupTopic(t *testing.T) {
	w, _, g, _ := groupTurnsFixture(t)
	phone := linked(t, w.alice)
	if _, err := w.alice.SendConv(tctx(t), g.State.Conv, ConvOutgoing{Body: "to both people", Topic: "new"}); err != nil {
		t.Fatal(err)
	}
	awaitSiblingChecks(t, phone, g.State.Conv, "to both people")
}

func TestDeliverySyncOfflineDirectQuestion(t *testing.T) {
	w, phone, _, _ := historyCatchupFixture(t, 0)
	// The phone's retained signed session supports history and delivery marks.
	stop := runPublished(t, phone)
	stop()
	runAgent(t, w.alice)
	sent, err := w.alice.SendMessage(tctx(t), Outgoing{To: w.bob.Address, Kind: envelope.KindQuestion, Body: "offline question"})
	if err != nil {
		t.Fatal(err)
	}
	eventually(t, "offline delivery mark in custody", func() bool {
		var n int
		return w.alice.store.db.QueryRow(`SELECT count(*) FROM outbox WHERE required_cap='rd3' AND state='custody' AND body LIKE ?`, "%"+sent.ID+"%").Scan(&n) == nil && n > 0
	})
	runAgent(t, phone)
	eventually(t, "inert direct question has two checks", func() bool {
		c, e := phone.Conversation(sent.ID, 0, 0)
		return e == nil && len(c.Messages) > 0 && c.Messages[0].History && c.Messages[0].Delivery == "delivered" && c.Messages[0].State == ""
	})
}

func TestDeliverySyncBeforeMessageAndRevocation(t *testing.T) {
	w, phone, conv, _ := historyCatchupFixture(t, 0)
	me, _, err := w.alice.store.selfPerson(w.alice.Address)
	if err != nil {
		t.Fatal(err)
	}
	_, root := rootOf(t, w.bob, conv)
	in := envelope.Inner{Kind: envelope.KindMessage, Conv: conv, Root: root, LID: protocol.NewID(), Body: "arrival"}
	d := protocol.DeliveryMark{ReadRef: protocol.ReadRef{Conv: conv, LID: in.LID, Fingerprint: phone.Self().Fingerprint()}, State: "delivered", Hash: contentHash(in)}
	send := func(mark protocol.DeliveryMark) string {
		t.Helper()
		body, _ := json.Marshal(protocol.ReadSync{V: 3, Person: me.info.Person, Roster: me.info.Roster, Refs: []protocol.ReadRef{}, Deliveries: []protocol.DeliveryMark{mark}})
		env := craft(t, phone, w.alice, envelope.Inner{Kind: envelope.KindMessage, Sub: envelope.SubReadSync, Replica: true, Body: string(body)})
		if err := w.alice.verifyAndStore(tctx(t), env); err != nil {
			t.Fatal(err)
		}
		return env.ID
	}
	send(d)
	send(d)
	d.State = "custody"
	send(d)
	original := craft(t, phone, w.alice, in)
	if err := w.alice.verifyAndStore(tctx(t), original); err != nil {
		t.Fatal(err)
	}
	awaitSiblingChecks(t, w.alice, conv, in.Body)
	bad := d
	bad.Fingerprint = w.bob.Self().Fingerprint()
	send(bad)
	if _, err := w.alice.store.db.Exec("INSERT INTO config(k,v) VALUES(?,?)", revokedDevicePrefix+phone.Address+"/"+d.Fingerprint, phone.Address); err != nil {
		t.Fatal(err)
	}
	d.LID = protocol.NewID()
	send(d)
	var n int
	if err := w.alice.store.db.QueryRow("SELECT count(*) FROM delivery_marks").Scan(&n); err != nil || n != 1 {
		t.Fatalf("duplicate, foreign or revoked mark stored: %d %v", n, err)
	}
}

func TestDeliverySyncBoundedResume(t *testing.T) {
	w, phone, _, _ := historyCatchupFixture(t, 0)
	a := w.alice
	now := time.Now().Unix()
	for i := range 66 {
		ts := now - int64(i)
		if i == 65 {
			ts -= 31 * 86400
		}
		if _, err := a.store.db.Exec(`INSERT INTO outbox(id,recipient,body,envelope,state,created_at) VALUES(?,?,'old','{}','queued',?)`, fmt.Sprintf("%032x", i+1), w.bob.Address, ts); err != nil {
			t.Fatal(err)
		}
	}
	page := func(a *Agent) []deliveryWork {
		tx, err := a.store.db.Begin()
		if err != nil {
			t.Fatal(err)
		}
		defer tx.Rollback()
		items, _, err := deliveryPage(tx, phone.Self().Fingerprint())
		if err != nil {
			t.Fatal(err)
		}
		if err = tx.Commit(); err != nil {
			t.Fatal(err)
		}
		return items
	}
	if got := page(a); len(got) != 64 || got[0].lid != strings.Repeat("0", 31)+"1" {
		t.Fatalf("first page: %+v", got)
	}
	if err := a.Close(); err != nil {
		t.Fatal(err)
	}
	again, err := Open(a.home)
	if err != nil {
		t.Fatal(err)
	}
	defer again.Close()
	if got := page(again); len(got) != 1 || got[0].lid != fmt.Sprintf("%032x", 65) {
		t.Fatalf("resumed page: %+v", got)
	}
	if got := page(again); len(got) != 0 {
		t.Fatal("completed sweep repeated")
	}
}

func TestDeliverySyncWaitsForReaderUpgrade(t *testing.T) {
	w, phone, _, _ := historyCatchupFixture(t, 0)
	runPublished(t, phone)
	signCapsAfter(t, phone, withCap(without(ownCaps, protocol.CapReadSyncV3), protocol.CapControl))
	sent, err := w.alice.SendMessage(tctx(t), Outgoing{To: w.bob.Address, Kind: envelope.KindQuestion, Body: "before upgrade"})
	if err != nil {
		t.Fatal(err)
	}
	count := func() int {
		var n int
		if err := w.alice.store.db.QueryRow("SELECT count(*) FROM outbox WHERE required_cap='rd3' AND body LIKE ?", "%"+sent.ID+"%").Scan(&n); err != nil {
			t.Fatal(err)
		}
		return n
	}
	w.alice.profiles.reset(false)
	w.alice.syncDeliveries(tctx(t))
	if count() != 0 {
		t.Fatal("sent delivery marks to old program")
	}
	signCapsAfter(t, phone, ownCaps)
	w.alice.profiles.reset(false)
	w.alice.syncDeliveries(tctx(t))
	if count() != 1 {
		t.Fatal("missing upgrade backfill")
	}
}

// One reader has the message, the other's device waits. Once the relay
// suspends that device nobody waits for it, here or on the linked phone.
func TestDeliverySyncSuspendedReader(t *testing.T) {
	w, carol, g, _ := groupTurnsFixture(t)
	phone := linked(t, w.alice)
	sent, err := w.alice.SendConv(tctx(t), g.State.Conv, ConvOutgoing{Body: "one of you is away", Topic: "new"})
	if err != nil {
		t.Fatal(err)
	}
	awaitSiblingChecks(t, phone, g.State.Conv, "one of you is away")
	db, fp := w.alice.store.db, phone.Self().Fingerprint()
	state := func() (s string, dirty int) {
		t.Helper()
		if err := db.QueryRow("SELECT state,dirty FROM delivery_out WHERE reader=? AND lid=?", fp, sent.LID).Scan(&s, &dirty); err != nil {
			t.Fatal(err)
		}
		return s, dirty
	}
	suspend := func(addresses ...string) {
		t.Helper()
		raw, _ := json.Marshal(addresses)
		if err := w.alice.store.setConfig(map[string]string{"suspended_devices": string(raw)}); err != nil {
			t.Fatal(err)
		}
	}
	suspend("someone/else")
	if s, dirty := state(); s != "delivered" || dirty != 0 {
		t.Fatalf("a finished mark was worked out again: %s %d", s, dirty)
	}
	if _, err := db.Exec("UPDATE outbox SET state='custody' WHERE lid=? AND recipient=?", sent.LID, carol.Address); err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec("UPDATE delivery_out SET state='custody',dirty=0 WHERE reader=? AND lid=?", fp, sent.LID); err != nil {
		t.Fatal(err)
	}
	suspend(carol.Address)
	w.alice.wakeDeliveryMarks()
	eventually(t, "the mark follows the suspension", func() bool {
		s, dirty := state()
		return s == "delivered" && dirty == 0
	})
}
