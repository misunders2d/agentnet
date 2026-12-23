package client

import (
	"encoding/json"
	"fmt"
	"os"
	"regexp"
	"strings"
	"testing"

	"github.com/misunders2d/agentnet/internal/envelope"
	"github.com/misunders2d/agentnet/internal/protocol"
)

func TestBodyPreviewParity(t *testing.T) {
	data, err := os.ReadFile("testdata/body_preview_vectors.json")
	if err != nil {
		t.Fatal(err)
	}
	var cases []struct{ Name, Body, Want string }
	if err = json.Unmarshal(data, &cases); err != nil {
		t.Fatal(err)
	}
	for _, c := range cases {
		t.Run(c.Name, func(t *testing.T) {
			if got := BodyPreview(c.Body); got != c.Want {
				t.Fatalf("got %q, want %q", got, c.Want)
			}
		})
	}
	for _, count := range []int{1000, 4096, 4097} {
		refs := make([]string, count)
		for i := range refs {
			refs[i] = fmt.Sprintf("p.%064x", i)
		}
		body := "[@Amazon_team](agentnet:collective/v1/" + strings.Join(refs, ",") + ") Check inventory"
		want := "@Amazon_team Check inventory"
		if count > 4096 {
			want = firstLine(body)
		}
		if got := BodyPreview(body); got != want {
			t.Fatalf("%d refs: preview %q, want %q", count, got, want)
		}
	}
	oversize := "[@team](agentnet:collective/v1/" + strings.Repeat("a", 280001) + ")"
	if BodyPreview(oversize) != firstLine(oversize) {
		t.Fatal("oversize payload must remain inert")
	}
	literal := "[@filename](agentnet:person/a)"
	if firstLine(literal) != literal {
		t.Fatal("literal clipping changed")
	}
}

func TestDeviceCollectivePreview(t *testing.T) {
	w := newWorld(t, "")
	runAgent(t, w.alice)
	runAgent(t, w.bob)
	refs := make([]string, 1000)
	for i := range refs {
		refs[i] = fmt.Sprintf("a.%032x", i)
	}
	body := "[@Amazon_team](agentnet:collective/v1/" + strings.Join(refs, ",") + ") Check inventory"
	sent, err := w.alice.Send(tctx(t), w.bob.Address, body, "")
	if err != nil {
		t.Fatal(err)
	}
	topic := topicOf(t, w.alice, sent.ID)
	if topic.Title != "@Amazon_team Check inventory" || topic.Last != topic.Title {
		t.Fatalf("device preview title=%q last=%q", topic.Title, topic.Last)
	}
	ref, err := w.alice.RefOf("", sent.ID, "out")
	if err != nil {
		t.Fatal(err)
	}
	edited := strings.Replace(body, "Amazon_team", "Edited_team", 1)
	if _, err = w.alice.Revise(tctx(t), ref, edited); err != nil {
		t.Fatal(err)
	}
	check := func() {
		t.Helper()
		row := legacyView(t, w.alice, sent.ID)
		if row.Body != body || !row.Edited || row.Text != edited {
			t.Fatal("resolved edit or original body changed")
		}
		topic = topicOf(t, w.alice, sent.ID)
		if topic.Last != "@Edited_team Check inventory" {
			t.Fatalf("resolved topic preview %q", topic.Last)
		}
		ts, _, err := w.alice.TopicOverview(true)
		if err != nil {
			t.Fatal(err)
		}
		for _, s := range ts {
			if s.ID == sent.ID && s.Last != topic.Last {
				t.Fatalf("overview=%q topic=%q", s.Last, topic.Last)
			}
		}
	}
	check()
	// Stored controls are still checked when displayed. A different author's
	// key, a changed key and the right author in another peer scope cannot win.
	for _, c := range []struct{ peer, key, ref string }{
		{w.bob.Address, w.bob.Self().Fingerprint(), sent.ID},
		{w.bob.Address, "aaaaaaaa-bbbbbbbb-cccccccc-dddddddd", sent.ID},
		{"other/desk", w.alice.Self().Fingerprint(), sent.ID},
		{w.bob.Address, w.alice.Self().Fingerprint(), protocol.NewID()},
	} {
		in := envelope.Inner{ID: protocol.NewID(), From: c.peer, Kind: envelope.KindMessage, Sub: envelope.SubRevision,
			Body: `{"rev":99,"text":"wrong scoped edit"}`, Ref: &envelope.Ref{ID: c.ref, Fingerprint: ref.Fingerprint}}
		if err = w.alice.store.addControlInbox(in, c.key, false); err != nil {
			t.Fatal(err)
		}
		check()
	}
	literal := "[@literal](agentnet:person/name)"
	if err = w.alice.RenameTopic(w.bob.Address, sent.ID, literal); err != nil {
		t.Fatal(err)
	}
	topic = topicOf(t, w.alice, sent.ID)
	if topic.Title != literal || topic.AutoTitle != "@Edited_team Check inventory" {
		t.Fatalf("literal title=%q auto=%q", topic.Title, topic.AutoTitle)
	}
	row := legacyView(t, w.alice, sent.ID)
	if row.Body != body {
		t.Fatal("preview changed signed direct body")
	}
	if _, err = w.alice.Retract(tctx(t), ref, ""); err != nil {
		t.Fatal(err)
	}
	if got := topicOf(t, w.alice, sent.ID); got.Last != "Message deleted" || got.Title != literal {
		t.Fatalf("retracted preview title=%q last=%q", got.Title, got.Last)
	}
}

// MEL-958: a notification says what the chat list says for the same message.
func TestNoticeWords(t *testing.T) {
	quote := "> old words\n> more\n> [](agentnet:quote/v1/abc_1/0/9)"
	for body, want := range map[string]string{
		"🎞️ [GIF · KLIPY · long-tears--kxn6EJLWM]":                       "🎞️ long tears GIF",
		"🎞️ [GIF · KLIPY · fox-LmN1234567]":                              "🎞️ fox GIF",
		"🎞️ [GIF · KLIPY · dancing-abcdefghij]":                          "🎞️ dancing abcdefghij GIF",
		"🏷️ [Sticker · KLIPY · happy_cat]":                               "🏷️ happy cat sticker",
		"look\n\n🎞️ [GIF · KLIPY · dark-eyes-3]":                         "look\n\n🎞️ dark eyes 3 GIF",
		"[@Ann Lee](agentnet:person/p1) and [@Bot](agentnet:agent/a-1)?": "@Ann Lee and @Bot?",
		quote + "\n\nyes, **that** one":                                  "yes, that one",
		quote + "\n\n🎞️ [GIF · KLIPY · wow]":                             "🎞️ wow GIF",
		quote: "",
		"**Done:** ~~old~~ `a **b** c` [site](https://example.com/x)": "Done: old a **b** c site",
		"***both*** ^^under^^": "*both* under",
		"`[@Ann](agentnet:person/p1)` **[@Ann](agentnet:person/p1)**": "[@Ann](agentnet:person/p1) @Ann",
		// Nothing below is one of ours: it stays as typed.
		"see 🎞️ [GIF · KLIPY · wow] here":           "see 🎞️ [GIF · KLIPY · wow] here",
		"🎞️ [Sticker · KLIPY · wow]":                "🎞️ [Sticker · KLIPY · wow]",
		"😄 [GIF · Grin · an9/unknown]":              "😄 [GIF · Grin · an9/unknown]",
		"> typed quote\n\nreply":                    "> typed quote\n\nreply",
		"[@Ann](agentnet:other/p1) 2 ** 3 ** 4 [x]": "[@Ann](agentnet:other/p1) 2 ** 3 ** 4 [x]",
		"hello [GIF · Fake · an1/unknown]":          "hello [GIF · Fake · an1/unknown]",
		"||secret **x**|| ok":                       "[Hidden text] ok",
	} {
		if got := noticeWords(body); got != want {
			t.Errorf("%q: got %q, want %q", body, got, want)
		}
	}
	// A forward, exactly as the two builders write it.
	item := HistoryContributionItem{ID: strings.Repeat("a", 32), From: "bob/desk", Label: "Bob", SentAt: "2026-11-26T17:28:41Z", Body: "**look** [@Ann](agentnet:person/p1)\n🎞️ [GIF · KLIPY · wow]", ReplyTo: strings.Repeat("b", 32), Files: []HistoryContributionFile{{Name: "a b.txt", Size: 3, Selected: true}, {Name: "c.txt", Size: 4}}}
	for _, body := range []string{
		contributionText([]HistoryContributionItem{item, item}, "ann/desk", "2026-11-26T18:00:00Z", strings.Repeat("c", 64)),
		transferQuoteText([]HistoryContributionItem{item}, TopicTransferReview{CreatedAt: "2026-11-26T18:00:00Z"}, "ann/desk"),
	} {
		if got := noticeWords(body); got != "Forwarded: look @Ann\n🎞️ wow GIF" {
			t.Errorf("forward: got %q", got)
		}
		if got := noticeWords(body + "\nmy words"); strings.HasPrefix(got, "Forwarded") || !strings.HasSuffix(got, "my words") {
			t.Errorf("words added to a forward: got %q", got)
		}
	}
	// Hidden text that starts in a forwarded item's own quote stays hidden.
	item.Body = "> ||old\n> [](agentnet:quote/v1/x/0/3)\n\nSECRET||"
	secret := contributionText([]HistoryContributionItem{item}, "ann/desk", "2026-11-26T18:00:00Z", strings.Repeat("c", 64))
	for _, body := range []string{item.Body, secret} {
		if got := noticeWords(body); strings.Contains(got, "SECRET") {
			t.Errorf("hidden text is shown: %q", got)
		}
	}
	// Nearly a forward is ordinary text.
	if near := strings.Replace(secret, "Bob — 2026", "Bob — soon", 1); strings.HasPrefix(noticeWords(near), "Forwarded") {
		t.Error("a malformed forward was rewritten")
	}
	// Every built-in item, read from the list the app itself uses.
	pack, err := os.ReadFile("../ui/web/src/features/media-pack.mjs")
	if err != nil {
		t.Fatal(err)
	}
	items := regexp.MustCompile(`id: "(an1/[^"]+)", kind: "(gif|sticker)".*? name: "([^"]+)", emoji: "([^"]+)"`).FindAllStringSubmatch(string(pack), -1)
	if len(items) < 20 {
		t.Fatalf("found %d built-in items", len(items))
	}
	for _, item := range items {
		label, kind := "GIF", "GIF"
		if item[2] == "sticker" {
			label, kind = "Sticker", "sticker"
		}
		body, want := item[4]+" ["+label+" · "+item[3]+" · "+item[1]+"]", item[4]+" "+item[3]+" "+kind
		if got := noticeWords(body); got != want {
			t.Errorf("%q: got %q, want %q", body, got, want)
		}
	}
}
