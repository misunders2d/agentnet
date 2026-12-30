package ui

import "testing"

// MEL-952: a turn or an end that a newest-first relay brings before its
// invitation and consent waits for them, then counts once; a refusal of an
// ended, wrong or unknown author stays a refusal.
func TestBrowserNewestFirstParticipation(t *testing.T) {
	runNodeCheck(t, "testdata/newest_first_check.mjs")
}

// MEL-952: a page opened again reads its first group rows before the relay
// has named the workspace realm. They wait for it and show once; a removed
// member, a stranger, a wrong epoch, an ended agent and another realm stay
// refused.
func TestBrowserFirstBatchWaitsForRealm(t *testing.T) {
	runNodeCheck(t, "testdata/first_batch_check.mjs")
}

func TestBrowserNotifyReconnect(t *testing.T) {
	runNodeCheck(t, "testdata/notify_reconnect_check.mjs")
}
