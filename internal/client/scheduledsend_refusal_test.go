package client

import (
	"encoding/json"
	"strings"
	"testing"
	"time"

	"github.com/misunders2d/agentnet/internal/identity"
)

// dueNow moves a saved schedule's deadline into the past and runs its attempt.
func dueNow(t *testing.T, a *Agent, id string) ScheduledSend {
	t.Helper()
	if _, err := a.store.db.Exec(`UPDATE scheduled_sends SET due_at=? WHERE id=?`, time.Now().Add(-time.Second).UnixNano(), id); err != nil {
		t.Fatal(err)
	}
	got, _ := a.dispatchScheduled(tctx(t), id)
	return got
}

// assertSafeRefusal: the stopped schedule says what to do in fixed words, keeps
// the technical cause privately, and none of it reaches the page's JSON.
func assertSafeRefusal(t *testing.T, a *Agent, s ScheduledSend, want string, private ...string) {
	t.Helper()
	if s.State != ScheduledNeedsReview || s.Detail != want || scheduleCopies(t, a, s) != 0 {
		t.Fatalf("stopped %s %q, %d copies", s.State, s.Detail, scheduleCopies(t, a, s))
	}
	if strings.Contains(s.Detail, "could not be queued safely") {
		t.Fatalf("generic words for a known cause: %q", s.Detail)
	}
	if s.Diagnostic == "" {
		t.Fatal("the technical cause was not kept on this device")
	}
	page, _ := json.Marshal(s)
	for _, secret := range append(private, s.Diagnostic) {
		if secret != "" && (strings.Contains(s.Detail, secret) || strings.Contains(string(page), secret)) {
			t.Fatalf("private cause %q shown: %s", secret, page)
		}
	}
}

// MEL-908: a scheduled DM refused before the outbox used to keep only "The
// message could not be queued safely" and lose its cause. A recipient key
// change is one such refusal reproduced here; it stops (fail closed) with
// actionable words, and Send now after it is resolved queues exactly once.
func TestScheduledDMRefusalSaysWhy(t *testing.T) {
	w, conv := scheduledWorld(t)
	a := w.alice
	s, err := a.ScheduleSend(futureSchedule(conv))
	if err != nil {
		t.Fatal(err)
	}
	replacement, err := identity.Generate()
	if err != nil {
		t.Fatal(err)
	}
	if err = a.store.setPending(replacement.Public(w.bob.Address)); err != nil {
		t.Fatal(err)
	}
	got := dueNow(t, a, s.ID)
	assertSafeRefusal(t, a, got, "A recipient's security key changed. Verify it with them and trust it, then review the schedule.",
		w.bob.Address, w.bob.Self().Fingerprint(), "agentnet trust")
	// Send now while the key is still unresolved: a real new attempt, stopped
	// again with the same words and cause, still no copy.
	again, err := a.SendScheduledNow(tctx(t), got.ID, got.Rev)
	if err == nil || again.State != ScheduledNeedsReview || again.Detail != got.Detail || again.Diagnostic == "" || again.Rev <= got.Rev || scheduleCopies(t, a, s) != 0 {
		t.Fatalf("send now while unresolved: %+v %v", again, err)
	}
	got = again
	// The offered key turned out not to be bob's: the pending change is gone.
	if _, err = a.store.db.Exec(`UPDATE peers SET pending=NULL WHERE address=?`, w.bob.Address); err != nil {
		t.Fatal(err)
	}
	sent, err := a.SendScheduledNow(tctx(t), got.ID, got.Rev)
	if err != nil || sent.State != ScheduledSent || sent.Detail != "" || sent.Diagnostic != "" || scheduleCopies(t, a, s) != 1 {
		t.Fatalf("after review: %+v %v, %d copies", sent, err, scheduleCopies(t, a, s))
	}
	if _, err = a.dispatchScheduled(tctx(t), s.ID); err != nil || scheduleCopies(t, a, s) != 1 {
		t.Fatal("replayed", err)
	}
}

// The other member's only device revoked: no device can get the turn.
func TestScheduledDMRefusalNoPeerDevice(t *testing.T) {
	w, conv := scheduledWorld(t)
	a := w.alice
	s, err := a.ScheduleSend(futureSchedule(conv))
	if err != nil {
		t.Fatal(err)
	}
	runAgent(t, a)
	if err = a.Revoke(tctx(t), w.bob.Address); err != nil {
		t.Fatal(err)
	}
	got := dueNow(t, a, s.ID)
	assertSafeRefusal(t, a, got, "No device of the other person can receive this message now. Review the schedule.", w.bob.Address)
}

// A frozen person record stops the schedule with its own words.
func TestScheduledDMRefusalPersonConflict(t *testing.T) {
	if got := scheduledRefusal("generic", errPersonConflict); !strings.Contains(got, "identity record conflicts") {
		t.Fatal(got)
	}
	if got := scheduledRefusal("generic", nil); got != "generic" {
		t.Fatal(got)
	}
}

// An unknown cause keeps the generic sentence but its cause is now kept.
func TestScheduledUnknownRefusalKeepsDiagnostic(t *testing.T) {
	w, conv := scheduledWorld(t)
	a := w.alice
	s, err := a.ScheduleSend(futureSchedule(conv))
	if err != nil {
		t.Fatal(err)
	}
	if _, err = a.store.db.Exec(`UPDATE scheduled_sends SET state='dispatching',rev=rev+1 WHERE id=?`, s.ID); err != nil {
		t.Fatal(err)
	}
	s = scheduleOf(t, a, s.ID)
	got, _ := a.settleDispatch(s, errNoUnknownCause)
	if got.State != ScheduledNeedsReview || got.Detail != "The message could not be queued safely. Review the schedule." || got.Diagnostic != errNoUnknownCause.Error() {
		t.Fatalf("%+v", got)
	}
	// Editing the schedule clears the stale cause with its words.
	in := futureSchedule(conv)
	edited, err := a.EditScheduledSend(got.ID, got.Rev, in)
	if err != nil || edited.Detail != "" || edited.Diagnostic != "" {
		t.Fatalf("edit %+v %v", edited, err)
	}
}

var errNoUnknownCause = &testRefusal{"refused by a rule this test does not name"}

type testRefusal struct{ s string }

func (e *testRefusal) Error() string { return e.s }
