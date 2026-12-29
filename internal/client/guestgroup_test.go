package client

import (
	"encoding/json"
	"errors"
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
	dev, _ := groupGuestDeviceRun(t, guest, name)
	return dev
}

func groupGuestDeviceRun(t *testing.T, guest *Agent, name string) (*Agent, func()) {
	t.Helper()
	dev, awaited, _ := linkPhone(t, guest, name)
	if err := guest.DecideLink(tctx(t), pendingLink(t, guest).ID, true); err != nil {
		t.Fatal(err)
	}
	if out := <-awaited; out.err != nil {
		t.Fatal(out.err)
	}
	stop := runAgent(t, dev)
	fakeNotify(dev)
	// AwaitLink may have published capabilities for its own session if the
	// Hub approved the link before its stream opened. Wait for Run's signed
	// record before publishing fixture caps or letting a caller stop Run.
	label, device, err := protocol.SplitAddress(dev.Address)
	if err != nil {
		t.Fatal(err)
	}
	profilePath := "/v1/agents/" + label + "/" + device + "/profile"
	eventually(t, "linked daemon session advertises continuation", func() bool {
		if !dev.streamConnected.Load() {
			return false
		}
		var profile protocol.Profile
		err := guest.hub.do(tctx(t), "GET", profilePath, nil, &profile)
		return err == nil && profile.Live && slices.Contains(profile.Sessions, dev.session) &&
			profile.Supports(dev.Address, dev.Self().SignKey, protocol.CapContinuation)
	})
	publishGroupFixtureCaps(t, dev, true)
	roomReader(t, dev)
	return dev, stop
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
	guest.stopBackgroundPosts() // its sender outlives Run and would still hand the offer over
	if _, err := guest.store.db.Exec(`UPDATE outbox SET state='queued' WHERE id=?`, id); err != nil {
		t.Fatal(err)
	}
	if handled, allowed, err := guest.mayDeliverGuestFile(offer); err != nil || !handled || !allowed {
		t.Fatalf("with the context: handled=%v allowed=%v err=%v", handled, allowed, err)
	}
	var held []byte
	if err := guest.store.db.QueryRow(`SELECT payload FROM group_context WHERE conv=?`, conv).Scan(&held); err != nil {
		t.Fatal(err)
	}
	if _, err := guest.store.db.Exec(`DELETE FROM group_context WHERE conv=?`, conv); err != nil {
		t.Fatal(err)
	}
	if handled, allowed, err := guest.mayDeliverGuestFile(offer); err != nil || !handled || allowed {
		t.Fatalf("without the context: handled=%v allowed=%v err=%v", handled, allowed, err)
	}
	// The context may also go missing after the gate's own look at it: the
	// check of the message then says "not known", never "access ended".
	if err := guest.guestFileAllowed(guest.store.db, conv, sent.LID, phone.Self()); !guestContextWaits(err) {
		t.Fatalf("a missing context was taken for ended access: %v", err)
	}
	if state, _, _, err := guest.store.outboxState(id); err != nil || state != stateQueued {
		t.Fatalf("the offer did not wait: state=%s err=%v", state, err)
	}

	// The context is back: the waiting offer may go. The visit's end is final.
	if _, err := guest.store.db.Exec(`INSERT INTO group_context(conv,payload) VALUES(?,?)`, conv, held); err != nil {
		t.Fatal(err)
	}
	if handled, allowed, err := guest.mayDeliverGuestFile(offer); err != nil || !handled || !allowed {
		t.Fatalf("with the context again: handled=%v allowed=%v err=%v", handled, allowed, err)
	}
	if _, err := guest.DismissParticipation(tctx(t), pid); err != nil {
		t.Fatal(err)
	}
	if err := guest.guestFileAllowed(guest.store.db, conv, sent.LID, phone.Self()); !errors.Is(err, errGuestFile) {
		t.Fatalf("a file of the ended visit: %v", err)
	}
	if handled, allowed, err := guest.mayDeliverGuestFile(offer); err != nil || !handled || allowed {
		t.Fatalf("after the visit: handled=%v allowed=%v err=%v", handled, allowed, err)
	}
	if state, _, _, err := guest.store.outboxState(id); err != nil || state != stateNotDelivered {
		t.Fatalf("an offer of the ended visit still waits: state=%s err=%v", state, err)
	}
}

// groupGuestWaiting is a group visit that took place while the guest's linked
// phone was off: everything for the phone is queued and none of it is held
// there. copies are its carriers, the guest's own post first and the signed
// invitation apart, so a test decides what arrives before it.
func groupGuestWaiting(t *testing.T) (w *world, carol, guest, phone *Agent, conv, pid string, invite envelope.Envelope, copies []envelope.Envelope) {
	t.Helper()
	w, carol, guest, conv, _ = groupGuestWorld(t)
	phone, stop := groupGuestDeviceRun(t, guest, "phone")
	stop()
	old := guestPost(t, carol, conv, "selected earlier", ConvOutgoing{})
	guestPost(t, carol, conv, "private earlier", ConvOutgoing{})
	pid = groupGuestAccepted(t, w, carol, guest, conv, []string{old.LID}, nil)
	guestPost(t, w.bob, conv, "a member's post", ConvOutgoing{})
	guestPost(t, guest, conv, "the guest's own post", ConvOutgoing{PID: pid})
	eventually(t, "guest holds the visit", func() bool {
		return humanBodyCount(t, guest, conv, "selected earlier") == 1 && humanBodyCount(t, guest, conv, "a member's post") == 1
	})
	var all, settled bool
	var queued int
	t.Cleanup(func() {
		if !settled {
			t.Logf("guest history at last observation: complete=%v copies=%d queued=%d", all, len(copies), queued)
		}
	})
	eventually(t, "every copy for the phone handed over by the daemon", func() bool {
		invite, copies, all = groupGuestCopies(t, guest, phone, conv, pid, groupGuestWant, "the guest's own post")
		queued = guestOutbox(t, guest, `sub='history' AND state='queued'`)
		return all && queued == 0
	})
	before := guestOutbox(t, guest, `sub IN ('history','group-proof','group-context')`)
	more, waits, err := guest.syncGuestHistory(tctx(t))
	after := guestOutbox(t, guest, `sub IN ('history','group-proof','group-context')`)
	queued = guestOutbox(t, guest, `sub='history' AND state='queued'`)
	if more || waits || err != nil || before != after || queued != 0 {
		t.Fatalf("guest history was not settled after autonomous delivery: more=%v waits=%v error=%v outbox=%d->%d queued=%d",
			more, waits, err != nil, before, after, queued)
	}
	settled = true
	return w, carol, guest, phone, conv, pid, invite, copies
}

// groupGuestCopies sorts what the guest device queued for the phone: the
// invitation of visit pid, then the carriers with the post own first. all
// reports that they and every body of want are there.
func groupGuestCopies(t *testing.T, guest, phone *Agent, conv, pid string, want []string, own string) (invite envelope.Envelope, copies []envelope.Envelope, all bool) {
	t.Helper()
	var others []envelope.Envelope
	bodies := map[string]bool{}
	for _, raw := range guestCarriers(t, guest, phone, conv) {
		var env envelope.Envelope
		if err := json.Unmarshal([]byte(raw), &env); err != nil {
			t.Fatal(err)
		}
		in, err := envelope.Open(env, phone.id, phone.Address, guest.Self())
		if err != nil {
			t.Fatal(err)
		}
		var item HistoryItem
		if in.Sub == envelope.SubHistory {
			if err := json.Unmarshal([]byte(in.Body), &item); err != nil {
				t.Fatal(err)
			}
		}
		for _, body := range want {
			bodies[body] = bodies[body] || strings.Contains(item.Body, body) // an excerpt wraps its text
		}
		ev, err := protocol.ParseParticipationEvent([]byte(item.Body))
		switch {
		case item.Sub == envelope.SubEvent && err == nil && ev.Type == protocol.EventInvite && ev.PID == pid:
			invite = env
		case item.Body == own:
			copies = append(copies, env)
		default:
			others = append(others, env)
		}
	}
	all = invite.ID != "" && len(copies) > 0 && !slices.ContainsFunc(want, func(b string) bool { return !bodies[b] })
	return invite, append(copies, others...), all
}

// guestCarriers lists what the guest device queued for reader, newest first.
func guestCarriers(t *testing.T, guest, reader *Agent, conv string) (raw []string) {
	t.Helper()
	rows, err := guest.store.db.Query(`SELECT envelope FROM outbox WHERE recipient=? AND conv=? ORDER BY rowid DESC`, reader.Address, conv)
	if err != nil {
		t.Fatal(err)
	}
	defer rows.Close()
	for rows.Next() {
		var r string
		if err := rows.Scan(&r); err != nil {
			t.Fatal(err)
		}
		raw = append(raw, r)
	}
	if err := rows.Err(); err != nil {
		t.Fatal(err)
	}
	return raw
}

// restarted closes a stopped device and opens it from its own home.
func restarted(t *testing.T, a *Agent) *Agent {
	t.Helper()
	if err := a.Close(); err != nil {
		t.Fatal(err)
	}
	b, err := Open(a.home)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { b.Close() })
	fakeNotify(b)
	return b
}

var groupGuestWant = []string{"selected earlier", "a member's post", "the guest's own post"}

func groupGuestComplete(t *testing.T, phone *Agent, conv string) {
	t.Helper()
	eventually(t, "the whole visit on the phone, once", func() bool {
		return !slices.ContainsFunc(groupGuestWant, func(b string) bool { return humanBodyCount(t, phone, conv, b) != 1 })
	})
	if humanBodyCount(t, phone, conv, "private earlier") != 0 {
		t.Fatal("an earlier message outside the grant was shared")
	}
}

// A phone that was off gets its copies in any order. What comes before the
// guest device's signed invitation waits for it, over a restart too: the
// guest's own post used to be refused for good. A forged copy may wait like
// the genuine one and is refused once the invitation is there.
func TestGuestHistoryOfGroupBeforeItsInvitation(t *testing.T) {
	w, _, guest, phone, conv, _, invite, copies := groupGuestWaiting(t)
	in, err := envelope.Open(copies[0], phone.id, phone.Address, guest.Self())
	if err != nil {
		t.Fatal(err)
	}
	forge := func(change func(*HistoryItem)) envelope.Envelope {
		t.Helper()
		var item HistoryItem
		if err := json.Unmarshal([]byte(in.Body), &item); err != nil {
			t.Fatal(err)
		}
		item.ID, item.LID, item.Body = protocol.NewID(), protocol.NewID(), "FORGED"
		change(&item)
		body, _ := json.Marshal(item)
		return craft(t, guest, phone, envelope.Inner{Kind: envelope.KindMessage, Body: string(body), Conv: conv, LID: protocol.NewID(), Root: in.Root, Replica: true, Sub: envelope.SubHistory})
	}
	author := forge(func(i *HistoryItem) { i.From, i.FromKey = phone.Address, phone.Self().Fingerprint() })
	consent := forge(func(i *HistoryItem) {
		h := *i.Human
		h.Proof = slices.Clone(h.Proof)
		h.Proof[0].Sig = slices.Clone(h.Proof[0].Sig)
		h.Proof[0].Sig[0] ^= 1
		i.Human = &h
	})
	unshared := forge(func(i *HistoryItem) { i.Human = nil })
	// Another person's device that names itself as the guest waits for nothing.
	var stranger envelope.Envelope
	{
		var item HistoryItem
		if err := json.Unmarshal([]byte(in.Body), &item); err != nil {
			t.Fatal(err)
		}
		item.ID, item.LID, item.Body = protocol.NewID(), protocol.NewID(), "FORGED"
		for i := range item.Human.Proof {
			if h := item.Human.Proof[i].Host; h != nil {
				h.Address, h.Fingerprint = w.bob.Address, w.bob.Self().Fingerprint()
			}
		}
		if !guestTurnOf(conv, item, w.bob.Self()) {
			t.Fatal("the stranger's copy does not name it as the guest")
		}
		body, _ := json.Marshal(item)
		stranger = craft(t, w.bob, phone, envelope.Inner{Kind: envelope.KindMessage, Body: string(body), Conv: conv, LID: protocol.NewID(), Root: in.Root, Replica: true, Sub: envelope.SubHistory})
		if err := phone.receivePage(tctx(t), []envelope.Envelope{stranger}); err != nil {
			t.Fatal(err)
		}
		if reason := heldReason(t, phone, stranger.ID); reason != reasonInvalid {
			t.Errorf("a stranger's copy is held as %q", reason)
		}
	}
	for _, env := range append(slices.Clone(copies), author, consent, unshared) {
		if err := phone.receivePage(tctx(t), []envelope.Envelope{env}); err != nil {
			t.Fatal(err)
		}
	}
	for i, env := range copies {
		if reason := heldReason(t, phone, env.ID); reason != reasonProof {
			t.Errorf("copy %d, before the invitation, is held as %q", i, reason)
		}
	}
	if n := inboxCount(t, phone, `conv=?`, conv); n != 0 {
		t.Fatalf("%d messages shown before the invitation", n)
	}
	phone = restarted(t, phone)
	if err := phone.receivePage(tctx(t), []envelope.Envelope{invite}); err != nil {
		t.Fatal(err)
	}
	phone = restarted(t, phone)
	stop := runAgent(t, phone)
	groupGuestComplete(t, phone, conv)
	eventually(t, "nothing genuine held", func() bool {
		return !slices.ContainsFunc(copies, func(e envelope.Envelope) bool { return heldReason(t, phone, e.ID) != "" })
	})
	stop()
	for name, env := range map[string]envelope.Envelope{"another author": author, "a changed consent": consent, "never shared": unshared} {
		if heldReason(t, phone, env.ID) == "" {
			t.Errorf("%s: neither admitted nor held", name)
		}
	}
	if n := inboxCount(t, phone, `conv=? AND body='FORGED'`, conv); n != 0 {
		t.Fatalf("%d forged messages", n)
	}
}

// v0.11.46 refused a guest's own post that came before the invitation, on a
// store whose first look at refusals was already done. The update looks once
// more at exactly those turns; everything else it refused stays as it is.
func TestGuestHistoryOfGroupRefusedByPreview(t *testing.T) {
	_, _, guest, phone, conv, _, invite, copies := groupGuestWaiting(t)
	open := func(env envelope.Envelope) envelope.Inner {
		t.Helper()
		in, err := envelope.Open(env, phone.id, phone.Address, guest.Self())
		if err != nil {
			t.Fatal(err)
		}
		return in
	}
	refuse := func(env envelope.Envelope) string { // as v0.11.46 did
		t.Helper()
		if err := phone.holdOpened(tctx(t), "conversation message", env, open(env), guest.Self(), reasonInvalid, "group human guest execution audience is not enabled"); err != nil {
			t.Fatal(err)
		}
		return env.ID
	}
	again := func(change func(*HistoryItem)) envelope.Envelope {
		t.Helper()
		in := open(copies[0])
		var item HistoryItem
		if err := json.Unmarshal([]byte(in.Body), &item); err != nil {
			t.Fatal(err)
		}
		item.ID, item.LID, item.Body = protocol.NewID(), protocol.NewID(), "NOT SHOWN"
		change(&item)
		body, _ := json.Marshal(item)
		return craft(t, guest, phone, envelope.Inner{Kind: envelope.KindMessage, Body: string(body), Conv: conv, LID: protocol.NewID(), Root: in.Root, Replica: true, Sub: envelope.SubHistory})
	}
	own := refuse(copies[0])
	for _, env := range append(slices.Clone(copies[1:]), invite) {
		if err := phone.receivePage(tctx(t), []envelope.Envelope{env}); err != nil {
			t.Fatal(err)
		}
	}
	forged := refuse(again(func(i *HistoryItem) { i.From, i.FromKey = phone.Address, phone.Self().Fingerprint() }))
	dismissed := refuse(again(func(*HistoryItem) {}))
	if err := phone.ArchiveHeldNotice(dismissed); err != nil {
		t.Fatal(err)
	}
	unshared := refuse(again(func(i *HistoryItem) { i.Human = nil }))
	if _, err := phone.store.db.Exec(`DELETE FROM config WHERE k=?`, guestHistoryOrderScan); err != nil {
		t.Fatal(err)
	}
	phone = restarted(t, phone)
	for id, want := range map[string]string{own: reasonProof, forged: reasonProof, dismissed: reasonInvalid, unshared: reasonInvalid} {
		if reason := heldReason(t, phone, id); reason != want {
			t.Errorf("after the update %s is held as %q, not %q", id, reason, want)
		}
	}
	stop := runAgent(t, phone)
	groupGuestComplete(t, phone, conv)
	eventually(t, "the forged copy refused again", func() bool { return heldReason(t, phone, forged) == reasonInvalid })
	stop()
	phone = restarted(t, phone) // the look is not repeated
	var archived int
	if err := phone.store.db.QueryRow(`SELECT notice_archived FROM quarantine WHERE id=?`, dismissed).Scan(&archived); err != nil || archived != 1 {
		t.Fatalf("the dismissed notice: archived=%d %v", archived, err)
	}
	for _, id := range []string{forged, dismissed, unshared} {
		if reason := heldReason(t, phone, id); reason != reasonInvalid {
			t.Errorf("a refusal changed to %q", reason)
		}
	}
	if n := inboxCount(t, phone, `conv=? AND body='NOT SHOWN'`, conv); n != 0 || heldReason(t, phone, own) != "" {
		t.Fatalf("%d refused messages shown; own post held as %q", n, heldReason(t, phone, own))
	}
	groupGuestComplete(t, phone, conv)
}

// The same for a later visit, of which the phone holds the ended one before:
// it was off from that end until after the guest's post in the new visit. The
// post carries the visit's signed scope and acceptance, so it need not wait.
func TestGuestHistoryOfGroupSecondVisitOutOfOrder(t *testing.T) {
	w, carol, guest, conv, _ := groupGuestWorld(t)
	phone, stop := groupGuestDeviceRun(t, guest, "phone")
	first := groupGuestAccepted(t, w, carol, guest, conv, nil, nil)
	guestPost(t, w.bob, conv, "during the first visit", ConvOutgoing{})
	eventually(t, "the first visit on the phone", func() bool { return humanBodyCount(t, phone, conv, "during the first visit") == 1 })
	stop()
	if _, err := carol.DismissParticipation(tctx(t), first); err != nil {
		t.Fatal(err)
	}
	for _, a := range []*Agent{guest, w.bob, w.alice} {
		eventually(t, "the first visit's end", func() bool { return pollState(t, a, first).State == PartDismissed })
	}
	pid := groupGuestAccepted(t, w, carol, guest, conv, nil, nil)
	guestPost(t, guest, conv, "own post, second visit", ConvOutgoing{PID: pid})
	var invite envelope.Envelope
	var copies []envelope.Envelope
	eventually(t, "every copy for the phone", func() bool {
		guestSettled(t, guest)
		var all bool
		invite, copies, all = groupGuestCopies(t, guest, phone, conv, pid, []string{"own post, second visit"}, "own post, second visit")
		return all
	})
	for _, env := range append(slices.Clone(copies), invite) {
		if err := phone.receivePage(tctx(t), []envelope.Envelope{env}); err != nil {
			t.Fatal(err)
		}
		if reason := heldReason(t, phone, env.ID); reason == reasonInvalid {
			t.Fatalf("copy %s of the second visit was refused", env.ID)
		}
	}
	phone = restarted(t, phone)
	runAgent(t, phone)
	eventually(t, "the second visit on the phone, once", func() bool {
		return humanBodyCount(t, phone, conv, "own post, second visit") == 1 && humanBodyCount(t, phone, conv, "during the first visit") == 1 &&
			!slices.ContainsFunc(copies, func(e envelope.Envelope) bool { return heldReason(t, phone, e.ID) != "" })
	})
}
