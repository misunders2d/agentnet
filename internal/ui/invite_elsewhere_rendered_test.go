package ui

import (
	"os"
	"testing"
)

// MEL-864: an invitation for your agent on another of your devices is
// decided from this one (testdata/invite_elsewhere_rendered.cjs).
func TestInviteElsewhereRendered(t *testing.T) {
	if os.Getenv("AGENTNET_PLAYWRIGHT") == "" {
		t.Skip("set AGENTNET_PLAYWRIGHT for the rendered invitation decided from another own device")
	}
	t.Log(browserCheck(t, "testdata/invite_elsewhere_rendered.cjs"))
}
