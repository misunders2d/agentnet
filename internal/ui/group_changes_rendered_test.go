package ui

import (
	"net/http/httptest"
	"os"
	"strings"
	"testing"

	"github.com/misunders2d/agentnet/internal/ui/static"
)

func TestGroupChangesRendered(t *testing.T) {
	if os.Getenv("AGENTNET_PLAYWRIGHT") == "" {
		t.Skip("set AGENTNET_PLAYWRIGHT for rendered group changes")
	}
	t.Log(browserCheck(t, "testdata/group_changes_rendered.cjs"))
}

func TestAgentDismissalsRendered(t *testing.T) {
	if os.Getenv("AGENTNET_PLAYWRIGHT") == "" {
		t.Skip("set AGENTNET_PLAYWRIGHT for rendered agent dismissals")
	}
	t.Log(browserCheck(t, "testdata/agent_dismissal_rendered.cjs"))
}

func TestPastAgentsRendered(t *testing.T) {
	if os.Getenv("AGENTNET_PLAYWRIGHT") == "" {
		t.Skip("set AGENTNET_PLAYWRIGHT for the rendered past agents panel")
	}
	privateScreenshots(t)
	server := httptest.NewServer(static.Skins(""))
	t.Cleanup(server.Close)
	out := browserCheck(t, "testdata/past_agents_rendered.cjs", server.URL)
	if !strings.Contains(out, "Past agents rendered PASS") {
		t.Fatalf("no pass line:\n%s", out)
	}
	t.Log(out)
}

func TestServiceRowsRendered(t *testing.T) {
	if os.Getenv("AGENTNET_PLAYWRIGHT") == "" {
		t.Skip("set AGENTNET_PLAYWRIGHT for rendered service rows")
	}
	t.Log(browserCheck(t, "testdata/service_rows_rendered.cjs"))
}

// Owner decision A (2026-11-30): "Ask relay admin" for a group with no admin
// left, and a relay admin's Make admin / Decline on Approvals.
func TestGroupAdminAskRendered(t *testing.T) {
	if os.Getenv("AGENTNET_PLAYWRIGHT") == "" {
		t.Skip("set AGENTNET_PLAYWRIGHT for rendered group admin requests")
	}
	t.Log(browserCheck(t, "testdata/group_admin_ask_rendered.cjs"))
}
