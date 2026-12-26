package internal

import (
	"encoding/json"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
)

// v0.11.44 was published while its checks still ran, and they then failed.
// The release job asks scripts/release-ready.sh first; it must say yes only
// to one full run whose every job succeeded.
func TestReleaseReady(t *testing.T) {
	if runtime.GOOS != "linux" {
		t.Skip("the release job runs on Linux")
	}
	if _, err := exec.LookPath("jq"); err != nil {
		if os.Getenv("CI") != "" {
			t.Fatal(err)
		}
		t.Skip("no jq")
	}
	type job struct {
		Name       string  `json:"name"`
		Status     string  `json:"status"`
		Conclusion *string `json:"conclusion"`
		At         string  `json:"completed_at"`
	}
	type run struct {
		Title  string `json:"title"`
		Status string `json:"status"`
		At     string `json:"created_at"`
		Jobs   []job  `json:"jobs"`
	}
	done := func(name, how string) job { return job{name, "completed", &how, "2026-12-26T10:00:00Z"} }
	const android, mac, desktop = "android-qualification / android", "native (macos-latest)", "desktop / app (macos-latest)"
	// A full run with the named jobs changed; the Windows probe never runs in it.
	full := func(changed ...job) run {
		r := run{"full", "completed", "2026-12-26T09:00:00Z", []job{done(android, "success"), done(mac, "success"), done("macos-client (0)", "success"), done("macos-client (1)", "success"), done("race (client-3)", "success"), done(desktop, "success"), done("native-rendered (ubuntu-latest)", "success"), done("windows-client (0)", "success"), done("container", "success"), done("windows-task-probe", "skipped")}}
		for _, c := range changed {
			for i := range r.Jobs {
				if r.Jobs[i].Name == c.Name {
					r.Jobs[i] = c
				}
			}
		}
		return r
	}
	later := func(title string, jobs ...job) run {
		for i := range jobs {
			jobs[i].At = "2026-12-26T11:00:00Z"
		}
		return run{title, "completed", "2026-12-26T10:30:00Z", jobs}
	}
	ten := later("10x history", done(android, "success"), done(desktop, "success"), done(mac, "skipped"))
	noAndroid := full()
	noAndroid.Jobs = noAndroid.Jobs[1:]
	unfinished := full()
	unfinished.Status = "in_progress"
	early := later("whole jobs", done("race (client-3)", "success"))
	early.Jobs[0].At = "2026-12-26T09:30:00Z"
	noMac := full(done(mac, "cancelled"), done("macos-client (0)", "cancelled"), done(desktop, "cancelled"))
	slow := later("10x history", done(android, "success"), done(desktop, "failure"))
	for _, c := range []struct {
		name string
		runs []run
		no   string // what the refusal names; empty: ready
	}{
		{"all passed", []run{full()}, ""},
		{"nothing ran", []run{}, "no full run"},
		{"only some jobs ran", []run{later("whole jobs", full().Jobs...)}, "no full run"},
		{"only some tests ran", []run{later("selected tests", full().Jobs...)}, "no full run"},
		{"failed", []run{full(done("race (client-3)", "failure"))}, "race (client-3): failure"},
		{"still running", []run{full(job{"race (client-3)", "in_progress", nil, ""})}, "race (client-3): in_progress"},
		{"waiting for a machine", []run{full(job{mac, "queued", nil, ""})}, mac + ": queued"},
		{"skipped", []run{full(done(android, "skipped"))}, android + ": skipped"},
		{"no Android job", []run{noAndroid}, "android-qualification: not in the full run"},
		{"jobs not made yet", []run{unfinished}, "the full run has not ended"},
		{"failed again after a later run passed", []run{early, full(done("race (client-3)", "failure"))}, "race (client-3): failure"},
		{"the job is running again", []run{full(), later("whole jobs", job{"race (client-3)", "in_progress", nil, ""})}, "race (client-3): in_progress"},
		{"job run again whole", []run{full(done("race (client-3)", "cancelled")), later("whole jobs", done("race (client-3)", "success"))}, ""},
		{"the rest of that run is skipped", []run{full(done("race (client-3)", "cancelled")), later("whole jobs", done("race (client-3)", "success"), done(android, "skipped"), done(mac, "skipped"))}, ""},
		{"selected tests are not the job", []run{full(done("race (client-3)", "failure")), later("selected tests", done("race (client-3)", "success"))}, "race (client-3): failure"},
		{"a newer failure counts", []run{later("whole jobs", done("race (client-3)", "failure")), full()}, "race (client-3): failure"},
		{"macos-26 for a Mac that never came", []run{noMac, later("whole jobs", done("native (macos-26)", "success"), done("desktop / app (macos-26)", "success"))}, ""},
		{"a timed job slow at ten times the history", []run{full(), slow}, desktop + " with ten times the history: failure"},
		{"macos-26 failed", []run{noMac, later("whole jobs", done("native (macos-26)", "failure"), done("desktop / app (macos-26)", "success"))}, "macos-client (0): failure"},
	} {
		t.Run(c.name, func(t *testing.T) {
			raw, err := json.Marshal(append([]run{ten}, c.runs...))
			if err != nil {
				t.Fatal(err)
			}
			file := filepath.Join(t.TempDir(), "runs.json")
			if err = os.WriteFile(file, raw, 0o600); err != nil {
				t.Fatal(err)
			}
			out, err := exec.Command("bash", "../scripts/release-ready.sh", "--runs", file).CombinedOutput()
			if c.no == "" && err != nil || c.no != "" && (err == nil || !strings.Contains(string(out), c.no)) {
				t.Fatalf("want refusal %q, got %v:\n%s", c.no, err, out)
			}
		})
	}
}
