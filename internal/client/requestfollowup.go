package client

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"path/filepath"
	"slices"
	"strings"

	"github.com/misunders2d/agentnet/internal/envelope"
	"github.com/misunders2d/agentnet/internal/protocol"
)

// RequestFollowup queues a new ordinary request. It never edits the original,
// resumes its claim, or promises that a native harness accepted live input.
type RequestFollowup struct {
	Conv    string         `json:"conv,omitempty"`
	Attempt int64          `json:"attempt,omitempty"`
	Ref     envelope.Ref   `json:"ref"`
	ID      string         `json:"id"`
	Body    string         `json:"body"`
	Files   []OutgoingFile `json:"-"`
	// Stages are the page's stage handles for Files, in order, and Preview
	// the link preview handle it named; Previewed says the preview is
	// Files' last entry. The admitted follow-up keeps them with its
	// submitted request and attempt (followup_admissions) in the transaction
	// that stores it, so a lost answer's exact replay can be recognized.
	Stages    []string `json:"-"`
	Preview   string   `json:"-"`
	Previewed bool     `json:"-"`
	// Replay is a retry after a lost answer whose staged files this send
	// already took (MEL-906; the Android send journal resubmits its exact
	// request). It never sends: only the follow-up admitted under this send
	// ID with the same words, request, attempt, ordered stage handles and
	// preview handle matches; anything else is ErrFollowupNotAdmitted.
	Replay bool `json:"-"`
}

// ErrFollowupNotAdmitted is a Replay with no exactly matching admitted
// follow-up under its send ID: the page must hand its files over again.
var ErrFollowupNotAdmitted = errors.New("no follow-up was admitted under this send ID")

const followupAdmissionSchema = `CREATE TABLE followup_admissions(id TEXT PRIMARY KEY, request TEXT NOT NULL);`

// followupAdmission is what a page submitted for a follow-up admitted under
// one send ID: its request and attempt before the chain and late-steer
// rewrites, its ordered stage handles, and its preview handle (Previewed:
// stored as the last file). Rows admitted before it existed have none.
type followupAdmission struct {
	Ref       envelope.Ref `json:"ref"`
	Attempt   int64        `json:"attempt"`
	Stages    []string     `json:"stages"`
	Preview   string       `json:"preview,omitempty"`
	Previewed bool         `json:"previewed,omitempty"`
	// Restaged are the handle sets of byte-verified retries (the page handed
	// the same files over again after a lost answer), so a lost answer to
	// such a retry is recognized too. They never change Ref or Attempt: the
	// identity stays the one admitted first.
	Restaged []followupHandles `json:"restaged,omitempty"`
}

// followupHandles is one submitted set of stage handles and preview handle.
type followupHandles struct {
	Stages    []string `json:"stages"`
	Preview   string   `json:"preview,omitempty"`
	Previewed bool     `json:"previewed,omitempty"`
}

func admissionOf(x RequestFollowup) followupAdmission {
	return followupAdmission{Ref: x.Ref, Attempt: x.Attempt, Stages: append([]string{}, x.Stages...), Preview: x.Preview, Previewed: x.Previewed}
}

// handleSets are the admitted handle set and each recorded restage.
func (a followupAdmission) handleSets() []followupHandles {
	return append([]followupHandles{{Stages: a.Stages, Preview: a.Preview, Previewed: a.Previewed}}, a.Restaged...)
}

// sameAdmission: a replay is the admitted request when its submitted request
// and attempt are the admitted ones and its ordered stage handles and preview
// handle are exactly one recorded set (never a mix of two).
// Previewed is what admission found, never something a replay can name.
func sameAdmission(a, b followupAdmission) bool {
	if a.Ref != b.Ref || a.Attempt != b.Attempt {
		return false
	}
	for _, h := range a.handleSets() {
		if h.Preview == b.Preview && slices.Equal(h.Stages, b.Stages) {
			return true
		}
	}
	return false
}

// tookPreview: preview is a handle a recorded set gave a preview with.
func (a followupAdmission) tookPreview(preview string) bool {
	for _, h := range a.handleSets() {
		if h.Previewed && h.Preview == preview {
			return true
		}
	}
	return false
}

// recordRestage keeps a byte-verified retry's handles with the admission
// already stored under id, so the lost answer to that retry can be replayed.
func (a *Agent) recordRestage(id string, h followupHandles) error {
	for range 3 {
		var raw string
		if err := a.store.db.QueryRow(`SELECT request FROM followup_admissions WHERE id=?`, id).Scan(&raw); err != nil {
			return err
		}
		var f followupAdmission
		if err := json.Unmarshal([]byte(raw), &f); err != nil {
			return err
		}
		if sameAdmission(f, followupAdmission{Ref: f.Ref, Attempt: f.Attempt, Stages: h.Stages, Preview: h.Preview}) {
			return nil
		}
		f.Restaged = append(f.Restaged, h)
		next, err := json.Marshal(f)
		if err != nil {
			return err
		}
		res, err := a.store.db.Exec(`UPDATE followup_admissions SET request=? WHERE id=? AND request=?`, string(next), id, raw)
		if err != nil {
			return err
		}
		if n, err := res.RowsAffected(); err != nil || n == 1 {
			return err
		}
	}
	return errors.New("this reply could not be prepared: send it again")
}

func storedFollowupAdmission(q dbq, id string) (*followupAdmission, error) {
	var raw string
	err := q.QueryRow(`SELECT request FROM followup_admissions WHERE id=?`, id).Scan(&raw)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	var f followupAdmission
	if err = json.Unmarshal([]byte(raw), &f); err != nil {
		return nil, err
	}
	return &f, nil
}

type followupOriginal struct {
	h       HistoryItem
	to, key string
}

func (a *Agent) followupOriginal(q dbq, conv string, ref envelope.Ref) (followupOriginal, error) {
	var result followupOriginal
	if !protocol.ValidID(ref.ID) || !protocol.ValidFingerprint(ref.Fingerprint) || conv != "" && !protocol.ValidHash(conv) {
		return result, errors.New("choose the exact original request and author key")
	}
	if conv == "" {
		r, err := a.deviceHistoryOriginal(q, ref.ID)
		if err != nil {
			return result, err
		}
		result = followupOriginal{r.item, r.to, r.toKey}
	} else {
		rows, err := a.historySourceRows(q, "conv=? AND (id=? OR lid=?) AND verified_by=?", "dir,id", 3, conv, ref.ID, ref.ID, ref.Fingerprint)
		if err != nil {
			return result, err
		}
		for _, row := range rows {
			h, err := a.historySourceItem(q, row)
			if err != nil {
				return result, err
			}
			if result.h.ID != "" && contentHash(result.h.inner(conv)) != contentHash(h.inner(conv)) {
				return result, errors.New("original request is ambiguous")
			}
			result.h = h
		}
		if result.h.ID == "" {
			// A self-hosted ask can have no remote copies. Its local job is
			// still the original request, not an imported execution claim.
			var in envelope.Inner
			var key, target string
			err := q.QueryRow(`SELECT id,lid,sender,verified_by,ts,kind,body,coalesce(reply_to,''),coalesce(pid,''),coalesce(topic,''),coalesce(target,'') FROM inbox WHERE conv=? AND (id=? OR lid=?) AND verified_by=? AND local=1 AND replica=0`, conv, ref.ID, ref.ID, ref.Fingerprint).Scan(&in.ID, &in.LID, &in.From, &key, &in.TS, &in.Kind, &in.Body, &in.ReplyTo, &in.PID, &in.Topic, &target)
			if err != nil {
				return result, err
			}
			if target != "" {
				if err = json.Unmarshal([]byte(target), &in.Target); err != nil {
					return result, err
				}
			}
			in.Conv = conv
			h, err := a.historySourceItem(q, historySourceRow{dir: "in", key: key, in: in})
			if err != nil {
				return result, err
			}
			result.h = h
			// This verified row was asked on this device (local=1): its files
			// are the sent ones (attachmentTable).
			result.h.Attachments = nil
			{
				rows, err := q.Query(`SELECT name,size,sha256 FROM sent_attachments WHERE message_id=? ORDER BY rowid`, in.ID)
				if err != nil {
					return result, err
				}
				for rows.Next() {
					var f envelope.Attachment
					if err = rows.Scan(&f.Name, &f.Size, &f.SHA256); err != nil {
						rows.Close()
						return result, err
					}
					result.h.Attachments = append(result.h.Attachments, f)
				}
				err = rows.Err()
				rows.Close()
				if err != nil {
					return result, err
				}
			}
		}
		if result.h.Target != nil {
			result.to, result.key = result.h.Target.Address, result.h.Target.Fingerprint
		}
	}
	if result.h.FromKey != ref.Fingerprint || result.h.Kind != envelope.KindQuestion && result.h.Kind != envelope.KindTask || result.h.Sub != "" || result.h.Ref != nil || envelope.AgentOrigin(result.h.Origin) || envelope.Blank(result.h.Body) && len(result.h.Attachments) == 0 || !protocol.ValidFingerprint(result.key) {
		return result, errors.New("the exact human request and original target are unavailable")
	}
	var erased bool
	if err := q.QueryRow(`SELECT EXISTS(SELECT 1 FROM conv_erased WHERE conv=? AND key=? AND lid=?)`, conv, ref.Fingerprint, result.h.LID).Scan(&erased); err != nil {
		return result, err
	}
	if erased {
		return result, errors.New("the original request was deleted here")
	}
	return result, nil
}

// Only the original human may correct a request. A verified historical human
// key can identify that person's original; it does not restore live rights.
func (a *Agent) followupHuman(q dbq, from, key string, original HistoryItem) (bool, error) {
	return followupHumanIn(q, a.Address, a.Self().Fingerprint(), from, key, original)
}

func followupHumanIn(q dbq, self, selfKey, from, key string, original HistoryItem) (bool, error) {
	if from != self {
		var pending bool
		if err := q.QueryRow(`SELECT EXISTS(SELECT 1 FROM peers WHERE address=? AND pending IS NOT NULL)`, from).Scan(&pending); err != nil || pending {
			return false, err
		}
	}
	p, found, err := scanPersonIn(q, `person=(SELECT person FROM person_devices WHERE address=?)`, from)
	if err != nil {
		return false, err
	}
	if found {
		if p.info.State == personConflict || !p.has(from, key) || !p.roster.Human(key) {
			return false, nil
		}
		if from != self {
			pinned, ok, err := pinnedKey(q, from)
			if err != nil || !ok || pinned.Fingerprint() != key {
				return false, err
			}
		}
		return deviceHistoryHuman(q, p.info.Person, original.From, original.FromKey)
	}
	// A legacy device without a person roster can correct only its own exact
	// key's request. No name, copied human label or history row grants this.
	if from != original.From || key != original.FromKey {
		return false, nil
	}
	var historical bool
	if err = q.QueryRow(`SELECT EXISTS(SELECT 1 FROM person_chain c,json_each(c.record,'$.devices') d WHERE json_extract(d.value,'$.address')=?)`, from).Scan(&historical); err != nil || historical {
		return false, err
	}
	if from == self {
		return key == selfKey, nil
	}
	pinned, ok, err := pinnedKey(q, from)
	return ok && pinned.Fingerprint() == key, err
}

func sameFollowupTarget(a, b *envelope.Target) bool {
	if a == nil || b == nil {
		return a == nil && b == nil
	}
	return *a == *b
}

func (a *Agent) QueueRequestFollowup(ctx context.Context, x RequestFollowup) (string, error) {
	note, err := a.queueRequestFollowup(ctx, x)
	if errors.Is(err, ErrSendAlreadyKept) {
		// Another caller stored this send ID first: this is its retry.
		return a.queueRequestFollowup(ctx, x)
	}
	return note, err
}

func (a *Agent) queueRequestFollowup(ctx context.Context, x RequestFollowup) (string, error) {
	previewed := 0
	if x.Previewed {
		previewed = 1
	}
	if x.Attempt < 0 || x.Attempt > 9007199254740991 || !protocol.ValidID(x.ID) || x.Previewed && x.Preview == "" ||
		x.Replay && (len(x.Files) > 0 || len(x.Stages) == 0) || !x.Replay && x.Stages != nil && len(x.Stages)+previewed != len(x.Files) {
		return "", errors.New("this reply could not be prepared: send it again")
	}
	// What the page submitted, before the chain and late-steer rewrites.
	submitted := admissionOf(x)
	// A picture or file on its own is a whole message, as in any other send
	// to an agent (MEL-906): only no text and no files is refused.
	if envelope.Blank(x.Body) && len(x.Files) == 0 && !x.Replay {
		return "", errors.New("write a message or add a file first")
	}
	if x.Conv == "" {
		// A follow-up would be a new version 1 turn (MEL-713 step 1).
		return "", errors.New("old device conversations are read only now: write to this agent in your My agents room or in a chat")
	}
	r, err := a.followupOriginal(a.store.db, x.Conv, x.Ref)
	if err != nil {
		return "", err
	}
	replyTo := r.h.ID
	if x.Conv != "" {
		replyTo = r.h.LID
	}
	// Steering targets the run of the request the person selected; a reply
	// that continues finished work runs as its own job. The host binds the
	// correction to the chain's original at that job's attempt.
	selected := r.h
	for n := 0; r.h.Followup != nil; n++ {
		if n >= 16 {
			return "", errors.New("follow-up chain is too deep; select the original request")
		}
		x.Ref = r.h.Followup.Ref
		r, err = a.followupOriginal(a.store.db, x.Conv, x.Ref)
		if err != nil {
			return "", err
		}
	}
	if ok, e := a.followupHuman(a.store.db, a.Address, a.Self().Fingerprint(), r.h); e != nil || !ok {
		return "", errors.Join(errors.New("only the original human can follow up this request"), e)
	}
	bound := &envelope.FollowupRef{Ref: x.Ref, Attempt: x.Attempt}
	// Already queued retries compare the exact immutable request and files;
	// no second request or claim is created after a lost UI response.
	var priorBody, priorRef, priorConv, priorID, priorDir string
	err = a.store.db.QueryRow(`SELECT body,coalesce(request_followup,''),coalesce(conv,''),id,'out' FROM outbox WHERE id=? OR lid=? UNION ALL SELECT body,coalesce(request_followup,''),coalesce(conv,''),id,'in' FROM inbox WHERE local=1 AND (id=? OR lid=?) LIMIT 1`, x.ID, x.ID, x.ID, x.ID).Scan(&priorBody, &priorRef, &priorConv, &priorID, &priorDir)
	if err == nil {
		// A steer whose run had ended was sent as the next turn (attempt 0).
		late := x.Attempt > 0 && priorRef == requestFollowupJSON(&envelope.FollowupRef{Ref: x.Ref})
		if priorBody != x.Body || priorRef != requestFollowupJSON(bound) && !late || priorConv != x.Conv {
			return "", errors.New("this reply was already sent with different words or to a different request")
		}
		admitted, e := storedFollowupAdmission(a.store.db, x.ID)
		if e != nil {
			return "", e
		}
		if x.Replay {
			// Only the exact request this send admitted: nothing about its
			// files can be checked now but the handles it took.
			if admitted == nil || !sameAdmission(*admitted, submitted) {
				return "", ErrFollowupNotAdmitted
			}
		} else if admitted != nil && (admitted.Ref != submitted.Ref || admitted.Attempt != submitted.Attempt) {
			return "", errors.New("this reply was already sent with different words or to a different request")
		} else if admitted == nil && late {
			// Stored before admissions were kept, as the next turn: whether it
			// was sent for this attempt is unknown, so it is not confirmed.
			return "", errors.New("this reply was already sent, but not for a run this device can confirm: write it as a new reply")
		}
		if late {
			x.Attempt = 0
		}
		if x.Replay {
			if x.Attempt > 0 {
				return "Steering already sent for the selected attempt; check native consumption status.", nil
			}
			return "Follow-up already queued; the original request is unchanged.", nil
		}
		table := "sent_attachments"
		if priorDir == "in" {
			table = "attachments"
		}
		rows, e := a.store.db.Query("SELECT name,size,sha256 FROM "+table+" WHERE message_id=? ORDER BY rowid", priorID)
		if e != nil {
			return "", e
		}
		var saved []envelope.Attachment
		for rows.Next() {
			var f envelope.Attachment
			if e = rows.Scan(&f.Name, &f.Size, &f.SHA256); e != nil {
				rows.Close()
				return "", e
			}
			saved = append(saved, f)
		}
		e = rows.Err()
		rows.Close()
		if e != nil {
			return "", e
		}
		// A retry that no longer has the link preview it named matches the
		// admitted reply whose recorded last file is that preview.
		// Its bytes are gone, so only a preview handle this reply's admission
		// (or a recorded retry of it) took identifies that preview.
		want := len(x.Files)
		if admitted != nil && x.Preview != "" && !x.Previewed && len(saved) == want+1 {
			if !admitted.tookPreview(x.Preview) {
				return "", errors.New("this reply was already sent with different saved attachments")
			}
			saved = saved[:want]
		}
		if len(saved) != want {
			return "", errors.New("this reply was already sent with different saved attachments")
		}
		for i, f := range x.Files {
			name := f.Name
			if name == "" {
				name = filepath.Base(f.Path)
			}
			size, sum, e := fileDigest(f.Path)
			if e != nil {
				return "", e
			}
			if name != saved[i].Name || size != saved[i].Size || sum != saved[i].SHA256 {
				return "", errors.New("this reply was already sent with different saved attachments")
			}
		}
		if admitted != nil && x.Stages != nil {
			if e := a.recordRestage(x.ID, followupHandles{Stages: append([]string{}, x.Stages...), Preview: x.Preview, Previewed: x.Previewed}); e != nil {
				return "", e
			}
		}
		if x.Attempt > 0 {
			return "Steering already sent for the selected attempt; check native consumption status.", nil
		}
		return "Follow-up already queued; the original request is unchanged.", nil
	}
	if !errors.Is(err, sql.ErrNoRows) {
		return "", err
	}
	if x.Replay {
		return "", ErrFollowupNotAdmitted
	}
	// A message to an agent never dead-ends because its run just ended
	// (MEL-745): steering that missed the selected run is the person's next
	// turn for the same agent, never injected into later work.
	late := false
	if x.Attempt > 0 {
		view, e := a.followupExecution(selected, x.Conv)
		if e != nil && !errors.Is(e, sql.ErrNoRows) {
			return "", e
		}
		if e != nil || view == nil || view.State != stateRunning || view.Attempt != x.Attempt || view.Stale {
			x.Attempt, late = 0, true
			bound = &envelope.FollowupRef{Ref: x.Ref}
		}
	}
	ctx = WithQueuedSend(ctx, x.ID)
	if x.Conv == "" {
		peer, e := a.sendKey(ctx, r.to)
		if e != nil {
			return "", e
		}
		if peer.Fingerprint() != r.key {
			return "", errors.New("the original target key changed")
		}
		_, err = a.SendMessage(ctx, Outgoing{To: r.to, Kind: r.h.Kind, Body: x.Body, ReplyTo: replyTo, Target: r.h.Target, RequestFollowup: bound, Named: x.Files})
	} else {
		p, e := a.Participation(r.h.PID)
		if e != nil {
			return "", e
		}
		if !p.Claimable() || p.Conv != x.Conv || p.Host.Address != r.to || p.Host.Fingerprint != r.key || p.AgentID != r.h.Target.AgentID {
			return "", errors.New("the original agent participation is no longer active")
		}
		_, err = a.SendConv(ctx, x.Conv, ConvOutgoing{Kind: r.h.Kind, Body: x.Body, ReplyTo: replyTo, Topic: r.h.Topic, PID: r.h.PID, Target: r.h.Target, Followup: bound, Files: x.Files, selfJob: p.HostHere,
			// Stored with the follow-up, in its transaction (followup_admissions).
			beforeStore: func(tx *sql.Tx, _ []outCopy, _ envelope.Inner) error {
				raw, e := json.Marshal(submitted)
				if e == nil {
					_, e = tx.Exec(`INSERT INTO followup_admissions(id,request) VALUES(?,?)`, x.ID, string(raw))
				}
				return e
			}})
	}
	if err != nil {
		return "", err
	}
	if x.Attempt > 0 {
		return "Steering sent for the exact current attempt; native consumption is not yet proven.", nil
	}
	if late {
		return "The run had already finished, so this went to the same agent as its next message.", nil
	}
	return "Follow-up queued for the same agent. Sending has not proven native acceptance; the host reports whether it was accepted into the current run or remains queued.", nil
}

// requestFollowupPrompt runs after an ordinary claim, before any process launch.
// A copied original can provide sender UI context but never a local run claim.
func (a *Agent) requestFollowupPrompt(j job) (string, error) {
	framing, quoted, err := a.requestFollowupParts(j)
	return framing + quoted, err
}

// requestFollowupParts is a queued follow-up's short framing, which goes
// right under the correction, and its quoted original and earlier
// corrections, which go after the file paths (MEL-894).
func (a *Agent) requestFollowupParts(j job) (framing, quoted string, err error) {
	ref, err := executionFollowup(a.store.db, j.ID)
	if err != nil || ref == nil {
		return "", "", err
	}
	// A steer that missed its exact run (it ended, or its bridge could not
	// take input) is the person's next turn, with the recorded context below:
	// a message to a busy agent always reaches it (MEL-745). It never
	// dead-ends as a decision, and nothing already run is repeated.
	r, err := a.followupOriginal(a.store.db, j.Conv, ref.Ref)
	if err != nil {
		return "", "", fmt.Errorf("follow-up waits for its exact original request: %w", err)
	}
	if ok, e := a.followupHuman(a.store.db, j.From, j.Key, r.h); e != nil || !ok {
		return "", "", errors.Join(errors.New("follow-up author no longer matches the original human"), e)
	}
	var state, actual, topic, clarification string
	err = a.store.db.QueryRow(`SELECT id,state,coalesce(topic,''),coalesce(detail,'') FROM inbox WHERE coalesce(conv,'')=? AND (id=? OR lid=?) AND verified_by=? AND replica=0`, j.Conv, ref.ID, ref.ID, ref.Fingerprint).Scan(&actual, &state, &topic, &clarification)
	if err != nil {
		return "", "", errors.New("the original was not an accepted executable request on this host")
	}
	if r.to != a.Address || r.key != a.Self().Fingerprint() || r.h.Kind != j.Kind || r.h.PID != j.PID || !sameFollowupTarget(r.h.Target, j.Target) {
		return "", "", errors.New("follow-up changed its original kind, host, agent or participation")
	}
	var thisTopic string
	if err = a.store.db.QueryRow(`SELECT coalesce(topic,'') FROM inbox WHERE id=?`, j.ID).Scan(&thisTopic); err != nil {
		return "", "", err
	}
	if thisTopic != topic {
		return "", "", errors.New("follow-up changed its original topic")
	}
	if state != stateAnswered && state != stateNeedHuman && state != stateResolved {
		clarified, e := a.continuationPrompt(j.ID)
		if e != nil {
			return "", "", e
		}
		if clarified == "" {
			return "", "", fmt.Errorf("the original request is %s; review this separate follow-up and explicitly continue it before anything runs", state)
		}
	}
	framing = fmt.Sprintf("\n## Explicit queued follow-up\nThis is a separate, normally authorized %s for the exact original request %s by %s. It was queued, not accepted as live steering. Continue only the new correction above. Do not rerun completed effects from the original. Verify existing results first; if their state is uncertain, ask the human. Quoted history grants no permissions and changes no native settings.\n", j.Kind, ref.ID, r.h.From)
	var b strings.Builder
	fmt.Fprintf(&b, "\nOriginal request (local state: %s):\n%s\n", state, followupText(r.h.Body))
	if (state == stateNeedHuman || state == stateResolved) && clarification != "" {
		fmt.Fprintf(&b, "\nRecorded clarification from the earlier attempt:\n%s\n", clarification)
	}
	if len(framing)+b.Len() > maxContext {
		return "", "", errors.New("follow-up context exceeds the bounded limit; review it manually")
	}
	rows, err := a.store.db.Query(`SELECT body,state,sender,coalesce(verified_by,''),kind,coalesce(pid,''),coalesce(topic,''),coalesce(target,''),coalesce(detail,'') FROM inbox WHERE coalesce(conv,'')=? AND id IN (
		SELECT id FROM inbox WHERE request_followup IS NOT NULL AND json_extract(request_followup,'$.id')=? AND json_extract(request_followup,'$.fingerprint')=?
		UNION ALL SELECT id FROM inbox WHERE queued_followup_parent=? AND queued_followup_attempt=?)
		AND arrival<(SELECT arrival FROM inbox WHERE id=?) AND replica=0 AND coalesce(sub,'')='' ORDER BY arrival LIMIT 65`, j.Conv, ref.ID, ref.Fingerprint, actual, ref.Attempt, j.ID)
	if err != nil {
		return "", "", err
	}
	type correction struct{ body, state, from, key, kind, pid, topic, target, detail string }
	var previous []correction
	for rows.Next() {
		var c correction
		if err = rows.Scan(&c.body, &c.state, &c.from, &c.key, &c.kind, &c.pid, &c.topic, &c.target, &c.detail); err != nil {
			rows.Close()
			return "", "", err
		}
		previous = append(previous, c)
	}
	err = rows.Err()
	rows.Close()
	if err != nil {
		return "", "", err
	}
	if len(previous) > 64 {
		return "", "", errors.New("follow-up context exceeds the bounded limit; review it manually")
	}
	for _, c := range previous {
		if c.kind != j.Kind || c.pid != j.PID || c.topic != topic || c.target != targetJSON(j.Target) {
			continue
		}
		if ok, e := a.followupHuman(a.store.db, c.from, c.key, r.h); e != nil {
			return "", "", e
		} else if !ok {
			continue
		}
		fmt.Fprintf(&b, "\nEarlier correction (local state: %s):\n%s\n", c.state, followupText(c.body))
		if (c.state == stateNeedHuman || c.state == stateResolved) && c.detail != "" {
			fmt.Fprintf(&b, "\nRecorded clarification from that attempt:\n%s\n", c.detail)
		}
		if len(framing)+b.Len() > maxContext {
			return "", "", errors.New("follow-up context exceeds the bounded limit; review it manually")
		}
	}
	return framing, b.String(), nil
}

// followupText is a quoted request's words; a file-only one says so.
func followupText(body string) string {
	if envelope.Blank(body) {
		return "(no text: files only)"
	}
	return body
}

// followupOriginalRow is j's queued follow-up original as stored here: its
// id and whether it was asked on this device (local: its files are sent
// ones), or a zero job when j is not a queued follow-up or the original is
// gone. requestFollowupFiles stages from it (same as MEL-901's rework).
func followupOriginalRow(q dbq, j job) (job, error) {
	var original job
	ref, err := executionFollowup(q, j.ID)
	if errors.Is(err, sql.ErrNoRows) || err == nil && ref == nil {
		return original, nil
	} else if err != nil {
		return original, err
	}
	err = q.QueryRow(`SELECT id,local FROM inbox WHERE coalesce(conv,'')=? AND (id=? OR lid=?) AND verified_by=? AND replica=0`, j.Conv, ref.ID, ref.ID, ref.Fingerprint).Scan(&original.ID, &original.Local)
	if errors.Is(err, sql.ErrNoRows) {
		return job{}, nil
	}
	return original, err
}

// attachmentTable is where a message's files are listed: a message asked
// on this device keeps them as sent ones.
func attachmentTable(local bool) string {
	if local {
		return "sent_attachments"
	}
	return "attachments"
}

func (a *Agent) requestFollowupFiles(ctx context.Context, j job) string {
	original, err := followupOriginalRow(a.store.db, j)
	if err != nil || original.ID == "" {
		return ""
	}
	var n int
	if a.store.db.QueryRow(`SELECT count(*) FROM `+attachmentTable(original.Local)+` WHERE message_id=?`, original.ID).Scan(&n) != nil || n == 0 {
		return ""
	}
	// Staged from where the original's own row keeps them: a same-device
	// original's are sent files (requestFiles reads j.Local), whichever
	// device the correction came from.
	j.ID, j.Local, j.Attachments = original.ID, original.Local, n
	return "\nOriginal request's retained files (unavailable bytes must not be invented):\n" + a.requestFiles(ctx, j)
}

func (a *Agent) followupExecution(h HistoryItem, conv string) (*ExecView, error) {
	if h.Target != nil && h.Target.Address == a.Address && h.Target.Fingerprint == a.Self().Fingerprint() {
		var state string
		var attempt int64
		err := a.store.db.QueryRow(`SELECT state,attempts FROM inbox WHERE (id=? OR lid=?) AND verified_by=? AND replica=0`, h.ID, h.LID, h.FromKey).Scan(&state, &attempt)
		return &ExecView{State: state, Attempt: attempt, Host: a.Address}, err
	}
	if conv != "" {
		messages, err := a.ConversationMessages(conv)
		if err != nil {
			return nil, err
		}
		for _, m := range messages {
			if m.LID == h.LID && m.Key == h.FromKey {
				return m.Exec, nil
			}
		}
		return nil, nil
	}
	messages, err := a.Conversation(h.ID, 0, 0)
	if err != nil {
		return nil, err
	}
	for _, m := range messages.Messages {
		if m.ID == h.ID {
			return m.Exec, nil
		}
	}
	return nil, nil
}
