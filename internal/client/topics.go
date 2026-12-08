package client

import (
	"database/sql"
	"errors"
	"fmt"
	"slices"
	"sort"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"
	"unicode/utf8"

	"github.com/misunders2d/agentnet/internal/envelope"
	"github.com/misunders2d/agentnet/internal/protocol"
)

// Topics: an agent's separate conversations (device threads, uiview.go),
// each its own reply chain and so its own agent session (owner decisions
// 2026-10-04, docs/plans/TOPICS.md).
//
// A topic is active, done or archived. Done comes from the agent (the
// topic's latest request got its final answer or result with status done,
// as the topic's last message, and nothing in it is pending) or from the
// person (Mark done). Archived is derived: quiet for TopicArchiveAfter with
// nothing pending. A new message ends any mark the person set, so the topic
// is active again unless the new message itself makes it done. Archiving
// hides a topic from the overview only: nothing is ever deleted by it.
//
// Private names (topicsync.go) and marks (Mark done, Reopen, Archive:
// topicstatesync.go) sync between the person's current human devices; they
// never grant permission to run work.
// The derived states are the same on every device that holds the same
// messages. The browser device (engine.mjs) derives exactly the same.

// Topic tunables. Owner (2026-10-04): "this should all be easily changed,
// if needed — not via settings, but with code". They are the one place to
// change how topics behave; engine.mjs keeps the same values (TOPICS
// there), pinned by the parity test (internal/ui topics_browser_test.go).
const (
	TopicArchiveAfter = 7 * 24 * time.Hour // quiet this long with nothing pending: archived
	TopicPageDefault  = 50                 // topics in one page of the All topics list
	TopicPageMax      = 200                // the most a page may ask for
	TopicTitleMax     = 120                // characters in a name the person gives a topic
	topicLineScan     = 200                // characters of a first line read from the store (firstLine keeps 120)
	topicLineChunk    = 500                // message ids in one query for first lines (SQLite's bound-parameter limit is far above)
)

// Topic states (ThreadSummary.State) and who made a topic done (DoneBy).
const (
	TopicActive   = "active"
	TopicDone     = "done"
	TopicArchived = "archived"
	DoneByAgent   = "agent"
	DoneByYou     = "you"
)

// Marks the person sets on a topic (topic_state.mark).
const (
	topicMarkDone = "done"
	topicMarkOpen = "open" // reopened: active even if the agent had finished
)

// topicStateSchema keeps what the person set on topics here: a name of
// their own and the latest Mark done or Reopen, with the topic's message
// count then (a later message ends the mark). A topic is named by its
// earliest message (ThreadSummary.ID); a row naming any message of a
// topic still applies, so one whose earlier parent arrives late keeps it.
const topicStateSchema = `
CREATE TABLE topic_state(
  peer TEXT NOT NULL,
  topic TEXT NOT NULL,
  title TEXT,
  mark TEXT,
  mark_at INTEGER,
  mark_count INTEGER,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY(peer, topic));
`

// storeNow is the clock for the times this device stores on device-thread
// messages and topic marks, and for deriving topic states: time.Now.
// Two test-only seams move it: a build with the agentnet_testclock tag
// replaces storeClock at start (testclock.go: a disposable world's old
// history), and this package's own tests set testShift (seconds), which
// also runs device link expiries fast (MEL-885). Neither is ever set in a
// released program.
func storeNow() time.Time {
	return storeClock().Add(time.Duration(testShift.Load()) * time.Second)
}

var (
	storeClock = time.Now
	testShift  atomic.Int64
)

// topicLocal is what the person set on one topic here.
type topicLocal struct {
	Title     string `json:"title,omitempty"`
	Mark      string `json:"mark,omitempty"`
	MarkAt    int64  `json:"mark_at,omitempty"`
	MarkCount int    `json:"mark_count,omitempty"`
}

// topicVerdict is a topic's derived state.
type topicVerdict struct {
	State      string `json:"state"`
	DoneBy     string `json:"done_by,omitempty"`
	Conclusion string `json:"conclusion,omitempty"` // the id of the agent's final reply, when the agent made it done
	Pending    bool   `json:"pending"`
	QuietSince int64  `json:"quiet_since"`
}

// topicOpenIn are the states of a received message that still has work in
// it: a decision for the person, or a responder's run (or follow-up).
var topicOpenIn = map[string]bool{stateHeld: true, stateAwaiting: true, stateNeedHuman: true, statePending: true,
	stateAccepted: true, stateRunning: true, stateCancelReq: true, stateAgentWaiting: true, stateHelpersWaiting: true}

// topicUndelivered are the sent states no reply can follow: such a request
// waits on nobody, so it never keeps its topic from being archived.
var topicUndelivered = map[string]bool{stateFailed: true, stateNotDelivered: true, "expired": true, "quarantined": true}

// topicOpen reports whether one message keeps its topic pending.
func topicOpen(r threadRow, replied bool) bool {
	switch {
	case r.deleted:
		return false
	case r.notice:
		return r.state == stateNeedHuman // an open review notice
	case r.in || r.localJob:
		// An interrupted request waits for the person to run it again or
		// close it (reviewStates): open, like one held for them.
		return !r.selected && (topicOpenIn[r.state] || r.state == stateInterrupt && (r.kind == envelope.KindQuestion || r.kind == envelope.KindTask))
	}
	return (r.kind == envelope.KindQuestion || r.kind == envelope.KindTask) && !replied && !r.replied && !topicUndelivered[r.state] && !topicExecutionClosed(r.execState)
}

func topicExecutionClosed(state string) bool {
	switch state {
	case "done", "answered", "failed", "timeout", "cancelled", "stopped", "declined", "resolved", "not_run", "proposal", "unavailable":
		return true
	}
	return false // interrupted and needs_human still require an explicit decision
}

// topicWorkIn are the states of a request this device's agent runs that
// have work under way here: queued for the worker, waiting until it may
// run, running or stopping, or waiting for the agents its run asked. A
// person's decision here is Review instead.
var topicWorkIn = map[string]bool{statePending: true, stateAccepted: true, stateAgentWaiting: true, stateRunning: true, stateCancelReq: true, stateHelpersWaiting: true}

// topicExecWaits are the executor's states saying a request waits or runs
// there: queued, running, steered into a run, or held for its person
// (awaiting an OK, needs_human, interrupted).
var topicExecWaits = map[string]bool{"queued": true, "running": true, "steered": true, "awaiting": true, "needs_human": true, "interrupted": true}

// topicWaiting splits the pending rows of a conversation topic: waiting
// when one has evidence of work under way (a job here, or its executor's
// current word, not stale), and unconfirmed counting the requests run
// elsewhere with no current word: none, or only old news (ExecView.Stale).
// Neither decides, closes or hides anything; engine.mjs topicWaiting is the
// same function.
func topicWaiting(g []threadRow, pending []int) (waiting bool, unconfirmed int) {
	for _, i := range pending {
		switch r := g[i]; {
		case r.in || r.localJob:
			waiting = waiting || topicWorkIn[r.state]
		case r.kind != envelope.KindQuestion && r.kind != envelope.KindTask:
		case topicExecWaits[r.execState] && !r.execStale:
			waiting = true
		default:
			unconfirmed++
		}
	}
	return waiting, unconfirmed
}

// pendingTopicRows names the exact rows that keep a topic open. It is derived
// from retained history on every read, just like Pending; no decision is stored.
func pendingTopicRows(g []threadRow) []int {
	replied := map[string]bool{}
	for _, r := range g {
		if r.in && r.replyTo != "" && r.status != envelope.StatusProgress {
			replied[r.replyTo] = true
		}
	}
	var pending []int
	for i, r := range g {
		if topicOpen(r, replied[r.id]) {
			pending = append(pending, i)
		}
	}
	return pending
}

// deriveTopic is a topic's state from its messages (thread order, oldest
// first, at least one), what the person set on it here and the time now
// (unix seconds). engine.mjs deriveTopic is the same function.
func deriveTopic(g []threadRow, l topicLocal, now int64) topicVerdict {
	var v topicVerdict
	v.Pending = len(pendingTopicRows(g)) != 0
	last := g[len(g)-1]
	v.QuietSince = last.at
	live := l.Mark != "" && len(g) <= l.MarkCount // a later message ends the mark
	if live && l.MarkAt > v.QuietSince {
		v.QuietSince = l.MarkAt
	}
	switch {
	case live && l.Mark == topicMarkDone:
		v.DoneBy = DoneByYou
	case live && l.Mark == topicMarkOpen:
	case !v.Pending && last.topicDone && last.status == envelope.StatusDone &&
		(last.kind == envelope.KindAnswer || last.kind == envelope.KindResult):
		v.DoneBy, v.Conclusion = DoneByAgent, last.id
	}
	v.State = TopicActive
	if v.DoneBy != "" {
		v.State = TopicDone
	}
	if !v.Pending && (live && l.Mark == "archived" || now-v.QuietSince >= int64(TopicArchiveAfter/time.Second)) {
		v.State = TopicArchived
	}
	return v
}

// topicLocals reads what the person set on peer's topics here, by the id
// each row names.
func (s *store) topicLocals(peer string) (map[string]topicLocal, error) {
	rows, err := s.db.Query(`SELECT topic, coalesce(title, ''), coalesce(mark, ''), coalesce(mark_at, 0), coalesce(mark_count, 0) FROM topic_state WHERE peer = ?`, peer)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := map[string]topicLocal{}
	for rows.Next() {
		var id string
		var l topicLocal
		if err := rows.Scan(&id, &l.Title, &l.Mark, &l.MarkAt, &l.MarkCount); err != nil {
			return nil, err
		}
		out[id] = l
	}
	return out, rows.Err()
}

// localOf is the row for topic g: the one naming its earliest message, else
// one naming any of its messages.
func localOf(locals map[string]topicLocal, g []string) (topicLocal, string) {
	if l, ok := locals[g[0]]; ok {
		return l, g[0]
	}
	for _, id := range g[1:] {
		if l, ok := locals[id]; ok {
			return l, id
		}
	}
	return topicLocal{}, ""
}

// summarize is the summary of one topic g with peer, without its text
// (topicText fills it); self is this device's address.
func summarize(self, peer string, g []string, rows map[string]threadRow, l topicLocal, now int64) ThreadSummary {
	first, last := rows[g[0]], rows[g[len(g)-1]]
	if anchor, held := rows[directTopicID(g, rows)]; held {
		first = anchor
	}
	t := ThreadSummary{ID: directTopicID(g, rows), Peer: peer, Count: len(g), LastAt: time.Unix(last.at, 0), NoticeOnly: true, firstID: first.id, lastID: last.id, custom: l.Title, titleLine: first.preview, lastLine: last.preview}
	if d, err := directGroupDestination(g, rows); err == nil {
		t.AgentID, t.AgentHost, t.AgentKey = d.AgentID, d.Host, d.Fingerprint
	}
	facts := make([]threadRow, len(g))
	for i, id := range g {
		r := rows[id]
		facts[i] = r
		if t.AgentID == "" && (r.kind == envelope.KindQuestion || r.kind == envelope.KindTask || r.kind == envelope.KindAnswer || r.kind == envelope.KindResult || r.status == envelope.StatusProgress) {
			t.AgentLegacy = true
		}
		t.NoticeOnly = t.NoticeOnly && r.notice
		switch {
		case r.notice:
			if r.state == stateNeedHuman {
				t.Notices++
			}
			continue
		case r.in && !r.selected && (r.state == stateHeld || r.state == stateAwaiting || r.state == stateNeedHuman ||
			r.state == stateInterrupt && (r.kind == envelope.KindQuestion || r.kind == envelope.KindTask)): // reviewStates
			t.Review++
		case r.in && !r.selected && (r.state == stateRunning || r.state == stateCancelReq):
			t.Running++
		}
		if r.unread {
			t.Unread++
		}
		if !r.in && topicOpen(r, r.replied) {
			t.Waiting = true
		}
	}
	v := deriveTopic(facts, l, now)
	for _, i := range pendingTopicRows(facts) {
		t.PendingIDs = append(t.PendingIDs, facts[i].id)
	}
	t.State, t.DoneBy, t.Pending, t.conclusionID, t.QuietSince = v.State, v.DoneBy, v.Pending, v.Conclusion, time.Unix(v.QuietSince, 0)
	if v.Conclusion != "" {
		t.conclusionLine = rows[v.Conclusion].preview
		t.ConcludedBy = peer
		if !rows[v.Conclusion].in {
			t.ConcludedBy = self
		}
	}
	return t
}

// peerTopics summarizes every device thread with peer, without text.
func (a *Agent) peerTopics(peer string, now int64, unread ...*[]DeviceUnreadRef) ([]ThreadSummary, error) {
	groups, rows, err := a.peerThreadGroups(peer)
	if err != nil || len(groups) == 0 {
		return nil, err
	}
	locals, err := a.store.topicLocals(peer)
	if err != nil {
		return nil, err
	}
	out := make([]ThreadSummary, 0, len(groups))
	for _, g := range groups {
		l, _ := directTopicLocal(locals, g, rows)
		out = append(out, summarize(a.Address, peer, g, rows, l, now))
		if len(unread) > 0 && unread[0] != nil {
			for _, id := range g {
				r := rows[id]
				if !r.unread {
					continue
				}
				ref := DeviceUnreadRef{Peer: peer, Thread: directTopicID(g, rows), ID: id, Author: r.key, Dir: "out", At: time.Unix(r.at, 0)}
				if r.atMS != 0 {
					ref.At = time.UnixMilli(r.atMS)
				}
				if r.in {
					ref.Dir = "in"
				}
				if r.preview != nil {
					ref.Preview, ref.Ready = *r.preview, true
				}
				*unread[0] = append(*unread[0], ref)
			}
		}
	}
	return out, nil
}

// topicText fills the titles, last lines and conclusions of ts, all with
// peer, with one read of first lines (per topicLineChunk messages).
func (a *Agent) topicText(peer string, ts []*ThreadSummary) error {
	var ids []string
	for _, t := range ts {
		first := t.firstID
		if first == "" {
			first = t.ID
		}
		if t.titleLine == nil {
			ids = append(ids, first)
		}
		if t.lastLine == nil {
			ids = append(ids, t.lastID)
		}
		if t.conclusionID != "" && t.conclusionLine == nil {
			ids = append(ids, t.conclusionID)
		}
	}
	lines, err := a.store.firstLines(peer, ids)
	if err != nil {
		return err
	}
	line := func(id string, resolved *string) string {
		if resolved != nil {
			return *resolved
		}
		return lines[id]
	}
	for _, t := range ts {
		first := t.firstID
		if first == "" {
			first = t.ID
		}
		t.Title, t.Last = line(first, t.titleLine), line(t.lastID, t.lastLine)
		if t.conclusionID != "" {
			t.Conclusion = line(t.conclusionID, t.conclusionLine)
		}
		if t.custom != "" {
			t.AutoTitle, t.Title, t.Renamed = t.Title, t.custom, true
		}
	}
	return nil
}

// firstLines reads small first-line prefixes for ids exchanged with peer.
// Candidate mentions get a bounded first-line scan. Spoilers on that line
// need the body so a multiline closing delimiter is available before clipping.
func (s *store) firstLines(peer string, ids []string) (map[string]string, error) {
	out := map[string]string{}
	seen := map[string]bool{}
	var unique []string
	for _, id := range ids {
		if id != "" && !seen[id] {
			seen[id] = true
			unique = append(unique, id)
		}
	}
	firstLinePrefix := `substr(body, 1, ` + strconv.Itoa(topicLineScan) + `)`
	firstLineLength := `nullif(instr(body, char(10)), 0) - 1`
	line := `substr(body, 1, min(coalesce(` + firstLineLength + `, ` + strconv.Itoa(topicLineScan) + `), ` + strconv.Itoa(topicLineScan) + `))`
	// Preserve the small read for ordinary previews. A long canonical mention
	// can hide the start of a spoiler further along the first line.
	wide := `substr(body, 1, min(coalesce(` + firstLineLength + `, ` + strconv.Itoa(protocol.MaxBody) + `), ` + strconv.Itoa(protocol.MaxBody) + `))`
	line = `CASE WHEN instr(` + firstLinePrefix + `, '||') > 0 THEN body
		WHEN instr(` + firstLinePrefix + `, '](agentnet:') > 0 THEN
			CASE WHEN instr(` + wide + `, '||') > 0 THEN body ELSE ` + wide + ` END
		ELSE ` + line + ` END`
	if len(unique) == 0 {
		return out, nil
	}
	// Once, not with each chunk: the view reads all of this peer's rows, and a list
	// of its topics needs many chunks (MEL-748).
	links := map[string]bool{}
	linked, err := s.db.Query(`SELECT storage, id FROM device_thread_links WHERE peer=?`, peer)
	if err != nil {
		return nil, err
	}
	for linked.Next() {
		var storage, id string
		if err := linked.Scan(&storage, &id); err != nil {
			linked.Close()
			return nil, err
		}
		links[storage+"\x00"+id] = true
	}
	linked.Close()
	if err := linked.Err(); err != nil {
		return nil, err
	}
	for len(unique) > 0 {
		chunk := unique[:min(len(unique), topicLineChunk)]
		unique = unique[len(chunk):]
		marks := strings.TrimSuffix(strings.Repeat("?,", len(chunk)), ",")
		args := make([]any, 0, 2*len(chunk))
		for range 2 {
			for _, id := range chunk {
				args = append(args, id)
			}
		}
		rows, err := s.db.Query(`SELECT 'in', id, `+line+` FROM inbox WHERE conv IS NULL AND ref_id IS NULL AND id IN (`+marks+`)
			UNION ALL SELECT 'out', id, `+line+` FROM outbox WHERE conv IS NULL AND ref_id IS NULL AND id IN (`+marks+`)`, args...)
		if err != nil {
			return nil, err
		}
		for rows.Next() {
			var storage, id, l string
			if err := rows.Scan(&storage, &id, &l); err != nil {
				rows.Close()
				return nil, err
			}
			if links[storage+"\x00"+id] {
				out[id] = BodyPreview(l)
			}
		}
		rows.Close()
		if err := rows.Err(); err != nil {
			return nil, err
		}
	}
	return out, nil
}

// PeerTopics is one peer's topics as the overview counts them: archived
// topics are not in the overview's threads, only counted here.
type PeerTopics struct {
	Peer           string        `json:"peer"`
	Total          int           `json:"total"`           // topics with this peer (a thread of review notices only is not one)
	Archived       int           `json:"archived"`        // of those, archived
	ArchivedUnread int           `json:"archived_unread"` // unread messages in archived topics
	Latest         ThreadSummary `json:"latest"`          // the most recently active topic, whatever its state
}

// topicAgentKey is a device chat's row: the person (peer), or an agent by
// its host (else the peer), key and id. A legacy agent thread (no id) names
// no agent to group by, so its row is per peer too: deleting the chat never
// reaches another peer's threads. engine.mjs topicPeerKey and Comic's
// directChatKey are the same key.
func topicAgentKey(t ThreadSummary) string {
	if t.AgentID == "" && !t.AgentLegacy {
		return "human/" + t.Peer
	}
	host := t.AgentHost
	if host == "" {
		host = t.Peer
	}
	if t.AgentID == "" {
		return host + "/" + t.AgentKey + "//" + t.Peer
	}
	return host + "/" + t.AgentKey + "/" + t.AgentID
}

func addPeerTopic(c *PeerTopics, t ThreadSummary) {
	if t.NoticeOnly {
		return
	}
	if c.Total == 0 || newer(t, c.Latest) {
		c.Latest = t
	}
	c.Total++
	if t.State == TopicArchived {
		c.Archived++
		c.ArchivedUnread += t.Unread
	}
}

// TopicOverview is what the overview shows of device threads, newest
// first, and each peer's topic counts. A page that lists topics itself
// (the messenger: GET /api/overview?topics=1) asks without archived
// topics (listArchived false): they are only counted, and listed a page at
// a time by Topics. Every other page (the previous interface, installed
// skins) gets every thread, archived topics included, each with its state.
// Review-notice threads are always listed.
func (a *Agent) TopicOverview(listArchived bool) ([]ThreadSummary, []PeerTopics, error) {
	return a.topicOverview(listArchived, nil)
}

// TopicOverviewUnread collects refs while the existing thread rows are live;
// it never runs another conversation/history pass.
func (a *Agent) TopicOverviewUnread(listArchived bool, unread *[]DeviceUnreadRef) ([]ThreadSummary, []PeerTopics, error) {
	return a.topicOverview(listArchived, unread)
}

func (a *Agent) topicOverview(listArchived bool, unread *[]DeviceUnreadRef) ([]ThreadSummary, []PeerTopics, error) {
	cache := &a.topicCache
	cache.mu.Lock()
	defer cache.mu.Unlock()
	off := cache.off.Load()
	peers, current, err := a.keptPeerTopics(off)
	if err != nil {
		return nil, nil, err
	}
	var out []ThreadSummary
	var counts []PeerTopics
	for _, peer := range peers {
		e := current[peer]
		if unread != nil {
			*unread = append(*unread, e.unread...)
		}
		all := e.all // text below fills it in, under cache.mu
		c := PeerTopics{Peer: peer}
		var shown []*ThreadSummary
		for i := range all {
			t := &all[i]
			if !t.NoticeOnly {
				c.Total++
			}
			if t.State == TopicArchived && !t.NoticeOnly {
				c.Archived++
				c.ArchivedUnread += t.Unread
				if !listArchived {
					continue
				}
			}
			shown = append(shown, t)
		}
		byAgent := map[string]*PeerTopics{}
		for _, t := range all {
			if t.NoticeOnly {
				continue
			}
			key := topicAgentKey(t)
			c := byAgent[key]
			if c == nil {
				c = &PeerTopics{Peer: peer, Latest: t}
				byAgent[key] = c
			}
			addPeerTopic(c, t)
		}
		// Only what this list shows needs its text: thousands of archived topics'
		// lines are most of a cold list otherwise (MEL-748).
		var text []*ThreadSummary
		need := func(t *ThreadSummary) {
			if !e.text[t.ID] {
				e.text[t.ID] = true
				text = append(text, t)
			}
		}
		for _, t := range shown {
			need(t)
		}
		for _, c := range byAgent {
			if i := slices.IndexFunc(all, func(t ThreadSummary) bool { return t.ID == c.Latest.ID }); i >= 0 {
				need(&all[i])
			}
		}
		if err := a.topicText(peer, text); err != nil {
			delete(cache.peers, peer)
			return nil, nil, err
		}
		for _, t := range shown {
			out = append(out, *t)
		}
		for _, c := range byAgent {
			for _, t := range all {
				if t.ID == c.Latest.ID {
					c.Latest = t
					break
				}
			}
			counts = append(counts, *c)
		}
	}
	sortTopics(out)
	// One peer has one entry per agent, built from a map: without the second key
	// their order changed from one list to the next.
	sort.Slice(counts, func(i, j int) bool {
		if counts[i].Peer != counts[j].Peer {
			return counts[i].Peer < counts[j].Peer
		}
		return topicAgentKey(counts[i].Latest) < topicAgentKey(counts[j].Latest)
	})
	return out, counts, nil
}

// A peer's summaries change with nothing written in one way: a topic quiet for
// TopicArchiveAfter is archived by the clock. until is the first such moment, and
// at guards against a clock moved back.
type peerTopicsEntry struct {
	all       []ThreadSummary
	text      map[string]bool // the topics in all whose text has been read
	unread    []DeviceUnreadRef
	at, until int64
}

// topicCache keeps each direct peer's summaries between list builds; view_dirty
// says which to read again (viewdirty.go).
type topicCache struct {
	mu    sync.Mutex
	mark  int64
	peers map[string]*peerTopicsEntry
	off   atomic.Bool
}

// keptPeerTopics brings every direct peer's summaries up to date, reading only
// what a write touched or the clock changed; the caller holds a.topicCache.mu. off
// reads all of them and leaves what is kept as it was.
func (a *Agent) keptPeerTopics(off bool) ([]string, map[string]*peerTopicsEntry, error) {
	cache := &a.topicCache
	if !off {
		// Before anything is read: a write from here on is seen again next time.
		keys, next, err := a.ViewDirtySince(cache.mark)
		if err != nil {
			return nil, nil, err
		}
		cache.mark = next
		for _, key := range keys {
			if key == "*" {
				cache.peers = nil
			} else if peer, ok := strings.CutPrefix(key, "p:"); ok {
				delete(cache.peers, peer)
			}
		}
	}
	peers, err := a.store.conversationPeers()
	if err != nil {
		return nil, nil, err
	}
	now := storeNow().Unix()
	current := make(map[string]*peerTopicsEntry, len(peers))
	for _, peer := range peers {
		e, kept := cache.peers[peer]
		if off || !kept || e.until != 0 && now >= e.until || now < e.at {
			if e, err = a.buildPeerTopics(peer, now); err != nil {
				return nil, nil, err
			}
		}
		current[peer] = e
	}
	if !off {
		cache.peers = current // a peer gone from the list leaves with it
	}
	return peers, current, nil
}

func (a *Agent) buildPeerTopics(peer string, now int64) (*peerTopicsEntry, error) {
	e := &peerTopicsEntry{at: now, text: make(map[string]bool)}
	var err error
	if e.all, err = a.peerTopics(peer, now, &e.unread); err != nil {
		return nil, err
	}
	for _, t := range e.all {
		if t.State == TopicArchived || t.Pending {
			continue
		}
		if at := t.QuietSince.Unix() + int64(TopicArchiveAfter/time.Second); e.until == 0 || at < e.until {
			e.until = at
		}
	}
	threads := make(map[string]bool, len(e.unread))
	for _, r := range e.unread {
		threads[r.Thread] = true
	}
	var text []*ThreadSummary
	for i := range e.all {
		if t := &e.all[i]; t.Unread > 0 || threads[t.ID] {
			e.text[t.ID] = true
			text = append(text, t)
		}
	}
	if err = a.topicText(peer, text); err != nil {
		return nil, err
	}
	titles := make(map[string]string, len(text))
	for _, t := range text {
		titles[t.ID] = t.Title
	}
	for i := range e.unread {
		e.unread[i].TopicTitle = titles[e.unread[i].Thread]
	}
	return e, nil
}

// newer orders topics most recently active first (then by id, descending,
// then by peer).
func newer(a, b ThreadSummary) bool {
	if !a.LastAt.Equal(b.LastAt) {
		return a.LastAt.After(b.LastAt)
	}
	if a.ID != b.ID {
		return a.ID > b.ID
	}
	return a.Peer < b.Peer
}

func sortTopics(ts []ThreadSummary) {
	sort.Slice(ts, func(i, j int) bool { return newer(ts[i], ts[j]) })
}

// TopicQuery asks for one page of the All topics list.
type TopicQuery struct {
	AgentHost, AgentKey, AgentID string // optional exact original execution scope
	Conv                         string
	Peer                         string // "" every peer
	State                        string // "" every state, or TopicActive, TopicDone, TopicArchived
	Query                        string // words in the title (the person's name and the automatic one) or the last line, any case
	Before                       string // TopicPage.Next of the page before
	Limit                        int    // 0: TopicPageDefault
}

// TopicPage lists unread topics first, then newest first within each bucket.
type TopicPage struct {
	Topics  []ThreadSummary `json:"topics"`
	Next    string          `json:"next,omitempty"` // Before for the next page; "" when this is the last
	Matched int             `json:"matched"`        // topics matching the query, on every page
}

// ErrTopicQuery refuses a page request that does not say what it asks for.
var ErrTopicQuery = errors.New("that topic list request is not valid")

// Topics lists one page of topics (never review-notice threads).
func (a *Agent) Topics(q TopicQuery) (TopicPage, error) {
	if q.AgentHost != "" || q.AgentKey != "" || q.AgentID != "" {
		if q.Conv != "" || !(DirectDestination{Host: q.AgentHost, Fingerprint: q.AgentKey, AgentID: q.AgentID}).Valid() {
			return TopicPage{}, ErrTopicQuery
		}
	}
	if q.Conv != "" {
		all, err := a.ChatTopics(q.Conv)
		if err != nil {
			return TopicPage{}, err
		}
		return chatTopicPage(all, q)
	}
	switch q.State {
	case "", TopicActive, TopicDone, TopicArchived:
	default:
		return TopicPage{}, ErrTopicQuery
	}
	limit := q.Limit
	if limit == 0 {
		limit = TopicPageDefault
	}
	if limit < 0 || limit > TopicPageMax {
		return TopicPage{}, ErrTopicQuery
	}
	after, err := parseTopicPageCursor(q)
	if err != nil {
		return TopicPage{}, err
	}
	peers := []string{q.Peer}
	if q.Peer == "" {
		var err error
		if peers, err = a.store.conversationPeers(); err != nil {
			return TopicPage{}, err
		}
	}
	words := strings.Fields(strings.ToLower(q.Query))
	now := storeNow().Unix()
	var matched []ThreadSummary
	for _, peer := range peers {
		all, err := a.peerTopics(peer, now)
		if err != nil {
			return TopicPage{}, err
		}
		var keep []*ThreadSummary
		for i := range all {
			if t := &all[i]; !t.NoticeOnly && (q.AgentHost == "" || (t.AgentHost == q.AgentHost && t.AgentKey == q.AgentKey && t.AgentID == q.AgentID)) && (q.State == "" || t.State == q.State) {
				keep = append(keep, t)
			}
		}
		if len(words) > 0 { // the text decides: read it for every candidate
			if err := a.topicText(peer, keep); err != nil {
				return TopicPage{}, err
			}
		}
		for _, t := range keep {
			if topicMatches(*t, words) {
				matched = append(matched, *t)
			}
		}
	}
	sortUnreadTopics(matched)
	p := TopicPage{Matched: len(matched), Topics: []ThreadSummary{}}
	start := 0
	if after != nil {
		start = sort.Search(len(matched), func(i int) bool { return unreadTopicBefore(*after, matched[i]) })
	}
	end := min(start+limit, len(matched))
	page := matched[start:end]
	if len(words) == 0 {
		byPeer := map[string][]*ThreadSummary{}
		for i := range page {
			byPeer[page[i].Peer] = append(byPeer[page[i].Peer], &page[i])
		}
		for peer, ts := range byPeer {
			if err := a.topicText(peer, ts); err != nil {
				return TopicPage{}, err
			}
		}
	}
	p.Topics = append(p.Topics, page...)
	if end < len(matched) && end > start {
		last := page[len(page)-1]
		p.Next = topicPageCursor(last)
	}
	return p, nil
}

// topicMatches: every word is in the title, the automatic title or the
// last line.
func topicMatches(t ThreadSummary, words []string) bool {
	if len(words) == 0 {
		return true
	}
	text := strings.ToLower(t.Title + "\n" + t.AutoTitle + "\n" + t.Last)
	for _, w := range words {
		if !strings.Contains(text, w) {
			return false
		}
	}
	return true
}

// TopicOf is the topic that message id belongs to. Optional counts reuse the
// same peer metadata for its exact original agent; only selected/latest text loads.
func (a *Agent) TopicOf(id string, counts ...*PeerTopics) (ThreadSummary, error) {
	var grouping directTopicGrouping
	anchor, err := a.directTopicAnchor(id, &grouping)
	if err != nil {
		return ThreadSummary{}, err
	}
	id = anchor
	peer, err := a.store.peerOf(id)
	if err != nil {
		return ThreadSummary{}, err
	}
	if grouping.peer != peer {
		grouping.groups, grouping.rows, err = a.peerThreadGroups(peer)
		if err != nil {
			return ThreadSummary{}, err
		}
	}
	for _, g := range grouping.groups {
		for _, m := range g {
			if m == id {
				var c *PeerTopics
				if len(counts) > 0 {
					c = counts[0]
				}
				return a.describeDirectTopic(peer, g, grouping.groups, grouping.rows, c)
			}
		}
	}
	return ThreadSummary{}, ErrNoMessage
}

func (a *Agent) describeDirectTopic(peer string, selected []string, groups [][]string, rows map[string]threadRow, counts *PeerTopics) (ThreadSummary, error) {
	locals, err := a.store.topicLocals(peer)
	if err != nil {
		return ThreadSummary{}, err
	}
	local, _ := directTopicLocal(locals, selected, rows)
	now := storeNow().Unix()
	t := summarize(a.Address, peer, selected, rows, local, now)
	text := []*ThreadSummary{&t}
	if counts != nil && !t.NoticeOnly {
		*counts = PeerTopics{Peer: peer, Latest: t}
		for _, group := range groups {
			local, _ := directTopicLocal(locals, group, rows)
			other := summarize(a.Address, peer, group, rows, local, now)
			if topicAgentKey(other) == topicAgentKey(t) {
				addPeerTopic(counts, other)
			}
		}
		text = append(text, &counts.Latest)
	}
	err = a.topicText(peer, text)
	return t, err
}

// ErrTopicTitle refuses a name too long for a topic.
var ErrTopicTitle = fmt.Errorf("a topic's name is at most %d characters", TopicTitleMax)

// RenameTopic gives topic id with peer a name of the person's own, here;
// an empty title gives it back its automatic one (its first line).
func (a *Agent) RenameTopic(peer, id, title string) error {
	title = strings.Join(strings.Fields(title), " ")
	if utf8.RuneCountInString(title) > TopicTitleMax {
		return ErrTopicTitle
	}
	return a.setTopic(peer, id, func(l *topicLocal, _ int) { l.Title = title }, true)
}

// MarkTopicDone marks topic id with peer done by the person, here, until
// a new message comes. seen is how many of its messages the person's
// screen showed (0: all it has now): a mark never covers a message the
// person has not seen, so one that came after does not let it hold, and
// covered says whether it holds now.
func (a *Agent) MarkTopicDone(peer, id string, seen int) (covered bool, err error) {
	return a.mark(peer, id, topicMarkDone, seen)
}

// ReopenTopic makes topic id with peer active again, here, until a new
// message comes: a done or archived topic goes back among the active ones.
// seen and covered are as for MarkTopicDone.
func (a *Agent) ReopenTopic(peer, id string, seen int) (covered bool, err error) {
	return a.mark(peer, id, topicMarkOpen, seen)
}

func (a *Agent) mark(peer, id, mark string, seen int) (covered bool, err error) {
	err = a.setTopic(peer, id, func(l *topicLocal, have int) {
		count := have
		if seen > 0 && seen < have {
			count = seen
		}
		covered = count == have
		l.Mark, l.MarkAt, l.MarkCount = mark, storeNow().Unix(), count
	})
	return covered, err
}

// setTopic changes what the person set on topic id (its earliest message)
// with peer and stores it under that id.
func (a *Agent) setTopic(peer, id string, change func(l *topicLocal, count int), renamed ...bool) error {
	groups, rows, err := a.peerThreadGroups(peer)
	if err != nil {
		return err
	}
	var g []string
	for _, x := range groups {
		if directTopicID(x, rows) == id {
			g = x
		}
	}
	if g == nil {
		return ErrNoMessage
	}
	locals, err := a.store.topicLocals(peer)
	if err != nil {
		return err
	}
	l, was := directTopicLocal(locals, g, rows)
	change(&l, len(g))
	tx, err := a.store.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	rename := len(renamed) > 0 && renamed[0]
	if was != "" && was != id {
		if _, err := tx.Exec(`DELETE FROM topic_state WHERE peer = ? AND topic = ?`, peer, was); err != nil {
			return err
		}
	}
	if !rename { // a mark follows the person's other human devices (topicstatesync.go)
		if l.MarkAt, err = a.setTopicMark(tx, peer, id, l.Mark, l.MarkCount); err != nil {
			return err
		}
	}
	// A rename keeps a mark that arrived meanwhile, as a mark keeps a name.
	if _, err := tx.Exec(`INSERT INTO topic_state(peer, topic, title, mark, mark_at, mark_count, updated_at) VALUES(?, ?, nullif(?, ''), nullif(?, ''), nullif(?, 0), nullif(?, 0), ?)
		ON CONFLICT(peer, topic) DO UPDATE SET title = CASE WHEN ?8 THEN excluded.title ELSE topic_state.title END, mark = CASE WHEN ?8 THEN topic_state.mark ELSE excluded.mark END,
		mark_at = CASE WHEN ?8 THEN topic_state.mark_at ELSE excluded.mark_at END, mark_count = CASE WHEN ?8 THEN topic_state.mark_count ELSE excluded.mark_count END, updated_at = excluded.updated_at`,
		peer, id, l.Title, l.Mark, l.MarkAt, l.MarkCount, storeNow().Unix(), rename); err != nil {
		return err
	}
	if rename {
		if err = a.recordTopicTitle(tx, peer, id, l.Title); err != nil {
			return err
		}
	}
	if err := a.store.done(tx.Commit()); err != nil {
		return err
	}
	a.topicTitlesChanged()
	return nil
}

// forgetTopics removes what the person set on topics whose messages ids
// were deleted (DeleteThread).
func forgetTopics(tx *sql.Tx, peer string, ids []string) error {
	for _, id := range ids {
		if _, err := tx.Exec(`DELETE FROM topic_state WHERE peer = ? AND topic = ?`, peer, id); err != nil {
			return err
		}
	}
	return nil
}
