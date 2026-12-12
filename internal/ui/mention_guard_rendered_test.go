package ui

import (
	"context"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/misunders2d/agentnet/internal/protocol"
)

type mentionGuardFixture struct {
	*Fixture
	conv    string
	dupConv string
	piID    string
	dupID   string
	hostFP  string
}

func (f *mentionGuardFixture) AgentCatalog(_ context.Context, host string) (AgentCatalogView, error) {
	if host == "" {
		host = "admin/linux-laptop"
	}
	return AgentCatalogView{
		Host:  host,
		Local: true,
		Agents: []CatalogAgent{
			{Enabled: true, Default: true, Record: protocol.AgentRecord{ID: f.piID, Host: host, HostKey: f.hostFP, Label: "Pi", Harness: "pi"}},
			{Enabled: true, Record: protocol.AgentRecord{ID: f.dupID, Host: host, HostKey: f.hostFP, Label: "Pi", Harness: "pi"}},
		},
	}, nil
}

func (f *mentionGuardFixture) ChangeAgent(context.Context, AgentCatalogChange) (AgentCatalogChangeResult, error) {
	return AgentCatalogChangeResult{}, ErrRefused
}

func (f *mentionGuardFixture) rooms() ([]DMSummary, map[string]DMThread) {
	selfPerson := strings.Repeat("1", 32)
	me := PersonView{Person: selfPerson, Label: "Sergey", Address: "admin/linux-laptop", Fingerprint: f.hostFP, State: PersonSelf, Published: true}
	agent := func(pid, id string, h PersonView) AgentView {
		return AgentView{
			PID: strings.Repeat(pid, 32), AgentID: id, State: "active", StateText: "Ready",
			Host: h, HostHere: true, Inviter: me, Shared: []string{}, TasksFrom: []PersonView{me},
			Invited: f.now(), CanAsk: true, CanDismiss: true, Member: true,
		}
	}
	members := []GroupMemberView{{PersonView: me, Admin: true}}
	msg := func(id, body string) DMMessage {
		return DMMessage{ID: strings.Repeat(id, 32), Dir: "out", From: me.Address, Kind: KindMessage, Body: body, At: f.now().Add(-5 * time.Minute), State: "delivered"}
	}
	sum1 := DMSummary{ID: f.conv, Kind: "group", Title: "My agents", Peer: me, Members: members, Created: f.now().Add(-time.Hour), LastAt: f.now(), Count: 1}
	t1 := DMThread{ID: f.conv, Kind: "group", Title: "My agents", Role: "member", Peer: me, Members: members, Created: f.now().Add(-time.Hour), Mine: true,
		Messages: []DMMessage{msg("m", "Hello")}, Agents: []AgentView{agent("1", f.piID, me)}}
	sum2 := DMSummary{ID: f.dupConv, Kind: "group", Title: "Dup agents", Peer: me, Members: members, Created: f.now().Add(-time.Hour), LastAt: f.now(), Count: 1}
	t2 := DMThread{ID: f.dupConv, Kind: "group", Title: "Dup agents", Role: "member", Peer: me, Members: members, Created: f.now().Add(-time.Hour), Mine: true,
		Messages: []DMMessage{msg("n", "Hi")}, Agents: []AgentView{agent("2", f.piID, me), agent("3", f.dupID, me)}}
	return []DMSummary{sum1, sum2}, map[string]DMThread{f.conv: t1, f.dupConv: t2}
}

func (f *mentionGuardFixture) Overview() (Overview, error) {
	o, err := f.Fixture.Overview()
	sums, _ := f.rooms()
	o.DMs = append(o.DMs, sums...)
	return o, err
}

func (f *mentionGuardFixture) DM(id string) (DMThread, error) {
	_, threads := f.rooms()
	if t, ok := threads[id]; ok {
		return t, nil
	}
	return f.Fixture.DM(id)
}

// Regression for Android IME mention-span preservation and visible plain-text
// @<agent> warning in 1-member My agents rooms (and duplicate-label safety).
func TestMentionGuardRendered(t *testing.T) {
	if testing.Short() {
		t.Skip("rendered")
	}
	f := NewFixture(time.Now)
	selfPerson := strings.Repeat("1", 32)
	hostFP := "aaaa1111-2222-3333-4444"
	f.me = Me{Address: "admin/linux-laptop", Fingerprint: hostFP}
	f.person = &PersonView{Person: selfPerson, Label: "Sergey", Address: "admin/linux-laptop", Fingerprint: hostFP, State: PersonSelf, Published: true}
	f.role = RolePerson
	p := &mentionGuardFixture{
		Fixture: f,
		conv:    strings.Repeat("a", 64),
		dupConv: strings.Repeat("b", 64),
		piID:    strings.Repeat("a", 32),
		dupID:   strings.Repeat("b", 32),
		hostFP:  hostFP,
	}

	ts := httptest.NewUnstartedServer(nil)
	ts.Config.Handler = New(p, ts.Listener.Addr().String(), testToken).Handler()
	ts.Start()
	t.Cleanup(ts.Close)
	privateScreenshots(t)
	out := browserCheck(t, "testdata/mention_guard_rendered.cjs", ts.URL+"/?t="+testToken, p.conv, p.dupConv)
	if !strings.Contains(out, "mention guard rendered PASS") {
		t.Fatalf("no pass line:\n%s", out)
	}
	t.Logf("%s", out)
}
