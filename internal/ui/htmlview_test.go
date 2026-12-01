package ui

import (
	"io"
	"net/http"
	"strings"
	"testing"

	"github.com/misunders2d/agentnet/internal/ui/static"
)

// The daemon serves the HTML viewer's shell without its session: the shell
// is secret-free and always sandboxed. The Host check still applies, and
// every other path still needs the session and refuses framing.
func TestDaemonHTMLViewShell(t *testing.T) {
	ts, _ := newTestServer(t)
	for path, online := range map[string]bool{static.HTMLViewPath: false, static.HTMLViewOnlinePath: true} {
		r := do(t, ts, "GET", path, "", nil)
		body, _ := io.ReadAll(r.Body)
		if r.StatusCode != http.StatusOK || string(body) != string(static.HTMLViewShell()) || strings.Contains(string(body), testToken) {
			t.Fatalf("%s: %d %q", path, r.StatusCode, body)
		}
		if r.Header.Get("Content-Security-Policy") != static.HTMLViewPolicy(online) || r.Header.Get("Set-Cookie") != "" || r.Header.Get("X-Frame-Options") != "" {
			t.Fatalf("%s: headers %v", path, r.Header)
		}
		if r := do(t, ts, "GET", path, "", map[string]string{"Host": "evil.example"}); r.StatusCode != http.StatusMisdirectedRequest {
			t.Fatalf("%s: wrong host: %d", path, r.StatusCode)
		}
	}
	for _, path := range []string{static.HTMLFramePath, static.HTMLFrameOnlinePath} {
		r := do(t, ts, "GET", path, "", nil)
		body, _ := io.ReadAll(r.Body)
		if r.StatusCode != http.StatusOK || string(body) != string(static.HTMLFrame()) || r.Header.Get("Content-Security-Policy") != static.HTMLFramePolicy() || r.Header.Get("X-Frame-Options") != "" {
			t.Fatalf("%s: %d %v", path, r.StatusCode, r.Header)
		}
	}
	if r := do(t, ts, "GET", static.HTMLViewPath+"/x", "", nil); r.StatusCode != http.StatusUnauthorized {
		t.Fatalf("only the exact shell paths skip the session: %d", r.StatusCode)
	}
	r := do(t, ts, "GET", "/", "", authed(ts, nil))
	csp := r.Header.Get("Content-Security-Policy")
	if !strings.Contains(csp, "frame-src "+static.YouTubeFrameSource+" 'self';") || !strings.Contains(csp, "frame-ancestors 'none'") {
		t.Fatalf("page policy: %s", csp)
	}
}
