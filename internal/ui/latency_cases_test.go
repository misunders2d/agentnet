package ui

import (
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"testing"
)

// Native shells, browsers and Android all run the same self-contained
// script. Include just the selected scenario, so adding another workload
// costs no parsing time in other runs and fits the WebView injection limit.
func latencyScripts(t *testing.T) map[string][]byte {
	t.Helper()
	read := func(path string) string {
		b, err := os.ReadFile(path)
		if err != nil {
			t.Fatal(err)
		}
		return string(b)
	}
	base := read("testdata/latency_fixture.mjs")
	scripts := map[string][]byte{"": []byte(base)}
	for _, slot := range []string{"/* case name */", "/* case setup */", "/* case actions */"} {
		if strings.Count(base, slot) != 1 {
			t.Fatalf("expected exactly one %s in timing fixture", slot)
		}
	}
	files, err := filepath.Glob("testdata/latency_cases/*.mjs")
	if err != nil {
		t.Fatal(err)
	}
	valid := regexp.MustCompile("^[a-z][a-z0-9]*$")
	for _, file := range files {
		name := strings.TrimSuffix(filepath.Base(file), ".mjs")
		setup, actions, ok := strings.Cut(read(file), "// --- actions ---")
		if !valid.MatchString(name) || !ok || strings.TrimSpace(actions) == "" || strings.Contains(actions, "// --- actions ---") {
			t.Fatalf("invalid timing case %s", file)
		}
		source := strings.NewReplacer(
			"/* case name */", ","+strconv.Quote(name),
			"/* case setup */", setup,
			"/* case actions */", "{\n"+actions+"\n}",
		).Replace(base)
		scripts[name] = []byte(source)
	}
	for name, script := range scripts {
		if len(script) > 512<<10 {
			t.Fatalf("timing fixture %q exceeds WebView limit: %d bytes", name, len(script))
		}
	}
	return scripts
}

func TestLatencyCaseIsolation(t *testing.T) {
	scripts := latencyScripts(t)
	for name, script := range scripts {
		if strings.Contains(string(script), "Synthetic leave refused; still a member") != (name == "workspacechoices") {
			t.Fatalf("unexpected workspace controls in fixture %q", name)
		}
	}
	if scripts["workspacechoices"] == nil {
		t.Fatal("missing workspace controls")
	}
}
