package client

import (
	"go/ast"
	"go/build/constraint"
	"go/parser"
	"go/token"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
)

// nativeLinuxList is the only internal/client selection CI's Linux native job
// runs (scripts/native-linux-client.sh): the Linux race shards run every client
// test, so the native copy keeps only what race cannot show.
const nativeLinuxList = "../../scripts/native-linux-client-tests.txt"

// The Linux native list must be exactly what the package's test files say needs
// a Linux build without the race detector:
//   - every test in a file that builds on Linux only, or not under race;
//   - every test that reaches, through test-file helpers, raceOn, a comparison of
//     runtime.GOOS or clickOS with "linux", or a declaration whose Linux non-race
//     definition is replaced elsewhere (race_off_test.go, runproc_other_test.go);
//   - every test in freshschema_test.go (the stores' real schema steps; race
//     shards start client stores from the image) and zz_mel748_fixture_test.go
//     (production-pace liveness);
//   - this check.
//
// Opt-in tests (AGENTNET_LIVE and friends) stay listed: they skip here as on race.
func TestNativeLinuxClientSelection(t *testing.T) {
	want := nativeLinuxSelection(t)
	data, err := os.ReadFile(nativeLinuxList)
	if err != nil {
		t.Fatal(err)
	}
	var listed []string
	for _, line := range strings.Split(string(data), "\n") {
		if line = strings.TrimSpace(line); line != "" && !strings.HasPrefix(line, "#") {
			listed = append(listed, line)
		}
	}
	if !slices.IsSorted(listed) || len(slices.Compact(slices.Clone(listed))) != len(listed) {
		t.Errorf("%s must be sorted, one name per line, no repeats", nativeLinuxList)
	}
	var missing, extra []string
	for _, name := range want {
		if !slices.Contains(listed, name) {
			missing = append(missing, name)
		}
	}
	for _, name := range listed {
		if !slices.Contains(want, name) {
			extra = append(extra, name)
		}
	}
	if len(missing) > 0 || len(extra) > 0 {
		t.Fatalf("%s is stale; missing %q, not selected %q. It must list exactly:\n%s",
			nativeLinuxList, missing, extra, strings.Join(want, "\n"))
	}
}

type testFile struct {
	name string
	file *ast.File
	expr constraint.Expr // nil: no //go:build line
}

// builds reports whether the file is part of the package for goos, with or
// without the race detector (the release platforms; architecture tags are false).
func (f testFile) builds(goos string, race bool) bool {
	base := strings.TrimSuffix(f.name, "_test.go")
	for _, os := range []string{"linux", "darwin", "windows", "freebsd", "openbsd", "netbsd", "android", "ios"} {
		if strings.HasSuffix(base, "_"+os) && os != goos {
			return false
		}
	}
	if f.expr == nil {
		return true
	}
	return f.expr.Eval(func(tag string) bool {
		return tag == goos || tag == "unix" && goos != "windows" || tag == "race" && race || tag == "gc"
	})
}

func nativeLinuxSelection(t *testing.T) []string {
	t.Helper()
	paths, err := filepath.Glob("*_test.go")
	if err != nil {
		t.Fatal(err)
	}
	fset := token.NewFileSet()
	var files []testFile
	for _, path := range paths {
		file, err := parser.ParseFile(fset, path, nil, parser.ParseComments)
		if err != nil {
			t.Fatal(err)
		}
		f := testFile{name: path, file: file}
		for _, group := range file.Comments {
			if group.Pos() > file.Package {
				break
			}
			for _, c := range group.List {
				if constraint.IsGoBuild(c.Text) {
					if f.expr, err = constraint.Parse(c.Text); err != nil {
						t.Fatal(path, err)
					}
				}
			}
		}
		files = append(files, f)
	}

	// Declarations whose Linux non-race definition is not the one race or the
	// other systems compile: the definition varies by build, so its users do.
	declared := func(f testFile) []string {
		var names []string
		for _, d := range f.file.Decls {
			switch d := d.(type) {
			case *ast.FuncDecl:
				if d.Recv == nil {
					names = append(names, d.Name.Name)
				}
			case *ast.GenDecl:
				for _, s := range d.Specs {
					switch s := s.(type) {
					case *ast.ValueSpec:
						for _, n := range s.Names {
							names = append(names, n.Name)
						}
					case *ast.TypeSpec:
						names = append(names, s.Name.Name)
					}
				}
			}
		}
		return names
	}
	linuxOnly := func(f testFile) bool { return !f.builds("darwin", false) && !f.builds("windows", false) }
	raceless := func(f testFile) bool { return !f.builds("linux", true) }
	elsewhere := map[string]bool{} // declared in a file the Linux non-race build leaves out
	for _, f := range files {
		if !f.builds("linux", false) {
			for _, n := range declared(f) {
				elsewhere[n] = true
			}
		}
	}
	varies := map[string]bool{}
	for _, f := range files {
		if f.builds("linux", false) && (linuxOnly(f) || raceless(f)) {
			for _, n := range declared(f) {
				if elsewhere[n] {
					varies[n] = true
				}
			}
		}
	}

	// Every function and method of the Linux non-race test files, and what it uses.
	type fn struct {
		name, file string
		method     bool
		body       *ast.BlockStmt
	}
	var fns []fn
	funcs, methods := map[string]bool{}, map[string]bool{}
	for _, f := range files {
		if !f.builds("linux", false) {
			continue
		}
		for _, d := range f.file.Decls {
			if d, ok := d.(*ast.FuncDecl); ok && d.Body != nil {
				fns = append(fns, fn{d.Name.Name, f.name, d.Recv != nil, d.Body})
				if d.Recv != nil {
					methods[d.Name.Name] = true
				} else {
					funcs[d.Name.Name] = true
				}
			}
		}
	}
	isLinux := func(e ast.Expr) bool {
		lit, ok := e.(*ast.BasicLit)
		return ok && lit.Kind == token.STRING && lit.Value == `"linux"`
	}
	isOS := func(e ast.Expr) bool {
		switch e := e.(type) {
		case *ast.Ident:
			return e.Name == "clickOS"
		case *ast.SelectorExpr:
			x, ok := e.X.(*ast.Ident)
			return ok && x.Name == "runtime" && e.Sel.Name == "GOOS"
		}
		return false
	}
	gated := map[string]bool{} // key: name, or "." + name for a method
	key := func(f fn) string {
		if f.method {
			return "." + f.name
		}
		return f.name
	}
	uses := map[string][]string{}
	for _, f := range fns {
		k := key(f)
		var visit func(ast.Node) bool
		visit = func(n ast.Node) bool {
			switch n := n.(type) {
			case *ast.BinaryExpr:
				if (n.Op == token.EQL || n.Op == token.NEQ) &&
					(isOS(n.X) && isLinux(n.Y) || isOS(n.Y) && isLinux(n.X)) {
					gated[k] = true
				}
			case *ast.SelectorExpr:
				// x.Name names a method or field, never a package-level declaration.
				if methods[n.Sel.Name] {
					uses[k] = append(uses[k], "."+n.Sel.Name)
				}
				ast.Inspect(n.X, visit)
				return false
			case *ast.Ident:
				if varies[n.Name] {
					gated[k] = true
				}
				if funcs[n.Name] {
					uses[k] = append(uses[k], n.Name)
				}
			}
			return true
		}
		ast.Inspect(f.body, visit)
	}
	for changed := true; changed; {
		changed = false
		for k, used := range uses {
			if gated[k] {
				continue
			}
			for _, u := range used {
				if gated[u] {
					gated[k], changed = true, true
					break
				}
			}
		}
	}

	byFile := map[string]bool{"freshschema_test.go": true, "zz_mel748_fixture_test.go": true}
	fileOf := map[string]testFile{}
	for _, f := range files {
		fileOf[f.name] = f
	}
	var want []string
	for _, f := range fns {
		if f.method || !strings.HasPrefix(f.name, "Test") || f.name == "TestMain" {
			continue
		}
		file := fileOf[f.file]
		if byFile[f.file] || linuxOnly(file) || raceless(file) || gated[f.name] || f.name == "TestNativeLinuxClientSelection" {
			want = append(want, f.name)
		}
	}
	slices.Sort(want)
	return want
}
