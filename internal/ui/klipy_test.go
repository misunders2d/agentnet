package ui

import (
	"context"
	"path/filepath"
	"testing"
	"time"

	"github.com/misunders2d/agentnet/internal/client"
	"github.com/misunders2d/agentnet/internal/hub"
	"github.com/misunders2d/agentnet/internal/testhub"
)

// One relay opts in, a second leaves the default. An ordinary (non-admin)
// device gets its own relay's capability only while its signed stream lives.
func TestKlipyRelayMember(t *testing.T) {
	t.Setenv("AGENTNET_NOTIFY", "off")
	for _, tc := range []struct{ name, key string }{{"enabled", "fixture_klipy_42"}, {"default", ""}} {
		t.Run(tc.name, func(t *testing.T) {
			root := t.TempDir()
			h := testhub.StartConfig(t, hub.Config{DataDir: filepath.Join(root, "relay"), KlipyClientKey: tc.key}, "127.0.0.1:0")
			ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
			defer cancel()
			admin, err := client.Join(ctx, filepath.Join(root, "admin"), testhub.BootstrapCode(t, h.Dir), "laptop")
			if err != nil {
				t.Fatal(err)
			}
			defer admin.Close()
			invite, err := admin.Invite(ctx, "member", time.Hour, false)
			if err != nil {
				t.Fatal(err)
			}
			device, err := client.Join(ctx, filepath.Join(root, "device"), invite, "desk")
			if err != nil {
				t.Fatal(err)
			}
			defer device.Close()
			view := NewLive(device)
			check := func(want string) {
				t.Helper()
				for _, get := range []func() (Overview, error){view.Overview, view.TopicOverview} {
					o, err := get()
					if err != nil {
						t.Fatal(err)
					}
					if o.KlipyClientKey != want {
						t.Fatalf("wrong KLIPY availability, wanted configured=%t", want != "")
					}
				}
			}
			check("")
			done := make(chan struct{})
			go func() { defer close(done); device.Run(ctx, client.RunOptions{}) }()
			defer func() { cancel(); <-done }()
			for {
				_, changed := device.Changed()
				if device.MemberView().Current {
					break
				}
				select {
				case <-ctx.Done():
					t.Fatal("member stream never arrived")
				case <-changed:
				}
			}
			check(tc.key)
			cancel()
			<-done
			check("")
		})
	}
}
