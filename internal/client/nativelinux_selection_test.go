package client

import (
	"go/ast"
	"go/build"
	"go/parser"
	"go/token"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"slices"
	"strings"
	"testing"
)

// nativeLinuxList is the only internal/client selection CI's Linux native job
// runs (scripts/native-linux-client.sh): the Linux race shards run every client
// test, so the native copy keeps the tests whose Linux run differs without the
// race detector. The list itself, grouped and commented, says why each is there.
const nativeLinuxList = "../../scripts/native-linux-client-tests.txt"

// The list's mechanical guards; what they cannot see (runtime gates in tests or
// production code) is the list's own commented, explicit choice:
//   - every name is a test of this package's compiled Linux test binary, once;
//   - every test in a test file whose inclusion differs between Linux and the
//     other systems, or with and without race, is listed;
//   - no file in only one of the Linux builds (with or without race), or in
//     Linux's alone, test or production, declares a package initializer: it
//     would change every test, not some.
func TestNativeLinuxClientSelection(t *testing.T) {
	data, err := os.ReadFile(nativeLinuxList)
	if err != nil {
		t.Fatal(err)
	}
	var listed []string
	for _, line := range strings.Split(string(data), "\n") {
		if line = strings.TrimSpace(line); line != "" && !strings.HasPrefix(line, "#") {
			if slices.Contains(listed, line) {
				t.Errorf("%s lists %s twice", nativeLinuxList, line)
			}
			listed = append(listed, line)
		}
	}
	if len(listed) == 0 {
		t.Fatalf("%s lists no tests", nativeLinuxList)
	}

	// Go's own inventory: this test binary's -test.list. Only a Linux build has
	// the Linux-only tests; other systems check the rest.
	if runtime.GOOS == "linux" {
		out, err := exec.Command(os.Args[0], "-test.list", ".*").Output()
		if err != nil {
			t.Fatal("listing this test binary:", err)
		}
		inventory := strings.Fields(string(out))
		for _, name := range listed {
			if !slices.Contains(inventory, name) {
				t.Errorf("%s lists %s, which is not a test of internal/client", nativeLinuxList, name)
			}
		}
	}

	paths, err := filepath.Glob("*.go")
	if err != nil {
		t.Fatal(err)
	}
	for _, path := range paths {
		in := buildsIn(t, path)
		// In a Linux non-race build but not in Linux race's, or in no other system's.
		linuxDiffers := in["linux"] && (!in["linux-race"] || !in["darwin"] && !in["windows"])
		// In Linux race's build only: the native run leaves it out.
		raceOnly := !in["linux"] && in["linux-race"]
		if !linuxDiffers && !raceOnly {
			continue
		}
		file, err := parser.ParseFile(token.NewFileSet(), path, nil, 0)
		if err != nil {
			t.Fatal(err)
		}
		for _, d := range file.Decls {
			fn, ok := d.(*ast.FuncDecl)
			if !ok || fn.Recv != nil {
				continue
			}
			if fn.Name.Name == "init" {
				t.Errorf("%s: an initializer in a file built differently by system or race changes every test; give it its own decision", path)
			}
			if linuxDiffers && strings.HasSuffix(path, "_test.go") && strings.HasPrefix(fn.Name.Name, "Test") &&
				fn.Name.Name != "TestMain" && !slices.Contains(listed, fn.Name.Name) {
				t.Errorf("%s: %s is in a file built only on Linux or only without race; list it in %s", path, fn.Name.Name, nativeLinuxList)
			}
		}
	}
}

// buildsIn reports, for Linux with and without race and for macOS and Windows,
// whether the go command would compile the file: go/build matches its name and
// //go:build line. A file counts as in a system when any release architecture,
// with cgo on or off, compiles it.
func buildsIn(t *testing.T, path string) map[string]bool {
	t.Helper()
	in := map[string]bool{}
	for _, c := range []struct {
		key, goos string
		race      bool
	}{{"linux", "linux", false}, {"linux-race", "linux", true}, {"darwin", "darwin", false}, {"windows", "windows", false}} {
		for _, arch := range []string{"amd64", "arm64"} {
			for _, cgo := range []bool{false, true} {
				ctx := build.Default
				ctx.GOOS, ctx.GOARCH, ctx.CgoEnabled, ctx.BuildTags = c.goos, arch, cgo, nil
				if c.race {
					ctx.BuildTags = []string{"race"}
				}
				ok, err := ctx.MatchFile(".", path)
				if err != nil {
					t.Fatal(path, err)
				}
				in[c.key] = in[c.key] || ok
			}
		}
	}
	return in
}
