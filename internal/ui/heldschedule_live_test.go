package ui

import (
	"bytes"
	"context"
	"encoding/base64"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
	"time"

	"github.com/misunders2d/agentnet/internal/client"
	"github.com/misunders2d/agentnet/internal/protocol"
	"github.com/misunders2d/agentnet/internal/testhub"
)

// schedulingPair is Alice's laptop (this program) and phone (the engine the
// browser and the Android app run) over a real relay, with a DM with Bob.
type schedulingPair struct {
	laptop, bob *client.Agent
	laptopOff   func()
	phone       *engineNode
	base, conv  string
}

func newSchedulingPair(t *testing.T, ctx context.Context) schedulingPair {
	t.Helper()
	t.Setenv("AGENTNET_NOTIFY", "off")
	dir := filepath.Join(t.TempDir(), "hub")
	relay := testhub.Start(t, dir, "127.0.0.1:0", "")
	base := "https://" + relay.Addr
	laptop, err := client.Join(ctx, filepath.Join(t.TempDir(), "laptop"), testhub.BootstrapCode(t, dir), "laptop")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { laptop.Close() })
	laptopOff := runDaemon(t, laptop)
	if _, err := laptop.CreatePerson(ctx, "Alice"); err != nil {
		t.Fatal(err)
	}
	code, err := laptop.Invite(ctx, "bob", time.Hour, false)
	if err != nil {
		t.Fatal(err)
	}
	bob := personAgent(t, ctx, code, "desk", "Bob")
	var conv string
	waitFor(t, "a DM with Bob", func() bool { conv, err = laptop.CreateDM(ctx, bob.Address); return err == nil })
	if _, err := laptop.SendConv(ctx, conv, client.ConvOutgoing{Body: "hello"}); err != nil {
		t.Fatal(err)
	}
	waitFor(t, "Bob has it", goHas(bob, conv, "hello", nil))

	var offer client.DeviceLinkOffer
	waitFor(t, "a device link", func() bool { offer, err = laptop.NewDeviceLink(ctx); return err == nil })
	o, err := protocol.DecodeLinkOffer(offer.Code)
	if err != nil {
		t.Fatal(err)
	}
	o.Invite = browserCode(t, o.Invite)
	w := startEngineNode(t, dir)
	w.ok(map[string]any{"op": "init", "base": base})
	phone := w.ok(map[string]any{"op": "joinLink", "code": base + "/#" + o.Encode(), "name": "phone"})["address"].(string)
	w.ok(map[string]any{"op": "start"})
	waitFor(t, "the phone's request", func() bool {
		rs, _ := laptop.PendingLinks()
		for _, r := range rs {
			if r.State == "pending" && r.Address == phone {
				return laptop.DecideLink(ctx, r.ID, true) == nil
			}
		}
		return false
	})
	w.until("the phone has the chat", func() bool { return dmMessage(w, conv, "hello") != nil })
	return schedulingPair{laptop, bob, laptopOff, w, base, conv}
}

// Scheduled messages across one person's laptop and phone: each reads what the
// other scheduled, changes it, cancels it, and the relay sends it at its time
// with both of them off.
func TestBrowserHeldScheduleLive(t *testing.T) {
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Minute)
	defer cancel()
	pair := newSchedulingPair(t, ctx)
	laptop, bob, laptopOff, w, base, conv := pair.laptop, pair.bob, pair.laptopOff, pair.phone, pair.base, pair.conv

	onPhone := func(id string) map[string]any {
		v := w.call(map[string]any{"op": "api", "path": "/api/schedules?id=" + id})
		if v["error"] != nil {
			return nil
		}
		return v["v"].(map[string]any)
	}
	act := func(do string, body map[string]any) map[string]any {
		return w.ok(map[string]any{"op": "schedule", "do": do, "body": body})["v"].(map[string]any)
	}
	draft := func(body string, in time.Duration) map[string]any {
		return map[string]any{"conv": conv, "body": body, "due": time.Now().Add(in).UTC().Format("2006-01-02T15:04:05.000Z"), "timezone": "Asia/Tokyo"}
	}
	laptopHas := func(id, body string) func() bool {
		return func() bool {
			s, ok, _ := laptop.ScheduledSend(id)
			return ok && s.Body == body && s.State == client.ScheduledPending && s.Sync == client.ScheduleOnRelay
		}
	}
	phoneHas := func(id, body string) func() bool {
		return func() bool {
			s := onPhone(id)
			return s != nil && s["body"] == body && s["state"] == "pending" && s["sync"] == "server"
		}
	}
	count := func(body string) (n int) {
		ms, _ := bob.ConversationMessages(conv)
		for _, m := range ms {
			if m.Body == body {
				n++
			}
		}
		return n
	}

	// Scheduled on the phone with a file: the laptop lists it with the phone's
	// words, file and time zone; changed on the laptop, the phone shows that.
	photo := bytes.Repeat([]byte("photo "), 700)
	in := draft("from the phone", 24*time.Second)
	in["files"] = []any{map[string]any{"name": "photo.txt", "b64": base64.StdEncoding.EncodeToString(photo)}}
	first := act("create", in)["id"].(string)
	waitFor(t, "the laptop lists the phone's schedule", laptopHas(first, "from the phone"))
	s, _, err := laptop.ScheduledSend(first)
	if err != nil || s.Timezone != "Asia/Tokyo" || len(s.Files) != 1 || s.Files[0].Name != "photo.txt" {
		t.Fatalf("on the laptop: %+v, %v", s, err)
	}
	if _, err := laptop.EditScheduledSend(first, s.Rev, client.ScheduledSendInput{Conv: conv, Body: "changed on the laptop", Due: s.Due, Timezone: s.Timezone}); err != nil {
		t.Fatal(err)
	}
	w.until("the phone shows the change", phoneHas(first, "changed on the laptop"))

	// Scheduled on the laptop with a file, changed on the phone.
	notes := bytes.Repeat([]byte("notes "), 600)
	due := time.Now().Add(24 * time.Second)
	made, err := laptop.ScheduleSend(client.ScheduledSendInput{Conv: conv, Body: "from the laptop", Due: due, Timezone: "Europe/Kyiv", Files: []client.OutgoingFile{{Path: goFile(t, "notes.txt", notes)}}})
	if err != nil {
		t.Fatal(err)
	}
	w.until("the phone lists the laptop's schedule", phoneHas(made.ID, "from the laptop"))
	row := onPhone(made.ID)
	if row["timezone"] != "Europe/Kyiv" || len(row["files"].([]any)) != 1 {
		t.Fatalf("on the phone: %v", row)
	}
	act("edit", map[string]any{"id": made.ID, "rev": row["rev"], "conv": conv, "body": "changed on the phone", "due": row["due"], "timezone": row["timezone"]})
	waitFor(t, "the laptop shows the change", laptopHas(made.ID, "changed on the phone"))

	// Each cancels what the other made.
	gone := act("create", draft("never from the phone", 10*time.Second))["id"].(string)
	waitFor(t, "the laptop lists it", laptopHas(gone, "never from the phone"))
	s, _, _ = laptop.ScheduledSend(gone)
	if _, err := laptop.CancelScheduledSend(gone, s.Rev); err != nil {
		t.Fatal(err)
	}
	w.until("the phone shows it cancelled", func() bool { s := onPhone(gone); return s != nil && s["state"] == "cancelled" })
	made2, err := laptop.ScheduleSend(client.ScheduledSendInput{Conv: conv, Body: "never from the laptop", Due: time.Now().Add(10 * time.Second), Timezone: "UTC"})
	if err != nil {
		t.Fatal(err)
	}
	w.until("the phone lists it", phoneHas(made2.ID, "never from the laptop"))
	act("cancel", map[string]any{"id": made2.ID, "rev": onPhone(made2.ID)["rev"]})
	waitFor(t, "the laptop shows it cancelled", func() bool {
		s, ok, _ := laptop.ScheduledSend(made2.ID)
		return ok && s.State == client.ScheduledCancelled
	})

	// Both devices off before either is due.
	waitFor(t, "the laptop's change on the relay", laptopHas(first, "changed on the laptop"))
	w.until("the phone's change on the relay", phoneHas(made.ID, "changed on the phone"))
	laptopOff()
	w.ok(map[string]any{"op": "stopStream"})
	if n := count("changed on the laptop") + count("changed on the phone"); n != 0 {
		t.Fatalf("%d sent before their time", n)
	}
	waitFor(t, "Bob gets both", func() bool { return count("changed on the laptop") == 1 && count("changed on the phone") == 1 })
	for body, want := range map[string][]byte{"changed on the laptop": photo, "changed on the phone": notes} {
		m := goMessage(bob, conv, body)
		if len(m.Attachments) != 1 || m.Attachments[0].Size != int64(len(want)) {
			t.Fatalf("%s: files %+v", body, m.Attachments)
		}
	}

	// Back on: sent on both, one bubble each, and nothing goes out again.
	runDaemon(t, laptop)
	w.ok(map[string]any{"op": "reload", "base": base})
	for _, id := range []string{first, made.ID} {
		waitFor(t, "the laptop shows it sent", func() bool { s, ok, _ := laptop.ScheduledSend(id); return ok && s.State == client.ScheduledSent })
		w.until("the phone shows it sent", func() bool { s := onPhone(id); return s != nil && s["state"] == "sent" })
	}
	for _, body := range []string{"changed on the laptop", "changed on the phone"} {
		waitFor(t, "the laptop's bubble", goHas(laptop, conv, body, nil))
		w.until("the phone's bubble", func() bool { return dmMessage(w, conv, body) != nil })
	}
	for _, body := range []string{"never from the phone", "never from the laptop", "from the phone", "from the laptop"} {
		if count(body) != 0 {
			t.Fatalf("Bob got %q", body)
		}
	}
	if count("changed on the laptop") != 1 || count("changed on the phone") != 1 {
		t.Fatal("a message was sent twice")
	}
}

// A question or task for Bob's agent, opening a topic, scheduled on Alice's
// phone (and one on her laptop), in their DM and in a group: the agent gets it
// at its time with both of her devices off, runs once, and its answer is on
// both when they are back.
func TestBrowserHeldAskLive(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("shell stand-in")
	}
	t.Setenv("HOME", t.TempDir()) // nothing of the real harness's sessions is read
	bin := t.TempDir()
	log := filepath.Join(bin, "runs")
	testhub.WriteNativeScript(filepath.Join(bin, "claude"), "#!/bin/sh\ncat > /dev/null\necho run >> '"+log+"'\nprintf 'four o clock\\n\\nemotion: calm\\n'\n", "claude")
	t.Setenv("PATH", bin+string(os.PathListSeparator)+os.Getenv("PATH"))
	runs := func() int { b, _ := os.ReadFile(log); return strings.Count(string(b), "run") }
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Minute)
	defer cancel()
	pair := newSchedulingPair(t, ctx)
	laptop, bob, w := pair.laptop, pair.bob, pair.phone
	if err := bob.SetResponder(&client.Responder{Harness: "claude", Dir: t.TempDir(), Timeout: time.Minute}); err != nil {
		t.Fatal(err)
	}
	me, _, err := laptop.Person()
	if err != nil {
		t.Fatal(err)
	}
	for _, grant := range []func() error{func() error { return bob.Approve(me.Person) }, func() error { _, err := bob.GrantTasks(me.Person); return err }} {
		waitFor(t, "Bob's permission for Alice", func() bool { err = grant(); return err == nil })
	}

	packet, err := laptop.CreateGroup(ctx, "Harbor crew")
	if err != nil {
		t.Fatal(err)
	}
	group := packet.State.Conv
	them, _, err := bob.Person()
	if err != nil {
		t.Fatal(err)
	}
	asked, err := laptop.InviteGroup(ctx, group, them.Person, nil)
	if err != nil {
		t.Fatal(err)
	}
	waitFor(t, "Bob accepts the group", func() bool { return bob.DecideGroupInvitation(ctx, asked.ID, true) == nil })
	waitFor(t, "Bob in the group", func() bool { return laptop.PublishGroupInvitation(ctx, asked.ID) == nil })
	if _, err := laptop.SendConv(ctx, group, client.ConvOutgoing{Body: "welcome"}); err != nil {
		t.Fatal(err)
	}
	waitFor(t, "Bob has the group", goHas(bob, group, "welcome", nil))
	w.until("the phone has the group", func() bool { return dmMessage(w, group, "welcome") != nil })

	type ask struct{ conv, id, body, topic, answer string }
	var asks []ask
	now := ask{conv: group, id: protocol.NewID(), body: "asked at once", answer: "answer"} // the ordinary way, as the page sends it
	// once is that a has the request in its topic once, and one answer to it.
	once := func(ms []client.ConvMessage, a ask) bool {
		requests, answers := 0, 0
		for _, m := range ms {
			if m.LID == a.id && m.Body == a.body && m.Topic == a.topic {
				requests++
			}
			if m.Kind == a.answer && m.ReplyTo == a.id && strings.Contains(m.Body, "four o clock") && m.Topic == a.topic {
				answers++
			}
		}
		return requests == 1 && answers == 1
	}
	conversations := []string{pair.conv, group}
	participants := make(map[string]string, len(conversations))
	for _, conv := range conversations {
		p, err := laptop.InviteAgent(ctx, conv, bob.Address, nil, nil, "")
		if err != nil {
			t.Fatal(err)
		}
		waitFor(t, "Bob accepts the invitation", func() bool {
			info, err := bob.Participation(p.PID)
			if err == nil && info.State == client.PartInvited {
				bob.AcceptParticipation(ctx, p.PID)
			}
			return err == nil && info.Claimable()
		})
		waitFor(t, "the agent on the laptop", func() bool { info, err := laptop.Participation(p.PID); return err == nil && info.Claimable() })
		w.until("the agent on the phone", func() bool {
			v := w.call(map[string]any{"op": "api", "path": "/api/dm?id=" + conv})
			d, _ := v["v"].(map[string]any)
			agents, _ := d["agents"].([]any)
			for _, a := range agents {
				if a := a.(map[string]any); a["pid"] == p.PID && a["can_ask"] == true {
					return true
				}
			}
			return false
		})
		if conv == group {
			w.api("/api/dm/agent/ask", map[string]any{"id": now.id, "pid": p.PID, "body": now.body})
			waitFor(t, "the answer at once", func() bool { ms, _ := laptop.ConversationMessages(group); return once(ms, now) })
		}
		participants[conv] = p.PID
	}
	due := time.Now().Add(15 * time.Second)
	for _, conv := range conversations {
		pid := participants[conv]
		for _, kind := range []string{"question", "task"} {
			a := ask{conv: conv, body: "phone " + kind, topic: protocol.NewID(), answer: "answer"}
			a.id = w.ok(map[string]any{"op": "schedule", "do": "create", "body": map[string]any{"conv": conv, "body": a.body, "ask_pid": pid, "kind": kind,
				"topic": a.topic, "due": due.UTC().Format("2006-01-02T15:04:05.000Z"), "timezone": "Asia/Tokyo"}})["v"].(map[string]any)["id"].(string)
			if kind == "task" {
				a.answer = "result"
			}
			asks = append(asks, a)
		}
		in := client.ScheduledSendInput{Conv: conv, Body: "laptop question", Due: due, Timezone: "Europe/Kyiv"}
		s, err := laptop.ScheduleAsk(in, pid, "question", "")
		if err != nil {
			t.Fatal(err)
		}
		asks = append(asks, ask{conv: conv, id: s.ID, body: in.Body, answer: "answer"})
	}
	schedule := func(id string) map[string]any {
		v, _ := w.call(map[string]any{"op": "api", "path": "/api/schedules?id=" + id})["v"].(map[string]any)
		return v
	}
	for _, a := range asks {
		waitFor(t, "the laptop lists "+a.body, func() bool {
			s, ok, _ := laptop.ScheduledSend(a.id)
			return ok && s.Body == a.body && s.AskPID != "" && s.Topic == a.topic && s.Sync == client.ScheduleOnRelay
		})
		w.until("the phone lists "+a.body, func() bool {
			s := schedule(a.id)
			return s != nil && s["body"] == a.body && s["ask_pid"] != nil && s["sync"] == "server"
		})
	}
	pair.laptopOff()
	w.ok(map[string]any{"op": "stopStream"})
	if time.Now().After(due) || runs() != 1 {
		t.Fatalf("not both off before the time; the agent ran %d times", runs())
	}

	has := func(agent *client.Agent, a ask) func() bool {
		return func() bool { ms, _ := agent.ConversationMessages(a.conv); return once(ms, a) }
	}
	for _, a := range asks {
		scope := "DM"
		if a.conv == group {
			scope = "group"
		}
		label := scope + " / " + a.body
		var requests, replies int
		complete := false
		t.Cleanup(func() {
			if !complete {
				t.Logf("%s: canonical request rows=%d, linked reply rows=%d, elapsed since due=%s", label, requests, replies, time.Since(due))
			}
		})
		waitFor(t, "Bob's agent answers "+label, func() bool {
			ms, _ := bob.ConversationMessages(a.conv)
			requests, replies = 0, 0
			for _, m := range ms {
				if m.LID == a.id {
					requests++
					if m.Sent < due.Unix() {
						t.Fatalf("%s: request stamped before the scheduled second", label)
					}
				}
				if m.ReplyTo == a.id && m.Kind == a.answer {
					replies++
					if m.Sent < due.Unix() {
						t.Fatalf("%s: worker reply stamped before the scheduled second", label)
					}
				}
			}
			complete = once(ms, a)
			return complete
		})
	}
	runDaemon(t, laptop)
	w.ok(map[string]any{"op": "reload", "base": pair.base})
	for _, a := range asks {
		waitFor(t, "the laptop has the answer to "+a.body, has(laptop, a))
		waitFor(t, "the laptop shows it sent", func() bool { s, ok, _ := laptop.ScheduledSend(a.id); return ok && s.State == client.ScheduledSent })
		w.until("the phone has the answer to "+a.body, func() bool {
			v := w.call(map[string]any{"op": "api", "path": "/api/dm?id=" + a.conv})
			d, _ := v["v"].(map[string]any)
			ms, _ := d["messages"].([]any)
			requests, answers := 0, 0
			var shown any // the page links an answer to the row it shows
			for _, m := range ms {
				if m := m.(map[string]any); m["lid"] == a.id && m["body"] == a.body {
					shown = m["id"]
					requests++
				}
			}
			for _, m := range ms {
				m := m.(map[string]any)
				if body, _ := m["body"].(string); shown != nil && m["reply_to"] == shown && strings.Contains(body, "four o clock") {
					answers++
				}
			}
			return requests == 1 && answers == 1
		})
		w.until("the phone shows it sent", func() bool { s := schedule(a.id); return s != nil && s["state"] == "sent" })
	}
	if runs() != len(asks)+1 {
		t.Fatalf("the agent ran %d times for %d requests", runs(), len(asks)+1)
	}
}
