package hub

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/misunders2d/agentnet/internal/envelope"
	"github.com/misunders2d/agentnet/internal/protocol"
)

func TestAndroidWakeRegistrationAndDispatch(t *testing.T) {
	w := newNotifyWorld(t)
	h := w.h
	const path = "/v1/notify/android"
	const project = "wake-fixture"
	sub := protocol.AndroidWake{Project: project, Token: "fixture_installation_one"}
	if c, _ := w.bob.call(t, h, "PUT", path, sub); c != 400 {
		t.Fatal("disabled hub accepted token")
	}
	h.cfg.FCMProject = project
	var sent []string
	h.sendAndroid = func(_ context.Context, token string) wakeResult {
		sent = append(sent, token)
		return wakeResult{state: wakeComplete}
	}
	if serve(h, httptest.NewRequest("PUT", path, nil)).Code != 401 {
		t.Fatal("unsigned registration")
	}
	if c, _ := w.bob.call(t, h, "PUT", path, sub); c != 403 {
		t.Fatal("non-roster registration")
	}
	if c, _ := w.bob.call(t, h, "PUT", "/v1/person", rosterFor(w.bob, "Bob")); c != 204 {
		t.Fatal("roster failed", c)
	}
	for _, bad := range []any{protocol.AndroidWake{Project: project, Token: "https://example.org/invalid"}, protocol.AndroidWake{Project: "other", Token: sub.Token}, map[string]string{"project": project, "token": sub.Token, "address": w.alice.addr}} {
		if c, b := w.bob.call(t, h, "PUT", path, bad); c != 400 || bytes.Contains(b, []byte(sub.Token)) {
			t.Fatal("invalid registration accepted or echoed")
		}
	}
	register := func() {
		t.Helper()
		if c, b := w.bob.call(t, h, "PUT", path, sub); c != 204 || len(b) != 0 {
			t.Fatal("registration", c)
		}
	}
	stored := func() string {
		t.Helper()
		var token string
		if err := h.store.db.QueryRow(`SELECT coalesce((SELECT token FROM android_wake WHERE address=?),'')`, w.bob.addr).Scan(&token); err != nil {
			t.Fatal(err)
		}
		return token
	}
	register()
	if c, _ := w.alice.call(t, h, "DELETE", path, nil); c != 204 || stored() != sub.Token {
		t.Fatal("cross-device deletion")
	}
	step := func(at time.Time) time.Time {
		t.Helper()
		next, e := h.androidStep(t.Context(), at)
		if e != nil {
			t.Fatal(e)
		}
		return next
	}
	say := func(lane string, attention bool) string {
		t.Helper()
		to, _ := w.bob.id.Public(w.bob.addr).Recipient()
		in := envelope.Inner{V: envelope.Version2, ID: protocol.NewID(), From: w.alice.addr, To: w.bob.addr, TS: w.now.Unix(), Kind: envelope.KindMessage, Body: "private", Conv: conv(1), LID: protocol.NewID(), Root: json.RawMessage(`{"v":1}`), Origin: envelope.OriginUI}
		e, err := envelope.Seal(in, w.alice.id.Sign, to)
		if attention {
			e, err = envelope.SealAttention(in, w.alice.id.Sign, to, w.channel(in.Conv))
		}
		if err != nil {
			t.Fatal(err)
		}
		body, _ := json.Marshal(e)
		for range 2 {
			if _, err = h.store.putMessage(e, body, w.alice.id.Public(w.alice.addr).Fingerprint(), w.now, lane); err != nil {
				t.Fatal(err)
			}
		}
		return e.ID
	}
	say(protocol.MessageLaneSync, true)
	say(protocol.MessageLaneLive, false)
	if !step(w.now).IsZero() {
		t.Fatal("sync or quiet copy queued")
	}
	id := say(protocol.MessageLaneLive, true)
	if _, _, _, err := h.store.setDisposition(id, w.bob.addr, protocol.StateDelivered); err != nil {
		t.Fatal(err)
	}
	step(w.now.Add(notifyGrace))
	if len(sent) != 0 {
		t.Fatal("direct delivery still pushed")
	}
	w.now = w.now.Add(time.Minute)
	say(protocol.MessageLaneLive, true)
	w.now = w.now.Add(time.Second)
	say(protocol.MessageLaneLive, true)
	if next := step(w.now); !next.Equal(w.now.Add(notifyGrace-time.Second)) || len(sent) != 0 {
		t.Fatal("grace extended or missing")
	}
	sub.Token = "fixture_installation_two"
	register()
	step(w.now.Add(notifyGrace))
	if len(sent) != 1 || sent[0] != sub.Token || !step(w.now.Add(time.Minute)).IsZero() {
		t.Fatal("did not coalesce or rotate")
	}
	w.now = w.now.Add(time.Minute)
	say(protocol.MessageLaneLive, true)
	h.sendAndroid = func(context.Context, string) wakeResult {
		sub.Token = "fixture_installation_three"
		register()
		return wakeResult{state: wakeGone}
	}
	step(w.now.Add(notifyGrace))
	if stored() != sub.Token {
		t.Fatal("obsolete rejection removed new token")
	}
	h.sendAndroid = func(context.Context, string) wakeResult { return wakeResult{state: wakeRetry, wait: 90 * time.Second} }
	now := w.now.Add(notifyGrace)
	step(now)
	if !step(now).Equal(now.Add(90 * time.Second)) {
		t.Fatal("retry without backoff")
	}
	if c, _ := w.bob.call(t, h, "DELETE", path, nil); c != 204 || stored() != "" || !step(now.Add(time.Minute)).IsZero() {
		t.Fatal("opt out left retry")
	}
	register()
	say(protocol.MessageLaneLive, true)
	if err := h.store.revoke(w.bob.addr); err != nil {
		t.Fatal(err)
	}
	if stored() != "" || !step(now).IsZero() {
		t.Fatal("revocation left pending wake")
	}
	if c, _ := w.bob.call(t, h, "PUT", path, sub); c != 403 {
		t.Fatal("revoked device registered")
	}
}

type fcmResponse struct {
	status int
	body   string
}

func (f fcmResponse) RoundTrip(r *http.Request) (*http.Response, error) {
	defer r.Body.Close()
	return &http.Response{StatusCode: f.status, Header: http.Header{"Retry-After": {"90"}}, Body: io.NopCloser(strings.NewReader(f.body))}, nil
}

func TestFCMOutcomes(t *testing.T) {
	for _, tc := range []struct {
		status int
		body   string
		want   wakeState
	}{
		{200, "", wakeComplete}, {429, "", wakeRetry}, {503, "", wakeRetry}, {403, "", wakeRejected},
		{404, `{"error":{"status":"NOT_FOUND"}}`, wakeRejected},
		{404, `{"error":{"details":[{"@type":"type.googleapis.com/google.firebase.fcm.v1.FcmError","errorCode":"UNREGISTERED"}]}}`, wakeGone},
	} {
		send, err := newFCMSender("wake-fixture", fcmResponse{tc.status, tc.body})
		if err != nil {
			t.Fatal(err)
		}
		got := send(t.Context(), "fixture_installation")
		if got.state != tc.want || tc.want == wakeRetry && got.wait != 90*time.Second {
			t.Errorf("wrong provider outcome %d", tc.status)
		}
	}
}

func TestAndroidWakeScheduledLegacyMessage(t *testing.T) {
	w := newScheduleWorld(t)
	w.h.android = make(chan struct{}, 1)
	id, due := protocol.NewID(), w.now.Add(time.Hour).Unix()
	to, err := w.bob.id.Public(w.bob.addr).Recipient()
	if err != nil {
		t.Fatal(err)
	}
	// A legacy message is a wake candidate without the v2 attention flag.
	in := envelope.Inner{V: envelope.Version, ID: protocol.NewID(), From: w.phone.addr, To: w.bob.addr, TS: due, Kind: envelope.KindMessage, Body: "scheduled"}
	env, err := envelope.Seal(in, w.phone.id.Sign, to)
	if err != nil {
		t.Fatal(err)
	}
	if c, body := w.stage(t, w.phone, id, 1, held(env, false)); c != http.StatusNoContent {
		t.Fatalf("stage: %d %s", c, body)
	}
	if c, s := w.commit(t, w.phone, id, protocol.ScheduleCommit{Due: due, Copies: 1}); c != http.StatusOK || s.State != protocol.ScheduleHeld {
		t.Fatalf("commit: %d %+v", c, s)
	}
	w.round(t)
	want(t, "early signal", len(w.h.android), 0)
	w.now = w.now.Add(time.Hour)
	w.round(t)
	want(t, "message released", w.delivered(t, w.bob), []string{"scheduled"})
	want(t, "Android sender signalled", len(w.h.android), 1)
}
