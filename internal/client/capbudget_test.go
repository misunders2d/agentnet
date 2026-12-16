package client

import (
	"encoding/json"
	"slices"
	"strings"
	"testing"

	"github.com/misunders2d/agentnet/internal/identity"
	"github.com/misunders2d/agentnet/internal/protocol"
)

func TestOwnCapabilitySignedByteBudget(t *testing.T) {
	key, err := identity.Generate()
	if err != nil {
		t.Fatal(err)
	}
	caps := append(slices.Clone(ownCaps), protocol.CapAgent)
	slices.Sort(caps)
	record := protocol.CapsRecord{Address: strings.Repeat("a", 32) + "/" + strings.Repeat("b", 32), Session: protocol.NewID(), Caps: caps, TS: 1790000000}
	record.Sign(key.Sign)
	if err := record.ValidateAdvertisement(); err != nil {
		t.Fatal(err)
	}
	raw, err := json.Marshal(record)
	if err != nil {
		t.Fatal(err)
	}
	if len(raw) > 1024 || len(caps) > protocol.MaxAdvertisedCaps || len(caps) > 32 {
		t.Fatalf("caps=%d bytes=%d headroom=%d", len(caps), len(raw), protocol.MaxCaps-len(caps))
	}
	t.Logf("caps=%d signed bytes=%d/1024 headroom=%d", len(caps), len(raw), protocol.MaxCaps-len(caps))
	parsed, err := protocol.ParseCapsRecord(raw)
	if err != nil {
		t.Fatal(err)
	}
	if err = parsed.Verify(key.Public(record.Address).SignKey); err != nil {
		t.Fatal(err)
	}
}

// v01130Reads mirrors v0.11.30 (commit 47f14172) CapsRecord.Reads exactly:
// older senders do not know ctl4, so they require explicit ctl3.
func v01130Reads(c protocol.CapsRecord, name string) bool {
	return c.Has(name) ||
		name == protocol.CapConversationResources && c.Has(protocol.CapTopicResources) ||
		name == protocol.CapTopicStateSync && c.Has(protocol.CapTopicStateSyncV2) ||
		name == protocol.CapReadSync && c.Has(protocol.CapReadSyncV2) ||
		name == protocol.CapTopicContext && c.Has(protocol.CapGuestAgent) ||
		name == protocol.CapRequestFollowup && c.Has(protocol.CapRequestSteer) ||
		name == protocol.CapModelSync && c.Has(protocol.CapModelSyncV2) ||
		name == protocol.CapReminderSync && (c.Has(protocol.CapReminderSyncV2) || c.Has(protocol.CapReminderSyncV3)) ||
		name == protocol.CapReminderSyncV2 && c.Has(protocol.CapReminderSyncV3) ||
		name == protocol.CapGroupInvitationControl && c.Has(protocol.CapGroupInvitationManage) ||
		c.Has(protocol.CapRoom) && slices.Contains(protocol.RoomImplies, name)
}

// TestAdvertisedCapsV01130Compatibility proves both native non-agent devices
// (phone/desktop) and agent-bearing daemons produce valid <=32-name <=1024-byte
// records that preserve every v0.11.30 durable capability (including ctl3) and
// the agent1 hint, with only the documented ephemeral typing1 trade-off for
// old->new agent-bearing hosts.
func TestAdvertisedCapsV01130Compatibility(t *testing.T) {
	w := newWorld(t, "")
	durableV01130 := []string{
		protocol.CapMentionReaction, protocol.CapProactiveAgent, protocol.CapAgentOrganization,
		protocol.CapConversationAudience, protocol.CapContinuation, protocol.CapRootSync,
		protocol.CapControl, protocol.CapDriveSpace, protocol.CapDirectTopicSync,
		protocol.CapEnv2, protocol.CapRequestFollowup, protocol.CapRequestSteer,
		protocol.CapGroupInvitationControl, protocol.CapGroupInvitationManage,
		protocol.CapTopicContext, protocol.CapGuestAgent, protocol.CapHistoryArchive,
		protocol.CapHeadless, protocol.CapGroupHumanParticipation, protocol.CapModelSync,
		protocol.CapModelSyncV2, protocol.CapNotify, protocol.CapTopicOrganization,
		protocol.CapOwnSyncV2, protocol.CapOwnSyncV3, protocol.CapPerson,
		protocol.CapReadSync, protocol.CapReadSyncV2, protocol.CapReminderSync,
		protocol.CapReminderSyncV2, protocol.CapReminderSyncV3, protocol.CapConversationResources,
		protocol.CapTopicResources, protocol.CapRoom, protocol.CapGroup, protocol.CapAgentIdentity,
		protocol.CapExternalParticipation, protocol.CapHumanParticipation, protocol.CapAgentReaction,
		protocol.CapProgress, protocol.CapReplyReceiver, protocol.CapConvClear,
		protocol.CapSendGroup, protocol.CapTopicParticipation, protocol.CapTopicStateSync,
		protocol.CapTopicStateSyncV2, protocol.CapSharedTopicTitle,
	}

	maxAddr := strings.Repeat("a", 32) + "/" + strings.Repeat("b", 32)
	checkRecord := func(t *testing.T, caps []string, wantAgent bool) protocol.CapsRecord {
		t.Helper()
		key, err := identity.Generate()
		if err != nil {
			t.Fatal(err)
		}
		rec := protocol.CapsRecord{Address: maxAddr, Session: protocol.NewID(), Caps: caps, TS: 1790000000}
		rec.Sign(key.Sign)
		if err := rec.ValidateAdvertisement(); err != nil {
			t.Fatalf("ValidateAdvertisement: %v", err)
		}
		raw, err := json.Marshal(rec)
		if err != nil {
			t.Fatal(err)
		}
		if len(rec.Caps) > protocol.MaxAdvertisedCaps || len(raw) > protocol.MaxCapsRecord {
			t.Fatalf("bounds exceeded: caps=%d bytes=%d", len(rec.Caps), len(raw))
		}
		parsed, err := protocol.ParseCapsRecord(raw)
		if err != nil || parsed.Verify(key.Public(maxAddr).SignKey) != nil {
			t.Fatalf("parse/verify failed: %v", err)
		}
		if parsed.Has(protocol.CapAgent) != wantAgent {
			t.Fatalf("CapAgent=%v, want %v", parsed.Has(protocol.CapAgent), wantAgent)
		}
		for _, c := range durableV01130 {
			if !v01130Reads(parsed, c) {
				t.Fatalf("v0.11.30 reader would treat device as missing durable cap %s: %v", c, parsed.Caps)
			}
		}
		if !parsed.Reads(protocol.CapControlV2) || !parsed.Reads(protocol.CapControl) || !parsed.Reads(protocol.CapTyping) {
			t.Fatalf("new reader must read ctl4, ctl3 and typing1: %v", parsed.Caps)
		}
		return parsed
	}

	t.Run("non-agent device", func(t *testing.T) {
		caps, agent := w.bob.advertisedCaps()
		if agent {
			t.Fatal("expected non-agent device")
		}
		parsed := checkRecord(t, caps, false)
		if !v01130Reads(parsed, protocol.CapTyping) {
			t.Fatalf("non-agent device should remain 100%% lossless for v0.11.30 typing1: %v", parsed.Caps)
		}
	})

	t.Run("agent-bearing daemon", func(t *testing.T) {
		if err := w.bob.SetResponder(&Responder{Harness: "claude", Dir: t.TempDir()}); err != nil {
			t.Fatal(err)
		}
		caps, agent := w.bob.advertisedCaps()
		if !agent {
			t.Fatal("expected agent-bearing daemon")
		}
		parsed := checkRecord(t, caps, true)
		if v01130Reads(parsed, protocol.CapTyping) {
			t.Fatal("unexpected: 32-slot agent-bearing daemon cannot also fit explicit typing1 alongside all 30 durable caps + ctl4 + agent1")
		}
	})
}
