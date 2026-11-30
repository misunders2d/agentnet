package ui

import (
	"context"
	"os"
	"os/exec"
	"path/filepath"
	"reflect"
	"runtime"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/misunders2d/agentnet/internal/client"
	"github.com/misunders2d/agentnet/internal/envelope"
	"github.com/misunders2d/agentnet/internal/hub"
	"github.com/misunders2d/agentnet/internal/protocol"
	"github.com/misunders2d/agentnet/internal/testhub"
)

// Needs-you in the browser (ROOM_V1 §4.5, §8): a browser runs no agent, so
// what waits for its person on another device of theirs is shown
// naming that device (decide_on): an
// invitation for the laptop's agent until the laptop decides it, and the
// browser's own request that the laptop's agent left for a person (as the
// laptop reported it) until it is resolved there. A verified own human
// may explicitly continue the exact attempt; merely viewing it is inert.
// A question for the person is held apart; an invitation for someone else's agent is not
// listed; deciding in the browser is refused. The agent is a stand-in
// binary named like a supported harness (no model is called).
func TestBrowserEngineNeedsYouReadOnly(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("shell stand-in")
	}
	t.Setenv("AGENTNET_NOTIFY", "off")
	t.Setenv("HOME", t.TempDir()) // nothing of the real harness's sessions is read
	bin := t.TempDir()
	agentText := "Which branch should I use?\n\nChoose the release branch before I continue.\n" + strings.Repeat("LongLine", 80)
	testhub.WriteNativeScript(filepath.Join(bin, "claude"), "#!/bin/sh\ncat > /dev/null\nprintf 'AGENTNET: NEEDS-HUMAN\\n%s\\n' '"+agentText+"'\n", "claude")
	t.Setenv("PATH", bin+string(os.PathListSeparator)+os.Getenv("PATH"))
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Minute)
	defer cancel()
	dir := filepath.Join(t.TempDir(), "hub")
	// A short session grace: the tablet's session from before its link (it
	// published no capabilities) stops counting soon after it reconnects as
	// a member, as it does after the default 30s, longer than these waits.
	relay := testhub.StartConfig(t, hub.Config{DataDir: dir, SessionGrace: time.Second}, "127.0.0.1:0")
	base := "https://" + relay.Addr
	laptop := personAgent(t, ctx, testhub.BootstrapCode(t, dir), "laptop", "Alice")
	if err := laptop.SetResponder(&client.Responder{Harness: "claude", Dir: t.TempDir(), Timeout: time.Minute}); err != nil {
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
	waitFor(t, "Bob has the DM", goHas(bob, conv, "hello", nil))

	// The browser joins as Alice's tablet with the laptop's link.
	var offer client.DeviceLinkOffer
	waitFor(t, "a device link", func() bool { offer, err = laptop.NewDeviceLink(ctx); return err == nil })
	o, err := protocol.DecodeLinkOffer(offer.Code)
	if err != nil {
		t.Fatal(err)
	}
	o.Invite = browserCode(t, o.Invite)
	w := startEngineNode(t, dir)
	w.ok(map[string]any{"op": "init", "base": base})
	tablet := w.ok(map[string]any{"op": "joinLink", "code": base + "/#" + o.Encode(), "name": "tablet"})["address"].(string)
	w.ok(map[string]any{"op": "start"})
	var req client.LinkRequest
	waitFor(t, "the tablet's request", func() bool {
		rs, _ := laptop.PendingLinks()
		for _, r := range rs {
			if r.State == "pending" && r.Address == tablet {
				req = r
			}
		}
		return req.ID != ""
	})
	if err := laptop.DecideLink(ctx, req.ID, true); err != nil {
		t.Fatal(err)
	}
	w.until("linked as Alice", func() bool {
		p, _ := w.api("/api/overview", nil)["person"].(map[string]any)
		return w.ok(map[string]any{"op": "status"})["link"] == "linked" && p != nil && p["label"] == "Alice"
	})
	// Before anything is asked: the tablet has the laptop's history, and Bob
	// and the laptop each reach it directly. Until its session from before
	// the link ends, a copy for it is kept waiting (not every session of it
	// reads conversations); the session's end lets it go, and later ones go
	// directly.
	w.until("the laptop's history", func() bool { return dmMessage(w, conv, "hello") != nil })
	for _, from := range []*client.Agent{bob, laptop} {
		reachBrowser(t, w, from, conv, tablet)
	}
	list := func(name string) []any { v, _ := w.api("/api/overview", nil)[name].([]any); return v }
	item := func(reason string) map[string]any {
		for _, x := range list("needs_you") {
			if it := x.(map[string]any); it["reason"] == reason {
				return it
			}
		}
		return nil
	}

	// Bob's question for Alice herself: held apart, with only inert local
	// handling. It gives no authority to decide the laptop's agent work.
	if _, err := bob.SendConv(ctx, conv, client.ConvOutgoing{Kind: envelope.KindQuestion, Body: "lunch at noon?"}); err != nil {
		t.Fatal(err)
	}
	w.until("the held question", func() bool { return len(list("held")) == 1 })
	h := list("held")[0].(map[string]any)
	heldActions, _ := h["actions"].([]any)
	if h["reason"] != client.ReviewHeldTurn || h["conv"] != conv || h["peer"] != bob.Address ||
		h["excerpt"] != "lunch at noon?" || !slices.Equal(heldActions, []any{DoResolve}) || h["decide_on"] != nil || len(list("needs_you")) != 0 {
		t.Fatalf("the held question: %v (needs-you %v)", h, list("needs_you"))
	}

	// Bob invites the laptop's agent: shown here, decided here or there
	// (MEL-864: any own signed-in device decides; the host applies it).
	inv, err := bob.InviteAgent(ctx, conv, laptop.Address, nil, nil, "help")
	if err != nil {
		t.Fatal(err)
	}
	// The linked copies arrive independently; the browser's copy does not
	// establish that the native host has stored its invitation yet.
	waitFor(t, "the invitation at the native host", func() bool {
		_, err := laptop.Participation(inv.PID)
		return err == nil
	})
	w.until("the invitation in needs-you", func() bool { return item(client.ReviewInvite) != nil })
	it := item(client.ReviewInvite)
	itActions, _ := it["actions"].([]any)
	if it["conv"] != conv || it["pid"] != inv.PID || it["id"] != nil || it["peer"] != bob.Address || it["excerpt"] != "help" ||
		it["decide_on"] != nil || !slices.Equal(itActions, []any{"accept", "decline"}) || !strings.Contains(it["why"].(string), "Nothing runs unless you accept") {
		t.Fatalf("the invitation in the browser: %v", it)
	}
	w.api("/api/dm?id="+conv, nil) // opening it decides nothing
	if info, err := laptop.Participation(inv.PID); err != nil || info.State != client.PartInvited {
		t.Fatalf("the invitation was decided by opening it: %+v %v", info, err)
	}
	w.api("/api/dm/agent/decide", map[string]any{"pid": inv.PID, "accept": true})
	w.until("the browser's decision leaves needs-you", func() bool { return item(client.ReviewInvite) == nil })
	waitFor(t, "the laptop to apply the browser's accept", func() bool {
		info, err := laptop.Participation(inv.PID)
		return err == nil && info.State == client.PartActive
	})

	// The laptop invites Bob's agent: not Alice's to decide, not listed.
	theirs, err := laptop.InviteAgent(ctx, conv, bob.Address, nil, nil, "")
	if err != nil {
		t.Fatal(err)
	}
	agent := func(pid string) map[string]any {
		for _, x := range w.api("/api/dm?id="+conv, nil)["agents"].([]any) {
			if a := x.(map[string]any); a["pid"] == pid {
				return a
			}
		}
		return nil
	}
	w.until("Bob's agent invited, in the browser", func() bool { a := agent(theirs.PID); return a != nil && a["state"] == "invited" })
	if len(list("needs_you")) != 0 {
		t.Fatalf("an invitation for Bob's agent waits for Alice: %v", list("needs_you"))
	}

	// The tablet asks the laptop's agent, which leaves it for Alice: shown
	// here as the laptop reports it, until explicitly resolved there.
	w.until("the laptop's agent active in the browser", func() bool { a := agent(inv.PID); return a != nil && a["can_ask"] == true })
	askedResult := w.api("/api/dm/agent/ask", map[string]any{"pid": inv.PID, "body": "deploy now?"})
	asked := askedResult["id"].(string)
	// The agent's question is its chat reply (finishAgentNeedsHuman): the
	// browser shows that message and no separate needs-you item repeating
	// it (MEL-774, owner 2026-11-11).
	reply := func() map[string]any {
		rows := w.api("/api/dm?id="+conv, nil)["messages"].([]any)
		for _, value := range rows {
			row := value.(map[string]any)
			if row["kind"] != envelope.KindAnswer {
				continue
			}
			for _, q := range rows {
				if q := q.(map[string]any); q["body"] == "deploy now?" && (row["reply_to"] == q["id"] || row["reply_to"] == q["lid"]) {
					return row
				}
			}
		}
		return nil
	}
	w.until("the agent's question as its chat reply", func() bool { r := reply(); return r != nil && strings.HasSuffix(r["body"].(string), agentText) })
	var nativeTurn client.ConvMessage
	w.until("the request on the laptop", func() bool { nativeTurn = goMessage(laptop, conv, "deploy now?"); return nativeTurn.ID != "" })
	if askedResult["lid"] != nativeTurn.LID {
		t.Fatalf("sent logical request differs from its native copy: sent %v native %s", askedResult["lid"], nativeTurn.LID)
	}
	before, err := laptop.ContinuationFor(nativeTurn.ID, "", nil)
	if err != nil || before == nil || before.Attempt != 1 || before.Host != "" {
		t.Fatalf("host's waiting attempt: %+v %v", before, err)
	}
	// The laptop sends no needs-you report repeating the posted question:
	// the browser's own status item (hidden by the page, Approvals.tsx) never
	// carries the agent's text from a report.
	time.Sleep(2 * time.Second) // a report would have arrived with the reply
	privateText := "Request: deploy now?\n\nAgent response:\n" + agentText
	if it := item(client.ReviewNeedsHuman); it != nil && it["why"] == privateText {
		t.Fatalf("the question posted in chat was repeated by the laptop's report: %v", it)
	}
	w.refuses("accepting in the browser", w.call(map[string]any{"op": "api", "path": "/api/act", "body": map[string]any{"do": "accept", "id": asked}}), "Nothing runs in this browser")
	m := goMessage(laptop, conv, "deploy now?")
	if m.State != "needs_human" {
		t.Fatalf("on the laptop: %+v", m)
	}
	after, err := laptop.ContinuationFor(nativeTurn.ID, "", nil)
	if err != nil || !reflect.DeepEqual(before, after) {
		t.Fatalf("viewing or refused accept changed the host attempt: before %+v, after %+v, %v", before, after, err)
	}
	if err := laptop.Resolve(m.ID); err != nil {
		t.Fatal(err)
	}
	w.until("resolved on the laptop", func() bool { return item(client.ReviewNeedsHuman) == nil })
	if len(list("held")) != 1 {
		t.Fatalf("the held question went with the decisions: %v", list("held"))
	}
}

// reachBrowser sends plain messages from a into conv until its copy to the
// browser device is not kept waiting, then until the browser holds that
// message: what a sends next goes to it directly.
func reachBrowser(t *testing.T, w *engineNode, a *client.Agent, conv, browser string) {
	t.Helper()
	var body string
	for i, deadline := 0, time.Now().Add(20*time.Second); ; i++ {
		if time.Now().After(deadline) {
			t.Fatalf("%s never reached %s directly", a.Address, browser)
		}
		body = "reach " + browser + " " + strings.Repeat(".", i)
		ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
		sent, err := a.SendConv(ctx, conv, client.ConvOutgoing{Body: body})
		cancel()
		if err != nil {
			t.Fatal(err)
		}
		if i := slices.IndexFunc(sent.Copies, func(c client.ConvCopy) bool { return c.To == browser }); i >= 0 && sent.Copies[i].State != "waiting" {
			break
		}
		time.Sleep(200 * time.Millisecond)
	}
	w.until(browser+" to hold "+body, func() bool { return dmMessage(w, conv, body) != nil })
}

// An invitation's claimed time never breaks the browser's overview or a
// conversation's agents (testdata/needsyou_engine_check.mjs).
func TestBrowserNeedsYouClaimedTimes(t *testing.T) {
	node, err := exec.LookPath("node")
	if err != nil {
		t.Skip("node is not installed")
	}
	out, err := exec.Command(node, "testdata/needsyou_engine_check.mjs").CombinedOutput()
	if err != nil {
		t.Fatalf("%v\n%s", err, out)
	}
	t.Logf("%s", out)
}
