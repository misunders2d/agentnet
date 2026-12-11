package client

import (
	"context"
	"database/sql"
	"errors"
	"strings"

	"github.com/misunders2d/agentnet/internal/envelope"
	"github.com/misunders2d/agentnet/internal/protocol"
)

// finishAgentNeedsHuman posts a conversation agent's needs_human result as
// its normal chat reply (owner, 2026-11-09: the result is the agent's chat
// message), through finishAgent's send path, to the same audience, tagging
// the asker. The request stays needs_human, so a reply or the exact
// continuation continues it. The claim stores the reply and the state in one
// transaction: a restart or redelivery never posts it twice. The delivered
// message is the attention (unread, badge, alert where it arrives), so the
// host adds no attention mark of its own (needsHumanUnread).
func (a *Agent) finishAgentNeedsHuman(ctx context.Context, j job, r *Responder, rest string) {
	// AgentNet's own native-wait notice (a permission denial, sign-in or
	// input wait, an owned session) may name host tools and carry the run's
	// final report, which can quote denied commands, paths or secrets. The
	// owner keeps all of it here (detail, and the owner-only review notice);
	// a chat anyone else can read gets only a fixed line.
	nativeNotice := strings.HasPrefix(rest, nativeStatusPrefix)
	if nativeNotice && !a.ownerOnlyConv(j.Conv) {
		a.finishAgentNeedsHumanPrivately(ctx, j, r, strings.TrimSpace(rest))
		return
	}
	// The agent's own trailers are parsed as in finishAgent (MEL-772): its
	// emotion goes with the reply, its reaction on the asked message, and
	// neither shows as text. A question never closes its topic.
	text, emotion := replyEmotion(rest)
	text, choice, _ := splitTrailers(text, envelope.StatusProposal)
	if text == "" {
		text, emotion, choice = strings.TrimSpace(rest), "neutral", nil
	}
	rest = text // the recorded clarification is the question itself
	a.postAgentNeedsHuman(ctx, j, r, text, rest, emotion, choice, nativeNotice)
}

// errNotOwnerOnly is returned by postAgentNeedsHuman's atomic beforeStore check
// if a non-owner member, guest or copy enters the conversation before commit.
var errNotOwnerOnly = errors.New("conversation is no longer owner-only")

// nativeWaitChatLine is all a chat with anyone but the owner is told of a
// native-wait notice: no tool names, no report, nothing from the host.
const nativeWaitChatLine = nativeStatusPrefix + "this agent stopped at a native permission or input step on its owner's device. The owner must review it locally before it can continue."

// finishAgentNeedsHumanPrivately posts nativeWaitChatLine while detail
// keeps the full notice for the owner.
func (a *Agent) finishAgentNeedsHumanPrivately(ctx context.Context, j job, r *Responder, detail string) {
	a.postAgentNeedsHuman(ctx, j, r, nativeWaitChatLine, detail, "neutral", nil, false)
}

// ownerOnlyConv reports whether everyone who can read conv is this
// installation's own person: every signed member (a DM's root members, a
// group's effective members) is self, and every participation not ended
// for good (an agent or a human guest) is hosted by self. Anything unknown,
// unresolved or unreadable is not owner-only: it fails closed.
func (a *Agent) ownerOnlyConv(conv string) bool {
	_, ok := a.ownerOnlyConvIn(a.store.db, conv)
	return ok
}

func (a *Agent) ownerOnlyConvIn(q dbq, conv string) (personRow, bool) {
	if conv == "" {
		return personRow{}, false
	}
	me, ok, err := scanPersonIn(q, `state = ?`, personSelf)
	if err != nil || !ok || me.info.Person == "" {
		return personRow{}, false
	}
	root, _, found, err := conversationIn(q, conv)
	if err != nil || !found {
		return personRow{}, false
	}
	var persons []string
	if root.Kind == protocol.ConvKindGroup {
		packet, err := groupTurnPacketIn(q, conv)
		if err != nil {
			return personRow{}, false
		}
		for _, m := range packet.State.EffectiveMembers(packet.Withdrawals) {
			persons = append(persons, m.Person)
		}
	} else {
		for _, m := range root.Members {
			persons = append(persons, m.Person)
		}
	}
	if len(persons) == 0 {
		return personRow{}, false
	}
	for _, p := range persons {
		if p != me.info.Person {
			return personRow{}, false
		}
	}
	rows, err := q.Query(`SELECT DISTINCT pid FROM participation_events WHERE conv = ? ORDER BY pid`, conv)
	if err != nil {
		return personRow{}, false
	}
	var pids []string
	for rows.Next() {
		var pid string
		if err := rows.Scan(&pid); err != nil {
			rows.Close()
			return personRow{}, false
		}
		pids = append(pids, pid)
	}
	if err := rows.Err(); err != nil {
		rows.Close()
		return personRow{}, false
	}
	rows.Close()
	if len(pids) > 0 {
		m, err := membersIn(q, conv)
		if err != nil {
			return personRow{}, false
		}
		for _, pid := range pids {
			p, err := participationIn(q, conv, pid, m, a.Address)
			if err != nil {
				return personRow{}, false
			}
			if p.State == PartDeclined || p.State == PartDismissed {
				continue
			}
			if p.Host.Person != me.info.Person {
				return personRow{}, false
			}
		}
	}
	return me, true
}

// ownerOnlyDeliveryIn atomically checks, inside the commit transaction, that
// conv is still owner-only AND every outbox copy is sealed solely for a
// current device of the owner's person.
func (a *Agent) ownerOnlyDeliveryIn(tx *sql.Tx, conv string, copies []outCopy) bool {
	me, ok := a.ownerOnlyConvIn(tx, conv)
	if !ok {
		return false
	}
	for _, c := range copies {
		dev, ok := me.device(c.env.To)
		if !ok {
			return false
		}
		if c.recipientFP != "" && dev.Fingerprint() != c.recipientFP {
			return false
		}
	}
	return true
}

// postAgentNeedsHuman sends text as the agent's needs-you chat reply and
// records detail for the owner (they differ only for nativeWaitChatLine).
// When ownerOnly is true, the commit transaction atomically re-verifies that
// conv and every resolved copy stay owner-only, falling back to
// nativeWaitChatLine if membership widened mid-send.
func (a *Agent) postAgentNeedsHuman(ctx context.Context, j job, r *Responder, text, detail, emotion string, choice *reactionChoice, ownerOnly bool) {
	rest := detail
	replyTo := editReplyTo(j)
	topic, _ := a.outgoingTopic(j.Conv, "", replyTo)
	selfFP := a.id.Public(a.Address).Fingerprint()
	claim := func(tx *sql.Tx, replyID string) error {
		v, why, err := agentVerdict(tx, j.agentReq(stateRunning), a.Address, selfFP, true, map[string]*partView{})
		if err != nil {
			return err
		}
		if v != verdictRun {
			return &heldBack{why}
		}
		res, err := tx.Exec(`UPDATE inbox SET state = ?, detail = ?, result_id = ?, notified = 0, review_sent = 0 WHERE id = ? AND state = ? AND (?<=0 OR attempts=?)`,
			stateNeedHuman, rest, replyID, j.ID, stateRunning, j.nativeAttempt, j.nativeAttempt)
		if err != nil {
			return err
		}
		if n, _ := res.RowsAffected(); n != 1 {
			return errNotOwned
		}
		if _, err := tx.Exec(`DELETE FROM reported WHERE item = ?`, j.ID); err != nil {
			return err
		}
		return settleSteeringIn(tx, j.ID)
	}
	var before beforeConvStore
	if ownerOnly {
		before = func(tx *sql.Tx, copies []outCopy, _ envelope.Inner) error {
			if !a.ownerOnlyDeliveryIn(tx, j.Conv, copies) {
				return errNotOwnerOnly
			}
			return nil
		}
	}
	var res ConvSent
	err := a.sendAnswer(text, envelope.StatusNeedsHuman, func(body string, files []OutgoingFile) (bool, error) {
		if mention := a.askerMention(j, body, true); mention != "" {
			body = mention + "\n\n" + body
		}
		var err error
		res, err = a.SendConv(ctx, j.Conv, ConvOutgoing{Kind: replyKind(j.Kind), Body: body, ReplyTo: replyTo, Origin: envelope.OriginAgentPrefix + r.Harness, AgentID: j.AgentID,
			Emotion: emotion, PID: j.PID, Topic: topic, status: envelope.StatusNeedsHuman, Files: files, claim: claim, beforeStore: before, answerFile: len(files) != 0}) // the host stays needs_human (convAnswer)
		return res.ID != "", err
	})
	var hb *heldBack
	switch {
	case ownerOnly && errors.Is(err, errNotOwnerOnly):
		a.postAgentNeedsHuman(ctx, j, r, nativeWaitChatLine, rest, "neutral", nil, false)
		return
	case errors.As(err, &hb):
		a.endJob(j.ID, stateNotDelivered, "not sent: "+hb.why+". The reply:\n"+rest, j.nativeAttempt)
	case errors.Is(err, errNotOwned):
		a.endJob(j.ID, stateCancelled, "cancelled; its reply was not sent:\n"+rest, j.nativeAttempt)
	case err != nil && res.ID == "":
		a.endJob(j.ID, stateNotDelivered, "not sent: "+err.Error()+". The reply:\n"+rest, j.nativeAttempt)
	default:
		a.Logf("%s %s: needs its asker; asked in its conversation (reply %s %s)", j.Kind, j.ID, res.ID, res.State)
		a.noteStatus(j.ID)
		a.sendAssistantReaction(ctx, j, r.Harness, choice) // after the stored reply; failure changes nothing
	}
}
