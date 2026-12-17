package ui

import (
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/misunders2d/agentnet/internal/protocol"
)

// MEL-915: every chat filter pill (All, People, Agents, Groups) is fully inside
// its row, at every desktop list width and on phones: never cut off.
func TestFilterPillsFitRendered(t *testing.T) {
	if testing.Short() {
		t.Skip("rendered")
	}
	f := NewFixture(time.Now)
	f.person = &PersonView{Person: strings.Repeat("1", 32), Label: "Alice", Address: f.me.Address, State: PersonSelf, Published: true}
	f.role = RolePerson
	// Enough chats that the list scrolls: its scrollbar narrows the pills' row.
	for i := 0; i < 24; i++ {
		c := string(rune('a' + i))
		f.dms = append(f.dms, &fxDM{id: strings.Repeat("b", 63) + c, peer: PersonView{Person: strings.Repeat("2", 31) + c, Label: "Person " + c, Address: "bob/desk", State: PersonPinned, Published: true}, created: time.Now().Add(-time.Hour),
			msgs: []DMMessage{{ID: strings.Repeat("d", 31) + c, Dir: "in", From: "bob/desk", Kind: KindMessage, Body: "Fixture message", At: time.Now().Add(-time.Minute), State: "received"}}})
	}
	p := groupedListFixture{
		galleryActivateFixture: &galleryActivateFixture{&filesFixture{Fixture: f, staged: map[string][]byte{}}},
		agent: protocol.AgentRecord{V: 1, ID: strings.Repeat("a", 32), Host: "carol/ci",
			HostKey: f.peers["carol/ci"].key.Pinned, Label: "Build assistant", Harness: "claude", TS: 1},
	}
	ts := httptest.NewUnstartedServer(nil)
	ts.Config.Handler = New(p, ts.Listener.Addr().String(), testToken).Handler()
	ts.Start()
	t.Cleanup(ts.Close)
	for _, skin := range []string{"comic", "office"} {
		t.Run(skin, func(t *testing.T) {
			out := browserCheck(t, "testdata/filter_pills_rendered.cjs", ts.URL+"/?t="+testToken, skin)
			if !strings.Contains(out, "filter pills rendered PASS: "+skin) {
				t.Fatalf("no pass line:\n%s", out)
			}
			t.Logf("%s", out)
		})
	}
}
