package client

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"strings"
	"time"

	"github.com/misunders2d/agentnet/internal/envelope"
	"github.com/misunders2d/agentnet/internal/protocol"
)

// Read-only views for the local messenger page. Threads are derived from
// today's reply links on every read: nothing new is stored, so a message
// whose parent arrives late simply joins its thread next time.
//
// These views are one installation's device history (version 1). Messages
// of a conversation (a DM, version 2) are never part of them: they are shown
// through the conversation APIs (agentnet dm), not as device threads; only
// PageReview names the conversation items waiting for the person.

// ThreadSummary is one reply-linked conversation with one peer.
type ThreadSummary struct {
	Redirect string    `json:"redirect,omitempty"` // reviewed merge destination; navigation only
	Conv     string    `json:"conv,omitempty"`
	ID       string    `json:"id"` // earliest message of the thread (derived, not stored)
	Peer     string    `json:"peer"`
	Title    string    `json:"title"` // first line of the first message
	Last     string    `json:"last"`  // first line of the latest message
	LastAt   time.Time `json:"last_at"`
	Count    int       `json:"count"`
	Review   int       `json:"review"`  // received items waiting for a decision here
	Unread   int       `json:"unread"`  // effective personal unread turns (review notices not counted)
	Running  int       `json:"running"` // received items the worker is on
	Waiting  bool      `json:"waiting"` // a question or task sent here has no reply yet (a conversation topic: its executor's current word says it waits or runs)

	WorkWaiting bool `json:"-"` // direct-thread clock requires current work evidence

	// Notices counts open review notices: reports from another machine that
	// requests wait for a person there. They are not decisions here.
	Notices    int  `json:"notices"`
	NoticeOnly bool `json:"notice_only"` // every message in the thread is a review notice

	// The thread as a topic (topics.go): active, done or archived; who made
	// it done; the first line of the agent's final reply and which device
	// sent it, when the agent did; whether anything in it is still open
	// (then it is never archived); and the person's own name for it here,
	// with the automatic one (its first line) kept beside it.
	State       string   `json:"state"`
	DoneBy      string   `json:"done_by,omitempty"`
	Conclusion  string   `json:"conclusion,omitempty"`
	ConcludedBy string   `json:"concluded_by,omitempty"`
	Pending     bool     `json:"pending"`
	PendingIDs  []string `json:"pending_ids,omitempty"` // exact visible requests/notices keeping Pending true
	Unconfirmed int      `json:"unconfirmed,omitempty"` // pending requests with no current word from their executor (topicWaiting): nothing guessed
	Renamed     bool     `json:"renamed,omitempty"`
	AutoTitle   string   `json:"auto_title,omitempty"`
	// QuietSince is when it went quiet: its last message, or a later Mark
	// done or Reopen here. Archived counts from it.
	QuietSince time.Time `json:"quiet_since"`

	// The original exchange destination is resolved before personal placement.
	// Current defaults and a moved/latest display row never choose its agent.
	AgentID     string `json:"agent_id,omitempty"`
	AgentHost   string `json:"agent_host,omitempty"`
	AgentLegacy bool   `json:"agent_legacy,omitempty"`
	AgentKey    string `json:"agent_key,omitempty"`

	firstID, lastID, conclusionID, custom string  // what topicText reads, and the name set here
	titleLine, lastLine, conclusionLine   *string // bounded resolved controls, never original bodies
}

// threadRow is what a summary needs to know about one message.
type threadRow struct {
	link
	atMS        int64 // local arrival precision used by the compact unread projection
	destination DirectDestination
	topic       string // personal display placement; never an execution binding
	organized   bool
	localJob    bool    // local execution state without changing reply direction
	execState   string  // exact target's admitted execution report
	execStale   bool    // that report may be old news (ExecView.Stale)
	key         string  // admitted original author key, including own-history replicas
	preview     *string // edited/deleted display, resolved in the existing controls pass
	deleted     bool
	in          bool
	kind        string
	state       string
	topicDone   bool
	status      string // the outcome an answer or result carries
	unread      bool
	notice      bool // in only: a review notice (see envelope.StatusReviewNotice)
	replied     bool // out only: a received message replies to it
	selected    bool // in only: local receiver input, not a remote execution job
	// agent is the agent it names: a request's target, an output's author.
	agent string
}

// DeviceUnreadRef is compact display/navigation metadata from the existing
// admitted device-thread pass. It confers no action authority.
type DeviceUnreadRef struct {
	Peer, Thread, ID, Author, Dir string
	TopicTitle                    string
	At                            time.Time
	Preview                       string
	Ready                         bool
}

// UnreadDevicePreviews hydrates only a bounded selected page. Resolved edits
// already ride the refs; original text uses the existing indexed firstLines.
func (a *Agent) UnreadDevicePreviews(refs []DeviceUnreadRef) (map[string]string, error) {
	if len(refs) > TopicPageMax {
		return nil, ErrTopicQuery
	}
	byPeer := map[string][]string{}
	out := map[string]string{}
	for _, r := range refs {
		if r.Ready {
			out[r.Peer+"\x00"+r.ID] = r.Preview
		} else {
			byPeer[r.Peer] = append(byPeer[r.Peer], r.ID)
		}
	}
	for peer, ids := range byPeer {
		lines, err := a.store.firstLines(peer, ids)
		if err != nil {
			return nil, err
		}
		for id, line := range lines {
			out[peer+"\x00"+id] = line
		}
	}
	return out, nil
}

// Threads lists every thread with every peer, archived topics included,
// most recent first: the overview's threads as a page that knows nothing
// of topics reads them (TopicOverview).
func (a *Agent) Threads() ([]ThreadSummary, error) {
	ts, _, err := a.TopicOverview(true)
	return ts, err
}

// peerThreadGroups unions the device-history messages with peer into
// reply-linked threads, each oldest first (its first id is the thread's
// ThreadSummary.ID), with each message's row (link filled in). A deleted
// thread's messages are not in rows, so they join no thread.
func (a *Agent) peerThreadGroups(peer string) ([][]string, map[string]threadRow, error) {
	all, err := a.store.peerLinks(peer)
	if err != nil {
		return nil, nil, err
	}
	return a.peerThreadGroupsFromLinks(peer, all)
}

func (a *Agent) peerThreadGroupsFromLinks(peer string, all []link) ([][]string, map[string]threadRow, error) {
	rows, err := a.store.threadRows(peer, a.Address, a.Self().Fingerprint())
	if err != nil {
		return nil, nil, err
	}
	controls, err := a.store.legacyControls(peer, a.Address, a.Self().Fingerprint())
	if err != nil {
		return nil, nil, err
	}
	owner, err := attentionOwner(a.store.db)
	if err != nil {
		return nil, nil, err
	}
	refs := make([]protocol.ReadRef, 0, len(rows))
	for id, r := range rows {
		refs = append(refs, protocol.ReadRef{Fingerprint: r.key, LID: id})
	}
	marks, err := loadAttentionMarks(a.store.db, owner, refs)
	if err != nil {
		return nil, nil, err
	}
	resolved := resolveControls(controls, legacyAuthority(peer, a.Address, a.Self().Fingerprint()))
	for id, r := range rows {
		ref := protocol.ReadRef{Fingerprint: r.key, LID: id}
		display := resolved[ControlRef{ID: id, Fingerprint: r.key}]
		if display.Deleted {
			line := "Message deleted"
			r.preview = &line
			r.deleted = true
		} else if display.Edited {
			line := BodyPreview(display.Text)
			r.preview = &line
		}
		r.unread = !r.notice && normalAttentionMessage(r.kind) && !display.Deleted && attentionUnread(marks[ref], r.in && r.unread)
		rows[id] = r
	}
	execs := execViews(controls)
	for id, r := range rows {
		if r.in || (r.kind != envelope.KindQuestion && r.kind != envelope.KindTask) {
			continue
		}
		if e, ok := execs[ControlRef{ID: id, Fingerprint: r.key}]; ok && e.Host == peer {
			e.settle(a.hostConnected(peer), "", 0, time.Now().Unix())
			if err := a.projectRevokedExec(&e, e.sourceKey); err != nil {
				return nil, nil, err
			}
			r.execState, r.execStale = e.State, e.Stale
			rows[id] = r
		}
	}
	var links []link // device history only: rows has no conversation messages
	for _, l := range all {
		if _, ok := rows[l.id]; ok {
			links = append(links, l)
		}
	}
	if len(links) == 0 {
		return nil, rows, nil
	}
	// Union reply-linked messages into threads.
	parent := map[string]string{}
	var find func(string) string
	find = func(x string) string {
		for parent[x] != x {
			parent[x] = parent[parent[x]]
			x = parent[x]
		}
		return x
	}
	for _, l := range links {
		parent[l.id] = l.id
	}
	for _, l := range links {
		if _, ok := parent[l.replyTo]; ok && l.replyTo != "" && rows[l.id].destination == rows[l.replyTo].destination {
			parent[find(l.id)] = find(l.replyTo)
		}
	}
	byID := map[string]link{}
	grouped := map[string][]string{}
	for _, l := range links {
		byID[l.id] = l
		r := find(l.id)
		grouped[r] = append(grouped[r], l.id)
	}
	var groups [][]string
	for _, g := range grouped {
		sortThread(g, byID)
		for _, id := range g {
			r := rows[id]
			r.link = byID[id]
			rows[id] = r
		}
		groups = append(groups, g)
	}
	organized, err := a.organizeDirectGroups(peer, groups, rows)
	return organized, rows, err
}

// conversationPeersQuery enumerates every peer address this installation has
// exchanged device-history messages with, using covering partial indexes on
// conv IS NULL instead of scanning the 4-branch device_thread_links view (MEL-928).
const conversationPeersQuery = `SELECT DISTINCT coalesce(h.peer, i.sender) FROM inbox i INDEXED BY inbox_direct_peer LEFT JOIN device_history_rows h ON h.storage='in' AND h.id=i.id WHERE i.conv IS NULL
UNION
SELECT DISTINCT coalesce(h.peer, o.recipient) FROM outbox o INDEXED BY outbox_direct_peer LEFT JOIN device_history_rows h ON h.storage='out' AND h.id=o.id WHERE o.conv IS NULL`

// conversationPeers lists every address this installation has exchanged
// device-history messages with (conversation messages left out).
func (s *store) conversationPeers() ([]string, error) {
	rows, err := s.db.Query(conversationPeersQuery)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []string
	for rows.Next() {
		var p string
		if err := rows.Scan(&p); err != nil {
			return nil, err
		}
		out = append(out, p)
	}
	return out, rows.Err()
}

// threadRows reads direction, kind, state and read state for every
// device-history message exchanged with peer, which sent questions or
// tasks have a reply, and the agent each names: a request's target agent,
// or an output's author (a received request's agent_id is its local
// executor, never its sender's word).
func (s *store) threadRows(peer, self, selfFP string) (map[string]threadRow, error) {
	out := map[string]threadRow{}
	// A review notice is exactly the shape the store files as one (see
	// receivedNotice); a reply or a message with files never is.
	rows, err := s.db.Query(`SELECT id, kind, state, read_at IS NULL, coalesce(reply_to, ''), coalesce(status, ''), (`+receivedNotice+`), EXISTS(SELECT 1 FROM reply_receiver_inputs x WHERE x.inbox_id=inbox.id),
		CASE WHEN kind IN ('`+envelope.KindQuestion+`', '`+envelope.KindTask+`') THEN coalesce(json_extract(target, '$.agent_id'), '') ELSE coalesce(agent_id, '') END,topic_done,l.thread_key,l.thread_dir,coalesce(json_extract(target,'$.address'),CASE WHEN kind IN ('question','task') OR (kind='message' AND reply_to IS NULL) THEN (SELECT recipient FROM device_history_rows WHERE storage='in' AND id=inbox.id) END,''),coalesce(json_extract(target,'$.fingerprint'),(SELECT recipient_fp FROM device_history_rows WHERE storage='in' AND id=inbox.id),''),coalesce(received_ms,received_at*1000)
		FROM inbox JOIN (SELECT id AS thread_id,direction AS thread_dir,author_fp AS thread_key FROM device_thread_links WHERE peer=? AND storage='in') l ON l.thread_id=inbox.id WHERE conv IS NULL AND ref_id IS NULL AND coalesce(sub,'') NOT IN `+recordSubs+` AND NOT `+erasedInFor("inbox"),
		envelope.KindMessage, envelope.StatusReviewNotice, peer)
	if err != nil {
		return nil, err
	}
	replies := map[string]bool{}
	for rows.Next() {
		var r threadRow
		var status string
		var direction string
		var host, hostKey string
		if err := rows.Scan(&r.id, &r.kind, &r.state, &r.unread, &r.replyTo, &status, &r.notice, &r.selected, &r.agent, &r.topicDone, &r.key, &direction, &host, &hostKey, &r.atMS); err != nil {
			rows.Close()
			return nil, err
		}
		r.in, r.status = direction == "in", status
		if host != "" {
			r.destination = DirectDestination{Host: host, Fingerprint: hostKey, AgentID: r.agent}
		} else if r.kind == envelope.KindQuestion || r.kind == envelope.KindTask {
			if r.in {
				r.destination = DirectDestination{Host: self, Fingerprint: selfFP}
			} else {
				r.destination = DirectDestination{Host: peer, Fingerprint: hostKey}
			}
		} else if r.kind == envelope.KindAnswer || r.kind == envelope.KindResult || status == envelope.StatusProgress {
			if r.in {
				r.destination = DirectDestination{Host: peer, Fingerprint: r.key, AgentID: r.agent}
			} else {
				r.destination = DirectDestination{Host: self, Fingerprint: selfFP, AgentID: r.agent}
			}
		}
		if r.destination.Host == "" && r.replyTo == "" {
			r.destination = DirectDestination{Host: self, Fingerprint: selfFP}
		}
		out[r.id] = r
		if r.in && r.replyTo != "" && status != envelope.StatusProgress {
			replies[r.replyTo] = true
		}
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return nil, err
	}
	rows, err = s.db.Query(`SELECT id, coalesce(json_extract(envelope, '$.kind'), ''), state, coalesce(status, ''), coalesce(json_extract(target, '$.agent_id'), agent_id, ''),topic_done,
		(coalesce(json_extract(envelope,'$.kind'),'')='message' AND coalesce(status,'')='review_notice' AND reply_to IS NULL AND NOT EXISTS(SELECT 1 FROM sent_attachments a WHERE a.message_id=o.id)),
		l.thread_dir,coalesce(reply_to,''),l.thread_key,coalesce(json_extract(target,'$.address'),''),coalesce(json_extract(target,'$.fingerprint'),recipient_fp,''),coalesce(created_ms,created_at*1000)
		FROM outbox o JOIN (SELECT id AS thread_id,direction AS thread_dir,author_fp AS thread_key FROM device_thread_links WHERE peer=? AND storage='out') l ON l.thread_id=o.id WHERE conv IS NULL AND ref_id IS NULL AND coalesce(sub,'') NOT IN `+recordSubs+` AND NOT `+erasedOut, peer, selfFP)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var r threadRow
		var direction string
		var host, hostKey string
		if err := rows.Scan(&r.id, &r.kind, &r.state, &r.status, &r.agent, &r.topicDone, &r.notice, &direction, &r.replyTo, &r.key, &host, &hostKey, &r.atMS); err != nil {
			return nil, err
		}
		r.in = direction == "in"
		if host != "" {
			r.destination = DirectDestination{Host: host, Fingerprint: hostKey, AgentID: r.agent}
		} else if r.kind == envelope.KindQuestion || r.kind == envelope.KindTask {
			r.destination = DirectDestination{Host: peer, Fingerprint: hostKey}
		} else if r.kind == envelope.KindAnswer || r.kind == envelope.KindResult || r.status == envelope.StatusProgress {
			if r.in {
				r.destination = DirectDestination{Host: peer, Fingerprint: r.key, AgentID: r.agent}
			} else {
				r.destination = DirectDestination{Host: self, Fingerprint: selfFP, AgentID: r.agent}
			}
		}
		if r.key == "" {
			r.key = selfFP
		}
		if r.in && r.replyTo != "" && r.status != envelope.StatusProgress {
			replies[r.replyTo] = true
		}
		if r.destination.Host == "" && r.replyTo == "" {
			r.destination = DirectDestination{Host: peer, Fingerprint: hostKey}
		}
		r.replied = replies[r.id]
		out[r.id] = r
	}
	for id, r := range out {
		r.replied = replies[id]
		out[id] = r
	}
	resolveDirectDestinations(out)
	return out, rows.Err()
}

// Why a conversation item waits for the person here (ConvReview.Reason).
const (
	ReviewAwaiting    = "agent_awaiting"    // a request to this device's agent waits for a one-time accept (Accept)
	ReviewNeedsHuman  = "agent_needs_human" // this device's agent said the person must decide (Accept reruns it, Resolve closes it)
	ReviewInterrupted = "agent_interrupted" // this device's agent's run was interrupted (the daemon stopped): Accept reruns it, Resolve closes it
	ReviewRunning     = "agent_running"     // visible while running or stopping; the existing cancel action stops it
	ReviewInvite      = "agent_invite"      // an invitation for this device's agent waits for its person (AcceptParticipation, DeclineParticipation)
	ReviewHeldTurn    = "person_turn"       // a question or task for the person, held in its conversation: answered there, never run
)

// ConvReview is a conversation item waiting for the person here, with the
// conversation it belongs to, so the page opens exactly that one. Listing
// or opening it decides nothing: a request is decided by its ID (Accept,
// Resolve), an invitation by its PID (AcceptParticipation,
// DeclineParticipation), as anywhere else.
type ConvReview struct {
	AgentAuthor bool             `json:"-"` // admitted author role; only for local retry presentation
	Target      *envelope.Target `json:"target,omitempty"`
	Role        string           `json:"role,omitempty"`
	Reason      string           `json:"reason"`
	Conv        string           `json:"conv"`
	PID         string           `json:"pid,omitempty"`
	ID          string           `json:"id,omitempty"` // the request or turn; an invitation has none (its PID names it)
	From        string           `json:"from"`         // the asking or inviting device
	Kind        string           `json:"kind,omitempty"`
	State       string           `json:"state,omitempty"`
	Body        string           `json:"body"` // the request or turn, or the invitation's note
	TextID      string           // names the text in Body (AcceptShown)
	Detail      string           `json:"detail,omitempty"` // why it waits, as recorded here
	At          time.Time        `json:"at"`
	Unread      bool             `json:"unread,omitempty"`
}

// ReviewPage is what waits for the person, as the page lists it: device
// history items (Device), conversation items decided here (Conv: requests
// to this device's agent and invitations for it) and person turns held in
// conversations (Held), listed apart: they are answered in the
// conversation, never accepted or run.
type ReviewPage struct {
	Device []Message
	Conv   []ConvReview
	Held   []ConvReview
}

// PageReview is Review for the page. An invitation is listed while it waits
// for this person's decision; one this device consented to itself never
// waits, so it is never listed. A participation that cannot be resolved
// here now is left out (and logged): one conversation's trouble never takes
// the page with it.
func (a *Agent) PageReview() (ReviewPage, error) {
	var p ReviewPage
	var err error
	args := append(append([]any{}, reviewStates...), envelope.KindMessage, envelope.StatusReviewNotice)
	if p.Device, err = a.store.messages(` WHERE conv IS NULL AND `+inReview+` AND NOT ((`+receivedNotice+`) AND `+revokedInboxSender+`)`, args...); err != nil {
		return p, err
	}
	// A request to this device's agent, as Accept and Resolve take it. One
	// whose turn is erased here still waits: it is kept until its work ends.
	requests, err := a.store.convReview(`i.pid IS NOT NULL AND i.replica = 0 AND i.kind IN (?, ?) AND i.state IN (?, ?, ?, ?, ?)`,
		envelope.KindQuestion, envelope.KindTask, stateAwaiting, stateNeedHuman, stateInterrupt, stateRunning, stateCancelReq)
	if err != nil {
		return p, err
	}
	for i := range requests {
		requests[i].Body, requests[i].TextID = requestTextNow(a.store.db, requests[i].ID, requests[i].Body)
	}
	p.Conv = a.stillDecidable(requests)
	invites, err := a.hostInvites()
	if err != nil {
		return p, err
	}
	p.Conv = append(p.Conv, invites...)
	// A held turn erased here is gone with its conversation: nothing waits on
	// it. One this person sent from another of their devices is theirs ("out"
	// in the conversation), not held for them.
	held, err := a.store.convReview(`i.state = ? AND NOT `+erasedIn, stateConvHeld)
	if err != nil {
		return p, err
	}
	own := a.ownDevices()
	for _, r := range held {
		if !own[r.From] {
			p.Held = append(p.Held, r)
		}
	}
	return p, nil
}

// stillDecidable leaves out the requests whose participation ended here
// (dismissed, declined or in conflict): the worker only closes those
// (agentVerdict), so accepting one decides nothing. A request whose
// participation cannot be resolved now stays listed.
func (a *Agent) stillDecidable(requests []ConvReview) []ConvReview {
	ended := map[string]bool{}
	seen := map[string]bool{}
	var out []ConvReview
	for _, r := range requests {
		key := r.Conv + "/" + r.PID
		if !seen[key] {
			seen[key] = true
			info, err := a.participation(r.Conv, r.PID)
			switch {
			case err == nil:
				ended[key] = info.State == PartDismissed || info.State == PartDeclined || info.State == PartConflict
			case !errors.Is(err, ErrNoParticipation) && !errors.Is(err, ErrGroupContextPending):
				a.Logf("needs-you: participation %s of %s: %v", r.PID, r.Conv, err)
			}
		}
		if !ended[key] {
			out = append(out, r)
		}
	}
	return out
}

// convReview lists the received conversation rows (alias i) matching where,
// oldest first; selected local receiver input is never among them.
func (s *store) convReview(where string, args ...any) ([]ConvReview, error) {
	rows, err := s.db.Query(`SELECT i.id, i.conv, coalesce(i.pid, ''), i.sender, i.kind, i.state, i.body, coalesce(i.detail, ''), i.received_at, i.read_at IS NULL, coalesce(i.target, ''), coalesce(i.human, '')
		FROM inbox i WHERE i.conv IS NOT NULL AND `+where+` AND NOT EXISTS (SELECT 1 FROM reply_receiver_inputs ri WHERE ri.inbox_id = i.id)
		ORDER BY i.received_at, i.id`, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []ConvReview
	for rows.Next() {
		var r ConvReview
		var at int64
		var target, human string
		if err := rows.Scan(&r.ID, &r.Conv, &r.PID, &r.From, &r.Kind, &r.State, &r.Body, &r.Detail, &at, &r.Unread, &target, &human); err != nil {
			return nil, err
		}
		if target != "" {
			if err := json.Unmarshal([]byte(target), &r.Target); err != nil {
				return nil, err
			}
		}
		if human != "" && (r.State == stateInterrupt || r.State == stateNeedHuman) {
			var h envelope.HumanTurn
			if err := json.Unmarshal([]byte(human), &h); err != nil {
				return nil, err
			}
			r.AgentAuthor = h.AgentAuthor()
		}
		r.At = time.Unix(at, 0)
		switch r.State {
		case stateAwaiting:
			r.Reason = ReviewAwaiting
		case stateNeedHuman:
			r.Reason = ReviewNeedsHuman
		case stateInterrupt:
			r.Reason = ReviewInterrupted
		case stateRunning, stateCancelReq:
			r.Reason = ReviewRunning
		default:
			r.Reason = ReviewHeldTurn
		}
		out = append(out, r)
	}
	return out, rows.Err()
}

// hostInvites lists the invitations for this device's agent that wait for
// its person's decision, as they resolve here now. A participation whose
// evidence is not here yet cannot be decided either, so it is not listed;
// one that fails to resolve is left out and logged. Each is listed at the
// time its first record naming this host reached this device: the time an
// inviter writes into it (ParticipationInfo.Invited) is only its claim.
func (a *Agent) hostInvites() ([]ConvReview, error) {
	tx, err := a.store.db.BeginTx(context.Background(), &sql.TxOptions{ReadOnly: true})
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()

	// This device's invitations, and those of this person's agents on their
	// other devices, decided from here too (MEL-864; OwnAgentElsewhere).
	mine := a.Address
	if me, ok, e := selfPersonIn(tx, a.Address); e == nil && ok && me.info.Person != "" {
		mine = me.info.Person
	}
	rows, err := tx.Query(`SELECT conv, pid, min(received_at) FROM participation_events WHERE type IN (?, ?) AND (json_extract(event, '$.host.address') = ? OR json_extract(event, '$.host.person') = ?)
		GROUP BY conv, pid ORDER BY min(received_at), conv, pid`, protocol.EventInvite, protocol.EventScope, a.Address, mine)
	if err != nil {
		return nil, err
	}
	type named struct {
		conv, pid string
		at        int64
	}
	var all []named
	for rows.Next() {
		var n named
		if err := rows.Scan(&n.conv, &n.pid, &n.at); err != nil {
			rows.Close()
			return nil, err
		}
		all = append(all, n)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return nil, err
	}
	// Reuse the conversation's verified membership only inside this snapshot.
	// Every PID still resolves its own events and proofs, including held and
	// historical decisions. loadHosts extends chains with PID-specific hosts.
	type membership struct {
		m   dmMembers
		err error
	}
	type pending struct {
		info ParticipationInfo
		at   int64
	}
	byConv := make(map[string]membership)
	var waiting []pending
	for _, n := range all {
		entry, ok := byConv[n.conv]
		if !ok {
			entry.m, entry.err = membersIn(tx, n.conv)
			byConv[n.conv] = entry
		}
		info, err := ParticipationInfo{}, entry.err
		if err == nil {
			m := entry.m
			m.hosts = nil
			m.chains = cloneChains(m.chains)
			info, err = participationIn(tx, n.conv, n.pid, m, a.Address)
		}
		if errors.Is(err, ErrNoParticipation) || errors.Is(err, ErrGroupContextPending) {
			continue
		}
		if err != nil {
			a.Logf("needs-you: invitation %s of %s left out: %v", n.pid, n.conv, err)
			continue
		}
		if info.State == PartInvited {
			waiting = append(waiting, pending{info, n.at})
		}
	}
	// Remote decision and linked-device presentation use their normal reads.
	if err := tx.Rollback(); err != nil {
		return nil, err
	}
	var out []ConvReview
	for _, invite := range waiting {
		info := invite.info
		elsewhere := !info.HostHere && a.OwnAgentElsewhere(info) // decided from here, run there (MEL-864)
		if !info.HostHere && !elsewhere || info.OwnerInvited || info.Role == protocol.RoleHuman && info.Held != 0 {
			continue
		}
		detail := info.Inviter.Label + " invited your agent. Nothing runs unless you accept."
		if elsewhere {
			// A decision sent from here no longer needs the person; a refusal
			// lists it again with its reason.
			action, refused, _, err := a.InviteDecisionSent(info.PID)
			if err != nil {
				return nil, err
			}
			if action != "" && refused == "" {
				continue
			}
			detail = info.Inviter.Label + " invited your agent on " + info.Host.Address + ". Nothing runs unless you accept."
			if refused != "" {
				detail = info.Host.Address + " did not apply your decision: " + refused
			}
		}
		if info.Role == protocol.RoleHuman {
			detail = info.Inviter.Label + " invited you to join this conversation as a guest."
		}
		out = append(out, ConvReview{Reason: ReviewInvite, Role: info.Role, Conv: info.Conv, PID: info.PID, From: info.Inviter.Address,
			Body: info.Note, Detail: detail, At: time.Unix(invite.at, 0)})
	}
	return out, nil
}

func firstLine(s string) string {
	s, _, _ = strings.Cut(s, "\n")
	if r := []rune(s); len(r) > 120 {
		s = string(r[:119]) + "…"
	}
	return s
}

// Quarantined is a received envelope held back from the inbox.
type Quarantined struct {
	ID         string    `json:"id"`
	Sender     string    `json:"sender"`
	DetailCode string    `json:"detail_code,omitempty"`
	Reason     string    `json:"reason"` // "key_changed" (waits for trust) or "invalid"
	ReceivedAt time.Time `json:"received_at"`
	// Copies counts later envelopes of this same record from the same
	// sender, held with it (heldcopy.go); LastAt is when the newest came.
	// Each copy keeps its own row, receipt and exact ID (InspectInboxNotices).
	Copies int        `json:"copies,omitempty"`
	LastAt *time.Time `json:"last_at,omitempty"`
	// Logical names the record the copy carries (heldLogicalKey); "" when it
	// was held before it opened, or before this was recorded. Size is the
	// retained envelope's length: older copies are counted by it instead.
	Logical string `json:"logical,omitempty"`
	Size    int    `json:"size,omitempty"`
}

// Quarantine lists held-back envelopes, newest first. Their content is not
// shown: it did not verify, or the sender's key changed. A re-sent copy of a
// record still held is counted on that record's notice, not listed again.
func (a *Agent) Quarantine() ([]Quarantined, error) {
	rows, err := a.store.db.Query(`SELECT id, sender, reason, received_at, detail_code, logical, length(envelope),
		(SELECT count(*) FROM quarantine c WHERE c.copy_of=q.id AND c.copy_of<>''), (SELECT coalesce(max(received_at),0) FROM quarantine c WHERE c.copy_of=q.id AND c.copy_of<>'')
		FROM quarantine q WHERE notice_archived=0 AND ` + heldOwnRow + ` ORDER BY received_at DESC, id`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []Quarantined
	for rows.Next() {
		var q Quarantined
		var at, last int64
		if err := rows.Scan(&q.ID, &q.Sender, &q.Reason, &at, &q.DetailCode, &q.Logical, &q.Size, &q.Copies, &last); err != nil {
			return nil, err
		}
		q.ReceivedAt = time.Unix(at, 0)
		if q.Copies > 0 {
			t := time.Unix(last, 0)
			q.LastAt = &t
		}
		out = append(out, q)
	}
	return out, rows.Err()
}

// PeerKey is what this installation knows about a peer's keys.
type PeerKey struct {
	Known   bool   `json:"known"`
	Pinned  string `json:"pinned,omitempty"`  // fingerprint of the pinned key
	Pending string `json:"pending,omitempty"` // fingerprint of a changed key waiting for trust
}

// PeerKeyOf reports the pinned and any pending key of address, locally.
func (a *Agent) PeerKeyOf(address string) (PeerKey, error) {
	pinned, pending, found, err := a.store.peer(address)
	if err != nil || !found {
		return PeerKey{}, err
	}
	k := PeerKey{Known: true, Pinned: pinned.Fingerprint()}
	if pending != nil {
		k.Pending = pending.Fingerprint()
	}
	return k, nil
}

// MarkRead acknowledges exact visible messages, including locally signed device sends.
func (a *Agent) MarkRead(ids []string) error { return a.MarkReadWithAttention(ids, nil) }

// ConvUnread lists, per conversation, the received messages not yet read.
func (a *Agent) ConvUnread() (map[string][]string, error) {
	convs, err := a.Conversations()
	if err != nil {
		return nil, err
	}
	out := map[string][]string{}
	for _, conv := range convs {
		msgs, e := a.ConversationMessages(conv.ID)
		if e != nil {
			return nil, e
		}
		for _, m := range msgs {
			if m.Unread {
				out[conv.ID] = append(out[conv.ID], m.ID)
			}
		}
	}
	return out, nil
}
