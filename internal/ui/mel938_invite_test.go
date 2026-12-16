package ui

import (
	"os"
	"testing"
)

func TestMEL938InviteScopeModel(t *testing.T) {
	runNodeCheck(t, "testdata/mel938_invite_scope_check.mjs")
}

func TestMEL938InviteRendered(t *testing.T) {
	if os.Getenv("AGENTNET_PLAYWRIGHT") == "" {
		t.Skip("set AGENTNET_PLAYWRIGHT for rendered MEL-938 invite checks")
	}
	t.Log(browserCheck(t, "testdata/mel938_invite_rendered.cjs"))
}
