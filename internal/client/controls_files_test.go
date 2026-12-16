package client

import (
	"bytes"
	"encoding/json"
	"io"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/misunders2d/agentnet/internal/envelope"
	"github.com/misunders2d/agentnet/internal/protocol"
)

func intPtr(v int) *int       { return &v }
func int64Ptr(v int64) *int64 { return &v }

func openAllBytes(t *testing.T, a *Agent, dir, msgID string, idx int) ([]byte, FileInfo) {
	t.Helper()
	r, info, err := a.OpenFileFrom(tctx(t), dir, msgID, idx)
	if err != nil {
		t.Fatalf("OpenFileFrom(%s, %s, %d): %v", dir, msgID, idx, err)
	}
	defer r.Close()
	data, err := io.ReadAll(r)
	if err != nil {
		t.Fatal(err)
	}
	return data, info
}

func TestReviseFilesLifecycleDMAndLinkedDevice(t *testing.T) {
	w, conv, _ := dmFiles(t)
	alice2 := linked(t, w.alice)
	defer runAgent(t, alice2)()

	// Seed conversation with a root message so all devices know it and topic/reply targets exist.
	parent, err := w.alice.SendConv(tctx(t), conv, ConvOutgoing{Body: "topic anchor"})
	if err != nil {
		t.Fatal(err)
	}
	eventually(t, "bob and alice2 see anchor", func() bool {
		return len(convBodies(t, w.bob, conv)) == 1 && len(convBodies(t, alice2, conv)) == 1
	})

	dir := t.TempDir()
	p1, d1 := writeFile(t, dir, "first.png", 1200)
	p2, d2 := writeFile(t, dir, "second.pdf", 1800)
	p3, d3 := writeFile(t, dir, "third.txt", 700)
	p4, d4 := writeFile(t, dir, "fourth.txt", 900)
	pRep, dRep := writeFile(t, dir, "replaced.png", 1500)

	orig, err := w.alice.SendConv(tctx(t), conv, ConvOutgoing{
		Body:    "original caption",
		ReplyTo: parent.LID,
		Quote:   parent.LID,
		Files:   []OutgoingFile{{Path: p1}, {Path: p2}},
	})
	if err != nil {
		t.Fatal(err)
	}
	var bobOrig, a2Orig ConvMessage
	eventually(t, "bob and alice2 hold original with 2 files", func() bool {
		bMsgs, _ := w.bob.ConversationMessages(conv)
		aMsgs, _ := alice2.ConversationMessages(conv)
		var bf, af bool
		for _, m := range bMsgs {
			if m.LID == orig.LID && len(m.Attachments) == 2 {
				bobOrig, bf = m, true
			}
		}
		for _, m := range aMsgs {
			if m.LID == orig.LID && len(m.Attachments) == 2 {
				a2Orig, af = m, true
			}
		}
		return bf && af
	})

	ref, err := w.alice.RefOf(conv, orig.ID, "out")
	if err != nil {
		t.Fatal(err)
	}

	// Non-author (Bob) cannot edit Alice's message with files.
	bobRef, err := w.bob.RefOf(conv, bobOrig.ID, "in")
	if err != nil {
		t.Fatal(err)
	}
	hijack := []ReviseFileSpec{{New: &OutgoingFile{Path: p3}}}
	if _, err := w.bob.ReviseWithFiles(tctx(t), bobRef, "hijack", &hijack, int64Ptr(0)); err == nil {
		t.Fatal("bob must not be allowed to edit alice's message files")
	}

	// 1. File-only edit (text unchanged): remove first.png (idx 0), keep second.pdf (idx 1), add third.txt + fourth.txt.
	specs1 := []ReviseFileSpec{
		{Keep: intPtr(1)},
		{New: &OutgoingFile{Path: p3}},
		{New: &OutgoingFile{Path: p4}},
	}
	if _, err := w.alice.ReviseWithFiles(tctx(t), ref, "original caption", &specs1, int64Ptr(0)); err != nil {
		t.Fatalf("file-only edit: %v", err)
	}
	eventually(t, "bob and alice2 converge on rev 1 file-only edit", func() bool {
		bm := convMsgByID(t, w.bob, conv, bobOrig.ID)
		am := convMsgByID(t, alice2, conv, a2Orig.ID)
		ok := func(m ConvMessage) bool {
			return m.Edited && m.Revision == 1 && m.Text == "original caption" &&
				m.ReplyTo == parent.LID && m.Quote == parent.LID &&
				len(m.Attachments) == 3 &&
				m.Attachments[0].Name == "second.pdf" &&
				m.Attachments[1].Name == "third.txt" &&
				m.Attachments[2].Name == "fourth.txt"
		}
		return ok(bm) && ok(am)
	})

	// Bob opens kept file (idx 0) and newly added files (idx 1, 2) cleanly.
	if got, _ := openAllBytes(t, w.bob, "in", bobOrig.ID, 0); !bytes.Equal(got, d2) {
		t.Fatal("bob kept file bytes mismatch")
	}
	if got, _ := openAllBytes(t, w.bob, "in", bobOrig.ID, 1); !bytes.Equal(got, d3) {
		t.Fatal("bob added file 1 bytes mismatch")
	}
	if got, _ := openAllBytes(t, w.bob, "in", bobOrig.ID, 2); !bytes.Equal(got, d4) {
		t.Fatal("bob added file 2 bytes mismatch")
	}
	// Out-of-range index refused.
	if _, _, err := w.bob.OpenFileFrom(tctx(t), "in", bobOrig.ID, 3); err == nil {
		t.Fatal("out-of-range file index must fail")
	}

	// Stale base_rev (0 instead of 1) must be refused.
	if _, err := w.alice.ReviseWithFiles(tctx(t), ref, "stale", &specs1, int64Ptr(0)); err == nil || !strings.Contains(err.Error(), "edited elsewhere") {
		t.Fatalf("stale base_rev expected refusal, got: %v", err)
	}

	// 2. Replace idx 0 (second.pdf -> replaced.png) + remove idx 2 (fourth.txt) + change text (combined edit).
	specs2 := []ReviseFileSpec{
		{New: &OutgoingFile{Path: pRep}},
		{Keep: intPtr(1)},
	}
	if _, err := w.alice.ReviseWithFiles(tctx(t), ref, "combined caption", &specs2, int64Ptr(1)); err != nil {
		t.Fatalf("combined replace+remove edit: %v", err)
	}
	eventually(t, "bob and alice2 converge on rev 2", func() bool {
		bm := convMsgByID(t, w.bob, conv, bobOrig.ID)
		am := convMsgByID(t, alice2, conv, a2Orig.ID)
		ok := func(m ConvMessage) bool {
			return m.Revision == 2 && m.Text == "combined caption" &&
				len(m.Attachments) == 2 &&
				m.Attachments[0].Name == "replaced.png" &&
				m.Attachments[1].Name == "third.txt"
		}
		return ok(bm) && ok(am)
	})
	if got, _ := openAllBytes(t, w.bob, "in", bobOrig.ID, 0); !bytes.Equal(got, dRep) {
		t.Fatal("bob replaced file bytes mismatch")
	}
	if got, _ := openAllBytes(t, alice2, "out", a2Orig.ID, 0); !bytes.Equal(got, dRep) {
		t.Fatal("alice2 replaced file bytes mismatch")
	}
	// Removed slot 2 is no longer openable.
	if _, _, err := w.bob.OpenFileFrom(tctx(t), "in", bobOrig.ID, 2); err == nil {
		t.Fatal("removed attachment slot must not be openable")
	}
	// Download downloads only the 2 current files, never removed first.png/second.pdf/fourth.txt.
	dlDir := t.TempDir()
	saved, err := w.bob.Download(tctx(t), bobOrig.ID, dlDir, false)
	if err != nil {
		t.Fatalf("bob Download edited message: %v", err)
	}
	if len(saved) != 2 || filepath.Base(saved[0]) != "replaced.png" || filepath.Base(saved[1]) != "third.txt" {
		t.Fatalf("bob downloaded unexpected files: %v", saved)
	}

	// 3. Subsequent plain text-only Revise preserves prior file edits (never resurrects original first.png/second.pdf).
	if _, err := w.alice.Revise(tctx(t), ref, "caption after file edit"); err != nil {
		t.Fatalf("follow-up text-only Revise: %v", err)
	}
	eventually(t, "bob keeps edited files after text-only Revise", func() bool {
		bm := convMsgByID(t, w.bob, conv, bobOrig.ID)
		return bm.Revision == 3 && bm.Text == "caption after file edit" &&
			len(bm.Attachments) == 2 && bm.Attachments[0].Name == "replaced.png" && bm.Attachments[1].Name == "third.txt"
	})

	// 4. SearchCandidates scans revision attachments (finds replaced.png).
	if hits, err := w.bob.SearchCandidates([]string{"replaced"}, SearchFiles); err != nil || len(hits) == 0 {
		t.Fatalf("search candidates for added filename: hits=%+v err=%v", hits, err)
	}

	// 5. Original textless message: edit keeping text empty, refuse empty text + 0 files, then add caption.
	textless, err := w.alice.SendConv(tctx(t), conv, ConvOutgoing{Body: "", Files: []OutgoingFile{{Path: p1}}})
	if err != nil {
		t.Fatal(err)
	}
	var bobTextless ConvMessage
	eventually(t, "bob sees textless message", func() bool {
		for _, m := range mustConvMsgs(t, w.bob, conv) {
			if m.LID == textless.LID && len(m.Attachments) == 1 {
				bobTextless = m
				return true
			}
		}
		return false
	})
	tlRef, err := w.alice.RefOf(conv, textless.ID, "out")
	if err != nil {
		t.Fatal(err)
	}
	emptySpecs := []ReviseFileSpec{}
	if _, err := w.alice.ReviseWithFiles(tctx(t), tlRef, "   ", &emptySpecs, int64Ptr(0)); err == nil {
		t.Fatal("empty text + 0 files must be refused")
	}
	repTextless := []ReviseFileSpec{{New: &OutgoingFile{Path: pRep}}}
	if _, err := w.alice.ReviseWithFiles(tctx(t), tlRef, "", &repTextless, int64Ptr(0)); err != nil {
		t.Fatalf("textless file replace keeping empty text: %v", err)
	}
	eventually(t, "bob sees textless replaced file", func() bool {
		bm := convMsgByID(t, w.bob, conv, bobTextless.ID)
		return bm.Edited && bm.Revision == 1 && bm.Text == "" && len(bm.Attachments) == 1 && bm.Attachments[0].Name == "replaced.png"
	})
	if _, err := w.alice.Revise(tctx(t), tlRef, "now has caption"); err != nil {
		t.Fatalf("adding caption to textless edited message: %v", err)
	}
	eventually(t, "bob sees caption on textless edited message", func() bool {
		bm := convMsgByID(t, w.bob, conv, bobTextless.ID)
		return bm.Revision == 2 && bm.Text == "now has caption" && len(bm.Attachments) == 1 && bm.Attachments[0].Name == "replaced.png"
	})

	// 6. Retraction hides files and drops cached revision ciphertext on Bob and kept copy on Alice.
	bobRevBlob := convMsgByID(t, w.bob, conv, bobOrig.ID).Attachments[0].BlobID
	if bobRevBlob == "" {
		t.Fatal("expected blob id for bob's revision attachment")
	}
	if _, err := os.Stat(w.bob.downloadPath(bobRevBlob)); err != nil {
		t.Fatalf("expected bob's revision blob cached before retraction: %v", err)
	}
	if _, err := w.alice.Retract(tctx(t), ref, ""); err != nil {
		t.Fatalf("retract edited message: %v", err)
	}
	eventually(t, "bob retracts and drops revision cache", func() bool {
		bm := convMsgByID(t, w.bob, conv, bobOrig.ID)
		_, statErr := os.Stat(w.bob.downloadPath(bobRevBlob))
		return bm.Deleted && os.IsNotExist(statErr)
	})
	if _, _, err := w.bob.OpenFileFrom(tctx(t), "in", bobOrig.ID, 0); err == nil {
		t.Fatal("retracted edited message file must not open")
	}
	_ = d1
}

func TestReviseFilesAgentSafeguards(t *testing.T) {
	st := installStub(t, "answer")
	w := newWorld(t, "")
	setResponder(t, w.bob, "stub", st.dir, time.Minute)
	if err := w.bob.Approve(w.alice.Address); err != nil {
		t.Fatal(err)
	}
	runAgent(t, w.alice)
	runAgent(t, w.bob)

	dir := t.TempDir()
	origPath, origData := writeFile(t, dir, "spec.txt", 500)
	editedPath, _ := writeFile(t, dir, "edited.txt", 600)

	q, err := w.alice.SendMessage(tctx(t), Outgoing{
		To: w.bob.Address, Body: "inspect attached spec", Kind: envelope.KindQuestion,
		Files: []string{origPath},
	})
	if err != nil {
		t.Fatal(err)
	}
	waitState(t, w.bob, q.ID, stateAnswered)
	if st.count() != 1 {
		t.Fatalf("expected 1 run, got %d", st.count())
	}

	ref, err := w.alice.RefOf("", q.ID, "out")
	if err != nil {
		t.Fatal(err)
	}
	// File-only edit (same text, replaced file): must NOT trigger a rerun or steering job,
	// and bob's admitted request file must remain the exact original bytes.
	specs := []ReviseFileSpec{{New: &OutgoingFile{Path: editedPath}}}
	if _, err := w.alice.ReviseWithFiles(tctx(t), ref, "inspect attached spec", &specs, int64Ptr(0)); err != nil {
		t.Fatalf("file-only edit on question: %v", err)
	}
	eventually(t, "bob sees edited file in display view", func() bool {
		m := legacyView(t, w.bob, q.ID)
		return m.Edited && m.Revision == 1 && len(m.Attachments) == 1 && m.Attachments[0].Name == "edited.txt"
	})
	// Wait briefly to confirm no second agent execution or requestEditJob is created.
	time.Sleep(250 * time.Millisecond)
	if st.count() != 1 {
		t.Fatalf("file-only edit must not rerun agent, got %d runs", st.count())
	}
	var editJobs int
	if err := w.bob.store.db.QueryRow(`SELECT count(*) FROM inbox WHERE sub=? AND reply_to=?`, requestEditJob, q.ID).Scan(&editJobs); err != nil || editJobs != 0 {
		t.Fatalf("file-only edit must not queue steering job: count=%d err=%v", editJobs, err)
	}
	// Admitted requestFiles still stages exact original spec.txt bytes (never edited.txt)!
	rd := &runDir{path: filepath.Join(t.TempDir(), q.ID)}
	prompt := w.bob.requestFiles(tctx(t), job{ID: q.ID, run: rd})
	if !strings.Contains(prompt, `"spec.txt"`) || strings.Contains(prompt, "edited.txt") || strings.Contains(prompt, "bytes unavailable") {
		t.Fatalf("admitted requestFiles prompt unexpected: %s", prompt)
	}
	entries, err := os.ReadDir(filepath.Join(rd.path, "in"))
	if err != nil || len(entries) != 1 {
		t.Fatalf("staged run files: entries=%v err=%v", entries, err)
	}
	admittedBytes, err := os.ReadFile(filepath.Join(rd.path, "in", entries[0].Name()))
	if err != nil {
		t.Fatalf("read staged file: %v", err)
	}
	if !bytes.Equal(admittedBytes, origData) {
		t.Fatal("admitted request file bytes were silently altered by later edit")
	}
}

func TestReviseFilesMixedVersionCtl3WaitsThenDelivers(t *testing.T) {
	w, conv, _ := dmFiles(t)
	if _, err := w.alice.SendConv(tctx(t), conv, ConvOutgoing{Body: "hello"}); err != nil {
		t.Fatal(err)
	}
	eventually(t, "bob holds chat", func() bool { return len(convBodies(t, w.bob, conv)) == 1 })

	dir := t.TempDir()
	p1, _ := writeFile(t, dir, "old.txt", 300)
	p2, d2 := writeFile(t, dir, "new.txt", 400)
	orig, err := w.alice.SendConv(tctx(t), conv, ConvOutgoing{Body: "with file", Files: []OutgoingFile{{Path: p1}}})
	if err != nil {
		t.Fatal(err)
	}
	var bobOrig ConvMessage
	eventually(t, "bob receives original", func() bool {
		for _, m := range mustConvMsgs(t, w.bob, conv) {
			if m.LID == orig.LID {
				bobOrig = m
				return true
			}
		}
		return false
	})

	// Downgrade bob's published capabilities to ctl3 only (no ctl4).
	oldCaps := without(ownCaps, protocol.CapControl)
	oldCaps = append(oldCaps, protocol.CapControl)
	signCapsNow(t, w.bob, oldCaps)

	ref, err := w.alice.RefOf(conv, orig.ID, "out")
	if err != nil {
		t.Fatal(err)
	}
	// Plain text-only edit STILL delivers to ctl3-only bob!
	if _, err := w.alice.Revise(tctx(t), ref, "plain text edit"); err != nil {
		t.Fatalf("text-only edit to ctl3 peer: %v", err)
	}
	eventually(t, "ctl3 bob receives plain text edit", func() bool {
		bm := convMsgByID(t, w.bob, conv, bobOrig.ID)
		return bm.Edited && bm.Revision == 1 && bm.Text == "plain text edit"
	})

	// File-editing revision waits in waiting (NOT quarantined, NOT delivered to ctl3 bob).
	specs := []ReviseFileSpec{{New: &OutgoingFile{Path: p2}}}
	sent, err := w.alice.ReviseWithFiles(tctx(t), ref, "file edit", &specs, int64Ptr(1))
	if err != nil {
		t.Fatalf("file edit queued/waiting: %v", err)
	}
	eventually(t, "alice's file revision copy enters waiting for ctl4", func() bool {
		var st string
		_ = w.alice.store.db.QueryRow(`SELECT state FROM outbox WHERE id=?`, sent.ID).Scan(&st)
		return st == "waiting"
	})
	var qCount int
	_ = w.bob.store.db.QueryRow(`SELECT count(*) FROM quarantine`).Scan(&qCount)
	if qCount != 0 {
		t.Fatalf("ctl3 peer must not quarantine waiting file edit, got %d", qCount)
	}

	// Bob upgrades to current capabilities (includes ctl4) -> waiting copy delivers automatically.
	signCapsNow(t, w.bob, ownCaps)
	w.alice.releaseConv(tctx(t), []string{w.bob.Address})
	eventually(t, "upgraded ctl4 bob receives file edit", func() bool {
		bm := convMsgByID(t, w.bob, conv, bobOrig.ID)
		return bm.Revision == 2 && bm.Text == "file edit" && len(bm.Attachments) == 1 && bm.Attachments[0].Name == "new.txt"
	})
	if got, _ := openAllBytes(t, w.bob, "in", bobOrig.ID, 0); !bytes.Equal(got, d2) {
		t.Fatal("upgraded bob received wrong file bytes")
	}
}

func TestReviseFilesQueuedSendAndGroup(t *testing.T) {
	dir := t.TempDir()
	p1, _ := writeFile(t, dir, "draft1.txt", 200)
	p2, d2 := writeFile(t, dir, "draft2.txt", 300)

	// 1. Group chat file edit converges across members.
	gw, carol, packet, stops := groupTurnsFixture(t)
	gConv := packet.State.Conv
	gMsg, err := gw.alice.SendConv(tctx(t), gConv, ConvOutgoing{Body: "group pic", Files: []OutgoingFile{{Path: p1}}})
	if err != nil {
		t.Fatalf("send group msg: %v", err)
	}
	var bobGMsg, carolGMsg ConvMessage
	eventually(t, "bob and carol receive group msg", func() bool {
		var bf, cf bool
		for _, m := range mustConvMsgs(t, gw.bob, gConv) {
			if m.LID == gMsg.LID && len(m.Attachments) == 1 {
				bobGMsg, bf = m, true
			}
		}
		for _, m := range mustConvMsgs(t, carol, gConv) {
			if m.LID == gMsg.LID && len(m.Attachments) == 1 {
				carolGMsg, cf = m, true
			}
		}
		return bf && cf
	})
	gRef, err := gw.alice.RefOf(gConv, gMsg.ID, "out")
	if err != nil {
		t.Fatal(err)
	}
	gSpecs := []ReviseFileSpec{{Keep: intPtr(0)}, {New: &OutgoingFile{Path: p2}}}
	if _, err := gw.alice.ReviseWithFiles(tctx(t), gRef, "group pic", &gSpecs, int64Ptr(0)); err != nil {
		t.Fatalf("group file-only edit: %v", err)
	}
	eventually(t, "bob and carol converge on group file edit", func() bool {
		bm := convMsgByID(t, gw.bob, gConv, bobGMsg.ID)
		cm := convMsgByID(t, carol, gConv, carolGMsg.ID)
		ok := func(m ConvMessage) bool {
			return m.Edited && m.Revision == 1 && len(m.Attachments) == 2 && m.Attachments[0].Name == "draft1.txt" && m.Attachments[1].Name == "draft2.txt"
		}
		return ok(bm) && ok(cm)
	})
	if got, _ := openAllBytes(t, gw.bob, "in", bobGMsg.ID, 1); !bytes.Equal(got, d2) {
		t.Fatal("bob group edited file bytes mismatch")
	}
	if got, _ := openAllBytes(t, carol, "in", carolGMsg.ID, 1); !bytes.Equal(got, d2) {
		t.Fatal("carol group edited file bytes mismatch")
	}

	// 2. Offline/pending queued send edit with files (MEL-913).
	stops[gw.alice]()
	gw.alice.queued.budget = 20 * time.Second
	free := stallPersonChains(t, gw, gw.alice)
	defer free()
	firstID := protocol.NewID()
	if _, err := gw.alice.QueueSend(ScheduledSendInput{
		ID:    firstID,
		Conv:  gConv,
		Body:  "queued first",
		Files: []OutgoingFile{{Path: p1}},
	}, "", 0); err != nil {
		t.Fatalf("QueueSend first: %v", err)
	}
	eventually(t, "first queued send dispatching", func() bool {
		return queuedRow(t, gw.alice, firstID).State == ScheduledDispatching
	})
	queuedID := protocol.NewID()
	if _, err := gw.alice.QueueSend(ScheduledSendInput{
		ID:    queuedID,
		Conv:  gConv,
		Body:  "queued body",
		Files: []OutgoingFile{{Path: p1}},
	}, "", 0); err != nil {
		t.Fatalf("QueueSend second: %v", err)
	}
	specs := []ReviseFileSpec{{New: &OutgoingFile{Path: p2}}}
	if _, ok, err := gw.alice.EditQueuedSendFiles(gConv, queuedID, "", &specs); err != nil || !ok {
		t.Fatalf("EditQueuedSendFiles: ok=%v err=%v", ok, err)
	}
	empty := []ReviseFileSpec{}
	if _, _, err := gw.alice.EditQueuedSendFiles(gConv, queuedID, "   ", &empty); err == nil {
		t.Fatal("EditQueuedSendFiles must reject empty text + 0 files")
	}
	if row := queuedRow(t, gw.alice, queuedID); row.Body != "" || len(row.Files) != 1 || row.Files[0].Name != "draft2.txt" {
		t.Fatalf("queued send after file edit: row=%+v", row)
	}
	free()
	eventually(t, "alice queued send dispatches with draft2.txt", func() bool {
		return queuedLIDCopies(t, gw.alice, queuedID) > 0
	})
	var dispatched ConvMessage
	for _, m := range mustConvMsgs(t, gw.alice, gConv) {
		if m.LID == queuedID {
			dispatched = m
			break
		}
	}
	if dispatched.ID == "" || dispatched.Body != "" || len(dispatched.Attachments) != 1 || dispatched.Attachments[0].Name != "draft2.txt" {
		t.Fatalf("alice dispatched queued message: %+v", dispatched)
	}
}

func mustConvMsgs(t *testing.T, a *Agent, conv string) []ConvMessage {
	t.Helper()
	msgs, err := a.ConversationMessages(conv)
	if err != nil {
		t.Fatal(err)
	}
	return msgs
}

// Verify concurrent offline file revisions converge deterministically by (rev, id).
func TestReviseFilesConcurrentOfflineConvergence(t *testing.T) {
	w, conv, _ := dmFiles(t)
	if _, err := w.alice.SendConv(tctx(t), conv, ConvOutgoing{Body: "start"}); err != nil {
		t.Fatal(err)
	}
	eventually(t, "bob has chat", func() bool { return len(convBodies(t, w.bob, conv)) == 1 })
	dir := t.TempDir()
	p1, _ := writeFile(t, dir, "base.txt", 100)
	orig, err := w.alice.SendConv(tctx(t), conv, ConvOutgoing{Body: "base", Files: []OutgoingFile{{Path: p1}}})
	if err != nil {
		t.Fatal(err)
	}
	var bobOrig ConvMessage
	eventually(t, "bob has base", func() bool {
		for _, m := range mustConvMsgs(t, w.bob, conv) {
			if m.LID == orig.LID {
				bobOrig = m
				return true
			}
		}
		return false
	})

	aliceFP := w.alice.Self().Fingerprint()
	fA := []envelope.RevisionFile{{Name: "a.txt", Size: 10, SHA256: strings.Repeat("1", 64)}}
	fB := []envelope.RevisionFile{{Name: "b.txt", Size: 20, SHA256: strings.Repeat("2", 64)}}
	bA, _ := json.Marshal(envelope.Revision{Rev: 1, Text: "from A", Files: &fA})
	bB, _ := json.Marshal(envelope.Revision{Rev: 1, Text: "from B", Files: &fB})
	lidLow := "00000000000000000000000000000001"
	lidHigh := "ffffffffffffffffffffffffffffffff"
	// Insert high first, then low (crossed/reordered arrival) on Bob: highest LID must win deterministically.
	for _, pair := range []struct {
		lid  string
		body string
	}{{lidHigh, string(bB)}, {lidLow, string(bA)}} {
		in := envelope.Inner{
			V: envelope.Version3, ID: protocol.NewID(), From: w.alice.Address, To: w.bob.Address, TS: time.Now().Unix(),
			Kind: envelope.KindMessage, Sub: envelope.SubRevision, Body: pair.body, Conv: conv, LID: pair.lid,
			Ref: &envelope.Ref{ID: orig.LID, Fingerprint: aliceFP},
		}
		if _, err := w.bob.store.addConvInbox(in, aliceFP, "", false, nil); err != nil {
			t.Fatal(err)
		}
	}
	bm := convMsgByID(t, w.bob, conv, bobOrig.ID)
	if bm.Text != "from B" || len(bm.Attachments) != 1 || bm.Attachments[0].Name != "b.txt" {
		t.Fatalf("deterministic tie-break failed: text=%q atts=%+v", bm.Text, bm.Attachments)
	}
}
