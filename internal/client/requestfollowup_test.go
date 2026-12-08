package client

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/misunders2d/agentnet/internal/envelope"
	"github.com/misunders2d/agentnet/internal/protocol"
)

func TestRequestFollowupGuard(t *testing.T) {
	w := newWorld(t, "")
	store := func(in envelope.Inner) string {
		t.Helper()
		if in.ID == "" {
			in.ID = protocol.NewID()
		}
		in.V, in.From, in.To, in.TS = envelope.Version, w.alice.Address, w.bob.Address, time.Now().Unix()
		r, _ := w.bob.Self().Recipient()
		e, err := envelope.Seal(in, w.alice.id.Sign, r)
		if err != nil {
			t.Fatal(err)
		}
		if err = w.bob.verifyAndStore(tctx(t), e); err != nil {
			t.Fatal(err)
		}
		return in.ID
	}
	original := store(envelope.Inner{Kind: envelope.KindQuestion, Body: "Create contribution-margin.md in Russian"})
	ref := &envelope.FollowupRef{Ref: envelope.Ref{ID: original, Fingerprint: w.alice.Self().Fingerprint()}}
	id := store(envelope.Inner{Kind: envelope.KindQuestion, Body: "Use English instead", ReplyTo: original, Followup: ref})
	j := job{ID: id, From: w.alice.Address, Key: ref.Fingerprint, Kind: envelope.KindQuestion, Body: "Use English instead", ReplyTo: original}
	if _, err := w.bob.store.db.Exec(`UPDATE inbox SET state=? WHERE id=?`, stateAnswered, original); err != nil {
		t.Fatal(err)
	}
	prompt, err := w.bob.requestFollowupPrompt(j)
	if err != nil || !strings.Contains(prompt, "Russian") || !strings.Contains(prompt, "queued, not accepted as live steering") || !strings.Contains(prompt, "Do not rerun completed effects") {
		t.Fatal(prompt, err)
	}
	for _, state := range []string{stateCancelled, "interrupted", stateJobFailed, statePending} {
		if _, err = w.bob.store.db.Exec(`UPDATE inbox SET state=? WHERE id=?`, state, original); err != nil {
			t.Fatal(err)
		}
		if _, err = w.bob.requestFollowupPrompt(j); err == nil {
			t.Fatalf("%s original silently launched its correction", state)
		}
	}
	if _, err = w.bob.store.db.Exec(`UPDATE inbox SET state=? WHERE id=?`, stateAnswered, original); err != nil {
		t.Fatal(err)
	}
	wrongKind := j
	wrongKind.Kind = envelope.KindTask
	if _, err = w.bob.requestFollowupPrompt(wrongKind); err == nil {
		t.Fatal("question became a task")
	}
	wrongKey := j
	wrongKey.Key = w.bob.Self().Fingerprint()
	if _, err = w.bob.requestFollowupPrompt(wrongKey); err == nil {
		t.Fatal("different author gained correction authority")
	}
	if _, err = w.bob.store.db.Exec(`UPDATE inbox SET replica=1 WHERE id=?`, original); err != nil {
		t.Fatal(err)
	}
	if _, err = w.bob.requestFollowupPrompt(j); err == nil {
		t.Fatal("inert history became an original execution claim")
	}
	plain := store(envelope.Inner{Kind: envelope.KindQuestion, Body: "Ordinary quotation", ReplyTo: original, Quote: original})
	j.ID = plain
	if got, err := w.bob.requestFollowupPrompt(j); err != nil || got != "" {
		t.Fatal("ordinary quote acquired correction semantics", got, err)
	}
}

// oldFollowup sends x as an older device sends a follow-up on its device
// request root, of kind: nothing here starts one any more (MEL-713 step 1),
// but such follow-ups are still taken in.
func oldFollowup(t *testing.T, from *Agent, to, kind string, root envelope.Ref, x RequestFollowup, files ...string) {
	t.Helper()
	if _, err := from.QueueRequestFollowup(tctx(t), x); err == nil || !strings.Contains(err.Error(), "read only") {
		t.Fatal("a device follow-up started a version 1 turn", err)
	}
	ctx := WithQueuedSend(tctx(t), x.ID)
	if _, err := from.SendMessage(ctx, Outgoing{To: to, Kind: kind, Body: x.Body, ReplyTo: x.Ref.ID, RequestFollowup: &envelope.FollowupRef{Ref: root, Attempt: x.Attempt}, Files: files}); err != nil {
		t.Fatal(err)
	}
}

func TestRequestFollowupWorkerQueue(t *testing.T) {
	st := installStub(t, "slow")
	w := newWorld(t, "")
	setResponder(t, w.bob, "stub", st.dir, time.Minute)
	if err := w.bob.Approve(w.alice.Address); err != nil {
		t.Fatal(err)
	}
	runAgent(t, w.bob)
	runAgent(t, w.alice)
	original, err := w.alice.SendMessage(tctx(t), Outgoing{To: w.bob.Address, Kind: envelope.KindQuestion, Body: "Write contribution-margin.md in Russian"})
	if err != nil {
		t.Fatal(err)
	}
	waitState(t, w.bob, original.ID, stateRunning)
	file := filepath.Join(t.TempDir(), "terms.md")
	if err = os.WriteFile(file, []byte("English terminology"), 0600); err != nil {
		t.Fatal(err)
	}
	x := RequestFollowup{Ref: envelope.Ref{ID: original.ID, Fingerprint: w.alice.Self().Fingerprint()}, ID: protocol.NewID(), Body: "Use English instead"}
	oldFollowup(t, w.alice, w.bob.Address, envelope.KindQuestion, x.Ref, x, file)
	waitState(t, w.bob, x.ID, stateAnswered)
	if st.count() != 2 {
		t.Fatalf("original and one correction should run once each, got %d", st.count())
	}
	prompt, err := os.ReadFile(st.log + ".stdin")
	if err != nil {
		t.Fatal(err)
	}
	for _, want := range []string{"Russian", "Use English instead", "Explicit queued follow-up", "terms.md", "Do not rerun completed effects"} {
		if !strings.Contains(string(prompt), want) {
			t.Fatalf("missing %q in follow-up prompt", want)
		}
	}
	// MEL-894: the correction comes first, its queued follow-up framing
	// right after it, both before the agent's own instructions and history.
	requestFirst(t, "queued follow-up", string(prompt), "## Question from ", "Use English instead", nil)
	if framing, intro := strings.Index(string(prompt), "## Explicit queued follow-up"), strings.Index(string(prompt), "You are the agent"); framing < 0 || framing > intro {
		t.Fatalf("queued follow-up framing must precede the agent's instructions:\n%s", prompt)
	}
	// The quoted original and any history come after the file's usable path.
	path, quoted, history := pathAt(t, "queued follow-up", string(prompt), file), strings.Index(string(prompt), "Original request (local state:"), strings.Index(string(prompt), "## Earlier messages")
	if quoted < path || history >= 0 && history < path {
		t.Fatalf("quoted original must follow the file paths:\n%s", prompt)
	}
}

func TestRequestFollowupArrivalOrder(t *testing.T) {
	w := newWorld(t, "")
	if err := w.bob.Approve(w.alice.Address); err != nil {
		t.Fatal(err)
	}
	original := protocol.NewID()
	ref := &envelope.FollowupRef{Ref: envelope.Ref{ID: original, Fingerprint: w.alice.Self().Fingerprint()}}
	first, last := strings.Repeat("f", 32), strings.Repeat("a", 32)
	for _, id := range []string{original, first, last} {
		in := envelope.Inner{V: 1, ID: id, From: w.alice.Address, To: w.bob.Address, TS: 1, Kind: envelope.KindQuestion, Body: id}
		if id != original {
			in.ReplyTo = original
			in.Followup = ref
		}
		r, _ := w.bob.Self().Recipient()
		e, err := envelope.Seal(in, w.alice.id.Sign, r)
		if err != nil {
			t.Fatal(err)
		}
		if err = w.bob.verifyAndStore(tctx(t), e); err != nil {
			t.Fatal(err)
		}
	}
	if _, err := w.bob.store.db.Exec(`UPDATE inbox SET received_at=1,state=CASE WHEN id=? THEN ? ELSE ? END`, original, stateAnswered, stateAccepted); err != nil {
		t.Fatal(err)
	}
	j, ok, err := w.bob.store.claimJob("stub")
	if err != nil || !ok || j.ID != first {
		t.Fatalf("same-second corrections reversed durable arrival order: got %s, want %s, ok=%t err=%v", j.ID, first, ok, err)
	}
	if _, ok, err = w.bob.store.claimJob("stub"); err != nil || ok {
		t.Fatal("later correction passed its still-running predecessor", ok, err)
	}
	if _, err = w.bob.store.db.Exec(`UPDATE inbox SET state=? WHERE id=?`, stateAnswered, first); err != nil {
		t.Fatal(err)
	}
	j, ok, err = w.bob.store.claimJob("stub")
	if err != nil || !ok || j.ID != last {
		t.Fatal("completion failed to unblock the next correction", j.ID, ok, err)
	}
}

func TestRequestFollowupParticipation(t *testing.T) {
	st := installAgentStub(t)
	w, conv, _, _ := agentWorld(t)
	setResponder(t, w.bob, "agentstub", st.dir, time.Minute)
	if err := w.bob.Approve(w.alice.Address); err != nil {
		t.Fatal(err)
	}
	pid := participate(t, w, conv, nil, nil)
	q, err := w.alice.AskAgent(tctx(t), pid, envelope.KindQuestion, "Write the contribution margin document")
	if err != nil {
		t.Fatal(err)
	}
	waitState(t, w.bob, q.ID, stateAnswered)
	x := RequestFollowup{Conv: conv, Ref: envelope.Ref{ID: q.LID, Fingerprint: w.alice.Self().Fingerprint()}, ID: protocol.NewID(), Body: "Use English in the same document"}
	if _, err = w.alice.QueueRequestFollowup(tctx(t), x); err != nil {
		t.Fatal(err)
	}
	var jobID string
	eventually(t, "follow-up stays in exact participation", func() bool {
		return w.bob.store.db.QueryRow(`SELECT id FROM inbox WHERE conv=? AND lid=? AND pid=? AND replica=0`, conv, x.ID, pid).Scan(&jobID) == nil
	})
	waitState(t, w.bob, jobID, stateAnswered)
	if st.runs() != 2 || !strings.Contains(st.last(), "Write the contribution margin document") || !strings.Contains(st.last(), "Explicit queued follow-up") {
		t.Fatal("participation lost exact original context", st.runs(), st.last())
	}
	if _, err = w.alice.DismissParticipation(tctx(t), pid); err != nil {
		t.Fatal(err)
	}
	x.ID = protocol.NewID()
	if _, err = w.alice.QueueRequestFollowup(tctx(t), x); err == nil {
		t.Fatal("dismissed original participation was silently reinvited")
	}
}

// MEL-906: a reply to an agent's answer with only a picture is a whole
// follow-up, as any other send to an agent; only no text and no files is
// refused. The run gets the picture's own bytes at the path its prompt names,
// a retry under the same send ID stays one job, and a reply to the answer of
// that picture-only follow-up follows the chain to the original request.
func TestRequestFollowupFilesOnly(t *testing.T) {
	st := installAgentStub(t)
	w, conv, _, _ := agentWorld(t)
	setResponder(t, w.bob, "agentstub", st.dir, time.Minute)
	if err := w.bob.Approve(w.alice.Address); err != nil {
		t.Fatal(err)
	}
	pid := participate(t, w, conv, nil, nil)
	q, err := w.alice.AskAgent(tctx(t), pid, envelope.KindQuestion, "Write the contribution margin document")
	if err != nil {
		t.Fatal(err)
	}
	waitState(t, w.bob, q.ID, stateAnswered)
	ref := envelope.Ref{ID: q.LID, Fingerprint: w.alice.Self().Fingerprint()}
	empty := RequestFollowup{Conv: conv, Ref: ref, ID: protocol.NewID(), Body: " \n"}
	if _, err = w.alice.QueueRequestFollowup(tctx(t), empty); err == nil || !strings.Contains(err.Error(), "add a file") {
		t.Fatal("no text and no files must be refused in plain words", err)
	}
	picture := []byte("\x89PNG\r\n\x1a\nscreenshot bytes")
	path := filepath.Join(t.TempDir(), "pasted-picture.png")
	if err = os.WriteFile(path, picture, 0o600); err != nil {
		t.Fatal(err)
	}
	// The run waits at its start, so its staged copy can be read.
	st.mode("gate")
	x := RequestFollowup{Conv: conv, Ref: ref, ID: protocol.NewID(), Body: " \n", Files: []OutgoingFile{{Path: path}}}
	if _, err = w.alice.QueueRequestFollowup(tctx(t), x); err != nil {
		t.Fatal("a picture without text was refused:", err)
	}
	if note, err := w.alice.QueueRequestFollowup(tctx(t), x); err != nil || !strings.Contains(note, "already queued") {
		t.Fatal("retry under the same send ID must not create a second follow-up", note, err)
	}
	eventually(t, "the follow-up run to start", func() bool { _, err := os.Stat(st.log + ".started"); return err == nil })
	prompt := st.last()
	_, staged := stagedPath(t, "picture-only follow-up", prompt, path)
	if got, err := os.ReadFile(staged); err != nil || string(got) != string(picture) {
		t.Fatalf("the run's file is not the picture: %q %v", got, err)
	}
	if !strings.Contains(prompt, "Explicit queued follow-up") || !strings.Contains(prompt, "Write the contribution margin document") {
		t.Fatal("picture-only follow-up lost its original context", prompt)
	}
	os.Remove(st.log + ".started")
	st.mode("emotion")
	os.WriteFile(st.log+".go", nil, 0o600)
	var jobID string
	eventually(t, "files-only follow-up reaches the same participation", func() bool {
		return w.bob.store.db.QueryRow(`SELECT id FROM inbox WHERE conv=? AND lid=? AND pid=? AND replica=0`, conv, x.ID, pid).Scan(&jobID) == nil
	})
	waitState(t, w.bob, jobID, stateAnswered)
	var copies int
	if err = w.bob.store.db.QueryRow(`SELECT count(*) FROM inbox WHERE conv=? AND lid=? AND replica=0`, conv, x.ID).Scan(&copies); err != nil || copies != 1 {
		t.Fatal("retry duplicated the follow-up", copies, err)
	}
	// A reply to the agent's answer to the picture names that follow-up; it
	// continues the original request, quoting the picture-only turn as such.
	y := RequestFollowup{Conv: conv, Ref: envelope.Ref{ID: x.ID, Fingerprint: ref.Fingerprint}, ID: protocol.NewID(), Body: "Crop it tighter"}
	if _, err = w.alice.QueueRequestFollowup(tctx(t), y); err != nil {
		t.Fatal("a reply to the answer of a picture-only follow-up was refused:", err)
	}
	if note, err := w.alice.QueueRequestFollowup(tctx(t), y); err != nil || !strings.Contains(note, "already queued") {
		t.Fatal("chained retry must stay one follow-up", note, err)
	}
	var chained string
	eventually(t, "the chained follow-up at the host", func() bool {
		return w.bob.store.db.QueryRow(`SELECT id FROM inbox WHERE conv=? AND lid=? AND pid=? AND replica=0`, conv, y.ID, pid).Scan(&chained) == nil
	})
	waitState(t, w.bob, chained, stateAnswered)
	if marker, err := storedRequestFollowup(w.bob.store.db, "in", chained); err != nil || marker == nil || marker.Ref != ref {
		t.Fatal("the chained follow-up is not bound to the original request", marker, err)
	}
	if st.runs() != 3 || !strings.Contains(st.last(), "Crop it tighter") || !strings.Contains(st.last(), "Write the contribution margin document") || !strings.Contains(st.last(), "(no text: files only)") {
		t.Fatal("chained follow-up lost its context", st.runs(), st.last())
	}
}

// MEL-906, live path: a picture-only correction to the running request goes
// into the native run with a usable path to the picture's own bytes.
func TestNativeRequestFollowupFilesOnly(t *testing.T) {
	a, parent, ref := nativeFollowupFixture(t)
	picture := []byte("\x89PNG\r\n\x1a\nlive screenshot")
	path := filepath.Join(t.TempDir(), "pasted-picture.png")
	if err := os.WriteFile(path, picture, 0o600); err != nil {
		t.Fatal(err)
	}
	id := protocol.NewID()
	if _, err := a.QueueRequestFollowup(tctx(t), RequestFollowup{Conv: parent.Conv, Ref: ref, ID: id, Files: []OutgoingFile{{Path: path}}}); err != nil {
		t.Fatal("a picture-only correction was refused:", err)
	}
	ctx, cancel := context.WithCancel(tctx(t))
	defer cancel()
	in, out := io.Pipe()
	defer in.Close()
	var output bytes.Buffer
	ready := make(chan struct{})
	close(ready)
	bridge := &codexRoomBridge{ctx: ctx, input: out, output: &output, thread: "owned", turn: "active", calls: map[string]bool{}, ready: ready}
	defer bridge.close()
	messages := make(chan map[string]any, 4)
	go func() {
		dec := json.NewDecoder(in)
		for {
			var m map[string]any
			if dec.Decode(&m) != nil {
				return
			}
			messages <- m
		}
	}()
	done := make(chan struct{})
	go func() { defer close(done); a.watchNativeFollowups(ctx, parent, bridge, nil) }()
	m := <-messages
	params := m["params"].(map[string]any)
	text := params["input"].([]any)[0].(map[string]any)["text"].(string)
	if params["clientUserMessageId"] != id {
		t.Fatalf("correction: %v", params)
	}
	_, staged := stagedPath(t, "live picture-only correction", text, path)
	if got, err := os.ReadFile(staged); err != nil || !bytes.Equal(got, picture) {
		t.Fatalf("the native run's file is not the picture: %q %v", got, err)
	}
	raw, _ := json.Marshal(map[string]any{"id": m["id"], "result": map[string]string{"turnId": "active"}})
	bridge.event(raw)
	waitState(t, a, id, stateSteered)
	cancel()
	<-done
	if _, found, err := a.claimNativeFollowup(parent); err != nil || found {
		t.Fatalf("accepted picture-only correction repeated: %v %v", found, err)
	}
}

// MEL-906, self-hosted (the reported case: the owner replying to the agent
// on his own computer): a picture-only follow-up's retry under the same
// send ID is the same one, a reply to its answer follows the chain, and a
// blank request with no stored files is still not a request.
func TestRequestFollowupFilesOnlySelfHosted(t *testing.T) {
	a, parent, ref := nativeFollowupFixture(t)
	path := filepath.Join(t.TempDir(), "pasted-picture.png")
	if err := os.WriteFile(path, []byte("\x89PNG\r\n\x1a\nown screenshot"), 0o600); err != nil {
		t.Fatal(err)
	}
	x := RequestFollowup{Conv: parent.Conv, Ref: ref, ID: protocol.NewID(), Files: []OutgoingFile{{Path: path}}, Stages: []string{protocol.NewID()}}
	if _, err := a.QueueRequestFollowup(tctx(t), x); err != nil {
		t.Fatal("a self-hosted picture-only follow-up was refused:", err)
	}
	if note, err := a.QueueRequestFollowup(tctx(t), x); err != nil || !strings.Contains(note, "already queued") {
		t.Fatal("self-hosted retry must be the same follow-up", note, err)
	}
	if note, err := a.QueueRequestFollowup(tctx(t), RequestFollowup{Conv: x.Conv, Ref: x.Ref, ID: x.ID, Stages: x.Stages, Replay: true}); err != nil || !strings.Contains(note, "already queued") {
		t.Fatal("self-hosted lost-response retry must be the same follow-up", note, err)
	}
	if _, err := a.QueueRequestFollowup(tctx(t), RequestFollowup{Conv: x.Conv, Ref: x.Ref, ID: x.ID, Stages: []string{protocol.NewID()}, Replay: true}); !errors.Is(err, ErrFollowupNotAdmitted) {
		t.Fatal("another stage handle is not this follow-up's", err)
	}
	chained := RequestFollowup{Conv: parent.Conv, Ref: envelope.Ref{ID: x.ID, Fingerprint: ref.Fingerprint}, ID: protocol.NewID(), Body: "Crop it tighter"}
	if _, err := a.QueueRequestFollowup(tctx(t), chained); err != nil {
		t.Fatal("a reply to the answer of a self-hosted picture-only follow-up was refused:", err)
	}
	if marker, err := storedRequestFollowup(a.store.db, "in", chained.ID); err != nil || marker == nil || marker.Ref != ref {
		t.Fatal("the chained follow-up is not bound to the original request", marker, err)
	}
	// Without its stored files, the same blank follow-up is no request.
	if _, err := a.store.db.Exec(`DELETE FROM sent_attachments WHERE message_id IN (SELECT id FROM outbox WHERE lid=? UNION SELECT id FROM inbox WHERE lid=?)`, x.ID, x.ID); err != nil {
		t.Fatal(err)
	}
	if _, err := a.store.db.Exec(`DELETE FROM attachments WHERE message_id IN (SELECT id FROM inbox WHERE lid=?)`, x.ID); err != nil {
		t.Fatal(err)
	}
	if _, err := a.QueueRequestFollowup(tctx(t), RequestFollowup{Conv: parent.Conv, Ref: chained.Ref, ID: protocol.NewID(), Body: "Again"}); err == nil || !strings.Contains(err.Error(), "unavailable") {
		t.Fatal("a blank request without stored files must stay refused", err)
	}
}

// MEL-906 review: a lost answer's replay names stage handles the send took.
// Only the exact admitted request answers it: the same ordered handles, the
// same preview handle and the same submitted request and attempt, even when a
// late steer was stored as attempt 0. A required file whose name looks like a
// preview is never dropped, and a row admitted before the binding existed
// keeps only the released byte-for-byte retry.
func TestRequestFollowupReplayExact(t *testing.T) {
	a, parent, ref := nativeFollowupFixture(t)
	dir := t.TempDir()
	write := func(name, body string) string {
		p := filepath.Join(dir, name)
		if err := os.WriteFile(p, []byte(body), 0o600); err != nil {
			t.Fatal(err)
		}
		return p
	}
	picture := write("picture.png", "\x89PNG\r\n\x1a\nexact bytes")
	lookalike := write("AgentNet YouTube preview AAAAAAAAAAA.jpg", "a required file, not a preview")
	stages := []string{protocol.NewID(), protocol.NewID()}
	// A steer for an attempt that is not running goes as the next turn
	// (attempt 0), but the binding keeps the attempt the page submitted.
	x := RequestFollowup{Conv: parent.Conv, Ref: ref, Attempt: 3, ID: protocol.NewID(), Body: "See both",
		Files: []OutgoingFile{{Path: picture}, {Path: lookalike}}, Stages: stages, Preview: protocol.NewID()}
	if note, err := a.QueueRequestFollowup(tctx(t), x); err != nil || !strings.Contains(note, "already finished") {
		t.Fatal("late steer:", note, err)
	}
	replay := RequestFollowup{Conv: x.Conv, Ref: x.Ref, Attempt: x.Attempt, ID: x.ID, Body: x.Body, Stages: stages, Preview: x.Preview, Replay: true}
	if note, err := a.QueueRequestFollowup(tctx(t), replay); err != nil || !strings.Contains(note, "already queued") {
		t.Fatal("the exact replay is the admitted follow-up:", note, err)
	}
	for name, bad := range map[string]func(*RequestFollowup){
		"unknown same-count stages": func(r *RequestFollowup) { r.Stages = []string{protocol.NewID(), protocol.NewID()} },
		"reordered stages":          func(r *RequestFollowup) { r.Stages = []string{stages[1], stages[0]} },
		"one stage fewer":           func(r *RequestFollowup) { r.Stages = stages[:1] },
		"replacement preview":       func(r *RequestFollowup) { r.Preview = protocol.NewID() },
		"no preview":                func(r *RequestFollowup) { r.Preview = "" },
		"altered late attempt":      func(r *RequestFollowup) { r.Attempt = 5 },
		"attempt zero":              func(r *RequestFollowup) { r.Attempt = 0 },
	} {
		r := replay
		r.Stages = append([]string{}, stages...)
		bad(&r)
		if note, err := a.QueueRequestFollowup(tctx(t), r); !errors.Is(err, ErrFollowupNotAdmitted) {
			t.Fatalf("%s acknowledged: %q %v", name, note, err)
		}
	}
	// Re-handed bytes (new handles) are checked file by file, and the
	// submitted attempt still has to be the admitted one.
	retry := x
	retry.Stages = []string{protocol.NewID(), protocol.NewID()}
	if note, err := a.QueueRequestFollowup(tctx(t), retry); err != nil || !strings.Contains(note, "already queued") {
		t.Fatal("same bytes re-handed:", note, err)
	}
	// The re-handed handles are recorded: the lost answer to that retry is
	// replayed exactly, never with a mix of the two handle sets.
	restaged := replay
	restaged.Stages = retry.Stages
	if note, err := a.QueueRequestFollowup(tctx(t), restaged); err != nil || !strings.Contains(note, "already queued") {
		t.Fatal("replay of a byte-verified retry:", note, err)
	}
	restaged.Stages = []string{retry.Stages[0], stages[1]}
	if _, err := a.QueueRequestFollowup(tctx(t), restaged); !errors.Is(err, ErrFollowupNotAdmitted) {
		t.Fatal("a mix of two handle sets was acknowledged:", err)
	}
	retry.Attempt = 5
	if _, err := a.QueueRequestFollowup(tctx(t), retry); err == nil || !strings.Contains(err.Error(), "different") {
		t.Fatal("a late steer retried for another attempt was acknowledged:", err)
	}
	// Dropping the required look-alike file (as if it were a preview) is a
	// different follow-up.
	short := x
	short.Files, short.Stages = x.Files[:1], x.Stages[:1]
	if _, err := a.QueueRequestFollowup(tctx(t), short); err == nil || !strings.Contains(err.Error(), "different saved attachments") {
		t.Fatal("a required file named like a preview was treated as optional:", err)
	}
	optional := x
	optional.Stages = []string{protocol.NewID()}
	optional.Preview, optional.Previewed = protocol.NewID(), true
	if note, err := a.QueueRequestFollowup(tctx(t), optional); err != nil || !strings.Contains(note, "already queued") {
		t.Fatal("same bytes restaged with a preview handle:", note, err)
	}
	optional.Files, optional.Previewed = optional.Files[:1], false
	if _, err := a.QueueRequestFollowup(tctx(t), optional); err == nil || !strings.Contains(err.Error(), "different saved attachments") {
		t.Fatal("restaging made a required attachment optional:", err)
	}
	// A follow-up that carried its preview as last file: a retry whose
	// preview is gone matches it; one with a changed required file does not.
	preview := write("AgentNet YouTube preview BBBBBBBBBBB.jpg", "\xff\xd8 thumbnail")
	y := RequestFollowup{Conv: parent.Conv, Ref: ref, ID: protocol.NewID(), Body: "https://youtu.be/BBBBBBBBBBB",
		Files: []OutgoingFile{{Path: picture}, {Path: preview}}, Stages: []string{protocol.NewID()}, Preview: protocol.NewID(), Previewed: true}
	if _, err := a.QueueRequestFollowup(tctx(t), y); err != nil {
		t.Fatal(err)
	}
	gone := y
	gone.Files, gone.Previewed, gone.Stages = y.Files[:1], false, []string{protocol.NewID()}
	if note, err := a.QueueRequestFollowup(tctx(t), gone); err != nil || !strings.Contains(note, "already queued") {
		t.Fatal("a retry whose preview expired:", note, err)
	}
	// Its lost answer replays with the retry's own handles.
	if note, err := a.QueueRequestFollowup(tctx(t), RequestFollowup{Conv: y.Conv, Ref: y.Ref, ID: y.ID, Body: y.Body, Stages: gone.Stages, Preview: y.Preview, Replay: true}); err != nil || !strings.Contains(note, "already queued") {
		t.Fatal("replay of a retry whose preview expired:", note, err)
	}
	// Required bytes handed over again with a preview handle the reply never
	// took: its preview is unidentified, so nothing is acknowledged.
	unknown := gone
	unknown.Stages, unknown.Preview = []string{protocol.NewID()}, protocol.NewID()
	if _, err := a.QueueRequestFollowup(tctx(t), unknown); err == nil || !strings.Contains(err.Error(), "different saved attachments") {
		t.Fatal("a restage with an unknown preview handle was acknowledged:", err)
	}
	gone.Files = []OutgoingFile{{Path: lookalike}}
	if _, err := a.QueueRequestFollowup(tctx(t), gone); err == nil {
		t.Fatal("a changed required file was acknowledged")
	}
	// Words and a preview only: a retry whose preview bytes are gone matches
	// only the preview handle admission took.
	z := RequestFollowup{Conv: parent.Conv, Ref: ref, ID: protocol.NewID(), Body: "https://youtu.be/BBBBBBBBBBB again",
		Files: []OutgoingFile{{Path: preview}}, Stages: []string{}, Preview: protocol.NewID(), Previewed: true}
	if _, err := a.QueueRequestFollowup(tctx(t), z); err != nil {
		t.Fatal(err)
	}
	zr := z
	zr.Files, zr.Previewed, zr.Preview = nil, false, protocol.NewID()
	if _, err := a.QueueRequestFollowup(tctx(t), zr); err == nil || !strings.Contains(err.Error(), "different saved attachments") {
		t.Fatal("a preview-only retry with an unknown preview handle was acknowledged:", err)
	}
	zr.Preview = z.Preview
	if note, err := a.QueueRequestFollowup(tctx(t), zr); err != nil || !strings.Contains(note, "already queued") {
		t.Fatal("a preview-only retry with the admitted handle:", note, err)
	}
	previewRestage := z
	previewRestage.Stages, previewRestage.Preview = nil, protocol.NewID()
	if note, err := a.QueueRequestFollowup(tctx(t), previewRestage); err != nil || !strings.Contains(note, "already queued") {
		t.Fatal("same preview bytes re-handed:", note, err)
	}
	previewRestage.Files, previewRestage.Previewed, previewRestage.Replay = nil, false, true
	if note, err := a.QueueRequestFollowup(tctx(t), previewRestage); err != nil || !strings.Contains(note, "already queued") {
		t.Fatal("replay of a preview-only restage:", note, err)
	}
	// Rows admitted before the binding existed: no replay is acknowledged; the
	// released retry with the same bytes still is, but a late steer's is not,
	// since the attempt it was sent for is unknown.
	for _, id := range []string{x.ID, y.ID} {
		if _, err := a.store.db.Exec(`DELETE FROM followup_admissions WHERE id=?`, id); err != nil {
			t.Fatal(err)
		}
	}
	if _, err := a.QueueRequestFollowup(tctx(t), replay); !errors.Is(err, ErrFollowupNotAdmitted) {
		t.Fatal("a legacy row acknowledged a replay:", err)
	}
	if note, err := a.QueueRequestFollowup(tctx(t), y); err != nil || !strings.Contains(note, "already queued") {
		t.Fatal("the released byte retry of a legacy row:", note, err)
	}
	if note, err := a.QueueRequestFollowup(tctx(t), x); err == nil || !strings.Contains(err.Error(), "not for a run this device can confirm") {
		t.Fatal("an ambiguous legacy late steer was acknowledged:", note, err)
	}
	// A replay never sends: none was admitted under a new send ID.
	if _, err := a.QueueRequestFollowup(tctx(t), RequestFollowup{Conv: x.Conv, Ref: x.Ref, ID: protocol.NewID(), Body: x.Body, Stages: stages, Replay: true}); !errors.Is(err, ErrFollowupNotAdmitted) {
		t.Fatal("a replay with nothing admitted:", err)
	}
	var n int
	if err := a.store.db.QueryRow(`SELECT count(*) FROM inbox WHERE lid IN (?,?,?) AND replica=0`, x.ID, y.ID, z.ID).Scan(&n); err != nil || n != 3 {
		t.Fatal("follow-ups stored", n, err)
	}
}

// A follow-up stages its original's files from where the original's own
// verified row keeps them (inbox.local), never from the correction's
// direction: a same-device original with a correction from another device,
// and a received original with a correction made on this device.
func TestRequestFollowupFilesOriginalDirection(t *testing.T) {
	stagedBytes := func(t *testing.T, a *Agent, j job, src string) {
		t.Helper()
		j.run = a.newRun(j, false)
		defer j.run.remove()
		out := a.requestFollowupFiles(tctx(t), j)
		_, path := stagedPath(t, "original's file", out, src)
		got, err := os.ReadFile(path)
		want, _ := os.ReadFile(src)
		if err != nil || string(got) != string(want) {
			t.Fatalf("staged %q, want the original's exact bytes: %v", got, err)
		}
	}
	t.Run("local original, received correction", func(t *testing.T) {
		src := filepath.Join(t.TempDir(), "own-sheet.csv")
		if err := os.WriteFile(src, []byte("sku,margin\nA,0.31\n"), 0o600); err != nil {
			t.Fatal(err)
		}
		a, parent, ref := nativeFollowupFixture(t, OutgoingFile{Path: src})
		x := RequestFollowup{Conv: parent.Conv, Ref: ref, ID: protocol.NewID(), Body: "Use the sheet"}
		if _, err := a.QueueRequestFollowup(tctx(t), x); err != nil {
			t.Fatal(err)
		}
		var id string
		if err := a.store.db.QueryRow(`SELECT id FROM inbox WHERE lid=? AND replica=0`, x.ID).Scan(&id); err != nil {
			t.Fatal(err)
		}
		stagedBytes(t, a, job{ID: id, Conv: parent.Conv, Kind: envelope.KindQuestion, Local: false}, src)
	})
	t.Run("received original, local correction", func(t *testing.T) {
		w, conv, _, _ := agentWorld(t)
		pid := participate(t, w, conv, nil, nil)
		src := filepath.Join(t.TempDir(), "phone-sheet.csv")
		if err := os.WriteFile(src, []byte("sku,margin\nB,0.27\n"), 0o600); err != nil {
			t.Fatal(err)
		}
		q, err := w.alice.AskAgent(tctx(t), pid, envelope.KindQuestion, "Check the sheet", OutgoingFile{Path: src})
		if err != nil {
			t.Fatal(err)
		}
		ref := envelope.Ref{ID: q.LID, Fingerprint: w.alice.Self().Fingerprint()}
		x := RequestFollowup{Conv: conv, Ref: ref, ID: protocol.NewID(), Body: "Only column B"}
		if _, err = w.alice.QueueRequestFollowup(tctx(t), x); err != nil {
			t.Fatal(err)
		}
		var id string
		eventually(t, "the correction at the host", func() bool {
			return w.bob.store.db.QueryRow(`SELECT id FROM inbox WHERE conv=? AND lid=? AND replica=0`, conv, x.ID).Scan(&id) == nil
		})
		stagedBytes(t, w.bob, job{ID: id, Conv: conv, Kind: envelope.KindQuestion, Local: true}, src)
	})
}

// Two callers admit the same follow-up at once: whichever stores it first,
// the other is its retry (ErrSendAlreadyKept re-checks the stored row), and
// one follow-up is stored.
// The admission is written in the follow-up's own transaction: when it
// fails, nothing is kept under the send ID, and the same ID then sends once.
func TestRequestFollowupAdmissionRollback(t *testing.T) {
	a, parent, ref := nativeFollowupFixture(t)
	path := filepath.Join(t.TempDir(), "picture.png")
	if err := os.WriteFile(path, []byte("\x89PNG\r\n\x1a\nrollback"), 0o600); err != nil {
		t.Fatal(err)
	}
	x := RequestFollowup{Conv: parent.Conv, Ref: ref, ID: protocol.NewID(), Body: "Once", Files: []OutgoingFile{{Path: path}}, Stages: []string{protocol.NewID()}}
	if _, err := a.store.db.Exec(`CREATE TRIGGER fail_admission BEFORE INSERT ON followup_admissions BEGIN SELECT RAISE(ABORT,'admission refused'); END`); err != nil {
		t.Fatal(err)
	}
	if _, err := a.QueueRequestFollowup(tctx(t), x); err == nil || !strings.Contains(err.Error(), "admission refused") {
		t.Fatal("the failed admission was not reported:", err)
	}
	count := func() (n int) {
		t.Helper()
		if err := a.store.db.QueryRow(`SELECT (SELECT count(*) FROM outbox WHERE id=? OR lid=?)+(SELECT count(*) FROM inbox WHERE id=? OR lid=?)+(SELECT count(*) FROM sent_attachments WHERE message_id IN (SELECT id FROM inbox WHERE lid=? UNION SELECT id FROM outbox WHERE lid=?))+(SELECT count(*) FROM followup_admissions WHERE id=?)`, x.ID, x.ID, x.ID, x.ID, x.ID, x.ID, x.ID).Scan(&n); err != nil {
			t.Fatal(err)
		}
		return n
	}
	if n := count(); n != 0 {
		t.Fatalf("%d rows kept after the admission failed", n)
	}
	if _, err := a.store.db.Exec(`DROP TRIGGER fail_admission`); err != nil {
		t.Fatal(err)
	}
	if _, err := a.QueueRequestFollowup(tctx(t), x); err != nil {
		t.Fatal(err)
	}
	var n int
	if err := a.store.db.QueryRow(`SELECT count(*) FROM inbox WHERE lid=? AND replica=0`, x.ID).Scan(&n); err != nil || n != 1 {
		t.Fatalf("%d follow-ups stored: %v", n, err)
	}
}

func TestRequestFollowupConcurrentSameSend(t *testing.T) {
	a, parent, ref := nativeFollowupFixture(t)
	path := filepath.Join(t.TempDir(), "picture.png")
	if err := os.WriteFile(path, []byte("\x89PNG\r\n\x1a\nsame bytes"), 0o600); err != nil {
		t.Fatal(err)
	}
	for round := 0; round < 8; round++ {
		x := RequestFollowup{Conv: parent.Conv, Ref: ref, ID: protocol.NewID(), Body: "Once", Files: []OutgoingFile{{Path: path}}, Stages: []string{protocol.NewID()}}
		errs := make(chan error, 2)
		for i := 0; i < 2; i++ {
			go func() { _, err := a.QueueRequestFollowup(tctx(t), x); errs <- err }()
		}
		for i := 0; i < 2; i++ {
			if err := <-errs; err != nil {
				t.Fatalf("round %d: %v", round, err)
			}
		}
		var n int
		if err := a.store.db.QueryRow(`SELECT count(*) FROM inbox WHERE lid=? AND replica=0`, x.ID).Scan(&n); err != nil || n != 1 {
			t.Fatalf("round %d: %d follow-ups stored: %v", round, n, err)
		}
	}
}

// TestRequestFollowupQuoteDisplayParent (MEL-905): a follow-up may carry a
// display parent (Inner.Quote), normalized to a logical message of the same
// conversation, signed beside an unchanged ReplyTo/Followup binding; a
// same-ID retry naming another parent is a different follow-up; a parent
// outside the conversation is refused.
func TestRequestFollowupQuoteDisplayParent(t *testing.T) {
	st := installAgentStub(t)
	w, conv, _, _ := agentWorld(t)
	setResponder(t, w.bob, "agentstub", st.dir, time.Minute)
	if err := w.bob.Approve(w.alice.Address); err != nil {
		t.Fatal(err)
	}
	pid := participate(t, w, conv, nil, nil)
	q, err := w.alice.AskAgent(tctx(t), pid, envelope.KindQuestion, "Write the contribution margin document")
	if err != nil {
		t.Fatal(err)
	}
	waitState(t, w.bob, q.ID, stateAnswered)
	// The quoted message is the agent's answer (an agent-authored display
	// parent); the execution binding stays the person's request.
	var answer string
	eventually(t, "answer reaches the asker", func() bool {
		return w.alice.store.db.QueryRow(`SELECT id FROM inbox WHERE conv=? AND kind=? AND reply_to=? LIMIT 1`, conv, envelope.KindAnswer, q.LID).Scan(&answer) == nil
	})
	parent, known, err := humanReplyParent(w.alice.store.db, conv, answer)
	if err != nil || !known {
		t.Fatal(parent, known, err)
	}
	ref := envelope.Ref{ID: q.LID, Fingerprint: w.alice.Self().Fingerprint()}
	if _, err = w.alice.QueueRequestFollowup(tctx(t), RequestFollowup{Conv: conv, Ref: ref, ID: protocol.NewID(), Body: "Elsewhere", Quote: protocol.NewID()}); err == nil {
		t.Fatal("a quote outside the conversation was signed")
	}
	x := RequestFollowup{Conv: conv, Ref: ref, ID: protocol.NewID(), Body: "> words\n> [](agentnet:quote/v1/" + parent + "/0/5)\n\nUse English", Quote: answer}
	if _, err = w.alice.QueueRequestFollowup(tctx(t), x); err != nil {
		t.Fatal(err)
	}
	var jobID, gotQuote, gotReply, gotFollowup string
	eventually(t, "follow-up arrives with its display parent", func() bool {
		return w.bob.store.db.QueryRow(`SELECT id,coalesce(quote,''),coalesce(reply_to,''),coalesce(request_followup,'') FROM inbox WHERE conv=? AND lid=? AND pid=? AND replica=0`, conv, x.ID, pid).Scan(&jobID, &gotQuote, &gotReply, &gotFollowup) == nil
	})
	if gotQuote != parent || gotReply != q.LID || gotFollowup != requestFollowupJSON(&envelope.FollowupRef{Ref: ref}) {
		t.Fatalf("quote %q (want %q), reply_to %q (want %q), followup %q", gotQuote, parent, gotReply, q.LID, gotFollowup)
	}
	waitState(t, w.bob, jobID, stateAnswered)
	if !strings.Contains(st.last(), "Explicit queued follow-up") || !strings.Contains(st.last(), "Write the contribution margin document") {
		t.Fatal("a quote changed the follow-up's execution context", st.last())
	}
	retry := x
	retry.Quote = q.LID
	if _, err = w.alice.QueueRequestFollowup(tctx(t), retry); err == nil || !strings.Contains(err.Error(), "already sent") {
		t.Fatal("same send ID with another display parent was accepted", err)
	}
	if note, err := w.alice.QueueRequestFollowup(tctx(t), x); err != nil || !strings.Contains(note, "already queued") {
		t.Fatal("exact retry was not idempotent", note, err)
	}
}
