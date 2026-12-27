package client

import (
	"io"
	"testing"
)

type nopWriteCloser struct{ io.Writer }

func (nopWriteCloser) Close() error { return nil }

// agy can answer a correction before its write has returned here: the reply
// proves agy took it, so it is not reported as unknown.
func TestAgyACPReplyBeforeTheWriteReturns(t *testing.T) {
	const request, correction = 3, 4
	s := &acpSteer{id: "edit-1", text: "Use Moscow", result: make(chan string, 1), writing: true} // written, not yet noted as sent
	b := &agyACPBridge{ctx: t.Context(), input: nopWriteCloser{io.Discard}, session: "c", active: true, ready: make(chan struct{}), settled: make(chan struct{}),
		seen: map[string]string{}, steers: map[int64]*acpSteer{correction: s}, prompts: []int64{request, correction}}
	b.mu.Lock()
	b.promptResponseLocked(request, []byte(`{"stopReason":"end_turn"}`), nil) // the handover
	b.promptResponseLocked(correction, nil, &acpError{Message: "Authentication required"})
	b.mu.Unlock()
	if got := <-s.result; got != steerAccepted {
		t.Fatalf("correction %q, want %q", got, steerAccepted)
	}
	if _, _, auth := b.outcome(); !auth {
		t.Fatal("the request does not need the owner's sign-in")
	}
}
