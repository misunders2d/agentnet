package client

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/misunders2d/agentnet/internal/envelope"
	"github.com/misunders2d/agentnet/internal/identity"
	"github.com/misunders2d/agentnet/internal/lockfile"
	"github.com/misunders2d/agentnet/internal/protocol"
)

// Human DMs: this installation's person, two-person conversations with a
// signed root (E0), and version 2 messages admitted once per (verifying
// key, logical id). A conversation question or task is held for the person
// (stateConvHeld), unless it is addressed to this device's agent within an
// agent participation (agentjob.go decides whether that runs); no
// conversation message enters the address-approved legacy worker.
//
// Trust: a person record is pinned the first time it is seen, verified
// against its device's pinned key (first contact is TOFU, as for keys); a
// different record later is a conflict and is frozen. A conversation root
// is pinned only from its creator's own device, verified by that key; the
// creator pins its own before its first send. Roots travel inside the
// encrypted message, bounded. Proof that is not complete yet (a root seen
// first from the other member, a person record not yet published) holds
// the message, and new evidence (a members push, a new connection) looks
// again; nothing polls.

// ErrNotPublished means a person was created here but the Hub does not hold
// it yet; the daemon publishes it when it connects.
var ErrNotPublished = errors.New("not yet published on the Hub (the daemon publishes it when it connects)")

// Upkeep that an event made due, done on the next sync (never on a timer).
const (
	convPublish    uint32 = 1 << iota // publish this run's capabilities and the person, if not yet
	convRetry                         // new evidence: look again at every message held for proof (heldLook)
	convRetryMore                     // continue that look from where the last page ended
	convRelease                       // look again at waiting conversation messages
	convPersons                       // compare published person records with the pinned ones
	convHistory                       // queue the next page of history for a new device of this person (history.go)
	convServe                         // answer a file request from another device of this person (historyfiles.go)
	convFetch                         // keep received conversation files (historyfiles.go)
	convRecipients                    // continue bounded exact revocation discovery
	convRetryHeld                     // restart the held look, keep deferred history
	convGroupAdmin                    // finish a group admin appointment a relay admin approved (groupappoint.go)
)

// proofPage bounds the held messages looked at in one sync.
const proofPage = 50

type convWork struct {
	bits               atomic.Uint32
	mu                 sync.Mutex
	look               heldLook // the look at held messages under way (mu)
	lookLoaded         bool     // look was read from the store (mu)
	historyCatchupWork          // deferred sweeps, held conflicts (historycatchup.go)
	recipients         recipientDiscovery
	retried            atomic.Int64 // unix time the last full look at held messages began
	// readerWait: own-device history produced nothing for a device that
	// cannot read it now (or is suspended); the next member list, which
	// says when that device reconnects or updates, looks again.
	readerWait       atomic.Bool
	historyLimit     atomic.Int64 // rows in the next catch-up page; 0: historyPage
	historyNotBefore atomic.Int64 // unix nanos: no history turn before this
	historyCost      atomic.Int64 // nanos the last history turn took
	// The last catch-up page's size and cost, and what a page costs whatever
	// its size, learned from two pages of different sizes (under mu).
	historyLastRows  int
	historyLastTook  time.Duration
	historyFixedCost time.Duration
	sweepRestarted   time.Time // when deferred history last restarted (mu)
	sweepPending     bool      // evidence arrived during the wait (mu)
}

func (w *convWork) due(b uint32) { w.bits.Or(b) }
func (w *convWork) take() uint32 { return w.bits.Swap(0) }

// heldLook is the look at messages held for proof: one page per sync, in
// the quarantine's order, from where the last page ended. New evidence never
// moves it back to the first row (rows past the first pages would never be
// looked at while evidence keeps coming); it adds another full look from the
// start once this one reaches the end (Again). It is kept in the store, so a
// restart continues it.
type heldLook struct {
	At    int64  `json:"at,omitempty"`
	ID    string `json:"id,omitempty"`
	Again bool   `json:"again,omitempty"`
}

func (l heldLook) pos() heldPos { return heldPos{at: l.At, id: l.ID} }

const heldLookKey = "held_look"

// heldLookNow returns the look under way (the zero look starts at the first
// row). The caller holds a.convWork.mu.
func (a *Agent) heldLookNow() heldLook {
	w := &a.convWork
	if !w.lookLoaded {
		w.lookLoaded = true
		if raw, err := a.store.config(heldLookKey); err == nil {
			_ = json.Unmarshal([]byte(raw), &w.look) // unreadable: start again from the first row
		}
	}
	return w.look
}

// setHeldLook keeps l as the look under way. The caller holds a.convWork.mu.
func (a *Agent) setHeldLook(l heldLook) {
	if l == a.convWork.look {
		return
	}
	a.convWork.look = l
	raw, _ := json.Marshal(l)
	if err := a.store.setConfig(map[string]string{heldLookKey: string(raw)}); err != nil {
		a.Logf("keeping the place of the look at held messages: %v", err)
	}
}

// heldEvidence notes new evidence for held messages: a look under way is
// followed by another full one; with none under way the next starts at the
// first row anyway.
func (a *Agent) heldEvidence() {
	a.convWork.mu.Lock()
	defer a.convWork.mu.Unlock()
	if l := a.heldLookNow(); l.pos() != (heldPos{}) {
		l.Again = true
		a.setHeldLook(l)
	}
}

// convSync does the conversation upkeep that is due. It makes no request
// when nothing is due, so the regular ping costs nothing extra.
func (a *Agent) convSync(ctx context.Context) {
	work := a.convWork.take()
	if work == 0 {
		return
	}
	feats, err := a.relayFeatures(ctx)
	if err != nil {
		a.convWork.due(work) // the next sync, on this connection's next event
		return
	}
	if work&convPublish != 0 {
		a.retryApprovedLinks(ctx)
		if err := a.publishOwn(ctx, feats); err != nil {
			a.Logf("publishing person and capabilities: %v", err)
			if retryable(err) {
				a.convWork.due(convPublish)
			}
		}
	}
	if work&convPersons != 0 { // before retrying held messages: a conflict must hold them
		a.checkPersons(ctx, a.MemberView().Members)
	}
	if work&(convPersons|convRecipients) != 0 {
		if a.store.continuityDirty.Swap(false) {
			if err := a.refreshContinuity(ctx); err != nil {
				a.Logf("person continuity: %v", err)
				a.store.continuityDirty.Store(true)
				a.convWork.due(convPersons)
			}
			if err := a.syncContinuityGroups(ctx, ""); err != nil {
				a.Logf("group continuity: %v", err)
				a.store.continuityDirty.Store(true)
				a.convWork.due(convPersons)
			}
		}
		if err := a.reconcileRecipientLifecycle(ctx); err != nil {
			a.Logf("reconciling permanently removed recipients: %v", err)
		}
		if a.store.continuityDirty.Load() {
			a.convWork.due(convPersons)
		}
	}
	if err := a.flushOutbox(ctx, true); err != nil {
		a.Logf("file outbox: %v", err)
	}
	// A requested file gets its bounded turn before bulk proof/history work.
	// Its existing serve-time refresh and current-authority checks still run.
	if work&convServe != 0 {
		more := a.serveFiles(ctx)
		// The answer leaves now: this sync's bulk work below can take seconds.
		if err := a.flushOutbox(ctx, true); err != nil {
			a.Logf("file outbox: %v", err)
		}
		if more {
			a.convWork.due(convServe) // one file per sync
			a.kickNow()
		}
	}
	if work&(convRetry|convRetryHeld|convRetryMore) != 0 {
		a.recoverHumanExcerpts(ctx)
		a.discloseHumanAudience(ctx)
		a.discloseOrganizationGrants(ctx)
		a.discloseRoomDismissals(ctx, feats)
		if work&(convRetry|convRetryHeld) != 0 {
			a.convWork.retried.Store(time.Now().Unix())
			a.heldEvidence()
		}
		if work&convRetry != 0 {
			// New evidence may admit deferred own-device history: sweep it again,
			// but not more often than the sweep's own cost allows.
			if a.restartDeferredHistory(time.Now()) {
				work |= convHistory
			}
		}
		if a.retryProof(ctx) {
			// More pages: continue on the next sync, which this kicks now,
			// so new evidence reaches every held message without waiting
			// for another event; each sync does one bounded page.
			a.convWork.due(convRetryMore)
			if a.kick != nil {
				a.kick()
			}
		}
	}
	if work&convGroupAdmin != 0 {
		a.finishGroupAdminAsks(ctx)
	}
	if work&convRelease != 0 {
		a.releaseConv(ctx, feats)
	}
	if work&convHistory != 0 {
		a.historyTurn(ctx)
	}
	if work&convFetch != 0 && a.prefetchFiles(ctx) {
		a.convWork.due(convFetch) // one file per sync
		a.kickNow()
	}
}

// relayFeatures asks the Hub what it supports: once per connection
// (relayCache), or without a stream once per action (roundtrips.go).
func (a *Agent) relayFeatures(ctx context.Context) ([]string, error) {
	c := &a.relay
	c.mu.Lock()
	feats, known, gen := c.feats, c.known, c.gen
	c.mu.Unlock()
	if known {
		return slices.Clone(feats), nil
	}
	feats, err := askOnce(ctx, func(rt *roundTrips) *map[string]*roundTrip[[]string] { return &rt.feats }, "", func() ([]string, error) {
		var v protocol.VersionInfo
		err := a.hub.do(ctx, "GET", "/v1/version", nil, &v)
		if err == nil {
			c.mu.Lock()
			if c.active && c.gen == gen { // the same relay until the stream drops (relayCache)
				c.feats, c.known = slices.Clone(v.Features), true
			}
			c.mu.Unlock()
		}
		return v.Features, err
	})
	return slices.Clone(feats), err
}

// ownCaps is what a session of this program reads (sorted, as the relay
// requires). Every session of a device advertises the same list: the
// relay takes a device to support only what ALL its live sessions do, so a
// session that said less (link.go's waiting one) would keep senders
// holding controls, Drive records and statuses for it. With the agent
// hint (advertisedCaps) it is at most protocol.MaxAdvertisedCaps long;
// rm1 (protocol.CapRoom) says this program enforces every room reader rule
// (ROOM_V1 §2.1), so what rm1 implies (rcv1 among them) is not listed.
var ownCaps = []string{protocol.CapMentionReaction, protocol.CapProactiveAgent, protocol.CapAgentOrganization, protocol.CapConversationAudience, protocol.CapContinuation, protocol.CapRootSync, protocol.CapControl, protocol.CapDriveSpace, protocol.CapDirectTopicSync, protocol.CapEnv2, protocol.CapRequestSteer, protocol.CapGroupInvitationManage, protocol.CapGuestAgent, protocol.CapHistoryArchive, protocol.CapHeadless, protocol.CapGroupHumanParticipation, protocol.CapModelSyncV2, protocol.CapNotify, protocol.CapTopicOrganization, protocol.CapOwnSyncV2, protocol.CapOwnSyncV3, protocol.CapPerson, protocol.CapReadSyncV2, protocol.CapReminderSyncV3, protocol.CapTopicResources, protocol.CapRoom, protocol.CapSendGroup, protocol.CapTopicParticipation, protocol.CapTopicStateSyncV2, protocol.CapSharedTopicTitle, protocol.CapTyping} // apx1 and aid1 are already implied by rm1; res2 takes res1's slot and implies it.

// capsPublisher is the one publisher of this run's capability records:
// the daemon's and link.go's waiting session share the session id, and the
// relay keeps a session's record only when its ts is newer, so every
// record gets a ts above the last one.
type capsPublisher struct {
	mu        sync.Mutex
	lastTS    int64
	published bool // a record reached the relay this run
	agent     bool // the agent hint of that record
}

// advertisedCaps is ownCaps plus the agent hint (protocol.CapAgent) while
// this device runs an agent, sorted.
func (a *Agent) advertisedCaps() (caps []string, agent bool) {
	caps = slices.Clone(ownCaps)
	if agent = a.AdvertisesAgent(); agent {
		caps = append(caps, protocol.CapAgent)
	}
	slices.Sort(caps)
	return caps, agent
}

// putCaps publishes the signed capability record of session.
func (a *Agent) putCaps(ctx context.Context, session string) error {
	p := &a.capsPub
	p.mu.Lock()
	defer p.mu.Unlock()
	caps, agent := a.advertisedCaps()
	published := session + "\x00" + strings.Join(caps, ",")
	if a.relay.published(&a.relay.caps, published) {
		return nil // the relay keeps this session's record; a newer ts would only wake every device
	}
	gen := a.relay.generation()
	p.lastTS = max(time.Now().Unix(), p.lastTS+1)
	rec := protocol.CapsRecord{Address: a.Address, Session: session, Caps: caps, TS: p.lastTS}
	rec.Sign(a.id.Sign)
	if err := rec.ValidateAdvertisement(); err != nil {
		return err
	}
	if err := a.hub.do(ctx, "PUT", "/v1/caps", rec, nil); err != nil {
		return err
	}
	p.published, p.agent = true, agent
	a.relay.keep(&a.relay.caps, published, gen)
	return nil
}

// agentHintStale reports whether the published agent hint no longer says
// what AdvertisesAgent does (a responder or named agent was set or removed).
func (a *Agent) agentHintStale() bool {
	p := &a.capsPub
	p.mu.Lock()
	defer p.mu.Unlock()
	return p.published && p.agent != a.AdvertisesAgent()
}

// publishOwn publishes this run's capability record and, once per roster,
// this installation's person.
func (a *Agent) publishOwn(ctx context.Context, feats []string) error {
	if slices.Contains(feats, protocol.FeatureCaps) && a.session != "" {
		if err := a.putCaps(ctx, a.session); err != nil {
			return err
		}
	}
	if err := a.PublishAgentCatalog(ctx); err != nil {
		return err
	}
	if slices.Contains(feats, protocol.FeaturePerson) {
		return a.publishPerson(ctx)
	}
	return nil
}

// convSupport reports whether a conversation message can go to the device
// at address now: the relay carries version 2 and the device's signed
// capabilities, for every session the relay lists, include it. notify
// reports that the attention hint may go too: the relay takes it and every
// listed session reads it.
func (a *Agent) convSupport(ctx context.Context, address string, key identity.Public, feats []string) (ok bool, why string, notify bool) {
	if !slices.Contains(feats, protocol.FeatureEnv2) || !slices.Contains(feats, protocol.FeatureCaps) {
		return false, WaitServerUpdate + "your Hub cannot carry conversations (it needs an update)", false
	}
	if _, _, err := protocol.SplitAddress(address); err != nil {
		return false, err.Error(), false
	}
	prof, err := a.peerProfile(ctx, address)
	if err != nil {
		return false, WaitServerUnavailable + "cannot ask the Hub what " + address + " can read: " + err.Error(), false
	}
	if r, err := protocol.ParsePersonRoster(prof.Person); err == nil { // fresh evidence, checked before anything is sent
		a.observeRef(ctx, &protocol.PersonRef{ID: r.Person, Seq: r.Seq, Hash: r.Hash()})
	}
	if !prof.Supports(address, key.SignKey, protocol.CapEnv2) || !prof.Supports(address, key.SignKey, protocol.CapPerson) {
		return false, WaitPeerUpdate + address + " needs to update AgentNet before it can take part in conversations (an older program, or it has not connected since updating)", false
	}
	return true, "", slices.Contains(feats, protocol.FeatureNotify) && prof.Supports(address, key.SignKey, protocol.CapNotify)
}

// asksAttention reports whether in is a turn meant for its recipient's
// attention (docs/revival/NOTIFY.md §1): a message, question or task a
// person typed, or an invited agent's answer or result. Events, excerpts,
// replicas and everything else stay quiet.
func asksAttention(in envelope.Inner) bool {
	if in.V != envelope.Version2 || in.Sub != "" || in.Replica || envelope.TopicMetadata(in.TopicEvent) {
		return false
	}
	switch {
	case in.Origin == envelope.OriginUI:
		return in.Kind == envelope.KindMessage || in.Kind == envelope.KindQuestion || in.Kind == envelope.KindTask
	case envelope.AgentOrigin(in.Origin):
		return in.PID != "" && (in.Kind == envelope.KindAnswer || in.Kind == envelope.KindResult)
	}
	return false
}

// DMWith is the newest DM held here with the person that the device at
// address speaks for, or a new one when there is none: where a plain
// `agentnet send` from a person's shell goes (MEL-713).
func (a *Agent) DMWith(ctx context.Context, address string) (string, error) {
	key, err := a.sendKey(ctx, address)
	if err != nil {
		return "", err
	}
	them, err := a.personOfKey(ctx, address, key)
	if err != nil {
		return "", err
	}
	convs, err := a.MessagingConversations()
	if err != nil {
		return "", err
	}
	id, created := "", int64(-1)
	for _, c := range convs {
		if c.Kind == protocol.ConvKindDM && !c.Deleted && c.Frozen == "" && c.Peer.Person == them.info.Person && c.Created > created {
			id, created = c.ID, c.Created
		}
	}
	if id != "" {
		return id, nil
	}
	return a.CreateDM(ctx, address)
}

// CreateDM starts a new two-person conversation with the person that the
// device at address speaks for. Each call starts a separate conversation.
func (a *Agent) CreateDM(ctx context.Context, address string) (string, error) {
	me, ok, err := a.store.selfPerson(a.Address)
	if err != nil {
		return "", err
	}
	if !ok {
		return "", errors.New("set up your person first (agentnet person create NAME, or link this device to it)")
	}
	feats, err := a.relayFeatures(ctx)
	if err != nil {
		return "", err
	}
	for _, f := range []string{protocol.FeatureEnv2, protocol.FeaturePerson, protocol.FeatureCaps} {
		if !slices.Contains(feats, f) {
			return "", errors.New("your Hub cannot carry conversations (it needs an update)")
		}
	}
	key, err := a.sendKey(ctx, address)
	if err != nil {
		return "", err
	}
	them, err := a.personOfKey(ctx, address, key)
	if err != nil {
		return "", err
	}
	if them.info.Person == me.info.Person {
		return "", errors.New("that is your own person")
	}
	if ok, why, _ := a.convSupport(ctx, address, key, feats); !ok {
		return "", errors.New(why)
	}
	if !a.personSendable(address, them.info.Roster) { // the profile just read may have frozen it
		return "", errPersonConflict
	}
	members := []protocol.ConvMember{{Person: me.info.Person, Roster: me.info.Roster}, {Person: them.info.Person, Roster: them.info.Roster}}
	slices.SortFunc(members, func(x, y protocol.ConvMember) int {
		if x.Person < y.Person {
			return -1
		}
		return 1
	})
	root := protocol.ConvRoot{V: protocol.ConvRootVersion, Kind: protocol.ConvKindDM,
		Creator: protocol.ConvCreator{Person: me.info.Person, Roster: me.info.Roster, Address: a.Address, Fingerprint: me.info.Fingerprint},
		Members: members, Nonce: protocol.NewID(), Created: time.Now().Unix()}
	root.Sign(a.id.Sign)
	raw, _ := json.Marshal(root)
	if len(raw) > protocol.MaxConvRoot {
		return "", errors.New("conversation root too large")
	}
	if err := a.store.addConversation(root, raw, them.info.Person); err != nil {
		return "", err
	}
	a.convWork.due(convHistory)
	a.kickNow()
	notifyDaemon(a.home)
	return root.ID(), nil
}

// Conversations lists the conversations this installation holds.
func (a *Agent) Conversations() ([]ConversationInfo, error) { return a.conversationsIn() }

// conversationsIn is Conversations for every chat, or only the ones named.
func (a *Agent) conversationsIn(only ...string) ([]ConversationInfo, error) {
	rows, err := a.store.conversations(only...)
	if err != nil {
		return nil, err
	}
	me, ok, err := a.store.selfPerson(a.Address)
	if err != nil {
		return nil, err
	}
	for i := range rows {
		root, _, found, err := a.store.conversation(rows[i].ID)
		if err != nil {
			return nil, err
		}
		if !found || !externalDM(root) {
			continue
		}
		rows[i].Role = "visitor"
		if _, member := root.Member(me.info.Person); ok && member {
			rows[i].Role = "member"
			continue
		}
		// A guest or visitor host sees both original people, as pinned and
		// verified against the unchanged root (dmMembers), never a guess
		// from the stored peer or an inviter. Display only: no authority.
		m, err := a.dmMembers(rows[i].ID)
		if err != nil {
			return nil, err
		}
		for _, mem := range root.Members {
			if p, ok := m.persons[mem.Person]; ok {
				rows[i].Members = append(rows[i].Members, p.info)
			}
		}
	}
	out, err := a.projectGroupConversations(rows, only...)
	if err != nil {
		return nil, err
	}
	selfFP := a.Self().Fingerprint()
	gone, err := a.store.deletedAccounts()
	if err != nil {
		return nil, err
	}
	var aliases map[string]string // a deleted person who came back (continuity) is not gone
	if len(gone) > 0 {
		if aliases, err = logicalPersons(a.store.db); err != nil {
			return nil, err
		}
	}
	for i := range out {
		out[i].Deleted = a.store.convDeleted(out[i].ID, selfFP)
		person := out[i].Peer.Person
		if to := aliases[person]; to != "" {
			person = to
		}
		if out[i].Kind == protocol.ConvKindDM && out[i].Frozen == "" && gone[person] {
			out[i].Frozen = DeletedAccountFrozen
		}
	}
	return out, nil
}

// ConversationMessages lists a conversation's messages here, oldest first.
func (a *Agent) MessagingConversationMessages(conv string) ([]ConvMessage, error) {
	rows, err := a.continuityDMs(conv)
	if err != nil {
		return nil, err
	}
	if len(rows) == 0 {
		rows = []ConversationInfo{{ID: conv}}
	}
	target, terr := a.queuedConversation(conv)
	if terr != nil {
		target = "" // no current DM here yet: no shown message is in its scope
	}
	var out []ConvMessage
	seen := map[string]bool{}
	for _, row := range rows {
		msgs, e := a.conversationMessages(row.ID, "")
		if e != nil {
			return nil, e
		}
		if e = a.projectConvAttention(row.ID, msgs); e != nil {
			return nil, e
		}
		for _, m := range msgs {
			if !envelope.TopicMetadata(m.TopicEvent) && !seen[m.ID] {
				seen[m.ID] = true
				m.OtherDM, m.conv = row.ID != target, row.ID
				out = append(out, m)
			}
		}
	}
	noticeFamily := rows
	if len(rows) == 1 && rows[0].Kind == "" {
		noticeFamily = nil
	}
	notices, e := a.continuityNotices(conv, noticeFamily)
	if e != nil {
		return nil, e
	}
	out = append(out, notices...)
	slices.SortStableFunc(out, func(x, y ConvMessage) int {
		if x.AtMS < y.AtMS {
			return -1
		}
		if x.AtMS > y.AtMS {
			return 1
		}
		return strings.Compare(x.ID, y.ID)
	})
	return out, nil
}

// ConversationMessages retains the exact cryptographic scope for native
// execution, history grants, and selected-context callers.
func (a *Agent) ConversationMessages(conv string) ([]ConvMessage, error) {
	msgs, err := a.conversationMessages(conv, "")
	if err != nil {
		return nil, err
	}
	visible := msgs[:0]
	for _, m := range msgs {
		if !envelope.TopicMetadata(m.TopicEvent) {
			visible = append(visible, m)
		}
	}
	return visible, a.projectConvAttention(conv, visible)
}

// reply selects only one exact request and its replies for a local waiter.
// Selection grants no authority: the usual attribution and control resolution
// below still checks every selected turn against current stored evidence.
func (a *Agent) conversationMessages(conv, reply string, selection ...*contextMessageSelection) ([]ConvMessage, error) {
	msgs, err := a.store.convMessages(conv, a.Address, a.id.Public(a.Address).Fingerprint(), a.ownDevices(), selection...)
	if err != nil {
		return nil, err
	}
	msgs = a.showExcerpts(msgs)
	if reply != "" {
		refs := map[string]bool{reply: true}
		for _, msg := range msgs {
			if msg.LID == reply {
				refs[msg.ID] = true
				for _, copy := range msg.Copies {
					refs[copy.ID] = true
				}
			}
		}
		selected := msgs[:0]
		for _, msg := range msgs {
			if msg.LID == reply || refs[msg.ReplyTo] && (msg.Kind == envelope.KindAnswer || msg.Kind == envelope.KindResult) {
				selected = append(selected, msg)
			}
		}
		msgs = selected
	}
	a.verifyAgents(conv, msgs)
	for i := range msgs {
		// A turn sent from this device opens from its kept copy; one sent
		// from another device of this person (Via) is a received copy.
		a.markOpenable(msgs[i].Attachments, msgs[i].Dir == "out" && msgs[i].Via == "")
	}
	if err := a.decorateConvIn(conv, msgs, len(selection) > 0 && selection[0] != nil && selection[0].Only != nil); err != nil {
		return nil, err
	}
	return msgs, a.privateNeedsYou(msgs)
}

// ConvOutgoing is a message to send in a conversation.
type ConvOutgoing struct {
	beforeStore              beforeConvStore // neutral atomic guard, after normal authority and before inserts
	expectedMeta             *ResourceScopeMeta
	organizationBatch        *topicUndoBatch
	agentOrganizationCause   string
	agentOrganizationAttempt int
	Followup                 *envelope.FollowupRef // explicit original request, never inferred from a reply or quotation
	SendGroup                string                // explicit human composer gesture; presentation only
	Kind                     string                // message (default), question or task
	Body                     string
	ReplyTo                  string
	Quote                    string
	Topic                    string
	TopicEvent               *envelope.TopicEvent
	TopicDone                bool
	Origin                   string                                 // envelope.OriginUI (default) or "agent:<harness>"
	Emotion                  string                                 // required with an agent origin
	Target                   *envelope.Target                       // the one execution recipient of a question or task, if any
	PID                      string                                 // the agent participation (AskAgent sets it with the target)
	AgentID                  string                                 // named executor author on an answer/result
	Files                    []OutgoingFile                         // files to attach (a turn only): encrypted to the recipient while sending
	ReplyReceiver            *ReplyReceiver                         // private local return selection
	stored                   func()                                 // the message and its files are stored: the spool is theirs
	sub                      string                                 // envelope.SubEvent for participation events (participation.go)
	status                   string                                 // an agent output's status (agentjob.go)
	claim                    func(tx *sql.Tx, replyID string) error // decides, with the outbox write, that it may be stored (agentjob.go)
	human                    *envelope.HumanTurn
	selfJob                  bool // a request to this device's own agent: its job is recorded with it
	contribution             bool // reviewed ordinary quoted history; its local claim rechecks disclosure
	answerFile               bool // a worker's generated full-text attachment, with its atomic reply claim
}

// ConvSent is what became of a conversation message: one copy per device
// (the other member's devices, and this person's other devices).
type ConvSent struct {
	ID, LID string // ID: the first copy's envelope
	State   string // the least advanced copy's: custody, delivered, queued, or waiting (kept: that device cannot read it now)
	Detail  string
	Copies  []ConvCopy
	Note    string `json:"-"` // optional local guidance for the sender
}

// ConvCopy is one device's copy of a sent conversation message.
type ConvCopy struct {
	ID                string `json:"id"`
	To                string `json:"to"`
	State             string `json:"state"`
	Detail            string `json:"detail,omitempty"`
	SendStopped       bool   `json:"send_stopped,omitempty"`
	DeliveryUncertain bool   `json:"delivery_uncertain,omitempty"`
	Person            string `json:"person,omitempty"`
	Own               bool   `json:"own,omitempty"` // in a conversation's view: to another device of this person
	// Suspended: the relay, as last listed, serves this device nothing until
	// it updates AgentNet. Its copy never decides the message's delivery.
	Suspended bool `json:"suspended,omitempty"`
	// NotSent: nothing was sealed for this device, as its key cannot be
	// used here (Detail says why; State is not_delivered). It is no copy:
	// nothing is sent or retried, and ID is only this record's.
	NotSent bool `json:"not_sent,omitempty"`
}

// SentCopies lists the copies this device sent of the conversation message
// with logical id lid, as stored (none: no such message sent here).
func (a *Agent) SentCopies(lid string) ([]ConvCopy, error) {
	own := a.ownDevices() // before the rows: the store has one connection
	suspended := a.store.suspendedDevices()
	rows, err := a.store.db.Query(`SELECT id, recipient, state, coalesce(error, ''),send_stopped,send_stopped=1 AND state='not_delivered' AND coalesce(handover_started,1)=1 FROM outbox WHERE lid = ? AND conv IS NOT NULL ORDER BY rowid`, lid)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []ConvCopy
	for rows.Next() {
		var c ConvCopy
		if err := rows.Scan(&c.ID, &c.To, &c.State, &c.Detail, &c.SendStopped, &c.DeliveryUncertain); err != nil {
			return nil, err
		}
		c.Own, c.Suspended = own[c.To], suspended[c.To]
		out = append(out, c)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	rows.Close()
	skipped, err := a.store.skippedCopies("", lid)
	if err != nil {
		return nil, err
	}
	for _, c := range skipped[lid] {
		c.Own = own[c.To]
		out = append(out, c)
	}
	return out, nil
}

// outCopy is one device's copy being stored.
type outCopy struct {
	sharedTitleCap, resourcesCap, topicResourcesCap bool // topicResourcesCap: res2, a topic-scoped link (MEL-914)
	env                                             envelope.Envelope
	in                                              envelope.Inner
	state                                           string
	live                                            bool // fresh post-snapshot mirror, never cold bootstrap
	why                                             string
	required                                        string
	recipientFP                                     string // exact sealed ordinary group recipient; never inferred on retry
	groupAdmission                                  string // ordinary: original own admission; history: frozen receiver grant epoch
	mentionCap, organizationCap                     bool   // explicit v27 retained reader extensions
}

// SendConv sends m in conversation conv: one copy to each current device of
// the other member and of this person's other devices, all with one
// logical id. A device that cannot read conversations now gets its copy
// kept as waiting, sent when it can; none is ever sent as version 1. Copies
// to this person's own devices are replicas (history: never executed),
// except the one to a request's execution target.
func (a *Agent) SendConv(ctx context.Context, conv string, m ConvOutgoing) (ConvSent, error) {
	ctx = withRoundTrips(ctx)
	continuity := m.claim == nil && m.PID == "" && m.Target == nil && m.sub == "" && (m.Kind == "" || m.Kind == envelope.KindMessage) && !envelope.AgentOrigin(m.Origin)
	replyParent := func(conv, ref string) (string, bool, error) { return humanReplyParent(a.store.db, conv, ref) }
	if continuity {
		replyParent = a.continuityReplyParent
	}
	if batch, resolve := stagingBatch(ctx), replyParent; batch != nil {
		replyParent = func(conv, ref string) (string, bool, error) {
			if batch.names(ref) {
				return ref, true, nil
			}
			return resolve(conv, ref)
		}
	}
	if continuity {
		next, e := a.currentDM(ctx, conv)
		if e != nil {
			return ConvSent{}, e
		}
		conv = next
	}
	if m.SendGroup == "" {
		m.SendGroup, _ = ctx.Value(sendGroupKey{}).(string)
	}
	if m.SendGroup != "" && (!protocol.ValidID(m.SendGroup) || m.Target == nil || m.PID == "" || m.Kind != envelope.KindQuestion && m.Kind != envelope.KindTask || m.sub != "" || m.Origin != "" && m.Origin != envelope.OriginUI) {
		return ConvSent{}, errors.New("invalid human send group")
	}
	if _, err := sendID(ctx); err != nil {
		return ConvSent{}, err
	}
	var err error
	if !envelope.TopicOrganization(m.TopicEvent) {
		m.Topic, err = a.outgoingTopic(conv, m.Topic, m.ReplyTo)
	}
	if err != nil {
		return ConvSent{}, err
	}
	if err := a.prepareSharedTopicMetadata(conv, &m); err != nil {
		return ConvSent{}, err
	}
	if err := a.prepareTopicOrganization(ctx, conv, &m); err != nil {
		return ConvSent{}, err
	}
	if m.Topic != "" && m.ReplyTo == "" && m.TopicEvent == nil && m.sub == "" && !m.contribution && (m.Kind == "" || m.Kind == envelope.KindMessage || m.Kind == envelope.KindQuestion || m.Kind == envelope.KindTask) && !envelope.AgentOrigin(m.Origin) {
		// Addressed questions/tasks continue the same causal topic chain as chat.
		m.ReplyTo, err = a.sendTopicHead(ctx, conv, m.Topic)
		if err != nil {
			return ConvSent{}, err
		}
	}
	binding, err := a.prepareReplyReceiver(m.ReplyReceiver)
	if err != nil {
		return ConvSent{}, err
	}
	if binding != nil {
		m.ReplyReceiver = &binding.receiver
	}
	root, raw, found, err := a.store.conversation(conv)
	if err != nil {
		return ConvSent{}, err
	}
	if !found {
		return ConvSent{}, fmt.Errorf("no conversation %s here", conv)
	}
	if m.PID != "" && m.sub == "" && !envelope.AgentTopicOrganization(envelope.Inner{Conv: conv, PID: m.PID, Origin: m.Origin, TopicEvent: m.TopicEvent}) {
		p, e := a.Participation(m.PID)
		if e != nil {
			return ConvSent{}, e
		}
		if e = checkParticipationTopic(a.store.db, p.Topic, envelope.Inner{Conv: conv, Topic: m.Topic, ReplyTo: m.ReplyTo}); e != nil {
			return ConvSent{}, e
		}
	}
	if root.Kind == protocol.ConvKindDM && m.sub == "" && (m.Kind == "" || m.Kind == envelope.KindMessage) && m.Target == nil {
		humanAuthor := m.PID == ""
		if m.PID != "" {
			p, e := a.Participation(m.PID)
			humanAuthor = e == nil && p.Role == protocol.RoleHuman
		} else if pid, e := a.ownHumanPID(conv, m.Topic); e == nil {
			m.PID = pid // an accepted guest's device: its own exact participation, as the page names it ("" for a member)
		}
		if humanAuthor && !envelope.TopicOrganization(m.TopicEvent) {
			h, e := a.livePlan(ctx, conv, m.PID, "", m.Topic)
			if e != nil {
				return ConvSent{}, e
			}
			if h != nil {
				return a.sendHumanTurn(ctx, root, raw, m, h, binding)
			}
		}
	}
	if root.Kind == protocol.ConvKindDM && m.sub == "" && m.PID != "" { // with guests present, the room sees addressed work too
		if x, e := a.participation(conv, m.PID); e == nil && x.Role != protocol.RoleHuman && x.Invite != "" {
			request := m.Target != nil && (m.Kind == envelope.KindQuestion || m.Kind == envelope.KindTask)
			output := m.Target == nil && (m.Kind == envelope.KindAnswer || m.Kind == envelope.KindResult || m.Kind == envelope.KindMessage && m.status == envelope.StatusProgress)
			if request && m.human != nil && m.human.AgentAuthor() {
				request, output = false, false // an agent's ask (agenttags.go) carries its own captured audience
			}
			if request || output {
				authorPID := ""
				if request {
					if authorPID, e = a.ownHumanPID(conv, m.Topic); e != nil {
						return ConvSent{}, e
					}
				}
				h, e := a.livePlan(ctx, conv, authorPID, m.PID, m.Topic)
				if e != nil {
					return ConvSent{}, e
				}
				if h != nil {
					return a.sendHumanTurn(ctx, root, raw, m, h, binding)
				}
			}
		}
	}
	if root.Kind == protocol.ConvKindGroup {
		// A person change landing mid-send: read again, at most twice; a
		// changed group (a join), once. A queued batch's row goes back to its
		// worker instead (queuedsend.go).
		again := func(send func() (ConvSent, error)) (ConvSent, error) {
			sent, err := send()
			for i := 0; i < 2 && (errors.Is(err, errGroupRosterMoved) || i == 0 && errors.Is(err, errGroupHeadMoved)) && stagingBatch(ctx) == nil && len(m.Files) == 0 && binding == nil; i++ {
				sent, err = send()
			}
			return sent, err
		}
		if m.PID != "" {
			info, e := a.participation(conv, m.PID)
			if e != nil {
				return ConvSent{}, e
			}
			if info.Role == protocol.RoleHuman && m.sub == "" && m.Target == nil && (m.Kind == "" || m.Kind == envelope.KindMessage) {
				if !info.HostHere || !info.HumanActive() {
					return ConvSent{}, errors.New("only the exact active guest device writes as that guest")
				}
				h, e := a.roomReaders(conv, info.PID, m.Topic)
				if e != nil {
					return ConvSent{}, e
				}
				return again(func() (ConvSent, error) { return a.sendHumanTurn(ctx, root, raw, m, h, binding) })
			}
			return again(func() (ConvSent, error) { return a.sendExternalParticipation(ctx, root, raw, info, m) })
		}
		if m.sub == "" && m.Target == nil && (m.Kind == "" || m.Kind == envelope.KindMessage) && !envelope.TopicOrganization(m.TopicEvent) && !envelope.TopicResources(m.TopicEvent) {
			infos, e := a.Participations(conv)
			if e != nil {
				return ConvSent{}, e
			}
			for _, p := range infos {
				if p.Following() {
					h, e := a.roomReaders(conv, "", m.Topic)
					if e != nil {
						return ConvSent{}, e
					}
					if h != nil {
						return again(func() (ConvSent, error) { return a.sendHumanTurn(ctx, root, raw, m, h, binding) })
					}
				}
			}
		}
		return again(func() (ConvSent, error) { return a.sendGroupTurn(ctx, conv, m, binding) })
	}
	if m.PID != "" {
		info, err := a.participation(conv, m.PID)
		if err != nil {
			return ConvSent{}, err
		}
		if info.External {
			return a.sendExternalParticipation(ctx, root, raw, info, m)
		}
	}
	var agentAsk *envelope.HumanTurn // an agent's ask in a DM names its exact author (agenttags.go)
	if m.human != nil && m.human.AgentAuthor() && m.Target != nil {
		agentAsk = m.human
	}
	receiverStored := false
	defer func() {
		if !receiverStored && binding != nil && binding.setup != nil {
			a.releaseSpool(envelope.Envelope{Blobs: blobsOf(binding.setup.in.Attachments)})
		}
	}()
	me, ok, err := a.store.selfPerson(a.Address)
	if err != nil {
		return ConvSent{}, err
	}
	if r, member := root.Member(me.info.Person); !ok || !member || !a.store.inChain(me.info.Person, r) {
		return ConvSent{}, errors.New("this installation does not speak for a member of that conversation")
	}
	var peerID string
	for _, mem := range root.Members {
		if mem.Person != me.info.Person {
			peerID = mem.Person
		}
	}
	if m.Kind == "" {
		m.Kind = envelope.KindMessage
	}
	if m.Origin == "" && m.sub != envelope.SubDriveSpace { // a dedicated record carries no origin
		m.Origin = envelope.OriginUI
	}
	if m.Quote != "" {
		parent, known, err := replyParent(conv, m.Quote)
		if err != nil {
			return ConvSent{}, err
		}
		if !known {
			return ConvSent{}, errors.New("quote stays within its conversation")
		}
		m.Quote = parent
	}
	organizationParent := envelope.AgentTopicOrganization(envelope.Inner{PID: m.PID, Origin: m.Origin, TopicEvent: m.TopicEvent})
	if m.ReplyTo != "" && (organizationParent || (m.claim == nil || m.Origin == envelope.OriginUI) && !envelope.AgentOrigin(m.Origin)) { // display organization and human replies use a logical parent
		parent, known, e := replyParent(conv, m.ReplyTo)
		if e != nil {
			return ConvSent{}, e
		}
		if !known {
			return ConvSent{}, errors.New("a reply stays within its conversation")
		}
		m.ReplyTo = parent
	}

	if m.ReplyTo != "" && !organizationParent && (m.claim != nil && m.Origin != envelope.OriginUI || envelope.AgentOrigin(m.Origin)) {
		// Agent output authorization still names the held request's physical ID.
		if c, e := a.store.convOf(m.ReplyTo); e != nil {
			return ConvSent{}, e
		} else if c != conv {
			return ConvSent{}, errors.New("a reply stays within its conversation")
		}
		if m.status == envelope.StatusProposal {
			// Keep the physical request authorization above; expose its exact
			// logical identity so linked humans can confirm the same proposal.
			m.ReplyTo, err = a.proposalReplyRef(ctx, conv, m.ReplyTo)
			if err != nil {
				return ConvSent{}, err
			}
		} else if m.Kind == envelope.KindAnswer || m.Kind == envelope.KindResult {
			// Authorization above still checks the exact held physical request.
			// Every recipient must then see the same logical reply reference.
			m.ReplyTo, err = groupReplyLID(a.store.db, conv, m.ReplyTo)
			if err != nil {
				return ConvSent{}, err
			}
		} else if m.human != nil && m.human.AgentAuthor() && m.Target != nil {
			// An agent's ask is a captured-audience turn: its cause by logical id.
			m.ReplyTo, err = groupReplyLID(a.store.db, conv, m.ReplyTo)
			if err != nil {
				return ConvSent{}, err
			}
		}
	}
	if len(m.Files) > 0 {
		addressed := false
		if m.PID != "" && m.Target != nil && (m.Kind == envelope.KindQuestion || m.Kind == envelope.KindTask) {
			info, err := a.participation(conv, m.PID)
			if err != nil {
				return ConvSent{}, err
			}
			addressed = info.Claimable() && m.Target.Address == info.Host.Address && m.Target.Fingerprint == info.Host.Fingerprint && m.Target.AgentID == info.AgentID
		}
		// SendAgentMessage supplies an atomic admission claim and rechecks it
		// at handover. Its files use the ordinary encrypted attachment path;
		// an incoming/public origin marker alone cannot authorize this case.
		proactive := m.claim != nil && envelope.ProactiveAgent(envelope.Inner{
			Conv: conv, Kind: m.Kind, Sub: m.sub, Status: m.status,
			ReplyTo: m.ReplyTo, Target: m.Target, PID: m.PID, Origin: m.Origin,
		})
		// A completed agent reply may carry its final-answer files; any reply
		// too long to send inline carries exactly its answer.md.
		answer := m.claim != nil && m.PID != "" && m.Target == nil && m.ReplyTo != "" &&
			envelope.AgentOrigin(m.Origin) && (m.Kind == envelope.KindAnswer || m.Kind == envelope.KindResult) &&
			(m.status == envelope.StatusDone || m.answerFile && len(m.Files) == 1 && m.Files[0].Name == answerFileName)
		// Reviewed inert quotations use this same native disclosure claim for
		// files, as group sends already do; the flag is never received on wire.
		if m.sub != "" || (m.claim != nil && !m.contribution || (m.PID != "" || m.selfJob) && !addressed) && !proactive && !answer {
			return ConvSent{}, errors.New("files require a permitted message, request or completed agent reply")
		}
		if len(m.Files) > envelope.MaxAttachments {
			return ConvSent{}, fmt.Errorf("at most %d attachments per message", envelope.MaxAttachments)
		}
	} else if envelope.Blank(m.Body) && m.sub == "" && !envelope.TopicMetadata(m.TopicEvent) {
		return ConvSent{}, errors.New("nothing to send: no text and no files")
	}
	// Fresh evidence first: newer roster steps of both persons decide the
	// devices, and each device's profile what it can read.
	a.prefetchGroup(ctx, []string{peerID, me.info.Person}) // rosters, keys and profiles at once; the checks below read the answers
	feats, ferr := a.relayFeatures(ctx)
	if ferr == nil {
		for _, id := range []string{peerID, me.info.Person} {
			if _, err := a.refreshPerson(ctx, id, false); errors.Is(err, errPersonConflict) {
				return ConvSent{}, errPersonConflict
			} else if err != nil && !retryable(err) {
				a.Logf("person %s: %v", id, err)
			}
		}
	}
	if me, ok, err = a.store.selfPerson(a.Address); err != nil || !ok {
		return ConvSent{}, errors.New("this installation no longer speaks for a member of that conversation")
	}
	peer, ok, err := a.store.personByID(peerID)
	if err != nil {
		return ConvSent{}, err
	}
	if !ok {
		return ConvSent{}, errors.New("the other member's person record is not pinned here")
	}
	if peer.info.State == personConflict {
		return ConvSent{}, errPersonConflict
	}
	fan := []envelope.Fan{{Person: me.info.Person, Roster: me.info.Roster}, {Person: peer.info.Person, Roster: peer.info.Roster}}
	var devices []identity.Public
	own := map[string]bool{}
	for _, d := range peer.roster.Devices {
		devices = append(devices, d)
	}
	for _, d := range me.roster.Devices {
		if d.Address != a.Address {
			devices, own[d.Address] = append(devices, d), true
		}
	}
	lid, _ := sendID(ctx)
	var copies []outCopy
	for _, f := range m.Files { // this device's own copy, for its person's other devices to ask for later
		if err := a.keepSent(f.Path); err != nil {
			return ConvSent{}, err
		}
	}
	// A turn is for the other member: it fails, as a device send does, when
	// a key changed (until trusted) or none of their devices can get a copy.
	// Records go to the devices that can take them.
	turn := m.sub == "" && !m.selfJob
	var peerErr error   // why a device of the other member got no copy
	var seals []sealing // one per copy, sealed once the checks are done
	for _, dev := range devices {
		key, err := a.sendKey(ctx, dev.Address)
		var changed *KeyChangedError
		if turn && errors.As(err, &changed) {
			return ConvSent{}, err
		}
		if err == nil && key.Fingerprint() != dev.Fingerprint() {
			err = fmt.Errorf("%s's key is not the one its person's roster names", dev.Address)
		}
		if err != nil {
			a.Logf("conversation copy for %s not sent: %v", dev.Address, err)
			if !own[dev.Address] && peerErr == nil {
				peerErr = fmt.Errorf("%s: %w", dev.Address, err)
			}
			continue
		}
		recipient, err := key.Recipient()
		if err != nil {
			return ConvSent{}, err
		}
		target := m.Target != nil && m.Target.Address == dev.Address && m.Target.Fingerprint == dev.Fingerprint()
		in := envelope.Inner{V: envelope.Version2, ID: protocol.NewID(), From: a.Address, To: dev.Address, TS: time.Now().Unix(),
			Kind: m.Kind, Body: m.Body, ReplyTo: m.ReplyTo, Followup: m.Followup, SendGroup: m.SendGroup, Quote: m.Quote, Topic: m.Topic, TopicEvent: m.TopicEvent, TopicDone: m.TopicDone, Conv: conv, LID: lid, Root: raw, Replica: own[dev.Address] && !target,
			Origin: m.Origin, Emotion: m.Emotion, Target: m.Target, PID: m.PID, Sub: m.sub, Status: m.status, Fan: fan, AgentID: m.AgentID, Human: agentAsk}
		if binding != nil && binding.receiver.Host != nil && target {
			in.ID = lid
		}
		copies = append(copies, outCopy{in: in})
		c := &copies[len(copies)-1]
		c.recipientFP = key.Fingerprint()
		supported, why, notify := false, WaitServerUnavailable+"cannot reach the Hub", false
		if ferr == nil {
			supported, why, notify = a.convSupport(ctx, dev.Address, key, feats)
			if supported && m.sub == envelope.SubDriveSpace { // a dedicated record: only devices that read it
				supported, why = a.capSupport(ctx, dev.Address, key, feats, protocol.CapDriveSpace)
			}
		} else {
			why += ": " + ferr.Error()
		}
		if c.in.SendGroup != "" && !a.sendGroupSupported(ctx, key) {
			c.in.SendGroup = ""
		}
		seals = append(seals, sealing{recipient, notify && !own[dev.Address] && asksAttention(c.in), protocol.NotifyChannel(conv, dev.Fingerprint())})
		c.state, c.why = stateQueued, ""
		if !supported {
			c.state, c.why = stateConvWaiting, why
		}
	}
	if turn && !slices.ContainsFunc(copies, func(c outCopy) bool { return !own[c.in.To] }) {
		if peerErr == nil {
			peerErr = errors.New("the other member has no current device")
		}
		return ConvSent{}, fmt.Errorf("%w: %w", errNoPeerDevice, peerErr)
	}
	if len(copies) == 0 && !m.selfJob {
		return ConvSent{}, errors.New("no device of the conversation can be sent a copy now")
	}
	if now, _, err := a.store.personByID(peerID); err != nil {
		return ConvSent{}, err
	} else if now.info.State == personConflict { // a profile just showed a different record
		return ConvSent{}, errPersonConflict
	}
	// The network checks are done: only now does a file turn take the spool
	// lock, and a text turn never does.
	if len(m.Files) > 0 {
		// Files go encrypted to each device and wait in the spool until the Hub
		// holds the message (files.go). Spool GC invariant (Cleanup, maint.go):
		// under this lock any spool file no live outbox upload names is removed,
		// so the lock spans first spooled byte to store or release; no narrower.
		release, err := lockfile.Wait(a.spoolLockPath())
		if err != nil {
			return ConvSent{}, err
		}
		stored := false
		defer func() {
			if !stored {
				for _, c := range copies {
					a.releaseSpool(envelope.Envelope{ID: c.in.ID, Blobs: blobsOf(c.in.Attachments)})
				}
			}
			release()
		}()
		m.stored = func() { stored = true; release() } // idempotent release, before delivery
	}
	if err := a.spoolAndSeal(copies, seals, m.Files); err != nil {
		return ConvSent{}, err
	}
	jobKey := ""
	if m.selfJob {
		jobKey = me.info.Fingerprint
	}
	local := envelope.Inner{V: envelope.Version2, ID: protocol.NewID(), From: a.Address, To: a.Address, TS: time.Now().Unix(),
		Kind: m.Kind, Body: m.Body, ReplyTo: m.ReplyTo, Quote: m.Quote, Followup: m.Followup, Topic: m.Topic, TopicEvent: m.TopicEvent, SendGroup: m.SendGroup, Conv: conv, LID: lid, Origin: m.Origin, Target: m.Target, PID: m.PID, Fan: fan, AgentID: m.AgentID, Human: agentAsk}
	if binding != nil && m.Target == nil {
		binding.person = peerID
	}
	if err := a.prepareRemoteCopies(ctx, binding, copies, m.Files); err != nil {
		return ConvSent{}, err
	}
	priorClaim := m.claim
	m.claim = func(tx *sql.Tx, id string) error {
		if m.PID != "" && m.sub == "" && !envelope.AgentTopicOrganization(local) {
			members, e := membersIn(tx, conv)
			if e != nil {
				return e
			}
			p, e := participationIn(tx, conv, m.PID, members, a.Address)
			if e != nil {
				return e
			}
			if e = checkParticipationTopic(tx, p.Topic, local); e != nil {
				return e
			}
		}
		if priorClaim != nil {
			return priorClaim(tx, id)
		}
		return nil
	}
	claim := a.queuedClaim(ctx, conv, m.claim)
	if m.organizationBatch != nil {
		if jobKey != "" || binding != nil {
			return ConvSent{}, errors.New("topic inverse cannot carry a request or receiver")
		}
		return m.organizationBatch.stage(a, copies, local, claim)
	}
	if err := a.storeConvOutbox(ctx, copies, local, claim, jobKey, m.beforeStore, binding); err != nil {
		return ConvSent{}, err
	}
	receiverStored = true
	if m.stored != nil {
		m.stored()
	}
	if queuedSend(ctx) {
		return a.queuedConv(ctx, copies, local.ID, lid), nil
	}
	if binding != nil && binding.setup != nil {
		if _, e := a.deliver(ctx, binding.setup.env, nil); e != nil && !retryable(e) {
			return ConvSent{}, e
		}
	}
	defer notifyDaemon(a.home)
	sent := ConvSent{LID: lid, State: protocol.StateDelivered}
	if len(copies) > 0 {
		sent.ID = copies[0].env.ID
	} else {
		sent.ID = local.ID
	}
	var queued []envelope.Envelope
	for _, c := range copies {
		if c.state == stateQueued {
			queued = append(queued, c.env)
		}
	}
	results, errs := a.deliverEach(ctx, queued)
	for _, c := range copies {
		cp := ConvCopy{ID: c.env.ID, To: c.in.To, State: c.state, Detail: c.why}
		if c.state == stateQueued {
			res, err := results[0], errs[0]
			results, errs = results[1:], errs[1:]
			switch {
			case err == nil:
				cp.State, cp.Detail = res.State, res.Detail
			case retryable(err):
				cp.Detail = sendErrorDetail(err)
			default:
				cp.State, cp.Detail = stateFailed, sendErrorDetail(err)
			}
		}
		sent.Copies = append(sent.Copies, cp)
		if rank(cp.State) < rank(sent.State) {
			sent.State, sent.Detail = cp.State, cp.Detail
		}
	}
	return sent, nil
}

// rank orders copy states from least to most advanced.
func rank(state string) int {
	switch state {
	case stateFailed:
		return 0
	case stateConvWaiting:
		return 1
	case stateQueued:
		return 2
	case protocol.StateCustody:
		return 3
	}
	return 4 // delivered, or a later state
}

// personSendable reports whether the person on the device at address is
// pinned and not frozen (and, if roster is given, still that roster).
func (a *Agent) personSendable(address, roster string) bool {
	p, ok, err := a.store.personByAddress(address)
	return err == nil && ok && (p.info.State == personPinned || p.info.State == personSelf) && (roster == "" || p.info.Roster == roster)
}

// refreshRecipientPerson brings the person pinned for the device at address
// up to the Hub's current roster, once per person in done.
func (a *Agent) refreshRecipientPerson(ctx context.Context, address string, done map[string]error) error {
	p, pinned, err := a.store.personByAddress(address)
	if err != nil || !pinned {
		return err // not pinned: personSendable refuses it
	}
	err, seen := done[p.info.Person]
	if !seen {
		_, err = a.refreshPerson(ctx, p.info.Person, false)
		done[p.info.Person] = err
	}
	return err
}

// releaseConv queues waiting conversation messages whose recipient can now
// read them; the sync's outbox flush sends them. Agent outputs that may no
// longer go out are held back first.
func (a *Agent) releaseConv(ctx context.Context, feats []string) {
	if _, err := a.holdEndedOutputs(""); err != nil {
		a.Logf("agent outputs: %v", err)
		return
	}
	waiting, err := a.store.convWaiting()
	if err != nil || len(waiting) == 0 {
		return
	}
	checked := map[string]bool{}
	refreshed := map[string]error{} // each recipient's person, read fresh once per pass
	suspended := a.store.suspendedDevices()
	for id, w := range waiting {
		to := w.to
		if suspended[to] {
			// The relay serves that device nothing until it updates: no
			// profile is read for it on every push. The list naming it
			// current again releases what it can read then.
			continue
		}
		// What deliver will need of the reader: the one list both decide by
		// (copyneeds.go), so nothing released is parked again at handover.
		n, err := copyNeedsOf(a.store.db, id, w.v)
		if err != nil {
			a.Logf("conversation message %s: %v", id, err)
			continue
		}
		cacheKey := n.cacheKey(to)
		ok, seen := checked[cacheKey]
		if !seen {
			key, _, found, err := a.store.peer(to)
			switch {
			case err != nil || !found:
			// Own-device records and a device thread's copies (its assistant
			// reactions, version 1 progress, deletions) have no person gate:
			// only what the reader's signed capabilities read.
			case w.conv == "",
				w.required == protocol.CapModelSync || w.required == protocol.CapModelSyncV2 || w.required == protocol.CapReadSync || w.required == protocol.CapReadSyncV2 || w.required == protocol.CapOwnSyncV2 || w.required == protocol.CapOwnSyncV3 || w.required == protocol.CapDirectTopicSync || w.required == protocol.CapTopicStateSync || w.required == protocol.CapTopicStateSyncV2 || w.required == protocol.CapReminderSync || w.required == protocol.CapReminderSyncV2 || w.required == protocol.CapReminderSyncV3,
				w.required == protocol.CapProgress:
				ok = a.readerCheck(ctx, to, key, n) == nil
			default:
				ok, _, _ = a.convSupport(ctx, to, key, feats)
				if ok && w.sub == envelope.SubDriveSpace {
					ok, _ = a.capSupport(ctx, to, key, feats, protocol.CapDriveSpace)
				}
				if ok {
					ok = a.readerCheck(ctx, to, key, n) == nil
				}
				if ok && n.room && (w.human || w.pid != "") { // a guest's group copy, as groupGuestDeliveryGate hands it over
					if members, e := a.dmMembers(w.conv); e == nil && members.group != nil {
						guest := w.human
						if !guest {
							if p, e := a.Participation(w.pid); e == nil {
								guest = p.Role == protocol.RoleHuman
							}
						}
						if guest {
							ok = a.requireParticipationCaps(ctx, key, protocol.CapGroupHumanParticipation) == nil
						}
					}
				}
				// Support alone is not enough: the roster pinned when the copy
				// was made may list a device its person removed since (the Hub
				// revokes only linked devices, so an invite-joined one still
				// answers), and the profile just read may have frozen the
				// person, who then gets nothing. The person's current roster
				// decides; without it, nothing is released.
				if ok {
					ok = a.refreshRecipientPerson(ctx, to, refreshed) == nil
				}
				ok = ok && a.personSendable(to, "")
			}
			checked[cacheKey] = ok
		}
		if ok {
			if err := a.store.releaseWaiting(id); err != nil {
				a.Logf("conversation message %s: %v", id, err)
			}
		}
	}
}

// retryProof looks again at one page of messages held for conversation
// proof, continuing the look under way (heldLook), and reports whether more
// follow. Messages still without proof stay held, in place.
func (a *Agent) retryProof(ctx context.Context) (more bool) {
	if err := a.recoverOrganizationGrantProof(); err != nil {
		a.Logf("recovering organization grant proof: %v", err)
		a.convWork.due(convRetryMore)
		return false
	}
	if err := a.recoverErasedDeviceHistory(); err != nil {
		a.Logf("recovering erased native history: %v", err)
		a.convWork.due(convRetryMore)
		return false
	}
	if err := a.recoverInvalidLifecycleHistory(); err != nil {
		a.Logf("recovering held lifecycle history: %v", err)
		a.convWork.due(convRetryMore)
		return false
	}
	if err := a.recoverInvalidGroupHistory(); err != nil {
		a.Logf("recovering held group history: %v", err)
		a.convWork.due(convRetryMore)
		return false
	}
	a.convWork.mu.Lock()
	look := a.heldLookNow()
	a.convWork.mu.Unlock()
	envs, next, err := a.store.heldAfter(reasonProof, look.pos(), proofPage)
	if err != nil {
		a.Logf("held conversation messages: %v", err)
		return false
	}
	again := false // this page is looked at again: the look keeps its place
	defer func() {
		if again {
			return
		}
		a.convWork.mu.Lock()
		defer a.convWork.mu.Unlock()
		l := a.heldLookNow() // with any evidence noted meanwhile
		switch {
		case more:
			l.At, l.ID = next.at, next.id
		case l.Again:
			l, more = heldLook{}, true // evidence came during this look: another from the first row
		default:
			l = heldLook{} // the end: the next look starts from the first row
		}
		a.setHeldLook(l)
	}()
	more = len(envs) == proofPage
	for _, env := range envs {
		key, checked, err := a.recheckHeld(ctx, env, nil)
		if !checked {
			continue
		}
		if err != nil && transient(err) {
			// A transient failure: this page is looked at again
			// after the transient retry wait (1 s doubling to 45 s), not only
			// when other evidence comes. Any other failure keeps only this
			// row held, in place.
			again = true
			a.convWork.due(convRetryMore)
			a.retrySendSoon(err)
			return false
		} else if key != "" && a.store.heldCopiesFreed(env.ID) {
			// Its record left the quarantine: its copies are checked next (a
			// duplicate of what is stored is acknowledged), not on other evidence.
			a.convWork.due(convRetry)
			if a.kick != nil {
				a.kick()
			}
		}
	}
	return more
}

// recheckHeld admits env, held for proof, again with every usual check: one
// row of retryProof. It is not looked at (checked false) while a recovery
// still guards it, while it is a copy of a row still held, once it left the
// quarantine, or when only, if set, does not pick its opened content.
func (a *Agent) recheckHeld(ctx context.Context, env envelope.Envelope, only func(envelope.Inner) bool) (key string, checked bool, err error) {
	if err := historyRecoveryCheck(a.store.db, env.From, env.ID); err != nil {
		return "", false, nil
	}
	if err := statusRecoveryCheck(a.store.db, env.From, env.ID); err != nil {
		return "", false, nil
	}
	sender, _, found, err := a.store.peer(env.From)
	if err != nil || !found {
		return "", false, nil
	}
	in, err := envelope.Open(env, a.id, a.Address, sender)
	if err != nil || (in.V != envelope.Version2 && in.V != envelope.Version3) {
		return "", false, nil
	}
	if only != nil && !only(in) {
		return "", false, nil
	}
	// One check per re-sent record: a copy of a row still held waits for it.
	key = heldCopyKey(env, in, sender)
	if key != "" {
		if of, err := a.store.settleHeld(env.ID, env.From, key); err != nil || of != "" {
			return "", false, nil
		}
	}
	if in.Sub == envelope.SubStatus && in.Conv != "" && statusSenderCheck(a.store.db, sender) != nil {
		return "", false, nil
	}
	admit := a.admitConv
	if in.V == envelope.Version3 {
		admit = a.admitControl
	}
	retryCtx := ctx
	var relay bool
	if err := a.store.db.QueryRow(`SELECT relay_ingress FROM quarantine WHERE id=?`, env.ID).Scan(&relay); err != nil {
		return "", false, nil
	}
	if relay {
		retryCtx = withRelayIngress(ctx, env.ID)
	}
	return key, true, admit(retryCtx, env, in, sender, true)
}

// holdForPerson holds a message for a person problem: a frozen person as a
// conflict; a person record missing, unverifiable or refused by the Hub (a
// 4xx answer) as pending proof. A transient failure to ask the Hub (out of
// reach, busy, or refusing this build until it is updated) is returned
// instead, so the message is delivered again.
func holdForPerson(err error, hold func(string, string) error) error {
	var he *HubError
	switch {
	case errors.Is(err, errChainWaits):
		return hold(reasonProof, err.Error())
	case errors.Is(err, errPersonClaimFrozen):
		return hold(reasonProof, err.Error()) // looked at again once the claim settles (MEL-747)
	case errors.Is(err, errPersonConflict):
		return hold(reasonConflict, err.Error())
	case errors.Is(err, ErrNoPerson), errors.Is(err, errPersonRecord), errors.As(err, &he) && !transient(err):
		return hold(reasonProof, err.Error())
	}
	return err
}

// errChainWaits: a message's admission needs a person's roster, and the relay
// did not answer in time. Nothing was decided about the message: it waits as
// held evidence and is looked at again.
var errChainWaits = errors.New("waiting for a member's roster")

const (
	// admitChainBudget bounds what a received message waits for rosters.
	// Messages are admitted on the one goroutine reading the push stream, so a
	// request waited on here also holds every later message and ping.
	admitChainBudget = 3 * time.Second
	// A roster that did not come is asked for again after 1 s, doubling while
	// it keeps failing (the owner's retry rule, AGENTS.md "No polling").
	chainWaitFirst = time.Second
	chainWaitMax   = 45 * time.Second
)

type chainWait struct {
	until  time.Time
	delay  time.Duration
	timer  *time.Timer
	serial uint64
	run    uint64
}

func (a *Agent) chainWaiting(person string) bool {
	r := &a.sendRetry
	r.Lock()
	defer r.Unlock()
	wait := r.readers[person]
	return wait.run == r.run && time.Now().Before(wait.until)
}

// readerAsks names the retry for what the stream's reader itself waits
// for: a request outside refreshAdmitting that ran out of the reader's budget.
// No person has an empty id.
const readerAsks = ""

// readerWaits sets the next look after the reader gave up on the relay. Until
// then a received message that needs the relay waits held at once, so a stalled
// relay costs the stream the budget once per retry, not once per message.
func (a *Agent) readerWaits() {
	if a.chainWaiting(readerAsks) {
		return // the look that ends this wait is set
	}
	a.retryReader(readerAsks)
}

func (a *Agent) retryReader(person string) uint64 {
	r := &a.sendRetry
	r.Lock()
	defer r.Unlock()
	if r.closed {
		return 0
	}
	previous := r.readers[person]
	delay := chainWaitFirst
	if previous.run == r.run && previous.delay != 0 {
		delay = min(2*previous.delay, chainWaitMax)
	}
	if previous.timer != nil {
		previous.timer.Stop()
	}
	r.readerSerial++
	serial := r.readerSerial
	if r.readers == nil {
		r.readers = map[string]chainWait{}
	}
	wait := chainWait{until: time.Now().Add(delay), delay: delay, serial: serial, run: r.run}
	if r.running {
		wait.timer = time.AfterFunc(delay, func() { a.readerFired(person, serial) })
	}
	r.readers[person] = wait
	return serial
}

func (a *Agent) readerFired(person string, serial uint64) {
	if a.readerFiring != nil {
		a.readerFiring(person, serial)
	}
	r := &a.sendRetry
	r.Lock()
	defer r.Unlock()
	wait, found := r.readers[person]
	if !found || !r.running || r.closed || wait.run != r.run || wait.serial != serial || wait.timer == nil {
		return
	}
	wait.timer = nil
	r.readers[person] = wait
	// Due belongs to the owned callback too, not merely to a validated kick.
	a.convWork.due(convPersons | convRetry)
	a.kickRunLocked(wait.run)
}

// chainAnswered reports whether a message may have been waiting for person.
func (a *Agent) chainAnswered(person string) bool {
	r := &a.sendRetry
	r.Lock()
	defer r.Unlock()
	wait, found := r.readers[person]
	if wait.timer != nil {
		wait.timer.Stop()
	}
	delete(r.readers, person)
	return found && wait.run == r.run
}

// refreshAdmitting is refreshPerson for a received message and each of persons:
// together, and within admitChainBudget. A roster the relay does not deliver in
// time makes the message wait held rather than stop the stream. While a person's
// roster keeps failing, later messages wait without asking again, so a stalled
// relay costs the stream the budget once per retry, not once per message. The
// answer still comes from the relay for every message otherwise: a message
// posted after a roster step is checked against that step.
func (a *Agent) refreshAdmitting(ctx context.Context, persons []string) []error {
	errs := make([]error, len(persons))
	if readerBudgetSpent(ctx) { // nothing left to ask with, and no person's failure
		a.readerWaits()
		for i := range errs {
			errs[i] = errChainWaits
		}
		return errs
	}
	bounded, cancel := context.WithTimeout(ctx, admitChainBudget)
	defer cancel()
	var wg sync.WaitGroup
	for i, person := range persons {
		if a.chainWaiting(person) {
			errs[i] = errChainWaits
			continue
		}
		wg.Go(func() {
			_, err := a.refreshPerson(bounded, person, false)
			if err != nil && ctx.Err() == nil && transient(err) {
				a.retryReader(person)
				err = errChainWaits
			}
			errs[i] = err
		})
	}
	wg.Wait()
	return errs
}

func groupMemberPersons(members []protocol.GroupMember) []string {
	persons := make([]string, 0, len(members))
	for _, m := range members {
		persons = append(persons, m.Person)
	}
	return persons
}

// holdForMember is holdForPerson for a group member's person record that a
// group message's admission refreshed: another member's frozen record is no
// conflict of this sender's, so the message waits for proof instead.
func holdForMember(err error, sender bool, hold func(string, string) error) error {
	if !sender && errors.Is(err, errPersonConflict) {
		return hold(reasonProof, frozenMemberWhy)
	}
	return holdForPerson(err, hold)
}

// frozenRecordWaits keeps a message that failed only because a person
// record it names is frozen here as an email claim (errPersonClaimFrozen)
// waiting for proof: it is looked at again once that claim settles
// (MEL-747), never refused for good; a conflicting step still refuses it.
// Admission verifies everything again then.
func frozenRecordWaits(reason, why string) (string, string) {
	if reason == reasonInvalid && why == errPersonClaimFrozen.Error() {
		return reasonProof, frozenMemberWhy
	}
	return reason, why
}

const frozenMemberWhy = "group: a member's person record is frozen here"

var errSenderRevoked = errors.New("sender permanently removed from this workspace")

// admitConv admits a verified version 2 message, or holds it (quarantine)
// with the reason it cannot be admitted yet. fromQuarantine: env is held
// already, and is released when admitted.
func (a *Agent) admitConv(ctx context.Context, env envelope.Envelope, in envelope.Inner, sender identity.Public, fromQuarantine bool) error {
	hold := func(reason, why string) error {
		reason, why = frozenRecordWaits(reason, why)
		return a.holdOpened(ctx, "conversation message", env, in, sender, reason, why)
	}
	allowed, err := a.revokedIngressAllowed(ctx, env, in, sender)
	if err != nil {
		return err
	}
	if !allowed {
		return hold(reasonInvalid, errSenderRevoked.Error())
	}
	personErr := func(err error) error { return holdForPerson(err, hold) }
	if in.Sub == envelope.SubHistoryArchive {
		return a.admitHistoryArchive(ctx, env, in, sender, fromQuarantine, hold)
	}
	if in.Sub == envelope.SubModelSync {
		return a.admitModelSync(ctx, env, in, sender, fromQuarantine, hold)
	}
	if in.Sub == envelope.SubTopicSync {
		return a.admitTopicSync(ctx, env, in, sender, fromQuarantine, hold)
	}
	if in.Sub == envelope.SubDirectTopicSync {
		return a.admitDirectTopicSync(ctx, env, in, sender, fromQuarantine, hold)
	}
	if in.Sub == envelope.SubReminderSync {
		return a.admitReminderSync(ctx, env, in, sender, fromQuarantine, hold)
	}
	if in.Sub == envelope.SubBlockSync {
		return a.admitBlockSync(ctx, env, in, sender, fromQuarantine, hold)
	}
	if in.Sub == envelope.SubTopicStateSync {
		return a.admitTopicStateSync(ctx, env, in, sender, fromQuarantine, hold)
	}
	if in.Sub == envelope.SubDeviceHistory {
		return a.admitDeviceHistory(ctx, env, in, sender, fromQuarantine, hold)
	}
	if in.Sub == envelope.SubDeviceFile {
		return a.admitDeviceFile(ctx, env, in, sender, fromQuarantine, hold)
	}
	if in.Sub == envelope.SubInvitationSync {
		return a.admitInvitationSync(ctx, env, in, sender, fromQuarantine, hold)
	}
	if in.Sub == envelope.SubReadSync {
		return a.admitReadSync(ctx, env, in, sender, fromQuarantine, hold)
	}
	root, err := protocol.ParseConvRoot(in.Root)
	if err != nil || root.ID() != in.Conv {
		return hold(reasonInvalid, "its conversation root does not match the conversation")
	}
	if env.Attn && env.Chan != protocol.NotifyChannel(in.Conv, a.id.Public(a.Address).Fingerprint()) {
		// Only a hint for the Hub's alerts; nothing here routes by it.
		a.Logf("conversation message %s from %s: its notification channel is not this conversation's", env.ID, env.From)
	}
	me, ok, err := a.store.selfPerson(a.Address)
	if err != nil {
		return err
	}
	if !ok {
		return hold(reasonInvalid, "this installation has no person")
	}
	sp, err := a.personOfKey(ctx, env.From, sender)
	if err != nil {
		return personErr(err)
	}
	// Before any direct admission (guest events and external participation
	// included): a blocked person's direct messages are held quietly.
	if root.Kind != protocol.ConvKindGroup && sp.info.Person != "" && sp.info.Person != me.info.Person {
		if blocked, e := personBlocked(a.store.db, me.info.Person, sp.info.Person); e != nil {
			return e
		} else if blocked {
			return a.holdBlocked(ctx, env, in, sender, "conversation message")
		}
	}
	if in.Sub == envelope.SubRootSync {
		return a.admitRootSync(ctx, env, in, root, sender, sp, fromQuarantine, hold)
	}
	if in.Sub == envelope.SubGroupWithdrawal {
		return a.admitGroupWithdrawalCarrier(ctx, env, in, root, sender, fromQuarantine, hold)
	}
	if in.Sub == envelope.SubGroupInvite || in.Sub == envelope.SubGroupConsent {
		return a.admitGroupLifecycle(ctx, env, in, root, sender, fromQuarantine, hold)
	}
	if in.Sub == envelope.SubGroupProof || in.Sub == envelope.SubGroupContext {
		return a.admitGroupCarrier(ctx, env, in, root, sender, fromQuarantine, hold)
	}
	if root.Kind == protocol.ConvKindGroup && roomGroupTurn(in) { // a person guest's turn: its PID names its author, not an agent
		return a.admitGroupTurn(ctx, env, in, root, me, sp, sender, fromQuarantine, hold)
	}
	if in.Sub == envelope.SubEvent && in.Human != nil {
		if err := a.receiveGuestParentProof(ctx, in); err != nil {
			return hold(reasonProof, err.Error())
		}
		if root.Kind == protocol.ConvKindGroup {
			if handled, e := a.admitGroupVisitorInvite(ctx, env, in, root, me, sp, sender, fromQuarantine, hold); handled {
				return e
			}
		}
		if handled, e := a.admitExternalParticipation(ctx, env, in, root, me, sp, sender, fromQuarantine, hold); handled {
			return e
		}
		return hold(reasonInvalid, "derived guest event has no exact participation")
	}
	if root.Kind == protocol.ConvKindGroup && in.PID != "" && in.Human != nil {
		derived := false
		if p, e := a.Participation(in.PID); e == nil {
			derived = guestAgentAudience(in.Human, p) && p.Claimable()
		}
		for _, e := range in.Human.Proof {
			if e.Role == protocol.RoleHuman && !envelope.ProactiveAgent(in) && !derived {
				return hold(reasonInvalid, "group human guest execution audience is not enabled")
			}
		}
		return a.admitHumanTurn(ctx, env, in, root, sp, sender, fromQuarantine, hold)
	}
	if root.Kind == protocol.ConvKindGroup && in.PID != "" {
		if handled, e := a.admitGroupVisitorInvite(ctx, env, in, root, me, sp, sender, fromQuarantine, hold); handled {
			return e
		}
		if handled, e := a.admitExternalParticipation(ctx, env, in, root, me, sp, sender, fromQuarantine, hold); handled {
			return e
		}
	}
	if root.Kind == protocol.ConvKindGroup {
		return a.admitGroupTurn(ctx, env, in, root, me, sp, sender, fromQuarantine, hold)
	}
	if in.Human != nil {
		return a.admitHumanTurn(ctx, env, in, root, sp, sender, fromQuarantine, hold)
	}
	if handled, err := a.admitExternalParticipation(ctx, env, in, root, me, sp, sender, fromQuarantine, hold); handled {
		return err
	}
	if r, member := root.Member(me.info.Person); !member {
		return hold(reasonInvalid, "this installation's person is not a member")
	} else if ok, err := a.boundIn(ctx, me.info.Person, r); err != nil {
		return personErr(err)
	} else if !ok {
		return hold(reasonInvalid, "the root binds this person to a roster step it never had")
	}
	if r, member := root.Member(sp.info.Person); !member {
		return hold(reasonInvalid, "the sender is not a member of this conversation")
	} else if ok, err := a.boundIn(ctx, sp.info.Person, r); err != nil {
		return personErr(err)
	} else if !ok {
		return hold(reasonInvalid, "the root binds the sender's person to a roster step its chain does not have")
	}
	if (in.Sub == envelope.SubHistory || in.Sub == envelope.SubFile) && sp.info.Person != me.info.Person {
		return hold(reasonInvalid, "history and its files come only from a device of this installation's own person")
	}
	if _, _, found, err := a.store.conversation(in.Conv); err != nil {
		return err
	} else if !found {
		// Any member device may bring the root; it must verify under the
		// creator device's key as its person's chain lists it at the step
		// the root names.
		if err := a.verifyRoot(ctx, root, sp); errors.Is(err, errRootInvalid) {
			return hold(reasonInvalid, err.Error())
		} else if err != nil {
			return personErr(err)
		}
		// Every member pinned, bound as the root says: a root another
		// device of this person brought may name someone never seen here.
		for _, m := range root.Members {
			if ok, err := a.boundIn(ctx, m.Person, m.Roster); err != nil {
				return personErr(err)
			} else if !ok {
				return hold(reasonInvalid, "the root binds a member to a roster step its chain does not have")
			}
		}
		peer := root.Members[0].Person
		if peer == me.info.Person {
			peer = root.Members[1].Person
		}
		if err := a.store.addConversation(root, in.Root, peer); err != nil {
			return err
		}
	}
	switch in.Sub {
	case envelope.SubHistory:
		return a.admitHistory(ctx, env, in, root, hold, fromQuarantine)
	case envelope.SubFile:
		return a.admitFile(env, in, fromQuarantine, hold)
	case envelope.SubDriveSpace: // the conversation's Drive space record (drivespace_wire.go): applied under the sender's person, stored quietly
		return a.admitDriveControl(ctx, env, in, sender, fromQuarantine)
	}
	if reason, err := a.checkConversationAgent(in, sender, false); err != nil {
		if reason != "" {
			return hold(reason, err.Error())
		}
		return err
	}
	if in.ReplyTo != "" { // a reply may name only a message of its own conversation
		c, err := a.store.convOf(in.ReplyTo)
		if err != nil {
			return err
		}
		if known, err := a.store.knownMessage(in.ReplyTo); err != nil {
			return err
		} else if known && c != in.Conv {
			same, e := sameLogicalDMIn(a.store.db, c, in.Conv)
			if e != nil {
				return e
			}
			if !same || in.Kind != envelope.KindMessage || in.Sub != "" || in.PID != "" || in.Target != nil || envelope.AgentOrigin(in.Origin) {
				return hold(reasonInvalid, "it replies to a message outside its conversation")
			}
		}
	}
	var also func(*sql.Tx) error
	if in.Sub == envelope.SubEvent { // a participation record, stored with its message or not at all
		ev, err := checkParticipationEvent(in, sender.Fingerprint(), sender.SignKey)
		if err != nil {
			return hold(reasonInvalid, err.Error())
		}
		if err := a.scopeMatchesInvite(ev); err != nil {
			return hold(reasonInvalid, err.Error())
		}
		raw := []byte(in.Body)
		also = func(tx *sql.Tx) error { return insertParticipationEvent(tx, ev, raw) }
	}
	if envelope.TopicOrganization(in.TopicEvent) {
		if reason, err := a.topicOrganizationAdmission(a.store.db, in, sender.Address, sender.Fingerprint(), false); err != nil {
			return hold(reason, err.Error())
		}
		also = func(tx *sql.Tx) error {
			_, err := a.topicOrganizationAdmission(tx, in, sender.Address, sender.Fingerprint(), false)
			return err
		}
	}
	now, event := time.Now(), also
	forward := a.forwardStale(me, in, sender.Fingerprint(), in.Root) // for this person's devices its sender did not know
	also = func(tx *sql.Tx) error {                                  // with the message, or not at all
		// A revocation recorded since the checks above (while a page was
		// prepared) refuses it here, as at the start of admission.
		if !relayIngress(ctx, env.ID) || !retainedRelayOrdinary(in) {
			if revoked, e := revokedDeviceKnown(tx, sender.Address, sender.Fingerprint()); e != nil {
				return e
			} else if revoked {
				return errSenderRevoked
			}
		}
		if event != nil {
			if err := event(tx); err != nil {
				return err
			}
		}
		if in.PID != "" && in.Sub == "" && !envelope.AgentTopicOrganization(in) {
			members, e := membersIn(tx, in.Conv)
			if e != nil {
				return e
			}
			p, e := participationIn(tx, in.Conv, in.PID, members, a.Address)
			if e != nil {
				return e
			}
			if e = checkParticipationTopic(tx, p.Topic, in); e != nil {
				return e
			}
		}
		if err := saveSharedTopicMetadata(tx, in, sender.Fingerprint()); err != nil {
			return err
		}
		if err := insertCopies(tx, forward); err != nil {
			return err
		}
		if sp.info.Person == me.info.Person {
			// This person's own message, from another of its devices: never an
			// alert, and a turn of theirs answers what was held for them
			// before it was written there.
			return turnClosesHeld(tx, in, in.TS*1000)
		}
		return queueAlert(tx, in, sender.Fingerprint(), now)
	}
	state := ""
	if in.Kind == envelope.KindQuestion || in.Kind == envelope.KindTask {
		switch t := in.Target; {
		case in.PID == "":
			state = stateConvHeld // for the person: nothing runs it
		case !in.Replica && t != nil && t.Address == a.Address && t.Fingerprint == a.id.Public(a.Address).Fingerprint():
			state = stateAgentWaiting // for this device's agent: the worker decides when it may run (agentjob.go)
		default:
			// A request to another device's agent: history here.
		}
	}
	settle := func(res string, err error) error {
		if errors.Is(err, ErrSharedTopicTitleConflict) || errors.Is(err, errTooManyEvents) {
			return hold(reasonInvalid, err.Error())
		}
		if errors.Is(err, errSenderRevoked) {
			return hold(reasonInvalid, errSenderRevoked.Error())
		}
		if err != nil {
			return err
		}
		if res == admitConflict {
			return hold(reasonDuplicate, "a message with the same key and logical id but other content is stored")
		}
		if res != admitted {
			return nil
		}
		a.convWork.due(convHistory)
		a.retryHeldFor(in)
		a.kickNow()
		if in.Sub == envelope.SubEvent {
			a.convWork.due(convRetry)
			a.kickNow()
			a.consentAway(ctx, in.PID) // an invite of this person's own agent, hosted here
		}
		if waitedOnKind(in.Kind) {
			a.wakeWorkerNow() // a request, or the answer or result its follow-up runs on
		} else {
			a.wakeWorker() // an event or message that may let one run or stop
		}
		if statusDue(state, in.Kind) != 0 {
			a.wakeStatus() // its requester hears it waits here (stored with it)
		}
		a.wakeAlerts()
		if len(forward) > 0 {
			a.kickNow() // the stream's worker sends them now, not at the next ping
		}
		if len(in.Attachments) > 0 {
			a.convWork.due(convFetch) // keep its files here (historyfiles.go)
			a.kickNow()
		}
		return nil
	}
	if p := receivingPage(ctx); p != nil { // stored with its page, settled after (receivepage.go)
		p.stage(in, func(tx *sql.Tx, st txStmts) (string, bool, error) {
			return addConvInboxTx(tx, st, in, sender.Fingerprint(), state, fromQuarantine, also)
		}, settle)
		return nil
	}
	return settle(a.store.addConvInbox(in, sender.Fingerprint(), state, fromQuarantine, also))
}

// retryHeldFor looks again at messages held for proof when request in has
// come, as the browser engine does: its executor tells the request's state
// to every member device (directly, or as history through another), and a
// status that came first is held (controls.go) until its request is here.
// Nothing else would look again before other evidence came (a members
// push), and until then the request would read as having no word from its
// executor. Nothing held: nothing to look at.
func (a *Agent) retryHeldFor(in envelope.Inner) {
	if in.Sub != "" || in.Kind != envelope.KindQuestion && in.Kind != envelope.KindTask {
		return
	}
	if held, err := a.store.heldForProof(); err != nil {
		a.Logf("held messages: %v", err)
	} else if held {
		a.convWork.due(convRetry)
	}
}

// boundIn reports whether hash, the roster step a root binds person to, is
// in person's pinned chain, fetching newer steps once if it is not.
//
// Admitting a relay delivery, on the one goroutine reading the stream, the asking
// is refreshAdmitting's: a step the relay does not deliver in time makes the
// message wait held (admissionFailed), not everything behind it.
func (a *Agent) boundIn(ctx context.Context, person, hash string) (bool, error) {
	if a.store.inChain(person, hash) {
		return true, nil
	}
	var err error
	if ctx.Value(relayIngressKey{}) != nil {
		err = a.refreshAdmitting(ctx, []string{person})[0]
	} else {
		_, err = a.refreshPerson(ctx, person, false)
	}
	if err != nil {
		return false, err
	}
	return a.store.inChain(person, hash), nil
}

// verifyRoot checks root under its creator device's key, as the creator
// person's pinned chain lists that device at the step the root names; the
// creator person is pinned first if needed (sender is the device that
// brought the root, pinned already).
func (a *Agent) verifyRoot(ctx context.Context, root protocol.ConvRoot, sender personRow) error {
	c := root.Creator
	if sender.info.Person != c.Person {
		if _, ok, err := a.store.personByID(c.Person); err != nil {
			return err
		} else if !ok {
			key, err := a.sendKey(ctx, c.Address)
			if err != nil {
				return err
			}
			if _, err := a.personOfKey(ctx, c.Address, key); err != nil {
				return err
			}
		}
	}
	if ok, err := a.boundIn(ctx, c.Person, c.Roster); err != nil {
		return err
	} else if !ok {
		return fmt.Errorf("%w: the root's creator step is not in its person's chain", errRootInvalid)
	}
	step, _, err := a.store.chainStep(c.Person, c.Roster)
	if err != nil {
		return err
	}
	dev, ok := step.Device(c.Fingerprint)
	if !ok || dev.Address != c.Address {
		return fmt.Errorf("%w: the root's creator device is not in that step", errRootInvalid)
	}
	if err := root.Verify(dev.SignKey); err != nil {
		return fmt.Errorf("%w: %v", errRootInvalid, err)
	}
	return nil
}

// errRootInvalid means a conversation root does not verify.
var errRootInvalid = errors.New("conversation root invalid")

// sentElsewhere reports whether id names no message sent from this device
// but a conversation message received here from another device of this
// person: views show it as sent (Dir "out", Via), and it is stored here as
// received.
func (a *Agent) sentElsewhere(id string) (bool, error) {
	var direct bool
	if err := a.store.db.QueryRow(`SELECT EXISTS(SELECT 1 FROM device_history_rows h JOIN inbox i ON i.id=h.id WHERE h.storage='in' AND h.id=? AND h.direction='out' AND i.replica=1 AND i.via IS NOT NULL AND NOT EXISTS(SELECT 1 FROM outbox WHERE id=h.id))`, id).Scan(&direct); err != nil {
		return false, err
	}
	if direct {
		return true, nil
	}
	var sent int
	var sender string
	if err := a.store.db.QueryRow(`SELECT (SELECT count(*) FROM outbox WHERE id = ?),
		coalesce((SELECT sender FROM inbox WHERE id = ? AND local = 0 AND conv IS NOT NULL), '')`, id, id).Scan(&sent, &sender); err != nil {
		return false, err
	}
	return sent == 0 && sender != "" && a.ownDevices()[sender], nil
}

// ownDevices names every device of this installation's person, in any
// step of its pinned chain.
func (a *Agent) ownDevices() map[string]bool {
	own := map[string]bool{}
	me, ok, err := a.store.selfPerson(a.Address)
	if err != nil || !ok {
		return own
	}
	rows, err := a.store.db.Query(`SELECT record FROM person_chain WHERE person = ?`, me.info.Person)
	if err != nil {
		return own
	}
	defer rows.Close()
	for rows.Next() {
		var raw string
		var r protocol.PersonRoster
		if rows.Scan(&raw) == nil && json.Unmarshal([]byte(raw), &r) == nil {
			for _, d := range r.Devices {
				own[d.Address] = true
			}
		}
	}
	return own
}

// Background catch-up never holds the spool lock or a core for long: a page's
// size follows what the last page cost, and the next turn rests as long as the
// last one worked. Real sends and the page wait for the same lock and database
// connection; "the next page follows at once" froze the app on 2026-11-04.
const (
	historyPageBudget = 250 * time.Millisecond
	historyPageStart  = 4 // cost is unknown after a start: grows while it stays cheap
	historyRestMax    = 2 * time.Second
	historyRestFloor  = 20 * time.Millisecond // cheaper turns follow at once
	deferredSweepWait = time.Minute           // broad evidence restarts deferred sweeps at most this often
)

func (w *convWork) historyPageLimit() int {
	if n := w.historyLimit.Load(); n > 0 {
		return int(n)
	}
	return historyPageStart
}

// historyFixed records a catch-up page of rows that took took and returns
// what a page costs whatever its size: part of a page (its transaction, scans
// and window) does not shrink with fewer rows, and charging it to the rows
// pinned pages at one row on a slow device. Two pages of different sizes
// separate it: took = fixed + rows*perRow. Until then it is zero.
func (w *convWork) historyFixed(rows int, took time.Duration) time.Duration {
	w.mu.Lock()
	defer w.mu.Unlock()
	if w.historyLastRows > 0 && rows > 0 && rows != w.historyLastRows {
		perRow := max((took-w.historyLastTook)/time.Duration(rows-w.historyLastRows), 0)
		w.historyFixedCost = min(max(took-perRow*time.Duration(rows), 0), took, w.historyLastTook)
	}
	w.historyLastRows, w.historyLastTook = rows, took
	return w.historyFixedCost
}

func nextHistoryLimit(limit int, took time.Duration) int {
	switch {
	case took > historyPageBudget:
		return max(int(int64(limit)*int64(historyPageBudget)/int64(took)), 1)
	case took < historyPageBudget/2:
		return min(limit*2, historyPage)
	}
	return limit
}

// historyRest records a finished history turn and returns the wait before the
// next one. Without a running stream (paced false) nothing would wake it.
func (w *convWork) historyRest(took time.Duration, paced bool) time.Duration {
	w.historyCost.Store(int64(took))
	if !paced || took < historyRestFloor {
		w.historyNotBefore.Store(0)
		return 0
	}
	rest := min(took, historyRestMax)
	w.historyNotBefore.Store(time.Now().Add(rest).UnixNano())
	return rest
}

func (a *Agent) pacedSync() bool {
	a.kickMu.Lock()
	defer a.kickMu.Unlock()
	return a.kick != nil
}

// kickAfter wakes the current run's sync after d, or sooner if an earlier wake is set: the
// turn that wake starts asks again for whatever still waits, so one wake covers every
// waiter and a long wait never hides a short one. The wake belongs to this run: ending
// the run stops it (runs, stopBackgroundPosts).
func (a *Agent) kickAfter(d time.Duration) {
	r := &a.sendRetry
	r.Lock()
	defer r.Unlock()
	at := time.Now().Add(d)
	if !r.running || r.closed || r.pace != nil && !at.Before(r.paceAt) {
		return
	}
	if r.pace != nil {
		r.pace.Stop()
	}
	r.paceSerial++
	serial := r.paceSerial
	r.pace, r.paceAt = time.AfterFunc(d, func() { a.paceFired(serial) }), at
}

// paceFired is one paced timer's call. One replaced or stopped as it fired is no longer
// the wake that is set, and wakes nothing.
func (a *Agent) paceFired(serial uint64) {
	r := &a.sendRetry
	r.Lock()
	own := r.pace != nil && r.paceSerial == serial
	run := r.run
	if own {
		r.pace = nil
	}
	r.Unlock()
	if own {
		if a.paceClaimed != nil {
			a.paceClaimed()
		}
		a.kickRun(run)
	}
}

// restartDeferredHistory forgets where the deferred sweeps are, so they run
// again, at most once a minute: evidence is broad (any held message freed).
// Inside the wait it stays noted and the restart happens when the wait ends.
func (a *Agent) restartDeferredHistory(now time.Time) bool {
	w := &a.convWork
	w.mu.Lock()
	defer w.mu.Unlock()
	if left := deferredSweepWait - now.Sub(w.sweepRestarted); a.pacedSync() && left > 0 {
		w.sweepPending = true
		w.due(convHistory)
		a.kickAfter(left)
		return false
	}
	w.restartSweeps()
	w.sweepPending = false
	w.sweepRestarted = now
	return true
}

// historyTurn is one paced turn of own-device copying: the upkeep records and
// one page of every running history.
func (a *Agent) historyTurn(ctx context.Context) {
	w := &a.convWork
	started := time.Now()
	if wait := time.Unix(0, w.historyNotBefore.Load()).Sub(started); w.historyNotBefore.Load() != 0 && wait > 0 {
		w.due(convHistory)
		a.kickAfter(wait)
		return
	}
	w.mu.Lock()
	pending := w.sweepPending
	w.mu.Unlock()
	if pending {
		a.restartDeferredHistory(started)
	}
	roots, err := a.syncRoots()
	if err != nil {
		a.Logf("copying conversation roots: %v", err)
		a.convWork.due(convHistory)
	}
	reads, readErr := a.syncReadMarks()
	if readErr != nil {
		a.Logf("copying read state: %v", readErr)
		a.convWork.due(convHistory)
	}
	invites, inviteErr := a.syncInvitations()
	if inviteErr != nil {
		a.Logf("copying invitation views: %v", inviteErr)
		a.convWork.due(convHistory)
	}
	titles, titleErr := a.syncTopicTitles()
	if titleErr != nil {
		a.Logf("copying topic titles: %v", titleErr)
		a.convWork.due(convHistory)
	}
	locations, locationErr := a.syncTopicLocations()
	if locationErr != nil {
		a.Logf("copying topic locations: %v", locationErr)
		a.convWork.due(convHistory)
	}
	marks, markErr := a.syncTopicMarks()
	if markErr != nil {
		a.Logf("copying topic marks: %v", markErr)
		a.convWork.due(convHistory)
	}
	reminders, reminderErr := a.syncReminders()
	if reminderErr != nil {
		a.Logf("copying reminders: %v", reminderErr)
		a.convWork.due(convHistory)
	}
	blocks, blockErr := a.syncBlocks()
	if blockErr != nil {
		a.Logf("copying blocks: %v", blockErr)
		a.convWork.due(convHistory)
	}
	placements, placementErr := a.syncDirectTopics()
	if placementErr != nil {
		a.Logf("copying direct topic placements: %v", placementErr)
		a.convWork.due(convHistory)
	}
	models, modelErr := a.syncModelReports()
	if modelErr != nil {
		a.Logf("copying model reports: %v", modelErr)
		a.convWork.due(convHistory)
	}
	more := a.historyStep(ctx)
	direct, directErr := a.syncDeviceHistory()
	if directErr != nil {
		a.Logf("copying direct history: %v", directErr)
	}
	rest := a.convWork.historyRest(time.Since(started), a.pacedSync())
	if roots || reads || invites || titles || locations || marks || reminders || blocks || placements || models || more || direct {
		a.convWork.due(convHistory) // one page per sync; the next follows after its rest
		if rest > 0 {
			a.kickAfter(rest)
		} else {
			a.kickNow()
		}
	}
}
