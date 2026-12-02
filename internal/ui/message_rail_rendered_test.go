package ui

import (
	"os"
	"os/exec"
	"strings"
	"testing"
)

// TestMessageRailRendered runs the message rail (T3 Code's timeline minimap)
// in the packaged Comic and Office skins: a DM, a group and an agent chat,
// normal and 10x history, 1440 and 390 CSS px, hover, click, keyboard and
// the under-1100 ms local-feedback bound.
func TestMessageRailRendered(t *testing.T) {
	if os.Getenv("AGENTNET_PLAYWRIGHT") == "" {
		t.Skip("opt-in: set AGENTNET_PLAYWRIGHT")
	}
	cmd := exec.CommandContext(t.Context(), "node", "testdata/message_rail_rendered.cjs")
	cmd.Env = os.Environ()
	if os.Getenv("AGENTNET_SCREENSHOTS") == "" {
		cmd.Env = append(cmd.Env, "AGENTNET_SCREENSHOTS="+t.TempDir())
	}
	out, err := cmd.CombinedOutput()
	if err != nil {
		t.Fatalf("%v\n%s", err, out)
	}
	if !strings.Contains(string(out), "message rail PASS 8") {
		t.Fatalf("incomplete rail proof:\n%s", out)
	}
	t.Log(string(out))
}
