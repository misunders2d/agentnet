package ui

import (
	"os"
	"os/exec"
	"strings"
	"testing"
)

func TestEditAttachmentsRendered(t *testing.T) {
	if os.Getenv("AGENTNET_PLAYWRIGHT") == "" {
		t.Skip("set AGENTNET_PLAYWRIGHT for rendered attachment-edit checks")
	}
	cmd := exec.CommandContext(t.Context(), "node", "testdata/edit_attachments_rendered.cjs")
	output, err := cmd.CombinedOutput()
	if err != nil || !strings.Contains(string(output), "edit attachments rendered PASS") {
		t.Fatalf("rendered attachment edit: %v\n%s", err, output)
	}
	t.Log(string(output))
}
