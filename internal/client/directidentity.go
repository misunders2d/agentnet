package client

import (
	"errors"

	"github.com/misunders2d/agentnet/internal/protocol"
)

// DirectDestination is an original exchange's execution identity. Personal
// topic placement and the current default never change it.
type DirectDestination = protocol.DirectTopicDestination

func directGroupDestination(ids []string, rows map[string]threadRow) (DirectDestination, error) {
	var destination DirectDestination
	for _, id := range ids {
		d := rows[id].destination
		if d.Host == "" || !protocol.ValidFingerprint(d.Fingerprint) {
			return destination, errors.New("the original exchange's exact agent host key is unavailable")
		}
		if destination.Host != "" && d != destination {
			return destination, errors.New("messages belong to different agents or host keys")
		}
		destination = d
	}
	if destination.Host == "" {
		return destination, errors.New("the original exchange is unavailable")
	}
	return destination, nil
}

func resolveDirectDestinations(rows map[string]threadRow) {
	// Older sent rows can lack recipient_fp. An admitted exact reply may
	// establish that original exchange's host key; current pins never do.
	var replies map[string][]string
	for id, r := range rows {
		if r.destination.Host == "" || r.destination.Fingerprint != "" {
			continue
		}
		if replies == nil {
			// Build this index only for a legacy exchange. Keep row IDs so
			// the lookup sees the same admitted keys as the original walk.
			replies = make(map[string][]string)
			for key, child := range rows {
				if child.replyTo != "" && (child.kind == "answer" || child.kind == "result" || child.status == "progress") {
					replies[child.replyTo] = append(replies[child.replyTo], key)
				}
			}
		}
		candidate := ""
		ambiguous := false
		for _, key := range replies[id] {
			child := rows[key]
			if child.destination.Host != r.destination.Host || child.destination.AgentID != r.destination.AgentID || child.destination.Fingerprint == "" {
				continue
			}
			if candidate != "" && candidate != child.destination.Fingerprint {
				ambiguous = true
			}
			candidate = child.destination.Fingerprint
		}
		if !ambiguous {
			r.destination.Fingerprint = candidate
			rows[id] = r
		}
	}
	// Follow each reply edge once. A walked row without a host either
	// leads to a missing root or closes a cycle, so it stays unresolved.
	walked := make(map[string]bool)
	var path []string
	for id, r := range rows {
		if r.destination.Host != "" || walked[id] {
			continue
		}
		path = path[:0]
		ok := true
		for ok && r.destination.Host == "" && !walked[id] {
			walked[id] = true
			path = append(path, id)
			id = r.replyTo
			r, ok = rows[id]
		}
		if r.destination.Host == "" {
			continue
		}
		for _, key := range path {
			child := rows[key]
			child.destination = r.destination
			rows[key] = child
		}
	}
}
