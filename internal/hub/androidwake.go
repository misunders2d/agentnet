package hub

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"net/http"
	"regexp"
	"time"

	"github.com/misunders2d/agentnet/internal/envelope"
	"github.com/misunders2d/agentnet/internal/protocol"
)

// One pending hint per installation address. The message and its receipt
// remain authoritative. Replays never requeue (putMessageIn). Direct delivery
// has a head start even when the stream looks alive but Android has frozen it.
const androidWakeSchema = `
CREATE TABLE android_wake(
 address TEXT PRIMARY KEY, fingerprint TEXT NOT NULL, project TEXT NOT NULL,
 token TEXT NOT NULL, last_id TEXT, due INTEGER,
 attempts INTEGER NOT NULL DEFAULT 0, after_ms INTEGER NOT NULL DEFAULT 0);
CREATE INDEX android_due ON android_wake(project,due) WHERE due IS NOT NULL;
CREATE TRIGGER android_revoke AFTER UPDATE OF revoked_at ON agents
 WHEN NEW.revoked_at IS NOT NULL BEGIN DELETE FROM android_wake WHERE address=NEW.address; END;
`

func wakeCandidate(e envelope.Envelope) bool {
	return e.Attn || e.V == envelope.Version && (e.Kind == envelope.KindMessage ||
		e.Kind == envelope.KindAnswer || e.Kind == envelope.KindResult)
}

var wakeToken = regexp.MustCompile(`^[A-Za-z0-9_:.-]{16,}$`)

func (h *Hub) handleAndroidWake(w http.ResponseWriter, r *http.Request) {
	caller, body, ok := h.authenticateBody(w, r)
	if !ok {
		return
	}
	if r.Method == http.MethodDelete {
		if _, err := h.store.db.Exec(`DELETE FROM android_wake WHERE address=?`, caller); err != nil {
			writeError(w, 500, "", "storage error")
			return
		}
		w.WriteHeader(http.StatusNoContent)
		return
	}
	var sub protocol.AndroidWake
	if h.sendAndroid == nil || len(body) > 8192 || !json.Valid(body) || decodeStrict(body, &sub) != nil ||
		sub.Project != h.cfg.FCMProject || len(sub.Token) > 4096 || !wakeToken.MatchString(sub.Token) {
		writeError(w, 400, "", "invalid or unsupported Android registration")
		return
	}
	tx, err := h.store.db.Begin()
	if err == nil {
		defer tx.Rollback()
		fp, active, e := androidHuman(tx, caller)
		if e == nil && !active {
			writeError(w, 403, "", "current human device required")
			return
		}
		err = e
		if err == nil {
			_, err = tx.Exec(`INSERT INTO android_wake(address,fingerprint,project,token) VALUES(?,?,?,?)
			ON CONFLICT(address) DO UPDATE SET fingerprint=excluded.fingerprint,project=excluded.project,token=excluded.token`,
				caller, fp, sub.Project, sub.Token)
		}
		if err == nil {
			err = tx.Commit()
		}
	}
	if err != nil {
		writeError(w, 500, "", "storage error")
		return
	}
	h.signalAndroid()
	w.WriteHeader(http.StatusNoContent)
}

func androidHuman(q querier, address string) (string, bool, error) {
	a, err := rawAgentIn(q, address)
	if err != nil || a.Person == "" || a.Revoked || a.Pending {
		return "", false, err
	}
	r, ok, err := currentPersonDevice(q, a)
	fp := a.Public.Fingerprint()
	return fp, ok && r.Human(fp), err
}

func (h *Hub) signalAndroid() {
	select {
	case h.android <- struct{}{}:
	default:
	}
}

// No polling. Resume pending deadlines on restart. A slow provider blocks
// neither custody nor the existing browser notification loop.
func (h *Hub) runAndroid(ctx context.Context) {
	for ctx.Err() == nil {
		next, err := h.androidStep(ctx, time.Now())
		if err != nil {
			h.cfg.Logf("Android wake storage unavailable")
			next = time.Now().Add(time.Minute)
		}
		var timer *time.Timer
		var due <-chan time.Time
		if !next.IsZero() {
			timer = time.NewTimer(time.Until(next))
			due = timer.C
		}
		select {
		case <-ctx.Done():
		case <-h.android:
		case <-due:
		}
		if timer != nil {
			timer.Stop()
		}
	}
}

func (h *Hub) androidStep(ctx context.Context, now time.Time) (time.Time, error) {
	db := h.store.db
	var address, fp, token, id string
	var due int64
	var attempts int
	err := db.QueryRow(`SELECT address,fingerprint,token,last_id,due,attempts FROM android_wake
		WHERE project=? AND due IS NOT NULL ORDER BY due LIMIT 1`, h.cfg.FCMProject).Scan(&address, &fp, &token, &id, &due, &attempts)
	if errors.Is(err, sql.ErrNoRows) {
		return time.Time{}, nil
	}
	if err != nil || due > now.UnixMilli() {
		return time.UnixMilli(due), err
	}
	current, active, err := androidHuman(db, address)
	if err != nil {
		return time.Time{}, err
	}
	var pending bool
	err = db.QueryRow(`SELECT EXISTS(SELECT 1 FROM messages m JOIN android_wake w ON w.address=m.recipient AND w.last_id=m.id
		WHERE w.address=? AND w.token=? AND m.id=? AND m.state=? AND m.lane=? AND m.created_at>?)`,
		address, token, id, protocol.StateCustody, protocol.MessageLaneLive, now.Add(-5*time.Minute).Unix()).Scan(&pending)
	if err != nil {
		return time.Time{}, err
	}
	result := wakeResult{state: wakeComplete}
	if active && current == fp && pending {
		sendCtx, cancel := context.WithTimeout(ctx, pushTimeout)
		result = h.sendAndroid(sendCtx, token)
		if result.state == wakeRejected {
			h.cfg.Logf("FCM rejected Android wake; check project and authorization")
		}
		cancel()
		if ctx.Err() != nil {
			return time.Time{}, nil
		}
	}
	// An old attempt must never clear a rotated registration or a new hint.
	if result.state == wakeGone || !active || current != fp {
		_, err = db.Exec(`DELETE FROM android_wake WHERE address=? AND fingerprint=? AND token=?`, address, fp, token)
	} else {
		var retry any
		after := now.UnixMilli()
		if pending {
			after = now.Add(pushRefill).UnixMilli()
		}
		if result.state == wakeRetry {
			after = now.Add(max(time.Minute<<min(attempts, 2), result.wait)).UnixMilli()
			if attempts < 2 {
				retry = after
			}
		}
		_, err = db.Exec(`UPDATE android_wake SET due=?,attempts=attempts+1,after_ms=? WHERE address=? AND token=? AND last_id=?`, retry, after, address, token, id)
	}
	return now, err
}
