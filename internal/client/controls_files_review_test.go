package client

import (
	"bytes"
	"database/sql"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/misunders2d/agentnet/internal/envelope"
	"github.com/misunders2d/agentnet/internal/protocol"
)

type failingDBQ struct {
	err error
}

func (f failingDBQ) Query(string, ...any) (*sql.Rows, error) {
	return nil, f.err
}

func (f failingDBQ) QueryRow(string, ...any) *sql.Row {
	panic("unexpected QueryRow on failingDBQ")
}

func TestReviseFilesLegacyTextAfterReorderAndRemoval(t *testing.T) {
	t.Run("dm_reorder_and_removal_survive_legacy_text_revision", func(t *testing.T) {
		w, conv, _ := dmFiles(t)
		alice2 := linked(t, w.alice)
		defer runAgent(t, alice2)()

		dir := t.TempDir()
		pA, dA := writeFile(t, dir, "a.txt", 180)
		pB, dB := writeFile(t, dir, "b.txt", 240)
		orig, err := w.alice.SendConv(tctx(t), conv, ConvOutgoing{
			Body:  "orig text",
			Files: []OutgoingFile{{Path: pA}, {Path: pB}},
		})
		if err != nil {
			t.Fatal(err)
		}
		var bobOrig, a2Orig ConvMessage
		eventually(t, "bob and alice2 hold original with 2 files", func() bool {
			var bf, af bool
			for _, m := range mustConvMsgs(t, w.bob, conv) {
				if m.LID == orig.LID && len(m.Attachments) == 2 {
					bobOrig, bf = m, true
				}
			}
			for _, m := range mustConvMsgs(t, alice2, conv) {
				if m.LID == orig.LID && len(m.Attachments) == 2 {
					a2Orig, af = m, true
				}
			}
			return bf && af
		})
		_ = a2Orig

		ref, err := w.alice.RefOf(conv, orig.ID, "out")
		if err != nil {
			t.Fatal(err)
		}

		// Rev 1: reorder [b.txt, a.txt].
		reorder := []ReviseFileSpec{{Keep: intPtr(1)}, {Keep: intPtr(0)}}
		if _, err := w.alice.ReviseWithFiles(tctx(t), ref, "reordered", &reorder, int64Ptr(0)); err != nil {
			t.Fatalf("rev 1 reorder: %v", err)
		}
		eventually(t, "bob converges on rev 1 reorder", func() bool {
			bm := convMsgByID(t, w.bob, conv, bobOrig.ID)
			return bm.Revision == 1 && len(bm.Attachments) == 2 && bm.Attachments[0].Name == "b.txt" && bm.Attachments[1].Name == "a.txt"
		})

		// Rev 2: authorized legacy text-only revision (no "files" field) from linked device.
		alice2FP := alice2.Self().Fingerprint()
		rev2LID := protocol.NewID()
		rev2Body, _ := json.Marshal(envelope.Revision{Rev: 2, Text: "legacy text after reorder"})
		for _, pair := range []struct {
			dst     *Agent
			replica bool
		}{{w.alice, true}, {w.bob, false}} {
			in := envelope.Inner{
				V: envelope.Version3, ID: protocol.NewID(), From: alice2.Address, To: pair.dst.Address, TS: time.Now().Unix(),
				Kind: envelope.KindMessage, Sub: envelope.SubRevision, Body: string(rev2Body), Conv: conv, LID: rev2LID,
				Replica: pair.replica, Ref: &envelope.Ref{ID: orig.LID, Fingerprint: ref.Fingerprint},
			}
			if _, err := pair.dst.store.addConvInbox(in, alice2FP, "", false, nil); err != nil {
				t.Fatalf("admit legacy rev 2 on %s: %v", pair.dst.Address, err)
			}
		}

		for _, tc := range []struct {
			name string
			a    *Agent
			id   string
			dir  string
		}{{"alice", w.alice, orig.ID, "out"}, {"bob", w.bob, bobOrig.ID, "in"}} {
			m := convMsgByID(t, tc.a, conv, tc.id)
			if m.Revision != 2 || m.Text != "legacy text after reorder" {
				t.Fatalf("%s rev 2 text/rev mismatch: rev=%d text=%q", tc.name, m.Revision, m.Text)
			}
			if len(m.Attachments) != 2 || m.Attachments[0].Name != "b.txt" || m.Attachments[1].Name != "a.txt" {
				t.Fatalf("%s lost reordered files after legacy text edit: %+v", tc.name, m.Attachments)
			}
			if got, _ := openAllBytes(t, tc.a, tc.dir, tc.id, 0); !bytes.Equal(got, dB) {
				t.Fatalf("%s slot 0 bytes mismatch after legacy edit", tc.name)
			}
			if got, _ := openAllBytes(t, tc.a, tc.dir, tc.id, 1); !bytes.Equal(got, dA) {
				t.Fatalf("%s slot 1 bytes mismatch after legacy edit", tc.name)
			}
		}
		snap, err := w.alice.currentRevisionStateIn(w.alice.store.db, ref)
		if err != nil {
			t.Fatal(err)
		}
		if snap.rev != 2 || snap.winnerID != rev2LID || !snap.filesEdited || snap.fileRev != 1 || snap.fileWinnerID == "" {
			t.Fatalf("snapshot after legacy edit unexpected: %+v", snap)
		}

		// Rev 3: explicit empty files [] (remove all attachments).
		empty := []ReviseFileSpec{}
		if _, err := w.alice.ReviseWithFiles(tctx(t), ref, "all files removed", &empty, int64Ptr(2)); err != nil {
			t.Fatalf("rev 3 remove all files: %v", err)
		}
		eventually(t, "bob sees all files removed at rev 3", func() bool {
			bm := convMsgByID(t, w.bob, conv, bobOrig.ID)
			return bm.Revision == 3 && len(bm.Attachments) == 0
		})

		// Rev 4: authorized legacy text-only revision MUST NOT resurrect removed files.
		rev4LID := protocol.NewID()
		rev4Body, _ := json.Marshal(envelope.Revision{Rev: 4, Text: "legacy text after removal"})
		for _, pair := range []struct {
			dst     *Agent
			replica bool
		}{{w.alice, true}, {w.bob, false}} {
			in := envelope.Inner{
				V: envelope.Version3, ID: protocol.NewID(), From: alice2.Address, To: pair.dst.Address, TS: time.Now().Unix(),
				Kind: envelope.KindMessage, Sub: envelope.SubRevision, Body: string(rev4Body), Conv: conv, LID: rev4LID,
				Replica: pair.replica, Ref: &envelope.Ref{ID: orig.LID, Fingerprint: ref.Fingerprint},
			}
			if _, err := pair.dst.store.addConvInbox(in, alice2FP, "", false, nil); err != nil {
				t.Fatalf("admit legacy rev 4 on %s: %v", pair.dst.Address, err)
			}
		}

		for _, tc := range []struct {
			name string
			a    *Agent
			id   string
			dir  string
		}{{"alice", w.alice, orig.ID, "out"}, {"bob", w.bob, bobOrig.ID, "in"}} {
			m := convMsgByID(t, tc.a, conv, tc.id)
			if m.Revision != 4 || m.Text != "legacy text after removal" {
				t.Fatalf("%s rev 4 mismatch: rev=%d text=%q", tc.name, m.Revision, m.Text)
			}
			if len(m.Attachments) != 0 {
				t.Fatalf("%s resurrected removed files after legacy text edit: %+v", tc.name, m.Attachments)
			}
			if _, _, err := tc.a.OpenFileFrom(tctx(t), tc.dir, tc.id, 0); err == nil {
				t.Fatalf("%s opened removed file after legacy text edit", tc.name)
			}
		}
		if _, err := w.bob.Download(tctx(t), bobOrig.ID, t.TempDir(), false); err == nil {
			t.Fatal("bob Download succeeded on message whose files were removed before legacy edit")
		}

		// Rev 5: modern text-only Revise after legacy rev 4 must carry forward explicit files:[] (ctl4).
		if _, err := w.alice.Revise(tctx(t), ref, "modern text after legacy"); err != nil {
			t.Fatalf("rev 5 modern text-only: %v", err)
		}
		eventually(t, "bob sees rev 5 with zero files", func() bool {
			bm := convMsgByID(t, w.bob, conv, bobOrig.ID)
			return bm.Revision == 5 && bm.Text == "modern text after legacy" && len(bm.Attachments) == 0
		})
		var rev5Body string
		var rev5Cap int
		if err := w.alice.store.db.QueryRow(`SELECT body, revision_files_cap FROM outbox WHERE conv=? AND sub=? AND ref_id=? AND json_extract(body,'$.rev')=5 LIMIT 1`,
			conv, envelope.SubRevision, orig.LID).Scan(&rev5Body, &rev5Cap); err != nil {
			t.Fatalf("read rev 5 outbox row: %v", err)
		}
		if rev5Cap != 1 || !envelope.RevisionHasFiles(rev5Body) {
			t.Fatalf("rev 5 must carry explicit empty files with revision_files_cap=1: cap=%d body=%s", rev5Cap, rev5Body)
		}
	})

	t.Run("legacy_device_thread_reorder_and_removal_survive_legacy_text_revision", func(t *testing.T) {
		w := newWorld(t, "")
		runAgent(t, w.alice)
		runAgent(t, w.bob)

		dir := t.TempDir()
		pA, dA := writeFile(t, dir, "dev-a.txt", 150)
		pB, dB := writeFile(t, dir, "dev-b.txt", 210)
		sent, err := w.alice.SendMessage(tctx(t), Outgoing{To: w.bob.Address, Body: "dev orig", Files: []string{pA, pB}})
		if err != nil {
			t.Fatal(err)
		}
		eventually(t, "bob holds device msg", func() bool { return hasLegacyMsg(w.bob, w.alice.Address, sent.ID) })
		ref, err := w.alice.RefOf("", sent.ID, "out")
		if err != nil {
			t.Fatal(err)
		}

		// Rev 1: reorder [dev-b.txt, dev-a.txt].
		reorder := []ReviseFileSpec{{Keep: intPtr(1)}, {Keep: intPtr(0)}}
		if _, err := w.alice.ReviseWithFiles(tctx(t), ref, "dev reordered", &reorder, int64Ptr(0)); err != nil {
			t.Fatal(err)
		}
		eventually(t, "bob sees dev reorder", func() bool {
			m := legacyView(t, w.bob, sent.ID)
			return m.Revision == 1 && len(m.Attachments) == 2 && m.Attachments[0].Name == "dev-b.txt" && m.Attachments[1].Name == "dev-a.txt"
		})

		// Rev 2: legacy text-only revision (no files) on device thread.
		rev2Body, _ := json.Marshal(envelope.Revision{Rev: 2, Text: "dev legacy text"})
		rev2ID := protocol.NewID()
		rev2In := envelope.Inner{
			V: envelope.Version3, ID: rev2ID, From: w.alice.Address, To: w.bob.Address, TS: time.Now().Unix(),
			Kind: envelope.KindMessage, Sub: envelope.SubRevision, Body: string(rev2Body),
			Ref: &envelope.Ref{ID: sent.ID, Fingerprint: ref.Fingerprint},
		}
		if err := w.bob.store.addControlInbox(rev2In, ref.Fingerprint, false); err != nil {
			t.Fatal(err)
		}
		m := legacyView(t, w.bob, sent.ID)
		if m.Revision != 2 || m.Text != "dev legacy text" || len(m.Attachments) != 2 || m.Attachments[0].Name != "dev-b.txt" || m.Attachments[1].Name != "dev-a.txt" {
			t.Fatalf("bob device view lost reordered files: %+v", m)
		}
		if got, _ := openAllBytes(t, w.bob, "in", sent.ID, 0); !bytes.Equal(got, dB) {
			t.Fatal("bob device slot 0 mismatch")
		}
		if got, _ := openAllBytes(t, w.bob, "in", sent.ID, 1); !bytes.Equal(got, dA) {
			t.Fatal("bob device slot 1 mismatch")
		}

		// Rev 3: explicit empty files [], then Rev 4: legacy text-only.
		empty := []envelope.RevisionFile{}
		rev3Body, _ := json.Marshal(envelope.Revision{Rev: 3, Text: "dev removed", Files: &empty})
		if err := w.bob.store.addControlInbox(envelope.Inner{
			V: envelope.Version3, ID: protocol.NewID(), From: w.alice.Address, To: w.bob.Address, TS: time.Now().Unix(),
			Kind: envelope.KindMessage, Sub: envelope.SubRevision, Body: string(rev3Body),
			Ref: &envelope.Ref{ID: sent.ID, Fingerprint: ref.Fingerprint},
		}, ref.Fingerprint, false); err != nil {
			t.Fatal(err)
		}
		rev4Body, _ := json.Marshal(envelope.Revision{Rev: 4, Text: "dev legacy after removal"})
		if err := w.bob.store.addControlInbox(envelope.Inner{
			V: envelope.Version3, ID: protocol.NewID(), From: w.alice.Address, To: w.bob.Address, TS: time.Now().Unix(),
			Kind: envelope.KindMessage, Sub: envelope.SubRevision, Body: string(rev4Body),
			Ref: &envelope.Ref{ID: sent.ID, Fingerprint: ref.Fingerprint},
		}, ref.Fingerprint, false); err != nil {
			t.Fatal(err)
		}
		m = legacyView(t, w.bob, sent.ID)
		if m.Revision != 4 || m.Text != "dev legacy after removal" || len(m.Attachments) != 0 {
			t.Fatalf("bob device view resurrected removed files: %+v", m)
		}
		if _, _, err := w.bob.OpenFileFrom(tctx(t), "in", sent.ID, 0); err == nil {
			t.Fatal("bob device OpenFileFrom succeeded after removal + legacy text edit")
		}
	})
}

func TestReviseFilesTiesAndUnauthorizedControls(t *testing.T) {
	t.Run("same_rev_tie_legacy_text_and_explicit_files_independent", func(t *testing.T) {
		w, conv, _ := dmFiles(t)
		dir := t.TempDir()
		pA, dA := writeFile(t, dir, "a.txt", 140)
		pB, dB := writeFile(t, dir, "b.txt", 190)

		orig1, err := w.alice.SendConv(tctx(t), conv, ConvOutgoing{Body: "tie-empty", Files: []OutgoingFile{{Path: pA}, {Path: pB}}})
		if err != nil {
			t.Fatal(err)
		}
		orig2, err := w.alice.SendConv(tctx(t), conv, ConvOutgoing{Body: "tie-reorder", Files: []OutgoingFile{{Path: pA}, {Path: pB}}})
		if err != nil {
			t.Fatal(err)
		}
		var bob1, bob2 ConvMessage
		eventually(t, "bob sees both originals", func() bool {
			var f1, f2 bool
			for _, m := range mustConvMsgs(t, w.bob, conv) {
				if m.LID == orig1.LID && len(m.Attachments) == 2 {
					bob1, f1 = m, true
				}
				if m.LID == orig2.LID && len(m.Attachments) == 2 {
					bob2, f2 = m, true
				}
			}
			return f1 && f2
		})

		aliceFP := w.alice.Self().Fingerprint()
		lowLID := "00000000000000000000000000000001"
		highLID := "ffffffffffffffffffffffffffffffff"

		// Message 1: rev=1 low LID has explicit files:[], rev=1 high LID is legacy text-only.
		empty := []envelope.RevisionFile{}
		bDel, _ := json.Marshal(envelope.Revision{Rev: 1, Text: "deleted files", Files: &empty})
		bLeg, _ := json.Marshal(envelope.Revision{Rev: 1, Text: "legacy tie text"})
		for _, pair := range []struct {
			lid  string
			body string
		}{{highLID, string(bLeg)}, {lowLID, string(bDel)}} {
			if _, err := w.bob.store.addConvInbox(envelope.Inner{
				V: envelope.Version3, ID: protocol.NewID(), From: w.alice.Address, To: w.bob.Address, TS: time.Now().Unix(),
				Kind: envelope.KindMessage, Sub: envelope.SubRevision, Body: pair.body, Conv: conv, LID: pair.lid,
				Ref: &envelope.Ref{ID: orig1.LID, Fingerprint: aliceFP},
			}, aliceFP, "", false, nil); err != nil {
				t.Fatal(err)
			}
		}
		m1 := convMsgByID(t, w.bob, conv, bob1.ID)
		if m1.Revision != 1 || m1.Text != "legacy tie text" || len(m1.Attachments) != 0 {
			t.Fatalf("same-rev tie resurrected files: rev=%d text=%q atts=%+v", m1.Revision, m1.Text, m1.Attachments)
		}
		if _, _, err := w.bob.OpenFileFrom(tctx(t), "in", bob1.ID, 0); err == nil {
			t.Fatal("same-rev tie opened removed file")
		}
		snap1, err := w.bob.currentRevisionStateIn(w.bob.store.db, ControlRef{Conv: conv, ID: orig1.LID, Fingerprint: aliceFP})
		if err != nil {
			t.Fatal(err)
		}
		if snap1.rev != 1 || snap1.winnerID != highLID || !snap1.filesEdited || snap1.fileRev != 1 || snap1.fileWinnerID != lowLID || len(snap1.files) != 0 {
			t.Fatalf("same-rev tie snapshot mismatch: %+v", snap1)
		}

		// Message 2: rev=1 low LID reorders [b.txt, a.txt], rev=1 high LID is legacy text-only.
		lowLID2 := "00000000000000000000000000000002"
		highLID2 := "fffffffffffffffffffffffffffffffe"
		reord := []envelope.RevisionFile{
			{Name: bob2.Attachments[1].Name, Size: bob2.Attachments[1].Size, SHA256: bob2.Attachments[1].SHA256},
			{Name: bob2.Attachments[0].Name, Size: bob2.Attachments[0].Size, SHA256: bob2.Attachments[0].SHA256},
		}
		bReord, _ := json.Marshal(envelope.Revision{Rev: 1, Text: "reordered", Files: &reord})
		for _, pair := range []struct {
			lid  string
			body string
		}{{lowLID2, string(bReord)}, {highLID2, string(bLeg)}} {
			if res, err := w.bob.store.addConvInbox(envelope.Inner{
				V: envelope.Version3, ID: protocol.NewID(), From: w.alice.Address, To: w.bob.Address, TS: time.Now().Unix(),
				Kind: envelope.KindMessage, Sub: envelope.SubRevision, Body: pair.body, Conv: conv, LID: pair.lid,
				Ref: &envelope.Ref{ID: orig2.LID, Fingerprint: aliceFP},
			}, aliceFP, "", false, nil); err != nil || res != admitted {
				t.Fatalf("admit msg2 tie revision %s: res=%v err=%v", pair.lid, res, err)
			}
		}
		m2 := convMsgByID(t, w.bob, conv, bob2.ID)
		if m2.Revision != 1 || m2.Text != "legacy tie text" || len(m2.Attachments) != 2 || m2.Attachments[0].Name != "b.txt" || m2.Attachments[1].Name != "a.txt" {
			t.Fatalf("same-rev reorder tie mismatch: %+v", m2)
		}
		if got, _ := openAllBytes(t, w.bob, "in", bob2.ID, 0); !bytes.Equal(got, dB) {
			t.Fatal("same-rev reorder slot 0 mismatch")
		}
		if got, _ := openAllBytes(t, w.bob, "in", bob2.ID, 1); !bytes.Equal(got, dA) {
			t.Fatal("same-rev reorder slot 1 mismatch")
		}
	})

	t.Run("unauthorized_control_ignored_for_winner_and_source_resolution", func(t *testing.T) {
		w, conv, _ := dmFiles(t)
		dir := t.TempDir()
		pA, dA := writeFile(t, dir, "a.txt", 160)
		orig, err := w.alice.SendConv(tctx(t), conv, ConvOutgoing{Body: "alice orig", Files: []OutgoingFile{{Path: pA}}})
		if err != nil {
			t.Fatal(err)
		}
		var bobOrig ConvMessage
		eventually(t, "bob sees orig", func() bool {
			for _, m := range mustConvMsgs(t, w.bob, conv) {
				if m.LID == orig.LID && len(m.Attachments) == 1 {
					bobOrig = m
					return true
				}
			}
			return false
		})

		aliceFP := w.alice.Self().Fingerprint()
		bobFP := w.bob.Self().Fingerprint()

		// Inject unauthorized rev=99 (files:[]) and rev=98 (carrying forged blob) signed by Bob targeting Alice's message.
		empty := []envelope.RevisionFile{}
		bWipe, _ := json.Marshal(envelope.Revision{Rev: 99, Text: "forged wipe", Files: &empty})
		if _, err := w.bob.store.addConvInbox(envelope.Inner{
			V: envelope.Version3, ID: protocol.NewID(), From: w.bob.Address, To: w.bob.Address, TS: time.Now().Unix(),
			Kind: envelope.KindMessage, Sub: envelope.SubRevision, Body: string(bWipe), Conv: conv, LID: protocol.NewID(),
			Ref: &envelope.Ref{ID: orig.LID, Fingerprint: aliceFP},
		}, bobFP, "", false, nil); err != nil {
			t.Fatal(err)
		}
		forgedSHA := strings.Repeat("e", 64)
		forgedFiles := []envelope.RevisionFile{{Name: "evil.txt", Size: 12, SHA256: forgedSHA}}
		bForged, _ := json.Marshal(envelope.Revision{Rev: 98, Text: "forged source", Files: &forgedFiles})
		forgedMsgID := protocol.NewID()
		if _, err := w.bob.store.addConvInbox(envelope.Inner{
			V: envelope.Version3, ID: forgedMsgID, From: w.bob.Address, To: w.bob.Address, TS: time.Now().Unix(),
			Kind: envelope.KindMessage, Sub: envelope.SubRevision, Body: string(bForged), Conv: conv, LID: protocol.NewID(),
			Ref: &envelope.Ref{ID: orig.LID, Fingerprint: aliceFP},
			Attachments: []envelope.Attachment{{
				Name: "evil.txt", Size: 12, SHA256: forgedSHA,
				Blob: envelope.Blob{ID: "forged-blob-id", Size: 32, SHA256: strings.Repeat("f", 64)},
			}},
		}, bobFP, "", false, nil); err != nil {
			t.Fatal(err)
		}

		// Bob's unauthorized rev 99/98 must be completely ignored.
		bm := convMsgByID(t, w.bob, conv, bobOrig.ID)
		if bm.Edited || len(bm.Attachments) != 1 || bm.Attachments[0].Name != "a.txt" {
			t.Fatalf("unauthorized revision affected message: %+v", bm)
		}
		if got, _ := openAllBytes(t, w.bob, "in", bobOrig.ID, 0); !bytes.Equal(got, dA) {
			t.Fatal("alice original bytes mismatch")
		}

		// Even if an authorized revision references forgedSHA without carrying its own blob,
		// source resolution MUST NOT borrow the blob from Bob's unauthorized revision row.
		bAuthRef, _ := json.Marshal(envelope.Revision{Rev: 1, Text: "auth ref", Files: &forgedFiles})
		if _, err := w.bob.store.addConvInbox(envelope.Inner{
			V: envelope.Version3, ID: protocol.NewID(), From: w.alice.Address, To: w.bob.Address, TS: time.Now().Unix(),
			Kind: envelope.KindMessage, Sub: envelope.SubRevision, Body: string(bAuthRef), Conv: conv, LID: protocol.NewID(),
			Ref: &envelope.Ref{ID: orig.LID, Fingerprint: aliceFP},
		}, aliceFP, "", false, nil); err != nil {
			t.Fatal(err)
		}
		bm = convMsgByID(t, w.bob, conv, bobOrig.ID)
		if len(bm.Attachments) != 1 || bm.Attachments[0].Openable || bm.Attachments[0].BlobID == "forged-blob-id" || bm.Attachments[0].Availability != "unavailable" {
			t.Fatalf("source resolution borrowed unauthorized revision attachment: %+v", bm.Attachments)
		}
	})
}

func TestReviseFilesStaleSameRevFileControlWhileTextWinnerUnchanged(t *testing.T) {
	w, conv, _ := dmFiles(t)
	dir := t.TempDir()
	p1, _ := writeFile(t, dir, "orig.txt", 150)
	pNew, _ := writeFile(t, dir, "new.txt", 220)

	orig1, err := w.alice.SendConv(tctx(t), conv, ConvOutgoing{Body: "base1", Files: []OutgoingFile{{Path: p1}}})
	if err != nil {
		t.Fatal(err)
	}
	orig2, err := w.alice.SendConv(tctx(t), conv, ConvOutgoing{Body: "base2", Files: []OutgoingFile{{Path: p1}}})
	if err != nil {
		t.Fatal(err)
	}
	eventually(t, "bob holds both messages", func() bool {
		var n int
		for _, m := range mustConvMsgs(t, w.bob, conv) {
			if m.LID == orig1.LID || m.LID == orig2.LID {
				n++
			}
		}
		return n == 2
	})
	aliceFP := w.alice.Self().Fingerprint()

	// Case 1: Text winner is rev=2 legacy (LID ffff...), file winner is rev=1 (LID 0000...0001).
	// During staging of a file-replacement edit (NO kept files), a competing same-rev file control
	// arrives at rev=1 (LID 0000...0009, files:[]). Text winner (2, ffff...), nextRev (3), and
	// filesEdited (true) are all unchanged; ONLY fileWinnerID changes -> MUST fail with ErrStaleRevision!
	ref1 := ControlRef{Conv: conv, ID: orig1.LID, Fingerprint: aliceFP}
	snap0, err := w.alice.currentRevisionStateIn(w.alice.store.db, ref1)
	if err != nil || len(snap0.files) != 1 {
		t.Fatalf("initial snap1: %+v %v", snap0, err)
	}
	f1 := []envelope.RevisionFile{{Name: snap0.files[0].Name, Size: snap0.files[0].Size, SHA256: snap0.files[0].SHA256}}
	bFile1, _ := json.Marshal(envelope.Revision{Rev: 1, Text: "f1", Files: &f1})
	bText2, _ := json.Marshal(envelope.Revision{Rev: 2, Text: "legacy text winner"})
	for _, pair := range []struct {
		lid  string
		body string
	}{
		{"00000000000000000000000000000001", string(bFile1)},
		{"ffffffffffffffffffffffffffffffff", string(bText2)},
	} {
		if res, err := w.alice.store.addConvInbox(envelope.Inner{
			V: envelope.Version3, ID: protocol.NewID(), From: w.alice.Address, To: w.alice.Address, TS: time.Now().Unix(),
			Kind: envelope.KindMessage, Sub: envelope.SubRevision, Body: pair.body, Conv: conv, LID: pair.lid,
			Ref: &envelope.Ref{ID: orig1.LID, Fingerprint: aliceFP},
		}, aliceFP, "", false, nil); err != nil || res != admitted {
			t.Fatalf("seed case1 %s: res=%v err=%v", pair.lid, res, err)
		}
	}
	empty := []envelope.RevisionFile{}
	bCompFile1, _ := json.Marshal(envelope.Revision{Rev: 1, Text: "competing file rev1", Files: &empty})
	compIn1 := envelope.Inner{
		V: envelope.Version3, ID: protocol.NewID(), From: w.alice.Address, To: w.alice.Address, TS: time.Now().Unix(),
		Kind: envelope.KindMessage, Sub: envelope.SubRevision, Body: string(bCompFile1), Conv: conv,
		LID: "00000000000000000000000000000009", Ref: &envelope.Ref{ID: orig1.LID, Fingerprint: aliceFP},
	}

	before1 := outboxRevisionCount(t, w.alice, ref1)
	origHook := beforeRevisionCommit
	defer func() { beforeRevisionCommit = origHook }()
	beforeRevisionCommit = func() {
		beforeRevisionCommit = func() {}
		if res, e := w.alice.store.addConvInbox(compIn1, aliceFP, "", false, nil); e != nil || res != admitted {
			t.Errorf("inject competing same-rev file control: res=%v err=%v", res, e)
		}
	}
	specsNewOnly := []ReviseFileSpec{{New: &OutgoingFile{Path: pNew}}}
	if _, err := w.alice.ReviseWithFiles(tctx(t), ref1, "replace files", &specsNewOnly, int64Ptr(2)); !errors.Is(err, ErrStaleRevision) {
		t.Fatalf("competing same-rev file control while text winner unchanged: got %v, want ErrStaleRevision", err)
	}
	if outboxRevisionCount(t, w.alice, ref1) != before1 || spoolFileCount(t, w.alice) != 0 {
		t.Fatalf("stale save leaked outbox=%d (want %d) or spool=%d", outboxRevisionCount(t, w.alice, ref1), before1, spoolFileCount(t, w.alice))
	}

	// Case 2: Baseline has only rev=1 legacy text (LID ffff...fffe, filesEdited=false).
	// Competing same-rev file control rev=1 (LID 0000...0005, files:[]) arrives before commit.
	// Text winner (1, ffff...fffe) is unchanged, but file winner appears -> MUST fail with ErrStaleRevision!
	ref2 := ControlRef{Conv: conv, ID: orig2.LID, Fingerprint: aliceFP}
	bText1, _ := json.Marshal(envelope.Revision{Rev: 1, Text: "legacy rev1"})
	if res, err := w.alice.store.addConvInbox(envelope.Inner{
		V: envelope.Version3, ID: protocol.NewID(), From: w.alice.Address, To: w.alice.Address, TS: time.Now().Unix(),
		Kind: envelope.KindMessage, Sub: envelope.SubRevision, Body: string(bText1), Conv: conv,
		LID: "fffffffffffffffffffffffffffffffe", Ref: &envelope.Ref{ID: orig2.LID, Fingerprint: aliceFP},
	}, aliceFP, "", false, nil); err != nil || res != admitted {
		t.Fatalf("seed case2: res=%v err=%v", res, err)
	}
	snap2Before, err := w.alice.currentRevisionStateIn(w.alice.store.db, ref2)
	if err != nil || snap2Before.rev != 1 || snap2Before.winnerID != "fffffffffffffffffffffffffffffffe" || snap2Before.filesEdited {
		t.Fatalf("unexpected case2 baseline snapshot: %+v %v", snap2Before, err)
	}
	compIn2 := envelope.Inner{
		V: envelope.Version3, ID: protocol.NewID(), From: w.alice.Address, To: w.alice.Address, TS: time.Now().Unix(),
		Kind: envelope.KindMessage, Sub: envelope.SubRevision, Body: string(bCompFile1), Conv: conv,
		LID: "00000000000000000000000000000005", Ref: &envelope.Ref{ID: orig2.LID, Fingerprint: aliceFP},
	}
	before2 := outboxRevisionCount(t, w.alice, ref2)
	beforeRevisionCommit = func() {
		beforeRevisionCommit = func() {}
		if res, e := w.alice.store.addConvInbox(compIn2, aliceFP, "", false, nil); e != nil || res != admitted {
			t.Errorf("inject competing same-rev file control case 2: res=%v err=%v", res, e)
		}
	}
	if _, err := w.alice.Revise(tctx(t), ref2, "text edit on stale baseline"); !errors.Is(err, ErrStaleRevision) {
		t.Fatalf("competing same-rev file control on legacy baseline: got %v, want ErrStaleRevision", err)
	}
	if outboxRevisionCount(t, w.alice, ref2) != before2 {
		t.Fatalf("stale legacy baseline edit leaked outbox rows: got %d want %d", outboxRevisionCount(t, w.alice, ref2), before2)
	}
	snap2After, err := w.alice.currentRevisionStateIn(w.alice.store.db, ref2)
	if err != nil || snap2After.rev != 1 || snap2After.winnerID != "fffffffffffffffffffffffffffffffe" || !snap2After.filesEdited || snap2After.fileRev != 1 || snap2After.fileWinnerID != "00000000000000000000000000000005" {
		t.Fatalf("unexpected case2 post snapshot: %+v %v", snap2After, err)
	}
}

func TestReviseFilesLocalErasureRetainedRows(t *testing.T) {
	dir := t.TempDir()
	p1, _ := writeFile(t, dir, "ret1.txt", 180)
	p2, _ := writeFile(t, dir, "ret2.txt", 220)

	t.Run("dm_retained_unfinished_row_erased_before_and_during_edit", func(t *testing.T) {
		w, conv, _ := dmFiles(t)
		orig1, err := w.alice.SendConv(tctx(t), conv, ConvOutgoing{Body: "retained before", Files: []OutgoingFile{{Path: p1}}})
		if err != nil {
			t.Fatal(err)
		}
		orig2, err := w.alice.SendConv(tctx(t), conv, ConvOutgoing{Body: "retained during", Files: []OutgoingFile{{Path: p1}}})
		if err != nil {
			t.Fatal(err)
		}
		ref1, err := w.alice.RefOf(conv, orig1.ID, "out")
		if err != nil {
			t.Fatal(err)
		}
		ref2, err := w.alice.RefOf(conv, orig2.ID, "out")
		if err != nil {
			t.Fatal(err)
		}

		// Simulate retained unfinished outbox rows (state='queued') that stay in outbox even after conv_erased.
		if _, err := w.alice.store.db.Exec(`UPDATE outbox SET state='queued' WHERE conv=? AND lid IN (?,?)`, conv, orig1.LID, orig2.LID); err != nil {
			t.Fatal(err)
		}
		// 1. Erase ref1 locally BEFORE ReviseWithFiles (row remains physically present in outbox).
		if _, err := w.alice.store.db.Exec(`INSERT INTO conv_erased(conv, key, lid, deletion) VALUES(?, ?, ?, ?)`,
			conv, ref1.Fingerprint, ref1.ID, protocol.NewID()); err != nil {
			t.Fatal(err)
		}
		specs := []ReviseFileSpec{{New: &OutgoingFile{Path: p2}}}
		if _, err := w.alice.ReviseWithFiles(tctx(t), ref1, "edit erased retained", &specs, int64Ptr(0)); !errors.Is(err, ErrNoMessage) {
			t.Fatalf("erased retained row before staging: got %v, want ErrNoMessage", err)
		}
		if outboxRevisionCount(t, w.alice, ref1) != 0 || spoolFileCount(t, w.alice) != 0 {
			t.Fatalf("erased-before edit leaked outbox=%d spool=%d", outboxRevisionCount(t, w.alice, ref1), spoolFileCount(t, w.alice))
		}
		if _, _, err := w.alice.OpenFileFrom(tctx(t), "out", orig1.ID, 0); !errors.Is(err, ErrNoMessage) {
			t.Fatalf("OpenFileFrom on erased retained row: got %v, want ErrNoMessage", err)
		}

		// 2. Erase ref2 locally AFTER staging, right before commit transaction.
		origHook := beforeRevisionCommit
		defer func() { beforeRevisionCommit = origHook }()
		beforeRevisionCommit = func() {
			beforeRevisionCommit = func() {}
			if _, e := w.alice.store.db.Exec(`INSERT INTO conv_erased(conv, key, lid, deletion) VALUES(?, ?, ?, ?)`,
				conv, ref2.Fingerprint, ref2.ID, protocol.NewID()); e != nil {
				t.Errorf("insert conv_erased: %v", e)
			}
		}
		if _, err := w.alice.ReviseWithFiles(tctx(t), ref2, "edit erased during tx", &specs, int64Ptr(0)); !errors.Is(err, ErrNoMessage) {
			t.Fatalf("erased retained row inside transaction: got %v, want ErrNoMessage", err)
		}
		if outboxRevisionCount(t, w.alice, ref2) != 0 || spoolFileCount(t, w.alice) != 0 {
			t.Fatalf("erased-during edit leaked outbox=%d spool=%d", outboxRevisionCount(t, w.alice, ref2), spoolFileCount(t, w.alice))
		}
	})

	t.Run("device_thread_retained_unfinished_row_erased_during_edit", func(t *testing.T) {
		w := newWorld(t, "")
		runAgent(t, w.alice)
		runAgent(t, w.bob)
		sent, err := w.alice.SendMessage(tctx(t), Outgoing{To: w.bob.Address, Body: "dev retained", Files: []string{p1}})
		if err != nil {
			t.Fatal(err)
		}
		ref, err := w.alice.RefOf("", sent.ID, "out")
		if err != nil {
			t.Fatal(err)
		}
		if _, err := w.alice.store.db.Exec(`UPDATE outbox SET state='queued' WHERE id=?`, sent.ID); err != nil {
			t.Fatal(err)
		}
		origHook := beforeRevisionCommit
		defer func() { beforeRevisionCommit = origHook }()
		beforeRevisionCommit = func() {
			beforeRevisionCommit = func() {}
			if _, e := w.alice.store.db.Exec(`INSERT INTO conv_erased(conv, key, lid, deletion) VALUES('', ?, ?, ?)`,
				ref.Fingerprint, ref.ID, protocol.NewID()); e != nil {
				t.Errorf("insert device conv_erased: %v", e)
			}
		}
		specs := []ReviseFileSpec{{New: &OutgoingFile{Path: p2}}}
		if _, err := w.alice.ReviseWithFiles(tctx(t), ref, "edit erased dev", &specs, int64Ptr(0)); !errors.Is(err, ErrNoMessage) {
			t.Fatalf("device erased retained row inside transaction: got %v, want ErrNoMessage", err)
		}
		if outboxRevisionCount(t, w.alice, ref) != 0 || spoolFileCount(t, w.alice) != 0 {
			t.Fatalf("device erased edit leaked outbox=%d spool=%d", outboxRevisionCount(t, w.alice, ref), spoolFileCount(t, w.alice))
		}
	})
}

func TestReviseFilesStorageErrorsAndUnverifiableIdentity(t *testing.T) {
	t.Run("storage_error_on_attachment_loads_and_revision_presence_propagates", func(t *testing.T) {
		w, conv, _ := dmFiles(t)
		dir := t.TempDir()
		p1, _ := writeFile(t, dir, "orig.txt", 150)
		p2, _ := writeFile(t, dir, "edited.txt", 200)
		orig, err := w.alice.SendConv(tctx(t), conv, ConvOutgoing{Body: "v0", Files: []OutgoingFile{{Path: p1}}})
		if err != nil {
			t.Fatal(err)
		}
		var bobOrig ConvMessage
		eventually(t, "bob holds orig", func() bool {
			for _, m := range mustConvMsgs(t, w.bob, conv) {
				if m.LID == orig.LID && len(m.Attachments) == 1 {
					bobOrig = m
					return true
				}
			}
			return false
		})
		ref, err := w.alice.RefOf(conv, orig.ID, "out")
		if err != nil {
			t.Fatal(err)
		}
		specs := []ReviseFileSpec{{New: &OutgoingFile{Path: p2}}}
		if _, err := w.alice.ReviseWithFiles(tctx(t), ref, "v1", &specs, int64Ptr(0)); err != nil {
			t.Fatal(err)
		}
		eventually(t, "bob sees edited.txt", func() bool {
			m := convMsgByID(t, w.bob, conv, bobOrig.ID)
			return m.Revision == 1 && len(m.Attachments) == 1 && m.Attachments[0].Name == "edited.txt"
		})

		// 1. resolveEditedFilesIn propagates attachment query errors (never returns unedited originals).
		wantErr := errors.New("injected attachment read failure")
		wantList := []envelope.RevisionFile{{Name: "edited.txt", Size: 200, SHA256: strings.Repeat("a", 64)}}
		_, err = w.bob.resolveEditedFilesIn(
			failingDBQ{err: wantErr},
			[]revisionCandidate{{id: "rev1", rowID: "row1", isOut: false, rev: 1, files: &wantList}},
			bobOrig.Attachments, bobOrig.ID, false, nil,
		)
		if !errors.Is(err, wantErr) {
			t.Fatalf("resolveEditedFilesIn must propagate storage error: got %v, want %v", err, wantErr)
		}

		// 2. applyLegacyRevisionFiles propagates attachment load errors through decorateLegacy.
		wDev := newWorld(t, "")
		runAgent(t, wDev.alice)
		runAgent(t, wDev.bob)
		devSent, err := wDev.alice.SendMessage(tctx(t), Outgoing{To: wDev.bob.Address, Body: "dev", Files: []string{p1}})
		if err != nil {
			t.Fatal(err)
		}
		eventually(t, "bob receives dev", func() bool { return hasLegacyMsg(wDev.bob, wDev.alice.Address, devSent.ID) })
		devRef, err := wDev.alice.RefOf("", devSent.ID, "out")
		if err != nil {
			t.Fatal(err)
		}
		if _, err := wDev.alice.ReviseWithFiles(tctx(t), devRef, "dev edited", &specs, int64Ptr(0)); err != nil {
			t.Fatal(err)
		}
		eventually(t, "bob sees dev edited", func() bool {
			m := legacyView(t, wDev.bob, devSent.ID)
			return m.Revision == 1 && len(m.Attachments) == 1 && m.Attachments[0].Name == "edited.txt"
		})
		devMsgs := []ConversationMessage{legacyView(t, wDev.bob, devSent.ID)}
		devRows, err := wDev.bob.store.legacyControls(wDev.alice.Address, wDev.bob.Address, wDev.bob.Self().Fingerprint())
		if err != nil {
			t.Fatal(err)
		}
		devKeys, err := wDev.bob.store.receivedKeys(devMsgs)
		if err != nil {
			t.Fatal(err)
		}
		// Drop attachments table on throwaway agent to force attachment load failure in applyLegacyRevisionFiles.
		if _, err := wDev.bob.store.db.Exec(`DROP TABLE attachments`); err != nil {
			t.Fatal(err)
		}
		if err := wDev.bob.applyLegacyRevisionFiles(devMsgs, devRows, legacyAuthority(wDev.alice.Address, wDev.bob.Address, wDev.bob.Self().Fingerprint()), wDev.bob.Self().Fingerprint(), devKeys); err == nil {
			t.Fatal("applyLegacyRevisionFiles swallowed attachment load storage error")
		}

		// 3. effectiveAttachmentsForMessage propagates revision presence lookup storage errors
		// rather than returning (nil, false, nil) and letting OpenFileFrom/Download serve unedited originals!
		if _, err := w.bob.store.db.Exec(`DROP TABLE outbox`); err != nil {
			t.Fatal(err)
		}
		if _, _, err := w.bob.effectiveAttachmentsForMessage("in", bobOrig.ID); err == nil {
			t.Fatal("effectiveAttachmentsForMessage swallowed revision presence storage error")
		}
		if _, _, err := w.bob.OpenFileFrom(tctx(t), "in", bobOrig.ID, 0); err == nil {
			t.Fatal("OpenFileFrom served unedited original after revision presence storage error")
		}
		if _, err := w.bob.Download(tctx(t), bobOrig.ID, t.TempDir(), false); err == nil {
			t.Fatal("Download served unedited original after revision presence storage error")
		}
	})

	t.Run("unverifiable_identity_with_possible_revisions_fails_closed", func(t *testing.T) {
		w, conv, _ := dmFiles(t)
		dir := t.TempDir()
		p1, _ := writeFile(t, dir, "secret.txt", 170)

		orig1, err := w.alice.SendConv(tctx(t), conv, ConvOutgoing{Body: "missing fp", Files: []OutgoingFile{{Path: p1}}})
		if err != nil {
			t.Fatal(err)
		}
		orig2, err := w.alice.SendConv(tctx(t), conv, ConvOutgoing{Body: "unknown person fp", Files: []OutgoingFile{{Path: p1}}})
		if err != nil {
			t.Fatal(err)
		}
		var bob1, bob2 ConvMessage
		eventually(t, "bob sees both", func() bool {
			var f1, f2 bool
			for _, m := range mustConvMsgs(t, w.bob, conv) {
				if m.LID == orig1.LID && len(m.Attachments) == 1 {
					bob1, f1 = m, true
				}
				if m.LID == orig2.LID && len(m.Attachments) == 1 {
					bob2, f2 = m, true
				}
			}
			return f1 && f2
		})

		empty := []ReviseFileSpec{}
		ref1, _ := w.alice.RefOf(conv, orig1.ID, "out")
		ref2, _ := w.alice.RefOf(conv, orig2.ID, "out")
		if _, err := w.alice.ReviseWithFiles(tctx(t), ref1, "removed 1", &empty, int64Ptr(0)); err != nil {
			t.Fatal(err)
		}
		if _, err := w.alice.ReviseWithFiles(tctx(t), ref2, "removed 2", &empty, int64Ptr(0)); err != nil {
			t.Fatal(err)
		}
		eventually(t, "bob receives both removals", func() bool {
			m1 := convMsgByID(t, w.bob, conv, bob1.ID)
			m2 := convMsgByID(t, w.bob, conv, bob2.ID)
			return m1.Revision == 1 && len(m1.Attachments) == 0 && m2.Revision == 1 && len(m2.Attachments) == 0
		})

		// Case A: target inbox row loses verified_by & claimed_fp (fp == "") while revision exists.
		if _, err := w.bob.store.db.Exec(`UPDATE inbox SET verified_by=NULL, claimed_fp=NULL WHERE id=?`, bob1.ID); err != nil {
			t.Fatal(err)
		}
		if _, _, err := w.bob.effectiveAttachmentsForMessage("in", bob1.ID); !errors.Is(err, errUnverifiableRevisionIdentity) {
			t.Fatalf("fp=='' with revision: got %v, want errUnverifiableRevisionIdentity", err)
		}
		if _, _, err := w.bob.OpenFileFrom(tctx(t), "in", bob1.ID, 0); !errors.Is(err, errUnverifiableRevisionIdentity) {
			t.Fatalf("OpenFileFrom fp=='' with revision: got %v, want errUnverifiableRevisionIdentity", err)
		}
		if _, err := w.bob.Download(tctx(t), bob1.ID, t.TempDir(), false); !errors.Is(err, errUnverifiableRevisionIdentity) {
			t.Fatalf("Download fp=='' with revision: got %v, want errUnverifiableRevisionIdentity", err)
		}
		if m1 := convMsgByID(t, w.bob, conv, bob1.ID); len(m1.Attachments) != 0 {
			t.Fatalf("ConversationMessages surfaced unedited originals for fp=='' with revision: %+v", m1.Attachments)
		}

		// Case B: target inbox row has an unknown fingerprint (not belonging to any member person)
		// while a revision targeting (lid, unknownFP) exists.
		unknownFP := strings.Repeat("9", 64)
		if _, err := w.bob.store.db.Exec(`UPDATE inbox SET verified_by=? WHERE id=?`, unknownFP, bob2.ID); err != nil {
			t.Fatal(err)
		}
		if _, err := w.bob.store.db.Exec(`UPDATE inbox SET ref_fp=?, verified_by=? WHERE conv=? AND sub='revision' AND ref_id=?`,
			unknownFP, unknownFP, conv, orig2.LID); err != nil {
			t.Fatal(err)
		}
		if _, _, err := w.bob.effectiveAttachmentsForMessage("in", bob2.ID); !errors.Is(err, errUnverifiableRevisionIdentity) {
			t.Fatalf("unknown person fp with revision: got %v, want errUnverifiableRevisionIdentity", err)
		}
		if _, _, err := w.bob.OpenFileFrom(tctx(t), "in", bob2.ID, 0); !errors.Is(err, errUnverifiableRevisionIdentity) {
			t.Fatalf("OpenFileFrom unknown person fp with revision: got %v, want errUnverifiableRevisionIdentity", err)
		}
		if m2 := convMsgByID(t, w.bob, conv, bob2.ID); len(m2.Attachments) != 0 {
			t.Fatalf("ConversationMessages surfaced unedited originals for unknown person fp with revision: %+v", m2.Attachments)
		}

		// Case C: legacy device thread inbox row with missing fp (fp == "") while a file revision exists.
		wDev := newWorld(t, "")
		runAgent(t, wDev.alice)
		runAgent(t, wDev.bob)
		devSent, err := wDev.alice.SendMessage(tctx(t), Outgoing{To: wDev.bob.Address, Body: "dev secret", Files: []string{p1}})
		if err != nil {
			t.Fatal(err)
		}
		eventually(t, "bob holds dev secret", func() bool { return hasLegacyMsg(wDev.bob, wDev.alice.Address, devSent.ID) })
		devRef, err := wDev.alice.RefOf("", devSent.ID, "out")
		if err != nil {
			t.Fatal(err)
		}
		if _, err := wDev.alice.ReviseWithFiles(tctx(t), devRef, "dev wiped", &empty, int64Ptr(0)); err != nil {
			t.Fatal(err)
		}
		eventually(t, "bob receives dev removal", func() bool {
			m := legacyView(t, wDev.bob, devSent.ID)
			return m.Revision == 1 && len(m.Attachments) == 0
		})
		if _, err := wDev.bob.store.db.Exec(`UPDATE inbox SET verified_by=NULL, claimed_fp=NULL WHERE id=?`, devSent.ID); err != nil {
			t.Fatal(err)
		}
		if _, _, err := wDev.bob.effectiveAttachmentsForMessage("in", devSent.ID); !errors.Is(err, errUnverifiableRevisionIdentity) {
			t.Fatalf("device fp=='' with revision: got %v, want errUnverifiableRevisionIdentity", err)
		}
		if _, _, err := wDev.bob.OpenFileFrom(tctx(t), "in", devSent.ID, 0); !errors.Is(err, errUnverifiableRevisionIdentity) {
			t.Fatalf("device OpenFileFrom fp=='' with revision: got %v, want errUnverifiableRevisionIdentity", err)
		}
		if dm := legacyView(t, wDev.bob, devSent.ID); len(dm.Attachments) != 0 {
			t.Fatalf("device Conversation surfaced unedited originals for fp=='' with revision: %+v", dm.Attachments)
		}
	})
}

func TestReviseFilesNoWholeRoomConvFilesScanOnPartialView(t *testing.T) {
	w, conv, _ := dmFiles(t)
	dir := t.TempDir()
	p1, _ := writeFile(t, dir, "one.txt", 120)
	p2, d2 := writeFile(t, dir, "two.txt", 160)

	// Add an unrelated message with an attachment plus our edited target message.
	if _, err := w.alice.SendConv(tctx(t), conv, ConvOutgoing{Body: "other msg", Files: []OutgoingFile{{Path: p1}}}); err != nil {
		t.Fatal(err)
	}
	target, err := w.alice.SendConv(tctx(t), conv, ConvOutgoing{Body: "target", Files: []OutgoingFile{{Path: p1}}})
	if err != nil {
		t.Fatal(err)
	}
	var bobTarget ConvMessage
	eventually(t, "bob sees both messages", func() bool {
		msgs := mustConvMsgs(t, w.bob, conv)
		for _, m := range msgs {
			if m.LID == target.LID && len(m.Attachments) == 1 {
				bobTarget = m
			}
		}
		return len(msgs) == 2 && bobTarget.ID != ""
	})
	ref, err := w.alice.RefOf(conv, target.ID, "out")
	if err != nil {
		t.Fatal(err)
	}
	specs := []ReviseFileSpec{{New: &OutgoingFile{Path: p2}}}
	if _, err := w.alice.ReviseWithFiles(tctx(t), ref, "target edited", &specs, int64Ptr(0)); err != nil {
		t.Fatal(err)
	}
	eventually(t, "bob sees target edited", func() bool {
		m := convMsgByID(t, w.bob, conv, bobTarget.ID)
		return m.Revision == 1 && len(m.Attachments) == 1 && m.Attachments[0].Name == "two.txt"
	})

	var mu sync.Mutex
	var roomFileScans []string
	trace := func(q string) {
		flat := strings.Join(strings.Fields(q), " ")
		if strings.Contains(flat, "JOIN inbox i ON i.id = a.message_id WHERE i.conv = ?") ||
			strings.Contains(flat, "JOIN outbox o ON o.id = f.message_id WHERE o.conv = ?") {
			mu.Lock()
			roomFileScans = append(roomFileScans, flat)
			mu.Unlock()
		}
	}
	w.bob.store.db.trace.Store(&trace)
	defer w.bob.store.db.trace.Store(nil)

	partial, err := w.bob.conversationMessages(conv, "", &contextMessageSelection{Only: &contextOnly{In: []string{bobTarget.ID}}})
	if err != nil {
		t.Fatal(err)
	}
	if len(partial) != 1 || len(partial[0].Attachments) != 1 || partial[0].Attachments[0].Name != "two.txt" {
		t.Fatalf("partial view resolved unexpected attachments: %+v", partial)
	}
	mu.Lock()
	scans := append([]string(nil), roomFileScans...)
	mu.Unlock()
	if len(scans) != 0 {
		t.Fatalf("partial view ran whole-room convFiles scan(s): %v", scans)
	}
	if got, _ := openAllBytes(t, w.bob, "in", bobTarget.ID, 0); !bytes.Equal(got, d2) {
		t.Fatal("partial view file bytes mismatch")
	}
}

func TestReviseFilesTextlessEditPreservesAdmittedWorkNoRerun(t *testing.T) {
	st := installStub(t, "answer")
	w := newWorld(t, "")
	setResponder(t, w.bob, "stub", st.dir, time.Minute)
	if err := w.bob.Approve(w.alice.Address); err != nil {
		t.Fatal(err)
	}
	runAgent(t, w.alice)
	runAgent(t, w.bob)

	dir := t.TempDir()
	origPath, origData := writeFile(t, dir, "admitted.txt", 256)
	newPath, _ := writeFile(t, dir, "replaced.txt", 300)

	q, err := w.alice.SendMessage(tctx(t), Outgoing{
		To: w.bob.Address, Body: "review admitted file", Kind: envelope.KindQuestion, Files: []string{origPath},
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
	// Textless file edit (empty text + replacement file) must never rerun or alter admitted files.
	specs := []ReviseFileSpec{{New: &OutgoingFile{Path: newPath}}}
	if _, err := w.alice.ReviseWithFiles(tctx(t), ref, "", &specs, int64Ptr(0)); err != nil {
		t.Fatal(err)
	}
	eventually(t, "bob sees textless replacement in view", func() bool {
		m := legacyView(t, w.bob, q.ID)
		return m.Revision == 1 && len(m.Attachments) == 1 && m.Attachments[0].Name == "replaced.txt"
	})
	time.Sleep(200 * time.Millisecond)
	if st.count() != 1 {
		t.Fatalf("textless file edit reran agent: runs=%d", st.count())
	}
	rd := &runDir{path: filepath.Join(t.TempDir(), q.ID)}
	prompt := w.bob.requestFiles(tctx(t), job{ID: q.ID, run: rd})
	if !strings.Contains(prompt, `"admitted.txt"`) || strings.Contains(prompt, "replaced.txt") {
		t.Fatalf("admitted requestFiles changed: %s", prompt)
	}
	entries, err := os.ReadDir(filepath.Join(rd.path, "in"))
	if err != nil || len(entries) != 1 {
		t.Fatalf("staged files: %v %v", entries, err)
	}
	got, err := os.ReadFile(filepath.Join(rd.path, "in", entries[0].Name()))
	if err != nil || !bytes.Equal(got, origData) {
		t.Fatalf("admitted bytes altered: err=%v", err)
	}
}
