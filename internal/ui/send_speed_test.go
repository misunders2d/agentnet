package ui

import (
	"os/exec"
	"strings"
	"testing"
)

// The browser engine's sends: the profile cache, which rosters a send reads
// again, and the live outbox lane (testdata/send_speed_check.mjs).
func TestSendSpeed(t *testing.T) {
	node, err := exec.LookPath("node")
	if err != nil {
		t.Skip("node missing")
	}
	out, err := exec.Command(node, "testdata/send_speed_check.mjs").CombinedOutput()
	if err != nil || !strings.Contains(string(out), "PASS send speed checks") {
		t.Fatalf("%v\n%s", err, out)
	}
}
