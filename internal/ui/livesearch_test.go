package ui

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"github.com/misunders2d/agentnet/internal/client"
	"github.com/misunders2d/agentnet/internal/envelope"
	"github.com/misunders2d/agentnet/internal/protocol"
)

// Message search over the real store (livesearch.go, client search.go):
// only what the chat shows now is found. A deleted message, a deleted chat
// and an edited message's old text are not; its current text is. Links and
// files narrow it; words match case-insensitively, Cyrillic too; part of a
// URL finds its link; results are newest first and page.
func TestLiveSearchMessages(t *testing.T) {
	alice, bob, _, dm, eventually, _ := liveGuestWorld(t)
	group := liveTwoMemberGroup(t, alice, bob)
	live := NewLive(alice)
	ctx := context.Background()
	lids := map[string]string{}
	sendAs := func(conv string, out client.ConvOutgoing) string {
		t.Helper()
		sent, err := alice.SendConv(ctx, conv, out)
		if err != nil {
			t.Fatal(err)
		}
		v, err := live.DM(conv)
		if err != nil {
			t.Fatal(err)
		}
		for _, m := range v.Messages {
			if m.LID == sent.LID {
				lids[m.ID] = m.LID
				return m.ID
			}
		}
		t.Fatal("sent message not shown")
		return ""
	}
	send := func(conv, body string, files ...client.OutgoingFile) string {
		t.Helper()
		return sendAs(conv, client.ConvOutgoing{Body: body, Files: files})
	}
	search := func(q, filter string) SearchPage {
		t.Helper()
		p, err := live.Search(SearchQuery{Q: q, Filter: filter})
		if err != nil {
			t.Fatal(err)
		}
		return p
	}
	ids := func(p SearchPage) []string {
		var out []string
		for _, h := range p.Hits {
			out = append(out, h.ID)
		}
		return out
	}

	video := send(dm, "Watch this later https://www.youtube.com/watch?v=dQw4w9WgXcQ please")
	lunch := send(dm, "plain note about lunch")
	secret := send(dm, "secret plan on youtube")
	draft := send(dm, "draft text")
	kitten := send(dm, "kitten meeting at noon")
	inGroup := send(group, "youtube clip for the whole group")
	report := filepath.Join(t.TempDir(), "report.txt")
	if err := os.WriteFile(report, []byte("figures"), 0o600); err != nil {
		t.Fatal(err)
	}
	quarterly := send(dm, "the numbers", client.OutgoingFile{Name: "Quarterly-Report.txt", Path: report})
	direct, err := alice.Send(ctx, bob.Address, "device thread youtube note", "")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := bob.SendConv(ctx, dm, client.ConvOutgoing{Body: "Привет, вот КАНАЛ на YouTube"}); err != nil {
		t.Fatal(err)
	}
	eventually("bob's message at alice", func() bool { return len(search("привет канал", "").Hits) == 1 })
	// Every scope (AGENTS.md: a feature applies across all of AgentNet): a
	// named topic, a reply, a question to the peer's agent and its answer.
	topic := protocol.NewID()
	inTopic := sendAs(dm, client.ConvOutgoing{Body: "Topic note: the youtube recap for Friday", Topic: topic})
	reply := sendAs(dm, client.ConvOutgoing{Body: "reply: that youtube clip again", ReplyTo: lids[video]})
	question := sendAs(dm, client.ConvOutgoing{Kind: envelope.KindQuestion, Body: "can your agent find the youtube playlist?"})
	var asked string
	eventually("the question at bob", func() bool {
		msgs, _ := bob.ConversationMessages(dm)
		for _, m := range msgs {
			if m.Body == "can your agent find the youtube playlist?" {
				asked = m.LID
			}
		}
		return asked != ""
	})
	if _, err := bob.SendConv(ctx, dm, client.ConvOutgoing{Kind: envelope.KindAnswer, Body: "the youtube playlist is in the shared folder", ReplyTo: asked}); err != nil {
		t.Fatal(err)
	}
	eventually("bob's answer at alice", func() bool { return len(search("playlist shared folder", "").Hits) == 1 })
	answer := search("playlist shared folder", "").Hits[0]
	if answer.Kind != "chat" || answer.Conv != dm || answer.Dir != "in" || answer.From != bob.Address {
		t.Fatalf("answer hit %+v", answer)
	}
	for _, c := range []struct{ q, id string }{{"recap friday", inTopic}, {"clip again", reply}, {"agent playlist", question}} {
		p := search(c.q, "")
		if len(p.Hits) != 1 || p.Hits[0].ID != c.id || p.Hits[0].Conv != dm {
			t.Fatalf("%q: %+v", c.q, p.Hits)
		}
		if c.id == inTopic && (p.Hits[0].Topic != topic || p.Hits[0].TopicTitle == "") {
			t.Fatalf("topic hit %+v", p.Hits[0])
		}
		if c.id != inTopic && p.Hits[0].Topic != "" {
			t.Fatalf("main-flow hit in a topic %+v", p.Hits[0])
		}
	}

	if _, err := live.DeleteMessage(ControlAction{Conv: dm, ID: secret, Dir: "out"}); err != nil {
		t.Fatal(err)
	}
	if _, err := live.EditMessage(ControlAction{Conv: dm, ID: draft, Dir: "out", Text: "now about youtube music"}); err != nil {
		t.Fatal(err)
	}
	if _, err := live.EditMessage(ControlAction{Conv: dm, ID: kitten, Dir: "out", Text: "dog meeting at noon"}); err != nil {
		t.Fatal(err)
	}

	all := search("YouTube", "")
	got := ids(all)
	for _, want := range []string{video, draft, inGroup, direct.ID} {
		if !slices.Contains(got, want) {
			t.Fatalf("youtube hits %v miss %s", got, want)
		}
	}
	if slices.Contains(got, secret) || slices.Contains(got, lunch) {
		t.Fatalf("youtube hits %v include a deleted or unrelated message", got)
	}
	for i := 1; i < len(all.Hits); i++ {
		if all.Hits[i].At.After(all.Hits[i-1].At) {
			t.Fatal("hits are not newest first")
		}
	}
	for _, h := range all.Hits {
		switch h.ID {
		case draft:
			if h.Text != "now about youtube music" || h.Kind != "chat" || h.Conv != dm || h.Dir != "out" || h.From != alice.Address {
				t.Fatalf("edited hit %+v", h)
			}
		case direct.ID:
			if h.Kind != "thread" || h.Thread == "" || h.Peer != bob.Address {
				t.Fatalf("device thread hit %+v", h)
			}
		case inGroup:
			if h.Conv != group {
				t.Fatalf("group hit %+v", h)
			}
		}
	}
	if p := search("dQw4w9", ""); len(p.Hits) != 1 || p.Hits[0].ID != video {
		t.Fatalf("part of a URL: %v", ids(p))
	}
	links := search("youtube", "links")
	if got := ids(links); len(got) != 1 || got[0] != video || !strings.Contains(strings.Join(links.Hits[0].Links, " "), "youtube.com/watch") {
		t.Fatalf("links: %+v", links.Hits)
	}
	if p := search("kitten", ""); len(p.Hits) != 0 {
		t.Fatalf("an edit's old text matched: %v", ids(p))
	}
	if p := search("dog meeting", ""); len(p.Hits) != 1 || p.Hits[0].ID != kitten {
		t.Fatalf("edited text: %v", ids(p))
	}
	if p := search("secret", ""); len(p.Hits) != 0 {
		t.Fatalf("a deleted message matched: %v", ids(p))
	}
	files := search("quarterly", "files")
	if len(files.Hits) != 1 || files.Hits[0].ID != quarterly || !slices.Contains(files.Hits[0].Files, "Quarterly-Report.txt") {
		t.Fatalf("files: %+v", files.Hits)
	}
	if p := search("quarterly", "links"); len(p.Hits) != 0 {
		t.Fatalf("a file name matched links: %v", ids(p))
	}
	if p := search("figures", ""); len(p.Hits) != 0 {
		t.Fatal("a file's content was searched")
	}
	if p := search("привет канал", ""); p.Hits[0].Dir != "in" || p.Hits[0].From != bob.Address {
		t.Fatalf("received hit %+v", p.Hits[0])
	}

	// Pages: one at a time, the same hits in the same order.
	var paged []string
	before := ""
	for range 10 {
		p, err := live.Search(SearchQuery{Q: "youtube", Limit: 1, Before: before})
		if err != nil {
			t.Fatal(err)
		}
		paged = append(paged, ids(p)...)
		if before = p.Next; before == "" {
			break
		}
	}
	if !slices.Equal(paged, got) {
		t.Fatalf("paged %v, want %v", paged, got)
	}

	// A deleted chat is gone from search; so is a deleted device thread.
	if _, err := live.DeleteConversation(DeleteConversationAction{Conv: group}); err != nil {
		t.Fatal(err)
	}
	if got := ids(search("youtube", "")); slices.Contains(got, inGroup) {
		t.Fatalf("deleted chat still found: %v", got)
	}

	for _, bad := range []SearchQuery{{Q: "y"}, {Q: "  y "}, {Q: "youtube", Filter: "media"}, {Q: "youtube", Limit: 51}, {Q: "youtube", Before: "x"}} {
		if _, err := live.Search(bad); !errors.Is(err, ErrRefused) {
			t.Fatalf("%+v: %v", bad, err)
		}
	}
}
