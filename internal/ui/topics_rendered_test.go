package ui

import (
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"strings"
	"testing"
	"time"

	"github.com/misunders2d/agentnet/internal/client"
	"github.com/misunders2d/agentnet/internal/envelope"
)

// The topic bar, the open topic's menu, All topics and the end of a done
// topic as the default messenger renders them over a real installation
// with 48 topics with one standalone device (no agent), at 1800x960 and
// 390x844, light and dark. MEL-529 names this peer as a device/person;
// the conversation still has its topics and a named loading header:
// the bar never scrolls and holds at most six chips (two topics on a
// phone), topics that need the person and are not in the bar mark the All
// topics chip, All topics lists, filters and searches (focus starts in its
// search), the menu works from the keyboard, a result the person here wrote
// by hand reads as theirs, and every control has a name. Opt-in: needs an
// installed Playwright (AGENTNET_PLAYWRIGHT) and Chromium
// (AGENTNET_CHROMIUM or /usr/bin/chromium).
func TestTopicsRendered(t *testing.T) {
	if os.Getenv("AGENTNET_PLAYWRIGHT") == "" {
		t.Skip("opt-in: set AGENTNET_PLAYWRIGHT to an installed playwright-core")
	}
	node, err := exec.LookPath("node")
	if err != nil {
		t.Fatal(err)
	}
	alice, bob, live := liveWorld(t)
	ctx := t.Context()
	send := func(kind, body string) string {
		r, err := alice.SendMessage(ctx, client.Outgoing{To: bob.Address, Kind: kind, Body: body})
		if err != nil {
			t.Fatal(err)
		}
		return r.ID
	}
	for i := range 40 {
		send(envelope.KindMessage, fmt.Sprintf("Shipment note %d: pallets for dock %d are labelled", i, i%4+1))
	}
	// Questions and tasks to an agent are their own chat since 771e738e, with no row
	// here (no current agent), so this chat's topics are all plain messages.
	ids := []string{send(envelope.KindMessage, "May I move the Savannah order to Friday?")}
	for _, q := range []string{"Can the Denver pallets wait a day?", "Should I reprint the dock 2 labels?", "Is the Tuesday truck confirmed?"} {
		ids = append(ids, send(envelope.KindMessage, q))
	}
	for aisle := 1; aisle <= 4; aisle++ { // one finished task per rendering: each run reopens its own
		ids = append(ids, send(envelope.KindMessage, fmt.Sprintf("Count the bath sets in aisle %d", aisle)))
	}
	for _, id := range ids {
		deadline := time.Now().Add(15 * time.Second)
		for {
			if _, err := bob.TopicOf(id); err == nil || time.Now().After(deadline) {
				break
			}
			time.Sleep(20 * time.Millisecond)
		}
	}
	for i, task := range ids[4:] {
		if _, err := bob.Reply(ctx, task, fmt.Sprintf("%d bath sets\nall dry", 410+i+1)); err != nil {
			t.Fatal(err)
		}
		deadline := time.Now().Add(5 * time.Second)
		for {
			topic, err := bob.TopicOf(task)
			if err == nil && topic.Count == 2 {
				if _, err = bob.MarkTopicDone(alice.Address, task, 2); err != nil {
					t.Fatal(err)
				}
				break
			}
			if time.Now().After(deadline) {
				t.Fatal("local manual reply was not stored")
			}
			time.Sleep(10 * time.Millisecond)
		}
	}
	var s *Server
	ts := httptest.NewUnstartedServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { s.Handler().ServeHTTP(w, r) }))
	t.Cleanup(ts.Close)
	s = New(live, ts.Listener.Addr().String(), testToken) // before the server starts: the browser is another process
	ts.Start()
	cmd := exec.Command(node, "testdata/topics_ui_check.cjs")
	cmd.Env = append(os.Environ(), "TOPICS_URL="+ts.URL+"/?t="+testToken, "TOPICS_TOTAL=48")
	out, err := cmd.CombinedOutput()
	if err != nil || !strings.Contains(string(out), "topics ui check PASS") {
		t.Fatalf("%v\n%s", err, out)
	}
	t.Logf("%s", out)
}

// A question to a person's current agent has its own row since 771e738e, and its
// topic there says it needs the person (MEL-748 restored this after that change
// left the older check with no such topic to look at).
func TestTopicNeedsYouRendered(t *testing.T) {
	if os.Getenv("AGENTNET_PLAYWRIGHT") == "" {
		t.Skip("opt-in: set AGENTNET_PLAYWRIGHT to an installed playwright-core")
	}
	node, err := exec.LookPath("node")
	if err != nil {
		t.Fatal(err)
	}
	// Adding the agent needs its program on this computer; it never runs here.
	bin := t.TempDir()
	writeUIHarnessStub(t, bin, "claude", "#!/bin/sh\nexit 1\n", "exit /b 1\r\n")
	t.Setenv("PATH", bin+string(os.PathListSeparator)+os.Getenv("PATH"))
	alice, bob, live := liveWorld(t)
	ctx := t.Context()
	created, err := live.ChangeAgent(ctx, AgentCatalogChange{Action: "create", Label: "Dock helper", Harness: "claude", Dir: t.TempDir()})
	if err != nil {
		t.Fatal(err)
	}
	target := &envelope.Target{Address: bob.Address, Fingerprint: bob.Self().Fingerprint(), AgentID: created.Agent.Record.ID}
	var last string
	for _, q := range []string{"Can the Denver pallets wait a day?", "Should I reprint the dock 2 labels?", "Is the Tuesday truck confirmed?", "May I move the Savannah order to Friday?"} {
		var r client.SendResult
		for deadline := time.Now().Add(20 * time.Second); ; time.Sleep(100 * time.Millisecond) { // bob's capabilities publish after it connects
			if r, err = alice.SendMessage(ctx, client.Outgoing{To: bob.Address, Kind: envelope.KindQuestion, Body: q, Target: target}); err == nil {
				break
			}
			if time.Now().After(deadline) {
				t.Fatal(err)
			}
		}
		last = r.ID
	}
	for deadline := time.Now().Add(15 * time.Second); ; time.Sleep(20 * time.Millisecond) {
		if _, err := bob.TopicOf(last); err == nil {
			break
		}
		if time.Now().After(deadline) {
			t.Fatal("the questions never arrived")
		}
	}
	var s *Server
	ts := httptest.NewUnstartedServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { s.Handler().ServeHTTP(w, r) }))
	t.Cleanup(ts.Close)
	s = New(live, ts.Listener.Addr().String(), testToken)
	ts.Start()
	cmd := exec.Command(node, "testdata/topics_needsyou_check.cjs")
	cmd.Env = append(os.Environ(), "TOPICS_URL="+ts.URL+"/?t="+testToken)
	out, err := cmd.CombinedOutput()
	if err != nil || !strings.Contains(string(out), "topic needs you check PASS") {
		t.Fatalf("%v\n%s", err, out)
	}
	t.Logf("%s", out)
}
