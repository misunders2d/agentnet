package hub

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http/httptest"
	"net/url"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/misunders2d/agentnet/internal/drivecontract"
	"github.com/misunders2d/agentnet/internal/protocol"
)

// MEL-892: a relay whose Google login died told nobody until an upload
// failed. These cover finding it from a download or an admin's status read,
// with an empty transfer queue, and never mistaking a passing failure for it.

// remoteAttachment uploads one attachment, waits for it to live only in
// Drive and attaches it to a message so its recipient may download it.
func remoteAttachment(t *testing.T, h *Hub, a, b member) string {
	t.Helper()
	id := a.upload(t, h, b.addr, []byte("synthetic encrypted attachment"))
	awaitAttachmentState(t, h, id, "remote")
	msg := "message-" + id
	if _, err := h.store.db.Exec(`INSERT INTO messages(id,sender,recipient,envelope,state,created_at) VALUES(?,?,?,?,?,?)`, msg, a.addr, b.addr, []byte("ciphertext"), protocol.StateCustody, time.Now().Unix()); err != nil {
		t.Fatal(err)
	}
	if _, err := h.store.db.Exec(`UPDATE blobs SET message_id=? WHERE id=?`, msg, id); err != nil {
		t.Fatal(err)
	}
	return id
}

func adminStorage(t *testing.T, h *Hub, m member) drivecontract.RelayStorageStatus {
	t.Helper()
	code, body := m.call(t, h, "GET", "/v1/storage/attachments", nil)
	if code != 200 {
		t.Fatal(code, string(body))
	}
	var v drivecontract.RelayStorageStatus
	if err := json.Unmarshal(body, &v); err != nil {
		t.Fatal(err)
	}
	return v
}

func driveAlert(h *Hub) string { a, _ := h.attachmentDriveAlert(); return a }

func queuedTransfers(t *testing.T, h *Hub) int {
	t.Helper()
	var n int
	if err := h.store.db.QueryRow(`SELECT count(*) FROM relay_drive_blobs WHERE state!='remote'`).Scan(&n); err != nil {
		t.Fatal(err)
	}
	return n
}

// reconnectAttachmentDrive runs the admin's consent through the callback.
func reconnectAttachmentDrive(t *testing.T, h *Hub, admin member) drivecontract.RelayStorageStatus {
	t.Helper()
	code, body := admin.call(t, h, "POST", "/v1/admin/storage/attachments", []byte(`{"action":"connect"}`))
	if code != 200 {
		t.Fatal(code, string(body))
	}
	var status drivecontract.RelayStorageStatus
	if err := json.Unmarshal(body, &status); err != nil {
		t.Fatal(err)
	}
	if status.ConsentPending == nil || !*status.ConsentPending {
		t.Fatal("a started consent is not reported as pending")
	}
	u, err := url.Parse(status.ConsentURL)
	if err != nil {
		t.Fatal(err)
	}
	if w := serve(h, httptest.NewRequest("GET", attachmentDriveCallback+"?state="+url.QueryEscape(u.Query().Get("state"))+"&code=fixture-code", nil)); w.Code != 200 {
		t.Fatal(w.Code, w.Body.String())
	}
	return adminStorage(t, h, admin)
}

// Google revoked the grant while the cached access token is unexpired: the
// download's 401 forces one refresh, Google refuses it, and admins are told
// at once although nothing waits to upload. Later downloads do not ask Google
// to refresh a dead grant again.
func TestDriveDownload401DeadLoginAlertsWithoutQueue(t *testing.T) {
	p := newRelayDriveProvider(t)
	h, a, b, _ := attachmentDriveHub(t, p, true)
	id := remoteAttachment(t, h, a, b)
	if n := queuedTransfers(t, h); n != 0 {
		t.Fatalf("%d transfers queued", n)
	}
	if got := driveAlert(h); got != "" {
		t.Fatalf("alert before the outage %q", got)
	}
	p.mu.Lock()
	p.rejectAccess, p.revokedRefresh, p.tokenCalls = "fixture-access", true, 0
	p.mu.Unlock()
	if code, body := b.call(t, h, "GET", "/v1/blobs/"+id+"/data", nil); code != 500 {
		t.Fatal("revoked Drive download", code, string(body))
	}
	if got := driveAlert(h); !strings.HasPrefix(got, "reconnect:") {
		t.Fatalf("admin alert after a dead login: %q", got)
	}
	status, err := h.attachmentStorageStatus(t.Context(), true)
	if err != nil {
		t.Fatal(err)
	}
	if status.State != "needs_reconnect" || !status.Connected || status.Notice != attachmentLoginDeadNotice {
		t.Fatalf("status after a dead login: %+v", status)
	}
	if member, _ := h.attachmentStorageStatus(t.Context(), false); member.State != "needs_reconnect" || member.Notice != "" {
		t.Fatalf("member status after a dead login: %+v", member)
	}
	p.mu.Lock()
	refreshes := p.tokenCalls
	p.mu.Unlock()
	if refreshes != 1 {
		t.Fatalf("%d refreshes for one 401", refreshes)
	}
	if code, _ := b.call(t, h, "GET", "/v1/blobs/"+id+"/data", nil); code != 500 {
		t.Fatal("a dead login served a download", code)
	}
	p.mu.Lock()
	refreshes = p.tokenCalls
	p.mu.Unlock()
	if refreshes != 1 {
		t.Fatal("a dead grant was offered to Google again")
	}
	// A wake of the transfer worker (as at startup) must not clear it.
	h.attachmentDrive.signal()
	time.Sleep(50 * time.Millisecond)
	if got := driveAlert(h); !strings.HasPrefix(got, "reconnect:") {
		t.Fatalf("an empty transfer pass cleared the dead-login alert: %q", got)
	}
}

// The same 401 when only the access token went stale: the forced refresh
// works, the download is retried once and succeeds, and nobody is alerted.
func TestDriveDownload401StaleTokenRefreshesAndRetries(t *testing.T) {
	p := newRelayDriveProvider(t)
	h, a, b, _ := attachmentDriveHub(t, p, true)
	id := remoteAttachment(t, h, a, b)
	p.mu.Lock()
	p.rejectAccess, p.refreshedAccess, p.tokenCalls = "fixture-access", "fixture-access-2", 0
	p.mu.Unlock()
	if code, body := b.call(t, h, "GET", "/v1/blobs/"+id+"/data", nil); code != 200 || string(body) != "synthetic encrypted attachment" {
		t.Fatal("download after a stale access token", code, string(body))
	}
	p.mu.Lock()
	refreshes := p.tokenCalls
	p.mu.Unlock()
	if refreshes != 1 {
		t.Fatalf("%d refreshes", refreshes)
	}
	if got := driveAlert(h); got != "" {
		t.Fatalf("a stale token alerted admins: %q", got)
	}
	if status, _ := h.attachmentStorageStatus(t.Context(), true); status.State != "connected" {
		t.Fatalf("state after a stale token %q", status.State)
	}
}

// Rate limits, provider outages and canceled requests during the forced
// refresh are passing failures: the download fails, the login stays alive.
func TestDriveTemporaryRefreshFailureIsNotDeadLogin(t *testing.T) {
	for _, code := range []int{429, 500, 503} {
		t.Run(fmt.Sprintf("HTTP %d", code), func(t *testing.T) {
			p := newRelayDriveProvider(t)
			h, a, b, _ := attachmentDriveHub(t, p, true)
			id := remoteAttachment(t, h, a, b)
			p.mu.Lock()
			p.rejectAccess, p.refreshStatus = "fixture-access", code
			p.mu.Unlock()
			if got, _ := b.call(t, h, "GET", "/v1/blobs/"+id+"/data", nil); got != 500 {
				t.Fatal("download during a refresh outage", got)
			}
			if got := driveAlert(h); got != "" {
				t.Fatalf("HTTP %d alerted a dead login: %q", code, got)
			}
			if status, _ := h.attachmentStorageStatus(t.Context(), true); status.State == "needs_reconnect" {
				t.Fatalf("HTTP %d marked the login dead", code)
			}
			// Google recovers: the same 401 now refreshes and serves.
			p.mu.Lock()
			p.refreshStatus, p.refreshedAccess = 0, "fixture-access-2"
			p.mu.Unlock()
			if got, _ := b.call(t, h, "GET", "/v1/blobs/"+id+"/data", nil); got != 200 {
				t.Fatal("download after the outage", got)
			}
		})
	}
	t.Run("canceled", func(t *testing.T) {
		p := newRelayDriveProvider(t)
		h, _, _, _ := attachmentDriveHub(t, p, true)
		p.mu.Lock()
		p.revokedRefresh = true
		p.mu.Unlock()
		canceled, cancel := context.WithCancel(t.Context())
		cancel()
		if err := h.attachmentRejected(canceled, time.Time{}); err == nil {
			t.Fatal("a canceled forced refresh succeeded")
		}
		if h.attachmentDrive.dead || driveAlert(h) != "" {
			t.Fatal("a canceled request marked the login dead")
		}
	})
}

// Reconnecting starts a new grant: dead state and its alert clear at once,
// the last move of the earlier grant is gone, and a refusal recorded for the
// old grant afterwards does not mark the new one dead.
func TestDriveReconnectStartsNewGrant(t *testing.T) {
	p := newRelayDriveProvider(t)
	h, a, b, _ := attachmentDriveHub(t, p, true)
	id := remoteAttachment(t, h, a, b)
	if status := adminStorage(t, h, a); status.Migration.FinishedAt == 0 || status.Migration.Files != 1 || status.Migration.TotalFiles != 1 {
		t.Fatalf("finished move %+v", status.Migration)
	}
	p.mu.Lock()
	p.rejectAccess, p.revokedRefresh = "fixture-access", true
	p.mu.Unlock()
	b.call(t, h, "GET", "/v1/blobs/"+id+"/data", nil)
	if !strings.HasPrefix(driveAlert(h), "reconnect:") {
		t.Fatal("no dead-login alert")
	}
	old := h.attachmentDrive.grant
	p.mu.Lock()
	p.rejectAccess, p.revokedRefresh, p.refreshedAccess = "", false, ""
	p.mu.Unlock()
	status := reconnectAttachmentDrive(t, h, a)
	if status.State != "connected" || status.ConsentPending == nil || *status.ConsentPending || status.Notice != "" {
		t.Fatalf("status after reconnect %+v", status)
	}
	if status.Migration != (drivecontract.RelayMigration{}) {
		t.Fatalf("an earlier grant's last move survived reconnect: %+v", status.Migration)
	}
	if got := driveAlert(h); got != "" {
		t.Fatalf("alert after reconnect %q", got)
	}
	h.attachmentDrive.tokenMu.Lock()
	h.attachmentLoginDead(old) // a refusal of the earlier grant, arriving late
	h.attachmentDrive.tokenMu.Unlock()
	if h.attachmentDrive.dead || driveAlert(h) != "" {
		t.Fatal("a stale grant's refusal marked the new grant dead")
	}
	if code, _ := b.call(t, h, "GET", "/v1/blobs/"+id+"/data", nil); code != 200 {
		t.Fatal("download after reconnect", code)
	}
}

// An admin opening Storage finds an already-dead login with one bounded
// check, while transfers are paused for a full Drive and nothing is queued;
// reads within the next minute do not ask Google again, and members' reads
// never reach Google.
func TestStorageStatusLiveCheckFindsDeadLogin(t *testing.T) {
	p := newRelayDriveProvider(t)
	h, a, b, _ := attachmentDriveHub(t, p, true)
	h.attachmentDrive.mu.Lock()
	h.attachmentDrive.storageFull = true // transfers paused: the login check stays independent
	h.attachmentDrive.mu.Unlock()
	p.mu.Lock()
	p.rejectAccess, p.revokedRefresh, p.aboutCalls, p.tokenCalls = "fixture-access", true, 0, 0
	p.mu.Unlock()
	if member := adminStorage(t, h, b); member.State == "needs_reconnect" || member.DriveSpace != nil || member.ConsentPending != nil {
		t.Fatalf("a member's read %+v", member)
	}
	p.mu.Lock()
	calls := p.aboutCalls + p.tokenCalls
	p.mu.Unlock()
	if calls != 0 {
		t.Fatal("a member's status read reached Google")
	}
	status := adminStorage(t, h, a)
	if status.State != "needs_reconnect" || status.StorageFull || status.DriveSpace != nil {
		t.Fatalf("admin status with a dead login %+v", status)
	}
	if !strings.HasPrefix(driveAlert(h), "reconnect:") {
		t.Fatal("the live check did not alert admins")
	}
	p.mu.Lock()
	calls = p.aboutCalls + p.tokenCalls
	p.mu.Unlock()
	if calls != 2 { // one rejected quota read, one refused refresh
		t.Fatalf("%d provider calls for one check", calls)
	}
	adminStorage(t, h, a)
	p.mu.Lock()
	again := p.aboutCalls + p.tokenCalls
	p.mu.Unlock()
	if again != calls {
		t.Fatal("a known dead login was checked again")
	}
}

// A healthy login: the check reports Google's quota, runs at most once a
// minute however often the card reads, and a 429 or 5xx is not dead.
func TestStorageStatusLiveCheckHealthyAndBounded(t *testing.T) {
	p := newRelayDriveProvider(t)
	h, a, _, _ := attachmentDriveHub(t, p, true)
	p.mu.Lock()
	p.quota, p.aboutCalls = `{"limit":"16106127360","usage":"1073741824"}`, 0
	p.mu.Unlock()
	status := adminStorage(t, h, a)
	if status.State != "connected" || status.DriveSpace == nil || status.DriveSpace.Used != 1<<30 || status.DriveSpace.Limit != 15<<30 {
		t.Fatalf("healthy status %+v %+v", status, status.DriveSpace)
	}
	for range 20 {
		adminStorage(t, h, a)
	}
	p.mu.Lock()
	about := p.aboutCalls
	p.mu.Unlock()
	if about != 1 {
		t.Fatalf("%d quota reads for 21 status reads in a minute", about)
	}
	// After the interval, a provider outage leaves the login as it was.
	h.attachmentDrive.mu.Lock()
	h.attachmentDrive.checkedAt = time.Now().Add(-2 * attachmentLoginCheckEvery)
	h.attachmentDrive.mu.Unlock()
	p.mu.Lock()
	p.rejectAccess, p.refreshStatus = "fixture-access", 503
	p.mu.Unlock()
	if status = adminStorage(t, h, a); status.State != "connected" || driveAlert(h) != "" {
		t.Fatalf("a refresh outage during the check: %+v alert %q", status, driveAlert(h))
	}
}

// "2 files of 1": an arrival admitted while a pass runs is not in the pass's
// starting total; the done count never passes the total.
func TestDriveMigrationProgressNeverExceedsTotal(t *testing.T) {
	p := newRelayDriveProvider(t)
	p.blocked, p.release = make(chan struct{}, 8), make(chan struct{})
	p.blockPath = "/files"
	h, a, b, _ := attachmentDriveHub(t, p, true)
	first := a.upload(t, h, b.addr, []byte("first encrypted attachment"))
	<-p.blocked // the pass started with a total of one
	second := a.upload(t, h, b.addr, []byte("second encrypted attachment"))
	p.mu.Lock()
	p.blockPath = ""
	p.mu.Unlock()
	close(p.release)
	awaitAttachmentState(t, h, first, "remote")
	awaitAttachmentState(t, h, second, "remote")
	deadline := time.Now().Add(5 * time.Second)
	for {
		m := adminStorage(t, h, a).Migration
		if m.Files > m.TotalFiles || m.Bytes > m.TotalBytes {
			t.Fatalf("progress beyond its total: %+v", m)
		}
		if !m.Running && m.FinishedAt != 0 {
			break
		}
		if time.Now().After(deadline) {
			t.Fatalf("no finished pass: %+v", m)
		}
		time.Sleep(5 * time.Millisecond)
	}
}

// A dead-login alert survives a relay restart: the startup transfer pass,
// which proves nothing about the login, must not clear it.
func TestDriveDeadLoginAlertSurvivesRestart(t *testing.T) {
	p := newRelayDriveProvider(t)
	h, a, b, closeHub := attachmentDriveHub(t, p, true)
	id := remoteAttachment(t, h, a, b)
	p.mu.Lock()
	p.rejectAccess, p.revokedRefresh = "fixture-access", true
	p.mu.Unlock()
	b.call(t, h, "GET", "/v1/blobs/"+id+"/data", nil)
	alert := driveAlert(h)
	if !strings.HasPrefix(alert, "reconnect:") {
		t.Fatal("no dead-login alert")
	}
	dir := h.cfg.DataDir
	closeHub()
	h2, err := Open(Config{DataDir: dir, PublicURL: "https://127.0.0.1:1", Logf: t.Logf, AttachmentDriveHTTP: p.http()})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { h2.Close() })
	h2.attachmentDrive.signal()
	time.Sleep(100 * time.Millisecond) // the startup pass has run
	if got := driveAlert(h2); got != alert {
		t.Fatalf("restart changed the dead-login alert %q to %q", alert, got)
	}
	status, err := h2.attachmentStorageStatus(t.Context(), true)
	if err != nil {
		t.Fatal(err)
	}
	if status.State != "needs_reconnect" {
		t.Fatalf("state after restart %q", status.State)
	}
	// Reconnecting after the restart still clears it.
	p.mu.Lock()
	p.rejectAccess, p.revokedRefresh = "", false
	p.mu.Unlock()
	if status = reconnectAttachmentDrive(t, h2, a); status.State != "connected" || driveAlert(h2) != "" {
		t.Fatalf("reconnect after restart: %+v alert %q", status, driveAlert(h2))
	}
}

// An old in-flight upload failing after a successful reconnect must never mark
// its blob failed or flip the fresh grant back to needs_reconnect.
func TestDriveReconnectIgnoresStaleInFlightFailure(t *testing.T) {
	p := newRelayDriveProvider(t)
	p.blocked, p.release = make(chan struct{}, 8), make(chan struct{})
	var releaseOnce sync.Once
	release := func() { releaseOnce.Do(func() { close(p.release) }) }
	t.Cleanup(release)
	p.blockPath = "/files"
	h, a, b, _ := attachmentDriveHub(t, p, true)
	id := a.upload(t, h, b.addr, []byte("encrypted attachment across reconnect"))
	<-p.blocked // old grant upload is now in flight
	p.mu.Lock()
	p.blockPath = ""
	p.refreshedAccess = "fresh-access"
	p.denyOnce = true
	p.mu.Unlock()
	if status := reconnectAttachmentDrive(t, h, a); status.State == "needs_reconnect" || driveAlert(h) != "" {
		t.Fatalf("reconnect during in-flight upload: %+v alert %q", status, driveAlert(h))
	}
	// Release the old-grant upload so it returns 403 (ErrDenied) after reconnect;
	// the stale-grant guard must ignore it, leave the fresh grant connected, and
	// let the fresh pass move the blob to remote.
	release()
	awaitAttachmentState(t, h, id, "remote")
	if status := adminStorage(t, h, a); status.State == "needs_reconnect" || strings.HasPrefix(driveAlert(h), "reconnect:") {
		t.Fatalf("stale old-grant failure poisoned fresh grant: %+v alert %q", status, driveAlert(h))
	}
}
