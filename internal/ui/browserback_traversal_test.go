package ui

import (
	"os/exec"
	"strings"
	"testing"
)

// TestBrowserBackTraversalModel runs the Back guard's traversal contract in
// Node with a modelled browser (testdata/browserback_traversal.cjs): no
// browser is needed, so it runs once, not per engine. The real-browser Back
// cases stay in TestBrowserBackRendered.
func TestBrowserBackTraversalModel(t *testing.T) {
	node, err := exec.LookPath("node")
	if err != nil {
		t.Fatal("node is required to verify the Back traversal contract")
	}
	out, err := exec.CommandContext(t.Context(), node, "testdata/browserback_traversal.cjs").CombinedOutput()
	if err != nil {
		t.Fatalf("%v\n%s", err, out)
	}
	if !strings.Contains(string(out), "browser Back traversal PASS") {
		t.Fatalf("no complete proof of the traversal contract: %s", out)
	}
}
