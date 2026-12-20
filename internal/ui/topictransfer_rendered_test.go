package ui

import (
	"os"
	"strings"
	"testing"
)

func TestTopicTransferComicRendered(t *testing.T) {
	if os.Getenv("AGENTNET_SCREENSHOTS") == "" {
		t.Setenv("AGENTNET_SCREENSHOTS", t.TempDir())
	}
	out := browserCheck(t, "testdata/topictransfer_rendered.cjs")
	if strings.Count(out, "TOPIC TRANSFER RENDERED PASS ") != 6 {
		t.Fatalf("missing topic continuation surfaces:\n%s", out)
	}
	t.Log(out)
}

// Held and failing reads/writes in Comic and Office at phone width: each tap's
// local change shows at once, and late answers never revive replaced state.
func TestTopicTransferSlowRendered(t *testing.T) {
	t.Setenv("AGENTNET_TRANSFER_SLOW", "1")
	if os.Getenv("AGENTNET_SCREENSHOTS") == "" {
		t.Setenv("AGENTNET_SCREENSHOTS", t.TempDir())
	}
	out := browserCheck(t, "testdata/topictransfer_rendered.cjs")
	if strings.Count(out, "TOPIC TRANSFER SLOW PASS ") != 6 {
		t.Fatalf("missing slow topic continuation combinations:\n%s", out)
	}
	t.Log(out)
}
