package client

import (
	"strings"
	"testing"
	"time"

	"github.com/misunders2d/agentnet/internal/envelope"
	"github.com/misunders2d/agentnet/internal/protocol"
)

// Owner decision B (2026-11-30): a deleted chat comes back only for a turn
// sent after the deletion. A turn sent before it that arrives late (this
// device was offline, a retry, history) stays hidden and keeps no text.
func TestDeletedChatIgnoresLateOlderTurn(t *testing.T) {
	w := newWorld(t, "")
	runAgent(t, w.alice)
	runAgent(t, w.bob)
	persons(t, w.alice, w.bob)
	conv := newDM(t, w.bob, w.alice)
	sendConv(t, w.bob, conv, ConvOutgoing{Body: "first"})
	eventually(t, "the turn here", func() bool { return len(convBodies(t, w.alice, conv)) == 1 })
	if _, err := w.alice.DeleteConversation(tctx(t), conv); err != nil {
		t.Fatal(err)
	}
	if !convInfo(t, w.alice, conv).Deleted {
		t.Fatal("the deleted chat is listed")
	}
	_, raw := rootOf(t, w.alice, conv)
	deliver := func(body string, ts int64) {
		in := craft(t, w.bob, w.alice, envelope.Inner{Kind: envelope.KindMessage, Body: body, Conv: conv, LID: protocol.NewID(), TS: ts, Root: raw,
			Origin: envelope.OriginUI, Fan: convFan(t, w.bob, w.alice)})
		w.alice.verifyAndStore(tctx(t), in)
	}

	deliver("sent before the deletion", time.Now().Add(-time.Minute).Unix())
	if b := convBodies(t, w.alice, conv); len(b) != 0 || !convInfo(t, w.alice, conv).Deleted {
		t.Fatalf("a late older turn brought the chat back: %v", b)
	}
	if n := inboxCount(t, w.alice, `conv = ? AND body = 'sent before the deletion'`, conv); n != 0 {
		t.Fatal("the late older turn keeps its text")
	}

	deliver("sent after the deletion", time.Now().Add(time.Second).Unix())
	if b := strings.Join(convBodies(t, w.alice, conv), "|"); b != "in:sent after the deletion" || convInfo(t, w.alice, conv).Deleted {
		t.Fatalf("a newer turn does not list the chat again: %q", b)
	}
}
