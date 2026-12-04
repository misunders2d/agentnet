// Package internal holds only architecture checks, read from source with the
// standard library: package boundaries and the retired bundled app.
package internal

import (
	"go/ast"
	"go/build"
	"go/parser"
	"go/token"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"testing"
)

const prefix = "github.com/misunders2d/agentnet/internal/"

// deps is every module package pkg (a directory under internal) reaches
// through the imports of the non-test files built for this GOOS/GOARCH (CI
// runs it on Linux, macOS and Windows).
func deps(t *testing.T, pkg string) map[string]bool {
	seen := map[string]bool{}
	var walk func(dir string)
	walk = func(dir string) {
		entries, err := os.ReadDir(dir)
		if err != nil {
			t.Fatal(err)
		}
		for _, e := range entries {
			if !strings.HasSuffix(e.Name(), ".go") || strings.HasSuffix(e.Name(), "_test.go") {
				continue
			}
			if ok, err := build.Default.MatchFile(dir, e.Name()); err != nil {
				t.Fatal(err)
			} else if !ok {
				continue
			}
			f, err := parser.ParseFile(token.NewFileSet(), filepath.Join(dir, e.Name()), nil, parser.ImportsOnly)
			if err != nil {
				t.Fatal(err)
			}
			for _, s := range f.Imports {
				p, _ := strconv.Unquote(s.Path.Value)
				if rel, ok := strings.CutPrefix(p, prefix); ok && !seen[rel] {
					seen[rel] = true
					walk(filepath.FromSlash(rel))
				}
			}
		}
	}
	walk(pkg)
	return seen
}

// Paths are exact: the hub serves the browser page, so it may import
// internal/ui/static, never internal/ui itself.
func TestArchImports(t *testing.T) {
	rules := []struct {
		pkgs, forbidden []string
	}{
		{[]string{"protocol", "envelope", "identity", "walltimer"}, []string{"client", "hub", "ui"}},
		{[]string{"hub"}, []string{"client", "ui"}},
	}
	for _, r := range rules {
		for _, pkg := range r.pkgs {
			reached := deps(t, pkg)
			for _, bad := range r.forbidden {
				if reached[bad] {
					t.Errorf("internal/%s imports internal/%s (directly or through another package)", pkg, bad)
				}
			}
		}
	}
}

// The bundled app (internal/ui/static/app.js) is retired and never served
// (internal/ui/server_test.go): no production string or //go:embed names it
// (app.js as a whole path element: /assets/app.js, static/app.js, never
// new-app.js or app.js.map).
func TestArchNoRetiredAppJS(t *testing.T) {
	appJS := regexp.MustCompile(`(^|[\s/"'=])app\.js($|[\s"'?#>])`)
	for _, root := range []string{".", filepath.Join("..", "cmd"), filepath.Join("..", "mobile")} {
		err := filepath.WalkDir(root, func(path string, d os.DirEntry, err error) error {
			if err != nil {
				return err
			}
			if d.IsDir() {
				if d.Name() == "testdata" || d.Name() == "node_modules" {
					return filepath.SkipDir
				}
				return nil
			}
			if !strings.HasSuffix(path, ".go") || strings.HasSuffix(path, "_test.go") {
				return nil
			}
			fset := token.NewFileSet()
			f, err := parser.ParseFile(fset, path, nil, parser.ParseComments)
			if err != nil {
				return err
			}
			ast.Inspect(f, func(n ast.Node) bool {
				if lit, ok := n.(*ast.BasicLit); ok && lit.Kind == token.STRING {
					if s, _ := strconv.Unquote(lit.Value); appJS.MatchString(s) {
						t.Errorf("%s names the retired app.js", fset.Position(lit.Pos()))
					}
				}
				return true
			})
			for _, g := range f.Comments {
				for _, c := range g.List {
					if strings.HasPrefix(c.Text, "//go:embed") && appJS.MatchString(c.Text) {
						t.Errorf("%s embeds the retired app.js", fset.Position(c.Pos()))
					}
				}
			}
			return nil
		})
		if err != nil {
			t.Fatal(err)
		}
	}
}
