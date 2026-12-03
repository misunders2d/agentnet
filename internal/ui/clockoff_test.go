package ui

import (
	"context"
	"errors"
	"path/filepath"
	"testing"
	"time"

	"github.com/misunders2d/agentnet/internal/client"
	"github.com/misunders2d/agentnet/internal/hub"
	"github.com/misunders2d/agentnet/internal/identity"
	"github.com/misunders2d/agentnet/internal/protocol"
	"github.com/misunders2d/agentnet/internal/testgoogle"
	"github.com/misunders2d/agentnet/internal/testhub"

	"encoding/json"
)

// The browser engine, on a clock 90 s fast, says the clock is off for a
// device link and a Google sign-in on the real Hub, never a raw HTTP error;
// 30 s fast works, and a Google retry on a right clock makes a fresh expiry
// (MEL-885). linkWords says the same for desktop and Android.
func TestClockOffWords(t *testing.T) {
	if got := linkWords(&client.HubError{Status: 400, Reason: protocol.ReasonClockAhead}); got != ClockOffWords {
		t.Fatalf("linkWords: %q", got)
	}
	if got := linkWords(&client.HubError{Status: 400, Msg: "a device invite needs an offer id and an expiry within 10 minutes"}); got == ClockOffWords {
		t.Fatal("a malformed invite reads as a clock fault")
	}
	i := testgoogle.New(t)
	relay := testhub.StartConfig(t, hub.Config{DataDir: filepath.Join(t.TempDir(), "hub"), GoogleWebClientID: testgoogle.ClientID, GoogleHTTP: i.Client}, "127.0.0.1:0")
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	code := testhub.BootstrapCode(t, relay.Dir)
	inv, _ := protocol.DecodeInvite(code)
	admin, err := client.Join(ctx, filepath.Join(t.TempDir(), "admin"), code, "admin")
	if err != nil {
		t.Fatal(err)
	}
	defer admin.Close()
	if err = admin.ChangeGoogleAccess(ctx, protocol.GoogleAccessChange{Email: "person@example.com"}); err != nil {
		t.Fatal(err)
	}
	// A relay refusal stays a refusal in its own words on desktop and
	// Android (409); only a server failure takes the generic 500.
	bobCode, err := admin.Invite(ctx, "bob", time.Hour, false)
	if err != nil {
		t.Fatal(err)
	}
	bob, err := client.Join(ctx, filepath.Join(t.TempDir(), "bob"), bobCode, "bob")
	if err != nil {
		t.Fatal(err)
	}
	if _, err = bob.CreatePerson(ctx, "Bob"); err != nil {
		t.Fatal(err)
	}
	if err = admin.Revoke(ctx, bob.Address); err != nil {
		t.Fatal(err)
	}
	if _, err = NewLive(bob).NewDeviceLink(); !errors.Is(err, ErrRefused) {
		t.Fatalf("a revoked device's link: %v, want a refusal", err)
	}
	// A local failure (here its database is gone) is no refusal: it passes
	// unchanged to the logged 500, never as words.
	bob.Close()
	if _, err = NewLive(bob).NewDeviceLink(); err == nil || errors.Is(err, ErrRefused) {
		t.Fatalf("a device link whose database failed: %v, want an unexpected error", err)
	}
	googleJoin := func(w *engineNode, name string) map[string]any {
		var pub identity.Public
		if err := json.Unmarshal([]byte(w.ok(map[string]any{"op": "googleKeys", "name": name})["public"].(string)), &pub); err != nil {
			t.Fatal(err)
		}
		return w.call(map[string]any{"op": "googleJoin", "name": name, "token": i.IDToken(t, pub, "person@example.com", nil)})
	}
	w := startEngineNode(t, relay.Dir)
	w.ok(map[string]any{"op": "init", "base": inv.Hub})
	if v := googleJoin(w, "browser"); v["error"] != nil {
		t.Fatal(v["error"])
	}
	w.ok(map[string]any{"op": "start"})
	w.ok(map[string]any{"op": "skew", "s": 90})
	if v := w.call(map[string]any{"op": "api", "path": "/api/device/link", "body": map[string]any{}}); v["error"] != ClockOffWords {
		t.Fatalf("device link on a fast clock: %v", v)
	}
	w.ok(map[string]any{"op": "skew", "s": 30})
	w.api("/api/device/link", map[string]any{})

	// A clock fault while publishing the person, before the invite.
	fresh := startEngineNode(t, relay.Dir)
	fresh.ok(map[string]any{"op": "init", "base": inv.Hub})
	joinCode, err := admin.Invite(ctx, "dana", time.Hour, false)
	if err != nil {
		t.Fatal(err)
	}
	fresh.ok(map[string]any{"op": "join", "code": browserCode(t, joinCode), "name": "phone"})
	fresh.ok(map[string]any{"op": "staleTime", "on": true})
	fresh.api("/api/person", map[string]any{"label": "Dana"})
	if v := fresh.call(map[string]any{"op": "api", "path": "/api/device/link", "body": map[string]any{}}); v["error"] != ClockOffWords || v["status"] != float64(409) {
		t.Fatalf("device link while publishing on a stale clock: %v", v)
	}
	fresh.ok(map[string]any{"op": "staleTime", "on": false})
	// A relay failure while publishing keeps its cause (no 409 refusal), so
	// the Add a device sheet says it generically.
	fresh.ok(map[string]any{"op": "failPublish", "on": true})
	if v := fresh.call(map[string]any{"op": "api", "path": "/api/device/link", "body": map[string]any{}}); v["status"] != float64(500) {
		t.Fatalf("device link while publishing meets a relay failure: %v", v)
	}
	fresh.ok(map[string]any{"op": "failPublish", "on": false})
	fresh.ok(map[string]any{"op": "failPersonWrite"})
	if v := fresh.call(map[string]any{"op": "api", "path": "/api/device/link", "body": map[string]any{}}); v["error"] != "Invented storage failure" || v["status"] != nil {
		t.Fatalf("device link whose publication marker fails to save: %v", v)
	}
	fresh.api("/api/device/link", map[string]any{})

	other := startEngineNode(t, relay.Dir)
	other.ok(map[string]any{"op": "init", "base": inv.Hub})
	other.ok(map[string]any{"op": "skew", "s": 90})
	if v := googleJoin(other, "tablet"); v["error"] != ClockOffWords {
		t.Fatalf("Google sign-in on a fast clock: %v", v)
	}
	other.ok(map[string]any{"op": "skew", "s": 0})
	if v := googleJoin(other, "tablet"); v["error"] != nil {
		t.Fatalf("Google retry on a right clock: %v", v["error"])
	}
}
