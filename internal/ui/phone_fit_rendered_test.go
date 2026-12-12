package ui

import "testing"

// MEL-887: a phone group chat (an agent, several topics, group links) and a
// person chat in Comic and Office, at 320 and 412 px portrait and landscape
// and at 1x and 2x system text: every header action stays on screen
// with a 44 px target, the topic chips keep 44 px targets, no row clips its
// text, tapping the message field changes no layout around it (the topic
// chips used to reorder as the keyboard opened), and with the keyboard up
// the field keeps its focus and draft above it. Opt-in, as browserCheck.
func TestPhoneFitRendered(t *testing.T) {
	privateScreenshots(t)
	t.Log(browserCheck(t, "testdata/phone_fit_rendered.cjs"))
}

// MEL-914: topic-scoped links in the Links sheet, Comic and Office, desktop
// and phone: Main and other topics never show a topic's own links, scope is
// explicit (this topic by default, or the whole group) and a save sends only
// that scope. Opt-in, as browserCheck.
func TestTopicLinksRendered(t *testing.T) {
	privateScreenshots(t)
	t.Log(browserCheck(t, "testdata/topic_links_rendered.cjs"))
}
