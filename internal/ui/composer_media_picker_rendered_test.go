package ui

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/misunders2d/agentnet/internal/client"
)

// Synthetic chats for the GIF and sticker picker (MEL-951): a direct message
// with a topic, and a group with an agent. Sends are recorded as they reach the
// provider, and can be held or refused.
// The page's own check picks the items, so nothing here names one.
type mediaPickerFixture struct {
	*pictureFixture
	Participants
	lock     sync.Mutex
	messages map[string][]DMMessage
	sent     []map[string]string
	hold     chan struct{}
	refuse   bool
}

const (
	mediaPickerGroup = "media-group"
	mediaPickerTopic = "22222222222222222222222222222222"
	mediaPickerAgent = "11111111111111111111111111111111"
)

func (f *mediaPickerFixture) reset(gif, sticker, listed string) {
	f.lock.Lock()
	defer f.lock.Unlock()
	if f.hold != nil {
		close(f.hold)
		f.hold = nil
	}
	f.sent, f.refuse = nil, false
	at := time.Now().Add(-time.Hour)
	row := func(id, body string) DMMessage {
		at = at.Add(time.Minute)
		return DMMessage{ID: id, LID: id, Dir: "in", From: "bob/desk", Kind: KindMessage, Body: body, At: at, State: "received"}
	}
	topic := row("m-topic", "Trip ideas")
	topic.Topic = mediaPickerTopic
	f.messages = map[string][]DMMessage{
		"picture-chat": {
			topic,
			row("m-mixed", "Before the picture\n"+gif+"\nAfter the picture"),
			row("m-sticker", sticker),
			row("m-list", "- first\n- second\n\n"+listed),
			row("m-inert", "Inline "+gif+" stays text\n\n```\n"+gif+"\n```\n\n> "+gif+"\n\n😄 [GIF · Grin · an9/unknown]"),
		},
		mediaPickerGroup: {row("g-hello", sticker)},
	}
	// The same picture as a reply, as a reply to picked words, as an answer to
	// a message that is gone, and forwarded (MEL-959). Sent and received.
	long := row("g-long", "Words to answer that are much longer than any picture is wide, so that a card above it has to stay within it")
	reply := func(id, dir, quote, body string) DMMessage {
		m := row(id, body)
		m.Dir, m.Quote = dir, quote
		if dir == "out" {
			m.From, m.State = "alice/laptop", "delivered"
		}
		return m
	}
	f.messages[mediaPickerGroup] = append([]DMMessage{long,
		reply("g-reply-in", "in", "g-long", sticker),
		reply("g-reply-out", "out", "g-long", sticker),
		reply("g-part", "out", "g-long", "> Words to answer\n> [](agentnet:quote/v1/g-long/0/15)\n\n"+sticker),
		func() DMMessage {
			m := reply("g-answer", "in", "", sticker)
			m.Kind, m.ReplyTo = KindAnswer, "g-long"
			return m
		}(),
		reply("g-lost", "in", "g-missing", sticker),
		row("g-forward", "Shared by bob/desk at 2026-11-26T18:00:00Z · quoted context from another chat.\n\nOriginal speakers and times below are attributed by the person sharing this snapshot. Source tasks and permissions stay in the source chat.\n\n1. Bob — 2026-11-26T17:28:41Z\n\n> "+sticker+"\n\n[Open source message](agentnet:message/"+strings.Repeat("a", 32)+"?conv="+strings.Repeat("c", 64)+")\n"),
	}, f.messages[mediaPickerGroup]...)
}

func (f *mediaPickerFixture) Overview() (Overview, error) {
	o, err := f.pictureFixture.Overview()
	f.lock.Lock()
	defer f.lock.Unlock()
	group := DMSummary{ID: mediaPickerGroup, Kind: "group", Title: "Media group", Peer: *o.Person, Members: f.members(o), Created: f.now().Add(-time.Hour), LastAt: f.now(), Count: 1}
	o.DMs = append(o.DMs, group)
	for i := range o.DMs {
		if rows := f.messages[o.DMs[i].ID]; len(rows) > 0 {
			last := rows[len(rows)-1]
			o.DMs[i].Last, o.DMs[i].Count = client.BodyPreview(last.Controls.Shown(last.Body)), len(rows)
		}
	}
	return o, err
}

func (f *mediaPickerFixture) members(o Overview) []GroupMemberView {
	return []GroupMemberView{{PersonView: *o.Person, Admin: true}, {PersonView: o.People[1]}}
}

func (f *mediaPickerFixture) DM(id string) (DMThread, error) {
	o, err := f.Overview()
	f.lock.Lock()
	defer f.lock.Unlock()
	dm := DMThread{ID: id, Peer: o.DMs[0].Peer, Created: f.now().Add(-time.Hour), Mine: true, Messages: append([]DMMessage(nil), f.messages[id]...)}
	if id != mediaPickerGroup {
		dm.Topics = []ThreadSummary{{ID: mediaPickerTopic, Conv: id, Title: "Trip ideas", Last: "Trip ideas", Count: 1, State: "active", LastAt: f.now()}}
	} else {
		dm.Kind, dm.Title, dm.Role, dm.Members = "group", "Media group", "member", f.members(o)
		dm.Agents = []AgentView{{PID: mediaPickerAgent, AgentID: strings.Repeat("a", 32), State: "active", StateText: "Ready", Host: *o.Person, HostHere: true,
			Inviter: *o.Person, Shared: []string{}, TasksFrom: []PersonView{*o.Person}, Invited: f.now(), CanAsk: true, CanDismiss: true, Member: true}}
	}
	return dm, err
}

func (f *mediaPickerFixture) accept(via, conv, id, topic, body, quote, pid string, files int) (Sent, error) {
	f.lock.Lock()
	hold, refuse := f.hold, f.refuse
	f.refuse = false
	f.lock.Unlock()
	if hold != nil {
		<-hold
	}
	if refuse {
		return Sent{}, Refuse("Synthetic refusal")
	}
	f.lock.Lock()
	defer f.lock.Unlock()
	f.sent = append(f.sent, map[string]string{"via": via, "conv": conv, "topic": topic, "body": body, "quote": quote, "pid": pid, "files": strings.Repeat("f", files)})
	kind := KindMessage
	if pid != "" {
		kind = KindQuestion
	}
	f.messages[conv] = append(f.messages[conv], DMMessage{ID: id, LID: id, Dir: "out", From: "alice/laptop", Kind: kind, PID: pid, Topic: topic,
		Body: body, Quote: quote, At: time.Now(), State: "delivered", Controls: Controls{Can: []string{"edit", "delete"}}})
	return Sent{ID: id, LID: id, State: "delivered"}, nil
}

func (f *mediaPickerFixture) SendDM(d DMDraft) (Sent, error) {
	return f.accept("dm", d.Conv, d.ID, d.Topic, d.Body, d.Quote, "", len(d.Files))
}

func (f *mediaPickerFixture) AskAgent(d AgentAsk) (Sent, error) {
	return f.accept("ask", mediaPickerGroup, d.ID, d.Topic, d.Body, d.ReplyTo, d.PID, len(d.Files))
}

func (f *mediaPickerFixture) React(ControlAction) (string, error)         { return "", ErrNotFound }
func (f *mediaPickerFixture) DeleteMessage(ControlAction) (string, error) { return "", ErrNotFound }
func (f *mediaPickerFixture) EditMessage(a ControlAction) (string, error) {
	f.lock.Lock()
	defer f.lock.Unlock()
	for _, rows := range f.messages {
		for i := range rows {
			if rows[i].ID == a.ID || rows[i].LID == a.ID {
				rows[i].Edited, rows[i].Text = true, a.Text
				return "Edited", nil
			}
		}
	}
	return "", ErrNotFound
}

// The picker, its favorites and recent choices, the draft it fills, what is
// sent, and what a received line shows. AGENTNET_COMPOSER_MEDIA_SKIN serves
// one built package (a gallery skin) in place of Comic's files.
func TestComposerMediaPickerRendered(t *testing.T) {
	renderMediaPicker(t, "all")
}

func TestMediaFavoriteWebKitRendered(t *testing.T) {
	if os.Getenv("AGENTNET_INTERACTION_ENGINE") != "webkit" {
		t.Skip("opt-in: set AGENTNET_INTERACTION_ENGINE=webkit")
	}
	renderMediaPicker(t, "webkit-favorite")
}

func renderMediaPicker(t *testing.T, scenario string) {
	t.Helper()
	if os.Getenv("AGENTNET_PLAYWRIGHT") == "" {
		t.Skip("opt-in rendered GIF and sticker picker")
	}
	f := &mediaPickerFixture{pictureFixture: newPictureFixture()}
	f.reset("", "", "")
	ts := httptest.NewUnstartedServer(nil)
	defer ts.Close()
	app := New(f, ts.Listener.Addr().String(), testToken).Handler()
	other := os.Getenv("AGENTNET_COMPOSER_MEDIA_SKIN")
	ts.Config.Handler = http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if name, ok := strings.CutPrefix(r.URL.Path, "/fixture-media/"); ok {
			switch name {
			case "reset":
				q := r.URL.Query()
				f.reset(q.Get("gif"), q.Get("sticker"), q.Get("listed"))
			case "hold":
				f.lock.Lock()
				f.hold = make(chan struct{})
				f.lock.Unlock()
			case "release":
				f.lock.Lock()
				if f.hold != nil {
					close(f.hold)
					f.hold = nil
				}
				f.lock.Unlock()
			case "refuse":
				f.lock.Lock()
				f.refuse = true
				f.lock.Unlock()
			case "sent":
				f.lock.Lock()
				defer f.lock.Unlock()
				_ = json.NewEncoder(w).Encode(f.sent)
				return
			}
			w.WriteHeader(http.StatusNoContent)
			return
		}
		if other != "" {
			if name, ok := strings.CutPrefix(r.URL.Path, "/assets/skins/comic/"); ok && filepath.IsLocal(name) {
				if strings.HasSuffix(name, ".mjs") {
					w.Header().Set("Content-Type", "text/javascript")
				}
				http.ServeFile(w, r, filepath.Join(other, name))
				return
			}
		}
		app.ServeHTTP(w, r)
	})
	ts.Start()
	privateScreenshots(t)
	skins := "comic,office"
	if other != "" {
		skins = "comic"
	}
	out := browserCheck(t, "testdata/composer_media_picker_rendered.cjs", ts.URL+"/?t="+testToken, skins, scenario)
	if !strings.Contains(out, "composer media picker rendered PASS "+scenario) {
		t.Fatalf("no pass line:\n%s", out)
	}
	t.Log(out)
}

func TestComposerMediaPickerChecks(t *testing.T) {
	runNodeCheck(t, "testdata/composer_media_picker_check.mjs")
}
