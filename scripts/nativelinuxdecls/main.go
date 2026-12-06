// Command nativelinuxdecls maps declarations to files for
// scripts/native-linux-client.sh: one line per top-level function.
//
//	func FILE NAME   a function (the script asks go test -list which are tests)
//	method FILE      a method
//
// Usage: go run ./scripts/nativelinuxdecls FILE...
package main

import (
	"fmt"
	"go/ast"
	"go/parser"
	"go/token"
	"os"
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
		for _, d := range file.Decls {
			if fn, ok := d.(*ast.FuncDecl); ok {
				if fn.Recv != nil {
					fmt.Println("method", path)
				} else {
					fmt.Println("func", path, fn.Name.Name)
				}
			}
		}
	}
	if failed {
		os.Exit(1)
	}
}
