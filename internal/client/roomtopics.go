package client

import (
	"database/sql"
	"errors"
	"slices"

	"github.com/misunders2d/agentnet/internal/protocol"
)

var errRoomRun = errors.New("choose the exact participation of the current admitted agent request")

// roomRunReference binds a CLI run handle to its stored attempt and scope.
// A native correction keeps the signed reference of the original request.
func roomRunReference(q dbq, p ParticipationInfo, cause string, attempt int) (string, error) {
	if attempt < 1 {
		return "", errRoomRun
	}
	var parent string
	err := q.QueryRow(`SELECT `+editJobParent+` FROM inbox
		WHERE id=? AND conv=? AND pid=? AND attempts=? AND state=? AND replica=0
		AND kind IN ('question','task') AND verified_by IS NOT NULL`, cause, p.Conv, p.PID, attempt, stateRunning).Scan(&parent)
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return "", errRoomRun
		}
		return "", err
	}
	if parent != "" {
		return parent, nil
	}
	return cause, nil
}

// RoomTopic is the metadata needed to choose a destination for a room send.
type RoomTopic struct {
	ID    string `json:"id"`
	Title string `json:"title"`
	State string `json:"state"`
}

// RoomTopics lists the topics available to the current admitted participation.
func (a *Agent) RoomTopics(pid, cause string, attempt int) ([]RoomTopic, error) {
	p, err := a.proactiveParticipation(pid)
	if err != nil {
		return nil, err
	}
	if _, err = roomRunReference(a.store.db, p, cause, attempt); err != nil {
		return nil, err
	}
	c, err := a.agentContext(p, "", agentContextBytes)
	if err != nil {
		return nil, err
	}
	topics, err := a.roomTopicSummaries(p, c.Messages)
	if err != nil {
		return nil, err
	}
	current, err := a.proactiveParticipation(pid)
	if err != nil {
		return nil, err
	}
	if _, err = roomRunReference(a.store.db, current, cause, attempt); err != nil {
		return nil, err
	}
	return topics, nil
}

func (a *Agent) roomTopicSummaries(p ParticipationInfo, visible []ConvMessage, request ...protocol.GrantRef) ([]RoomTopic, error) {
	msgs, err := a.ConversationMessages(p.Conv)
	if err != nil {
		return nil, err
	}
	locals, err := a.store.topicLocals(p.Conv)
	if err != nil {
		return nil, err
	}
	for id, local := range locals {
		local.Title = "" // personal topic names are not shared metadata
		locals[id] = local
	}
	allowed := make(map[protocol.GrantRef]bool, len(visible)+len(request))
	for _, m := range visible {
		if !m.Deleted && m.ExcerptPID == "" {
			allowed[contextRef(m)] = true
		}
	}
	for _, ref := range request {
		allowed[ref] = true
	}
	for i := range msgs {
		m := &msgs[i]
		if m.TopicEvent == nil {
			if m.Deleted || !allowed[contextRef(*m)] {
				m.Body = "" // an automatic title must not reveal an unshared turn
			} else {
				m.Body = m.Controls.Shown(m.Body)
			}
		}
	}
	topics := summarizeChatTopics(p.Conv, msgs, locals, storeNow().Unix())
	if p.Topic != nil {
		topics = slices.DeleteFunc(topics, func(t ThreadSummary) bool { return t.ID != *p.Topic })
	}
	if err := a.projectSharedTopicTitles(p.Conv, topics); err != nil {
		return nil, err
	}
	out := make([]RoomTopic, 0, len(topics))
	for _, t := range topics {
		title := t.Title
		if title == "" {
			title = "Untitled topic"
		}
		out = append(out, RoomTopic{ID: t.ID, Title: title, State: t.State})
	}
	return out, nil
}
