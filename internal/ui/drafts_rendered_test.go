package ui

import "testing"

func TestComicDraftDestinationsRendered(t *testing.T) {
	t.Setenv("P11_SKINS", "comic")
	t.Setenv("AGENTNET_SCREENSHOTS", t.TempDir())
	t.Setenv("P11_DRAFTS_ONLY", "1")
	t.Log(browserCheck(t, "testdata/chattopics_rendered.cjs"))
}

func TestComicMentionButtonRendered(t *testing.T) {
	t.Setenv("P11_SKINS", "comic")
	t.Setenv("AGENTNET_SCREENSHOTS", t.TempDir())
	t.Setenv("P11_MENTIONS_ONLY", "1")
	t.Log(browserCheck(t, "testdata/chattopics_rendered.cjs"))
}

func TestRemoteStopRendered(t *testing.T) {
	t.Setenv("P11_SKINS", "comic")
	t.Setenv("AGENTNET_SCREENSHOTS", t.TempDir())
	t.Setenv("P11_STOP_ONLY", "1")
	t.Log(browserCheck(t, "testdata/chattopics_rendered.cjs"))
}

func TestRapidRemoteAskFeedbackRendered(t *testing.T) {
	t.Setenv("P11_SKINS", "comic")
	t.Setenv("P11_RAPID_ASK_ONLY", "1")
	t.Setenv("AGENTNET_SCREENSHOTS", privateScreenshots(t))
	t.Log(browserCheck(t, "testdata/chattopics_rendered.cjs"))
}

// The actual Composer in Comic and Office, typed with trusted keys and sent
// while the host holds every send and pushes changes, in long DM, group,
// topic and device chats with kept originals and saved drafts in other
// chats. A keystroke must scan no saved storage; Send must show the pending
// bubble and clear the field, keep the newer draft through success, refusal
// and a lost answer, send a doubled Send once and retry under the same ID.
func TestComposerLatencyRendered(t *testing.T) {
	privateScreenshots(t)
	t.Log(browserCheck(t, "testdata/composer_latency_rendered.cjs"))
}
