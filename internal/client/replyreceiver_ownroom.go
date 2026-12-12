package client

import (
	"encoding/json"

	"github.com/misunders2d/agentnet/internal/envelope"
	"github.com/misunders2d/agentnet/internal/protocol"
)

// MEL-744: an own agent asking another own agent from a Pi, OMP, Claude Code,
// Codex or Antigravity session posts in the person's "My agents" room, in its
// job's topic, and its answer returns to the asking session. Topic-only
// copies otherwise refuse a selected agent or session as reply receiver
// (checkTopicReplyReceiver). This narrow exception holds only for the exact
// triple: the person's own My agents room, the asked participation invited
// into exactly this topic on one of the person's own current devices (no
// visitor, no guest), and a live session registered in this home.

// allowOwnRoomSession arms the exception for a send in conv; it never
// widens anything outside the person's own My agents room.
func (a *Agent) allowOwnRoomSession(conv string, b *replyBinding) error {
	if b == nil || b.receiver.Kind != "live_session" {
		return nil
	}
	own, err := a.builtInGroup(conv)
	if err != nil || !own {
		return err
	}
	devices, err := a.OwnHumanDevices()
	if err != nil {
		return err
	}
	hosts := map[string]string{a.Address: a.Self().Fingerprint()}
	for _, d := range devices {
		hosts[d.Address] = d.Fingerprint
	}
	b.ownRoom = func(q dbq, in envelope.Inner) (bool, error) {
		return a.ownRoomSessionReceiver(q, b.receiver, conv, hosts, in)
	}
	return nil
}

// ownRoomSessionReceiver checks the triple inside the sending transaction.
// Anything unexpected is false: the caller then refuses as before.
func (a *Agent) ownRoomSessionReceiver(q dbq, r ReplyReceiver, room string, hosts map[string]string, in envelope.Inner) (bool, error) {
	if r.Kind != "live_session" || r.Host != nil || r.OnClose != nil || r.AgentID != "" || in.Conv != room || in.PID == "" {
		return false, nil
	}
	registered, err := replySessionIn(q, r.SessionHandle)
	if err != nil || !registered.Active || a.checkReplySession(q, registered) != nil {
		return false, nil
	}
	rows, err := q.Query(`SELECT event FROM participation_events WHERE conv=? AND pid=?`, in.Conv, in.PID)
	if err != nil {
		return false, err
	}
	defer rows.Close()
	seen := 0
	for rows.Next() {
		var raw string
		if err := rows.Scan(&raw); err != nil {
			return false, err
		}
		var e protocol.ParticipationEvent
		if json.Unmarshal([]byte(raw), &e) != nil || e.PID != in.PID || e.Parent != "" || e.Role != "" {
			return false, nil
		}
		if e.Topic != nil && checkParticipationTopic(q, e.Topic, in) != nil {
			return false, nil
		}
		if e.Type != protocol.EventInvite && e.Type != protocol.EventScope {
			continue
		}
		// Invited (or scoped) by one of the person's own devices, into exactly
		// this topic, for an agent on one of the person's own devices, never as
		// a visitor (another person's agent) or a guest.
		own := func(address, fingerprint string) bool { return hosts[address] != "" && hosts[address] == fingerprint }
		if e.Topic == nil || e.Host == nil || e.Host.AgentID == "" || e.Until != 0 || !own(e.Host.Address, e.Host.Fingerprint) ||
			!own(e.Author.Address, e.Author.Fingerprint) || e.Group == nil || e.Group.HostRole != "member" {
			return false, nil
		}
		seen++
	}
	if err := rows.Err(); err != nil {
		return false, err
	}
	return seen > 0, nil
}
