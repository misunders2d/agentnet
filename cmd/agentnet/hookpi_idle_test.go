package main

import (
	"bytes"
	"context"
	"encoding/json"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
	"time"

	"github.com/misunders2d/agentnet/internal/client"
)

// piIdleHarness opens one Pi session on the extension and leaves it alone.
const piIdleHarness = `
import * as fs from "node:fs";
const [ext, file] = process.argv.slice(2);
const h = {}, entries = [];
fs.writeFileSync(file, JSON.stringify({ type: "session", version: 3, id: "S1", cwd: "/" }) + "\n");
const pi = { on: (ev, fn) => { h[ev] = fn; }, sendMessage: () => {}, appendEntry: (customType, data) => {
  const e = { type: "custom", id: "e" + entries.length, parentId: entries.at(-1)?.id ?? null, customType, data };
  entries.push(e); fs.appendFileSync(file, JSON.stringify(e) + "\n");
} };
(await import(ext)).default(pi);
await h.session_start({}, { hasUI: true, isIdle: () => true, ui: { setStatus: () => {}, notify: () => {} },
  sessionManager: { getSessionId: () => "S1", getSessionFile: () => file, getLeafId: () => entries.at(-1)?.id ?? "", getBranch: () => entries } });
console.log("open");
process.stdin.on("data", () => {}).on("end", async () => { await h.session_shutdown({}); process.exit(0); });
`

// An open Pi window with nothing to do goes quiet. The real extension watches
// the real program's database here, so whatever a check writes would start the
// next one: that ran once a second for as long as the window stayed open, and
// had the app reread every chat each time. Tests with a stand-in program, or
// of one check alone, cannot see it.
func TestIdlePiSessionGoesQuiet(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("the call counter is a shell script")
	}
	node, err := exec.LookPath("node")
	if err != nil {
		t.Skip("node not installed")
	}
	if out, err := exec.Command(node, "-e", "process.exit(Number(process.versions.node.split('.')[0]) >= 23 ? 0 : 1)").CombinedOutput(); err != nil {
		t.Skipf("node too old to load TypeScript directly: %s", out)
	}
	home, db := hookClaudeFixture(t)
	dir := t.TempDir()
	self, err := os.Executable()
	if err != nil {
		t.Fatal(err)
	}
	calls, program := filepath.Join(dir, "calls"), filepath.Join(dir, "agentnet")
	write := func(path, text string, mode os.FileMode) {
		t.Helper()
		if err := os.WriteFile(path, []byte(text), mode); err != nil {
			t.Fatal(err)
		}
	}
	write(calls, "", 0o600)
	write(program, "#!/bin/sh\necho >> '"+calls+"'\nexec '"+self+"' \"$@\"\n", 0o700)
	ext := piExtension
	for place, value := range map[string]string{"__AGENTNET_BIN__": program, "__AGENTNET_HOME__": home, "__AGENTNET_HARNESS__": "pi"} {
		quoted, _ := json.Marshal(value)
		ext = bytes.Replace(ext, []byte(`"`+place+`"`), quoted, 1)
	}
	write(filepath.Join(dir, "agentnet.ts"), string(ext), 0o600)
	write(filepath.Join(dir, "harness.mjs"), piIdleHarness, 0o600)

	cmd := exec.Command(node, filepath.Join(dir, "harness.mjs"), filepath.Join(dir, "agentnet.ts"), filepath.Join(dir, "native.jsonl"))
	cmd.Env = append(os.Environ(), "AGENTNET_TEST_AS_PROGRAM=1", client.BackgroundEnv+"=")
	var stdout, stderr bytes.Buffer
	cmd.Stdout, cmd.Stderr = &stdout, &stderr
	stdin, err := cmd.StdinPipe()
	if err != nil {
		t.Fatal(err)
	}
	if err := cmd.Start(); err != nil {
		t.Fatal(err)
	}
	done := make(chan error, 1)
	go func() { done <- cmd.Wait() }()
	t.Cleanup(func() {
		stdin.Close()
		select {
		case err := <-done:
			if err != nil || !strings.Contains(stdout.String(), "open") {
				t.Errorf("Pi stand-in: %v\n%s%s", err, stdout.String(), stderr.String())
			}
		case <-time.After(20 * time.Second):
			cmd.Process.Kill()
			t.Error("the Pi stand-in did not stop")
		}
	})
	count := func() int {
		data, err := os.ReadFile(calls)
		if err != nil {
			t.Fatal(err)
		}
		return bytes.Count(data, []byte("\n"))
	}
	// quiet waits for three seconds in a row without a call.
	quiet := func(after string) {
		t.Helper()
		last, since, stop := count(), time.Now(), time.Now().Add(30*time.Second)
		for time.Since(since) < 3*time.Second {
			if time.Now().After(stop) {
				t.Fatalf("%s: an idle session kept calling agentnet, %d calls so far", after, count())
			}
			time.Sleep(50 * time.Millisecond)
			if n := count(); n != last {
				last, since = n, time.Now()
			}
		}
	}
	for deadline := time.Now().Add(20 * time.Second); count() < 2; time.Sleep(50 * time.Millisecond) {
		if time.Now().After(deadline) {
			t.Fatal("the session never checked")
		}
	}
	quiet("opened")
	var sessions int
	if err := db.QueryRow(`SELECT count(*) FROM reply_sessions`).Scan(&sessions); err != nil || sessions != 1 {
		t.Fatalf("the session did not register as a real one does: %d %v", sessions, err)
	}
	// The session has shown something before, as any used window has: this is
	// the state in which a check recorded itself.
	if _, err := db.Exec(`INSERT INTO attention(harness,session,pos,seen_at) VALUES('pi','S1',0,unixepoch())`); err != nil {
		t.Fatal(err)
	}
	quiet("used before")
	// A running daemon stores the message and keeps its database open, as this
	// test does; macOS then tells no watcher of the write itself.
	daemon, err := client.Open(home)
	if err != nil {
		t.Fatal(err)
	}
	defer daemon.Close()
	ctx, cancel := context.WithCancel(t.Context())
	marking := make(chan struct{})
	go func() { defer close(marking); daemon.MarkWrites(ctx) }()
	defer func() { cancel(); <-marking }()
	quiet("a daemon runs")
	before := count()
	if _, err := db.Exec(`INSERT INTO inbox(id,sender,ts,kind,body,received_at,state) VALUES('new','peer/desk',1,'message','x',unixepoch(),'')`); err != nil {
		t.Fatal(err)
	}
	daemon.NoteChange()
	quiet("a message arrived")
	if count() == before {
		t.Fatal("the session did not notice a new message")
	}
}
