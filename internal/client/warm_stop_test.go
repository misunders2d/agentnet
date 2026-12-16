package client

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/misunders2d/agentnet/internal/protocol"
)

// TestWarmStopProcessHelper is a cross-platform stand-in warm worker process
// for warm_stop_test.go. It runs only when AGENTNET_TEST_WARM_STOP_MODE is set.
func TestWarmStopProcessHelper(t *testing.T) {
	mode := os.Getenv("AGENTNET_TEST_WARM_STOP_MODE")
	if mode == "" {
		t.Skip("warm stop helper only")
	}
	logPath := os.Getenv("AGENTNET_TEST_WARM_STOP_LOG")
	gatePath := os.Getenv("AGENTNET_TEST_WARM_STOP_GATE")
	record := func(line string) {
		if logPath == "" {
			return
		}
		f, err := os.OpenFile(logPath, os.O_CREATE|os.O_APPEND|os.O_WRONLY, 0o600)
		if err != nil {
			os.Exit(2)
		}
		_, _ = fmt.Fprintln(f, line)
		_ = f.Close()
	}
	_, _ = fmt.Fprintln(os.Stdout, "ready")

	switch mode {
	case "ignore-stdin":
		// Never reads os.Stdin. Bounded safety sleep so an uncleaned orphan
		// could not outlive the test binary even in catastrophic failure.
		time.Sleep(60 * time.Second)
		os.Exit(0)

	case "delayed-read":
		// Do not read stdin until the parent creates the gate file.
		deadline := time.Now().Add(30 * time.Second)
		for time.Now().Before(deadline) {
			if _, err := os.Stat(gatePath); err == nil {
				break
			}
			time.Sleep(10 * time.Millisecond)
		}
		fallthrough

	case "cooperative":
		sc := bufio.NewScanner(os.Stdin)
		sc.Buffer(make([]byte, 64*1024), 8<<20)
		for sc.Scan() {
			raw := sc.Bytes()
			var m struct {
				Type    string `json:"type"`
				Method  string `json:"method"`
				Request struct {
					Subtype string `json:"subtype"`
				} `json:"request"`
			}
			if err := json.Unmarshal(raw, &m); err != nil {
				record("invalid_json:" + err.Error())
				os.Exit(3)
			}
			switch {
			case m.Type == "abort":
				record("interrupt:pi")
				os.Exit(0)
			case m.Type == "control_request" && m.Request.Subtype == "interrupt":
				record("interrupt:claude")
				os.Exit(0)
			case m.Method == "turn/interrupt":
				record("interrupt:codex")
				os.Exit(0)
			case m.Method == "session/cancel":
				record("interrupt:agy")
				os.Exit(0)
			default:
				record(fmt.Sprintf("msg:bytes=%d", len(raw)))
				_, _ = fmt.Fprintln(os.Stdout, "ack")
			}
		}
		if err := sc.Err(); err != nil {
			record("scan_err:" + err.Error())
			os.Exit(4)
		}
		record("eof")
		os.Exit(0)

	default:
		os.Exit(9)
	}
}

type lineWatchWriter struct {
	mu      sync.Mutex
	buf     bytes.Buffer
	ready   chan struct{}
	ack     chan struct{}
	onceRdy sync.Once
	onceAck sync.Once
}

func newLineWatchWriter() *lineWatchWriter {
	return &lineWatchWriter{ready: make(chan struct{}), ack: make(chan struct{})}
}

func (w *lineWatchWriter) Write(p []byte) (int, error) {
	w.mu.Lock()
	defer w.mu.Unlock()
	w.buf.Write(p)
	s := w.buf.String()
	if strings.Contains(s, "ready\n") {
		w.onceRdy.Do(func() { close(w.ready) })
	}
	if strings.Contains(s, "ack\n") {
		w.onceAck.Do(func() { close(w.ack) })
	}
	return len(p), nil
}

func (w *lineWatchWriter) String() string {
	w.mu.Lock()
	defer w.mu.Unlock()
	return w.buf.String()
}

type lockedBuffer struct {
	mu  sync.Mutex
	buf bytes.Buffer
}

func (b *lockedBuffer) Write(p []byte) (int, error) {
	b.mu.Lock()
	defer b.mu.Unlock()
	return b.buf.Write(p)
}

func (b *lockedBuffer) String() string {
	b.mu.Lock()
	defer b.mu.Unlock()
	return b.buf.String()
}

func spawnWarmStopHelper(t *testing.T, pool *warmPool, harness, mode string) (*warmPool, *warmProc, *lineWatchWriter, string, string) {
	t.Helper()
	exe, err := os.Executable()
	if err != nil {
		t.Fatal(err)
	}
	dir := t.TempDir()
	logPath := filepath.Join(dir, "helper.log")
	gatePath := filepath.Join(dir, "gate")

	if pool == nil {
		w := newWorld(t, "")
		pool = newWarmPool(w.bob, warmLimits{})
	}

	cmd := exec.Command(exe, "-test.run=^TestWarmStopProcessHelper$")
	cmd.Dir = dir
	cmd.Env = append(os.Environ(),
		"AGENTNET_TEST_WARM_STOP_MODE="+mode,
		"AGENTNET_TEST_WARM_STOP_LOG="+logPath,
		"AGENTNET_TEST_WARM_STOP_GATE="+gatePath,
	)
	ownProcessGroup(cmd)
	cmd.Cancel = nil

	key := warmKey{session: "sess-" + harness + "-" + protocol.NewID(), scope: "scope-1", person: "person-1", agent: "agent-1", harness: harness}
	wp, err := pool.spawn(cmd, key, "fp-1", protocol.NewID(), nil)
	if err != nil {
		t.Fatal(err)
	}
	lw := newLineWatchWriter()
	errBuf := &lockedBuffer{}
	wp.out.set(lw)
	wp.errOut.set(errBuf)
	if err := wp.start(); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if wp.cmd.Process != nil && wp.alive() {
			_ = killGroup(runGroup(wp.cmd))
			_ = wp.cmd.Process.Kill()
			<-wp.exited
		}
		if wp.stdin != nil {
			_ = wp.stdin.Close()
		}
		if t.Failed() {
			raw, _ := os.ReadFile(logPath)
			t.Logf("helper log=%q stdout=%q stderr=%q", string(raw), lw.String(), errBuf.String())
		}
	})
	select {
	case <-lw.ready:
	case <-wp.exited:
		t.Fatalf("helper exited before ready: %v", wp.waitErr)
	case <-time.After(10 * time.Second):
		t.Fatal("helper did not report ready")
	}
	return pool, wp, lw, logPath, gatePath
}

// Reproduces MEL-939 / MEL-851 warm teardown deadlock: a >pipe-buffer turn
// write holds the write lock over a blocked OS pipe while the warm worker is
// not reading stdin, and Stop sends a native interrupt.
func TestWarmStopBlockedInputWriteReachesGraceKill(t *testing.T) {
	pool, wp, _, _, _ := spawnWarmStopHelper(t, nil, "pi", "ignore-stdin")
	in := wp.input()

	// Exceed OS pipe buffer (2 MiB > 64 KiB Linux/macOS/Windows default pipes).
	bigPayload := append([]byte(`{"type":"prompt","message":"`+strings.Repeat("x", 2<<20)+`"}`), '\n')
	writeStarted := make(chan struct{})
	writeErr := make(chan error, 1)
	go func() {
		close(writeStarted)
		_, err := in.Write(bigPayload)
		writeErr <- err
	}()
	<-writeStarted

	// Confirm the write is genuinely blocked on the full pipe holding the write lock.
	select {
	case err := <-writeErr:
		t.Fatalf("expected >pipe-buffer write to block, returned early: %v", err)
	case <-time.After(150 * time.Millisecond):
	}

	stopDone := make(chan struct{})
	start := time.Now()
	go func() {
		wp.stop("its turn was stopped", nativeInterrupt("pi", "", ""))
		close(stopDone)
	}()

	select {
	case <-stopDone:
	case <-time.After(4 * time.Second):
		t.Fatalf("warmProc.stop deadlocked after %s while warmInput.Write held write lock on blocked pipe", time.Since(start))
	}
	if wp.alive() {
		t.Fatal("warm worker still alive after stop returned")
	}
	select {
	case err := <-writeErr:
		if err == nil {
			t.Fatal("blocked warmInput.Write unexpectedly succeeded on non-reading worker")
		}
	case <-time.After(2 * time.Second):
		t.Fatal("blocked warmInput.Write never unblocked after stop")
	}
	// Further turn writes must fail closed rather than leak into a stopped worker.
	if _, err := in.Write([]byte("{}\n")); !errors.Is(err, os.ErrClosed) {
		t.Fatalf("warmInput.Write after stop err = %v, want os.ErrClosed", err)
	}
	pool.mu.Lock()
	live := len(pool.live)
	pool.mu.Unlock()
	if live != 0 {
		t.Fatalf("warm pool still tracks %d live workers after stop", live)
	}
}

// Covers the uncontended-lock blocked-interrupt case: write lock is free, but
// writing the native interrupt itself blocks on a full OS pipe.
func TestWarmStopBlockedInterruptWriteReachesGraceKill(t *testing.T) {
	pool, wp, _, _, _ := spawnWarmStopHelper(t, nil, "pi", "ignore-stdin")

	bigInterrupt := map[string]any{"type": "abort", "pad": strings.Repeat("y", 2<<20)}
	stopDone := make(chan struct{})
	start := time.Now()
	go func() {
		wp.end("its turn was stopped", bigInterrupt, 250*time.Millisecond)
		close(stopDone)
	}()

	select {
	case <-stopDone:
	case <-time.After(4 * time.Second):
		t.Fatalf("warmProc.end deadlocked after %s while interrupt write blocked on pipe", time.Since(start))
	}
	if wp.alive() {
		t.Fatal("warm worker still alive after end returned")
	}
	pool.mu.Lock()
	live := len(pool.live)
	pool.mu.Unlock()
	if live != 0 {
		t.Fatalf("warm pool still tracks %d live workers after end", live)
	}
}

// Covers the real worker teardown interaction with piRPCBridge.close(), which
// calls b.writes.Wait(): stopping while a >pipe-buffer prompt write blocks
// must release b.writes.Wait() and exit the worker without deadlocking.
func TestWarmStopPiBridgeBlockedInputClosesAndExits(t *testing.T) {
	_, wp, _, _, _ := spawnWarmStopHelper(t, nil, "pi", "ignore-stdin")
	runCtx, cancel := context.WithCancel(t.Context())
	defer cancel()

	bigPrompt := strings.Repeat("a", 2<<20)
	var out bytes.Buffer
	b := attachPiRPCBridge(runCtx, wp.input(), bigPrompt, &out, "pi")
	b.begin()

	// Wait until the startup prompt write is blocked on the full pipe.
	time.Sleep(150 * time.Millisecond)

	cancel()
	stopDone := make(chan struct{})
	go func() {
		wp.stop("its turn was stopped", nativeInterrupt("pi", "", ""))
		close(stopDone)
	}()

	closeDone := make(chan struct{})
	go func() {
		b.close()
		close(closeDone)
	}()

	select {
	case <-stopDone:
	case <-time.After(4 * time.Second):
		t.Fatal("warmProc.stop deadlocked with piRPCBridge blocked startup write")
	}
	select {
	case <-closeDone:
	case <-time.After(2 * time.Second):
		t.Fatal("piRPCBridge.close() hung in writes.Wait() after warmProc.stop")
	}
	if wp.alive() {
		t.Fatal("warm worker still alive after bridge close and stop")
	}
}

// Preserves cooperative native interrupt delivery and clean exit on the
// responsive path across harnesses.
func TestWarmStopCooperativeInterruptResponsive(t *testing.T) {
	w := newWorld(t, "")
	pool := newWarmPool(w.bob, warmLimits{})

	cases := []struct {
		name      string
		harness   string
		interrupt any
		wantLog   string
	}{
		{"pi", "pi", nativeInterrupt("pi", "", ""), "interrupt:pi"},
		{"claude", "claude", nativeInterrupt("claude", "", ""), "interrupt:claude"},
		{"codex", "codex", nativeInterrupt("codex", "th-1", "turn-1"), "interrupt:codex"},
		{"agy-acp", "agy", nativeInterrupt("agy", "sess-1", ""), "interrupt:agy"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			_, wp, lw, logPath, _ := spawnWarmStopHelper(t, pool, tc.harness, "cooperative")
			in := wp.input()
			if _, err := in.Write([]byte(`{"type":"prompt","message":"hello"}` + "\n")); err != nil {
				t.Fatalf("prompt write failed: %v", err)
			}
			select {
			case <-lw.ack:
			case <-wp.exited:
				t.Fatalf("helper exited before ack: %v", wp.waitErr)
			case <-time.After(5 * time.Second):
				t.Fatal("helper did not acknowledge prompt")
			}
			start := time.Now()
			// Use 3s grace because the helper is this -race test binary whose
			// TSan exit hook adds ~1s after os.Exit(0).
			wp.end("its turn was stopped", tc.interrupt, 3*time.Second)
			elapsed := time.Since(start)
			if wp.waitErr != nil {
				t.Fatalf("cooperative worker was killed or exited non-zero (%v) after %s", wp.waitErr, elapsed)
			}
			raw, err := os.ReadFile(logPath)
			if err != nil {
				t.Fatalf("read helper log: %v", err)
			}
			if !strings.Contains(string(raw), tc.wantLog) {
				t.Fatalf("helper log %q missing %q", string(raw), tc.wantLog)
			}
		})
	}
}

// Preserves write serialization and cooperative interrupt when a >pipe-buffer
// write is briefly blocked and drains within the stop grace window.
func TestWarmStopBusyWriteUnblocksWithinGrace(t *testing.T) {
	_, wp, _, logPath, gatePath := spawnWarmStopHelper(t, nil, "pi", "delayed-read")
	in := wp.input()

	bigPayload := append([]byte(`{"type":"prompt","message":"`+strings.Repeat("z", 2<<20)+`"}`), '\n')
	writeErr := make(chan error, 1)
	go func() {
		_, err := in.Write(bigPayload)
		writeErr <- err
	}()
	// Confirm write is blocked before Stop starts.
	select {
	case err := <-writeErr:
		t.Fatalf("expected delayed-read write to block, returned early: %v", err)
	case <-time.After(150 * time.Millisecond):
	}

	stopDone := make(chan struct{})
	go func() {
		// Use 3s grace because the helper is this -race test binary whose
		// TSan exit hook adds ~1s after os.Exit(0).
		wp.end("its turn was stopped", nativeInterrupt("pi", "", ""), 3*time.Second)
		close(stopDone)
	}()
	// Give stop time to enter end() and wait behind the in-flight write, then
	// let the worker drain stdin well before the 1s grace window ends.
	time.Sleep(150 * time.Millisecond)
	if err := os.WriteFile(gatePath, []byte("go"), 0o600); err != nil {
		t.Fatal(err)
	}

	select {
	case <-stopDone:
	case <-time.After(4 * time.Second):
		t.Fatal("warmProc.stop did not complete after delayed reader drained stdin")
	}
	if err := <-writeErr; err != nil {
		t.Fatalf("in-flight write failed even though reader drained within grace: %v", err)
	}
	if wp.waitErr != nil {
		t.Fatalf("worker exited with error %v, want clean cooperative exit", wp.waitErr)
	}
	raw, err := os.ReadFile(logPath)
	if err != nil {
		t.Fatalf("read helper log: %v", err)
	}
	text := string(raw)
	if strings.Contains(text, "invalid_json") {
		t.Fatalf("writes interleaved into invalid JSON: %q", text)
	}
	if !strings.Contains(text, fmt.Sprintf("msg:bytes=%d", len(bigPayload)-1)) || !strings.Contains(text, "interrupt:pi") {
		t.Fatalf("helper log %q missing intact message and cooperative interrupt", text)
	}
}

// Ensures queued turn writes cannot slip out after stop begins, and concurrent
// stop + discard converges on the grace/kill path with no leaked writes.
func TestWarmInputRefusesWritesOnceStopping(t *testing.T) {
	_, wp, _, _, _ := spawnWarmStopHelper(t, nil, "pi", "ignore-stdin")
	in1 := wp.input()
	in2 := wp.input()

	bigPayload := append([]byte(`{"type":"prompt","message":"`+strings.Repeat("q", 2<<20)+`"}`), '\n')
	write1Err := make(chan error, 1)
	go func() {
		_, err := in1.Write(bigPayload)
		write1Err <- err
	}()
	time.Sleep(150 * time.Millisecond)

	// Queue a second write behind the blocked first write.
	write2Err := make(chan error, 1)
	go func() {
		_, err := in2.Write([]byte(`{"type":"steer","message":"late"}` + "\n"))
		write2Err <- err
	}()
	time.Sleep(50 * time.Millisecond)

	stopDone := make(chan struct{})
	discardDone := make(chan struct{})
	go func() {
		wp.stop("its turn was stopped", nativeInterrupt("pi", "", ""))
		close(stopDone)
	}()
	go func() {
		wp.discard("pool closing")
		close(discardDone)
	}()

	select {
	case <-stopDone:
	case <-time.After(4 * time.Second):
		t.Fatal("warmProc.stop deadlocked with queued warmInput writes")
	}
	select {
	case <-discardDone:
	case <-time.After(2 * time.Second):
		t.Fatal("concurrent warmProc.discard did not return after stop ended the worker")
	}
	for i, ch := range []chan error{write1Err, write2Err} {
		select {
		case err := <-ch:
			if err == nil {
				t.Fatalf("write %d succeeded on stopped worker", i+1)
			}
			if i == 1 && !errors.Is(err, os.ErrClosed) {
				t.Fatalf("queued write %d err = %v, want os.ErrClosed", i+1, err)
			}
		case <-time.After(2 * time.Second):
			t.Fatalf("write %d never unblocked", i+1)
		}
	}
}

// blockingCloseStdin simulates an OS pipe whose Close waits for active Writes
// or child process exit (as on Windows when a child holds the pipe unread).
type blockingCloseStdin struct {
	io.WriteCloser
	active       sync.WaitGroup
	waitCh       <-chan struct{}
	writeEntered chan struct{}
	closeEntered chan struct{}
	writeOnce    sync.Once
	closeOnce    sync.Once
	closeErr     error
}

func (b *blockingCloseStdin) Write(p []byte) (int, error) {
	b.active.Add(1)
	defer b.active.Done()
	if b.writeEntered != nil {
		b.writeOnce.Do(func() { close(b.writeEntered) })
	}
	return b.WriteCloser.Write(p)
}

func (b *blockingCloseStdin) Close() error {
	b.closeOnce.Do(func() {
		if b.closeEntered != nil {
			close(b.closeEntered)
		}
		b.active.Wait()
		if b.waitCh != nil {
			<-b.waitCh
		}
		b.closeErr = b.WriteCloser.Close()
	})
	return b.closeErr
}

// Ensures a blocking stdin.Close never blocks grace expiry or process kill on
// either the no-interrupt path or grace expiry after an interrupt write.
func TestWarmStopBlockingCloseReachesGraceKill(t *testing.T) {
	t.Run("no-interrupt-active-write", func(t *testing.T) {
		pool, wp, _, _, _ := spawnWarmStopHelper(t, nil, "pi", "ignore-stdin")
		b := &blockingCloseStdin{
			WriteCloser:  wp.stdin,
			writeEntered: make(chan struct{}),
			closeEntered: make(chan struct{}),
		}
		wp.stdin = b
		in := wp.input()

		bigPayload := append([]byte(`{"type":"prompt","message":"`+strings.Repeat("x", 2<<20)+`"}`), '\n')
		writeErr := make(chan error, 1)
		go func() {
			_, err := in.Write(bigPayload)
			writeErr <- err
		}()
		<-b.writeEntered

		stopDone := make(chan struct{})
		go func() {
			wp.end("discarded", nil, 150*time.Millisecond)
			close(stopDone)
		}()

		select {
		case <-stopDone:
		case <-time.After(4 * time.Second):
			t.Fatal("warmProc.end deadlocked while Close waited on active Write")
		}
		if !isClosed(b.closeEntered) {
			t.Fatal("expected Close to be called before end returned")
		}
		if wp.alive() {
			t.Fatal("warm worker still alive after end returned")
		}
		select {
		case err := <-writeErr:
			if err == nil {
				t.Fatal("blocked write unexpectedly succeeded")
			}
		case <-time.After(2 * time.Second):
			t.Fatal("blocked write never unblocked after kill")
		}
		pool.mu.Lock()
		live := len(pool.live)
		pool.mu.Unlock()
		if live != 0 {
			t.Fatalf("warm pool still tracks %d live workers", live)
		}
	})

	t.Run("interrupt-grace-expiry", func(t *testing.T) {
		pool, wp, _, _, _ := spawnWarmStopHelper(t, nil, "pi", "ignore-stdin")
		b := &blockingCloseStdin{
			WriteCloser:  wp.stdin,
			waitCh:       wp.exited,
			closeEntered: make(chan struct{}),
		}
		wp.stdin = b

		stopDone := make(chan struct{})
		go func() {
			wp.end("its turn was stopped", nativeInterrupt("pi", "", ""), 150*time.Millisecond)
			close(stopDone)
		}()

		select {
		case <-stopDone:
		case <-time.After(4 * time.Second):
			t.Fatal("warmProc.end deadlocked waiting on blocking Close before kill")
		}
		if !isClosed(b.closeEntered) {
			t.Fatal("expected Close to be called before end returned")
		}
		if wp.alive() {
			t.Fatal("warm worker still alive after end returned")
		}
		pool.mu.Lock()
		live := len(pool.live)
		pool.mu.Unlock()
		if live != 0 {
			t.Fatalf("warm pool still tracks %d live workers", live)
		}
	})
}
