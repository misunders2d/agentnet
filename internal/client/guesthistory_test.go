package client

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/misunders2d/agentnet/internal/envelope"
	"github.com/misunders2d/agentnet/internal/identity"
	"github.com/misunders2d/agentnet/internal/protocol"
)

// guestAccepted invites guest into conv from by and waits until both hold the
// acceptance.
func guestAccepted(t *testing.T, by, guest *Agent, conv string, grant []string, topic *string) string {
	t.Helper()
	p, err := by.InviteHumanInScope(tctx(t), conv, guest.Address, grant, "", topic)
	if err != nil {
		t.Fatal(err)
	}
	eventually(t, "guest invited", func() bool { return pollState(t, guest, p.PID).State == PartInvited })
	if _, err := guest.AcceptParticipation(tctx(t), p.PID); err != nil {
		t.Fatal(err)
	}
	eventually(t, "guest active", func() bool { return pollState(t, by, p.PID).HumanActive() && pollState(t, guest, p.PID).HumanActive() })
	return p.PID
}

func guestPost(t *testing.T, a *Agent, conv, body string, m ConvOutgoing) ConvSent {
	t.Helper()
	m.Body = body
	sent, err := a.SendConv(tctx(t), conv, m)
	if err != nil {
		t.Fatalf("%s: %v", body, err)
	}
	return sent
}

func guestRow(t *testing.T, a *Agent, conv, body string) ConvMessage {
	t.Helper()
	msgs, err := a.ConversationMessages(conv)
	if err != nil {
		t.Fatal(err)
	}
	var out []ConvMessage
	for _, m := range msgs {
		if m.Body == body {
			out = append(out, m)
		}
	}
	if len(out) != 1 {
		t.Fatalf("%s holds %d copies of %q", a.Address, len(out), body)
	}
	return out[0]
}

// guestSettled waits until the host has nothing more to copy or hand over.
func guestSettled(t *testing.T, host *Agent) {
	t.Helper()
	eventually(t, "guest history settled", func() bool {
		more, waits, err := host.syncGuestHistory(tctx(t))
		if err != nil {
			t.Fatal(err)
		}
		return !more && !waits && guestOutbox(t, host, `sub='history' AND state='queued'`) == 0
	})
}

func guestOutbox(t *testing.T, a *Agent, where string, args ...any) (n int) {
	t.Helper()
	if err := a.store.db.QueryRow(`SELECT count(*) FROM outbox WHERE `+where, args...).Scan(&n); err != nil {
		t.Fatal(err)
	}
	return n
}

// Everything the guest device holds — granted excerpts, other people's posts
// and its own, files, an edit — reaches a device linked long after the
// invitation was accepted, exactly once, by its original author, readable and
// nothing else.
func TestGuestHistoryBackfillsEverythingReadOnly(t *testing.T) {
	w, guest, conv, lids, _ := humanWorld(t)
	pid := guestAccepted(t, w.alice, guest, conv, lids[:1], nil)
	guestPost(t, w.alice, conv, "from the inviter", ConvOutgoing{})
	guestPost(t, w.bob, conv, "from the other member", ConvOutgoing{})
	file := filepath.Join(t.TempDir(), "own.txt")
	if err := os.WriteFile(file, []byte("SYNTHETIC GUEST FILE"), 0600); err != nil {
		t.Fatal(err)
	}
	guestPost(t, guest, conv, "the guest's own post", ConvOutgoing{PID: pid, Files: []OutgoingFile{{Path: file}}})
	theirs := filepath.Join(t.TempDir(), "theirs.txt")
	if err := os.WriteFile(theirs, []byte("SYNTHETIC MEMBER FILE"), 0600); err != nil {
		t.Fatal(err)
	}
	guestPost(t, w.bob, conv, "a member's file", ConvOutgoing{Files: []OutgoingFile{{Path: theirs}}})
	want := []string{"deploy failed at step 3", "from the inviter", "from the other member", "the guest's own post", "a member's file"}
	eventually(t, "guest holds everything", func() bool {
		return !slices.ContainsFunc(want, func(b string) bool { return humanBodyCount(t, guest, conv, b) != 1 })
	})
	read := guestRow(t, guest, conv, "from the inviter")
	if err := guest.MarkRead([]string{read.ID}); err != nil {
		t.Fatal(err)
	}

	phone := humanLinked(t, guest)
	eventually(t, "linked device holds everything once", func() bool {
		return !slices.ContainsFunc(want, func(b string) bool { return humanBodyCount(t, phone, conv, b) != 1 })
	})
	guestSettled(t, guest)
	for _, body := range append(want, "logs are in the ticket") {
		if body == "logs are in the ticket" { // never granted
			if humanBodyCount(t, guest, conv, body)+humanBodyCount(t, phone, conv, body) != 0 {
				t.Fatal("an earlier message outside the grant was shared")
			}
			continue
		}
		at, src := guestRow(t, phone, conv, body), guestRow(t, guest, conv, body)
		if !at.History || at.LID != src.LID || at.Job != "" || at.Topic != src.Topic {
			t.Fatalf("%q lost provenance: %+v", body, at)
		}
		from, key := src.From, src.Key
		if src.SyncedFrom != "" || key == "" {
			key = src.Claimed
		}
		if src.Dir == "out" {
			from, key = guest.Address, guest.Self().Fingerprint()
		}
		if at.From != from || at.Claimed != key {
			t.Fatalf("%q changed its author: %s %s", body, at.From, at.Claimed)
		}
		a, _ := json.Marshal(at.Human)
		b, _ := json.Marshal(src.Human)
		if string(a) != string(b) {
			t.Fatalf("%q changed its captured audience: %s, want %s", body, a, b)
		}
	}
	if n := inboxCount(t, phone, `conv=? AND state IS NOT NULL AND state<>''`, conv); n != 0 {
		t.Fatalf("%d copies became work", n)
	}
	eventually(t, "read state follows the person", func() bool { return !guestRow(t, phone, conv, "from the inviter").Unread })
	if !guestRow(t, phone, conv, "from the other member").Unread {
		t.Fatal("an unread message arrived as read")
	}

	list, err := phone.Conversations()
	if err != nil {
		t.Fatal(err)
	}
	i := slices.IndexFunc(list, func(c ConversationInfo) bool { return c.ID == conv })
	if i < 0 || list[i].Role != "visitor" || len(list[i].Members) != 2 {
		t.Fatalf("the chat on the linked device: %+v", list)
	}
	info := stateAt(t, phone, pid)
	if info.HostHere || !info.HumanActive() || info.Host.Address != guest.Address {
		t.Fatalf("participation on the linked device: %+v", info)
	}

	// It reads. It never writes, decides, ends, edits or reacts.
	post := guestRow(t, phone, conv, "the guest's own post")
	ref := ControlRef{Conv: conv, ID: post.LID, Fingerprint: post.Key}
	for name, act := range map[string]func() error{
		"send":     func() error { _, e := phone.SendConv(tctx(t), conv, ConvOutgoing{Body: "no"}); return e },
		"send pid": func() error { _, e := phone.SendConv(tctx(t), conv, ConvOutgoing{PID: pid, Body: "no"}); return e },
		"accept":   func() error { _, e := phone.AcceptParticipation(tctx(t), pid); return e },
		"dismiss":  func() error { _, e := phone.DismissParticipation(tctx(t), pid); return e },
		"react":    func() error { _, e := phone.React(tctx(t), ref, "👍", false); return e },
		"edit":     func() error { _, e := phone.Revise(tctx(t), ref, "changed"); return e },
		"retract":  func() error { _, e := phone.Retract(tctx(t), ref, ""); return e },
		"invite human": func() error {
			_, e := phone.InviteHuman(tctx(t), conv, w.bob.Address, nil, "")
			return e
		},
		"invite agent": func() error {
			_, e := phone.InviteAgent(tctx(t), conv, phone.Address, nil, nil, "")
			return e
		},
	} {
		if act() == nil {
			t.Errorf("the linked device could %s", name)
		}
	}
	if n := guestOutbox(t, phone, `conv=? AND coalesce(sub,'') NOT IN `+syncSubs, conv); n != 0 {
		t.Fatalf("the linked device queued %d messages", n)
	}

	// Files open there, from the guest device's own copies.
	for body, content := range map[string]string{"the guest's own post": "SYNTHETIC GUEST FILE", "a member's file": "SYNTHETIC MEMBER FILE"} {
		id := guestRow(t, phone, conv, body).ID
		if err := phone.RequestFile(tctx(t), id, 0); err != nil {
			t.Fatal(err)
		}
		eventually(t, "file of "+body, func() bool {
			r, _, err := phone.OpenAttachment(tctx(t), id, 0)
			if err != nil {
				return false
			}
			defer r.Close()
			got, err := io.ReadAll(r)
			return err == nil && string(got) == content
		})
	}

	// Nothing is copied twice, and the device is no member anywhere.
	before := guestOutbox(t, guest, `sub='history' AND conv=?`, conv)
	guest.convWork.due(convHistory)
	guestSettled(t, guest)
	if after := guestOutbox(t, guest, `sub='history' AND conv=?`, conv); after != before {
		t.Fatalf("history copied again: %d, then %d", before, after)
	}
	for _, a := range []*Agent{w.alice, w.bob} {
		if n := guestOutbox(t, a, `conv=? AND recipient=?`, conv, phone.Address); n != 0 {
			t.Fatalf("%s sent %d copies to the linked device itself", a.Address, n)
		}
	}
}

// A guest invited to one topic: the linked device gets that topic, no other.
func TestGuestHistoryMemberEditsInDM(t *testing.T) {
	w, guest, conv, _, _ := humanWorld(t)
	pid := guestAccepted(t, w.alice, guest, conv, nil, nil)
	phone := humanLinked(t, guest)
	edited := guestPost(t, w.alice, conv, "member draft", ConvOutgoing{})
	removed := guestPost(t, w.alice, conv, "member deletes this", ConvOutgoing{})
	after := guestPost(t, w.alice, conv, "member edits after visit", ConvOutgoing{})
	eventually(t, "originals at both guest devices", func() bool {
		return humanBodyCount(t, guest, conv, "member draft") == 1 &&
			humanBodyCount(t, phone, conv, "member draft") == 1 &&
			humanBodyCount(t, phone, conv, "member deletes this") == 1
	})
	late := mustJoin(t, filepath.Join(t.TempDir(), "late-guest"), w.aliceInvites("late-guest"), "late")
	runAgent(t, late)
	persons(t, late)
	fakeNotify(late)
	humanTestCaps(t, late)
	guestAccepted(t, w.alice, late, conv, nil, nil)
	ref := func(sent ConvSent) ControlRef {
		return ControlRef{Conv: conv, ID: sent.LID, Fingerprint: w.alice.Self().Fingerprint()}
	}
	if _, err := w.alice.Revise(tctx(t), ref(edited), "corrected for original readers"); err != nil {
		t.Fatal(err)
	}
	if _, err := w.alice.Retract(tctx(t), ref(removed), ""); err != nil {
		t.Fatal(err)
	}
	for _, dev := range []*Agent{guest, phone} {
		eventually(t, "member edit and deletion at "+dev.Address, func() bool {
			rows, err := dev.ConversationMessages(conv)
			if err != nil {
				return false
			}
			return slices.ContainsFunc(rows, func(m ConvMessage) bool {
				return m.LID == edited.LID && m.Edited && m.Text == "corrected for original readers"
			}) && slices.ContainsFunc(rows, func(m ConvMessage) bool {
				return m.LID == removed.LID && m.Deleted && m.Body == ""
			})
		})
	}
	if _, err := w.alice.DismissParticipation(tctx(t), pid); err != nil {
		t.Fatal(err)
	}
	eventually(t, "the guest is dismissed", func() bool { return stateAt(t, guest, pid).State == PartDismissed })
	if _, err := w.alice.Revise(tctx(t), ref(after), "not for the ended visit"); err != nil {
		t.Fatal(err)
	}
	for _, want := range []struct{ addr, lid string }{
		{late.Address, edited.LID}, {late.Address, removed.LID}, {late.Address, after.LID},
		{guest.Address, after.LID}, {phone.Address, after.LID},
	} {
		if n := guestOutbox(t, w.alice, `conv=? AND ref_id=? AND recipient=?`, conv, want.lid, want.addr); n != 0 {
			t.Fatalf("control copy outside original live audience: %d", n)
		}
	}
}

func TestGuestHistoryKeepsTopicScope(t *testing.T) {
	w, guest, conv, _, _ := humanWorld(t)
	topic := protocol.NewID()
	guestPost(t, w.alice, conv, "opens the topic", ConvOutgoing{Topic: topic})
	phone := humanLinked(t, guest)
	guestAccepted(t, w.alice, guest, conv, nil, &topic)
	guestPost(t, w.alice, conv, "in the topic", ConvOutgoing{Topic: topic})
	guestPost(t, w.alice, conv, "in the main flow", ConvOutgoing{})
	eventually(t, "topic message on the linked device", func() bool { return humanBodyCount(t, phone, conv, "in the topic") == 1 })
	guestSettled(t, guest)
	if humanBodyCount(t, phone, conv, "in the main flow") != 0 {
		t.Fatal("a message outside the guest's topic was shared")
	}
	if got := guestRow(t, phone, conv, "in the topic").Topic; got != topic {
		t.Fatalf("topic %q, want %q", got, topic)
	}
}

// Dismissal while the linked device is away: a copy already queued for it
// stops, what it had stays, it learns of the end, and nothing later comes.
func TestGuestHistoryStopsAtDismissal(t *testing.T) {
	w, guest, conv, _, _, stopGuest := humanWorldRun(t)
	posts := guestPostsOf(t, guest, stopGuest)
	phone, awaited, _ := linkPhone(t, guest, "phone")
	if err := guest.DecideLink(tctx(t), pendingLink(t, guest).ID, true); err != nil {
		t.Fatal(err)
	}
	if out := <-awaited; out.err != nil {
		t.Fatal(out.err)
	}
	stop := runAgent(t, phone)
	fakeNotify(phone)
	humanTestCaps(t, phone)
	pid := guestAccepted(t, w.alice, guest, conv, nil, nil)
	guestPost(t, w.alice, conv, "before the end", ConvOutgoing{})
	eventually(t, "granted history on the linked device", func() bool { return humanBodyCount(t, phone, conv, "before the end") == 1 })
	guestSettled(t, guest)
	stop()

	// One copy handed over before the end, for the phone to fetch later.
	guestPost(t, w.alice, conv, "sent before the end", ConvOutgoing{})
	eventually(t, "guest holds the post", func() bool { return humanBodyCount(t, guest, conv, "sent before the end") == 1 })
	guestSettled(t, guest)
	sent := guestCarrier(t, guest, phone, conv, "sent before the end")
	if got := outboxState(t, guest, sent); got != protocol.StateCustody {
		t.Fatalf("a copy sent before the end is %q", got)
	}
	// A sealed copy still waiting here when the end is recorded: until then
	// the guest device cannot reach the Hub with anything for the phone.
	var over atomic.Bool
	var mu sync.Mutex
	late := map[string]bool{}
	posts.set(func(env envelope.Envelope) error {
		if env.To != phone.Address {
			return nil
		}
		if !over.Load() {
			return errors.New("no connection")
		}
		mu.Lock()
		defer mu.Unlock()
		late[env.ID] = true
		return nil
	})
	guestPost(t, w.alice, conv, "waiting at the end", ConvOutgoing{})
	eventually(t, "guest holds the last post", func() bool { return humanBodyCount(t, guest, conv, "waiting at the end") == 1 })
	eventually(t, "its copy", func() bool {
		if _, _, err := guest.syncGuestHistory(tctx(t)); err != nil {
			t.Fatal(err)
		}
		return guestOutbox(t, guest, `sub='history' AND state='queued'`) > 0
	})
	id := guestCarrier(t, guest, phone, conv, "waiting at the end")
	var raw string
	if err := guest.store.db.QueryRow(`SELECT envelope FROM outbox WHERE id=?`, id).Scan(&raw); err != nil {
		t.Fatal(err)
	}
	var env envelope.Envelope
	if err := json.Unmarshal([]byte(raw), &env); err != nil {
		t.Fatal(err)
	}
	if ok, err := guest.mayDeliver(env); err != nil || !ok {
		t.Fatalf("a copy could not go before the end: %v %v", ok, err)
	}
	// Another look at the same time adds no second copy: this one would then
	// go without a check of the visit.
	scopes, err := guest.guestHistoryScopes(conv)
	if err != nil || len(scopes) != 1 {
		t.Fatalf("scopes: %v %v", scopes, err)
	}
	_, root, _, err := guest.store.conversation(conv)
	if err != nil {
		t.Fatal(err)
	}
	rows, err := guest.historySourceRows(guest.store.db, "conv=? AND dir='in' AND id=?", "conv,ms,id", 1, conv, guestRow(t, guest, conv, "waiting at the end").ID)
	if err != nil || len(rows) != 1 {
		t.Fatalf("source rows: %d %v", len(rows), err)
	}
	again, err := guest.prepareGuestHistory(tctx(t), phone.Self(), root, scopes[0], rows[0])
	if err != nil || again == nil || again.copy == nil {
		t.Fatalf("a second copy: %+v %v", again, err)
	}
	if err := guest.commitGuestHistory(phone.Self(), []guestHistoryCopy{*again}); err != nil {
		t.Fatal(err)
	}
	if got := guestCarrier(t, guest, phone, conv, "waiting at the end"); got != id || guestOutbox(t, guest, `id=?`, again.copy.env.ID) != 0 {
		t.Fatalf("a second copy replaced the first: %s, then %s", id, got)
	}
	if _, err := w.alice.DismissParticipation(tctx(t), pid); err != nil {
		t.Fatal(err)
	}
	eventually(t, "guest ended", func() bool { return pollState(t, guest, pid).State == PartDismissed })
	over.Store(true)
	if err := guest.FlushOutbox(tctx(t)); err != nil {
		t.Fatal(err)
	}
	guest.mayDeliver(env) // the daemon may have decided it already
	if got := outboxState(t, guest, id); got != stateNotDelivered {
		t.Fatalf("a queued copy after the end is %q", got)
	}
	if got := outboxState(t, guest, sent); got != protocol.StateCustody {
		t.Fatalf("a copy sent before the end is now %q", got)
	}
	guestPost(t, w.alice, conv, "after the end", ConvOutgoing{})

	runAgent(t, phone)
	eventually(t, "the end on the linked device", func() bool { return pollState(t, phone, pid).State == PartDismissed })
	guestSettled(t, guest)
	if humanBodyCount(t, phone, conv, "before the end") != 1 {
		t.Fatal("already granted history left with the end")
	}
	mu.Lock()
	resent := late[id]
	mu.Unlock()
	if resent || humanBodyCount(t, phone, conv, "waiting at the end") != 0 {
		t.Fatal("a copy that waited here at the end was sent")
	}
	if humanBodyCount(t, guest, conv, "after the end")+humanBodyCount(t, phone, conv, "after the end") != 0 {
		t.Fatal("a post after the end was shared")
	}

	// A device linked only now is given nothing: that would be new access.
	tablet, awaited, _ := linkPhone(t, guest, "tablet")
	if err := guest.DecideLink(tctx(t), pendingLink(t, guest).ID, true); err != nil {
		t.Fatal(err)
	}
	if out := <-awaited; out.err != nil {
		t.Fatal(out.err)
	}
	runAgent(t, tablet)
	humanTestCaps(t, tablet)
	guestSettled(t, guest)
	if n := guestOutbox(t, guest, `recipient=? AND conv=?`, tablet.Address, conv); n != 0 {
		t.Fatalf("%d copies for a device linked after the end", n)
	}
}

func guestCarrier(t *testing.T, host, reader *Agent, conv, body string) string {
	t.Helper()
	m := guestRow(t, host, conv, body)
	var id string
	if err := host.store.db.QueryRow(`SELECT carrier FROM guest_history_copies WHERE recipient_fp=? AND conv=? AND source_id=?`, reader.Self().Fingerprint(), conv, m.ID).Scan(&id); err != nil {
		t.Fatal(err)
	}
	return id
}

// Agent hosts of the same person, a person removed device, and a device with
// an open key question get nothing.
func TestGuestHistoryOnlyCurrentOwnHumanDevices(t *testing.T) {
	w, guest, conv, _, _ := humanWorld(t)
	phone := humanLinked(t, guest)
	host := linkedVia(t, guest, "agent-host", guest.ApproveAgentLink)
	humanTestCaps(t, host)
	guestAccepted(t, w.alice, guest, conv, nil, nil)
	guestPost(t, w.alice, conv, "for people only", ConvOutgoing{})
	eventually(t, "linked human device", func() bool { return humanBodyCount(t, phone, conv, "for people only") == 1 })
	guestSettled(t, guest)
	if n := guestOutbox(t, guest, `conv=? AND recipient=?`, conv, host.Address); n != 0 {
		t.Fatalf("%d copies for an agent host", n)
	}
	if n := inboxCount(t, host, `conv=?`, conv); n != 0 {
		t.Fatalf("an agent host holds %d rows", n)
	}

	// A changed key at the reader is an open question: nothing goes, nothing is lost.
	if _, err := guest.store.db.Exec(`UPDATE peers SET pending=public WHERE address=?`, phone.Address); err != nil {
		t.Fatal(err)
	}
	guestPost(t, w.alice, conv, "during a key question", ConvOutgoing{})
	eventually(t, "guest holds it", func() bool { return humanBodyCount(t, guest, conv, "during a key question") == 1 })
	if _, _, err := guest.syncGuestHistory(tctx(t)); err != nil {
		t.Fatal(err)
	}
	if humanBodyCount(t, phone, conv, "during a key question") != 0 {
		t.Fatal("a copy went to a device with an open key question")
	}
	if _, err := guest.store.db.Exec(`UPDATE peers SET pending=NULL WHERE address=?`, phone.Address); err != nil {
		t.Fatal(err)
	}
	guest.convWork.due(convHistory)
	guest.kickNow()
	eventually(t, "it goes once the key is settled", func() bool { return humanBodyCount(t, phone, conv, "during a key question") == 1 })

	if err := guest.RemoveDevice(tctx(t), phone.Address); err != nil {
		t.Fatal(err)
	}
	before := guestOutbox(t, guest, `conv=? AND recipient=?`, conv, phone.Address)
	guestPost(t, w.alice, conv, "after removal", ConvOutgoing{})
	eventually(t, "guest still reads", func() bool { return humanBodyCount(t, guest, conv, "after removal") == 1 })
	if _, _, err := guest.syncGuestHistory(tctx(t)); err != nil {
		t.Fatal(err)
	}
	if after := guestOutbox(t, guest, `conv=? AND recipient=?`, conv, phone.Address); after != before {
		t.Fatal("a removed device was sent history")
	}
}

// The receiving device decides for itself: forged or displaced items, and
// items from any device but the exact accepted guest, are held.
func TestGuestHistoryReceiverRefusesForgeries(t *testing.T) {
	w, guest, conv, _, _ := humanWorld(t)
	phone := humanLinked(t, guest)
	tablet, awaited, _ := linkPhone(t, guest, "tablet")
	if err := guest.DecideLink(tctx(t), pendingLink(t, guest).ID, true); err != nil {
		t.Fatal(err)
	}
	if out := <-awaited; out.err != nil {
		t.Fatal(out.err)
	}
	stopTablet := runAgent(t, tablet)
	humanTestCaps(t, tablet)
	pid := guestAccepted(t, w.alice, guest, conv, nil, nil)
	guestPost(t, w.alice, conv, "genuine", ConvOutgoing{})
	guestPost(t, guest, conv, "genuine own", ConvOutgoing{PID: pid})
	for _, a := range []*Agent{phone, tablet} {
		eventually(t, "genuine copies", func() bool {
			return humanBodyCount(t, a, conv, "genuine") == 1 && humanBodyCount(t, a, conv, "genuine own") == 1
		})
	}
	stopTablet()
	source := func(body string) HistoryItem {
		t.Helper()
		m := guestRow(t, guest, conv, body)
		rows, err := guest.historySourceRows(guest.store.db, "conv=? AND lid=?", "conv,ms,id", 1, conv, m.LID)
		if err != nil || len(rows) != 1 {
			t.Fatal(len(rows), err)
		}
		item, err := guest.guestHistoryItem(guest.store.db, rows[0])
		if err != nil {
			t.Fatal(err)
		}
		// A new logical turn, so a duplicate can not hide an admission.
		item.ID, item.LID, item.Body = protocol.NewID(), protocol.NewID(), "FORGED"
		return item
	}
	_, root, _, err := guest.store.conversation(conv)
	if err != nil {
		t.Fatal(err)
	}
	send := func(name string, from *Agent, item HistoryItem) {
		t.Helper()
		body, _ := json.Marshal(item)
		in := envelope.Inner{V: envelope.Version2, ID: protocol.NewID(), From: from.Address, To: phone.Address, TS: time.Now().Unix(),
			Kind: envelope.KindMessage, Body: string(body), Conv: conv, LID: protocol.NewID(), Root: root, Replica: true, Sub: envelope.SubHistory}
		key := phone.Self()
		recipient, err := key.Recipient()
		if err != nil {
			t.Fatal(err)
		}
		env, err := envelope.Seal(in, from.id.Sign, recipient)
		if err != nil {
			t.Fatal(err)
		}
		if err := phone.admitConv(tctx(t), env, in, from.Self(), false); err != nil {
			t.Fatalf("%s: %v", name, err)
		}
		if n := inboxCount(t, phone, `conv=? AND lid=?`, conv, item.LID); n != 0 {
			t.Errorf("%s: admitted", name)
		}
		if heldReason(t, phone, env.ID) == "" {
			t.Errorf("%s: neither admitted nor held", name)
		}
	}
	valid := source("genuine")
	send("a sibling that is not the guest", tablet, valid)
	send("a member of the conversation", w.alice, valid)
	send("another person", w.bob, valid)

	bare := source("genuine")
	bare.Human = nil
	send("a turn never shared with the guest", guest, bare)

	other := source("genuine")
	other.From, other.FromKey = w.bob.Address, w.alice.Self().Fingerprint()
	send("an author under another key", guest, other)

	mine := source("genuine own")
	mine.From, mine.FromKey = phone.Address, phone.Self().Fingerprint()
	send("the reading device as a guest author", guest, mine)

	scoped := source("genuine")
	h := *scoped.Human
	h.Audience = slices.Clone(h.Audience)
	h.Audience[0].Decision = strings.Repeat("f", 64)
	scoped.Human = &h
	send("a changed consent", guest, scoped)

	proof := source("genuine")
	h = *proof.Human
	h.Proof = slices.Clone(h.Proof)
	if len(h.Proof) == 0 {
		t.Fatal("the captured scope carries no proof")
	}
	h.Proof[0].Note += " changed"
	proof.Human = &h
	send("a changed signed record", guest, proof)

	work := source("genuine")
	work.Kind, work.PID = envelope.KindTask, protocol.NewID()
	send("a task for an unknown assistant", guest, work)

	route := source("genuine")
	route.Sub = envelope.SubExcerpt
	send("a turn passed off as a granted excerpt", guest, route)

	if n := inboxCount(t, phone, `conv=? AND body='FORGED'`, conv); n != 0 {
		t.Fatalf("%d forged rows", n)
	}
	// After the end is known here, even the genuine guest device adds nothing.
	if _, err := guest.DismissParticipation(tctx(t), pid); err != nil {
		t.Fatal(err)
	}
	eventually(t, "the end on the linked device", func() bool { return pollState(t, phone, pid).State == PartDismissed })
	send("a copy after the known end", guest, valid)
}

// A device whose program predates these copies waits; it gets them once its
// program is new enough, without anything queued for it before.
func TestGuestHistoryWaitsForOlderProgram(t *testing.T) {
	for _, c := range []struct {
		version string
		current bool
	}{{"v0.11.44", false}, {"v0.11.46", false}, {"v0.11.46-3-gea8fb570", false}, {"v0.11.47", true}, {"v0.11.47-2-g0123abc", true}, {"v0.12.0", true}} {
		if got := protocol.Current(c.version, guestHistoryRelease); got != c.current {
			t.Fatalf("%s reads guest history: %v", c.version, got)
		}
	}
	w, conv, _ := dmWithHistory(t)
	guest := mustJoin(t, filepath.Join(t.TempDir(), "carol"), w.aliceInvites("carol"), "guest")
	stop := runAgent(t, guest)
	persons(t, guest)
	for _, a := range []*Agent{w.alice, w.bob, guest} {
		fakeNotify(a)
		humanTestCaps(t, a)
	}
	phone := humanLinked(t, guest)
	guestAccepted(t, w.alice, guest, conv, nil, nil)
	guestPost(t, w.alice, conv, "before the update", ConvOutgoing{})
	eventually(t, "delivered", func() bool { return humanBodyCount(t, phone, conv, "before the update") == 1 })
	guestSettled(t, guest)
	stop()
	runs := func(version string) {
		guest.members.mu.Lock()
		defer guest.members.mu.Unlock()
		i := slices.IndexFunc(guest.members.view.Members.Members, func(m protocol.Member) bool { return m.Address == phone.Address })
		if i < 0 {
			t.Fatal("the member list does not name the linked device")
		}
		guest.members.view.Members.Members = slices.Clone(guest.members.view.Members.Members)
		guest.members.view.Members.Members[i].Version = version
	}
	if _, err := guest.store.db.Exec(`DELETE FROM guest_history_copies`); err != nil {
		t.Fatal(err)
	}
	if !protocol.Newer(guestHistoryRelease, "v0.11.46") {
		t.Fatal("a v0.11.46 preview would not update to the release that reads the copies")
	}
	before := guestOutbox(t, guest, `sub='history'`)
	for _, version := range []string{"v0.11.44", "v0.11.46"} { // the preview of v0.11.46 waits like any older program
		runs(version)
		if more, waits, err := guest.syncGuestHistory(tctx(t)); err != nil || more || !waits {
			t.Fatalf("a reader on %s: more=%v waits=%v err=%v", version, more, waits, err)
		}
	}
	for _, c := range []struct {
		version, here string
		want          bool
	}{
		{"v0.11.46", "v0.11.46", false}, {"v0.11.46", "v0.11.47", false}, {"v0.11.47", "v0.11.46", true}, {"", "", false},
		{"dev", "dev", true}, {"dev", "v0.11.47", false}, // development builds as before: the same one, on both ends
		{"v0.11.46-3-gea8fb570", "v0.11.46-3-gea8fb570", true}, {"v0.11.46-3-gea8fb570", "v0.11.46-4-g0123abc", false},
	} {
		if got := guestHistoryReads(c.version, c.here); got != c.want {
			t.Errorf("a reader on %q, here %q: %v", c.version, c.here, got)
		}
	}
	if n := guestOutbox(t, guest, `sub='history'`); n != before {
		t.Fatalf("%d copies for a program that can not read them", n-before)
	}
	// Count calls to the real producer, independently of cheap reader probes.
	passes := 0
	look := func() {
		guest.runGuestHistoryLook(tctx(t), func(ctx context.Context, deferReader func(identity.Public), only ...string) (bool, bool, error) {
			passes++
			return guest.syncGuestHistoryTracking(ctx, deferReader, only...)
		})
	}
	guest.convWork.guestLook.clean = false // as after a start
	look()
	for range 3 {
		look()
	}
	if passes != 1 {
		t.Fatalf("settling and three idle turns produced %d scans, want one", passes)
	}
	scans := 0
	for i := range 31 {
		guest.members.mu.Lock()
		guest.members.view.At = guest.members.view.At.Add(time.Second)
		switch i % 3 {
		case 0:
			guest.members.view.Members.Members = append(slices.Clone(guest.members.view.Members.Members),
				protocol.Member{Address: "unrelated/desk", Version: guestHistoryRelease})
		case 1:
			list := guest.members.view.Members.Members
			guest.members.view.Members.Members = slices.Clone(list[:len(list)-1])
		case 2:
			list := slices.Clone(guest.members.view.Members.Members)
			for j := range list {
				if list[j].Address == phone.Address {
					list[j].Presence = protocol.PresenceReconnecting
				}
			}
			guest.members.view.Members.Members = list
		}
		guest.members.mu.Unlock()
		before := passes
		look()
		scans += passes - before
	}
	t.Logf("31 unrelated member-list pushes caused %d guest scans", scans)
	if scans != 0 {
		t.Errorf("unrelated member-list pushes caused %d guest scans", scans)
	}
	runs(guestHistoryRelease)
	guest.members.mu.Lock()
	guest.members.view.At = guest.members.view.At.Add(time.Second)
	guest.members.mu.Unlock()
	if n := guestOutbox(t, guest, `sub='history'`); n != before {
		t.Fatalf("%d new copies before the reader upgraded", n-before)
	}
	look()
	if passes != 2 {
		t.Fatalf("reader upgrade after settling produced %d total scans, want two", passes)
	}
	after := guestOutbox(t, guest, `sub='history'`)
	if after == before {
		t.Fatal("nothing went after the update")
	}
	look()
	if n := guestOutbox(t, guest, `sub='history'`); n != after {
		t.Fatalf("settling after upgrade produced %d duplicate copies", n-after)
	}
	t.Logf("reader upgrade queued %d copies once", after-before)
}

// A program of the same version made before this change refuses a copy for
// good; the update that brings guest history looks at it again.
func TestGuestHistoryRefusedBeforeUpdate(t *testing.T) {
	w, guest, conv, _, _ := humanWorld(t)
	phone, awaited, _ := linkPhone(t, guest, "phone")
	if err := guest.DecideLink(tctx(t), pendingLink(t, guest).ID, true); err != nil {
		t.Fatal(err)
	}
	if out := <-awaited; out.err != nil {
		t.Fatal(out.err)
	}
	stop := runAgent(t, phone)
	fakeNotify(phone)
	humanTestCaps(t, phone)
	guestAccepted(t, w.alice, guest, conv, nil, nil)
	guestPost(t, w.alice, conv, "read before", ConvOutgoing{})
	eventually(t, "granted history on the linked device", func() bool { return humanBodyCount(t, phone, conv, "read before") == 1 })
	stop()
	guestPost(t, w.alice, conv, "refused by the old build", ConvOutgoing{})
	eventually(t, "guest holds it", func() bool { return humanBodyCount(t, guest, conv, "refused by the old build") == 1 })
	guestSettled(t, guest)
	id := guestCarrier(t, guest, phone, conv, "refused by the old build")
	var raw string
	if err := guest.store.db.QueryRow(`SELECT envelope FROM outbox WHERE id=?`, id).Scan(&raw); err != nil {
		t.Fatal(err)
	}
	if err := phone.store.quarantine(id, guest.Address, reasonInvalid, []byte(raw)); err != nil {
		t.Fatal(err)
	}
	stop = runAgent(t, phone)
	eventually(t, "the refusal at the guest device", func() bool { return guestOutbox(t, guest, `id=? AND state='quarantined'`, id) == 1 })
	stop()
	if humanBodyCount(t, phone, conv, "refused by the old build") != 0 {
		t.Fatal("the old build admitted it")
	}
	// Refusals that are none of its business: an ordinary chat's history, a
	// repeated copy, a notice the person dismissed, another person's message.
	_, guestRoot, _, err := guest.store.conversation(conv)
	if err != nil {
		t.Fatal(err)
	}
	own := newDM(t, w.alice, guest)
	guestPost(t, w.alice, own, "an ordinary chat", ConvOutgoing{})
	eventually(t, "the ordinary chat", func() bool { _, _, found, e := guest.store.conversation(own); return e == nil && found })
	_, ownRoot, _, err := guest.store.conversation(own)
	if err != nil {
		t.Fatal(err)
	}
	refused := func(from *Agent, conv string, root []byte, mark string) string {
		t.Helper()
		env := craft(t, from, phone, envelope.Inner{Kind: envelope.KindMessage, Conv: conv, Root: root, LID: protocol.NewID(), Body: "{}", Replica: true, Sub: envelope.SubHistory})
		raw, _ := json.Marshal(env)
		if err := phone.store.quarantine(env.ID, from.Address, reasonInvalid, raw); err != nil {
			t.Fatal(err)
		}
		if mark != "" {
			if _, err := phone.store.db.Exec(`UPDATE quarantine SET `+mark+` WHERE id=?`, env.ID); err != nil {
				t.Fatal(err)
			}
		}
		return env.ID
	}
	others := []string{refused(guest, own, ownRoot, ""), refused(guest, conv, guestRoot, "copy_of='"+id+"'"),
		refused(guest, conv, guestRoot, "notice_archived=1"), refused(w.alice, conv, guestRoot, "")}
	// It ran on the empty store when this device was made.
	if _, err := phone.store.db.Exec(`DELETE FROM config WHERE k IN (?,?)`, guestHistoryRecoveryScan, guestHistoryOrderScan); err != nil {
		t.Fatal(err)
	}
	for range 2 { // the second finds it done
		if err := phone.recoverRefusedGuestHistory(); err != nil {
			t.Fatal(err)
		}
	}
	if reason := heldReason(t, phone, id); reason != reasonProof {
		t.Fatalf("the refused copy is held as %q", reason)
	}
	for i, other := range others {
		if reason := heldReason(t, phone, other); reason != reasonInvalid {
			t.Fatalf("refusal %d changed to %q", i, reason)
		}
	}
	runAgent(t, phone)
	eventually(t, "the refused copy after the update", func() bool { return humanBodyCount(t, phone, conv, "refused by the old build") == 1 })
	eventually(t, "no longer held", func() bool { return heldReason(t, phone, id) == "" })
	if n := humanBodyCount(t, phone, conv, "refused by the old build"); n != 1 {
		t.Fatalf("shown %d times", n)
	}
}

// A second visit to the same chat opens nothing of the first, which ended:
// neither a file asked for now, nor one already on its way, at either end.
func TestGuestHistoryFilesStayWithTheirVisit(t *testing.T) {
	w, guest, conv, _, _ := humanWorld(t)
	phone := humanLinked(t, guest)
	first := guestAccepted(t, w.alice, guest, conv, nil, nil)
	file := filepath.Join(t.TempDir(), "first.txt")
	if err := os.WriteFile(file, []byte("SYNTHETIC FIRST VISIT"), 0600); err != nil {
		t.Fatal(err)
	}
	sent := guestPost(t, w.alice, conv, "file of the first visit", ConvOutgoing{Files: []OutgoingFile{{Path: file}}})
	eventually(t, "the message on the linked device", func() bool { return humanBodyCount(t, phone, conv, "file of the first visit") == 1 })
	guestSettled(t, guest)
	var sha string
	if err := w.alice.store.db.QueryRow(`SELECT sha256 FROM sent_attachments LIMIT 1`).Scan(&sha); err != nil {
		t.Fatal(err)
	}
	if err := guest.serveFile(tctx(t), phone.Address, conv, sent.LID, sha); err != nil {
		t.Fatalf("while the visit lasts: %v", err)
	}
	var id, raw string
	if err := guest.store.db.QueryRow(`SELECT id,envelope FROM outbox WHERE sub='file' AND recipient=? ORDER BY rowid DESC LIMIT 1`, phone.Address).Scan(&id, &raw); err != nil {
		t.Fatal(err)
	}
	var offer envelope.Envelope
	if err := json.Unmarshal([]byte(raw), &offer); err != nil {
		t.Fatal(err)
	}
	handover := func() (bool, bool) {
		t.Helper()
		if _, err := guest.store.db.Exec(`UPDATE outbox SET state='queued' WHERE id=?`, id); err != nil {
			t.Fatal(err)
		}
		handled, allowed, err := guest.mayDeliverGuestFile(offer)
		if err != nil {
			t.Fatal(err)
		}
		return handled, allowed
	}
	if handled, allowed := handover(); !handled || !allowed {
		t.Fatalf("an offer of the current visit: handled=%v allowed=%v", handled, allowed)
	}
	if err := guestFileReadable(phone.store.db, conv, sent.LID, guest.Self()); err != nil {
		t.Fatalf("the reader of the current visit: %v", err)
	}

	if _, err := w.alice.DismissParticipation(tctx(t), first); err != nil {
		t.Fatal(err)
	}
	for _, a := range []*Agent{guest, phone, w.bob} {
		eventually(t, "the first visit's end", func() bool { return pollState(t, a, first).State == PartDismissed })
	}
	second := guestAccepted(t, w.alice, guest, conv, nil, nil)
	eventually(t, "the second visit on the linked device", func() bool { return pollState(t, phone, second).HumanActive() })
	if err := guest.serveFile(tctx(t), phone.Address, conv, sent.LID, sha); !errors.Is(err, errGuestFile) {
		t.Fatalf("a file of the ended visit was served: %v", err)
	}
	if handled, allowed := handover(); !handled || allowed {
		t.Fatalf("an offer of the ended visit: handled=%v allowed=%v", handled, allowed)
	}
	if err := guestFileReadable(phone.store.db, conv, sent.LID, guest.Self()); !errors.Is(err, errGuestFile) {
		t.Fatalf("the reader takes a file of the ended visit: %v", err)
	}
}

// Someone invited back is a guest again on all their devices, also when their
// first visit ended before the device was linked, and when copying ran between
// the new invitation and its acceptance.
func TestGuestHistoryOfSecondVisit(t *testing.T) {
	w, guest, conv, lids, _ := humanWorld(t)
	first := guestAccepted(t, w.alice, guest, conv, nil, nil)
	guestPost(t, w.alice, conv, "during the first visit", ConvOutgoing{})
	eventually(t, "guest holds it", func() bool { return humanBodyCount(t, guest, conv, "during the first visit") == 1 })
	if _, err := w.alice.DismissParticipation(tctx(t), first); err != nil {
		t.Fatal(err)
	}
	for _, a := range []*Agent{guest, w.bob} {
		eventually(t, "the first visit's end", func() bool { return pollState(t, a, first).State == PartDismissed })
	}
	phone := humanLinked(t, guest)
	guestSettled(t, guest)
	if n := inboxCount(t, phone, `conv=?`, conv); n != 0 {
		t.Fatalf("%d rows of a visit that ended before the device was linked", n)
	}
	p, err := w.alice.InviteHuman(tctx(t), conv, guest.Address, lids[:1], "")
	if err != nil {
		t.Fatal(err)
	}
	eventually(t, "invited back", func() bool { return pollState(t, guest, p.PID).State == PartInvited })
	guestSettled(t, guest)
	if n := inboxCount(t, phone, `conv=?`, conv); n != 0 {
		t.Fatalf("%d rows before the invitation was accepted", n)
	}
	if _, err := guest.AcceptParticipation(tctx(t), p.PID); err != nil {
		t.Fatal(err)
	}
	for _, a := range []*Agent{w.alice, w.bob, phone} {
		eventually(t, "a guest again at "+a.Address, func() bool { return pollState(t, a, p.PID).HumanActive() })
	}
	guestPost(t, w.bob, conv, "during the second visit", ConvOutgoing{})
	eventually(t, "the second visit on the linked device", func() bool {
		return humanBodyCount(t, phone, conv, "during the second visit") == 1 && humanBodyCount(t, phone, conv, "deploy failed at step 3") == 1
	})
	guestSettled(t, guest)
	if humanBodyCount(t, phone, conv, "during the first visit") != 0 {
		t.Fatal("a message of the ended visit was shared")
	}
}

// The look for rows not copied yet runs after most changes: it must not read
// the envelopes of the copies already made.
func TestGuestHistoryLookReadsNoEnvelopes(t *testing.T) {
	s, err := openStore(filepath.Join(t.TempDir(), "agent.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer s.db.Close()
	plan := queryPlan(t, s.db.DB, recordedQuery{`SELECT id FROM (SELECT conv,'in' AS dir,id FROM inbox) WHERE ` + guestHistoryUnseen, []any{"c", "fp", "c", guestHistoryClosed}})
	if !strings.Contains(plan, "SEARCH o USING COVERING INDEX outbox_carrier_state (id=?)") || strings.Contains(plan, "SCAN g") || strings.Contains(plan, "SCAN o") {
		t.Fatalf("plan:\n%s", plan)
	}
}

// What this device accepted for its agents is not looked at, and one chat that
// cannot be read neither stops the others nor keeps idle turns busy.
func TestGuestHistoryOneBrokenChat(t *testing.T) {
	w, guest, conv, _, _ := humanWorld(t)
	phone := humanLinked(t, guest)
	guestAccepted(t, w.alice, guest, conv, nil, nil)
	guestSettled(t, guest)
	unreadable := func(id, event string) {
		t.Helper()
		if _, err := guest.store.db.Exec(`INSERT INTO conversations(id,root,kind,peer,pinned_at) VALUES(?,'broken','dm','',1)`, id); err != nil {
			t.Fatal(err)
		}
		if _, err := guest.store.db.Exec(`INSERT INTO participation_events(hash,conv,pid,type,author,event,received_at)
			SELECT hash||?,?,pid,type,author,`+event+`,received_at FROM participation_events WHERE conv=?`, id, id, conv); err != nil {
			t.Fatal(err)
		}
	}
	unreadable("0-agents", "json_remove(event,'$.role')")
	scopes, err := guest.guestHistoryScopes()
	if err != nil || len(scopes) != 1 || scopes[0].conv != conv {
		t.Fatalf("an agent's participation was looked at: %d %v", len(scopes), err)
	}
	unreadable("0-broken", "event")
	scopes, err = guest.guestHistoryScopes()
	if err == nil || len(scopes) != 1 || scopes[0].conv != conv {
		t.Fatalf("beside a broken chat: %d %v", len(scopes), err)
	}
	guestPost(t, w.alice, conv, "beside a broken chat", ConvOutgoing{})
	eventually(t, "the good chat goes on", func() bool { return humanBodyCount(t, phone, conv, "beside a broken chat") == 1 })
	eventually(t, "a broken chat lets idle turns rest", func() bool {
		l := &guest.convWork.guestLook
		l.mu.Lock()
		defer l.mu.Unlock()
		return l.clean && guest.convWork.guestFailed
	})
}

// guestPosts lets a test decide at the moment the guest device begins to send
// a message. A stopped device gets it, and runs again.
type guestPosts struct {
	base   http.RoundTripper
	before atomic.Pointer[func(envelope.Envelope) error]
}

func (g *guestPosts) RoundTrip(r *http.Request) (*http.Response, error) {
	if before := g.before.Load(); before != nil && r.Method == "POST" && r.URL.Path == "/v1/messages" && r.GetBody != nil {
		b, err := r.GetBody()
		if err != nil {
			return nil, err
		}
		var env envelope.Envelope
		err = json.NewDecoder(b).Decode(&env)
		b.Close()
		if err != nil {
			return nil, err
		}
		if err := (*before)(env); err != nil {
			return nil, err
		}
	}
	return g.base.RoundTrip(r)
}

func (g *guestPosts) set(before func(envelope.Envelope) error) { g.before.Store(&before) }

func guestPostsOf(t *testing.T, guest *Agent, stop func()) *guestPosts {
	t.Helper()
	stop()
	g := &guestPosts{base: guest.hub.http.Transport}
	guest.hub.http.Transport = g
	runAgent(t, guest)
	return g
}

// The end of a visit is recorded either before a copy is checked, which then
// stays here, or after it was handed over: never between its last check and
// its sending. A copy handed over before the end stays that.
func TestGuestHistoryHandoverAndDismissal(t *testing.T) {
	for _, group := range []bool{false, true} {
		t.Run(map[bool]string{false: "dm", true: "group"}[group], func(t *testing.T) {
			var w *world
			var host, guest, phone *Agent
			var conv, pid string
			var posts *guestPosts
			if group {
				var stop func()
				w, host, guest, conv, stop = groupGuestWorld(t)
				posts = guestPostsOf(t, guest, stop)
				phone = groupGuestDevice(t, guest, "phone")
				pid = groupGuestAccepted(t, w, host, guest, conv, nil, nil)
			} else {
				var stop func()
				w, guest, conv, _, _, stop = humanWorldRun(t)
				host = w.alice
				posts = guestPostsOf(t, guest, stop)
				phone = humanLinked(t, guest)
				pid = guestAccepted(t, host, guest, conv, nil, nil)
			}
			guestPost(t, host, conv, "before the end", ConvOutgoing{})
			eventually(t, "granted history on the linked device", func() bool { return humanBodyCount(t, phone, conv, "before the end") == 1 })
			guestSettled(t, guest)

			ended := func() bool { p, err := guest.Participation(pid); return err == nil && p.State == PartDismissed }
			sending := make(chan string, 1)
			posts.set(func(env envelope.Envelope) error {
				if env.To != phone.Address {
					return nil
				}
				in, err := envelope.Open(env, phone.id, phone.Address, guest.Self())
				if err != nil || !strings.Contains(in.Body, "at the end") {
					return nil
				}
				select {
				case sending <- env.ID:
				default:
				}
				for wait := time.Now().Add(1500 * time.Millisecond); time.Now().Before(wait); time.Sleep(10 * time.Millisecond) {
					if ended() {
						t.Error("a copy goes out after the end was recorded")
						return nil
					}
				}
				return nil
			})
			guestPost(t, host, conv, "at the end", ConvOutgoing{})
			var id string
			select {
			case id = <-sending:
			case <-time.After(10 * time.Second):
				t.Fatal("no copy was sent")
			}
			if _, err := host.DismissParticipation(tctx(t), pid); err != nil {
				t.Fatal(err)
			}
			eventually(t, "the end at the guest", ended)
			eventually(t, "the copy sent before the end", func() bool {
				s := outboxState(t, guest, id)
				return s == protocol.StateCustody || s == protocol.StateDelivered
			})
		})
	}
}
