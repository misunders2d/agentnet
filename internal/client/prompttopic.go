package client

import (
	"context"
	"database/sql"

	"github.com/misunders2d/agentnet/internal/protocol"
)

type topicRefRow struct {
	id, lid, key, topic, parent string
}

type resolvedTopic struct {
	topic string
	err   error
}

// convTopicResolver batch-loads the exact rows topicReference inspects for one
// conversation in a single short read transaction so full-room context assembly
// does not prepare and run per-message SQL probes. It lives only for one
// selectAgentContextIn call and caches nothing across calls.
type convTopicResolver struct {
	byID     map[string][]topicRefRow
	byLID    map[string][]topicRefRow // rows with lid != "" && lid != id
	promoted map[string]bool
	memo     map[string]resolvedTopic
}

func loadConvTopicResolver(db *storeDB, conv string) (*convTopicResolver, error) {
	tx, err := db.BeginTx(context.Background(), &sql.TxOptions{ReadOnly: true})
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()

	idx := &convTopicResolver{
		byID:     map[string][]topicRefRow{},
		byLID:    map[string][]topicRefRow{},
		promoted: map[string]bool{},
		memo:     map[string]resolvedTopic{},
	}
	scanRows := func(query string) error {
		rows, err := tx.Query(query, conv)
		if err != nil {
			return err
		}
		defer rows.Close()
		for rows.Next() {
			var r topicRefRow
			if err := rows.Scan(&r.id, &r.lid, &r.key, &r.topic, &r.parent); err != nil {
				return err
			}
			idx.byID[r.id] = append(idx.byID[r.id], r)
			if r.lid != "" && r.lid != r.id {
				idx.byLID[r.lid] = append(idx.byLID[r.lid], r)
			}
		}
		return rows.Err()
	}
	if err := scanRows(`SELECT id,coalesce(lid,id),coalesce(verified_by,claimed_fp,''),coalesce(topic,''),coalesce(reply_to,'') FROM inbox WHERE conv=? AND coalesce(sub,'')='' AND (verified_by IS NOT NULL OR claimed_fp IS NOT NULL)`); err != nil {
		return nil, err
	}
	if err := scanRows(`SELECT o.id,coalesce(o.lid,o.id),coalesce(d.fingerprint,''),coalesce(o.topic,''),coalesce(o.reply_to,'') FROM outbox o LEFT JOIN person_devices d ON d.address=json_extract(o.envelope,'$.from') WHERE o.conv=? AND coalesce(o.sub,'')=''`); err != nil {
		return nil, err
	}
	rows, err := tx.Query(`SELECT topic FROM inbox INDEXED BY inbox_conv_topic WHERE conv=? AND topic IS NOT NULL AND json_valid(topic_event) AND json_extract(topic_event,'$.action')='create'
UNION SELECT topic FROM outbox INDEXED BY outbox_conv_topic WHERE conv=? AND topic IS NOT NULL AND json_valid(topic_event) AND json_extract(topic_event,'$.action')='create'`, conv, conv)
	if err != nil {
		return nil, err
	}
	for rows.Next() {
		var topic string
		if err = rows.Scan(&topic); err != nil {
			break
		}
		idx.promoted[topic] = true
	}
	if err == nil {
		err = rows.Err()
	}
	rows.Close()
	if err != nil {
		return nil, err
	}
	return idx, nil
}

func sameTopicRefStep(a, b topicRefRow) bool {
	return a.lid == b.lid && a.key == b.key && a.topic == b.topic && a.parent == b.parent
}

func (idx *convTopicResolver) step(ref, author string) (topicRefRow, error) {
	var chosen topicRefRow
	found := false
	for _, r := range idx.byID[ref] {
		if author != "" && r.key != author {
			continue
		}
		if r.key == "" || found && !sameTopicRefStep(chosen, r) {
			return topicRefRow{}, errParticipationTopicPending
		}
		chosen = r
		found = true
	}
	if found {
		return chosen, nil
	}
	for _, r := range idx.byLID[ref] {
		if author != "" && r.key != author {
			continue
		}
		if r.key == "" || found && !sameTopicRefStep(chosen, r) {
			return topicRefRow{}, errParticipationTopicPending
		}
		chosen = r
		found = true
	}
	if !found {
		return topicRefRow{}, errParticipationTopicPending
	}
	return chosen, nil
}

func (idx *convTopicResolver) resolve(ref, author string) (string, error) {
	return walkTopicReference(ref, author, idx.step, func(lid string) (bool, error) {
		return idx.promoted[lid], nil
	}, idx.memo)
}

// walkTopicReference follows exact accepted evidence. Only the starting
// reference can have an author constraint. A missing parent cannot become Main.
func walkTopicReference(ref, author string, step func(string, string) (topicRefRow, error), promoted func(string) (bool, error), memo map[string]resolvedTopic) (topic string, err error) {
	seen := map[string]struct{}{}
	if memo != nil {
		defer func() {
			if memo != nil && (err == nil || err == errParticipationTopicPending) {
				for visited := range seen {
					memo[visited] = resolvedTopic{topic: topic, err: err}
				}
			}
		}()
	}
	for ref != "" {
		if _, cyclic := seen[ref]; cyclic {
			return "", errParticipationTopicPending
		}
		if author == "" {
			if cached, ok := memo[ref]; ok {
				return cached.topic, cached.err
			}
		}
		seen[ref] = struct{}{}
		chosen, e := step(ref, author)
		if author != "" && memo != nil {
			// The unfiltered graph is deterministic. If the author changes
			// the first edge, its cached suffix could hide a return to ref.
			// A cycle through that edge may also be valid without the filter.
			unfiltered, unfilteredErr := step(ref, "")
			if e != nil || unfilteredErr != nil || !sameTopicRefStep(unfiltered, chosen) {
				memo = nil
			}
		}
		if e != nil {
			return "", e
		}
		if chosen.topic != "" {
			if !protocol.ValidID(chosen.topic) {
				return "", errParticipationTopicPending
			}
			return chosen.topic, nil
		}
		isPromoted, e := promoted(chosen.lid)
		if e != nil {
			return "", e
		}
		if isPromoted {
			return chosen.lid, nil
		}
		ref, author = chosen.parent, ""
	}
	return "", nil
}
