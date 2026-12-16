package client

import (
	"context"
	"database/sql"
	"errors"
	"maps"
	"slices"
	"time"

	"github.com/misunders2d/agentnet/internal/envelope"
	"github.com/misunders2d/agentnet/internal/identity"
	"github.com/misunders2d/agentnet/internal/lockfile"
	"github.com/misunders2d/agentnet/internal/protocol"
)

// ownHumanPID is this device's exact accepted human participation in conv
// ("" for an original member device); anyone else has no author scope.
func (a *Agent) ownHumanPID(conv string, topics ...string) (string, error) {
	m, err := a.dmMembers(conv)
	if err != nil {
		return "", err
	}
	if m.device(a.Address, a.Self().Fingerprint()) {
		return "", nil
	}
	infos, err := a.Participations(conv)
	if err != nil {
		return "", err
	}
	for _, p := range infos {
		if p.Topic != nil && (len(topics) == 0 || *p.Topic != topics[0]) {
			continue
		}
		if p.HumanActive() && p.HostHere && p.Host.Fingerprint == a.Self().Fingerprint() {
			return p.PID, nil
		}
	}
	return "", errors.New("human: this device is neither an original member nor an accepted guest here")
}

// Human-audience traffic reuses per-recipient encryption, the logical ledger,
// file spool and the authored receiver binding. An ordinary turn creates no
// executor/job; an addressed request goes to its assistant's exact host too,
// whose worker alone decides whether it runs; an assistant output is that
// host's. Everyone else admits the inert conversation turn.
func (a *Agent) sendHumanTurn(ctx context.Context, root protocol.ConvRoot, raw []byte, out ConvOutgoing, h *envelope.HumanTurn, binding *replyBinding) (ConvSent, error) {
	request := out.Target != nil
	output := !request && out.PID != "" && out.PID != h.AuthorPID
	var x ParticipationInfo
	switch {
	case request:
		if out.Kind != envelope.KindQuestion && out.Kind != envelope.KindTask || out.PID == "" || out.PID == h.AuthorPID || out.AgentID != "" || out.sub != "" || envelope.AgentOrigin(out.Origin) || out.claim != nil && out.Origin != envelope.OriginUI {
			return ConvSent{}, errors.New("human: an addressed request names its assistant only")
		}
		// Its local reply receiver binds the exact host copy (addConvOutbox);
		// a cross-device receiver would route the request (ReceiverRoute),
		// which a human-audience request never carries.
		if binding != nil && (binding.receiver.Host != nil || binding.remote != nil || binding.setup != nil) &&
			slices.ContainsFunc(h.Proof, func(e protocol.ParticipationEvent) bool { return e.Role == protocol.RoleHuman }) {
			return ConvSent{}, errors.New("human: with guests present, a reply receiver is this device's own only")
		}
	case output:
		if h.AuthorPID != "" || out.sub != "" || binding != nil || out.selfJob || !envelope.AgentOrigin(out.Origin) {
			return ConvSent{}, errors.New("human: an assistant output comes only from its host")
		}
	default:
		if out.selfJob || out.AgentID != "" || out.sub != "" || envelope.AgentOrigin(out.Origin) {
			return ConvSent{}, errors.New("human: no execution authority")
		}
	}
	if request || output {
		var err error
		if x, err = a.Participation(out.PID); err != nil {
			return ConvSent{}, err
		}
		if x.Role == protocol.RoleHuman || request && (!x.Claimable() || out.Target.Address != x.Host.Address || out.Target.Fingerprint != x.Host.Fingerprint || out.Target.AgentID != x.AgentID) || output && !x.HostHere {
			return ConvSent{}, errors.New("human: addressed turn does not name this exact active assistant")
		}
	}
	if envelope.Blank(out.Body) && len(out.Files) == 0 && !envelope.TopicRename(out.TopicEvent) {
		return ConvSent{}, errors.New("nothing to send")
	}
	if len(out.Files) > envelope.MaxAttachments {
		return ConvSent{}, errors.New("too many files")
	}
	if out.ReplyTo != "" { // every copy names the parent's logical id
		parent, known, err := humanReplyParent(a.store.db, root.ID(), out.ReplyTo)
		if stagingBatch(ctx).names(out.ReplyTo) { // staged in this drain: its own logical id
			parent, known, err = out.ReplyTo, true, nil
		}
		if err != nil {
			return ConvSent{}, err
		}
		if !known {
			return ConvSent{}, errors.New("human reply stays within its conversation")
		}
		out.ReplyTo = parent
	}
	if out.Quote != "" {
		parent, known, err := humanReplyParent(a.store.db, root.ID(), out.Quote)
		if err != nil {
			return ConvSent{}, err
		}
		if !known {
			return ConvSent{}, errors.New("quote stays within its conversation")
		}
		out.Quote = parent
	}
	m, err := a.dmMembers(root.ID())
	if err != nil {
		return ConvSent{}, err
	}
	a.prefetchGroup(ctx, slices.Collect(maps.Keys(m.persons))) // every roster and key at once; the checks below read the answers
	for id := range m.persons {
		if _, err := a.refreshPerson(ctx, id, false); err != nil && !(root.Kind == protocol.ConvKindGroup && hubUnreachable(err)) {
			return ConvSent{}, err
		}
	}
	m, err = a.dmMembers(root.ID())
	if err != nil {
		return ConvSent{}, err
	}
	lid, _ := sendID(ctx)
	in := envelope.Inner{V: envelope.Version2, ID: protocol.NewID(), From: a.Address, TS: time.Now().Unix(), Kind: envelope.KindMessage, Body: out.Body, ReplyTo: out.ReplyTo, SendGroup: out.SendGroup, Followup: out.Followup, Quote: out.Quote, Topic: out.Topic, TopicEvent: out.TopicEvent, TopicDone: out.TopicDone, Conv: root.ID(), LID: lid, Root: raw, PID: h.AuthorPID, Human: h, Origin: out.Origin}
	if request || output {
		in.Kind, in.PID, in.Target, in.AgentID, in.Status, in.Emotion = out.Kind, out.PID, out.Target, out.AgentID, out.status, out.Emotion
		if request && in.Target != nil {
			// The executable host copy still uses the shared request LID.
			if queuedSend(ctx) {
				in.ID = in.LID
			} else {
				in.LID = in.ID
			}
		}
	}
	if in.Origin == "" {
		in.Origin = envelope.OriginUI
	}
	var devices []identity.Public
	seen := map[string]bool{}
	members := root.Members
	groupAdmission := ""
	if root.Kind == protocol.ConvKindGroup {
		if request || output {
			return ConvSent{}, errors.New("group addressed turns use their participation route")
		}
		members = nil
		for id := range m.persons {
			members = append(members, protocol.ConvMember{Person: id})
		}
		if h.AuthorPID == "" {
			admission, e := groupMemberAdmission(a.store.db, *m.group, a.Address, a.Self().Fingerprint())
			if e != nil {
				return ConvSent{}, e
			}
			groupAdmission = admission.Hash()
		}
	}
	for _, member := range members {
		p, ok := m.persons[member.Person]
		if !ok {
			return ConvSent{}, errors.New("human: original member proof missing")
		}
		if root.Kind != protocol.ConvKindGroup {
			in.Fan = append(in.Fan, envelope.Fan{Person: member.Person, Roster: p.info.Roster})
		}
		for _, d := range p.roster.Devices {
			if d.Address != a.Address && !seen[d.Address] {
				devices = append(devices, d)
				seen[d.Address] = true
			}
		}
	}
	// Owner rule 2026-11-30: one person's lost, changed or revoked device
	// never stalls a chat. A reader's host whose key cannot be used now gets
	// no copy; everyone else's still go. Only the writer's own participation
	// and a request's executing host still refuse the turn.
	readerHost := map[string]bool{}
	for _, scope := range h.Audience {
		p, err := a.Participation(scope.PID)
		if err != nil {
			return ConvSent{}, err
		}
		host, ok, err := a.store.personByID(p.Host.Person)
		if err != nil {
			return ConvSent{}, err
		}
		if !ok {
			return ConvSent{}, errors.New("human host proof missing")
		}
		reader := scope.PID != h.AuthorPID && !(request && p.Host.Address == x.Host.Address)
		d, ok := host.device(p.Host.Address)
		if !ok || d.Fingerprint() != p.Host.Fingerprint {
			if reader {
				a.Logf("conversation %s: participation %s gets no copy, its host key changed", root.ID(), p.PID)
				continue
			}
			return ConvSent{}, errors.New("human host key changed")
		}
		if d.Address != a.Address && !seen[d.Address] {
			devices = append(devices, d)
			seen[d.Address] = true
			readerHost[d.Address] = reader
		}
	}
	if request && x.External { // the outside assistant host reads the addressed request only
		key, err := a.sendKey(ctx, x.Host.Address)
		if err != nil {
			return ConvSent{}, err
		}
		if key.Fingerprint() != x.Host.Fingerprint {
			return ConvSent{}, errors.New("assistant host key changed")
		}
		if err := a.requireParticipationCaps(ctx, key, protocol.CapExternalParticipation); err != nil {
			return ConvSent{}, err
		}
		if !seen[key.Address] {
			devices = append(devices, key)
			seen[key.Address] = true
		}
	}
	if request && x.AgentID != "" && x.Host.Address != a.Address {
		if key, err := a.sendKey(ctx, x.Host.Address); err != nil {
			return ConvSent{}, err
		} else if err := a.requireParticipationCaps(ctx, key, protocol.CapAgentIdentity); err != nil {
			return ConvSent{}, err
		}
	}
	// A group that is this person's alone, on this one device, with their
	// own agents hosted here: nobody else needs a copy (as sendGroupTurn).
	solo := false
	if len(devices) == 0 && root.Kind == protocol.ConvKindGroup {
		if solo, err = soloGroup(a.store.db, m, a.Address, a.Self().Fingerprint()); err != nil {
			return ConvSent{}, err
		}
	}
	if len(devices) == 0 && !out.selfJob && !solo {
		return ConvSent{}, errors.New("human: no recipient")
	}
	// Network checks first, with no lock held: a text turn never waits for
	// another process's file work, and a file turn holds the spool lock only
	// while it spools, seals and stores.
	var copies []outCopy
	var seals []sealing
	var editReaders []string
	for _, device := range devices {
		key, err := a.sendKey(ctx, device.Address)
		if err == nil && key.Fingerprint() != device.Fingerprint() {
			err = errors.New("human recipient key changed")
			if readerHost[device.Address] {
				err = errRosterKey
			}
		}
		if err != nil && readerHost[device.Address] && deviceKeyUnusable(err) {
			a.Logf("conversation %s: reader host %s gets no copy: %v", root.ID(), device.Address, err)
			continue
		}
		if err != nil {
			return ConvSent{}, err
		}
		recipient, err := key.Recipient()
		if err != nil {
			return ConvSent{}, err
		}
		copyIn := in
		copyIn.ID, copyIn.To = protocol.NewID(), device.Address
		if copyIn.SendGroup != "" && !a.sendGroupSupported(ctx, key) {
			copyIn.SendGroup = ""
		}
		if root.Kind == protocol.ConvKindGroup {
			// Capability changes hold each sealed recipient copy at handoff;
			// one older reader must not prevent the current audience's send.
			me, ok, e := a.store.selfPerson(a.Address)
			if e != nil || !ok {
				return ConvSent{}, errors.New("group sender person missing")
			}
			copyIn.Replica = me.has(device.Address, device.Fingerprint())
			copyIn.Fan = []envelope.Fan{{Person: me.info.Person, Roster: me.info.Roster}}
			if groupAdmission != "" && ordinaryGroupTurn(copyIn) && copyIn.TopicEvent == nil &&
				ownGroupEditReader(me, a.Self(), key) && a.requireParticipationCaps(ctx, key, protocol.CapControlV2) == nil {
				if editReaders == nil {
					members, e := logicalGroupMembers(a.store.db, *m.group)
					if e != nil {
						return ConvSent{}, e
					}
					editReaders = groupEditReaders(members)
				}
				copyIn.EditReaders = editReaders
			}
			for _, p := range m.persons {
				if p.has(device.Address, device.Fingerprint()) && p.info.Person != me.info.Person {
					copyIn.Fan = append(copyIn.Fan, envelope.Fan{Person: p.info.Person, Roster: p.info.Roster})
				}
			}
		}
		if request && (device.Address == x.Host.Address && device.Fingerprint() == x.Host.Fingerprint || out.selfJob && len(copies) == 0) {
			copyIn.ID = in.LID // the host's executable copy (asked on the host: the first copy, whose ID its job takes)
		}
		copies = append(copies, outCopy{in: copyIn, state: stateQueued, required: protocol.CapHumanParticipation, recipientFP: key.Fingerprint(), groupAdmission: groupAdmission})
		seals = append(seals, sealing{recipient: recipient})
	}
	if solo {
		// One signed local-only copy, stored here as delivered and never
		// posted to the relay (sendGroupTurn's, controls.go's).
		recipient, err := a.Self().Recipient()
		if err != nil {
			return ConvSent{}, err
		}
		me, ok, err := a.store.selfPerson(a.Address)
		if err != nil || !ok {
			return ConvSent{}, errors.New("group sender person missing")
		}
		copyIn := in
		copyIn.ID, copyIn.To, copyIn.Replica, copyIn.SendGroup = protocol.NewID(), a.Address, true, ""
		copyIn.Fan = []envelope.Fan{{Person: me.info.Person, Roster: me.info.Roster}}
		copies = append(copies, outCopy{in: copyIn, state: protocol.StateDelivered, required: protocol.CapHumanParticipation, recipientFP: a.Self().Fingerprint(), groupAdmission: groupAdmission})
		seals = append(seals, sealing{recipient: recipient})
	}
	for _, file := range out.Files {
		if err := a.keepSent(file.Path); err != nil {
			return ConvSent{}, err
		}
	}
	release := func() {}
	if len(out.Files) > 0 {
		// Cleanup must not see spooled ciphertext before the outbox refers to it.
		unlock, err := lockfile.Wait(a.spoolLockPath())
		if err != nil {
			return ConvSent{}, err
		}
		release = unlock // safe to call twice
	}
	defer func() { release() }()
	stored := false
	defer func() {
		if !stored {
			a.releaseGroupCopies(copies)
			if binding != nil && binding.setup != nil {
				a.releaseGroupCopies([]outCopy{*binding.setup})
			}
		}
	}()
	if err := a.spoolAndSeal(copies, seals, out.Files); err != nil {
		return ConvSent{}, err
	}
	a.dropLocalSpool(copies)
	guard := func(tx *sql.Tx, replyID string) error {
		if solo {
			if e := soloGroupStill(tx, root.ID(), a.Address, a.Self().Fingerprint()); e != nil {
				return e
			}
		}
		if groupAdmission != "" {
			current, e := groupTurnPacketIn(tx, root.ID())
			if e != nil {
				return e
			}
			admission, e := groupMemberAdmission(tx, current, a.Address, a.Self().Fingerprint())
			if e != nil {
				return e
			}
			if admission.Hash() != groupAdmission {
				return ErrGroupContextPending
			}
			if editReaders != nil {
				members, e := logicalGroupMembers(tx, current)
				if e != nil {
					return e
				}
				if !slices.Equal(editReaders, groupEditReaders(members)) {
					return ErrGroupContextPending
				}
			}
		}
		if out.claim != nil { // worker output or human confirmation: its claim decides with this write
			if err := out.claim(tx, replyID); err != nil {
				return err
			}
		}
		for _, c := range copies {
			if c.in.EditReaders != nil {
				me, ok, e := selfPersonIn(tx, a.Address)
				if e != nil {
					return e
				}
				dev, own := me.device(c.env.To)
				if !ok || !own || dev.Fingerprint() != c.recipientFP || !ownGroupEditReader(me, a.Self(), dev) {
					return ErrGroupContextPending
				}
			}
			if err := humanTurnAuthorization(tx, c.in, a.Address, a.Self().Fingerprint(), c.env.To, c.recipientFP, false); err != nil {
				return err
			}
		}
		return nil
	}
	if err := a.prepareRemoteCopies(ctx, binding, copies, out.Files); err != nil {
		return ConvSent{}, err
	}
	jobKey, local := "", in
	if out.selfJob { // asked on the host itself: its job is recorded with it
		jobKey, local.ID, local.To = a.Self().Fingerprint(), in.LID, a.Address
	}
	beforeOutbox()
	if err := a.storeConvOutbox(ctx, copies, local, a.queuedClaim(ctx, root.ID(), guard), jobKey, out.beforeStore, binding); err != nil {
		return ConvSent{}, err
	}
	stored = true
	release()
	if queuedSend(ctx) {
		return a.queuedConv(ctx, copies, local.ID, in.LID), nil
	}
	if binding != nil && binding.setup != nil {
		if _, err := a.deliver(ctx, binding.setup.env, nil); err != nil && !retryable(err) {
			return ConvSent{}, err
		}
	}
	sent := ConvSent{ID: local.ID, LID: in.LID, State: protocol.StateDelivered}
	if len(copies) > 0 {
		sent.ID = copies[0].env.ID
	}
	if request {
		sent.ID = in.LID // the exact executable copy, independent of audience order
	}
	var envs []envelope.Envelope
	for _, c := range copies {
		if c.state != protocol.StateDelivered { // delivered: the local-only copy, never posted
			envs = append(envs, c.env)
		}
	}
	results, errs := a.deliverEach(ctx, envs)
	for _, c := range copies {
		cp := ConvCopy{ID: c.env.ID, To: c.env.To, State: c.state}
		if c.state == protocol.StateDelivered {
			sent.Copies = append(sent.Copies, cp)
			continue
		}
		result, err := results[0], errs[0]
		results, errs = results[1:], errs[1:]
		if err == nil {
			cp.State, cp.Detail = result.State, result.Detail
		} else {
			cp.Detail = err.Error()
			if !retryable(err) {
				cp.State = stateFailed
			}
		}
		sent.Copies = append(sent.Copies, cp)
		if rank(cp.State) < rank(sent.State) {
			sent.State = cp.State
		}
	}
	a.kickNow()
	notifyDaemon(a.home)
	return sent, nil
}
