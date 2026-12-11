package client

import (
	"sync"
	"testing"
	"time"
)

// v0.11.28 review P1: the native notifier (Android, desktop native host)
// had no sound budget at all. Every way of showing an alert now shares it:
// the first alert of a catch-up burst sounds and the rest arrive Silent.
func TestDesktopAlertNativeNotifierSilentPastFirst(t *testing.T) {
	w, conv, _, stopBob := alertWorld(t, time.Hour)
	allowAliceAt(t, w)
	ids := make([]string, 3)
	for i := range ids {
		ids[i] = sendAt(t, w.alice, w.bob, conv, ConvOutgoing{Body: "catch-up " + string(rune('a'+i))})
	}
	stopBob()
	var mu sync.Mutex
	var got []NativeNotification
	w.bob.nativeNotifyContent = func(n NativeNotification) {
		mu.Lock()
		got = append(got, n)
		mu.Unlock()
	}
	t.Cleanup(func() { w.bob.nativeNotifyContent = nil })
	t0 := time.Now().Add(2 * time.Hour) // past every real alert's due time
	pass := func(at time.Time, chats ...string) {
		t.Helper()
		if _, err := w.bob.store.db.Exec(`DELETE FROM alerts`); err != nil {
			t.Fatal(err)
		}
		for i, c := range chats {
			if _, err := w.bob.store.db.Exec(`INSERT INTO alerts(conv,sender,last_id,count,due_ms) VALUES(?,?,?,1,?)`, c, w.alice.Address, ids[i], at.UnixMilli()); err != nil {
				t.Fatal(err)
			}
		}
		if _, err := w.bob.showDueAlerts(at); err != nil {
			t.Fatal(err)
		}
	}
	silence := func() []bool {
		mu.Lock()
		defer mu.Unlock()
		out := make([]bool, len(got))
		for i, n := range got {
			out[i] = n.Silent
		}
		return out
	}
	pass(t0, conv, "chat-b", "chat-c")
	if s := silence(); len(s) != 3 || s[0] || !s[1] || !s[2] {
		t.Fatalf("one pass of three chats: silent %v, want [false true true]", s)
	}
	pass(t0.Add(6*time.Second), conv) // within the cooldown
	if s := silence(); len(s) != 4 || !s[3] {
		t.Fatalf("within the cooldown: silent %v", s)
	}
	pass(t0.Add(alertChatSoundCooldown+time.Second), conv)
	if s := silence(); len(s) != 5 || s[4] {
		t.Fatalf("after the cooldown: silent %v", s)
	}
}
