package ui

import (
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

// chatsBadgeFixture projects DM unread and the overview's totals the way the
// live provider does: unread_total counts every unread message, alert_total
// leaves out muted conversations, and a read (here or from another device)
// clears them.
type chatsBadgeFixture struct {
	*Fixture
	muted string
}

func (f chatsBadgeFixture) Overview() (Overview, error) {
	o, err := f.Fixture.Overview()
	f.mu.Lock()
	defer f.mu.Unlock()
	all, alert := 0, 0
	for i := range o.DMs {
		for _, d := range f.dms {
			if d.id != o.DMs[i].ID {
				continue
			}
			for _, m := range d.msgs {
				if m.Unread {
					o.DMs[i].Unread++
				}
			}
		}
		all += o.DMs[i].Unread
		if o.DMs[i].ID != f.muted {
			alert += o.DMs[i].Unread
		}
	}
	o.UnreadTotal, o.AlertTotal = &all, &alert
	o.Notify = &NotifyView{Mutes: []string{f.muted}}
	return o, err
}

// Act reads DM messages, and marks them unread again so each skin and
// width starts from the same state.
func (f chatsBadgeFixture) Act(a Action) (string, error) {
	if a.Do == DoRead || a.Do == DoUnread {
		f.mu.Lock()
		for _, d := range f.dms {
			for i := range d.msgs {
				for _, id := range a.IDs {
					if d.msgs[i].ID == id {
						d.msgs[i].Unread = a.Do == DoUnread
					}
				}
			}
		}
		if a.Do == DoUnread {
			f.bump()
			f.mu.Unlock()
			return "", nil
		}
		f.mu.Unlock()
	}
	return f.Fixture.Act(a)
}

// MEL-889: the Chats rail item (and the phone's Chats tab) carries the app
// badge's unread total while the chat list is collapsed, a dot when only
// muted chats are unread, and clears on a read here or on another device.
func TestChatsBadgeRendered(t *testing.T) {
	if testing.Short() {
		t.Skip("rendered")
	}
	f := NewFixture(time.Now)
	f.person = &PersonView{Person: strings.Repeat("1", 32), Label: "Alice", Address: f.me.Address, State: PersonSelf, Published: true}
	f.role = RolePerson
	dm := func(conv, peer, label, person string, unread int) *fxDM {
		d := &fxDM{id: strings.Repeat(conv, 64), peer: PersonView{Person: strings.Repeat(person, 32), Label: label, Address: peer, State: PersonPinned, Published: true}, created: time.Now().Add(-5 * time.Hour)}
		for i := 0; i < 4; i++ {
			d.msgs = append(d.msgs, DMMessage{ID: strings.Repeat(conv, 31) + string(rune('a'+i)), Dir: "in", From: peer, Kind: KindMessage,
				Body: label + " says " + string(rune('A'+i)), At: time.Now().Add(-time.Duration(4-i) * time.Minute), State: "received", Unread: i >= 4-unread})
		}
		return d
	}
	f.dms = []*fxDM{dm("b", "bob/desk", "Bob", "2", 3), dm("c", "carol/desk", "Carol", "3", 2)}
	p := chatsBadgeFixture{Fixture: f, muted: strings.Repeat("c", 64)}
	ts := httptest.NewUnstartedServer(nil)
	ts.Config.Handler = New(p, ts.Listener.Addr().String(), testToken).Handler()
	ts.Start()
	t.Cleanup(ts.Close)
	privateScreenshots(t)
	out := browserCheck(t, "testdata/chatsbadge_rendered.cjs", ts.URL+"/?t="+testToken)
	if !strings.Contains(out, "chats badge rendered PASS") {
		t.Fatalf("no pass line:\n%s", out)
	}
	t.Logf("%s", out)
}
