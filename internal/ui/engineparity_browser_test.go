package ui

import "testing"

// The browser engine's chat list, scoped changes and group_refs=0 give what
// its full reads give.
func TestBrowserEngineParity(t *testing.T) {
	runNodeCheck(t, "testdata/engine_parity_check.mjs")
}
