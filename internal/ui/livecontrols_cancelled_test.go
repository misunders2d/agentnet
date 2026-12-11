package ui

import (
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

// cancelControls is a provider whose deletion of id "queued" discarded an
// unsent queued send; any other id retracts a sent message.
type cancelControls struct{ Provider }

func (cancelControls) React(ControlAction) (string, error)       { return "", nil }
func (cancelControls) EditMessage(ControlAction) (string, error) { return "", nil }
func (c cancelControls) DeleteMessage(x ControlAction) (string, error) {
	note, _, err := c.DeleteMessageResult(x)
	return note, err
}
func (cancelControls) DeleteMessageResult(x ControlAction) (string, bool, error) {
	if x.ID == "queued" {
		return "Deleted before sending.", true, nil
	}
	return "Deleted here.", false, nil
}

// v0.11.28 review P1: POST /api/message/delete tells the page when the
// deletion cancelled a queued send before it was sent ({cancelled: true}),
// so it retires the pending row and draft at once; a retraction of a sent
// message has no such field.
func TestLiveControlDeleteReportsCancelled(t *testing.T) {
	var s *Server
	ts := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { s.Handler().ServeHTTP(w, r) }))
	t.Cleanup(ts.Close)
	s = New(cancelControls{NewFixture(time.Now)}, strings.TrimPrefix(ts.URL, "http://"), testToken)
	for _, c := range []struct {
		id        string
		cancelled bool
	}{{"queued", true}, {"stored", false}} {
		r := do(t, ts, "POST", "/api/message/delete", `{"conv":"","id":"`+c.id+`","dir":"out"}`, post(ts))
		body, _ := io.ReadAll(r.Body)
		r.Body.Close()
		var got map[string]any
		if r.StatusCode != http.StatusOK || json.Unmarshal(body, &got) != nil {
			t.Fatalf("%s: %d %s", c.id, r.StatusCode, body)
		}
		v, present := got["cancelled"]
		if c.cancelled && v != true || !c.cancelled && present || got["note"] == "" {
			t.Fatalf("%s: %s", c.id, body)
		}
	}
	// The real provider: a queued send deleted before it is stored is
	// cancelled; the same control on a stored message is a retraction.
	bob, live, hub, conv, _ := queuedSendWorld(t)
	release := make(chan struct{})
	var once sync.Once
	free := func() { once.Do(func() { hub.SetHold(nil); close(release) }) }
	defer free()
	hub.SetHold(func(r *http.Request) {
		if r.Header.Get(protocol.HeaderAgent) == bob.Address && (strings.HasPrefix(r.URL.Path, "/v1/persons/") || r.URL.Path == "/v1/stream") {
			<-release
		}
	})
	bob.NetworkChanged() // these sends stall on their roster GET
	doomed, kept := protocol.NewID(), protocol.NewID()
	for _, id := range []string{doomed, kept} {
		if sent, err := live.SendDM(DMDraft{ID: id, Conv: conv, Body: "body " + id}); err != nil || sent.State != "queued" {
			t.Fatalf("send: %+v %v", sent, err)
		}
	}
	if _, cancelled, err := live.DeleteMessageResult(ControlAction{Conv: conv, ID: doomed, Dir: "out"}); err != nil || !cancelled {
		t.Fatalf("delete before sending: cancelled=%v %v", cancelled, err)
	}
	// Repeating exact cancellation after a lost HTTP response is idempotent
	// (returns cancelled=true instead of ErrNoMessage) so the UI can retire
	// the optimistic Sending… row and draft.
	if _, cancelled, err := live.DeleteMessageResult(ControlAction{Conv: conv, ID: doomed, Dir: "out"}); err != nil || !cancelled {
		t.Fatalf("repeat delete of already-cancelled queued send: cancelled=%v %v", cancelled, err)
	}
	free()
	storedSend(t, live, conv, Sent{LID: kept, ID: kept})
	if note, cancelled, err := live.DeleteMessageResult(ControlAction{Conv: conv, ID: kept, Dir: "out"}); err != nil || cancelled || !strings.HasPrefix(note, "Deleted here.") {
		t.Fatalf("delete of a stored message: %q cancelled=%v %v", note, cancelled, err)
	}
	if c, _ := bob.SentCopies(doomed); len(c) != 0 {
		t.Fatal("a cancelled message was sent")
	}
}
