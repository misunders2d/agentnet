package client

import (
	"context"
	"encoding/json"
	"errors"
	"slices"

	"github.com/misunders2d/agentnet/internal/envelope"
	"github.com/misunders2d/agentnet/internal/identity"
	"github.com/misunders2d/agentnet/internal/lockfile"
	"github.com/misunders2d/agentnet/internal/protocol"
)

// Guest history of a group (guesthistory.go). A group's participations and
// turns are proven against its verified current context, which a guest device
// holds from its inviter. The guest device therefore hands its person's other
// devices the same signed public proof and context, bound to its own signed
// invitation; the reader verifies them exactly as an invited device does. A
// context is never membership: the state itself lists who the members are.

// Ledger directions (guest_history_copies.source_dir) of the group's proof
// pages and contexts, named by the hash of the state they end at.
const (
	guestProofDir   = "proof"
	guestContextDir = "context"
)

// guestContextWaits reports that a group's members cannot be told now: its
// context is missing or behind, which a newer one settles.
func guestContextWaits(err error) bool {
	return errors.Is(err, ErrGroupContextPending) || errors.Is(err, errGroupRecipientNotCurrent) || errors.Is(err, errGroupRecipientWithdrawn)
}

// guestGroup reports whether me is no current member of group conv, by its
// verified context held here, and one of their devices is or was its guest.
func guestGroup(q dbq, conv string, me personRow) (bool, error) {
	member, known, err := groupMemberHere(q, conv, me)
	if err != nil || member {
		return false, err
	}
	invited, err := guestInvited(q, conv, "", me.info.Person)
	if err == nil && invited && !known {
		return false, ErrGroupContextPending
	}
	return invited, err
}

// groupMemberHere reports whether me is a member of group conv; known is
// false while no verified current context says so.
func groupMemberHere(q dbq, conv string, me personRow) (member, known bool, err error) {
	m, err := membersIn(q, conv)
	if err != nil {
		if guestContextWaits(err) {
			err = nil
		}
		return false, false, err
	}
	return slices.ContainsFunc(me.roster.Devices, func(d identity.Public) bool { return m.device(d.Address, d.Fingerprint()) }), true, nil
}

// guestInvited reports whether a signed invitation held here (pid's, or any)
// names a device of person as a person guest of conv, visiting a group.
func guestInvited(q dbq, conv, pid, person string) (bool, error) {
	var found bool
	err := q.QueryRow(`SELECT EXISTS(SELECT 1 FROM participation_events WHERE conv=? AND (?='' OR pid=?) AND type=?
		AND json_extract(event,'$.role')=? AND json_extract(event,'$.host.person')=? AND coalesce(json_extract(event,'$.group.host_role'),'visitor')='visitor')`,
		conv, pid, pid, protocol.EventInvite, protocol.RoleHuman, person).Scan(&found)
	return found, err
}

// guestGroupInvite reports whether in is the signed invitation, already
// proven by its author's pinned key, of host itself as a visiting person.
func guestGroupInvite(q dbq, in envelope.Inner, fromFP string, host identity.Public) bool {
	if in.Sub != envelope.SubEvent {
		return false
	}
	ev, err := protocol.ParseParticipationEvent([]byte(in.Body))
	if err != nil || ev.Type != protocol.EventInvite || ev.Role != protocol.RoleHuman || ev.Conv != in.Conv || ev.PID != in.PID || ev.Author.Address != in.From || ev.Author.Fingerprint != fromFP {
		return false
	}
	root, _, found, err := conversationIn(q, in.Conv)
	if err != nil || !found {
		return false
	}
	inv, err := groupVisitorInvite(q, root, in.PID, host.Address, host.Fingerprint())
	return err == nil && inv.Hash() == ev.Hash()
}

// guestTurnOf reports whether item's own captured audience names host as a
// person guest of conv: then it is guest history, never a member's. It says
// only which checks apply; every one of them is still to come.
func guestTurnOf(conv string, item HistoryItem, host identity.Public) bool {
	return item.Human != nil && item.Human.Validate(conv) == nil && slices.ContainsFunc(item.Human.Proof, func(ev protocol.ParticipationEvent) bool {
		return ev.Type == protocol.EventScope && ev.Role == protocol.RoleHuman && ev.Host != nil && ev.Host.Address == host.Address && ev.Host.Fingerprint == host.Fingerprint()
	})
}

// groupVisitorReader is the invited device a visitor's group carrier is for:
// this one, or the own guest device that sends it on.
func (a *Agent) groupVisitorReader(root protocol.ConvRoot, pid string, sender identity.Public) identity.Public {
	if _, err := groupVisitorInvite(a.store.db, root, pid, a.Address, a.Self().Fingerprint()); err == nil {
		return a.Self()
	}
	if inv, err := groupVisitorInvite(a.store.db, root, pid, sender.Address, sender.Fingerprint()); err == nil && inv.Role == protocol.RoleHuman && guestHistoryDevices(a.store.db, sender, a.Self()) == nil {
		return sender
	}
	return a.Self()
}

// guestContextCarrier is the whole authority of an own guest device to send a
// group's proof or context on: both are this person's current human devices,
// and the visit is not known here to have ended.
func (a *Agent) guestContextCarrier(q dbq, in envelope.Inner, sender identity.Public) error {
	if err := guestHistoryDevices(q, sender, a.Self()); err != nil {
		return err
	}
	infos, err := guestHistoryInfos(q, in.Conv, sender)
	if guestContextWaits(err) {
		return nil // the first context, or a newer one: its own verification follows
	}
	if err != nil {
		return err
	}
	for _, p := range infos {
		if p.PID == in.PID && (p.State == PartDismissed || p.State == PartDeclined) {
			return errGuestFile
		}
	}
	return nil
}

// groupVisitorHere is nil when this device shows group root as a visit: its
// own invitation, or that of its person's guest device. Display only.
func (a *Agent) groupVisitorHere(root protocol.ConvRoot, pid string) error {
	_, err := groupVisitorInvite(a.store.db, root, pid, a.Address, a.Self().Fingerprint())
	if !errors.Is(err, ErrGroupContextPending) {
		return err
	}
	me, ok, e := a.store.selfPerson(a.Address)
	if e != nil || !ok {
		return errors.Join(e, err)
	}
	if guest, e := guestInvited(a.store.db, root.ID(), pid, me.info.Person); e != nil {
		return e
	} else if guest {
		return nil
	}
	return err
}

// guestGroupRoot checks and records a group's root before anything of it is
// believed here.
func (a *Agent) guestGroupRoot(ctx context.Context, root protocol.ConvRoot) error {
	realm, err := a.RealmID()
	if err != nil {
		return err
	}
	if root.Realm != realm {
		return guestHistoryNever("group: foreign guest history")
	}
	if err := a.IngestGroupProofPage(ctx, root, protocol.GroupJournalPage{}); errors.Is(err, ErrGroupContextPending) {
		return guestHistoryWaits(err.Error())
	} else {
		return err
	}
}

// pinGuestAuthor pins the person of a member device first seen as the author
// of a participation record.
func (a *Agent) pinGuestAuthor(ctx context.Context, address string) error {
	key, err := a.sendKeyLive(ctx, address)
	if err != nil {
		return err
	}
	_, err = a.personOfKey(ctx, key.Address, key)
	return err
}

// admitGroupGuestHistory takes a history copy of a group this person is no
// member of, from their own guest device; handled is false for all others.
func (a *Agent) admitGroupGuestHistory(ctx context.Context, env envelope.Envelope, in envelope.Inner, root protocol.ConvRoot, sender identity.Public, fromQuarantine bool, hold func(string, string) error) (handled bool, err error) {
	me, ok, err := a.store.selfPerson(a.Address)
	if err != nil || !ok || !me.has(sender.Address, sender.Fingerprint()) || !me.roster.Human(sender.Fingerprint()) || !me.roster.Human(a.Self().Fingerprint()) {
		return false, err // agent hosts keep the ordinary checks
	}
	if _, _, found, err := a.store.conversation(in.Conv); err != nil {
		return true, err
	} else if found {
		if member, _, err := groupMemberHere(a.store.db, in.Conv, me); err != nil || member {
			return err != nil, err // a member's own history
		}
	}
	// Until the context is held, only the invitation of the sending device
	// itself, and what waits behind it.
	guest, err := guestInvited(a.store.db, in.Conv, "", me.info.Person)
	if err != nil {
		return true, err
	}
	if !guest {
		var item HistoryItem
		if json.Unmarshal([]byte(in.Body), &item) != nil {
			return false, nil
		}
		if guestTurnOf(in.Conv, item, sender) { // copies come in any order: nothing is decided before the invitation
			return true, hold(reasonProof, "guest history waits for its signed invitation")
		}
		if item.Sub != envelope.SubEvent {
			return false, nil
		}
		ev, err := protocol.ParseParticipationEvent([]byte(item.Body))
		if err != nil || ev.Type != protocol.EventInvite || ev.Role != protocol.RoleHuman || ev.Group == nil || ev.Group.HostRole != "visitor" || ev.Host == nil || ev.Host.Address != sender.Address || ev.Host.Fingerprint != sender.Fingerprint() {
			return false, nil
		}
	}
	return true, a.admitGuestHistory(ctx, env, in, root, me, me, sender, fromQuarantine, hold)
}

// guestContext is what one device still lacks of a group's current context.
type guestContext struct {
	pid      string
	packet   GroupContext
	payloads []groupDeliveryPayload
}

// guestContextDue is nil for a DM, an ended visit, and a device that has the
// group's current context.
func (a *Agent) guestContextDue(dev identity.Public, scope guestHistoryScope) (*guestContext, error) {
	root, _, found, err := a.store.conversation(scope.conv)
	if err != nil || !found || root.Kind != protocol.ConvKindGroup {
		return nil, err
	}
	i := slices.IndexFunc(scope.infos, ParticipationInfo.HumanActive)
	if i < 0 {
		return nil, nil
	}
	packet, err := groupTurnPacketIn(a.store.db, scope.conv)
	if err != nil {
		return nil, err
	}
	if have, err := a.guestContextSent(dev, scope.conv, guestContextDir, packet.State.Hash()); err != nil || have {
		return nil, err
	}
	all, err := groupDeliveryPayloads(a.store.db, packet)
	if err != nil {
		return nil, err
	}
	due := &guestContext{pid: scope.infos[i].PID, packet: packet}
	for _, p := range all {
		if p.sub == envelope.SubGroupContext {
			// As to any invited device: no other agents' private records.
			packet.Memberships, packet.Proof = nil, nil
			raw, err := json.Marshal(packet)
			if err != nil {
				return nil, err
			}
			p.raw = raw
			due.payloads = append(due.payloads, p)
			break // further pages hold only those records
		}
		if have, err := a.guestContextSent(dev, scope.conv, guestProofDir, p.descriptor.Hash); err != nil {
			return nil, err
		} else if !have {
			due.payloads = append(due.payloads, p)
		}
	}
	return due, nil
}

func (a *Agent) guestContextSent(dev identity.Public, conv, dir, id string) (have bool, err error) {
	err = a.store.db.QueryRow(`SELECT EXISTS(SELECT 1 FROM guest_history_copies g JOIN outbox o ON o.id=g.carrier WHERE g.recipient_fp=? AND g.conv=? AND g.source_dir=? AND g.source_id=? AND o.state IN `+guestHistorySourceState+`)`,
		dev.Fingerprint(), conv, dir, id).Scan(&have)
	return have, err
}

// commitGuestContext seals and queues what guestContextDue found.
func (a *Agent) commitGuestContext(dev identity.Public, scope guestHistoryScope, due *guestContext) (err error) {
	release, err := lockfile.Wait(a.spoolLockPath())
	if err != nil {
		return err
	}
	defer release()
	var copies []outCopy
	stored := false
	defer func() {
		if !stored {
			a.releaseGroupCopies(copies)
		}
	}()
	for _, p := range due.payloads {
		copy, err := a.groupLifecycleCopy(due.packet.Root, p.sub, p.descriptor, json.RawMessage(p.raw), dev, due.pid)
		if err != nil {
			return err
		}
		copies = append(copies, copy)
	}
	tx, err := a.store.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if guestHistoryDevices(tx, a.Self(), dev) != nil || guestAccessLasts(tx, scope.conv, a.Self()) != nil {
		return nil // changed meanwhile: a later turn looks again
	}
	if err := insertCopies(tx, copies); err != nil {
		return err
	}
	for i, c := range copies {
		dir := guestProofDir
		if due.payloads[i].sub == envelope.SubGroupContext {
			dir = guestContextDir
		}
		if _, err := tx.Exec(`INSERT INTO guest_history_copies(recipient_fp,conv,source_dir,source_id,pid,hash,carrier) VALUES(?,?,?,?,?,'',?)
			ON CONFLICT(recipient_fp,conv,source_dir,source_id) DO UPDATE SET pid=excluded.pid,carrier=excluded.carrier`,
			dev.Fingerprint(), scope.conv, dir, due.payloads[i].descriptor.Hash, due.pid, c.env.ID); err != nil {
			return err
		}
		for _, att := range c.in.Attachments {
			if _, err := tx.Exec(`INSERT INTO sent_attachments(message_id,blob_id,name,size,sha256) VALUES(?,?,?,?,?)`, c.env.ID, att.Blob.ID, att.Name, att.Size, att.SHA256); err != nil {
				return err
			}
		}
		for _, blob := range c.env.Blobs {
			if _, err := tx.Exec(`INSERT INTO uploads(blob_id,message_id,state) VALUES(?,?,?)`, blob.ID, c.env.ID, protocol.BlobUploading); err != nil {
				return err
			}
		}
	}
	if err := a.store.done(tx.Commit()); err != nil {
		return err
	}
	stored = true
	return nil
}

// guestContextCurrent decides at handover whether a proof page or context may
// still go: while the visit lasts, and a context only while it is the newest.
func (a *Agent) guestContextCurrent(q dbq, conv, dir, id string) (bool, error) {
	if err := guestAccessLasts(q, conv, a.Self()); errors.Is(err, errGuestFile) || guestContextWaits(err) {
		return false, nil
	} else if err != nil {
		return false, err
	}
	if dir == guestProofDir {
		return true, nil
	}
	packet, err := groupTurnPacketIn(q, conv)
	return err == nil && packet.State.Hash() == id, err
}

// mayDeliverOwnHistory is the delivery gate of history between own devices
// that is no member's: device messages, and a guest's conversations.
func (a *Agent) mayDeliverOwnHistory(env envelope.Envelope) (handled, allowed bool, err error) {
	for _, gate := range []func(envelope.Envelope) (bool, bool, error){a.mayDeliverDeviceHistory, a.mayDeliverGuestHistory, a.mayDeliverGuestFile} {
		if handled, allowed, err = gate(env); handled {
			return handled, allowed, err
		}
	}
	return false, false, nil
}
