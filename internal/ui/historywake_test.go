package ui

import (
	"bufio"
	"context"
	"fmt"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/misunders2d/agentnet/internal/client"
)

// The settings page's throttled history progress wake is history progress
// only: GET /events names it "h" (the page then reads the list, never the open
// chat), it never moves Unscoped, the open chat's kept projection still serves
// it, and the list's next read takes the progress and goes quiet. As a bare
// change it read the list and the open chat (1.46 MB) again every ~5 s on the
// owner's ThinkPad during a catch-up, and the open chat's projection with it.
func TestHistoryWakeSparesTheOpenChat(t *testing.T) {
	alice, bob, live, _, stopBob := liveWorldHubAtWithStop(t, filepath.Join(t.TempDir(), "bob"))
	ctx, cancel := context.WithTimeout(context.Background(), 90*time.Second)
	defer cancel()
	for _, a := range []*client.Agent{alice, bob} {
		if _, err := a.CreatePerson(ctx, "Person of "+a.Address); err != nil {
			t.Fatal(err)
		}
	}
	run, stop := context.WithCancel(ctx)
	done := make(chan struct{})
	go func() { alice.Run(run, client.RunOptions{}); close(done) }()
	stopAlice := func() { stop(); <-done }
	defer stopAlice()
	var conv string
	for deadline := time.Now().Add(20 * time.Second); conv == ""; time.Sleep(50 * time.Millisecond) {
		c, err := bob.CreateDM(ctx, alice.Address)
		if err == nil {
			conv = c
		} else if time.Now().After(deadline) {
			t.Fatalf("no DM: %v", err)
		}
	}
	if _, err := bob.SendConv(ctx, conv, client.ConvOutgoing{Body: "hello"}); err != nil {
		t.Fatal(err)
	}
	stopAlice()
	stopBob() // nothing else writes from here on

	var projected atomic.Int64
	dmProjected = func(c string) {
		if c == conv {
			projected.Add(1)
		}
	}
	defer func() { dmProjected = nil }()
	if _, err := live.DMPage(conv, DMPage{}); err != nil {
		t.Fatal(err)
	}
	if _, err := live.Overview(); err != nil {
		t.Fatal(err)
	}

	var s *Server
	ts := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { s.Handler().ServeHTTP(w, r) }))
	t.Cleanup(ts.Close)
	s = New(live, strings.TrimPrefix(ts.URL, "http://"), testToken)
	r := do(t, ts, "GET", "/events", "", authed(ts, nil))
	defer r.Body.Close()
	events := make(chan string, 16)
	go func() {
		scan := bufio.NewScanner(r.Body)
		var lines []string
		for scan.Scan() {
			if scan.Text() == "" {
				events <- strings.Join(lines, "|")
				lines = nil
				continue
			}
			lines = append(lines, scan.Text())
		}
		close(events)
	}()
	next := func(within time.Duration) (string, bool) {
		select {
		case e, ok := <-events:
			return e, ok
		case <-time.After(within):
			return "", false
		}
	}
	if e, ok := next(5 * time.Second); !ok || !strings.HasPrefix(e, "event: change|") {
		t.Fatalf("first event %q", e)
	}

	// Progress was written and the last read was costly: the read waits and
	// a wake is due once 20 times its cost has passed (historyProgress).
	before, _ := bob.ViewChanges()
	live.overviewMu.Lock()
	live.historyKept, live.historyDirty, live.historyAt, live.historyCost = true, true, time.Now(), 5*time.Millisecond
	_, err := live.historyProgress()
	live.overviewMu.Unlock()
	if err != nil {
		t.Fatal(err)
	}
	e, ok := next(5 * time.Second)
	after, _ := bob.ViewChanges()
	if want := fmt.Sprintf(`event: scope|data: {"seq":%d,"keys":["h"]}`, after.Seq); !ok || e != want {
		t.Fatalf("the wake's event %q, want %q", e, want)
	}
	if e, ok = next(5 * time.Second); !ok || e != fmt.Sprintf("event: change|data: %d", after.Seq) {
		t.Fatalf("the wake's change %q", e)
	}
	if after.Unscoped != before.Unscoped || after.History <= before.Seq || after.Content != after.History {
		t.Fatalf("the wake moved %+v -> %+v, want only History and Content", before, after)
	}

	projected.Store(0)
	if _, err = live.DMPage(conv, DMPage{}); err != nil {
		t.Fatal(err)
	}
	if n := projected.Load(); n != 0 {
		t.Fatalf("the open chat was projected again (%d) on a history wake", n)
	}
	if _, err = live.Overview(); err != nil {
		t.Fatal(err)
	}
	live.overviewMu.Lock()
	dirty := live.historyDirty
	live.overviewMu.Unlock()
	if dirty {
		t.Fatal("the list read after the wake did not take the progress")
	}
	if e, ok = next(500 * time.Millisecond); ok {
		t.Fatalf("after the progress was read: %q, want quiet", e)
	}
}
