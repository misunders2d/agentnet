package ui

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"io"
	"net/http"
	"net/url"
	"strings"
	"testing"

	"github.com/misunders2d/agentnet/internal/protocol"
)

func strPtrUI(s string) *string { return &s }

func sha256HexUI(s string) string {
	sum := sha256.Sum256([]byte(s))
	return hex.EncodeToString(sum[:])
}

// Real HTTP host test (MEL-913): verifies revision_key JSON emission/omission,
// stale & malformed base_revision_key rejection with matching base_rev,
// staged-file cleanup on rejection, omitted-key compatibility for older skins,
// and exact-key retry across sender and receiver.
func TestLiveEditRevisionKeyHTTPAndStagingCleanup(t *testing.T) {
	_, _, _, bobLive, aliceSrv, bobSrv, conv := twoClientEditWorld(t)

	// Send original message with one attachment.
	origStage := stageUploadHTTP(t, bobSrv, "orig.txt", "orig-bytes")
	sent := sendDMHTTP(t, bobSrv, DMDraft{Conv: conv, Body: "start", Files: []string{origStage}})
	origLID := sent.LID

	bobOrig := waitDMMessage(t, bobSrv, conv, origLID, func(m DMMessage) bool {
		return len(m.Attachments) == 1 && m.Attachments[0].Name == "orig.txt"
	}, "bob orig")
	aliceOrig := waitDMMessage(t, aliceSrv, conv, origLID, func(m DMMessage) bool {
		return len(m.Attachments) == 1 && m.Attachments[0].Name == "orig.txt"
	}, "alice orig")
	origID := bobOrig.ID
	if bobOrig.RevisionKey != "" || aliceOrig.RevisionKey != "" {
		t.Fatalf("unedited revision_key must be empty: bob=%q alice=%q", bobOrig.RevisionKey, aliceOrig.RevisionKey)
	}

	// Raw JSON for unedited message omits "revision_key".
	resp := do(t, bobSrv, http.MethodGet, "/api/dm?id="+url.QueryEscape(conv), "", authed(bobSrv, nil))
	rawBody, err := io.ReadAll(resp.Body)
	if err != nil {
		t.Fatal(err)
	}
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("GET /api/dm: status=%d body=%s", resp.StatusCode, rawBody)
	}
	var rawDM struct {
		Messages []map[string]any `json:"messages"`
	}
	if err := json.Unmarshal(rawBody, &rawDM); err != nil {
		t.Fatal(err)
	}
	for _, m := range rawDM.Messages {
		if m["lid"] == origLID {
			if _, present := m["revision_key"]; present {
				t.Fatalf("unedited DM JSON unexpectedly included revision_key: %v", m)
			}
		}
	}

	// Rev 1 text-only edit with explicit empty base_revision_key "" emits "<lid>/" on both sides.
	if status, body := editMessageHTTP(t, bobSrv, ControlAction{
		Conv: conv, ID: origID, Dir: "out", Text: "rev one text",
		BaseRev: int64PtrUI(0), BaseRevisionKey: strPtrUI(""),
	}); status != http.StatusOK {
		t.Fatalf("rev 1 text-only edit with empty base_revision_key: status=%d body=%s", status, body)
	}
	bobR1 := waitDMMessage(t, bobSrv, conv, origLID, func(m DMMessage) bool {
		return m.Revision == 1 && m.Text == "rev one text"
	}, "bob rev 1")
	aliceR1 := waitDMMessage(t, aliceSrv, conv, origLID, func(m DMMessage) bool {
		return m.Revision == 1 && m.Text == "rev one text"
	}, "alice rev 1")
	r1Win, r1File, ok := strings.Cut(bobR1.RevisionKey, "/")
	if !ok || !protocol.ValidID(r1Win) || r1File != "" || bobR1.RevisionKey != aliceR1.RevisionKey {
		t.Fatalf("rev 1 text-only revision_key mismatch: bob=%q alice=%q", bobR1.RevisionKey, aliceR1.RevisionKey)
	}

	// Rev 2 file edit with exact base_revision_key emits "<lid2>/<lid2>" and leaks no file hashes.
	v2Content := "v2-bytes-exact"
	sV2 := stageUploadHTTP(t, bobSrv, "v2.txt", v2Content)
	v2Path, _ := stagedPathOf(bobLive, sV2)
	specsV2 := []EditAttachment{{File: sV2}}
	if status, body := editMessageHTTP(t, bobSrv, ControlAction{
		Conv: conv, ID: origID, Dir: "out", Text: "rev two file", Files: &specsV2,
		BaseRev: int64PtrUI(1), BaseRevisionKey: strPtrUI(bobR1.RevisionKey),
	}); status != http.StatusOK {
		t.Fatalf("rev 2 file edit: status=%d body=%s", status, body)
	}
	if stagedCount(bobLive) != 0 || fileExists(v2Path) {
		t.Fatalf("rev 2 staged file leaked (count=%d exists=%v)", stagedCount(bobLive), fileExists(v2Path))
	}
	bobR2 := waitDMMessage(t, bobSrv, conv, origLID, func(m DMMessage) bool {
		return m.Revision == 2 && m.Text == "rev two file"
	}, "bob rev 2")
	aliceR2 := waitDMMessage(t, aliceSrv, conv, origLID, func(m DMMessage) bool {
		return m.Revision == 2 && m.Text == "rev two file"
	}, "alice rev 2")
	r2Win, r2File, ok := strings.Cut(bobR2.RevisionKey, "/")
	if !ok || !protocol.ValidID(r2Win) || r2Win != r2File || bobR2.RevisionKey != aliceR2.RevisionKey {
		t.Fatalf("rev 2 file revision_key mismatch: bob=%q alice=%q", bobR2.RevisionKey, aliceR2.RevisionKey)
	}
	resp2 := do(t, bobSrv, http.MethodGet, "/api/dm?id="+url.QueryEscape(conv), "", authed(bobSrv, nil))
	rawBody2, _ := io.ReadAll(resp2.Body)
	if strings.Contains(string(rawBody2), sha256HexUI(v2Content)) {
		t.Fatalf("GET /api/dm JSON leaked attachment sha256 hash")
	}

	// Stale base_revision_key with MATCHING base_rev=2 MUST reject (409) and clean up its staged file.
	sStale := stageUploadHTTP(t, bobSrv, "stale-key.txt", "stale-key-bytes")
	stalePath, ok := stagedPathOf(bobLive, sStale)
	if !ok || !fileExists(stalePath) {
		t.Fatal("stale-key staged file missing before request")
	}
	specsStale := []EditAttachment{{Keep: intPtrUI(0)}, {File: sStale}}
	status, body := editMessageHTTP(t, bobSrv, ControlAction{
		Conv: conv, ID: origID, Dir: "out", Text: "stale key overwrite", Files: &specsStale,
		BaseRev: int64PtrUI(2), BaseRevisionKey: strPtrUI(bobR1.RevisionKey),
	})
	if status != http.StatusConflict || !strings.Contains(strings.ToLower(body), "edited elsewhere") {
		t.Fatalf("stale base_revision_key edit: status=%d body=%s, want 409 edited elsewhere", status, body)
	}
	if stagedCount(bobLive) != 0 || fileExists(stalePath) {
		t.Fatalf("stale base_revision_key edit leaked staged file (count=%d exists=%v)", stagedCount(bobLive), fileExists(stalePath))
	}

	// Malformed base_revision_key with MATCHING base_rev=2 MUST reject (409) and clean up its staged file.
	sBad := stageUploadHTTP(t, bobSrv, "bad-key.txt", "bad-key-bytes")
	badPath, ok := stagedPathOf(bobLive, sBad)
	if !ok || !fileExists(badPath) {
		t.Fatal("bad-key staged file missing before request")
	}
	specsBad := []EditAttachment{{File: sBad}}
	status, body = editMessageHTTP(t, bobSrv, ControlAction{
		Conv: conv, ID: origID, Dir: "out", Text: "bad key overwrite", Files: &specsBad,
		BaseRev: int64PtrUI(2), BaseRevisionKey: strPtrUI("not-a-valid-key"),
	})
	if status != http.StatusConflict {
		t.Fatalf("malformed base_revision_key edit: status=%d body=%s, want 409", status, body)
	}
	if stagedCount(bobLive) != 0 || fileExists(badPath) {
		t.Fatalf("malformed base_revision_key edit leaked staged file (count=%d exists=%v)", stagedCount(bobLive), fileExists(badPath))
	}

	// Verify message remained untouched at rev 2 after both refusals.
	bobStillR2 := waitDMMessage(t, bobSrv, conv, origLID, func(m DMMessage) bool {
		return m.Revision == 2
	}, "bob unchanged at rev 2")
	if bobStillR2.RevisionKey != bobR2.RevisionKey || bobStillR2.Text != "rev two file" {
		t.Fatalf("refused edits mutated message: %+v", bobStillR2)
	}
	assertFilesAndDownloads(t, "bob still rev 2", bobSrv, bobStillR2, []string{"v2.txt"}, []string{v2Content})

	// Older skin compatibility: omitting base_revision_key with valid base_rev=2 succeeds.
	sCompat := stageUploadHTTP(t, bobSrv, "compat.txt", "compat-bytes")
	compatPath, _ := stagedPathOf(bobLive, sCompat)
	specsCompat := []EditAttachment{{File: sCompat}}
	if status, body := editMessageHTTP(t, bobSrv, ControlAction{
		Conv: conv, ID: origID, Dir: "out", Text: "rev three omitted key", Files: &specsCompat,
		BaseRev: int64PtrUI(2),
	}); status != http.StatusOK {
		t.Fatalf("omitted base_revision_key edit failed: status=%d body=%s", status, body)
	}
	if stagedCount(bobLive) != 0 || fileExists(compatPath) {
		t.Fatalf("omitted-key edit leaked staged file (count=%d exists=%v)", stagedCount(bobLive), fileExists(compatPath))
	}
	bobR3 := waitDMMessage(t, bobSrv, conv, origLID, func(m DMMessage) bool {
		return m.Revision == 3 && m.Text == "rev three omitted key"
	}, "bob rev 3")
	aliceR3 := waitDMMessage(t, aliceSrv, conv, origLID, func(m DMMessage) bool {
		return m.Revision == 3 && m.Text == "rev three omitted key"
	}, "alice rev 3")
	if bobR3.RevisionKey == "" || bobR3.RevisionKey == bobR2.RevisionKey || bobR3.RevisionKey != aliceR3.RevisionKey {
		t.Fatalf("rev 3 revision_key mismatch: bob=%q alice=%q", bobR3.RevisionKey, aliceR3.RevisionKey)
	}
	assertFilesAndDownloads(t, "alice rev 3", aliceSrv, aliceR3, []string{"compat.txt"}, []string{"compat-bytes"})

	// Retry with current exact base_revision_key succeeds and cleans up staged file.
	sRetry := stageUploadHTTP(t, bobSrv, "retry-key.txt", "retry-key-bytes")
	retryPath, _ := stagedPathOf(bobLive, sRetry)
	specsRetry := []EditAttachment{{File: sRetry}}
	if status, body := editMessageHTTP(t, bobSrv, ControlAction{
		Conv: conv, ID: origID, Dir: "out", Text: "rev four exact key", Files: &specsRetry,
		BaseRev: int64PtrUI(3), BaseRevisionKey: strPtrUI(bobR3.RevisionKey),
	}); status != http.StatusOK {
		t.Fatalf("retry exact base_revision_key edit failed: status=%d body=%s", status, body)
	}
	if stagedCount(bobLive) != 0 || fileExists(retryPath) {
		t.Fatalf("retry exact-key edit leaked staged file (count=%d exists=%v)", stagedCount(bobLive), fileExists(retryPath))
	}
	bobR4 := waitDMMessage(t, bobSrv, conv, origLID, func(m DMMessage) bool {
		return m.Revision == 4 && m.Text == "rev four exact key"
	}, "bob rev 4")
	aliceR4 := waitDMMessage(t, aliceSrv, conv, origLID, func(m DMMessage) bool {
		return m.Revision == 4 && m.Text == "rev four exact key"
	}, "alice rev 4")
	if bobR4.RevisionKey == "" || bobR4.RevisionKey == bobR3.RevisionKey || bobR4.RevisionKey != aliceR4.RevisionKey {
		t.Fatalf("rev 4 revision_key mismatch: bob=%q alice=%q", bobR4.RevisionKey, aliceR4.RevisionKey)
	}
	assertFilesAndDownloads(t, "alice rev 4", aliceSrv, aliceR4, []string{"retry-key.txt"}, []string{"retry-key-bytes"})
}
