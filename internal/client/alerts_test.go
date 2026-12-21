package client

import (
	"encoding/json"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/misunders2d/agentnet/internal/envelope"
	"github.com/misunders2d/agentnet/internal/protocol"
)

// alertWorld: alice and bob with persons and a DM; bob's daemon runs with
// its notifications recorded and a click command for the local page.
func alertWorld(t *testing.T, grace time.Duration) (w *world, conv string, n *notes, stopBob func()) {
	t.Helper()
	old := alertGrace
	alertGrace = grace
	t.Cleanup(func() { alertGrace = old })
	w = newWorld(t, "")
	n = fakeNotify(w.bob)
	runAgent(t, w.alice)
	stopBob, _ = runWith(t, w, w.bob, RunOptions{OpenPage: func(fragment string) []string { return []string{"open-page", fragment} }})
	persons(t, w.alice, w.bob)
	conv = newDM(t, w.alice, w.bob)
	return w, conv, n, stopBob
}

func allowAliceAt(t *testing.T, w *world, mutes ...string) {
	t.Helper()
	p := AlertPrefs{Enabled: true, Mutes: mutes,
		Senders: []protocol.NotifySender{{Address: w.alice.Address, Fingerprint: w.alice.id.Public(w.alice.Address).Fingerprint()}}}
	if err := w.bob.SetAlertPrefs(p); err != nil {
		t.Fatal(err)
	}
}

func sendAt(t *testing.T, from, to *Agent, conv string, m ConvOutgoing) string {
	t.Helper()
	sent, err := from.SendConv(tctx(t), conv, m)
	if err != nil {
		t.Fatal(err)
	}
	id := ""
	for _, copy := range sent.Copies {
		if copy.To == to.Address {
			id = copy.ID
			break
		}
	}
	if id == "" {
		t.Fatal("message has no copy for the expected recipient")
	}
	eventually(t, "the message at "+to.Address, func() bool { return inboxCount(t, to, `id = ?`, id) == 1 })
	return id
}

func pendingAlerts(t *testing.T, a *Agent) int { return inboxlessCount(t, a, "alerts") }

// beforeDue reports whether an alert queued by a message sent at or after
// sent cannot be due yet: it is due alertGrace after its admission, stored
// in whole ms (so up to 1ms sooner), and the alert loop may show and drop
// it from then on. A "not shown yet" check holds only while this is true;
// read it after the look, since a loaded runner (Windows CI) may spend the
// whole grace first.
func beforeDue(sent time.Time) bool {
	return time.Now().Before(sent.Add(alertGrace - time.Millisecond))
}

func inboxlessCount(t *testing.T, a *Agent, table string) int {
	t.Helper()
	var n int
	if err := a.store.db.QueryRow(`SELECT count(*) FROM ` + table).Scan(&n); err != nil {
		t.Fatal(err)
	}
	return n
}

func TestAlertCheckOnlyInvalidatesContentWhenDue(t *testing.T) {
	w := newWorld(t, "")
	a := w.bob
	now := time.Unix(1700000000, 0)
	due := now.Add(time.Minute)
	check := func(at, wantNext time.Time, wantChange bool) {
		t.Helper()
		before, _ := a.ViewChanges()
		next, err := a.showDueAlerts(at)
		if err != nil || !next.Equal(wantNext) {
			t.Fatalf("next alert = %v, %v, want %v", next, err, wantNext)
		}
		after, _ := a.ViewChanges()
		if (after.Content != before.Content) != wantChange {
			t.Fatalf("content revision %d to %d, want change %t", before.Content, after.Content, wantChange)
		}
	}
	check(now, time.Time{}, false)
	// Alerts are off. Dropping an ineligible due row is still a real change.
	if _, err := a.store.db.Exec(`INSERT INTO alerts(conv,sender,last_id,count,due_ms) VALUES(?,?,?,1,?)`,
		strings.Repeat("a", 64), w.alice.Address, strings.Repeat("b", 32), due.UnixMilli()); err != nil {
		t.Fatal(err)
	}
	check(now, due, false)
	check(due, time.Time{}, true)
	check(due, time.Time{}, false)
}

// Off by default; on, a DM turn from an allowed exact key alerts once,
// after the grace, with fixed text and a click on that conversation;
// later messages of it within the grace add to that one alert. The grace
// outlasts two sends on a slow runner (Windows CI), so "two" lands within
// it; an alert wrongly queued while off is still pending at the check.
func TestDesktopAlertOnceAfterGrace(t *testing.T) {
	w, conv, n, _ := alertWorld(t, 3*time.Second)
	sendAt(t, w.alice, w.bob, conv, ConvOutgoing{Body: "while off"})
	time.Sleep(600 * time.Millisecond)
	if n.count() != 0 || pendingAlerts(t, w.bob) != 0 {
		t.Fatal("alerted while alerts are off")
	}
	if err := w.bob.SetAlertPrefs(AlertPrefs{Enabled: true}); err != nil {
		t.Fatal(err)
	}
	defaultID := sendAt(t, w.alice, w.bob, conv, ConvOutgoing{Body: "chat alerts without sender grant"})
	if pendingAlerts(t, w.bob) != 1 {
		t.Fatal("default-unmuted chat needs no sender grant")
	}
	// Finish the default phase before measuring a separate coalesced alert.
	// An earlier alert must not satisfy the one/two phase's shown-count wait.
	eventually(t, "the default-unmuted alert", func() bool { return n.count() == 1 && pendingAlerts(t, w.bob) == 0 })
	n.mu.Lock()
	defaultBody, defaultArgv := n.bodies[0], n.argvs[0]
	n.mu.Unlock()
	if defaultBody != "AgentNet: New activity" || !slices.Equal(defaultArgv, []string{"open-page", "msg=" + defaultID + "&conv=" + conv + "&dir=in"}) {
		t.Fatalf("default alert: %q %v", defaultBody, defaultArgv)
	}
	allowAliceAt(t, w)
	shownBefore := n.count()
	queued := time.Now()
	sendAt(t, w.alice, w.bob, conv, ConvOutgoing{Body: "one"})
	secondID := sendAt(t, w.alice, w.bob, conv, ConvOutgoing{Body: "two"})
	pending := pendingAlerts(t, w.bob)
	inGrace := beforeDue(queued) // both turns were admitted before the alert could be due
	if inGrace && pending != 1 {
		t.Fatal("not one pending alert for the conversation")
	}
	eventually(t, "the new alert", func() bool { return n.count() >= shownBefore+1 })
	time.Sleep(600 * time.Millisecond)
	n.mu.Lock()
	body, argv := n.bodies[shownBefore], n.argvs[shownBefore]
	n.mu.Unlock()
	if body != "AgentNet: New activity" || !slices.Equal(argv, []string{"open-page", "msg=" + secondID + "&conv=" + conv + "&dir=in"}) {
		t.Fatalf("alert: %q %v", body, argv)
	}
	if !inGrace {
		t.Logf("the two sends outlasted the grace (%v past it): \"two\" may have queued its own alert, so \"once\" is not observable this run", time.Since(queued.Add(alertGrace)))
		return
	}
	if n.count() != shownBefore+1 || pendingAlerts(t, w.bob) != 0 {
		t.Fatalf("alerts: shown %d (baseline %d), pending %d", n.count(), shownBefore, pendingAlerts(t, w.bob))
	}
}

// The local page's presentation of the newest message cancels the alert;
// of an older one does not. Participation records never alert; an
// invited agent's answer does.
func TestDesktopAlertPresentationAndKinds(t *testing.T) {
	w, conv, n, _ := alertWorld(t, time.Second)
	allowAliceAt(t, w)
	queued := time.Now()
	first := sendAt(t, w.alice, w.bob, conv, ConvOutgoing{Body: "first"})
	second := sendAt(t, w.alice, w.bob, conv, ConvOutgoing{Body: "second"})
	if err := w.bob.AlertPresented(conv, []string{first}); err != nil {
		t.Fatal(err)
	}
	if pendingAlerts(t, w.bob) != 1 && beforeDue(queued) {
		t.Fatal("an older message's presentation cancelled the alert")
	}
	if err := w.bob.AlertPresented(conv, []string{first, second}); err != nil {
		t.Fatal(err)
	}
	if pendingAlerts(t, w.bob) != 0 {
		t.Fatal("presenting the newest message did not cancel the alert")
	}
	// Presented before it was due, the alert is never shown; a loaded
	// runner may have shown it (once) before the presentation.
	shownBefore := 0
	if !beforeDue(queued) {
		shownBefore = 1
	}
	// Bob invites alice's agent: alice's invite record reaches bob quietly.
	p, err := w.alice.InviteAgent(tctx(t), conv, w.alice.Address, nil, nil, "")
	if err != nil {
		t.Fatal(err)
	}
	eventually(t, "bob to see the invite", func() bool { return pollState(t, w.bob, p.PID).State == PartInvited })
	time.Sleep(1500 * time.Millisecond)
	if n.count() > shownBefore {
		t.Fatalf("%d alerts for presented messages or a participation record", n.count())
	}
	in := envelope.Inner{V: envelope.Version2, Sub: "", Kind: envelope.KindAnswer, Origin: "agent:claude", PID: p.PID}
	if !asksAttention(in) {
		t.Fatal("an agent's answer does not ask for attention")
	}
	in.Sub = envelope.SubEvent
	if asksAttention(in) {
		t.Fatal("a record asks for attention")
	}
}

// A person-chat mute covers both native DM roots. After explicitly unmuting,
// turning alerts off drops pending ones; a sender frozen before the deadline
// is not shown.
func TestDesktopAlertMuteOffAndFreeze(t *testing.T) {
	w, conv, n, _ := alertWorld(t, time.Second)
	other := newDM(t, w.alice, w.bob)
	allowAliceAt(t, w, other)
	sendAt(t, w.alice, w.bob, other, ConvOutgoing{Body: "muted DM"})
	sendAt(t, w.alice, w.bob, conv, ConvOutgoing{Body: "same muted person, another root"})
	if pendingAlerts(t, w.bob) != 0 || n.count() != 0 {
		t.Fatal("person-chat mute did not cover both native DM roots")
	}
	// The off/freeze cases need an unmuted chat, not another root of the
	// still-muted person. Clearing preferences removes its existing anchors.
	allowAliceAt(t, w)
	queued := time.Now()
	sendAt(t, w.alice, w.bob, conv, ConvOutgoing{Body: "open DM"})
	var pendingConv string
	w.bob.store.db.QueryRow(`SELECT conv FROM alerts`).Scan(&pendingConv)
	// The unmuted chat's alert waits until it is due.
	if p := pendingAlerts(t, w.bob); p > 1 || p == 1 && pendingConv != conv || p == 0 && beforeDue(queued) {
		t.Fatalf("pending %d for %s", p, pendingConv)
	}
	if err := w.bob.SetAlertPrefs(AlertPrefs{}); err != nil {
		t.Fatal(err)
	}
	if pendingAlerts(t, w.bob) != 0 {
		t.Fatal("turning alerts off kept a pending alert")
	}
	shownBefore := 0 // turned off before it was due, the open DM's alert is never shown
	if !beforeDue(queued) {
		shownBefore = 1
	}
	allowAliceAt(t, w)
	queued = time.Now()
	sendAt(t, w.alice, w.bob, conv, ConvOutgoing{Body: "then frozen"})
	freezeAlice(t, w)
	if !beforeDue(queued) { // frozen only after it could be due: it may be shown
		shownBefore++
	}
	time.Sleep(1500 * time.Millisecond)
	eventually(t, "the frozen sender's alert dropped when due", func() bool { return pendingAlerts(t, w.bob) == 0 })
	if n.count() > shownBefore {
		t.Fatalf("a frozen sender's alert: shown %d", n.count())
	}
}

// BUG-38: alerts allowed for a person cover every current device of that
// person, not only the device whose key was allowed; a key the person does
// not hold still alerts nothing (TestDesktopAlertOnceAfterGrace).
func TestDesktopAlertCoversEveryDeviceOfAnAllowedPerson(t *testing.T) {
	w, conv, n, _ := alertWorld(t, time.Second)
	sendAt(t, w.alice, w.bob, conv, ConvOutgoing{Body: "while off, from the laptop"})
	allowAliceAt(t, w)
	phone := linked(t, w.alice)
	eventually(t, "the DM on alice's phone", func() bool { return len(convBodies(t, phone, conv)) > 0 })
	sendAt(t, phone, w.bob, conv, ConvOutgoing{Body: "from alice's phone"})
	eventually(t, "an alert for alice's phone", func() bool { return n.count() == 1 })
}

// A pending alert survives a restart and is shown once after it.
func TestDesktopAlertAcrossRestart(t *testing.T) {
	w, conv, n, stopBob := alertWorld(t, 2*time.Second)
	allowAliceAt(t, w)
	queued := time.Now()
	sendAt(t, w.alice, w.bob, conv, ConvOutgoing{Body: "before the restart"})
	stopBob()
	if (pendingAlerts(t, w.bob) != 1 || n.count() != 0) && beforeDue(queued) {
		t.Fatal("the alert did not wait in the store")
	}
	runAgent(t, w.bob)
	eventually(t, "the alert after the restart", func() bool { return n.count() == 1 })
	time.Sleep(time.Second)
	if n.count() != 1 {
		t.Fatalf("shown %d times", n.count())
	}
}

func TestAlertPrefsValidated(t *testing.T) {
	w := newWorld(t, "")
	for name, p := range map[string]AlertPrefs{
		"bad key":          {Senders: []protocol.NotifySender{{Address: "a/b", Fingerprint: "x"}}},
		"repeated sender":  {Senders: []protocol.NotifySender{{Address: "a/b", Fingerprint: "0000beef-0000beef-0000beef-0000beef"}, {Address: "a/b", Fingerprint: "0000beef-0000beef-0000beef-0000beef"}}},
		"bad conversation": {Mutes: []string{"nope"}},
	} {
		if w.bob.SetAlertPrefs(p) == nil {
			t.Errorf("%s accepted", name)
		}
	}
	if err := w.bob.AlertPresented(strings.Repeat("a", 64), []string{"x"}); err == nil {
		t.Fatal("a bad id accepted")
	}
	if p, err := w.bob.AlertPrefs(); err != nil || p.Enabled || len(p.Senders) != 0 {
		t.Fatalf("default prefs: %+v %v", p, err)
	}
}

func TestDesktopGroupAlertWithoutDM(t *testing.T) {
	w, _, packet, _ := groupTurnsFixture(t)
	if err := w.bob.SetAlertPrefs(AlertPrefs{Enabled: true}); err != nil {
		t.Fatal(err)
	}
	sent, err := w.alice.SendConv(tctx(t), packet.State.Conv, ConvOutgoing{Body: "group member activity"})
	if err != nil {
		t.Fatal(err)
	}
	eventually(t, "group activity queued without DM or sender grant", func() bool { return pendingAlerts(t, w.bob) == 1 })
	var raw string
	if err = w.alice.store.db.QueryRow(`SELECT envelope FROM outbox WHERE lid=? AND recipient=?`, sent.LID, w.bob.Address).Scan(&raw); err != nil {
		t.Fatal(err)
	}
	var env envelope.Envelope
	if err = json.Unmarshal([]byte(raw), &env); err != nil || !env.Attn || env.Chan != protocol.NotifyChannel(packet.State.Conv, w.bob.Self().Fingerprint()) {
		t.Fatalf("group push hint missing: %v", err)
	}
	if err = w.bob.SetAlertPrefs(AlertPrefs{Enabled: true, Mutes: []string{packet.State.Conv}}); err != nil {
		t.Fatal(err)
	}
	if err = w.bob.AlertPresented(packet.State.Conv, []string{env.ID}); err != nil {
		t.Fatal(err)
	}
	sendAt(t, w.alice, w.bob, packet.State.Conv, ConvOutgoing{Body: "muted group activity"})
	if pendingAlerts(t, w.bob) != 0 {
		t.Fatal("explicit group mute ignored")
	}
}

func TestChatAlertQuietMigration(t *testing.T) {
	w, conv, _, _ := alertWorld(t, time.Hour)
	sendAt(t, w.alice, w.bob, conv, ConvOutgoing{Body: "old quiet chat"})
	if err := w.bob.SetAlertPrefs(AlertPrefs{Enabled: true}); err != nil {
		t.Fatal(err)
	}
	if _, err := w.bob.store.db.Exec(chatAlertDefaultsSchema); err != nil {
		t.Fatal(err)
	}
	p, err := w.bob.AlertPrefs()
	if err != nil || !slices.Contains(p.Mutes, conv) {
		t.Fatalf("old quiet chat not preserved: %+v %v", p, err)
	}
	next := newDM(t, w.alice, w.bob)
	sendAt(t, w.alice, w.bob, next, ConvOutgoing{Body: "same person, later root"})
	p, err = w.bob.AlertPrefs()
	if err != nil || !slices.Contains(p.Mutes, next) {
		t.Fatalf("same person chat lost quiet preference: %+v %v", p, err)
	}
	if err := w.bob.SetAlertPrefs(AlertPrefs{Enabled: true}); err != nil {
		t.Fatal(err)
	}
	p, err = w.bob.AlertPrefs()
	if err != nil || len(p.Mutes) != 0 {
		t.Fatalf("unmute left quiet anchors: %+v %v", p, err)
	}
}

func TestAlertPreviewPrefsRoundTripAndInvalidRollback(t *testing.T) {
	w := newWorld(t, "")
	for _, preview := range []NotificationPreview{"", NotificationPreviewFull, NotificationPreviewSender, NotificationPreviewHidden} {
		if err := w.bob.SetAlertPrefs(AlertPrefs{Preview: preview}); err != nil {
			t.Fatal(err)
		}
		got, err := w.bob.AlertPrefs()
		if err != nil || got.Preview != preview || got.Enabled || len(got.Senders) != 0 || len(got.Mutes) != 0 {
			t.Fatal("preview enabled alerts or lost roundtrip", got, err)
		}
	}
	reopened, err := Open(w.bobHome)
	if err != nil {
		t.Fatal(err)
	}
	persisted, err := reopened.AlertPrefs()
	reopened.Close()
	if err != nil || persisted.Preview != NotificationPreviewHidden || persisted.Enabled {
		t.Fatal("preview not persisted independently of consent", persisted, err)
	}
	before, err := w.bob.AlertPrefs()
	if err != nil {
		t.Fatal(err)
	}
	for _, bad := range []NotificationPreview{"unknown", "FULL", " full", "sender ", NotificationPreview(strings.Repeat("x", 1000))} {
		if err := w.bob.SetAlertPrefs(AlertPrefs{Enabled: true, Preview: bad}); err == nil {
			t.Fatal("invalid preview accepted")
		}
		after, err := w.bob.AlertPrefs()
		old, _ := json.Marshal(before)
		current, _ := json.Marshal(after)
		if err != nil || string(old) != string(current) {
			t.Fatal("invalid preference mutated transaction", after, err)
		}
	}
	if _, err := w.bob.store.db.Exec(`UPDATE config SET v='unknown' WHERE k='notification-preview'`); err != nil {
		t.Fatal(err)
	}
	if got, err := w.bob.AlertPrefs(); err == nil || got.Preview != NotificationPreviewHidden {
		t.Fatal("invalid stored value did not fail hidden", got, err)
	}
}

// soundNotes records which shown desktop alerts were silent; every alert,
// silent or not, still reaches n (the banner count is unchanged).
type soundNotes struct {
	mu     sync.Mutex
	silent int
}

func recordSilence(a *Agent, n *notes) *soundNotes {
	s := &soundNotes{}
	loud := a.notify
	a.notifySilent = func(title, body string, argv []string, onClick func()) error {
		s.mu.Lock()
		s.silent++
		s.mu.Unlock()
		return loud(title, body, argv, onClick)
	}
	return s
}

// sounds is how many shown alerts played a sound.
func (s *soundNotes) sounds(n *notes) int {
	s.mu.Lock()
	defer s.mu.Unlock()
	return n.count() - s.silent
}

// An offline catch-up that pulls in many messages shows every alert but
// sounds once (v0.11.28 Bug C, "each one dinged"): one sound across chats
// per burst, one per chat per minute even when a slow catch-up in one chat
// spans several grace windows, and again once the cooldown has passed.
// The cooldown lives in memory only: a restarted daemon may sound again.
func TestDesktopAlertSoundOncePerCatchUp(t *testing.T) {
	w, conv, n, stopBob := alertWorld(t, time.Hour)
	allowAliceAt(t, w)
	loud := recordSilence(w.bob, n)
	ids := make([]string, 4)
	for i := range ids {
		ids[i] = sendAt(t, w.alice, w.bob, conv, ConvOutgoing{Body: "catch-up " + string(rune('a'+i))})
	}
	stopBob()
	t0 := time.Now().Add(2 * time.Hour) // past every real alert's due time
	pass := func(at time.Time, chats ...string) {
		t.Helper()
		if _, err := w.bob.store.db.Exec(`DELETE FROM alerts`); err != nil {
			t.Fatal(err)
		}
		for i, c := range chats {
			if _, err := w.bob.store.db.Exec(`INSERT INTO alerts(conv,sender,last_id,count,due_ms) VALUES(?,?,?,1,?)`, c, w.alice.Address, ids[i], at.UnixMilli()); err != nil {
				t.Fatal(err)
			}
		}
		if _, err := w.bob.showDueAlerts(at); err != nil {
			t.Fatal(err)
		}
	}
	check := func(what string, shown, sounds int) {
		t.Helper()
		if n.count() != shown || loud.sounds(n) != sounds {
			t.Fatalf("%s: shown %d sounded %d, want %d and %d", what, n.count(), loud.sounds(n), shown, sounds)
		}
	}
	pass(t0, conv, "chat-b", "chat-c")
	check("three chats in one pass", 3, 1)
	pass(t0.Add(6*time.Second), conv) // the same chat, one production grace window (5 s) later
	check("slow catch-up, next window", 4, 1)
	pass(t0.Add(alertBurstSoundCooldown+time.Second), conv)
	check("same chat after the burst cooldown", 5, 1)
	pass(t0.Add(alertBurstSoundCooldown+2*time.Second), "chat-d")
	check("another chat after the burst cooldown", 6, 2)
	pass(t0.Add(alertChatSoundCooldown+time.Second), conv)
	check("same chat after its cooldown", 7, 3)
	// A restart forgets the cooldown: the restarted alert loop clears it.
	after := t0.Add(alertChatSoundCooldown + 2*time.Second)
	if w.bob.claimAlertSound("chat-b", after) {
		t.Fatal("sounded within the burst cooldown")
	}
	runAgent(t, w.bob)
	eventually(t, "the restarted loop forgot the cooldown", func() bool { return w.bob.claimAlertSound("chat-b", after) })
}

// The cooldowns never silence alerts for long after the clock is set back.
func TestAlertSoundClockSetBack(t *testing.T) {
	a := &Agent{}
	now := time.Now()
	if !a.claimAlertSound("c", now) || a.claimAlertSound("c", now.Add(time.Second)) {
		t.Fatal("first claim")
	}
	if !a.claimAlertSound("c", now.Add(-time.Hour)) {
		t.Fatal("a clock set back kept the cooldown")
	}
}
