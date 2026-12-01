package ui

import (
	"net/http/httptest"
	"os"
	"strings"
	"testing"

	"github.com/misunders2d/agentnet/internal/ui/static"
)

// The compact "In this chat" members list in Comic and Office, at a laptop
// screen (1366x768) and a phone (390x844): one row per agent with its topics
// listed, the Agents heading counting distinct agents, each topic's own
// actions behind the row, and ten agents visible without scrolling.
func TestRoomMembersRendered(t *testing.T) {
	if os.Getenv("AGENTNET_PLAYWRIGHT") == "" {
		t.Skip("set AGENTNET_PLAYWRIGHT for the rendered members list")
	}
	privateScreenshots(t)
	server := httptest.NewServer(static.Skins(""))
	t.Cleanup(server.Close)
	out := browserCheck(t, "testdata/room_members_rendered.cjs", server.URL)
	if !strings.Contains(out, "Room members rendered PASS") {
		t.Fatalf("no pass line:\n%s", out)
	}
	t.Log(out)
}
