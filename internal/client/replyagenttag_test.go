package client

import (
	"errors"
	"testing"
	"time"

	"github.com/misunders2d/agentnet/internal/envelope"
	"github.com/misunders2d/agentnet/internal/protocol"
)

func TestReplyAgentTagUsesNormalAskAdmission(t *testing.T) {
	for _, room := range []string{"group", "dm"} {
		t.Run(room, func(t *testing.T) {
			stub := installAgentStub(t)
			var host, asker *Agent
			var conv, pid string
			if room == "group" {
				w, carol, packet, _ := groupTurnsFixture(t)
				host, asker, conv = w.bob, carol, packet.State.Conv
				pid = p6Member(t, w.alice, host, conv).PID
				eventually(t, "the reply author is present for the third member", func() bool {
					return stateAt(t, asker, pid).Claimable()
				})
			} else {
				w, chat, _, _ := agentWorld(t)
				host, asker, conv = w.bob, w.alice, chat
				pid = participate(t, w, conv, nil, nil)
			}
			setResponder(t, host, "agentstub", stub.dir, time.Minute)
			original, err := host.AskAgent(tctx(t), pid, envelope.KindQuestion, "The owner's own request")
			if err != nil {
				t.Fatal(err)
			}
			answer := replyAt(t, asker, conv, original.LID)
			if !answer.VerifiedAgent || answer.PID != pid {
				t.Fatalf("expected a verified answer from the target agent: %+v", answer)
			}

			id := protocol.NewID()
			send := func(parent string) error {
				_, _, err := asker.AskAgentReplyInTopicQueued(tctx(t), id, pid, envelope.KindQuestion, "A new question about the answer", "", parent, nil, "", 0)
				return err
			}
			if err := send(answer.ID); err != nil {
				t.Fatal(err)
			}
			if err := send(answer.LID); err != nil {
				t.Fatalf("retry by logical parent: %v", err)
			}
			if err := send(original.LID); !errors.Is(err, ErrScheduledIDConflict) {
				t.Fatalf("same send ID with a different parent: %v", err)
			}
			if room == "group" {
				waitState(t, host, id, stateAwaiting)
				if stub.runs() != 1 {
					t.Fatal("an unapproved tagged reply ran in the group")
				}
				if err := host.Accept(id); err != nil {
					t.Fatal(err)
				}
			}
			replyAt(t, asker, conv, id)
			for _, device := range []*Agent{asker, host} {
				msg, count := convMsg(t, device, conv, func(m ConvMessage) bool { return m.LID == id })
				if count != 1 || msg.Kind != envelope.KindQuestion || msg.PID != pid || msg.ReplyTo != answer.LID || msg.Quote != answer.LID {
					t.Fatalf("%s held %d copies of the tagged reply: %+v", device.Address, count, msg)
				}
			}

			plain, err := asker.SendConv(tctx(t), conv, ConvOutgoing{Body: "Just a comment", ReplyTo: answer.ID, Quote: answer.ID})
			if err != nil {
				t.Fatal(err)
			}
			eventually(t, "plain reply arrived as chat only", func() bool {
				msg, count := convMsg(t, host, conv, func(m ConvMessage) bool { return m.LID == plain.LID })
				return count == 1 && msg.Kind == envelope.KindMessage && msg.ReplyTo == answer.LID && msg.Job == ""
			})
			noReply(t, host, conv, plain.LID)
			if stub.runs() != 2 {
				t.Fatalf("expected one run for each addressed question, got %d", stub.runs())
			}
			if room == "group" {
				if err := host.Approve(asker.Address); err != nil {
					t.Fatal(err)
				}
				approved, _, err := asker.AskAgentReplyInTopicQueued(tctx(t), protocol.NewID(), pid, envelope.KindQuestion, "A later question after approval", "", answer.ID, nil, "", 0)
				if err != nil {
					t.Fatal(err)
				}
				replyAt(t, asker, conv, approved.LID)
				if stub.runs() != 3 {
					t.Fatalf("the approved reply should add exactly one run, got %d", stub.runs())
				}
			}
		})
	}
}
