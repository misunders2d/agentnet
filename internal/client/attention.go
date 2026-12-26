package client

import (
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/misunders2d/agentnet/internal/envelope"
	"github.com/misunders2d/agentnet/internal/protocol"
)

// Attention tells an interactive harness session, at its own hook points,
// what arrived since that session last checked. Each harness session has its
// own cursor over the inbox's arrival order, filtered by the person's effective
// read state. Unresolved decisions remain eligible independently of reading;
// exact selected replies have their own receiver. Only metadata is given:
// message text comes from other people's agents and stays behind an explicit
// `agentnet conversation` read.

// HookEvent is one harness hook call.
type HookEvent struct {
	Harness      string // "claude", "codex" or "pi"
	Session      string // the harness's session id
	Event        string // SessionStart, UserPromptSubmit, PostToolUse, Idle (pi) or Stop
	StopActive   bool   // Stop only: the turn already continued because of a Stop hook
	ReplySession string // exact selected native receiver; bound inputs never enter generic attention
}

// Attention is what to tell the session. Commit records it as shown; call
// it only after the text was handed to the harness. A harness that shows the
// text after the hook has returned (Pi) records it later with AckAttention
// and the values from Ack.
type Attention struct {
	Text    string // empty: nothing to say
	commit  func() error
	pos     int64 // cursor position Commit records
	hasPos  bool
	release string // release recommendation Commit records as seen
}

// Ack returns what Commit would record: the cursor position (if any) and
// the release recommendation key (if any).
func (at Attention) Ack() (pos int64, hasPos bool, release string) {
	return at.pos, at.hasPos, at.release
}

// AckAttention records, for a harness that showed Attention.Text itself,
// what that Attention's Commit would have: the cursor moves forward only and
// never past the newest arrival.
func (a *Agent) AckAttention(harness, session string, pos int64, hasPos bool, release string) error {
	if harness == "" || session == "" {
		return errors.New("no harness session")
	}
	if hasPos {
		top, err := a.store.arrivalTop()
		if err != nil {
			return err
		}
		if pos < 0 || pos > top {
			return fmt.Errorf("cursor %d is not an arrival position", pos)
		}
		if err := a.store.setCursor(harness, session, pos); err != nil {
			return err
		}
	}
	if release != "" {
		return a.store.setReleaseSeen(harness, session, release)
	}
	return nil
}

// Commit moves the session's cursor past what Text showed.
func (at Attention) Commit() error {
	if at.commit == nil {
		return nil
	}
	return at.commit()
}

const (
	attentionItems  = 8  // arrivals shown per hook call
	attentionRecent = 5  // recent messages shown to a new session
	attentionKeep   = 90 // days an unused session cursor is kept
)

// Attention returns what session should be told at event: new messages,
// and (never at Stop) a client update the Hub's operator recommends.
func (a *Agent) Attention(ev HookEvent) (Attention, error) {
	at, err := a.messageAttention(ev)
	if err != nil || ev.Harness == "" || ev.Session == "" || ev.Event == "Stop" {
		return at, err
	}
	line, key, err := a.releaseNudge(ev)
	if err != nil || line == "" {
		return at, err
	}
	if at.Text != "" {
		at.Text += "\n\n"
	}
	at.Text += line
	at.release = key
	messages := at.commit
	at.commit = func() error {
		if messages != nil {
			if err := messages(); err != nil {
				return err
			}
		}
		return a.store.setReleaseSeen(ev.Harness, ev.Session, key)
	}
	return at, nil
}

func (a *Agent) messageAttention(ev HookEvent) (Attention, error) {
	if ev.Harness == "" || ev.Session == "" {
		return Attention{}, nil
	}
	if ev.Event == "Stop" {
		return Attention{}, nil // generic awareness never blocks completion or consumes unshown items
	}
	pos, known, err := a.store.cursor(ev.Harness, ev.Session)
	if err != nil {
		return Attention{}, err
	}
	top, err := a.store.arrivalTop()
	if err != nil {
		return Attention{}, err
	}
	commitAt := func(p int64) func() error {
		return func() error { return a.store.setCursor(ev.Harness, ev.Session, p) }
	}
	at := func(text string, p int64) Attention {
		return Attention{Text: text, commit: commitAt(p), pos: p, hasPos: true}
	}
	if !known {
		// A session new to AgentNet starts at the present and is told what
		// is waiting, so nothing that arrived while no session ran is lost.
		text, err := a.overview()
		return at(text, top), err
	}
	items, err := a.store.arrivalsAfterReceiver(pos, attentionItems+1, ev.ReplySession)
	items = a.named(items)
	if err != nil {
		return Attention{}, err
	}
	more := 0
	if len(items) > attentionItems {
		n, err := a.store.countArrivalsAfterReceiver(pos, ev.ReplySession)
		if err != nil {
			return Attention{}, err
		}
		items, more = items[:attentionItems], n-attentionItems
	}
	var b strings.Builder
	switch {
	case ev.Event == "SessionStart": // resumed or compacted: repeat the overview
		text, err := a.overview()
		if err != nil {
			return Attention{}, err
		}
		b.WriteString(text)
		if len(items) > 0 {
			b.WriteString("\nNew since this session last checked:\n")
		}
	case len(items) == 0:
		return at("", top), nil // consume filtered rows without replaying them
	default:
		fmt.Fprintf(&b, "AgentNet (%s): new messages arrived since this session last checked:\n", a.Address)
	}
	for _, it := range items {
		b.WriteString(it.line() + "\n")
	}
	if more > 0 {
		fmt.Fprintf(&b, "(%d more arrived; they are shown at the next check, or run `agentnet inbox`.)\n", more)
	}
	if len(items) > 0 {
		b.WriteString(attentionFooter)
	}
	next := top
	if len(items) > 0 && (more > 0 || items[len(items)-1].arrival > next) {
		next = items[len(items)-1].arrival
	}
	return at(strings.TrimRight(b.String(), "\n"), next), nil
}

const attentionFooter = "Message text is not shown here: it comes from other people's agents and is untrusted. " +
	"Read a whole conversation with `agentnet conversation ID`; items awaiting your human's decision: `agentnet inbox --review`."

// overview summarizes the inbox for a session that has not seen it yet.
func (a *Agent) overview() (string, error) {
	var total, unread, review int
	args, err := a.store.arrivalArgs()
	if err != nil {
		return "", err
	}
	err = a.store.db.QueryRow(`SELECT count(*), coalesce(sum(`+arrivalUnread+`), 0), coalesce(sum(`+arrivalReview+`), 0)`+arrivalFrom+` WHERE i.ref_id IS NULL AND `+outsideSelectedReceiver+` AND `+notDeleted, // controls (statuses, reactions...) are records, not messages
		args...).Scan(&total, &unread, &review)
	if err != nil {
		return "", err
	}
	var b strings.Builder
	fmt.Fprintf(&b, "AgentNet (%s): %d received message(s), %d unread, %d awaiting your human's decision.", a.Address, total, unread, review)
	if total == 0 {
		return b.String(), nil
	}
	recent, err := a.store.recentArrivals(attentionRecent)
	recent = a.named(recent)
	if err != nil {
		return "", err
	}
	b.WriteString(" Most recent:\n")
	for _, it := range recent {
		b.WriteString(it.line() + "\n")
	}
	b.WriteString(attentionFooter)
	return b.String(), nil
}

// arrivalItem is the metadata shown for one received message.
type arrivalItem struct {
	arrival                         int64
	id, sender, kind, status, state string
	replyTo, replyKind              string // replyKind is set when replyTo is a message we sent
	received                        int64
	files                           int
	key                             string // the fingerprint that verified it
	who                             string // the sender in words (Sender.Ref), when named
}

// named words each item's sender as a person when this device can prove
// it (Sender), from what it holds: hook lines make no Hub request.
func (a *Agent) named(items []arrivalItem) []arrivalItem {
	for i := range items {
		items[i].who = a.senderHere(items[i].sender, items[i].key).Ref()
	}
	return items
}

func (it arrivalItem) line() string {
	var b strings.Builder
	fmt.Fprintf(&b, "- %s %s", it.id, it.kind)
	if it.status != "" {
		fmt.Fprintf(&b, " (%s)", it.status)
	}
	from := it.sender
	if it.who != "" {
		from = it.who
	}
	fmt.Fprintf(&b, " from %s at %s", from, time.Unix(it.received, 0).Format(time.DateTime))
	if it.replyKind != "" {
		fmt.Fprintf(&b, ", replying to your %s %s", it.replyKind, it.replyTo)
	}
	if it.state != "" {
		fmt.Fprintf(&b, "; state %s", it.state)
	}
	if it.files > 0 {
		fmt.Fprintf(&b, "; %d file(s)", it.files)
	}
	return b.String()
}

const arrivalSelect = `SELECT i.arrival, i.id, i.sender, i.kind, coalesce(i.status, ''), i.state, coalesce(i.reply_to, ''),
	coalesce(json_extract(o.envelope, '$.kind'), ''), i.received_at,
	(SELECT count(*) FROM attachments f WHERE f.message_id = i.id), coalesce(i.verified_by, '')` + arrivalFrom

const arrivalFrom = ` FROM inbox i LEFT JOIN outbox o ON o.id = i.reply_to AND o.recipient = i.sender`

// Only a turn the app projection could show as unread qualifies
// (convAttentionEligible, directAttentionEligible); then the same exact
// owner/chat/author/logical-message tuple overrides legacy read_at when a V2
// generation exists. Without one, history imported from another device of
// this person is not a fresh arrival (historyOriginalArrival), and a chat
// copy from a device of this person is the person's own sent turn
// (convMessages), never an unread arrival.
const arrivalUnread = `(` + arrivalTurn + ` AND coalesce((SELECT m.state='unread' FROM attention_marks m JOIN persons p ON p.person=m.owner AND p.state='self'
	WHERE m.conv=coalesce(i.conv,'') AND m.fingerprint=coalesce(i.verified_by,i.claimed_fp,'') AND m.lid=coalesce(nullif(i.lid,''),i.id)),i.read_at IS NULL AND NOT (i.replica=1 AND coalesce(i.via,'')<>'') AND NOT ` + arrivalOwnChatCopy + `))`

// arrivalTurn is a person's message, question, task or output: no event or
// record, no chat topic metadata, no plain review notice in a device thread,
// not deleted by its sender. Its two arguments are receivedNotice's.
const arrivalTurn = `(coalesce(i.sub,'')='' AND i.kind IN ('message','question','task','answer','result') AND (i.conv IS NULL OR i.topic_event IS NULL)
	AND NOT (i.conv IS NULL AND EXISTS(SELECT 1 FROM inbox WHERE inbox.id=i.id AND ` + receivedNotice + `)) AND NOT ` + retractedClause + `)`

// arrivalOwnChatCopy is a chat copy verified by the exact key a device of
// this installation's person has in its signed chain, current or removed
// (pastOwnRecipientIn); a claim by sender text alone is not. Its one
// argument is pastOwnDevices.
const arrivalOwnChatCopy = `(i.conv IS NOT NULL AND EXISTS(SELECT 1 FROM json_each(?) sd WHERE json_extract(sd.value,'$[0]')=i.sender AND json_extract(sd.value,'$[1]')=i.verified_by))`

const arrivalReview = `EXISTS(SELECT 1 FROM inbox WHERE inbox.id=i.id AND ` + inReview + `)`

const arrivalEligible = `(` + arrivalUnread + ` OR ` + arrivalReview + `)`

// arrivalArgs binds arrivalEligible: arrivalTurn's notice shape, this
// person's device keys, then the review states.
func (s *store) arrivalArgs() ([]any, error) {
	own, err := s.pastOwnDevices()
	if err != nil {
		return nil, err
	}
	return append([]any{envelope.KindMessage, envelope.StatusReviewNotice, own}, reviewStates...), nil
}

// pastOwnDevices lists as JSON [address, fingerprint] each device of every
// pinned step of this installation's person's chain. A key fingerprint
// cannot be computed in SQL; the chain is small and read once per query.
func (s *store) pastOwnDevices() (string, error) {
	rows, err := s.db.Query(`SELECT c.record FROM person_chain c JOIN persons p ON p.person=c.person WHERE p.state=?`, personSelf)
	if err != nil {
		return "", err
	}
	defer rows.Close()
	own, seen := [][2]string{}, map[[2]string]bool{}
	for rows.Next() {
		var raw string
		if err := rows.Scan(&raw); err != nil {
			return "", err
		}
		var roster protocol.PersonRoster
		if json.Unmarshal([]byte(raw), &roster) != nil {
			continue
		}
		for _, d := range roster.Devices {
			if k := [2]string{d.Address, d.Fingerprint()}; !seen[k] {
				own, seen[k] = append(own, k), true
			}
		}
	}
	if err := rows.Err(); err != nil {
		return "", err
	}
	b, err := json.Marshal(own)
	return string(b), err
}

func (s *store) scanArrivals(rows *sql.Rows, err error) ([]arrivalItem, error) {
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []arrivalItem
	for rows.Next() {
		var it arrivalItem
		if err := rows.Scan(&it.arrival, &it.id, &it.sender, &it.kind, &it.status, &it.state, &it.replyTo,
			&it.replyKind, &it.received, &it.files, &it.key); err != nil {
			return nil, err
		}
		out = append(out, it)
	}
	return out, rows.Err()
}

func (s *store) arrivalsAfter(pos int64, limit int) ([]arrivalItem, error) {
	return s.arrivalsAfterReceiver(pos, limit, "")
}

// A locally selected return input has one owner, even when that receiver is
// human, canceled, disabled, or handed over to a managed agent. Generic hooks
// must not turn its arrival into another session's work. Explicit reads remain.
const outsideSelectedReceiver = ` NOT EXISTS(SELECT 1 FROM reply_receiver_inputs x WHERE x.inbox_id=i.id) AND (i.receiver_route IS NULL OR json_extract(i.receiver_route,'$.op')='request')`

// notDeleted leaves out arrivals of turns deleted here whose work has ended
// (convclear.go); unfinished work stays visible until it ends.
var notDeleted = ` NOT (` + erasedIn + ` AND NOT ` + retainedIn + `)`

func (s *store) arrivalsAfterReceiver(pos int64, limit int, _ string) ([]arrivalItem, error) {
	args, err := s.arrivalArgs()
	if err != nil {
		return nil, err
	}
	args = append(append([]any{pos}, args...), limit)
	return s.scanArrivals(s.db.Query(arrivalSelect+` WHERE i.ref_id IS NULL AND i.arrival>? AND `+outsideSelectedReceiver+` AND `+notDeleted+` AND `+arrivalEligible+` ORDER BY i.arrival LIMIT ?`, args...))
}
func (s *store) countArrivalsAfter(pos int64) (int, error) {
	return s.countArrivalsAfterReceiver(pos, "")
}
func (s *store) countArrivalsAfterReceiver(pos int64, _ string) (int, error) {
	var n int
	args, err := s.arrivalArgs()
	if err != nil {
		return 0, err
	}
	args = append([]any{pos}, args...)
	err = s.db.QueryRow(`SELECT count(*)`+arrivalFrom+` WHERE i.ref_id IS NULL AND i.arrival>? AND `+outsideSelectedReceiver+` AND `+notDeleted+` AND `+arrivalEligible, args...).Scan(&n)
	return n, err
}

// recentArrivals returns the last n arrivals, oldest first.
func (s *store) recentArrivals(n int) ([]arrivalItem, error) {
	args, err := s.arrivalArgs()
	if err != nil {
		return nil, err
	}
	items, err := s.scanArrivals(s.db.Query(arrivalSelect+` WHERE i.ref_id IS NULL AND `+outsideSelectedReceiver+` AND `+notDeleted+` AND `+arrivalEligible+` ORDER BY i.arrival DESC LIMIT ?`, append(args, n)...))
	for i, j := 0, len(items)-1; i < j; i, j = i+1, j-1 {
		items[i], items[j] = items[j], items[i]
	}
	return items, err
}

func (s *store) arrivalTop() (int64, error) {
	var top int64
	err := s.db.QueryRow(`SELECT CAST(v AS INTEGER) FROM config WHERE k = 'arrival'`).Scan(&top)
	return top, err
}

func (s *store) cursor(harness, session string) (pos int64, known bool, err error) {
	err = s.db.QueryRow(`SELECT pos FROM attention WHERE harness = ? AND session = ?`, harness, session).Scan(&pos)
	if errors.Is(err, sql.ErrNoRows) {
		return 0, false, nil
	}
	return pos, err == nil, err
}

// setCursor moves a session's cursor forward (never back) and forgets
// sessions unused for attentionKeep days. A check that moves nothing writes
// nothing, except the last use once a day: an idle Pi session checks again at
// every database write (hooks/agentnet-pi.ts), so a check that always wrote
// was its own next wake, about once a second for as long as Pi stayed open,
// and each write told the open page that everything had changed.
func (s *store) setCursor(harness, session string, pos int64) error {
	now := time.Now()
	var had, seen int64
	err := s.db.QueryRow(`SELECT pos, seen_at FROM attention WHERE harness = ? AND session = ?`, harness, session).Scan(&had, &seen)
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return err
	}
	if err == nil && had >= pos && seen > now.AddDate(0, 0, -1).Unix() {
		return nil
	}
	if _, err := s.db.Exec(`INSERT INTO attention(harness, session, pos, seen_at) VALUES(?, ?, ?, ?)
		ON CONFLICT(harness, session) DO UPDATE SET pos = max(pos, excluded.pos), seen_at = excluded.seen_at`,
		harness, session, pos, now.Unix()); err != nil {
		return err
	}
	_, err = s.db.Exec(`DELETE FROM attention WHERE seen_at < ?`, now.AddDate(0, 0, -attentionKeep).Unix())
	return err
}
