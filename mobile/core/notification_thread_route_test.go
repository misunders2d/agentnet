package core

import (
	"context"
	"encoding/json"
	"net/http"
	"strings"
	"testing"
	"time"

	"github.com/misunders2d/agentnet/internal/client"
	"github.com/misunders2d/agentnet/internal/envelope"
	"github.com/misunders2d/agentnet/internal/testhub"
)

// MEL-911: a direct device-thread notice routes without conv, and the page's
// first read is /api/thread for its exact id. Over a real relay that read must
// return the notified message, and must refuse a conversation message so the
// page falls back to its chat lookup instead of opening another destination.
func TestPhoneNotificationRouteResolvesExactThread(t *testing.T) {
	t.Setenv("AGENTNET_NOTIFY", "off")
	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()
	dir := t.TempDir()
	testhub.Start(t, dir, "127.0.0.1:0", "")
	sender, err := client.Join(ctx, t.TempDir(), testhub.BootstrapCode(t, dir), "desktop")
	if err != nil {
		t.Fatal(err)
	}
	defer sender.Close()
	_, _ = sender.CreatePerson(ctx, "Fixture sender")
	invite, _ := sender.Invite(ctx, "phone", time.Hour, false)
	home := t.TempDir()
	phone, err := client.Join(ctx, home, invite, "phone")
	if err != nil {
		t.Fatal(err)
	}
	_, _ = phone.CreatePerson(ctx, "Fixture phone")
	phone.Close()
	runCtx, stopSender := context.WithCancel(ctx)
	done := make(chan struct{})
	go func() { defer close(done); _ = sender.Run(runCtx, client.RunOptions{HumanOnly: true}) }()
	defer func() { stopSender(); <-done }()
	app, err := OpenApp(home, 0)
	if err != nil {
		t.Fatal(err)
	}
	defer app.Close()
	notices := &mobileNotices{arrived: make(chan recordedNativeNotice, 64)}
	app.SetNotifier(notices)
	_ = app.session.a.SetAlertPrefs(client.AlertPrefs{Enabled: true})
	if err = app.Start(); err != nil {
		t.Fatal(err)
	}
	waitMobile(t, "streams", func() bool { return app.session.a.MemberView().Current && sender.MemberView().Current })
	take := func() recordedNativeNotice {
		select {
		case n := <-notices.arrived:
			return n
		case <-time.After(30 * time.Second):
			t.Fatal("no notice")
		}
		return recordedNativeNotice{}
	}
	var conv string
	waitMobile(t, "dm", func() bool { var e error; conv, e = app.session.a.CreateDM(ctx, sender.Address); return e == nil })
	provider := app.phone(client.DefaultWorkspace, app.session)
	httpClient := appClient(t, app)
	preview := func(id, conv, direction string, status int) map[string]string {
		t.Helper()
		response, err := httpClient.Get(app.Origin() + "/api/notify/message?id=" + id + "&conv=" + conv + "&dir=" + direction)
		if err != nil {
			t.Fatal(err)
		}
		defer response.Body.Close()
		if response.StatusCode != status {
			t.Fatalf("preview status %d, want %d", response.StatusCode, status)
		}
		var result map[string]string
		if status == http.StatusOK {
			if err := json.NewDecoder(response.Body).Decode(&result); err != nil {
				t.Fatal(err)
			}
			if response.Header.Get("Cache-Control") != "no-store" || len(result) != 2 || result["title"] == "" {
				t.Fatal("preview must be a private display-only result")
			}
		}
		return result
	}
	var ids []string
	for _, body := range []string{"first direct", "second direct"} {
		s, err := sender.SendMessage(ctx, client.Outgoing{To: app.session.a.Address, Kind: envelope.KindMessage, Body: body})
		if err != nil {
			t.Fatal(err)
		}
		if n := take(); n.fragment != "msg="+s.ID+"&dir=in" {
			t.Fatalf("direct notice route: %s", n.fragment)
		}
		ids = append(ids, s.ID)
		if got := preview(s.ID, "", "in", http.StatusOK)["body"]; got != body {
			t.Fatalf("exact device message preview: %q", got)
		}
		preview(s.ID, "", "out", http.StatusNotFound)
	}
	for _, id := range ids {
		v, err := provider.Thread(id)
		found := false
		for _, m := range v.Messages {
			if m.ID == id && m.Dir == "in" {
				found = true
			}
		}
		if err != nil || !found || v.ID != id {
			t.Fatalf("direct message %s not resolved by exact thread read: %v %+v", id, err, v)
		}
	}
	sent, err := app.session.a.SendConv(ctx, conv, client.ConvOutgoing{Body: "ctx"})
	if err != nil {
		t.Fatal(err)
	}
	if got := preview(sent.ID, conv, "out", http.StatusOK)["body"]; got != "ctx" {
		t.Fatalf("exact sent message preview: %q", got)
	}
	waitMobile(t, "sender conv", func() bool { r, e := sender.ConversationMessages(conv); return e == nil && len(r) > 0 })
	if _, err = sender.SendConv(ctx, conv, client.ConvOutgoing{Body: "conv msg ||hidden detail||"}); err != nil {
		t.Fatal(err)
	}
	n := take()
	if !strings.Contains(n.fragment, "&conv="+conv+"&") {
		t.Fatalf("conversation notice route: %s", n.fragment)
	}
	id := strings.TrimPrefix(strings.Split(n.fragment, "&")[0], "msg=")
	if got := preview(id, conv, "in", http.StatusOK)["body"]; !strings.HasPrefix(got, "conv msg") || strings.Contains(got, "hidden detail") {
		t.Fatalf("exact conversation preview with masked spoiler: %q", got)
	}
	preview(id, "", "in", http.StatusNotFound)
	preview(id, strings.Repeat("9", 64), "in", http.StatusNotFound)
	preview(id, conv, "out", http.StatusNotFound)
	if v, err := provider.Thread(id); err == nil {
		t.Fatalf("conversation message resolved as a device thread: %+v", v)
	}
	if _, err := app.session.a.DeleteConversation(ctx, conv); err != nil {
		t.Fatal(err)
	}
	preview(id, conv, "in", http.StatusNotFound)
	preview(sent.ID, conv, "out", http.StatusNotFound)
}
