package ui

import "testing"

func TestBrowserCatchupFeedbackRealIndexedDB(t *testing.T) {
	testOwnDeviceModuleIndexedDB(t, "catchup_feedback_check.mjs", "catchupFeedbackResult")
}

func TestBrowserEarlierHistoryRetryFeedbackRealIndexedDB(t *testing.T) {
	testOwnDeviceModuleIndexedDB(t, "historypages_check.mjs", "earlierHistoryFeedbackResult")
}
