package ui

import "testing"

func TestStorageCacheFeedbackRendered(t *testing.T) {
	t.Log(browserCheck(t, "testdata/storage_cache_feedback_rendered.cjs", demoPage(t, "")))
}
