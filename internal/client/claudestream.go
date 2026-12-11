package client

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"os/exec"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"
)

// claudeStreamBridge owns one fresh native process and one initial request. Native
// settings/extensions remain the owner's; no interactive session is attached.
type claudeStreamBridge struct {
	writes               sync.WaitGroup
	ctx                  context.Context
	input                io.WriteCloser
	output               io.Writer
	onActivity           func(nativeActivity)
	onThinking           func(string)
	onStep               func(string) // the owner's own diagnostic (localstep.go)
	steps                nativeSteps
	thinking             nativeThinkingBuffer
	ready                chan struct{}
	readyOnce, closeOnce sync.Once
	mu, writeMu, readMu  sync.Mutex
	buf                  []byte
	active, done, failed bool
	prompt, session      string
	failure              string
	closed               chan struct{}
	answer               string
	pending              map[string]*piSteer
	seen                 map[string]string
	settled              chan struct{}
	settleOnce           sync.Once
}

func newClaudeStreamBridge(ctx context.Context, cmd *exec.Cmd, prompt string, output io.Writer, expected string) (*claudeStreamBridge, error) {
	cmd.Stdin = nil
	input, err := cmd.StdinPipe()
	if err != nil {
		return nil, err
	}
	prepClaudeStreamLaunch(ctx, cmd)
	b := attachClaudeStreamBridge(ctx, input, prompt, output, expected)
	cmd.Stdout = b
	b.begin()
	return b, nil
}

// prepClaudeStreamLaunch selects the stream-json transport on the native launch.
func prepClaudeStreamLaunch(ctx context.Context, cmd *exec.Cmd) {
	for i := 1; i+1 < len(cmd.Args); i++ {
		if cmd.Args[i] == "--output-format" {
			cmd.Args[i+1] = "stream-json"
		}
	}
	cmd.Args = append(cmd.Args, "--input-format", "stream-json", "--verbose", "--replay-user-messages")
	if claudePartialMessagesSupported(ctx, cmd) {
		cmd.Args = append(cmd.Args, "--include-partial-messages")
	}
	// Print mode sends thinking blocks empty unless summaries are asked for,
	// so the chat could only say "Working" (owner, 2026-11-30: show what the
	// agent is doing, like Slack). Display only; no permission or model change.
	if !slices.ContainsFunc(cmd.Args, func(a string) bool { return a == "--thinking-display" || strings.HasPrefix(a, "--thinking-display=") }) &&
		claudeThinkingDisplaySupported(ctx, cmd) {
		cmd.Args = append(cmd.Args, "--thinking-display", "summarized")
	}
}

// claudeThinkingDisplayMin is the first release known to accept the hidden
// --thinking-display flag; --help does not list it, so the version decides.
var claudeThinkingDisplayMin = [3]int{2, 1, 112}

// claudeThinkingDisplaySupported asks the same launcher for its version, with
// the same bounds as the --help probe. Anything unreadable omits the flag.
func claudeThinkingDisplaySupported(ctx context.Context, work *exec.Cmd) bool {
	// One probe per installed binary: a launch must not pay for it again
	// (the answer changes only when the file does).
	var key string
	if fi, err := os.Stat(work.Path); err == nil {
		key = fmt.Sprintf("%s\x00%d\x00%d", work.Path, fi.Size(), fi.ModTime().UnixNano())
		if v, ok := claudeVersionProbes.Load(key); ok {
			return v.(bool)
		}
	}
	probeCtx, cancel := context.WithTimeout(ctx, 1500*time.Millisecond)
	defer cancel()
	probe := exec.CommandContext(probeCtx, work.Path, "--version")
	probe.Dir, probe.Env = work.Dir, work.Environ()
	probe.WaitDelay = 100 * time.Millisecond
	var out, stderr limitedBuffer
	out.max, stderr.max = 4<<10, 4<<10
	probe.Stdout, probe.Stderr = &out, &stderr
	ownProcessGroup(probe)
	defer stopGroup(probe)
	if probe.Run() != nil || probeCtx.Err() != nil || out.truncated || stderr.truncated {
		return false // not cached: a slow or busy moment may pass
	}
	ok := claudeVersionAtLeast(out.String(), claudeThinkingDisplayMin)
	if key != "" {
		claudeVersionProbes.Store(key, ok)
	}
	return ok
}

// claudeVersionProbes caches claudeThinkingDisplaySupported by launcher path,
// size and modification time.
var claudeVersionProbes sync.Map

// claudeVersionAtLeast reads "2.1.332 (Claude Code)".
func claudeVersionAtLeast(out string, min [3]int) bool {
	fields := strings.Fields(out)
	if len(fields) < 2 || fields[1] != "(Claude" {
		return false
	}
	parts := strings.Split(fields[0], ".")
	if len(parts) != 3 {
		return false
	}
	for i, p := range parts {
		n, err := strconv.Atoi(p)
		if err != nil || n < 0 {
			return false
		}
		if n != min[i] {
			return n > min[i]
		}
	}
	return true
}

// attachClaudeStreamBridge decodes one request of session expected over
// input; begin sends it. A warm worker (warm.go) attaches a new bridge per
// turn: it becomes active only on the exact replay of its own prompt.
func attachClaudeStreamBridge(ctx context.Context, input io.WriteCloser, prompt string, output io.Writer, expected string) *claudeStreamBridge {
	return &claudeStreamBridge{ctx: ctx, input: input, output: output, ready: make(chan struct{}), settled: make(chan struct{}), pending: map[string]*piSteer{}, seen: map[string]string{}, closed: make(chan struct{}), prompt: prompt, session: expected}
}

func (b *claudeStreamBridge) begin() {
	b.writes.Add(1)
	go func() {
		defer b.writes.Done()
		if b.send(b.ctx, "", nil, map[string]any{"type": "user", "message": map[string]string{"role": "user", "content": b.prompt}}) != nil {
			b.fail("Claude did not accept the request input")
		} else {
			noteNativeInputSent(b.ctx)
		}
	}()
	go func() {
		select {
		case <-b.ctx.Done():
			b.close()
		case <-b.closed:
		}
	}()
}

// settledCh is closed once this request has ended, answered or not.
func (b *claudeStreamBridge) settledCh() <-chan struct{} { return b.settled }

// Optional output telemetry must not change whether the native work launch is
// supported. Inspect only --help on the same selected launcher/environment;
// absence, refusal, oversized output, cancellation or timeout omit the flag.
// No prompt, native permission option, cache or model retry is involved.
func claudePartialMessagesSupported(ctx context.Context, work *exec.Cmd) bool {
	probeCtx, cancel := context.WithTimeout(ctx, 1500*time.Millisecond)
	defer cancel()
	probe := exec.CommandContext(probeCtx, work.Path, "--help")
	probe.Dir, probe.Env = work.Dir, work.Environ()
	probe.WaitDelay = 100 * time.Millisecond
	var out, stderr limitedBuffer
	out.max, stderr.max = 64<<10, 4<<10
	probe.Stdout, probe.Stderr = &out, &stderr
	ownProcessGroup(probe)
	defer stopGroup(probe)
	if probe.Run() != nil || probeCtx.Err() != nil || out.truncated || stderr.truncated {
		return false
	}
	for _, field := range strings.Fields(out.String()) {
		if field == "--include-partial-messages" {
			return true
		}
	}
	return false
}

func (b *claudeStreamBridge) followupReady() <-chan struct{} { return b.ready }
func (b *claudeStreamBridge) send(ctx context.Context, id string, pending *piSteer, v any) error {
	b.writeMu.Lock()
	defer b.writeMu.Unlock()
	b.mu.Lock()
	if b.done || b.ctx.Err() != nil || ctx.Err() != nil || id != "" && (!b.active || b.pending[id] == nil || b.pending[id] != pending) {
		b.mu.Unlock()
		return context.Canceled
	}
	b.mu.Unlock()
	return json.NewEncoder(b.input).Encode(v)
}
func (b *claudeStreamBridge) close() {
	b.closeOnce.Do(func() {
		b.mu.Lock()
		b.endLocked()
		b.mu.Unlock()
		// CommandContext owns native process cancellation. Close the pipe directly:
		// taking writeMu first could deadlock behind a blocked startup/steer write.
		_ = b.input.Close()
		b.writes.Wait()
		if b.closed != nil {
			close(b.closed)
		}
	})
}
func (b *claudeStreamBridge) fail(why string) { b.mu.Lock(); defer b.mu.Unlock(); b.failLocked(why) }

// failLocked ends the request with a technical failure: the run is reported
// failed with this reason, never as a human decision.
func (b *claudeStreamBridge) failLocked(why string) { b.stopLocked(why, false) }

// humanLocked ends the request with a genuine native approval or input wait.
func (b *claudeStreamBridge) humanLocked(why string) { b.stopLocked(why, true) }
func (b *claudeStreamBridge) stopLocked(why string, human bool) {
	if b.done && !b.failed {
		return
	}
	if !b.failed {
		b.failed = true
		if human {
			fmt.Fprintln(b.output, needsHumanMarker)
			fmt.Fprintln(b.output, nativeStatusPrefix+why)
		} else {
			b.failure = why
		}
	}
	b.endLocked()
	_ = b.input.Close()
}

// failureText is the technical reason the request failed, or "".
func (b *claudeStreamBridge) failureText() string {
	b.mu.Lock()
	defer b.mu.Unlock()
	return b.failure
}
func (b *claudeStreamBridge) endLocked() {
	b.done = true
	b.settleOnce.Do(func() {
		if b.settled != nil {
			close(b.settled)
		}
	})
	b.active = false
	b.thinking = nativeThinkingBuffer{}
	for id, p := range b.pending {
		p.result <- steerUnknown
		delete(b.pending, id)
	}
}
func (b *claudeStreamBridge) finish() {
	b.mu.Lock()
	defer b.mu.Unlock()
	if !b.done {
		b.failLocked("Claude ended before its request settled")
	}
}
func (b *claudeStreamBridge) Write(data []byte) (int, error) {
	b.readMu.Lock()
	defer b.readMu.Unlock()
	for rest := data; len(rest) > 0; {
		i := bytes.IndexByte(rest, '\n')
		n := len(rest)
		if i >= 0 {
			n = i
		}
		if len(b.buf)+n > codexLineMax {
			b.buf = nil
			b.fail("Claude sent a protocol line over the size bound")
			return len(data), nil
		}
		b.buf = append(b.buf, rest[:n]...)
		if i < 0 {
			break
		}
		b.event(bytes.TrimSuffix(b.buf, []byte{'\r'}))
		b.buf = nil
		rest = rest[i+1:]
	}

	return len(data), nil
}

// The same owned stream must replay the exact correlated user input before
// the original result. A write or assistant echo is never consumption evidence.
func (b *claudeStreamBridge) event(raw []byte) {
	var e struct {
		Type    string          `json:"type"`
		Subtype string          `json:"subtype"`
		Session string          `json:"session_id"`
		UUID    string          `json:"uuid"`
		Replay  bool            `json:"isReplay"`
		Parent  json.RawMessage `json:"parent_tool_use_id"`
		Event   json.RawMessage `json:"event"`
		Message struct {
			Role    string          `json:"role"`
			Content json.RawMessage `json:"content"`
		} `json:"message"`
		Result  string            `json:"result"`
		IsError bool              `json:"is_error"`
		Denials []json.RawMessage `json:"permission_denials"`
	}
	if len(bytes.TrimSpace(raw)) == 0 {
		return // a blank line carries nothing
	}
	if err := json.Unmarshal(raw, &e); err != nil {
		// A well-formed event whose optional field has another shape (a newer
		// Claude event kind) is skipped. The events an answer rests on still
		// fail closed, naming the field but never the line's text.
		var shape *json.UnmarshalTypeError
		if !errors.As(err, &shape) {
			b.fail("Claude sent an unreadable protocol line; no answer was used")
			return
		}
		if claudeAnswerEvent(e.Type, e.Subtype) {
			b.fail("Claude sent an unreadable " + claudeEventName(e.Type, e.Subtype) + " event (field " + shape.Field + "); no answer was used")
			return
		}
		return
	}
	b.mu.Lock()
	defer b.mu.Unlock()
	if b.done {
		return
	}
	if b.ctx.Err() != nil {
		b.endLocked()
		_ = b.input.Close()
		return
	}
	// Optional stream events cannot establish or change the owned session.
	if e.Type == "stream_event" {
		if b.onThinking != nil && b.active && e.Session != "" && e.Session == b.session && !e.Replay && (len(e.Parent) == 0 || string(e.Parent) == "null") {
			b.thinkingEvent(e.Event)
		}
		return
	}
	if e.Session != "" {
		if b.session != "" && b.session != e.Session {
			b.failLocked("Claude switched to another session; no answer was used")
			return
		}
		b.session = e.Session
	}
	switch e.Type {
	case "assistant":
		if b.onThinking != nil && b.active && e.Session == b.session && !e.Replay && e.Message.Role == "assistant" && (len(e.Parent) == 0 || string(e.Parent) == "null") {
			var blocks []struct {
				Type     string          `json:"type"`
				Thinking json.RawMessage `json:"thinking"`
			}
			if json.Unmarshal(e.Message.Content, &blocks) == nil {
				for _, block := range blocks {
					if block.Type == "thinking" {
						var summary string
						_ = json.Unmarshal(block.Thinking, &summary)
						emitNativeThinking(b.onThinking, b.onActivity, summary)
					}
				}
			}
		}
		if b.onStep != nil && b.active && e.Session == b.session && !e.Replay && e.Message.Role == "assistant" {
			var blocks []struct {
				Type, Name, ID string
				Input          json.RawMessage
			}
			if json.Unmarshal(e.Message.Content, &blocks) == nil {
				for _, block := range blocks {
					if block.Type == "tool_use" {
						b.steps.start(b.onStep, block.ID, nativeStepText(block.Name, nativeStepPreview(block.Input)))
					}
				}
			}
		}
		if b.onActivity != nil && b.active && e.Session == b.session && !e.Replay && e.Message.Role == "assistant" {
			var blocks []struct{ Type, Name string }
			if json.Unmarshal(e.Message.Content, &blocks) == nil {
				k := activityUnknown
				for _, block := range blocks {
					if block.Type == "tool_use" {
						k = nativeToolActivity(block.Name)
						break
					}
					if block.Type == "text" {
						k = activityAnswer
					}
				}
				if k != activityUnknown {
					b.thinking = nativeThinkingBuffer{}
					emitNativeActivity(b.onActivity, k)
				}
			}
		}
	case "user":
		if b.onStep != nil && b.active && e.Session == b.session && !e.Replay && e.Message.Role == "user" {
			var blocks []struct {
				Type string
				ID   string `json:"tool_use_id"`
			}
			if json.Unmarshal(e.Message.Content, &blocks) == nil {
				for _, block := range blocks {
					if block.Type == "tool_result" {
						b.steps.end(b.onStep, block.ID)
					}
				}
			}
		}
		if b.onActivity != nil && b.active && e.Session == b.session && !e.Replay && e.Message.Role == "user" {
			var blocks []struct{ Type string }
			if json.Unmarshal(e.Message.Content, &blocks) == nil {
				for _, block := range blocks {
					if block.Type == "tool_result" {
						b.thinking = nativeThinkingBuffer{}
						emitNativeActivity(b.onActivity, activityWorking)
						break
					}
				}
			}
		}
		var text string
		if b.session == "" || e.Session != b.session || e.UUID == "" || !e.Replay || string(e.Parent) != "null" || e.Message.Role != "user" || json.Unmarshal(e.Message.Content, &text) != nil {
			return
		}
		if !b.active && text == b.prompt {
			b.active = true
			b.readyOnce.Do(func() { close(b.ready) })
			return
		}
		if !b.active {
			return
		}
		for id, p := range b.pending {
			if text == p.text {
				if p.ctx != nil && p.ctx.Err() != nil {
					p.result <- steerUnknown
					delete(b.pending, id)
					continue
				}
				p.result <- steerAccepted
				b.seen[id] = text
				delete(b.pending, id)
			}
		}
	case "result":
		switch {
		case e.Session == "" || e.Session != b.session:
			b.failLocked("Claude reported a result for another session; no answer was used")
			return
		case len(e.Denials) > 0:
			report := e.Result
			if e.IsError {
				report = "" // an error's text is not the run's report
			}
			b.humanLocked(claudeDenialNotice(e.Denials, report))
			return
		case e.IsError:
			why := "Claude reported an error"
			if msg := clip([]byte(e.Result)); msg != "" {
				why += ": " + msg
			} else if e.Subtype != "" {
				why += " (" + clip([]byte(e.Subtype)) + ")"
			}
			b.failLocked(why)
			return
		}
		b.answer = e.Result
		b.publishLocked()
	case "control_request":
		b.humanLocked("Claude needs native approval or input; no response or permission override was invented")
	case "system":
		if e.Subtype == "permission_denied" {
			b.humanLocked("Claude could not obtain native permission; review locally before continuing")
		}
	}
}

func (b *claudeStreamBridge) thinkingEvent(raw json.RawMessage) {
	var event struct {
		Type         string          `json:"type"`
		Index        *int64          `json:"index"`
		ContentBlock json.RawMessage `json:"content_block"`
		Delta        json.RawMessage `json:"delta"`
	}
	if json.Unmarshal(raw, &event) != nil {
		b.thinking = nativeThinkingBuffer{}
		emitNativeThinking(b.onThinking, b.onActivity, "")
		return
	}
	switch event.Type {
	case "message_start":
		b.thinking = nativeThinkingBuffer{}
		emitNativeThinking(b.onThinking, b.onActivity, "")
	case "message_stop":
		b.thinking = nativeThinkingBuffer{}
	case "content_block_start":
		b.thinking = nativeThinkingBuffer{}
		var block struct {
			Type     string          `json:"type"`
			Thinking json.RawMessage `json:"thinking"`
		}
		if json.Unmarshal(event.ContentBlock, &block) != nil || block.Type != "thinking" || event.Index == nil || *event.Index < 0 {
			emitNativeThinking(b.onThinking, b.onActivity, "")
			return
		}
		b.thinking.start("", *event.Index)
		var initial string
		_ = json.Unmarshal(block.Thinking, &initial)
		emitNativeThinking(b.onThinking, b.onActivity, "")
		b.thinking.add("", *event.Index, initial, b.onThinking, b.onActivity)
	case "content_block_delta":
		if event.Index == nil || !b.thinking.open || *event.Index != b.thinking.index {
			return
		}
		var delta struct {
			Type     string          `json:"type"`
			Thinking json.RawMessage `json:"thinking"`
		}
		if json.Unmarshal(event.Delta, &delta) != nil {
			b.thinking = nativeThinkingBuffer{}
			emitNativeThinking(b.onThinking, b.onActivity, "")
			return
		}
		if delta.Type != "thinking_delta" {
			return
		}
		var text string
		if json.Unmarshal(delta.Thinking, &text) != nil {
			b.thinking = nativeThinkingBuffer{}
			emitNativeThinking(b.onThinking, b.onActivity, "")
			return
		}
		b.thinking.add("", *event.Index, text, b.onThinking, b.onActivity)
	case "content_block_stop":
		if event.Index != nil && b.thinking.open && *event.Index == b.thinking.index {
			b.thinking.finish(b.onThinking, b.onActivity)
		}
	}
}

func (b *claudeStreamBridge) publishLocked() {
	if strings.TrimSpace(b.answer) == "" {
		b.failLocked("Claude finished without an answer")
		return
	}
	fmt.Fprintln(b.output, b.answer)
	b.endLocked()
	_ = b.input.Close()
}
func (b *claudeStreamBridge) steer(ctx context.Context, id, text string) string {
	b.mu.Lock()
	if b.done || !b.active || b.ctx.Err() != nil || ctx.Err() != nil || id == "" || text == "" {
		b.mu.Unlock()
		return steerQueued
	}
	if prior, ok := b.seen[id]; ok {
		b.mu.Unlock()
		if prior == text {
			return steerAccepted
		}
		return steerUnknown
	}
	if _, ok := b.pending[id]; ok {
		b.mu.Unlock()
		return steerUnknown
	}
	p := &piSteer{ctx: ctx, text: text, result: make(chan string, 1)}
	b.pending[id] = p
	b.writes.Add(1)
	b.mu.Unlock()
	go func() {
		defer b.writes.Done()
		if b.send(ctx, id, p, map[string]any{"type": "user", "message": map[string]string{"role": "user", "content": text}}) != nil {
			b.mu.Lock()
			if b.pending[id] == p {
				delete(b.pending, id)
				p.result <- steerUnknown
			}
			b.mu.Unlock()
		}
	}()
	select {
	case result := <-p.result:
		return result
	case <-ctx.Done():
	case <-b.ctx.Done():
	}
	b.mu.Lock()
	delete(b.pending, id)
	b.mu.Unlock()
	return steerUnknown
}

// claudeAnswerEvent names the events that carry the session, the prompt's
// replay, the answer or its result; the rest are optional telemetry.
func claudeAnswerEvent(typ, subtype string) bool {
	return typ == "result" || typ == "assistant" || typ == "user" || typ == "system" && subtype == "init"
}

func claudeEventName(typ, subtype string) string {
	name := typ
	if subtype != "" {
		name += "/" + subtype
	}
	if len(name) > 40 || strings.ContainsFunc(name, func(r rune) bool { return r < 0x20 || r > 0x7e }) {
		return "protocol"
	}
	return name
}

// claudeDenialNotice is the needs-you text for a result Claude ended with
// permission denials: AgentNet's own notice naming only the denied tools
// (never their input, commands or paths), then Claude's final report, if
// any, so the owner sees what was done before the denial.
func claudeDenialNotice(denials []json.RawMessage, result string) string {
	var names []string
	for _, raw := range denials {
		var d struct {
			Tool string `json:"tool_name"`
			Name string `json:"name"`
		}
		if json.Unmarshal(raw, &d) != nil {
			continue
		}
		if d.Tool == "" {
			d.Tool = d.Name
		}
		names = appendDeniedName(names, d.Tool)
	}
	why := "Your Claude permission setup denied an action this request needed"
	if len(names) > 0 {
		why += " (denied: " + strings.Join(names, ", ") + ")"
	}
	why += "; review locally before continuing"
	// A report near the run-output safeguard is left out so the notice
	// itself can never make the run "too large" instead of needs-you.
	if report := deniedRunReport(result); report != "" && len(report) < maxAnswerBytes-(4<<10) {
		why += "\n\n" + report
	}
	return why
}

// Bounds on the denied tool names a needs-you notice lists.
const (
	deniedNameMax  = 48
	deniedNamesMax = 6
)

// appendDeniedName adds one denied tool or action name to names: one
// identifier token only ([A-Za-z0-9_.:-], so no spaces, slashes, paths,
// URLs or quotes), at most deniedNameMax bytes, no repeats, at most
// deniedNamesMax names. Anything else is dropped, never quoted.
func appendDeniedName(names []string, name string) []string {
	name = strings.TrimSpace(name)
	if name == "" || len(name) > deniedNameMax || len(names) >= deniedNamesMax {
		return names
	}
	for i := 0; i < len(name); i++ {
		c := name[i]
		if !('a' <= c && c <= 'z' || 'A' <= c && c <= 'Z' || '0' <= c && c <= '9' || c == '_' || c == '.' || c == ':' || c == '-') {
			return names
		}
	}
	if slices.Contains(names, name) {
		return names
	}
	return append(names, name)
}

// deniedRunReport is a denied run's own final text for its needs-you
// notice, without a leading needs-you marker the harness already wrote.
func deniedRunReport(out string) string {
	if strings.TrimSpace(out) == "" {
		return ""
	}
	if kind, rest := outcomeOf(out); kind == outcomeNeedsHuman {
		return rest
	}
	return strings.TrimSpace(out)
}
