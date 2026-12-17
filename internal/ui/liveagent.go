package ui

import (
	"context"
	"errors"
	"slices"
	"strings"
	"time"

	"github.com/misunders2d/agentnet/internal/client"
	"github.com/misunders2d/agentnet/internal/envelope"
	"github.com/misunders2d/agentnet/internal/protocol"
)

// Agents in DMs on the page, through the client's participation API only.
// An agent joins a DM when a member invites the agent on a member's device
// and that device's person accepts; either person ends it. Nothing here
// runs an agent: what is asked of it is held for the host's person.

// maxClaimedUnix bounds a time a sender wrote (unix seconds) that the page
// shows: 9999-01-01T00:00:00Z, so its year stays within what JSON can
// carry (0–9999) in any time zone. A later claim is not shown.
const maxClaimedUnix = 253370764800

// dmPeople names the two members of a DM for the page: you and them.
type dmPeople struct {
	me, peer PersonView
	role     string
	group    bool
	admins   map[string]bool
	members  []PersonView
	humans   map[string]client.ParticipationInfo // human participations of the conversation, by PID
	known    map[string]PersonView               // other persons pinned here, by id: names for outside hosts, nothing more (marked: outsider)
}

// humanHidden: a guest sees another guest only once that guest's acceptance
// is held here; a lone shared invitation is inert proof, never shown.
func (p dmPeople) humanHidden(info client.ParticipationInfo) bool {
	return p.role != "member" && !info.HostHere && info.Decision == ""
}

// guestActive: this device is an accepted guest here now, who may address
// the conversation's active assistants under their owners' permissions.
func (p dmPeople) guestActive() bool {
	for _, info := range p.humans {
		if info.HostHere && info.HumanActive() {
			return true
		}
	}
	return false
}

// humanName names a human participation's exact host for the timeline.
func (p dmPeople) humanName(info client.ParticipationInfo, subject bool) string {
	if info.Host.Person != "" && info.Host.Person == p.me.Person {
		if subject {
			return "You"
		}
		return "you"
	}
	if info.Host.Label != "" {
		return info.Host.Label
	}
	return info.Host.Address
}

// eventShown says whether a participation record gets its own timeline row.
// For people: hidden while inert for a guest, one row per signed event, and
// an original's copy of another person's event shared onward is not a new row.
func (p dmPeople) eventShown(m client.ConvMessage, seen map[string]bool) bool {
	ev, err := protocol.ParseParticipationEvent([]byte(m.Body))
	if err != nil {
		return true
	}
	if ev.Type == protocol.EventScope && seen["invite/"+ev.PID] {
		return false // the invitation itself is shown
	}
	info, human := p.humans[ev.PID]
	if !human { // one row per exact signed record: each original's shared copy is no new row
		key := ev.Hash()
		if p.group && ev.Role != protocol.RoleHuman {
			// Historical proof belongs in the membership ledger. Multiple
			// authorized dismissals can describe the same live departure.
			if m.Claimed != "" {
				return false
			}
			if ev.Type == protocol.EventDismiss {
				key = "dismiss/" + ev.PID
			}
		}
		if seen[key] {
			return false
		}
		seen[key] = true
		return true
	}
	if p.humanHidden(info) || m.Dir == "out" && ev.Author.Person != p.me.Person {
		return false
	}
	if seen[ev.Hash()] {
		return false
	}
	seen[ev.Hash()] = true
	return true
}

func (p dmPeople) byPerson(id string) (PersonView, bool) {
	if id != "" {
		for _, m := range p.members {
			if m.Person == id {
				return m, true
			}
		}
	}
	switch id {
	case "":
	case p.me.Person:
		return p.me, true
	case p.peer.Person:
		return p.peer, true
	default:
		if v, ok := p.known[id]; ok {
			return v, true
		}
	}
	return PersonView{}, false
}

func (p dmPeople) byKey(fp string) (PersonView, bool) {
	if p.group && fp != "" {
		for _, m := range p.members {
			if m.Fingerprint == fp {
				return m, true
			}
			for _, d := range m.Devices {
				if d.Fingerprint == fp {
					return m, true
				}
			}
		}
	}
	switch fp {
	case "":
	case p.me.Fingerprint:
		return p.me, true
	case p.peer.Fingerprint:
		return p.peer, true
	}
	return PersonView{}, false
}

// outsider: id is named here only because its person is pinned here
// (p.known): not a member of this DM and not an accepted guest in it now.
// Its label is that person's own claim, so it is marked where it is used.
func (p dmPeople) outsider(id string) bool {
	if _, ok := p.known[id]; !ok || id == p.me.Person || id == p.peer.Person {
		return false
	}
	for _, m := range p.members {
		if m.Person == id {
			return false
		}
	}
	for _, info := range p.humans {
		if info.Host.Person == id && info.HumanActive() {
			return false
		}
	}
	return true
}

// who is a person as the subject of a sentence; whose, as an owner.
func (p dmPeople) who(id string) string {
	if id == p.me.Person && id != "" {
		return "You"
	}
	if v, ok := p.byPerson(id); ok {
		if p.outsider(id) {
			if p.group {
				return v.Label + " (outside this group)"
			}
			return v.Label + " (not in this DM)"
		}
		return v.Label
	}
	if p.role == "visitor" && len(p.members) < 2 { // an original not held here may be the author
		return "A DM member"
	}
	if p.group {
		return "An outside agent's owner"
	}
	return "Someone not in this DM"
}

func (p dmPeople) whose(id string) string {
	if id == p.me.Person && id != "" {
		return "your"
	}
	if v, ok := p.byPerson(id); ok {
		if p.outsider(id) {
			if p.group {
				return v.Label + "'s"
			}
			return v.Label + " (not in this DM)'s"
		}
		return v.Label + "'s"
	}
	return "an unknown person's"
}

// people is this installation's person and the DM's other one.
func (l *Live) people(peer client.PersonInfo) dmPeople {
	p := dmPeople{peer: personView(peer)}
	if me, ok, err := l.a.Person(); err == nil && ok {
		p.me = personView(me)
	}
	return p
}

func (l *Live) conversationPeople(c client.ConversationInfo) dmPeople {
	infos, _ := l.a.MessagingParticipations(c.ID)
	return l.conversationPeopleForParticipations(c, infos)
}

func (l *Live) conversationPeopleForParticipations(c client.ConversationInfo, infos []client.ParticipationInfo) dmPeople {
	p := l.people(c.Peer)
	p.role = c.Role
	p.group = c.Kind == protocol.ConvKindGroup
	if p.group {
		p.admins = map[string]bool{}
		if known, err := l.a.KnownPersons(); err == nil {
			p.known = map[string]PersonView{}
			for _, k := range known {
				if k.State == PersonPinned {
					p.known[k.Person] = personView(k)
				}
			}
		}
		if packet, err := l.a.GroupContext(c.ID); err == nil {
			for _, member := range packet.State.EffectiveMembers(packet.Withdrawals) {
				p.admins[member.Person] = member.Admin
			}
		}
	}
	for _, info := range infos {
		if info.Role == protocol.RoleHuman {
			if p.humans == nil {
				p.humans = map[string]client.ParticipationInfo{}
			}
			p.humans[info.PID] = info
		}
	}
	if !p.group {
		if len(infos) > 0 { // records may name an outside host or author
			if known, err := l.a.KnownPersons(); err == nil {
				p.known = map[string]PersonView{}
				for _, k := range known {
					if k.State == PersonPinned {
						p.known[k.Person] = personView(k)
					}
				}
			}
		}
	}
	for _, m := range c.Members { // group persons, or a visitor's two verified originals
		p.members = append(p.members, personView(m))
	}
	return p
}

// eventText says what a participation record does, for the DM's timeline.
func eventText(body string, p dmPeople) string {
	ev, err := protocol.ParseParticipationEvent([]byte(body))
	if err != nil {
		return "A record about an agent that cannot be read here."
	}
	who := p.who(ev.Author.Person)
	if info, human := p.humans[ev.PID]; human || (ev.Type == protocol.EventInvite || ev.Type == protocol.EventScope) && ev.Role == protocol.RoleHuman {
		return humanEventText(ev, info, human, who, p)
	}
	room := "this DM"
	if p.group {
		room = "this group"
	}
	switch ev.Type {
	case protocol.EventInvite, protocol.EventScope: // a scope is the invitation's public part
		host := "an agent"
		if ev.Host != nil {
			host = p.whose(ev.Host.Person) + " agent (on " + ev.Host.Address + ")"
			if p.group {
				host = p.whose(ev.Host.Person) + " agent"
			}
			if p.group && ev.Group != nil && ev.Group.HostRole == "visitor" {
				host = p.whose(ev.Host.Person) + " agent, whose owner is outside this group"
			}
		}
		return who + " invited " + host + " into " + room + "."
	case protocol.EventShare:
		return who + " shared more selected messages with the agent already in " + room + "."
	case protocol.EventAccept:
		if p.group {
			if ev.Author.GroupAdmission == "" {
				return who + " accepted: this outside agent participates with the scope of its invitation."
			}
			return who + " accepted: the agent participates in this group."
		}
		return who + " accepted: the agent joins " + room + "."
	case protocol.EventDecline:
		return who + " declined the invitation for the agent."
	case protocol.EventDismiss:
		return who + " dismissed the agent: it gets nothing more from " + room + "."
	}
	return "A record about an agent (" + ev.Type + ")."
}

// eventFields are a participation record's type and its author, plainly
// (DMMessage.EventType, EventBy): the author's person label as known here,
// whoever that is, else the signing device's address; nothing for a record
// that cannot be read.
func eventFields(body string, p dmPeople) (kind, pid, by string) {
	ev, err := protocol.ParseParticipationEvent([]byte(body))
	if err != nil {
		return "", "", ""
	}
	by = ev.Author.Address
	if v, ok := p.byPerson(ev.Author.Person); ok && v.Label != "" {
		by = v.Label
	} else if info, human := p.humans[ev.PID]; human && info.Host.Person == ev.Author.Person && info.Host.Label != "" {
		by = info.Host.Label
	}
	return ev.Type, ev.PID, by
}

// lastEvent is conv's latest message as a chat list says it when it is a
// participation record (DMSummary.LastEvent): an invitation's public scope
// is its invite.
func lastEvent(m client.ConvMessage, p dmPeople) *LastEvent {
	if m.Sub != envelope.SubEvent {
		return nil
	}
	kind, pid, by := eventFields(m.Body, p)
	if kind == "" {
		return nil
	}
	if kind == protocol.EventScope {
		kind = protocol.EventInvite
	}
	return &LastEvent{Kind: kind, PID: pid, By: by}
}

// humanEventText says what a person's participation record does: people are
// invited, join, decline, leave or are removed; nothing about an agent.
func humanEventText(ev protocol.ParticipationEvent, info client.ParticipationInfo, known bool, who string, p dmPeople) string {
	if known && p.humanHidden(info) {
		return "A participation record not shared here yet."
	}
	guest, Guest := "a person", "A person"
	if known {
		guest, Guest = p.humanName(info, false), p.humanName(info, true)
	} else if ev.Host != nil {
		guest, Guest = ev.Host.Address, ev.Host.Address
		if host, ok := p.byPerson(ev.Host.Person); ok && host.Label != "" {
			guest, Guest = host.Label, host.Label
			if host.Person == p.me.Person {
				guest, Guest = "you", "You"
			}
		}
	}
	room := "this DM"
	if p.group {
		room = "this group"
	}
	switch ev.Type {
	case protocol.EventInvite, protocol.EventScope:
		return who + " invited " + guest + " into " + room + "."
	case protocol.EventAccept:
		return Guest + " joined " + room + "."
	case protocol.EventDecline:
		return Guest + " declined the invitation."
	case protocol.EventDismiss:
		if known && ev.Author.Person == info.Host.Person && ev.Author.Address == info.Host.Address {
			return Guest + " left " + room + "."
		}
		return who + " removed " + guest + " from " + room + "."
	}
	return "A participation record (" + ev.Type + ")."
}

// agentViews projects the participations already resolved for this response.
func (l *Live) agentViews(infos []client.ParticipationInfo, p dmPeople, msgs []client.ConvMessage) []AgentView {
	out := make([]AgentView, 0, len(infos))
	for _, info := range infos {
		if info.Role == protocol.RoleHuman {
			continue
		}
		out = append(out, l.remoteDecision(agentView(info, p, msgs, l.namedAgentReady(info))))
	}
	if p.group {
		unique := map[string]int{}
		var merged []AgentView
		for _, v := range out {
			k := v.Host.Address + "/" + v.Host.Fingerprint + "/" + v.AgentID
			if v.Topic != nil {
				k += "/topic/" + *v.Topic
			}
			if i, ok := unique[k]; ok && (merged[i].State == client.PartActive || merged[i].State == client.PartInvited) && (v.State == client.PartActive || v.State == client.PartInvited) {
				old := merged[i]
				if old.State != client.PartActive && v.State == client.PartActive || old.State == v.State && (len(v.Shared) > len(old.Shared) || len(v.Shared) == len(old.Shared) && (v.Invited.Before(old.Invited) || v.Invited.Equal(old.Invited) && v.PID < old.PID)) {
					merged[i] = v
					v = old
				}
				merged[i].PIDs = append(merged[i].PIDs, v.PIDs...)
				for _, id := range v.Shared {
					if !slices.Contains(merged[i].Shared, id) {
						merged[i].Shared = append(merged[i].Shared, id)
					}
				}
				for _, who := range v.TasksFrom {
					if !slices.ContainsFunc(merged[i].TasksFrom, func(x PersonView) bool { return x.Person == who.Person }) {
						merged[i].TasksFrom = append(merged[i].TasksFrom, who)
					}
				}
				for _, who := range v.Inviters {
					if !slices.ContainsFunc(merged[i].Inviters, func(x PersonView) bool { return x.Person == who.Person }) {
						merged[i].Inviters = append(merged[i].Inviters, who)
					}
				}
				continue
			}
			unique[k] = len(merged)
			merged = append(merged, v)
		}
		for i := range merged {
			grants := map[protocol.GrantRef]bool{}
			for _, info := range infos {
				if slices.Contains(merged[i].PIDs, info.PID) {
					for _, ref := range info.Grant {
						grants[ref] = true
					}
				}
			}
			merged[i].Missing = 0
			for ref := range grants {
				found := slices.ContainsFunc(msgs, func(m client.ConvMessage) bool {
					return m.Sub == "" && m.LID == ref.LID && (m.Key == ref.Fingerprint && !m.Replica || m.ExcerptPID != "" && slices.Contains(merged[i].PIDs, m.ExcerptPID) && m.Claimed == ref.Fingerprint && m.History)
				})
				if !found {
					merged[i].Missing++
				}
			}
		}
		out = merged
	}
	return out
}

// hasResponder says whether this installation has a responder chosen: its
// agent runs nothing without one.
func (l *Live) hasResponder() bool {
	r, err := l.a.Responder()
	return err == nil && r != nil
}

func agentView(info client.ParticipationInfo, p dmPeople, msgs []client.ConvMessage, responder bool) AgentView {
	v := AgentView{Topic: info.Topic, PID: info.PID, PIDs: []string{info.PID}, AgentID: info.AgentID, State: info.State, Host: personView(info.Host), HostHere: info.HostHere,
		Inviter: personView(info.Inviter), OwnerInvited: info.OwnerInvited, Note: info.Note, Shared: []string{}, TasksFrom: []PersonView{}, Held: info.Held}
	v.External, v.Member = info.External, info.Member || p.group && !info.External
	for _, inviter := range info.Inviters {
		v.Inviters = append(v.Inviters, personView(inviter))
	}
	if info.Invited > 0 && info.Invited < maxClaimedUnix { // the inviter's claim: one no page could show is left out
		v.Invited = time.Unix(info.Invited, 0)
	}
	for _, g := range info.Grant {
		found := false
		for _, m := range msgs {
			direct := m.Key == g.Fingerprint && !m.Replica
			claimed := m.ExcerptPID == info.PID && m.Claimed == g.Fingerprint && slices.ContainsFunc(info.Inviters, func(p client.PersonInfo) bool { return p.Address == m.SyncedFrom }) && m.History
			if m.LID == g.LID && m.Sub == "" && (direct || claimed) {
				v.Shared, found = append(v.Shared, m.ID), true
				break
			}
		}
		if !found {
			v.Missing++
		}
	}
	for _, fp := range info.TaskKeys {
		if who, ok := p.byKey(fp); ok {
			v.TasksFrom = append(v.TasksFrom, who)
		}
	}
	host := p.whose(info.Host.Person)
	// One of your own agents that another of your devices runs: decided
	// from here too, sent to that device (MEL-864).
	ownElsewhere := !info.HostHere && info.Role != protocol.RoleHuman && info.Host.Person != "" && info.Host.Person == p.me.Person
	if info.External {
		host = info.Host.Label + "'s"
	}
	switch info.State {
	case client.PartPending:
		v.StateText = "Participation is waiting for verified invitation context."
	case client.PartInvited:
		if info.OwnerInvited {
			v.StateText = "Joining on " + info.Host.Address + ". Waiting for that device to confirm. No further approval is needed."
			if v.HostHere {
				v.StateText = "Joining here. Your invitation already gives permission."
				if !responder {
					v.StateText = "Enable this agent on this computer to finish joining. Your invitation already gives permission."
				}
			}
			if info.Held > 0 {
				v.StateText = "Waiting for this invitation to verify on " + info.Host.Address + ". Your invitation already gives permission."
			}
		} else if v.HostHere {
			v.StateText = p.who(info.Inviter.Person) + " invited your agent. Nothing runs unless you accept."
		} else if ownElsewhere {
			v.StateText = p.who(info.Inviter.Person) + " invited your agent on " + info.Host.Address + ". Nothing runs unless you accept."
		} else {
			v.StateText = "Invited. " + info.Host.Label + " accepts or declines it on " + info.Host.Address + "."
		}
		v.CanDecide, v.CanDismiss = (v.HostHere || ownElsewhere) && !info.OwnerInvited, true
	case client.PartActive:
		v.StateText = "In this DM. It answers what either of you asks it, on " + info.Host.Address + " with " + host +
			" own setup, and is shown only what was shared and what is asked of it here."
		if v.HostHere {
			v.StateText = "In this DM. It answers what either of you asks it, here with your own setup, and is shown only what was shared and what is asked of it here."
			if !responder {
				v.StateText = "In this DM, but no responder is chosen on this computer: what is asked of it waits until you choose one (agentnet responder)."
				if info.AgentID != "" {
					v.StateText = "In this DM, but the selected agent is not ready on this host. Check its local agent configuration."
				}
			}
		}
		v.CanDismiss, v.CanAsk = true, info.Claimable()
	case client.PartDeclined:
		v.StateText = "Declined by " + info.Host.Label + "."
		if v.HostHere {
			v.StateText = "You declined it."
		}
	case client.PartConflict:
		v.StateText = "Its records conflict (" + info.Conflict + "): nothing runs it."
		v.CanDismiss = true
	case client.PartDismissed:
		v.StateText = "Dismissed: it gets nothing more from this DM."
	}
	if info.Held > 0 {
		v.StateText += " Some of its records do not count here yet."
	}
	if p.role == "visitor" {
		v.CanAsk, v.CanDismiss = p.guestActive() && info.Claimable() && !info.HostHere, false
		if info.State == client.PartActive {
			v.StateText = "Invited agent context for this DM's two members. Only selected snapshots and requests addressed to this agent are supplied."
			if p.guestActive() && !info.HostHere {
				v.StateText = "In this conversation, on " + info.Host.Address + ". Ask it with @mention; its owner's permissions decide whether it runs."
			}
		}
	}
	if p.group {
		if info.Member && info.State == client.PartActive && info.Held == 0 && (!v.HostHere || responder) {
			v.StateText = "Member of this group. Can be asked by every member; its owner decides what runs. Stays until explicitly removed."
		}
		if info.Member && info.External {
			v.StateText += " Runs on " + info.Host.Label + "’s device, outside this group; that device receives every new message and file here until the agent is removed."
			v.CanDismiss = p.me.Person == info.Host.Person || p.me.Person == info.Inviter.Person || p.admins[p.me.Person]
		}
		v.StateText = strings.ReplaceAll(strings.ReplaceAll(v.StateText, "this DM", "this group"), "either of you", "current group members")
		if p.role == "visitor" && !info.Member && info.State == client.PartActive {
			v.StateText = "Invited agent context for this group. Only selected snapshots and requests addressed to this agent are supplied."
		}
	}
	if info.Topic != nil {
		where := "Main flow"
		if *info.Topic != "" {
			where = "this topic"
		}
		v.StateText = strings.NewReplacer("this DM", where, "this group", where, "this conversation", where, "every new message and file here", "new messages and files in "+where).Replace(v.StateText)
		if info.State == client.PartActive && info.Held == 0 {
			v.StateText = "Participates only in " + where + ". Its owner decides what runs. Earlier shared copies remain."
		}
	}
	return v
}

// conversation is the one chat listed under id.
func (l *Live) conversation(id string) (client.ConversationInfo, error) {
	c, ok, err := l.a.MessagingConversation(id)
	if err == nil && !ok {
		err = NotFound("no conversation with that id")
	}
	return c, err
}

func (l *Live) agentResult(info client.ParticipationInfo, err error) (AgentView, error) {
	if err != nil {
		if errors.Is(err, client.ErrNoParticipation) {
			return AgentView{}, NotFound("no such agent in a DM here")
		}
		return AgentView{}, Refuse(l.updateSentence(err))
	}
	// The change is stored and signalled. A failed read of what is shown beside
	// it never says it was not: the page reads the chat again anyway.
	var p dmPeople
	var msgs []client.ConvMessage
	c, err := l.conversation(info.Conv)
	if err == nil {
		p = l.conversationPeople(c)
		if len(info.Grant) > 0 {
			msgs, err = l.a.ConversationMessages(info.Conv)
		}
	}
	if err != nil {
		l.a.Logf("agent %s changed; its chat could not be read: %v", info.PID, err)
		info.Grant = nil // unread, not missing
	}
	return l.remoteDecision(agentView(info, p, msgs, l.namedAgentReady(info))), nil
}

// remoteDecision shows a decision this device sent on an invitation another
// of the person's devices hosts: waiting for that device until it answers;
// a refusal says why and lets the person decide again.
func (l *Live) remoteDecision(v AgentView) AgentView {
	if v.HostHere || v.State != client.PartInvited || !v.CanDecide {
		return v
	}
	action, refused, answered, err := l.a.InviteDecisionSent(v.PID)
	if err != nil || action == "" {
		return v
	}
	if refused != "" {
		v.StateText = v.Host.Address + " did not apply your decision: " + refused
		return v
	}
	verb := "let it join"
	if action == "decline" {
		verb = "decline it"
	}
	v.Deciding, v.CanDecide = action, false
	v.StateText = "Sent to " + v.Host.Address + " to " + verb + ". It changes here once that device confirms."
	if answered {
		v.StateText = v.Host.Address + " applied your decision. It changes here once its record arrives."
	}
	return v
}

// InviteAgent implements Participants.
func (l *Live) InviteAgent(d AgentInvite) (AgentView, error) {
	var msgs []client.ConvMessage
	if len(d.Share) > 0 {
		// Shared messages must be in the DM the invitation goes to: the person's
		// current DM when the chat continues an earlier one (client.currentDM).
		conv, err := l.a.MessagingTarget(d.Conv)
		if err != nil {
			return AgentView{}, Refuse("A message chosen to share is not an earlier message of this DM.")
		}
		if msgs, err = l.a.ConversationMessages(conv); err != nil {
			return AgentView{}, err
		}
	}
	var lids []string
	for _, id := range d.Share {
		lid := ""
		for _, m := range msgs {
			if m.ID == id && shareableMessage(m) {
				lid = m.LID
			}
		}
		if lid == "" {
			return AgentView{}, Refuse("A message chosen to share is not an earlier message of this DM.")
		}
		lids = append(lids, lid)
	}
	ctx, cancel := context.WithTimeout(context.Background(), l.timeout)
	defer cancel()
	return l.agentResult(l.a.InviteAgentInScope(client.WithQueuedSend(ctx, ""), d.Conv, strings.TrimSpace(d.Host), d.AgentID, lids, d.TasksFrom, strings.TrimSpace(d.Note), d.Topic))
}

// shareableMessage: a message of this DM that can be shared with an invited
// agent. Own other devices' and own agents' messages are held here as copies
// (replicas): they are this DM's messages too (owner, 2026-11-11). Events,
// deleted messages, excerpts given to another participation and history
// copies (their authorship is only claimed by the device that synced them)
// are not.
func shareableMessage(m client.ConvMessage) bool {
	return m.Sub == "" && m.ExcerptPID == "" && !m.History && !m.Deleted
}

// DecideAgent implements Participants.
func (l *Live) DecideAgent(pid string, accept bool) (AgentView, error) {
	p, err := l.a.Participation(pid)
	if err == nil && p.Role == protocol.RoleHuman {
		return AgentView{}, Refuse("Use the human participation consent action, not an agent action.")
	}
	ctx, cancel := context.WithTimeout(client.WithQueuedSend(context.Background(), ""), l.timeout)
	defer cancel()
	if err == nil && !p.HostHere && l.a.OwnAgentElsewhere(p) {
		if _, err = l.a.DecideInviteRemote(ctx, pid, accept); err == nil {
			l.a.NoteChange() // a device message shown in this chat too: its own write names only that device
		}
		return l.agentResult(p, err)
	}
	if accept {
		return l.agentResult(l.a.AcceptParticipation(ctx, pid))
	}
	return l.agentResult(l.a.DeclineParticipation(ctx, pid))
}

// DismissAgent implements Participants.
func (l *Live) DismissAgent(pid string) (AgentView, error) {
	p, err := l.a.Participation(pid)
	if err != nil {
		return AgentView{}, err
	}
	if p.Role == protocol.RoleHuman {
		return AgentView{}, Refuse("Use the human participation end action, not an agent action.")
	}
	ctx, cancel := context.WithTimeout(context.Background(), l.timeout)
	defer cancel()
	c, err := l.conversation(p.Conv)
	if err != nil {
		return AgentView{}, err
	}
	if c.Kind == protocol.ConvKindGroup {
		infos, e := l.a.Participations(p.Conv)
		if e != nil {
			return AgentView{}, e
		}
		for _, other := range infos {
			if other.PID == pid || other.Role != "" || other.Host.Address != p.Host.Address || other.Host.Fingerprint != p.Host.Fingerprint || other.AgentID != p.AgentID || !sameTopicScope(other.Topic, p.Topic) || other.State != client.PartActive && other.State != client.PartInvited {
				continue
			}
			if _, e = l.a.DismissParticipation(client.WithQueuedSend(ctx, ""), other.PID); e != nil {
				return AgentView{}, e
			}
		}
	}
	return l.agentResult(l.a.DismissParticipation(client.WithQueuedSend(ctx, ""), pid))
}

// AskAgent implements Participants.
func (l *Live) AskAgent(d AgentAsk) (Sent, error) {
	body := strings.TrimSpace(d.Body)
	if envelope.Blank(body) && len(d.Files) == 0 {
		return Sent{}, Refuse("Write what to ask or attach a file first.")
	}
	kind := d.Kind
	if kind == "" {
		kind = envelope.KindQuestion
	}
	if kind != envelope.KindQuestion && kind != envelope.KindTask {
		return Sent{}, Refuse("Choose a question or task for this agent.")
	}
	if len(d.Files) > envelope.MaxAttachments {
		return Sent{}, Refuse("Too many files for one request.")
	}
	receiver, err := l.selectedReplyReceiver(d.ReplyReceiver)
	if err != nil {
		return Sent{}, err
	}
	files, cleanup, err := l.takeStaged(d.Files)
	if err != nil {
		return Sent{}, err
	}
	defer cleanup()
	files, discard := l.withYouTubePreview(files, d.PreviewFile)
	defer discard()
	// Kept as this exact ask before anything can make it wait, like SendDM;
	// its files are kept before cleanup.
	queued, err := l.a.AskAgentReplyInTopicQueued(d.ID, d.PID, kind, body, d.Topic, d.ReplyTo, receiver, d.SendGroup, l.sendWait, files...)
	if err != nil {
		if errors.Is(err, client.ErrNoParticipation) {
			return Sent{}, NotFound("no such agent in a DM here")
		}
		return Sent{}, Refuse(l.updateSentence(err))
	}
	if queued.Sent != nil {
		return Sent{LID: queued.Sent.LID, ID: queued.Sent.ID, State: queued.Sent.State, Detail: queued.Sent.Detail}, nil
	}
	id := queued.Row.ID
	switch queued.Row.State {
	case client.ScheduledSent:
		// Already stored under this id: answer with its stored copies' own
		// custody/delivery state (client.AgentRequest), never a new one.
		if r, e := l.a.AgentRequest(id); e == nil && len(r.Sent.Copies) > 0 {
			return Sent{LID: r.Sent.LID, ID: r.Sent.ID, State: r.Sent.State, Detail: r.Sent.Detail}, nil
		}
	case client.ScheduledNeedsReview:
		return Sent{LID: id, ID: id, State: "failed", Detail: queued.Row.Detail}, nil
	}
	return Sent{LID: id, ID: id, State: "queued", Detail: queued.Row.Detail}, nil
}

func sameTopicScope(a, b *string) bool {
	return a == nil && b == nil || a != nil && b != nil && *a == *b
}
