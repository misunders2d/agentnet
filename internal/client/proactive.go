package client

import (
	"context"
	"database/sql"
	"errors"
	"fmt"

	"github.com/misunders2d/agentnet/internal/envelope"
	"github.com/misunders2d/agentnet/internal/protocol"
)

// SendAgentMessage sends an ordinary turn as one exact locally hosted agent.
// Its current invitation is authority; no incoming request or reply is invented.
func (a *Agent) SendAgentMessage(ctx context.Context, pid, topic, body string, files ...OutgoingFile) (ConvSent, error) {
	return a.sendAgentMessage(ctx, pid, "", 0, &topic, body, files)
}

// SendAgentMessageForRun defaults to the signed topic of the exact running
// request. An explicit destination remains subject to the same invitation.
func (a *Agent) SendAgentMessageForRun(ctx context.Context, pid, cause string, attempt int, destination *string, body string, files ...OutgoingFile) (ConvSent, error) {
	if cause == "" {
		return ConvSent{}, errRoomRun
	}
	return a.sendAgentMessage(ctx, pid, cause, attempt, destination, body, files)
}

func (a *Agent) proactiveParticipation(pid string) (ParticipationInfo, error) {
	p, err := a.Participation(pid)
	if err != nil {
		return p, err
	}
	if !p.HostHere || p.Host.Fingerprint != a.Self().Fingerprint() || !p.Claimable() || p.Role != "" {
		return p, errors.New("choose an active agent participation hosted on this device")
	}
	if enabled, err := a.agentEnabled(p.AgentID); err != nil || !enabled {
		return p, errors.New("the invited agent is not enabled on this device")
	}
	return p, nil
}

func (a *Agent) sendAgentMessage(ctx context.Context, pid, cause string, attempt int, destination *string, body string, files []OutgoingFile) (ConvSent, error) {
	p, err := a.proactiveParticipation(pid)
	if err != nil {
		return ConvSent{}, err
	}
	topic := ""
	if destination != nil {
		topic = *destination
	}
	if cause != "" {
		ref, err := roomRunReference(a.store.db, p, cause, attempt)
		if err != nil {
			return ConvSent{}, err
		}
		if destination == nil {
			topic, err = topicReference(a.store.db, p.Conv, ref, "")
			if err != nil {
				return ConvSent{}, err
			}
		}
	}
	if p.Topic != nil {
		if topic != *p.Topic && (cause != "" || topic != "") {
			return ConvSent{}, errParticipationTopic
		}
		topic = *p.Topic
	}
	root, raw, found, err := a.store.conversation(p.Conv)
	if err != nil {
		return ConvSent{}, err
	}
	if !found {
		return ConvSent{}, errors.New("the admitted conversation is not held here")
	}
	var audience *envelope.HumanTurn
	if p.Member {
		audience, err = a.roomReaders(p.Conv, p.PID, topic)
	} else if root.Kind == protocol.ConvKindDM {
		audience, err = a.livePlan(ctx, p.Conv, p.PID, p.PID, topic)
	}
	if err != nil {
		return ConvSent{}, err
	}
	out := ConvOutgoing{Kind: envelope.KindMessage, Body: body, Topic: topic, Files: files, PID: p.PID, AgentID: p.AgentID, Origin: envelope.OriginAgentPrefix + "proactive", Emotion: "neutral", human: audience}
	out.claim = func(tx *sql.Tx, _ string) error {
		if cause != "" {
			if _, err := roomRunReference(tx, p, cause, attempt); err != nil {
				return err
			}
		}
		return a.proactiveAuthority(tx, envelope.Inner{Conv: p.Conv, PID: p.PID, AgentID: p.AgentID, Topic: topic})
	}
	var sent ConvSent
	if root.Kind == protocol.ConvKindGroup || p.External || audience != nil {
		sent, err = a.sendExternalParticipation(ctx, root, raw, p, out)
	} else {
		sent, err = a.SendConv(ctx, p.Conv, out)
	}
	if err == nil {
		sent.Note = a.proactiveAgentTagNote(p, topic, body)
	}
	return sent, err
}

// Guidance is best effort and has no effect on the message or its delivery.
func (a *Agent) proactiveAgentTagNote(from ParticipationInfo, topic, body string) string {
	targets := taggedAgents(body)
	if len(targets) == 0 {
		return ""
	}
	m, err := a.dmMembers(from.Conv)
	if err != nil {
		return ""
	}
	for _, pid := range targets {
		if pid == from.PID {
			continue
		}
		to, err := participationIn(a.store.db, from.Conv, pid, m, a.Address)
		if err != nil || to.Role != "" || !to.Claimable() || to.Topic != nil && *to.Topic != topic {
			continue
		}
		if m.group != nil {
			return fmt.Sprintf(`Note: agent tags in chat updates start no work. A group member's agent running in this topic can delegate with agentnet room ask --pid %s --kind task "..." or use --kind question for a question.`, to.PID)
		}
		return fmt.Sprintf("Note: agent tags in chat updates start no work. To hand off to agent PID %s in this chat, use its exact tag in your final reply.", to.PID)
	}
	return ""
}

func (a *Agent) proactiveAuthority(q dbq, in envelope.Inner) error {
	m, err := membersIn(q, in.Conv)
	if err != nil {
		return err
	}
	p, err := participationIn(q, in.Conv, in.PID, m, a.Address)
	if err != nil {
		return err
	}
	if !p.Claimable() || p.Role != "" || p.Host.Address != a.Address || p.Host.Fingerprint != a.Self().Fingerprint() || p.AgentID != in.AgentID {
		return errors.New("the exact agent participation is no longer active on this host")
	}
	return checkParticipationTopic(q, p.Topic, in)
}

// Recheck current signed admission at handover, including copies queued before
// removal. Normal answers retain their separate immutable-request checks.
func (a *Agent) proactiveDeliveryGate(env envelope.Envelope) (bool, error) {
	var in envelope.Inner
	err := a.store.db.QueryRow(`SELECT conv,pid,coalesce(agent_id,''),coalesce(topic,'') FROM outbox WHERE id=? AND kind='message' AND origin='agent:proactive' AND sub IS NULL AND status IS NULL AND reply_to IS NULL AND target IS NULL`, env.ID).Scan(&in.Conv, &in.PID, &in.AgentID, &in.Topic)
	if errors.Is(err, sql.ErrNoRows) {
		return true, nil
	}
	if err != nil {
		return false, err
	}
	if err = a.proactiveAuthority(a.store.db, in); err != nil {
		return false, a.store.setOutboxState(env.ID, stateNotDelivered, "not sent: "+err.Error(), "")
	}
	return true, nil
}
