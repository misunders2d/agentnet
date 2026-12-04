// Package walltimer fires once at a wall-clock time; on Linux also after the
// computer slept past it, elsewhere possibly late after a sleep.
//
// [New] returns the platform's [Timer]: on Linux a timerfd on CLOCK_REALTIME
// (fires on resume when the time passed during a suspend, and when the
// system clock is set); elsewhere, or if that fails, a Go timer on the
// monotonic clock. The client's reminder loop uses it
// (internal/client/remind.go).
//
// It is a leaf: it never imports internal/client, internal/hub or
// internal/ui (internal/arch_test.go).
package walltimer
