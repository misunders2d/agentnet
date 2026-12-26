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
	}
	type run struct {
		ID    int    `json:"id"`
		Title string `json:"title"`
		Jobs  []job  `json:"jobs"`
	}
	done := func(name, how string) job { return job{name, "completed", &how} }
	const android, mac = "android-qualification / android", "native (macos-latest)"
	// A full run with the named jobs changed; the Windows probe never runs in it.
	full := func(changed ...job) run {
		r := run{1, "full", []job{done(android, "success"), done(mac, "success"), done("macos-client (0)", "success"), done("macos-client (1)", "success"), done("race (client-3)", "success"), done("desktop / app (macos-latest)", "success"), done("windows-task-probe", "skipped")}}
		for _, c := range changed {
			for i := range r.Jobs {
				if r.Jobs[i].Name == c.Name {
					r.Jobs[i] = c
				}
			}
		}
		return r
	}
	later := func(title string, jobs ...job) run { return run{2, title, jobs} }
	noAndroid := full()
	noAndroid.Jobs = noAndroid.Jobs[1:]
	noMac := full(done(mac, "cancelled"), done("macos-client (0)", "cancelled"), done("desktop / app (macos-latest)", "cancelled"))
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
		{"still running", []run{full(job{"race (client-3)", "in_progress", nil})}, "race (client-3): in_progress"},
		{"waiting for a machine", []run{full(job{mac, "queued", nil})}, mac + ": queued"},
		{"skipped", []run{full(done(android, "skipped"))}, android + ": skipped"},
		{"no Android job", []run{noAndroid}, "android-qualification: not in the full run"},
		{"job run again whole", []run{full(done("race (client-3)", "cancelled")), later("whole jobs", done("race (client-3)", "success"))}, ""},
		{"the rest of that run is skipped", []run{full(done("race (client-3)", "cancelled")), later("whole jobs", done("race (client-3)", "success"), done(android, "skipped"), done(mac, "skipped"))}, ""},
		{"selected tests are not the job", []run{full(done("race (client-3)", "failure")), later("selected tests", done("race (client-3)", "success"))}, "race (client-3): failure"},
		{"a newer failure counts", []run{later("whole jobs", done("race (client-3)", "failure")), full()}, "race (client-3): failure"},
		{"macos-26 for a Mac that never came", []run{noMac, later("whole jobs", done("native (macos-26)", "success"), done("desktop / app (macos-26)", "success"))}, ""},
		{"macos-26 failed", []run{noMac, later("whole jobs", done("native (macos-26)", "failure"), done("desktop / app (macos-26)", "success"))}, "macos-client (0): failure"},
	} {
		t.Run(c.name, func(t *testing.T) {
			raw, err := json.Marshal(c.runs)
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
