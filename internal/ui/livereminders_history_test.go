package ui

import (
	"context"
	"testing"
	"time"

	"github.com/misunders2d/agentnet/internal/client"
)

// MEL-926: the page's reminder history lists an ended reminder with its
// message's first line, how it ended and when; a pending one is not listed.
func TestLiveReminderHistory(t *testing.T) {
	alice, bob, live := liveWorld(t)
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	ended, err := alice.Send(ctx, bob.Address, "first line ended\nmore", "")
	if err != nil {
		t.Fatal(err)
	}
	pending, err := alice.Send(ctx, bob.Address, "still pending", "")
	if err != nil {
		t.Fatal(err)
	}
	for deadline := time.Now().Add(20 * time.Second); ; time.Sleep(50 * time.Millisecond) {
		_, e1 := live.Thread(ended.ID)
		_, e2 := live.Thread(pending.ID)
		if e1 == nil && e2 == nil {
			break
		}
		if time.Now().After(deadline) {
			t.Fatal("messages never reached bob")
		}
	}
	for _, id := range []string{ended.ID, pending.ID} {
		if err := live.SetReminder(id, time.Now().Add(time.Hour)); err != nil {
			t.Fatal(err)
		}
	}
	before := time.Now().Add(-time.Second)
	if err := live.DoneReminder(ended.ID); err != nil {
		t.Fatal(err)
	}
	got, err := live.reminderHistory(0)
	if err != nil {
		t.Fatal(err)
	}
	if len(got) != 1 || got[0].Message != ended.ID || got[0].State != client.ReminderDone || got[0].Title != "first line ended" ||
		got[0].From != alice.Address || got[0].Ended.Before(before) {
		t.Fatalf("history %+v", got)
	}
}
