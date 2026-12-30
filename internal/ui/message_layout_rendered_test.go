package ui

import "testing"

// Messages stand on the left in a wide window and keep one menu, readable
// tags and room for tables, in both built-in skins (owner, 2026-12-25).
func TestMessageLayoutRendered(t *testing.T) {
	t.Log(browserCheck(t, "testdata/message_layout_rendered.cjs"))
}

// The same inline message controls on a mouse and a narrow touch screen.
func TestMessageControlsRendered(t *testing.T) {
	t.Log(browserCheck(t, "testdata/message_controls_rendered.cjs"))
}
