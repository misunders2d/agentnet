package client

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
	"testing/synctest"
	"time"

	"github.com/misunders2d/agentnet/internal/envelope"
	"github.com/misunders2d/agentnet/internal/identity"
	"github.com/misunders2d/agentnet/internal/protocol"
)

const stuckCommand = "fd -d 3 -i agentnet /home/misunderstood"

func localStepFixture(t *testing.T) (*Agent, job, *activityHub, *identity.Identity) {
	t.Helper()
	a, j, h, peerID := activityDeliveryFixture(t)
	if _, err := a.store.db.Exec(`UPDATE inbox SET last_attempt_at=100 WHERE id=?`, j.ID); err != nil { // as a claim sets it
		t.Fatal(err)
	}
	return a, j, h, peerID
}

func TestNativeActivityLocalStepRedaction(t *testing.T) {
	long := "Zm9vYmFyMTIzNDU2Nzg5MGFiY2RlZkdISUpLTE1OT1A"
	for _, v := range []struct{ in, want string }{
		// Ordinary commands and paths stay exactly as they are.
		{stuckCommand, stuckCommand},
		{"grep -rn 'func main' --include=*.go /home/misunderstood/.t3/worktrees/agentnet/fix-stuck-run-visibilit-ecaadee175a68dca/internal", "grep -rn 'func main' --include=*.go /home/misunderstood/.t3/worktrees/agentnet/fix-stuck-run-visibilit-ecaadee175a68dca/internal"},
		{"cat /tmp/75a9e9e7-7154-473a-8612-e8a835ee621f/scratchpad/notes.md", "cat /tmp/75a9e9e7-7154-473a-8612-e8a835ee621f/scratchpad/notes.md"},
		{"go test ./internal/client -run TestLiveControlsAcceptThroughAStalledRequest", "go test ./internal/client -run TestLiveControlsAcceptThroughAStalledRequest"},
		{"git push -u origin fix/stuck-run-visibility && mkdir -p build", "git push -u origin fix/stuck-run-visibility && mkdir -p build"},
		{"line one\n\tline  two\x00‮", "line one line two"},
		// Secrets go, whatever names or shapes them.
		{`curl -H "Authorization: Bearer abc.def-123456" https://x.test/a`, `curl -H "Authorization: [redacted]" https://x.test/a`},
		{`curl -H 'X-Api-Key: short1' https://x.test`, `curl -H 'X-Api-Key: [redacted]' https://x.test`},
		{"curl -u bob:hunter2 https://x.test", "curl -u [redacted] https://x.test"},
		{"git clone https://bob:hunter2@git.test/r.git", "git clone https://[redacted]@git.test/r.git"},
		{"psql postgres://bob:p@ss@db/x", "psql postgres://[redacted]@db/x"},
		{`PASSWORD="two words" API_KEY=abc STRIPE_KEY='k v' run --token tok123 --password=pw --verbose`, `PASSWORD=[redacted] API_KEY=[redacted] STRIPE_KEY=[redacted] run --token [redacted] --password=[redacted] --verbose`},
		{`{"client_secret": "ab cd", "name": "x"}`, `{"client_secret": [redacted] "name": "x"}`},
		{`SECRET="never closed and long`, `SECRET=[redacted]`},
		{"mysql -uroot -phunter2 db", "mysql -uroot -p[redacted] db"},
		{"sshpass -p hunter2 ssh host", "sshpass -p [redacted] ssh host"},
		{"echo ghp_abcdefghij0123456789 sk-ant-abcdefgh1 eyJhbGciOi.eyJzdWIi.sig", "echo [redacted] [redacted] [redacted]"},
		{"echo " + long, "echo [redacted]"},
		{"echo d41d8cd98f00b204e9800998ecf8427e", "echo [redacted]"},
		{"echo '-----BEGIN OPENSSH PRIVATE KEY-----\nAAAA\nBBBB' > k", "echo '[redacted]"},
	} {
		if got := redactStep(v.in); got != v.want {
			t.Errorf("redactStep(%q)\n got %q\nwant %q", v.in, got, v.want)
		}
	}
	// Redacted before it is shortened: a secret at the cut leaves nothing behind.
	at := strings.Repeat("word ", 34) + "TOKEN=hunter2hunter2"
	got := nativeStepText("Bash", at)
	if n := len([]rune(got)); n > nativeStepMax || strings.Contains(got, "hunter") || strings.ContainsAny(got, "\r\n") {
		t.Fatalf("clamp: %d %q", n, got)
	}
	if got := nativeStepText(strings.Repeat("PRIVATE ", 10000), ""); len([]rune(got)) > 60 {
		t.Fatal("unbounded tool name", len(got))
	}
}

func TestNativeActivityLocalStepPreview(t *testing.T) {
	for in, want := range map[string]string{
		`{"command":"ls -la","description":"List"}`:            "ls -la",
		`{"file_path":"/a/b.go","content":"PRIVATE contents"}`: "/a/b.go",
		`{"pattern":"TODO","path":"/home/x/gdrive"}`:           "TODO in /home/x/gdrive",
		`{"CommandLine":"echo hi","WaitMsBeforeAsync":5000}`:   "echo hi",
		`{"Query":"foo","SearchPath":"/src"}`:                  "foo in /src",
		`{"command":["bash","-lc","true"]}`:                    "bash -lc true",
		`{"text":"PRIVATE message","to":"PRIVATE person"}`:     "",
		`"PRIVATE"`: "",
		``:          "",
	} {
		if got := nativeStepPreview(json.RawMessage(in)); got != want {
			t.Errorf("%s: %q, want %q", in, got, want)
		}
	}
}

// Parallel calls: what is left open is what a stuck run hangs on.
func TestNativeActivityLocalStepParallelCalls(t *testing.T) {
	var got []string
	emit := func(s string) { got = append(got, s) }
	var s nativeSteps
	s.start(emit, "a", "Read: hung")
	s.start(emit, "b", "Read: quick")
	s.end(emit, "b")
	s.end(emit, "unknown")
	s.end(emit, "a")
	s.start(emit, strings.Repeat("x", 300), "over-long id")
	if want := []string{"Read: hung", "Read: quick", "Read: hung", "Finished: Read: hung"}; !reflect.DeepEqual(got, want) {
		t.Fatal(got)
	}
	for i := range 100 {
		s.start(emit, string(rune('A'+i)), "x")
	}
	if len(s.open) != nativeStepsOpen {
		t.Fatal("unbounded open steps", len(s.open))
	}
	s.start(func(string) { panic("optional callback") }, "p", "x") // never unwinds the bridge
}

func TestAgyACPLocalStep(t *testing.T) {
	var steps []string
	var kinds []nativeActivity
	b := attachAgyACPBridge(t.Context(), &acpTestInput{}, t.TempDir(), "Original request", "s1", false, true, 0)
	b.onStep = func(s string) { steps = append(steps, s) }
	b.onActivity = func(k nativeActivity) { kinds = append(kinds, k) }
	b.begin()
	update := func(session, u string) {
		b.Write([]byte(`{"jsonrpc":"2.0","method":"session/update","params":{"sessionId":"` + session + `","update":` + u + `}}` + "\n"))
	}
	// As agy 1.5.29 sends it (observed live, December 11, 2026).
	update("s1", `{"sessionUpdate":"tool_call","toolCallId":"c1","name":"run_command","status":"in_progress","kind":"execute","title":"`+stuckCommand+`","rawInput":{"CommandLine":"`+stuckCommand+`","WaitMsBeforeAsync":5000,"toolSummary":"Find"}}`)
	update("s1", `{"sessionUpdate":"tool_call_update","toolCallId":"c1","status":"in_progress"}`)
	update("s1", `{"sessionUpdate":"tool_call_update","toolCallId":"c1","status":"completed","kind":"execute","rawOutput":{"output":"PRIVATE output"},"content":[{"type":"content","content":{"type":"text","text":"PRIVATE output"}}]}`)
	update("s1", `{"sessionUpdate":"tool_call","toolCallId":"c2","kind":"other","title":"list_issues","rawInput":{"body":"PRIVATE"},"content":[{"type":"diff"}]}`)
	update("s1", `{"sessionUpdate":"tool_call","toolCallId":9,"kind":"read","title":9,"rawInput":{"AbsolutePath":"/a/b"}}`)
	update("other", `{"sessionUpdate":"tool_call","toolCallId":"c3","kind":"execute","title":"PRIVATE"}`)
	update("s1", `{"sessionUpdate":"agent_message_chunk","content":{"type":"text","text":"the answer"}}`)
	if want := []string{"Command: " + stuckCommand, "Finished: Command: " + stuckCommand, "Tool: list_issues", "Read: /a/b"}; !reflect.DeepEqual(steps, want) {
		t.Fatalf("%q", steps)
	}
	if want := []nativeActivity{activityCommand, activityTool, activityReading, activityAnswer}; !reflect.DeepEqual(kinds, want) || b.run.String() != "the answer" || b.bad {
		t.Fatal(kinds, b.run.String(), b.bad)
	}
}

func TestClaudeLocalStep(t *testing.T) {
	b, _, out := claudeAdapterFixture(t)
	var steps []string
	b.onStep = func(s string) { steps = append(steps, s) }
	use := func(session string, replay bool, blocks ...any) {
		claudeAdapterEvent(b, map[string]any{"type": "assistant", "session_id": session, "isReplay": replay, "message": map[string]any{"role": "assistant", "content": blocks}})
	}
	tool := func(id, name string, input any) map[string]any {
		return map[string]any{"type": "tool_use", "id": id, "name": name, "input": input}
	}
	use("owned", true, tool("r", "Bash", map[string]string{"command": "PRIVATE replay"}))
	use("owned", false, map[string]string{"type": "text", "text": "PRIVATE words"}, tool("a", "Bash", map[string]string{"command": stuckCommand}), tool("b", "Grep", map[string]string{"pattern": "x", "path": "/home/x"}))
	use("owned", false, tool("c", "Write", map[string]string{"file_path": "/a/b", "content": "PRIVATE"}))
	use("owned", false, map[string]any{"type": "tool_use", "name": 9})
	for _, id := range []string{"c", "b"} {
		claudeAdapterEvent(b, map[string]any{"type": "user", "session_id": "owned", "message": map[string]any{"role": "user", "content": []any{map[string]string{"type": "tool_result", "tool_use_id": id, "content": "PRIVATE"}}}})
	}
	want := []string{"Bash: " + stuckCommand, "Grep: x in /home/x", "Write: /a/b", "Grep: x in /home/x", "Bash: " + stuckCommand}
	if !reflect.DeepEqual(steps, want) || b.failed || out.Len() != 0 {
		t.Fatalf("%q %v %q", steps, b.failed, out)
	}
}

func TestCodexLocalStep(t *testing.T) {
	in, out := io.Pipe()
	defer in.Close()
	defer out.Close()
	var steps []string
	var answer bytes.Buffer
	b := &codexRoomBridge{ctx: t.Context(), input: out, output: &answer, thread: "owned", turn: "attempt", onStep: func(s string) { steps = append(steps, s) }}
	event := func(method, thread, item string) {
		b.event([]byte(`{"method":"` + method + `","params":{"threadId":"` + thread + `","turnId":"attempt","item":` + item + `}}`))
	}
	command := `{"type":"commandExecution","id":"i1","command":"` + stuckCommand + `","cwd":"/home","commandActions":[],"aggregatedOutput":null}`
	event("item/started", "other", `{"type":"commandExecution","id":"x","command":"PRIVATE"}`)
	event("item/started", "owned", `{"type":"reasoning","id":"r","summary":["PRIVATE"],"content":[]}`)
	event("item/started", "owned", `{"type":"agentMessage","id":"m","text":"PRIVATE"}`)
	event("item/started", "owned", command)
	event("item/completed", "owned", command)
	event("item/started", "owned", `{"type":"fileChange","id":"i2","changes":[{"path":"/a","kind":"update","diff":"PRIVATE"},{"path":"/b"}]}`)
	event("item/started", "owned", `{"type":"webSearch","id":"i3","query":"golang fuse"}`)
	event("item/started", "owned", `{"type":"mcpToolCall","id":"i4","server":"linear","tool":"list_issues","arguments":{"query":"stuck","body":"PRIVATE"}}`)
	event("item/started", "owned", `{"type":"dynamicToolCall","id":"i5","tool":"agentnet_room","arguments":{"text":"PRIVATE"}}`)
	want := []string{"Command: " + stuckCommand, "Finished: Command: " + stuckCommand, "Edit: /a /b", "Web search: golang fuse", "linear list_issues: stuck", "agentnet_room"}
	if !reflect.DeepEqual(steps, want) || answer.Len() != 0 {
		t.Fatalf("%q %q", steps, answer.String())
	}
}

func TestPiLocalStep(t *testing.T) {
	b, _, out := piBridgeFixture(t)
	var steps []string
	b.onStep = func(s string) { steps = append(steps, s) }
	for _, raw := range []string{
		`{"type":"tool_execution_start","toolCallId":"1","toolName":"bash","args":{"command":"` + stuckCommand + `"}}`,
		`{"type":"tool_execution_start","toolCallId":"2","toolName":"read","args":{"path":"/a/b"}}`,
		`{"type":"tool_execution_end","toolCallId":"2","toolName":"read","result":"PRIVATE"}`,
		`{"type":"tool_execution_start","toolCallId":3,"toolName":9,"args":"PRIVATE"}`,
	} {
		b.event([]byte(raw))
	}
	if want := []string{"bash: " + stuckCommand, "read: /a/b", "bash: " + stuckCommand}; !reflect.DeepEqual(steps, want) || b.failed || out.Len() != 0 {
		t.Fatalf("%q %v", steps, b.failed)
	}
}

// The whole path: a tool hangs, the stall notice fires, and the owner still
// sees the category and the exact step; a resumed or ended run says so.
func TestRunVisibilityStallKeepsLastStepForOwner(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		a, j, _, _ := localStepFixture(t)
		ctx, cancel := context.WithCancel(t.Context())
		done := make(chan struct{})
		activity := newRunActivity()
		go func() {
			defer close(done)
			a.watchRunActivity(ctx, ctx, j, activity, func() bool { return true })
		}()
		defer func() { cancel(); <-done }()
		detail := func() (d string) {
			t.Helper()
			if err := a.store.db.QueryRow(`SELECT coalesce(detail,'') FROM inbox WHERE id=?`, j.ID).Scan(&d); err != nil {
				t.Fatal(err)
			}
			return d
		}
		activity.report(activityCommand)
		activity.reportStep("Command: first")
		time.Sleep(5 * time.Second)
		activity.reportStep("Command: " + stuckCommand) // same category, another command
		time.Sleep(5 * time.Second)
		if got := a.LocalRunDetail(j.ID); got != "Command: "+stuckCommand {
			t.Fatalf("working step %q", got)
		}
		time.Sleep(runStallNotice + time.Minute)
		if got := detail(); !strings.HasPrefix(got, "Seems stuck: no harness output or progress for 15 minutes (last: Running a command). Running since ") || strings.Contains(got, "fd") {
			t.Fatalf("stall notice %q", got)
		}
		if got := a.LocalRunDetail(j.ID); got != "Command: "+stuckCommand {
			t.Fatalf("stalled step %q", got)
		}
		activity.reportStep(nativeStepPrefix + "Command: " + stuckCommand)
		time.Sleep(5 * time.Second)
		if got := a.LocalRunDetail(j.ID); got != "Finished: Command: "+stuckCommand || strings.HasPrefix(detail(), "Seems stuck") {
			t.Fatalf("resumed: %q %q", got, detail())
		}
	})
}

func TestRunVisibilityStallNamesOnlyAPublicCategoryOnce(t *testing.T) {
	s := securityStore(t)
	for detail, want := range map[string]string{
		"Searching\nReported at 2026-10-15T22:00:00Z": " (last: Searching)",
		"Reading files": " (last: Reading files)",
		"Thinking: Checking totals\nReported at 2026-10-15T22:00:00Z": "",
		"Running a command " + stuckCommand:                           "",
		"Running since 1970-01-01T00:01:40Z. Stop is available; x.":   "",
		"": "",
	} {
		if got := lastPublicActivity(detail); got != want {
			t.Errorf("%q: %q, want %q", detail, got, want)
		}
		if _, err := s.db.Exec(`INSERT OR REPLACE INTO inbox(id,sender,ts,kind,body,received_at,state,last_attempt_at,detail) VALUES('run','p/d',1,'task','x',1,'running',100,?)`, detail); err != nil {
			t.Fatal(err)
		}
		for i, fresh := range []bool{true, false} { // the second look keeps the first notice and does not alert again
			if got, err := s.markRunVisibility("run", true); err != nil || got != fresh {
				t.Fatal(i, got, err)
			}
			var stored string
			s.db.QueryRow(`SELECT detail FROM inbox WHERE id='run'`).Scan(&stored)
			if !strings.HasPrefix(stored, "Seems stuck: no harness output or progress for 15 minutes"+want+". Running since 1970-01-01T00:01:40Z. ") {
				t.Fatalf("%q", stored)
			}
		}
	}
}

// Every way a run ends, stops or starts again leaves no local step behind,
// and only the exact running attempt writes one.
func TestRunVisibilityLocalStepClearsWithTheRun(t *testing.T) {
	// Keep the telemetry deadline on the test clock so disk scheduling cannot
	// consume it during this state-transition check.
	synctest.Test(t, testRunVisibilityLocalStepClearsWithTheRun)
}

func testRunVisibilityLocalStepClearsWithTheRun(t *testing.T) {
	a, j, _, _ := localStepFixture(t)
	s := a.store
	stored := func() (d string) {
		t.Helper()
		if err := s.db.QueryRow(`SELECT local_detail FROM inbox WHERE id=?`, j.ID).Scan(&d); err != nil {
			t.Fatal(err)
		}
		return d
	}
	for name, end := range map[string]func() error{
		"answered":    func() error { return a.endJob(j.ID, stateAnswered, "", j.nativeAttempt) },
		"failed":      func() error { return a.endJob(j.ID, stateJobFailed, "why", j.nativeAttempt) },
		"cancelled":   func() error { return a.endJob(j.ID, stateCancelled, "", j.nativeAttempt) },
		"needs human": func() error { return a.endJob(j.ID, stateNeedHuman, "why", j.nativeAttempt) },
		"stop asked": func() error { // as Cancel, which also needs a daemon here
			_, err := s.db.Exec(`UPDATE inbox SET state = ? WHERE id = ? AND state = ?`, stateCancelReq, j.ID, stateRunning)
			return err
		},
		"daemon died": s.interruptRunning,
		"new attempt": func() error {
			_, err := s.db.Exec(`UPDATE inbox SET attempts=attempts+1 WHERE id=?`, j.ID)
			return err
		},
	} {
		if _, err := s.db.Exec(`UPDATE inbox SET state='running',attempts=1 WHERE id=?`, j.ID); err != nil {
			t.Fatal(err)
		}
		if err := s.markLocalDetail(t.Context(), j, "Command: "+stuckCommand); err != nil || a.LocalRunDetail(j.ID) == "" {
			t.Fatal(name, "not recorded", err)
		}
		if _, err := s.markRunVisibility(j.ID, true); err != nil || stored() == "" {
			t.Fatal(name, "a stall lost the step", err)
		}
		if err := end(); err != nil {
			t.Fatal(name, err)
		}
		if stored() != "" || a.LocalRunDetail(j.ID) != "" {
			t.Fatal(name, "left", stored())
		}
		if err := s.markLocalDetail(t.Context(), j, "late"); err != nil || stored() != "" {
			t.Fatal(name, "late step stored", err)
		}
	}
}

// PRIVACY: the local step never reaches anyone else, while running or stuck.
func TestRunVisibilityLocalStepNeverLeavesThisDevice(t *testing.T) {
	a, j, h, peerID := localStepFixture(t)
	const canary = "CANARYSTEP"
	activityAvailability(a, j.From, true)
	nativeProgressPersisted(t, a.store, j, nativeProgress{kind: activityCommand, at: time.Date(2026, 10, 15, 22, 0, 0, 0, time.UTC)})
	if err := a.store.markLocalDetail(t.Context(), j, "Command: cat /home/"+canary); err != nil {
		t.Fatal(err)
	}
	var due int
	if a.store.db.QueryRow(`SELECT status_due FROM inbox WHERE id=?`, j.ID).Scan(&due); due != 1 {
		t.Fatal("a local step asked for a status to the peer", due)
	}
	a.tellStatus(t.Context(), j.ID)
	if _, err := a.store.markRunVisibility(j.ID, true); err != nil {
		t.Fatal(err)
	}
	a.noteStatus(j.ID) // stuck
	a.tellStatus(t.Context(), j.ID)
	if err := a.endJob(j.ID, stateJobFailed, "", j.nativeAttempt); err != nil {
		t.Fatal(err)
	}
	a.tellStatus(t.Context(), j.ID)
	if len(h.posted) < 2 {
		t.Fatal("no statuses to check", len(h.posted))
	}
	for i, env := range h.posted {
		inner, err := envelope.Open(env, peerID, j.From, a.Self())
		if err != nil {
			t.Fatal(err)
		}
		var st envelope.Status
		if json.Unmarshal([]byte(inner.Body), &st) != nil || strings.Contains(inner.Body, canary) || st.State == stateRunning && st.Detail != "" && !publicActivityDetail(st.Detail) {
			t.Fatalf("peer status: %s", inner.Body)
		}
		if i == 0 && !strings.HasPrefix(st.Detail, "Running a command\nReported at ") {
			t.Fatalf("public category lost: %+v", st)
		}
	}
	var leaked int
	if err := a.store.db.QueryRow(`SELECT count(*) FROM outbox WHERE body LIKE '%'||?||'%' OR envelope LIKE '%'||?||'%'`, canary, canary).Scan(&leaked); err != nil || leaked != 0 {
		t.Fatal("sent rows name the local step", leaked, err)
	}
	// Fail closed for code not written yet: nothing else in this package (which
	// sends statuses, review reports, history and prompts) may touch it.
	files, err := filepath.Glob("*.go")
	if err != nil {
		t.Fatal(err)
	}
	for _, f := range files {
		if strings.HasSuffix(f, "_test.go") || f == "localstep.go" {
			continue
		}
		src, err := os.ReadFile(f)
		if err != nil {
			t.Fatal(err)
		}
		if bytes.Contains(src, []byte("local_detail")) || bytes.Contains(src, []byte("LocalRunDetail")) {
			t.Errorf("%s reads the owner's local step; only the owner's own screen may", f)
		}
	}
}

// PRIVACY: a real review report of a stuck run, as its steward receives it.
func TestRunVisibilityLocalStepNotInReviewReport(t *testing.T) {
	w := newWorld(t, "")
	runAgent(t, w.alice)
	persons(t, w.alice)
	host := w.bob
	if _, err := host.GrantOperatorPerson(tctx(t), w.alice.Address); err != nil {
		t.Fatal(err)
	}
	j := job{ID: protocol.NewID(), nativeAttempt: 1}
	if _, err := host.store.db.Exec(`INSERT INTO inbox(id,sender,ts,kind,body,received_at,state,attempts,last_attempt_at,detail)
		VALUES(?,?,0,?,'run the export',0,'running',1,100,'Running a command')`, j.ID, w.alice.Address, envelope.KindTask); err != nil {
		t.Fatal(err)
	}
	if err := host.store.markLocalDetail(t.Context(), j, "Command: fd CANARYSTEP"); err != nil {
		t.Fatal(err)
	}
	if fresh, err := host.store.markRunVisibility(j.ID, true); err != nil || !fresh || host.LocalRunDetail(j.ID) == "" {
		t.Fatal(fresh, err, host.LocalRunDetail(j.ID))
	}
	host.sendReviewNotice(tctx(t))
	var body string
	for deadline := time.Now().Add(20 * time.Second); body == ""; time.Sleep(20 * time.Millisecond) {
		w.alice.store.db.QueryRow(`SELECT body FROM inbox WHERE status=?`, envelope.StatusReviewNotice).Scan(&body)
		if body == "" && time.Now().After(deadline) {
			t.Fatal("no review report arrived")
		}
	}
	if !strings.Contains(body, j.ID) || strings.Contains(body, "CANARYSTEP") || !strings.Contains(body, "(last: Running a command)") {
		t.Fatalf("review report: %s", body)
	}
}
