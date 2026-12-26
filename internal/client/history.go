package client

import (
	"bytes"
	"context"
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"errors"
	"strings"
	"time"

	"github.com/misunders2d/agentnet/internal/envelope"
	"github.com/misunders2d/agentnet/internal/identity"
	"github.com/misunders2d/agentnet/internal/lockfile"
	"github.com/misunders2d/agentnet/internal/protocol"
)

// Conversation history across one person's devices (owner decision
// 2026-09-29: the same chats, with their history, on every device).
//
// A device of the person forwards what it holds to another device of the
// same person as history: an envelope (sub "history", a replica) from that
// device, carrying one HistoryItem: a message as it was sent or received,
// with the key it was sent under (claimed: the forwarding device vouches for
// it; the original signature covered ciphertext for another device, so it
// cannot travel). Roots travel with every envelope and keep their creator's
// signature; participation events keep their author's.
//
// Two paths, both through the outbox (durable, receipted, resumed after a
// restart):
//
//   - the snapshot: after linking a device, or discovering a current own
//     human device with no local job, it walks its rows a page per sync (saved
//     position, same transaction as the page queued), until it reaches the
//     end;
//   - forwarding: a device that admits a message sent to an older roster of
//     its person (fan) forwards it to the devices that roster lacks, in the
//     same transaction as it admits it. Every such device forwards; copies
//     beyond the first are duplicates, stored once.
//
// A history copy never runs, answers, alerts or reminds; it is shown as
// synced from the device that forwarded it, and gives way to a copy of the
// same message received directly (convstore.go: addConvInbox).

// HistoryItem is one message (or participation event, as the message that
// carried it) forwarded as history.
type HistoryItem struct {
	GroupHistory   *GroupContext           `json:"group_history,omitempty"` // inert original authority; never installed as live context
	V              int                     `json:"v"`
	From           string                  `json:"from"`
	FromKey        string                  `json:"from_key"` // the key it was sent under (claimed)
	ID             string                  `json:"id"`
	LID            string                  `json:"lid"`
	TS             int64                   `json:"ts"`
	Kind           string                  `json:"kind"`
	Body           string                  `json:"body"`
	ReplyTo        string                  `json:"reply_to,omitempty"`
	Status         string                  `json:"status,omitempty"`
	Sub            string                  `json:"sub,omitempty"`
	Origin         string                  `json:"origin,omitempty"`
	Emotion        string                  `json:"emotion,omitempty"`
	Target         *envelope.Target        `json:"target,omitempty"`
	PID            string                  `json:"pid,omitempty"`
	Attachments    []envelope.Attachment   `json:"attachments,omitempty"` // manifests (name, size, sha256); no blob for the new device
	At             int64                   `json:"at"`                    // when the forwarding device got or sent it (unix ms): its place in the conversation
	Ref            *envelope.Ref           `json:"ref,omitempty"`         // a control's target (controls.go)
	AgentID        string                  `json:"agent_id,omitempty"`
	GroupAdmission string                  `json:"group_admission,omitempty"` // only direct live admission, vouched for by an own linked device
	ReceiverRoute  *envelope.ReceiverRoute `json:"receiver_route,omitempty"`  // provenance only; history never installs a delegation
	Human          *envelope.HumanTurn     `json:"human,omitempty"`           // unchanged captured audience; never recomputed
	Quote          string                  `json:"quote,omitempty"`
	TopicDone      bool                    `json:"topic_done,omitempty"`
	Topic          string                  `json:"topic,omitempty"`
	TopicEvent     *envelope.TopicEvent    `json:"topic_event,omitempty"`
	SendGroup      string                  `json:"send_group,omitempty"`
	Followup       *envelope.FollowupRef   `json:"followup,omitempty"` // inert explicit request provenance
}

// inner is the item as the message it records.
func (h HistoryItem) inner(conv string) envelope.Inner {
	in := envelope.Inner{Followup: h.Followup, V: envelope.Version2, ID: h.ID, From: h.From, TS: h.TS, Kind: h.Kind, Body: h.Body, ReplyTo: h.ReplyTo, Quote: h.Quote, Topic: h.Topic, TopicEvent: h.TopicEvent, TopicDone: h.TopicDone,
		SendGroup: h.SendGroup, Status: h.Status, Sub: h.Sub, Origin: h.Origin, Emotion: h.Emotion, Target: h.Target, PID: h.PID, Conv: conv, LID: h.LID, Replica: true, AgentID: h.AgentID, ReceiverRoute: h.ReceiverRoute, Human: h.Human}
	if envelope.IsControl(h.Sub) { // a control travels as history with its target reference
		in.V, in.Ref = envelope.Version3, h.Ref
	}
	for _, a := range h.Attachments {
		in.Attachments = append(in.Attachments, envelope.Attachment{Name: a.Name, Size: a.Size, SHA256: a.SHA256})
	}
	return in
}

func itemOf(in envelope.Inner, key string, at int64) HistoryItem {
	h := HistoryItem{Followup: in.Followup, SendGroup: in.SendGroup, V: 1, From: in.From, FromKey: key, ID: in.ID, LID: in.LID, TS: in.TS, Kind: in.Kind, Body: in.Body, ReplyTo: in.ReplyTo, Quote: in.Quote, Topic: in.Topic, TopicEvent: in.TopicEvent, TopicDone: in.TopicDone,
		Status: in.Status, Sub: in.Sub, Origin: in.Origin, Emotion: in.Emotion, Target: in.Target, PID: in.PID, At: at, Ref: in.Ref, AgentID: in.AgentID, ReceiverRoute: in.ReceiverRoute, Human: in.Human}
	for _, a := range in.Attachments {
		h.Attachments = append(h.Attachments, envelope.Attachment{Name: a.Name, Size: a.Size, SHA256: a.SHA256})
	}
	return h
}

// historyCopy seals item as history for the device to, in conversation
// conv (root raw).
func (a *Agent) historyCopy(to identity.Public, conv string, raw []byte, item HistoryItem, proofs ...*groupControlIngressProof) (outCopy, error) {
	return a.historyCopyWith(to, conv, raw, item, nil, proofs...)
}

func (a *Agent) historyCopyWith(to identity.Public, conv string, raw []byte, item HistoryItem, cache *historyPrepCache, proofs ...*groupControlIngressProof) (outCopy, error) {
	var root protocol.ConvRoot
	var err error
	if cache != nil {
		if c, ok := cache.convs[conv]; ok && c.err == nil && bytes.Equal(c.raw, raw) {
			root = c.root
		}
	}
	if root.Kind == "" {
		root, err = protocol.ParseConvRoot(raw)
		if err != nil {
			return outCopy{}, err
		}
	}
	if externalDM(root) {
		var me personRow
		var ok bool
		if cache != nil && cache.selfLoaded {
			me, ok = cache.self, cache.selfOK
		} else {
			me, ok, err = a.store.selfPerson(a.Address)
			if err != nil {
				return outCopy{}, err
			}
		}
		if _, member := root.Member(me.info.Person); !ok || !member || !me.has(to.Address, to.Fingerprint()) {
			return outCopy{}, errors.New("DM history goes only to a current linked device of a human room member")
		}
	}
	var groupPacket GroupContext
	var toAdmissionHash string
	if root.Kind == protocol.ConvKindGroup {
		var admission protocol.GroupAdmission
		var e error
		if cache != nil {
			if gp, ok := cache.groups[conv]; ok && gp.err == nil && gp.allowed {
				groupPacket = gp.packet
				admission = gp.selfAdmission
				toAdmissionHash = gp.toAdmission.Hash()
			}
		}
		if toAdmissionHash == "" {
			groupPacket, e = groupTurnPacketIn(a.store.db, conv)
			if e != nil {
				return outCopy{}, e
			}
			if e = groupTurnCheck(a.store.db, groupPacket, a.Address, a.Self().Fingerprint()); e != nil {
				return outCopy{}, e
			}
			if e = groupTurnCheck(a.store.db, groupPacket, to.Address, to.Fingerprint()); e != nil {
				return outCopy{}, e
			}
			me, ok, e := a.store.selfPerson(a.Address)
			if e != nil || !ok || !me.has(to.Address, to.Fingerprint()) {
				return outCopy{}, errors.New("group history goes only to a current own linked device")
			}
			admission, e = groupMemberAdmission(a.store.db, groupPacket, a.Address, a.Self().Fingerprint())
			if e != nil {
				return outCopy{}, e
			}
		}
		packet := groupPacket
		if groupParticipationHistoryItem(item) {
			item, e = a.groupParticipationHistorySource(a.store.db, packet, item)
			if e != nil {
				return outCopy{}, e
			}
			if item.GroupHistory != nil {
				if e = historyRecoveryCurrent(a.store.db, a.Self(), to); e != nil {
					return outCopy{}, e
				}
			}
		}
		if groupControlSub(item.Sub) {
			var proof *groupControlIngressProof
			if len(proofs) > 0 {
				proof = proofs[0]
			}
			stamp, e := a.groupControlSourceAdmission(a.store.db, packet, item, proof)
			if e != nil {
				return outCopy{}, e
			}
			item.GroupAdmission = stamp
		}
		if item.GroupAdmission == "" {
			e = a.store.db.QueryRow(`SELECT coalesce(group_admission,'') FROM inbox WHERE conv=? AND lid=? AND coalesce(verified_by,claimed_fp)=? UNION ALL SELECT coalesce(group_admission,'') FROM outbox WHERE conv=? AND lid=? AND sub IS NULL LIMIT 1`, conv, item.LID, item.FromKey, conv, item.LID).Scan(&item.GroupAdmission)
			if e != nil && !errors.Is(e, sql.ErrNoRows) {
				return outCopy{}, e
			}
		}
		if item.GroupAdmission != admission.Hash() {
			if e = groupHistorySelected(a.store.db, packet, to.Address, to.Fingerprint(), historyRef(conv, item)); e != nil {
				return outCopy{}, errors.New("group: own history lacks current live admission or selected grant")
			}
			item.GroupAdmission = ""
		}
	}
	if item.SendGroup != "" && !a.sendGroupSupported(context.Background(), to) {
		item.SendGroup = ""
	}
	recipient, err := to.Recipient()
	if err != nil {
		return outCopy{}, err
	}
	body, _ := json.Marshal(item)
	in := envelope.Inner{V: envelope.Version2, ID: protocol.NewID(), From: a.Address, To: to.Address, TS: time.Now().Unix(),
		Kind: envelope.KindMessage, Body: string(body), Conv: conv, LID: protocol.NewID(), Root: raw, Replica: true, Sub: envelope.SubHistory}
	if root.Kind == protocol.ConvKindGroup && item.From == a.Address && item.FromKey == a.Self().Fingerprint() &&
		item.GroupAdmission != "" && item.TopicEvent == nil && ordinaryGroupTurn(item.inner(conv)) {
		me, ok, e := a.store.selfPerson(a.Address)
		if e != nil {
			return outCopy{}, e
		}
		if ok && ownGroupEditReader(me, a.Self(), to) && a.requireParticipationCaps(context.Background(), to, protocol.CapControlV2) == nil {
			in.EditReaders, e = authoredGroupEditReaders(a.store.db, conv, item)
			if e != nil {
				return outCopy{}, e
			}
		}
	}
	env, err := a.sealGroupEditCopy(&in, recipient)
	if err != nil {
		return outCopy{}, err
	}
	copy := outCopy{env: env, in: in, state: stateQueued, recipientFP: to.Fingerprint(), revisionFilesCap: item.Sub == envelope.SubRevision && envelope.RevisionHasFiles(item.Body)}
	if root.Kind == protocol.ConvKindGroup {
		copy.required = protocol.CapGroup
		if toAdmissionHash == "" {
			admission, e := groupMemberAdmission(a.store.db, groupPacket, to.Address, to.Fingerprint())
			if e != nil {
				return outCopy{}, e
			}
			toAdmissionHash = admission.Hash()
		}
		copy.groupAdmission = toAdmissionHash
	}
	if item.PID != "" && root.Kind != protocol.ConvKindGroup {
		p, err := a.participation(conv, item.PID)
		if err != nil && !errors.Is(err, ErrNoParticipation) {
			return outCopy{}, err
		}
		if err == nil && p.External {
			copy.required = protocol.CapExternalParticipation
		}
	}
	return copy, nil
}

// insertCopies stores history copies in the outbox, within tx.
func insertCopies(tx *sql.Tx, copies []outCopy) error {
	// One statement per row spills the same SQLite statement-journal
	// pages repeatedly during backfill. Group only copies already in this
	// transaction, in order. Sixteen rows use 272 SQL parameters.
	const batchSize = 16
	const insert = `INSERT INTO outbox(id, recipient, body, envelope, state, created_at, conv, lid, kind, created_ms, sub, required_cap,recipient_fp,group_admission,handover_started,replication_live,wire_send_group)
			VALUES`
	const row = `(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, nullif(?, ''),nullif(?,''),nullif(?,''),CASE WHEN ? THEN NULL ELSE 0 END,?,?)`

	var st txStmts
	var one [1]outCopy
	checks := one[:0]
	if len(copies) > 1 {
		checks = make([]outCopy, 0, min(len(copies), batchSize))
	}
	if len(copies) >= 2*batchSize {
		st = txStmts{}
	}
	args := make([]any, 0, 17*min(len(copies), batchSize))
	now := time.Now()
	for i, c := range copies {
		derived, err := guestAgentCopy(nil, c.in.Conv, c.in.PID, c.in.Sub, c.in.Body, humanJSON(c.in.Human))
		if err != nil {
			return err
		}
		var item HistoryItem
		var inner envelope.Inner
		var scoped bool
		if c.in.Sub == envelope.SubHistory {
			if err = json.Unmarshal([]byte(c.in.Body), &item); err != nil {
				return err
			}
			inner = item.inner(c.in.Conv)
			if scoped, err = topicCopy(tx, c.in.Conv, c.in.PID, c.in.Sub, c.in.Body, "", &derived); err != nil {
				return err
			}
		}
		c.required = guestAgentRequirement(c.required, derived)
		data, _ := json.Marshal(c.env)
		body := ""
		if c.in.Human != nil && c.in.Human.ConversationAudience() || item.Human != nil && item.Human.ConversationAudience() || c.required == protocol.CapTopicContext || c.required == protocol.CapModelSync || c.required == protocol.CapModelSyncV2 || c.required == protocol.CapGroup || c.required == protocol.CapReadSync || c.required == protocol.CapReadSyncV2 || c.required == protocol.CapReadSyncV3 || c.required == protocol.CapOwnSyncV2 || c.required == protocol.CapOwnSyncV3 || c.required == protocol.CapDirectTopicSync || c.required == protocol.CapTopicStateSync || c.required == protocol.CapTopicStateSyncV2 || c.required == protocol.CapReminderSync || c.required == protocol.CapReminderSyncV2 {
			body = c.in.Body
		} else if c.in.Sub == envelope.SubHistory {
			room, err := roomCopy(tx, c.in.Conv, item.Sub, item.Body, humanJSON(item.Human))
			if err != nil {
				return err
			}
			if envelope.ProactiveAgent(inner) || envelope.TopicOrganization(item.TopicEvent) || envelope.TopicMetadata(item.TopicEvent) || item.Followup != nil || item.ReceiverRoute != nil || envelope.AssistantReaction(inner) || room || scoped || (item.Sub == envelope.SubRevision && envelope.RevisionHasFiles(item.Body)) { // delivery reads the item's own requirement
				body = c.in.Body
			}
		}
		// Inert sync records without uploads cannot be retracted or
		// retried as failed storage sends. They need no handover marker.
		untracked := c.env.Kind == envelope.KindMessage && isSyncSub(c.in.Sub) && len(c.env.Blobs) == 0
		args = append(args,
			c.env.ID, c.env.To, body, string(data), c.state, now.Unix(), c.in.Conv, c.in.LID, c.in.Kind, now.UnixMilli(), c.in.Sub, copyRequirement(c), c.recipientFP, c.groupAdmission, untracked, c.live, item.SendGroup != "")
		// The three reader checks below all inspect the carried message.
		// Keep the outer edit audience, which belongs to the sealed carrier.
		if c.in.Sub == envelope.SubHistory {
			inner.EditReaders = c.in.EditReaders
			c.in = inner
		}
		checks = append(checks, c)
		if len(checks) < batchSize && i+1 < len(copies) {
			continue
		}
		query := insert + row
		if len(checks) > 1 {
			query += strings.Repeat(","+row, len(checks)-1)
		}
		if _, err := st.exec(tx, query, args...); err != nil {
			return err
		}
		for _, c := range checks {
			if err := storeSharedTopicRequirement(tx, c); err != nil {
				return err
			}
			if err := storeRevisionFilesCap(tx, c); err != nil {
				return err
			}
			if err := storeAgentActionRequirements(tx, c); err != nil {
				return err
			}
		}
		args, checks = args[:0], checks[:0]
	}
	return nil
}

// forwardStale returns history copies of in (admitted from a device of
// person p, verified under key) for the current devices of this
// installation's person that the roster the sender sent to (fan) lacks:
// copies the sender could not know to send.
func (a *Agent) forwardStale(me personRow, in envelope.Inner, key string, raw []byte, stamps ...string) []outCopy {
	return a.forwardStaleWithControlProof(me, in, key, raw, nil, stamps...)
}

func (a *Agent) forwardStaleWithControlProof(me personRow, in envelope.Inner, key string, raw []byte, proof *groupControlIngressProof, stamps ...string) []outCopy {
	if root, err := protocol.ParseConvRoot(raw); err != nil {
		return nil
	} else if _, member := root.Member(me.info.Person); externalDM(root) && !member {
		return nil
	}
	var sentTo string
	for _, f := range in.Fan {
		if f.Person == me.info.Person {
			sentTo = f.Roster
		}
	}
	if sentTo == "" || sentTo == me.info.Roster {
		return nil
	}
	old, ok, err := a.store.chainStep(me.info.Person, sentTo)
	if err != nil || !ok {
		return nil // a roster not in this person's chain: nothing to go by
	}
	item := itemOf(in, key, time.Now().UnixMilli())
	if len(stamps) > 0 {
		item.GroupAdmission = stamps[0]
	}
	var copies []outCopy
	for _, d := range me.roster.Devices {
		if d.Address == a.Address || old.Has(d.Address, d.Fingerprint()) || d.Address == in.From {
			continue
		}
		c, err := a.historyCopy(d, in.Conv, raw, item, proof)
		if err != nil {
			a.Logf("forwarding %s to %s: %v", in.ID, d.Address, err)
			continue
		}
		copies = append(copies, c)
	}
	return copies
}

// admitHistory admits a history envelope from sender, a current device of
// this installation's own person (checked by the caller with the root):
// its item is stored as history if its claimed sender device is (or was)
// a device of a member of the conversation, as that member's pinned chain
// lists it.
func (a *Agent) admitHistory(ctx context.Context, env envelope.Envelope, in envelope.Inner, root protocol.ConvRoot, hold func(string, string) error, fromQuarantine bool) error {
	var item HistoryItem
	if err := decodeStrict([]byte(in.Body), &item); err != nil || item.GroupHistory != nil || item.V != 1 || !protocol.ValidID(item.ID) || !protocol.ValidID(item.LID) {
		return hold(reasonInvalid, "a malformed history item")
	}
	if err := envelope.CheckFollowup(item.inner(in.Conv)); err != nil {
		return hold(reasonInvalid, err.Error())
	}
	if err := envelope.CheckSendGroup(item.inner(in.Conv)); err != nil {
		return hold(reasonInvalid, err.Error())
	}
	originalItem := item
	item, repaired, err := a.dmLifecycleHistoryReceived(a.store.db, env.From, in.Conv, item)
	if errors.Is(err, errLifecycleHistoryProof) {
		// A new reader may not have the signed author's/host's roster yet.
		// Use the ordinary pinned proof fetch, then retry once; unavailable
		// predecessors remain in the existing bounded proof queue.
		ev, _ := protocol.ParseParticipationEvent([]byte(originalItem.Body))
		if _, present := a.store.deviceKey(ev.Author.Person, ev.Author.Address, ev.Author.Fingerprint); !present {
			if e := a.refreshAdmitting(ctx, []string{ev.Author.Person})[0]; e != nil {
				return hold(reasonProof, e.Error())
			}
		}
		if ev.Host != nil {
			if _, known := a.store.deviceKey(ev.Host.Person, ev.Host.Address, ev.Host.Fingerprint); !known {
				if _, e := a.externalHostProof(ctx, ev.Host); e != nil {
					return hold(reasonProof, e.Error())
				}
			}
		}
		item, repaired, err = a.dmLifecycleHistoryReceived(a.store.db, env.From, in.Conv, originalItem)
	}
	if err != nil {
		if errors.Is(err, errLifecycleHistoryProof) {
			return hold(reasonProof, err.Error())
		}
		return hold(reasonInvalid, err.Error())
	}
	owner := ""
	external := false
	var key identity.Public
	for pass := 0; pass < 2 && owner == ""; pass++ {
		if pass == 1 {
			persons := make([]string, 0, len(root.Members))
			for _, m := range root.Members {
				persons = append(persons, m.Person)
			}
			for _, e := range a.refreshAdmitting(ctx, persons) {
				if e != nil && !errors.Is(e, errPersonConflict) {
					return holdForPerson(e, hold)
				}
			}
		}
		for _, m := range root.Members {
			if k, ok := a.store.deviceKey(m.Person, item.From, item.FromKey); ok {
				owner, key = m.Person, k
				break
			}
		}
	}
	if item.Human != nil {
		if err := a.verifyHumanProof(ctx, root, item.Human); err != nil {
			return hold(reasonProof, err.Error())
		}
		if owner == "" {
			for _, e := range item.Human.Proof {
				if e.Type == protocol.EventScope && e.PID == item.Human.AuthorPID && e.Host.Address == item.From && e.Host.Fingerprint == item.FromKey {
					if k, ok := a.store.deviceKey(e.Host.Person, item.From, item.FromKey); ok {
						owner, key = e.Host.Person, k
					}
				}
			}
		}
	}
	// A linked human member may retain its invited agent's outputs and signed
	// acceptance/decline. The original host's pinned roster proof supplies
	// authorship only, never
	// room membership; an outside host's linked devices still fail the
	// caller's recipient membership check.
	output := item.AgentID != "" && item.Sub == "" && (item.Kind == envelope.KindAnswer || item.Kind == envelope.KindResult || item.Kind == envelope.KindMessage && item.Status == envelope.StatusProgress)
	decision := false
	if item.Sub == envelope.SubEvent {
		if ev, err := protocol.ParseParticipationEvent([]byte(item.Body)); err == nil {
			decision = ev.Type == protocol.EventAccept || ev.Type == protocol.EventDecline || repaired && ev.Type == protocol.EventDismiss
		}
	}
	assistantReaction := envelope.AssistantReaction(item.inner(in.Conv))
	if owner == "" && item.PID != "" && (output || decision || assistantReaction) {
		p, err := a.participation(in.Conv, item.PID)
		if errors.Is(err, ErrNoParticipation) {
			return hold(reasonProof, err.Error())
		}
		if err != nil {
			return err
		}
		if p.Invite == "" || p.State == PartConflict {
			return hold(reasonProof, "external output history has no unambiguous invitation")
		}
		if p.External && (!output && !assistantReaction || item.AgentID == p.AgentID) && item.From == p.Host.Address && item.FromKey == p.Host.Fingerprint {
			if k, ok := a.store.deviceKey(p.Host.Person, item.From, item.FromKey); ok {
				owner, key, external = p.Host.Person, k, true
			}
		}
	}
	if owner == "" {
		return hold(reasonInvalid, "the history item's sender is no device of a member of this conversation")
	}
	if p, ok, err := a.store.personByID(owner); err != nil {
		return err
	} else if ok && p.info.State == personConflict {
		// An author frozen only as an email claim is looked at again once
		// it settles (MEL-747); a conflicting step refuses it.
		if claim, err := a.store.emailClaimOnly(owner); err != nil {
			return err
		} else if claim {
			return hold(reasonProof, errPersonClaimFrozen.Error())
		}
		return hold(reasonConflict, errPersonConflict.Error())
	}
	orig := item.inner(in.Conv)
	if err := envelope.CheckTopic(orig); err != nil {
		return hold(reasonInvalid, err.Error()) // as the group path does: never end the stream
	}
	if envelope.TopicOrganization(orig.TopicEvent) {
		if reason, err := a.topicOrganizationAdmission(a.store.db, orig, item.From, item.FromKey, true); err != nil {
			return hold(reason, err.Error())
		}
	}
	if err := envelope.CheckQuote(orig); err != nil {
		return hold(reasonInvalid, err.Error())
	}
	if err := receiverHistoryRoute(a.store.db, orig, item.FromKey); err != nil {
		return hold(reasonInvalid, err.Error())
	}
	if reason, err := a.checkConversationAgent(orig, key, true); err != nil {
		if reason != "" {
			return hold(reason, err.Error())
		}
		return err
	}
	if orig.Sub == envelope.SubDriveSpace { // applied under the original author's person, as a direct one is
		if err := a.admitDriveHistory(owner, orig); err != nil {
			return hold(reasonProof, err.Error())
		}
	}
	if envelope.IsControl(orig.Sub) {
		// A control carried as history is applied under the same rules as
		// one received directly (controls.go): its claimed author is the
		// forwarding device's word, as the turn's is, but who may edit or
		// delete what is checked here, before anything is stored or removed.
		if orig.Ref == nil {
			return hold(reasonInvalid, "a control in history names no message")
		}
		m, err := a.dmMembers(in.Conv)
		if err != nil {
			return err
		}
		if reason, why := controlAuthorized(a.store.db, m, orig, owner); reason != "" {
			return hold(reason, why)
		}
		if orig.Sub == envelope.SubStatus { // only the device the request is for speaks for it, as directly
			if ok, why := a.statusAllowed(orig, item.From, item.FromKey); !ok {
				here, err := a.convRowHere(in.Conv, orig.Ref)
				if err != nil {
					return err
				}
				if !here { // the request may still come
					return hold(reasonProof, why)
				}
				return hold(reasonInvalid, why)
			}
		}
		if envelope.AssistantReaction(orig) { // the assistant's, bound as its direct copy is
			if reason, err := assistantHistoryCheck(a.store.db, orig, key.Address, key.Fingerprint(), a.Address, a.Self().Fingerprint()); err != nil {
				if reason == "" {
					return err
				}
				return hold(reason, err.Error())
			}
		}
	}
	var also func(*sql.Tx) error
	if orig.Sub == envelope.SubEvent { // the signed event itself, verified under its author's key
		ev, err := checkParticipationEvent(orig, key.Fingerprint(), key.SignKey)
		if err != nil {
			return hold(reasonInvalid, err.Error())
		}
		if ev.Type == protocol.EventInvite && ev.Host != nil && externalDM(root) {
			if _, member := root.Member(ev.Host.Person); !member {
				if reason, err := a.externalHostProof(ctx, ev.Host); err != nil {
					if reason != "" {
						return hold(reason, err.Error())
					}
					if errors.Is(err, errPersonClaimFrozen) {
						return hold(reasonProof, err.Error()) // looked at again once the claim settles (MEL-747)
					}
					if errors.Is(err, errPersonConflict) {
						return hold(reasonConflict, err.Error())
					}
					if errors.Is(err, ErrNoPerson) || errors.Is(err, errPersonRecord) || errors.Is(err, errRootInvalid) {
						return hold(reasonProof, err.Error())
					}
					return err
				}
			}
		}
		if decision {
			m, err := a.dmMembers(in.Conv)
			if err != nil {
				return err
			}
			p, err := participationIn(a.store.db, in.Conv, item.PID, m, a.Address)
			if err != nil {
				return err
			}
			if p.External {
				if err := externalTurn(orig, p, m, key.Address, key.Fingerprint(), a.store.db); err != nil {
					return hold(reasonInvalid, err.Error())
				}
			}
		}
		raw := []byte(orig.Body)
		also = func(tx *sql.Tx) error { return insertParticipationEvent(tx, ev, raw) }
	}
	if external {
		event := also
		also = func(tx *sql.Tx) error {
			m, err := membersIn(tx, in.Conv)
			if err != nil {
				return err
			}
			p, err := participationIn(tx, in.Conv, item.PID, m, a.Address)
			if err != nil {
				return err
			}
			if !p.External || p.Invite == "" || p.State == PartConflict || p.Host.Address != key.Address || p.Host.Fingerprint != key.Fingerprint() {
				return errors.New("external history host proof changed before admission")
			}
			if assistantReaction {
				if _, err := assistantHistoryCheck(tx, orig, key.Address, key.Fingerprint(), a.Address, a.Self().Fingerprint()); err != nil {
					return err
				}
			} else if output {
				if orig.AgentID != p.AgentID {
					return errors.New("external history agent changed before admission")
				}
				if _, err := externalOutputRequest(tx, orig, p, m, a.Address, a.Self().Fingerprint()); err != nil {
					return err
				}
			} else if err := externalTurn(orig, p, m, key.Address, key.Fingerprint(), tx); err != nil {
				return err
			}
			if event != nil {
				return event(tx)
			}
			return nil
		}
	}
	if item.Human != nil {
		prior := also
		also = func(tx *sql.Tx) error {
			if err := insertHumanProof(tx, item.Human); err != nil {
				return err
			}
			if err := humanTurnAuthorization(tx, orig, item.From, item.FromKey, a.Address, a.Self().Fingerprint(), true); err != nil {
				return err
			}
			if prior != nil {
				return prior(tx)
			}
			return nil
		}
	}
	priorShared := also
	also = func(tx *sql.Tx) error {
		if priorShared != nil {
			if err := priorShared(tx); err != nil {
				return err
			}
		}
		if err := saveSharedTopicMetadata(tx, orig, item.FromKey); err != nil {
			return err
		}
		// A deletion's text goes in this commit; applyRetraction does the rest.
		return redactRetractionIn(tx, orig, a.Self().Fingerprint())
	}
	var guards []func(*sql.Tx) error
	if envelope.TopicOrganization(orig.TopicEvent) {
		guards = append(guards, func(tx *sql.Tx) error {
			_, err := a.topicOrganizationAdmission(tx, orig, item.From, item.FromKey, true)
			return err
		})
	}
	if repaired {
		guards = append(guards, func(tx *sql.Tx) error {
			_, _, err := a.dmLifecycleHistoryReceived(tx, env.From, in.Conv, originalItem)
			return err
		})
	}
	after := func(res string) {
		if res == admitted && orig.Sub == envelope.SubEvent {
			a.convWork.due(convRetry)
			a.kickNow()
			a.wakeWorker() // a participation may resolve differently; nothing here runs from history
		}
		if res == admitted {
			a.convWork.due(convHistory)
			a.retryHeldFor(orig) // its executor's status may have come first
			a.kickNow()
			a.applyRetraction(orig) // remove retracted text and cache here too
		}
	}
	err = a.storeHistoryItem(ctx, env, orig, item.At, item.FromKey, fromQuarantine, also, after, guards...)
	if errors.Is(err, ErrSharedTopicTitleConflict) || errors.Is(err, errTooManyEvents) {
		return hold(reasonInvalid, err.Error())
	}
	return err
}

// History snapshot jobs (history_jobs): one per linked device of this person.
// Discovery never restarts a completed or ended snapshot.

// historyPos is where a snapshot continues: after the row (conv, ms, id).
type historyPos struct {
	Conv string `json:"conv"`
	Ms   int64  `json:"ms"`
	ID   string `json:"id"`
	// Catch-up only (MEL-942): the conversations ranked once by latest
	// activity, comma-joined, and the rank being copied. Kept as one string
	// so progress stays a comparable value.
	Order string `json:"order,omitempty"`
	Rank  int    `json:"rank,omitempty"`
	// Remaining source rows in this chat's first full window. Zero during
	// the ordinary walk of older pages and for cursors from older builds.
	Window int `json:"window,omitempty"`
}

const historyPage = 50

// startHistory queues a snapshot of this device's conversations for dev.
func (a *Agent) startHistory(dev identity.Public) error {
	tx, err := a.store.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if _, err := insertHistoryJob(tx, dev); err != nil {
		return err
	}
	if err := a.store.done(tx.Commit()); err != nil {
		return err
	}
	a.replayErased(dev) // conversations deleted here stay deleted there (convclear.go)
	a.convWork.due(convHistory)
	a.kickNow()          // this process's daemon, if it is one (the page approved)
	notifyDaemon(a.home) // or the daemon running beside this command (agentnet person approve)
	return nil
}

// kickNow asks the current stream's worker to sync now; safe from any
// goroutine (a page's request, the stream reader).
func (a *Agent) kickNow() {
	a.kickMu.Lock()
	k := a.kick
	a.kickMu.Unlock()
	if k != nil {
		k()
	}
}

// historyStep queues one page of every running snapshot and reports
// whether any has more.
func (a *Agent) historyStep(ctx context.Context) (more bool) {
	if err := a.reconcileDepartedHistory(); err != nil {
		a.Logf("ending departed-device history: %v", err)
		a.convWork.due(convHistory)
		return false
	}
	if err := a.reconcileHistory(); err != nil {
		a.Logf("discovering own-device history: %v", err)
		a.convWork.due(convHistory)
		return false
	}
	rows, err := a.store.db.Query(`SELECT device, fingerprint, pos, state FROM history_jobs WHERE state IN ('running', 'done')`)
	if err != nil {
		a.Logf("own-device history: %v", err)
		a.convWork.due(convHistory)
		return false
	}
	type job struct {
		device, fp, state string
		pos               historyPos
	}
	var jobs []job
	for rows.Next() {
		var j job
		var pos string
		if err = rows.Scan(&j.device, &j.fp, &pos, &j.state); err != nil {
			break
		}
		if json.Unmarshal([]byte(pos), &j.pos) == nil {
			jobs = append(jobs, j)
		}
	}
	err = errors.Join(err, rows.Err())
	rows.Close()
	if err != nil {
		a.Logf("own-device history: %v", err)
		a.convWork.due(convHistory)
		return false
	}
	me, ok, err := a.store.selfPerson(a.Address)
	if err != nil || !ok {
		return false
	}
	checked := map[string]bool{}
	for _, j := range jobs {
		dev, ok := me.device(j.device)
		if !ok || dev.Fingerprint() != j.fp {
			if _, err := a.store.db.Exec(`UPDATE history_jobs SET state = 'ended', updated_at = ? WHERE device = ?`, time.Now().Unix(), j.device); err != nil {
				a.Logf("ending history for %s: %v", j.device, err)
				a.convWork.due(convHistory)
			}
			continue // no longer a device of this person
		}
		if !a.ownSyncReader(ctx, dev, "", checked) {
			continue // suspended until it updates: its job keeps its place
		}
		var m bool
		var active int
		err := a.store.db.QueryRow(`SELECT count(*) FROM history_catchup WHERE device=? AND fingerprint=?`, dev.Address, dev.Fingerprint()).Scan(&active)
		if err == nil && (active > 0 || me.roster.Human(a.Self().Fingerprint()) && me.roster.Human(dev.Fingerprint())) {
			m, err = a.historyCatchupPage(ctx, dev)
		} else if err == nil {
			m, err = a.historyPage(ctx, dev, j.pos, j.state == "done")
		}

		if err != nil {
			a.Logf("history for %s: %v", j.device, err)
			a.convWork.due(convHistory) // retry on the next existing wake/push, without a timer or immediate error loop
			continue
		}
		more = more || m
	}
	return more
}

// Existing outbox rows are the durable batch marker: every deterministic
// proof page and current context must have an exact signed usable carrier.
// Terminal failure/expiration does not suppress the existing job's recovery.
type groupHistoryBatch struct {
	packet   GroupContext
	payloads []groupDeliveryPayload
	copies   []outCopy
}

const groupHistoryBatchPresentQuery = `SELECT sub,required_cap,body,envelope,coalesce((SELECT sha256 FROM sent_attachments WHERE message_id=outbox.id),'') FROM outbox WHERE conv=? AND recipient=? AND recipient_fp=? AND required_cap IN (?,?) AND coalesce(pid,'')='' AND sub IN ('group-proof','group-context') AND state IN ('queued','waiting','custody','delivered','quarantined','archive_staged','archive_accepted')`

func (a *Agent) groupHistoryBatchPresent(q dbq, dev identity.Public, packet GroupContext, payloads []groupDeliveryPayload) (bool, error) {
	if len(payloads) == 0 {
		return true, nil
	}
	wantCaps := make([]string, len(payloads))
	// Pages of one context share a descriptor, so there each copy counts only
	// for the page it holds: two copies of one page never stand for another.
	pages := make([]string, len(payloads))
	contexts := 0
	for _, p := range payloads {
		if p.sub == envelope.SubGroupContext {
			contexts++
		}
	}
	for i, p := range payloads {
		if contexts > 1 && p.sub == envelope.SubGroupContext {
			sum := sha256.Sum256(p.raw)
			pages[i] = hex.EncodeToString(sum[:])
		}
		capReq, err := groupCarrierRequiredCap(packet.State.Conv, p)
		if err != nil {
			return false, err
		}
		wantCaps[i] = capReq
	}
	rows, err := q.Query(groupHistoryBatchPresentQuery, packet.State.Conv, dev.Address, dev.Fingerprint(), protocol.CapGroup, protocol.CapTopicContext)
	if err != nil {
		return false, err
	}
	defer rows.Close()
	seen := make([]bool, len(payloads))
	remaining := len(payloads)
	for rows.Next() {
		var sub, requiredCap, body, raw, page string
		if err := rows.Scan(&sub, &requiredCap, &body, &raw, &page); err != nil {
			return false, err
		}
		var descriptor protocol.GroupCarrier
		if decodeStrict([]byte(body), &descriptor) != nil || descriptor.Validate() != nil || descriptor.ToKey != dev.Fingerprint() {
			continue
		}
		match := -1
		for i, p := range payloads {
			if !seen[i] && sub == p.sub && requiredCap == wantCaps[i] && descriptor.Seq == p.descriptor.Seq && descriptor.Hash == p.descriptor.Hash && (pages[i] == "" || pages[i] == page) {
				match = i
				break
			}
		}
		if match < 0 {
			continue
		}
		var env envelope.Envelope
		if json.Unmarshal([]byte(raw), &env) != nil || env.V != envelope.Version2 || env.From != a.Address || env.To != dev.Address || env.Kind != envelope.KindMessage || len(env.Blobs) != 1 || env.VerifySig(a.Self().SignKey) != nil {
			continue
		}
		seen[match] = true
		remaining--
		if remaining == 0 {
			return true, nil
		}
	}
	if err := rows.Err(); err != nil {
		return false, err
	}
	return remaining == 0, nil
}

func (a *Agent) checkGroupHistoryBatch(q dbq, dev identity.Public, batch groupHistoryBatch) error {
	own, ok, err := scanPersonIn(q, "state = ?", personSelf)
	if err != nil {
		return err
	}
	if !ok || !own.has(a.Address, a.Self().Fingerprint()) || !own.has(dev.Address, dev.Fingerprint()) {
		return ErrGroupContextPending
	}
	current, err := groupTurnPacketIn(q, batch.packet.State.Conv)
	if err != nil {
		return err
	}
	old, _ := json.Marshal(batch.packet)
	raw, _ := json.Marshal(current)
	if !bytes.Equal(old, raw) {
		return ErrGroupContextPending
	}
	for _, address := range []identity.Public{a.Self(), dev} {
		if err := groupTurnCheck(q, current, address.Address, address.Fingerprint()); err != nil {
			return err
		}
	}
	payloads, err := groupDeliveryPayloads(q, current)
	if err != nil {
		return err
	}
	if len(payloads) != len(batch.payloads) {
		return ErrGroupContextPending
	}
	for i, p := range payloads {
		if p.sub != batch.payloads[i].sub || p.descriptor != batch.payloads[i].descriptor || !bytes.Equal(p.raw, batch.payloads[i].raw) {
			return ErrGroupContextPending
		}
	}
	return nil
}

func (a *Agent) prepareGroupHistoryCarriers(ctx context.Context, dev identity.Public, only ...string) (batches []groupHistoryBatch, err error) {
	defer func() {
		if err != nil {
			for _, b := range batches {
				a.releaseGroupCopies(b.copies)
			}
		}
	}()
	own, ok, err := a.store.selfPerson(a.Address)
	if err != nil {
		return nil, err
	}
	if !ok || !own.has(a.Address, a.Self().Fingerprint()) || !own.has(dev.Address, dev.Fingerprint()) {
		return nil, ErrGroupContextPending
	}
	if dev.Address == a.Address {
		return nil, nil
	}
	var convs []string
	if len(only) > 0 {
		root, _, found, e := a.store.conversation(only[0])
		if e != nil {
			return nil, e
		}
		if found && root.Kind != protocol.ConvKindGroup {
			return nil, nil
		}
		convs = only
	} else {
		rows, err := a.store.db.Query(`SELECT conv FROM group_context ORDER BY conv`)
		if err != nil {
			return nil, err
		}
		for rows.Next() {
			var conv string
			if err = rows.Scan(&conv); err != nil {
				break
			}
			convs = append(convs, conv)
		}
		rowErr := rows.Err()
		rows.Close()
		if err != nil {
			return nil, err
		}
		if rowErr != nil {
			return nil, rowErr
		}
	}
	for _, conv := range convs {
		if len(only) > 0 && conv != only[0] {
			continue
		}
		packet, e := groupTurnPacketIn(a.store.db, conv)
		if e != nil {
			return batches, e
		}
		member, present := packet.State.Member(own.info.Person)
		if !present || packet.State.Withdrawn(member, packet.Withdrawals) {
			continue
		} // visitor/removed person has no own-history authority
		var withdrawn int
		if e = a.store.db.QueryRow(`SELECT count(*) FROM (SELECT admission FROM group_withdrawals WHERE conv=? AND person=? AND admission=? UNION ALL SELECT admission FROM group_pending_withdrawals WHERE conv=? AND person=? AND admission=?)`, conv, member.Person, member.Admission.Hash(), conv, member.Person, member.Admission.Hash()).Scan(&withdrawn); e != nil {
			return batches, e
		}
		if withdrawn != 0 {
			continue
		}
		batch := groupHistoryBatch{packet: packet}
		batch.payloads, e = groupDeliveryPayloads(a.store.db, packet)
		if e != nil {
			return batches, e
		}
		if e = a.checkGroupHistoryBatch(a.store.db, dev, batch); e != nil {
			return batches, e
		}
		complete, e := a.groupHistoryBatchPresent(a.store.db, dev, packet, batch.payloads)
		if e != nil {
			return batches, e
		}
		if complete {
			batches = append(batches, batch)
			continue
		}
		batch.copies, e = a.groupDeliveryTo(ctx, packet, batch.payloads, dev)
		if e != nil {
			return batches, e
		}
		batches = append(batches, batch)
	}
	return batches, nil
}

// historyPageFor queues the next page of history for dev after pos, and
// saves where it ended in the same transaction.
func (a *Agent) historyPageFor(dev identity.Public, pos historyPos) (more bool, err error) {
	return a.historyPage(context.Background(), dev, pos, false)
}

func (a *Agent) historyPage(ctx context.Context, dev identity.Public, pos historyPos, contextOnly bool) (more bool, err error) {
	archive := a.archivesFor(ctx, dev)
	if err := a.discoveredHistoryCheck(a.store.db, dev.Address); err != nil {
		return false, err
	}
	release, err := lockfile.Wait(a.spoolLockPath())
	if err != nil {
		return false, err
	}
	defer release()
	if full, e := syncWindowFull(a.store.db, dev); e != nil || full {
		return false, e // the next receipt/source/member wake resumes this exact cursor
	}
	batches, err := a.prepareGroupHistoryCarriers(ctx, dev)
	if err != nil {
		return false, err
	}
	var prepared []outCopy
	for _, batch := range batches {
		prepared = append(prepared, batch.copies...)
	}
	defer func() { a.releaseGroupCopies(prepared) }()
	if contextOnly && len(prepared) == 0 {
		return false, nil
	} // completed jobs with complete batches do not write/wake again

	var items []historySourceRow
	if !contextOnly {
		if e := historyRecoveryCurrent(a.store.db, a.Self(), dev); e == nil {
			items, err = a.ownHistorySourceRows(a.store.db, dev, "(conv,ms,id)>(?,?,?)", "conv,ms,id", historyPage, pos.Conv, pos.Ms, pos.ID)
		} else if !errors.Is(e, errHistoryRecoveryAuthority) {
			return false, e
		} else if e := currentOwnLegacyHistory(a.store.db, a.Self(), dev); e != nil {
			return false, e
		} else {
			items, err = a.historySourceRows(a.store.db, "(conv,ms,id)>(?,?,?)", "conv,ms,id", historyPage, pos.Conv, pos.Ms, pos.ID)
		}
		if err != nil {
			return false, err
		}
	}
	var copies []outCopy
	for _, it := range items {
		c, e := a.prepareHistorySource(dev, it)
		if e != nil {
			return false, e
		}
		if c != nil {
			copies = append(copies, *c)
		}
	}
	next, state := pos, "running"
	if len(items) > 0 {
		next = items[len(items)-1].pos
	}
	if contextOnly || len(items) < historyPage {
		state = "done"
	}
	data, _ := json.Marshal(next)
	tx, err := a.store.db.Begin()
	if err != nil {
		return false, err
	}
	defer tx.Rollback()
	if err := a.discoveredHistoryCheck(tx, dev.Address); err != nil {
		return false, err
	}
	var carriers []outCopy
	for _, batch := range batches {
		if e := a.checkGroupHistoryBatch(tx, dev, batch); e != nil {
			return false, e
		}
		complete, e := a.groupHistoryBatchPresent(tx, dev, batch.packet, batch.payloads)
		if e != nil {
			return false, e
		}
		if !complete {
			if len(batch.copies) == 0 {
				return false, ErrGroupContextPending
			} // usable marker changed after preparation; retry fresh
			carriers = append(carriers, batch.copies...)
		}
	}
	if err := a.checkHistoryCopies(tx, copies); err != nil {
		return false, err
	}
	if archive {
		stageArchiveCopies(carriers)
		stageArchiveCopies(copies)
	}
	if err := insertCopies(tx, append(carriers, copies...)); err != nil {
		return false, err
	}
	// Carriers reuse the ordinary durable upload ledger; legacy history has no blobs.
	for _, c := range carriers {
		for _, att := range c.in.Attachments {
			if _, err := tx.Exec(`INSERT INTO sent_attachments(message_id,blob_id,name,size,sha256) VALUES(?,?,?,?,?)`, c.env.ID, att.Blob.ID, att.Name, att.Size, att.SHA256); err != nil {
				return false, err
			}
		}
		for _, blob := range c.env.Blobs {
			if _, err := tx.Exec(`INSERT INTO uploads(blob_id,message_id,state) VALUES(?,?,?)`, blob.ID, c.env.ID, protocol.BlobUploading); err != nil {
				return false, err
			}
		}
	}
	if _, err := tx.Exec(`UPDATE history_jobs SET pos = ?, state = ?, updated_at = ? WHERE device = ? AND fingerprint = ?`, string(data), state, time.Now().Unix(), dev.Address, dev.Fingerprint()); err != nil {
		return false, err
	}
	if err := a.store.done(tx.Commit()); err != nil {
		return false, err
	}
	// Only newly committed spools survive; duplicate preparations release below.
	committed := map[string]bool{}
	for _, c := range carriers {
		committed[c.in.ID] = true
	}
	kept := prepared[:0]
	for _, c := range prepared {
		if !committed[c.in.ID] {
			kept = append(kept, c)
		}
	}
	prepared = kept
	if len(copies)+len(carriers) > 0 {
		a.notifyOwnWork()
	}
	return state == "running", nil
}

// attachmentManifest preserves the original attachment indices in one direction.
func (s *store) attachmentManifest(id, dir string) ([]envelope.Attachment, error) {
	table := "attachments"
	if dir == "out" {
		table = "sent_attachments"
	}
	rows, err := s.db.Query("SELECT name, size, sha256 FROM "+table+" WHERE message_id = ? ORDER BY rowid", id)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []envelope.Attachment
	for rows.Next() {
		var a envelope.Attachment
		if err := rows.Scan(&a.Name, &a.Size, &a.SHA256); err != nil {
			return nil, err
		}
		out = append(out, a)
	}
	return out, rows.Err()
}

// HistoryJob is the progress of sending this device's conversations to a
// new device of its person.
type HistoryJob struct {
	Device        string `json:"device"`
	Name          string `json:"name"`
	ConvsDone     int    `json:"convs_done"`
	ConvsTotal    int    `json:"convs_total"`
	State         string `json:"state"` // running (queued as this device's connection allows), done, ended (the device left)
	DeliveryKnown bool   `json:"delivery_known"`
	Queued        int    `json:"queued"`
	Custody       int    `json:"custody"`
	Retained      int    `json:"retained"`            // archive ciphertext stored on the destination; import is not proven
	OnServer      int    `json:"on_server,omitempty"` // in older-history pages the destination catalogued: kept encrypted (Hub or device) until it scrolls there; import unproven (MEL-646)
	Delivered     int    `json:"delivered"`
	Blocked       int    `json:"blocked"`
	Deferred      int    `json:"deferred"`
}

// Scan the copy ledger in table order, then sort just the job and carrier
// IDs so the covering outbox lookups stay local on large stores (MEL-928).
// Group by the job rowid so SQLite never sorts copies by delivery state.
const historyCopyStates = `WITH ordered AS MATERIALIZED (
 SELECT j.rowid job,h.carrier FROM history_copies h NOT INDEXED
 JOIN history_jobs j ON j.fingerprint=h.recipient_fp ORDER BY h.carrier
)
SELECT j.device,j.fingerprint,count(*),
 count(*) FILTER (WHERE o.state IN ('queued','waiting','archive_staged')),
 count(*) FILTER (WHERE o.state='custody'),
 count(*) FILTER (WHERE o.state='delivered'),
 count(*) FILTER (WHERE o.state='archive_accepted'),
 count(*) FILTER (WHERE o.state='archive_accepted' AND EXISTS(
 SELECT 1 FROM history_archive_entries e JOIN sent_attachments s ON s.message_id=e.manifest
 WHERE e.child=h.carrier AND s.name LIKE 'agentnet-history-page.%'
 ))
FROM ordered h CROSS JOIN history_jobs j ON j.rowid=h.job
LEFT JOIN outbox o INDEXED BY outbox_carrier_state
 ON o.id=h.carrier AND o.recipient=j.device AND o.recipient_fp=j.fingerprint AND o.sub='history'
GROUP BY h.job`

// HistoryProgress lists the history snapshots this device sends or sent.
// Queued pages still go out through the outbox: "done" means all is
// queued; delivery follows as the Hub takes it (this device must stay
// connected until then).
func (a *Agent) HistoryProgress() ([]HistoryJob, error) {
	rows, err := a.store.db.Query(`SELECT j.device, j.pos, j.convs_total, j.state, j.fingerprint, COALESCE(c.phase,'') <> '',
 COALESCE(c.phase,'') <> '' AND (c.phase <> 'done' OR c.context_done = 0
 OR c.tail < COALESCE((SELECT CAST(v AS INTEGER) FROM config WHERE k='arrival'),0)
 OR EXISTS(SELECT 1 FROM history_deferred d WHERE d.recipient_fp=j.fingerprint))
 FROM history_jobs j LEFT JOIN history_catchup c ON c.device=j.device AND c.fingerprint=j.fingerprint
 ORDER BY j.created_at DESC`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []HistoryJob
	var at []string // each job's position, counted once the rows are closed
	var fingerprints []string
	for rows.Next() {
		var j HistoryJob
		var pos string
		var fingerprint string
		var pending bool
		if err := rows.Scan(&j.Device, &pos, &j.ConvsTotal, &j.State, &fingerprint, &j.DeliveryKnown, &pending); err != nil {
			return nil, err
		}
		if pending && j.State != "ended" {
			// The legacy cursor cannot count recent-first or deferred work.
			// Keep storage and scheduling intact; report unfinished copying.
			j.State, j.ConvsTotal, pos = "running", 0, ""
		}
		_, j.Name, _ = protocol.SplitAddress(j.Device)
		var p historyPos
		json.Unmarshal([]byte(pos), &p)
		out, at = append(out, j), append(at, p.Conv)
		fingerprints = append(fingerprints, fingerprint)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	rows.Close() // the store has one connection: a query while these rows are open waits for it forever
	if len(out) == 0 {
		return out, nil
	}
	type jobKey struct{ device, fp string }
	indexByKey := make(map[jobKey][]int, len(out))
	for i := range out {
		k := jobKey{out[i].Device, fingerprints[i]}
		indexByKey[k] = append(indexByKey[k], i)
	}
	for i := range out {
		if out[i].State == "done" {
			out[i].ConvsDone = out[i].ConvsTotal
		} else if at[i] != "" {
			a.store.db.QueryRow(`SELECT count(*) FROM conversations WHERE id < ?`, at[i]).Scan(&out[i].ConvsDone)
		}
		if err := a.store.db.QueryRow(`SELECT count(*) FROM history_deferred WHERE recipient_fp=?`, fingerprints[i]).Scan(&out[i].Deferred); err != nil {
			return nil, err
		}
	}
	// Only the current copy of each exact logical original counts. Older
	// rejected retries do not turn a later delivered copy into a new fault.
	counts, err := a.store.db.Query(historyCopyStates)
	if err != nil {
		return nil, err
	}
	for counts.Next() {
		var device, fp string
		var total, queued, custody, delivered, archived, onServer int
		if err := counts.Scan(&device, &fp, &total, &queued, &custody, &delivered, &archived, &onServer); err != nil {
			counts.Close()
			return nil, err
		}
		for _, idx := range indexByKey[jobKey{device, fp}] {
			j := &out[idx]
			j.Queued += queued
			j.Custody += custody
			j.Delivered += delivered
			// A page receipt proves cataloguing. Eager archives retain ciphertext.
			j.OnServer += onServer
			j.Retained += archived - onServer
			// This includes copies with no matching carrier.
			j.Blocked += total - queued - custody - delivered - archived
		}
	}
	err = counts.Err()
	counts.Close()
	if err != nil {
		return nil, err
	}
	if err = a.allDeviceHistoryProgress(out, fingerprints); err != nil {
		return nil, err
	}
	return out, nil
}

func addHistoryCopyState(j *HistoryJob, state string, count int) {
	switch state {
	case "queued", "waiting", archiveStaged:
		j.Queued += count
	case "custody":
		j.Custody += count
	case archiveAccepted:
		j.Retained += count
	case "archive_page":
		j.OnServer += count
	case "delivered":
		j.Delivered += count
	default:
		j.Blocked += count
	}
}
