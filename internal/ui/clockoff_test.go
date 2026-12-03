package ui

import (
	"net/http"
	"net/http/httptest"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/misunders2d/agentnet/internal/client"
	"github.com/misunders2d/agentnet/internal/protocol"
)

// The Hub refusing a device's time reads as plain words on desktop and
// Android (linkWords) and in the browser (engine.mjs), never a raw HTTP
// error (MEL-885).
func TestClockOffWords(t *testing.T) {
	r := httptest.NewRequest("POST", "/v1/person/device-invite", nil)
	r.Header.Set(protocol.HeaderTime, strconv.FormatInt(time.Now().Add(-protocol.ClockSkew-time.Minute).Unix(), 10))
	r.Header.Set(protocol.HeaderNonce, strings.Repeat("n", 32))
	_, skew := protocol.ReadSignedRequest(r, nil)
	if skew == nil {
		t.Fatal("a stale request time was accepted")
	}
	expiry := "a device invite needs an offer id and an expiry within 10 minutes" // hub/persons.go
	for _, he := range []*client.HubError{{Status: http.StatusUnauthorized, Msg: skew.Error()}, {Status: http.StatusBadRequest, Msg: expiry}} {
		if got := linkWords(he); got != clockOffWords {
			t.Fatalf("linkWords(%v) = %q", he, got)
		}
	}
	if got := linkWords(&client.HubError{Status: http.StatusBadRequest, Msg: "something else"}); got == clockOffWords {
		t.Fatal("an unrelated refusal reads as a clock fault")
	}
	node, err := exec.LookPath("node")
	if err != nil {
		t.Skip("node is not installed")
	}
	engine, _ := filepath.Abs(filepath.Join("static", "engine.mjs"))
	script := `import assert from 'node:assert/strict';const e=await import(` + marshal(t, "file://"+engine) + `);` +
		`assert.equal(e.clockOffWords,` + marshal(t, clockOffWords) + `);` +
		`assert.ok(e.clockOff(new e.HubError(401,"",` + marshal(t, skew.Error()) + `)));` +
		`assert.ok(e.clockOff(new e.HubError(400,"",` + marshal(t, expiry) + `)));` +
		`assert.ok(!e.clockOff(new e.HubError(400,"","something else")));`
	if out, err := exec.Command(node, "--input-type=module", "-e", script).CombinedOutput(); err != nil {
		t.Fatalf("engine.mjs: %v\n%s", err, out)
	}
}
