package ui

import (
	"context"
	"net/http"
	"path/filepath"
	"sync"
	"testing"
	"time"

	"github.com/misunders2d/agentnet/internal/client"
	"github.com/misunders2d/agentnet/internal/protocol"
)

// An invitation's answer is this device's signed decision: it shows at once,
// and the others' copies follow when the relay takes them.
func TestLiveDecisionsDoNotWaitForDelivery(t *testing.T) {
	alice, bob, live, hub := liveWorldHub(t)
	ctx, cancel := context.WithTimeout(t.Context(), 60*time.Second)
	defer cancel()
	code, err := alice.Invite(ctx, "guest", time.Hour, false)
	if err != nil {
		t.Fatal(err)
	}
	guest, err := client.Join(ctx, filepath.Join(t.TempDir(), "guest"), code, "guest")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { guest.Close() })
	for _, a := range []*client.Agent{alice, bob, guest} {
		if _, err := a.CreatePerson(ctx, "Person of "+a.Address); err != nil {
			t.Fatal(err)
		}
	}
	runDaemon(t, alice)
	runDaemon(t, guest)
	var dm string
	waitFor(t, "a DM", func() bool { dm, err = alice.CreateDM(ctx, bob.Address); return err == nil })
	invite := func(who *client.Agent, send func() (client.ParticipationInfo, error)) string {
		t.Helper()
		var p client.ParticipationInfo
		waitFor(t, "an invitation to "+who.Address, func() bool { p, err = send(); return err == nil })
		waitFor(t, "the invitation at "+who.Address, func() bool {
			got, err := who.Participation(p.PID)
			return err == nil && got.State == client.PartInvited && got.Held == 0
		})
		return p.PID
	}
	agent := func() (client.ParticipationInfo, error) {
		return alice.InviteAgent(ctx, dm, bob.Address, nil, nil, "")
	}
	person := func() (client.ParticipationInfo, error) { return alice.InviteHuman(ctx, dm, guest.Address, nil, "") }
	yes, no := true, false
	for _, c := range []struct {
		name, want string
		who        *client.Agent
		send       func() (client.ParticipationInfo, error)
		decide     func(pid string) (string, error)
	}{
		{"decline an agent", client.PartDeclined, bob, agent, func(pid string) (string, error) { v, err := live.DecideAgent(pid, false); return v.State, err }},
		{"accept an agent", client.PartActive, bob, agent, func(pid string) (string, error) { v, err := live.DecideAgent(pid, true); return v.State, err }},
		{"decline as a guest", client.PartDeclined, guest, person, func(pid string) (string, error) {
			v, err := NewLive(guest).ChangeHuman(ctx, GuestAction{Action: "decide", PID: pid, Accept: &no})
			return v.State, err
		}},
		{"accept as a guest", client.PartActive, guest, person, func(pid string) (string, error) {
			v, err := NewLive(guest).ChangeHuman(ctx, GuestAction{Action: "decide", PID: pid, Accept: &yes})
			return v.State, err
		}},
	} {
		pid := invite(c.who, c.send)
		release := make(chan struct{})
		free := sync.OnceFunc(func() { hub.SetHold(nil); close(release) })
		defer free()
		hub.SetHold(func(r *http.Request) {
			if r.Header.Get(protocol.HeaderAgent) == c.who.Address && r.Method == "POST" && r.URL.Path == "/v1/messages" {
				<-release
			}
		})
		started := time.Now()
		got, err := c.decide(pid)
		if took := time.Since(started); err != nil || got != c.want || took >= time.Second {
			t.Fatalf("%s: %q %v after %v", c.name, got, err, took)
		}
		free()
		waitFor(t, c.name+" reaches the inviter", func() bool {
			p, err := alice.Participation(pid)
			return err == nil && p.State == c.want
		})
	}
}

// A change already stored is never reported as failed because the chat beside
// it could not be read.
func TestLiveAgentResultPastAFailedRead(t *testing.T) {
	_, _, live := liveWorld(t)
	v, err := live.agentResult(client.ParticipationInfo{PID: protocol.NewID(), Conv: protocol.NewID(), State: client.PartActive, Grant: []protocol.GrantRef{{LID: protocol.NewID()}}}, nil)
	if err != nil || v.State != client.PartActive || v.Missing != 0 {
		t.Fatalf("a stored change reads as %+v %v", v, err)
	}
}
