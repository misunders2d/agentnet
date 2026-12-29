package client

import (
	"bytes"
	"cmp"
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"slices"
	"time"

	"github.com/misunders2d/agentnet/internal/envelope"
	"github.com/misunders2d/agentnet/internal/identity"
	"github.com/misunders2d/agentnet/internal/lockfile"
	"github.com/misunders2d/agentnet/internal/protocol"
)

const groupTurnRecipientSchema = `ALTER TABLE outbox ADD COLUMN recipient_fp TEXT;`

// errGroupRosterMoved: a member's roster changed between a group send's
// checks and its store. Nothing was stored; sending reads again (conv.go).
var errGroupRosterMoved = fmt.Errorf("%w: a member's roster changed during the send", ErrGroupContextPending)

// errGroupHeadMoved: the group context changed (a member joined) between a
// group send's checks and its store. Nothing was stored; sending reads
// again once, under the same send ID (conv.go, MEL-849).
var errGroupHeadMoved = fmt.Errorf("%w: the group changed during the send", ErrGroupContextPending)

func groupTurnPacketIn(q dbq, conv string) (GroupContext, error) {
	var packet GroupContext
	var raw []byte
	err := q.QueryRow(`SELECT payload FROM group_context WHERE conv=?`, conv).Scan(&raw)
	if errors.Is(err, sql.ErrNoRows) {
		return packet, ErrGroupContextPending
	}
	if err != nil {
		return packet, err
	}
	err = json.Unmarshal(raw, &packet)
	return packet, err
}

func (a *Agent) projectGroupConversations(rows []ConversationInfo, only ...string) ([]ConversationInfo, error) {
	data, err := a.store.db.Query(`SELECT conv FROM group_context ORDER BY conv`)
	if err != nil {
		return nil, err
	}
	var ids []string
	for data.Next() {
		var id string
		if err = data.Scan(&id); err != nil {
			data.Close()
			return nil, err
		}
		ids = append(ids, id)
	}
	err = data.Err()
	data.Close()
	if err != nil {
		return nil, err
	}
	aliases, err := logicalPersons(a.store.db) // a recovered person's rooms stay theirs
	if err != nil {
		return nil, err
	}
	for _, conv := range ids {
		if len(only) > 0 && !slices.Contains(only, conv) {
			continue
		}
		packet, err := groupTurnPacketIn(a.store.db, conv)
		if err != nil {
			return nil, err
		}
		view := ConversationInfo{ID: conv, Kind: protocol.ConvKindGroup, Title: packet.State.Title, Created: packet.Root.Created, Creator: packet.Root.Creator.Address,
			rootTitle: packet.Root.Title, rootPerson: cmp.Or(aliases[packet.Root.Creator.Person], packet.Root.Creator.Person)}
		withdrawals, err := a.groupWithdrawals(conv)
		if err != nil {
			return nil, err
		}
		packet.Withdrawals = append(packet.Withdrawals, withdrawals...)
		members, e := logicalGroupMembers(a.store, packet)
		if e != nil {
			return nil, e
		}
		for _, member := range members {
			p, ok, err := messagingPersonIn(a.store, member.Person)
			if err != nil {
				return nil, err
			}
			if ok {
				view.Members = append(view.Members, p.info)
			}
		}
		if err = groupDeliveryRecipient(a.store.db, packet, a.Address, a.Self().Fingerprint()); err != nil {
			// A newer verified head can precede its decryptable context. It is
			// a temporary wait, not proof that this conversation was closed.
			// Exact thread reads and sends still enforce the current-head fence.
			if !errors.Is(err, ErrGroupContextPending) {
				view.Frozen = err.Error()
			}
			if me, ok, e := a.store.selfPerson(a.Address); e == nil && ok {
				if reason := groupRemovalNotice(a.store.db, packet, me.roster.Person); reason != "" {
					view.Frozen = reason
					view.Role = "former_member"
				}
			}
			ids, e := a.store.participationIDs(conv)
			if e != nil {
				return nil, e
			}
			for _, pid := range ids {
				if e = a.groupVisitorHere(packet.Root, pid); e != nil {
					if errors.Is(e, ErrGroupContextPending) {
						continue
					}
					return nil, e
				}
				view.Role = "visitor" // disclosure projection only; not membership
				m, e := controlMembers(a.store.db, conv)
				if e != nil {
					if errors.Is(e, ErrGroupContextPending) {
						continue
					}
					return nil, e
				}
				info, e := participationIn(a.store.db, conv, pid, m, a.Address)
				if e != nil && !errors.Is(e, ErrNoParticipation) {
					return nil, e
				}
				if info.External && (info.State == PartInvited || info.State == PartActive) {
					view.Frozen = ""
				}
			}
		} else {
			view.Role = "member"
		}
		replaced := false
		for i := range rows {
			if rows[i].ID == conv {
				rows[i] = view
				replaced = true
				break
			}
		}
		if !replaced {
			rows = append(rows, view)
		}
	}
	return rows, nil
}

// Group replies name the parent's logical identity shared by every copy.
func groupReplyLID(q dbq, conv, ref string) (string, error) {
	if ref == "" {
		return "", nil
	}
	rows, err := q.Query(`SELECT conv,lid FROM inbox WHERE (id=? OR lid=?) AND ref_id IS NULL UNION SELECT conv,lid FROM outbox WHERE (id=? OR lid=?) AND ref_id IS NULL`, ref, ref, ref, ref)
	if err != nil {
		return "", err
	}
	defer rows.Close()
	var lid string
	for rows.Next() {
		var c sql.NullString
		var l sql.NullString
		if err = rows.Scan(&c, &l); err != nil {
			return "", err
		}
		if !c.Valid || c.String != conv || !l.Valid || l.String == "" || lid != "" && lid != l.String {
			return "", errors.New("group reply: ambiguous parent or another conversation")
		}
		lid = l.String
	}
	if err = rows.Err(); err != nil {
		return "", err
	}
	if lid == "" {
		return "", ErrGroupContextPending
	}
	return lid, nil
}

func ordinaryGroupTurn(in envelope.Inner) bool {
	return in.Kind == envelope.KindMessage && in.Sub == "" && in.Target == nil && in.PID == "" && in.AgentID == "" && in.Status == "" && in.Ref == nil && (in.Origin == "" || in.Origin == envelope.OriginUI)
}

// roomGroupTurn is an ordinary group turn of a person guest of the room,
// carrying its captured audience (ROOM_V1 §2.4): its PID is its author's
// participation. Group history keeps to ordinaryGroupTurn.
func roomGroupTurn(in envelope.Inner) bool {
	pid := in.PID
	in.PID = ""
	return in.Human != nil && pid != "" && pid == in.Human.AuthorPID && ordinaryGroupTurn(in)
}

func sameGroupRoot(a, b protocol.ConvRoot) bool {
	x, _ := json.Marshal(a)
	y, _ := json.Marshal(b)
	return bytes.Equal(x, y)
}

// groupReaderBehind: this device is not listed by its own current context.
// That context may be older than the sender's: a new member's first turn
// can come before the context that admits it (carriers wait for their
// upload, a turn does not). The turn waits for context and is checked again,
// never admitted before. Only the reader's own device: a sender its context
// does not list stays refused, and so does a reader its context removed.
type groupReaderBehind struct{ error }

// errGroupReaderRemoved: a member turn reaching a reader its installed
// context removed (or that left by itself); refused for good.
var errGroupReaderRemoved = errors.New("group: written while this reader was removed")

// groupTurnPreCommit, set only by tests, runs after a group turn's checks
// and before the transaction that stores it.
var groupTurnPreCommit func()

func (e groupReaderBehind) Unwrap() error { return e.error }

func groupTurnCheck(q dbq, packet GroupContext, address, fp string) error {
	return groupDeliveryRecipient(q, packet, address, fp)
}

// soloGroup reports whether m is a group whose every current member is the
// person of this device (address with key fp), with no other device: theirs
// alone on this one device, so a turn there needs no copy for anyone else
// (sendGroupTurn's !others). A member not resolvable here is never assumed
// to be this person.
func soloGroup(q dbq, m dmMembers, address, fp string) (bool, error) {
	if m.group == nil {
		return false, nil
	}
	members, err := logicalGroupMembers(q, *m.group)
	if err != nil || len(members) == 0 {
		return false, err
	}
	for _, member := range members {
		p, ok, err := messagingPersonIn(q, member.Person)
		if err != nil {
			return false, err
		}
		if !ok || !p.has(address, fp) || slices.ContainsFunc(p.roster.Devices, func(d identity.Public) bool { return d.Address != address }) {
			return false, nil
		}
	}
	return true, nil
}

// soloGroupStill is soloGroup again in the write that stores a self-only
// copy, on the members current there: a member or device that joined after
// the copy was chosen would get nothing, so the send is built again
// (errGroupRosterMoved, SendConv) and the new audience gets its copies.
func soloGroupStill(tx *sql.Tx, conv, address, fp string) error {
	members, err := membersIn(tx, conv)
	if err != nil {
		return err
	}
	solo, err := soloGroup(tx, members, address, fp)
	if err != nil {
		return err
	}
	if !solo {
		return errGroupRosterMoved
	}
	return nil
}

func (a *Agent) sendGroupTurn(ctx context.Context, conv string, m ConvOutgoing, binding *replyBinding) (ConvSent, error) {
	if m.Kind == "" {
		m.Kind = envelope.KindMessage
	}
	if m.Origin == "" {
		m.Origin = envelope.OriginUI
	}
	test := envelope.Inner{Kind: m.Kind, Sub: m.sub, Target: m.Target, PID: m.PID, AgentID: m.AgentID, Status: m.status, Origin: m.Origin}
	if !ordinaryGroupTurn(test) || m.claim != nil && !envelope.TopicOrganization(m.TopicEvent) && !m.contribution || m.selfJob {
		return ConvSent{}, errors.New("group: only ordinary human messages are supported")
	}
	if envelope.Blank(m.Body) && len(m.Files) == 0 && !envelope.TopicMetadata(m.TopicEvent) {
		return ConvSent{}, errors.New("nothing to send: no text and no files")
	}
	if len(m.Files) > envelope.MaxAttachments {
		return ConvSent{}, errors.New("group: too many files")
	}
	if err := a.syncContinuityGroups(ctx, conv); err != nil {
		return ConvSent{}, err
	}
	packet, err := groupTurnPacketIn(a.store.db, conv)
	if err != nil {
		return ConvSent{}, err
	}
	// Fresh rosters decide the devices. With the Hub out of reach the copies
	// go to the devices pinned here and wait, as a DM's do: each is released
	// only once its recipient's current record shows it may read it, and the
	// current group state is checked again when it is sent.
	ctx = withRoundTrips(ctx)
	persons := make([]string, 0, len(packet.State.Members))
	for _, member := range packet.State.Members {
		persons = append(persons, member.Person)
	}
	a.prefetchGroup(ctx, persons)
	waiting := ""
	self, _, err := a.store.selfPerson(a.Address)
	if err != nil {
		return ConvSent{}, err
	}
	// Owner rule 2026-11-30: one person's lost, changed or revoked device
	// never stalls a chat. Another member whose record is frozen here gets
	// nothing this turn, recorded as not sent; everyone else still does.
	frozen := map[string]error{}
	for _, member := range packet.State.Members {
		if _, err = a.refreshPerson(ctx, member.Person, false); hubUnreachable(err) {
			waiting = WaitServerUnavailable + "cannot reach the Hub: " + err.Error()
			break
		} else if errors.Is(err, errPersonConflict) && member.Person != self.info.Person {
			frozen[member.Person] = err
		} else if err != nil {
			return ConvSent{}, err
		}
	}
	if err = groupTurnCheck(a.store.db, packet, a.Address, a.Self().Fingerprint()); err != nil {
		return ConvSent{}, err
	}
	admission, err := groupMemberAdmission(a.store.db, packet, a.Address, a.Self().Fingerprint())
	if err != nil {
		return ConvSent{}, err
	}
	me, _, err := a.store.selfPerson(a.Address)
	if err != nil {
		return ConvSent{}, err
	}
	reply := m.ReplyTo // a turn staged in this drain is its own logical id
	if !stagingBatch(ctx).names(reply) {
		reply, err = groupReplyLID(a.store.db, conv, m.ReplyTo)
	}
	if err != nil {
		return ConvSent{}, err
	}
	quote, err := groupReplyLID(a.store.db, conv, m.Quote)
	if err != nil {
		return ConvSent{}, err
	}
	withdrawals, err := a.groupWithdrawals(conv)
	if err != nil {
		return ConvSent{}, err
	}
	raw, _ := json.Marshal(packet.Root)
	lid, _ := sendID(ctx)
	var copies []outCopy
	var seals []sealing // one per copy, sealed once the checks are done
	var notifyFeatures []string
	if waiting == "" {
		notifyFeatures, _ = a.relayFeatures(ctx)
	}
	stored := false
	defer func() {
		if !stored {
			if binding != nil && binding.setup != nil {
				a.releaseGroupCopies([]outCopy{*binding.setup})
			}
			a.releaseGroupCopies(copies)
		}
	}()
	rosters := map[string]string{}
	var skipped []ConvCopy // devices whose key cannot be used now: each gets nothing, recorded as such
	for _, f := range m.Files {
		if err = a.keepSent(f.Path); err != nil {
			return ConvSent{}, err
		}
	}
	others := false // the group has another current member
	packet.Withdrawals = append(packet.Withdrawals, withdrawals...)
	members, e := logicalGroupMembers(a.store, packet)
	if e != nil {
		return ConvSent{}, e
	}
	var editReaders []string
	for _, member := range members {
		person, ok, e := messagingPersonIn(a.store, member.Person)
		if e != nil {
			return ConvSent{}, e
		}
		if !ok {
			return ConvSent{}, ErrGroupContextPending
		}
		others = others || person.roster.Person != me.roster.Person
		rosters[person.roster.Person] = person.roster.Hash()
		if why := frozen[member.Person]; why != nil {
			for _, device := range person.roster.Devices {
				a.Logf("group copy for %s not sent: %v", device.Address, why)
				skipped = append(skipped, skippedCopy(device.Address, member.Person, false, why))
			}
			continue
		}
		for _, device := range person.roster.Devices {
			if device.Address == a.Address {
				continue
			}
			if err = groupTurnCheck(a.store.db, packet, device.Address, device.Fingerprint()); err != nil {
				return ConvSent{}, err
			}
			key, e := a.sendKey(ctx, device.Address)
			if hubUnreachable(e) { // a key pinned here would have been used: this one never was
				return ConvSent{}, fmt.Errorf("cannot reach the Hub, and the key of %s is not known here yet: nothing was sent; send again once the Hub is reachable: %w", device.Address, e)
			}
			if e == nil && key.Fingerprint() != device.Fingerprint() {
				e = errRosterKey
			}
			if deviceKeyUnusable(e) {
				// That device alone gets no copy (a changed key until it is
				// trusted, a removed device never): the group still talks,
				// and the message says it was not sent to that device.
				a.Logf("group copy for %s not sent: %v", device.Address, e)
				skipped = append(skipped, skippedCopy(device.Address, member.Person, member.Person == me.roster.Person, e))
				continue
			}
			if e != nil {
				return ConvSent{}, e
			}
			recipient, e := key.Recipient()
			if e != nil {
				return ConvSent{}, e
			}
			fan := []envelope.Fan{{Person: me.roster.Person, Roster: me.roster.Hash()}}
			if person.roster.Person != me.roster.Person {
				fan = append(fan, envelope.Fan{Person: person.roster.Person, Roster: person.roster.Hash()})
			}
			in := envelope.Inner{V: envelope.Version2, ID: protocol.NewID(), LID: lid, From: a.Address, To: device.Address, TS: sendTS(ctx), Kind: envelope.KindMessage, Conv: conv, Root: raw, Body: m.Body, ReplyTo: reply, Quote: quote, Topic: m.Topic, TopicEvent: m.TopicEvent, TopicDone: m.TopicDone, Origin: m.Origin, Emotion: m.Emotion, Replica: person.roster.Person == me.roster.Person, Fan: fan}
			if m.TopicEvent == nil && ownGroupEditReader(me, a.Self(), key) && a.requireParticipationCaps(ctx, key, protocol.CapControlV2) == nil {
				if editReaders == nil {
					editReaders = groupEditReaders(members)
				}
				in.EditReaders = editReaders
			}
			copies = append(copies, outCopy{in: in, state: stateQueued, required: protocol.CapGroup, recipientFP: key.Fingerprint(), groupAdmission: admission.Hash()})
			if waiting != "" {
				copies[len(copies)-1].state, copies[len(copies)-1].why = stateConvWaiting, waiting
			}
			_, _, notify := a.convSupport(ctx, device.Address, key, notifyFeatures)
			seals = append(seals, sealing{recipient, notify && !in.Replica && asksAttention(in) && in.TopicEvent == nil, protocol.NotifyChannel(conv, device.Fingerprint())})
		}
	}
	// A group that is this person's alone, on this one device (their own
	// agents may run here): nobody else needs a copy. As a control does
	// (controls.go), keep one signed local-only copy, stored here as
	// delivered and never posted to the relay.
	if len(copies) == 0 && len(skipped) == 0 && !others {
		recipient, e := a.Self().Recipient()
		if e != nil {
			return ConvSent{}, e
		}
		fan := []envelope.Fan{{Person: me.roster.Person, Roster: me.roster.Hash()}}
		in := envelope.Inner{V: envelope.Version2, ID: protocol.NewID(), LID: lid, From: a.Address, To: a.Address, TS: sendTS(ctx), Kind: envelope.KindMessage, Conv: conv, Root: raw, Body: m.Body, ReplyTo: reply, Quote: quote, Topic: m.Topic, TopicEvent: m.TopicEvent, TopicDone: m.TopicDone, Origin: m.Origin, Emotion: m.Emotion, Replica: true, Fan: fan}
		copies = append(copies, outCopy{in: in, state: protocol.StateDelivered, required: protocol.CapGroup, recipientFP: a.Self().Fingerprint(), groupAdmission: admission.Hash()})
		seals = append(seals, sealing{recipient: recipient})
	}
	// Not sent at all only when no device of another member can get it
	// (and none of this person's when the group is theirs alone).
	if len(copies) == 0 || len(skipped) > 0 && others && !slices.ContainsFunc(copies, func(c outCopy) bool { return !c.in.Replica }) {
		why := "group: no other current device to receive a copy"
		for _, s := range skipped {
			why += "; " + s.To + ": " + s.Detail
		}
		return ConvSent{}, errors.New(why)
	}
	// The network checks are done: only a file turn takes the spool lock,
	// so cleanup never sees its ciphertext before the outbox refers to it.
	// Spool GC invariant (Cleanup, maint.go): under this lock any spool file
	// no live outbox row's uploads name is removed, so the lock spans from
	// the first spooled byte to the store or the release on failure; it is
	// as narrow as that allows (sealing runs in parallel, spoolAndSeal).
	release := func() {}
	if len(m.Files) > 0 {
		if release, err = lockfile.Wait(a.spoolLockPath()); err != nil {
			return ConvSent{}, err
		}
	}
	defer func() { release() }()
	if err = a.spoolAndSeal(copies, seals, m.Files); err != nil {
		return ConvSent{}, err
	}
	a.dropLocalSpool(copies)
	if err = a.prepareRemoteCopies(ctx, binding, copies, m.Files); err != nil {
		return ConvSent{}, err
	}
	beforeOutbox()
	claim := a.queuedClaim(ctx, conv, func(tx *sql.Tx, _ string) error {
		current, e := groupTurnPacketIn(tx, conv)
		if e != nil {
			return e
		}
		if current.State.Hash() != packet.State.Hash() {
			return errGroupHeadMoved
		}
		if editReaders != nil {
			currentMembers, e := logicalGroupMembers(tx, current)
			if e != nil {
				return e
			}
			if !slices.Equal(editReaders, groupEditReaders(currentMembers)) {
				return errGroupHeadMoved
			}
		}
		if e = groupTurnCheck(tx, current, a.Address, a.Self().Fingerprint()); e != nil {
			return e
		}
		for person, hash := range rosters {
			p, ok, e := personByIDIn(tx, person)
			if e != nil {
				return e
			}
			if !ok || p.roster.Hash() != hash {
				return errGroupRosterMoved
			}
		}
		for _, copy := range copies {
			if e = groupTurnCheck(tx, current, copy.env.To, copy.recipientFP); e != nil {
				return e
			}
		}
		if e = addSkippedCopies(tx, conv, lid, skipped); e != nil {
			return e
		}
		if m.claim != nil {
			return m.claim(tx, copies[0].env.ID)
		}
		return nil
	})
	if m.organizationBatch != nil {
		if binding != nil {
			return ConvSent{}, errors.New("topic inverse cannot carry a receiver")
		}
		return m.organizationBatch.stage(a, copies, envelope.Inner{}, claim)
	}
	err = a.storeConvOutbox(ctx, copies, envelope.Inner{}, claim, "", m.beforeStore, binding)
	if err != nil {
		return ConvSent{}, err
	}
	stored = true
	release()
	if queuedSend(ctx) {
		sent := a.queuedConv(ctx, copies, copies[0].env.ID, lid)
		sent.Copies = append(sent.Copies, skipped...)
		sent.State, sent.Detail = notSentFirst(sent.State, sent.Detail, skipped)
		return sent, nil
	}
	if binding != nil && binding.setup != nil {
		if _, e := a.deliver(ctx, binding.setup.env, nil); e != nil && !retryable(e) {
			return ConvSent{}, e
		}
	}
	a.kickNow()
	defer notifyDaemon(a.home)
	sent := ConvSent{ID: copies[0].env.ID, LID: lid, State: protocol.StateDelivered}
	var sending []envelope.Envelope
	for _, copy := range copies {
		if copy.state != stateConvWaiting && copy.state != protocol.StateDelivered { // waiting: released by releaseConv; delivered: the local-only copy
			sending = append(sending, copy.env)
		}
	}
	results, errs := a.deliverEach(ctx, sending)
	for _, copy := range copies {
		cp := ConvCopy{ID: copy.env.ID, To: copy.env.To, State: copy.state, Detail: copy.why}
		if copy.state != stateConvWaiting && copy.state != protocol.StateDelivered {
			r, e := results[0], errs[0]
			results, errs = results[1:], errs[1:]
			if e != nil {
				cp.Detail = e.Error()
			} else {
				cp.State, cp.Detail = r.State, r.Detail
			}
		}
		sent.Copies = append(sent.Copies, cp)
		if rank(cp.State) < rank(sent.State) {
			sent.State, sent.Detail = cp.State, cp.Detail
		}
	}
	sent.Copies = append(sent.Copies, skipped...)
	sent.State, sent.Detail = notSentFirst(sent.State, sent.Detail, skipped)
	return sent, nil
}

func (a *Agent) admitGroupTurn(ctx context.Context, env envelope.Envelope, in envelope.Inner, root protocol.ConvRoot, me, sp personRow, sender identity.Public, fromQuarantine bool, hold func(string, string) error) error {
	if in.Sub == envelope.SubHistory {
		return a.admitGroupHistory(ctx, env, in, root, sender, fromQuarantine, hold)
	}
	if in.Sub == envelope.SubFile {
		return a.admitGroupFile(ctx, env, in, root, sender, fromQuarantine, hold)
	}
	if !ordinaryGroupTurn(in) && !roomGroupTurn(in) {
		return hold(reasonInvalid, "group: this operation is not an ordinary human turn")
	}
	packet, err := groupTurnPacketIn(a.store.db, in.Conv)
	if err != nil {
		return hold(reasonProof, err.Error())
	}
	if !sameGroupRoot(packet.Root, root) {
		return hold(reasonInvalid, "group: root differs from verified current context")
	}
	// A member turn reaching a reader its installed context removed, or an
	// administrator reader that left by itself (that context's actor, no
	// longer listed: only an administrator signs as actor), is refused for
	// good, before anything (a newer proof head, a refresh) can hold it for a
	// retry that a later rejoin would pass (MEL-841).
	removedReader := func(q dbq, current GroupContext) error {
		_, listed := current.State.Member(me.roster.Person)
		left := !listed && current.State.Actor == me.roster.Person
		// A member that left by its own withdrawal is still listed, withdrawn.
		withdrawn := listed && errors.Is(groupRecipientListed(q, current, a.Address, a.Self().Fingerprint()), errGroupRecipientWithdrawn)
		if in.Human == nil && (left || withdrawn || groupRemovalNotice(q, current, me.roster.Person) != "") {
			return errGroupReaderRemoved
		}
		return nil
	}
	if err = removedReader(a.store.db, packet); err != nil {
		return hold(reasonInvalid, err.Error())
	}
	persons := groupMemberPersons(packet.State.Members)
	for i, e := range a.refreshAdmitting(ctx, persons) {
		if e != nil {
			return holdForMember(e, persons[i] == sp.info.Person, hold)
		}
	}
	me, _, err = a.store.selfPerson(a.Address)
	if err != nil {
		return err
	}
	// A captured audience (ROOM_V1 §3): its author and this reader are each a
	// current member device or the exact host of a following participation,
	// which humanTurnAuthorization decides with the turn's proof stored. A
	// following reader (no member) keeps no admission and forwards nothing.
	readerMember := true
	if in.Human != nil {
		if err := a.verifyHumanProof(ctx, root, in.Human); err != nil {
			return hold(reasonProof, err.Error())
		}
		readerMember = groupTurnCheck(a.store.db, packet, a.Address, a.Self().Fingerprint()) == nil
	}
	check := func(q dbq) error {
		current, e := groupTurnPacketIn(q, in.Conv)
		if e != nil {
			return e
		}
		if e = removedReader(q, current); e != nil {
			return e
		}
		// The sender first: one this context does not list is refused for
		// good, whatever context comes later; only then may this device's own
		// absence wait for a newer context (groupReaderBehind). A removed
		// reader was refused above.
		for i, d := range []identity.Public{sender, a.Self()} {
			if e = groupTurnCheck(q, current, d.Address, d.Fingerprint()); e != nil && (in.Human == nil || errors.Is(e, ErrGroupContextPending) || errors.Is(e, errPersonConflict)) {
				if i == 1 && errors.Is(e, errGroupRecipientNotCurrent) {
					return groupReaderBehind{e}
				}
				return e
			}
		}
		if envelope.TopicOrganization(in.TopicEvent) {
			if _, e = a.topicOrganizationAdmission(q, in, sender.Address, sender.Fingerprint(), false); e != nil {
				return e
			}
		}
		if in.Replica != (me.roster.Person == sp.roster.Person) {
			return errors.New("group: replica does not match sender's own person")
		}
		if in.EditReaders != nil {
			own, ok, e := selfPersonIn(q, a.Address)
			if e != nil {
				return e
			}
			if !ok || !ownGroupEditReader(own, sender, a.Self()) {
				return errors.New("group: edit reader proof requires current own human devices")
			}
			stamp, e := groupMemberAdmission(q, current, a.Address, a.Self().Fingerprint())
			if e != nil {
				return e
			}
			if !slices.Contains(in.EditReaders, stamp.Hash()) {
				return errors.New("group: edit reader proof lacks the author's current admission")
			}
		}
		for _, fan := range in.Fan {
			if fan.Person != me.roster.Person && fan.Person != sp.roster.Person {
				return errors.New("group: fan names another person")
			}
			var n int
			if e = q.QueryRow(`SELECT count(*) FROM person_chain WHERE person=? AND hash=?`, fan.Person, fan.Roster).Scan(&n); e != nil {
				return e
			}
			if n != 1 {
				return errors.New("group: fan roster lacks verified person chain")
			}
		}
		parent, e := groupReplyLID(q, in.Conv, in.ReplyTo)
		if errors.Is(e, ErrGroupContextPending) && protocol.ValidID(in.ReplyTo) {
			return nil
		} // absent selected-history context; never fetch another turn
		if e != nil {
			return e
		}
		if parent != in.ReplyTo {
			return errors.New("group: reply must name exact logical parent")
		}
		return nil
	}
	// What check refuses is held the same way before the transaction and
	// inside it: a change that commits in between (this reader's removal)
	// is refused for good, never left waiting for proof (MEL-841).
	holdCheck := func(err error) error {
		var behind groupReaderBehind
		if errors.Is(err, ErrGroupContextPending) || errors.Is(err, errOrganizationGrantProof) || errors.As(err, &behind) {
			return hold(reasonProof, err.Error())
		}
		return hold(reasonInvalid, err.Error())
	}
	if err = check(a.store.db); err != nil {
		return holdCheck(err)
	}
	now := time.Now()
	var admission protocol.GroupAdmission
	var forward []outCopy
	if readerMember {
		if admission, err = groupMemberAdmission(a.store.db, packet, a.Address, a.Self().Fingerprint()); err != nil {
			return err
		}
		forward = a.forwardStale(me, in, sender.Fingerprint(), in.Root, admission.Hash())
	}
	if groupTurnPreCommit != nil {
		groupTurnPreCommit()
	}
	var beforeInsert []func(*sql.Tx) error
	if fromQuarantine && in.Human != nil {
		beforeInsert = append(beforeInsert, func(tx *sql.Tx) error {
			// Preserve the in-transaction context check's precedence.
			if check(tx) != nil {
				return nil
			}
			// If any carried proof is new, let normal admission install it
			// before judging the captured audience.
			for _, event := range in.Human.Proof {
				var exists int
				if err := tx.QueryRow(`SELECT EXISTS(SELECT 1 FROM participation_events WHERE hash=?)`, event.Hash()).Scan(&exists); err != nil || exists == 0 {
					return nil
				}
			}
			err := humanTurnAuthorization(tx, in, sender.Address, sender.Fingerprint(), a.Address, a.Self().Fingerprint(), false)
			if errors.Is(err, errHumanCapturedConsent) || errors.Is(err, errHumanParticipationEnded) {
				return err
			}
			return nil
		})
	}
	var checkErr error
	result, err := a.store.addConvInboxWithEntry(context.Background(), nil, in, sender.Fingerprint(), "", fromQuarantine, func(tx *sql.Tx) error {
		if in.Human != nil {
			if e := insertHumanProof(tx, in.Human); e != nil {
				return e
			}
		}
		if checkErr = check(tx); checkErr != nil {
			return checkErr
		}
		if in.Human != nil {
			if e := humanTurnAuthorization(tx, in, sender.Address, sender.Fingerprint(), a.Address, a.Self().Fingerprint(), false); e != nil {
				return e
			}
			if e := saveSharedTopicMetadata(tx, in, sender.Fingerprint()); e != nil {
				return e
			}
			if !readerMember {
				return nil // a following host: no admission to stamp, no alert (as a DM guest)
			}
		}
		if in.Human == nil {
			if e := saveSharedTopicMetadata(tx, in, sender.Fingerprint()); e != nil {
				return e
			}
		}
		for _, copy := range forward {
			current, e := groupTurnPacketIn(tx, in.Conv)
			if e != nil {
				return e
			}
			if e = groupTurnCheck(tx, current, copy.env.To, copy.recipientFP); e != nil {
				return e
			}
		}
		if e := insertCopies(tx, forward); e != nil {
			return e
		}
		current, e := groupTurnPacketIn(tx, in.Conv)
		if e != nil {
			return e
		}
		stamp, e := groupMemberAdmission(tx, current, a.Address, a.Self().Fingerprint())
		if e != nil {
			return e
		}
		if stamp.Hash() != admission.Hash() {
			return ErrGroupContextPending
		}
		if _, e = tx.Exec(`UPDATE inbox SET group_admission=? WHERE id=?`, stamp.Hash(), in.ID); e != nil {
			return e
		}
		if e = storeGroupEditReaders(tx, in.ID, in.EditReaders); e != nil {
			return e
		}
		if me.roster.Person == sp.roster.Person {
			_, e := tx.Exec(`UPDATE inbox SET read_at=? WHERE id=?`, now.Unix(), in.ID)
			return e
		}
		return queueAlert(tx, in, sender.Fingerprint(), now)
	}, beforeInsert...)
	if errors.Is(err, ErrSharedTopicTitleConflict) {
		return hold(reasonInvalid, err.Error())
	}
	if err != nil && checkErr != nil && errors.Is(err, checkErr) {
		return holdCheck(checkErr) // the transaction rolled back; held as before it
	}
	if err != nil && in.Human != nil {
		return hold(reasonProof, err.Error()) // as a DM's captured turn: authority waits for its evidence
	}
	if err != nil {
		return err
	}
	if result == admitConflict {
		return hold(reasonDuplicate, "group: conflicting logical turn")
	}
	if result == admitted {
		work := convRetry
		if len(in.Attachments) > 0 {
			work |= convFetch
		}
		a.convWork.due(work)
		a.kickNow()
		a.wakeWorker() // an exactly correlated local receiver may own this human reply
		a.wakeAlerts()
	}
	return nil
}

func (a *Agent) mayDeliverGroupTurn(env envelope.Envelope) (bool, bool, error) {
	var conv, state, fp, required, sub, body, grant string
	var ctl4 bool
	err := a.store.db.QueryRow(`SELECT coalesce(conv,''),state,coalesce(recipient_fp,''),coalesce(required_cap,''),coalesce(sub,''),body,coalesce(group_admission,''),revision_files_cap FROM outbox WHERE id=?`, env.ID).Scan(&conv, &state, &fp, &required, &sub, &body, &grant, &ctl4)
	if err != nil || conv == "" {
		return false, false, nil
	}
	required, _ = splitConversationAudienceRequirement(required)
	required, _ = splitSteerRequirement(required)
	required, _ = splitGuestAgentRequirement(required)
	packet, e := groupTurnPacketIn(a.store.db, conv)
	if e != nil {
		if required == protocol.CapGroup {
			return true, false, nil
		}
		return false, false, nil
	}
	if ctl4 && (sub == "" || sub == envelope.SubHistory && !revisionCopyNeedsV2(sub, body)) {
		if state != stateQueued {
			return true, false, nil
		}
		refuse := func(detail string) (bool, bool, error) {
			err := a.store.setOutboxState(env.ID, stateNotDelivered, detail, "")
			if err == nil {
				a.releaseSpool(env)
			}
			return true, false, err
		}
		me, ok, e := a.store.selfPerson(a.Address)
		if e != nil {
			return true, false, e
		}
		dev, own := me.device(env.To)
		if !ok || !own || dev.Fingerprint() != fp || !ownGroupEditReader(me, a.Self(), dev) {
			return refuse("group edit proof recipient is no longer a current own human device")
		}
		if sub == "" {
			admission, e := groupMemberAdmission(a.store.db, packet, a.Address, a.Self().Fingerprint())
			if errors.Is(e, ErrGroupContextPending) || errors.Is(e, errPersonConflict) {
				return true, false, nil
			}
			if e != nil || admission.Hash() != grant {
				return refuse("group edit proof admission changed")
			}
		}
	}
	if required == protocol.CapHumanParticipation && sub == "" {
		var in envelope.Inner
		var human string
		if err = a.store.db.QueryRow(`SELECT coalesce(pid,''),kind,coalesce(human,''),coalesce(topic,''),coalesce(reply_to,'') FROM outbox WHERE id=?`, env.ID).Scan(&in.PID, &in.Kind, &human, &in.Topic, &in.ReplyTo); err != nil {
			return true, false, err
		}
		if human != "" {
			if err = json.Unmarshal([]byte(human), &in.Human); err != nil {
				return true, false, err
			}
			if in.Human.AuthorPID == "" {
				admission, e := groupMemberAdmission(a.store.db, packet, a.Address, a.Self().Fingerprint())
				if e != nil || grant == "" || admission.Hash() != grant {
					return true, false, a.store.setOutboxState(env.ID, stateNotDelivered, "group sender admission changed", "")
				}
			}
			in.Conv = conv
			return a.mayDeliverHuman(env, in, state, fp)
		}
	}
	if required != protocol.CapGroup {
		return false, false, nil
	}
	if state != stateQueued {
		return true, false, nil
	}
	if fp == "" {
		return true, false, nil
	} // legacy/unbound rows never infer today's key
	e = groupTurnCheck(a.store.db, packet, env.To, fp)
	if e == nil {
		e = groupTurnCheck(a.store.db, packet, a.Address, a.Self().Fingerprint())
	}
	// This outbox history row pins the destination admission; ordinary turn
	// rows use the same column for own original live provenance. Imported
	// selected inbox rows retain NULL and gain no direct-live authority.
	if e == nil && sub == envelope.SubHistory {
		var item HistoryItem
		admission, admissionErr := groupMemberAdmission(a.store.db, packet, env.To, fp)
		if admissionErr != nil {
			e = admissionErr
		} else if grant == "" || admission.Hash() != grant {
			e = errors.New("group: queued history recipient admission changed")
		} else if decodeStrict([]byte(body), &item) != nil {
			e = ErrGroupHistoryUnavailable
		} else if groupControlSub(item.Sub) {
			me, ok, err := a.store.selfPerson(a.Address)
			if err != nil {
				e = err
			} else if !ok || !me.has(env.To, fp) {
				e = errors.New("group: historical control recipient is not an own linked device")
			} else {
				e = a.groupControlHistoryCheck(a.store.db, packet.Root, a.Self(), item)
			}
		} else if groupParticipationHistoryItem(item) {
			e = a.groupParticipationHistoryOutboundCheck(a.store.db, packet, env.To, fp, item)
		} else {
			e = a.groupHistoryOutboundCheck(a.store.db, packet, env.To, fp, item)
		}
	}
	if e == nil && sub == envelope.SubFile {
		var message fileMsg
		if decodeStrict([]byte(body), &message) != nil {
			e = ErrGroupHistoryUnavailable
		} else {
			e = a.groupFileOutboundCheck(a.store.db, packet, env.To, fp, message)
		}
	}
	if errors.Is(e, ErrGroupContextPending) || errors.Is(e, errPersonConflict) {
		return true, false, nil
	}
	if e != nil {
		if err = a.store.setOutboxState(env.ID, stateNotDelivered, "group membership no longer eligible", ""); err == nil {
			if sub == envelope.SubHistory {
				_, err = a.store.db.Exec(`UPDATE outbox SET body='' WHERE id=?`, env.ID)
			}
			a.releaseSpool(env)
		}
		return true, false, err
	}
	return true, true, nil
}

func (a *Agent) admitGroupOwnCopy(ctx context.Context, env envelope.Envelope, in envelope.Inner, root protocol.ConvRoot, me, sp personRow, sender identity.Public, fromQuarantine bool, hold func(string, string) error) error {
	if !in.Replica || me.roster.Person != sp.roster.Person {
		return hold(reasonInvalid, "group history/files require a current own linked device")
	}
	packet, err := groupTurnPacketIn(a.store.db, in.Conv)
	if err != nil {
		return hold(reasonProof, err.Error())
	}
	if !sameGroupRoot(root, packet.Root) {
		return hold(reasonInvalid, "group own copy root differs")
	}
	for _, member := range packet.State.Members {
		if _, err = a.refreshPerson(ctx, member.Person, false); err != nil {
			return holdForMember(err, member.Person == sp.info.Person, hold)
		}
	}
	check := func(q dbq) error {
		current, e := groupTurnPacketIn(q, in.Conv)
		if e != nil {
			return e
		}
		if e = groupTurnCheck(q, current, a.Address, a.Self().Fingerprint()); e != nil {
			return e
		}
		return groupTurnCheck(q, current, sender.Address, sender.Fingerprint())
	}
	if err = check(a.store.db); err != nil {
		if errors.Is(err, ErrGroupContextPending) {
			return hold(reasonProof, err.Error())
		}
		return hold(reasonInvalid, err.Error())
	}
	if in.Sub == envelope.SubFile {
		return a.admitFile(env, in, fromQuarantine, hold, check)
	}
	var item HistoryItem
	if err = decodeGroupCarrierJSON([]byte(in.Body), &item); err != nil || item.V != 1 || !protocol.ValidID(item.ID) || !protocol.ValidID(item.LID) || !protocol.ValidFingerprint(item.FromKey) {
		return hold(reasonInvalid, "group own copy has malformed item")
	}
	original := item.inner(in.Conv)
	if !ordinaryGroupTurn(original) || item.Ref != nil {
		return hold(reasonInvalid, "group own history grants no execution/controls")
	}
	checkItem := func(q dbq) error {
		if e := check(q); e != nil {
			return e
		}
		current, e := groupTurnPacketIn(q, in.Conv)
		if e != nil {
			return e
		}
		if e = groupTurnCheck(q, current, item.From, item.FromKey); e != nil {
			return e
		}
		parent, e := groupReplyLID(q, in.Conv, item.ReplyTo)
		if e != nil {
			return e
		}
		if parent != item.ReplyTo {
			return errors.New("group history reply lacks exact logical parent")
		}
		return nil
	}
	if err = checkItem(a.store.db); err != nil {
		if errors.Is(err, ErrGroupContextPending) {
			return hold(reasonProof, err.Error())
		}
		return hold(reasonInvalid, err.Error())
	}
	res, err := a.addHistoryInbox(ctx, original, item.At, item.FromKey, env.From, env.ID, fromQuarantine, func(tx *sql.Tx) error { return checkItem(tx) })
	if err != nil {
		return err
	}
	if res == admitConflict {
		return hold(reasonDuplicate, "group own history conflicts")
	}
	if res == admitted {
		a.convWork.due(convRetry)
		a.kickNow()
	}
	return nil
}
