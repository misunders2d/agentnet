package ui

import (
	"strings"
	"testing"
)

// The page itself stays still on every main tab and Settings section, in both
// bundled skins, whatever control takes the focus.
func TestPageFixedRendered(t *testing.T) {
	out := browserCheck(t, "testdata/page_fixed_rendered.cjs", demoPage(t, ""))
	if !strings.Contains(out, "PAGE FIXED PASS") {
		t.Fatalf("incomplete page check\n%s", out)
	}
	t.Log(out)
}
