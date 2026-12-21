package ui

import (
	"database/sql"
	"path/filepath"
	"testing"
	"time"

	"github.com/misunders2d/agentnet/internal/client"
)

// MEL-952: Recent follows the signed send on the browser engine, also after a
// cold reload, as the installed phone app reads it.
func TestBrowserRecentFollowsSignedSend(t *testing.T) {
	runNodeCheck(t, "testdata/recent_order_check.mjs")
}

// The daemon's list agrees: a direct message sent before a group turn and
// received after it stays below that group.
func TestLiveRecentFollowsSignedSend(t *testing.T) {
	home := filepath.Join(t.TempDir(), "bob")
	alice, bob, live, _ := liveWorldHubAt(t, home)
	for _, a := range []*client.Agent{alice, bob} {
		if _, err := a.CreatePerson(t.Context(), a.Address); err != nil {
			t.Fatal(err)
		}
	}
	dm, err := alice.CreateDM(t.Context(), bob.Address)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := alice.SendConv(t.Context(), dm, client.ConvOutgoing{Body: "older direct message"}); err != nil {
		t.Fatal(err)
	}
	waitFor(t, "direct message", goHas(bob, dm, "older direct message", nil))
	time.Sleep(1100 * time.Millisecond) // signed times are whole seconds
	group, err := bob.CreateGroup(t.Context(), "Newer group")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := bob.SendConv(t.Context(), group.State.Conv, client.ConvOutgoing{Body: "newer group message"}); err != nil {
		t.Fatal(err)
	}
	db, err := sql.Open("sqlite", "file:"+filepath.Join(home, "agent.db")+"?_pragma=busy_timeout(5000)")
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	late := time.Now().Add(10 * time.Minute)
	if _, err := db.Exec(`UPDATE inbox SET received_at=?, received_ms=? WHERE conv=?`, late.Unix(), late.UnixMilli(), dm); err != nil {
		t.Fatal(err)
	}
	for name, l := range map[string]*Live{"open app": live, "cold start": NewLive(bob)} {
		o, err := l.Overview()
		if err != nil {
			t.Fatal(err)
		}
		if len(o.DMs) != 2 || o.DMs[0].ID != group.State.Conv || o.DMs[1].Unread != 1 {
			t.Fatalf("%s: a late older direct message outranks the group: %+v", name, o.DMs)
		}
	}
}
