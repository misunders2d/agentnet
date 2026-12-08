package client

import (
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/misunders2d/agentnet/internal/envelope"
	"github.com/misunders2d/agentnet/internal/protocol"
)

// askWithFile asks tw's agent body with one file, on the warm worker, and
// returns the request's id at the host.
func askWithFile(t *testing.T, tw warmTurnWorld, body, name string) (string, string) {
	t.Helper()
	path := filepath.Join(t.TempDir(), name)
	if err := os.WriteFile(path, []byte(body+" bytes"), 0o600); err != nil {
		t.Fatal(err)
	}
	q, err := tw.asker.AskAgent(tctx(t), tw.pid, envelope.KindQuestion, body, OutgoingFile{Path: path})
	if err != nil {
		t.Fatal(err)
	}
	replyAt(t, tw.asker, tw.conv, q.ID)
	var id string
	if err := tw.host.store.db.QueryRow(`SELECT id FROM inbox WHERE conv=? AND lid=?`, tw.conv, q.LID).Scan(&id); err != nil {
		t.Fatal(err)
	}
	return id, path
}

// editAnswered edits request id as tw's asker and waits for its queued
// follow-up's answer.
func editAnswered(t *testing.T, tw warmTurnWorld, id, text string) {
	t.Helper()
	requestEdit(t, tw.host, tw.asker, job{ID: id, Conv: tw.conv}, text)
	eventually(t, "the edit answered", func() bool {
		jobs := editJobs(t, tw.host, id)
		return len(jobs) == 1 && strings.HasPrefix(jobs[0], stateAnswered+" ")
	})
}

const filesChanged = rebuilt + ": the request's files or its original's changed"

// MEL-901: the request's own files and a queued follow-up's original
// files, on a warm turn: given (by path) in the incremental prompt, with no
// preparation again when nothing changed.
func TestWarmTurnGivesOwnAndFollowupFiles(t *testing.T) {
	for _, kind := range []string{"dm", "dm_topic", "group"} {
		t.Run(kind, func(t *testing.T) {
			tw := warmedTurnWorld(t, kind)
			log := watchLog(tw.host)
			pool := warmPoolOf(t, tw.host)
			spawns := pool.spawns.Load()
			id, path := askWithFile(t, tw, "SECOND_TURN with a file", "own-request.md")
			second := tw.st.prompt()
			if pool.spawns.Load() != spawns || !strings.Contains(second, "## New in the conversation since your last turn") {
				t.Fatalf("the second turn was not warm:\n%s", second)
			}
			pathAt(t, "own file on a warm turn", second, path)
			// An edit after the answer runs as the request's queued
			// follow-up: its prompt gives the original's retained file.
			editAnswered(t, tw, id, "SECOND_TURN_EDITED")
			third := tw.st.prompt()
			if !strings.Contains(third, "SECOND_TURN_EDITED") || !strings.Contains(third, "Original request's retained files") {
				t.Fatalf("the edit's follow-up prompt:\n%s", third)
			}
			pathAt(t, "original's file on the edit's turn", third, path)
			if log.has("prompt prepared again") {
				t.Fatalf("prepared again with nothing changed:\n%s", strings.Join(log.lines, "\n"))
			}
		})
	}
}

// dropFiles removes message id's file rows at a.
func dropFiles(t *testing.T, a *Agent, id string) {
	if _, err := a.store.db.Exec(`DELETE FROM attachments WHERE message_id=?`, id); err != nil {
		t.Error(err)
	}
}

// MEL-901: the request's own file removed after the selection staged it
// and before the input is handed over: the boundary prepares the turn
// again, without the file.
func TestInputBoundaryOwnFileChanged(t *testing.T) {
	tw := warmedTurnWorld(t, "dm")
	log := watchLog(tw.host)
	staged := atBoundary(tw.host, "check", "SECOND_TURN_FILE", func(j job) { dropFiles(t, tw.host, j.ID) })
	askWithFile(t, tw, "SECOND_TURN_FILE", "own-request.md")
	if !log.has(filesChanged) {
		t.Fatalf("no rebuild logged:\n%s", strings.Join(log.lines, "\n"))
	}
	if first, last := staged.at(t, 0), staged.at(t, -1); !hasFile(first, "own-request.md") || hasFile(last, "own-request.md") {
		t.Fatalf("staged files: first preparation %q, handed over %q", first, last)
	}
	if p := tw.st.prompt(); strings.Contains(p, "own-request.md") {
		t.Fatalf("native input after the file was removed at the boundary:\n%s", p)
	}
}

// MEL-901: the same for a queued follow-up's original's file: the edit's
// turn is prepared again without it.
func TestInputBoundaryFollowupOriginalFileChanged(t *testing.T) {
	tw := warmedTurnWorld(t, "dm")
	id, _ := askWithFile(t, tw, "SECOND_TURN_FILE", "original-file.md")
	log := watchLog(tw.host)
	staged := atBoundary(tw.host, "check", "SECOND_TURN_EDITED", func(job) { dropFiles(t, tw.host, id) })
	editAnswered(t, tw, id, "SECOND_TURN_EDITED")
	if !log.has(filesChanged) {
		t.Fatalf("no rebuild logged for the follow-up:\n%s", strings.Join(log.lines, "\n"))
	}
	if first, last := staged.at(t, 0), staged.at(t, -1); !hasFile(first, "original-file.md") || hasFile(last, "original-file.md") {
		t.Fatalf("staged files: first preparation %q, handed over %q", first, last)
	}
	if p := tw.st.prompt(); !strings.Contains(p, "SECOND_TURN_EDITED") || strings.Contains(p, "original-file.md") {
		t.Fatalf("the follow-up's native input after the original's file was removed:\n%s", p)
	}
}

// MEL-901: a line of a device request's reply chain edited after the
// prompt gave it (here on the person's laptop): the boundary sees it. A
// line's delivery state moving on alone does not.
func TestInputBoundaryDeviceChainEdited(t *testing.T) {
	deviceChainChange(t, envelope.Inner{Kind: envelope.KindMessage, Body: "LAPTOP_NOTE"}, "LAPTOP_NOTE_EDITED", nil, "a message of the reply chain changed", false)
}

// MEL-901 review: an edit inside a multiline line whose text looks like a
// label ("choice [A]: keep") is a changed line, not a label change.
func TestInputBoundaryDeviceChainMultilineBracketEdit(t *testing.T) {
	deviceChainChange(t, envelope.Inner{Kind: envelope.KindMessage, Body: "LAPTOP_NOTE\nchoice [A]: keep"}, "LAPTOP_NOTE\nchoice [B]: keep", nil, "a message of the reply chain changed", false)
}

// MEL-901 review: an earlier task of the chain declined here changes its
// execution state, which the prompt gives: stale.
func TestInputBoundaryDeviceChainEarlierTaskDeclined(t *testing.T) {
	deviceChainChange(t, envelope.Inner{Kind: envelope.KindTask, Body: "LAPTOP_TASK"}, "", func(a *Agent, note string) {
		if _, err := a.Decline(tctx(t), note, "declined"); err != nil {
			t.Fatal(err)
		}
	}, "a message of the reply chain changed", false)
}

// MEL-901 review: an attempt displaced while its chain also changed is
// gone, never stale (which the last preparation would hand over).
func TestInputBoundaryDeviceChainAttemptDisplaced(t *testing.T) {
	deviceChainChange(t, envelope.Inner{Kind: envelope.KindMessage, Body: "LAPTOP_NOTE"}, "LAPTOP_NOTE_EDITED", nil, "", true)
}

// deviceChainChange gives a phone request whose reply chain runs through
// note (from the person's laptop) and this device's answer, checks that the
// answer's delivery state moving on is not stale, then revises note to
// revised (if any), runs change (if any), displaces the attempt when
// displaced, and wants the boundary's why, or gone.
func deviceChainChange(t *testing.T, first envelope.Inner, revised string, change func(a *Agent, note string), why string, displaced bool) {
	t.Helper()
	w, phone, _, _ := historyCatchupFixture(t, 0)
	a := w.bob
	store := func(env envelope.Envelope) {
		t.Helper()
		if err := a.verifyAndStore(tctx(t), env); err != nil {
			t.Fatal(err)
		}
	}
	note := sealTo(t, w.alice, a, first)
	store(note)
	q1 := sealTo(t, phone, a, envelope.Inner{Kind: envelope.KindQuestion, Body: "PHONE_FIRST_TURN", ReplyTo: note.ID})
	store(q1)
	answer := sealTo(t, a, phone, envelope.Inner{Kind: envelope.KindAnswer, Status: envelope.StatusDone, ReplyTo: q1.ID, Body: "FIRST_ANSWER"})
	in, err := envelope.Open(answer, phone.id, phone.Address, a.Self())
	if err != nil {
		t.Fatal(err)
	}
	if err = a.store.addOutbox(answer, in, "", nil, boundOutgoing{fingerprint: phone.Self().Fingerprint()}); err != nil {
		t.Fatal(err)
	}
	j := job{ID: protocol.NewID(), From: phone.Address, Key: phone.Self().Fingerprint(), Kind: envelope.KindQuestion, Body: "PHONE_TURN", ReplyTo: answer.ID, nativeAttempt: 1}
	if _, err := a.store.db.Exec(`INSERT INTO inbox(id,sender,ts,kind,body,received_at,state,attempts,verified_by) VALUES(?,?,0,?,?,unixepoch(),?,1,?)`, j.ID, j.From, j.Kind, j.Body, stateRunning, j.Key); err != nil {
		t.Fatal(err)
	}
	j.run = a.newRun(j, false)
	t.Cleanup(func() { _ = j.run.remove() })
	prompt, err := a.promptWith(tctx(t), j, &Responder{}, "", promptLead{})
	if err != nil || !strings.Contains(prompt, first.Body) {
		t.Fatalf("the prompt's chain (%v):\n%s", err, prompt)
	}
	if g, err := a.checkPromptInput(j, j.run.check); err != nil || g.why != "" || g.gone {
		t.Fatalf("check before the change: %+v, %v", g, err)
	}
	// The answer's delivery state moving on changes no line: not stale.
	if _, err := a.store.db.Exec(`UPDATE outbox SET state='delivered' WHERE id=?`, answer.ID); err != nil {
		t.Fatal(err)
	}
	if g, err := a.checkPromptInput(j, j.run.check); err != nil || g.why != "" || g.gone {
		t.Fatalf("check after a delivery state change: %+v, %v", g, err)
	}
	if revised != "" {
		rev, _ := json.Marshal(envelope.Revision{Rev: 1, Text: revised})
		store(sealTo(t, w.alice, a, envelope.Inner{V: envelope.Version3, Kind: first.Kind, Sub: envelope.SubRevision, Body: string(rev),
			Ref: &envelope.Ref{ID: note.ID, Fingerprint: w.alice.Self().Fingerprint()}}))
	}
	if change != nil {
		change(a, note.ID)
	}
	if displaced {
		if _, err := a.store.db.Exec(`UPDATE inbox SET attempts=2 WHERE id=?`, j.ID); err != nil {
			t.Fatal(err)
		}
	}
	if g, err := a.checkPromptInput(j, j.run.check); err != nil || g.why != why || g.gone != displaced {
		t.Fatalf("check after the change: %+v, %v (want why %q, gone %t)", g, err, why, displaced)
	}
}

// MEL-901 review: a same-device request's own file is a sent one. A late
// edit's warm native turn stages it as the original's file, from
// sent_attachments, as the prompt names it.
func TestNativeLateEditStagesLocalOriginalFile(t *testing.T) {
	tw := warmedTurnWorld(t, "dm")
	tw.asker = tw.host
	id, path := askWithFile(t, tw, "own local request", "local-original.md")
	pathAt(t, "locally authored request on the host", tw.st.prompt(), path)
	var n int
	if err := tw.host.store.db.QueryRow(`SELECT count(*) FROM sent_attachments WHERE message_id=?`, id).Scan(&n); err != nil || n != 1 {
		t.Fatalf("local request's sent file rows = %d: %v", n, err)
	}
	editAnswered(t, tw, id, "late local edit")
	prompt := tw.st.prompt()
	if !strings.Contains(prompt, "late local edit") || !strings.Contains(prompt, "Original request's retained files") {
		t.Fatalf("no original file in the late local edit's prompt:\n%s", prompt)
	}
	pathAt(t, "the late local edit's original file", prompt, path)
}
