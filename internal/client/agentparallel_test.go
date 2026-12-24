package client

import (
	"maps"
	"os"
	"path/filepath"
	"runtime"
	"slices"
	"testing"
	"time"

	"github.com/misunders2d/agentnet/internal/envelope"
	"github.com/misunders2d/agentnet/internal/protocol"
)

// One agent works in different conversations at the same time (owner rule,
// 2026-12-24). Every harness, installed every way AgentNet recognizes, must
// qualify: an account switcher script on PATH once made Claude, and only
// Claude, answer its chats one by one.

// installations writes bin on PATH in each recognized way.
var installations = map[string]func(t *testing.T, dir, bin string) string{
	"direct": func(t *testing.T, dir, bin string) string {
		return installFile(t, filepath.Join(dir, "bin", bin), "\x7fELF")
	},
	"npm-compatible": func(t *testing.T, dir, bin string) string {
		target := installFile(t, filepath.Join(dir, "lib", "node_modules", bin, "cli.js"), "#!/usr/bin/env node\n")
		path := filepath.Join(dir, "bin", bin)
		if err := os.MkdirAll(filepath.Dir(path), 0700); err != nil {
			t.Fatal(err)
		}
		if err := os.Symlink(target, path); err != nil {
			t.Fatal(err)
		}
		return path
	},
	"mise": func(t *testing.T, dir, bin string) string {
		return installFile(t, filepath.Join(dir, "mise", "shims", bin), "\x7fELF")
	},
	"mise launcher": func(t *testing.T, dir, bin string) string {
		return installFile(t, filepath.Join(dir, "bin", bin), "#!/bin/sh\nexec mise x -- "+bin+" \"$@\"\n")
	},
	"script/launcher": func(t *testing.T, dir, bin string) string {
		return installFile(t, filepath.Join(dir, "bin", bin), "#!/bin/bash\nexec account-switcher "+bin+" \"$@\"\n")
	},
}

func installFile(t *testing.T, path, content string) string {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(path), 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, []byte(content), 0700); err != nil {
		t.Fatal(err)
	}
	return path
}

func TestEveryInstalledHarnessWorksInSeveralChats(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("Unix launcher scripts and symlinks")
	}
	for _, name := range slices.Sorted(maps.Keys(Harnesses)) {
		for kind, install := range installations {
			t.Run(name+"/"+kind, func(t *testing.T) {
				path := install(t, t.TempDir(), Harnesses[name].bin)
				t.Setenv("PATH", filepath.Dir(path))
				if launch, err := resolveNativeLaunch(Harnesses[name].bin); err != nil || launch.Installation != kind {
					t.Fatalf("fixture: %+v %v", launch, err)
				}
				for _, ask := range []string{envelope.KindQuestion, envelope.KindTask} {
					j := job{Kind: ask, PID: protocol.NewID(), Conv: "conversation", AgentID: protocol.NewID()}
					if !independentSession(j, &ExecutorStamp{AgentID: j.AgentID, Responder: Responder{Harness: name}}) {
						t.Fatalf("a %s in one chat waits for this agent's work in another", ask)
					}
				}
			})
		}
	}
}

// The same through the real worker: a DM request starts its own process while
// the same agent's group request is still running, with the harness reached
// through a launcher script.
func TestSameAgentRunsInTwoChatsThroughLauncherScript(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("shell barrier harness")
	}
	for _, name := range slices.Sorted(maps.Keys(Harnesses)) {
		t.Run(name, func(t *testing.T) {
			dir := t.TempDir()
			installFile(t, filepath.Join(dir, "bin", name), `#!/bin/bash
case "$*" in *--help*) echo "--print --no-session --auto-approve --session-dir --continue --session-id --extension --mode"; exit 0;; *--version*) echo 1.0.0; exit 0;; esac
[ -n "$AGENTNET_BACKGROUND" ] || exit 0
touch "$PARALLEL_STARTS/$$"
while :; do sleep 0.05; done
`)
			t.Setenv("PATH", filepath.Join(dir, "bin")+string(os.PathListSeparator)+os.Getenv("PATH"))
			starts := t.TempDir()
			t.Setenv("PARALLEL_STARTS", starts)
			processes := func() int {
				got, err := os.ReadDir(starts)
				if err != nil {
					t.Fatal(err)
				}
				return len(got)
			}
			w, _, packet, _ := groupTurnsFixture(t)
			agent, err := w.alice.CreateLocalAgent("one agent", Responder{Harness: name, Dir: dir, Timeout: time.Minute})
			if err != nil {
				t.Fatal(err)
			}
			if err = w.alice.PublishAgentCatalog(tctx(t)); err != nil {
				t.Fatal(err)
			}
			var asked []string
			for _, conv := range []string{packet.State.Conv, newDM(t, w.alice, w.bob)} {
				part, err := w.alice.InviteNamedAgent(tctx(t), conv, w.alice.Address, agent.ID, nil, nil, "")
				if err != nil {
					t.Fatal(err)
				}
				eventually(t, "the agent to be in the chat", func() bool { return stateAt(t, w.alice, part.PID).Claimable() })
				q, err := w.alice.AskAgent(tctx(t), part.PID, envelope.KindQuestion, "work here")
				if err != nil {
					t.Fatal(err)
				}
				asked = append(asked, q.ID)
				for deadline := time.Now().Add(10 * time.Second); processes() < len(asked); time.Sleep(10 * time.Millisecond) {
					if time.Now().After(deadline) {
						var state, detail string
						_ = w.alice.store.db.QueryRow(`SELECT state,coalesce(detail,'') FROM inbox WHERE id=?`, q.ID).Scan(&state, &detail)
						t.Fatalf("the agent did not start in chat %d: %s: %s", len(asked), state, detail)
					}
				}
			}
			for _, id := range asked {
				if state := jobState(t, w.alice, id); state != stateRunning {
					t.Fatalf("both chats must be running at once: %s is %s", id, state)
				}
			}
			for _, id := range asked {
				if err := w.alice.Cancel(id); err != nil {
					t.Fatal(err)
				}
				waitState(t, w.alice, id, stateCancelled)
			}
		})
	}
}
