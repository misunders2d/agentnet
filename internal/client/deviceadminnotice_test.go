package client

import (
	"context"
	"encoding/json"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"github.com/misunders2d/agentnet/internal/identity"
	"github.com/misunders2d/agentnet/internal/protocol"
)

func TestDeviceAdminNoticePersistsDismissesAndAlertsOnce(t *testing.T) {
	path := filepath.Join(t.TempDir(), "agent.db")
	st, err := openStore(path)
	if err != nil {
		t.Fatal(err)
	}
	id, _ := identity.Generate()
	address := "owner/laptop"
	r := protocol.PersonRoster{Person: protocol.NewID(), Label: "Owner", Devices: []identity.Public{id.Public(address)}}
	r.Sign(id.Sign)
	raw, _ := json.Marshal(r)
	if _, err := st.pinChain(r.Person, [][]byte{raw}, id.Public(address), true); err != nil {
		t.Fatal(err)
	}
	alerts := []string{}
	a := &Agent{store: st, Address: address, changes: newChangeFeed(), Logf: t.Logf, wakeWorker: func() {}, notify: func(title, body string, _ []string, _ func()) error { alerts = append(alerts, body); return nil }}
	n := protocol.DeviceAdminNotice{Seq: 1, ID: protocol.NewID(), Person: r.Person, Device: "owner/pixel", By: address, Admin: true, At: 1791214800}
	event, _ := json.Marshal(n)
	if err := a.dispatch(context.Background(), "device_admin", string(event)); err != nil {
		t.Fatal(err)
	}
	if err := a.onDeviceAdminNotice(event); err != nil {
		t.Fatal(err)
	}
	listed, err := a.DeviceAdminNotices()
	if err != nil || len(listed) != 1 {
		t.Fatalf("notices: %+v %v", listed, err)
	}
	a.notifyDeviceAdminNotices()
	a.notifyDeviceAdminNotices()
	if len(alerts) != 1 || !strings.HasPrefix(alerts[0], "Your Pixel can now change company settings — granted from Laptop at ") || strings.Contains(alerts[0], "owner/") {
		t.Fatalf("alerts: %+v", alerts)
	}
	// A foreign person's event creates no notice or authority.
	n.ID = protocol.NewID()
	n.Person = protocol.NewID()
	foreign, _ := json.Marshal(n)
	if err := a.onDeviceAdminNotice(foreign); err != nil {
		t.Fatal(err)
	}
	if listed, _ := a.DeviceAdminNotices(); len(listed) != 1 {
		t.Fatal("foreign notice admitted")
	}
	if err := a.Resolve(listed[0].ID); err != nil {
		t.Fatal(err)
	}
	st.db.Close()
	st, err = openStore(path)
	if err != nil {
		t.Fatal(err)
	}
	defer st.db.Close()
	a.store = st
	a.notifyTried = nil
	if err := a.onDeviceAdminNotice(event); err != nil {
		t.Fatal(err)
	}
	if listed, err := a.DeviceAdminNotices(); err != nil || len(listed) != 0 {
		t.Fatalf("dismissed note restored: %+v %v", listed, err)
	}
	a.notifyDeviceAdminNotices()
	if len(alerts) != 1 {
		t.Fatal("restart alerted again")
	}
	for _, table := range []string{"inbox", "outbox", "approvals", "task_grants"} {
		var count int
		if err := st.db.QueryRow(`SELECT count(*) FROM ` + table).Scan(&count); err != nil || count != 0 {
			t.Fatalf("notice changed %s authority: %d %v", table, count, err)
		}
	}
}

func TestDeviceAdminNoticeUsesSharedPreviewMaskOnce(t *testing.T) {
	s := securityStore(t)
	notices := []NativeNotification{}
	a := &Agent{store: s, Logf: t.Logf, notify: func(title, body string, _ []string, _ func()) error {
		notices = append(notices, NativeNotification{Title: title, Body: body})
		return nil
	}}
	// Preserve this path's existing desktop callback choice.
	a.nativeNotifyContent = func(NativeNotification) { t.Fatal("system notice changed native callback consent") }
	for _, mode := range []NotificationPreview{NotificationPreviewFull, NotificationPreviewSender, NotificationPreviewHidden, "invalid"} {
		if _, err := s.db.Exec(`INSERT OR REPLACE INTO config(k,v) VALUES('notification-preview',?)`, string(mode)); err != nil {
			t.Fatal(err)
		}
		n := protocol.DeviceAdminNotice{ID: protocol.NewID(), Device: "owner/pixel", By: "owner/laptop", Admin: true, At: 1791214800}
		raw, _ := json.Marshal(n)
		if _, err := s.db.Exec(`INSERT INTO device_admin_notices(id,notice) VALUES(?,?)`, n.ID, string(raw)); err != nil {
			t.Fatal(err)
		}
		before := len(notices)
		a.notifyDeviceAdminNotices()
		a.notifyDeviceAdminNotices()
		if len(notices) != before+1 {
			t.Fatal("privacy changed at-most-once state", len(notices), before)
		}
		got := notices[len(notices)-1]
		if mode == NotificationPreviewFull {
			if !strings.Contains(got.Body, "Your Pixel can now") {
				t.Fatal(got)
			}
		} else if got.Title != "AgentNet — company settings access" || got.Body != "Open AgentNet to review" {
			t.Fatal("system names bypassed mask", mode, got)
		}
	}
}

// MEL-837: the relay's attachment storage alert notifies once, clears when
// the relay says it is fixed, and neither a restart nor the relay sending
// the same state again on reconnect brings it back.
func TestRelayStorageAlertNotifiesOnceAndStaysCleared(t *testing.T) {
	path := filepath.Join(t.TempDir(), "agent.db")
	st, err := openStore(path)
	if err != nil {
		t.Fatal(err)
	}
	alerts := []string{}
	a := &Agent{store: st, Address: "owner/laptop", changes: newChangeFeed(), Logf: t.Logf, wakeWorker: func() {}, notify: func(title, body string, _ []string, _ func()) error { alerts = append(alerts, body); return nil }}
	send := func(alert string) {
		t.Helper()
		if err := a.dispatch(context.Background(), "relay_storage", `{"alert":"`+alert+`"}`); err != nil {
			t.Fatal(err)
		}
	}
	restart := func() {
		t.Helper()
		st.db.Close()
		if st, err = openStore(path); err != nil {
			t.Fatal(err)
		}
		a.store = st
	}
	before, _ := a.ViewChanges()
	_, mark, err := a.ViewDirtySince(0)
	if err != nil {
		t.Fatal(err)
	}
	send("reconnect:A")
	send("reconnect:A") // catch-up after a reconnect
	if after, _ := a.ViewChanges(); after.Content == before.Content {
		t.Fatal("the cached overview is not refreshed")
	}
	if keys, _, err := a.ViewDirtySince(mark); err != nil || !slices.Contains(keys, "*") {
		t.Fatalf("other processes' overviews are not refreshed: %v %v", keys, err)
	}
	text, action, _, ok := a.RelayStorageAlert()
	if !ok || action != "Reconnect Google Drive" || !strings.Contains(text, "Google Drive") {
		t.Fatalf("alert: %q %q %v", text, action, ok)
	}
	a.notifyRelayStorageAlert()
	restart()
	a.notifyRelayStorageAlert()
	if len(alerts) != 1 || alerts[0] != text {
		t.Fatalf("alerts: %+v", alerts)
	}
	send("")
	restart()
	send("")
	a.notifyRelayStorageAlert()
	if _, _, _, ok := a.RelayStorageAlert(); ok || len(alerts) != 1 {
		t.Fatalf("cleared alert came back: %v %+v", ok, alerts)
	}
	send("full:B") // a new problem is told again
	a.notifyRelayStorageAlert()
	send("full:C") // a new outage of the same kind, its clear missed while offline
	a.notifyRelayStorageAlert()
	if len(alerts) != 3 {
		t.Fatalf("new incidents not told: %+v", alerts)
	}
	st.db.Close()
}
