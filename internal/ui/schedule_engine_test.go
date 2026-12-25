package ui

import "testing"

// Real signed ordinary routes and source-driven storage/timer races. No model,
// live infrastructure or rendered browser is used by this focused check.
func TestBrowserScheduledSendCore(t *testing.T) {
	runNodeCheck(t, "testdata/schedule_engine_check.mjs")
}

// The same for messages the relay holds, with a stand-in for the relay's side.
func TestBrowserHeldSchedule(t *testing.T) {
	runNodeCheck(t, "testdata/heldschedule_engine_check.mjs")
}
