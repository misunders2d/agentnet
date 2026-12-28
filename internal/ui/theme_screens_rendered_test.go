package ui

import (
	"os"
	"strings"
	"testing"
)

// Every screen of every theme, light and dark, desktop and phone, is
// readable, whole and evenly spaced (owner, 2026-12-25; the rules are in
// web/CONTRACTS.md, "Theme check"). AGENTNET_THEME_SKINS=id=DIR,... adds
// packages from elsewhere, such as Pulp from agentnet-skins.
func TestThemeScreensRendered(t *testing.T) {
	skins := []string{"office", "comic"}
	for _, extra := range strings.Split(os.Getenv("AGENTNET_THEME_SKINS"), ",") {
		if id, _, ok := strings.Cut(extra, "="); ok {
			skins = append(skins, id)
		}
	}
	for _, skin := range skins {
		for _, theme := range []string{"light", "dark"} {
			t.Run(skin+" "+theme, func(t *testing.T) {
				t.Parallel()
				t.Log(browserCheck(t, "testdata/theme_check.cjs", skin, theme))
			})
		}
	}
}

func TestThemeClockAcrossPagesRendered(t *testing.T) {
	t.Log(browserCheck(t, "testdata/theme_clock_check.cjs"))
}
