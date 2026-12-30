package ui

import "testing"

func TestComposerStashesRendered(t *testing.T) {
	privateScreenshots(t)
	t.Log(browserCheck(t, "testdata/composer_stashes_rendered.cjs"))
}
