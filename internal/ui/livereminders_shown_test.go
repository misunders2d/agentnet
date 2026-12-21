package ui

import (
	"strings"
	"testing"
	"time"

	"github.com/misunders2d/agentnet/internal/client"
	"github.com/misunders2d/agentnet/internal/protocol"
)

// v0.11.28 review HV: a reminder's title is its message's first line as
// the messenger shows it now, found by one exact lookup (no conversation
// read): an edited message shows its latest text, and a deleted message's
// text never comes back in the reminder list or the reminder history.
func TestReminderTitleExactShownText(t *testing.T) {
	_, live, _, conv, _ := queuedSendWorld(t)
	bodies := map[string]string{"plain": "plain first line\nsecond", "edited": "typo first line", "deleted": "SECRET deleted first line"}
	ids, lids := map[string]string{}, map[string]string{}
	for name, body := range bodies {
		lid := protocol.NewID()
		if _, err := live.SendDM(DMDraft{ID: lid, Conv: conv, Body: body}); err != nil {
			t.Fatal(err)
		}
		lids[name], ids[name] = lid, storedSend(t, live, conv, Sent{LID: lid, ID: lid}).ID
		if err := live.SetReminder(ids[name], time.Now().Add(time.Hour)); err != nil {
			t.Fatal(err)
		}
	}
	if _, err := live.EditMessage(ControlAction{Conv: conv, ID: lids["edited"], Dir: "out", Text: "fixed first line\nmore"}); err != nil {
		t.Fatal(err)
	}
	if _, err := live.DeleteMessage(ControlAction{Conv: conv, ID: lids["deleted"], Dir: "out"}); err != nil {
		t.Fatal(err)
	}
	want := map[string]string{ids["plain"]: "plain first line", ids["edited"]: "fixed first line", ids["deleted"]: ""}
	pending, err := live.reminders()
	if err != nil {
		t.Fatal(err)
	}
	for _, r := range pending {
		if r.Message == ids["deleted"] {
			t.Fatalf("deleted message reminder remained pending (MEL-927): %+v", r)
		}
		if w, ok := want[r.Message]; ok && r.Title != w {
			t.Fatalf("pending reminder %s titled %q, want %q", r.Message, r.Title, w)
		}
	}
	for _, name := range []string{"plain", "edited"} {
		if err := live.DoneReminder(ids[name]); err != nil {
			t.Fatal(err)
		}
	}
	history, err := live.reminderHistory(0)
	if err != nil {
		t.Fatal(err)
	}
	seen := 0
	if title, deleted := live.reminderTitle(client.Reminder{Message: protocol.NewID()}); title != "" || deleted {
		t.Fatalf("missing original returned %q, deleted %t", title, deleted)
	}
	for _, r := range history {
		if w, ok := want[r.Message]; ok {
			seen++
			if r.Deleted != (r.Message == ids["deleted"]) {
				t.Fatalf("unexpected deletion state for %s: %t", r.Message, r.Deleted)
			}
			if r.Title != w || strings.Contains(r.Title, "SECRET") || strings.Contains(r.Title, "typo") {
				t.Fatalf("ended reminder %s titled %q, want %q", r.Message, r.Title, w)
			}
		}
	}
	if seen != len(want) {
		t.Fatalf("history listed %d of %d: %+v", seen, len(want), history)
	}
}
