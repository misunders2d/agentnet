package client

import (
	"errors"
	"strings"
	"testing"
)

// One table names each harness's session: one valid name is that harness;
// two harnesses, or one with a Pi/OMP reply session, are ambiguous; a value
// that is no session ID is refused, never taken as a plain shell.
func TestSessionHarnessMatrix(t *testing.T) {
	env := func(kv map[string]string) func(string) string { return func(k string) string { return kv[k] } }
	for _, c := range []struct {
		name          string
		env           map[string]string
		harness, sess string
		err           error
	}{
		{"none", nil, "", "", nil},
		{"pi only", map[string]string{ReplySessionEnv: "h"}, "", "", nil},
		{"claude", map[string]string{ClaudeSessionEnv: "c1"}, "claude", "c1", nil},
		{"codex", map[string]string{CodexThreadEnv: "x-1"}, "codex", "x-1", nil},
		{"agy", map[string]string{AgySessionEnv: "a_1.b"}, "agy", "a_1.b", nil},
		{"claude+codex", map[string]string{ClaudeSessionEnv: "c1", CodexThreadEnv: "x1"}, "", "", ErrAmbiguousSession},
		{"claude+agy", map[string]string{ClaudeSessionEnv: "c1", AgySessionEnv: "a1"}, "", "", ErrAmbiguousSession},
		{"codex+agy", map[string]string{CodexThreadEnv: "x1", AgySessionEnv: "a1"}, "", "", ErrAmbiguousSession},
		{"claude+pi", map[string]string{ClaudeSessionEnv: "c1", ReplySessionEnv: "h"}, "", "", ErrAmbiguousSession},
		{"codex+pi", map[string]string{CodexThreadEnv: "x1", ReplySessionEnv: "h"}, "", "", ErrAmbiguousSession},
		{"agy+pi", map[string]string{AgySessionEnv: "a1", ReplySessionEnv: "h"}, "", "", ErrAmbiguousSession},
		{"space", map[string]string{AgySessionEnv: "a 1"}, "", "", ErrInvalidSession},
		{"slash", map[string]string{ClaudeSessionEnv: "a/b"}, "", "", ErrInvalidSession},
		{"dotdot", map[string]string{CodexThreadEnv: ".."}, "", "", ErrInvalidSession},
		{"too long", map[string]string{AgySessionEnv: strings.Repeat("a", 129)}, "", "", ErrInvalidSession},
		{"invalid beside valid", map[string]string{ClaudeSessionEnv: "c1", AgySessionEnv: "a/1"}, "", "", ErrInvalidSession},
	} {
		h, s, err := SessionHarness(env(c.env))
		if h != c.harness || s != c.sess || !errors.Is(err, c.err) || (c.err == nil) != (err == nil) {
			t.Errorf("%s: %q %q %v, want %q %q %v", c.name, h, s, err, c.harness, c.sess, c.err)
		}
	}
	if !validSessionID(strings.Repeat("a", 128)) {
		t.Error("128 characters is a session ID")
	}
	both := env(map[string]string{ClaudeSessionEnv: "c1", CodexThreadEnv: "x1", AgySessionEnv: "a1"})
	for h, want := range map[string]string{"claude": "c1", "codex": "x1", "agy": "a1", "pi": ""} {
		if got, err := HarnessSession(h, both); got != want || err != nil {
			t.Errorf("HarnessSession(%s) = %q %v, want %q", h, got, err, want)
		}
	}
	if got, err := HarnessSession("agy", env(map[string]string{AgySessionEnv: "a b"})); got != "" || !errors.Is(err, ErrInvalidSession) {
		t.Errorf("invalid agy session used: %q %v", got, err)
	}
	if got, err := HarnessSession("agy", env(map[string]string{CodexThreadEnv: "a b", AgySessionEnv: "a1"})); got != "a1" || err != nil {
		t.Errorf("another harness's invalid session blocked agy: %q %v", got, err)
	}
	if !strings.Contains(strings.Join(SessionEnvNames(), " "), AgySessionEnv) {
		t.Error("SessionEnvNames lacks Antigravity")
	}
}
