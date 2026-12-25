package ui

import (
	"bytes"
	"context"
	"encoding/base64"
	"path/filepath"
	"testing"
	"time"

	"github.com/misunders2d/agentnet/internal/client"
	"github.com/misunders2d/agentnet/internal/protocol"
	"github.com/misunders2d/agentnet/internal/testhub"
)

// Scheduled messages across one person's laptop (this program) and phone (the
// engine the browser and the Android app run), over a real relay: each reads
// what the other scheduled, changes it, cancels it, and the relay sends it at
// its time with both of them off.
func TestBrowserHeldScheduleLive(t *testing.T) {
	t.Setenv("AGENTNET_NOTIFY", "off")
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Minute)
	defer cancel()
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
