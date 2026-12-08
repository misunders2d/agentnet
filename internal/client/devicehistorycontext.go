package client

import (
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"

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
	fallback := func() ([]chainEntry, error) { return a.store.threadEntries(j.From, j.ReplyTo, limit, label) }
	if j.Conv != "" || j.Key == "" || j.ReplyTo == "" {
		return fallback()
	}
	p, ok, err := a.store.personByAddress(j.From)
	if err != nil {
		return nil, err
	}
	key, pending, pinned, err := a.store.peer(j.From)
	if err != nil {
		return nil, err
	}
	if !ok || p.info.State == personConflict || !p.has(j.From, j.Key) || !p.roster.Human(j.Key) || !pinned || pending != nil || key.Fingerprint() != j.Key {
		return fallback()
	}
	var out []chainEntry
	seen := map[string]bool{}
	for id := j.ReplyTo; id != "" && len(out) < limit && !seen[id]; {
		seen[id] = true
		var chosen deviceHistoryRow
		for _, storage := range []string{"in", "out"} {
			r, e := a.deviceHistorySource(a.store.db, storage, id)
			if errors.Is(e, sql.ErrNoRows) {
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
			held, e := deviceHistoryHuman(a.store.db, p.info.Person, remote, fp)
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
		if chosen.id == "" {
			break
		}
		h := chosen.item
		if h.Ref != nil || h.Sub != "" {
			break
		}
		var erased bool
		if err = a.store.db.QueryRow(`SELECT EXISTS(SELECT 1 FROM conv_erased WHERE conv='' AND key=? AND lid=?)`, h.FromKey, h.ID).Scan(&erased); err != nil {
			return nil, err
		}
		body := h.Body
		if erased {
			body = "(deleted here)"
		} else if d := a.store.legacyDisplay(h.ID, chosen.peer); d.Deleted {
			body = "(deleted by its author)"
		} else if d.Edited {
			body = d.Text
		}
		who := h.From
		if h.From == a.Address {
			who = "this device"
		} else if p.has(h.From, h.FromKey) {
			who = a.personSender(p, h.From, h.FromKey).Name()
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
		if err = a.store.db.QueryRow(query, h.ID).Scan(&localState); err != nil && !errors.Is(err, sql.ErrNoRows) {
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
		out = append([]chainEntry{e}, out...)
		id = h.ReplyTo
	}
	if len(out) == 0 {
		return fallback()
	}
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
