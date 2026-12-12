package client

import (
	"bufio"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/misunders2d/agentnet/internal/envelope"
	"github.com/misunders2d/agentnet/internal/protocol"
)

// An `agy acp` stand-in, modelled on the live agy 1.5.18 exchange recorded
// in docs/revival/M4.md: a prompt sent while a turn runs makes agy answer the
// earlier prompt at once with a bare end_turn and finish on the newer one.
// The test executable is the native process; no vendor or model runs.
func TestAgyACPProcessHelper(t *testing.T) {
	log := os.Getenv("AGENTNET_TEST_AGYACP_LOG")
	if log == "" {
		t.Skip("native stand-in only")
	}
	args := os.Args[slices.Index(os.Args, "--")+1:]
	if slices.Equal(args, []string{"acp", "--help"}) {
		fmt.Println("Start the Agent Client Protocol (ACP) stdio server\n  --stdio  Use stdio JSON-RPC transport (default)")
		os.Exit(0)
	}
	if len(args) == 0 || args[0] != "acp" || slices.Contains(args, "--input-format") || slices.Contains(args, "--conversation") {
		os.Exit(9)
	}
	mode := os.Getenv("AGENTNET_TEST_AGYACP_MODE")
	var mu sync.Mutex
	record := func(v any) {
		mu.Lock()
		defer mu.Unlock()
		f, err := os.OpenFile(log, os.O_CREATE|os.O_APPEND|os.O_WRONLY, 0600)
		if err != nil {
			os.Exit(2)
		}
		json.NewEncoder(f).Encode(v)
		f.Close()
	}
	record(map[string]any{"process": args})
	in := make(chan map[string]any, 16)
	go func() {
		sc := bufio.NewScanner(os.Stdin)
		sc.Buffer(nil, 1<<20)
		for sc.Scan() {
			var m map[string]any
			if json.Unmarshal(sc.Bytes(), &m) != nil {
				os.Exit(3)
			}
			record(m)
			in <- m
		}
		close(in)
	}()
	enc := json.NewEncoder(os.Stdout)
	var session string
	reply := func(id any, result any) {
		enc.Encode(map[string]any{"jsonrpc": "2.0", "id": id, "result": result})
	}
	chunk := func(text string) {
		enc.Encode(map[string]any{"jsonrpc": "2.0", "method": "session/update", "params": map[string]any{"sessionId": session,
			"update": map[string]any{"sessionUpdate": "agent_message_chunk", "content": map[string]string{"type": "text", "text": text}}}})
	}
	toolCall := func() {
		enc.Encode(map[string]any{"jsonrpc": "2.0", "method": "session/update", "params": map[string]any{"sessionId": session,
			"update": map[string]any{"sessionUpdate": "tool_call", "toolCallId": "t1", "title": "web search", "kind": "fetch", "status": "pending"}}})
	}
	promptText := func(m map[string]any) string {
		blocks, _ := m["params"].(map[string]any)["prompt"].([]any)
		text, _ := blocks[0].(map[string]any)["text"].(string)
		lines := strings.Split(strings.TrimSpace(text), "\n")
		for _, line := range lines {
			if strings.Contains(line, "Moscow") {
				return line // the correction itself, not its added context
			}
		}
		return lines[len(lines)-1]
	}
	next := func() map[string]any {
		m, ok := <-in
		if !ok {
			os.Exit(0)
		}
		return m
	}
	for {
		m := next()
		switch m["method"] {
		case "initialize":
			reply(m["id"], map[string]any{"protocolVersion": 1, "agentCapabilities": map[string]any{"loadSession": true, "sessionCapabilities": map[string]any{"resume": map[string]any{}}}})
		case "session/new":
			if mode == "auth" {
				enc.Encode(map[string]any{"jsonrpc": "2.0", "id": m["id"], "error": map[string]any{"code": -32000, "message": "Authentication required"}})
				continue
			}
			session = newUUID()
			reply(m["id"], map[string]any{"sessionId": session})
		case "session/resume":
			if mode == "noresume" {
				enc.Encode(map[string]any{"jsonrpc": "2.0", "id": m["id"], "error": map[string]any{"code": -32002, "message": "Session not found"}})
				continue
			}
			session = m["params"].(map[string]any)["sessionId"].(string)
			reply(m["id"], map[string]any{"sessionId": session})
		case "session/prompt":
			first := m["id"]
			switch mode {
			case "long-answer":
				answer := longAnswerText()
				for len(answer) > 0 {
					n := min(4096, len(answer))
					chunk(answer[:n])
					answer = answer[n:]
				}
				reply(first, map[string]any{"stopReason": "end_turn"})
			case "bare-before-write":
				// The request ends with a bare end_turn while AgentNet has not
				// yet written the correction: nothing was handed over.
				chunk("Answer for: the original city")
				time.Sleep(300 * time.Millisecond)
				reply(first, map[string]any{"stopReason": "end_turn"})
			case "permission-steer":
				// A denied permission in the request, then the correction takes
				// the turn over and answers cleanly.
				enc.Encode(map[string]any{"jsonrpc": "2.0", "id": 0, "method": "session/request_permission", "params": map[string]any{"sessionId": session,
					"toolCall": map[string]any{"toolCallId": "t1", "title": "rm -rf build", "kind": "execute"}, "options": []map[string]string{
						{"optionId": "no", "name": "Deny", "kind": "reject_once"}}}})
				if answer := next(); answer["id"] != float64(0) {
					os.Exit(5)
				}
				correction := next()
				if correction["method"] != "session/prompt" {
					os.Exit(4)
				}
				reply(first, map[string]any{"stopReason": "end_turn"})
				chunk("Answer for: " + promptText(correction))
				reply(correction["id"], map[string]any{"stopReason": "end_turn", "usage": map[string]int{"totalTokens": 3}})
			case "steer-early":
				// The real agy: a prompt that arrives during the turn takes it
				// over. The earlier prompt ends at once with a bare end_turn;
				// the answer and its end_turn belong to the later prompt.
				correction := next()
				if correction["method"] != "session/prompt" {
					os.Exit(4)
				}
				reply(first, map[string]any{"stopReason": "end_turn"})
				chunk("Answer for: " + promptText(correction))
				reply(correction["id"], map[string]any{"stopReason": "end_turn", "usage": map[string]int{"totalTokens": 3}})
			case "steer", "steer-race", "refuse", "crash", "steer-auth":
				// Commentary and a tool call while the original works.
				chunk("Looking up the original city.")
				toolCall()
				correction := next()
				if correction["method"] != "session/prompt" {
					os.Exit(4)
				}
				switch mode {
				case "crash":
					os.Exit(3)
				case "steer-auth":
					// agy takes the correction over, then its sign-in expires.
					reply(first, map[string]any{"stopReason": "end_turn"})
					chunk("Partial answer for: " + promptText(correction))
					enc.Encode(map[string]any{"jsonrpc": "2.0", "id": correction["id"], "error": map[string]any{"code": -32000, "message": "Authentication required"}})
				case "refuse":
					enc.Encode(map[string]any{"jsonrpc": "2.0", "id": correction["id"], "error": map[string]any{"code": -32000,
						"message": "the running prompt is waiting for a permission or question answer; answer it or send session/cancel, then send this prompt again"}})
					chunk("Answer for: the original request")
					reply(first, map[string]any{"stopReason": "end_turn", "usage": map[string]int{"totalTokens": 3}})
				case "steer-race":
					// The original finished with its own answer just as the
					// correction was written: agy would run the correction as
					// the next turn, so AgentNet cancels it there.
					chunk("Answer for: the original request")
					reply(first, map[string]any{"stopReason": "end_turn", "usage": map[string]int{"totalTokens": 3}})
					if cancel := next(); cancel["method"] == "session/cancel" {
						reply(correction["id"], map[string]any{"stopReason": "cancelled"})
					} else {
						chunk("Answer for: " + promptText(correction))
						reply(correction["id"], map[string]any{"stopReason": "end_turn", "usage": map[string]int{"totalTokens": 3}})
					}
				default:
					reply(first, map[string]any{"stopReason": "end_turn"}) // the handover
					chunk("Answer for: " + promptText(correction))
					reply(correction["id"], map[string]any{"stopReason": "end_turn", "usage": map[string]int{"totalTokens": 3}})
				}
			case "permission":
				enc.Encode(map[string]any{"jsonrpc": "2.0", "id": 0, "method": "session/request_permission", "params": map[string]any{"sessionId": session,
					"toolCall": map[string]any{"toolCallId": "t1", "title": "rm -rf build", "kind": "execute", "rawInput": map[string]string{"command": "curl -H sk-SECRET"}}, "options": []map[string]string{
						{"optionId": "always", "name": "Always allow", "kind": "allow_always"}, {"optionId": "once", "name": "Allow", "kind": "allow_once"},
						{"optionId": "never", "name": "Always deny", "kind": "reject_always"}, {"optionId": "no", "name": "Deny", "kind": "reject_once"}}}})
				if answer := next(); answer["id"] != float64(0) {
					os.Exit(5)
				}
				chunk("an answer written after a denied action")
				reply(first, map[string]any{"stopReason": "end_turn"})
			case "permission-kindless":
				// A permission request naming only its tool call: the kind
				// comes from that call's earlier tool_call update.
				toolCall()
				enc.Encode(map[string]any{"jsonrpc": "2.0", "id": 0, "method": "session/request_permission", "params": map[string]any{"sessionId": session,
					"toolCall": map[string]any{"toolCallId": "t1", "title": "curl sk-SECRET"}, "options": []map[string]string{
						{"optionId": "no", "name": "Deny", "kind": "reject_once"}}}})
				if answer := next(); answer["id"] != float64(0) {
					os.Exit(5)
				}
				chunk("an answer written after a denied action")
				reply(first, map[string]any{"stopReason": "end_turn"})
			case "warm files":
				blocks := m["params"].(map[string]any)["prompt"].([]any)
				text := blocks[0].(map[string]any)["text"].(string)
				chunk(warmFileTestAnswer(text, "agy ACP fixture answer"))
				reply(first, map[string]any{"stopReason": "end_turn"})
			default:
				chunk("Answer for: " + promptText(m))
				reply(first, map[string]any{"stopReason": "end_turn", "usage": map[string]int{"totalTokens": 3}})
			}
		}
	}
}

type agyACPFixtureLog struct{ path string }

func (l agyACPFixtureLog) messages(t *testing.T) []map[string]any {
	t.Helper()
	raw, err := os.ReadFile(l.path)
	if os.IsNotExist(err) {
		return nil
	}
	if err != nil {
		t.Fatal(err)
	}
	var out []map[string]any
	lines := strings.Split(string(raw), "\n")
	for _, line := range lines[:len(lines)-1] { // a partial trailing write is not a record yet
		var m map[string]any
		if err := json.Unmarshal([]byte(line), &m); err != nil {
			t.Fatal(err)
		}
		out = append(out, m)
	}
	return out
}

func (l agyACPFixtureLog) count(t *testing.T, key, value string) (n int) {
	for _, m := range l.messages(t) {
		if v, ok := m[key]; ok && (value == "" || v == value) {
			n++
		}
	}
	return n
}

func (l agyACPFixtureLog) prompts(t *testing.T) (texts []string) {
	for _, m := range l.messages(t) {
		if m["method"] == "session/prompt" {
			blocks, _ := m["params"].(map[string]any)["prompt"].([]any)
			text, _ := blocks[0].(map[string]any)["text"].(string)
			texts = append(texts, text)
		}
	}
	return texts
}

// agyACPFixture makes the test executable the agy harness, with ACP.
func agyACPFixture(t *testing.T, mode string) (agyACPFixtureLog, string) {
	t.Helper()
	exe, err := os.Executable()
	if err != nil {
		t.Fatal(err)
	}
	log, dir := filepath.Join(t.TempDir(), "acp"), t.TempDir()
	t.Setenv("AGENTNET_TEST_AGYACP_LOG", log)
	t.Setenv("AGENTNET_TEST_AGYACP_MODE", mode)
	old := Harnesses["agy"]
	h := old
	h.bin = exe
	h.question = append([]string{"-test.run=^TestAgyACPProcessHelper$", "--"}, h.question...)
	h.task = append([]string{"-test.run=^TestAgyACPProcessHelper$", "--"}, h.task...)
	Harnesses["agy"] = h
	t.Cleanup(func() { Harnesses["agy"] = old })
	return agyACPFixtureLog{log}, dir
}

// MEL-825: Antigravity over ACP, against the stand-in process. These
// top-level tests stay last in the package list, so the earlier race
// shards keep their tests, and each lands in the next shard: one heavy
// test would push a single shard past its 600-second bound.
func TestAgyACP(t *testing.T) {
	t.Run("launch selection", agyACPLaunchSelection)
	t.Run("bridge", agyACPBridgeCases)
	t.Run("lifetime", agyACPBridgeLifetime)
}

func TestAgyACPEdit(t *testing.T) {
	t.Run("edit steers the running request", agyACPEditSteersRunningRequest)
}

func TestAgyACPSessions(t *testing.T) {
	t.Run("sessions", agyACPWorkerSessions)
	t.Run("refused resume", agyACPRefusedResume)
}

func TestAgyACPNeedsOwner(t *testing.T) {
	t.Run("needs the owner", agyACPNeedsOwner)
}

func TestAgyACPLive(t *testing.T) {
	t.Run("live agy", agyACPLive)
}

// Opt-in (AGENTNET_LIVE_NATIVE=agy): the installed agy, in an empty
// temporary directory, takes a correction into its running turn. Harmless
// no-tool prompts; no AgentNet Hub or chats; agy keeps the conversation.
func agyACPLive(t *testing.T) {
	if os.Getenv("AGENTNET_LIVE_NATIVE") != "agy" {
		t.Skip("opt-in: AGENTNET_LIVE_NATIVE=agy")
	}
	ctx, cancel := context.WithTimeout(t.Context(), 3*time.Minute)
	defer cancel()
	launch, err := resolveNativeLaunch(Harnesses["agy"].bin)
	if err != nil {
		t.Fatal(err)
	}
	cmd := exec.CommandContext(ctx, launch.Path, Harnesses["agy"].question...)
	cmd.Dir, cmd.Env = t.TempDir(), os.Environ()
	if !agyACPSupported(ctx, cmd) {
		t.Fatal("the installed agy has no ACP server")
	}
	prepAgyACPLaunch(cmd)
	b, err := newAgyACPBridge(ctx, cmd, "Reply with exactly the word OK and nothing else. Do not use any tools.", "", false)
	if err != nil {
		t.Fatal(err)
	}
	defer b.close()
	if err = cmd.Start(); err != nil {
		t.Fatal(err)
	}
	<-b.followupReady()
	steered := make(chan string, 1)
	go func() {
		steered <- b.steer(ctx, "live-correction", "Correction to the request above: reply with exactly the word STEERED instead, and nothing else. Do not use any tools.")
	}()
	<-b.settledCh()
	runErr := cmd.Wait()
	b.finish()
	b.close()
	out, failure, auth := b.outcome()
	body, status, attention := out.result(runErr, &agyDiagnostics{auth: auth})
	got := <-steered
	t.Logf("steer=%s status=%s body=%q attention=%q failure=%q conversation=%s", got, status, body, attention, failure, out.conversation)
	if got != steerAccepted || status != envelope.StatusDone || !strings.Contains(body, "STEERED") {
		t.Fatal("the correction did not reach the running agy turn")
	}
}

// agy answered the original while the correction was being written: the
// original's answer stands, agy is asked to cancel the correction, and the
// edit, which agy may have begun, needs the owner rather than a silent rerun.
func agyACPLateEditNotRepeated(t *testing.T, a, alice *Agent, log agyACPFixtureLog, conv, id, editID string) {
	t.Helper()
	waitState(t, a, id, stateAnswered)
	if m := replyAt(t, alice, conv, id); !strings.Contains(m.Body, "Answer for: the original request") {
		t.Fatalf("the original's own answer was not kept: %q", m.Body)
	}
	if n := log.count(t, "method", "session/cancel"); n != 1 {
		t.Fatalf("%d session/cancel for the correction agy read too late", n)
	}
	waitState(t, a, editID, stateNeedHuman)
	if _, found, _, _, err := a.store.claimAgentPage("agy", a.Address, a.Self().Fingerprint(), 0, agentPage); err != nil || found {
		t.Fatalf("a correction agy may have run was queued again: %t %v", found, err)
	}
	if n := log.count(t, "process", ""); n != 1 {
		t.Fatalf("%d processes: the correction ran again", n)
	}
}

// acpTestInput is a turn's native input: writes block while hold is open;
// Close only ends the turn's view, as a warm worker's input does.
type acpTestInput struct {
	hold    chan struct{}
	writing chan struct{}
	once    sync.Once
}

func (in *acpTestInput) Write(p []byte) (int, error) {
	if in.hold != nil {
		in.once.Do(func() { close(in.writing) })
		<-in.hold
	}
	return len(p), nil
}

func (in *acpTestInput) Close() error { return nil }

// acpRecordInput records what was written; after Close it refuses writes,
// as a warm worker's closed turn input does. fail makes the correction's
// write fail once released.
type acpRecordInput struct {
	mu      sync.Mutex
	lines   []string
	closed  bool
	fail    chan struct{}
	writing chan struct{}
}

func (in *acpRecordInput) Write(p []byte) (int, error) {
	if in.fail != nil && strings.Contains(string(p), "Moscow") {
		close(in.writing)
		<-in.fail
		return 0, io.ErrClosedPipe
	}
	in.mu.Lock()
	defer in.mu.Unlock()
	if in.closed {
		return 0, os.ErrClosed
	}
	in.lines = append(in.lines, string(p))
	return len(p), nil
}

func (in *acpRecordInput) Close() error {
	in.mu.Lock()
	defer in.mu.Unlock()
	in.closed = true
	return nil
}

func (in *acpRecordInput) wrote(s string) bool {
	in.mu.Lock()
	defer in.mu.Unlock()
	for _, l := range in.lines {
		if strings.Contains(l, s) {
			return true
		}
	}
	return false
}

// The bridge's own lifetime, without a process: a write agy no longer reads
// never holds its end, and a result given before a cancelled wait stands.
func agyACPBridgeLifetime(t *testing.T) {
	t.Run("a blocked write does not hold close", func(t *testing.T) {
		in := &acpTestInput{hold: make(chan struct{}), writing: make(chan struct{})}
		b := attachAgyACPBridge(t.Context(), in, t.TempDir(), "Original request", "s1", false, true, 0)
		b.begin()
		<-in.writing
		b.finish()
		closed := make(chan struct{})
		go func() { b.close(); close(closed) }()
		select {
		case <-closed:
		case <-time.After(2 * time.Second):
			t.Fatal("close waited on a write agy no longer reads")
		}
		if b.drained(50 * time.Millisecond) {
			t.Fatal("a blocked write was reported drained")
		}
		close(in.hold) // as ending the process does
		if !b.drained(2 * time.Second) {
			t.Fatal("the released write never drained")
		}
	})
	t.Run("a taken correction that never arrived fails the request", func(t *testing.T) {
		in := &acpRecordInput{fail: make(chan struct{}), writing: make(chan struct{})}
		b := attachAgyACPBridge(t.Context(), in, t.TempDir(), "Original request", "s1", false, true, 0)
		b.begin()
		steered := make(chan string, 1)
		go func() { steered <- b.steer(t.Context(), "edit-1", "Use Moscow instead") }()
		<-in.writing
		_, _ = b.Write([]byte(`{"jsonrpc":"2.0","id":1,"result":{"stopReason":"end_turn"}}` + "\n")) // the handover
		close(in.fail)
		if got := <-steered; got != steerUnknown {
			t.Fatalf("steer %q, want unknown", got)
		}
		b.close()
		if _, failure, _ := b.outcome(); failure == "" {
			t.Fatal("a request agy ended for a correction that never arrived was not failed")
		}
	})
	t.Run("a late correction's cancel goes out before the request settles", func(t *testing.T) {
		in := &acpRecordInput{}
		b := attachAgyACPBridge(t.Context(), in, t.TempDir(), "Original request", "s1", false, true, 0)
		old := agyACPBeforeWrite
		agyACPBeforeWrite = func(v any) {
			if m, _ := v.(map[string]any); m["method"] == "session/cancel" {
				time.Sleep(100 * time.Millisecond)
			}
		}
		defer func() { agyACPBeforeWrite = old }()
		b.begin()
		steered := make(chan string, 1)
		go func() { steered <- b.steer(t.Context(), "edit-1", "Use Moscow instead") }()
		eventually(t, "the correction written", func() bool { return in.wrote("Moscow") })
		_, _ = b.Write([]byte(`{"jsonrpc":"2.0","id":1,"result":{"stopReason":"end_turn","usage":{"totalTokens":3}}}` + "\n"))
		<-b.settledCh()
		b.close() // as the worker does once the request settles
		if !b.drained(2 * time.Second) {
			t.Fatal("writes did not end")
		}
		if !in.wrote("session/cancel") {
			t.Fatal("the request settled before agy was asked to cancel the correction")
		}
		if got := <-steered; got != steerUnknown {
			t.Fatalf("steer %q, want unknown", got)
		}
	})
	t.Run("a late correction's cancel agy never reads does not hold the answer", func(t *testing.T) {
		in := &acpRecordInput{}
		b := attachAgyACPBridge(t.Context(), in, t.TempDir(), "Original request", "s1", false, true, 0)
		stuck := make(chan struct{})
		oldWrite, oldDrain := agyACPBeforeWrite, agyACPDrain
		agyACPDrain = 200 * time.Millisecond
		agyACPBeforeWrite = func(v any) {
			if m, _ := v.(map[string]any); m["method"] == "session/cancel" {
				<-stuck // agy stopped reading: the write never returns
			}
		}
		b.begin()
		steered := make(chan string, 1)
		go func() { steered <- b.steer(t.Context(), "edit-1", "Use Moscow instead") }()
		eventually(t, "the correction written", func() bool { return in.wrote("Moscow") })
		_, _ = b.Write([]byte(`{"jsonrpc":"2.0","method":"session/update","params":{"sessionId":"s1","update":{"sessionUpdate":"agent_message_chunk","content":{"type":"text","text":"Answer for: Kyiv"}}}}` + "\n"))
		_, _ = b.Write([]byte(`{"jsonrpc":"2.0","id":1,"result":{"stopReason":"end_turn","usage":{"totalTokens":3}}}` + "\n"))
		select {
		case <-b.settledCh():
		case <-time.After(2 * time.Second):
			t.Fatal("a cancel agy never read held the answered request")
		}
		b.close()
		out, failure, _ := b.outcome()
		if failure != "" || !out.complete || out.response != "Answer for: Kyiv" || !b.lateCorrection() {
			t.Fatalf("outcome %+v failure %q late %t, want the request's own answer and its process ended", out, failure, b.lateCorrection())
		}
		if got := <-steered; got != steerUnknown {
			t.Fatalf("steer %q, want unknown", got)
		}
		close(stuck) // as ending the process does
		if !b.drained(2 * time.Second) {
			t.Fatal("writes did not end")
		}
		agyACPBeforeWrite, agyACPDrain = oldWrite, oldDrain
	})
	t.Run("a result given before the wait ended stands", func(t *testing.T) {
		var mu sync.Mutex
		var b *agyACPBridge
		var cancel context.CancelFunc
		var release chan struct{}
		oldWrite, oldWait := agyACPBeforeWrite, agyACPSteerWait
		agyACPBeforeWrite = func(v any) {
			if m, _ := v.(map[string]any); m["method"] == "session/prompt" && strings.Contains(fmt.Sprint(m["params"]), "Moscow") {
				mu.Lock()
				hold := release
				mu.Unlock()
				<-hold // not yet written when the request ends
			}
		}
		agyACPSteerWait = func() {
			// The request ends (a follow-up is queued), then the watcher is
			// cancelled, before steer looks at either.
			mu.Lock()
			bridge, stop := b, cancel
			mu.Unlock()
			_, _ = bridge.Write([]byte(`{"jsonrpc":"2.0","id":1,"result":{"stopReason":"end_turn","usage":{"totalTokens":3}}}` + "\n"))
			stop()
		}
		defer func() { agyACPBeforeWrite, agyACPSteerWait = oldWrite, oldWait }()
		for i := range 40 {
			ctx, stop := context.WithCancel(t.Context())
			mu.Lock()
			b, cancel, release = attachAgyACPBridge(t.Context(), &acpTestInput{}, t.TempDir(), "Original request", "s1", false, true, 0), stop, make(chan struct{})
			bridge, hold := b, release
			mu.Unlock()
			bridge.begin()
			got := bridge.steer(ctx, "edit-1", "Use Moscow instead")
			close(hold)
			bridge.close()
			if !bridge.drained(2 * time.Second) {
				t.Fatal("the bridge's writes did not end")
			}
			if got != steerQueued {
				t.Fatalf("run %d: steer %q, want the queued follow-up it was given", i, got)
			}
		}
	})
}

// agyACPCommand is the harness's own launch, selected for ACP.
func agyACPCommand(t *testing.T, ctx context.Context, dir string, extra ...string) *exec.Cmd {
	t.Helper()
	h := Harnesses["agy"]
	cmd := exec.CommandContext(ctx, h.bin, append(slices.Clone(h.question), extra...)...)
	cmd.Dir, cmd.Env = dir, os.Environ()
	if !agyACPSupported(ctx, cmd) {
		t.Fatal("the ACP stand-in was not recognised")
	}
	prepAgyACPLaunch(cmd)
	return cmd
}

func agyACPLaunchSelection(t *testing.T) {
	_, dir := agyFixture(t, "answer")
	h := Harnesses["agy"]
	cmd := exec.Command(h.bin, append(slices.Clone(h.question), "--conversation", "c", "--add-dir", "/x")...)
	cmd.Dir, cmd.Env = dir, os.Environ()
	if agyACPSupported(t.Context(), cmd) {
		t.Fatal("an agy without the ACP server was taken for one")
	}
	prepAgyACPLaunch(cmd)
	if want := append(slices.Clone(h.question[:2]), "acp", "--add-dir", "/x"); !slices.Equal(cmd.Args[1:], want) {
		t.Fatalf("ACP launch %q, want %q", cmd.Args[1:], want)
	}
}

// The bridge against the stand-in process: a correction joins the running
// turn and the one answer is the corrected turn's; a refused correction stays
// queued; a lost process accepts nothing; nothing is ever allowed natively.
func agyACPBridgeCases(t *testing.T) {
	for _, tc := range []struct{ mode, steer, answer, attention string }{
		{mode: "steer", steer: steerAccepted, answer: "Answer for: Use Moscow instead"},
		// The original answered while the correction was being written: that
		// answer stands, and the correction, which agy may have begun, is
		// never repeated automatically.
		{mode: "steer-race", steer: steerUnknown, answer: "Answer for: the original request"},
		// The live failure: the correction follows the request at once and
		// the request's own write is slow; agy must still see them in order.
		{mode: "steer-early", steer: steerAccepted, answer: "Answer for: Use Moscow instead"},
		// The request ended before the correction was written: its own
		// answer stands and the correction is never written into this run.
		{mode: "bare-before-write", steer: steerQueued, answer: "Answer for: the original city"},
		// A permission denied before the handover is not the corrected turn's.
		{mode: "permission-steer", steer: steerAccepted, answer: "Answer for: Use Moscow instead"},
		{mode: "refuse", steer: steerUnsupported, answer: "Answer for: the original request"},
		{mode: "crash", steer: steerUnknown},
		{mode: "permission", attention: "could not obtain a native tool approval"},
		{mode: "permission-kindless", attention: "could not obtain a native tool approval (denied: fetch)"},
		// A correction agy took then failed: the request needs the owner's
		// sign-in, never "done" with the partial text.
		{mode: "steer-auth", steer: steerAccepted, attention: "requires sign-in"},
		{mode: "auth", attention: "requires sign-in"},
		{mode: "answer", answer: "Answer for: Original request"},
	} {
		t.Run(tc.mode, func(t *testing.T) {
			gate := make(chan struct{})
			if tc.mode == "bare-before-write" {
				old := agyACPBeforeWrite
				agyACPBeforeWrite = func(v any) {
					if m, _ := v.(map[string]any); m["method"] == "session/prompt" && strings.Contains(fmt.Sprint(m["params"]), "Moscow") {
						select {
						case <-gate:
						case <-time.After(5 * time.Second):
						}
					}
				}
				t.Cleanup(func() { agyACPBeforeWrite = old })
			}
			if tc.mode == "steer-early" {
				old := agyACPBeforeWrite
				agyACPBeforeWrite = func(v any) {
					if m, _ := v.(map[string]any); m["method"] == "session/prompt" && strings.Contains(fmt.Sprint(m["params"]), "Original request") {
						time.Sleep(200 * time.Millisecond)
					}
				}
				t.Cleanup(func() { agyACPBeforeWrite = old })
			}
			log, dir := agyACPFixture(t, tc.mode)
			ctx, cancel := context.WithTimeout(t.Context(), 20*time.Second)
			defer cancel()
			cmd := agyACPCommand(t, ctx, dir)
			b, err := newAgyACPBridge(ctx, cmd, "Original request", "", false)
			if err != nil {
				t.Fatal(err)
			}
			defer b.close()
			if err = cmd.Start(); err != nil {
				t.Fatal(err)
			}
			var steered chan string
			if tc.steer != "" {
				select {
				case <-b.followupReady():
				case <-ctx.Done():
					t.Fatal("the request never started")
				}
				switch tc.mode {
				case "steer-early":
				case "permission-steer":
					eventually(t, "the permission denied", func() bool {
						b.mu.Lock()
						defer b.mu.Unlock()
						return b.denied
					})
				default:
					eventually(t, "native commentary read", func() bool {
						b.mu.Lock()
						defer b.mu.Unlock()
						return b.answer != "" || strings.Contains(b.run.String(), "original city")
					})
				}
				steered = make(chan string, 1)
				go func() { steered <- b.steer(ctx, "edit-1", "Explicit correction edit-1\nUse Moscow instead") }()
			}
			waited := make(chan error, 1)
			go func() {
				err := cmd.Wait()
				b.finish() // as the worker does once the process has ended
				waited <- err
			}()
			if tc.steer != "" {
				eventually(t, "the request settled", func() bool { return isClosed(b.settledCh()) })
			}
			close(gate)
			runErr := <-waited
			b.close()
			if steered != nil {
				if got := <-steered; got != tc.steer {
					t.Fatalf("steer %q, want %q", got, tc.steer)
				}
			}
			out, failure, auth := b.outcome()
			if failure != "" {
				t.Fatalf("failure %q", failure)
			}
			d := &agyDiagnostics{auth: auth}
			body, status, attention := out.result(runErr, d)
			switch {
			case tc.attention != "":
				if !strings.Contains(attention, tc.attention) || body != "" || status == envelope.StatusDone {
					t.Fatalf("attention %q body %q status %s, want %q", attention, body, status, tc.attention)
				}
				if tc.mode == "permission-kindless" && (!strings.HasSuffix(attention, "\n\nan answer written after a denied action") || strings.Contains(attention, "sk-SECRET")) {
					t.Fatalf("kindless permission attention %q", attention)
				}
				if tc.mode == "permission" {
					// The denied tool's kind and the run's final report are
					// kept; its title and raw input never are (v0.11.28 Bug A).
					if !strings.HasPrefix(attention, nativeStatusPrefix) || !strings.Contains(attention, "(denied: execute)") ||
						!strings.HasSuffix(attention, "\n\nan answer written after a denied action") {
						t.Fatalf("permission attention %q", attention)
					}
					for _, leak := range []string{"rm -rf", "build", "sk-SECRET", "curl"} {
						if strings.Contains(attention, leak) {
							t.Fatalf("attention leaked %q: %q", leak, attention)
						}
					}
				}
			case tc.mode == "crash":
				if status != envelope.StatusFailed || out.complete {
					t.Fatalf("a lost process gave %q %q", status, body)
				}
			default:
				if status != envelope.StatusDone || body != tc.answer || !validAgyConversation(out.conversation) {
					t.Fatalf("answer %q %q (conversation %q), want %q", status, body, out.conversation, tc.answer)
				}
				if len(out.deniedActions) != 0 {
					t.Fatalf("a denial before the handover was kept: %q", out.deniedActions)
				}
			}
			if tc.mode == "permission" {
				var choice any
				for _, m := range log.messages(t) {
					if m["id"] == float64(0) && m["result"] != nil {
						choice = m["result"].(map[string]any)["outcome"].(map[string]any)["optionId"]
					}
				}
				if choice != "no" {
					t.Fatalf("permission answer %v, want only the one-time rejection", choice)
				}
			}
			if n, want := log.count(t, "method", "session/cancel"), map[bool]int{true: 1}[tc.mode == "steer-race"]; n != want {
				t.Fatalf("%d session/cancel, want %d", n, want)
			}
			if n := log.count(t, "process", ""); n != 1 {
				t.Fatalf("%d processes", n)
			}
			if tc.mode == "bare-before-write" {
				if prompts := log.prompts(t); len(prompts) != 1 {
					t.Fatalf("a correction the request never took was written: %q", prompts)
				}
			}
		})
	}
}

// The owner's report: an edit of a request agy is still working on reaches
// the running turn. One process, one answer to the edited text, no follow-up.
func agyACPEditSteersRunningRequest(t *testing.T) {
	for _, mode := range []string{"steer", "crash", "steer-race"} {
		t.Run(mode, func(t *testing.T) {
			log, dir := agyACPFixture(t, mode)
			w, _, packet, _ := groupTurnsFixture(t)
			a := w.bob
			p := p6Member(t, w.alice, a, packet.State.Conv)
			if err := a.Approve(w.alice.Address); err != nil {
				t.Fatal(err)
			}
			id := protocol.NewID()
			if _, err := w.alice.AskAgentInTopicQueued(id, p.PID, envelope.KindQuestion, "Give me tomorrow's weather forecast in Kyiv", "", nil, protocol.NewID(), 0); err != nil {
				t.Fatal(err)
			}
			waitState(t, a, id, stateAgentWaiting)
			parent, found, _, _, err := a.store.claimAgentPage("agy", a.Address, a.Self().Fingerprint(), 0, agentPage)
			if err != nil || !found || parent.ID != id {
				t.Fatalf("claim original: %+v %t %v", parent, found, err)
			}
			parent.nativeAttempt = 1
			done := make(chan struct{})
			go func() {
				defer close(done)
				a.runJob(tctx(t), parent, &Responder{Harness: "agy", Dir: dir, Timeout: time.Minute}, nil)
			}()
			eventually(t, "agy working on the original", func() bool { return len(log.prompts(t)) == 1 })
			ref := ControlRef{Conv: packet.State.Conv, ID: id, Fingerprint: w.alice.Self().Fingerprint()}
			if _, err = w.alice.Revise(tctx(t), ref, "Give me tomorrow's weather forecast in Moscow"); err != nil {
				t.Fatal(err)
			}
			<-done
			prompts := log.prompts(t)
			if len(prompts) != 2 || strings.Count(prompts[1], "Moscow") != 1 || log.count(t, "process", "") != 1 {
				t.Fatalf("the edit did not reach the running process: %q", prompts)
			}
			var editID, editState string
			if err := a.store.db.QueryRow(`SELECT id,state FROM inbox WHERE sub=? AND reply_to=?`, requestEditJob, id).Scan(&editID, &editState); err != nil {
				t.Fatal(err)
			}
			if mode == "crash" {
				// Lost with the correction unconfirmed: neither runs again.
				if editState != stateNeedHuman {
					t.Fatalf("an unconfirmed correction is %q", editState)
				}
				if _, found, _, _, err := a.store.claimAgentPage("agy", a.Address, a.Self().Fingerprint(), 0, agentPage); err != nil || found {
					t.Fatalf("work became claimable again after the lost process: %t %v", found, err)
				}
				if state := jobState(t, a, id); state != stateJobFailed {
					t.Fatalf("a lost process left the request %q", state)
				}
				noReply(t, w.alice, packet.State.Conv, id)
				// MEL-894: told as unconfirmed; an explicit retry carries the edit.
				if p := mel894Phase(t, a, packet.State.Conv, w.alice.Address); p != "unconfirmed" {
					t.Fatalf("the lost correction is told as %q", p)
				}
				// MEL-896: the requester's own device, not the host, is told the
				// exact phase too, so it shows "Couldn't confirm", not a failure.
				eventually(t, "the requester's device told the edit is unconfirmed", func() bool {
					msgs, _ := w.alice.ConversationMessages(packet.State.Conv)
					for _, m := range msgs {
						if m.ID == id || m.LID == id {
							return m.EditExecution == "unconfirmed"
						}
					}
					return false
				})
				// The owner retries; bob's daemon claims it and starts a fresh agy
				// that answers normally this time.
				t.Setenv("AGENTNET_TEST_AGYACP_MODE", "retry")
				if err := a.SetResponder(&Responder{Harness: "agy", Dir: dir}); err != nil {
					t.Fatal(err)
				}
				if err := a.Accept(id); err != nil {
					t.Fatal(err)
				}
				reply := replyAt(t, w.alice, packet.State.Conv, id) // the requester's receipt after the native result
				prompts = log.prompts(t)
				if len(prompts) != 3 || strings.Count(prompts[2], "Moscow") != 1 || strings.Contains(prompts[2], "Kyiv") || log.count(t, "process", "") != 2 {
					t.Fatalf("one native retry prompt carrying the edit wanted: %q", prompts)
				}
				if !strings.Contains(reply.Body, "Moscow") {
					t.Fatalf("the retry's answer: %q", reply.Body)
				}
				return
			}
			if mode == "steer-race" {
				agyACPLateEditNotRepeated(t, a, w.alice, log, packet.State.Conv, id, editID)
				return
			}
			waitState(t, a, id, stateAnswered)
			var detail string
			if err := a.store.db.QueryRow(`SELECT state,coalesce(detail,'') FROM inbox WHERE id=?`, editID).Scan(&editState, &detail); err != nil {
				t.Fatal(err)
			}
			if editState != stateAnswered || !strings.HasPrefix(detail, "Accepted correction to request "+id) {
				t.Fatalf("the edit is %q (%q), want taken by the running request", editState, detail)
			}
			if m := replyAt(t, w.alice, packet.State.Conv, id); !strings.Contains(m.Body, "Answer for: Give me tomorrow's weather forecast in Moscow") || strings.Contains(m.Body, "original") {
				t.Fatalf("the answer is not the edited request's: %q", m.Body)
			}
			eventually(t, "requester sees the edit reached the live run", func() bool {
				controls, err := w.alice.controlsOf(ref)
				return err == nil && controls.EditExecution == "steered"
			})
			if _, found, _, _, err := a.store.claimAgentPage("agy", a.Address, a.Self().Fingerprint(), 0, agentPage); err != nil || found {
				t.Fatalf("a steered edit was queued again as a follow-up: %t %v", found, err)
			}
		})
	}
}

// Conversation continuity over ACP equals the stream transport's: a new
// conversation is recorded, the next message goes into the warm process as
// one more prompt, and after a restart session/resume continues the same id.
func agyACPWorkerSessions(t *testing.T) {
	log, dir := agyACPFixture(t, "answer")
	w := newWorld(t, "")
	setResponder(t, w.bob, "agy", dir, time.Minute)
	w.bob.Approve(w.alice.Address)
	stop, _ := runWith(t, w, w.bob, RunOptions{})
	runWith(t, w, w.alice, RunOptions{})
	pool := warmPoolOf(t, w.bob)
	q1, a1 := ask(t, w, "")
	ref := sessionOf(t, w.bob, q1)
	if ref == nil || ref.Harness != "agy" || !validAgyConversation(ref.ID) {
		t.Fatalf("session=%+v", ref)
	}
	if m, ok := findReply(w.alice, q1); !ok || !strings.Contains(m.Body, "Answer for:") {
		t.Fatalf("first answer %q", m.Body)
	}
	eventually(t, "agy kept warm", func() bool { return pool.idleCount() == 1 })
	q2, a2 := ask(t, w, a1)
	if r2 := sessionOf(t, w.bob, q2); r2 == nil || r2.ID != ref.ID {
		t.Fatalf("second turn's session %+v, want %s", r2, ref.ID)
	}
	if log.count(t, "process", "") != 1 || log.count(t, "method", "initialize") != 1 || len(log.prompts(t)) != 2 {
		t.Fatalf("the second message did not go into the running agy: %+v", log.messages(t))
	}
	stop()
	runWith(t, w, w.bob, RunOptions{})
	q3, _ := ask(t, w, a2)
	if r3 := sessionOf(t, w.bob, q3); r3 == nil || r3.ID != ref.ID {
		t.Fatalf("after a restart the session is %+v, want %s", r3, ref.ID)
	}
	var resumed any
	for _, m := range log.messages(t) {
		if m["method"] == "session/resume" {
			resumed = m["params"].(map[string]any)["sessionId"]
		}
	}
	if log.count(t, "process", "") != 2 || log.count(t, "method", "session/new") != 1 || resumed != ref.ID || len(log.prompts(t)) != 3 {
		t.Fatalf("a restart did not resume %s: %+v", ref.ID, log.messages(t))
	}
}

// A saved conversation agy no longer continues (an upgrade from the stream
// transport, a deleted conversation): that message fails and is not retried,
// and the next one starts a new conversation, as with every harness.
func agyACPRefusedResume(t *testing.T) {
	log, dir := agyACPFixture(t, "answer")
	w := newWorld(t, "")
	setResponder(t, w.bob, "agy", dir, time.Minute)
	w.bob.Approve(w.alice.Address)
	stop, _ := runWith(t, w, w.bob, RunOptions{})
	runWith(t, w, w.alice, RunOptions{})
	q1, a1 := ask(t, w, "")
	ref := sessionOf(t, w.bob, q1)
	stop()
	t.Setenv("AGENTNET_TEST_AGYACP_MODE", "noresume")
	runWith(t, w, w.bob, RunOptions{})
	r2, err := w.alice.SendMessage(tctx(t), Outgoing{To: w.bob.Address, Kind: envelope.KindQuestion, Body: "synthetic question", ReplyTo: a1})
	if err != nil {
		t.Fatal(err)
	}
	var a2 Message
	eventually(t, "the refused resume is reported", func() bool {
		m, ok := findReply(w.alice, r2.ID)
		a2 = m
		return ok
	})
	if a2.Status != envelope.StatusFailed || !strings.Contains(a2.Body, "resuming the background session "+ref.ID+" failed; not retried automatically") || !strings.Contains(a2.Body, "Session not found") {
		t.Fatalf("refused resume answered %q %q", a2.Status, a2.Body)
	}
	q3, _ := ask(t, w, a2.ID)
	if r3 := sessionOf(t, w.bob, q3); r3 == nil || r3.ID == ref.ID || !validAgyConversation(r3.ID) {
		t.Fatalf("after a refused resume the session is %+v", r3)
	}
	if n := log.count(t, "method", "session/new"); n != 2 || len(log.prompts(t)) != 2 {
		t.Fatalf("session/new %d, prompts %q", n, log.prompts(t))
	}
}

// Through the worker: a permission request agy leaves to its client, or a
// missing sign-in, needs the owner; nothing is sent and nothing is retried.
func agyACPNeedsOwner(t *testing.T) {
	for _, mode := range []string{"permission", "auth"} {
		t.Run(mode, func(t *testing.T) {
			log, dir := agyACPFixture(t, mode)
			w := newWorld(t, "")
			setResponder(t, w.bob, "agy", dir, time.Minute)
			w.bob.Approve(w.alice.Address)
			runWith(t, w, w.bob, RunOptions{})
			runWith(t, w, w.alice, RunOptions{})
			q, err := w.alice.SendMessage(tctx(t), Outgoing{To: w.bob.Address, Kind: envelope.KindQuestion, Body: "synthetic request"})
			if err != nil {
				t.Fatal(err)
			}
			waitState(t, w.bob, q.ID, stateNeedHuman)
			var detail string
			if err := w.bob.store.db.QueryRow(`SELECT coalesce(detail,'') FROM inbox WHERE id=?`, q.ID).Scan(&detail); err != nil {
				t.Fatal(err)
			}
			want := map[string]string{"permission": "Antigravity could not obtain a native tool approval", "auth": "Antigravity requires sign-in"}[mode]
			if !strings.Contains(detail, want) {
				t.Fatalf("needs-you detail %q, want %q", detail, want)
			}
			// Through the worker the owner still sees the denied kind and the
			// run's final report, never the tool's title or input (Bug A).
			if mode == "permission" && (!strings.Contains(detail, "(denied: execute)") || !strings.HasSuffix(detail, "\n\nan answer written after a denied action") ||
				strings.Contains(detail, "rm -rf") || strings.Contains(detail, "sk-SECRET")) {
				t.Fatalf("permission detail %q", detail)
			}
			time.Sleep(300 * time.Millisecond)
			if _, ok := findReply(w.alice, q.ID); ok {
				t.Fatal("a native blocker became an answer")
			}
			if log.count(t, "process", "") != 1 {
				t.Fatal("request retried")
			}
		})
	}
}
