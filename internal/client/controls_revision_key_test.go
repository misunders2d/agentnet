package client

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/misunders2d/agentnet/internal/envelope"
	"github.com/misunders2d/agentnet/internal/protocol"
)

func strPtr(s string) *string { return &s }

func sha256Hex(b []byte) string {
	sum := sha256.Sum256(b)
	return hex.EncodeToString(sum[:])
}

func TestResolveControlsRevisionKeyProjection(t *testing.T) {
	ref := ControlRef{ID: strings.Repeat("a", 32), Fingerprint: "fp-alice"}
	auth := func(c controlRow, target ControlRef) (string, string, bool, bool, bool) {
		ok := c.authorFP == target.Fingerprint && c.authorFP != ""
		return c.author, c.author, ok, true, ok
	}
	revRow := func(id, fp string, body string) controlRow {
		return controlRow{
			id: id, rowID: id, sub: envelope.SubRevision,
			author: "alice/laptop", authorFP: fp,
			refID: ref.ID, refFP: ref.Fingerprint, body: body,
		}
	}
	mustJSON := func(r envelope.Revision) string {
		b, err := json.Marshal(r)
		if err != nil {
			t.Fatal(err)
		}
		return string(b)
	}

	// 1. Unedited original: empty revision_key, omitted from JSON.
	unedited := resolveControls(nil, auth)[ref]
	if unedited.Edited || unedited.Revision != 0 || unedited.RevisionKey != "" {
		t.Fatalf("unedited controls = %+v, want empty revision_key", unedited)
	}
	rawUnedited, err := json.Marshal(unedited)
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(string(rawUnedited), "revision_key") {
		t.Fatalf("unedited JSON unexpectedly contains revision_key: %s", rawUnedited)
	}

	lidFileLow := strings.Repeat("2", 32)
	lidFileHigh := strings.Repeat("8", 32)
	lidTextOnly := strings.Repeat("9", 32)
	lidRev2Empty := strings.Repeat("5", 32)
	lidRev2Text := strings.Repeat("c", 32)
	lidTieA := strings.Repeat("d", 32)
	lidTieB := strings.Repeat("e", 32)
	sha1 := sha256Hex([]byte("AAAAA"))
	sha2 := sha256Hex([]byte("BBBBB"))

	// 2. Legacy text-only edit emits "<winID>/" (always slash, empty suffix).
	// Unauthorized and malformed rows are ignored.
	rows := []controlRow{
		revRow(strings.Repeat("f", 32), "fp-other", mustJSON(envelope.Revision{Rev: 99, Text: "forged"})),
		revRow(strings.Repeat("f", 32), ref.Fingerprint, `{"rev":99,"text":"bad","files":null}`),
		revRow(lidTextOnly, ref.Fingerprint, mustJSON(envelope.Revision{Rev: 1, Text: "text winner"})),
	}
	got := resolveControls(rows, auth)[ref]
	if !got.Edited || got.Revision != 1 || got.Text != "text winner" || got.RevisionKey != lidTextOnly+"/" {
		t.Fatalf("text-only winner = %+v, want rev=1 key=%q", got, lidTextOnly+"/")
	}

	// 3. Explicit-files revision arrives at same counter under unchanged text-only winner.
	fLow := []envelope.RevisionFile{{Name: "doc.txt", Size: 5, SHA256: sha1}}
	rows = append(rows, revRow(lidFileLow, ref.Fingerprint, mustJSON(envelope.Revision{Rev: 1, Text: "file low", Files: &fLow})))
	got = resolveControls(rows, auth)[ref]
	if got.Revision != 1 || got.Text != "text winner" || got.RevisionKey != lidTextOnly+"/"+lidFileLow {
		t.Fatalf("text-only + low file tie = %+v, want key=%q", got, lidTextOnly+"/"+lidFileLow)
	}

	// 4. Higher-ID explicit-files revision updates suffix while text winner stays unchanged.
	fHigh := []envelope.RevisionFile{{Name: "doc.txt", Size: 5, SHA256: sha2}}
	rows = append(rows, revRow(lidFileHigh, ref.Fingerprint, mustJSON(envelope.Revision{Rev: 1, Text: "file high", Files: &fHigh})))
	got = resolveControls(rows, auth)[ref]
	if got.Revision != 1 || got.Text != "text winner" || got.RevisionKey != lidTextOnly+"/"+lidFileHigh {
		t.Fatalf("text-only + high file tie = %+v, want key=%q", got, lidTextOnly+"/"+lidFileHigh)
	}

	// 5. Higher-rev legacy text-only winner keeps newest explicit-files winner in suffix.
	rows = append(rows, revRow(lidRev2Text, ref.Fingerprint, mustJSON(envelope.Revision{Rev: 2, Text: "rev2 legacy text"})))
	got = resolveControls(rows, auth)[ref]
	if got.Revision != 2 || got.Text != "rev2 legacy text" || got.RevisionKey != lidRev2Text+"/"+lidFileHigh {
		t.Fatalf("rev2 text-only + rev1 file = %+v, want key=%q", got, lidRev2Text+"/"+lidFileHigh)
	}

	// 6. Explicit empty [] files winner at rev=2 updates suffix under unchanged rev=2 legacy text winner.
	fEmpty := []envelope.RevisionFile{}
	rows = append(rows, revRow(lidRev2Empty, ref.Fingerprint, mustJSON(envelope.Revision{Rev: 2, Text: "cleared files", Files: &fEmpty})))
	got = resolveControls(rows, auth)[ref]
	if got.Revision != 2 || got.Text != "rev2 legacy text" || got.RevisionKey != lidRev2Text+"/"+lidRev2Empty {
		t.Fatalf("rev2 text-only + rev2 [] file = %+v, want key=%q", got, lidRev2Text+"/"+lidRev2Empty)
	}

	// 7. Equal-counter competing explicit-files revisions (same text, name, size, different bytes):
	// higher ID wins both halves, and no file hash leaks into revision_key or JSON.
	rows = append(rows,
		revRow(lidTieA, ref.Fingerprint, mustJSON(envelope.Revision{Rev: 3, Text: "same", Files: &fLow})),
		revRow(lidTieB, ref.Fingerprint, mustJSON(envelope.Revision{Rev: 3, Text: "same", Files: &fHigh})),
	)
	got = resolveControls(rows, auth)[ref]
	wantTie := lidTieB + "/" + lidTieB
	if got.Revision != 3 || got.RevisionKey != wantTie {
		t.Fatalf("equal-counter competing file revisions = %+v, want key=%q", got, wantTie)
	}
	rawGot, err := json.Marshal(got)
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(string(rawGot), sha1) || strings.Contains(string(rawGot), sha2) {
		t.Fatalf("marshaled Controls leaked file hash: %s", rawGot)
	}
}

func TestReviseWithFilesBaseRevisionKeyGuards(t *testing.T) {
	w, conv, _ := dmFiles(t)
	dir := t.TempDir()
	origPath := filepath.Join(dir, "doc.txt")
	if err := os.WriteFile(origPath, []byte("00000"), 0o600); err != nil {
		t.Fatal(err)
	}
	newPath := filepath.Join(dir, "next.txt")
	if err := os.WriteFile(newPath, []byte("99999"), 0o600); err != nil {
		t.Fatal(err)
	}

	orig, err := w.alice.SendConv(tctx(t), conv, ConvOutgoing{Body: "start", Files: []OutgoingFile{{Path: origPath}}})
	if err != nil {
		t.Fatal(err)
	}
	eventually(t, "bob holds orig", func() bool {
		for _, m := range mustConvMsgs(t, w.bob, conv) {
			if m.LID == orig.LID && len(m.Attachments) == 1 {
				return true
			}
		}
		return false
	})

	aliceFP := w.alice.Self().Fingerprint()
	ref := ControlRef{Conv: conv, ID: orig.LID, Fingerprint: aliceFP}

	// Unedited message emits empty RevisionKey.
	if m := convMsgByID(t, w.alice, conv, orig.ID); m.Revision != 0 || m.RevisionKey != "" {
		t.Fatalf("unedited message revision=%d key=%q, want 0 and empty", m.Revision, m.RevisionKey)
	}

	// Malformed base_revision_key is refused with zero outbox rows and zero spool files.
	beforeCount := outboxRevisionCount(t, w.alice, ref)
	specsNew := []ReviseFileSpec{{New: &OutgoingFile{Path: newPath}}}
	for _, bad := range []string{
		"bad",
		"/",
		"/" + strings.Repeat("1", 32),
		strings.Repeat("1", 32),
		strings.Repeat("1", 32) + "/bad",
		strings.Repeat("1", 32) + "/" + strings.Repeat("2", 32) + "/extra",
	} {
		if _, err := w.alice.ReviseWithFiles(tctx(t), ref, "nope", &specsNew, int64Ptr(0), strPtr(bad)); err == nil || !strings.Contains(err.Error(), "base_revision_key") {
			t.Fatalf("malformed base_revision_key %q: got err=%v, want validation error", bad, err)
		}
	}
	// Non-empty valid-format key mismatches unedited original ("").
	if _, err := w.alice.ReviseWithFiles(tctx(t), ref, "nope", &specsNew, int64Ptr(0), strPtr(strings.Repeat("1", 32)+"/")); !errors.Is(err, ErrStaleRevision) {
		t.Fatalf("non-empty base_revision_key on unedited original: got %v, want ErrStaleRevision", err)
	}
	if got := outboxRevisionCount(t, w.alice, ref); got != beforeCount {
		t.Fatalf("rejected edits left outbox rows: got %d want %d", got, beforeCount)
	}
	if sp := spoolFileCount(t, w.alice); sp != 0 {
		t.Fatalf("rejected edits leaked %d spool files", sp)
	}

	// Equal-counter competing revisions with same counter (rev=1), same text ("same"),
	// same filename ("doc.txt") and same size (5 bytes), different sha256.
	lidLow := "00000000000000000000000000000010"
	lidHigh := "00000000000000000000000000000020"
	shaA := sha256Hex([]byte("AAAAA"))
	shaB := sha256Hex([]byte("BBBBB"))
	fA := []envelope.RevisionFile{{Name: "doc.txt", Size: 5, SHA256: shaA}}
	fB := []envelope.RevisionFile{{Name: "doc.txt", Size: 5, SHA256: shaB}}
	bA, _ := json.Marshal(envelope.Revision{Rev: 1, Text: "same", Files: &fA})
	bB, _ := json.Marshal(envelope.Revision{Rev: 1, Text: "same", Files: &fB})
	admitRev := func(target ControlRef, lid, body string) {
		t.Helper()
		in := envelope.Inner{
			V: envelope.Version3, ID: protocol.NewID(), From: w.alice.Address, To: w.alice.Address, TS: time.Now().Unix(),
			Kind: envelope.KindMessage, Sub: envelope.SubRevision, Body: body, Conv: conv,
			LID: lid, Ref: &envelope.Ref{ID: target.ID, Fingerprint: target.Fingerprint},
		}
		if _, err := w.alice.store.addConvInbox(in, aliceFP, "", false, nil); err != nil {
			t.Fatal(err)
		}
	}

	admitRev(ref, lidLow, string(bA))
	m1 := convMsgByID(t, w.alice, conv, orig.ID)
	wantKeyLow := lidLow + "/" + lidLow
	if m1.Revision != 1 || m1.RevisionKey != wantKeyLow {
		t.Fatalf("after lidLow: rev=%d key=%q, want 1 %q", m1.Revision, m1.RevisionKey, wantKeyLow)
	}

	// Competing same-counter revision arrives: counter, text, filename and size are all identical.
	admitRev(ref, lidHigh, string(bB))
	m1Tie := convMsgByID(t, w.alice, conv, orig.ID)
	wantKeyHigh := lidHigh + "/" + lidHigh
	if m1Tie.Revision != 1 || m1Tie.Text != "same" || len(m1Tie.Attachments) != 1 || m1Tie.Attachments[0].Name != "doc.txt" || m1Tie.Attachments[0].Size != 5 || m1Tie.RevisionKey != wantKeyHigh {
		t.Fatalf("after lidHigh tie: rev=%d text=%q atts=%+v key=%q, want key=%q", m1Tie.Revision, m1Tie.Text, m1Tie.Attachments, m1Tie.RevisionKey, wantKeyHigh)
	}

	// Stale base_revision_key (wantKeyLow) MUST reject even though base_rev=1, text, name, size all match.
	beforeTie := outboxRevisionCount(t, w.alice, ref)
	specsKeep := []ReviseFileSpec{{Keep: intPtr(0)}, {New: &OutgoingFile{Path: newPath}}}
	if _, err := w.alice.ReviseWithFiles(tctx(t), ref, "same", &specsKeep, int64Ptr(1), strPtr(wantKeyLow)); !errors.Is(err, ErrStaleRevision) {
		t.Fatalf("stale tie base_revision_key: got %v, want ErrStaleRevision", err)
	}
	// Explicit empty "" on an edited message must also reject.
	if _, err := w.alice.ReviseWithFiles(tctx(t), ref, "same", &specsKeep, int64Ptr(1), strPtr("")); !errors.Is(err, ErrStaleRevision) {
		t.Fatalf("empty base_revision_key on edited message: got %v, want ErrStaleRevision", err)
	}
	if got := outboxRevisionCount(t, w.alice, ref); got != beforeTie {
		t.Fatalf("stale tie edit left outbox rows: got %d want %d", got, beforeTie)
	}
	if sp := spoolFileCount(t, w.alice); sp != 0 {
		t.Fatalf("stale tie edit leaked %d spool files", sp)
	}

	// Matching base_revision_key succeeds and advances revision_key.
	if _, err := w.alice.ReviseWithFiles(tctx(t), ref, "after tie", &specsNew, int64Ptr(1), strPtr(wantKeyHigh)); err != nil {
		t.Fatalf("matching tie base_revision_key failed: %v", err)
	}
	m2 := convMsgByID(t, w.alice, conv, orig.ID)
	if m2.Revision != 2 || m2.RevisionKey == "" || m2.RevisionKey == wantKeyHigh {
		t.Fatalf("after matching tie edit: rev=%d key=%q", m2.Revision, m2.RevisionKey)
	}
	parts := strings.Split(m2.RevisionKey, "/")
	if len(parts) != 2 || !protocol.ValidID(parts[0]) || parts[0] != parts[1] {
		t.Fatalf("rev2 file edit key=%q, want <lid>/<lid>", m2.RevisionKey)
	}

	// Omitted guard compatibility (older skins): both 5-arg call and explicit nil succeed.
	if _, err := w.alice.ReviseWithFiles(tctx(t), ref, "omitted 5-arg", nil, int64Ptr(2)); err != nil {
		t.Fatalf("5-arg omitted base_revision_key failed: %v", err)
	}
	if _, err := w.alice.ReviseWithFiles(tctx(t), ref, "explicit nil guard", nil, int64Ptr(3), nil); err != nil {
		t.Fatalf("explicit nil base_revision_key failed: %v", err)
	}

	// File winner change under unchanged legacy text-only winner (including [] file winner).
	orig2, err := w.alice.SendConv(tctx(t), conv, ConvOutgoing{Body: "legacy base", Files: []OutgoingFile{{Path: origPath}}})
	if err != nil {
		t.Fatal(err)
	}
	ref2 := ControlRef{Conv: conv, ID: orig2.LID, Fingerprint: aliceFP}
	lidFile1 := "00000000000000000000000000000031"
	lidRev2Empty := "00000000000000000000000000000040"
	lidRev2Text := "00000000000000000000000000000090"

	bFile1, _ := json.Marshal(envelope.Revision{Rev: 1, Text: "rev1 file", Files: &fA})
	bRev2Text, _ := json.Marshal(envelope.Revision{Rev: 2, Text: "legacy text winner"})
	fEmpty := []envelope.RevisionFile{}
	bRev2Empty, _ := json.Marshal(envelope.Revision{Rev: 2, Text: "cleared files", Files: &fEmpty})

	admitRev(ref2, lidFile1, string(bFile1))
	admitRev(ref2, lidRev2Text, string(bRev2Text))
	mLegacyBefore := convMsgByID(t, w.alice, conv, orig2.ID)
	staleLegacyKey := lidRev2Text + "/" + lidFile1
	if mLegacyBefore.Revision != 2 || mLegacyBefore.Text != "legacy text winner" || mLegacyBefore.RevisionKey != staleLegacyKey {
		t.Fatalf("legacy winner before empty file rev: rev=%d text=%q key=%q, want key=%q", mLegacyBefore.Revision, mLegacyBefore.Text, mLegacyBefore.RevisionKey, staleLegacyKey)
	}

	// Explicit [] file winner arrives at rev=2 under unchanged legacy text winner.
	admitRev(ref2, lidRev2Empty, string(bRev2Empty))
	mLegacyAfter := convMsgByID(t, w.alice, conv, orig2.ID)
	freshLegacyKey := lidRev2Text + "/" + lidRev2Empty
	if mLegacyAfter.Revision != 2 || mLegacyAfter.Text != "legacy text winner" || mLegacyAfter.RevisionKey != freshLegacyKey {
		t.Fatalf("legacy winner after [] file rev: rev=%d text=%q key=%q, want key=%q", mLegacyAfter.Revision, mLegacyAfter.Text, mLegacyAfter.RevisionKey, freshLegacyKey)
	}

	// Stale suffix key rejects even though numeric rev=2 and text are unchanged!
	beforeLegacy := outboxRevisionCount(t, w.alice, ref2)
	if _, err := w.alice.ReviseWithFiles(tctx(t), ref2, "stale under legacy winner", nil, int64Ptr(2), strPtr(staleLegacyKey)); !errors.Is(err, ErrStaleRevision) {
		t.Fatalf("stale file-winner suffix under legacy text winner: got %v, want ErrStaleRevision", err)
	}
	if got := outboxRevisionCount(t, w.alice, ref2); got != beforeLegacy {
		t.Fatalf("stale legacy-winner edit left outbox rows: got %d want %d", got, beforeLegacy)
	}

	// Exact updated key succeeds.
	if _, err := w.alice.ReviseWithFiles(tctx(t), ref2, "fresh under legacy winner", nil, int64Ptr(2), strPtr(freshLegacyKey)); err != nil {
		t.Fatalf("fresh key under legacy winner failed: %v", err)
	}

	// Device thread (conv == ""): unedited empty, explicit "" accepted, edited emits "<id>/<id>", stale rejects.
	devSent, err := w.alice.Send(tctx(t), w.bob.Address, "dev start", "", origPath)
	if err != nil {
		t.Fatal(err)
	}
	eventually(t, "bob holds dev message", func() bool {
		return hasLegacyMsg(w.bob, w.alice.Address, devSent.ID)
	})
	devRef, err := w.alice.RefOf("", devSent.ID, "out")
	if err != nil {
		t.Fatal(err)
	}
	devThread, err := w.alice.Conversation(devSent.ID, 0, 0)
	if err != nil {
		t.Fatal(err)
	}
	var devMsg ConversationMessage
	for _, m := range devThread.Messages {
		if m.ID == devSent.ID {
			devMsg = m
		}
	}
	if devMsg.RevisionKey != "" {
		t.Fatalf("unedited device message revision_key=%q, want empty", devMsg.RevisionKey)
	}
	editDev1, err := w.alice.ReviseWithFiles(tctx(t), devRef, "dev rev1", &specsNew, int64Ptr(0), strPtr(""))
	if err != nil {
		t.Fatalf("device thread rev1 with empty base_revision_key: %v", err)
	}
	wantDevKey1 := editDev1.ID + "/" + editDev1.ID
	devThread, err = w.alice.Conversation(devSent.ID, 0, 0)
	if err != nil {
		t.Fatal(err)
	}
	for _, m := range devThread.Messages {
		if m.ID == devSent.ID {
			devMsg = m
		}
	}
	if devMsg.Revision != 1 || devMsg.RevisionKey != wantDevKey1 {
		t.Fatalf("device thread rev1: rev=%d key=%q, want 1 %q", devMsg.Revision, devMsg.RevisionKey, wantDevKey1)
	}
	if _, err := w.alice.ReviseWithFiles(tctx(t), devRef, "stale dev", nil, int64Ptr(1), strPtr(strings.Repeat("0", 32)+"/")); !errors.Is(err, ErrStaleRevision) {
		t.Fatalf("device thread stale base_revision_key: got %v, want ErrStaleRevision", err)
	}
	if _, err := w.alice.ReviseWithFiles(tctx(t), devRef, "dev rev2", nil, int64Ptr(1), strPtr(wantDevKey1)); err != nil {
		t.Fatalf("device thread exact base_revision_key failed: %v", err)
	}
}
