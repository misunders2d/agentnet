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

// MEL-901: the request's own files and a queued follow-up's original
// files, on a warm turn: given (by path) in the incremental prompt.
func TestWarmTurnGivesOwnAndFollowupFiles(t *testing.T) {
	tw := warmedTurnWorld(t, "dm")
	pool := warmPoolOf(t, tw.host)
	spawns := pool.spawns.Load()
	path := filepath.Join(t.TempDir(), "own-request.md")
	if err := os.WriteFile(path, []byte("OWN_REQUEST_FILE bytes"), 0o600); err != nil {
		t.Fatal(err)
	}
	q, err := tw.asker.AskAgent(tctx(t), tw.pid, envelope.KindQuestion, "SECOND_TURN with a file", OutgoingFile{Path: path})
	if err != nil {
		t.Fatal(err)
	}
	replyAt(t, tw.asker, tw.conv, q.ID)
	second := tw.st.prompt()
	if pool.spawns.Load() != spawns || !strings.Contains(second, "## New in the conversation since your last turn") {
		t.Fatalf("the second turn was not warm:\n%s", second)
	}
	pathAt(t, "own file on a warm turn", second, path)

	// An edit after the answer runs as the request's queued follow-up:
	// its prompt gives the original's retained file.
	var id string
	if err := tw.host.store.db.QueryRow(`SELECT id FROM inbox WHERE conv=? AND lid=?`, tw.conv, q.LID).Scan(&id); err != nil {
		t.Fatal(err)
	}
	requestEdit(t, tw.host, tw.asker, job{ID: id, Conv: tw.conv}, "SECOND_TURN_EDITED")
	eventually(t, "the edit answered", func() bool {
		jobs := editJobs(t, tw.host, id)
		return len(jobs) == 1 && strings.HasPrefix(jobs[0], stateAnswered+" ")
	})
	third := tw.st.prompt()
	if !strings.Contains(third, "SECOND_TURN_EDITED") || !strings.Contains(third, "Original request's retained files") {
		t.Fatalf("the edit's follow-up prompt:\n%s", third)
	}
	pathAt(t, "original's file on the edit's turn", third, path)
}

// MEL-901: the request's own file, then a queued follow-up's original
// file, removed after the selection staged it and before the input is
// handed over: the boundary prepares the turn again, without the file.
func TestInputBoundaryOwnAndFollowupFilesChanged(t *testing.T) {
	tw := warmedTurnWorld(t, "dm")
	log := watchLog(tw.host)
	path := filepath.Join(t.TempDir(), "own-request.md")
	if err := os.WriteFile(path, []byte("OWN_REQUEST_FILE bytes"), 0o600); err != nil {
		t.Fatal(err)
	}
	drop := func(id string) {
		if _, err := tw.host.store.db.Exec(`DELETE FROM attachments WHERE message_id=?`, id); err != nil {
			t.Error(err)
		}
	}
	var asked string
	staged := atBoundary(tw.host, "check", "SECOND_TURN_FILE", func(j job) { asked = j.ID; drop(j.ID) })
	q, err := tw.asker.AskAgent(tctx(t), tw.pid, envelope.KindQuestion, "SECOND_TURN_FILE", OutgoingFile{Path: path})
	if err != nil {
		t.Fatal(err)
	}
	replyAt(t, tw.asker, tw.conv, q.ID)
	if !log.has(rebuilt + ": the request's files or its original's changed") {
		t.Fatalf("no rebuild logged:\n%s", strings.Join(log.lines, "\n"))
	}
	if first, last := staged.at(t, 0), staged.at(t, -1); !hasFile(first, "own-request.md") || hasFile(last, "own-request.md") {
		t.Fatalf("staged files: first preparation %q, handed over %q", first, last)
	}
	if p := tw.st.prompt(); strings.Contains(p, "own-request.md") {
		t.Fatalf("native input after the file was removed at the boundary:\n%s", p)
	}

	// Its edit runs as a queued follow-up that gives the original's files;
	// they are put back, then removed again at the follow-up's boundary.
	if _, err := tw.host.store.db.Exec(`INSERT INTO attachments(message_id,blob_id,name,size,sha256,ct_size,ct_sha256) VALUES(?,'b1','original-file.md',3,?,3,?)`, asked, chatSHA("abc"), chatSHA("abc")); err != nil {
		t.Fatal(err)
	}
	log2 := watchLog(tw.host)
	atBoundary(tw.host, "check", "SECOND_TURN_EDITED", func(job) { drop(asked) })
	requestEdit(t, tw.host, tw.asker, job{ID: asked, Conv: tw.conv}, "SECOND_TURN_EDITED")
	eventually(t, "the edit answered", func() bool {
		jobs := editJobs(t, tw.host, asked)
		return len(jobs) == 1 && strings.HasPrefix(jobs[0], stateAnswered+" ")
	})
	if !log2.has(rebuilt + ": the request's files or its original's changed") {
		t.Fatalf("no rebuild logged for the follow-up:\n%s", strings.Join(log2.lines, "\n"))
	}
	if p := tw.st.prompt(); !strings.Contains(p, "SECOND_TURN_EDITED") || strings.Contains(p, "original-file.md") {
		t.Fatalf("the follow-up's native input after the original's file was removed:\n%s", p)
	}
}

// MEL-901: a line of a device request's reply chain edited after the
// prompt gave it (here on the person's laptop): the boundary sees it. A
// line's delivery state moving on alone does not.
func TestInputBoundaryDeviceChainEdited(t *testing.T) {
	w, phone, _, _ := historyCatchupFixture(t, 0)
	a := w.bob
	store := func(env envelope.Envelope) {
		t.Helper()
		if err := a.verifyAndStore(tctx(t), env); err != nil {
			t.Fatal(err)
		}
	}
	note := sealTo(t, w.alice, a, envelope.Inner{Kind: envelope.KindMessage, Body: "LAPTOP_NOTE"})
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
	if err != nil || !strings.Contains(prompt, "LAPTOP_NOTE") {
		t.Fatalf("the prompt's chain (%v):\n%s", err, prompt)
	}
	if g, err := a.checkPromptInput(j, j.run.check); err != nil || g.why != "" || g.gone {
		t.Fatalf("check before the edit: %+v, %v", g, err)
	}
	// The answer's delivery state moving on changes no line: not stale.
	if _, err := a.store.db.Exec(`UPDATE outbox SET state='delivered' WHERE id=?`, answer.ID); err != nil {
		t.Fatal(err)
	}
	if g, err := a.checkPromptInput(j, j.run.check); err != nil || g.why != "" || g.gone {
		t.Fatalf("check after a delivery state change: %+v, %v", g, err)
	}
	rev, _ := json.Marshal(envelope.Revision{Rev: 1, Text: "LAPTOP_NOTE_EDITED"})
	store(sealTo(t, w.alice, a, envelope.Inner{V: envelope.Version3, Kind: envelope.KindMessage, Sub: envelope.SubRevision, Body: string(rev),
		Ref: &envelope.Ref{ID: note.ID, Fingerprint: w.alice.Self().Fingerprint()}}))
	if g, err := a.checkPromptInput(j, j.run.check); err != nil || g.why != "a message of the reply chain changed" {
		t.Fatalf("check after the edit: %+v, %v", g, err)
	}
}
