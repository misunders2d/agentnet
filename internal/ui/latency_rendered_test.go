package ui

import (
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"
)

// The same self-driving fixture runs in Chromium and in the installed native
// shell's WebKitGTK. All data and actions belong to an invented local host.
//
// AGENTNET_LATENCY_HELD chooses the browser passes. Unset: the normal pass,
// then the held-write pass. "only": the held-write pass alone for a selected
// group. CI requires the PASS line from each group on each OS and mode.
// "separate": the normal pass alone, for CI's group runs beside that
// invocation. "off": diagnostic normal-only run, reported as a skip.
func TestUIResponsivenessRendered(t *testing.T) {
	held := os.Getenv("AGENTNET_LATENCY_HELD")
	switch held {
	case "", "off", "separate":
	case "only":
		if os.Getenv("AGENTNET_PLAYWRIGHT") == "" || os.Getenv("AGENTNET_NATIVE_SHELL") != "" {
			t.Fatal("AGENTNET_LATENCY_HELD=only needs AGENTNET_PLAYWRIGHT and no AGENTNET_NATIVE_SHELL: the held-write pass runs only in browsers")
		}
	default:
		t.Fatalf("AGENTNET_LATENCY_HELD=%q: want unset, only, separate or off", held)
	}
	if os.Getenv("AGENTNET_PLAYWRIGHT") == "" && os.Getenv("AGENTNET_NATIVE_SHELL") == "" && os.Getenv("AGENTNET_LATENCY_EXPORT") == "" {
		t.Skip("opt-in rendered/native latency fixture")
	}
	f := NewFixture(time.Now)
	if _, _, err := f.CreatePerson("Alice"); err != nil {
		t.Fatal(err)
	}
	conv, err := f.NewDM("vitalii/laptop")
	if err != nil {
		t.Fatal(err)
	}
	overview, _ := f.Overview()
	view, _ := f.DM(conv)
	// Android loads the exported seed and desktop shells use the same bytes.
	// Neither goes through the Playwright driver's URL options.
	scale := 1
	switch os.Getenv("AGENTNET_LATENCY_HISTORY_SCALE") {
	case "", "1":
	case "10":
		scale = 10
	default:
		t.Fatal("AGENTNET_LATENCY_HISTORY_SCALE must be 1 or 10")
	}
	seed, err := json.Marshal(map[string]any{"overview": overview, "view": view, "historyScale": scale})
	if err != nil {
		t.Fatal(err)
	}
	scripts := latencyScripts(t)
	if dir := os.Getenv("AGENTNET_LATENCY_EXPORT"); dir != "" {
		if err := os.MkdirAll(dir, 0700); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(filepath.Join(dir, "latency-input.json"), seed, 0600); err != nil {
			t.Fatal(err)
		}
		for suite, data := range scripts {
			name := "latency-fixture.mjs"
			if suite != "" {
				name = "latency-fixture-" + suite + ".mjs"
			}
			if err := os.WriteFile(filepath.Join(dir, name), data, 0600); err != nil {
				t.Fatal(err)
			}
		}
	}
	var server *Server
	mux := http.NewServeMux()
	var reportMu sync.Mutex
	reports := map[string][]byte{}
	mux.HandleFunc("POST /latency-report", func(w http.ResponseWriter, r *http.Request) {
		// Browser reports reach about 1.8 MB (teams, actions); a cut report must fail, never parse as partial success.
		const reportCap = 8 << 20
		b, err := io.ReadAll(io.LimitReader(r.Body, reportCap+1))
		status := 204
		if err != nil || len(b) > reportCap {
			why := "report exceeded " + strconv.Itoa(reportCap) + " bytes"
			if err != nil {
				why = "report read failed: " + err.Error()
			}
			b, _ = json.Marshal(map[string]any{"ok": false, "error": "collector: " + why})
			status = http.StatusRequestEntityTooLarge
		}
		reportMu.Lock()
		reports[r.URL.Query().Get("run")] = b
		reportMu.Unlock()
		w.WriteHeader(status)
	})
	// The last thing a page said about itself, for a run that never reports.
	progress := map[string][]byte{}
	mux.HandleFunc("POST /latency-progress", func(w http.ResponseWriter, r *http.Request) {
		b, _ := io.ReadAll(io.LimitReader(r.Body, 64<<10))
		reportMu.Lock()
		progress[r.URL.Query().Get("run")] = b
		reportMu.Unlock()
		w.WriteHeader(204)
	})
	mux.HandleFunc("GET /latency-progress", func(w http.ResponseWriter, r *http.Request) {
		reportMu.Lock()
		b := progress[r.URL.Query().Get("run")]
		reportMu.Unlock()
		if b == nil {
			b = []byte("the page never started")
		}
		w.Write(b)
	})
	mux.HandleFunc("GET /latency-result", func(w http.ResponseWriter, r *http.Request) {
		reportMu.Lock()
		b := reports[r.URL.Query().Get("run")]
		reportMu.Unlock()
		if b != nil {
			w.Header().Set("Content-Type", "application/json")
			w.Write(b)
		} else {
			w.WriteHeader(204)
		}
	})
	mux.HandleFunc("GET /latency", func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Query().Get("token") == testToken {
			http.SetCookie(w, &http.Cookie{Name: cookieName, Value: testToken, Path: "/", HttpOnly: true})
		}
		// Only fixture names checked at load time can enter the script URL.
		suite := r.URL.Query().Get("suite")
		if scripts[suite] == nil {
			suite = ""
		}
		w.Header().Set("Content-Type", "text/html")
		// The standalone page needs Comic's document rules. An injected fixture
		// (Android) uses the rules already provided by the app's page.
		w.Write([]byte(`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>AgentNet responsiveness fixture</title><link rel="stylesheet" href="/assets/skins/comic/document.css"><style>html,body,#fixture{margin:0;width:100%;height:100%}</style><div id="fixture"></div><script type="module" src="/latency-check.js?suite=` + suite + `"></script>`))
	})
	mux.HandleFunc("GET /latency-check.js", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/javascript")
		script := scripts[r.URL.Query().Get("suite")]
		if script == nil {
			http.NotFound(w, r)
			return
		}
		w.Write(script)
	})
	mux.HandleFunc("GET /latency-input.json", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		w.Write(seed)
	})
	// A focused source build can qualify a correction before root regenerates
	// canonical assets. Missing fonts/data still come from the embedded package.
	if dir := os.Getenv("AGENTNET_LATENCY_ASSETS"); dir != "" {
		mux.HandleFunc("GET /assets/skins/comic/", func(w http.ResponseWriter, r *http.Request) {
			rel := filepath.Clean(filepath.FromSlash(strings.TrimPrefix(r.URL.Path, "/assets/skins/comic/")))
			if rel != "." && rel != ".." && !strings.HasPrefix(rel, ".."+string(filepath.Separator)) {
				file := filepath.Join(dir, rel)
				if info, err := os.Stat(file); err == nil && info.Mode().IsRegular() {
					http.ServeFile(w, r, file)
					return
				}
			}
			server.Handler().ServeHTTP(w, r)
		})
	}
	mux.Handle("/", http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { server.Handler().ServeHTTP(w, r) }))
	ts := httptest.NewUnstartedServer(mux)
	t.Cleanup(ts.Close)
	server = New(f, ts.Listener.Addr().String(), testToken)
	ts.Start()
	if os.Getenv("AGENTNET_PLAYWRIGHT") != "" && held != "only" {
		cmd := exec.CommandContext(t.Context(), "node", "testdata/latency_rendered_check.cjs")
		evidence := os.Getenv("AGENTNET_LATENCY_EVIDENCE")
		if evidence == "" {
			evidence = filepath.Join(t.TempDir(), "latency.png")
		}
		cmd.Env = append(os.Environ(), "LATENCY_URL="+ts.URL+"/latency?run=chromium", "LATENCY_TOKEN="+testToken, "LATENCY_EVIDENCE="+evidence)
		var out []byte
		var err error
		if os.Getenv("AGENTNET_RUNTIME_CRAWL") == "1" {
			cmd.Stdout, cmd.Stderr = os.Stdout, os.Stderr
			err = cmd.Run()
		} else {
			out, err = cmd.CombinedOutput()
		}
		if err != nil {
			t.Fatalf("%v\n%s", err, out)
		}
		t.Log(string(out))
		if os.Getenv("AGENTNET_RUNTIME_CRAWL") == "1" {
			return
		}
		// Diagnostic-only switch: a normal-only run never counts as the complete test.
		if held == "off" {
			t.Skip("DIAGNOSTIC normal-only (AGENTNET_LATENCY_HELD=off): held-write pass NOT RUN; this is not a pass of TestUIResponsivenessRendered")
		}
		if held == "separate" {
			t.Log("held-write pass NOT RUN here: it runs in its own required invocation (AGENTNET_LATENCY_HELD=only)")
		}
	}
	if os.Getenv("AGENTNET_PLAYWRIGHT") != "" && (held == "" || held == "only") {
		// Again with every write held, for controls that write: each must change
		// on screen before the server answers, not only when it answers quickly.
		t.Run("held-writes", func(t *testing.T) {
			slow := exec.CommandContext(t.Context(), "node", "testdata/latency_rendered_check.cjs")
			suites := os.Getenv("AGENTNET_LATENCY_WRITE_SUITES")
			if suites == "" {
				suites = "actions,outbox,permissions,storage"
			}
			slow.Env = append(os.Environ(), "LATENCY_URL="+ts.URL+"/latency?run=chromium-slow-writes", "LATENCY_TOKEN="+testToken, "AGENTNET_LATENCY_WRITE_DELAY=1100", "AGENTNET_LATENCY_SUITES="+suites)
			if out, err := slow.CombinedOutput(); err != nil {
				t.Fatalf("with writes held: %v\n%s", err, out)
			} else if os.Getenv("AGENTNET_LATENCY_LOG_SLOW") == "1" {
				t.Log(string(out))
			}
		})
	}
	if shell := os.Getenv("AGENTNET_NATIVE_SHELL"); shell != "" {
		suffix := ""
		if runtime.GOOS == "windows" {
			suffix = ".exe"
		}
		sidecar := filepath.Join(t.TempDir(), "agentnet"+suffix)
		build := exec.CommandContext(t.Context(), "go", "build", "-o", sidecar, "testdata/latency_sidecar.go")
		if out, err := build.CombinedOutput(); err != nil {
			t.Fatalf("fixture sidecar: %v\n%s", err, out)
		}
		python, err := exec.LookPath("python3")
		if err != nil {
			python, err = exec.LookPath("python")
		}
		if err != nil {
			t.Fatal("native fixture requires Python3")
		}
		suites := os.Getenv("AGENTNET_LATENCY_SUITES")
		if suites == "" {
			suites = "history,navigation,settings,unread,actions"
		}
		for _, suite := range strings.Split(suites, ",") {
			t.Run(suite, func(t *testing.T) {
				cmd := exec.CommandContext(t.Context(), python, "testdata/latency_native_check.py", shell, ts.URL+"/latency?run=native-"+suite+"&suite="+suite, testToken, sidecar)
				out, err := cmd.CombinedOutput()
				if err != nil {
					t.Fatalf("%v\n%s", err, out)
				}
				t.Log(string(out))
			})
		}
	}
}

// Source check only (the fixture runs only in a browser): the fixture asserts
// its local-feedback failures in held-write passes too. The runner's verdict
// on such reports is exercised by TestLatencyMediaProbeGuards.
func TestRenderedFeedbackFailuresNeverPass(t *testing.T) {
	fixture, err := os.ReadFile("testdata/latency_fixture.mjs")
	if err != nil {
		t.Fatal(err)
	}
	gate := "assert(reports.feedbackFailures.length===0,"
	if strings.Count(string(fixture), gate) != 1 || strings.Contains(string(fixture), "if(!writeDelay)"+gate) {
		t.Fatal("fixture must assert feedback failures once, in held-write passes too")
	}
}
