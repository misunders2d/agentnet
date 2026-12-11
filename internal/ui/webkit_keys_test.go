package ui

import "testing"

// A browser that reads an X25519 key back as null (iPhone: WebKit bugs
// 312279, 328001) joins, reloads and messages with its keys kept wrapped;
// one that keeps them, or kept them before, is unchanged; storage that
// keeps nothing is still refused (testdata/webkit_keys_check.mjs).
func TestBrowserKeysWhereWebKitDropsThem(t *testing.T) {
	runNodeCheck(t, "testdata/webkit_keys_check.mjs")
}
