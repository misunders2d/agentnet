package ui

import (
	"os/exec"
	"testing"
)

func TestDriveBrowserProvider(t *testing.T) {
	node, e := exec.LookPath("node")
	if e != nil {
		t.Skip("node unavailable")
	}
	out, e := exec.Command(node, "testdata/drivespace_check.mjs").CombinedOutput()
	if e != nil {
		t.Fatalf("%v\n%s", e, out)
	}
}

// TestDriveSpaceConsentSurvivesRefresh: a background status refresh keeps the
// shared Project Space widget's open consent link until connected (MEL-893).
func TestDriveSpaceConsentSurvivesRefresh(t *testing.T) {
	runNodeCheck(t, "testdata/drivespace_consent_check.mjs")
}

