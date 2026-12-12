package client

import (
	"bytes"
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"time"

	"github.com/misunders2d/agentnet/internal/envelope"
	"github.com/misunders2d/agentnet/internal/protocol"
)

// ResourceScopeMeta is one topic's own LWW register revision and writer.
type ResourceScopeMeta struct {
	Rev    int64  `json:"rev"`
	Writer string `json:"writer,omitempty"`
	LID    string `json:"lid,omitempty"`
}

// ConversationResources holds the group-wide links register (topic="") and
// every topic's independent links register (MEL-914). Links are context only:
// they grant no provider access or execution authority.
type ConversationResources struct {
	Links     []protocol.ResourceLink            `json:"links"`
	Topics    map[string][]protocol.ResourceLink `json:"topics,omitempty"`
	TopicMeta map[string]ResourceScopeMeta       `json:"topic_meta,omitempty"`
	Rev       int64                              `json:"rev"`
	Writer    string                             `json:"writer"`
	LID       string                             `json:"lid"`
}

// ForTopic is the links one topic shows: group-wide ones, then the topic's
// own. Main ("") shows only group-wide links; no topic sees another's.
func (r ConversationResources) ForTopic(topic string) []protocol.ResourceLink {
	links := append([]protocol.ResourceLink{}, r.Links...)
	if topic != "" {
		links = append(links, r.Topics[topic]...)
	}
	return links
}

var ErrConversationResourcesStale = errors.New("shared links changed; reopen the current links before saving")

// ConversationResources reads shared metadata only for a current member device.
// Guest projections and agent-job admission remain separate existing boundaries.
func (a *Agent) ConversationResources(conv string) (ConversationResources, error) {
	result := ConversationResources{Links: []protocol.ResourceLink{}}
	members, err := a.dmMembers(conv)
	if err != nil {
		return result, err
	}
	if members.group == nil || !members.device(a.Address, a.Self().Fingerprint()) {
		return result, errors.New("shared links require current group membership")
	}
	record, _, err := sharedTopicResources(a.store.db, conv, "")
	if err != nil {
		return result, err
	}
	if record.resources != "" {
		if err = json.Unmarshal([]byte(record.resources), &result.Links); err != nil {
			return result, err
		}
	}
	result.Rev, result.Writer, result.LID = record.Rev, record.Writer, record.LID
	rows, err := a.store.db.Query(`SELECT topic,res_rev,res_writer,res_lid,resources FROM topic_shared_titles WHERE conv=? AND topic!='' AND res_rev>0 ORDER BY topic`, conv)
	if err != nil {
		return result, err
	}
	defer rows.Close()
	for rows.Next() {
		var (
			topic, writer, lid, raw string
			rev                     int64
		)
		if err = rows.Scan(&topic, &rev, &writer, &lid, &raw); err != nil {
			return result, err
		}
		var links []protocol.ResourceLink
		if raw != "" {
			if err = json.Unmarshal([]byte(raw), &links); err != nil {
				return result, err
			}
		}
		if result.TopicMeta == nil {
			result.TopicMeta = map[string]ResourceScopeMeta{}
		}
		result.TopicMeta[topic] = ResourceScopeMeta{Rev: rev, Writer: writer, LID: lid}
		if len(links) > 0 {
			if result.Topics == nil {
				result.Topics = map[string][]protocol.ResourceLink{}
			}
			result.Topics[topic] = links
		}
	}
	if err = rows.Err(); err != nil {
		return result, err
	}
	return result, nil
}

// SetConversationResources uses ordinary human-member metadata admission and
// each scope's independent transactional stale-edit fence (MEL-914). Editing
// one topic never conflicts with or erases concurrent edits in another topic
// or in the whole-group register. It never starts a job.
func (a *Agent) SetConversationResources(ctx context.Context, conv, topic string, links []protocol.ResourceLink, rev int64, writer string) (ConversationResources, error) {
	current, err := a.ConversationResources(conv)
	if err != nil {
		return current, err
	}
	if topic != "" && !protocol.ValidID(topic) {
		return current, errors.New("shared links need an exact topic id")
	}
	scopeCur, _, err := sharedTopicResources(a.store.db, conv, topic)
	if err != nil {
		return current, err
	}
	if scopeCur.Rev != rev || scopeCur.Writer != writer || rev >= protocol.MaxTopicTitleRevision {
		return current, ErrConversationResourcesStale
	}
	if links == nil {
		links = []protocol.ResourceLink{}
	}
	if err = protocol.ValidateResourceLinks(links); err != nil {
		return current, err
	}
	_, err = a.SendConv(ctx, conv, ConvOutgoing{Kind: envelope.KindMessage, Topic: topic, TopicEvent: &envelope.TopicEvent{Action: "resources", Resources: &links, Rev: rev + 1}, expectedMeta: &ResourceScopeMeta{Rev: rev, Writer: writer}})
	if err != nil {
		if errors.Is(err, ErrSharedTopicTitleStale) {
			err = ErrConversationResourcesStale
		}
		return current, err
	}
	return a.ConversationResources(conv)
}

// An accepted local admission republishes every current resource scope as an
// ordinary signed human turn. The publication ledger, membership installation,
// outbox and register CAS commit together; receivers never initiate this work.
func (a *Agent) groupResourcesPublicationCopies(ctx context.Context, packet GroupContext, invitation string, carriers []outCopy) ([]outCopy, func(*sql.Tx) error, error) {
	if invitation == "" {
		return nil, nil, nil
	}
	type scopeEntry struct {
		topic string
		old   SharedTopicTitleRecord
		m     ConvOutgoing
		lid   string
	}
	var entries []scopeEntry
	if old, found, err := sharedTopicResources(a.store.db, packet.State.Conv, ""); err != nil {
		return nil, nil, err
	} else if found && old.resources != "" {
		entries = append(entries, scopeEntry{topic: "", old: old})
	}
	rows, err := a.store.db.Query(`SELECT topic,res_rev,res_writer,res_lid,resources FROM topic_shared_titles WHERE conv=? AND topic!='' AND res_rev>0 ORDER BY topic`, packet.State.Conv)
	if err != nil {
		return nil, nil, err
	}
	for rows.Next() {
		var e scopeEntry
		if err = rows.Scan(&e.topic, &e.old.Rev, &e.old.Writer, &e.old.LID, &e.old.resources); err != nil {
			rows.Close()
			return nil, nil, err
		}
		entries = append(entries, e)
	}
	if err = rows.Close(); err != nil {
		return nil, nil, err
	}
	if len(entries) == 0 {
		return nil, nil, nil
	}
	r, err := groupInvitationIn(a.store.db, invitation, "out")
	if err != nil {
		return nil, nil, err
	}
	var consent protocol.GroupConsent
	member, present := packet.State.Member(r.Proposal.Target)
	if json.Unmarshal(r.consent, &consent) != nil || consent.Validate() != nil || consent.Invitation != invitation || consent.Admission == nil ||
		!present || member.Admission.Hash() != consent.Admission.Hash() || r.Proposal.Seq != packet.State.Seq ||
		r.Proposal.Prev != packet.State.Prev || r.Proposal.Root.ID() != packet.Root.ID() ||
		r.Inviter != a.Address || r.peerFP != a.Self().Fingerprint() {
		return nil, nil, ErrGroupInvitationStale
	}
	if err = groupTurnCheck(a.store.db, packet, a.Address, a.Self().Fingerprint()); err != nil {
		return nil, nil, err
	}
	admission, err := groupMemberAdmission(a.store.db, packet, a.Address, a.Self().Fingerprint())
	if err != nil {
		return nil, nil, err
	}
	me, _, err := a.store.selfPerson(a.Address)
	if err != nil {
		return nil, nil, err
	}
	selfRosterHash := me.roster.Hash()
	admissionHash := admission.Hash()
	root, _ := json.Marshal(packet.Root)
	var copies []outCopy
	for i := range entries {
		e := &entries[i]
		var links []protocol.ResourceLink
		if err = json.Unmarshal([]byte(e.old.resources), &links); err != nil {
			return nil, nil, err
		}
		e.m = ConvOutgoing{Topic: e.topic, TopicEvent: &envelope.TopicEvent{Action: "resources", Resources: &links, Rev: e.old.Rev + 1}}
		if err = a.prepareSharedTopicMetadata(packet.State.Conv, &e.m); err != nil {
			return nil, nil, err
		}
		e.lid = protocol.NewID()
		seen := map[string]bool{}
		for _, carrier := range carriers {
			if carrier.in.PID != "" || seen[carrier.env.To] {
				continue
			}
			seen[carrier.env.To] = true
			key, err := a.sendKey(ctx, carrier.env.To)
			if err != nil {
				return nil, nil, err
			}
			if err = groupTurnCheck(a.store.db, packet, key.Address, key.Fingerprint()); err != nil {
				return nil, nil, err
			}
			person, ok, err := a.store.personByAddress(key.Address)
			if err != nil {
				return nil, nil, err
			}
			if !ok {
				return nil, nil, ErrGroupContextPending
			}
			fan := []envelope.Fan{{Person: me.roster.Person, Roster: selfRosterHash}}
			if person.roster.Person != me.roster.Person {
				fan = append(fan, envelope.Fan{Person: person.roster.Person, Roster: person.roster.Hash()})
			}
			in := envelope.Inner{V: envelope.Version2, ID: protocol.NewID(), LID: e.lid, From: a.Address, To: key.Address, TS: time.Now().Unix(), Kind: envelope.KindMessage, Conv: packet.State.Conv, Topic: e.topic, Root: root, TopicEvent: e.m.TopicEvent, Origin: envelope.OriginUI, Replica: person.roster.Person == me.roster.Person, Fan: fan}
			recipient, err := key.Recipient()
			if err != nil {
				return nil, nil, err
			}
			sealed, err := envelope.Seal(in, a.id.Sign, recipient)
			if err != nil {
				return nil, nil, err
			}
			copies = append(copies, outCopy{in: in, env: sealed, state: stateQueued, required: protocol.CapGroup, recipientFP: key.Fingerprint(), groupAdmission: admissionHash, resourcesCap: true, topicResourcesCap: e.topic != ""})
		}
	}
	check := func(tx *sql.Tx) error {
		intent, e := groupInvitationIn(tx, invitation, "out")
		if e != nil {
			return e
		}
		if !bytes.Equal(intent.consent, r.consent) || intent.Inviter != r.Inviter || intent.peerFP != r.peerFP ||
			(intent.State != "accepted" && intent.State != "history-unavailable" && intent.State != "published" && intent.State != "published-history-unavailable") {
			return ErrGroupInvitationStale
		}
		for _, copy := range copies {
			if e := groupTurnCheck(tx, packet, copy.env.To, copy.recipientFP); e != nil {
				return e
			}
			for _, fan := range copy.in.Fan {
				person, ok, e := personByIDIn(tx, fan.Person)
				if e != nil {
					return e
				}
				if !ok || person.roster.Hash() != fan.Roster {
					return ErrGroupContextPending
				}
			}
		}
		for _, entry := range entries {
			current, found, e := sharedTopicResources(tx, packet.State.Conv, entry.topic)
			if e != nil {
				return e
			}
			if !found || current != entry.old {
				return ErrSharedTopicTitleStale
			}
			var scopeCopies []outCopy
			for _, copy := range copies {
				if copy.in.LID == entry.lid {
					scopeCopies = append(scopeCopies, copy)
				}
			}
			if e := entry.m.beforeStore(tx, scopeCopies, envelope.Inner{}); e != nil {
				return e
			}
		}
		return nil
	}
	return copies, check, nil
}
