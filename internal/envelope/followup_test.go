package envelope

import (
	"encoding/json"
	"strings"
	"testing"

	"github.com/misunders2d/agentnet/internal/protocol"
)

func TestRequestFollowupSignedShape(t *testing.T) {
	alice, bob := newParty(t, "alice/phone"), newParty(t, "bob/desk")
	ref := &FollowupRef{Ref: Ref{ID: protocol.NewID(), Fingerprint: alice.pub.Fingerprint()}}
	in := Inner{V: Version, ID: protocol.NewID(), From: alice.pub.Address, To: bob.pub.Address, TS: 1, Kind: KindTask, Body: "Please write the document in English.", ReplyTo: ref.ID, Followup: ref}
	recipient, _ := bob.pub.Recipient()
	sealed, err := Seal(in, alice.id.Sign, recipient)
	if err != nil {
		t.Fatal(err)
	}
	got, err := Open(sealed, bob.id, bob.pub.Address, alice.pub)
	if err != nil || got.Followup == nil || *got.Followup != *ref {
		t.Fatalf("signed follow-up was lost: %+v %v", got.Followup, err)
	}
	for _, change := range []func(*Inner){
		func(n *Inner) { n.Kind = KindMessage },
		func(n *Inner) { n.Kind, n.Status = KindAnswer, StatusDone },
		func(n *Inner) { n.ReplyTo = "" },
		func(n *Inner) { n.Followup = &FollowupRef{Ref: Ref{ID: n.ID, Fingerprint: ref.Fingerprint}} },
		func(n *Inner) { n.Followup = &FollowupRef{Ref: Ref{ID: ref.ID, Fingerprint: "unknown"}} },
		func(n *Inner) { n.Origin = OriginAgentPrefix + "codex" },
	} {
		bad := in
		change(&bad)
		if err := CheckFollowup(bad); err == nil {
			t.Fatalf("invalid follow-up shape passed: %+v", bad)
		}
	}
	in.Followup, in.Quote = nil, ref.ID
	raw, _ := json.Marshal(in)
	if strings.Contains(string(raw), "followup") || CheckFollowup(in) != nil {
		t.Fatal("ordinary quotation acquired follow-up semantics")
	}
}

// TestRequestFollowupWithDisplayQuote (MEL-905): a human question or task may
// carry both its follow-up binding and a display parent (Quote), sealed and
// opened intact; without a quote its bytes have no quote field, as before.
func TestRequestFollowupWithDisplayQuote(t *testing.T) {
	alice, bob := newParty(t, "alice/phone"), newParty(t, "bob/desk")
	ref := &FollowupRef{Ref: Ref{ID: protocol.NewID(), Fingerprint: alice.pub.Fingerprint()}}
	shown := protocol.NewID()
	recipient, _ := bob.pub.Recipient()
	for _, v := range []int{Version, Version2} {
		for _, kind := range []string{KindQuestion, KindTask} {
			in := Inner{V: v, ID: protocol.NewID(), From: alice.pub.Address, To: bob.pub.Address, TS: 1, Kind: kind, Body: "> words\n> [](agentnet:quote/v1/" + shown + "/0/5)\n\nfix it", ReplyTo: ref.ID, Followup: ref, Quote: shown}
			if v == Version2 {
				in.Conv, in.LID, in.PID = strings.Repeat("c", 64), in.ID, "p"+strings.Repeat("0", 31)
			}
			if err := CheckFollowup(in); err != nil {
				t.Fatal(v, kind, err)
			}
			if err := CheckQuote(in); err != nil {
				t.Fatal(v, kind, err)
			}
			if v != Version {
				continue
			}
			sealed, err := Seal(in, alice.id.Sign, recipient)
			if err != nil {
				t.Fatal(err)
			}
			got, err := Open(sealed, bob.id, bob.pub.Address, alice.pub)
			if err != nil || got.Quote != shown || got.ReplyTo != ref.ID || got.Followup == nil || *got.Followup != *ref {
				t.Fatalf("follow-up with display quote was changed: %+v %v", got, err)
			}
			in.Quote = ""
			raw, _ := json.Marshal(in)
			if strings.Contains(string(raw), `"quote"`) {
				t.Fatal("a follow-up without a quote gained a quote field")
			}
		}
	}
	agent := Inner{V: Version, ID: protocol.NewID(), Kind: KindQuestion, ReplyTo: ref.ID, Followup: ref, Quote: shown, Origin: OriginAgentPrefix + "codex"}
	if CheckQuote(agent) == nil {
		t.Fatal("an agent turn carried a display quote")
	}
}
