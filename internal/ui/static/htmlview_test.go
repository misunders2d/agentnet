package static

import (
	"crypto/sha256"
	"encoding/base64"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

// The HTML viewer's shell answers on the relay with its own sandboxed policy,
// unchanged by the relay's policy wrappers, and the relay page may frame it.
func TestRelayHTMLViewShell(t *testing.T) {
	workspace, err := WithConnectOrigins(Relay(), []string{"https://shell.example"})
	if err != nil {
		t.Fatal(err)
	}
	relay := WithGoogleSignIn(workspace)
	for path, online := range map[string]bool{HTMLViewPath: false, HTMLViewOnlinePath: true} {
		r := httptest.NewRecorder()
		relay.ServeHTTP(r, httptest.NewRequest("GET", "https://relay.example"+path, nil))
		if r.Code != http.StatusOK || r.Body.String() != string(HTMLViewShell()) {
			t.Fatalf("%s: %d %q", path, r.Code, r.Body.String())
		}
		checkHTMLViewHeaders(t, path, r.Header(), online)
	}
	for _, path := range []string{HTMLFramePath, HTMLFrameOnlinePath} {
		r := httptest.NewRecorder()
		relay.ServeHTTP(r, httptest.NewRequest("GET", "https://relay.example"+path, nil))
		if r.Code != http.StatusOK || r.Body.String() != string(HTMLFrame()) {
			t.Fatalf("%s: %d %q", path, r.Code, r.Body.String())
		}
		checkHTMLFrameHeaders(t, path, r.Header())
	}
	r := httptest.NewRecorder()
	relay.ServeHTTP(r, httptest.NewRequest("POST", "https://relay.example"+HTMLViewPath, nil))
	if r.Code != http.StatusMethodNotAllowed || !strings.HasPrefix(r.Header().Get("Content-Security-Policy"), "sandbox ") {
		t.Fatalf("POST: %d %q", r.Code, r.Header().Get("Content-Security-Policy"))
	}
	r = httptest.NewRecorder()
	relay.ServeHTTP(r, httptest.NewRequest("GET", "https://relay.example"+HTMLViewPath+"/x", nil))
	if r.Code != http.StatusNotFound || r.Header().Get("X-Frame-Options") != "DENY" {
		t.Fatalf("only the exact shell paths are framable: %d", r.Code)
	}
	r = httptest.NewRecorder()
	relay.ServeHTTP(r, httptest.NewRequest("GET", "https://relay.example/", nil))
	page := r.Header().Get("Content-Security-Policy")
	if !strings.Contains(page, "frame-src https://accounts.google.com/gsi/ "+YouTubeFrameSource+" 'self';") || !strings.Contains(page, "frame-ancestors 'none'") || r.Header().Get("X-Frame-Options") != "DENY" {
		t.Fatalf("page policy: %s", page)
	}
}

func checkHTMLViewHeaders(t *testing.T, path string, h http.Header, online bool) {
	t.Helper()
	csp := h.Get("Content-Security-Policy")
	if csp != HTMLViewPolicy(online) {
		t.Fatalf("%s: policy rewritten: %s", path, csp)
	}
	if !strings.Contains(csp, "; child-src data: blob:;") {
		t.Fatalf("%s: the shell may frame only data:/blob:, online too: %s", path, csp)
	}
	if !strings.HasPrefix(csp, "sandbox allow-scripts allow-forms;") || strings.Contains(csp, "allow-same-origin") || strings.Contains(csp, "allow-popups") || strings.Contains(csp, "allow-top-navigation") {
		t.Fatalf("%s: sandbox: %s", path, csp)
	}
	if strings.Contains(csp, "'self'") != true || !strings.Contains(csp, "frame-ancestors 'self'") || strings.Count(csp, "'self'") != 1 {
		t.Fatalf("%s: only frame-ancestors may name this origin: %s", path, csp)
	}
	if strings.Contains(csp, "https:") != online || strings.Contains(csp, "wss:") != online || strings.Contains(csp, "http:") || strings.Contains(csp, "ws:") || strings.Contains(csp, "*") {
		t.Fatalf("%s: network sources: %s", path, csp)
	}
	sum := sha256.Sum256([]byte(htmlViewBoot))
	boot := "script-src 'sha256-" + base64.StdEncoding.EncodeToString(sum[:]) + "';"
	if strings.Contains(csp, boot) == online || strings.Contains(csp, "'unsafe-inline' 'unsafe-eval'") != online {
		t.Fatalf("%s: offline runs only the shell's bootstrap, online the file's scripts too: %s", path, csp)
	}
	if !strings.Contains(string(HTMLViewShell()), "<script>"+htmlViewBoot+"</script>") {
		t.Fatalf("%s: the hashed bootstrap is not the served one", path)
	}
	if !strings.Contains(csp, "default-src 'none'") || !strings.Contains(csp, "form-action "+map[bool]string{false: "'none'", true: "https:"}[online]) {
		t.Fatalf("%s: defaults: %s", path, csp)
	}
	if h.Get("X-Frame-Options") != "" || h.Get("Content-Type") != "text/html; charset=utf-8" || h.Get("Cache-Control") != "no-store" || h.Get("Referrer-Policy") != "no-referrer" {
		t.Fatalf("%s: headers %v", path, h)
	}
}

// The frame document runs only its own script and frames only this origin:
// unlike the page, its frame policy has no YouTube or Google sign-in source
// that the shell's own navigations could reach.
func checkHTMLFrameHeaders(t *testing.T, path string, h http.Header) {
	t.Helper()
	csp := h.Get("Content-Security-Policy")
	sum := sha256.Sum256([]byte(htmlFrameBoot))
	want := "default-src 'none'; script-src 'sha256-" + base64.StdEncoding.EncodeToString(sum[:]) + "'; child-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'self'"
	if csp != want || csp != HTMLFramePolicy() {
		t.Fatalf("%s: policy %s", path, csp)
	}
	if !strings.Contains(string(HTMLFrame()), "<script>"+htmlFrameBoot+"</script>") {
		t.Fatalf("%s: the hashed script is not the served one", path)
	}
	if h.Get("X-Frame-Options") != "" || h.Get("Content-Type") != "text/html; charset=utf-8" || h.Get("Cache-Control") != "no-store" {
		t.Fatalf("%s: headers %v", path, h)
	}
}
