package client

import (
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

// One person has one chat history (owner rule, 2026-12-28). A person guest is
// one exact device (the invitation's host), so what that device was granted
// used to stay there alone. This file shares it, read-only, with the same
// person's other current verified human devices.
//
// The host device is the only source and seals ordinary own-device history
// copies (envelope.SubHistory). Nothing here makes another device a member or
// a participant: ordinary history keeps its member-only checks, sending keeps
// needing the exact host (ownHumanPID), and a copy is inert. One check,
// guestHistoryAllowed, decides at production, again in the commit, again
// before every handover, and at the receiving device.

// guest_history_copies is what the host already looked at for each device: the
// copy carrying a source row, or no carrier for a row that is not the guest's.
// Rows are found by their absence here, never by a cursor, so guests accepted
// before this program, or before a device was linked, are copied as well. A row
// passed over while every visit was over is marked guestHistoryClosed and looked
// at again once the person is a guest again.
const guestHistorySchema = `
CREATE TABLE guest_history_copies(
 recipient_fp TEXT NOT NULL,conv TEXT NOT NULL,source_dir TEXT NOT NULL,source_id TEXT NOT NULL,
 pid TEXT NOT NULL,hash TEXT NOT NULL,carrier TEXT NOT NULL,
 PRIMARY KEY(recipient_fp,conv,source_dir,source_id));
CREATE INDEX guest_history_carrier ON guest_history_copies(carrier) WHERE carrier<>'';
CREATE INDEX participation_events_author ON participation_events(author,type);`

// guestHistoryRelease is the first release that admits these copies in any
// order. An older one holds them as invalid, in front of its person, so it gets
// none until it updates: v0.11.46 refused a group guest's own post for good
// when it came before the invitation.
const guestHistoryRelease = "v0.11.47"

// guestHistorySourceState: a copy in one of these states still counts. Any
// other (expired, failed, refused before its handover) is made again.
const guestHistorySourceState = `('queued','waiting','custody','delivered','quarantined')`

// guestHistoryPages bounds the source pages one turn reads for one device.
const guestHistoryPages = 8

// guestHistoryRefusal is why a copy may not go or be admitted: missing
// evidence that may still come (reasonProof), or a final refusal.
type guestHistoryRefusal struct {
	reason, why string
	context     bool // only the group's current context is missing: it says nothing about access
}

func (r *guestHistoryRefusal) Error() string { return r.why }

func guestHistoryWaits(why string) error { return &guestHistoryRefusal{reason: reasonProof, why: why} }
func guestHistoryNever(why string) error {
	return &guestHistoryRefusal{reason: reasonInvalid, why: why}
}

// guestHistoryDevices checks both ends: two different current human devices
// of this installation's person, each under its unchanged key, neither
// revoked. An agent host, a removed device and a stranger all fail here.
func guestHistoryDevices(q dbq, host, reader identity.Public) error {
	if host.Address == reader.Address {
		return errHistoryRecoveryAuthority
	}
	if err := historyRecoveryCurrent(q, host, reader); err != nil {
		return err
	}
	for _, d := range []identity.Public{host, reader} {
		if err := currentDeliveryRecipient(q, d.Address, d.Fingerprint()); err != nil {
			return errHistoryRecoveryAuthority
		}
	}
	return nil
}

// guestHistoryParticipation resolves pid and requires it to be a person
// guest's, accepted by exactly host, whose person is no member of conv.
func guestHistoryParticipation(q dbq, m dmMembers, conv, pid string, host identity.Public) (ParticipationInfo, error) {
	p, err := participationIn(q, conv, pid, m, host.Address)
	if errors.Is(err, ErrNoParticipation) {
		return p, guestHistoryWaits("guest history waits for its signed invitation")
	}
	if err != nil {
		return p, err
	}
	if p.State == PartPending || p.Invite == "" {
		return p, guestHistoryWaits("guest history waits for its signed invitation")
	}
	me, ok, err := scanPersonIn(q, "state = ?", personSelf)
	if err != nil {
		return p, err
	}
	if !ok || p.Role != protocol.RoleHuman || p.Host.Person != me.info.Person || p.Host.Address != host.Address || p.Host.Fingerprint != host.Fingerprint() {
		return p, guestHistoryNever("guest history comes only from the exact device that accepted its invitation")
	}
	if !p.External {
		return p, guestHistoryNever("this person is a member here, not a guest")
	}
	return p, nil
}

// guestHistoryAllowed is the one authority check: item, held by host as the
// exact accepted guest pid of conv, may be read by the same person's other
// devices. q holds the evidence at the end that asks.
func guestHistoryAllowed(q dbq, conv, pid string, item HistoryItem, host identity.Public) error {
	in := item.inner(conv)
	m, err := membersIn(q, conv)
	if guestContextWaits(err) {
		if guestGroupInvite(q, in, item.FromKey, host) {
			return nil // evidence only: it counts once the group's context is held
		}
		return &guestHistoryRefusal{reason: reasonProof, why: "guest history waits for the group's current context", context: true}
	}
	if err != nil {
		return err
	}
	p, err := guestHistoryParticipation(q, m, conv, pid, host)
	if err != nil {
		return err
	}
	if in.Sub == envelope.SubEvent {
		return guestHistoryEvent(q, m, in, item.FromKey, p, host)
	}
	if !p.HumanActive() {
		if p.State == PartInvited || p.State == PartActive {
			return guestHistoryWaits("guest history waits for the accepted invitation")
		}
		return guestHistoryNever("this guest's access ended")
	}
	if err := checkParticipationTopic(q, p.Topic, in); err != nil {
		if errors.Is(err, errParticipationTopicPending) {
			return guestHistoryWaits(err.Error())
		}
		return guestHistoryNever(err.Error())
	}
	member := guestHistoryMember(q, m, item) != ""
	if in.Sub == envelope.SubExcerpt {
		if !member {
			return guestHistoryWaits("the author of a granted earlier message is no device of a member known here")
		}
		if _, err := parseGrantedExcerpt(in, p); err != nil {
			return guestHistoryNever(err.Error())
		}
		return nil
	}
	if in.Human == nil {
		return guestHistoryNever("this turn was not shared with the guest")
	}
	if !slices.Contains(in.Human.Audience, envelope.HumanScope{PID: p.PID, Invite: p.Invite, Decision: p.Decision}) {
		return guestHistoryNever("the guest is outside this turn's captured audience")
	}
	if !member && in.Human.AuthorPID == "" && (in.PID == "" || in.Target != nil || in.Ref != nil) {
		return guestHistoryWaits("this turn's author is no device of a member known here")
	}
	if err := guestHistoryTurn(q, m, in, item.FromKey, member, host); err != nil {
		if errors.Is(err, errParticipationTopicPending) || errors.Is(err, ErrNoParticipation) {
			return guestHistoryWaits(err.Error())
		}
		return guestHistoryNever(err.Error())
	}
	return nil
}

// guestHistoryMember names the member whose device, under exactly this
// address and key, sent item; a removed device's turns stay its person's.
func guestHistoryMember(q dbq, m dmMembers, item HistoryItem) string {
	for id := range m.persons {
		if _, ok := deviceKeyIn(q, id, item.From, item.FromKey); ok {
			return id
		}
	}
	return ""
}

// guestHistoryTurn repeats, for the exact guest host as reader, the captured
// audience check that admitted the turn there (humanTurnAuthorization). The
// author may have left since; the reading guest may not.
func guestHistoryTurn(q dbq, m dmMembers, in envelope.Inner, fromFP string, member bool, host identity.Public) error {
	if err := topicAudienceAuthorization(q, in, m, host.Address); err != nil {
		return err
	}
	if in.Ref != nil {
		if in.Sub != envelope.SubRevision && in.Sub != envelope.SubRetraction || in.Ref.Fingerprint != fromFP {
			return errors.New("an edit comes only from the key that sent its turn")
		}
	} else if in.PID != "" && in.PID != in.Human.AuthorPID {
		x, err := participationIn(q, in.Conv, in.PID, m, host.Address)
		if err != nil {
			return err
		}
		if x.Role == protocol.RoleHuman || x.Invite == "" {
			return errors.New("human: addressed turn names no assistant participation")
		}
		if err := checkParticipationTopic(q, x.Topic, in); err != nil {
			return err
		}
		if in.Target != nil {
			if in.Target.Address != x.Host.Address || in.Target.Fingerprint != x.Host.Fingerprint || in.Target.AgentID != x.AgentID {
				return errors.New("human: request does not name the exact assistant")
			}
		} else {
			if in.Human.AuthorPID != "" || x.Host.Address != in.From || x.Host.Fingerprint != fromFP || in.AgentID != x.AgentID {
				return errors.New("human: assistant output is not from its exact host")
			}
			member = true // its host's authorship is proven here
		}
	} else if in.PID != in.Human.AuthorPID {
		return errors.New("human: the turn's author differs from its captured scope")
	}
	return humanAuthority(q, in.Conv, in.Human, in.From, fromFP, host.Address, host.Fingerprint(), true, member, true)
}

// guestHistoryEvent allows a participation's signed records: all that count
// for the guest's own, and only the shared public ones of anyone else's.
func guestHistoryEvent(q dbq, m dmMembers, in envelope.Inner, fromFP string, own ParticipationInfo, host identity.Public) error {
	ev, err := protocol.ParseParticipationEvent([]byte(in.Body))
	if err != nil || ev.Conv != in.Conv || ev.PID != in.PID || ev.Author.Address != in.From || ev.Author.Fingerprint != fromFP {
		return guestHistoryNever("a participation record is not its signed author's own")
	}
	if ev.PID == own.PID {
		if hash := ev.Hash(); hash == own.Invite || hash == own.Scope || hash == own.Decision || hash == own.Dismissal || slices.Contains(own.Shares, hash) {
			return nil
		}
		return guestHistoryWaits("a participation record does not count here (yet)")
	}
	if !own.HumanActive() {
		return guestHistoryWaits("shared participation records wait for the accepted invitation")
	}
	x, err := participationIn(q, in.Conv, ev.PID, m, host.Address)
	if errors.Is(err, ErrNoParticipation) {
		return guestHistoryWaits(err.Error())
	}
	if err != nil {
		return err
	}
	if ev.Type != protocol.EventScope && ev.Type != protocol.EventAccept && ev.Type != protocol.EventDismiss {
		return guestHistoryNever("only public participation records are shared with a guest")
	}
	if err := disclosedCounted(in, x); err != nil {
		return guestHistoryWaits(err.Error())
	}
	return nil
}

// guestHistoryScope is one conversation this device reads as an accepted
// guest, with every such participation of its own in it.
type guestHistoryScope struct {
	conv  string
	infos []ParticipationInfo
}

// open reports whether some visit of the scope is not over.
func (s guestHistoryScope) open() bool {
	return slices.ContainsFunc(s.infos, func(p ParticipationInfo) bool { return p.State != PartDismissed && p.State != PartDeclined })
}

// unresolved reports whether item names a visit of this person that the scope
// does not list: an invitation not accepted yet, or not provable now.
func (s guestHistoryScope) unresolved(q dbq, item HistoryItem) (bool, error) {
	var pids []string
	if item.Sub == envelope.SubEvent || item.Sub == envelope.SubExcerpt {
		pids = append(pids, item.PID)
	} else if item.Human != nil {
		for _, h := range item.Human.Audience {
			pids = append(pids, h.PID)
		}
	}
	for _, pid := range pids {
		if pid == "" || slices.ContainsFunc(s.infos, func(p ParticipationInfo) bool { return p.PID == pid }) {
			continue
		}
		if invited, err := guestInvited(q, s.conv, pid, s.infos[0].Host.Person); err != nil || invited {
			return invited, err
		}
	}
	return false, nil
}

// guestHistoryScopes lists them from this device's own signed acceptances.
// only names the conversations to look at; none means all. An error is that of
// the chats left out: the others are listed all the same.
func (a *Agent) guestHistoryScopes(only ...string) ([]guestHistoryScope, error) {
	// Accepts this device signed for its agents are left out by their signed
	// invitation: an owner's computer has far more of those.
	rows, err := a.store.db.Query(`SELECT DISTINCT e.conv,e.pid FROM participation_events e WHERE e.author=? AND e.type=?
		AND EXISTS(SELECT 1 FROM participation_events i WHERE i.conv=e.conv AND i.pid=e.pid AND i.type=? AND json_extract(i.event,'$.role')=?) ORDER BY e.conv,e.pid`,
		a.Self().Fingerprint(), protocol.EventAccept, protocol.EventInvite, protocol.RoleHuman)
	if err != nil {
		return nil, err
	}
	var refs [][2]string
	for rows.Next() {
		var r [2]string
		if err = rows.Scan(&r[0], &r[1]); err != nil {
			break
		}
		if len(only) != 0 && !slices.Contains(only, r[0]) {
			continue
		}
		refs = append(refs, r)
	}
	if err = errors.Join(err, rows.Err(), rows.Close()); err != nil {
		return nil, err
	}
	var out []guestHistoryScope
	var broken error
	for _, r := range refs {
		m, err := a.dmMembers(r[0])
		if guestContextWaits(err) {
			continue // its context's arrival wakes this again
		}
		if err != nil {
			broken = errors.Join(broken, fmt.Errorf("conversation %.12s: %w", r[0], err))
			continue
		}
		p, err := guestHistoryParticipation(a.store.db, m, r[0], r[1], a.Self())
		var refused *guestHistoryRefusal
		if errors.As(err, &refused) {
			continue // a member's, or not resolved here
		}
		if err != nil {
			broken = errors.Join(broken, fmt.Errorf("conversation %.12s: %w", r[0], err))
			continue
		}
		if len(out) == 0 || out[len(out)-1].conv != r[0] {
			out = append(out, guestHistoryScope{conv: r[0]})
		}
		last := &out[len(out)-1]
		last.infos = append(last.infos, p)
	}
	return out, broken
}

// guestHistoryOf reports whether an item names participation p: its own signed
// record or excerpt, or a turn captured for it.
func guestHistoryOf(item HistoryItem, p ParticipationInfo) bool {
	if item.Sub == envelope.SubEvent || item.Sub == envelope.SubExcerpt {
		return item.PID == p.PID
	}
	return item.Human != nil && slices.ContainsFunc(item.Human.Audience, func(s envelope.HumanScope) bool { return s.PID == p.PID })
}

// guestHistoryPID names the own participation a source row belongs to. none
// reports a row that never will be the guest's: its signed content names no
// participation of this person that is or may become active.
func guestHistoryPID(item HistoryItem, infos []ParticipationInfo) (pid string, none bool) {
	open := false // some own participation is not over
	for _, p := range infos {
		over := p.State == PartDismissed || p.State == PartDeclined
		// An end is a record too; whether it goes is decided with what went before.
		if guestHistoryOf(item, p) && (!over || item.Sub == envelope.SubEvent) {
			return p.PID, false
		}
		open = open || !over
	}
	if item.Sub != envelope.SubEvent {
		return "", true
	}
	for _, p := range infos { // another participation's record, shared with an active guest
		if p.HumanActive() {
			return p.PID, false
		}
	}
	return "", !open
}

// guestHistoryItem is a source row as the item to copy. A participation record
// another device forwarded here is carried as its signed author's.
func (a *Agent) guestHistoryItem(q dbq, it historySourceRow) (HistoryItem, error) {
	item, err := a.historySourceItem(q, it)
	if err != nil || item.Sub != envelope.SubEvent {
		return item, err
	}
	ev, err := protocol.ParseParticipationEvent([]byte(item.Body))
	if err != nil {
		return item, guestHistoryNever(err.Error())
	}
	item.From, item.FromKey = ev.Author.Address, ev.Author.Fingerprint
	return item, nil
}

// guestHistoryReads reports whether a program of that version admits these
// copies: a release that does, or the very development build running here.
func guestHistoryReads(version, here string) bool {
	return protocol.Current(version, guestHistoryRelease) || version != "" && version == here && !protocol.IsRelease(version)
}

// guestHistoryProgram reports whether dev's program admits these copies, from
// the Hub's member list: a capability name would not fit a device's signed
// list any more, and the version says only what the program can read, never
// what it may.
func (a *Agent) guestHistoryProgram(dev identity.Public) bool {
	for _, m := range a.MemberView().Members.Members {
		if m.Address == dev.Address && guestHistoryReads(m.Version, protocol.Version) {
			return true
		}
	}
	a.convWork.readerWait.Store(true) // the next member list looks again
	return false
}

// syncGuestHistory queues what this device reads as an accepted guest for the
// person's other human devices: one bounded page per device and turn. waits
// reports a device whose program cannot read it yet. A browser signs no
// continuation capability and is left out. only is guestHistoryScopes'.
func (a *Agent) syncGuestHistory(ctx context.Context, only ...string) (more, waits bool, err error) {
	return a.syncGuestHistoryTracking(ctx, nil, only...)
}

func (a *Agent) syncGuestHistoryTracking(ctx context.Context, deferReader func(identity.Public), only ...string) (more, waits bool, err error) {
	waitFor := func(dev identity.Public) {
		waits = true
		if deferReader != nil {
			deferReader(dev)
		}
	}
	scopes, err := a.guestHistoryScopes(only...)
	if len(scopes) == 0 {
		return false, false, err
	}
	me, ok, e := a.store.selfPerson(a.Address)
	if e != nil || !ok || !me.roster.Human(a.Self().Fingerprint()) {
		return false, false, errors.Join(err, e)
	}
	checked := map[string]bool{}
	for _, dev := range me.roster.Devices {
		if dev.Address == a.Address || !me.roster.Human(dev.Fingerprint()) || guestHistoryDevices(a.store.db, a.Self(), dev) != nil {
			continue
		}
		if !a.guestHistoryProgram(dev) {
			waitFor(dev)
			continue
		}
		for _, scope := range scopes {
			group, e := a.guestContextDue(dev, scope)
			if e == nil && group == nil {
				var due bool
				if due, e = a.guestHistoryDue(dev, scope); e == nil && !due {
					continue
				}
			}
			if e == nil && !a.ownSyncReader(ctx, dev, protocol.CapContinuation, checked) {
				waitFor(dev)
				break
			}
			if e == nil && group != nil {
				e = a.commitGuestContext(dev, scope, group)
			}
			if e == nil {
				var m bool
				m, e = a.guestHistoryPage(ctx, dev, scope)
				more = more || m
			}
			if e != nil { // one chat's trouble never holds up another
				err = errors.Join(err, e)
			}
		}
	}
	return more, waits, err
}

// guestHistoryClosed marks (as hash, without a carrier) a row passed over while
// every visit was over.
const guestHistoryClosed = "closed"

// guestHistoryUnseen selects the source rows of a conversation that have no
// entry (or no usable copy) for one device; its last argument is what a mark
// must not be to count. The named index holds a copy's state: without it each
// look would read the envelope of every copy made.
const guestHistoryUnseen = `conv=? AND dir||'/'||id NOT IN (SELECT g.source_dir||'/'||g.source_id FROM guest_history_copies g LEFT JOIN outbox o INDEXED BY outbox_carrier_state ON o.id=g.carrier WHERE g.recipient_fp=? AND g.conv=? AND (g.carrier='' AND g.hash<>? OR o.state IN ` + guestHistorySourceState + `))`

func (s guestHistoryScope) unseen(dev identity.Public) []any {
	reopened := "none"
	if s.open() {
		reopened = guestHistoryClosed
	}
	return []any{s.conv, dev.Fingerprint(), s.conv, reopened}
}

func (a *Agent) guestHistoryDue(dev identity.Public, scope guestHistoryScope) (bool, error) {
	rows, err := a.historySourceRows(a.store.db, guestHistoryUnseen, "conv,ms,id", 1, scope.unseen(dev)...)
	return len(rows) > 0, err
}

type guestHistoryCopy struct {
	source historySourceRow
	pid    string // "" with no carrier: not the guest's, never looked at again
	hash   string
	copy   *outCopy
}

func (a *Agent) guestHistoryPage(ctx context.Context, dev identity.Public, scope guestHistoryScope) (more bool, err error) {
	if full, err := syncWindowFull(a.store.db, dev); err != nil || full {
		return false, err // a receipt that frees the window wakes this again
	}
	_, raw, found, err := a.store.conversation(scope.conv)
	if err != nil || !found {
		return false, err
	}
	var page []guestHistoryCopy
	copies := 0
	// Signed records first: the reader can verify nothing before them.
	for _, kind := range []string{"coalesce(sub,'')='event'", "coalesce(sub,'')<>'event'"} {
		at := historyPos{}
		for n := 0; ; n++ {
			if n == guestHistoryPages || copies >= historyPage {
				more = true
				break
			}
			rows, e := a.historySourceRows(a.store.db, guestHistoryUnseen+" AND "+kind+" AND (ms>? OR ms=? AND id>?)", "conv,ms,id", historyPage,
				append(scope.unseen(dev), at.Ms, at.Ms, at.ID)...)
			if e != nil {
				return false, e
			}
			for _, it := range rows {
				at = it.pos
				c, e := a.prepareGuestHistory(ctx, dev, raw, scope, it)
				if e != nil {
					return false, e
				}
				if c == nil {
					continue // waits for evidence; a later turn looks again
				}
				page = append(page, *c)
				if c.copy != nil {
					if copies++; copies >= historyPage {
						break
					}
				}
			}
			if len(rows) < historyPage {
				break
			}
		}
	}
	if len(page) == 0 {
		return false, nil
	}
	return more, a.commitGuestHistory(dev, page)
}

// prepareGuestHistory builds one row's copy, or its "not the guest's" entry;
// nil when the row must wait.
func (a *Agent) prepareGuestHistory(ctx context.Context, dev identity.Public, raw []byte, scope guestHistoryScope, it historySourceRow) (*guestHistoryCopy, error) {
	var refused *guestHistoryRefusal
	item, err := a.guestHistoryItem(a.store.db, it)
	if errors.As(err, &refused) {
		return &guestHistoryCopy{source: it}, nil
	}
	if err != nil {
		return nil, err
	}
	pid, none := guestHistoryPID(item, scope.infos)
	if none {
		if unknown, err := scope.unresolved(a.store.db, item); err != nil || unknown {
			return nil, err
		}
		if !scope.open() {
			return &guestHistoryCopy{source: it, hash: guestHistoryClosed}, nil
		}
		return &guestHistoryCopy{source: it}, nil
	}
	if pid == "" {
		return nil, nil
	}
	if ok, err := a.guestHistoryEndDue(a.store.db, dev, scope.conv, pid, item); err != nil {
		return nil, err
	} else if !ok {
		return &guestHistoryCopy{source: it}, nil // ended before that device was given anything: it hears nothing
	}
	if err := guestHistoryAllowed(a.store.db, scope.conv, pid, item, a.Self()); errors.As(err, &refused) {
		if refused.reason == reasonInvalid {
			return &guestHistoryCopy{source: it}, nil
		}
		return nil, nil
	} else if err != nil {
		return nil, err
	}
	hash := historyItemDigest(scope.conv, item)
	if item.SendGroup != "" && !a.sendGroupSupported(ctx, dev) {
		item.SendGroup = ""
	}
	body, _ := json.Marshal(item)
	in := envelope.Inner{V: envelope.Version2, ID: protocol.NewID(), From: a.Address, To: dev.Address, TS: time.Now().Unix(),
		Kind: envelope.KindMessage, Body: string(body), Conv: scope.conv, LID: protocol.NewID(), Root: raw, Replica: true, Sub: envelope.SubHistory}
	recipient, err := dev.Recipient()
	if err != nil {
		return nil, err
	}
	env, err := envelope.Seal(in, a.id.Sign, recipient)
	if err != nil {
		return nil, err
	}
	return &guestHistoryCopy{source: it, pid: pid, hash: hash, copy: &outCopy{env: env, in: in, state: stateQueued, required: protocol.CapContinuation,
		recipientFP: dev.Fingerprint(), revisionFilesCap: item.Sub == envelope.SubRevision && envelope.RevisionHasFiles(item.Body)}}, nil
}

// guestHistoryEndDue: once a participation ended, only its end still travels,
// and only to a device that was given its history before.
func (a *Agent) guestHistoryEndDue(q dbq, dev identity.Public, conv, pid string, item HistoryItem) (bool, error) {
	if item.Sub != envelope.SubEvent || item.PID != pid {
		return true, nil
	}
	m, err := membersIn(q, conv)
	if err != nil {
		return false, err
	}
	p, err := participationIn(q, conv, pid, m, a.Address)
	if err != nil {
		return false, err
	}
	if p.State != PartDismissed {
		return true, nil
	}
	var shared bool
	err = q.QueryRow(`SELECT EXISTS(SELECT 1 FROM guest_history_copies WHERE recipient_fp=? AND conv=? AND pid=? AND carrier<>'')`, dev.Fingerprint(), conv, pid).Scan(&shared)
	return shared, err
}

func (a *Agent) commitGuestHistory(dev identity.Public, page []guestHistoryCopy) error {
	release, err := lockfile.Wait(a.spoolLockPath())
	if err != nil {
		return err
	}
	defer release()
	tx, err := a.store.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if err := guestHistoryDevices(tx, a.Self(), dev); err != nil {
		return nil // that device left or changed its key meanwhile
	}
	var copies []outCopy
	for _, c := range page {
		// A look that overlapped this one may have made the copy meanwhile. A
		// second would replace it here, and the first go unchecked.
		var have bool
		if err := tx.QueryRow(`SELECT EXISTS(SELECT 1 FROM guest_history_copies g JOIN outbox o ON o.id=g.carrier WHERE g.recipient_fp=? AND g.conv=? AND g.source_dir=? AND g.source_id=? AND o.state IN `+guestHistorySourceState+`)`,
			dev.Fingerprint(), c.source.conv, c.source.dir, c.source.in.ID).Scan(&have); err != nil {
			return err
		} else if have {
			continue
		}
		carrier := ""
		if c.copy != nil {
			if ok, err := a.guestHistoryCurrent(tx, c.source.conv, c.pid, c.source.dir, c.source.in.ID, c.hash); err != nil {
				return err
			} else if !ok {
				continue // changed since it was read: a later turn looks again
			}
			carrier = c.copy.env.ID
			copies = append(copies, *c.copy)
		}
		if _, err := tx.Exec(`INSERT INTO guest_history_copies(recipient_fp,conv,source_dir,source_id,pid,hash,carrier) VALUES(?,?,?,?,?,?,?)
			ON CONFLICT(recipient_fp,conv,source_dir,source_id) DO UPDATE SET pid=excluded.pid,hash=excluded.hash,carrier=excluded.carrier`,
			dev.Fingerprint(), c.source.conv, c.source.dir, c.source.in.ID, c.pid, c.hash, carrier); err != nil {
			return err
		}
	}
	if err := insertCopies(tx, copies); err != nil {
		return err
	}
	return a.store.done(tx.Commit())
}

// guestHistoryCurrent repeats the whole check from the source row as stored
// now: the same content, still allowed. A refusal is false, never an error.
func (a *Agent) guestHistoryCurrent(q dbq, conv, pid, dir, id, hash string) (bool, error) {
	err := a.guestHistoryCheck(q, conv, pid, dir, id, hash)
	var refused *guestHistoryRefusal
	if errors.As(err, &refused) {
		return false, nil
	}
	return err == nil, err
}

// guestHistoryCheck is guestHistoryCurrent with the refusal's reason.
func (a *Agent) guestHistoryCheck(q dbq, conv, pid, dir, id, hash string) error {
	rows, err := a.historySourceRows(q, "conv=? AND dir=? AND id=?", "conv,ms,id", 1, conv, dir, id)
	if err != nil {
		return err
	}
	if len(rows) != 1 {
		return guestHistoryNever("this message is no longer held here")
	}
	item, err := a.guestHistoryItem(q, rows[0])
	if err != nil {
		return err
	}
	if historyItemDigest(conv, item) != hash {
		return guestHistoryNever("this message changed")
	}
	return guestHistoryAllowed(q, conv, pid, item, a.Self())
}

// mayDeliverGuestHistory decides at every handover, from what is stored now:
// a dismissal, a removed or re-keyed device, or a turn deleted here since it
// was queued stops the copy.
func (a *Agent) mayDeliverGuestHistory(env envelope.Envelope) (handled, allowed bool, err error) {
	var conv, pid, dir, id, hash, state, fp string
	err = a.store.db.QueryRow(`SELECT g.conv,g.pid,g.source_dir,g.source_id,g.hash,o.state,coalesce(o.recipient_fp,'') FROM guest_history_copies g JOIN outbox o ON o.id=g.carrier WHERE g.carrier=? AND o.sub IN ('history','group-proof','group-context')`, env.ID).
		Scan(&conv, &pid, &dir, &id, &hash, &state, &fp)
	if errors.Is(err, sql.ErrNoRows) {
		return false, false, nil
	}
	if err != nil {
		return true, false, err
	}
	if state != stateQueued {
		return true, false, nil
	}
	stop := func(why string) (bool, bool, error) {
		if err := a.store.setOutboxState(env.ID, stateNotDelivered, "not sent: "+why, ""); err != nil {
			return true, false, err
		}
		a.releaseSpool(env)
		return true, false, nil
	}
	me, ok, err := a.store.selfPerson(a.Address)
	if err != nil {
		return true, false, err
	}
	dev, listed := me.device(env.To)
	if !ok || !listed || dev.Fingerprint() != fp || !me.roster.Human(fp) {
		return stop("that device is no longer a human device of this person")
	}
	if err := guestHistoryDevices(a.store.db, a.Self(), dev); errors.Is(err, errHistoryRecoveryAuthority) {
		return true, false, nil // a trust or key question is open: it stays queued
	} else if err != nil {
		return true, false, err
	}
	current := func() (bool, error) { return a.guestHistoryCurrent(a.store.db, conv, pid, dir, id, hash) }
	if dir == guestProofDir || dir == guestContextDir {
		current = func() (bool, error) { return a.guestContextCurrent(a.store.db, conv, dir, id) }
	}
	if ok, err := current(); err != nil {
		return true, false, err
	} else if !ok {
		return stop("this guest's access ended or the message changed")
	}
	return true, true, nil
}

// admitNonmember takes what reached a DM this installation's person is no
// member of. Only their own guest device's history and files may be admitted.
func (a *Agent) admitNonmember(ctx context.Context, env envelope.Envelope, in envelope.Inner, root protocol.ConvRoot, me, sp personRow, sender identity.Public, fromQuarantine bool, hold func(string, string) error) error {
	if sp.info.Person == me.info.Person && externalDM(root) {
		if in.Sub == envelope.SubHistory {
			return a.admitGuestHistory(ctx, env, in, root, me, sp, sender, fromQuarantine, hold)
		}
		if handled, err := a.admitGuestFile(env, in, sender, fromQuarantine, hold); handled {
			return err
		}
	}
	return hold(reasonInvalid, "this installation's person is not a member")
}

// admitGuestHistory admits, at the person's other device, a history copy of a
// conversation this person reads only as a guest elsewhere. Every other
// history copy keeps its member-only checks (admitHistory, admitGroupHistory).
func (a *Agent) admitGuestHistory(ctx context.Context, env envelope.Envelope, in envelope.Inner, root protocol.ConvRoot, me, sp personRow, sender identity.Public, fromQuarantine bool, hold func(string, string) error) error {
	refuse := func(err error) error {
		var refused *guestHistoryRefusal
		if errors.As(err, &refused) {
			return hold(refused.reason, refused.why)
		}
		return holdForPerson(err, hold)
	}
	if err := guestHistoryDevices(a.store.db, sender, a.Self()); err != nil {
		if errors.Is(err, errHistoryRecoveryAuthority) {
			return hold(reasonInvalid, "guest history goes only between this person's current human devices")
		}
		return err
	}
	var item HistoryItem
	if err := decodeStrict([]byte(in.Body), &item); err != nil || item.GroupHistory != nil || item.V != 1 || !protocol.ValidID(item.ID) || !protocol.ValidID(item.LID) {
		return hold(reasonInvalid, "a malformed history item")
	}
	orig := item.inner(in.Conv)
	for _, check := range []func(envelope.Inner) error{envelope.CheckFollowup, envelope.CheckSendGroup, envelope.CheckTopic, envelope.CheckQuote} {
		if err := check(orig); err != nil {
			return hold(reasonInvalid, err.Error())
		}
	}
	for _, f := range item.Attachments {
		if f.Name == "" || f.Size < 0 || f.Size > MaxFileSize || !protocol.ValidHash(f.SHA256) || f.Blob.ID != "" || f.Blob.Size != 0 || f.Blob.SHA256 != "" {
			return hold(reasonInvalid, "a history file is not a manifest")
		}
	}
	if item.ReceiverRoute != nil {
		return hold(reasonInvalid, "guest history carries no reply route")
	}
	// The root as any first contact proves it: its creator's signature and
	// every member's own pinned chain.
	if err := a.verifyRoot(ctx, root, sp); errors.Is(err, errRootInvalid) {
		return hold(reasonInvalid, err.Error())
	} else if err != nil {
		return refuse(err)
	}
	group := root.Kind == protocol.ConvKindGroup
	if group {
		if err := a.guestGroupRoot(ctx, root); err != nil {
			return refuse(err)
		}
	}
	for _, m := range root.Members {
		if group {
			break // current members come with the group's verified context
		}
		if ok, err := a.boundIn(ctx, m.Person, m.Roster); err != nil {
			return refuse(err)
		} else if !ok {
			return hold(reasonProof, "root member chain is not pinned")
		}
	}
	_, _, found, err := a.store.conversation(in.Conv)
	if err != nil {
		return err
	}
	var ev *protocol.ParticipationEvent
	if orig.Sub == envelope.SubEvent {
		parsed, err := protocol.ParseParticipationEvent([]byte(orig.Body))
		if err != nil {
			return hold(reasonInvalid, err.Error())
		}
		ev = &parsed
	}
	// Only the signed invitation naming the sending device itself introduces
	// the conversation here.
	introduces := ev != nil && ev.Type == protocol.EventInvite && ev.Role == protocol.RoleHuman && ev.Host != nil &&
		ev.Host.Person == me.info.Person && ev.Host.Address == sender.Address && ev.Host.Fingerprint == sender.Fingerprint()
	if !found && !introduces {
		return hold(reasonProof, "guest history waits for its signed invitation")
	}
	if ev != nil {
		if ev.Host != nil && ev.Host.Person != me.info.Person {
			if reason, err := a.externalHostProof(ctx, ev.Host); err != nil {
				if reason != "" {
					return hold(reason, err.Error())
				}
				return refuse(err)
			}
		}
		key, ok := a.store.deviceKey(ev.Author.Person, ev.Author.Address, ev.Author.Fingerprint)
		if !ok && group {
			if err := a.pinGuestAuthor(ctx, ev.Author.Address); err != nil {
				return refuse(err)
			}
			key, ok = a.store.deviceKey(ev.Author.Person, ev.Author.Address, ev.Author.Fingerprint)
		}
		if !ok {
			return hold(reasonProof, "a participation record's author is not pinned here")
		}
		if _, err := checkParticipationEvent(orig, key.Fingerprint(), key.SignKey); err != nil || item.FromKey != key.Fingerprint() {
			return hold(reasonInvalid, "a participation record is not its signed author's own")
		}
	} else if item.Human != nil {
		if err := a.verifyHumanProof(ctx, root, item.Human); err != nil {
			return hold(reasonProof, err.Error())
		}
	}
	if err := a.guestHistoryAuthor(ctx, root, item); err != nil {
		return refuse(err)
	}
	peer := ""
	if !group {
		peer = root.Members[0].Person
	}
	store := func(tx *sql.Tx) error {
		if err := guestHistoryDevices(tx, sender, a.Self()); err != nil {
			return guestHistoryNever("guest history goes only between this person's current human devices")
		}
		if introduces {
			if _, err := tx.Exec(`INSERT OR IGNORE INTO conversations(id,root,kind,peer,pinned_at) VALUES(?,?,?,?,?)`, root.ID(), string(in.Root), root.Kind, peer, time.Now().Unix()); err != nil {
				return err
			}
		}
		if ev != nil {
			if err := insertParticipationEvent(tx, *ev, []byte(orig.Body)); err != nil {
				return err
			}
		} else if item.Human != nil {
			if err := insertHumanProof(tx, item.Human); err != nil {
				return err
			}
		}
		pid, err := guestHistoryHostPID(tx, in.Conv, item, sender)
		if err != nil {
			return err
		}
		if err := guestHistoryAllowed(tx, in.Conv, pid, item, sender); err != nil {
			return err
		}
		if err := saveSharedTopicMetadata(tx, orig, item.FromKey); err != nil {
			return err
		}
		return redactRetractionIn(tx, orig, a.Self().Fingerprint())
	}
	after := func(res string) {
		if res != admitted {
			return
		}
		a.convWork.due(convRetry) // copies held for this evidence
		a.kickNow()
		a.applyRetraction(orig)
	}
	err = a.storeHistoryItem(ctx, env, orig, item.At, item.FromKey, fromQuarantine, store, after)
	if errors.Is(err, ErrSharedTopicTitleConflict) || errors.Is(err, errTooManyEvents) {
		return hold(reasonInvalid, err.Error())
	}
	if err != nil {
		return refuse(err)
	}
	return nil
}

// guestHistoryAuthor looks once for newer rosters of the members when an item
// names a device none of the pinned ones lists, and refuses a frozen author's,
// as ordinary history does (admitHistory).
func (a *Agent) guestHistoryAuthor(ctx context.Context, root protocol.ConvRoot, item HistoryItem) error {
	if item.Sub == envelope.SubEvent || item.Human != nil && item.Human.AuthorPID != "" {
		return nil // proven by its own signature, or by the captured participation
	}
	var persons []string
	for _, m := range root.Members {
		persons = append(persons, m.Person)
	}
	if root.Kind == protocol.ConvKindGroup {
		packet, err := groupTurnPacketIn(a.store.db, root.ID())
		if err != nil {
			return nil // guestHistoryAllowed waits for the context
		}
		persons = groupMemberPersons(packet.State.Members)
	}
	for pass := range 2 {
		for _, id := range persons {
			if _, ok := a.store.deviceKey(id, item.From, item.FromKey); !ok {
				continue
			}
			p, ok, err := a.store.personByID(id)
			if err == nil && ok && p.info.State == personConflict {
				err = errPersonConflict
			}
			return err
		}
		if pass == 0 {
			for _, err := range a.refreshAdmitting(ctx, persons) {
				if err != nil && !errors.Is(err, errPersonConflict) {
					return err
				}
			}
		}
	}
	return nil // decided by guestHistoryAllowed: the evidence may still come
}

// guestHistoryInfos resolves every participation of conv that host accepted as
// a person guest, from the records held here.
func guestHistoryInfos(q dbq, conv string, host identity.Public) ([]ParticipationInfo, error) {
	m, err := membersIn(q, conv)
	if err != nil {
		return nil, err
	}
	rows, err := q.Query(`SELECT DISTINCT pid FROM participation_events WHERE conv=? ORDER BY pid`, conv)
	if err != nil {
		return nil, err
	}
	var pids []string
	for rows.Next() {
		var pid string
		if err = rows.Scan(&pid); err != nil {
			break
		}
		pids = append(pids, pid)
	}
	if err = errors.Join(err, rows.Err(), rows.Close()); err != nil {
		return nil, err
	}
	var infos []ParticipationInfo
	for _, pid := range pids {
		p, err := guestHistoryParticipation(q, m, conv, pid, host)
		var refused *guestHistoryRefusal
		if errors.As(err, &refused) {
			continue
		}
		if err != nil {
			return nil, err
		}
		infos = append(infos, p)
	}
	return infos, nil
}

// guestHistoryHostPID names the participation of the sending device that an
// item claims, from the records held here; the check that follows proves it.
func guestHistoryHostPID(q dbq, conv string, item HistoryItem, host identity.Public) (string, error) {
	infos, err := guestHistoryInfos(q, conv, host)
	if guestContextWaits(err) {
		return item.PID, nil // guestHistoryAllowed admits only the signed invitation yet
	}
	if err != nil {
		return "", err
	}
	pid, _ := guestHistoryPID(item, infos)
	if pid == "" {
		// Only what belongs to the ended visit itself: another one's records may
		// come before its invitation.
		if slices.ContainsFunc(infos, func(p ParticipationInfo) bool { return p.State == PartDismissed && guestHistoryOf(item, p) }) {
			return "", guestHistoryNever("this guest's access ended")
		}
		return "", guestHistoryWaits("guest history waits for its signed invitation")
	}
	return pid, nil
}

// guestConversation reports whether this installation's person can read conv
// only as a guest: a DM they are no member of, or a group whose verified
// context does not list them while one of their devices accepted a guest visit.
// While that context is missing, a person once invited there gets
// ErrGroupContextPending: unknown is never "no guest".
func guestConversation(q dbq, conv string) (bool, error) {
	root, _, found, err := conversationIn(q, conv)
	if err != nil || !found {
		return false, err
	}
	me, ok, err := scanPersonIn(q, "state = ?", personSelf)
	if err != nil || !ok {
		return false, err
	}
	if externalDM(root) {
		_, member := root.Member(me.info.Person)
		return !member, nil
	}
	if root.Kind != protocol.ConvKindGroup {
		return false, nil
	}
	return guestGroup(q, conv, me)
}

// guestFileAllowed decides whether this host device may hand reader the bytes
// of a file of message lid: only of a message it copied there, still allowed.
// While the group's context is missing that is not known: the file waits.
func (a *Agent) guestFileAllowed(q dbq, conv, lid string, reader identity.Public) error {
	if err := guestHistoryDevices(q, a.Self(), reader); err != nil {
		return err
	}
	rows, err := q.Query(`SELECT g.pid,g.source_dir,g.source_id,g.hash FROM guest_history_copies g WHERE g.recipient_fp=? AND g.conv=? AND g.carrier<>''
		AND g.source_dir<>'`+guestFileDir+`' AND g.source_id IN (SELECT id FROM inbox WHERE conv=? AND lid=? UNION ALL SELECT id FROM outbox WHERE conv=? AND lid=?)`,
		reader.Fingerprint(), conv, conv, lid, conv, lid)
	if err != nil {
		return err
	}
	var copies [][4]string
	for rows.Next() {
		var c [4]string
		if err = rows.Scan(&c[0], &c[1], &c[2], &c[3]); err != nil {
			break
		}
		copies = append(copies, c)
	}
	if err = errors.Join(err, rows.Err(), rows.Close()); err != nil {
		return err
	}
	refusal := errGuestFile
	for _, c := range copies {
		err := a.guestHistoryCheck(q, conv, c[0], c[1], c[2], c[3])
		var refused *guestHistoryRefusal
		if !errors.As(err, &refused) {
			return err
		}
		if refused.context {
			refusal = ErrGroupContextPending
		}
	}
	return refusal
}

var errGuestFile = fmt.Errorf("%w: this guest's access to that file ended", errPermanent)

// admitGuestFile takes a request for, or an offer of, a guest message's file
// between the person's own human devices. The bytes themselves are decided at
// the host when it serves them and again when it hands them over.
func (a *Agent) admitGuestFile(env envelope.Envelope, in envelope.Inner, sender identity.Public, fromQuarantine bool, hold func(string, string) error) (handled bool, err error) {
	if in.Sub != envelope.SubFile {
		return false, nil
	}
	if me, ok, err := a.store.selfPerson(a.Address); err != nil || !ok || !me.roster.Human(sender.Fingerprint()) || !me.roster.Human(a.Self().Fingerprint()) {
		return false, err // agent hosts keep the ordinary checks
	}
	if guest, err := guestConversation(a.store.db, in.Conv); guestContextWaits(err) {
		return true, hold(reasonProof, err.Error())
	} else if err != nil || !guest {
		return false, err
	}
	var m fileMsg
	if err := decodeStrict([]byte(in.Body), &m); err != nil {
		return true, hold(reasonInvalid, "a malformed file message")
	}
	check := func(q dbq) error {
		if err := guestHistoryDevices(q, sender, a.Self()); err != nil {
			return err
		}
		if m.Type != "offer" || !m.Available {
			return nil
		}
		return guestFileReadable(q, in.Conv, m.LID, sender)
	}
	err = a.admitFile(env, in, fromQuarantine, hold, check)
	if errors.Is(err, errHistoryRecoveryAuthority) || errors.Is(err, errGuestFile) {
		return true, hold(reasonInvalid, "a guest's file goes only between this person's current human devices while access lasts")
	}
	return true, err
}

// guestFileReadable requires, at the reading device, that the very visit of
// host that message lid was shared with still lasts. Another visit to the same
// conversation says nothing about it.
func guestFileReadable(q dbq, conv, lid string, host identity.Public) error {
	infos, err := guestHistoryInfos(q, conv, host)
	if err != nil {
		return err
	}
	rows, err := q.Query(`SELECT coalesce(sub,''),coalesce(pid,''),coalesce(human,'') FROM inbox WHERE conv=? AND lid=?`, conv, lid)
	if err != nil {
		return err
	}
	var items []HistoryItem
	for rows.Next() {
		var item HistoryItem
		var human string
		if err = rows.Scan(&item.Sub, &item.PID, &human); err == nil && human != "" {
			err = json.Unmarshal([]byte(human), &item.Human)
		}
		if err != nil {
			break
		}
		items = append(items, item)
	}
	if err = errors.Join(err, rows.Err(), rows.Close()); err != nil {
		return err
	}
	for _, item := range items {
		pid, _ := guestHistoryPID(item, infos)
		if slices.ContainsFunc(infos, func(p ParticipationInfo) bool { return p.PID == pid && p.HumanActive() }) {
			return nil
		}
	}
	return errGuestFile
}

// guestFileDir marks a guest_history_copies entry that binds a file request or
// offer (source_id and carrier) to its message's logical id (hash).
const guestFileDir = "file"

// bindGuestFile records which message a guest's file carrier is about, before
// it is queued: a sealed carrier no longer says so.
func (a *Agent) bindGuestFile(copy outCopy, to identity.Public) error {
	var m fileMsg
	if err := json.Unmarshal([]byte(copy.in.Body), &m); err != nil {
		return err
	}
	_, err := a.store.db.Exec(`INSERT INTO guest_history_copies(recipient_fp,conv,source_dir,source_id,pid,hash,carrier) VALUES(?,?,?,?,'',?,?)`,
		to.Fingerprint(), copy.in.Conv, guestFileDir, copy.env.ID, m.LID, copy.env.ID)
	return err
}

// mayDeliverGuestFile checks again when a file message of a guest's chat is
// handed over: only to the exact device it was made for, and a file's bytes
// only while the visit its message belongs to lasts.
func (a *Agent) mayDeliverGuestFile(env envelope.Envelope) (handled, allowed bool, err error) {
	var conv, state, lid, fp string
	var bound bool
	err = a.store.db.QueryRow(`SELECT coalesce(o.conv,''),o.state,g.carrier IS NOT NULL,coalesce(g.hash,''),coalesce(g.recipient_fp,'')
		FROM outbox o LEFT JOIN guest_history_copies g ON g.carrier=o.id AND g.carrier<>'' AND g.source_dir=? WHERE o.id=? AND o.sub='file'`, guestFileDir, env.ID).
		Scan(&conv, &state, &bound, &lid, &fp)
	if errors.Is(err, sql.ErrNoRows) {
		return false, false, nil
	}
	if err != nil {
		return true, false, err
	}
	guest, err := guestConversation(a.store.db, conv)
	if guestContextWaits(err) {
		return true, false, nil // who may read is not known now: it stays queued
	}
	if err != nil {
		return true, false, err
	}
	if !guest && !bound {
		return false, false, nil
	}
	if state != stateQueued {
		return true, false, nil
	}
	me, ok, err := a.store.selfPerson(a.Address)
	if err != nil {
		return true, false, err
	}
	dev, listed := me.device(env.To)
	if !guest || !bound || !ok || !listed || dev.Fingerprint() != fp || !me.roster.Human(fp) {
		err = errGuestFile
	} else if len(env.Blobs) > 0 {
		err = a.guestFileAllowed(a.store.db, conv, lid, dev)
	} else {
		err = guestHistoryDevices(a.store.db, a.Self(), dev)
	}
	if errors.Is(err, errHistoryRecoveryAuthority) || guestContextWaits(err) {
		return true, false, nil // a trust or key question is open, or the context went missing since: it stays queued
	}
	if errors.Is(err, errGuestFile) {
		if err := a.store.setOutboxState(env.ID, stateNotDelivered, "not sent: this guest's access ended", ""); err != nil {
			return true, false, err
		}
		a.releaseSpool(env)
		return true, false, nil
	}
	return true, err == nil, err
}

// guestAccessLasts requires host to be an accepted, current guest of conv.
func guestAccessLasts(q dbq, conv string, host identity.Public) error {
	infos, err := guestHistoryInfos(q, conv, host)
	if err == nil && !slices.ContainsFunc(infos, func(p ParticipationInfo) bool { return p.HumanActive() }) {
		err = errGuestFile
	}
	return err
}
