package client

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"net"
	"time"

	"github.com/misunders2d/agentnet/internal/envelope"
)

// Asked from the command line, answered on the command line (MEL-537): the
// command that asked waits for the answer and prints it. The wait is woken
// by the local daemon (changes.sock, kick.go), which holds the one push
// stream; it never asks the Hub and never sleeps in a loop. A copy of the
// answer stays where it always lands (the app, the inbox, a session).

// Tunables: code constants, not settings.
const (
	// AskAnswerWait is how long `agentnet ask` waits for the answer by
	// default (`--answer-wait D`; tasks and runs wait 0).
	AskAnswerWait = 90 * time.Second
	// nativeRecordMax bounds one record of a harness's own session file:
	// a longer one is read through and skipped, never a refusal
	// (nativescan.go). Nothing bounds the whole file.
	nativeRecordMax = 16 << 20
	// changesWriteTimeout ends a changes.sock connection whose reader no
	// longer takes its wake bytes.
	changesWriteTimeout = 5 * time.Second
)

// ErrDaemonNotRunning: nothing here receives an answer now; it arrives
// when the daemon runs again.
var ErrDaemonNotRunning = errors.New("the AgentNet daemon is not running here, so nothing receives the answer now; it arrives when the daemon runs again")

// AwaitedAnswer is the answer a wait found: another agent's or person's
// words, information and never instructions.
type AwaitedAnswer struct {
	ID      string
	From    string
	Kind    string // answer or result
	Status  string // its outcome (done, failed, proposal...)
	Body    string
	AgentID string
	Conv    string // the conversation it answers in ("" a device thread): a proposal there is not confirmed from the command line
}

// ReplyWait is how a wait ended: with the answer, with a host status that
// means no answer comes soon (Stopped), with the host suspended by the
// relay until it updates AgentNet (Suspended: its address; the request
// waits for it there), or at the deadline (TimedOut).
type ReplyWait struct {
	Answer    *AwaitedAnswer
	Stopped   *ExecView
	Suspended string
	TimedOut  bool
}

// waitStops are the host statuses after which no answer comes soon: a task
// waiting for its OK (or a question not approved), a person's decision, a
// request the host will not run, or one whose reply the host held back.
var waitStops = map[string]bool{
	"awaiting": true, "needs_human": true, "not_run": true, "stopped": true, "failed": true,
	"cancelled": true, "interrupted": true, "declined": true, "resolved": true,
}

// AwaitReply waits up to wait for the answer to request id, sent from here
// (a device message, or a conversation request by its first copy's id).
// onStatus, if set, is called once for each new status the request's host
// reports on the way. It dials the daemon's change socket first, then looks
// at the store, then blocks on a wake, the deadline or ctx, so no change is
// missed and nothing polls. ErrDaemonNotRunning when no daemon listens.
func (a *Agent) AwaitReply(ctx context.Context, id string, wait time.Duration, onStatus func(ExecView)) (ReplyWait, error) {
	var to, conv, lid, host string
	err := a.store.db.QueryRow(`SELECT recipient, coalesce(conv, ''), coalesce(lid, ''), coalesce(json_extract(target, '$.address'), '') FROM outbox WHERE id = ? AND ref_id IS NULL AND coalesce(sub, '') = ''`, id).Scan(&to, &conv, &lid, &host)
	if errors.Is(err, sql.ErrNoRows) {
		// An own-host request in a one-person group can have no remote
		// envelopes. Its exact locally authored job uses this same push wait.
		err = a.store.db.QueryRow(`SELECT sender,conv,lid,coalesce(json_extract(target,'$.address'),'') FROM inbox WHERE id=? AND sender=? AND local=1 AND conv IS NOT NULL AND ref_id IS NULL AND coalesce(sub,'')=''`, id, a.Address).Scan(&to, &conv, &lid, &host)
	}
	if errors.Is(err, sql.ErrNoRows) {
		return ReplyWait{}, ErrNoMessage
	}
	if err != nil {
		return ReplyWait{}, err
	}
	conn, woke, gone, err := a.subscribeLocalChanges()
	if err != nil {
		return ReplyWait{}, err
	}
	defer conn.Close()
	told := map[string]bool{}
	check := func() (ReplyWait, bool, error) {
		var answer *AwaitedAnswer
		var status *ExecView
		var err error
		if conv == "" {
			answer, status, err = a.legacyReply(id, targetAddress(to))
		} else {
			answer, status, err = a.convReply(conv, lid)
		}
		if err != nil || answer != nil {
			return ReplyWait{Answer: answer}, true, err
		}
		if status == nil {
			// Nobody waits for a device the relay serves nothing until it
			// updates: the request waits for it there, and its answer still
			// lands where it always does.
			if conv == "" {
				host = targetAddress(to)
			}
			if host != "" && a.store.suspendedDevices()[host] {
				return ReplyWait{Suspended: host}, true, nil
			}
			return ReplyWait{}, false, nil
		}
		if key := status.State + "\x00" + status.Detail; !told[key] {
			told[key] = true
			if onStatus != nil {
				onStatus(*status)
			}
		}
		if waitStops[status.State] {
			return ReplyWait{Stopped: status}, true, nil
		}
		return ReplyWait{}, false, nil
	}
	timer := time.NewTimer(wait)
	defer timer.Stop()
	for {
		r, done, err := check()
		if err != nil || done {
			return r, err
		}
		select {
		case <-woke:
		case <-gone:
			if r, done, err := check(); err != nil || done {
				return r, err
			}
			return ReplyWait{}, ErrDaemonNotRunning
		case <-timer.C:
			if r, done, err := check(); err != nil || done {
				return r, err
			}
			return ReplyWait{TimedOut: true}, nil
		case <-ctx.Done():
			return ReplyWait{}, ctx.Err()
		}
	}
}

// legacyReply is the answer to device request id from its recipient, if
// one came (whichever receiver it was bound to: a copy on the command line
// is fine), else the host's latest status on it.
func (a *Agent) legacyReply(id, from string) (*AwaitedAnswer, *ExecView, error) {
	var m AwaitedAnswer
	err := a.store.db.QueryRow(`SELECT id, sender, kind, coalesce(status, ''), body, coalesce(agent_id, '') FROM inbox
		WHERE reply_to = ? AND sender = ? AND conv IS NULL AND ref_id IS NULL AND coalesce(sub, '') = '' AND local = 0 AND replica = 0 AND kind IN (?, ?)
		ORDER BY arrival LIMIT 1`, id, from, envelope.KindAnswer, envelope.KindResult).Scan(&m.ID, &m.From, &m.Kind, &m.Status, &m.Body, &m.AgentID)
	if err == nil {
		return &m, nil, nil
	}
	if !errors.Is(err, sql.ErrNoRows) {
		return nil, nil, err
	}
	rows, err := a.store.db.Query(`SELECT id, body FROM inbox WHERE conv IS NULL AND sub = ? AND ref_id = ? AND ref_fp = ? AND sender = ?`,
		envelope.SubStatus, id, a.Self().Fingerprint(), from)
	if err != nil {
		return nil, nil, err
	}
	var controls []controlRow
	for rows.Next() {
		c := controlRow{sub: envelope.SubStatus, author: from, refID: id, refFP: a.Self().Fingerprint()}
		if err := rows.Scan(&c.id, &c.body); err != nil {
			rows.Close()
			return nil, nil, err
		}
		controls = append(controls, c)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return nil, nil, err
	}
	if v, ok := execViews(controls)[ControlRef{ID: id, Fingerprint: a.Self().Fingerprint()}]; ok {
		return nil, &v, nil
	}
	return nil, nil, nil
}

// Most conversations contain no excerpt. Keep that exception off the
// full inbox path on every worker wake, including for pre-upgrade rows.
const replyExcerptSchema = `CREATE INDEX inbox_conv_excerpt ON inbox(conv,id) WHERE sub='excerpt';`

// An answer may name the request's logical ID or any of its physical
// copies, including a local-only job. Read the candidate rows in the
// same statement as the request. This selects no winner: projection
// still checks erasure, controls, authorship, and the exact shown copies.
// Excerpts carry the original reply inside the admitted body.
const replyParents = `WITH asked(chat,lid) AS (VALUES (?,?)), parents(id) AS (
	SELECT lid FROM asked
	UNION ALL SELECT id FROM asked a JOIN outbox o ON o.conv=a.chat AND o.lid=a.lid
	UNION ALL SELECT id FROM asked a JOIN inbox i ON i.conv=a.chat AND i.lid=a.lid AND i.local=1
	UNION ALL SELECT id FROM asked a JOIN skipped_copies c ON c.conv=a.chat AND c.lid=a.lid
) `

const replyIn = ` AND i.id IN (
	SELECT id FROM inbox WHERE +conv=(SELECT chat FROM asked) AND reply_to IN parents AND kind IN ('answer','result')
	UNION ALL SELECT id FROM inbox WHERE conv=(SELECT chat FROM asked) AND sub='excerpt'
)`

const replyOut = ` AND o.lid IN (
	SELECT lid FROM asked
	UNION ALL SELECT lid FROM outbox WHERE +conv=(SELECT chat FROM asked) AND reply_to IN parents AND kind IN ('answer','result')
)`

// convReply is legacyReply for conversation request lid: the answer its
// target sent (an agent's, through its participation), or for a request to
// the conversation's people, the first answer from one of them; else where
// the request stands (its host's status, or this device's own job).
func (a *Agent) convReply(conv, lid string) (*AwaitedAnswer, *ExecView, error) {
	msgs, err := a.conversationMessages(conv, "", &contextMessageSelection{Only: &contextOnly{awaitLID: lid}})
	if err != nil {
		return nil, nil, err
	}
	var request *ConvMessage
	for i := range msgs {
		if msgs[i].Dir == "out" && msgs[i].Via == "" && msgs[i].LID == lid && msgs[i].Sub == "" && !envelope.TopicMetadata(msgs[i].TopicEvent) {
			request = &msgs[i]
			break
		}
	}
	if request == nil {
		// The local job is authoritative even without a remote envelope.
		// Chat projection omits local inbox rows to avoid showing the job
		// twice; a retained wait must still observe that exact own request.
		var m ConvMessage
		var target string
		err := a.store.db.QueryRow(`SELECT id,lid,coalesce(pid,''),coalesce(target,''),state FROM inbox i
			WHERE conv=? AND lid=? AND sender=? AND verified_by=? AND local=1
			AND kind IN (?,?) AND ref_id IS NULL AND coalesce(sub,'')='' AND NOT `+erasedIn,
			conv, lid, a.Address, a.Self().Fingerprint(), envelope.KindQuestion, envelope.KindTask).Scan(&m.ID, &m.LID, &m.PID, &target, &m.Job)
		if errors.Is(err, sql.ErrNoRows) {
			return nil, nil, ErrNoMessage
		}
		if err != nil {
			return nil, nil, err
		}
		if target != "" {
			if err := json.Unmarshal([]byte(target), &m.Target); err != nil {
				return nil, nil, err
			}
		}
		request = &m
	}
	ids := map[string]bool{request.ID: true, request.LID: true}
	for _, c := range request.Copies {
		ids[c.ID] = true
	}
	for i := range msgs {
		m := &msgs[i]
		if m.Sub != "" || m.Kind != envelope.KindAnswer && m.Kind != envelope.KindResult || !ids[m.ReplyTo] || m.Deleted || envelope.TopicMetadata(m.TopicEvent) {
			continue
		}
		if request.Target != nil {
			if m.PID != request.PID || m.From != request.Target.Address {
				continue
			}
		} else if m.Dir != "in" || m.History {
			continue
		}
		return &AwaitedAnswer{ID: m.ID, From: m.From, Kind: m.Kind, Status: m.status, Body: m.Body, AgentID: m.AgentID, Conv: conv}, nil, nil
	}
	if request.Exec != nil {
		v := *request.Exec
		return nil, &v, nil
	}
	if request.Job != "" { // this device's own agent runs it
		if public, detail, ok := statusOf(request.Job); ok {
			return nil, &ExecView{State: public, Detail: detail, Host: a.Address}, nil
		}
	}
	return nil, nil, nil
}

// subscribeLocalChanges connects before a reader's first storage check. The
// existing daemon socket coalesces wakes; closing the connection stops its
// reader without adding a poller or a second Hub stream.
func (a *Agent) subscribeLocalChanges() (net.Conn, <-chan struct{}, <-chan struct{}, error) {
	conn, err := net.DialTimeout("unix", changesSockPath(a.home), time.Second)
	if err != nil {
		return nil, nil, nil, ErrDaemonNotRunning
	}
	woke := make(chan struct{}, 1)
	gone := make(chan struct{})
	go func() {
		defer close(gone)
		buf := make([]byte, 64)
		for {
			if _, err := conn.Read(buf); err != nil {
				return
			}
			select {
			case woke <- struct{}{}:
			default:
			}
		}
	}()
	return conn, woke, gone, nil
}

// AwaitRoomReply keeps RoomReply's complete current scope and attribution
// checks, running them only after existing local daemon wakes.
func (a *Agent) AwaitRoomReply(ctx context.Context, cause, request string) (*ConvMessage, error) {
	return a.awaitRoomReply(ctx, func() (*ConvMessage, error) { return a.RoomReply(cause, request) })
}

func (a *Agent) awaitRoomReply(ctx context.Context, check func() (*ConvMessage, error)) (*ConvMessage, error) {
	conn, woke, gone, err := a.subscribeLocalChanges()
	if err != nil {
		return nil, err
	}
	defer conn.Close()
	for {
		reply, err := check()
		if err != nil || reply != nil {
			return reply, err
		}
		select {
		case <-ctx.Done():
			return nil, ctx.Err()
		case <-woke:
		case <-gone:
			if reply, err := check(); err != nil || reply != nil {
				return reply, err
			}
			return nil, ErrDaemonNotRunning
		}
	}
}
