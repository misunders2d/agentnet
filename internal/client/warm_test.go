package client

import (
	"crypto/sha256"
	"errors"
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/misunders2d/agentnet/internal/envelope"
	"github.com/misunders2d/agentnet/internal/protocol"
)

// warmFixture installs harness name as the existing native fake-harness
// fixture (TestNativeFixtureAnswerProcess; Codex: TestCodexSessionFixtureProcess)
// with a cold-start delay, and a conversation with bob's agent in it.
func warmFixture(t *testing.T, name string, startMS string) (st *stub, w *world, conv, pid string) {
	t.Helper()
	st = installWarmHarness(t, name, startMS)
	var lids []string
	w, conv, lids, _ = agentWorld(t)
	setResponder(t, w.bob, name, st.dir, time.Minute)
	pid = participate(t, w, conv, lids[:1], nil)
	return st, w, conv, pid
}

// installWarmHarness installs harness name as the existing native fixture.
func installWarmHarness(t *testing.T, name string, startMS string) (st *stub) {
	t.Helper()
	const help = "--print -p --no-session --extension --session-dir --continue --output-format --no-session-persistence --permission-mode --add-dir --input-format --verbose --replay-user-messages --include-partial-messages --session-id --resume --auto-approve --mode"
	st = installStub(t, "answer")
	old := Harnesses[name]
	h := old
	if name == "codex" {
		stub := installCodexSessionStub(t, st.log)
		// The same fixture, after a cold start's cost.
		h.bin = filepath.Join(t.TempDir(), "codex")
		if err := os.WriteFile(h.bin, []byte("#!/bin/sh\nsleep "+strconv.FormatFloat(float64(mustAtoi(t, startMS))/1000, 'f', 3, 64)+"\nexec \""+stub+"\" \"$@\"\n"), 0o700); err != nil {
			t.Fatal(err)
		}
		t.Setenv("STUB_THREAD", "fresh")
		t.Setenv("STUB_NOISE", "0")
		t.Setenv("STUB_TURN", "")
	} else {
		h.bin = filepath.Join(t.TempDir(), name)
		script := "#!/bin/sh\nif [ \"$1\" = \"--version\" ]; then exit 1; fi\nif [ \"$1\" = \"--help\" ]; then echo '" + help + "'; exit 0; fi\necho \"run args=$*\" >> \"$STUB_LOG\"\nexport AGENTNET_NATIVE_STUB_PROMPT=\"$STUB_LOG.stdin\"\n" +
			nativeAnswerLauncher(t, name, "native answer\n\nemotion: calm\n")
		if err := os.WriteFile(h.bin, []byte(script), 0o700); err != nil {
			t.Fatal(err)
		}
		t.Setenv("AGENTNET_NATIVE_STUB_START_MS", startMS)
	}
	Harnesses[name] = h
	t.Cleanup(func() { Harnesses[name] = old })
	return st
}

func mustAtoi(t *testing.T, s string) int {
	n, err := strconv.Atoi(s)
	if err != nil {
		t.Fatal(err)
	}
	return n
}

func warmPoolOf(t *testing.T, a *Agent) *warmPool {
	t.Helper()
	p := a.warm.Load()
	if p == nil {
		t.Fatal("no warm pool: the daemon is not running")
	}
	return p
}

func (s *stub) prompt() string { data, _ := os.ReadFile(s.log + ".stdin"); return string(data) }

func ageIdleWorker(t *testing.T, pool *warmPool, age time.Duration) {
	t.Helper()
	eventually(t, "the worker kept warm", func() bool { return pool.idleCount() == 1 })
	pool.mu.Lock()
	defer pool.mu.Unlock()
	for _, worker := range pool.idle {
		worker.idleAt = time.Now().Add(-age)
	}
}

// MEL-746 Part B, acceptance 1: the same person's next message in the same
// conversation goes into the live native process of their saved session (no
// new spawn) and is answered faster than the cold start.
func TestWarmWorkerContinuesSameSession(t *testing.T) {
	for _, name := range []string{"claude", "pi", "omp", "codex"} {
		t.Run(name, func(t *testing.T) {
			st, w, conv, pid := warmFixture(t, name, "1500")
			pool := warmPoolOf(t, w.bob)
			q1 := convAsk(t, w.alice, conv, pid, "first")
			// Launch to answer: AgentNet's own setup before it is the same
			// for both turns and is not measured.
			cold := time.Duration(pool.lastTurn.Load())
			ref := sessionOf(t, w.bob, q1)
			if ref == nil || ref.ID == "" {
				t.Fatalf("no saved session: %+v", ref)
			}
			ageIdleWorker(t, pool, 35*time.Minute)
			path := filepath.Join(t.TempDir(), "second.bin")
			if err := os.WriteFile(path, []byte{0, 7, 0xfe}, 0o600); err != nil {
				t.Fatal(err)
			}
			sent, err := w.alice.AskAgent(tctx(t), pid, envelope.KindQuestion, "second", OutgoingFile{Path: path})
			if err != nil {
				t.Fatal(err)
			}
			q2 := sent.ID
			replyAt(t, w.alice, conv, q2)
			warm := time.Duration(pool.lastTurn.Load())
			if runs := st.runs(); len(runs) != 1 || pool.spawns.Load() != 1 {
				t.Fatalf("the second message started another process: %v (spawns %d)", runs, pool.spawns.Load())
			}
			if r2 := sessionOf(t, w.bob, q2); r2 == nil || r2.ID != ref.ID {
				t.Fatalf("second turn's session %+v, want %s", r2, ref.ID)
			}
			if name != "codex" && !strings.Contains(st.prompt(), "Selected file \"second.bin\"") {
				t.Fatalf("the live process did not get the second turn: %q", st.prompt())
			}
			if name == "codex" {
				raw, _ := os.ReadFile(st.log + ".prompt")
				if !strings.Contains(string(raw), "second.bin") {
					t.Fatalf("the live app-server did not get the second turn: %q", raw)
				}
				rpc, _ := os.ReadFile(st.log + ".rpc")
				if strings.Count(string(rpc), "thread/") != 1 {
					t.Fatalf("the warm turn opened its thread again: %s", rpc)
				}
			}
			if cold < 1500*time.Millisecond {
				t.Fatalf("the fixture's cold start was not paid: %v", cold)
			}
			if warm >= cold/2 {
				t.Fatalf("warm turn %v not faster than cold %v", warm, cold)
			}
			t.Logf("%s: cold %v, warm %v", name, cold, warm)
		})
	}
}

func TestWarmWorkerExpiresAfterAnHourIdle(t *testing.T) {
	st, w, conv, pid := warmFixture(t, "claude", "0")
	pool := warmPoolOf(t, w.bob)
	q1 := convAsk(t, w.alice, conv, pid, "first")
	ref := sessionOf(t, w.bob, q1)
	if ref == nil || ref.ID == "" {
		t.Fatalf("no saved session: %+v", ref)
	}
	ageIdleWorker(t, pool, 15*time.Minute)
	convAsk(t, w.alice, conv, pid, "after 15 minutes")
	if runs := st.runs(); len(runs) != 1 {
		t.Fatalf("worker restarted after 15 minutes idle: %v", runs)
	}
	ageIdleWorker(t, pool, time.Hour+time.Second)
	q2 := convAsk(t, w.alice, conv, pid, "after an hour")
	if runs := st.runs(); len(runs) != 2 || !strings.Contains(runs[1], "--resume "+ref.ID) {
		t.Fatalf("idle worker did not resume cold: %v", runs)
	}
	if r2 := sessionOf(t, w.bob, q2); r2 == nil || r2.ID != ref.ID {
		t.Fatalf("second turn's session %+v, want %s", r2, ref.ID)
	}
}

func TestWarmWorkerStartsWithoutRemoteRosterLookup(t *testing.T) {
	var blocked atomic.Bool
	var lookups atomic.Int32
	previousWrap := wrapTransport
	wrapTransport = func(base http.RoundTripper) http.RoundTripper {
		if previousWrap != nil {
			base = previousWrap(base)
		}
		return roundTripFunc(func(r *http.Request) (*http.Response, error) {
			if blocked.Load() && r.Method == "GET" && strings.HasSuffix(r.URL.Path, "/agent-catalog") {
				lookups.Add(1)
				<-r.Context().Done()
				return nil, r.Context().Err()
			}
			return base.RoundTrip(r)
		})
	}
	t.Cleanup(func() { wrapTransport = previousWrap })

	st, w, conv, pid := warmFixture(t, "claude", "0")
	setResponder(t, w.alice, "claude", st.dir, time.Minute)
	peer, err := w.alice.InviteAgent(tctx(t), conv, w.alice.Address, nil, nil, "peer reviewer")
	if err != nil {
		t.Fatal(err)
	}
	eventually(t, "remote participation is visible", func() bool {
		return stateAt(t, w.bob, peer.PID).Claimable()
	})
	convAsk(t, w.alice, conv, pid, "warm up")
	eventually(t, "Claude kept warm", func() bool { return warmPoolOf(t, w.bob).idleCount() == 1 })

	blocked.Store(true)
	q, err := w.alice.AskAgent(tctx(t), pid, envelope.KindQuestion, "answer with slow roster")
	if err != nil {
		t.Fatal(err)
	}
	const inputBound = 6 * time.Second
	deadline := time.NewTimer(inputBound)
	defer deadline.Stop()
	check := time.NewTicker(10 * time.Millisecond)
	defer check.Stop()
	for !strings.Contains(st.prompt(), "answer with slow roster") {
		select {
		case <-deadline.C:
			t.Fatalf("native prompt did not arrive within %v of send (catalog requests: %d)", inputBound, lookups.Load())
		case <-check.C:
		}
	}
	observed := time.Now()
	var receivedMS int64
	if err := w.bob.store.db.QueryRow(`SELECT received_ms FROM inbox WHERE id=?`, q.ID).Scan(&receivedMS); err != nil {
		t.Fatal(err)
	}
	elapsed := observed.Sub(time.UnixMilli(receivedMS))
	if elapsed >= inputBound {
		t.Fatalf("native prompt took %v from receipt (bound %v, catalog requests: %d)", elapsed, inputBound, lookups.Load())
	}
	t.Logf("receipt to native input: %v", elapsed)
	prompt := st.prompt()
	if !strings.Contains(prompt, "'s agent · "+DeviceWords(w.alice.Address)+"](agentnet:agent/"+peer.PID+")") {
		t.Fatal("prompt lost the remote agent's exact mention or fallback")
	}
	replyAt(t, w.alice, conv, q.ID)
	if n := lookups.Load(); n != 0 {
		t.Fatalf("launch looked up remote roster %d times", n)
	}
	if n := len(st.runs()); n != 1 {
		t.Fatalf("second turn started another process: %d runs", n)
	}
}

// The owner's direct chat with their own agent (a device conversation: the
// session is the verified sender's reply chain) keeps its process warm too.
func TestWarmWorkerDeviceConversation(t *testing.T) {
	st := installWarmHarness(t, "claude", "0")
	w := newWorld(t, "")
	setResponder(t, w.bob, "claude", st.dir, time.Minute)
	w.bob.Approve(w.alice.Address)
	runWith(t, w, w.bob, RunOptions{})
	runWith(t, w, w.alice, RunOptions{})
	pool := warmPoolOf(t, w.bob)
	q1, a1 := ask(t, w, "")
	ref := sessionOf(t, w.bob, q1)
	if ref == nil || ref.ID == "" || ref.Person != "" {
		t.Fatalf("not a device-conversation session: %+v", ref)
	}
	eventually(t, "the worker kept warm", func() bool { return pool.idleCount() == 1 })
	q2, _ := ask(t, w, a1)
	if runs := st.runs(); len(runs) != 1 || pool.spawns.Load() != 1 {
		t.Fatalf("the device conversation's next ask started another process: %v (spawns %d)", runs, pool.spawns.Load())
	}
	if r2 := sessionOf(t, w.bob, q2); r2 == nil || r2.ID != ref.ID {
		t.Fatalf("second ask's session %+v, want %s", r2, ref.ID)
	}
	pool.mu.Lock()
	var key warmKey
	for k := range pool.idle {
		key = k
	}
	pool.mu.Unlock()
	if key.person != w.alice.Address || key.session != ref.ID {
		t.Fatalf("warm key %+v", key)
	}
}

// The native fixture reads through the launch grant. Binary content makes
// a prompt that only echoed the file text insufficient to pass.
var warmFilePath = regexp.MustCompile(`(?m)^(?:- "[^"\n]+" \(\d+ bytes, SHA256 [0-9a-f]+\): |Selected file .* is available read-only at )("(?:[^"\\]|\\.)*")(?:$| under your normal file permissions\.$)`)
var warmOutboxPath = regexp.MustCompile(`place them directly in ("(?:[^"\\]|\\.)*")\.`)

func warmFileTestAnswer(prompt, answer string) string {
	if os.Getenv("AGENTNET_TEST_WARM_FILES") == "" {
		return answer
	}
	var root string
	for i, arg := range os.Args[:len(os.Args)-1] {
		if arg == "--add-dir" {
			if root != "" {
				return "multiple directory grants"
			}
			root = os.Args[i+1]
		}
	}
	entries, err := os.ReadDir(root)
	if err != nil {
		return "cannot read directory grant: " + err.Error()
	}
	answer = fmt.Sprintf("pid=%d root=%q entries=%d", os.Getpid(), root, len(entries))
	for _, match := range warmFilePath.FindAllStringSubmatch(prompt, -1) {
		path, err := strconv.Unquote(match[1])
		if err != nil {
			return "cannot decode the staged path: " + err.Error()
		}
		rel, err := filepath.Rel(root, path)
		if err != nil || !filepath.IsLocal(rel) {
			return "path outside the directory grant: " + path
		}
		data, err := os.ReadFile(path)
		if err != nil {
			return "cannot read the staged path: " + err.Error()
		}
		answer += fmt.Sprintf("\nfile=%q bytes=%x", rel, data)
	}
	if match := warmOutboxPath.FindStringSubmatch(prompt); match != nil {
		path, err := strconv.Unquote(match[1])
		if err != nil {
			return "cannot decode the outbox path: " + err.Error()
		}
		rel, err := filepath.Rel(root, path)
		if err != nil || !filepath.IsLocal(rel) {
			return "outbox outside the directory grant: " + path
		}
		if err := os.WriteFile(filepath.Join(path, "report.txt"), []byte("warm report"), 0o600); err != nil {
			return "cannot write the outbox: " + err.Error()
		}
	}
	return answer
}

func TestWarmWorkerFiles(t *testing.T) {
	for _, name := range []string{"claude", "agy-stream", "agy-acp"} {
		t.Run(name, func(t *testing.T) {
			t.Setenv("AGENTNET_TEST_WARM_FILES", "1")
			var harness, dir string
			switch name {
			case "claude":
				harness, dir = "claude", installWarmHarness(t, "claude", "0").dir
			case "agy-stream":
				harness = "agy"
				_, dir = agyFixture(t, "answer")
			case "agy-acp":
				harness = "agy"
				_, dir = agyACPFixture(t, "warm files")
			}
			w := newWorld(t, "")
			setResponder(t, w.bob, harness, dir, time.Minute)
			if err := w.bob.Approve(w.alice.Address); err != nil {
				t.Fatal(err)
			}
			var logMu sync.Mutex
			var logLines []string
			logf := func(format string, args ...any) {
				if strings.Contains(format, "warm miss") || strings.Contains(format, "ended:") {
					logMu.Lock()
					logLines = append(logLines, fmt.Sprintf(format, args...))
					logMu.Unlock()
				}
				t.Logf(format, args...)
			}
			runWith(t, w, w.bob, RunOptions{}, logf)
			runWith(t, w, w.alice, RunOptions{})
			pool := warmPoolOf(t, w.bob)
			send := func(kind, body, replyTo string, data []byte) (string, Message) {
				t.Helper()
				var files []string
				if data != nil {
					path := filepath.Join(t.TempDir(), "input.bin")
					if err := os.WriteFile(path, data, 0o600); err != nil {
						t.Fatal(err)
					}
					files = append(files, path)
				}
				q, err := w.alice.SendMessage(tctx(t), Outgoing{To: w.bob.Address, Body: body, Kind: kind, ReplyTo: replyTo, Files: files})
				if err != nil {
					t.Fatal(err)
				}
				if kind == envelope.KindTask {
					waitState(t, w.bob, q.ID, stateAwaiting)
					if err := w.bob.Accept(q.ID); err != nil {
						t.Fatal(err)
					}
				}
				var ans Message
				eventually(t, "answer to "+body, func() bool {
					var ok bool
					ans, ok = findReply(w.alice, q.ID)
					return ok
				})
				return q.ID, ans
			}
			idle := func(id string) *warmProc {
				t.Helper()
				ref := sessionOf(t, w.bob, id)
				if ref == nil || ref.ID == "" {
					t.Fatalf("no native session for %s", id)
				}
				var proc *warmProc
				eventually(t, "session retained", func() bool {
					pool.mu.Lock()
					defer pool.mu.Unlock()
					for key, w := range pool.idle {
						if key.session == ref.ID {
							proc = w
							return true
						}
					}
					return false
				})
				if proc.files == nil {
					t.Fatal("no session directory")
				}
				return proc
			}
			check := func(ans Message, id string, proc *warmProc, data []byte) {
				t.Helper()
				want := fmt.Sprintf("pid=%d root=%q entries=%d", proc.cmd.Process.Pid, proc.files.path, 0)
				if data != nil {
					hash := sha256.Sum256(data)
					file := filepath.Join(id, "in", fmt.Sprintf("01-%x-input.bin", hash[:4]))
					want = fmt.Sprintf("pid=%d root=%q entries=1\nfile=%q bytes=%x",
						proc.cmd.Process.Pid, proc.files.path, file, data)
				}
				if !strings.Contains(ans.Body, want) {
					t.Fatalf("answer %q did not contain %q", ans.Body, want)
				}
				eventually(t, "turn directory cleaned", func() bool {
					entries, err := os.ReadDir(proc.files.path)
					return err == nil && len(entries) == 0
				})
			}
			first := []byte{0, 1, 0xfe}
			q1, a1 := send(envelope.KindQuestion, "first file", "", first)
			proc1 := idle(q1)
			check(a1, q1, proc1, first)

			second := []byte{0, 2, 0xff}
			q2, a2 := send(envelope.KindQuestion, "second file", a1.ID, second)
			check(a2, q2, proc1, second)
			if idle(q2) != proc1 {
				t.Fatal("file turn switched native processes")
			}
			q3, a3 := send(envelope.KindQuestion, "text only", a2.ID, nil)
			check(a3, q3, proc1, nil)
			if idle(q3) != proc1 || pool.spawns.Load() != 1 {
				t.Fatal("text turn switched native processes")
			}

			pool.setLimits(warmLimits{max: 1})
			q4, a4 := send(envelope.KindQuestion, "separate session", "", second)
			proc2 := idle(q4)
			check(a4, q4, proc2, second)
			if proc2 == proc1 || proc2.files.path == proc1.files.path || strings.Contains(a4.Body, proc1.files.path) {
				t.Fatalf("separate session received the earlier grant: %q", a4.Body)
			}
			eventually(t, "evicted directory removed", func() bool {
				_, err := os.Stat(proc1.files.path)
				return errors.Is(err, os.ErrNotExist)
			})
			if err := proc2.stdin.Close(); err != nil {
				t.Fatal(err)
			}
			eventually(t, "exited worker directory removed", func() bool {
				_, err := os.Stat(proc2.files.path)
				return !proc2.alive() && errors.Is(err, os.ErrNotExist)
			})
			if name == "claude" {
				q5, _ := send(envelope.KindQuestion, "resume after eviction", a3.ID, nil)
				ref := sessionOf(t, w.bob, q1)
				logMu.Lock()
				logs := strings.Join(logLines, "\n")
				logMu.Unlock()
				const reason = "idle worker cap reached (least recently used)"
				if !strings.Contains(logs, "session "+ref.ID+" ended: "+reason) ||
					!strings.Contains(logs, "question "+q5+": warm miss: "+reason) {
					t.Fatalf("eviction and cold resume need the same reason: %s", logs)
				}
			}
			if outboxSupported {
				t1, r1 := send(envelope.KindTask, "first task", "", first)
				taskProc := idle(t1)
				t2, r2 := send(envelope.KindTask, "second task", r1.ID, second)
				check(r2, t2, taskProc, second)
				if idle(t2) != taskProc || len(r1.Attachments) != 1 || len(r2.Attachments) != 1 {
					t.Fatalf("task outbox lost or restarted process: attachments %d and %d", len(r1.Attachments), len(r2.Attachments))
				}
				opened, _, err := w.alice.OpenAttachment(tctx(t), r2.ID, 0)
				if err != nil {
					t.Fatal(err)
				}
				if got := string(readAll(t, opened)); got != "warm report" {
					t.Fatalf("bad task result attachment %q", got)
				}
			}
		})
	}
}

// Owner field case, 2026-11-11: the agent asks its person to decide
// (needs_human, posted as its chat reply). That clean turn keeps its warm
// worker, so the person's answer goes into the same live process.
func TestWarmWorkerKeptAfterAgentAsksPerson(t *testing.T) {
	st, w, conv, pid := warmFixture(t, "claude", "0")
	t.Setenv("AGENTNET_NATIVE_STUB_ANSWER", needsHumanMarker+"\nApprove the deploy?\n\nemotion: focused\n")
	pool := warmPoolOf(t, w.bob)
	q1 := convAsk(t, w.alice, conv, pid, "ship it")
	eventually(t, "the request waits for its person", func() bool { return inboxRow(t, w.bob, q1).State == stateNeedHuman })
	eventually(t, "the worker kept warm after its question", func() bool { return pool.idleCount() == 1 })
	convAsk(t, w.alice, conv, pid, "yes, deploy")
	if n := len(st.runs()); n != 1 || pool.spawns.Load() != 1 {
		t.Fatalf("the answer started another process: %d runs, %d spawns", n, pool.spawns.Load())
	}
	if !strings.Contains(st.prompt(), "yes, deploy") {
		t.Fatalf("the live process did not get the answer: %q", st.prompt())
	}
}

// The same, answered through the question's own Continue action: the
// request runs again in its kept session and live process.
func TestWarmWorkerKeptThroughContinueAnswer(t *testing.T) {
	st, w, conv, pid := warmFixture(t, "claude", "0")
	t.Setenv("AGENTNET_NATIVE_STUB_ANSWER", needsHumanMarker+"\nApprove the deploy?\n\nemotion: focused\n")
	pool := warmPoolOf(t, w.bob)
	q1 := convAsk(t, w.alice, conv, pid, "ship it")
	eventually(t, "the request waits for its person", func() bool { return inboxRow(t, w.bob, q1).State == stateNeedHuman })
	eventually(t, "the worker kept warm after its question", func() bool { return pool.idleCount() == 1 })
	ref := sessionOf(t, w.bob, q1)
	if ref == nil || ref.ID == "" {
		t.Fatalf("no saved session: %+v", ref)
	}
	// The stub asks again (same launch settings, so the worker is reusable).
	if e := w.bob.ContinueRequest(q1, protocol.NewID(), 1, "yes, deploy"); e != nil {
		t.Fatal(e)
	}
	eventually(t, "the continued request ran", func() bool {
		var n int
		w.bob.store.db.QueryRow(`SELECT attempts FROM inbox WHERE id=? AND state=?`, q1, stateNeedHuman).Scan(&n)
		return n == 2
	})
	if n := len(st.runs()); n != 1 || pool.spawns.Load() != 1 {
		t.Fatalf("the answer started another process: %d runs, %d spawns", n, pool.spawns.Load())
	}
	if r2 := sessionOf(t, w.bob, q1); r2 == nil || r2.ID != ref.ID {
		t.Fatalf("continued session %+v, want %s", r2, ref.ID)
	}
	if !strings.Contains(st.prompt(), "yes, deploy") {
		t.Fatalf("the live process did not get the answer: %q", st.prompt())
	}
}

// The same, answered by the person's exact linked reply to the request (the
// composer's tagged follow-up, MEL-497): it continues the kept session in
// the live process.
func TestWarmWorkerKeptThroughLinkedReply(t *testing.T) {
	st, w, conv, pid := warmFixture(t, "claude", "0")
	t.Setenv("AGENTNET_NATIVE_STUB_ANSWER", needsHumanMarker+"\nApprove the deploy?\n\nemotion: focused\n")
	pool := warmPoolOf(t, w.bob)
	q, err := w.alice.AskAgent(tctx(t), pid, envelope.KindQuestion, "ship it")
	if err != nil {
		t.Fatal(err)
	}
	replyAt(t, w.alice, conv, q.ID)
	eventually(t, "the request waits for its person", func() bool { return inboxRow(t, w.bob, q.ID).State == stateNeedHuman })
	eventually(t, "the worker kept warm after its question", func() bool { return pool.idleCount() == 1 })
	ref := sessionOf(t, w.bob, q.ID)
	if ref == nil || ref.ID == "" {
		t.Fatalf("no saved session: %+v", ref)
	}
	follow := &envelope.FollowupRef{Ref: envelope.Ref{ID: q.LID, Fingerprint: w.alice.Self().Fingerprint()}}
	asked, _ := convMsg(t, w.alice, conv, func(m ConvMessage) bool { return m.ID == q.ID })
	a, err := w.alice.SendConv(tctx(t), conv, ConvOutgoing{Kind: envelope.KindQuestion, Body: "yes, deploy", ReplyTo: q.LID, PID: pid, Target: asked.Target, Followup: follow})
	if err != nil {
		t.Fatal(err)
	}
	replyAt(t, w.alice, conv, a.ID)
	if n := len(st.runs()); n != 1 || pool.spawns.Load() != 1 {
		t.Fatalf("the linked answer started another process: %d runs, %d spawns", n, pool.spawns.Load())
	}
	if r2 := sessionOf(t, w.bob, a.ID); r2 == nil || r2.ID != ref.ID {
		t.Fatalf("linked answer's session %+v, want %s", r2, ref.ID)
	}
	if !strings.Contains(st.prompt(), "yes, deploy") {
		t.Fatalf("the live process did not get the answer: %q", st.prompt())
	}
}

// AgentNet's own stop (its words, not the agent's question) is not a
// clean turn to keep: no warm worker, and the next message does not
// resume that uncertain session.
func TestWarmWorkerNotKeptForAgentNetStop(t *testing.T) {
	st, w, conv, pid := warmFixture(t, "claude", "0")
	t.Setenv("AGENTNET_NATIVE_STUB_ANSWER", needsHumanMarker+"\n"+nativeStatusPrefix+"the harness asked for a native approval\n")
	pool := warmPoolOf(t, w.bob)
	q1 := convAsk(t, w.alice, conv, pid, "ship it")
	eventually(t, "the request waits for its person", func() bool { return inboxRow(t, w.bob, q1).State == stateNeedHuman })
	time.Sleep(200 * time.Millisecond)
	if n := pool.idleCount(); n != 0 {
		t.Fatalf("AgentNet's own stop kept %d warm workers", n)
	}
	ref := sessionOf(t, w.bob, q1)
	q2 := convAsk(t, w.alice, conv, pid, "next")
	if n := len(st.runs()); n != 2 {
		t.Fatalf("runs %d, want a new process", n)
	}
	if r2 := sessionOf(t, w.bob, q2); ref != nil && r2 != nil && r2.ID == ref.ID {
		t.Fatalf("the uncertain session %s was resumed", ref.ID)
	}
}

// Acceptance 2: another person in the same conversation never gets the
// first person's process; each keeps their own.
func TestWarmWorkerPerPerson(t *testing.T) {
	st, w, conv, pid := warmFixture(t, "claude", "0")
	pool := warmPoolOf(t, w.bob)
	a1 := convAsk(t, w.alice, conv, pid, "alice first")
	b1 := convAsk(t, w.bob, conv, pid, "bob first")
	if ra, rb := sessionOf(t, w.bob, a1), sessionOf(t, w.bob, b1); ra == nil || rb == nil || ra.ID == rb.ID {
		t.Fatalf("sessions %+v %+v", ra, rb)
	}
	if n := len(st.runs()); n != 2 {
		t.Fatalf("another person's turn reused a process: %d runs", n)
	}
	eventually(t, "two warm workers", func() bool { return pool.idleCount() == 2 })
	convAsk(t, w.alice, conv, pid, "alice second")
	convAsk(t, w.bob, conv, pid, "bob second")
	if n := len(st.runs()); n != 2 || pool.spawns.Load() != 2 {
		t.Fatalf("each person's own worker not reused: %d runs, %d spawns", n, pool.spawns.Load())
	}
}

// Acceptance 3: an idle worker ends after its idle timeout, the least
// recently used one beyond max_warm is evicted, and the next turn resumes
// the saved session in a new process.
func TestWarmWorkerIdleTimeoutAndLRU(t *testing.T) {
	st, w, conv, pid := warmFixture(t, "claude", "0")
	pool := warmPoolOf(t, w.bob)
	pool.setLimits(warmLimits{idle: 200 * time.Millisecond})
	q1 := convAsk(t, w.alice, conv, pid, "first")
	ref := sessionOf(t, w.bob, q1)
	eventually(t, "the idle worker to expire", func() bool { pool.mu.Lock(); defer pool.mu.Unlock(); return len(pool.live) == 0 })
	convAsk(t, w.alice, conv, pid, "after idle")
	if runs := st.runs(); len(runs) != 2 || !strings.Contains(runs[1], "--resume "+ref.ID) {
		t.Fatalf("after idle expiry the session was not resumed cold: %v", runs)
	}
	// That worker was kept with the same short idle limit: let it expire too,
	// so the next ask starts the worker the eviction below is about.
	eventually(t, "the second idle worker to expire", func() bool { pool.mu.Lock(); defer pool.mu.Unlock(); return len(pool.live) == 0 })

	pool.setLimits(warmLimits{max: 1})
	convAsk(t, w.alice, conv, pid, "alice again")
	eventually(t, "alice's worker warm", func() bool { return pool.idleCount() == 1 })
	convAsk(t, w.bob, conv, pid, "bob")
	eventually(t, "alice's worker evicted for bob's", func() bool {
		pool.mu.Lock()
		defer pool.mu.Unlock()
		return len(pool.idle) == 1 && len(pool.live) == 1
	})
	convAsk(t, w.alice, conv, pid, "alice last")
	if runs := st.runs(); len(runs) != 5 || !strings.Contains(runs[4], "--resume "+ref.ID) {
		t.Fatalf("evicted worker's session not resumed cold: %v", runs)
	}
}

// Acceptance 5: an update proceeds while warm workers are idle; they are
// discarded first and never count as running jobs.
func TestWarmWorkerUpdateDiscardsIdle(t *testing.T) {
	_, w, conv, pid := warmFixture(t, "omp", "0")
	pool := warmPoolOf(t, w.bob)
	convAsk(t, w.alice, conv, pid, "first")
	eventually(t, "warm", func() bool { return pool.idleCount() == 1 })
	if !w.bob.executorsIdle() {
		t.Fatal("an idle warm worker counted as a running job")
	}
	resume, err := w.bob.PauseForAppUpdate()
	if err != nil {
		t.Fatalf("update refused with only an idle warm worker: %v", err)
	}
	defer resume()
	pool.mu.Lock()
	idle, live := len(pool.idle), len(pool.live)
	pool.mu.Unlock()
	if idle != 0 || live != 0 {
		t.Fatalf("idle warm workers left for the update: idle %d live %d", idle, live)
	}
}

// A warm process keeps one handle in its environment; the CLI resolves it to
// the turn running now, and to nothing between turns.
func TestWarmRunCause(t *testing.T) {
	w := newWorld(t, "")
	a := w.bob
	handle, job := protocol.NewID(), protocol.NewID()
	if id, _, warm := a.RunCause(job); warm || id != job {
		t.Fatalf("an ordinary request id changed: %s %v", id, warm)
	}
	if err := a.setWarmBinding(handle, job, 3); err != nil {
		t.Fatal(err)
	}
	if id, n, warm := a.RunCause(handle); !warm || id != job || n != 3 {
		t.Fatalf("current turn %s/%d %v", id, n, warm)
	}
	if err := a.setWarmBinding(handle, "", 0); err != nil {
		t.Fatal(err)
	}
	if id, _, warm := a.RunCause(handle); !warm || id != "" {
		t.Fatalf("idle handle resolved to %q", id)
	}
	a.dropWarmBinding(handle)
	if id, _, warm := a.RunCause(handle); warm || id != handle {
		t.Fatalf("dropped handle %q %v", id, warm)
	}
}
