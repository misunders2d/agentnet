package client

import (
	"context"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/misunders2d/agentnet/internal/protocol"
)

// ownCaps is what a session of this program reads (sorted, as the relay
// requires). Every session of a device advertises the same list: the
// relay takes a device to support only what ALL its live sessions do, so a
// session that said less (link.go's waiting one) would keep senders
// holding controls, Drive records and statuses for it. With the agent
// hint (advertisedCaps) it is at most protocol.MaxAdvertisedCaps long;
// rm1 (protocol.CapRoom) says this program enforces every room reader rule
// (ROOM_V1 §2.1), so what rm1 implies (rcv1 among them) is not listed.
var ownCaps = []string{protocol.CapMentionReaction, protocol.CapProactiveAgent, protocol.CapAgentOrganization, protocol.CapConversationAudience, protocol.CapContinuation, protocol.CapRootSync, protocol.CapControl, protocol.CapControlV2, protocol.CapDriveSpace, protocol.CapDirectTopicSync, protocol.CapEnv2, protocol.CapRequestSteer, protocol.CapGroupInvitationManage, protocol.CapGuestAgent, protocol.CapHistoryArchive, protocol.CapHeadless, protocol.CapGroupHumanParticipation, protocol.CapModelSyncV2, protocol.CapNotify, protocol.CapTopicOrganization, protocol.CapOwnSyncV2, protocol.CapOwnSyncV3, protocol.CapPerson, protocol.CapReadSyncV2, protocol.CapReminderSyncV3, protocol.CapTopicResources, protocol.CapRoom, protocol.CapSendGroup, protocol.CapTopicParticipation, protocol.CapTopicStateSyncV2, protocol.CapSharedTopicTitle} // apx1 and aid1 are implied by rm1; res2 implies res1; ctl3 stays explicit for older senders; ctl4 implies typing1 for new readers while non-agent devices still list typing1 explicitly in advertisedCaps.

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

// advertisedCaps is ownCaps plus protocol.CapAgent while this device runs an
// agent, or explicit protocol.CapTyping otherwise, sorted. Keeping explicit
// ctl3 preserves all older (<= v0.11.30) durable controls; non-agent devices
// keep explicit typing1 too, while agent-bearing hosts rely on ctl4 implying
// typing1 for new senders to fit within protocol.MaxAdvertisedCaps with agent1.
func (a *Agent) advertisedCaps() (caps []string, agent bool) {
	caps = slices.Clone(ownCaps)
	if agent = a.AdvertisesAgent(); agent {
		caps = append(caps, protocol.CapAgent)
	} else {
		caps = append(caps, protocol.CapTyping)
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
