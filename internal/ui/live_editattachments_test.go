package ui

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/misunders2d/agentnet/internal/client"
	"github.com/misunders2d/agentnet/internal/protocol"
)

func newLiveHTTPServer(t *testing.T, live *Live) *httptest.Server {
	t.Helper()
	var s *Server
	ts := httptest.NewUnstartedServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		s.Handler().ServeHTTP(w, r)
	}))
	ts.Start()
	s = New(live, strings.TrimPrefix(ts.URL, "http://"), testToken)
	t.Cleanup(ts.Close)
	return ts
}

func stageUploadHTTP(t *testing.T, ts *httptest.Server, name, content string) string {
	t.Helper()
	hdr := authed(ts, map[string]string{
		"Origin":         ts.URL,
		"Sec-Fetch-Site": "same-origin",
		"Content-Type":   "application/octet-stream",
	})
	resp := do(t, ts, http.MethodPost, "/api/upload?name="+url.QueryEscape(name), content, hdr)
	body, err := io.ReadAll(resp.Body)
	if err != nil {
		t.Fatal(err)
	}
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("POST /api/upload %q: status %d: %s", name, resp.StatusCode, body)
	}
	var out struct {
		ID string `json:"id"`
	}
	if err := json.Unmarshal(body, &out); err != nil || out.ID == "" {
		t.Fatalf("POST /api/upload %q: bad response %q: %v", name, body, err)
	}
	return out.ID
}

func sendDMHTTP(t *testing.T, ts *httptest.Server, draft DMDraft) Sent {
	t.Helper()
	raw, err := json.Marshal(draft)
	if err != nil {
		t.Fatal(err)
	}
	resp := do(t, ts, http.MethodPost, "/api/dm/send", string(raw), post(ts))
	body, err := io.ReadAll(resp.Body)
	if err != nil {
		t.Fatal(err)
	}
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("POST /api/dm/send: status %d: %s", resp.StatusCode, body)
	}
	var sent Sent
	if err := json.Unmarshal(body, &sent); err != nil {
		t.Fatalf("POST /api/dm/send: bad json %q: %v", body, err)
	}
	return sent
}

func editMessageHTTP(t *testing.T, ts *httptest.Server, action ControlAction) (int, string) {
	t.Helper()
	raw, err := json.Marshal(action)
	if err != nil {
		t.Fatal(err)
	}
	resp := do(t, ts, http.MethodPost, "/api/message/edit", string(raw), post(ts))
	body, err := io.ReadAll(resp.Body)
	if err != nil {
		t.Fatal(err)
	}
	return resp.StatusCode, strings.TrimSpace(string(body))
}

func tryGetDMHTTP(t *testing.T, ts *httptest.Server, conv string) (DMThread, int) {
	t.Helper()
	resp := do(t, ts, http.MethodGet, "/api/dm?id="+url.QueryEscape(conv), "", authed(ts, nil))
	body, err := io.ReadAll(resp.Body)
	if err != nil {
		t.Fatal(err)
	}
	if resp.StatusCode != http.StatusOK {
		return DMThread{}, resp.StatusCode
	}
	var dm DMThread
	if err := json.Unmarshal(body, &dm); err != nil {
		t.Fatalf("GET /api/dm: bad json %q: %v", body, err)
	}
	return dm, resp.StatusCode
}

func downloadFileHTTP(t *testing.T, ts *httptest.Server, msgID, dir string, index int) (int, string) {
	t.Helper()
	path := "/api/files/" + url.PathEscape(msgID) + "/" + itoa(index) + "?dir=" + url.QueryEscape(dir)
	resp := do(t, ts, http.MethodGet, path, "", authed(ts, nil))
	body, err := io.ReadAll(resp.Body)
	if err != nil {
		t.Fatal(err)
	}
	return resp.StatusCode, string(body)
}

func itoa(n int) string {
	b, _ := json.Marshal(n)
	return string(b)
}

func intPtrUI(v int) *int       { return &v }
func int64PtrUI(v int64) *int64 { return &v }

func stagedPathOf(l *Live, id string) (string, bool) {
	l.staged.mu.Lock()
	defer l.staged.mu.Unlock()
	f, ok := l.staged.files[id]
	return f.path, ok
}

func stagedCount(l *Live) int {
	l.staged.mu.Lock()
	defer l.staged.mu.Unlock()
	return len(l.staged.files)
}

func fileExists(path string) bool {
	_, err := os.Stat(path)
	return err == nil
}

func attachmentNames(atts []FileView) []string {
	out := make([]string, len(atts))
	for i, a := range atts {
		out[i] = a.Name
	}
	return out
}

func waitDMMessage(t *testing.T, ts *httptest.Server, conv, lid string, check func(DMMessage) bool, desc string) DMMessage {
	t.Helper()
	deadline := time.Now().Add(20 * time.Second)
	var last DMMessage
	var found bool
	var lastStatus int
	for {
		dm, status := tryGetDMHTTP(t, ts, conv)
		lastStatus = status
		found = false
		if status == http.StatusOK {
			for _, m := range dm.Messages {
				if m.LID == lid || m.ID == lid {
					last = m
					found = true
					if check(m) {
						return m
					}
				}
			}
		}
		if time.Now().After(deadline) {
			t.Fatalf("timed out waiting for %s (status=%d found=%v last=%+v)", desc, lastStatus, found, last)
		}
		time.Sleep(40 * time.Millisecond)
	}
}

func twoClientEditWorld(t *testing.T) (alice, bob *client.Agent, aliceLive, bobLive *Live, aliceSrv, bobSrv *httptest.Server, conv string) {
	t.Helper()
	alice, bob, bobLive, _ = liveWorldHub(t)
	ctx, cancel := context.WithTimeout(context.Background(), 60*time.Second)
	defer cancel()
	for _, a := range []*client.Agent{alice, bob} {
		if _, err := a.CreatePerson(ctx, "Person of "+a.Address); err != nil {
			t.Fatal(err)
		}
	}
	runDaemon(t, alice)
	aliceLive = NewLive(alice)
	for deadline := time.Now().Add(20 * time.Second); conv == ""; time.Sleep(50 * time.Millisecond) {
		c, err := bob.CreateDM(ctx, alice.Address)
		if err == nil {
			conv = c
		} else if time.Now().After(deadline) {
			t.Fatalf("create DM: %v", err)
		}
	}
	bobSrv = newLiveHTTPServer(t, bobLive)
	aliceSrv = newLiveHTTPServer(t, aliceLive)
	return alice, bob, aliceLive, bobLive, aliceSrv, bobSrv, conv
}

func assertFilesAndDownloads(t *testing.T, label string, ts *httptest.Server, msg DMMessage, wantNames, wantBodies []string) {
	t.Helper()
	if got := attachmentNames(msg.Attachments); !slices.Equal(got, wantNames) {
		t.Fatalf("%s: attachment names = %v, want %v", label, got, wantNames)
	}
	for i, wantBody := range wantBodies {
		if msg.Attachments[i].Index != i {
			t.Fatalf("%s: slot %d has Index=%d", label, i, msg.Attachments[i].Index)
		}
		if msg.Attachments[i].Size != int64(len(wantBody)) {
			t.Fatalf("%s: slot %d size = %d, want %d", label, i, msg.Attachments[i].Size, len(wantBody))
		}
		status, gotBody := downloadFileHTTP(t, ts, msg.ID, msg.Dir, i)
		if status != http.StatusOK || gotBody != wantBody {
			t.Fatalf("%s: download slot %d (%s): status=%d body=%q, want 200 %q", label, i, wantNames[i], status, gotBody, wantBody)
		}
	}
	// One past the end must not download.
	if status, _ := downloadFileHTTP(t, ts, msg.ID, msg.Dir, len(wantBodies)); status == http.StatusOK {
		t.Fatalf("%s: removed/out-of-range slot %d unexpectedly downloaded", label, len(wantBodies))
	}
}

// End-to-end native host wiring (MEL-913): production POST /api/upload +
// POST /api/message/edit + GET /api/dm + GET /api/files across two live clients.
func TestLiveEditAttachmentsHostHTTPFlow(t *testing.T) {
	_, _, _, bobLive, aliceSrv, bobSrv, conv := twoClientEditWorld(t)

	sA := stageUploadHTTP(t, bobSrv, "a.txt", "alpha-1111")
	sB := stageUploadHTTP(t, bobSrv, "b.txt", "bravo-2222")
	sent := sendDMHTTP(t, bobSrv, DMDraft{Conv: conv, Body: "initial caption", Files: []string{sA, sB}})
	sent = storedSend(t, bobLive, conv, sent)
	origID, origLID := sent.ID, sent.LID

	bobOrig := waitDMMessage(t, bobSrv, conv, origLID, func(m DMMessage) bool {
		return m.ID == origID && len(m.Attachments) == 2
	}, "bob initial message")
	aliceOrig := waitDMMessage(t, aliceSrv, conv, origLID, func(m DMMessage) bool {
		return len(m.Attachments) == 2 && m.Body == "initial caption"
	}, "alice initial message")
	aliceOrigID := aliceOrig.ID
	assertFilesAndDownloads(t, "bob initial", bobSrv, bobOrig, []string{"a.txt", "b.txt"}, []string{"alpha-1111", "bravo-2222"})
	assertFilesAndDownloads(t, "alice initial", aliceSrv, aliceOrig, []string{"a.txt", "b.txt"}, []string{"alpha-1111", "bravo-2222"})

	// 1. Replace slot 0 with same-name, same-size, different bytes; keep slot 1.
	sReplace := stageUploadHTTP(t, bobSrv, "a.txt", "ALPHA-9999")
	replacePath, ok := stagedPathOf(bobLive, sReplace)
	if !ok || !fileExists(replacePath) {
		t.Fatal("staged replacement file missing before edit")
	}
	specs1 := []EditAttachment{{File: sReplace}, {Keep: intPtrUI(1)}}
	status, body := editMessageHTTP(t, bobSrv, ControlAction{
		Conv:    conv,
		ID:      origID,
		Dir:     "out",
		Text:    "replaced same-name",
		Files:   &specs1,
		BaseRev: int64PtrUI(0),
	})
	if status != http.StatusOK {
		t.Fatalf("rev 1 edit failed: status=%d body=%s", status, body)
	}
	if stagedCount(bobLive) != 0 || fileExists(replacePath) {
		t.Fatalf("consumed staged file not cleaned up (count=%d exists=%v)", stagedCount(bobLive), fileExists(replacePath))
	}

	bobRev1 := waitDMMessage(t, bobSrv, conv, origLID, func(m DMMessage) bool {
		return m.Edited && m.Revision == 1 && m.Text == "replaced same-name"
	}, "bob rev 1")
	aliceRev1 := waitDMMessage(t, aliceSrv, conv, origLID, func(m DMMessage) bool {
		return m.Edited && m.Revision == 1 && m.Text == "replaced same-name"
	}, "alice rev 1")
	if bobRev1.ID != origID || aliceRev1.ID != aliceOrigID {
		t.Fatalf("rev 1 changed message id: bob=%s/%s alice=%s/%s", bobRev1.ID, origID, aliceRev1.ID, aliceOrigID)
	}
	assertFilesAndDownloads(t, "bob rev 1", bobSrv, bobRev1, []string{"a.txt", "b.txt"}, []string{"ALPHA-9999", "bravo-2222"})
	assertFilesAndDownloads(t, "alice rev 1", aliceSrv, aliceRev1, []string{"a.txt", "b.txt"}, []string{"ALPHA-9999", "bravo-2222"})

	// 2. Add, remove, and reorder multiple items: [c.txt (new), a.txt (kept 0), d.txt (new)], dropping b.txt.
	sC := stageUploadHTTP(t, bobSrv, "c.txt", "charlie-3")
	sD := stageUploadHTTP(t, bobSrv, "d.txt", "delta-444")
	specs2 := []EditAttachment{{File: sC}, {Keep: intPtrUI(0)}, {File: sD}}
	status, body = editMessageHTTP(t, bobSrv, ControlAction{
		Conv:    conv,
		ID:      origID,
		Dir:     "out",
		Text:    "reordered multi",
		Files:   &specs2,
		BaseRev: int64PtrUI(1),
	})
	if status != http.StatusOK {
		t.Fatalf("rev 2 edit failed: status=%d body=%s", status, body)
	}
	if stagedCount(bobLive) != 0 {
		t.Fatalf("rev 2 left %d staged files", stagedCount(bobLive))
	}

	bobRev2 := waitDMMessage(t, bobSrv, conv, origLID, func(m DMMessage) bool {
		return m.Revision == 2 && m.Text == "reordered multi"
	}, "bob rev 2")
	aliceRev2 := waitDMMessage(t, aliceSrv, conv, origLID, func(m DMMessage) bool {
		return m.Revision == 2 && m.Text == "reordered multi"
	}, "alice rev 2")
	if bobRev2.ID != origID || aliceRev2.ID != aliceOrigID {
		t.Fatalf("rev 2 changed message id: bob=%s/%s alice=%s/%s", bobRev2.ID, origID, aliceRev2.ID, aliceOrigID)
	}
	assertFilesAndDownloads(t, "bob rev 2", bobSrv, bobRev2, []string{"c.txt", "a.txt", "d.txt"}, []string{"charlie-3", "ALPHA-9999", "delta-444"})
	assertFilesAndDownloads(t, "alice rev 2", aliceSrv, aliceRev2, []string{"c.txt", "a.txt", "d.txt"}, []string{"charlie-3", "ALPHA-9999", "delta-444"})

	// 3. Remove last caption via explicit keep: empty text with omitted files must fail,
	// while explicit files=[{keep: 1}] keeps a.txt and clears caption text.
	if status, _ = editMessageHTTP(t, bobSrv, ControlAction{
		Conv:    conv,
		ID:      origID,
		Dir:     "out",
		Text:    "",
		BaseRev: int64PtrUI(2),
	}); status != http.StatusConflict {
		t.Fatalf("blank text without explicit files: status=%d, want %d", status, http.StatusConflict)
	}
	specs3 := []EditAttachment{{Keep: intPtrUI(1)}}
	status, body = editMessageHTTP(t, bobSrv, ControlAction{
		Conv:    conv,
		ID:      origID,
		Dir:     "out",
		Text:    "",
		Files:   &specs3,
		BaseRev: int64PtrUI(2),
	})
	if status != http.StatusOK {
		t.Fatalf("rev 3 caption-removal edit failed: status=%d body=%s", status, body)
	}
	bobRev3 := waitDMMessage(t, bobSrv, conv, origLID, func(m DMMessage) bool {
		return m.Revision == 3 && m.Text == "" && len(m.Attachments) == 1
	}, "bob rev 3")
	aliceRev3 := waitDMMessage(t, aliceSrv, conv, origLID, func(m DMMessage) bool {
		return m.Revision == 3 && m.Text == "" && len(m.Attachments) == 1
	}, "alice rev 3")
	if bobRev3.ID != origID || aliceRev3.ID != aliceOrigID {
		t.Fatalf("rev 3 changed message id: bob=%s/%s alice=%s/%s", bobRev3.ID, origID, aliceRev3.ID, aliceOrigID)
	}
	assertFilesAndDownloads(t, "bob rev 3", bobSrv, bobRev3, []string{"a.txt"}, []string{"ALPHA-9999"})
	assertFilesAndDownloads(t, "alice rev 3", aliceSrv, aliceRev3, []string{"a.txt"}, []string{"ALPHA-9999"})

	// 4. Explicit empty files=[] clears all attachments when text is present.
	empty := []EditAttachment{}
	status, body = editMessageHTTP(t, bobSrv, ControlAction{
		Conv:    conv,
		ID:      origID,
		Dir:     "out",
		Text:    "text only now",
		Files:   &empty,
		BaseRev: int64PtrUI(3),
	})
	if status != http.StatusOK {
		t.Fatalf("rev 4 clear-all edit failed: status=%d body=%s", status, body)
	}
	bobRev4 := waitDMMessage(t, bobSrv, conv, origLID, func(m DMMessage) bool {
		return m.Revision == 4 && m.Text == "text only now" && len(m.Attachments) == 0
	}, "bob rev 4")
	aliceRev4 := waitDMMessage(t, aliceSrv, conv, origLID, func(m DMMessage) bool {
		return m.Revision == 4 && m.Text == "text only now" && len(m.Attachments) == 0
	}, "alice rev 4")
	if bobRev4.ID != origID || aliceRev4.ID != aliceOrigID {
		t.Fatalf("rev 4 changed message id: bob=%s/%s alice=%s/%s", bobRev4.ID, origID, aliceRev4.ID, aliceOrigID)
	}
	assertFilesAndDownloads(t, "bob rev 4", bobSrv, bobRev4, []string{}, []string{})
	assertFilesAndDownloads(t, "alice rev 4", aliceSrv, aliceRev4, []string{}, []string{})
}

// Validation failures, stale base_rev, and staged-file cleanup must fail safely
// without mutating the message or leaking staged files, and permit clean retry.
func TestLiveEditAttachmentsFailuresAndStagingCleanup(t *testing.T) {
	_, _, _, bobLive, aliceSrv, bobSrv, conv := twoClientEditWorld(t)

	sOrig := stageUploadHTTP(t, bobSrv, "orig.txt", "orig-bytes")
	sent := sendDMHTTP(t, bobSrv, DMDraft{Conv: conv, Body: "start", Files: []string{sOrig}})
	sent = storedSend(t, bobLive, conv, sent)
	origID, origLID := sent.ID, sent.LID

	aliceOrig := waitDMMessage(t, aliceSrv, conv, origLID, func(m DMMessage) bool {
		return len(m.Attachments) == 1 && m.Body == "start"
	}, "alice initial message")
	aliceOrigID := aliceOrig.ID

	// Empty text + empty files=[] must fail safely.
	empty := []EditAttachment{}
	for _, blank := range []string{"", "   ", "\u200b\u3000"} {
		if status, _ := editMessageHTTP(t, bobSrv, ControlAction{
			Conv: conv, ID: origID, Dir: "out", Text: blank, Files: &empty, BaseRev: int64PtrUI(0),
		}); status != http.StatusConflict {
			t.Fatalf("empty text %q with files=[]: status=%d, want %d", blank, status, http.StatusConflict)
		}
	}

	// Malformed attachment slots carrying staged files must refuse AND clean up
	// every named staged file (in-memory handle and temp file on disk).
	malformedCases := []struct {
		name  string
		build func(stagedID string) []EditAttachment
	}{
		{
			name:  "empty slot",
			build: func(id string) []EditAttachment { return []EditAttachment{{File: id}, {}} },
		},
		{
			name:  "both keep and file",
			build: func(id string) []EditAttachment { return []EditAttachment{{Keep: intPtrUI(0), File: id}} },
		},
		{
			name:  "negative keep index",
			build: func(id string) []EditAttachment { return []EditAttachment{{File: id}, {Keep: intPtrUI(-1)}} },
		},
		{
			name: "more than 8 attachments",
			build: func(id string) []EditAttachment {
				out := make([]EditAttachment, 9)
				out[0] = EditAttachment{File: id}
				for i := 1; i < len(out); i++ {
					out[i] = EditAttachment{Keep: intPtrUI(0)}
				}
				return out
			},
		},
		{
			name:  "out-of-range keep index",
			build: func(id string) []EditAttachment { return []EditAttachment{{File: id}, {Keep: intPtrUI(5)}} },
		},
		{
			name:  "missing sibling staged id",
			build: func(id string) []EditAttachment { return []EditAttachment{{File: id}, {File: "missing-staged-id"}} },
		},
		{
			name:  "duplicate staged id in one edit",
			build: func(id string) []EditAttachment { return []EditAttachment{{File: id}, {File: id}} },
		},
	}
	for _, tc := range malformedCases {
		id := stageUploadHTTP(t, bobSrv, "bad.txt", "should-clean-up")
		path, ok := stagedPathOf(bobLive, id)
		if !ok || !fileExists(path) {
			t.Fatalf("%s: staged file missing before request", tc.name)
		}
		specs := tc.build(id)
		status, body := editMessageHTTP(t, bobSrv, ControlAction{
			Conv: conv, ID: origID, Dir: "out", Text: "bad", Files: &specs, BaseRev: int64PtrUI(0),
		})
		if status != http.StatusConflict {
			t.Fatalf("%s: status=%d body=%s, want %d", tc.name, status, body, http.StatusConflict)
		}
		if _, stillStaged := stagedPathOf(bobLive, id); stillStaged || fileExists(path) {
			t.Fatalf("%s: staged file leaked (stillStaged=%v fileExists=%v)", tc.name, stillStaged, fileExists(path))
		}
		// Reusing the cleaned-up staged id must also fail safely.
		reuse := []EditAttachment{{File: id}}
		if status, _ := editMessageHTTP(t, bobSrv, ControlAction{
			Conv: conv, ID: origID, Dir: "out", Text: "reuse", Files: &reuse, BaseRev: int64PtrUI(0),
		}); status != http.StatusConflict {
			t.Fatalf("%s: reusing cleaned staged id returned status=%d, want %d", tc.name, status, http.StatusConflict)
		}
	}

	// Unknown message id carrying a staged file must return 404 and clean up the staged file.
	sUnknown := stageUploadHTTP(t, bobSrv, "unknown.txt", "orphan-bytes")
	unknownPath, ok := stagedPathOf(bobLive, sUnknown)
	if !ok || !fileExists(unknownPath) {
		t.Fatal("unknown-id staged file missing before request")
	}
	specsUnknown := []EditAttachment{{File: sUnknown}}
	if status, body := editMessageHTTP(t, bobSrv, ControlAction{
		Conv: conv, ID: protocol.NewID(), Dir: "out", Text: "nope", Files: &specsUnknown,
	}); status != http.StatusNotFound {
		t.Fatalf("unknown message id edit: status=%d body=%s, want %d", status, body, http.StatusNotFound)
	}
	if stagedCount(bobLive) != 0 || fileExists(unknownPath) {
		t.Fatalf("unknown-id edit leaked staged file (count=%d exists=%v)", stagedCount(bobLive), fileExists(unknownPath))
	}

	// Confirm none of the refused edits mutated the original message.
	bobStillOrig := waitDMMessage(t, bobSrv, conv, origLID, func(m DMMessage) bool {
		return m.ID == origID
	}, "bob unchanged after failures")
	if bobStillOrig.Edited || bobStillOrig.Revision != 0 || bobStillOrig.Body != "start" {
		t.Fatalf("refused edits mutated message: %+v", bobStillOrig)
	}
	assertFilesAndDownloads(t, "bob unchanged", bobSrv, bobStillOrig, []string{"orig.txt"}, []string{"orig-bytes"})

	// Valid rev 1 edit consumes its staged file; reusing that consumed id fails.
	sV1 := stageUploadHTTP(t, bobSrv, "v1.txt", "v1-bytes")
	v1Path, _ := stagedPathOf(bobLive, sV1)
	specsV1 := []EditAttachment{{File: sV1}}
	if status, body := editMessageHTTP(t, bobSrv, ControlAction{
		Conv: conv, ID: origID, Dir: "out", Text: "rev one", Files: &specsV1, BaseRev: int64PtrUI(0),
	}); status != http.StatusOK {
		t.Fatalf("rev 1 edit failed: status=%d body=%s", status, body)
	}
	if stagedCount(bobLive) != 0 || fileExists(v1Path) {
		t.Fatalf("rev 1 staged file not cleaned up (count=%d exists=%v)", stagedCount(bobLive), fileExists(v1Path))
	}
	if status, _ := editMessageHTTP(t, bobSrv, ControlAction{
		Conv: conv, ID: origID, Dir: "out", Text: "reuse consumed", Files: &specsV1, BaseRev: int64PtrUI(1),
	}); status != http.StatusConflict {
		t.Fatalf("reusing consumed staged id: status=%d, want %d", status, http.StatusConflict)
	}

	// Stale base_rev (0 when message is now rev 1) fails safely and cleans up its staged file.
	sStale := stageUploadHTTP(t, bobSrv, "stale.txt", "stale-bytes")
	stalePath, ok := stagedPathOf(bobLive, sStale)
	if !ok || !fileExists(stalePath) {
		t.Fatal("stale staged file missing before request")
	}
	specsStale := []EditAttachment{{File: sStale}}
	status, body := editMessageHTTP(t, bobSrv, ControlAction{
		Conv: conv, ID: origID, Dir: "out", Text: "stale overwrite", Files: &specsStale, BaseRev: int64PtrUI(0),
	})
	if status != http.StatusConflict {
		t.Fatalf("stale base_rev edit: status=%d body=%s, want %d", status, body, http.StatusConflict)
	}
	if stagedCount(bobLive) != 0 || fileExists(stalePath) {
		t.Fatalf("stale edit leaked staged file (count=%d exists=%v)", stagedCount(bobLive), fileExists(stalePath))
	}

	// Re-stage a fresh file and retry with current base_rev=1: must succeed cleanly.
	sRetry := stageUploadHTTP(t, bobSrv, "retry.txt", "retry-ok-bytes")
	retryPath, _ := stagedPathOf(bobLive, sRetry)
	specsRetry := []EditAttachment{{File: sRetry}}
	if status, body := editMessageHTTP(t, bobSrv, ControlAction{
		Conv: conv, ID: origID, Dir: "out", Text: "retried ok", Files: &specsRetry, BaseRev: int64PtrUI(1),
	}); status != http.StatusOK {
		t.Fatalf("retry edit failed: status=%d body=%s", status, body)
	}
	if stagedCount(bobLive) != 0 || fileExists(retryPath) {
		t.Fatalf("retry staged file not cleaned up (count=%d exists=%v)", stagedCount(bobLive), fileExists(retryPath))
	}

	bobFinal := waitDMMessage(t, bobSrv, conv, origLID, func(m DMMessage) bool {
		return m.Revision == 2 && m.Text == "retried ok"
	}, "bob rev 2 after retry")
	aliceFinal := waitDMMessage(t, aliceSrv, conv, origLID, func(m DMMessage) bool {
		return m.Revision == 2 && m.Text == "retried ok"
	}, "alice rev 2 after retry")
	if bobFinal.ID != origID || aliceFinal.ID != aliceOrigID {
		t.Fatalf("id changed after retry: bob=%s/%s alice=%s/%s", bobFinal.ID, origID, aliceFinal.ID, aliceOrigID)
	}
	assertFilesAndDownloads(t, "bob retry", bobSrv, bobFinal, []string{"retry.txt"}, []string{"retry-ok-bytes"})
	assertFilesAndDownloads(t, "alice retry", aliceSrv, aliceFinal, []string{"retry.txt"}, []string{"retry-ok-bytes"})
}

// The host edits attachments in place while a send is queued, then uses the
// stored-message revision checks if the page still names it by its queued ID.
func TestLiveEditAttachmentsQueuedSend(t *testing.T) {
	bob, bobLive, hub, conv, _ := queuedSendWorld(t)
	bobSrv := newLiveHTTPServer(t, bobLive)

	release := make(chan struct{})
	var once sync.Once
	free := func() { once.Do(func() { hub.SetHold(nil); close(release) }) }
	defer free()
	hub.SetHold(func(r *http.Request) {
		if r.Header.Get(protocol.HeaderAgent) == bob.Address && (strings.HasPrefix(r.URL.Path, "/v1/persons/") || r.URL.Path == "/v1/stream") {
			<-release
		}
	})
	bob.NetworkChanged() // end live-list currency so the queued send stays queued on its roster GET

	qID := protocol.NewID()
	s1 := stageUploadHTTP(t, bobSrv, "q1.txt", "q1-old")
	sent := sendDMHTTP(t, bobSrv, DMDraft{ID: qID, Conv: conv, Body: "queued caption", Files: []string{s1}})
	if sent.State != "queued" {
		t.Fatalf("expected queued send, got %+v", sent)
	}
	// The roster hold is after the local dispatch claim. Observe that claim
	// before testing the in-place edit, regardless of when SendDM returned.
	queued := waitDMMessage(t, bobSrv, conv, qID, func(m DMMessage) bool {
		return m.QueuedSend != nil && m.QueuedSend.State == client.ScheduledDispatching
	}, "queued attachment send dispatching")
	if !slices.Equal(attachmentNames(queued.Attachments), []string{"q1.txt"}) {
		t.Fatalf("initial queued row: %+v", queued)
	}

	// Empty text + empty files=[] on a queued row must refuse without changing it.
	empty := []EditAttachment{}
	if status, _ := editMessageHTTP(t, bobSrv, ControlAction{
		Conv: conv, ID: qID, Dir: "out", Text: "", Files: &empty,
	}); status != http.StatusConflict {
		t.Fatalf("queued empty edit: status=%d, want %d", status, http.StatusConflict)
	}

	// Keep q1.txt, append staged q2.txt, and clear caption while still queued.
	s2 := stageUploadHTTP(t, bobSrv, "q2.txt", "q2-new-bytes")
	q2Path, _ := stagedPathOf(bobLive, s2)
	specs := []EditAttachment{{Keep: intPtrUI(0)}, {File: s2}}
	status, body := editMessageHTTP(t, bobSrv, ControlAction{
		Conv: conv, ID: qID, Dir: "out", Text: "", Files: &specs, BaseRev: &queued.Revision,
	})
	if status != http.StatusOK || !strings.Contains(body, `"Edited."`) {
		t.Fatalf("queued attachment edit failed: status=%d body=%s", status, body)
	}
	if stagedCount(bobLive) != 0 || fileExists(q2Path) {
		t.Fatalf("queued edit leaked staged file (count=%d exists=%v)", stagedCount(bobLive), fileExists(q2Path))
	}
	rows := queuedRowsOf(t, bobLive, conv, qID)
	if len(rows) != 1 || rows[0].QueuedSend == nil || rows[0].Body != "" || !slices.Equal(attachmentNames(rows[0].Attachments), []string{"q1.txt", "q2.txt"}) {
		t.Fatalf("edited queued row: %+v", rows)
	}

	// Unblock network and confirm stored message carries the edited attachments and bytes.
	free()
	stored := storedSend(t, bobLive, conv, Sent{LID: qID, ID: qID})
	bobStored := waitDMMessage(t, bobSrv, conv, qID, func(m DMMessage) bool {
		return m.QueuedSend == nil && m.ID == stored.ID && len(m.Attachments) == 2
	}, "bob stored queued message")
	if bobStored.Body != "" || bobStored.Revision != 0 {
		t.Fatalf("edited draft should store as the original with an empty body: %+v", bobStored)
	}
	assertFilesAndDownloads(t, "bob stored queued", bobSrv, bobStored, []string{"q1.txt", "q2.txt"}, []string{"q1-old", "q2-new-bytes"})

	// A page that still shows the queued ID can edit the now-stored original.
	// Its unedited baseline must then conflict with the resulting revision.
	keepSecond := []EditAttachment{{Keep: intPtrUI(1)}}
	action := ControlAction{
		Conv: conv, ID: qID, Dir: "out", Files: &keepSecond,
		BaseRev: &queued.Revision, BaseRevisionKey: &queued.RevisionKey,
	}
	if status, body := editMessageHTTP(t, bobSrv, action); status != http.StatusOK {
		t.Fatalf("attachment edit by queued ID after storage: status=%d body=%s", status, body)
	}
	if status, body := editMessageHTTP(t, bobSrv, action); status != http.StatusConflict || !strings.Contains(body, "edited elsewhere") {
		t.Fatalf("stale edit by queued ID after storage: status=%d body=%s", status, body)
	}
	bobEdited := waitDMMessage(t, bobSrv, conv, qID, func(m DMMessage) bool {
		return m.ID == stored.ID && m.Revision == 1
	}, "bob revised stored queued message")
	assertFilesAndDownloads(t, "bob revised stored queued", bobSrv, bobEdited, []string{"q2.txt"}, []string{"q2-new-bytes"})
}
