// Command nativelinuxdecls reports, for scripts/native-linux-client.sh, the
// declarations in Go files that only some builds compile:
//
//	test FILE NAME   a test function (TestXxx(*testing.T), not TestMain)
//	init FILE        a package initializer
//	main FILE        a TestMain (it sets up every test, like init)
//	helpers FILE     a _test.go file that declares functions but no test or TestMain
//
// Usage: go run ./scripts/nativelinuxdecls FILE...
package main

import (
	"fmt"
	"go/ast"
	"go/parser"
	"go/token"
	"os"
	"strings"
)

func main() {
	fset := token.NewFileSet()
	failed := false
	for _, path := range os.Args[1:] {
		file, err := parser.ParseFile(fset, path, nil, parser.SkipObjectResolution)
		if err != nil {
			fmt.Fprintln(os.Stderr, err)
			failed = true
			continue
		}
		tests, funcs, mains := 0, 0, 0
		for _, d := range file.Decls {
			fn, ok := d.(*ast.FuncDecl)
			if !ok {
				continue
			}
			funcs++
			if fn.Recv != nil {
				continue
			}
			switch name := fn.Name.Name; {
			case name == "init":
				fmt.Println("init", path)
			case name == "TestMain":
				mains++
				fmt.Println("main", path)
			case isTest(fn):
				tests++
				fmt.Println("test", path, name)
			}
		}
		if strings.HasSuffix(path, "_test.go") && tests == 0 && mains == 0 && funcs > 0 {
			fmt.Println("helpers", path)
		}
	}
	if failed {
		os.Exit(1)
	}
}

// isTest is go test's rule: TestXxx, Xxx not starting with a lower-case
// letter, one *testing.T parameter. TestMain is not a test.
func isTest(fn *ast.FuncDecl) bool {
	name := fn.Name.Name
	if !strings.HasPrefix(name, "Test") || name == "TestMain" {
		return false
	}
	if rest := name[len("Test"):]; rest != "" && rest[0] >= 'a' && rest[0] <= 'z' {
		return false
	}
	params := fn.Type.Params.List
	if len(params) != 1 || len(params[0].Names) > 1 {
		return false
	}
	star, ok := params[0].Type.(*ast.StarExpr)
	if !ok {
		return false
	}
	sel, ok := star.X.(*ast.SelectorExpr)
	if !ok {
		return false
	}
	pkg, ok := sel.X.(*ast.Ident)
	return ok && pkg.Name == "testing" && sel.Sel.Name == "T"
}
