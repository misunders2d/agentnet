package ui

import (
	"os"
	"os/exec"
	"strings"
	"testing"
)

// TestInstantFeedbackRendered: a chat's Mute notifications and an agent's Use
// as default change on screen at input while the write is held; one mute
// request per chat runs at a time in input order; a stale overview cannot
// undo a pending choice; a failure restores the current state and says why.
// Review's unread row shows Opening… at input while the chat's read is held.
func TestInstantFeedbackRendered(t *testing.T) {
	if os.Getenv("AGENTNET_PLAYWRIGHT") == "" {
		t.Skip("set AGENTNET_PLAYWRIGHT for rendered instant-feedback checks")
	}
	output, err := exec.CommandContext(t.Context(), "node", "testdata/instant_feedback_rendered.cjs").CombinedOutput()
	if err != nil || !strings.Contains(string(output), "Instant feedback PASS") {
		t.Fatalf("rendered instant feedback: %v\n%s", err, output)
	}
	t.Log(string(output))
}
