package ui

import (
	"os"
	"os/exec"
	"path"
	"regexp"
	"strings"
	"testing"
)

// Node checks of host and Comic modules that need no browser: the Android
// shell bridge (host.android, onBack, app actions, export) and Comic's
// Android send journal. They run with every UI test run.
func TestNodeModuleChecks(t *testing.T) {
	node, err := exec.LookPath("node")
	if err != nil {
		t.Skip("node is not installed")
	}
	for _, check := range [][]string{
		{"static/android_host_test.mjs"},
		{"--test", "web/src/send-journal.test.mjs"},
		{"--test", "web/src/forwarded.test.mjs"},
		{"--test", "web/src/read-visit.test.mjs"},
		{"--test", "web/src/features/media_pack.test.mjs"},
		{"--test", "testdata/klipy_check.mjs"},
		{"--test", "web/src/reply-quote.test.mjs"},
		{"--test", "web/src/composer-mentions.test.mjs"},
		{"--test", "web/src/early-actions.test.mjs"},
		{"--test", "web/src/edit-attachments.test.mjs"},
		{"--test", "web/src/legacy-drafts.test.mjs"},
		{"--test", "web/src/send-recovery.test.mjs"},
		{"--test", "web/src/structural.test.mjs"},
		{"--test", "web/src/ui/image-clipboard.test.mjs"},
	} {
		out, err := exec.Command(node, check...).CombinedOutput()
		if err != nil {
			t.Errorf("%s: %v\n%s", strings.Join(check, " "), err, out)
		}
		t.Logf("%s\n%s", strings.Join(check, " "), out)
	}
}

// The read visit's transitions stay host-free: never the store or the API.
func TestNodeReadVisitImportsNoStoreOrAPI(t *testing.T) {
	b, err := os.ReadFile("web/src/read-visit.ts")
	if err != nil {
		t.Fatal(err)
	}
	if bad := forbiddenImports(string(b)); len(bad) > 0 {
		t.Fatalf("read-visit.ts imports %q; keep host calls and store state in store.ts", bad)
	}
	for _, c := range []struct {
		src string
		bad bool
	}{
		{`import "./store";`, true},
		{`import /* c */ "./store";`, true},
		{`import { a } from "../store.ts";`, true},
		{`import type { T } from './api';`, true},
		{`export * from "./store";`, true},
		{`const m = import("./api.gen");`, true},
		{`const m = require("./store");`, true},
		{"import(\n  './api.mjs')", true},
		{`// import "./store"`, false},
		{`/* require("./api") */`, false},
		{`import "./saved-store";`, false},
		{`import { x } from "./read-visit";`, false},
		{`const s = "// not a comment"; import "./store";`, true},
		{"const s = `/* ${x} */`; export { a } from \"./api\";", true},
		{"`${/* import \"./store\" */ 1}`", false},
		{"`${import /* comment */ (\"./api.gen\")}`", true},
		{"`a ${ {b: `${'}'}`}.b } c`; import \"./store\";", true},
		{"`${ `${ \"`\" }` /* import \"./api\" */ }`", false},
	} {
		if got := len(forbiddenImports(c.src)) > 0; got != c.bad {
			t.Errorf("forbiddenImports(%q) found %v, want %v", c.src, got, c.bad)
		}
	}
}

var (
	moduleSpecifier = regexp.MustCompile(`(?:^|[^.\w$])(?:import|from|require)\s*\(?\s*["']([^"']*)["']`)
	forbiddenModule = map[string]bool{"store": true, "api": true, "api.gen": true}
)

// forbiddenImports names the store or API modules src imports, re-exports
// or loads (import, export ... from, import(), require()), comments ignored.
func forbiddenImports(src string) []string {
	var bad []string
	for _, m := range moduleSpecifier.FindAllStringSubmatch(stripComments(src), -1) {
		base := path.Base(path.Clean(m[1]))
		for _, ext := range []string{".ts", ".js", ".mts", ".mjs"} {
			base = strings.TrimSuffix(base, ext)
		}
		if forbiddenModule[base] {
			bad = append(bad, m[1])
		}
	}
	return bad
}

// stripComments blanks // and /* */ comments outside string and template
// literals; the code in a template's ${...} is scanned like any other.
func stripComments(src string) string {
	var out strings.Builder
	var quote byte
	nest := []int{0} // innermost last: -1 a template literal, else code at that brace depth
	for i := 0; i < len(src); i++ {
		c, top := src[i], len(nest)-1
		switch {
		case quote != 0 || nest[top] < 0:
			out.WriteByte(c)
			if c == '\\' && i+1 < len(src) {
				i++
				out.WriteByte(src[i])
			} else if quote != 0 && c == quote {
				quote = 0
			} else if quote == 0 && c == '`' {
				nest = nest[:top]
			} else if quote == 0 && strings.HasPrefix(src[i:], "${") {
				i++
				out.WriteByte('{')
				nest = append(nest, 0)
			}
		case c == '"' || c == '\'':
			quote = c
			out.WriteByte(c)
		case c == '`':
			nest = append(nest, -1)
			out.WriteByte(c)
		case strings.HasPrefix(src[i:], "//"):
			for i < len(src) && src[i] != '\n' {
				i++
			}
			out.WriteByte('\n')
		case strings.HasPrefix(src[i:], "/*"):
			end := strings.Index(src[i+2:], "*/")
			if end < 0 {
				return out.String()
			}
			i += end + 3
			out.WriteByte(' ')
		default:
			out.WriteByte(c)
			if c == '{' {
				nest[top]++
			} else if c == '}' && nest[top] > 0 {
				nest[top]--
			} else if c == '}' && top > 0 {
				nest = nest[:top] // back in the enclosing template
			}
		}
	}
	return out.String()
}

func TestAnimatedImageRendered(t *testing.T) {
	if os.Getenv("AGENTNET_PLAYWRIGHT") == "" {
		t.Skip("opt-in rendered GIF and animated WebP controls")
	}
	out, err := exec.CommandContext(t.Context(), "node", "testdata/animated_image_rendered.cjs").CombinedOutput()
	if err != nil || !strings.Contains(string(out), "animated_image_rendered PASS") {
		t.Fatalf("%v\n%s", err, out)
	}
	t.Logf("%s", out)
}
