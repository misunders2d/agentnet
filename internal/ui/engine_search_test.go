package ui

import (
	"context"
	"net/url"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/misunders2d/agentnet/internal/client"
	"github.com/misunders2d/agentnet/internal/testhub"
)

// GET /api/search on a phone or browser (static/engine.mjs): the engine
// searches what it holds, through each chat's own view, as the daemon
// does (livesearch.go). A deleted message and an edit's old text are not
// found; the current text, links, received Cyrillic text and part of a URL
// are. Real engine in node against a real relay.
func TestBrowserEngineSearch(t *testing.T) {
	t.Setenv("AGENTNET_NOTIFY", "off")
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Minute)
	defer cancel()
	dir := filepath.Join(t.TempDir(), "hub")
	hub := testhub.Start(t, dir, "127.0.0.1:0", "")
	base := "https://" + hub.Addr
	alice, err := client.Join(ctx, filepath.Join(t.TempDir(), "alice"), testhub.BootstrapCode(t, dir), "laptop")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { alice.Close() })
	runDaemon(t, alice)
	if _, err := alice.CreatePerson(ctx, "Alice"); err != nil {
		t.Fatal(err)
	}
	w := startEngineNode(t, dir)
	w.ok(map[string]any{"op": "init", "base": base})
	code, err := alice.Invite(ctx, "dana", time.Hour, false)
	if err != nil {
		t.Fatal(err)
	}
	w.ok(map[string]any{"op": "join", "code": browserCode(t, code), "name": "phone"})
	w.api("/api/person", map[string]any{"label": "Dana"})
	w.ok(map[string]any{"op": "start"})
	w.until("connected with members", func() bool {
		s := w.ok(map[string]any{"op": "status"})
		return s["connected"] == true && s["members"] == true
	})
	var conv string
	w.until("alice's DM with dana", func() bool { conv, err = alice.CreateDM(ctx, "dana/phone"); return err == nil })
	if _, err := alice.SendConv(ctx, conv, client.ConvOutgoing{Body: "Привет, вот КАНАЛ на YouTube"}); err != nil {
		t.Fatal(err)
	}
	w.until("alice's message in the browser", func() bool {
		return w.call(map[string]any{"op": "api", "path": "/api/dm?id=" + conv})["error"] == nil && strings.Contains(dmBodies(w.api("/api/dm?id="+conv, nil)), "Привет")
	})
	idOf := func(body string) string {
		for _, m := range w.api("/api/dm?id="+conv, nil)["messages"].([]any) {
			if m := m.(map[string]any); m["body"] == body {
				return m["id"].(string)
			}
		}
		t.Fatalf("no message %q", body)
		return ""
	}
	for _, body := range []string{"my clip https://www.youtube.com/watch?v=dQw4w9WgXcQ for later", "kitten meeting at noon", "secret plan on youtube", "plain lunch note"} {
		w.api("/api/dm/send", map[string]any{"conv": conv, "body": body})
	}
	clip, kitten, secret := idOf("my clip https://www.youtube.com/watch?v=dQw4w9WgXcQ for later"), idOf("kitten meeting at noon"), idOf("secret plan on youtube")
	w.api("/api/message/edit", map[string]any{"conv": conv, "id": kitten, "dir": "out", "text": "dog meeting at noon"})
	w.api("/api/message/delete", map[string]any{"conv": conv, "id": secret, "dir": "out"})

	if o := w.api("/api/overview", nil); o["message_search"] != true {
		t.Fatal("the engine does not say it searches messages")
	}
	search := func(q, filter string) []map[string]any {
		t.Helper()
		path := "/api/search?q=" + url.QueryEscape(q)
		if filter != "" {
			path += "&filter=" + filter
		}
		var out []map[string]any
		for _, h := range w.api(path, nil)["hits"].([]any) {
			out = append(out, h.(map[string]any))
		}
		return out
	}
	ids := func(hits []map[string]any) []string {
		var out []string
		for _, h := range hits {
			out = append(out, h["id"].(string))
		}
		return out
	}
	yt := search("YouTube", "")
	if got := ids(yt); len(got) != 2 || got[0] != clip || slices.Contains(got, secret) {
		t.Fatalf("youtube hits %v (clip %s, secret %s)", got, clip, secret)
	}
	if yt[0]["kind"] != "chat" || yt[0]["conv"] != conv || yt[0]["dir"] != "out" || yt[1]["dir"] != "in" || yt[1]["from"] != alice.Address {
		t.Fatalf("hit fields %v", yt)
	}
	if got := ids(search("dQw4w9", "")); len(got) != 1 || got[0] != clip {
		t.Fatalf("part of a URL: %v", got)
	}
	if links := search("youtube", "links"); len(links) != 1 || links[0]["id"] != clip || !strings.Contains(links[0]["links"].([]any)[0].(string), "youtube.com/watch") {
		t.Fatalf("links: %v", links)
	}
	if got := search("kitten", ""); len(got) != 0 {
		t.Fatalf("an edit's old text matched: %v", got)
	}
	if got := ids(search("dog meeting", "")); len(got) != 1 || got[0] != kitten {
		t.Fatalf("edited text: %v", got)
	}
	if got := search("secret", ""); len(got) != 0 {
		t.Fatalf("a deleted message matched: %v", got)
	}
	if got := search("привет канал", ""); len(got) != 1 {
		t.Fatalf("cyrillic: %v", got)
	}
	page := w.api("/api/search?q=youtube&limit=1", nil)
	if len(page["hits"].([]any)) != 1 || page["next"] == nil {
		t.Fatalf("first page %v", page)
	}
	second := w.api("/api/search?q=youtube&limit=1&before="+url.QueryEscape(page["next"].(string)), nil)
	if hits := second["hits"].([]any); len(hits) != 1 || hits[0].(map[string]any)["id"] == clip || second["next"] != nil {
		t.Fatalf("second page %v", second)
	}
	w.refuses("one character", w.call(map[string]any{"op": "api", "path": "/api/search?q=y"}), "at least 2")
	w.refuses("unknown filter", w.call(map[string]any{"op": "api", "path": "/api/search?q=youtube&filter=media"}), "not valid")
}
