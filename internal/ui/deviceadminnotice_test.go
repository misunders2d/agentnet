package ui

import (
	"os"
	"os/exec"
	"testing"
)

func TestDeviceAdminNoticeRendered(t *testing.T) {
	if os.Getenv("AGENTNET_PLAYWRIGHT") == "" {
		t.Skip("set AGENTNET_PLAYWRIGHT for rendered device admin notices")
	}
	t.Log(browserCheck(t, "testdata/device_admin_notice_rendered.cjs"))
}

func TestBrowserDeviceAdminNotice(t *testing.T) {
	node, err := exec.LookPath("node")
	if err != nil {
		t.Skip("node is not installed")
	}
	out, err := exec.Command(node, "testdata/device_admin_notice_check.mjs").CombinedOutput()
	if err != nil {
		t.Fatalf("%v\n%s", err, out)
	}
	t.Logf("%s", out)
}
