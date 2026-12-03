package ui

import (
	"net/http/httptest"
	"strings"
	"testing"
)

// A history share made before MEL-838, exactly as client/historycontribution.go wrote it.
var forwardedBody = "Shared by bob/desk at 2026-11-26T18:00:00Z · quoted context from another chat.\n\n" +
	"Original speakers and times below are attributed by the person sharing this snapshot. Source tasks and permissions stay in the source chat.\n" +
	"\n1. Sergey (admin/linux-laptop) — 2026-11-26T17:28:41Z\n\n> Ship the forward look\n\n[Open source message](agentnet:message/" + strings.Repeat("a", 32) + "?conv=" + strings.Repeat("c", 64) + ")\n" +
	"\n2. bob/desk — 2026-11-26T17:29:00Z\n\n> On it\n\n[Open source message](agentnet:message/" + strings.Repeat("b", 32) + "?conv=" + strings.Repeat("c", 64) + ")\n" +
	"\nReply to selected item 1.\n"

type forwardedFixture struct{ *pictureFixture }

func (f forwardedFixture) DM(id string) (DMThread, error) {
	t, err := f.pictureFixture.DM(id)
	t.Messages = append(t.Messages, DMMessage{ID: "forwarded-message", LID: "forwarded-message", Dir: "in", From: "bob/desk", Kind: KindMessage, Body: forwardedBody, At: f.now(), State: "received"})
	return t, err
}

// TestForwardedRendered: a message shared from another chat shows as a
// Telegram-style forward in every bundled skin (MEL-838).
func TestForwardedRendered(t *testing.T) {
	ts := httptest.NewUnstartedServer(nil)
	defer ts.Close()
	ts.Config.Handler = New(forwardedFixture{newPictureFixture()}, ts.Listener.Addr().String(), testToken).Handler()
	ts.Start()
	t.Log(browserCheck(t, "testdata/forwarded_rendered.cjs", ts.URL+"/?t="+testToken))
}
