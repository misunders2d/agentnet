package internal

import (
	"encoding/json"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"slices"
	"strconv"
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
	var held []string
	for _, system := range []string{"ubuntu-22.04", "windows-latest", "macos-latest"} {
		for part := range 3 {
			held = append(held, fmt.Sprintf("%s, %d", system, part))
		}
	}
	// A full run with the named jobs changed; the Windows probe never runs in it.
	full := func(changed ...job) run {
		r := run{"full", "completed", "2026-12-26T09:00:00Z", []job{done(android, "success"), done("container", "success"), done("race-build", "success"), done("race-plan", "success"), done("a job added later", "success"), done("windows-task-probe", "skipped")}}
		add := func(format string, of ...string) {
			for _, x := range of {
				r.Jobs = append(r.Jobs, done(fmt.Sprintf(format, x), "success"))
			}
		}
		add("native (%s)", "ubuntu-latest", "macos-latest", "windows-latest")
		add("native-rendered (%s)", "ubuntu-latest", "macos-latest", "windows-latest")
		add("windows-client (%s)", "0", "1", "2", "3", "4", "5")
		add("macos-client (%s)", "0", "1")
		add("race (%s)", "pkgs", "cmd-0", "cmd-1", "ui-0", "ui-1", "ui-2")
		for i := range 28 {
			add("race (client-%s)", strconv.Itoa(i))
		}
		add("desktop / app (%s)", "ubuntu-22.04", "windows-latest", "macos-latest")
		add("desktop / held (%s)", held...)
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
	ten := later("10x history", done(android, "success"), done(desktop, "success"), done("desktop / app (ubuntu-22.04)", "success"), done("desktop / app (windows-latest)", "success"), done(mac, "skipped"))
	for _, x := range held {
		ten.Jobs = append(ten.Jobs, done("desktop / held ("+x+")", "success"))
	}
	noAndroid := full()
	noAndroid.Jobs = noAndroid.Jobs[1:]
	noRace := full()
	noRace.Jobs = slices.DeleteFunc(noRace.Jobs, func(j job) bool { return strings.HasPrefix(j.Name, "race (client-") })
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
		{"no Android job", []run{noAndroid}, android + ": not run"},
		{"no race shards", []run{noRace}, "race (client-27): not run"},
		{"a job added later failed", []run{full(done("a job added later", "failure"))}, "a job added later: failure"},
		{"failed and passed at the same moment", []run{full(done("race (client-3)", "failure")), full()}, "race (client-3): failure"},
		{"jobs not made yet", []run{unfinished}, "the full run has not ended"},
		{"failed again after a later run passed", []run{early, full(done("race (client-3)", "failure"))}, "race (client-3): failure"},
		{"the job is running again", []run{full(), later("whole jobs", job{"race (client-3)", "in_progress", nil, ""})}, "race (client-3): in_progress"},
		{"job run again whole", []run{full(done("race (client-3)", "cancelled")), later("whole jobs", done("race (client-3)", "success"))}, ""},
		{"the rest of that run is skipped", []run{full(done("race (client-3)", "cancelled")), later("whole jobs", done("race (client-3)", "success"), done(android, "skipped"), done(mac, "skipped"))}, ""},
		{"selected tests are not the job", []run{full(done("race (client-3)", "failure")), later("selected tests", done("race (client-3)", "success"))}, "race (client-3): failure"},
		{"a newer failure counts", []run{later("whole jobs", done("race (client-3)", "failure")), full()}, "race (client-3): failure"},
		{"macos-26 for a Mac that never came", []run{noMac, later("whole jobs", done("native (macos-26)", "success"), done("macos-client (0)", "success"), done("desktop / app (macos-26)", "success"))}, ""},
		{"a timed job slow at ten times the history", []run{full(), slow}, desktop + " with ten times the history: failure"},
		{"held writes failed in one part", []run{full(done("desktop / held (macos-latest, 2)", "failure"))}, "desktop / held (macos-latest, 2): failure"},
		{"a held part on macos-26", []run{full(done("desktop / held (macos-latest, 2)", "cancelled")), later("whole jobs", done("desktop / held (macos-26, 2)", "success"))}, ""},
		{"macos-26 failed", []run{noMac, later("whole jobs", done("native (macos-26)", "failure"), done("macos-client (0)", "success"), done("desktop / app (macos-26)", "success"))}, mac + ": failure"},
		{"macos-26 without the client half", []run{noMac, later("whole jobs", done("native (macos-26)", "success"), done("desktop / app (macos-26)", "success"))}, "macos-client (0): cancelled"},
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
