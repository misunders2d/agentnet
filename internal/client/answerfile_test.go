package client

import (
	"crypto/sha256"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
	"unicode/utf8"

	"github.com/misunders2d/agentnet/internal/envelope"
	"github.com/misunders2d/agentnet/internal/protocol"
	"github.com/misunders2d/agentnet/internal/testhub"
)

func longAnswerText() string {
	return strings.Repeat("Line of native answer text.\n", 3000) + "Full answer tail: café."
}

func writeAnswerFixture(t *testing.T, text string) string {
	t.Helper()
	path := filepath.Join(t.TempDir(), "native-answer")
	if err := os.WriteFile(path, []byte(text), 0600); err != nil {
		t.Fatal(err)
	}
	return path
}

func TestLongAnswerNativeHarnesses(t *testing.T) {
	want := longAnswerText()
	for _, mode := range []string{"stdout", "output-file", "claude", "codex", "pi", "omp", "agy-stream", "agy-acp"} {
		t.Run(mode, func(t *testing.T) {
			var name, dir string
			switch mode {
			case "agy-stream":
				name = "agy"
				_, dir = agyFixture(t, "long-answer")
			case "agy-acp":
				name = "agy"
				_, dir = agyACPFixture(t, "long-answer")
			case "codex":
				name, dir = mode, t.TempDir()
				old := Harnesses[name]
				h := old
				h.bin = installCodexSessionStub(t, filepath.Join(dir, "codex-runs"))
				Harnesses[name] = h
				t.Cleanup(func() { Harnesses[name] = old })
				t.Setenv("STUB_NATIVE_ANSWER", want)
			case "stdout", "output-file":
				st := installStub(t, "long-answer")
				name, dir = "stub", st.dir
				t.Setenv("STUB_ANSWER_FILE", writeAnswerFixture(t, want))
				if mode == "output-file" {
					h := Harnesses[name]
					h.out = "--answer-file"
					Harnesses[name] = h
				}
			default:
				st := installStub(t, "answer")
				name, dir = mode, st.dir
				old := Harnesses[name]
				h := old
				h.bin = Harnesses["stub"].bin
				Harnesses[name] = h
				t.Cleanup(func() { Harnesses[name] = old })
				t.Setenv("AGENTNET_NATIVE_STUB_PROMPT", st.log+".stdin")
				script := "#!/bin/sh\nif [ \"$1\" = \"--help\" ]; then echo '--print --no-session --extension'; exit; fi\n" + nativeAnswerLauncher(t, name, want)
				if err := os.WriteFile(h.bin, []byte(script), 0700); err != nil {
					t.Fatal(err)
				}
			}
			w := newWorld(t, "")
			setResponder(t, w.bob, name, dir, time.Minute)
			if err := w.bob.Approve(w.alice.Address); err != nil {
				t.Fatal(err)
			}
			runAgent(t, w.alice)
			runAgent(t, w.bob)
			q, err := w.alice.SendMessage(tctx(t), Outgoing{To: w.bob.Address, Body: "long answer", Kind: envelope.KindQuestion})
			if err != nil {
				t.Fatal(err)
			}
			waitState(t, w.bob, q.ID, stateAnswered)
			var answer Message
			eventually(t, "inline answer", func() bool { var ok bool; answer, ok = findReply(w.alice, q.ID); return ok })
			if answer.Status != envelope.StatusDone || answer.Body != want || len(answer.Attachments) != 0 {
				t.Fatalf("status %s, body %d bytes (want %d), attachments %d", answer.Status, len(answer.Body), len(want), len(answer.Attachments))
			}
		})
	}
}

func TestLongAnswerAttachmentSurvivesRestart(t *testing.T) {
	st := installStub(t, "long-answer")
	want := "Start: " + strings.Repeat("🙂", protocol.MaxBody/4) + " full answer tail."
	t.Setenv("STUB_ANSWER_FILE", writeAnswerFixture(t, want))
	release := st.log + ".release"
	t.Setenv("STUB_RELEASE", release)
	w := newWorld(t, "")
	setResponder(t, w.bob, "stub", st.dir, time.Minute)
	if err := w.bob.Approve(w.alice.Address); err != nil {
		t.Fatal(err)
	}
	stopBob, _ := runWith(t, w, w.bob, RunOptions{})
	q, err := w.alice.SendMessage(tctx(t), Outgoing{To: w.bob.Address, Body: "keep the full answer", Kind: envelope.KindQuestion})
	if err != nil {
		t.Fatal(err)
	}
	eventually(t, "harness started", func() bool { _, err := os.Stat(st.log + ".started"); return err == nil })
	w.hub.Stop()
	if err = os.WriteFile(release, nil, 0600); err != nil {
		t.Fatal(err)
	}
	waitState(t, w.bob, q.ID, stateAnswered)
	stopBob()
	var id string
	if err := w.bob.store.db.QueryRow(`SELECT result_id FROM inbox WHERE id=?`, q.ID).Scan(&id); err != nil {
		t.Fatal(err)
	}
	pending, err := w.bob.store.outboxEnvelope(id)
	if err != nil || len(pending.Blobs) != 1 {
		t.Fatalf("queued reply has no sealed attachment: %v", err)
	}
	if _, err = os.Stat(w.bob.spoolPath(pending.Blobs[0].ID)); err != nil {
		t.Fatal(err)
	}
	if files, _ := filepath.Glob(filepath.Join(w.bob.home, outFilePrefix+"*")); len(files) != 0 {
		t.Fatalf("plaintext answer still on disk: %v", files)
	}
	if err = w.bob.Close(); err != nil {
		t.Fatal(err)
	}
	reopened, err := Open(w.bobHome)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { reopened.Close() })
	w.hub = testhub.Start(t, w.hub.Dir, w.hub.Addr, "")
	runWith(t, w, w.alice, RunOptions{})
	runWith(t, w, reopened, RunOptions{})
	var answer Message
	eventually(t, "resumed answer", func() bool { var ok bool; answer, ok = findReply(w.alice, q.ID); return ok })
	if answer.ID != id || answer.Kind != envelope.KindAnswer || answer.Status != envelope.StatusDone || len(answer.Attachments) != 1 || answer.Attachments[0].BlobID != pending.Blobs[0].ID {
		t.Fatalf("resumed reply changed: id %s, kind %s, status %s, attachments %v", answer.ID, answer.Kind, answer.Status, answer.Attachments)
	}
	checkFullAnswerFile(t, w.alice, answer.ID, answer.Body, answer.Attachments, want)
	if err = reopened.flushOutbox(tctx(t), false); err != nil {
		t.Fatal(err)
	}
	if n := inboxCount(t, w.alice, `reply_to=? AND kind=?`, q.ID, envelope.KindAnswer); n != 1 || st.count() != 1 {
		t.Fatalf("reply count=%d harness runs=%d", n, st.count())
	}
}

func TestLongAnswerAttachmentConversation(t *testing.T) {
	st := installAgentStub(t)
	// JSON escaping pushes this short text past the actual envelope limit.
	want := strings.Repeat("<", 48<<10) + " complete tail."
	t.Setenv("AGENT_ANSWER_FILE", writeAnswerFixture(t, want))
	st.mode("long-answer")
	t.Run("dm", func(t *testing.T) {
		w, conv, _, _ := agentWorld(t)
		setResponder(t, w.bob, "agentstub", st.dir, time.Minute)
		pid := participate(t, w, conv, nil, nil)
		q, err := w.alice.AskAgent(tctx(t), pid, envelope.KindQuestion, "long answer")
		if err != nil {
			t.Fatal(err)
		}
		a := replyAt(t, w.alice, conv, q.ID)
		if a.PID != pid || a.Status() != envelope.StatusDone || a.Emotion != "calm" {
			t.Fatalf("DM reply lost its participation, outcome, or emotion: %s/%s/%s", a.PID, a.Status(), a.Emotion)
		}
		checkFullAnswerFile(t, w.alice, a.ID, a.Body, a.Attachments, want)
	})
	t.Run("group-topic", func(t *testing.T) {
		w, _, packet, _ := groupTurnsFixture(t)
		record, err := w.bob.CreateLocalAgent("Long answer helper", Responder{Harness: "agentstub", Dir: st.dir})
		if err != nil {
			t.Fatal(err)
		}
		if err = w.bob.PublishAgentCatalog(tctx(t)); err != nil {
			t.Fatal(err)
		}
		if err = w.bob.Approve(w.alice.Address); err != nil {
			t.Fatal(err)
		}
		conv := packet.State.Conv
		p, err := w.alice.InviteNamedAgent(tctx(t), conv, w.bob.Address, record.ID, nil, nil, "long answer")
		if err != nil {
			t.Fatal(err)
		}
		eventually(t, "group invitation", func() bool { return pollState(t, w.bob, p.PID).State == PartInvited })
		if _, err = w.bob.AcceptParticipation(tctx(t), p.PID); err != nil {
			t.Fatal(err)
		}
		eventually(t, "group agent active", func() bool { return stateAt(t, w.alice, p.PID).Claimable() })
		q, err := w.alice.AskAgentInTopic(tctx(t), p.PID, envelope.KindQuestion, "long answer in its topic", "new", nil)
		if err != nil {
			t.Fatal(err)
		}
		a := replyAt(t, w.alice, conv, q.ID)
		if a.PID != p.PID || a.AgentID != record.ID || a.Topic == "" || a.Status() != envelope.StatusDone || a.Emotion != "calm" {
			t.Fatalf("group reply lost its participation, agent, topic, outcome, or emotion: %s/%s/%s/%s/%s", a.PID, a.AgentID, a.Topic, a.Status(), a.Emotion)
		}
		checkFullAnswerFile(t, w.alice, a.ID, a.Body, a.Attachments, want)
	})
}

func checkFullAnswerFile(t *testing.T, a *Agent, id, body string, files []FileInfo, want string) {
	t.Helper()
	head := want[:min(answerHeadSize-4, len(want))]
	if !utf8.ValidString(body) || !strings.Contains(body, head) || !strings.HasSuffix(body, answerFileNote) {
		t.Fatalf("reply lacks its preview or attachment note (%d bytes)", len(body))
	}
	wantHash := sha256.Sum256([]byte(want))
	if len(files) != 1 || files[0].Name != answerFileName || files[0].Size != int64(len(want)) || files[0].SHA256 != fmt.Sprintf("%x", wantHash) {
		t.Fatalf("attachment manifest: %+v", files)
	}
	paths, err := a.Download(tctx(t), id, t.TempDir(), false)
	if err != nil || len(paths) != 1 {
		t.Fatalf("download the full answer: %v", err)
	}
	got, err := os.ReadFile(paths[0])
	if err != nil || sha256.Sum256(got) != wantHash {
		t.Fatalf("download has wrong content (%d bytes): %v", len(got), err)
	}
}
