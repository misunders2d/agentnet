package ui

import (
	"bytes"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/misunders2d/agentnet/internal/protocol"
)

// youtubeSendFixture has a person DM and a "My agents" group with one
// active agents, and records what each send carried (MEL-866 follow-up).
type youtubeSendFixture struct {
	*pictureFixture
	mu     sync.Mutex
	staged map[string]bool
	sends  []map[string]any
}

const youtubeSendGroup = "my-agents-group"

func (f *youtubeSendFixture) group() (DMSummary, DMThread) {
	me := PersonView{Person: "alice", Label: "Alice", Address: "alice/laptop", State: "self"}
	host := me
	agent := func(pid, id string) AgentView {
		return AgentView{PID: strings.Repeat(pid, 32), AgentID: strings.Repeat(id, 32), State: "active", StateText: "Ready",
			Host: host, HostHere: true, Inviter: me, Shared: []string{}, TasksFrom: []PersonView{me}, Invited: f.now(), CanAsk: true, CanDismiss: true, Member: true}
	}
	members := []GroupMemberView{{PersonView: me, Admin: true}}
	sum := DMSummary{ID: youtubeSendGroup, Kind: "group", Title: "My agents", Peer: me, Members: members, Created: f.now(), LastAt: f.now(), Count: 0}
	return sum, DMThread{ID: youtubeSendGroup, Kind: "group", Title: "My agents", Role: "admin", Peer: me, Members: members, Created: f.now(), Mine: true,
		Messages: []DMMessage{}, Agents: []AgentView{agent("9", "8"), agent("7", "6")}}
}

func (f *youtubeSendFixture) Overview() (Overview, error) {
	o, err := f.pictureFixture.Overview()
	sum, _ := f.group()
	o.DMs = append(o.DMs, sum)
	return o, err
}

func (f *youtubeSendFixture) DM(id string) (DMThread, error) {
	if id == youtubeSendGroup {
		_, t := f.group()
		return t, nil
	}
	return f.pictureFixture.DM(id)
}

func (f *youtubeSendFixture) StageFile(name string, r io.Reader) (string, error) {
	data, err := io.ReadAll(r)
	if err != nil || name != youtubeFixtureName || !bytes.Contains(data, []byte(youtubeFixtureTitle)) {
		return "", ErrRefused
	}
	id := protocol.NewID()
	f.mu.Lock()
	defer f.mu.Unlock()
	f.staged[id] = true
	return id, nil
}

func (f *youtubeSendFixture) DiscardFiles(ids []string) {
	f.mu.Lock()
	defer f.mu.Unlock()
	for _, id := range ids {
		delete(f.staged, id)
	}
}

func (f *youtubeSendFixture) record(route, id, pid, body, preview, replyTo, topic string) Sent {
	// Hold the durable reply so the test sees the local pending row.
	time.Sleep(300 * time.Millisecond)
	f.mu.Lock()
	defer f.mu.Unlock()
	attached := preview != "" && f.staged[preview]
	delete(f.staged, preview)
	f.sends = append(f.sends, map[string]any{"route": route, "id": id, "pid": pid, "body": body, "preview": attached, "reply_to": replyTo, "topic": topic, "at": time.Now().UnixMilli()})
	return Sent{ID: id, LID: id, State: "delivered"}
}

func (f *youtubeSendFixture) SendDM(d DMDraft) (Sent, error) {
	return f.record("dm", d.ID, "", d.Body, d.PreviewFile, d.ReplyTo, d.Topic), nil
}

func (f *youtubeSendFixture) AskAgent(d AgentAsk) (Sent, error) {
	return f.record("ask", d.ID, d.PID, d.Body, d.PreviewFile, d.ReplyTo, d.Topic), nil
}

func (f *youtubeSendFixture) InviteAgent(AgentInvite) (AgentView, error) {
	return AgentView{}, ErrRefused
}
func (f *youtubeSendFixture) DecideAgent(string, bool) (AgentView, error) {
	return AgentView{}, ErrRefused
}
func (f *youtubeSendFixture) DismissAgent(string) (AgentView, error) { return AgentView{}, ErrRefused }

// TestYouTubePreviewSendRendered: Send right after pasting a link shows the
// message at once and still sends it with its preview, in a person DM, a
// group, to an agent, as a reply and in a new topic; a slow, failing or blocked lookup never delays the
// message past the bound, never loses it and never reorders later sends.
func TestYouTubePreviewSendRendered(t *testing.T) {
	t.Setenv("AGENTNET_TEST_FRESH_SKIN", "1")
	f := &youtubeSendFixture{pictureFixture: newPictureFixture(), staged: map[string]bool{}}
	thumbnail := youtubeFixtureJPEG(t, false)
	ts := httptest.NewUnstartedServer(nil)
	defer ts.Close()
	handler := New(f, ts.Listener.Addr().String(), testToken).Handler()
	ts.Config.Handler = http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/fixture-youtube/thumbnail":
			w.Header().Set("Content-Type", "image/jpeg")
			w.Write(thumbnail)
		case "/fixture-youtube/reset":
			f.mu.Lock()
			defer f.mu.Unlock()
			f.sends = nil
			w.WriteHeader(http.StatusNoContent)
		case "/fixture-youtube/sends":
			f.mu.Lock()
			defer f.mu.Unlock()
			json.NewEncoder(w).Encode(f.sends)
		default:
			handler.ServeHTTP(w, r)
		}
	})
	ts.Start()
	t.Log(browserCheck(t, "testdata/youtube_send_rendered.cjs", ts.URL+"/?t="+testToken))
}
