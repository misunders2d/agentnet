package ui

import (
	"os"
	"testing"
)

func TestMEL930NeedsYouModel(t *testing.T) {
	runNodeCheck(t, "testdata/mel930_needs_you_check.mjs")
}

func TestMEL930NeedsYouRendered(t *testing.T) {
	if os.Getenv("AGENTNET_PLAYWRIGHT") == "" {
		t.Skip("set AGENTNET_PLAYWRIGHT for rendered MEL-930 needs-you checks")
	}
	t.Log(browserCheck(t, "testdata/mel930_needs_you_rendered.cjs"))
}
