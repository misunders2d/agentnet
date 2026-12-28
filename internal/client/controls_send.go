package client

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"slices"
	"strings"
	"time"

	"github.com/misunders2d/agentnet/internal/envelope"
	"github.com/misunders2d/agentnet/internal/identity"
	"github.com/misunders2d/agentnet/internal/lockfile"
	"github.com/misunders2d/agentnet/internal/protocol"
)

type controlSendOptions struct {
	files            []OutgoingFile
	revisionKept     []stagedKeptFile
	revisionFilesCap bool
	beforeCommit     func()
	extraGuard       func(*sql.Tx) error
}

// mayAuthorIn refuses an edit or deletion of a message this device's person
// did not send, reading exclusively from q.
func (a *Agent) mayAuthorIn(q dbq, ref ControlRef) error {
	if _, captured, e := a.capturedHumanEdit(q, ref); captured {
		return e
	}
	if ref.Conv == "" {
		if ref.Fingerprint != a.Self().Fingerprint() {
			return errors.New("only the sender edits or deletes a message")
		}
		return nil
	}
	m, err := controlMembers(q, ref.Conv)
	if err != nil {
		return err
	}
	me, ok, err := selfPersonIn(q, a.Address)
	if err != nil {
		return err
	}
	if !ok || personOfKeyIn(q, m, ref.Fingerprint) != me.info.Person {
		return errors.New("only the sender's person edits or deletes a message")
	}
	return nil
}

// threadPeerIn is the other party of the device message ref names, read from q.
func (a *Agent) threadPeerIn(q dbq, ref ControlRef) (string, error) {
	var peer string
	var err error
	if ref.Fingerprint == a.Self().Fingerprint() {
		err = q.QueryRow(`SELECT recipient FROM outbox WHERE id = ? AND conv IS NULL AND ref_id IS NULL`, ref.ID).Scan(&peer)
	} else {
		err = q.QueryRow(`SELECT sender FROM inbox WHERE id = ? AND conv IS NULL AND ref_id IS NULL AND verified_by = ? AND local = 0`, ref.ID, ref.Fingerprint).Scan(&peer)
	}
	if errors.Is(err, sql.ErrNoRows) {
		return "", ErrNoMessage
	}
	return peer, err
}

// nextCounterIn is the author's next counter for a control on ref within q,
// scoped to ref.Conv so unrelated scopes never collide.
func nextCounterIn(q dbq, ref ControlRef, sub, emoji string) (int64, error) {
	var rows *sql.Rows
	var err error
	if ref.Conv == "" {
		rows, err = q.Query(`SELECT body FROM inbox WHERE conv IS NULL AND ref_id = ? AND ref_fp = ? AND sub = ?
			UNION ALL SELECT body FROM outbox WHERE conv IS NULL AND ref_id = ? AND ref_fp = ? AND sub = ?`,
			ref.ID, ref.Fingerprint, sub, ref.ID, ref.Fingerprint, sub)
	} else {
		rows, err = q.Query(`SELECT body FROM inbox WHERE conv = ? AND ref_id = ? AND ref_fp = ? AND sub = ?
			UNION ALL SELECT body FROM outbox WHERE conv = ? AND ref_id = ? AND ref_fp = ? AND sub = ?`,
			ref.Conv, ref.ID, ref.Fingerprint, sub, ref.Conv, ref.ID, ref.Fingerprint, sub)
	}
	if err != nil {
		return 0, err
	}
	defer rows.Close()
	var max int64
	for rows.Next() {
		var body string
		if err := rows.Scan(&body); err != nil {
			return 0, err
		}
		switch sub {
		case envelope.SubReaction:
			var r envelope.Reaction
			if json.Unmarshal([]byte(body), &r) == nil && r.Emoji == emoji && r.N > max {
				max = r.N
			}
		case envelope.SubRevision:
			var r envelope.Revision
			if json.Unmarshal([]byte(body), &r) == nil && r.Rev > max {
				max = r.Rev
			}
		case envelope.SubStatus:
			var r envelope.Status
			if json.Unmarshal([]byte(body), &r) == nil && r.N > max {
				max = r.N
			}
		}
	}
	return max + 1, rows.Err()
}

// convAuthorityIn resolves conversation control authority using only q so it
// can run inside a SQLite transaction without touching a.store.db.
func (a *Agent) convAuthorityIn(q dbq, conv string, m dmMembers, me personRow) (auth authority, person func(fp string) string) {
	personOf := map[string]string{}
	person = func(fp string) string {
		if p, ok := personOf[fp]; ok {
			return p
		}
		p := personOfKeyIn(q, m, fp)
		personOf[fp] = p
		return p
	}
	auth = func(c controlRow, target ControlRef) (who, label string, mine, mayReact, mayAuthor bool) {
		if who, label, mine, ok := a.capturedHumanControlAuthorIn(q, conv, c, target, m, me); ok {
			return who, label, mine, false, true
		}
		if who, ok := assistantWho(c); ok { // admitted as the participation's own: never a person's mark
			host := c.author
			if p, e := participationIn(q, conv, c.pid, m, a.Address); e == nil && p.Host.Label != "" {
				host = p.Host.Label
			}
			return who, assistantLabel(host, c.agentID), false, true, false
		}
		who = person(c.authorFP)
		if who == "" {
			return "", "", false, false, false // no member's key: nothing
		}
		label = m.persons[who].info.Label
		mine = who == me.info.Person
		owner := person(target.Fingerprint)
		return who, label, mine, true, owner != "" && owner == who
	}
	return auth, person
}

func (a *Agent) capturedHumanControlAuthorIn(q dbq, conv string, c controlRow, target ControlRef, m dmMembers, me personRow) (string, string, bool, bool) {
	if c.human == "" || c.authorFP != target.Fingerprint || c.sub != envelope.SubRevision && c.sub != envelope.SubRetraction {
		return "", "", false, false
	}
	var h envelope.HumanTurn
	if json.Unmarshal([]byte(c.human), &h) != nil || h.AuthorPID == "" || h.Validate(conv) != nil {
		return "", "", false, false
	}
	for _, e := range h.Proof {
		if e.Type == protocol.EventScope && e.PID == h.AuthorPID && e.Role == protocol.RoleHuman && e.Host != nil && e.Host.Address == c.author && e.Host.Fingerprint == c.authorFP {
			label := e.Host.Address
			if p, err := participationIn(q, conv, e.PID, m, a.Address); err == nil && p.Host.Label != "" {
				label = p.Host.Label
			}
			return e.Host.Person, label, e.Host.Person == me.info.Person, true
		}
	}
	return "", "", false, false
}

// sendControlWithOptions is the single unified path for sealing, spooling,
// guarding, storing, and delivering V3 controls (with or without revision files).
func (a *Agent) sendControlWithOptions(ctx context.Context, ref ControlRef, sub, body, cap string, opts controlSendOptions) (ControlSent, error) {
	// Social controls are local durable changes. Reader support gates each
	// sealed copy's handover, not the change; decisions/status stay strict.
	social := (cap == protocol.CapControl || cap == protocol.CapControlV2) && groupControlSub(sub)
	activity := nativeActivityStatus(sub, body)
	var activityRecipient func(string) (bool, error)
	if activity != nil {
		activityRecipient = a.nativeActivityRecipients(ctx, ref, *activity)
	}
	var captured *envelope.HumanTurn
	if sub == envelope.SubRevision || sub == envelope.SubRetraction {
		var e error
		captured, _, e = a.capturedHumanEdit(a.store.db, ref)
		if e != nil {
			return ControlSent{}, e
		}
	}
	var feats []string
	if !social {
		var err error
		feats, err = a.relayFeatures(ctx)
		if err != nil && (sub != envelope.SubRetraction || !retryable(err)) {
			return ControlSent{}, err
		}
	}
	controlKey := a.sendKey
	if social {
		// Known keys need no availability preflight. A freshly linked home
		// may still need the existing first-use directory pin; pending key
		// changes and known revocation remain local refusals. Delivery checks
		// the current directory and reader again before handover.
		controlKey = func(ctx context.Context, address string) (identity.Public, error) {
			key, pending, found, err := a.store.peer(address)
			if err != nil {
				return identity.Public{}, err
			}
			if !found {
				key, err = a.sendKey(ctx, address)
				if err != nil {
					return identity.Public{}, err
				}
			}
			if pending != nil {
				return identity.Public{}, &KeyChangedError{address, key.Fingerprint(), pending.Fingerprint()}
			}
			return key, currentDeliveryRecipient(a.store.db, address, key.Fingerprint())
		}
	}
	eref := &envelope.Ref{ID: ref.ID, Fingerprint: ref.Fingerprint}
	if ref.Conv == "" {
		return a.sendDeviceControl(ctx, ref, sub, body, cap, social, activity, activityRecipient, feats, controlKey, eref, opts)
	}
	return a.sendConvControl(ctx, ref, sub, body, cap, social, activity, activityRecipient, captured, feats, controlKey, eref, opts)
}

func (a *Agent) sendDeviceControl(
	ctx context.Context,
	ref ControlRef,
	sub, body, cap string,
	social bool,
	activity *envelope.Status,
	activityRecipient func(string) (bool, error),
	feats []string,
	controlKey func(context.Context, string) (identity.Public, error),
	eref *envelope.Ref,
	opts controlSendOptions,
) (ControlSent, error) {
	peer, err := a.threadPeer(ref)
	if err != nil {
		return ControlSent{}, err
	}
	if activity != nil {
		send, err := activityRecipient(peer)
		if err != nil || !send {
			return ControlSent{}, err
		}
	}
	key, err := controlKey(ctx, peer)
	if err != nil {
		return ControlSent{}, err
	}
	if !social {
		if supported, detail := a.capSupport(ctx, peer, key, feats, cap); !supported && sub != envelope.SubRetraction {
			return ControlSent{}, fmt.Errorf("%w: %s", ErrNoControls, detail)
		}
	}
	recipient, err := key.Recipient()
	if err != nil {
		return ControlSent{}, err
	}
	in := envelope.Inner{V: envelope.Version3, ID: protocol.NewID(), From: a.Address, To: peer, TS: time.Now().Unix(),
		Kind: envelope.KindMessage, Sub: sub, Body: body, Ref: eref}
	var selected *ReplyReceiverHost
	if sub == envelope.SubRetraction {
		selected, err = a.receiverRetractionHost(a.store.db, ref)
		if err != nil {
			return ControlSent{}, err
		}
	}
	var extra *outCopy
	if selected != nil && selected.Address != peer {
		selectedKey, e := replyReceiverHostIn(a.store.db, *selected)
		if e != nil {
			return ControlSent{}, e
		}
		if !social {
			if ok, why := a.capSupport(ctx, selected.Address, selectedKey, feats, cap); !ok && sub != envelope.SubRetraction {
				return ControlSent{}, fmt.Errorf("%w: %s", ErrNoControls, why)
			}
		}
		copy, e := a.receiverReturnCopy(ctx, in, nil, *selected)
		if e != nil {
			return ControlSent{}, e
		}
		copy.required = cap
		extra = &copy
	}
	copies := []outCopy{{in: in, state: stateQueued, required: cap, recipientFP: key.Fingerprint(), revisionFilesCap: opts.revisionFilesCap}}
	seals := []sealing{{recipient: recipient}}
	guard := func(tx *sql.Tx, _ string) error {
		if extra != nil {
			current, e := a.receiverRetractionHost(tx, ref)
			if e != nil {
				return e
			}
			if current == nil || *current != *selected {
				return errors.New("selected deletion destination changed before commit")
			}
		}
		if social {
			if e := currentDeliveryRecipient(tx, peer, key.Fingerprint()); e != nil {
				return e
			}
		}
		if opts.extraGuard != nil {
			return opts.extraGuard(tx)
		}
		return nil
	}
	commit := func() error {
		toStore := copies
		if extra != nil {
			toStore = append(append([]outCopy(nil), copies...), *extra)
		}
		return a.storeControlOutbox(toStore, envelope.Inner{}, guard, opts.revisionKept)
	}
	if len(opts.files) > 0 {
		if err := a.spoolControlCopies(copies, seals, opts.files, opts.beforeCommit, commit); err != nil {
			return ControlSent{}, err
		}
	} else {
		env, err := envelope.Seal(in, a.id.Sign, recipient)
		if err != nil {
			return ControlSent{}, err
		}
		copies[0].env = env
		if opts.beforeCommit != nil {
			opts.beforeCommit()
		}
		if err := commit(); err != nil {
			return ControlSent{}, err
		}
	}
	defer notifyDaemon(a.home)
	a.convWork.due(convHistory)
	a.kickNow()
	if sub == envelope.SubRetraction {
		if err := a.stopRetractedRequests(ref); err != nil {
			return ControlSent{}, err
		}
	}
	if queuedSend(ctx) {
		toQueue := copies
		if extra != nil {
			toQueue = append(append([]outCopy(nil), copies...), *extra)
		}
		queued := a.queuedConv(ctx, toQueue, copies[0].env.ID, copies[0].env.ID)
		return ControlSent{ID: queued.ID, State: queued.State, Detail: queued.Detail}, nil
	}
	if extra != nil {
		if _, e := a.deliver(ctx, extra.env, nil); e != nil && !retryable(e) {
			return ControlSent{}, e
		}
	}
	res, err := a.deliver(ctx, copies[0].env, nil)
	return ControlSent{ID: copies[0].env.ID, State: res.State, Detail: res.Detail}, err
}

func (a *Agent) sendConvControl(
	ctx context.Context,
	ref ControlRef,
	sub, body, cap string,
	social bool,
	activity *envelope.Status,
	activityRecipient func(string) (bool, error),
	captured *envelope.HumanTurn,
	feats []string,
	controlKey func(context.Context, string) (identity.Public, error),
	eref *envelope.Ref,
	opts controlSendOptions,
) (ControlSent, error) {
	// A conversation: the same device set as a turn (SendConv), every copy
	// under one logical id. Social copies for unavailable readers remain
	// sealed and waiting; destinations refused by identity are named.
	root, _, found, err := a.store.conversation(ref.Conv)
	if err != nil {
		return ControlSent{}, err
	}
	if !found {
		return ControlSent{}, fmt.Errorf("no conversation %s here", ref.Conv)
	}
	var devices []identity.Public
	own := map[string]bool{}
	externalTarget := map[string]ParticipationInfo{}
	capturedGuests := map[string]bool{}
	var fan []envelope.Fan
	var group *GroupContext
	var entitled map[string]bool
	var missingEditProof bool
	var proofSkipped []string
	peerRequired := true
	enforceGroupEntitlement := root.Kind == protocol.ConvKindGroup && sub == envelope.SubRevision && opts.revisionFilesCap

	if root.Kind == protocol.ConvKindGroup {
		if !(groupControlSub(sub) && (cap == protocol.CapControl || cap == protocol.CapControlV2) || sub == envelope.SubStatus && (cap == protocol.CapHeadless || cap == protocol.CapRequestFollowup || cap == protocol.CapRequestSteer)) {
			return ControlSent{}, errors.New("group: this control requires its own addressed authority")
		}
		packet, e := groupTurnPacketIn(a.store.db, ref.Conv)
		if e != nil {
			return ControlSent{}, e
		}
		for _, member := range packet.State.Members {
			// A deletion can be queued against the verified local membership;
			// its delivery still rechecks the current reader and epoch.
			if social || sub == envelope.SubRetraction || a.listedPerson(member.Person) {
				continue
			}
			if _, e = a.refreshPerson(ctx, member.Person, false); e != nil {
				return ControlSent{}, e
			}
		}
		members, e := controlMembers(a.store.db, ref.Conv)
		if e != nil {
			return ControlSent{}, e
		}
		if sub == envelope.SubStatus {
			if _, e := a.groupStatusScope(a.store.db, ref, a.Address, a.Self().Fingerprint()); e != nil {
				return ControlSent{}, e
			}
		} else if captured == nil && !members.device(a.Address, a.Self().Fingerprint()) {
			return ControlSent{}, errors.New("group: control sender is not a current member")
		}
		me, _, e := a.store.selfPerson(a.Address)
		if e != nil {
			return ControlSent{}, e
		}
		if enforceGroupEntitlement {
			entitled, missingEditProof, e = a.groupRevisionEntitledPersons(a.store.db, packet, members, me, ref, captured)
			if e != nil {
				return ControlSent{}, e
			}
		}
		fan = []envelope.Fan{{Person: me.roster.Person, Roster: me.roster.Hash()}}
		seen := map[string]bool{}
		for personID, person := range members.persons {
			if entitled != nil && !entitled[personID] {
				if missingEditProof {
					for _, d := range person.roster.Devices {
						proofSkipped = append(proofSkipped, d.Address+": "+missingGroupEditReaders)
					}
				}
				continue
			}
			for _, d := range person.roster.Devices {
				if d.Address != a.Address && !seen[d.Address] {
					devices = append(devices, d)
					seen[d.Address] = true
					own[d.Address] = person.roster.Person == me.roster.Person
				}
			}
		}
		if captured != nil {
			hosts, e := a.humanHostDevices(captured)
			if e != nil {
				return ControlSent{}, e
			}
			for _, d := range hosts {
				if d.Address != a.Address && !seen[d.Address] {
					devices = append(devices, d)
					seen[d.Address] = true
					capturedGuests[d.Address] = true
				}
			}
		}
		if sub == envelope.SubRevision || sub == envelope.SubRetraction {
			if tgtInfo, tgtDev, e := a.targetedExternalHostIn(a.store.db, ref, members); e != nil {
				return ControlSent{}, e
			} else if tgtInfo != nil && tgtDev != nil && tgtDev.Address != a.Address && !seen[tgtDev.Address] {
				devices = append(devices, *tgtDev)
				seen[tgtDev.Address] = true
				externalTarget[tgtDev.Address] = *tgtInfo
			}
		}
		if entitled != nil {
			peerRequired = captured != nil && captured.AuthorPID != ""
			for _, d := range devices {
				if !own[d.Address] {
					peerRequired = true
					break
				}
			}
		} else if captured != nil {
			peerRequired = len(devices) > 0
		} else {
			peerRequired = len(members.persons) > 1 || len(externalTarget) > 0
		}
		group = &packet
	} else if captured != nil {
		members, e := membersIn(a.store.db, ref.Conv)
		if e != nil {
			return ControlSent{}, e
		}
		seen := map[string]bool{a.Address: true}
		for _, member := range root.Members {
			person, ok := members.persons[member.Person]
			if !ok {
				continue
			}
			myPerson := person.has(a.Address, a.Self().Fingerprint())
			fan = append(fan, envelope.Fan{Person: person.info.Person, Roster: person.info.Roster})
			for _, d := range person.roster.Devices {
				if !seen[d.Address] {
					devices = append(devices, d)
					seen[d.Address] = true
					own[d.Address] = myPerson
				}
			}
		}
		hosts, e := a.humanHostDevices(captured)
		if e != nil {
			return ControlSent{}, e
		}
		for _, d := range hosts {
			if !seen[d.Address] {
				devices = append(devices, d)
				seen[d.Address] = true
			}
		}
	} else {
		me, ok, err := a.store.selfPerson(a.Address)
		if err != nil {
			return ControlSent{}, err
		}
		if r, member := root.Member(me.info.Person); !ok || !member || !a.store.inChain(me.info.Person, r) {
			return ControlSent{}, errors.New("this installation does not speak for a member of that conversation")
		}
		var peerID string
		for _, mem := range root.Members {
			if mem.Person != me.info.Person {
				peerID = mem.Person
			}
		}
		peer, ok, err := a.store.personByID(peerID)
		if err != nil {
			return ControlSent{}, err
		}
		if !ok || peer.info.State == personConflict {
			return ControlSent{}, errPersonConflict
		}
		seen := map[string]bool{}
		for _, d := range peer.roster.Devices {
			if !seen[d.Address] {
				devices = append(devices, d)
				seen[d.Address] = true
			}
		}
		for _, d := range me.roster.Devices {
			if d.Address != a.Address && !seen[d.Address] {
				devices = append(devices, d)
				seen[d.Address] = true
				own[d.Address] = true
			}
		}
		if sub == envelope.SubRevision || sub == envelope.SubRetraction {
			members, e := controlMembers(a.store.db, ref.Conv)
			if e != nil {
				return ControlSent{}, e
			}
			if tgtInfo, tgtDev, e := a.targetedExternalHostIn(a.store.db, ref, members); e != nil {
				return ControlSent{}, e
			} else if tgtInfo != nil && tgtDev != nil && tgtDev.Address != a.Address && !seen[tgtDev.Address] {
				devices = append(devices, *tgtDev)
				seen[tgtDev.Address] = true
				externalTarget[tgtDev.Address] = *tgtInfo
			}
		}
		// The rosters these copies go to, as a turn names them: a receiver that
		// knows a newer roster of its own person forwards the control to the
		// devices the sender did not know (forwardStale), so linked devices
		// converge whatever roster the sender held.
		fan = []envelope.Fan{{Person: me.info.Person, Roster: me.info.Roster}, {Person: peer.info.Person, Roster: peer.info.Roster}}
	}

	lid := protocol.NewID()
	var copies []outCopy
	var seals []sealing
	slices.Sort(proofSkipped)
	sent := ControlSent{State: protocol.StateDelivered, Skipped: proofSkipped}
	deferredActivity := false
	peerCan := false
	var groupMembers dmMembers
	if group != nil {
		var e error
		groupMembers, e = controlMembers(a.store.db, ref.Conv)
		if e != nil {
			return ControlSent{}, e
		}
	}
	for _, dev := range devices {
		if group == nil && captured != nil && opts.revisionFilesCap {
			original, e := dmGuestRevisionReader(a.store.db, ref, dev.Address, dev.Fingerprint())
			if e != nil {
				return sent, e
			}
			if !original {
				sent.Skipped = append(sent.Skipped, dev.Address+": no original attachment audience proof")
				continue
			}
		}
		if activity != nil {
			send, err := activityRecipient(dev.Address)
			if errors.Is(err, errNativeActivityDeferred) {
				deferredActivity = true
				continue
			}
			if err != nil {
				return sent, err
			}
			if !send {
				continue
			}
		}
		key, err := controlKey(ctx, dev.Address)
		if err == nil && key.Fingerprint() != dev.Fingerprint() {
			err = fmt.Errorf("%s's key is not the one its person's roster names", dev.Address)
		}
		if err != nil {
			sent.Skipped = append(sent.Skipped, dev.Address+": "+err.Error())
			continue
		}
		_, isExt := externalTarget[dev.Address]
		// These two requirements describe the same current recipient decision.
		// Delivery still fetches a fresh profile for its own reader checks.
		combinedGroup := group != nil && captured == nil && !isExt && sub != envelope.SubRetraction
		var additional []string
		if combinedGroup {
			additional = []string{protocol.CapGroup}
		}
		if !social {
			if supported, detail := a.capSupport(ctx, dev.Address, key, feats, cap, additional...); !supported && sub != envelope.SubRetraction {
				sent.Skipped = append(sent.Skipped, detail)
				continue
			}
		}
		if !social && captured != nil && sub != envelope.SubRetraction {
			if group != nil {
				if e := a.requireParticipationCaps(ctx, key, protocol.CapGroupHumanParticipation); e != nil {
					sent.Skipped = append(sent.Skipped, e.Error())
					continue
				}
			}
			if e := a.requireParticipationCaps(ctx, key, protocol.CapHumanParticipation); e != nil {
				sent.Skipped = append(sent.Skipped, e.Error())
				continue
			}
		}
		if !social && group != nil && !combinedGroup {
			if err := a.requireParticipationCaps(ctx, key, protocol.CapGroup); err != nil && sub != envelope.SubRetraction {
				sent.Skipped = append(sent.Skipped, dev.Address+": "+err.Error())
				continue
			}
		}
		recipient, err := key.Recipient()
		if err != nil {
			return ControlSent{}, err
		}
		in := envelope.Inner{V: envelope.Version3, ID: protocol.NewID(), From: a.Address, To: dev.Address, TS: time.Now().Unix(),
			Kind: envelope.KindMessage, Sub: sub, Body: body, Ref: eref, Conv: ref.Conv, LID: lid, Replica: own[dev.Address], Fan: fan, Human: captured}
		if group != nil {
			in.Fan = append([]envelope.Fan{}, fan...)
			if !isExt {
				for _, p := range groupMembers.persons {
					if p.has(dev.Address, key.Fingerprint()) && !own[dev.Address] {
						in.Fan = append(in.Fan, envelope.Fan{Person: p.roster.Person, Roster: p.roster.Hash()})
					}
				}
			}
		}
		cp := outCopy{in: in, state: stateQueued, required: cap, recipientFP: key.Fingerprint(), revisionFilesCap: opts.revisionFilesCap}
		if isExt {
			if group != nil {
				cp.required = protocol.CapGroup
			}
		} else if captured != nil {
			cp.required = protocol.CapHumanParticipation
		} else if group != nil {
			fence, e := groupControlEpochFence(a.store.db, *group, a.Address, a.Self().Fingerprint(), dev.Address, key.Fingerprint())
			if sub == envelope.SubStatus {
				adm, statusErr := groupMemberAdmission(a.store.db, *group, dev.Address, key.Fingerprint())
				e = statusErr
				if e == nil {
					fence = adm.Hash()
				}
			}
			if e != nil {
				return ControlSent{}, e
			}
			cp.required = protocol.CapGroup
			cp.groupAdmission = fence
		}
		copies = append(copies, cp)
		seals = append(seals, sealing{recipient: recipient})
		if !own[dev.Address] {
			peerCan = true
		}
	}
	if activity != nil && len(copies) == 0 {
		if deferredActivity {
			return sent, errNativeActivityDeferred
		}
		return sent, nil
	}
	if !peerCan && missingEditProof {
		return sent, errors.New("group: " + missingGroupEditReaders)
	}
	if !peerCan && peerRequired && activity == nil {
		return sent, fmt.Errorf("%w: %s", ErrNoControls, strings.Join(sent.Skipped, "; "))
	}
	local := envelope.Inner{V: envelope.Version3, ID: protocol.NewID(), From: a.Address, To: a.Address, TS: time.Now().Unix(),
		Kind: envelope.KindMessage, Sub: sub, Body: body, Ref: eref, Conv: ref.Conv, LID: lid, Fan: fan, Human: captured}
	if len(copies) == 0 {
		// The last entitled person still owns their messages, even on one device.
		// Keep a signed local copy in the usual control/history store. It is
		// already stored here and must never be posted to the relay.
		recipient, e := a.Self().Recipient()
		if e != nil {
			return ControlSent{}, e
		}
		local.Replica = true
		fence, e := groupControlEpochFence(a.store.db, *group, a.Address, a.Self().Fingerprint(), a.Address, a.Self().Fingerprint())
		if sub == envelope.SubStatus { // fenced as every status copy is (and as the guard checks it)
			adm, statusErr := groupMemberAdmission(a.store.db, *group, a.Address, a.Self().Fingerprint())
			e = statusErr
			if e == nil {
				fence = adm.Hash()
			}
		}
		if e != nil {
			return ControlSent{}, e
		}
		copies = append(copies, outCopy{in: local, state: protocol.StateDelivered,
			required: protocol.CapGroup, recipientFP: a.Self().Fingerprint(), groupAdmission: fence, revisionFilesCap: opts.revisionFilesCap})
		seals = append(seals, sealing{recipient: recipient})
	}
	guard := func(tx *sql.Tx, _ string) error {
		if captured != nil {
			current, _, e := a.capturedHumanEdit(tx, ref)
			if e != nil {
				return e
			}
			if humanJSON(current) != humanJSON(captured) {
				return errors.New("captured edit audience changed during send")
			}
			curMembers, e := controlMembers(tx, ref.Conv)
			if e != nil {
				return e
			}
			var curEntitled map[string]bool
			if enforceGroupEntitlement {
				curPacket, e := groupTurnPacketIn(tx, ref.Conv)
				if e != nil {
					return e
				}
				if curPacket.State.Hash() != group.State.Hash() {
					return ErrGroupContextPending
				}
				curMe, _, e := selfPersonIn(tx, a.Address)
				if e != nil {
					return e
				}
				curEntitled, _, e = a.groupRevisionEntitledPersons(tx, curPacket, curMembers, curMe, ref, current)
				if e != nil {
					return e
				}
			}
			for _, cp := range copies {
				if extInfo, isExt := externalTarget[cp.env.To]; isExt {
					if e := a.recheckTargetedExternalHostIn(tx, ref, curMembers, extInfo); e != nil {
						return e
					}
					continue
				}
				if e = humanAuthorization(tx, ref.Conv, captured, a.Address, a.Self().Fingerprint(), cp.env.To, cp.recipientFP); e != nil {
					return e
				}
				if group == nil && opts.revisionFilesCap {
					original, e := dmGuestRevisionReader(tx, ref, cp.env.To, cp.recipientFP)
					if e != nil {
						return e
					}
					if !original {
						return errors.New("recipient lost original attachment audience proof")
					}
				}
				if curEntitled != nil && !capturedGuests[cp.env.To] {
					personID := personOfKeyIn(tx, curMembers, cp.recipientFP)
					if personID == "" || !curEntitled[personID] {
						return errors.New("group: recipient lost original message entitlement before commit")
					}
				}
			}
		} else if group != nil {
			current, e := groupTurnPacketIn(tx, ref.Conv)
			if e != nil {
				return e
			}
			if current.State.Hash() != group.State.Hash() {
				return ErrGroupContextPending
			}
			curMembers, e := controlMembers(tx, ref.Conv)
			if e != nil {
				return e
			}
			if sub == envelope.SubStatus {
				if _, e := a.groupStatusScope(tx, ref, a.Address, a.Self().Fingerprint()); e != nil {
					return e
				}
			}
			var curEntitled map[string]bool
			if enforceGroupEntitlement {
				curMe, _, e := selfPersonIn(tx, a.Address)
				if e != nil {
					return e
				}
				curEntitled, _, e = a.groupRevisionEntitledPersons(tx, current, curMembers, curMe, ref, nil)
				if e != nil {
					return e
				}
			}
			for _, cp := range copies {
				if extInfo, isExt := externalTarget[cp.env.To]; isExt {
					if e := a.recheckTargetedExternalHostIn(tx, ref, curMembers, extInfo); e != nil {
						return e
					}
					continue
				}
				fence, e := groupControlEpochFence(tx, current, a.Address, a.Self().Fingerprint(), cp.env.To, cp.recipientFP)
				if sub == envelope.SubStatus {
					adm, statusErr := groupMemberAdmission(tx, current, cp.env.To, cp.recipientFP)
					e = statusErr
					if e == nil {
						fence = adm.Hash()
					}
				}
				if e != nil {
					return e
				}
				if fence != cp.groupAdmission {
					return ErrGroupContextPending
				}
				if curEntitled != nil && cp.env.To != a.Address {
					personID := personOfKeyIn(tx, curMembers, cp.recipientFP)
					if personID == "" || !curEntitled[personID] {
						return errors.New("group: recipient lost original message entitlement before commit")
					}
				}
			}
		} else if len(externalTarget) > 0 {
			curMembers, e := controlMembers(tx, ref.Conv)
			if e != nil {
				return e
			}
			for _, cp := range copies {
				if extInfo, isExt := externalTarget[cp.env.To]; isExt {
					if e := a.recheckTargetedExternalHostIn(tx, ref, curMembers, extInfo); e != nil {
						return e
					}
				}
			}
		}
		if social {
			for _, cp := range copies {
				if cp.env.To == a.Address {
					continue
				}
				if e := currentDeliveryRecipient(tx, cp.env.To, cp.recipientFP); e != nil {
					return e
				}
			}
		}
		if opts.extraGuard != nil {
			return opts.extraGuard(tx)
		}
		return nil
	}
	commit := func() error {
		return a.storeControlOutbox(copies, local, guard, opts.revisionKept)
	}
	if len(opts.files) > 0 {
		if err := a.spoolControlCopies(copies, seals, opts.files, opts.beforeCommit, commit); err != nil {
			return ControlSent{}, err
		}
	} else {
		for i := range copies {
			env, err := envelope.Seal(copies[i].in, a.id.Sign, seals[i].recipient)
			if err != nil {
				return ControlSent{}, err
			}
			copies[i].env = env
		}
		if opts.beforeCommit != nil {
			opts.beforeCommit()
		}
		if err := commit(); err != nil {
			return ControlSent{}, err
		}
	}
	if sub == envelope.SubRetraction {
		if err := a.stopRetractedRequests(ref); err != nil {
			return ControlSent{}, err
		}
	}
	defer notifyDaemon(a.home)
	reportMissing := func() {
		if missingEditProof && sent.State != stateFailed {
			sent.State, sent.Detail = stateNotDelivered, strings.Join(proofSkipped, "; ")
		}
	}
	if queuedSend(ctx) {
		queued := a.queuedConv(ctx, copies, local.ID, lid)
		sent.ID, sent.State, sent.Detail = queued.ID, queued.State, queued.Detail
		reportMissing()
		if deferredActivity {
			return sent, errNativeActivityDeferred
		}
		return sent, nil
	}
	sent.ID = copies[0].env.ID
	for _, c := range copies {
		if c.state == protocol.StateDelivered { // the local-only copy above
			continue
		}
		state := c.state
		res, err := a.deliver(ctx, c.env, nil)
		switch {
		case err == nil:
			state = res.State
			if rank(state) < rank(sent.State) {
				sent.Detail = res.Detail
			}
		case retryable(err):
			sent.Detail = err.Error()
		default:
			state, sent.Detail = stateFailed, err.Error()
		}
		if rank(state) < rank(sent.State) {
			sent.State = state
		}
	}
	reportMissing()
	if deferredActivity {
		return sent, errNativeActivityDeferred
	}
	return sent, nil
}

// spoolControlCopies encrypts files for copies under the spool lock, verifies
// spooled attachment digests match the signed revision manifest, commits them
// via commit, and cleans up spool files on error or for local-only copies.
func (a *Agent) spoolControlCopies(copies []outCopy, seals []sealing, files []OutgoingFile, beforeCommit func(), commit func() error) error {
	if len(files) > 0 {
		release, err := lockfile.Wait(a.spoolLockPath())
		if err != nil {
			return err
		}
		defer release()
	}
	cleanup := func() {
		for _, c := range copies {
			for _, att := range c.in.Attachments {
				os.Remove(a.spoolPath(att.Blob.ID))
			}
		}
	}
	if err := a.spoolAndSeal(copies, seals, files); err != nil {
		cleanup()
		return err
	}
	for _, c := range copies {
		if c.in.Sub == envelope.SubRevision {
			if err := envelope.ValidateControl(c.in); err != nil {
				cleanup()
				return errors.New("an edited file changed while preparing to send; review and try again")
			}
		}
	}
	if beforeCommit != nil {
		beforeCommit()
	}
	if err := commit(); err != nil {
		cleanup()
		return err
	}
	a.dropLocalSpool(copies)
	return nil
}

// groupRevisionEntitledPersons returns the set of current logical member person
// IDs in members.persons with authenticated entitlement to ref:
//   - exact authenticated (conv, lid, fingerprint, person, admission) proof in
//     room_turn_readers (checking logical person, member person, and verified
//     continuity aliases for that exact admission hash),
//   - the exact admission from the original author's private edit-reader proof,
//   - an actual signed AllowsHistory grant for ref on the current admission, or
//   - for this person's own membership, a stored live group_admission on ref
//     matching the current admission hash.
//
// An incomplete legacy replica can serve independently proven readers, but
// cannot report convergence for members whose original admission is unknown.
func (a *Agent) groupRevisionEntitledPersons(q dbq, packet GroupContext, members dmMembers, me personRow, ref ControlRef, captured *envelope.HumanTurn) (map[string]bool, bool, error) {
	selfFP := a.Self().Fingerprint()
	readerKey := func(person, admission string) string {
		return person + "\x00" + admission
	}

	readers := map[string]bool{}
	rows, err := q.Query(`SELECT person, admission FROM room_turn_readers WHERE conv = ? AND lid = ? AND fingerprint = ?`,
		ref.Conv, ref.ID, ref.Fingerprint)
	if err != nil {
		return nil, false, err
	}
	for rows.Next() {
		var p, adm string
		if err := rows.Scan(&p, &adm); err != nil {
			rows.Close()
			return nil, false, err
		}
		readers[readerKey(p, adm)] = true
	}
	if err := rows.Err(); err != nil {
		rows.Close()
		return nil, false, err
	}
	if err := rows.Close(); err != nil {
		return nil, false, err
	}

	editReaders, err := groupEditReadersIn(q, ref)
	if err != nil {
		return nil, false, err
	}

	var historyRefs []protocol.GroupHistoryRef
	addHistoryRef := func(original bool) error {
		sources, err := a.groupHistorySources(q, ref.Conv, ref.ID, ref.Fingerprint, 0, 2, original)
		if err != nil {
			return err
		}
		if len(sources) == 0 {
			return nil
		}
		want := historyRef(ref.Conv, sources[0].item)
		for _, s := range sources[1:] {
			if historyRef(ref.Conv, s.item) != want {
				return nil
			}
		}
		if want.Hash == "" {
			return nil
		}
		for _, existing := range historyRefs {
			if existing == want {
				return nil
			}
		}
		historyRefs = append(historyRefs, want)
		return nil
	}
	if err := addHistoryRef(true); err != nil {
		return nil, false, err
	}
	if err := addHistoryRef(false); err != nil {
		return nil, false, err
	}

	ownLiveAdmissions := map[string]bool{}
	if ref.Fingerprint == selfFP {
		orows, err := q.Query(`SELECT coalesce(group_admission, '') FROM outbox WHERE conv = ? AND lid = ? AND ref_id IS NULL AND coalesce(sub, '') = '' AND coalesce(group_admission, '') <> ''`,
			ref.Conv, ref.ID)
		if err != nil {
			return nil, false, err
		}
		for orows.Next() {
			var adm string
			if err := orows.Scan(&adm); err != nil {
				orows.Close()
				return nil, false, err
			}
			ownLiveAdmissions[adm] = true
		}
		if err := orows.Err(); err != nil {
			orows.Close()
			return nil, false, err
		}
		if err := orows.Close(); err != nil {
			return nil, false, err
		}
	}
	irows, err := q.Query(`SELECT coalesce(group_admission, '') FROM inbox WHERE conv = ? AND lid = ? AND coalesce(verified_by, claimed_fp, '') = ? AND ref_id IS NULL AND coalesce(sub, '') = '' AND local = 0 AND coalesce(group_admission, '') <> ''`,
		ref.Conv, ref.ID, ref.Fingerprint)
	if err != nil {
		return nil, false, err
	}
	for irows.Next() {
		var adm string
		if err := irows.Scan(&adm); err != nil {
			irows.Close()
			return nil, false, err
		}
		ownLiveAdmissions[adm] = true
	}
	if err := irows.Err(); err != nil {
		irows.Close()
		return nil, false, err
	}
	if err := irows.Close(); err != nil {
		return nil, false, err
	}

	selected, err := logicalGroupMembers(q, packet)
	if err != nil {
		return nil, false, err
	}
	aliases, err := logicalPersons(q)
	if err != nil {
		return nil, false, err
	}
	logicalOf := func(person string) string {
		if id := aliases[person]; id != "" {
			return id
		}
		return person
	}
	familyOf := map[string][]string{}
	for oldID, logicalID := range aliases {
		if logicalID != "" && oldID != "" && oldID != logicalID {
			familyOf[logicalID] = append(familyOf[logicalID], oldID)
		}
	}
	meLogicalID := logicalOf(me.info.Person)

	entitled := map[string]bool{}
	unprovenPeers := 0
	for _, member := range selected {
		logicalID := logicalOf(member.Person)
		if _, present := members.persons[logicalID]; !present {
			continue
		}
		admHash := member.Admission.Hash()
		if admHash == "" {
			continue
		}
		allowed := slices.Contains(editReaders, admHash) || readers[readerKey(logicalID, admHash)] || readers[readerKey(member.Person, admHash)]
		if !allowed {
			for _, aliasID := range familyOf[logicalID] {
				if readers[readerKey(aliasID, admHash)] {
					allowed = true
					break
				}
			}
		}
		if !allowed {
			for _, href := range historyRefs {
				if member.Admission.AllowsHistory(href) {
					allowed = true
					break
				}
			}
		}
		if !allowed && logicalID == meLogicalID {
			if ownLiveAdmissions[admHash] {
				allowed = true
			}
		}
		if allowed {
			entitled[logicalID] = true
		} else if logicalID != meLogicalID {
			unprovenPeers++
		}
	}

	guestAuthor := captured != nil && captured.AuthorPID != ""
	if !guestAuthor && !entitled[meLogicalID] {
		return nil, false, errors.New("group: your current admission does not have access to the original message")
	}
	missingProof := unprovenPeers > 0 && editReaders == nil && (ref.Fingerprint != selfFP || len(readers) == 0)
	return entitled, missingProof, nil
}

// targetedExternalHostIn returns the active external/outside assistant host
// targeted by original request ref, if any, so edits and retractions never
// forget an authorized targeted host while refusing dismissed/held/changed ones.
func (a *Agent) targetedExternalHostIn(q dbq, ref ControlRef, m dmMembers) (*ParticipationInfo, *identity.Public, error) {
	if ref.Conv == "" {
		return nil, nil, nil
	}
	var pid, targetRaw, kind, topic, replyTo string
	var err error
	if ref.Fingerprint == a.Self().Fingerprint() {
		err = q.QueryRow(`SELECT coalesce(pid,''), coalesce(target,''), kind, coalesce(topic,''), coalesce(reply_to,'')
			FROM outbox WHERE conv = ? AND lid = ? AND ref_id IS NULL AND coalesce(sub,'') = '' ORDER BY rowid LIMIT 1`,
			ref.Conv, ref.ID).Scan(&pid, &targetRaw, &kind, &topic, &replyTo)
	}
	if ref.Fingerprint != a.Self().Fingerprint() || errors.Is(err, sql.ErrNoRows) {
		err = q.QueryRow(`SELECT coalesce(pid,''), coalesce(target,''), kind, coalesce(topic,''), coalesce(reply_to,'')
			FROM inbox WHERE conv = ? AND lid = ? AND coalesce(verified_by, claimed_fp, '') = ? AND ref_id IS NULL AND local = 0 LIMIT 1`,
			ref.Conv, ref.ID, ref.Fingerprint).Scan(&pid, &targetRaw, &kind, &topic, &replyTo)
	}
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil, nil
	}
	if err != nil {
		return nil, nil, err
	}
	if pid == "" || targetRaw == "" || (kind != envelope.KindQuestion && kind != envelope.KindTask) {
		return nil, nil, nil
	}
	var tgt envelope.Target
	if json.Unmarshal([]byte(targetRaw), &tgt) != nil || tgt.Address == "" || tgt.Address == a.Address {
		return nil, nil, nil
	}
	if m.device(tgt.Address, tgt.Fingerprint) {
		return nil, nil, nil // member device: already covered by member audience
	}
	info, err := participationIn(q, ref.Conv, pid, m, a.Address)
	if err != nil {
		if errors.Is(err, ErrNoParticipation) {
			return nil, nil, nil
		}
		return nil, nil, err
	}
	if !info.External || info.Role == protocol.RoleHuman || info.State != PartActive || info.Held != 0 {
		return nil, nil, nil
	}
	if info.Host.Address != tgt.Address || info.Host.Fingerprint != tgt.Fingerprint || info.AgentID != tgt.AgentID {
		return nil, nil, nil
	}
	if err := checkParticipationTopic(q, info.Topic, envelope.Inner{Conv: ref.Conv, Topic: topic, ReplyTo: replyTo}); err != nil {
		return nil, nil, nil
	}
	hp, ok, err := personByIDIn(q, info.Host.Person)
	if err != nil {
		return nil, nil, err
	}
	if !ok || hp.info.State == personConflict {
		return nil, nil, nil
	}
	dev, ok := hp.device(info.Host.Address)
	if !ok || dev.Fingerprint() != tgt.Fingerprint {
		return nil, nil, nil
	}
	return &info, &dev, nil
}

func (a *Agent) recheckTargetedExternalHostIn(q dbq, ref ControlRef, m dmMembers, want ParticipationInfo) error {
	cur, _, err := a.targetedExternalHostIn(q, ref, m)
	if err != nil {
		return err
	}
	if cur == nil || cur.PID != want.PID || cur.Host.Address != want.Host.Address || cur.Host.Fingerprint != want.Host.Fingerprint || cur.AgentID != want.AgentID {
		return errors.New("targeted host participation changed before commit")
	}
	return nil
}

// isTargetedExternalControlRecipient reports whether this device is the exact
// active external/visitor assistant host targeted by in.Ref in a group.
func (a *Agent) isTargetedExternalControlRecipient(q dbq, in envelope.Inner, packet GroupContext) bool {
	if in.Conv == "" || in.Ref == nil || (in.Sub != envelope.SubRevision && in.Sub != envelope.SubRetraction) {
		return false
	}
	var pid, targetRaw, kind string
	err := q.QueryRow(`SELECT coalesce(pid,''), coalesce(target,''), kind
		FROM inbox WHERE conv = ? AND lid = ? AND coalesce(verified_by, claimed_fp, '') = ? AND ref_id IS NULL AND local = 0 LIMIT 1`,
		in.Conv, in.Ref.ID, in.Ref.Fingerprint).Scan(&pid, &targetRaw, &kind)
	if err != nil || pid == "" || targetRaw == "" || (kind != envelope.KindQuestion && kind != envelope.KindTask) {
		return false
	}
	var tgt envelope.Target
	if json.Unmarshal([]byte(targetRaw), &tgt) != nil {
		return false
	}
	if tgt.Address != a.Address || tgt.Fingerprint != a.Self().Fingerprint() {
		return false
	}
	m, err := controlMembers(q, in.Conv)
	if err != nil {
		return false
	}
	info, err := participationIn(q, in.Conv, pid, m, a.Address)
	if err != nil {
		return false
	}
	return info.External && info.Role != protocol.RoleHuman && info.State == PartActive && info.Held == 0 &&
		info.Host.Address == a.Address && info.Host.Fingerprint == a.Self().Fingerprint() && info.AgentID == tgt.AgentID
}

// mayDeliverTargetedControl gates queued V3 revision/retraction copies addressed
// to an external/outside targeted assistant host (DM or Group) before handover,
// refusing delivery and releasing spool if the host was dismissed or revoked.
func (a *Agent) mayDeliverTargetedControl(env envelope.Envelope) (bool, bool, error) {
	var conv, sub, state, fp, refID, refFP, human, groupAdmission string
	err := a.store.db.QueryRow(`SELECT coalesce(conv,''), coalesce(sub,''), state, coalesce(recipient_fp,''), coalesce(ref_id,''), coalesce(ref_fp,''), coalesce(human,''), coalesce(group_admission,'') FROM outbox WHERE id = ?`,
		env.ID).Scan(&conv, &sub, &state, &fp, &refID, &refFP, &human, &groupAdmission)
	if errors.Is(err, sql.ErrNoRows) {
		return false, false, nil
	}
	if err != nil {
		return true, false, err
	}
	if conv == "" || human != "" || groupAdmission != "" || (sub != envelope.SubRevision && sub != envelope.SubRetraction) || refID == "" || refFP == "" {
		return false, false, nil
	}
	m, err := controlMembers(a.store.db, conv)
	if err != nil {
		if errors.Is(err, ErrGroupContextPending) || errors.Is(err, errPersonConflict) {
			return false, false, nil
		}
		return true, false, err
	}
	if m.device(env.To, fp) || (m.group == nil && personOfKeyIn(a.store.db, m, fp) != "") {
		return false, false, nil // member copy: handled by group/member gates
	}
	if state != stateQueued || fp == "" {
		return true, false, nil
	}
	ref := ControlRef{Conv: conv, ID: refID, Fingerprint: refFP}
	info, dev, err := a.targetedExternalHostIn(a.store.db, ref, m)
	if err == nil && (info == nil || dev == nil || dev.Address != env.To || dev.Fingerprint() != fp) {
		err = errors.New("targeted host participation no longer active")
	}
	if err == nil {
		err = currentDeliveryRecipient(a.store.db, env.To, fp)
	}
	if err != nil {
		if e := a.store.setOutboxState(env.ID, stateNotDelivered, "not sent: "+err.Error(), ""); e != nil {
			return true, false, e
		}
		a.releaseSpool(env)
		return true, false, nil
	}
	return true, true, nil
}
