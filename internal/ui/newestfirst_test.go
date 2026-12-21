package ui

import "testing"

// MEL-952: a turn or an end that a newest-first relay brings before its
// invitation and consent waits for them, then counts once; a refusal of an
// ended, wrong or unknown author stays a refusal.
func TestBrowserNewestFirstParticipation(t *testing.T) {
	runNodeCheck(t, "testdata/newest_first_check.mjs")
}
