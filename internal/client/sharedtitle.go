package client

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"

	"github.com/misunders2d/agentnet/internal/envelope"
	"github.com/misunders2d/agentnet/internal/protocol"
)

// One latest admitted register, independent of all per-person private labels.
const sharedTopicTitleSchema = `
CREATE TABLE topic_shared_titles(conv TEXT NOT NULL,topic TEXT NOT NULL,title TEXT NOT NULL,rev INTEGER NOT NULL,writer TEXT NOT NULL,lid TEXT NOT NULL,PRIMARY KEY(conv,topic));
ALTER TABLE outbox ADD COLUMN shared_title_cap INTEGER NOT NULL DEFAULT 0;
`

const conversationResourcesSchema = `
ALTER TABLE topic_shared_titles ADD COLUMN resources TEXT NOT NULL DEFAULT '';
ALTER TABLE outbox ADD COLUMN resources_cap INTEGER NOT NULL DEFAULT 0;
`

// A topic-scoped links envelope (Topic != "") needs res2 (MEL-914) and keeps
// its own LWW register (res_rev, res_writer, res_lid, resources) per (conv,
// topic), independent from both group-wide links (topic=”) and topic renames.
const topicResourcesSchema = `
ALTER TABLE outbox ADD COLUMN topic_resources_cap INTEGER NOT NULL DEFAULT 0;
ALTER TABLE topic_shared_titles ADD COLUMN res_rev INTEGER NOT NULL DEFAULT 0;
ALTER TABLE topic_shared_titles ADD COLUMN res_writer TEXT NOT NULL DEFAULT '';
ALTER TABLE topic_shared_titles ADD COLUMN res_lid TEXT NOT NULL DEFAULT '';
`

// SharedTopicTitleRecord includes presence even when Title is the empty reset.
type SharedTopicTitleRecord struct {
	Title     string `json:"title"`
	Rev       int64  `json:"rev"`
	Writer    string `json:"writer"`
	LID       string `json:"lid"`
	resources string
}

var ErrSharedTopicTitleStale = errors.New("shared topic title changed; retry the rename")
var ErrSharedTopicTitleConflict = errors.New("shared topic title conflicts at the same revision and writer")

func sharedTopicTitle(q dbq, conv, topic string) (SharedTopicTitleRecord, bool, error) {
	var r SharedTopicTitleRecord
	err := q.QueryRow(`SELECT title,rev,writer,lid,resources FROM topic_shared_titles WHERE conv=? AND topic=? AND rev>0`, conv, topic).Scan(&r.Title, &r.Rev, &r.Writer, &r.LID, &r.resources)
	if errors.Is(err, sql.ErrNoRows) {
		return r, false, nil
	}
	return r, err == nil, err
}

func sharedTopicResources(q dbq, conv, topic string) (SharedTopicTitleRecord, bool, error) {
	if topic == "" {
		return sharedTopicTitle(q, conv, "")
	}
	var r SharedTopicTitleRecord
	err := q.QueryRow(`SELECT '',res_rev,res_writer,res_lid,resources FROM topic_shared_titles WHERE conv=? AND topic=? AND res_rev>0`, conv, topic).Scan(&r.Title, &r.Rev, &r.Writer, &r.LID, &r.resources)
	if errors.Is(err, sql.ErrNoRows) {
		return r, false, nil
	}
	return r, err == nil, err
}

// SharedTopicTitle reads admitted shared presence. Private names never seed it.
func (a *Agent) SharedTopicTitle(conv, topic string) (SharedTopicTitleRecord, bool, error) {
	return sharedTopicTitle(a.store.db, conv, topic)
}

// RenameSharedTopic queues ordinary human metadata through the usual native
// audience/admission route. A stale local allocation is an explicit retry error.
func (a *Agent) RenameSharedTopic(ctx context.Context, conv, topic, title string) (ConvSent, error) {
	old, _, err := a.SharedTopicTitle(conv, topic)
	if err != nil {
		return ConvSent{}, err
	}
	if old.Rev >= protocol.MaxTopicTitleRevision {
		return ConvSent{}, errors.New("shared topic title revision limit reached")
	}
	title = envelope.NormalizeSharedTopicTitle(title)
	pid, err := a.ownHumanPID(conv, topic)
	if err != nil {
		return ConvSent{}, err
	}
	return a.SendConv(ctx, conv, ConvOutgoing{PID: pid, Topic: topic, TopicEvent: &envelope.TopicEvent{Action: "rename", Title: &title, Rev: old.Rev + 1}})
}

func (a *Agent) prepareSharedTopicMetadata(conv string, m *ConvOutgoing) error {
	if !envelope.TopicMetadata(m.TopicEvent) {
		return nil
	}
	isRes := envelope.TopicResources(m.TopicEvent)
	read := func(q dbq) (SharedTopicTitleRecord, bool, error) {
		if isRes {
			return sharedTopicResources(q, conv, m.Topic)
		}
		return sharedTopicTitle(q, conv, m.Topic)
	}
	old, present, err := read(a.store.db)
	if err != nil {
		return err
	}
	if old.Rev >= protocol.MaxTopicTitleRevision || m.TopicEvent.Rev != old.Rev+1 {
		return ErrSharedTopicTitleStale
	}
	if m.expectedMeta != nil && (old.Rev != m.expectedMeta.Rev || old.Writer != m.expectedMeta.Writer) {
		return ErrSharedTopicTitleStale
	}
	kind := m.Kind
	if kind == "" {
		kind = envelope.KindMessage
	}
	in := envelope.Inner{V: envelope.Version2, Conv: conv, Topic: m.Topic, TopicEvent: m.TopicEvent, Kind: kind, Body: m.Body, Target: m.Target, Status: m.status, Sub: m.sub, PID: m.PID, Human: m.human, AgentID: m.AgentID, Origin: m.Origin, Quote: m.Quote, Followup: m.Followup, TopicDone: m.TopicDone, SendGroup: m.SendGroup}
	// Captured Human is assembled by the normal send planner after this check.
	if in.Human == nil {
		in.PID = ""
	}
	if len(m.Files) != 0 {
		return errors.New("shared metadata cannot attach files")
	}
	if err = envelope.CheckTopic(in); err != nil {
		return err
	}
	prior := m.beforeStore
	m.beforeStore = func(tx *sql.Tx, copies []outCopy, local envelope.Inner) error {
		current, found, e := read(tx)
		if e != nil {
			return e
		}
		if present != found || current != old {
			return ErrSharedTopicTitleStale
		}
		if m.expectedMeta != nil && (current.Rev != m.expectedMeta.Rev || current.Writer != m.expectedMeta.Writer) {
			return ErrSharedTopicTitleStale
		}
		if prior != nil {
			if e = prior(tx, copies, local); e != nil {
				return e
			}
		}
		var actual *envelope.Inner
		for i := range copies {
			if envelope.TopicMetadata(copies[i].in.TopicEvent) {
				actual = &copies[i].in
				break
			}
		}
		if actual == nil && envelope.TopicMetadata(local.TopicEvent) {
			actual = &local
		}
		if actual == nil {
			return errors.New("shared metadata has no committed copy")
		}
		if actual.Conv != conv || actual.Topic != m.Topic || actual.TopicEvent.Rev != old.Rev+1 {
			return ErrSharedTopicTitleStale
		}
		return saveSharedTopicMetadata(tx, *actual, a.Self().Fingerprint())
	}
	return nil
}

// Called only after the caller's exact live/historical original-author checks.
func saveSharedTopicMetadata(tx *sql.Tx, in envelope.Inner, writer string) error {
	if !envelope.TopicMetadata(in.TopicEvent) {
		return nil
	}
	if err := envelope.CheckTopic(in); err != nil {
		return err
	}
	if !protocol.ValidFingerprint(writer) || !protocol.ValidID(in.LID) {
		return errors.New("shared metadata lacks exact original identity")
	}
	e := in.TopicEvent
	title, resources := "", ""
	isRes := envelope.TopicResources(e)
	if isRes {
		root, _, found, err := conversationIn(tx, in.Conv)
		if err != nil {
			return err
		}
		if !found || root.Kind != protocol.ConvKindGroup {
			return errors.New("shared links belong only to a group conversation")
		}
		raw, err := json.Marshal(*e.Resources)
		if err != nil {
			return err
		}
		resources = string(raw)
	} else {
		title = *e.Title
	}
	var (
		old   SharedTopicTitleRecord
		found bool
		err   error
	)
	if isRes {
		old, found, err = sharedTopicResources(tx, in.Conv, in.Topic)
	} else {
		old, found, err = sharedTopicTitle(tx, in.Conv, in.Topic)
	}
	if err != nil {
		return err
	}
	if found {
		if e.Rev < old.Rev || e.Rev == old.Rev && writer < old.Writer {
			return nil
		}
		if e.Rev == old.Rev && writer == old.Writer {
			if isRes {
				if resources != old.resources {
					return ErrSharedTopicTitleConflict
				}
			} else if title != old.Title {
				return ErrSharedTopicTitleConflict
			}
			return nil
		}
	}
	if isRes && in.Topic != "" {
		_, err = tx.Exec(`INSERT INTO topic_shared_titles(conv,topic,title,rev,writer,lid,resources,res_rev,res_writer,res_lid) VALUES(?,?,'',0,'','',?,?,?,?) ON CONFLICT(conv,topic) DO UPDATE SET resources=excluded.resources,res_rev=excluded.res_rev,res_writer=excluded.res_writer,res_lid=excluded.res_lid`, in.Conv, in.Topic, resources, e.Rev, writer, in.LID)
		return err
	}
	if isRes {
		_, err = tx.Exec(`INSERT INTO topic_shared_titles(conv,topic,title,rev,writer,lid,resources) VALUES(?,?,'',?,?,?,?) ON CONFLICT(conv,topic) DO UPDATE SET rev=excluded.rev,writer=excluded.writer,lid=excluded.lid,resources=excluded.resources`, in.Conv, "", e.Rev, writer, in.LID, resources)
		return err
	}
	_, err = tx.Exec(`INSERT INTO topic_shared_titles(conv,topic,title,rev,writer,lid,resources) VALUES(?,?,?,?,?,?,'') ON CONFLICT(conv,topic) DO UPDATE SET title=excluded.title,rev=excluded.rev,writer=excluded.writer,lid=excluded.lid`, in.Conv, in.Topic, title, e.Rev, writer, in.LID)
	return err
}

func sharedTopicMetadataCopy(in envelope.Inner) (title, resources, scoped bool, err error) {
	event, topic := in.TopicEvent, in.Topic
	if in.Sub == envelope.SubHistory && in.Body != "" {
		var item HistoryItem
		if err = json.Unmarshal([]byte(in.Body), &item); err != nil {
			return false, false, false, err
		}
		event, topic = item.TopicEvent, item.Topic
	}
	resources = envelope.TopicResources(event)
	scoped = resources && topic != ""
	return envelope.TopicRename(event), resources, scoped, nil
}

func storeSharedTopicRequirement(tx *sql.Tx, c outCopy) error {
	title, resources, scoped, err := sharedTopicMetadataCopy(c.in)
	if err != nil {
		return err
	}
	title, resources, scoped = title || c.sharedTitleCap, resources || c.resourcesCap, scoped || c.topicResourcesCap
	if !title && !resources && !scoped {
		return nil
	}
	_, err = tx.Exec(`UPDATE outbox SET shared_title_cap=max(shared_title_cap,?),resources_cap=max(resources_cap,?),topic_resources_cap=max(topic_resources_cap,?) WHERE id=?`, title, resources, scoped, c.env.ID)
	return err
}
