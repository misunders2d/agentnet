package client

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"io"
	"os"
	"path/filepath"
	"slices"
	"time"

	"github.com/misunders2d/agentnet/internal/envelope"
	"github.com/misunders2d/agentnet/internal/lockfile"
	"github.com/misunders2d/agentnet/internal/protocol"
	"github.com/misunders2d/agentnet/internal/secfile"
)

const scheduledSendSchema = `
CREATE TABLE scheduled_sends(
 id TEXT PRIMARY KEY, conv TEXT NOT NULL, topic TEXT NOT NULL,
 body TEXT NOT NULL, reply_to TEXT NOT NULL, quote TEXT NOT NULL,
 due_at INTEGER NOT NULL, timezone TEXT NOT NULL, rev INTEGER NOT NULL,
 state TEXT NOT NULL, audience TEXT NOT NULL, files TEXT NOT NULL,
 detail TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
CREATE INDEX scheduled_sends_due ON scheduled_sends(state,due_at,id);
`
const (
	ScheduledPending     = "pending"
	ScheduledDispatching = "dispatching"
	ScheduledSent        = "sent"
	ScheduledCancelled   = "cancelled"
	ScheduledNeedsReview = "needs_review"
)

var (
	ErrScheduledIDConflict = errors.New("the scheduled message ID already names different content")
	ErrScheduledStale      = errors.New("the scheduled message changed; review it again")
	ErrScheduledAudience   = errors.New("the scheduled audience changed; review it again")
	errScheduledEarly      = errors.New("the scheduled message is not due")
	// A recipient key changed (pending, trusted anew or revoked) after this
	// message was sealed: nothing is stored, and it is prepared again.
	errSendKeyMoved = errors.New("a recipient's key changed while the message was prepared")
)

// ScheduledAudience is the approved ceiling, not a pinned device list. Current
// verified devices of these persons remain eligible; participation IDs retain
// their exact topic/host proofs. The ordinary sender still decides authority.
type ScheduledAudience struct {
	Persons   []string `json:"persons"`
	PIDs      []string `json:"pids"`
	AuthorPID string   `json:"author_pid,omitempty"`
}

// ScheduledAsk is a queued or scheduled question or task for one exact
// participation's agent (AskAgentInTopicQueued, ScheduleAsk). PID is the asked participation, never AuthorPID; its
// host and agent never change, and every attempt checks them again. It is
// stored only with this device's audience column, never shown in the audience
// JSON: a queued ask's reply receiver may hold a local session and
// instructions. A scheduled ask has none.
type ScheduledAsk struct {
	PID             string         `json:"pid"`
	Kind            string         `json:"kind"`
	HostAddress     string         `json:"host_address"`
	HostFingerprint string         `json:"host_fingerprint"`
	AgentID         string         `json:"agent_id,omitempty"`
	SendGroup       string         `json:"send_group,omitempty"`
	Receiver        *ReplyReceiver `json:"receiver,omitempty"`
}

// scheduledAudienceRecord stores the audience and the queued send's private intent.
type scheduledAudienceRecord struct {
	ScheduledAudience
	Ask         *ScheduledAsk `json:"ask,omitempty"`
	ReceiveAsMe bool          `json:"receive_as_me,omitempty"`
	NewTopic    *bool         `json:"new_topic,omitempty"`
	// Rebuilt: an immediate send already went to a grown audience once (MEL-849).
	Rebuilt bool `json:"rebuilt,omitempty"`
}

func scheduledAudienceColumn(audience ScheduledAudience, s ScheduledSend) string {
	b, _ := json.Marshal(scheduledAudienceRecord{ScheduledAudience: audience, Ask: s.Ask, ReceiveAsMe: s.receiveAsMe, NewTopic: s.newTopic, Rebuilt: s.rebuilt})
	return string(b)
}

// sameScheduledAsk: one intent, field for field, receiver included.
func sameScheduledAsk(a, b *ScheduledAsk) bool {
	if a == nil || b == nil {
		return a == nil && b == nil
	}
	x, _ := json.Marshal(a)
	y, _ := json.Marshal(b)
	return string(x) == string(y)
}

type ScheduledFile struct {
	SHA256 string `json:"sha256"`
	Size   int64  `json:"size"`
	Name   string `json:"name"`
}

// ScheduledSend is one schedule as this device shows it. Due is an absolute UTC instant;
// Timezone is display context. Sent means durably queued, never delivered.
type ScheduledSend struct {
	ID       string            `json:"id"`
	Conv     string            `json:"conv"`
	Topic    string            `json:"topic"`
	Body     string            `json:"body"`
	ReplyTo  string            `json:"reply_to,omitempty"`
	Quote    string            `json:"quote,omitempty"`
	Due      time.Time         `json:"due"`
	Timezone string            `json:"timezone"`
	Rev      int64             `json:"rev"`
	State    string            `json:"state"`
	Audience ScheduledAudience `json:"audience"`
	Files    []ScheduledFile   `json:"files"`
	Detail   string            `json:"detail,omitempty"`
	// Sync says where a waiting schedule is (ScheduleOnRelay and the others).
	Sync string        `json:"sync,omitempty"`
	Ask  *ScheduledAsk `json:"-"` // a queued or scheduled ask's exact intent
	// AskPID is the agent a scheduled ask is for, as its chat knows it.
	AskPID string `json:"ask_pid,omitempty"`
	// An immediate row is one accepted ordinary send on its way (queuedsend.go):
	// never listed as a schedule. Diagnostic is the technical cause behind Detail.
	Immediate   bool      `json:"-"`
	Diagnostic  string    `json:"-"`
	Created     time.Time `json:"-"`
	rebuilt     bool      // went to a grown audience once (scheduledAudienceRecord)
	receiveAsMe bool      // preserve the explicit local human reply binding
	newTopic    *bool     // whether an immediate draft asked to open a topic
	heldRev     int64     // the relay's side of it (heldschedule.go)
	heldState   string
	heldAuthor  string
	tried       int64
	unsynced    bool
}

// Files are consumed while saving, never saved as filesystem paths. On edit,
// nil retains the existing descriptors; a non-nil empty slice removes them.
type ScheduledSendInput struct {
	ID, Conv, Topic, Body, ReplyTo, Quote string
	Due                                   time.Time
	Timezone                              string
	Files                                 []OutgoingFile
	// Optional exact preview the person approved. A stale preview is refused.
	// An edit without it retains the saved audience in an unchanged scope.
	Audience *ScheduledAudience
	// ReceiveAsMe is the explicit local human receiver on an immediate message.
	ReceiveAsMe bool
	// QueueSend only: the author participation the caller named.
	immediate bool
	pid       string
	// An ask's exact intent (AskAgentInTopicQueued, ScheduleAsk). Editing a
	// scheduled ask keeps it.
	ask *ScheduledAsk
}

const scheduledCols = `id,conv,topic,body,reply_to,quote,due_at,timezone,rev,state,audience,files,detail,immediate,diagnostic,created_at,held_rev,held_state,held_author,tried,unsynced`

func scanScheduled(row interface{ Scan(...any) error }) (ScheduledSend, error) {
	var s ScheduledSend
	var due, created int64
	var audience, files string
	err := row.Scan(&s.ID, &s.Conv, &s.Topic, &s.Body, &s.ReplyTo, &s.Quote, &due, &s.Timezone, &s.Rev, &s.State, &audience, &files, &s.Detail, &s.Immediate, &s.Diagnostic, &created, &s.heldRev, &s.heldState, &s.heldAuthor, &s.tried, &s.unsynced)
	if err != nil {
		return s, err
	}
	s.Due = time.Unix(0, due).UTC()
	s.Created = time.Unix(0, created).UTC()
	var stored scheduledAudienceRecord
	if err = json.Unmarshal([]byte(audience), &stored); err == nil {
		s.Audience, s.Ask, s.rebuilt = stored.ScheduledAudience, stored.Ask, stored.Rebuilt
		s.receiveAsMe, s.newTopic = stored.ReceiveAsMe, stored.NewTopic
		err = json.Unmarshal([]byte(files), &s.Files)
	}
	if s.Ask != nil && !s.Immediate {
		s.AskPID = s.Ask.PID
	}
	s.Sync = s.where()
	return s, err
}

// where a waiting schedule is, for the person.
func (s ScheduledSend) where() string {
	given := s.heldRev > 0 || s.tried > 0
	switch {
	case s.Immediate || s.State == ScheduledSent || s.State == ScheduledCancelled && !(given && s.unsynced):
		return ""
	case s.State == ScheduledCancelled:
		return ScheduleCancelling
	case !given:
		return ScheduleOnDevice
	case s.unsynced || s.tried > 0 || s.heldState != protocol.ScheduleHeld:
		return ScheduleSaving
	}
	return ScheduleOnRelay
}
func (a *Agent) ScheduledSend(id string) (ScheduledSend, bool, error) {
	s, err := scanScheduled(a.store.db.QueryRow(`SELECT `+scheduledCols+` FROM scheduled_sends WHERE id=?`, id))
	if errors.Is(err, sql.ErrNoRows) {
		return s, false, nil
	}
	return s, err == nil, err
}
func (a *Agent) ScheduledSends(all bool) ([]ScheduledSend, error) {
	rows, err := a.store.db.Query(`SELECT `+scheduledCols+` FROM scheduled_sends WHERE immediate=0 AND (? OR state IN ('pending','dispatching','needs_review') OR state='cancelled' AND unsynced=1 AND NOT (`+heldLocal+`)) ORDER BY due_at,id`, all)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []ScheduledSend{}
	for rows.Next() {
		s, e := scanScheduled(rows)
		if e != nil {
			return nil, e
		}
		out = append(out, s)
	}
	return out, rows.Err()
}

// Use the same resolved membership and participation helpers as the normal send,
// without publishing lazy public scope controls before the scheduled deadline.
func (a *Agent) scheduledAudience(q dbq, conv, topic string) (ScheduledAudience, dmMembers, error) {
	out := ScheduledAudience{Persons: []string{}, PIDs: []string{}}
	m, err := membersIn(q, conv)
	if err != nil {
		return out, m, err
	}
	for person := range m.persons {
		out.Persons = append(out.Persons, person)
	}
	slices.Sort(out.Persons)
	rows, err := q.Query(`SELECT DISTINCT pid FROM participation_events WHERE conv=? ORDER BY pid`, conv)
	if err != nil {
		return out, m, err
	}
	var ids []string
	for rows.Next() {
		var id string
		if err = rows.Scan(&id); err != nil {
			rows.Close()
			return out, m, err
		}
		ids = append(ids, id)
	}
	err = rows.Err()
	rows.Close()
	if err != nil {
		return out, m, err
	}
	member := m.device(a.Address, a.Self().Fingerprint())
	for _, pid := range ids {
		p, e := participationIn(q, conv, pid, m, a.Address)
		if e != nil {
			return out, m, e
		}
		if !p.Following() || p.Topic != nil && *p.Topic != topic {
			continue
		}
		out.PIDs = append(out.PIDs, pid)
		if !member && p.Role == protocol.RoleHuman && p.HostHere && p.Host.Fingerprint == a.Self().Fingerprint() {
			out.AuthorPID = pid
		}
	}
	if !member && out.AuthorPID == "" {
		return out, m, errors.New("this device cannot send a human message in this topic")
	}
	return out, m, nil
}

// ScheduleAudience previews verified scope without sending controls, messages
// or execution requests. Pass it back only after explicit audience review.
func (a *Agent) ScheduleAudience(conv, topic string) (ScheduledAudience, error) {
	if !protocol.ValidHash(conv) || topic != "" && !protocol.ValidID(topic) {
		return ScheduledAudience{}, errors.New("invalid conversation or topic")
	}
	audience, _, err := a.scheduledAudience(a.store.db, conv, topic)
	return audience, err
}

func (a *Agent) scheduledFilesLock() (func(), error) {
	return lockfile.Wait(filepath.Join(a.home, "scheduled-files.lock"))
}

// This predicate is used under scheduledFilesLock by both kept-file GC paths.
const scheduledKeptReference = `EXISTS (SELECT 1 FROM scheduled_sends schedule,json_each(schedule.files) file WHERE schedule.state IN ('pending','dispatching','needs_review') AND json_extract(file.value,'$.sha256')=s.sha256)`

func (a *Agent) keepScheduledFiles(files []OutgoingFile) ([]ScheduledFile, error) {
	out := []ScheduledFile{}
	if len(files) > envelope.MaxAttachments {
		return nil, errors.New("too many files")
	}
	dir := filepath.Join(a.home, "opened")
	if err := secfile.EnsureDir(dir); err != nil {
		return nil, err
	}
	for _, f := range files {
		name := f.Name
		if name == "" {
			name = filepath.Base(f.Path)
		}
		if !validSendName(name) {
			return nil, errors.New("invalid attachment name")
		}
		src, _, err := openRegular(f.Path)
		if err != nil {
			return nil, err
		}
		hash := newCountingHash()
		_, err = io.Copy(hash, io.LimitReader(src, MaxFileSize+1))
		src.Close()
		if err != nil {
			return nil, err
		}
		if hash.n > MaxFileSize {
			return nil, errors.New("attachment too large")
		}
		if err = a.keepSentDigest(f.Path, hash.hex()); err != nil {
			return nil, err
		}
		// keepSent may find an older existing ciphertext: verify that too, before
		// claiming a durable schedule, including a racing replacement of the source.
		plain, err := a.openKept(dir, hash.hex(), hash.n)
		if err != nil {
			return nil, errors.New("the kept attachment could not be verified")
		}
		os.Remove(plain)
		if err = syncDir(filepath.Join(a.home, "kept")); err != nil {
			return nil, err
		}
		out = append(out, ScheduledFile{SHA256: hash.hex(), Size: hash.n, Name: name})
	}
	return out, nil
}
func (a *Agent) prepareScheduled(in ScheduledSendInput, old ScheduledSend) (ScheduledSend, error) {
	now := time.Now()
	if !in.immediate && (!in.Due.After(now) || in.Due.Sub(now) > maxReminderAhead) {
		return ScheduledSend{}, errors.New("choose a future time within ten years")
	}
	if in.Timezone == "" {
		in.Timezone = "UTC"
	}
	if _, err := time.LoadLocation(in.Timezone); err != nil {
		return ScheduledSend{}, errors.New("choose a valid display timezone")
	}
	if !protocol.ValidHash(in.Conv) {
		return ScheduledSend{}, errors.New("invalid conversation")
	}
	if in.Topic == "new" && !in.immediate {
		return ScheduledSend{}, errors.New("open the topic before scheduling a message")
	}
	// A message that opens a topic gets the topic's id when it is accepted
	// (outgoingTopic), so a repeat of the same send reaches the same topic.
	topic, err := a.acceptedTopic(in)
	if err != nil {
		return ScheduledSend{}, err
	}
	if topic == "new" {
		return ScheduledSend{}, errors.New("open the topic before scheduling a message")
	}
	if len(in.Body) > protocol.MaxBody {
		return ScheduledSend{}, errors.New("message is too long")
	}
	files := old.Files
	if in.Files != nil {
		files, err = a.keepScheduledFiles(in.Files)
		if err != nil {
			return ScheduledSend{}, err
		}
	} else if len(files) > 0 && (old.heldRev == 0 || old.heldAuthor == a.Address) { // another device's are on the relay, and may still be on their way here
		// Rescheduling retains bytes, not just old descriptors. An edit must
		// not report saved against content that disappeared since creation.
		dir := filepath.Join(a.home, "opened")
		if err = secfile.EnsureDir(dir); err != nil {
			return ScheduledSend{}, err
		}
		for _, f := range files {
			plain, e := a.openKept(dir, f.SHA256, f.Size)
			if e != nil {
				return ScheduledSend{}, errors.New("a retained attachment is unavailable or changed")
			}
			os.Remove(plain)
		}
	}
	if files == nil {
		files = []ScheduledFile{}
	}
	if envelope.Blank(in.Body) && len(files) == 0 {
		return ScheduledSend{}, errors.New("nothing to schedule")
	}
	audience, _, err := a.scheduledAudience(a.store.db, in.Conv, topic)
	if err != nil {
		return ScheduledSend{}, err
	}
	if in.Audience != nil && (!scheduledWithin(audience, *in.Audience) || !scheduledWithin(*in.Audience, audience)) {
		return ScheduledSend{}, ErrScheduledAudience
	}
	if in.immediate && in.ask == nil && in.pid != audience.AuthorPID {
		return ScheduledSend{}, errors.New("this send names a different author than this topic allows")
	}
	if in.ask != nil && (in.ReplyTo != in.Quote || in.ask.PID == "" || in.ask.PID == audience.AuthorPID || !in.immediate && in.ask.Receiver != nil) {
		return ScheduledSend{}, errors.New("an agent request is queued only as itself")
	}
	if in.ReceiveAsMe && (!in.immediate || in.ask != nil) {
		return ScheduledSend{}, errors.New("a local human receiver requires an immediate ordinary message")
	}
	// Resolve reply/quote with the existing local chat authority, never a remote hunt.
	reply, quote := in.ReplyTo, in.Quote
	for _, ref := range []*string{&reply, &quote} {
		if *ref != "" {
			var known bool
			*ref, known, err = a.acceptedParent(in, *ref)
			if err != nil {
				return ScheduledSend{}, err
			}
			if !known {
				return ScheduledSend{}, errors.New("reply and quote stay within the conversation")
			}
		}
	}
	if in.ask != nil && !in.immediate { // what is already wrong with it is said now, not at its time
		info, err := a.askable(in.ask.PID, in.ask.Kind)
		if err != nil {
			return ScheduledSend{}, err
		}
		if info.Conv != in.Conv || info.Host.Address != in.ask.HostAddress || info.Host.Fingerprint != in.ask.HostFingerprint || info.AgentID != in.ask.AgentID {
			return ScheduledSend{}, errors.New("this agent changed since the message was scheduled")
		}
		if err = a.askFits(info, in.ask.Kind, in.Body, in.Topic, in.ReplyTo, nil); err != nil {
			return ScheduledSend{}, err
		}
	}
	s := ScheduledSend{ID: protocol.NewID(), Conv: in.Conv, Topic: topic, Body: in.Body, ReplyTo: reply, Quote: quote, Due: in.Due.UTC(), Timezone: in.Timezone, Rev: 1, State: ScheduledPending, Audience: audience, Files: files, Immediate: in.immediate, Ask: in.ask, Created: now.UTC(), receiveAsMe: in.ReceiveAsMe}
	if in.immediate && in.ask == nil {
		opener := in.Topic == "new"
		s.newTopic = &opener
	}
	return s, nil
}

// acceptedTopic is outgoingTopic for a draft being accepted: an immediate
// reply to an earlier accepted message not stored yet (queuedParent) is
// placed where that message is, as it will be once stored (replyTopic).
func (a *Agent) acceptedTopic(in ScheduledSendInput) (string, error) {
	if in.Topic == "" && in.ReplyTo != "" && in.immediate && in.ask == nil {
		if _, known, err := humanReplyParent(a.store.db, in.Conv, in.ReplyTo); err != nil || !known {
			if p, ok, e := a.queuedParent(in.Conv, in.ReplyTo, in.ID); e != nil || ok {
				return p.Topic, e
			}
		}
	}
	return a.outgoingTopic(in.Conv, in.Topic, in.ReplyTo)
}

// acceptedParent resolves a draft's reply or quote: a stored message of the
// chat, or, for an ordinary immediate message, an earlier accepted one of the
// same chat still on its way (queuedParent), named by its logical id.
func (a *Agent) acceptedParent(in ScheduledSendInput, ref string) (string, bool, error) {
	parent, known, err := humanReplyParent(a.store.db, in.Conv, ref)
	if err != nil || known || !in.immediate || in.ask != nil {
		return parent, known, err
	}
	p, ok, err := a.queuedParent(in.Conv, ref, in.ID)
	return p.ID, ok, err
}

func (a *Agent) ScheduleSend(in ScheduledSendInput) (ScheduledSend, error) {
	return a.saveScheduled("", 0, in)
}

// ScheduleAsk schedules a question or task for a participation's agent. It
// goes out as one asked at that time would, with the same checks: the agent's
// own side still decides whether it runs. Its answer comes to the chat, and to
// no session here.
func (a *Agent) ScheduleAsk(in ScheduledSendInput, pid, kind, sendGroup string) (ScheduledSend, error) {
	if sendGroup != "" && !protocol.ValidID(sendGroup) {
		return ScheduledSend{}, errors.New("invalid human send group")
	}
	in.Quote = in.ReplyTo
	if in.ID != "" { // the same save again is the one kept here, whatever became of the agent
		old, found, err := a.ScheduledSend(in.ID)
		if err != nil {
			return old, err
		}
		if found && !old.Immediate && old.Ask != nil && old.Ask.PID == pid && old.Ask.Kind == kind && old.Ask.SendGroup == sendGroup {
			in.ask = old.Ask
			return a.saveScheduled("", 0, in)
		}
	}
	info, err := a.askable(pid, kind)
	if err != nil {
		return ScheduledSend{}, err
	}
	in.ask = &ScheduledAsk{PID: info.PID, Kind: kind, HostAddress: info.Host.Address, HostFingerprint: info.Host.Fingerprint, AgentID: info.AgentID, SendGroup: sendGroup}
	return a.saveScheduled("", 0, in)
}
func (a *Agent) EditScheduledSend(id string, rev int64, in ScheduledSendInput) (ScheduledSend, error) {
	return a.saveScheduled(id, rev, in)
}

// A retry proves the actual supplied bytes without keeping files or consulting
// the current audience. Terminal records and past deadlines remain retryable.
func (a *Agent) sameScheduledCreate(old ScheduledSend, in ScheduledSendInput) (bool, error) {
	timezone := in.Timezone
	if timezone == "" {
		timezone = "UTC"
	}
	if old.Immediate != in.immediate || old.Conv != in.Conv || old.Body != in.Body || old.receiveAsMe != in.ReceiveAsMe || !old.Immediate && (!old.Due.Equal(in.Due) || old.Timezone != timezone) || !sameScheduledAsk(old.Ask, in.ask) {
		return false, nil
	}
	if (in.Topic == "new" && old.Topic == "") || (old.newTopic != nil && *old.newTopic != (in.Topic == "new")) {
		return false, nil
	}
	topic, err := old.Topic, error(nil) // a repeat of a send that opened a topic opens the same one
	if in.Topic != "new" {
		if topic, err = a.acceptedTopic(in); err != nil {
			return false, err
		}
		if in.Topic == "" && in.ReplyTo != "" && in.ReplyTo == old.ReplyTo && old.Immediate && topic != old.Topic {
			// The parent was an accepted message on its way, stopped or
			// discarded since: the record placed this reply where it was then.
			if _, known, e := humanReplyParent(a.store.db, in.Conv, in.ReplyTo); e == nil && !known {
				topic = old.Topic
			}
		}
	}
	if old.Topic != topic {
		return false, nil
	}
	refs := []string{in.ReplyTo, in.Quote}
	stored := []string{old.ReplyTo, old.Quote}
	for i, ref := range refs {
		if ref != "" {
			var known bool
			refs[i], known, err = a.acceptedParent(in, ref)
			if err != nil {
				return false, err
			}
			if !known && old.Immediate && in.immediate && ref == stored[i] {
				// An accepted parent named by its logical id, no longer on its
				// way: the same draft names the same parent.
				refs[i], known = ref, true
			}
			if !known {
				return false, nil
			}
		}
	}
	if refs[0] != old.ReplyTo || refs[1] != old.Quote {
		return false, nil
	}
	return sameScheduledFiles(old.Files, in.Files)
}

func sameScheduledFiles(stored []ScheduledFile, files []OutgoingFile) (bool, error) {
	if len(files) != len(stored) || len(files) > envelope.MaxAttachments {
		return false, nil
	}
	for i, f := range files {
		name := f.Name
		if name == "" {
			name = filepath.Base(f.Path)
		}
		if !validSendName(name) {
			return false, nil
		}
		src, _, e := openRegular(f.Path)
		if e != nil {
			return false, errors.New("a retry attachment is unavailable")
		}
		hash := newCountingHash()
		_, e = io.Copy(hash, io.LimitReader(src, MaxFileSize+1))
		src.Close()
		if e != nil || hash.n > MaxFileSize {
			return false, errors.New("a retry attachment could not be verified")
		}
		if stored[i] != (ScheduledFile{SHA256: hash.hex(), Size: hash.n, Name: name}) {
			return false, nil
		}
	}
	return true, nil
}

// scheduledInsertStep, set only by tests, runs just before a new record's
// INSERT (after its checks), so a test can let a concurrent repeat win.
var scheduledInsertStep func(id string)

// scheduledClock is a record's acceptance time; tests replace it to make
// two acceptances share one tick or the clock go back.
var scheduledClock = func() int64 { return time.Now().UnixNano() }

func (a *Agent) saveScheduled(id string, rev int64, in ScheduledSendInput) (ScheduledSend, error) {
	if in.ID != "" && (!protocol.ValidID(in.ID) || id != "" && in.ID != id) {
		return ScheduledSend{}, ErrScheduledIDConflict
	}

	// The lock keeps the kept-file GC (scheduledKeptReference) from removing
	// a file between keeping or verifying it and the row that refers to it.
	// A new record without files refers to none: plain text is never held
	// behind another message's file being hashed and encrypted. Concurrent
	// repeats of one id then meet in the INSERT below (reconcile).
	if id != "" || len(in.Files) > 0 {
		release, err := a.scheduledFilesLock()
		if err != nil {
			return ScheduledSend{}, err
		}
		defer release()
	}
	reconcile := func() (ScheduledSend, bool, error) {
		existing, found, e := a.ScheduledSend(in.ID)
		if e != nil || !found {
			return ScheduledSend{}, false, e
		}
		if existing.Immediate && in.immediate && existing.State == ScheduledCancelled {
			return existing, true, nil // discarded here: its text is gone and it stays discarded
		}
		same, e := a.sameScheduledCreate(existing, in)
		if e != nil {
			return ScheduledSend{}, true, e
		}
		if !same {
			return ScheduledSend{}, true, ErrScheduledIDConflict
		}
		return existing, true, nil
	}
	var err error
	if id == "" && in.ID != "" {
		existing, found, e := reconcile()
		if found || e != nil {
			return existing, e
		}
	}
	if id == "" && in.ID != "" {
		var collision bool
		if e := a.store.db.QueryRow(`SELECT EXISTS(SELECT 1 FROM outbox WHERE lid=?) OR EXISTS(SELECT 1 FROM inbox WHERE lid=? AND local=1)`, in.ID, in.ID).Scan(&collision); e != nil {
			return ScheduledSend{}, e
		}
		if collision {
			if in.immediate {
				return a.queuedAlreadySent(in)
			}
			return ScheduledSend{}, ErrScheduledIDConflict
		}
	}
	var old ScheduledSend
	if id != "" {
		var found bool
		old, found, err = a.ScheduledSend(id)
		if err != nil {
			return old, err
		}
		if !found || old.Immediate || old.Rev != rev || old.State != ScheduledPending && old.State != ScheduledNeedsReview {
			return old, ErrScheduledStale
		}
		if in.ask = old.Ask; in.ask != nil {
			in.Quote = in.ReplyTo
		}
	}
	s, err := a.prepareScheduled(in, old)
	if err != nil {
		return s, err
	}
	if id != "" && in.Audience == nil {
		if s.Conv != old.Conv || s.Topic != old.Topic {
			return ScheduledSend{}, ErrScheduledAudience
		}
		s.Audience = old.Audience
	}
	if id == "" && in.ID != "" {
		s.ID = in.ID
	}
	audience := scheduledAudienceColumn(s.Audience, s)
	files, _ := json.Marshal(s.Files)
	now := scheduledClock()
	if id == "" {
		if scheduledInsertStep != nil {
			scheduledInsertStep(s.ID)
		}
		var result sql.Result
		// A queued reply or quote of a message still queued in this chat is
		// accepted strictly after it, in this one statement: a clock set back,
		// or two acceptances in one tick, never orders the reply first, where
		// it would wait for a parent the drain never reaches (ORDER BY
		// created_at,rowid).
		result, err = a.store.db.Exec(`INSERT INTO scheduled_sends(id,conv,topic,body,reply_to,quote,due_at,timezone,rev,state,audience,files,created_at,updated_at,immediate)
			SELECT ?,?,?,?,?,?,?,?,1,'pending',?,?,
				CASE WHEN ? THEN max(?, coalesce((SELECT max(created_at)+1 FROM scheduled_sends WHERE immediate=1 AND conv=? AND `+queuedActive+` AND id IN (?,?) AND id<>''), 0)) ELSE ? END,?,?
			WHERE NOT EXISTS(SELECT 1 FROM outbox WHERE lid=?) AND NOT EXISTS(SELECT 1 FROM inbox WHERE lid=? AND local=1) ON CONFLICT(id) DO NOTHING`,
			s.ID, s.Conv, s.Topic, s.Body, s.ReplyTo, s.Quote, s.Due.UnixNano(), s.Timezone, audience, string(files),
			s.Immediate, now, s.Conv, s.ReplyTo, s.Quote, now, now, s.Immediate, s.ID, s.ID)
		if err == nil {
			n, _ := result.RowsAffected()
			if n != 1 {
				// A concurrent repeat of the same id was stored first: the
				// same record, as the check before the insert finds it. Text
				// skips the files lock, so the winner may already have sent it
				// and removed its row: then only the stored message can say.
				if existing, found, e := reconcile(); found || e != nil {
					return existing, e
				}
				if in.immediate {
					return a.queuedAlreadySent(in)
				}
				err = ErrScheduledIDConflict
			}
		}
	} else {
		s.ID = id
		s.Rev = rev + 1
		var result sql.Result
		result, err = a.store.db.Exec(`UPDATE scheduled_sends SET conv=?,topic=?,body=?,reply_to=?,quote=?,due_at=?,timezone=?,rev=rev+1,state='pending',audience=?,files=?,detail='',diagnostic='',unsynced=1,updated_at=? WHERE id=? AND rev=? AND state IN ('pending','needs_review')`, s.Conv, s.Topic, s.Body, s.ReplyTo, s.Quote, s.Due.UnixNano(), s.Timezone, audience, string(files), now, id, rev)
		if err == nil {
			n, _ := result.RowsAffected()
			if n != 1 {
				err = ErrScheduledStale
			}
		}
	}
	if err = a.store.done(err); err != nil {
		return ScheduledSend{}, err
	}
	if !in.immediate {
		a.held.wake() // a failure of another schedule does not hold this one back
	}
	notifyDaemon(a.home)
	s.heldRev, s.heldState, s.heldAuthor, s.tried, s.unsynced = old.heldRev, old.heldState, old.heldAuthor, old.tried, true
	s.Sync = s.where()
	return s, nil
}
func (a *Agent) CancelScheduledSend(id string, rev int64) (ScheduledSend, error) {
	result, err := a.store.db.Exec(`UPDATE scheduled_sends SET state='cancelled',rev=rev+1,detail='',diagnostic='',unsynced=1,updated_at=? WHERE id=? AND rev=? AND state IN ('pending','needs_review')`, time.Now().UnixNano(), id, rev)
	if err != nil {
		return ScheduledSend{}, err
	}
	n, _ := result.RowsAffected()
	if n != 1 {
		return ScheduledSend{}, ErrScheduledStale
	}
	a.store.changed()
	a.held.wake()
	notifyDaemon(a.home)
	s, _, err := a.ScheduledSend(id)
	return s, err
}
func (a *Agent) SendScheduledNow(ctx context.Context, id string, rev int64) (ScheduledSend, error) {
	if s, held, err := a.sendHeldNow(id, rev); held || err != nil {
		return s, err
	}
	// Own the dispatch before making it due or waking the daemon. Otherwise
	// another dispatcher can consume the attempt and its error before this
	// caller reaches dispatchScheduled.
	release, err := lockfile.Wait(filepath.Join(a.home, "scheduled-send.lock"))
	if err != nil {
		return ScheduledSend{}, err
	}
	defer release()
	result, err := a.store.db.Exec(`UPDATE scheduled_sends SET state='pending',due_at=?,rev=rev+1,detail='',diagnostic='',unsynced=1,updated_at=? WHERE id=? AND rev=? AND state IN ('pending','needs_review') AND `+heldLocal, time.Now().UnixNano(), time.Now().UnixNano(), id, rev)
	if err != nil {
		return ScheduledSend{}, err
	}
	n, _ := result.RowsAffected()
	if n != 1 {
		if s, held, err := a.sendHeldNow(id, rev); held || err != nil { // given to the relay just now
			return s, err
		}
		return ScheduledSend{}, ErrScheduledStale
	}
	a.store.changed()
	notifyDaemon(a.home)
	return a.dispatchScheduledLocked(ctx, id, nil)
}

// sendHeldNow moves a schedule the relay may hold to now. Only the relay sends
// it, so of two devices pressing Send now or Cancel one wins there.
func (a *Agent) sendHeldNow(id string, rev int64) (s ScheduledSend, held bool, err error) {
	now := time.Now().UnixNano()
	result, err := a.store.db.Exec(`UPDATE scheduled_sends SET state='pending',due_at=?,rev=rev+1,detail='',diagnostic='',unsynced=1,updated_at=? WHERE id=? AND rev=? AND immediate=0 AND state IN ('pending','needs_review') AND NOT (`+heldLocal+`)`, now, now, id, rev)
	if err != nil {
		return s, false, err
	}
	if n, _ := result.RowsAffected(); n != 1 {
		return s, false, nil
	}
	a.store.changed()
	a.held.wake()
	notifyDaemon(a.home)
	s, _, err = a.ScheduledSend(id)
	return s, true, err
}
func scheduledWithin(current, approved ScheduledAudience) bool {
	if current.AuthorPID != approved.AuthorPID {
		return false
	}
	for _, id := range current.Persons {
		if !slices.Contains(approved.Persons, id) {
			return false
		}
	}
	for _, id := range current.PIDs {
		if !slices.Contains(approved.PIDs, id) {
			return false
		}
	}
	return true
}
func (a *Agent) scheduledCommit(s ScheduledSend) beforeConvStore {
	guard := a.scheduledGuard(s)
	return func(tx *sql.Tx, copies []outCopy, local envelope.Inner) error {
		if !s.Immediate && time.Now().Before(s.Due) {
			return errScheduledEarly
		}
		if err := guard(tx, copies, local); err != nil {
			return err
		}
		result, err := tx.Exec(`UPDATE scheduled_sends SET state='sent',detail='',diagnostic='',updated_at=? WHERE id=? AND rev=? AND state='dispatching' AND conv=? AND topic=? AND due_at=? AND (immediate=1 OR due_at<=? AND `+heldLocal+`)`, time.Now().UnixNano(), s.ID, s.Rev, s.Conv, s.Topic, s.Due.UnixNano(), time.Now().UnixNano())
		if err != nil {
			return err
		}
		n, _ := result.RowsAffected()
		if n != 1 {
			return ErrScheduledStale
		}
		return nil
	}
}

// scheduledGuard: these copies are s, unchanged, for its approved audience.
func (a *Agent) scheduledGuard(s ScheduledSend) beforeConvStore {
	return func(tx *sql.Tx, copies []outCopy, local envelope.Inner) error {
		var same bool
		if err := tx.QueryRow(`SELECT EXISTS(SELECT 1 FROM scheduled_sends WHERE id=? AND rev=? AND state IN ('pending','dispatching'))`, s.ID, s.Rev).Scan(&same); err != nil {
			return err
		} else if !same {
			return ErrScheduledStale
		}
		current, m, err := a.scheduledAudience(tx, s.Conv, s.Topic)
		if err != nil {
			return err
		}
		if !scheduledWithin(current, s.Audience) {
			return ErrScheduledAudience
		}
		valid := func(in envelope.Inner) bool {
			return in.Conv == s.Conv && in.Topic == s.Topic && in.LID == s.ID && in.From == a.Address && in.Body == s.Body && in.PID == s.Audience.AuthorPID && in.Kind == envelope.KindMessage && in.Sub == "" && in.Target == nil && in.AgentID == "" && in.Status == "" && in.TopicEvent == nil && in.Followup == nil && (in.Origin == "" || in.Origin == envelope.OriginUI)
		}
		asked := func(c outCopy) bool { return false }
		if ask := s.Ask; ask != nil {
			// The asked participation must still be this exact claimable host and
			// agent now, and the target carries this device's current admission.
			p, e := participationIn(tx, s.Conv, ask.PID, m, a.Address)
			if e != nil {
				return e
			}
			if !p.Claimable() || p.Host.Address != ask.HostAddress || p.Host.Fingerprint != ask.HostFingerprint || p.AgentID != ask.AgentID {
				return ErrScheduledAudience
			}
			admission := ""
			if m.group != nil {
				adm, e := groupMemberAdmission(tx, *m.group, a.Address, a.Self().Fingerprint())
				if e != nil {
					return e
				}
				admission = adm.Hash()
			}
			valid = func(in envelope.Inner) bool {
				return in.Conv == s.Conv && in.Topic == s.Topic && in.LID == s.ID && in.From == a.Address && in.Body == s.Body && in.PID == ask.PID && in.Kind == ask.Kind && in.Sub == "" &&
					in.Target != nil && *in.Target == (envelope.Target{Address: ask.HostAddress, Fingerprint: ask.HostFingerprint, AgentID: ask.AgentID, GroupAdmission: admission}) &&
					(in.AgentID == "" || in.AgentID == ask.AgentID) && in.Status == "" && in.TopicEvent == nil && in.Followup == nil && (in.Origin == "" || in.Origin == envelope.OriginUI)
			}
			asked = func(c outCopy) bool { return c.env.To == ask.HostAddress && c.recipientFP == ask.HostFingerprint }
		}
		if local.ID != "" && !valid(local) {
			return ErrScheduledAudience
		}
		for _, c := range copies {
			if !valid(c.in) || c.env.To != c.in.To {
				return ErrScheduledAudience
			}
			// The key it was sealed to is still the one pinned here, with
			// no pending change or revocation recorded since it was checked.
			if err := currentSendKey(tx, c.env.To, c.recipientFP); err != nil {
				return errors.Join(errSendKeyMoved, err)
			}
			allowed := asked(c)
			for _, person := range s.Audience.Persons {
				if p, ok := m.persons[person]; ok && p.has(c.env.To, c.recipientFP) {
					allowed = true
					break
				}
			}
			if !allowed {
				for _, pid := range s.Audience.PIDs {
					p, e := participationIn(tx, s.Conv, pid, m, a.Address)
					if e != nil {
						return e
					}
					if p.Following() && (p.Topic == nil || *p.Topic == s.Topic) && p.Host.Address == c.env.To && p.Host.Fingerprint == c.recipientFP {
						allowed = true
						break
					}
				}
			}
			if !allowed {
				return ErrScheduledAudience
			}
		}
		return nil
	}
}
func (a *Agent) dispatchScheduled(ctx context.Context, id string) (ScheduledSend, error) {
	// Serializes dispatch/recovery across daemon and local API processes. The
	// ordinary sender takes its own distinct spool lock; no recursive lock.
	release, err := lockfile.Wait(filepath.Join(a.home, "scheduled-send.lock"))
	if err != nil {
		return ScheduledSend{}, err
	}
	defer release()
	return a.dispatchScheduledLocked(ctx, id, nil)
}

// dispatchScheduledLocked runs one attempt while the caller owns scheduled-send.lock;
// an immediate row needs no such lock (queuedsend.go). stored, when given, receives
// what the ordinary sender reported.
func (a *Agent) dispatchScheduledLocked(ctx context.Context, id string, stored *ConvSent) (ScheduledSend, error) {
	s, found, err := a.ScheduledSend(id)
	if err != nil {
		return s, err
	}
	if !found {
		return s, ErrScheduledStale
	}
	if s.State != ScheduledPending && s.State != ScheduledDispatching {
		return s, nil
	}
	if ctx.Err() != nil {
		return s, ctx.Err()
	}
	if !s.Immediate && (s.heldRev > 0 || s.tried > 0) {
		return s, nil // the relay may hold it: only the relay sends it (heldschedule.go)
	}
	if !s.Immediate && time.Now().Before(s.Due) {
		return s, errScheduledEarly
	}
	var committed bool
	if err = a.store.db.QueryRow(`SELECT EXISTS(SELECT 1 FROM outbox WHERE conv=? AND lid=?)`, s.Conv, s.ID).Scan(&committed); err != nil {
		return s, err
	}
	if committed {
		_, err = a.store.db.Exec(`UPDATE scheduled_sends SET state='sent',detail='',diagnostic='',updated_at=? WHERE id=? AND state IN ('pending','dispatching')`, time.Now().UnixNano(), id)
		if err == nil {
			a.store.changed()
		}
		s, _, _ = a.ScheduledSend(id)
		return s, err
	}
	if s.State == ScheduledPending {
		result, e := a.store.db.Exec(`UPDATE scheduled_sends SET state='dispatching',rev=rev+1,updated_at=? WHERE id=? AND rev=? AND state='pending' AND (immediate=1 OR due_at<=? AND `+heldLocal+`)`, time.Now().UnixNano(), id, s.Rev, time.Now().UnixNano())
		if e != nil {
			return s, e
		}
		n, _ := result.RowsAffected()
		if n != 1 {
			return s, ErrScheduledStale
		}
		s.State = ScheduledDispatching
		s.Rev++
	}
	fail := func(state, detail string, cause error) (ScheduledSend, error) {
		return a.dispatchFail(s, state, detail, cause)
	}
	current, _, err := a.scheduledAudience(a.store.db, s.Conv, s.Topic)
	if err != nil {
		if scheduledWait(err) {
			return fail(ScheduledPending, "Waiting for current chat information or connectivity.", err)
		}
		return fail(ScheduledNeedsReview, "This chat or topic is no longer available. Review the schedule.", err)
	}
	if !scheduledWithin(current, s.Audience) {
		return a.settleDispatch(s, ErrScheduledAudience)
	}
	files, cleanup, err := a.openScheduledFiles(s)
	defer cleanup()
	if errors.Is(err, errScheduledStorage) {
		return fail(ScheduledPending, "Waiting for local attachment storage.", err)
	} else if err != nil {
		return fail(ScheduledNeedsReview, "An attachment is unavailable or changed. Review the schedule.", err)
	}
	if s.Immediate && s.Ask == nil {
		if state, detail, cause := a.queuedParentReady(s); state != "" {
			return fail(state, detail, cause)
		}
	}
	dispatchCtx := context.WithValue(WithQueuedSend(ctx, s.ID), scheduledDispatchKey{}, s.ID)
	dispatchCtx, msg, err := a.scheduledMessage(dispatchCtx, s, files)
	if refused := (*askRefused)(nil); errors.As(err, &refused) {
		if refused.wait {
			return fail(ScheduledPending, "Waiting for current chat information or connectivity.", refused.cause)
		}
		return fail(ScheduledNeedsReview, refused.words, refused.cause)
	}
	msg.beforeStore = a.scheduledCommit(s)
	batch := stagingBatch(dispatchCtx)
	staged := len(batch.staged())
	sent, err := a.SendConv(dispatchCtx, s.Conv, msg)
	if err == nil && len(batch.staged()) > staged {
		batch.stagedAs(s) // stored with its batch, settled after (queuedsend.go)
		return s, nil
	}
	if err == nil && stored != nil {
		*stored = sent
	}
	return a.settleDispatch(s, err)
}

var errScheduledStorage = errors.New("local attachment storage is unavailable")

// openScheduledFiles decrypts s's kept files for one attempt; cleanup removes
// them again, whatever happened.
func (a *Agent) openScheduledFiles(s ScheduledSend) (files []OutgoingFile, cleanup func(), err error) {
	cleanup = func() {
		for _, f := range files {
			os.Remove(f.Path)
		}
	}
	dir := filepath.Join(a.home, "opened")
	if err = secfile.EnsureDir(dir); err != nil {
		return nil, cleanup, errors.Join(errScheduledStorage, err)
	}
	for _, f := range s.Files {
		path, err := a.openKept(dir, f.SHA256, f.Size)
		if err != nil {
			return files, cleanup, err
		}
		files = append(files, OutgoingFile{Path: path, Name: f.Name})
	}
	return files, cleanup, nil
}

// askRefused: s's agent cannot be asked now. It waits, or stops with words.
type askRefused struct {
	words string
	wait  bool
	cause error
}

func (e *askRefused) Error() string {
	if e.cause == nil {
		return e.words
	}
	return e.cause.Error()
}
func (e *askRefused) Unwrap() error { return e.cause }

// scheduledMessage is what the ordinary sender sends for s: its message, or
// its request to the agent it names. The only error is an *askRefused.
func (a *Agent) scheduledMessage(ctx context.Context, s ScheduledSend, files []OutgoingFile) (context.Context, ConvOutgoing, error) {
	ask := s.Ask
	if ask == nil {
		return ctx, a.scheduledOutgoing(s, files), nil
	}
	// Current authority decides each attempt; a changed host or agent is the
	// person's to review, never a silent retarget.
	info, err := a.Participation(ask.PID)
	if err != nil || info.Conv != s.Conv {
		return ctx, ConvOutgoing{}, &askRefused{words: "This agent is no longer in this chat here.", cause: err}
	}
	if info.Host.Address != ask.HostAddress || info.Host.Fingerprint != ask.HostFingerprint || info.AgentID != ask.AgentID {
		return ctx, ConvOutgoing{}, &askRefused{words: "This agent changed since you asked it.", cause: ErrScheduledAudience}
	}
	if !info.Claimable() {
		if info.State == PartActive && info.Held > 0 {
			return ctx, ConvOutgoing{}, &askRefused{wait: true, cause: errAskRecords}
		}
		return ctx, ConvOutgoing{}, &askRefused{words: "This agent is no longer active in this chat.", cause: errors.New("the participation is " + info.State)}
	}
	msg, err := a.askOutgoing(info, ask.Kind, s.Body, s.Topic, s.ReplyTo, ask.Receiver, files)
	if err != nil {
		return ctx, msg, &askRefused{words: s.refusal("The request could not be queued safely.", err), wait: scheduledWait(err), cause: err}
	}
	return WithHumanSendGroup(ctx, ask.SendGroup), msg, nil
}

var errAskRecords = errors.New("participation records are still arriving here")

func (a *Agent) scheduledOutgoing(s ScheduledSend, files []OutgoingFile) ConvOutgoing {
	msg := ConvOutgoing{Kind: envelope.KindMessage, Origin: envelope.OriginUI, Body: s.Body, Topic: s.Topic, ReplyTo: s.ReplyTo, Quote: s.Quote, PID: s.Audience.AuthorPID, Files: files}
	if s.receiveAsMe {
		msg.ReplyReceiver = &ReplyReceiver{Kind: "human"}
	}
	return msg
}

// settleDispatch records how storing s went: sent, waiting or stopped.
func (a *Agent) settleDispatch(s ScheduledSend, err error) (ScheduledSend, error) {
	if errors.Is(err, ErrSendAlreadyKept) {
		// Another attempt stored this exact id: the same send, nothing to repeat.
		if _, err = a.store.db.Exec(`UPDATE scheduled_sends SET state='sent',detail='',diagnostic='',updated_at=? WHERE id=? AND state IN ('pending','dispatching')`, time.Now().UnixNano(), s.ID); err == nil {
			a.store.changed()
		}
		s, _, _ = a.ScheduledSend(s.ID)
		return s, err
	}
	if err != nil {
		// An ordinary authority guard may reject a changed group before our
		// neutral guard runs. Growth still requires explicit audience review.
		latest, m, audienceErr := a.scheduledAudience(a.store.db, s.Conv, s.Topic)
		if audienceErr == nil && !scheduledWithin(latest, s.Audience) {
			// An ordinary message just sent (MEL-849): only members joined the
			// group on its way, no new helper. The next drain builds it again
			// once, under its id; a schedule, an ask or another change is reviewed.
			if s.Immediate && s.Ask == nil && !s.rebuilt && m.group != nil && scheduledWithin(ScheduledAudience{AuthorPID: latest.AuthorPID, PIDs: latest.PIDs}, s.Audience) {
				s.rebuilt = true
				if _, e := a.store.db.Exec(`UPDATE scheduled_sends SET audience=? WHERE id=? AND rev=? AND state='dispatching'`, scheduledAudienceColumn(latest, s), s.ID, s.Rev); e != nil {
					return s, e
				}
				return a.dispatchFail(s, ScheduledPending, "", err)
			}
			return a.dispatchFail(s, ScheduledNeedsReview, "The chat audience changed. Review the schedule.", ErrScheduledAudience)
		}
		if scheduledWait(err) {
			return a.dispatchFail(s, ScheduledPending, "Waiting for current chat information or connectivity.", err)
		}
		return a.dispatchFail(s, ScheduledNeedsReview, s.refusal("The message could not be queued safely. Review the schedule.", err), err)
	}
	out, _, err := a.ScheduledSend(s.ID)
	return out, err
}

// dispatchFail leaves s waiting or stopped with its words, unless another
// change (a Discard, a Hold, a newer attempt) already moved it on.
func (a *Agent) dispatchFail(s ScheduledSend, state, detail string, cause error) (ScheduledSend, error) {
	// Every row keeps its bounded technical cause privately (never in JSON),
	// so a stopped schedule stays diagnosable on this device (MEL-908).
	words, diagnostic := queuedSendWords(state, detail, cause)
	if s.Immediate {
		detail = words
	}
	result, e := a.store.db.Exec(`UPDATE scheduled_sends SET state=?,detail=?,diagnostic=?,updated_at=? WHERE id=? AND rev=? AND state='dispatching'`, state, detail, diagnostic, time.Now().UnixNano(), s.ID, s.Rev)
	if e != nil {
		return s, e
	}
	n, _ := result.RowsAffected()
	if n == 1 && (state == ScheduledNeedsReview || detail != s.Detail) {
		a.store.changed()
	}
	out, _, e := a.ScheduledSend(s.ID)
	if e != nil {
		return out, e
	}
	return out, cause
}

// errNoPeerDevice: a DM turn none of the other member's devices can get
// (SendConv); typed so a stopped schedule can say so.
var errNoPeerDevice = errors.New("not sent: no device of the other member can get a copy")

// scheduledRefusal names why a schedule stopped, in safe words a person can
// act on: a fixed sentence per known cause, never addresses, fingerprints or
// request text (those stay in the private diagnostic). Like TDLib's
// messageSendingStateFailed, the stopped message carries its cause; generic
// is what an unknown cause still says (MEL-908).
func scheduledRefusal(generic string, cause error) string {
	var changed *KeyChangedError
	var update *NeedsUpdateError
	switch {
	case errors.As(cause, &changed):
		return "A recipient's security key changed. Verify it with them and trust it, then review the schedule."
	case errors.Is(cause, errPersonConflict):
		return "A participant's identity record changed or conflicts with the one kept here. Resolve it, then review the schedule."
	case errors.Is(cause, errNoPeerDevice):
		return "No device of the other person can receive this message now. Review the schedule."
	case errors.As(cause, &update):
		return "A recipient's app needs an update first. Review the schedule."
	}
	return generic
}

// refusal: a schedule's stop words. An accepted (immediate) message keeps
// generic, which queuedSendWords turns into its exact recovery words.
func (s ScheduledSend) refusal(generic string, cause error) string {
	if s.Immediate {
		return generic
	}
	return scheduledRefusal(generic, cause)
}

func scheduledWait(err error) bool {
	return hubUnreachable(err) || transient(err) || errors.Is(err, errSendKeyMoved) || errors.Is(err, ErrGroupContextPending) || errors.Is(err, errParticipationTopicPending) || errors.Is(err, ErrParticipationScopePending) || errors.Is(err, errScheduledEarly) || errors.Is(err, errAskRecords) || errors.Is(err, errHeldChecks)
}

// scheduledDue is called by the existing reminder loop. Overdue schedules that
// cannot plan wait for a real Changed/wake, never a hot overdue wall timer.
func (a *Agent) scheduledDue(ctx context.Context, now time.Time) (time.Time, error) {
	rows, err := a.store.db.Query(`SELECT id FROM scheduled_sends WHERE immediate=0 AND state IN ('pending','dispatching') AND due_at<=? AND `+heldLocal+` ORDER BY due_at,id`, now.UnixNano())
	if err != nil {
		return time.Time{}, err
	}
	var ids []string
	for rows.Next() {
		var id string
		if err = rows.Scan(&id); err != nil {
			rows.Close()
			return time.Time{}, err
		}
		ids = append(ids, id)
	}
	err = rows.Err()
	rows.Close()
	if err != nil {
		return time.Time{}, err
	}
	for _, id := range ids {
		if ctx.Err() != nil {
			return time.Time{}, ctx.Err()
		}
		_, _ = a.dispatchScheduled(ctx, id)
	}
	var next sql.NullInt64
	err = a.store.db.QueryRow(`SELECT min(due_at) FROM scheduled_sends WHERE immediate=0 AND state IN ('pending','dispatching') AND due_at>? AND `+heldLocal, time.Now().UnixNano()).Scan(&next)
	if err != nil || !next.Valid {
		return time.Time{}, err
	}
	return time.Unix(0, next.Int64), nil
}
