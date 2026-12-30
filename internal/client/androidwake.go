package client

import (
	"context"
	"database/sql"
	"errors"
	"net/http"

	"github.com/misunders2d/agentnet/internal/protocol"
)

// AndroidAlertsEnabled reads only local consent. The existing alert queue
// remains the authority for per-chat eligibility, mutes and display.
func (a *Agent) AndroidAlertsEnabled() bool {
	v, err := a.store.config("alerts")
	return err == nil && v == "on"
}

// SyncAndroidWake uses the normal pinned, realm-checked signed transport.
// Persist only a revocation obligation, before the PUT: a lost response
// must not prevent a later opt-out. Never put the token in a URL or a log.
func (a *Agent) SyncAndroidWake(ctx context.Context, project, token string) error {
	const path = "/v1/notify/android"
	const key = "android-wake-registered"
	if token != "" && project != "" && a.AndroidAlertsEnabled() {
		var info protocol.NotifyInfo
		if err := a.hub.do(ctx, http.MethodGet, "/v1/notify", nil, &info); err != nil {
			return err
		}
		if info.FCMProject == project && a.AndroidAlertsEnabled() {
			if err := a.store.setConfig(map[string]string{key: "yes"}); err != nil {
				return err
			}
			return a.hub.do(ctx, http.MethodPut, path, protocol.AndroidWake{Project: project, Token: token}, nil)
		}
	}
	if _, err := a.store.config(key); errors.Is(err, sql.ErrNoRows) {
		return nil
	} else if err != nil {
		return err
	}
	if err := a.hub.do(ctx, http.MethodDelete, path, nil, nil); err != nil && !errors.Is(err, ErrRevoked) {
		return err
	}
	return a.store.deleteConfig(key)
}
