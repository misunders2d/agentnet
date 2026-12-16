package client

// Warm native workers (MEL-746 Part B). A conversation agent's native
// process (Pi/OMP RPC, Claude stream-json, Codex app-server, agy
// stream-json) stays alive
// after a clean answer, so the same person's next turn in the same saved
// session goes into the running process instead of a cold start.
//
// Adapted from Heimdall cd39bdb0530bffc7aa1a276270fe005901511d22
// internal/harness/warm.go: one process per (session scope, verified
// person, harness); limits idle 900 s, lifetime 14400 s, 8 idle (LRU);
// only a clean completed turn is retained; a changed launch fingerprint
// (arguments, directory, environment, program file, native settings files)
// discards the worker; idle workers hold no run slot; a worker lost while
// idle is forgotten and the next turn resumes the saved session cold; work
// is never re-run. AgentNet differences: planSession (session.go) stays the
// only authority on which saved session a job continues, so a worker is
// reused only for a resume of its exact native session id. Idle retention
// is one hour. Per-job environment values become one stable handle that the
// CLI resolves to the current turn (RunCause), since a running process's
// environment is fixed.

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/misunders2d/agentnet/internal/protocol"
)

// warmLimits bound retained processes. Zero values select the defaults.
type warmLimits struct {
	idle, lifetime time.Duration
	max            int
	off            bool // no warm workers: every turn starts its own process
}

func (l warmLimits) withDefaults() warmLimits {
	if l.idle <= 0 {
		l.idle = time.Hour
	}
	if l.lifetime <= 0 {
		l.lifetime = 14400 * time.Second
	}
	if l.max <= 0 {
		l.max = 8
	}
	return l
}

// warmGrace is how long a discarded worker gets to end by itself after its
// input closes (native session-end hooks run then) before its process group
// is killed.
var warmGrace = 5 * time.Second

// warmHarness reports the harnesses whose native transport keeps a session
// open across turns over one process.
func warmHarness(name string) bool {
	return name == "pi" || name == "omp" || name == "claude" || name == "codex" || name == "agy"
}

// warmKey includes the exact native ID and its AgentNet scope. A native ID
// alone cannot select a process or its file grant in another scope.
type warmKey struct{ session, scope, person, agent, harness string }

// warmSink routes a retained process's output to the current turn only.
type warmSink struct {
	mu    sync.Mutex
	w     io.Writer
	stray atomic.Bool // output arrived with no turn attached
}

func (s *warmSink) Write(p []byte) (int, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.w != nil {
		_, _ = s.w.Write(p)
	} else if len(p) > 0 {
		s.stray.Store(true)
	}
	return len(p), nil
}

func (s *warmSink) set(w io.Writer) { s.mu.Lock(); s.w = w; s.mu.Unlock() }

// warmProc is one retained native process.
type warmProc struct {
	pool    *warmPool
	harness string
	fp      string
	handle  string // stable request handle in its environment (RunCause)
	files   *warmFileRoot
	cmd     *exec.Cmd
	stdin   io.WriteCloser
	wmu     sync.Mutex  // one writer at a time on the native input
	ending  atomic.Bool // end started: refuse further turn writes
	out     warmSink
	errOut  warmSink
	exited  chan struct{}
	waitErr error
	born    time.Time
	turns   int

	// Codex: the owned thread and its last reported model.
	thread string
	model  modelObservation

	// What its session's last conversation turn was given (promptwarm.go),
	// set while a turn holds it, read while it is idle (under pool.mu).
	context *warmContext

	// under pool.mu
	key       warmKey
	idleAt    time.Time
	timer     *time.Timer
	retiring  string
	discarded bool
	endDone   chan struct{}
}

// warmInput is one turn's view of the native input. Closing it ends that
// turn's writes only; the process input stays open for the next turn.
type warmInput struct {
	p      *warmProc
	closed atomic.Bool
}

func (in *warmInput) Write(b []byte) (int, error) {
	if in.closed.Load() || in.p.ending.Load() {
		return 0, os.ErrClosed
	}
	in.p.wmu.Lock()
	defer in.p.wmu.Unlock()
	if in.closed.Load() || in.p.ending.Load() {
		return 0, os.ErrClosed
	}
	return in.p.stdin.Write(b)
}

func (in *warmInput) Close() error { in.closed.Store(true); return nil }

func (p *warmProc) input() *warmInput { return &warmInput{p: p} }

func (p *warmProc) alive() bool {
	select {
	case <-p.exited:
		return false
	default:
		return true
	}
}

// warmPool belongs to one daemon run (worker): it is created when the
// worker starts and closed, with every process it holds, when it stops.
type warmPool struct {
	a        *Agent
	limits   warmLimits
	mu       sync.Mutex
	idle     map[warmKey]*warmProc
	live     map[*warmProc]struct{}
	ended    []warmEnd // bounded history for cold-start diagnostics only
	closed   bool
	spawns   atomic.Int64 // processes started (tests)
	lastTurn atomic.Int64 // the last turn's launch-to-answer time, ns (tests)
}

type warmEnd struct {
	key warmKey
	why string
}

// rememberEnd records why an idle process disappeared. Call under p.mu.
func (p *warmPool) rememberEnd(key warmKey, why string) {
	const maxWarmEnds = 32
	p.ended = slices.DeleteFunc(p.ended, func(end warmEnd) bool { return end.key == key })
	if len(p.ended) == maxWarmEnds {
		p.ended = slices.Delete(p.ended, 0, 1)
	}
	p.ended = append(p.ended, warmEnd{key, why})
}

// retireIdle removes an idle worker from reuse while it shuts down. Call under p.mu.
func (p *warmPool) retireIdle(w *warmProc, why string) {
	delete(p.idle, w.key)
	w.timer.Stop()
	w.retiring = why
	p.rememberEnd(w.key, why)
}

func newWarmPool(a *Agent, l warmLimits) *warmPool {
	// Handles of an earlier daemon name processes that no longer exist.
	if _, err := a.store.db.Exec(`DELETE FROM config WHERE k LIKE 'warm-run:%'`); err != nil {
		a.Logf("warm workers: earlier handles not cleared: %v", err)
	}
	return &warmPool{a: a, limits: l.withDefaults(), idle: map[warmKey]*warmProc{}, live: map[*warmProc]struct{}{}}
}

// take removes and returns key's idle worker, or nil. The caller reuses it
// for exactly this turn or discards it before any cold start of the same
// session: one session never has two processes.
func (p *warmPool) take(k warmKey) (*warmProc, string) {
	p.mu.Lock()
	w := p.idle[k]
	if w == nil {
		why := "no retained process for this session in this daemon"
		for i, end := range p.ended {
			if end.key == k {
				p.ended = slices.Delete(p.ended, i, i+1)
				why = end.why
				break
			}
		}
		var retiring *warmProc
		for candidate := range p.live {
			if candidate.key == k && candidate.retiring != "" {
				retiring, why = candidate, candidate.retiring
				break
			}
		}
		p.mu.Unlock()
		if retiring != nil {
			retiring.discard(why)
		}
		return nil, why
	}
	delete(p.idle, k)
	if w.timer != nil {
		w.timer.Stop()
	}
	p.mu.Unlock()
	return w, ""
}

// peek returns key's idle worker and its kept context without taking it:
// a turn builds its prompt before it takes the worker (take).
func (p *warmPool) peek(k warmKey, timeout time.Duration) (*warmProc, *warmContext) {
	p.mu.Lock()
	defer p.mu.Unlock()
	w := p.idle[k]
	// fits without the launch fingerprint, which take checks: a worker it
	// would refuse gets a cold turn from the start.
	if w == nil || !w.alive() || w.harness == "agy" && w.out.stray.Load() || time.Since(w.idleAt) >= p.limits.idle || time.Since(w.born)+timeout >= p.limits.lifetime {
		return nil, nil
	}
	return w, w.context
}

// fits reports whether w may serve a turn that may run for timeout: alive,
// same launch, still inside the idle window, and enough lifetime for the turn.
func (p *warmPool) fits(w *warmProc, fp string, timeout time.Duration) (bool, string) {
	p.mu.Lock()
	limits := p.limits
	p.mu.Unlock()
	switch {
	case !w.alive():
		return false, "its native process had exited"
	case w.fp != fp:
		return false, "its launch or native settings changed"
	case w.harness == "agy" && w.out.stray.Load():
		// agy answers only a message it was sent: an event between turns
		// could be taken for the next turn's answer.
		return false, "it wrote output between turns"
	case time.Since(w.idleAt) >= limits.idle:
		return false, "its idle window elapsed"
	case time.Since(w.born)+timeout >= limits.lifetime:
		return false, "it reached its lifetime"
	}
	return true, ""
}

// spawn prepares a retained process for cmd (arguments already set for the
// native transport). The caller starts it after the first turn's bridge is
// attached (start).
func (p *warmPool) spawn(cmd *exec.Cmd, key warmKey, fp, handle string, files *warmFileRoot) (*warmProc, error) {
	p.mu.Lock()
	closed := p.closed
	p.mu.Unlock()
	if closed {
		return nil, errors.New("the worker is stopping")
	}
	cmd.Stdin = nil
	stdin, err := cmd.StdinPipe()
	if err != nil {
		return nil, err
	}
	w := &warmProc{pool: p, harness: key.harness, key: key, fp: fp, handle: handle, files: files, cmd: cmd, stdin: stdin, exited: make(chan struct{})}
	cmd.Stdout, cmd.Stderr = w.outputs()
	return w, nil
}

// outputs are the process's stdout and stderr writers, kept apart: stream
// events are read only from stdout. agy's soft denial is in its result
// (denied_actions), so it does not depend on stderr's timing.
func (w *warmProc) outputs() (stdout, stderr io.Writer) { return &w.out, &w.errOut }

func (w *warmProc) start() error {
	p := w.pool
	p.mu.Lock()
	if p.closed {
		p.mu.Unlock()
		_ = w.stdin.Close()
		return errors.New("the worker is stopping")
	}
	if err := w.cmd.Start(); err != nil {
		p.mu.Unlock()
		_ = w.stdin.Close()
		return err
	}
	w.born = time.Now()
	p.live[w] = struct{}{}
	p.mu.Unlock()
	p.spawns.Add(1)
	go w.wait()
	return nil
}

func (w *warmProc) wait() {
	err := w.cmd.Wait()
	stopGroup(w.cmd) // helpers it left behind in its group
	w.endFiles()
	p := w.pool
	p.mu.Lock()
	w.waitErr = err
	key := w.key
	wasIdle := p.idle[key] == w
	if wasIdle {
		delete(p.idle, key)
		if w.timer != nil {
			w.timer.Stop()
		}
		p.rememberEnd(key, "its native process exited while idle")
	}
	delete(p.live, w)
	discarded := w.discarded
	retiring := w.retiring
	close(w.exited)
	p.mu.Unlock()
	p.a.dropWarmBinding(w.handle)
	if !discarded {
		if retiring != "" {
			p.a.Logf("warm %s worker of session %s ended: %s", w.harness, key.session, retiring)
		} else {
			p.a.Logf("warm %s worker of session %s ended: native process exited (idle=%t, exit=%v)", w.harness, key.session, wasIdle, err)
		}
	}
}

func (w *warmProc) endFiles() {
	if w.files != nil {
		if err := w.files.end(); err != nil {
			w.pool.a.Logf("warm %s file directory not removed: %v", w.harness, err)
		}
	}
}

// release retains w, after a clean answer, as key's idle worker. It reports
// false when w was discarded instead.
func (p *warmPool) release(w *warmProc, k warmKey) bool {
	p.mu.Lock()
	if !w.alive() || w.discarded {
		p.mu.Unlock()
		return false
	}
	why := ""
	switch {
	case p.closed:
		why = "the worker stopped"
	case k.session == "":
		why = "the harness reported no saved session"
	case time.Since(w.born) >= p.limits.lifetime:
		why = "it reached its lifetime"
	}
	if why != "" {
		if k.session != "" {
			w.key = k
			w.retiring = why
			p.rememberEnd(k, why)
		}
		p.mu.Unlock()
		w.discard(why)
		return false
	}
	if old := p.idle[k]; old != nil && old != w {
		p.retireIdle(old, "replaced")
		go old.discard("replaced")
	}
	w.key, w.idleAt = k, time.Now()
	p.idle[k] = w
	wait, expiry := p.limits.idle, "its idle window elapsed"
	if remaining := time.Until(w.born.Add(p.limits.lifetime)); remaining < wait {
		wait, expiry = remaining, "it reached its lifetime"
	}
	idleAt := w.idleAt
	w.timer = time.AfterFunc(max(wait, time.Millisecond), func() {
		p.mu.Lock()
		if p.idle[k] != w || w.idleAt != idleAt {
			p.mu.Unlock()
			return
		}
		p.retireIdle(w, expiry)
		p.mu.Unlock()
		w.discard(expiry)
	})
	const capped = "idle worker cap reached (least recently used)"
	var evict []*warmProc
	for len(p.idle) > p.limits.max {
		var oldest *warmProc
		for _, v := range p.idle {
			if oldest == nil || v.idleAt.Before(oldest.idleAt) {
				oldest = v
			}
		}
		p.retireIdle(oldest, capped)
		evict = append(evict, oldest)
	}
	p.mu.Unlock()
	for _, v := range evict {
		go v.discard(capped)
	}
	return true
}

// discard ends w: its input closes so the harness can end its session by
// itself (its own session-end hooks), then, after warmGrace, its process
// group is killed. It returns once the process has exited.
func (w *warmProc) discard(why string) { w.end(why, nil, warmGrace) }

// stop ends a turn that is still running (cancelled, timed out, stopped):
// a native interrupt, then the process group is killed shortly after.
func (w *warmProc) stop(why string, interrupt any) { w.end(why, interrupt, time.Second) }

func (w *warmProc) end(why string, interrupt any, grace time.Duration) {
	p := w.pool
	p.mu.Lock()
	key := w.key
	if !w.alive() {
		endDone := w.endDone
		p.mu.Unlock()
		if endDone != nil {
			<-endDone
		}
		return
	}
	if w.retiring != "" {
		why = w.retiring
	}
	first := !w.discarded
	w.discarded = true
	w.ending.Store(true)
	var proc *os.Process
	if w.cmd != nil {
		proc = w.cmd.Process
	}
	if first && proc != nil {
		w.endDone = make(chan struct{})
	}
	endDone := w.endDone
	if p.idle[key] == w {
		p.retireIdle(w, why)
	}
	p.mu.Unlock()
	if first && proc != nil {
		p.a.Logf("warm %s worker of session %s ended: %s", w.harness, key.session, why)
	}
	if proc == nil {
		if first {
			if w.stdin != nil {
				_ = w.stdin.Close()
			}
			w.endFiles()
		}
		return
	}
	if first {
		if interrupt == nil && w.harness == "agy" {
			// agy finishes a running turn on end of input; its own stop
			// request is a termination signal, which it handles itself.
			terminate(proc)
		}
		// Send any cooperative interrupt and close stdin asynchronously so a
		// blocked turn write, full pipe, or blocking Close can never delay the
		// grace timer or kill path (MEL-851 / MEL-939).
		go func() {
			defer close(endDone)
			if interrupt != nil {
				w.wmu.Lock()
				if w.alive() && w.stdin != nil {
					_ = json.NewEncoder(w.stdin).Encode(interrupt)
				}
				w.wmu.Unlock()
			}
			if w.stdin != nil {
				_ = w.stdin.Close()
			}
		}()
	}
	t := time.NewTimer(grace)
	defer t.Stop()
	select {
	case <-w.exited:
	case <-t.C:
		_ = killGroup(runGroup(w.cmd))
		_ = proc.Kill() // no process group on Windows
		<-w.exited
	}
	if endDone != nil {
		<-endDone
	}
}

// nativeInterrupt is the harness's own stop request for its current turn.
func nativeInterrupt(harness, thread, turn string) any {
	switch harness {
	case "pi", "omp":
		return map[string]any{"type": "abort"}
	case "claude":
		return map[string]any{"type": "control_request", "request_id": "agentnet-interrupt", "request": map[string]any{"subtype": "interrupt"}}
	case "agy":
		// Over ACP only (the conversation is known); stream-json agy is
		// sent a termination signal instead (end).
		if thread != "" {
			return map[string]any{"jsonrpc": "2.0", "method": "session/cancel", "params": map[string]string{"sessionId": thread}}
		}
	case "codex":
		if thread != "" && turn != "" {
			return map[string]any{"id": "agentnet-interrupt", "method": "turn/interrupt", "params": map[string]any{"threadId": thread, "turnId": turn}}
		}
	}
	return nil
}

// discardIdle ends every idle worker and waits for them (an update waits
// for running jobs only; idle workers are not jobs).
func (p *warmPool) discardIdle(why string) {
	p.mu.Lock()
	var all []*warmProc
	for _, w := range p.idle {
		p.retireIdle(w, why)
		all = append(all, w)
	}
	p.mu.Unlock()
	var wg sync.WaitGroup
	for _, w := range all {
		wg.Add(1)
		go func() { defer wg.Done(); w.discard(why) }()
	}
	wg.Wait()
}

// close ends every process of the pool; no new one starts.
func (p *warmPool) close() {
	p.mu.Lock()
	p.closed = true
	var all []*warmProc
	for w := range p.live {
		all = append(all, w)
	}
	p.mu.Unlock()
	p.discardIdle("the worker stopped")
	var wg sync.WaitGroup
	for _, w := range all {
		wg.Add(1)
		go func() { defer wg.Done(); w.discard("the worker stopped") }()
	}
	wg.Wait()
}

// setLimits changes the bounds for workers retained from now on.
func (p *warmPool) setLimits(l warmLimits) { p.mu.Lock(); p.limits = l.withDefaults(); p.mu.Unlock() }

func (p *warmPool) idleCount() int { p.mu.Lock(); defer p.mu.Unlock(); return len(p.idle) }

// warmFingerprint names everything a native process is launched with,
// except the session flags and the per-job values that a warm worker gets
// through its handle: its program file, arguments, directory, environment,
// the names of its per-job variables and the native settings files.
// Transcripts and credentials are never hashed.
func warmFingerprint(harness, mode, preset, dir, path string, args, env, perJob []string) string {
	h := sha256.New()
	enc := json.NewEncoder(h)
	_ = enc.Encode([]any{harness, mode, preset, dir, path, args, env, perJob})
	if info, err := os.Stat(path); err == nil {
		_ = enc.Encode([]any{info.Size(), info.ModTime().UnixNano()})
	}
	home, _ := os.UserHomeDir()
	for _, f := range nativeSettingsFiles(harness, home, dir, env) {
		h.Write([]byte(f))
		data, err := os.ReadFile(f)
		switch {
		case err == nil:
			if filepath.Base(f) == ".claude.json" {
				var cfg map[string]json.RawMessage
				if json.Unmarshal(data, &cfg) == nil {
					data = cfg["mcpServers"] // the rest is Claude's own changing state
				}
			}
			h.Write(data)
		case !os.IsNotExist(err):
			h.Write([]byte(time.Now().String())) // unreadable: never reused
		}
	}
	return hex.EncodeToString(h.Sum(nil))
}

// nativeSettingsFiles are the harness's own configuration files (Heimdall
// nativeSettings): a change discards a warm worker.
func nativeSettingsFiles(harness, home, dir string, env []string) []string {
	get := func(name string) string {
		for _, kv := range slices.Backward(env) {
			if k, v, ok := strings.Cut(kv, "="); ok && k == name {
				return v
			}
		}
		return ""
	}
	switch harness {
	case "claude":
		return []string{filepath.Join(home, ".claude", "settings.json"), filepath.Join(home, ".claude.json"), filepath.Join(dir, ".claude", "settings.json"), filepath.Join(dir, ".claude", "settings.local.json"), filepath.Join(dir, ".mcp.json")}
	case "codex":
		codexHome := get("CODEX_HOME")
		if codexHome == "" {
			codexHome = filepath.Join(home, ".codex")
		}
		return []string{filepath.Join(codexHome, "config.toml"), filepath.Join(dir, ".codex", "config.toml")}
	case "agy":
		return []string{filepath.Join(home, ".gemini", "antigravity-cli", "settings.json"), filepath.Join(home, ".gemini", "settings.json"), filepath.Join(home, ".gemini", "config", "mcp_config.json"), filepath.Join(dir, ".agents", "mcp_config.json")}
	case "pi", "omp":
		agentDir := filepath.Join(home, "."+harness, "agent")
		if harness == "pi" && get("PI_CODING_AGENT_DIR") != "" {
			agentDir = get("PI_CODING_AGENT_DIR")
		}
		return []string{filepath.Join(agentDir, "settings.json"), filepath.Join(dir, "."+harness, "settings.json")}
	}
	return nil
}

// warmRunKey is the config row that maps a warm worker's handle to the job
// its current turn serves ("" while idle).
func warmRunKey(handle string) string { return "warm-run:" + handle }

func (a *Agent) setWarmBinding(handle, jobID string, attempt int64) error {
	v := ""
	if jobID != "" {
		v = jobID + "/" + strconv.FormatInt(attempt, 10)
	}
	_, err := a.store.db.Exec(`INSERT INTO config(k, v) VALUES(?, ?) ON CONFLICT(k) DO UPDATE SET v=excluded.v`, warmRunKey(handle), v)
	return err
}

func (a *Agent) dropWarmBinding(handle string) {
	if _, err := a.store.db.Exec(`DELETE FROM config WHERE k=?`, warmRunKey(handle)); err != nil {
		a.Logf("warm worker handle not removed: %v", err)
	}
}

// RunCause resolves a request value from a background run's environment.
// A warm worker's process keeps one handle for its whole life; it names the
// request of the turn running now. warm reports a handle; id is then ""
// while no turn runs. Any other value is returned unchanged. The value is
// never authority: the request must still be running with that attempt.
func (a *Agent) RunCause(v string) (id string, attempt int, warm bool) {
	if !protocol.ValidID(v) {
		return v, 0, false
	}
	var bound string
	if err := a.store.db.QueryRow(`SELECT v FROM config WHERE k=?`, warmRunKey(v)).Scan(&bound); err != nil {
		return v, 0, false
	}
	id, n, ok := strings.Cut(bound, "/")
	if !ok {
		return "", 0, true
	}
	attempt, err := strconv.Atoi(n)
	if err != nil || !protocol.ValidID(id) {
		return "", 0, true
	}
	return id, attempt, true
}

// ErrNoWarmTurn: a warm worker's handle while none of its turns runs.
var ErrNoWarmTurn = errors.New("this background session has no running request now")

func isClosed(c <-chan struct{}) bool {
	select {
	case <-c:
		return true
	default:
		return false
	}
}
