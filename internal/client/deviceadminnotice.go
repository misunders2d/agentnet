package client

import (
	"encoding/json"
	"fmt"
	"strconv"
	"strings"
	"time"

	"github.com/misunders2d/agentnet/internal/protocol"
)

const deviceAdminNoticeSchema = `
CREATE TABLE device_admin_notices(
 id TEXT PRIMARY KEY,
 notice TEXT NOT NULL,
 dismissed INTEGER NOT NULL DEFAULT 0,
 notified INTEGER NOT NULL DEFAULT 0);
`

func DeviceAdminNoticeText(n protocol.DeviceAdminNotice) string {
	change, action := "can no longer", "withdrawn"
	if n.Admin {
		change, action = "can now", "granted"
	}
	return fmt.Sprintf("Your %s %s change company settings — %s from %s at %s.", DeviceWords(n.Device), change, action, DeviceWords(n.By), time.Unix(n.At, 0).Local().Format("15:04"))
}

// Only the authenticated Hub stream dispatches this role metadata. It is
// never admitted as a message, approval, job or execution permission.
func (a *Agent) onDeviceAdminNotice(data []byte) error {
	var n protocol.DeviceAdminNotice
	if err := decodeStrict(data, &n); err != nil || n.Valid() != nil {
		return nil
	}
	me, ok, err := a.Person()
	if err != nil {
		return err
	}
	if !ok || me.Person != n.Person {
		return nil
	}
	raw, _ := json.Marshal(n)
	res, err := a.store.db.Exec(`INSERT OR IGNORE INTO device_admin_notices(id,notice) VALUES(?,?)`, n.ID, string(raw))
	if err != nil {
		return err
	}
	if count, _ := res.RowsAffected(); count != 0 {
		a.NoteChange()
		a.wakeWorker()
	}
	return nil
}

func (a *Agent) DeviceAdminNotices() ([]protocol.DeviceAdminNotice, error) {
	rows, err := a.store.db.Query(`SELECT notice FROM device_admin_notices WHERE dismissed=0 ORDER BY rowid DESC`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []protocol.DeviceAdminNotice{}
	for rows.Next() {
		var raw string
		if err := rows.Scan(&raw); err != nil {
			return nil, err
		}
		var n protocol.DeviceAdminNotice
		if err := json.Unmarshal([]byte(raw), &n); err != nil {
			return nil, err
		}
		out = append(out, n)
	}
	return out, rows.Err()
}

func (a *Agent) dismissDeviceAdminNotice(id string) (bool, error) {
	res, err := a.store.db.Exec(`UPDATE device_admin_notices SET dismissed=1 WHERE id=?`, id)
	if err != nil {
		return false, err
	}
	count, _ := res.RowsAffected()
	if count > 0 {
		a.NoteChange()
	}
	return count > 0, nil
}

func (a *Agent) notifyDeviceAdminNotices() {
	rows, err := a.store.db.Query(`SELECT notice FROM device_admin_notices WHERE dismissed=0 AND notified=0 ORDER BY rowid`)
	if err != nil {
		a.Logf("device admin notices: %v", err)
		return
	}
	var pending []protocol.DeviceAdminNotice
	for rows.Next() {
		var raw string
		var n protocol.DeviceAdminNotice
		if err := rows.Scan(&raw); err != nil {
			rows.Close()
			return
		}
		if json.Unmarshal([]byte(raw), &n) == nil {
			pending = append(pending, n)
		}
	}
	rows.Close()
	if a.notifyTried == nil {
		a.notifyTried = map[string]bool{}
	}
	for _, n := range pending {
		key := "device-admin:" + n.ID
		if a.notifyTried[key] {
			continue
		}
		a.notifyTried[key] = true
		argv, onClick := a.convClick("")
		display := a.maskNativeNotification(NativeNotification{Title: "AgentNet — company settings access", Body: DeviceAdminNoticeText(n)}, "")
		if err := a.notify(display.Title, display.Body, argv, onClick); err != nil {
			a.Logf("device admin notification not shown (%v); notice remains in OKs", err)
			continue
		}
		if _, err := a.store.db.Exec(`UPDATE device_admin_notices SET notified=1 WHERE id=?`, n.ID); err != nil {
			a.Logf("device admin notification state: %v", err)
		}
	}
}

// RelayStorageAlert is the relay's attachment storage problem, pushed to
// admin devices only (hub attachmentdrive.go): what happened and the one
// action that fixes it, in Settings → Storage. ok is false when all is well.
func (a *Agent) RelayStorageAlert() (text, action string, since time.Time, ok bool) {
	alert, _ := a.store.config("relay-storage-alert") // "kind:incident"
	at, _ := a.store.config("relay-storage-at")
	unix, _ := strconv.ParseInt(at, 10, 64)
	text, action, ok = relayStorageWords(alert)
	return text, action, time.Unix(unix, 0), ok
}

func relayStorageWords(alert string) (text, action string, ok bool) {
	switch kind, _, _ := strings.Cut(alert, ":"); kind {
	case "reconnect":
		return "The relay lost its Google Drive connection. New attachments are piling up on the relay until an admin reconnects Google Drive.", "Reconnect Google Drive", true
	case "full":
		return "The relay's Google Drive is full. New attachments are piling up on the relay; free Drive space, then choose Move existing.", "Open Storage", true
	case "paused":
		return "Attachment transfers to the relay's Google Drive are paused (a file could not be stored or checked). Check Drive, then choose Move existing.", "Open Storage", true
	}
	return "", "", false
}

// The relay sends its current alert on connect and on change; "" clears it.
func (a *Agent) onRelayStorageAlert(data []byte) error {
	var ev struct {
		Alert string `json:"alert"`
	}
	if err := decodeStrict(data, &ev); err != nil {
		return nil
	}
	if old, _ := a.store.config("relay-storage-alert"); old == ev.Alert {
		return nil
	}
	// The overview is cached by view_dirty (viewdirty.go); this write names it.
	tx, err := a.store.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if _, err = tx.Exec(`INSERT OR REPLACE INTO config(k,v) VALUES('relay-storage-alert',?),('relay-storage-at',?)`, ev.Alert, strconv.FormatInt(time.Now().Unix(), 10)); err != nil {
		return err
	}
	if _, err = tx.Exec(`INSERT INTO view_dirty SELECT '*',(SELECT max(seq)+1 FROM view_dirty) WHERE 1 ON CONFLICT DO UPDATE SET seq=excluded.seq`); err != nil {
		return err
	}
	if err = a.store.done(tx.Commit()); err != nil {
		return err
	}
	a.NoteChange()
	a.wakeWorker()
	return nil
}

// notifyRelayStorageAlert shows the alert once per incident; the shown one
// is stored, so a restart or catch-up never shows it again.
func (a *Agent) notifyRelayStorageAlert() {
	alert, _ := a.store.config("relay-storage-alert") // one snapshot: shown and marked alike
	if shown, _ := a.store.config("relay-storage-notified"); shown == alert {
		return
	}
	if text, _, ok := relayStorageWords(alert); ok {
		argv, onClick := a.convClick("")
		display := a.maskNativeNotification(NativeNotification{Title: "AgentNet — attachment storage", Body: text}, "")
		if err := a.notify(display.Title, display.Body, argv, onClick); err != nil {
			a.Logf("attachment storage notification not shown (%v); it remains in Review", err)
		}
	}
	if err := a.store.setConfig(map[string]string{"relay-storage-notified": alert}); err != nil {
		a.Logf("attachment storage notification state: %v", err)
	}
}
