package client

import (
	"errors"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"testing"

	"github.com/misunders2d/agentnet/internal/envelope"
	"github.com/misunders2d/agentnet/internal/protocol"
)

// The run folders each harness is given, as whole argument slices (ROOM_V1
// §6): claude reads in/ and writes a task's out/; codex gets only a task's
// out/, never a sandbox change or bypass, and no outbox at all when it
// resumes; pi gets none; a run without files gets nothing.
func TestRunArgsGolden(t *testing.T) {
	path := filepath.Join("home", "runs", "R")
	in, out := filepath.Join(path, "in"), filepath.Join(path, "out")
	outInfo := outboxRun(t).out
	task := &runDir{path: path, in: []string{filepath.Join(in, "01-0123abcd-a.txt")}, out: outInfo, addOut: true}
	question := &runDir{path: path, in: task.in}
	outOnly := &runDir{path: path, out: outInfo, addOut: true}
	none := &runDir{path: path}
	claude, codex, pi := Harnesses["claude"], Harnesses["codex"], Harnesses["pi"]
	argv := func(base []string, r *runDir, h harness) []string {
		return append(slices.Clone(base), r.args(h)...) // as runJob composes them (no lookups)
	}
	withOut := func(args ...string) []string {
		return append(args, "--add-dir", out)
	}
	for _, c := range []struct {
		name      string
		got, want []string
	}{
		{"claude question", argv(claude.question, question, claude),
			[]string{"-p", "--output-format", "text", "--no-session-persistence", "--permission-mode", "auto", "--add-dir", in}},
		{"claude question without files", argv(claude.question, none, claude),
			[]string{"-p", "--output-format", "text", "--no-session-persistence", "--permission-mode", "auto"}},
		{"claude task", argv(claude.task, task, claude),
			withOut("-p", "--output-format", "text", "--no-session-persistence", "--permission-mode", "auto", "--add-dir", in)},
		{"claude task without received files", argv(claude.task, outOnly, claude),
			withOut("-p", "--output-format", "text", "--no-session-persistence", "--permission-mode", "auto")},
		{"claude task resumed", argv(resumeArgs(claude, "task", claude.task, "S"), task, claude),
			withOut("-p", "--output-format", "text", "--permission-mode", "auto", "--resume", "S", "--add-dir", in)},
		{"codex question", argv(codex.question, question, codex),
			[]string{"app-server"}},
		{"codex task", argv(codex.task, task, codex),
			[]string{"app-server"}},
		{"codex task resumed", argv(resumeArgs(codex, "task", codex.task, "T"), task, codex),
			[]string{"app-server"}},
		{"pi question", argv(pi.question, question, pi),
			[]string{"-p", "--no-session"}},
		{"pi task", argv(pi.task, task, pi), []string{"-p", "--no-session"}},
	} {
		if !slices.Equal(c.got, c.want) {
			t.Errorf("%s:\n got %q\nwant %q", c.name, c.got, c.want)
		}
	}
	for _, name := range HarnessNames() {
		for _, arg := range task.args(Harnesses[name]) {
			if strings.Contains(arg, "sandbox") || strings.Contains(arg, "dangerously") || strings.Contains(arg, "bypass") {
				t.Errorf("%s run arguments change the sandbox: %q", name, arg)
			}
		}
	}
	var nilRun *runDir
	if nilRun.args(claude) != nil || outboxPrompt(nilRun) != "" || outboxPrompt(question) != "" {
		t.Fatal("a job without a run folder or outbox is given one")
	}
	device := job{ID: "R", Kind: envelope.KindTask}
	conversation := job{ID: "R", Conv: "C", PID: "P", Kind: envelope.KindQuestion}
	if !outboxFor(device) || !outboxFor(conversation) || len((&runDir{path: path, out: outInfo}).args(claude)) != 0 {
		t.Fatal("conversation outbox must preserve native launch arguments")
	}
}

func outboxRun(t *testing.T) *runDir {
	t.Helper()
	r := &runDir{path: filepath.Join(t.TempDir(), "runs", protocol.NewID())}
	if err := r.makeOut(); err != nil {
		t.Fatal(err)
	}
	return r
}

func put(t *testing.T, dir, name, data string) string {
	t.Helper()
	path := filepath.Join(dir, name)
	if err := os.WriteFile(path, []byte(data), 0o600); err != nil {
		t.Fatal(err)
	}
	return path
}

// The outbox's regular top-level files are copied, in name order, under
// their own names; an empty or removed outbox sends nothing.
func TestOutboxCollects(t *testing.T) {
	r := outboxRun(t)
	match := outboxPromptPath.FindStringSubmatch(outboxPrompt(r))
	if len(match) != 2 {
		t.Fatal("prompt omitted the output path")
	}
	promptPath, err := strconv.Unquote(match[1])
	if err != nil || !filepath.IsAbs(promptPath) || promptPath != r.outPath() {
		t.Fatalf("prompt output path %q, want %q: %v", promptPath, r.outPath(), err)
	}
	put(t, r.outPath(), "b.bin", "BBB")
	put(t, r.outPath(), "a report.txt", "AAA")
	files, why := r.collectOutbox()
	if len(why) != 0 || len(files) != 2 || files[0].Name != "a report.txt" || files[1].Name != "b.bin" {
		t.Fatalf("files %+v, why %v", files, why)
	}
	for i, want := range []string{"AAA", "BBB"} {
		if filepath.Dir(files[i].Path) != filepath.Join(r.path, "send") || mustRead(t, files[i].Path) != want {
			t.Fatalf("copy %d: %+v", i, files[i])
		}
	}
	// What is sent is the copy: a later change in out/ is not.
	put(t, r.outPath(), "a report.txt", "CHANGED")
	if mustRead(t, files[0].Path) != "AAA" {
		t.Fatal("the copy follows out/")
	}
	if files, why := outboxRun(t).collectOutbox(); files != nil || why != nil {
		t.Fatalf("empty outbox: %v %v", files, why)
	}
	removed := outboxRun(t)
	os.Remove(removed.outPath())
	if files, why := removed.collectOutbox(); files != nil || why != nil {
		t.Fatalf("removed outbox: %v %v", files, why)
	}
	if files, why := (&runDir{path: r.path}).collectOutbox(); files != nil || why != nil {
		t.Fatal("a run without an outbox collected files")
	}
}

func gone(path string) bool {
	_, err := os.Lstat(path)
	return errors.Is(err, os.ErrNotExist)
}

// Harness descriptions must match the actual native transport, not promise
// writable permissions merely because an output path was supplied.
func TestHarnessLimitsTellRunFolders(t *testing.T) {
	codex := Harnesses["codex"].limits
	for _, want := range []string{"app-server", "native automatic approval review", "inherits your sandbox policy", "grants no additional writable folders"} {
		if !strings.Contains(codex, want) {
			t.Errorf("codex limits lack %q", want)
		}
	}

	for name, want := range map[string]string{"claude": "added with --add-dir", "pi": "no folder is added for Pi"} {
		if !strings.Contains(Harnesses[name].limits, want) {
			t.Errorf("%s limits lack %q", name, want)
		}
	}
}
