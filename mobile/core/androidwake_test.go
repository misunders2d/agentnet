package core

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"reflect"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/misunders2d/agentnet/internal/client"
	"github.com/misunders2d/agentnet/internal/hub"
	"github.com/misunders2d/agentnet/internal/testhub"
)

type wakeFixture chan []byte

func (f wakeFixture) RoundTrip(r *http.Request) (*http.Response, error) {
	defer r.Body.Close()
	if r.Method != "POST" || r.URL.String() != "https://fcm.googleapis.com/v1/projects/wake-fixture/messages:send" {
		return nil, io.ErrUnexpectedEOF
	}
	b, err := io.ReadAll(r.Body)
	if err != nil {
		return nil, err
	}
	select {
	case f <- b:
	case <-r.Context().Done():
		return nil, r.Context().Err()
	}
	return &http.Response{StatusCode: 200, Body: http.NoBody}, nil
}

// No Android or provider in this test. Real Hub, signed registration,
// encrypted chat, stopped phone, simulated hint, existing native notifier.
func TestAndroidWakeEncryptedCatchUp(t *testing.T) {
	t.Setenv("AGENTNET_NOTIFY", "off")
	ctx := t.Context()
	dir := t.TempDir()
	push := make(wakeFixture, 4)
	const project = "wake-fixture"
	relay := testhub.StartConfig(t, hub.Config{DataDir: dir, FCMProject: project, FCMTransport: push}, "127.0.0.1:0")
	peer, err := client.Join(ctx, t.TempDir(), testhub.BootstrapCode(t, dir), "peer")
	if err != nil {
		t.Fatal(err)
	}
	defer peer.Close()
	if _, err = peer.CreatePerson(ctx, "Peer"); err != nil {
		t.Fatal(err)
	}
	invite, err := peer.Invite(ctx, "phone", time.Hour, false)
	if err != nil {
		t.Fatal(err)
	}
	home := t.TempDir()
	phone, err := client.Join(ctx, home, invite, "phone")
	if err != nil {
		t.Fatal(err)
	}
	addr := phone.Address
	if _, err = phone.CreatePerson(ctx, "Phone"); err != nil {
		t.Fatal(err)
	}
	phone.Close()
	run, cancel := context.WithCancel(ctx)
	done := make(chan struct{})
	go func() { defer close(done); _ = peer.Run(run, client.RunOptions{HumanOnly: true}) }()
	defer func() { cancel(); <-done }()
	app, err := OpenApp(home, 0)
	if err != nil {
		t.Fatal(err)
	}
	defer app.Close()
	notices := &mobileNotices{arrived: make(chan recordedNativeNotice, 4)}
	app.SetNotifier(notices)
	if app.AndroidWakeEnabled() || app.BeginAndroidWake() {
		t.Fatal("default should be off")
	}
	if err = app.Start(); err != nil {
		t.Fatal(err)
	}
	waitMobile(t, "connected", func() bool { return app.session.a.MemberView().Current && peer.MemberView().Current })
	provider := app.phone(client.DefaultWorkspace, app.session)
	if _, err = provider.NotifyEnable(); err != nil {
		t.Fatal(err)
	}
	const old = "fixture_token_before"
	const fresh = "fixture_token_after"
	if !app.SyncAndroidWake("different-project", old) || slices.Contains(relay.Requests(), addr+" PUT /v1/notify/android") {
		t.Fatal("token left for another project")
	}
	if !app.SyncAndroidWake(project, old) || !app.SyncAndroidWake(project, fresh) {
		t.Fatal("registration/rotation failed")
	}
	var conv string
	waitMobile(t, "chat capabilities", func() bool { conv, err = app.session.a.CreateDM(ctx, peer.Address); return err == nil })
	if _, err = app.session.a.SendConv(ctx, conv, client.ConvOutgoing{Body: "open chat"}); err != nil {
		t.Fatal(err)
	}
	waitMobile(t, "peer chat", func() bool { rows, e := peer.ConversationMessages(conv); return e == nil && len(rows) > 0 })
	app.Stop()
	const body = "local decrypted fixture"
	if _, err = peer.SendConv(ctx, conv, client.ConvOutgoing{Body: body}); err != nil {
		t.Fatal(err)
	}
	select {
	case raw := <-push:
		var got, want any
		if json.Unmarshal(raw, &got) != nil || json.Unmarshal([]byte(`{"message":{"token":"fixture_token_after","data":{"wake":"1"},"android":{"priority":"HIGH","collapse_key":"sync","ttl":"300s"}}}`), &want) != nil || !reflect.DeepEqual(got, want) {
			t.Fatal("unexpected wake payload")
		}
	case <-time.After(12 * time.Second):
		t.Fatal("no wake")
	}
	count := func() int {
		rows, e := app.session.a.ConversationMessages(conv)
		if e != nil {
			t.Fatal(e)
		}
		n := 0
		for _, r := range rows {
			if r.Body == body {
				n++
			}
		}
		return n
	}
	if count() != 0 || !app.BeginAndroidWake() || app.BeginAndroidWake() {
		t.Fatal("unexpected storage or duplicate wake")
	}
	app.Stop() // a concurrent background lifecycle callback must not steal this window
	select {
	case n := <-notices.arrived:
		if !strings.Contains(n.body, body) || count() != 1 {
			t.Fatal("notice did not follow local storage")
		}
	case <-time.After(12 * time.Second):
		t.Fatal("no local notice")
	}
	if !app.EndAndroidWake() || app.session.done != nil {
		t.Fatal("temporary job retained connection")
	}
	if !app.BeginAndroidWake() {
		t.Fatal("late wake refused")
	}
	if err = app.Start(); err != nil {
		t.Fatal(err)
	}
	waitMobile(t, "foreground resumed", func() bool { return app.session.a.MemberView().Current })
	if !app.EndAndroidWake() || app.session.done == nil || count() != 1 {
		t.Fatal("late wake interrupted foreground or duplicated work")
	}
	if _, err = provider.NotifyDisable(); err != nil {
		t.Fatal(err)
	}
	if app.BeginAndroidWake() || !app.SyncAndroidWake(project, fresh) || !slices.Contains(relay.Requests(), addr+" DELETE /v1/notify/android") {
		t.Fatal("opt-out not applied")
	}
	if len(notices.arrived) != 0 || len(push) != 0 {
		t.Fatal("repeated notice or hint")
	}
}
