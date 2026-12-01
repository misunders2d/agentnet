package ui

import (
	"context"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"strings"
	"testing"

	"github.com/misunders2d/agentnet/internal/client"
	"github.com/misunders2d/agentnet/internal/protocol"
)

// The chat list's search finds a message, not just a chat (owner request
// 2026-12-01: "find a youtube link that I posted yesterday"). In the real
// skins over a real daemon: type "youtube", see both messages that say it,
// narrow to Links, then click (and press Enter on) the link to open the
// chat at that message, far above the newest ones; a hit in a named topic
// opens that topic at it. Comic and Office, wide and phone width.
func TestSearchMessagesRendered(t *testing.T) {
	if os.Getenv("AGENTNET_PLAYWRIGHT") == "" {
		t.Skip("opt-in: set AGENTNET_PLAYWRIGHT to an installed playwright-core")
	}
	node, err := exec.LookPath("node")
	if err != nil {
		t.Fatal(err)
	}
	alice, _, _, dm, _, _ := liveGuestWorld(t)
	live := NewLive(alice)
	ctx := context.Background()
	send := func(body string, topic ...string) string {
		t.Helper()
		sent, err := alice.SendConv(ctx, dm, client.ConvOutgoing{Body: body, Topic: strings.Join(topic, "")})
		if err != nil {
			t.Fatal(err)
		}
		v, err := live.DM(dm)
		if err != nil {
			t.Fatal(err)
		}
		for _, m := range v.Messages {
			if m.LID == sent.LID {
				return m.ID
			}
		}
		t.Fatal("sent message not shown")
		return ""
	}
	topic := send("Friday recap for the dock team", protocol.NewID()) // a named topic, opened at its message
	link := send("Here is the clip from yesterday https://www.youtube.com/watch?v=dQw4w9WgXcQ")
	for i := range 60 {
		send(fmt.Sprintf("Shipment note %d: pallets for dock %d are labelled", i, i%4+1))
	}
	plain := send("I will watch it on youtube tonight")
	var s *Server
	ts := httptest.NewUnstartedServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { s.Handler().ServeHTTP(w, r) }))
	t.Cleanup(ts.Close)
	s = New(live, ts.Listener.Addr().String(), testToken) // before the server starts: the browser is another process
	ts.Start()
	cmd := exec.Command(node, "testdata/search_rendered.cjs")
	cmd.Env = append(os.Environ(), "SEARCH_URL="+ts.URL+"/?t="+testToken, "SEARCH_LINK="+link, "SEARCH_PLAIN="+plain, "SEARCH_TOPIC="+topic)
	out, err := cmd.CombinedOutput()
	if err != nil || !strings.Contains(string(out), "search rendered PASS") {
		t.Fatalf("%v\n%s", err, out)
	}
	t.Logf("%s", out)
}
