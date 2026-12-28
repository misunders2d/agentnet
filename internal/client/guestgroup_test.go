package client

import (
	"encoding/json"
	"io"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/misunders2d/agentnet/internal/envelope"
	"github.com/misunders2d/agentnet/internal/identity"
	"github.com/misunders2d/agentnet/internal/protocol"
)

// groupGuestWorld is a running group of three with an outside person.
func groupGuestWorld(t *testing.T) (w *world, carol, guest *Agent, conv string, stopGuest func()) {
	t.Helper()
	w, carol, packet, _ := groupTurnsFixture(t)
	guest = proofReader(t, w, "guest")
	stopGuest = runAgent(t, guest)
	publishGroupFixtureCaps(t, guest, true)
	for _, a := range []*Agent{w.alice, w.bob, carol, guest} {
		fakeNotify(a)
		roomReader(t, a)
	}
	return w, carol, guest, packet.State.Conv, stopGuest
}

// groupGuestDevice links one more human device to the guest and runs it.
func groupGuestDevice(t *testing.T, guest *Agent, name string) *Agent {
	t.Helper()
	dev, awaited, _ := linkPhone(t, guest, name)
	if err := guest.DecideLink(tctx(t), pendingLink(t, guest).ID, true); err != nil {
		t.Fatal(err)
	}
	if out := <-awaited; out.err != nil {
		t.Fatal(out.err)
	}
	runAgent(t, dev)
	fakeNotify(dev)
	publishGroupFixtureCaps(t, dev, true)
	roomReader(t, dev)
	return dev
}

// groupGuestAccepted waits until every member counts the guest, so that each
// one's next post includes them.
func groupGuestAccepted(t *testing.T, w *world, carol, guest *Agent, conv string, grant []string, topic *string) string {
	t.Helper()
	pid := guestAccepted(t, carol, guest, conv, grant, topic)
	for _, a := range []*Agent{w.alice, w.bob} {
		eventually(t, "every member knows the guest", func() bool { return pollState(t, a, pid).HumanActive() })
	}
	return pid
}

// A group guest's linked device reads what the guest device was granted: the
// selected excerpt, members' posts and the guest's own, with files; and it
// stops at the end of the visit.
func TestGuestHistoryOfGroup(t *testing.T) {
	w, carol, guest, conv, _ := groupGuestWorld(t)
	phone := groupGuestDevice(t, guest, "phone")
	old := guestPost(t, carol, conv, "selected earlier", ConvOutgoing{})
	guestPost(t, carol, conv, "private earlier", ConvOutgoing{})
	pid := groupGuestAccepted(t, w, carol, guest, conv, []string{old.LID}, nil)
	guestPost(t, w.bob, conv, "a member's post", ConvOutgoing{})
	file := filepath.Join(t.TempDir(), "own.txt")
	if err := os.WriteFile(file, []byte("SYNTHETIC GROUP GUEST FILE"), 0600); err != nil {
		t.Fatal(err)
	}
	guestPost(t, guest, conv, "the guest's own post", ConvOutgoing{PID: pid, Files: []OutgoingFile{{Path: file}}})
	want := []string{"selected earlier", "a member's post", "the guest's own post"}
	eventually(t, "guest holds everything", func() bool {
		return !slices.ContainsFunc(want, func(b string) bool { return humanBodyCount(t, guest, conv, b) != 1 })
	})
	eventually(t, "linked device holds everything once", func() bool {
		return !slices.ContainsFunc(want, func(b string) bool { return humanBodyCount(t, phone, conv, b) != 1 })
	})
	guestSettled(t, guest)
	if humanBodyCount(t, phone, conv, "private earlier") != 0 {
		t.Fatal("an earlier message outside the grant was shared")
	}
	for _, body := range want {
		at, src := guestRow(t, phone, conv, body), guestRow(t, guest, conv, body)
		from := src.From
		if src.Dir == "out" {
			from = guest.Address
		}
		if !at.History || at.From != from || at.LID != src.LID || at.Job != "" {
			t.Fatalf("%q lost provenance: %+v", body, at)
		}
	}
	list, err := phone.Conversations()
	if err != nil {
		t.Fatal(err)
	}
	i := slices.IndexFunc(list, func(c ConversationInfo) bool { return c.ID == conv })
	if i < 0 || list[i].Role != "visitor" || list[i].Title == "" || len(list[i].Members) != 3 {
		t.Fatalf("the group on the linked device: %+v", list)
	}
	if info := stateAt(t, phone, pid); info.HostHere || !info.HumanActive() {
		t.Fatalf("participation on the linked device: %+v", info)
	}
	post := guestRow(t, phone, conv, "the guest's own post")
	ref := ControlRef{Conv: conv, ID: post.LID, Fingerprint: guest.Self().Fingerprint()}
	for name, act := range map[string]func() error{
		"send":     func() error { _, e := phone.SendConv(tctx(t), conv, ConvOutgoing{Body: "no"}); return e },
		"send pid": func() error { _, e := phone.SendConv(tctx(t), conv, ConvOutgoing{PID: pid, Body: "no"}); return e },
		"dismiss":  func() error { _, e := phone.DismissParticipation(tctx(t), pid); return e },
		"react":    func() error { _, e := phone.React(tctx(t), ref, "👍", false); return e },
		"edit":     func() error { _, e := phone.Revise(tctx(t), ref, "changed"); return e },
		"invite":   func() error { _, e := phone.InviteHuman(tctx(t), conv, w.alice.Address, nil, ""); return e },
	} {
		if act() == nil {
			t.Errorf("the linked device could %s", name)
		}
	}
	if err := phone.RequestFile(tctx(t), post.ID, 0); err != nil {
		t.Fatal(err)
	}
	eventually(t, "the file", func() bool {
		r, _, err := phone.OpenAttachment(tctx(t), post.ID, 0)
		if err != nil {
			return false
		}
		defer r.Close()
		got, err := io.ReadAll(r)
		return err == nil && string(got) == "SYNTHETIC GROUP GUEST FILE"
	})

	if _, err := carol.DismissParticipation(tctx(t), pid); err != nil {
		t.Fatal(err)
	}
	eventually(t, "the end on the linked device", func() bool { return pollState(t, phone, pid).State == PartDismissed })
	guestPost(t, w.bob, conv, "after the end", ConvOutgoing{})
	eventually(t, "a member reads on", func() bool { return humanBodyCount(t, w.alice, conv, "after the end") == 1 })
	guestSettled(t, guest)
	if humanBodyCount(t, phone, conv, "after the end") != 0 || humanBodyCount(t, phone, conv, "a member's post") != 1 {
		t.Fatal("the end changed the wrong history")
	}
	for _, a := range []*Agent{w.alice, w.bob, carol} {
		if n := guestOutbox(t, a, `conv=? AND recipient=?`, conv, phone.Address); n != 0 {
			t.Fatalf("%s sent %d copies to the linked device itself", a.Address, n)
		}
	}
	if n := guestOutbox(t, phone, `conv=? AND recipient<>?`, conv, guest.Address); n != 0 {
		t.Fatalf("the linked device sent %d messages into the group", n)
	}
}

// A device linked long after the visit began gets the topic it covers and
// nothing else, keeps following when the group changes, and the group's
// proof, context and history are believed from the guest device alone.
func TestGuestHistoryOfGroupLateDevice(t *testing.T) {
	w, carol, guest, conv, stopGuest := groupGuestWorld(t)
	topic := protocol.NewID()
	guestPost(t, carol, conv, "opens the topic", ConvOutgoing{Topic: topic})
	eventually(t, "topic at a member", func() bool { return humanBodyCount(t, w.bob, conv, "opens the topic") == 1 })
	pid := groupGuestAccepted(t, w, carol, guest, conv, nil, &topic)
	guestPost(t, w.bob, conv, "in the topic", ConvOutgoing{Topic: topic})
	guestPost(t, w.bob, conv, "in the main flow", ConvOutgoing{})
	eventually(t, "guest holds the topic", func() bool { return humanBodyCount(t, guest, conv, "in the topic") == 1 })

	phone := groupGuestDevice(t, guest, "phone")
	eventually(t, "topic on the late device", func() bool { return humanBodyCount(t, phone, conv, "in the topic") == 1 })
	title := func(a *Agent) string {
		list, err := a.Conversations()
		if err != nil {
			t.Fatal(err)
		}
		for _, c := range list {
			if c.ID == conv {
				return c.Title
			}
		}
		return ""
	}
	if _, err := w.alice.RenameGroup(tctx(t), conv, "Renamed group"); err != nil {
		t.Fatal(err)
	}
	eventually(t, "new title on the late device", func() bool { return title(phone) == "Renamed group" })
	eventually(t, "new title at the poster", func() bool { return title(w.bob) == "Renamed group" })
	guestPost(t, w.bob, conv, "after the change", ConvOutgoing{Topic: topic})
	eventually(t, "post after the change", func() bool { return humanBodyCount(t, phone, conv, "after the change") == 1 })
	guestSettled(t, guest)
	if humanBodyCount(t, phone, conv, "in the main flow") != 0 {
		t.Fatal("a message outside the guest's topic was shared")
	}

	// An agent host of the same person gets nothing.
	host := linkedVia(t, guest, "agent-host", guest.ApproveAgentLink)
	publishGroupFixtureCaps(t, host, true)
	roomReader(t, host)
	guestPost(t, w.bob, conv, "for people only", ConvOutgoing{Topic: topic})
	eventually(t, "people's devices", func() bool { return humanBodyCount(t, phone, conv, "for people only") == 1 })
	guestSettled(t, guest)
	if n := guestOutbox(t, guest, `conv=? AND recipient=?`, conv, host.Address); n != 0 {
		t.Fatalf("%d copies for an agent host", n)
	}

	_, root, _, err := guest.store.conversation(conv)
	if err != nil {
		t.Fatal(err)
	}
	m := guestRow(t, guest, conv, "in the topic")
	rows, err := guest.historySourceRows(guest.store.db, "conv=? AND lid=?", "conv,ms,id", 1, conv, m.LID)
	if err != nil || len(rows) != 1 {
		t.Fatal(len(rows), err)
	}
	valid, err := guest.guestHistoryItem(guest.store.db, rows[0])
	if err != nil {
		t.Fatal(err)
	}
	refused := func(name string, from *Agent, change func(*HistoryItem)) {
		t.Helper()
		item := valid
		human := *valid.Human
		human.Audience = slices.Clone(human.Audience)
		item.Human = &human
		item.ID, item.LID, item.Body = protocol.NewID(), protocol.NewID(), "FORGED"
		if change != nil {
			change(&item)
		}
		body, err := json.Marshal(item)
		if err != nil {
			t.Fatal(err)
		}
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
		if inboxCount(t, phone, `conv=? AND lid=?`, conv, item.LID) != 0 {
			t.Errorf("%s: admitted", name)
		}
		if heldReason(t, phone, env.ID) == "" {
			t.Errorf("%s: neither admitted nor held", name)
		}
	}
	refused("an agent host of the person", host, nil)
	refused("a member of the group", w.bob, nil)
	refused("the wrong author's key", guest, func(i *HistoryItem) { i.From = carol.Address })
	refused("a turn never shared with the guest", guest, func(i *HistoryItem) { i.Human = nil })
	refused("another topic", guest, func(i *HistoryItem) { i.Topic = "" })
	refused("a changed consent", guest, func(i *HistoryItem) { i.Human.Audience[0].Decision = strings.Repeat("f", 64) })

	// The group's context, exact and current, from anyone but the guest device.
	packet, err := groupTurnPacketIn(guest.store.db, conv)
	if err != nil {
		t.Fatal(err)
	}
	packet.Memberships, packet.Proof = nil, nil
	for name, from := range map[string]identity.Public{"agent host": host.Self(), "member": w.bob.Self()} {
		if err := phone.guestContextCarrier(phone.store.db, envelope.Inner{Conv: conv, PID: pid}, from); err == nil {
			t.Errorf("group context believed from the %s", name)
		}
		in := envelope.Inner{Conv: conv, PID: pid}
		if err := phone.acceptGroupVisitorContext(tctx(t), packet, in, from, phone.groupVisitorReader(packet.Root, pid, from)); err == nil {
			t.Errorf("group context accepted from the %s", name)
		}
	}
	if err := phone.acceptGroupVisitorContext(tctx(t), packet, envelope.Inner{Conv: conv, PID: pid}, guest.Self(), phone.groupVisitorReader(packet.Root, pid, guest.Self())); err != nil {
		t.Fatalf("the guest device's own context: %v", err)
	}

	// While the group's context is missing nobody can tell who may read, so a
	// file's bytes wait and an offer is not taken for an ordinary member's.
	file := filepath.Join(t.TempDir(), "own.txt")
	if err := os.WriteFile(file, []byte("SYNTHETIC GROUP FILE"), 0600); err != nil {
		t.Fatal(err)
	}
	sent := guestPost(t, guest, conv, "a file", ConvOutgoing{PID: pid, Topic: topic, Files: []OutgoingFile{{Path: file}}})
	eventually(t, "the file's message", func() bool { return humanBodyCount(t, phone, conv, "a file") == 1 })
	guestSettled(t, guest)
	var sha, id, raw string
	if err := guest.store.db.QueryRow(`SELECT sha256 FROM sent_attachments WHERE name='own.txt' LIMIT 1`).Scan(&sha); err != nil {
		t.Fatal(err)
	}
	if err := guest.serveFile(tctx(t), phone.Address, conv, sent.LID, sha); err != nil {
		t.Fatal(err)
	}
	if err := guest.store.db.QueryRow(`SELECT id,envelope FROM outbox WHERE sub='file' AND recipient=? ORDER BY rowid DESC LIMIT 1`, phone.Address).Scan(&id, &raw); err != nil {
		t.Fatal(err)
	}
	var offer envelope.Envelope
	if err := json.Unmarshal([]byte(raw), &offer); err != nil {
		t.Fatal(err)
	}
	stopGuest()
	if _, err := guest.store.db.Exec(`UPDATE outbox SET state='queued' WHERE id=?`, id); err != nil {
		t.Fatal(err)
	}
	if handled, allowed, err := guest.mayDeliverGuestFile(offer); err != nil || !handled || !allowed {
		t.Fatalf("with the context: handled=%v allowed=%v err=%v", handled, allowed, err)
	}
	if _, err := guest.store.db.Exec(`DELETE FROM group_context WHERE conv=?`, conv); err != nil {
		t.Fatal(err)
	}
	if handled, allowed, err := guest.mayDeliverGuestFile(offer); err != nil || !handled || allowed {
		t.Fatalf("without the context: handled=%v allowed=%v err=%v", handled, allowed, err)
	}
	if n := guestOutbox(t, guest, `id=? AND state='queued'`, id); n != 1 {
		t.Fatal("the offer was given up instead of waiting")
	}
}
