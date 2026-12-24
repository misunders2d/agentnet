package client

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"slices"

	"github.com/misunders2d/agentnet/internal/envelope"
	"github.com/misunders2d/agentnet/internal/protocol"
)

// Membership consent allows future group context, never earlier/native sessions.
// Exact references are recorded at admission, not inferred from claimed times.
const roomSchema = `CREATE TABLE room_context(conv TEXT NOT NULL,pid TEXT NOT NULL,lid TEXT NOT NULL,fingerprint TEXT NOT NULL,PRIMARY KEY(conv,pid,lid,fingerprint));
CREATE TABLE room_membership_events(hash TEXT PRIMARY KEY,conv TEXT NOT NULL,pid TEXT NOT NULL);`

// Local admission evidence for selected shares, never sender-supplied authority.
const roomReaderSchema = `CREATE TABLE room_turn_readers(conv TEXT NOT NULL,lid TEXT NOT NULL,fingerprint TEXT NOT NULL,person TEXT NOT NULL,admission TEXT NOT NULL,PRIMARY KEY(conv,lid,fingerprint,person,admission));`

func recordRoomContext(tx *sql.Tx, in envelope.Inner, fp, self string) error {
	if in.Conv == "" || in.Sub != "" && in.Sub != envelope.SubEvent || in.LID == "" {
		return nil
	}
	m, err := membersIn(tx, in.Conv)
	if errors.Is(err, ErrGroupContextPending) {
		return nil
	} // initial visitor invitation precedes its verified context
	if err != nil {
		return err
	}
	// A DM's live turn reaches the author person's other devices as a
	// display-only replica (conv.go). It is still a turn of the chat admitted
	// here now: a helper hosted on such a device follows it like any other
	// (MEL-633), including its owner's other agents' replies and requests.
	// Replicated records and forwarded history (via) never become context.
	if m.group == nil && in.Replica && in.Sub != "" {
		return nil
	}
	if m.group != nil && in.Sub == "" {
		for person := range m.persons {
			// A received copy proves only its verified sender/receiver fan,
			// never additional readers inferred from current membership.
			// The sender's outbox commit checks the exact sealed group state.
			if in.From != self && !slices.ContainsFunc(in.Fan, func(f envelope.Fan) bool { return f.Person == person }) {
				continue
			}
			member, ok := m.group.State.Member(person)
			if ok {
				if _, err = tx.Exec(`INSERT OR IGNORE INTO room_turn_readers VALUES(?,?,?,?,?)`, in.Conv, in.LID, fp, person, member.Admission.Hash()); err != nil {
					return err
				}
			}
		}
	}
	rows, err := tx.Query(`SELECT DISTINCT pid FROM participation_events WHERE conv=?`, in.Conv)
	if err != nil {
		return err
	}
	var ids []string
	for rows.Next() {
		var id string
		if err = rows.Scan(&id); err != nil {
			rows.Close()
			return err
		}
		ids = append(ids, id)
	}
	err = rows.Err()
	rows.Close()
	if err != nil {
		return err
	}
	for _, pid := range ids {
		p, e := participationIn(tx, in.Conv, pid, m, self)
		if e != nil {
			return e
		}
		if p.Member && p.Held == 0 && (p.State == PartActive || p.State == PartDismissed) {
			events, e := participationEventsIn(tx, in.Conv, pid)
			if e != nil {
				return e
			}
			for _, ev := range events {
				h := ev.Hash()
				if h == p.Invite || h == p.Scope || h == p.Decision || h == p.Dismissal || slices.Contains(p.Shares, h) {
					if _, e = tx.Exec(`INSERT OR IGNORE INTO room_membership_events VALUES(?,?,?)`, h, in.Conv, pid); e != nil {
						return e
					}
				}
			}
		}
		if in.Sub != "" {
			continue
		}
		captured := in.Human != nil && slices.ContainsFunc(in.Human.Audience, func(scope envelope.HumanScope) bool {
			return scope.PID == pid && scope.Invite == p.Invite && scope.Decision == p.Decision
		})
		// A DM helper follows native originals admitted on its host while
		// active. The transport separately verifies outside-host readership.
		liveDM := m.group == nil
		if p.Role == "" && p.Claimable() && p.Host.Address == self && (captured || liveDM) &&
			(p.Topic == nil || *p.Topic == in.Topic) {
			if _, e = tx.Exec(`INSERT OR IGNORE INTO room_context VALUES(?,?,?,?)`, in.Conv, pid, in.LID, fp); e != nil {
				return e
			}
		}
	}
	return nil
}

// roomAudience supplies exact signed consent; labels never confer access.
func (a *Agent) roomAudience(conv, author string, topic ...string) (*envelope.HumanTurn, error) {
	return a.roomTurnAudience(conv, author, false, topic...)
}

// roomReaders is roomAudience for an ordinary message turn: a reader whose
// public scope is not held here yet gets nothing this turn (owner rule
// 2026-11-30: one person's lost, changed or revoked device never stalls a
// chat). Addressed requests keep roomAudience: their target must be proven.
func (a *Agent) roomReaders(conv, author string, topic ...string) (*envelope.HumanTurn, error) {
	return a.roomTurnAudience(conv, author, true, topic...)
}

func (a *Agent) roomTurnAudience(conv, author string, skipPending bool, topic ...string) (*envelope.HumanTurn, error) {
	infos, err := a.Participations(conv)
	if err != nil {
		return nil, err
	}
	h := &envelope.HumanTurn{AuthorPID: author}
	for _, p := range infos {
		if p.Topic != nil && (len(topic) == 0 || *p.Topic != topic[0]) {
			continue
		}
		if !p.Following() {
			continue
		}
		scope, err := a.participationScope(context.Background(), p)
		if err != nil {
			if skipPending && p.PID != author && errors.Is(err, ErrParticipationScopePending) {
				a.Logf("conversation %s: participation %s left out of this turn, its public scope is not available here: %v", conv, p.PID, err)
				continue
			}
			return nil, err
		}
		events, err := a.store.participationEvents(conv, p.PID)
		if err != nil {
			return nil, err
		}
		for _, e := range events {
			if e.Hash() == p.Decision {
				h.Audience = append(h.Audience, envelope.HumanScope{PID: p.PID, Invite: p.Invite, Decision: p.Decision})
				h.Proof = append(h.Proof, scope, e)
				break
			}
		}
	}
	if len(h.Audience) == 0 {
		if author != "" {
			return nil, errParticipationTopic
		}
		return nil, nil
	}
	return h, h.Validate(conv)
}

// roomCause reads only locally admitted originals/copies of this group. A
// sender cannot replace an upstream origin by putting a name in its body.
var errAmbiguousRoomCause = errors.New("agent request origin is ambiguous")

type roomCause struct {
	id, from, key, kind, pid, reply, state string
	target                                 *envelope.Target
	human                                  *envelope.HumanTurn
}

// An edit of a running request is run as a local follow-up job (requestEditJob).
// It is the same signed request: a cause naming that job resolves to the
// original, and an active follow-up keeps the original's chain active.
func roomCauseIn(q dbq, conv, ref, self, fp string) (roomCause, error) {
	var c roomCause
	var target, human string
	var parent string
	switch err := q.QueryRow(`SELECT reply_to FROM inbox WHERE conv=? AND (id=? OR lid=?) AND sub=? AND reply_to IS NOT NULL LIMIT 1`, conv, ref, ref, requestEditJob).Scan(&parent); {
	case err == nil:
		ref = parent
	case !errors.Is(err, sql.ErrNoRows):
		return c, err
	}
	rows, err := q.Query(`SELECT lid,sender,coalesce(verified_by,''),kind,coalesce(pid,''),coalesce(reply_to,''),state,coalesce(target,''),coalesce(human,'') FROM inbox WHERE conv=? AND (id=? OR lid=?) AND verified_by IS NOT NULL AND sub IS NULL AND kind IN ('question','task') AND target IS NOT NULL
 UNION ALL SELECT lid,?, ?,kind,coalesce(pid,''),coalesce(reply_to,''),state,coalesce(target,''),coalesce(human,'') FROM outbox WHERE conv=? AND (id=? OR lid=?) AND sub IS NULL AND kind IN ('question','task') AND target IS NOT NULL`, conv, ref, ref, self, fp, conv, ref, ref)
	if err != nil {
		return c, err
	}
	defer rows.Close()
	found := false
	for rows.Next() {
		var next roomCause
		var t, h string
		if err = rows.Scan(&next.id, &next.from, &next.key, &next.kind, &next.pid, &next.reply, &next.state, &t, &h); err != nil {
			return c, err
		}
		if found && (c.id != next.id || c.from != next.from || c.key != next.key || c.kind != next.kind || c.pid != next.pid || c.reply != next.reply || target != t || human != h) {
			return c, errAmbiguousRoomCause
		}
		if !found {
			c, target, human = next, t, h
			found = true
		}
	}
	if err = rows.Err(); err != nil {
		return c, err
	}
	if !found {
		return c, sql.ErrNoRows
	}
	rows.Close()
	if c.state != stateRunning && c.state != stateHelpersWaiting {
		var edit string
		err = q.QueryRow(`SELECT e.state FROM inbox e JOIN inbox p ON p.id=e.reply_to WHERE p.conv=? AND p.lid=? AND p.replica=0 AND e.sub=? AND e.state IN (?,?) LIMIT 1`, conv, c.id, requestEditJob, stateRunning, stateHelpersWaiting).Scan(&edit)
		if err == nil {
			c.state = edit
		} else if !errors.Is(err, sql.ErrNoRows) {
			return c, err
		}
	}
	if target != "" {
		if err = json.Unmarshal([]byte(target), &c.target); err != nil {
			return c, err
		}
	}
	if human != "" {
		err = json.Unmarshal([]byte(human), &c.human)
	}
	return c, err
}

const roomOriginStopped = "originating local run stopped"

// Shared by the execution verifier and the narrow retry-card hint. The hint
// cannot replace the verifier's current membership, target and grant checks.
// A cause waiting for other agents' results (MEL-540) is still active: a
// helper's ask back to its agent runs.
func stoppedLocalRoomCause(c roomCause, request, self string, completedOutput bool) bool {
	return c.target != nil && c.target.Address == self && c.state != stateRunning && c.state != stateHelpersWaiting && c.id != request && !completedOutput
}

// roomChain checks each cause before using local standing grants. Each
// upstream key needs its own permission at the final host: an intermediary
// never lends its owner's authority. No depth/count cap; actual cycles stop.
func roomChain(q dbq, r agentReq, m dmMembers, info ParticipationInfo, self, fp string, output bool) (int, string, error) {
	c, err := roomCauseIn(q, r.Conv, r.ID, self, fp)
	if err != nil {
		return roomCauseFailure(err)
	}
	// Only this current decision shares resolved participation; the next check rereads it.
	parts := map[string]ParticipationInfo{info.PID: info}
	part := func(pid string) (ParticipationInfo, error) {
		if p, ok := parts[pid]; ok {
			return p, nil
		}
		p, err := participationIn(q, r.Conv, pid, m, self)
		if err == nil {
			parts[pid] = p
		}
		return p, err
	}
	var causes []roomCause
	seen := map[string]bool{}
	allowed := true
	for {
		if seen[c.id] {
			return verdictStop, "agent request origin contains a loop", nil
		}
		seen[c.id] = true
		causes = append(causes, c)
		target, e := part(c.pid)
		if e != nil {
			return verdictWait, "origin target evidence is pending", nil
		}
		if !target.Claimable() || c.target == nil || target.Host.Address != c.target.Address || target.Host.Fingerprint != c.target.Fingerprint || target.AgentID != c.target.AgentID {
			return verdictStop, "an upstream request target ended or changed", nil
		}
		// A parent can consume its child's stored answer before the answer's
		// remaining copies leave the outbox. Normal completion does not revoke
		// that completed output; new/running work and stopped origins stay fenced.
		completedOutput := output && r.State == stateAnswered && c.state == stateAnswered
		if stoppedLocalRoomCause(c, r.ID, self, completedOutput) {
			return verdictStop, roomOriginStopped, nil
		}
		if c.kind != envelope.KindQuestion && c.kind != envelope.KindTask || c.target == nil {
			return verdictStop, "agent cause is not an addressed request", nil
		}
		agent := c.human != nil && c.human.AgentAuthor()
		if agent {
			p, e := part(c.human.AuthorPID)
			if e != nil {
				return verdictWait, "asking agent's membership evidence is pending", nil
			}
			if !p.Claimable() || p.Host.Address != c.from || p.Host.Fingerprint != c.key || p.Audience != protocol.AudienceRoom || p.PID == c.pid {
				return verdictStop, "asking agent membership ended or does not match its exact host", nil
			}
			// MEL-713: an agent asking from its terminal has no upstream
			// request. Its exact host device is the requester, checked as one.
			// So is it at another person's host visiting the room (owner,
			// October 29, 2026): that host never holds the room's history
			// before its join, and the asking side already checked the chain
			// (RunAgentRoomAsk); here that device needs this person's grant, and
			// so does everyone upstream this host does hold.
			if c.reply == "" || info.External {
				if !m.device(c.from, c.key) || !m.requestEpoch(c.from, c.key, c.target) {
					return verdictStop, "asking agent's host group admission changed", nil
				}
				if c.reply == "" {
					break
				}
			}
			cause, e := roomCauseIn(q, r.Conv, c.reply, self, fp)
			if errors.Is(e, sql.ErrNoRows) {
				if info.External {
					break
				}
				return verdictWait, "upstream request evidence is pending", nil
			}
			if e != nil {
				return roomCauseFailure(e)
			}
			if cause.pid != p.PID || cause.target == nil || cause.target.Address != p.Host.Address || cause.target.Fingerprint != p.Host.Fingerprint || cause.target.AgentID != p.AgentID {
				return verdictStop, "agent ask is not caused by a request to that exact agent", nil
			}
			c = cause
			continue
		}
		if !m.device(c.from, c.key) || !m.requestEpoch(c.from, c.key, c.target) {
			return verdictStop, "original requester's group admission changed", nil
		}
		break
	}
	// Both immediate agent and every upstream human/agent key must hold their
	// own grant. Traverse again without accepting absent proof.
	for _, c := range causes {
		own := false
		for _, p := range m.persons {
			own = own || p.info.Person == info.Host.Person && p.has(c.from, c.key)
		}
		check := info.mayRequest
		if own {
			check = func(q querier, _, address, key string) (bool, error) { return keyCurrent(q, address, key) }
		}
		ok, e := check(q, r.Kind, c.from, c.key)
		if e != nil {
			return 0, "", e
		}
		allowed = allowed && ok
	}
	if output || r.State == stateAccepted || allowed {
		return verdictRun, "", nil
	}
	return verdictAsk, "Someone in this request chain needs your OK before your agent can run it", nil
}

// requestCauses is request ref and every request that led to it: an agent's
// ask replies to the request it serves, up to a person's own request or an
// agent asking from its terminal. sql.ErrNoRows, with those held here: one of
// them is not here yet.
func requestCauses(q dbq, conv, ref, self, fp string) ([]roomCause, error) {
	var causes []roomCause
	seen := map[string]bool{}
	for {
		c, err := roomCauseIn(q, conv, ref, self, fp)
		if err != nil {
			return causes, err
		}
		if seen[c.id] {
			return nil, errAmbiguousRoomCause
		}
		seen[c.id] = true
		causes = append(causes, c)
		if c.human == nil || !c.human.AgentAuthor() || c.reply == "" {
			return causes, nil
		}
		ref = c.reply
	}
}

func roomCauseFailure(err error) (int, string, error) {
	if errors.Is(err, errAmbiguousRoomCause) {
		return verdictStop, errAmbiguousRoomCause.Error(), nil
	}
	if errors.Is(err, sql.ErrNoRows) {
		return verdictWait, "request origin evidence is pending", nil
	}
	return 0, "", err
}

// roomLocalParent is scheduling only: call after agentVerdict has verified the
// whole roomChain in this same transaction. Follow admitted causal references,
// never received labels or conversation membership alone. The nearest local
// ancestor owns this work even when remote requests separate the two runs.
// A durable parent with no live worker is deliberately not reassigned to roots.
func roomLocalParent(q dbq, r agentReq, self, fp string) (string, error) {
	h, err := storedHuman(q, "in", r.ID)
	if err != nil || h == nil || !h.AgentAuthor() {
		return "", err
	}
	c, err := roomCauseIn(q, r.Conv, r.ID, self, fp)
	if err != nil {
		return "", err
	}
	seen := map[string]bool{c.id: true}
	for c.human != nil && c.human.AgentAuthor() && c.reply != "" {
		c, err = roomCauseIn(q, r.Conv, c.reply, self, fp)
		if errors.Is(err, sql.ErrNoRows) {
			return "", nil // an upstream this host never held: a visitor joined later
		}
		if err != nil {
			return "", err
		}
		if seen[c.id] {
			return "", errAmbiguousRoomCause
		}
		seen[c.id] = true
		if c.target != nil && c.target.Address == self && c.target.Fingerprint == fp {
			var id, state string
			// The original or its running edit follow-up (roomCauseIn).
			err = q.QueryRow(`SELECT id, state FROM inbox WHERE conv=? AND replica=0 AND state IN ('running',?) AND (lid=? OR sub=? AND reply_to IN (SELECT id FROM inbox WHERE conv=? AND lid=? AND replica=0)) ORDER BY sub IS NULL LIMIT 1`, r.Conv, stateHelpersWaiting, c.id, requestEditJob, r.Conv, c.id).Scan(&id, &state)
			if err == nil && state == stateHelpersWaiting {
				return "", nil // no process holds its lanes: the ask back runs on its own
			}
			return id, err
		}
	}
	return "", nil
}

// SendRoomAsk originates only from an exact currently running group job.
func (a *Agent) SendRoomAsk(ctx context.Context, cause, pid, kind, body string) (ConvSent, error) {
	var conv, source, state string
	err := a.store.db.QueryRow(`SELECT conv,pid,state FROM inbox WHERE id=?`, cause).Scan(&conv, &source, &state)
	if err != nil {
		return ConvSent{}, err
	}
	if state != stateRunning {
		return ConvSent{}, errors.New("room ask requires a running request")
	}
	from, err := a.Participation(source)
	if err != nil {
		return ConvSent{}, err
	}
	to, err := a.Participation(pid)
	if err != nil {
		return ConvSent{}, err
	}
	m, err := a.dmMembers(conv)
	if err != nil {
		return ConvSent{}, err
	}
	if m.group == nil || !from.Member || !from.HostHere || !from.Claimable() || !to.Claimable() || to.Conv != conv || to.PID == source {
		return ConvSent{}, errors.New("choose another active agent in this group")
	}
	root, err := roomCauseIn(a.store.db, conv, cause, a.Address, a.Self().Fingerprint())
	if err != nil {
		return ConvSent{}, err
	}
	if kind != envelope.KindQuestion && kind != envelope.KindTask {
		return ConvSent{}, errors.New("choose question or task")
	}
	topic, err := topicReference(a.store.db, conv, cause, "")
	if err != nil {
		return ConvSent{}, err
	}
	h, err := a.roomAudience(conv, source, topic)
	if err != nil {
		return ConvSent{}, err
	}
	return a.SendConv(ctx, conv, ConvOutgoing{Kind: kind, PID: pid, Body: body, Topic: topic, ReplyTo: root.id, Origin: envelope.OriginAgentPrefix + "room", Emotion: "neutral", Target: &envelope.Target{Address: to.Host.Address, Fingerprint: to.Host.Fingerprint, AgentID: to.AgentID}, human: h, selfJob: to.HostHere, claim: func(tx *sql.Tx, _ string) error {
		var current string
		if e := tx.QueryRow(`SELECT state FROM inbox WHERE id=?`, cause).Scan(&current); e != nil {
			return e
		}
		if current != stateRunning {
			return errors.New("originating run stopped")
		}
		return nil
	}})
}

// RoomReply is an explicit read of the permitted group's correlated reply.
// CLI waiting reads local storage only; the daemon keeps its one push stream.
func (a *Agent) RoomReply(cause, request string) (*ConvMessage, error) {
	// Resolve both current scopes against one read snapshot. Ordinary change
	// wakes with no answer must not rebuild the same group membership twice.
	tx, err := a.store.db.BeginTx(context.Background(), &sql.TxOptions{ReadOnly: true})
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()
	q, closeReads := prepareMembershipReads(tx)
	defer closeReads()
	var conv, pid, state string
	if err := q.QueryRow(`SELECT conv,pid,state FROM inbox WHERE id=?`, cause).Scan(&conv, &pid, &state); err != nil {
		return nil, err
	}
	if state != stateRunning {
		return nil, errors.New("originating run stopped")
	}
	members, err := membersIn(q, conv)
	if err != nil {
		return nil, err
	}
	p, err := participationIn(q, conv, pid, members, a.Address)
	if err != nil {
		return nil, err
	}
	if !p.Member || !p.HostHere || !p.Claimable() {
		return nil, errors.New("agent is no longer a member here")
	}
	req, err := roomCauseIn(q, conv, request, a.Address, a.Self().Fingerprint())
	if err != nil {
		return nil, err
	}
	candidate, err := roomReplyCandidateIn(q, conv, req.id)
	if err != nil {
		return nil, err
	}
	if !candidate {
		target, err := participationIn(q, conv, req.pid, members, a.Address)
		if err != nil {
			return nil, err
		}
		if target.Held == 0 && !target.Claimable() {
			return nil, errors.New("requested agent membership ended")
		}
		return nil, nil
	}
	// Full signed attribution uses its existing current-state projection after
	// releasing the connection; the store permits only one open connection.
	closeReads()
	if err := tx.Rollback(); err != nil {
		return nil, err
	}
	msgs, err := a.conversationMessages(conv, req.id)
	if err != nil {
		return nil, err
	}
	permitted := func(m ConvMessage) (bool, error) {
		if m.Human != nil && m.Human.AuthorPID == p.PID && m.From == p.Host.Address && m.Key == p.Host.Fingerprint {
			return true, nil
		}
		var n int
		e := a.store.db.QueryRow(`SELECT count(*) FROM room_context WHERE conv=? AND pid=? AND lid=? AND fingerprint=?`, conv, p.PID, m.LID, m.Key).Scan(&n)
		return n > 0, e
	}
	for _, m := range msgs {
		if m.ReplyTo != req.id || m.PID != req.pid || req.target == nil || m.From != req.target.Address || m.Key != req.target.Fingerprint || (m.Kind != envelope.KindAnswer && m.Kind != envelope.KindResult) || !m.VerifiedAgent {
			continue
		}
		ok, e := permitted(m)
		if e != nil {
			return nil, e
		}
		if ok {
			return &m, nil
		}
	}
	for _, m := range msgs {
		if m.LID != req.id || m.Exec == nil {
			continue
		}
		ok, e := permitted(m)
		if e != nil {
			return nil, e
		}
		if !ok {
			continue
		}
		switch m.Exec.State {
		case stateDeclined, stateCancelled, stateFailed, "interrupted", stateNotRun, "needs_human", "stopped": // stopped: its reply was held back there
			return nil, fmt.Errorf("request %s from agent participation %s: %s: %s", req.id, req.pid, m.Exec.State, m.Exec.Detail)
		}
	}
	target, err := a.Participation(req.pid)
	if err != nil {
		return nil, err
	}
	if target.Held > 0 {
		return nil, nil
	}
	if !target.Claimable() {
		return nil, errors.New("requested agent membership ended")
	}
	return nil, nil
}

// Waiting for one exact reply must not repeatedly decorate every unrelated
// turn in the room. This is only a negative lookup: candidates still go through
// ConversationMessages and RoomReply's complete attribution/scope checks.
func roomReplyCandidateIn(q dbq, conv, request string) (bool, error) {
	var candidate bool
	err := q.QueryRow(`SELECT EXISTS(
 SELECT 1 FROM inbox WHERE conv=? AND reply_to=? AND kind IN ('answer','result')
 UNION ALL SELECT 1 FROM outbox WHERE conv=? AND reply_to=? AND kind IN ('answer','result')
 UNION ALL SELECT 1 FROM inbox WHERE conv=? AND ref_id=? AND sub='status'
  AND CASE WHEN json_valid(body) THEN json_extract(body,'$.state') END IN ('declined','cancelled','failed','interrupted','not_run','needs_human','stopped')
 UNION ALL SELECT 1 FROM outbox WHERE conv=? AND ref_id=? AND sub='status'
  AND CASE WHEN json_valid(body) THEN json_extract(body,'$.state') END IN ('declined','cancelled','failed','interrupted','not_run','needs_human','stopped')
)`, conv, request, conv, request, conv, request, conv, request).Scan(&candidate)
	return candidate, err
}

func roomPromptName(relation string, p PersonInfo) string {
	return fmt.Sprintf("%s (claimed name %q; verified device %s)", relation, p.Label, p.Address)
}

func jobKeyOrSelf(q dbq, address string) string {
	p, ok, err := scanPersonIn(q, "person IN (SELECT person FROM person_devices WHERE address = ?)", address)
	if err != nil || !ok {
		return ""
	}
	return p.at(address).info.Fingerprint
}

// Counted consent records survive an inviter leaving the human membership.
// This is not current member authority; its exact pinned author key remains required.
func (m dmMembers) roomAuthor(au protocol.EventAuthor) (personRow, bool) {
	p, ok := m.roomAuthors[au.Person]
	return p.at(au.Address), ok && p.has(au.Address, au.Fingerprint)
}
