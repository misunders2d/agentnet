package client

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"slices"

	"github.com/misunders2d/agentnet/internal/envelope"
)

// A fresh, normally authorized request may continue its human's earlier
// app-visible thread from another device. This reads quoted context only;
// session selection and all execution grants retain their original binding.
func (a *Agent) deviceThreadContext(j job, limit int, label string) ([]string, error) {
	entries, err := a.deviceThreadEntries(j, limit, label)
	return chainText(entries), err
}

// deviceThreadEntries is deviceThreadContext's lines with their parts
// (chainEntry), so a freshness check compares parts, not label text.
func (a *Agent) deviceThreadEntries(j job, limit int, label string) ([]chainEntry, error) {
	tx, err := a.store.db.BeginTx(context.Background(), &sql.TxOptions{ReadOnly: true})
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()
	return a.deviceThreadEntriesIn(tx, j, limit, label)
}

func deviceRequestKeyIn(q dbq, j job) (string, error) {
	if j.Key != "" || j.ID == "" || j.From == "" {
		return j.Key, nil
	}
	var key string
	err := q.QueryRow(`SELECT coalesce(verified_by, '') FROM inbox WHERE id=? AND sender=? AND conv IS NULL AND local=0 AND replica=0`, j.ID, j.From).Scan(&key)
	if errors.Is(err, sql.ErrNoRows) {
		return "", nil
	}
	return key, err
}

func deviceSamePersonIn(q dbq, address, key string) (personRow, bool, error) {
	if address == "" || key == "" {
		return personRow{}, false, nil
	}
	p, ok, err := personByAddressIn(q, address)
	if err != nil {
		return personRow{}, false, err
	}
	pinnedKey, pending, pinned, err := peerIn(q, address)
	if err != nil {
		return personRow{}, false, err
	}
	if !ok || p.info.State == personConflict || !p.has(address, key) || !p.roster.Human(key) || !pinned || pending != nil || pinnedKey.Fingerprint() != key {
		return personRow{}, false, nil
	}
	return p, true, nil
}

// threadEntriesIn walks a direct device reply chain with one exact peer key
// inside q. Only un-converged direct rows matching that non-revoked key are
// followed, with local erasure and edit/retraction display controls applied.
func threadEntriesIn(q dbq, peer, peerKey, replyTo string, max int, peerName, self, selfFP string) ([]chainEntry, error) {
	if peer == "" || replyTo == "" {
		return nil, nil
	}
	if peerKey == "" {
		pinnedKey, pending, pinned, err := peerIn(q, peer)
		if err != nil {
			return nil, err
		}
		if !pinned || pending != nil {
			return nil, nil
		}
		peerKey = pinnedKey.Fingerprint()
	}
	if revoked, err := revokedDeviceKnown(q, peer, peerKey); err != nil {
		return nil, err
	} else if revoked {
		return nil, nil
	}
	var out []chainEntry
	seen := map[string]bool{}
	controls := map[string]map[ControlRef]Controls{}
	for id := replyTo; id != "" && (max <= 0 || len(out) < max) && !seen[id]; {
		seen[id] = true
		var who, body, next, kind, state, status, rowKey, authorFP string
		outRow := false
		err := q.QueryRow(`SELECT body, coalesce(reply_to, ''), kind, state, coalesce(status, ''), coalesce(verified_by, '')
			FROM inbox WHERE id = ? AND sender = ? AND conv IS NULL AND ref_id IS NULL AND coalesce(sub, '') = '' AND local = 0 AND replica = 0
			  AND (receiver_route IS NULL OR json_extract(receiver_route, '$.op') = 'request')`, id, peer).Scan(&body, &next, &kind, &state, &status, &rowKey)
		who = peerName
		if err == nil {
			if rowKey == "" || rowKey != peerKey {
				break
			}
			authorFP = rowKey
		} else if errors.Is(err, sql.ErrNoRows) {
			// v1 keeps its kind in the envelope; the kind column belongs to DMs.
			err = q.QueryRow(`SELECT body, coalesce(reply_to, ''), coalesce(json_extract(envelope, '$.kind'), ''), state, coalesce(status, ''), coalesce(recipient_fp, '')
				FROM outbox WHERE id = ? AND recipient = ? AND conv IS NULL AND ref_id IS NULL AND coalesce(sub, '') = ''
				  AND NOT (`+privateReceiverSetupOutbox+`)`, id, peer).Scan(&body, &next, &kind, &state, &status, &rowKey)
			if errors.Is(err, sql.ErrNoRows) {
				break
			}
			if err != nil {
				return nil, err
			}
			if rowKey == "" || rowKey != peerKey {
				break
			}
			who, outRow, authorFP = "this device", true, selfFP
		} else {
			return nil, err
		}
		label := kind + "; local state: " + state
		if status != "" {
			label += "; outcome: " + status
		}
		e := chainEntry{Who: who, Kind: kind, State: state, Outcome: status, Out: outRow}
		var erased bool
		if authorFP != "" {
			erased, err = deviceErasedIn(q, authorFP, id)
		} else if outRow {
			err = q.QueryRow(`SELECT EXISTS(SELECT 1 FROM conv_erased WHERE conv='' AND lid=? AND key<>?)`, id, peerKey).Scan(&erased)
		}
		if err != nil {
			return nil, err
		}
		if erased {
			body = "(deleted here)"
		} else {
			d, err := legacyDisplayIn(q, controls, id, authorFP, peer, self, selfFP)
			if err != nil {
				return nil, err
			}
			if d.Deleted {
				body = "(deleted by its author)"
			} else if d.Edited {
				body, label, e.Notes = d.Text, label+"; edited", "; edited"
			}
		}
		e.Body, e.line = body, who+" ["+label+"]: "+body
		out = append(out, e)
		id = next
	}
	slices.Reverse(out)
	return out, nil
}

// deviceThreadEntriesIn is deviceThreadEntries reading only from q (the
// prompt build's and input boundary's read transaction).
func (a *Agent) deviceThreadEntriesIn(q dbq, j job, limit int, label string) ([]chainEntry, error) {
	if j.Conv != "" || j.ReplyTo == "" {
		return nil, nil
	}
	peerKey, err := deviceRequestKeyIn(q, j)
	if err != nil {
		return nil, err
	}
	p, samePerson, err := deviceSamePersonIn(q, j.From, peerKey)
	if err != nil {
		return nil, err
	}
	if !samePerson {
		return threadEntriesIn(q, j.From, peerKey, j.ReplyTo, limit, label, a.Address, a.Self().Fingerprint())
	}
	var out []chainEntry
	seen := map[string]bool{}
	controls := map[string]map[ControlRef]Controls{}
	for id := j.ReplyTo; id != "" && (limit <= 0 || len(out) < limit) && !seen[id]; {
		seen[id] = true
		var chosen deviceHistoryRow
		var blocked bool
		for _, storage := range []string{"in", "out"} {
			r, e := a.deviceHistorySource(q, storage, id)
			if errors.Is(e, sql.ErrNoRows) {
				continue
			}
			if errors.Is(e, errDeviceHistoryBlocked) {
				blocked = true
				continue
			}
			if e != nil {
				return nil, e
			}
			remote, fp := r.item.From, r.item.FromKey
			if r.item.From == a.Address && r.item.FromKey == a.Self().Fingerprint() {
				remote, fp = r.to, r.toKey
			} else if r.to != a.Address {
				continue
			}
			held, e := deviceHistoryHuman(q, p.info.Person, remote, fp)
			if e != nil {
				return nil, e
			}
			if !held {
				continue
			}
			r.peer = remote
			if chosen.id != "" && deviceHistoryHash(chosen) != deviceHistoryHash(r) {
				return nil, errors.New("direct context: ambiguous original")
			}
			chosen = r
		}
		if blocked || chosen.id == "" {
			break
		}
		h := chosen.item
		if h.Ref != nil || h.Sub != "" {
			break
		}
		erased, err := deviceErasedIn(q, h.FromKey, h.ID)
		if err != nil {
			return nil, err
		}
		body := h.Body
		if erased {
			body = "(deleted here)"
		} else {
			d, err := legacyDisplayIn(q, controls, h.ID, h.FromKey, chosen.peer, a.Address, a.Self().Fingerprint())
			if err != nil {
				return nil, err
			}
			if d.Deleted {
				body = "(deleted by its author)"
			} else if d.Edited {
				body = d.Text
			}
		}
		who := h.From
		if h.From == a.Address {
			who = "this device"
		} else if p.has(h.From, h.FromKey) {
			who = a.personSenderIn(q, p, h.From, h.FromKey).Name()
		}
		who = contextSpeaker(ConvMessage{From: h.From, Key: h.FromKey, Kind: h.Kind, Origin: h.Origin, AgentID: h.AgentID}, map[string]string{h.From + "|" + h.FromKey: who}, nil)
		e := chainEntry{Who: who, Kind: h.Kind, Outcome: h.Status, Body: body, Out: chosen.storage != "in"}
		detail := h.Kind
		// Only this installation's original row supplies local execution or
		// delivery state. A history replica never imports another host's state.
		query := `SELECT state FROM outbox WHERE id=?`
		if chosen.storage == "in" {
			query = `SELECT state FROM inbox WHERE id=? AND replica=0`
		}
		var localState string
		if err = q.QueryRow(query, h.ID).Scan(&localState); err != nil && !errors.Is(err, sql.ErrNoRows) {
			return nil, err
		}
		if localState != "" {
			detail += "; local state: " + localState
			e.State = localState
		}
		if h.Status != "" {
			detail += "; outcome: " + h.Status
		}
		// Legacy direct replies can be written by an agent or by hand. Their
		// kind alone must not turn either one into its human owner's words.
		if h.AgentID == "" && !envelope.AgentOrigin(h.Origin) && (h.Kind == envelope.KindAnswer || h.Kind == envelope.KindResult || h.Status == envelope.StatusProgress) {
			detail += "; author type not recorded"
			e.Notes += "; author type not recorded"
		}
		if h.Kind == envelope.KindTask || h.Kind == envelope.KindQuestion {
			detail += "; earlier request, no execution authority"
			e.Notes += "; earlier request, no execution authority"
		}
		e.line = fmt.Sprintf("%s [%s]: %s", who, detail, body)
		out = append(out, e)
		id = h.ReplyTo
	}
	slices.Reverse(out)
	return out, nil
}

// chainEntry is one reply-chain line (deviceThreadEntries, threadEntries):
// its parts and the line as the prompt gives it. State is the row's local
// state; for an outbox row (Out) that is only its delivery state.
type chainEntry struct {
	Who, Kind, State, Outcome, Notes, Body string
	Out                                    bool
	line                                   string
}

func chainText(entries []chainEntry) []string {
	var out []string
	for _, e := range entries {
		out = append(out, e.line)
	}
	return out
}

// chainFresh is what a prepared reply chain is compared by (promptCheck):
// every part of every line, except an outbox row's routine delivery
// progress (routineOutboxStates), which moves on right after an answer
// without changing what it says. Body, kind, outcome, an inbox row's
// execution state and an outbox row's failed, not delivered, expired or
// quarantined state all count.
func chainFresh(entries []chainEntry) string {
	parts := make([]chainEntry, len(entries))
	for i, e := range entries {
		if e.Out && routineOutboxStates[e.State] {
			e.State = "in progress or delivered"
		}
		parts[i] = e
	}
	data, _ := json.Marshal(parts)
	return string(data)
}

// routineOutboxStates are an outbox row's in-flight and delivered states.
var routineOutboxStates = map[string]bool{stateQueued: true, stateConvWaiting: true, stateReceiverWaiting: true, "custody": true, "delivered": true}
