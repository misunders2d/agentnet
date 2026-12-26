package client

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"net"
	"net/url"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/misunders2d/agentnet/internal/envelope"
	"github.com/misunders2d/agentnet/internal/protocol"
)

// An accepted ordinary message is durable before anything can make it wait:
// the network, the spool lock, a chain refresh or the history catch-up. It
// reuses the guarded scheduled-send record and dispatch, with one difference
// from a schedule: it is due at once and stays in its chat, not in a list.
// A per-conversation worker retries it under the same id, so a slow attempt or
// a restart neither loses it nor sends it twice, and holds up no other chat.
// Telegram's TDLib keeps the same shape: a yet-unsent message is stored and
// shown first, a failure keeps its place (MessagesManager.cpp at 4c6377aa,
// get_next_yet_unsent_message_id, fail_send_message); Signal Desktop's
// JobQueue is the durable retry counterpart.
const queuedSendSchema = `
ALTER TABLE scheduled_sends ADD COLUMN immediate INTEGER NOT NULL DEFAULT 0;
ALTER TABLE scheduled_sends ADD COLUMN diagnostic TEXT NOT NULL DEFAULT '';
CREATE INDEX scheduled_sends_immediate ON scheduled_sends(conv,created_at,id) WHERE immediate=1;
`

// The original reply selection survives removal of the immediate queue row.
// NULL represents a message stored without this admission metadata.
const queuedReplyParentSchema = `ALTER TABLE outbox ADD COLUMN queued_reply_to TEXT;`
const queuedNewTopicSchema = `ALTER TABLE outbox ADD COLUMN queued_new_topic INTEGER;`

const (
	queuedAttemptBudget = 20 * time.Second // a first attempt; the send itself has no deadline
	queuedAttemptMax    = 2 * time.Minute  // a slow link still finishes: each failed attempt doubles the next one's bound
	queuedAttemptLanes  = 4                // attempts at once: enough that stalled chats leave others room
	queuedDiscardedKept = 24 * time.Hour   // a discarded id stays refused this long, its text already gone
	queuedDiagnosticMax = 2000
)

const queuedActive = `state IN ('pending','dispatching','needs_review')`

// ErrQueuedSendDiscarded refuses a late repeat of a message the person discarded.
var ErrQueuedSendDiscarded = errors.New("you discarded this message")
var errQueuedSendGone = errors.New("this message is no longer waiting to be sent")

// QueuedSendResult is what is known when QueueSend returns. Sent is set when an
// attempt stored the message within the wait; AttemptErr when it did not.
type QueuedSendResult struct {
	Row        ScheduledSend
	Sent       *ConvSent
	AttemptErr error
}

type queuedOutcome struct {
	id      string
	row     ScheduledSend
	sent    *ConvSent
	err     error
	cleaned bool
}

type queuedSends struct {
	sync.Mutex
	workers map[string]chan struct{} // conversation: its running worker's wake
	waiters map[string]chan queuedOutcome
	lanes   chan struct{}
	ctx     context.Context
	cancel  context.CancelFunc
	wg      sync.WaitGroup
	closed  bool
	budget  time.Duration // one attempt's bound; zero: queuedAttemptBudget
}

func (q *queuedSends) await(id string) chan queuedOutcome {
	q.Lock()
	defer q.Unlock()
	if q.waiters == nil {
		q.waiters = map[string]chan queuedOutcome{}
	}
	ch := make(chan queuedOutcome, 1)
	q.waiters[id] = ch
	return ch
}
func (q *queuedSends) forget(id string) {
	q.Lock()
	defer q.Unlock()
	delete(q.waiters, id)
}
func (q *queuedSends) settle(id string, o queuedOutcome) {
	q.Lock()
	defer q.Unlock()
	if ch := q.waiters[id]; ch != nil {
		select {
		case ch <- o:
		default:
		}
	}
}
func (q *queuedSends) wakeAll() {
	q.Lock()
	defer q.Unlock()
	for _, wake := range q.workers {
		select {
		case wake <- struct{}{}:
		default:
		}
	}
}

// launchLocked registers a send with Close before releasing the lock.
// The initiating request can end while it runs, but the store cannot.
func (q *queuedSends) launchLocked(send func(context.Context)) {
	if q.closed {
		return
	}
	if q.ctx == nil {
		q.ctx, q.cancel = context.WithCancel(context.Background())
	}
	q.wg.Go(func() { send(q.ctx) })
}

func (q *queuedSends) stop() {
	q.Lock()
	q.closed = true
	cancel := q.cancel
	q.Unlock()
	if cancel != nil {
		cancel()
	}
	q.wg.Wait()
}

// QueueSend accepts one ordinary message under its stable id: stored here
// before it returns, sent by the worker. wait is how long the caller stays to
// hear how the first attempt went; the message does not depend on it. A repeat
// of the same id reaches the same record and never a second send.
func (a *Agent) QueueSend(in ScheduledSendInput, pid string, wait time.Duration) (QueuedSendResult, error) {
	if !protocol.ValidID(in.ID) {
		return QueuedSendResult{}, errors.New("invalid local send id")
	}
	conv := in.Conv
	if in.ask == nil {
		var err error
		if conv, err = a.queuedConversation(in.Conv); err != nil {
			return QueuedSendResult{}, err
		}
	}
	in.Conv, in.immediate, in.pid, in.Timezone = conv, true, pid, "UTC"
	in.Due = time.Now()
	outcome := a.queued.await(in.ID)
	defer a.queued.forget(in.ID)
	row, err := a.saveScheduled("", 0, in)
	if err != nil {
		return QueuedSendResult{}, err
	}
	switch row.State {
	case ScheduledCancelled:
		return QueuedSendResult{Row: row}, ErrQueuedSendDiscarded
	case ScheduledSent:
		return QueuedSendResult{Row: row}, nil
	case ScheduledNeedsReview: // pressing Send again on the same message is its retry,
		// unless the person held it (HoldQueuedSend): then only their Retry resumes it.
		if row, err = a.retryQueuedSend(row.ID, true); err != nil {
			return QueuedSendResult{}, err
		}
		if row.State == ScheduledNeedsReview {
			return QueuedSendResult{Row: row}, nil
		}
	}
	a.startQueuedWorker(row.Conv)
	if wait <= 0 {
		return QueuedSendResult{Row: row}, nil
	}
	timer := time.NewTimer(wait)
	defer timer.Stop()
	select {
	case o := <-outcome:
		return QueuedSendResult{Row: o.row, Sent: o.sent, AttemptErr: o.err}, nil
	case <-timer.C:
		return QueuedSendResult{Row: row}, nil
	}
}

// The local part of currentDM: the recovered person's conversation when it
// already exists here. Otherwise the ordinary sender creates it, on the network.
func (a *Agent) queuedConversation(conv string) (string, error) {
	rows, err := a.continuityDMs(conv)
	if err != nil || len(rows) == 0 {
		return conv, err
	}
	peer, err := a.store.logicalPerson(rows[0].Peer.Person)
	if err != nil {
		return "", err
	}
	for _, r := range rows {
		if r.Peer.Person == peer {
			return r.ID, nil
		}
	}
	return "", errors.New("this conversation must be created on the server first")
}

func (a *Agent) queuedAlreadySent(in ScheduledSendInput) (ScheduledSend, error) {
	var same bool
	var err error
	if in.ask != nil {
		same, err = a.sameCommittedAsk(in)
	} else {
		same, err = a.sameCommittedMessage(in)
	}
	if err != nil {
		return ScheduledSend{}, err
	}
	if !same {
		return ScheduledSend{}, ErrScheduledIDConflict
	}
	return ScheduledSend{ID: in.ID, Conv: in.Conv, Topic: in.Topic, Body: in.Body, State: ScheduledSent, Immediate: true, Ask: in.ask, receiveAsMe: in.ReceiveAsMe}, nil
}

// Once dispatch removes the queue row, only the committed message and its
// manifest can prove that it kept the draft this retry supplied.
func (a *Agent) sameCommittedMessage(in ScheduledSendInput) (bool, error) {
	var id, binding string
	var admittedReply sql.NullString
	var newTopic sql.NullBool
	stored := ScheduledSend{Immediate: true, Conv: in.Conv, Body: in.Body, receiveAsMe: in.ReceiveAsMe}
	err := a.store.db.QueryRow(`
		SELECT id,coalesce((SELECT id FROM reply_receivers WHERE conv=? AND request_ref=?),''),
		       coalesce(topic,''),coalesce(reply_to,''),coalesce(quote,''),queued_reply_to,queued_new_topic
		FROM (
			SELECT 0 AS source,rowid,id,topic,reply_to,quote,queued_reply_to,queued_new_topic FROM outbox
			WHERE conv=? AND lid=? AND body=? AND kind='message' AND ref_id IS NULL AND coalesce(sub,'')=''
			UNION ALL
			SELECT 1,rowid,id,topic,reply_to,quote,NULL,NULL FROM inbox
			WHERE conv=? AND lid=? AND body=? AND kind='message' AND ref_id IS NULL AND coalesce(sub,'')='' AND sender=? AND local=1
		) ORDER BY source,rowid LIMIT 1`, in.Conv, in.ID, in.Conv, in.ID, in.Body, in.Conv, in.ID, in.Body, a.Address).
		Scan(&id, &binding, &stored.Topic, &stored.ReplyTo, &stored.Quote, &admittedReply, &newTopic)
	if errors.Is(err, sql.ErrNoRows) {
		return false, nil
	}
	if err != nil {
		return false, err
	}
	var receiver *ReplyReceiver
	if in.ReceiveAsMe {
		receiver = &ReplyReceiver{Kind: "human"}
	}
	if !a.sameRequestReceiver(binding, receiver) {
		return false, nil
	}
	if admittedReply.Valid {
		stored.ReplyTo = admittedReply.String
	} else if in.ReplyTo == "" && stored.Topic != "" {
		// Older stored topic turns can carry the automatically chosen head
		// without a record of whether the draft supplied its own parent.
		stored.ReplyTo = ""
	}
	if newTopic.Valid {
		stored.newTopic = &newTopic.Bool
	}
	files, err := a.store.sentAttachments(id)
	if err != nil {
		return false, err
	}
	for _, file := range files {
		stored.Files = append(stored.Files, ScheduledFile{SHA256: file.SHA256, Size: file.Size, Name: file.Name})
	}
	return a.sameScheduledCreate(stored, in)
}

// sameCommittedAsk: the request already stored under in.ID is this exact ask:
// conversation, participation, kind, text, host and agent, reply receiver,
// send group, topic, quoted parent and files (the retained-request and queued-row identity
// checks). The same id alone is not the same ask.
func (a *Agent) sameCommittedAsk(in ScheduledSendInput) (bool, error) {
	r, err := a.retainedAgentRequest(in.ID)
	if errors.Is(err, ErrNoMessage) || errors.Is(err, ErrAgentRequestConflict) {
		return false, nil
	}
	if err != nil {
		return false, err
	}
	if r.Conv != in.Conv || r.PID != in.ask.PID || r.kind != in.ask.Kind || r.body != in.Body || !a.sameRequestReceiver(r.binding, in.ask.Receiver) {
		return false, nil
	}
	var topic, group, reply, quote string
	var target bool
	err = a.store.db.QueryRow(`
		SELECT coalesce(topic,''),send_group,coalesce(reply_to,''),coalesce(quote,''),
		       coalesce(json_extract(target,'$.address')=? AND json_extract(target,'$.fingerprint')=? AND coalesce(json_extract(target,'$.agent_id'),'')=?,0)
		FROM (
			SELECT topic,send_group,reply_to,quote,target FROM outbox WHERE id=?
			UNION ALL
			SELECT topic,send_group,reply_to,quote,target FROM inbox WHERE id=? AND sender=? AND local=1
		) LIMIT 1`, in.ask.HostAddress, in.ask.HostFingerprint, in.ask.AgentID, r.Sent.ID, r.Sent.ID, a.Address).
		Scan(&topic, &group, &reply, &quote, &target)
	if errors.Is(err, sql.ErrNoRows) {
		return false, nil
	}
	if err != nil {
		return false, err
	}
	if !target || group != in.ask.SendGroup {
		return false, nil
	}
	if quote == "" {
		reply = "" // a topic may supply its own implicit causal parent
	}
	files, err := a.committedScheduledFiles(r.Sent.ID)
	if err != nil {
		return false, err
	}
	// Text, topic, references and files compare as for a kept queued row.
	return a.sameScheduledCreate(ScheduledSend{Immediate: true, Conv: r.Conv, Body: r.body, Topic: topic, ReplyTo: reply, Quote: quote, Files: files, Ask: in.ask}, in)
}

func (a *Agent) committedScheduledFiles(id string) ([]ScheduledFile, error) {
	rows, err := a.store.db.Query(`SELECT sha256,size,name FROM (SELECT 0 AS t,rowid AS r,sha256,size,name FROM sent_attachments WHERE message_id=? UNION ALL SELECT 1,rowid,sha256,size,name FROM attachments WHERE message_id=?) ORDER BY t,r`, id, id)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var files []ScheduledFile
	for rows.Next() {
		var f ScheduledFile
		if err = rows.Scan(&f.SHA256, &f.Size, &f.Name); err != nil {
			return nil, err
		}
		files = append(files, f)
	}
	return files, rows.Err()
}

// AskAgentInTopicQueued is the person's ask from this device's UI. Like an
// ordinary message (QueueSend) it is stored durably under its id, as itself
// (ScheduledAsk), before it returns; the queue's worker then checks, seals and
// sends it. What this device already knows is wrong with it is refused at once.
// Send pressed again under an id kept here is that ask, reconciled exactly,
// never a second send.
func (a *Agent) AskAgentInTopicQueued(id, pid, kind, body, topic string, receiver *ReplyReceiver, sendGroup string, wait time.Duration, files ...OutgoingFile) (QueuedSendResult, error) {
	return a.AskAgentReplyInTopicQueued(id, pid, kind, body, topic, "", receiver, sendGroup, wait, files...)
}

// AskAgentReplyInTopicQueued keeps an optional chat parent with the same
// human ask. A reply does not change who is asking or how the host admits it.
func (a *Agent) AskAgentReplyInTopicQueued(id, pid, kind, body, topic, replyTo string, receiver *ReplyReceiver, sendGroup string, wait time.Duration, files ...OutgoingFile) (QueuedSendResult, error) {
	if id == "" {
		id = protocol.NewID()
	}
	info, err := a.askable(pid, kind)
	if err != nil {
		return QueuedSendResult{}, err
	}
	if sendGroup != "" && !protocol.ValidID(sendGroup) {
		return QueuedSendResult{}, errors.New("invalid human send group")
	}
	if err = a.askFits(info, kind, body, topic, replyTo, receiver); err != nil {
		return QueuedSendResult{}, err
	}
	ask := &ScheduledAsk{PID: info.PID, Kind: kind, HostAddress: info.Host.Address, HostFingerprint: info.Host.Fingerprint, AgentID: info.AgentID, SendGroup: sendGroup, Receiver: receiver}
	return a.QueueSend(ScheduledSendInput{ID: id, Conv: info.Conv, Topic: topic, Body: body, ReplyTo: replyTo, Quote: replyTo, Files: files, ask: ask}, "", wait)
}

// askFits makes an ask's local prechecks only; each attempt repeats them
// against what is current then.
func (a *Agent) askFits(info ParticipationInfo, kind, body, topic, replyTo string, receiver *ReplyReceiver) error {
	if _, err := a.askOutgoing(info, kind, body, topic, replyTo, receiver, nil); err != nil {
		return err
	}
	if _, err := a.prepareReplyReceiver(receiver); err != nil {
		return err
	}
	placed, err := a.outgoingTopic(info.Conv, topic, replyTo)
	if err != nil {
		return err
	}
	if err = checkParticipationTopic(a.store.db, info.Topic, envelope.Inner{Conv: info.Conv, Topic: placed, ReplyTo: replyTo}); err != nil && !errors.Is(err, errParticipationTopicPending) {
		return err
	}
	return nil
}

// askable is the participation an ask names, when it can be asked now.
func (a *Agent) askable(pid, kind string) (ParticipationInfo, error) {
	info, err := a.Participation(pid)
	if err != nil {
		return info, err
	}
	if !info.Claimable() {
		return info, fmt.Errorf("the agent's participation is %s (%d records not counted here): not active", info.State, info.Held)
	}
	if kind != envelope.KindQuestion && kind != envelope.KindTask {
		return info, errors.New("an agent is asked a question or given a task")
	}
	return info, nil
}

// RetryQueuedSend is the person's explicit retry of a stopped message: its
// audience is read anew because they are approving it now, under the same id.
// A message still on its way only gets its attempt sooner.
func (a *Agent) RetryQueuedSend(id string) (ScheduledSend, error) {
	return a.retryQueuedSend(id, false)
}

func (a *Agent) retryQueuedSend(id string, admission bool) (ScheduledSend, error) {
	s, found, err := a.ScheduledSend(id)
	if err != nil {
		return s, err
	}
	if !found || !s.Immediate || s.State == ScheduledCancelled {
		return s, errQueuedSendGone
	}
	if s.State == ScheduledNeedsReview {
		conv, e := a.queuedConversation(s.Conv)
		if e != nil {
			return s, e
		}
		audience, _, e := a.scheduledAudience(a.store.db, conv, s.Topic)
		if e != nil {
			return s, e
		}
		encoded := scheduledAudienceColumn(audience, s)
		now := time.Now().UnixNano()
		// An admission request (not the person's Retry) never resumes a message
		// they held, even from a snapshot read before their hold: the same row
		// condition as dispatch's commit decides, so exactly one wins.
		held := ""
		if admission {
			held = queuedHeldDetail
		}
		result, e := a.store.db.Exec(`UPDATE scheduled_sends SET conv=?,audience=?,state='pending',rev=rev+1,detail='',diagnostic='',due_at=?,updated_at=? WHERE id=? AND immediate=1 AND state='needs_review' AND (?='' OR detail<>?)`, conv, encoded, now, now, id, held, held)
		if e != nil {
			return s, e
		}
		if n, _ := result.RowsAffected(); n == 1 {
			a.store.changed()
		}
		if s, _, e = a.ScheduledSend(id); e != nil {
			return s, e
		}
	}
	if s.State == ScheduledPending || s.State == ScheduledDispatching {
		a.startQueuedWorker(s.Conv)
	}
	return s, nil
}

// DiscardQueuedSend is the person's explicit cancel, never a timeout's. It
// races an attempt in the database: the attempt's commit needs the row still
// dispatching, so exactly one of them wins. A message already stored stays sent.
func (a *Agent) DiscardQueuedSend(id string) (ScheduledSend, error) {
	n, err := a.discardQueued(id, nil)
	if err != nil {
		return ScheduledSend{}, err
	}
	if n != 1 {
		var stored bool
		if err = a.store.db.QueryRow(`SELECT EXISTS(SELECT 1 FROM outbox WHERE lid=?)`, id).Scan(&stored); err != nil {
			return ScheduledSend{}, err
		}
		if stored {
			return ScheduledSend{}, errors.New("this message was already sent")
		}
		return ScheduledSend{}, errQueuedSendGone
	}
	a.store.changed()
	return ScheduledSend{ID: id, State: ScheduledCancelled, Immediate: true}, nil
}

// discardQueued cancels an accepted message not stored yet, in convs when
// given (a chat and its continuity family), and wipes its text and files.
func (a *Agent) discardQueued(id string, convs []any) (int64, error) {
	q := `UPDATE scheduled_sends SET state='cancelled',rev=rev+1,body='',files='[]',detail='',diagnostic='',updated_at=? WHERE id=? AND immediate=1 AND ` + queuedActive
	args := []any{time.Now().UnixNano(), id}
	if len(convs) > 0 {
		q += ` AND conv IN (?` + strings.Repeat(",?", len(convs)-1) + `)`
		args = append(args, convs...)
	}
	result, err := a.store.db.Exec(q, args...)
	if err != nil {
		return 0, err
	}
	return result.RowsAffected()
}

// queuedFamily is conv and the other conversations of its continuity family:
// the chat a person sees, which QueuedSends lists.
func (a *Agent) queuedFamily(conv string) ([]any, error) {
	family, err := a.continuityDMs(conv)
	if err != nil {
		return nil, err
	}
	ids := []any{conv}
	for _, r := range family {
		if r.ID != conv {
			ids = append(ids, r.ID)
		}
	}
	return ids, nil
}

// queuedCommitted: the accepted message lid is stored for sending (or kept as
// sent) in one of convs. The commit that stores it moves its queue row out of
// the active states in the same transaction, so a row no longer active and
// this answer are never out of step.
func (a *Agent) queuedCommitted(convs []any, lid string) (bool, error) {
	in := `(?` + strings.Repeat(",?", len(convs)-1) + `)`
	args := append([]any{lid}, convs...)
	args = append(args, lid, a.Address)
	args = append(args, convs...)
	var stored bool
	err := a.store.db.QueryRow(`SELECT EXISTS(SELECT 1 FROM outbox WHERE lid=? AND ref_id IS NULL AND conv IN `+in+`) OR EXISTS(SELECT 1 FROM inbox WHERE lid=? AND local=1 AND sender=? AND ref_id IS NULL AND conv IN `+in+`)`, args...).Scan(&stored)
	return stored, err
}

// EditQueuedSend replaces the text of an ordinary message accepted in conv
// (or its continuity family) and not stored for sending yet, in place (how
// Telegram treats edits of a yet-unsent message is not verified here; this
// follows the owner's request). applied is false, with no error, when
// the message was stored meanwhile: the caller then edits it as a sent
// message (Revise). ErrNoMessage: no such own accepted message in this chat.
//
// The new revision invalidates an attempt in flight: its commit needs the row
// at the revision it read (scheduledCommit), so the stale attempt stores
// nothing and the worker prepares the message again with the new text.
func (a *Agent) EditQueuedSend(conv, id, text string) (ScheduledSend, bool, error) {
	if envelope.Blank(text) || len(text) > envelope.MaxRevisionBytes || len(text) > protocol.MaxBody {
		return ScheduledSend{}, false, fmt.Errorf("an edit is 1 to %d bytes of text", min(envelope.MaxRevisionBytes, protocol.MaxBody))
	}
	if !protocol.ValidID(id) {
		return ScheduledSend{}, false, ErrNoMessage
	}
	convs, err := a.queuedFamily(conv)
	if err != nil {
		return ScheduledSend{}, false, err
	}
	args := append([]any{text, time.Now().UnixNano(), id}, convs...)
	result, err := a.store.db.Exec(`UPDATE scheduled_sends SET body=?,rev=rev+1,updated_at=? WHERE id=? AND immediate=1 AND json_extract(audience,'$.ask') IS NULL AND `+queuedActive+` AND conv IN (?`+strings.Repeat(",?", len(convs)-1)+`) AND NOT EXISTS(SELECT 1 FROM outbox WHERE lid=scheduled_sends.id)`, args...)
	if err != nil {
		return ScheduledSend{}, false, err
	}
	if n, _ := result.RowsAffected(); n == 1 {
		a.store.changed()
		s, _, e := a.ScheduledSend(id)
		if e != nil {
			return s, true, e
		}
		if s.State == ScheduledPending || s.State == ScheduledDispatching {
			a.startQueuedWorker(s.Conv)
		}
		return s, true, nil
	}
	return a.queuedNotApplied(convs, id)
}

// DeleteQueuedSend discards an accepted message in conv (or its continuity
// family) before it is stored for sending: it is never sent. applied is
// false, with no error, when it was stored meanwhile: the caller then deletes
// it as a sent message (Retract). ErrNoMessage: no such own accepted message.
func (a *Agent) DeleteQueuedSend(conv, id string) (bool, error) {
	if !protocol.ValidID(id) {
		return false, ErrNoMessage
	}
	convs, err := a.queuedFamily(conv)
	if err != nil {
		return false, err
	}
	n, err := a.discardQueued(id, convs)
	if err != nil {
		return false, err
	}
	if n == 1 {
		a.store.changed()
		return true, nil
	}
	_, applied, err := a.queuedNotApplied(convs, id)
	if errors.Is(err, ErrNoMessage) {
		if cancelled, cerr := a.queuedCancelled(convs, id); cerr != nil {
			return false, cerr
		} else if cancelled {
			return true, nil
		}
	}
	return applied, err
}

// queuedCancelled reports whether id was already explicitly cancelled before
// storing in convs, making exact cancellation retries idempotent when an HTTP
// response is lost.
func (a *Agent) queuedCancelled(convs []any, id string) (bool, error) {
	in := `(?` + strings.Repeat(",?", len(convs)-1) + `)`
	args := append([]any{id}, convs...)
	var cancelled bool
	err := a.store.db.QueryRow(`SELECT EXISTS(SELECT 1 FROM scheduled_sends WHERE id=? AND immediate=1 AND state='cancelled' AND conv IN `+in+`)`, args...).Scan(&cancelled)
	return cancelled, err
}

func (a *Agent) queuedNotApplied(convs []any, id string) (ScheduledSend, bool, error) {
	stored, err := a.queuedCommitted(convs, id)
	if err != nil {
		return ScheduledSend{}, false, err
	}
	if stored {
		return ScheduledSend{}, false, nil
	}
	return ScheduledSend{}, false, ErrNoMessage
}

// QueuedSendRef is the control reference of an accepted message once stored
// for sending: the page still names it by its logical id, which RefOf (by
// stored copy id) does not know.
func (a *Agent) QueuedSendRef(conv, lid string) (ControlRef, error) {
	if !protocol.ValidID(lid) {
		return ControlRef{}, ErrNoMessage
	}
	convs, err := a.queuedFamily(conv)
	if err != nil {
		return ControlRef{}, err
	}
	var stored string
	err = a.store.db.QueryRow(`SELECT conv FROM outbox WHERE lid=? AND ref_id IS NULL AND coalesce(sub,'')='' AND conv IN (?`+strings.Repeat(",?", len(convs)-1)+`) LIMIT 1`, append([]any{lid}, convs...)...).Scan(&stored)
	if errors.Is(err, sql.ErrNoRows) {
		return ControlRef{}, ErrNoMessage
	}
	if err != nil {
		return ControlRef{}, err
	}
	return ControlRef{Conv: stored, ID: lid, Fingerprint: a.Self().Fingerprint()}, nil
}

// queuedParent is an earlier accepted ordinary message still on its way in
// conv's chat (or its continuity family), not stored yet: a reply or quote
// may name it. Per-chat order stores it before the reply is attempted, and an
// attempt that finds it not stored waits or stops (queuedParentReady).
func (a *Agent) queuedParent(conv, ref, self string) (ScheduledSend, bool, error) {
	if ref == "" || ref == self || !protocol.ValidID(ref) {
		return ScheduledSend{}, false, nil
	}
	convs, err := a.queuedFamily(conv)
	if err != nil {
		return ScheduledSend{}, false, err
	}
	s, err := scanScheduled(a.store.db.QueryRow(`SELECT `+scheduledCols+` FROM scheduled_sends WHERE id=? AND immediate=1 AND json_extract(audience,'$.ask') IS NULL AND state IN ('pending','dispatching') AND conv IN (?`+strings.Repeat(",?", len(convs)-1)+`)`, append([]any{ref}, convs...)...))
	if errors.Is(err, sql.ErrNoRows) {
		return ScheduledSend{}, false, nil
	}
	return s, err == nil, err
}

// errQueuedParentWaiting: a reply's parent is still on its way.
var errQueuedParentWaiting = errors.New("the message this replies to is not sent yet")

// queuedParentReady decides an attempt of s whose reply or quote names an
// accepted message not stored yet: wait while it is on its way, stop when it
// was stopped or discarded. Anything else is the ordinary sender's to decide.
func (a *Agent) queuedParentReady(s ScheduledSend) (state, detail string, cause error) {
	for _, ref := range []string{s.ReplyTo, s.Quote} {
		if ref == "" || ref == s.ID {
			continue
		}
		var parent string
		err := a.store.db.QueryRow(`SELECT state FROM scheduled_sends WHERE id=? AND immediate=1 AND NOT EXISTS(SELECT 1 FROM outbox WHERE lid=scheduled_sends.id)`, ref).Scan(&parent)
		if errors.Is(err, sql.ErrNoRows) {
			continue
		}
		if err != nil {
			return ScheduledPending, "Waiting for local storage.", err
		}
		switch parent {
		case ScheduledPending, ScheduledDispatching:
			return ScheduledPending, "Waiting for the message it replies to.", errQueuedParentWaiting
		case ScheduledNeedsReview:
			return ScheduledNeedsReview, "The message this replies to was not sent. Retry that one first, or discard this one.", errQueuedParentWaiting
		case ScheduledCancelled:
			return ScheduledNeedsReview, "The message this replies to was deleted before it was sent. Discard this one and write it again.", errors.New("the message this replies to was discarded")
		}
	}
	return "", "", nil
}

// queuedHeldDetail is what a held message says in its chat.
const queuedHeldDetail = "Stopped. Its files are kept on this device: Retry sends it, Discard removes it."

// HoldQueuedSend is the person's Cancel of a message whose files the page can
// no longer put back in a draft (its File objects ended with a restart). It
// races an attempt exactly as DiscardQueuedSend does: the attempt's commit needs
// the row still dispatching at its revision, so one of them wins. The body,
// file pointers and kept encrypted bytes stay; a held row is never attempted
// again without the person's Retry (needs_review is not resumed after a
// restart, and the kept-file GC already protects it).
func (a *Agent) HoldQueuedSend(id string) (ScheduledSend, error) {
	// A message already stopped by a failure is held too: the person's stop is
	// recorded, so nothing but their Retry resumes it (it keeps its diagnostic).
	result, err := a.store.db.Exec(`UPDATE scheduled_sends SET state='needs_review',rev=rev+1,detail=?,diagnostic=CASE WHEN state='needs_review' THEN diagnostic ELSE '' END,updated_at=? WHERE id=? AND immediate=1 AND (state IN ('pending','dispatching') OR state='needs_review' AND detail<>?)`, queuedHeldDetail, time.Now().UnixNano(), id, queuedHeldDetail)
	if err != nil {
		return ScheduledSend{}, err
	}
	if n, _ := result.RowsAffected(); n != 1 {
		var stored bool
		if err = a.store.db.QueryRow(`SELECT EXISTS(SELECT 1 FROM outbox WHERE lid=?)`, id).Scan(&stored); err != nil {
			return ScheduledSend{}, err
		}
		if stored {
			return ScheduledSend{}, errors.New("this message was already sent")
		}
		if s, found, e := a.ScheduledSend(id); e == nil && found && s.Immediate && s.State == ScheduledNeedsReview {
			return s, nil // already stopped, with its files kept: the same answer again
		}
		return ScheduledSend{}, errQueuedSendGone
	}
	a.store.changed()
	s, _, err := a.ScheduledSend(id)
	return s, err
}

// QueuedSends lists messages accepted here and not yet stored for sending, in
// one conversation (or its recovered family) oldest first, for its view.
func (a *Agent) QueuedSends(conv string) ([]ScheduledSend, error) {
	ids, err := a.queuedFamily(conv)
	if err != nil {
		return nil, err
	}
	rows, err := a.store.db.Query(`SELECT `+scheduledCols+` FROM scheduled_sends WHERE immediate=1 AND `+queuedActive+` AND conv IN (?`+strings.Repeat(",?", len(ids)-1)+`) ORDER BY created_at,rowid`, ids...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []ScheduledSend
	for rows.Next() {
		s, e := scanScheduled(rows)
		if e != nil {
			return nil, e
		}
		out = append(out, s)
	}
	return out, rows.Err()
}

// driveQueuedSends resumes what a restart interrupted. A row left dispatching
// resumes under its id: a store that already happened is found, not repeated.
func (a *Agent) driveQueuedSends() {
	_, err := a.store.db.Exec(`DELETE FROM scheduled_sends WHERE immediate=1 AND (state='sent' OR state='cancelled' AND updated_at<?)`, time.Now().Add(-queuedDiscardedKept).UnixNano())
	if err != nil {
		a.Logf("queued sends: cleanup failed")
	}
	rows, err := a.store.db.Query(`SELECT DISTINCT conv FROM scheduled_sends WHERE immediate=1 AND state IN ('pending','dispatching')`)
	if err != nil {
		a.Logf("queued sends: lookup failed")
		return
	}
	var convs []string
	for rows.Next() {
		var conv string
		if err = rows.Scan(&conv); err != nil {
			break
		}
		convs = append(convs, conv)
	}
	rows.Close()
	for _, conv := range convs {
		a.startQueuedWorker(conv)
	}
}

func (a *Agent) startQueuedWorker(conv string) {
	q := &a.queued
	q.Lock()
	defer q.Unlock()
	if q.closed {
		return
	}
	if wake, running := q.workers[conv]; running {
		select {
		case wake <- struct{}{}:
		default:
		}
		return
	}
	if q.workers == nil {
		q.workers = map[string]chan struct{}{}
		q.lanes = make(chan struct{}, queuedAttemptLanes)
	}
	wake := make(chan struct{}, 1)
	q.workers[conv] = wake
	q.launchLocked(func(ctx context.Context) { a.queuedWorker(ctx, conv, wake) })
}

// One conversation's messages leave in the order they were accepted. A message
// waiting on the network holds back only later ones in its own chat; a stopped
// one holds back nothing, as in Telegram. Waiting between attempts follows the
// same 1 s doubling to 45 s as the outbox, and any sign of life ends it early.
// What is waiting goes as one batch (drainQueued): one round of Hub checks,
// one attempt budget, one backoff and one transaction for all of it.
func (a *Agent) queuedWorker(ctx context.Context, conv string, wake chan struct{}) {
	q := &a.queued
	wait := time.Second
	budget := q.budget
	if budget == 0 {
		budget = queuedAttemptBudget
	}
	first := budget
	restarts := 0
	sleep := func() {
		select {
		case <-wake: // spent: only news after this point ends the wait
		default:
		}
		timer := time.NewTimer(wait)
		defer timer.Stop()
		select {
		case <-ctx.Done():
		case <-wake:
		case <-timer.C:
		}
		wait = min(wait*2, sendRetryMax)
	}
	exit := func() bool {
		q.Lock()
		defer q.Unlock()
		select {
		case <-wake:
			return false // something arrived while this worker was leaving
		default:
		}
		delete(q.workers, conv)
		return true
	}
	for {
		if ctx.Err() != nil && exit() {
			return
		}
		rows, err := a.nextQueuedSends(conv)
		if err != nil && ctx.Err() == nil {
			a.Logf("queued sends: lookup failed")
			sleep()
			continue
		}
		if len(rows) == 0 {
			if exit() {
				return
			}
			continue
		}
		select {
		case q.lanes <- struct{}{}:
		case <-ctx.Done():
			continue
		}
		attempt, cancel := context.WithTimeout(withRoundTrips(ctx), budget)
		outcomes, waiting := a.drainQueued(attempt, rows)
		cancel()
		<-q.lanes
		var sent []any
		for _, o := range outcomes {
			q.settle(o.id, o)
			if o.row.State == ScheduledSent && !o.cleaned {
				sent = append(sent, o.id)
			}
		}
		if len(sent) > 0 {
			if _, e := a.store.db.Exec(`DELETE FROM scheduled_sends WHERE immediate=1 AND state='sent' AND id IN (?`+strings.Repeat(",?", len(sent)-1)+`)`, sent...); e != nil {
				a.Logf("queued sends: cleanup failed")
			}
		}
		if ctx.Err() != nil {
			continue
		}
		// An attempt that lost to the person's own change (an edit, Retry,
		// Hold or Discard moved the row on) stored nothing: prepare again at
		// once with what is current, not after a backoff. Bounded, so a change
		// that keeps losing still backs off.
		if waiting && restarts < queuedStaleRestarts && slices.ContainsFunc(outcomes, func(o queuedOutcome) bool { return errors.Is(o.err, ErrScheduledStale) }) {
			restarts++
			continue
		}
		restarts = 0
		if waiting {
			budget = min(budget*2, queuedAttemptMax)
			sleep()
		} else {
			wait, budget = time.Second, first
		}
	}
}

// queuedStaleRestarts bounds immediate re-attempts after stale outcomes.
const queuedStaleRestarts = 3

// queuedBatchMax bounds one drain's transaction, so accepting and reading
// never wait long behind it (TDLib's MessageDb flushes after 50 writes).
const queuedBatchMax = 50

func (a *Agent) nextQueuedSends(conv string) ([]ScheduledSend, error) {
	rows, err := a.store.db.Query(`SELECT `+scheduledCols+` FROM scheduled_sends WHERE immediate=1 AND conv=? AND state IN ('pending','dispatching') ORDER BY created_at,rowid LIMIT ?`, conv, queuedBatchMax)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []ScheduledSend
	for rows.Next() {
		s, e := scanScheduled(rows)
		if e != nil {
			return nil, e
		}
		out = append(out, s)
	}
	return out, rows.Err()
}

// A drain's text messages are each checked and sealed as one send is, then
// stored together: each in its own savepoint, so one that may no longer go
// (discarded, its audience changed) stops only itself and what follows it,
// which the next drain prepares again. A message with files or an ask goes
// alone. A message continuing a topic names the batch's last turn there
// (sendTopicHead). A reply or quote names a stored message, or an earlier
// accepted one of this chat (queuedParent): one staged in this drain ends the
// drain before the reply, which the next drain prepares once it is stored.
type sendBatch struct {
	rows       []stagedSend
	heads      map[string]string // topic: the head a staged turn became; "": unknown until stored
	continuing string            // the send that is continuing its topic's head now
}

type stagedSend struct {
	row   ScheduledSend
	sent  ConvSent
	store func(*sql.Tx) error
}

type sendBatchKey struct{}

func stagingBatch(ctx context.Context) *sendBatch {
	b, _ := ctx.Value(sendBatchKey{}).(*sendBatch)
	return b
}

func (b *sendBatch) staged() []stagedSend {
	if b == nil {
		return nil
	}
	return b.rows
}

func (b *sendBatch) stagedAs(s ScheduledSend) { b.rows[len(b.rows)-1].row = s }

// names reports that id is a message staged in this batch: its own logical
// id, as a reply or a topic's next turn names it once stored.
func (b *sendBatch) names(id string) bool {
	return b != nil && id != "" && slices.ContainsFunc(b.rows, func(r stagedSend) bool { return r.row.ID == id })
}

// storeConvOutbox stores one send's copies now, or, inside a drain, stages
// them for the drain's one transaction.
func (a *Agent) storeConvOutbox(ctx context.Context, copies []outCopy, local envelope.Inner, claim func(*sql.Tx, string) error, jobKey string, before beforeConvStore, binding *replyBinding) error {
	if h := holding(ctx); h != nil {
		if binding != nil {
			return errors.New("the relay holds no message with a reply receiver")
		}
		// jobKey: this device's own agent is asked. Its job is recorded when
		// the relay has sent the message (closeSchedule), not before.
		return a.storeHeld(h, copies, local, claim, before)
	}
	b := stagingBatch(ctx)
	if b == nil {
		return a.store.addConvOutboxGuarded(copies, local, claim, jobKey, before, binding)
	}
	in := local
	if len(copies) > 0 {
		in = copies[0].in
	}
	if in.Topic != "" && in.Sub == "" && in.TopicEvent == nil {
		if b.heads == nil {
			b.heads = map[string]string{}
		}
		// A turn that continued the head is the new head; where any other
		// turn lands in the chain only the stored history says.
		b.heads[in.Topic] = ""
		if b.continuing == in.LID {
			b.heads[in.Topic] = in.LID
		}
	}
	b.rows = append(b.rows, stagedSend{sent: a.queuedConv(ctx, copies, local.ID, in.LID), store: func(tx *sql.Tx) error {
		return addConvOutboxTx(tx, copies, local, claim, jobKey, before, binding)
	}})
	return nil
}

// sendTopicHead is the turn a message continues in topic: the head a staged
// turn became, else the stored head.
func (a *Agent) sendTopicHead(ctx context.Context, conv, topic string) (string, error) {
	b := stagingBatch(ctx)
	if b == nil {
		return a.chatTopicHead(conv, topic)
	}
	b.continuing, _ = sendID(ctx)
	if head, ok := b.heads[topic]; ok {
		if head == "" {
			return "", errors.New("internal: topic head unknown within a batch")
		}
		return head, nil
	}
	return a.chatTopicHead(conv, topic)
}

// headUnknown: s continues a topic whose head only its stored turns decide.
func (b *sendBatch) headUnknown(s ScheduledSend) bool {
	head, ok := b.heads[s.Topic]
	return ok && head == "" && s.ReplyTo == ""
}

// drainStep, set only by tests, runs before each row of a drain is prepared.
var drainStep func(int)

// drainQueued prepares rows in order, the text ones into one batch, then
// stores the batch. waiting: a message must wait, and so the chat with it.
func (a *Agent) drainQueued(ctx context.Context, rows []ScheduledSend) ([]queuedOutcome, bool) {
	b := &sendBatch{}
	batched := context.WithValue(ctx, sendBatchKey{}, b)
	var out []queuedOutcome
	waiting := false
	for i, r := range rows {
		if drainStep != nil {
			drainStep(i)
		}
		alone := len(r.Files) > 0 || r.Ask != nil
		if i > 0 && (alone || b.headUnknown(r) || b.names(r.ReplyTo) || b.names(r.Quote)) {
			break // its turn comes first in the next drain, after this batch is stored
		}
		use := batched
		if alone {
			use = ctx
		}
		n := len(b.rows)
		var stored ConvSent
		row, err := a.dispatchScheduledLocked(use, r.ID, &stored)
		if len(b.rows) > n {
			continue
		}
		o := queuedOutcome{id: r.ID, row: row, err: err}
		if err == nil && stored.LID != "" {
			o.sent = &stored
		}
		out = append(out, o)
		if row.State == ScheduledPending || row.State == ScheduledDispatching || ctx.Err() != nil {
			waiting = true
			break
		}
	}
	// The attempt may have ended (its budget, or shutdown) while a later one
	// was checked: what was checked before it is stored, under the same
	// guards in the transaction; the rest resumes under its id.
	stored, more := a.storeSendBatch(b)
	return append(out, stored...), waiting || more
}

// storeSendBatch stores a drain's staged sends in one transaction, in order.
func (a *Agent) storeSendBatch(b *sendBatch) ([]queuedOutcome, bool) {
	if len(b.rows) == 0 {
		return nil, false
	}
	tx, err := a.store.db.Begin()
	if err != nil {
		a.Logf("queued sends: store failed")
		return nil, true // each stays dispatching under its id: the next drain resumes it
	}
	defer tx.Rollback()
	kept, failed := len(b.rows), error(nil)
	for i, r := range b.rows {
		if _, err = tx.Exec(`SAVEPOINT queued_send`); err == nil {
			if failed = r.store(tx); failed != nil {
				_, err = tx.Exec(`ROLLBACK TO queued_send`)
				kept = i
			} else {
				// Outbox now holds the original admission. Remove the row
				// under the same savepoint and commit as the guarded send.
				_, err = tx.Exec(`DELETE FROM scheduled_sends WHERE id=? AND immediate=1 AND state='sent'`, r.row.ID)
			}
		}
		if err == nil {
			_, err = tx.Exec(`RELEASE queued_send`)
		}
		if err != nil || failed != nil {
			break
		}
	}
	if err == nil {
		err = tx.Commit()
	}
	if err != nil {
		a.Logf("queued sends: store failed")
		return nil, true
	}
	var out []queuedOutcome
	for _, r := range b.rows[:kept] {
		r.row.State = ScheduledSent
		out = append(out, queuedOutcome{id: r.row.ID, row: r.row, sent: &r.sent, cleaned: true})
	}
	if kept > 0 { // one change and one wake of the sender for the batch
		a.noteStoredChange()
		a.postOutboxBackground()
	}
	if failed == nil {
		return out, false
	}
	row, err := a.settleDispatch(b.rows[kept].row, failed)
	out = append(out, queuedOutcome{id: b.rows[kept].row.ID, row: row, err: err})
	return out, row.State == ScheduledPending || row.State == ScheduledDispatching
}

type queuedAdmission struct {
	accepted time.Time
	replyTo  sql.NullString
	newTopic sql.NullBool
}

// queuedSendAdmission keeps the original reply and new-topic choices when the
// wire fills in a topic head or a new topic ID.
// The local record keeps the acceptance time, so the row does not jump
// when it stops being pending. The wire copies carry their actual send time.
func queuedSendAdmission(tx *sql.Tx, lid string) (queuedAdmission, error) {
	var admission queuedAdmission
	if lid == "" {
		return admission, nil
	}
	var at int64
	err := tx.QueryRow(`SELECT created_at,reply_to,json_extract(audience,'$.new_topic') FROM scheduled_sends WHERE id=? AND immediate=1`, lid).Scan(&at, &admission.replyTo, &admission.newTopic)
	if errors.Is(err, sql.ErrNoRows) {
		return admission, nil
	}
	if err != nil {
		return queuedAdmission{}, err
	}
	admission.accepted = time.Unix(0, at)
	return admission, nil
}

// TechnicalError reports a failure whose text is a diagnostic, not a sentence
// for a person: a request that got no usable answer.
func TechnicalError(err error) bool {
	var address *url.Error
	var network net.Error
	return err != nil && (errors.Is(err, context.DeadlineExceeded) || errors.Is(err, context.Canceled) || errors.As(err, &address) || errors.As(err, &network) || transient(err))
}

// RefusedUntilUpdate reports the relay refusing this build until it is updated.
func RefusedUntilUpdate(err error) bool { return refusedUntilUpdate(err) }

const scheduleReviewWords = " Review the schedule."

// queuedSendWords turns what happened to an attempt into a short sentence for
// the chat and the technical cause for its details. Waiting is not a failure.
func queuedSendWords(state, detail string, cause error) (string, string) {
	diagnostic := ""
	if cause != nil {
		diagnostic = cause.Error()
		if len(diagnostic) > queuedDiagnosticMax {
			diagnostic = diagnostic[:queuedDiagnosticMax]
		}
	}
	if state == ScheduledPending {
		if refusedUntilUpdate(cause) {
			return "This device needs the latest AgentNet. The message goes out after the update.", diagnostic
		}
		return "Waiting to send. AgentNet keeps trying.", diagnostic
	}
	detail = strings.TrimSuffix(detail, scheduleReviewWords)
	if strings.HasPrefix(detail, "The message could not be queued safely") {
		detail = "This message could not be sent."
		if cause != nil && !TechnicalError(cause) {
			words := strings.TrimPrefix(cause.Error(), "cannot be retried: ")
			detail = strings.ToUpper(words[:1]) + words[1:]
			if !strings.ContainsAny(detail[len(detail)-1:], ".!?") {
				detail += "."
			}
		}
	}
	return detail, diagnostic
}
