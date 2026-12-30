package ui

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
	"time"

	"github.com/misunders2d/agentnet/internal/client"
)

func TestAgentInstallGuidance(t *testing.T) {
	vendors := map[string]string{"agy": "antigravity.google", "claude": "code.claude.com", "codex": "learn.chatgpt.com", "omp": "github.com", "pi": "pi.dev"}
	for system, label := range map[string]string{"windows": "Windows", "darwin": "macOS", "linux": "Linux"} {
		for _, name := range client.HarnessNames() {
			link := harnessInstall(system, name, false)
			if link == nil || link.OS != label {
				t.Fatalf("%s %s: %+v", system, name, link)
			}
			u, err := url.Parse(link.URL)
			if err != nil || u.Scheme != "https" || u.Host != vendors[name] || u.User != nil || u.Path == "" {
				t.Fatalf("%s: %v", name, link)
			}
			if harnessInstall(system, name, true) != nil {
				t.Fatalf("offered installed %s", name)
			}
		}
	}
	if harnessInstall("android", "codex", false) != nil || harnessInstall("linux", "unknown", false) != nil {
		t.Fatal("invented guidance")
	}
	live := &Live{}
	live.SetAssistantSetup(func(context.Context, AssistantSetupRequest) (AssistantSetupView, error) {
		return AssistantSetupView{Local: true, Harnesses: []AssistantSetupHarness{{ID: "agy", State: "unsupported"}, {ID: "pi", Detected: true}}}, nil
	})
	view, err := live.AssistantSetup(t.Context(), AssistantSetupRequest{})
	if err != nil || view.Harnesses[0].Install == nil || view.Harnesses[1].Install != nil {
		t.Fatalf("setup: %+v %v", view, err)
	}
	// Start with an isolated daemon PATH. A new directory created by an
	// installer isn't visible until the daemon inherits the updated PATH.
	bin := t.TempDir()
	t.Setenv("PATH", bin)
	check := func(found bool) {
		t.Helper()
		for _, h := range catalogHarnesses() {
			if h.Name == "codex" {
				if h.Found != found || (h.Install == nil) != found {
					t.Fatalf("found=%v, guidance=%v", h.Found, h.Install)
				}
				return
			}
		}
		t.Fatal("codex missing from catalog")
	}
	check(false)
	added := t.TempDir()
	writeUIHarnessStub(t, added, "codex", "#!/bin/sh\nexit 1\n", "exit /b 1\r\n")
	check(false)
	t.Setenv("PATH", bin+string(os.PathListSeparator)+added)
	check(true)
	// A new binary in an existing PATH directory needs only a recheck.
	t.Setenv("PATH", bin)
	check(false)
	writeUIHarnessStub(t, bin, "codex", "#!/bin/sh\nexit 1\n", "exit /b 1\r\n")
	check(true)
}

func TestAgentFolderCreation(t *testing.T) {
	parent := t.TempDir()
	const origin = "http://127.0.0.1:12345"
	live := &Live{}
	handler := New(live, "127.0.0.1:12345", testToken).Handler()
	post := func(h http.Handler, body, from, cookie string, want int) string {
		t.Helper()
		req := httptest.NewRequest("POST", origin+"/api/folders", strings.NewReader(body))
		req.Header.Set("Content-Type", "application/json")
		req.Header.Set("Origin", from)
		if cookie != "" {
			req.Header.Set("Cookie", cookieName+"="+cookie)
		}
		res := httptest.NewRecorder()
		h.ServeHTTP(res, req)
		if res.Code != want {
			t.Fatalf("%d, want %d: %s", res.Code, want, res.Body.String())
		}
		return res.Body.String()
	}
	request := func(path, name string) string {
		b, _ := json.Marshal(map[string]string{"path": path, "name": name})
		return string(b)
	}
	first := request(parent, "Project №1")
	post(handler, first, origin, "", 401)
	post(handler, first, "https://other.example", testToken, 403)
	post(handler, strings.TrimSuffix(first, "}")+`,"overwrite":true}`, origin, testToken, 400)
	post(handler, first+"{}", origin, testToken, 400)
	post(New(NewFixture(time.Now), "127.0.0.1:12345", testToken).Handler(), first, origin, testToken, 409)
	for _, name := range []string{"", " ", ".", "..", ".hidden", "../escape", "a/b", `a\b`, `C:\drive`, "a:b", "trail.", "space ", "line\nbreak", "zero\x00byte"} {
		post(handler, request(parent, name), origin, testToken, 409)
	}
	for _, bad := range []string{"", "relative", parent + string(filepath.Separator) + "..", filepath.Join(parent, "missing")} {
		post(handler, request(bad, "child"), origin, testToken, 409)
	}
	if entries, err := os.ReadDir(parent); err != nil || len(entries) != 0 {
		t.Fatalf("unexpected creation %v %v", entries, err)
	}
	path := parent
	for _, name := range []string{"Project №1", "Nested"} {
		listing, err := live.Folders(path)
		if err != nil || !listing.CanCreate {
			t.Fatalf("listing %v %v", listing, err)
		}
		body := request(listing.Path, name)
		var child FolderView
		if err := json.Unmarshal([]byte(post(handler, body, origin, testToken, 200)), &child); err != nil {
			t.Fatal(err)
		}
		if child.Name != name || child.Path != filepath.Join(path, name) {
			t.Fatal(child)
		}
		if err := os.WriteFile(filepath.Join(child.Path, "keep"), []byte("kept"), 0600); err != nil {
			t.Fatal(err)
		}
		if msg := post(handler, body, origin, testToken, 409); !strings.Contains(msg, "already exists") {
			t.Fatal(msg)
		}
		if _, err := live.CreateFolder(child.Path, "keep"); err == nil || !strings.Contains(err.Error(), "already exists") {
			t.Fatal(err)
		}
		if data, err := os.ReadFile(filepath.Join(child.Path, "keep")); err != nil || string(data) != "kept" {
			t.Fatal("overwrote existing item")
		}
		path = child.Path
	}
	if runtime.GOOS != "windows" {
		if err := os.Symlink(t.TempDir(), filepath.Join(parent, "link")); err != nil {
			t.Fatal(err)
		}
		if _, err := live.CreateFolder(parent, "link"); err == nil {
			t.Fatal("replaced link")
		}
		if os.Geteuid() != 0 {
			if err := os.Chmod(path, 0500); err != nil {
				t.Fatal(err)
			}
			defer os.Chmod(path, 0700)
			if _, err := live.CreateFolder(path, "forbidden"); err == nil || !strings.Contains(err.Error(), "permission") {
				t.Fatalf("read-only parent: %v", err)
			}
		}
	}
	if !strings.Contains(folderError(&os.PathError{Op: "mkdir", Err: os.ErrPermission}).Error(), "permission") {
		t.Fatal("permission message")
	}
}
