package ui

import (
	"os"
	"os/exec"
	"strings"
	"testing"
)

// TestTrustPermissionRendered: a confirmed permission change (Permissions and
// a device chat's header), the service-or-bot choice and a held-back archive
// show saving at input while the write is held; a permission stays saving
// until the saved grants are read back; a refusal restores the control with
// its reason; one request per input; unrelated controls keep responding.
func TestTrustPermissionRendered(t *testing.T) {
	if os.Getenv("AGENTNET_PLAYWRIGHT") == "" {
		t.Skip("set AGENTNET_PLAYWRIGHT for rendered trust and permission checks")
	}
	output, err := exec.CommandContext(t.Context(), "node", "testdata/trust_permission_rendered.cjs").CombinedOutput()
	if err != nil || !strings.Contains(string(output), "Trust permission PASS") {
		t.Fatalf("rendered trust and permission feedback: %v\n%s", err, output)
	}
	t.Log(string(output))
}
