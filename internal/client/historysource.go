package client

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"slices"
	"strings"

	"github.com/misunders2d/agentnet/internal/envelope"
	"github.com/misunders2d/agentnet/internal/identity"
	"github.com/misunders2d/agentnet/internal/protocol"
)

type historySourceKey struct{ dir, id string }

type historySourceRow struct {
	conv, dir, key  string
	in              envelope.Inner
	pos             historyPos
	arrival, outseq int64
}

// Both snapshot versions use exactly the same accepted original rows. Local
// execution stamps never become signed author identities. The inbox arrival
// counter is independent of a forwarded message's older conversation timestamp.
func (a *Agent) historySourceRows(q dbq, filter, order string, limit int, args ...any) ([]historySourceRow, error) {
	return a.historySourceRowsMode(q, false, filter, order, limit, args...)
}

// Only verified current own linked history may recover an erased metadata winner.
// Selected context, guest and review callers retain the generic erased exclusion.
func (a *Agent) ownHistorySourceRows(q dbq, dev identity.Public, filter, order string, limit int, args ...any) ([]historySourceRow, error) {
	if err := historyRecoveryCurrent(q, a.Self(), dev); err != nil {
		return nil, err
	}
	return a.historySourceRowsMode(q, true, filter, order, limit, args...)
}

// currentHistorySources reads the bounded copy set with one roster check and
// one source page in the commit transaction. An ID may occur on both sides
// of a self-send. Neither side may replace the other or crowd out another ID.
func (a *Agent) currentHistorySources(tx *sql.Tx, dev identity.Public, sources []historySourceRow) (map[historySourceKey]*historySourceRow, error) {
	if len(sources) == 0 {
		return nil, nil
	}
	ids := make([]any, len(sources))
	for i := range sources {
		ids[i] = sources[i].in.ID
	}
	filter := "id IN (?" + strings.Repeat(",?", len(ids)-1) + ")"
	rows, err := a.ownHistorySourceRows(tx, dev, filter, "id", 2*len(ids), ids...)
	if err != nil {
		return nil, err
	}
	current := make(map[historySourceKey]*historySourceRow, len(rows))
	for i := range rows {
		current[historySourceKey{rows[i].dir, rows[i].in.ID}] = &rows[i]
	}
	return current, nil
}

// Legacy own history permits ordinary inert rows, never the erased human
// metadata exception. Absence of human-role metadata is not a grant.
func currentOwnLegacyHistory(q dbq, sender, reader identity.Public) error {
	if err := currentOwnDevices(q, false, sender, reader); err != nil {
		return err
	}
	me, ok, err := scanPersonIn(q, "state = ?", personSelf)
	if err != nil {
		return err
	}
	if !ok || len(me.roster.HumanKeys) == 0 {
		return errHistoryRecoveryAuthority
	}
	for _, device := range []identity.Public{sender, reader} {
		if err := currentDeliveryRecipient(q, device.Address, device.Fingerprint()); err != nil {
			return err
		}
	}
	return nil
}

func (a *Agent) historySourceRowsMode(q dbq, own bool, filter, order string, limit int, args ...any) ([]historySourceRow, error) {
	// The page is picked, then read, in two statements: on the store they
	// share one read snapshot, so every picked row is still there to read.
	// Statement wrappers own no snapshot (a linked-device clear between the
	// two once aborted a whole group selection); a caller's transaction
	// keeps its own, as in controlMembers.
	source := q
	for {
		if p, ok := source.(*preparedReads); ok {
			source = p.dbq
		} else if m, ok := source.(*membershipReads); ok {
			source = m.dbq
		} else {
			break
		}
	}
	if d, ok := source.(*storeDB); ok {
		tx, err := d.BeginTx(context.Background(), &sql.TxOptions{ReadOnly: true})
		if err != nil {
			return nil, err
		}
		defer tx.Rollback()
		q = tx
	}
	inVisible := "NOT " + erasedInFor("inbox")
	outVisible := "NOT " + erasedOut
	if own {
		inVisible = "(" + inVisible + ` OR EXISTS(SELECT 1 FROM topic_shared_titles t WHERE t.conv=inbox.conv AND t.topic=coalesce(inbox.topic,'') AND ((t.lid=inbox.lid AND t.writer=coalesce(inbox.verified_by,inbox.claimed_fp,'') AND (json_extract(inbox.topic_event,'$.action')='rename' OR t.topic='' AND json_extract(inbox.topic_event,'$.action')='resources')) OR (t.topic!='' AND t.res_lid=inbox.lid AND t.res_writer=coalesce(inbox.verified_by,inbox.claimed_fp,'') AND json_extract(inbox.topic_event,'$.action')='resources'))))`
		outVisible = "(" + outVisible + ` OR EXISTS(SELECT 1 FROM topic_shared_titles t WHERE t.conv=o.conv AND t.topic=coalesce(o.topic,'') AND CASE WHEN t.topic!='' AND json_extract(o.topic_event,'$.action')='resources' THEN t.res_writer ELSE t.writer END = ? AND ((t.lid=o.lid AND (json_extract(o.topic_event,'$.action')='rename' OR t.topic='' AND json_extract(o.topic_event,'$.action')='resources')) OR (t.topic!='' AND t.res_lid=o.lid AND json_extract(o.topic_event,'$.action')='resources'))))`
	}

	// The page is chosen from narrow columns first: the outbox keeps every
	// envelope inline before conv, lid and sub, so ranking full rows read
	// every copy's envelope, once per page (owner's laptop, November 27, 2026:
	// ~115 MB per lookup, about 50 copied messages a minute to a new phone).
	// Only the chosen rows are then read in full, in the same order.
	visible := `
		    FROM inbox WHERE conv IS NOT NULL AND local = 0 AND coalesce(sub, '') NOT IN ('root-sync', 'history', 'clear', 'group-proof', 'group-context', 'group-invite', 'group-consent', 'group-withdrawal')
		     AND ` + inVisible
	visibleOut := `
		    FROM outbox o WHERE o.conv IS NOT NULL AND ` + historySourceOutboxSub + `
		     AND o.rowid = (SELECT min(rowid) FROM outbox f WHERE f.conv = o.conv AND f.lid = o.lid) AND ` + outVisible
	listed := ` WHERE +conv IN (SELECT id FROM conversations UNION SELECT conv FROM group_context UNION SELECT conv FROM group_proof_roots)`
	// Each side takes its own first page in the requested order before the
	// two are merged: the first page of a union is the first page of its
	// sides' first pages. A side's page is then an index walk that stops at
	// the limit (inbox_history_pick, inbox_history_arrival and
	// outbox_history_source), not a sort of the whole history on every
	// page; at 70,000 messages that sort alone cost 100-250 ms a page.
	side := func(columns, from string) string {
		return `SELECT * FROM (SELECT * FROM (` + columns + from + `)` + listed + ` AND (` + filter + `) ORDER BY ` + order + ` LIMIT ?)`
	}
	narrow := `SELECT dir, id FROM (` +
		side(`SELECT conv, received_ms AS ms, id, 'in' AS dir, sender, verified_by, claimed_fp, sub, pid, lid, arrival, 0 AS outseq`, visible) + `
		  UNION ALL ` +
		side(`SELECT o.conv, o.created_ms AS ms, o.id, 'out' AS dir, ? AS sender, ? AS verified_by, NULL AS claimed_fp, o.sub, o.pid, o.lid, 0 AS arrival, +o.rowid AS outseq`, visibleOut) + `) ORDER BY ` + order + ` LIMIT ?`
	// Filters name these columns, as the full query below has them. The outbox
	// side reads them all from outbox_history_source (+rowid keeps an outseq
	// bound from choosing a scan of the table itself).
	params := append(append([]any{}, args...), limit, a.Address, a.Self().Fingerprint(), a.Self().Fingerprint())
	if own {
		params = append(params, a.Self().Fingerprint())
	}
	params = append(append(params, args...), limit, limit)
	// Query and scan failures here are store failures (storeRead), also when
	// a dependency's rows are read: they abort a catch-up page, never defer.
	picked, err := q.Query(narrow, params...)
	if err != nil {
		return nil, storeRead(err)
	}
	rank := map[historySourceKey]int{}
	var ids []any
	for picked.Next() {
		var k historySourceKey
		if err = picked.Scan(&k.dir, &k.id); err != nil {
			picked.Close()
			return nil, storeRead(err)
		}
		if _, seen := rank[k]; !seen {
			rank[k] = len(rank)
			ids = append(ids, k.id)
		}
	}
	if err = errors.Join(picked.Err(), picked.Close()); err != nil || len(ids) == 0 {
		return nil, storeRead(err)
	}
	betweenHistoryPickAndRead()
	in := "?" + strings.Repeat(",?", len(ids)-1)
	query := `
		SELECT conv, ms, id, dir, sender, coalesce(verified_by, claimed_fp, '') AS verified_by, ts, kind, body, coalesce(reply_to, '') AS reply_to, coalesce(status, '') AS status, coalesce(sub, '') AS sub,
		       coalesce(origin, '') AS origin, coalesce(emotion, '') AS emotion, coalesce(target, '') AS target, coalesce(pid, '') AS pid, lid, coalesce(ref_id, '') AS ref_id, coalesce(ref_fp, '') AS ref_fp, coalesce(agent_id, '') AS agent_id,coalesce(quote,'') AS quote,coalesce(topic,'') AS topic,coalesce(topic_event,'') AS topic_event,topic_done,arrival,outseq FROM (
		  SELECT conv, received_ms AS ms, id, 'in' AS dir, sender, verified_by, claimed_fp, ts, kind, body, reply_to, status, sub, origin, emotion, target, pid, lid, ref_id, ref_fp,
		         CASE WHEN kind IN ('question', 'task') THEN '' ELSE agent_id END AS agent_id,quote,topic,topic_event,topic_done,arrival,0 AS outseq` + visible + ` AND id IN (` + in + `)
		  UNION ALL
		  SELECT o.conv, o.created_ms, o.id, 'out', ?, ?, NULL, CASE WHEN coalesce(o.topic,'') <> '' OR (coalesce(o.pid,'') <> '' OR o.sub IN ('status','reaction','revision','retraction')) AND o.conv IN (SELECT conv FROM group_context) THEN json_extract(o.envelope,'$.ts') ELSE o.created_at END, o.kind, o.body, o.reply_to, o.status, o.sub, o.origin, o.emotion, o.target, o.pid, o.lid, o.ref_id, o.ref_fp, o.agent_id,o.quote,o.topic,o.topic_event,o.topic_done,0,o.rowid` + visibleOut + ` AND o.id IN (` + in + `))`
	params = append([]any{}, ids...)
	params = append(params, a.Address, a.Self().Fingerprint(), a.Self().Fingerprint())
	if own {
		params = append(params, a.Self().Fingerprint())
	}
	params = append(params, ids...)
	rows, err := q.Query(query, params...)
	if err != nil {
		return nil, storeRead(err)
	}
	defer rows.Close()
	var items []historySourceRow
	for rows.Next() {
		var it historySourceRow
		var target, refID, refFP, topicEvent string
		in := &it.in
		if err := rows.Scan(&it.conv, &it.pos.Ms, &in.ID, &it.dir, &in.From, &it.key, &in.TS, &in.Kind, &in.Body, &in.ReplyTo, &in.Status, &in.Sub, &in.Origin, &in.Emotion, &target, &in.PID, &in.LID, &refID, &refFP, &in.AgentID, &in.Quote, &in.Topic, &topicEvent, &in.TopicDone, &it.arrival, &it.outseq); err != nil {
			return nil, storeRead(err)
		}
		if topicEvent != "" {
			if err := json.Unmarshal([]byte(topicEvent), &in.TopicEvent); err != nil {
				return nil, err
			}
		}
		if target != "" {
			if err := json.Unmarshal([]byte(target), &in.Target); err != nil {
				return nil, err
			}
		}
		if refID != "" {
			in.Ref = &envelope.Ref{ID: refID, Fingerprint: refFP}
		}
		in.Conv = it.conv
		it.pos.Conv = it.conv
		it.pos.ID = in.ID
		if _, ok := rank[historySourceKey{it.dir, in.ID}]; ok {
			items = append(items, it)
		}
	}
	if err := rows.Err(); err != nil {
		return nil, storeRead(err)
	}
	// A caller's own transaction may change rows between the two statements;
	// a short page would end a snapshot early, so fail and let it retry.
	if len(items) != len(rank) {
		return nil, errHistorySourceMoved
	}
	slices.SortFunc(items, func(x, y historySourceRow) int {
		return rank[historySourceKey{x.dir, x.in.ID}] - rank[historySourceKey{y.dir, y.in.ID}]
	})
	return items, nil
}

var errHistorySourceMoved = errors.New("history source changed while it was read")

// betweenHistoryPickAndRead lets a test change the store between the two
// statements of one history page.
var betweenHistoryPickAndRead = func() {}

// The narrow page choice reads every outbox column it needs from here, never
// from the table row behind its inline envelope (owner's store: the busiest
// chat's page 40 MB -> 8 MB, an older-history page 75 MB -> 17 MB).
const historySourceSchema = `CREATE INDEX outbox_history_source ON outbox(conv, created_ms, sub, lid, pid, id, topic, topic_event);`

// Keep this predicate fixed: the appended migration and source picker share it
// so SQLite can use the covering index without indexing replication carriers.
const historySourceOutboxSub = "coalesce(sub, '') NOT IN ('root-sync', 'history', 'file', 'clear', 'group-proof', 'group-context', 'group-invite', 'group-consent', 'group-withdrawal')"

const sparseHistorySourceSchema = `DROP INDEX outbox_history_source;
CREATE INDEX outbox_history_source ON outbox(conv, created_ms, sub, lid, pid, id, topic, topic_event)
WHERE ` + historySourceOutboxSub + `;`

// The received side of a history page walks one of these to its limit: by
// conversation and time (newest page per chat, older pages forward), or by
// arrival (the tail of what came in during a copy).
const historySourcePickSchema = `CREATE INDEX inbox_history_pick ON inbox(conv, received_ms, id) WHERE conv IS NOT NULL AND local = 0;
CREATE INDEX inbox_history_arrival ON inbox(arrival) WHERE conv IS NOT NULL AND local = 0;`

// historyVia names the own device a received row came from as history or
// device history ("" for an original received here, or one sent here). An
// address is never enrolled twice, so that device holds the row itself.
func historyVia(q dbq, it historySourceRow) (string, error) {
	if it.dir != "in" {
		return "", nil
	}
	var via string
	err := q.QueryRow(`SELECT coalesce(via,'') FROM inbox WHERE id=?`, it.in.ID).Scan(&via)
	if errors.Is(err, sql.ErrNoRows) {
		return "", nil
	}
	return via, storeRead(err)
}

// historyPrepCache memoizes immutable-within-one-page conversation roots,
// selfPerson, and group turn packets/authority checks inside a single
// historyCatchupPage call. It is never kept across turns, and the commit
// transaction still re-verifies every queued copy from scratch.
type historyPrepCache struct {
	selfLoaded bool
	self       personRow
	selfOK     bool
	convs      map[string]cachedConvRoot
	groups     map[string]cachedGroupPrep
}

type cachedConvRoot struct {
	raw  []byte
	root protocol.ConvRoot
	err  error
}

type cachedGroupPrep struct {
	packet        GroupContext
	member        protocol.GroupMember
	selfAdmission protocol.GroupAdmission
	toAdmission   protocol.GroupAdmission
	allowed       bool
	err           error
}

func newHistoryPrepCache() *historyPrepCache {
	return &historyPrepCache{
		convs:  map[string]cachedConvRoot{},
		groups: map[string]cachedGroupPrep{},
	}
}

func (a *Agent) prepareHistorySource(dev identity.Public, it historySourceRow) (*outCopy, error) {
	return a.prepareHistorySourceWith(dev, it, nil)
}

func (a *Agent) prepareHistorySourceWith(dev identity.Public, it historySourceRow, cache *historyPrepCache) (*outCopy, error) {
	var raw []byte
	var root protocol.ConvRoot
	if cache != nil {
		c, hit := cache.convs[it.conv]
		if !hit {
			_, r, _, err := a.store.conversation(it.conv)
			if err != nil {
				return nil, err
			}
			rt, rerr := protocol.ParseConvRoot(r)
			c = cachedConvRoot{raw: r, root: rt, err: rerr}
			cache.convs[it.conv] = c
		}
		if c.err != nil {
			return nil, c.err
		}
		raw, root = c.raw, c.root
	} else {
		var err error
		_, raw, _, err = a.store.conversation(it.conv)
		if err != nil {
			return nil, err
		}
		root, err = protocol.ParseConvRoot(raw)
		if err != nil {
			return nil, err
		}
	}
	getSelf := func() (personRow, bool, error) {
		if cache != nil && cache.selfLoaded {
			return cache.self, cache.selfOK, nil
		}
		me, ok, err := a.store.selfPerson(a.Address)
		if err == nil && cache != nil {
			cache.self, cache.selfOK, cache.selfLoaded = me, ok, true
		}
		return me, ok, err
	}
	if externalDM(root) {
		me, ok, err := getSelf()
		if err != nil {
			return nil, err
		}
		if _, member := root.Member(me.info.Person); !ok || !member {
			return nil, nil // advance the snapshot cursor without copying visitor context
		}
	}
	prepared, err := a.historySourceItem(a.store.db, it)
	if err != nil {
		return nil, err
	}
	if root.Kind == protocol.ConvKindGroup {
		var gp cachedGroupPrep
		if cache != nil {
			var hit bool
			if gp, hit = cache.groups[it.conv]; !hit {
				gp = a.loadGroupPrep(dev, it.conv, getSelf)
				cache.groups[it.conv] = gp
			}
		} else {
			gp = a.loadGroupPrep(dev, it.conv, getSelf)
		}
		if gp.err != nil {
			return nil, gp.err
		}
		if !gp.allowed {
			return nil, nil
		}
		packet, member := gp.packet, gp.member
		if ordinaryGroupTurn(prepared.inner(it.conv)) {
			if retractedRef(a.store.db, it.conv, prepared.LID, prepared.FromKey) {
				return nil, nil
			}
			sources, e := a.groupHistorySources(a.store.db, it.conv, prepared.LID, prepared.FromKey, 0, 64, true)
			if e != nil {
				return nil, e
			}
			found := false
			for _, source := range sources {
				if source.item.ID == prepared.ID {
					// Existing resolver checks every logical duplicate against the
					// visible content hash; never choose a conflicting first row.
					verified, e := a.groupHistorySourceIn(a.store.db, it.conv, historyRef(it.conv, source.item), true)
					if e != nil {
						return nil, e
					}
					prepared = source.item
					prepared.GroupAdmission = verified.stamp
					found = true
					break
				}
			}
			if !found {
				return nil, ErrGroupHistoryUnavailable
			}
			if prepared.GroupAdmission != member.Admission.Hash() && !member.Admission.AllowsHistory(historyRef(it.conv, prepared)) {
				return nil, nil // a known earlier admission is not a new own-live grant
			}
		} else if groupControlSub(prepared.Sub) {
			var e error
			prepared, e = a.groupControlHistorySource(a.store.db, packet, prepared)
			if errors.Is(e, errGroupControlHistoryEpoch) {
				return nil, nil
			}
			if e != nil {
				return nil, e
			}
		} else if !groupParticipationHistoryItem(prepared) {
			return nil, nil // separately admitted PID traffic has its own history policy
		}
	}
	c, err := a.historyCopyWith(dev, it.conv, raw, prepared, cache)
	if err != nil {
		if errors.Is(err, errGroupControlHistoryEpoch) || errors.Is(err, errGroupParticipationHistoryEpoch) {
			return nil, nil
		}
		return nil, err
	}

	return &c, nil
}

func (a *Agent) loadGroupPrep(dev identity.Public, conv string, getSelf func() (personRow, bool, error)) cachedGroupPrep {
	packet, e := groupTurnPacketIn(a.store.db, conv)
	if e != nil {
		return cachedGroupPrep{err: e}
	}
	me, ok, e := getSelf()
	if e != nil {
		return cachedGroupPrep{err: e}
	}
	member, present := packet.State.Member(me.info.Person)
	var withdrawn int
	if present {
		if e = a.store.db.QueryRow(`SELECT count(*) FROM group_withdrawals WHERE conv=? AND person=? AND admission=?`, conv, member.Person, member.Admission.Hash()).Scan(&withdrawn); e != nil {
			return cachedGroupPrep{err: e}
		}
	}
	if !ok || !present || withdrawn != 0 || packet.State.Withdrawn(member, packet.Withdrawals) {
		return cachedGroupPrep{allowed: false}
	}
	if e = groupTurnCheck(a.store.db, packet, a.Address, a.Self().Fingerprint()); e != nil {
		return cachedGroupPrep{err: e}
	}
	if e = groupTurnCheck(a.store.db, packet, dev.Address, dev.Fingerprint()); e != nil {
		return cachedGroupPrep{err: e}
	}
	// Visitors and previous admissions cannot become an own-history source.
	if !me.has(dev.Address, dev.Fingerprint()) {
		return cachedGroupPrep{allowed: false}
	}
	selfAdm, e := groupMemberAdmission(a.store.db, packet, a.Address, a.Self().Fingerprint())
	if e != nil {
		return cachedGroupPrep{err: e}
	}
	toAdm, e := groupMemberAdmission(a.store.db, packet, dev.Address, dev.Fingerprint())
	if e != nil {
		return cachedGroupPrep{err: e}
	}
	return cachedGroupPrep{packet: packet, member: member, selfAdmission: selfAdm, toAdmission: toAdm, allowed: true}
}

func (a *Agent) checkHistoryCopies(q dbq, copies []outCopy) error {
	for _, copy := range copies {
		if err := currentDeliveryRecipient(q, copy.env.To, copy.recipientFP); err != nil {
			return err
		}
		root, e := protocol.ParseConvRoot(copy.in.Root)
		if e != nil {
			return e
		}
		if root.Kind != protocol.ConvKindGroup {
			continue
		}
		packet, e := groupTurnPacketIn(q, copy.in.Conv)
		if e != nil {
			return e
		}
		var item HistoryItem
		if e = decodeStrict([]byte(copy.in.Body), &item); e != nil {
			return e
		}
		own, ok, e := scanPersonIn(q, "state = ?", personSelf)
		if e != nil {
			return e
		}
		if !ok || !own.has(copy.env.To, copy.recipientFP) {
			return ErrGroupContextPending
		}
		admission, e := groupMemberAdmission(q, packet, copy.env.To, copy.recipientFP)
		if e != nil {
			return e
		}
		if admission.Hash() != copy.groupAdmission {
			return ErrGroupContextPending
		}
		if groupControlSub(item.Sub) {
			stamp, e := a.groupControlSourceAdmission(q, packet, item, nil)
			if e != nil {
				return e
			}
			if stamp != item.GroupAdmission {
				return ErrGroupContextPending
			}
			if e = a.groupControlHistoryCheck(q, root, a.Self(), item); e != nil {
				return e
			}
		} else if groupParticipationHistoryItem(item) {
			if e = a.groupParticipationHistoryOutboundCheck(q, packet, copy.env.To, copy.recipientFP, item); e != nil {
				return e
			}
		} else if e = a.groupHistoryOutboundCheck(q, packet, copy.env.To, copy.recipientFP, item); e != nil {
			return e
		}
	}
	return nil
}

// Read only this immutable source and its exact attachment/authority metadata.
// The same reads run inside the queue transaction before publishing a copy.
func (a *Agent) historySourceItem(q dbq, it historySourceRow) (HistoryItem, error) {
	// A plain incoming turn needs one indexed lookup. Outgoing routes still
	// come from the origin binding, never a same-ID inbox row.
	table, messages, route := "attachments", "inbox", "receiver_route"
	if it.dir == "out" {
		table, messages, route = "sent_attachments", "outbox", "NULL"
	} else if it.dir != "in" {
		return HistoryItem{}, errors.New("invalid history source direction")
	}
	var topicEvent, human string
	var followup, received sql.NullString
	var files bool
	err := q.QueryRow(`SELECT coalesce(quote,''),coalesce(topic,''),coalesce(topic_event,''),topic_done,
 request_followup,send_group,coalesce(human,''),`+route+`,
 EXISTS(SELECT 1 FROM `+table+` WHERE message_id=`+messages+`.id)
 FROM `+messages+` WHERE id=?`, it.in.ID).Scan(&it.in.Quote, &it.in.Topic, &topicEvent, &it.in.TopicDone,
		&followup, &it.in.SendGroup, &human, &received, &files)
	if err != nil {
		return HistoryItem{}, storeRead(err)
	}
	it.in.TopicEvent = nil
	if topicEvent != "" {
		if err = json.Unmarshal([]byte(topicEvent), &it.in.TopicEvent); err != nil {
			return HistoryItem{}, err
		}
	}
	if files {
		rows, err := q.Query("SELECT name,size,sha256 FROM "+table+" WHERE message_id=? ORDER BY rowid", it.in.ID)
		if err != nil {
			return HistoryItem{}, storeRead(err)
		}
		for rows.Next() {
			var att envelope.Attachment
			if err = rows.Scan(&att.Name, &att.Size, &att.SHA256); err != nil {
				rows.Close()
				return HistoryItem{}, storeRead(err)
			}
			it.in.Attachments = append(it.in.Attachments, att)
		}
		err = rows.Err()
		rows.Close()
		if err != nil {
			return HistoryItem{}, storeRead(err)
		}
	}
	it.in.Followup, err = decodeStoredFollowup(followup)
	if err != nil {
		return HistoryItem{}, err
	}
	if it.dir == "in" {
		it.in.ReceiverRoute, err = decodeReceivedRoute(received)
	} else {
		it.in.ReceiverRoute, err = receiverStoredRoute(q, it.dir, it.in.ID)
	}
	if err != nil {
		return HistoryItem{}, err
	}
	it.in.Human, err = decodeStoredHuman(human)
	if err != nil {
		return HistoryItem{}, err
	}
	return a.dmLifecycleHistorySource(q, it.conv, itemOf(it.in, it.key, it.pos.Ms))
}

// Public lifecycle disclosure has a member transport sender and a separately
// signed event author. History names that verified author, not the forwarder.
// Group lifecycle history keeps its existing admission/witness policy.
func (a *Agent) dmLifecycleHistorySource(q dbq, conv string, item HistoryItem) (HistoryItem, error) {
	return a.dmLifecycleHistoryAuthor(q, conv, item, false)
}

func (a *Agent) dmLifecycleHistoryAuthor(q dbq, conv string, item HistoryItem, receiving bool) (HistoryItem, error) {
	if item.Sub != envelope.SubEvent {
		return item, nil
	}
	root, _, found, err := conversationIn(q, conv)
	if err != nil || !found || root.Kind != protocol.ConvKindDM {
		return item, err
	}
	ev, err := protocol.ParseParticipationEvent([]byte(item.Body))
	if err != nil {
		return item, err
	}
	if ev.Conv != conv || ev.PID != item.PID {
		return item, errors.New("history lifecycle differs from its conversation or participation")
	}
	if ev.Author.Address == item.From && ev.Author.Fingerprint == item.FromKey {
		return item, nil
	}
	m, err := membersIn(q, conv)
	if err != nil {
		return item, err
	}
	if !humanRoom(m) || !m.device(item.From, item.FromKey) {
		return item, errors.New("history lifecycle forwarder is not a current original member")
	}
	transport, pinned, err := pinnedKey(q, item.From)
	if err != nil {
		return item, err
	}
	if item.From == a.Address {
		transport, pinned = a.Self(), true
	}
	if pinned && transport.Fingerprint() != item.FromKey {
		return item, errors.New("history lifecycle forwarder key has changed")
	}
	key, present, err := pinnedKey(q, ev.Author.Address)
	if err != nil {
		return item, err
	}
	if ev.Author.Address == a.Address {
		key, present = a.Self(), true
	}
	if receiving && !present {
		// A linked reader can hold the verified person's roster without a
		// separate transport pin for an author it has never contacted.
		key, present, err = a.lifecycleHistoryAuthorKey(q, ev.Author)
		if err != nil {
			return item, err
		}
	}
	var pending int
	if err = q.QueryRow(`SELECT count(*) FROM peers WHERE address IN (?,?) AND pending IS NOT NULL`, ev.Author.Address, item.From).Scan(&pending); err != nil {
		return item, err
	}
	if !present && receiving {
		return item, errLifecycleHistoryProof
	}
	if !present || pending != 0 || key.Fingerprint() != ev.Author.Fingerprint {
		return item, errors.New("history lifecycle author key is unavailable or changed")
	}
	signed := item.inner(conv)
	signed.From = ev.Author.Address
	if _, err = checkParticipationEvent(signed, ev.Author.Fingerprint, key.SignKey); err != nil {
		return item, err
	}
	if receiving {
		// The first scope is precisely the missing record on a fresh reader.
		// Resolve its verified candidate in memory; never insert it to make
		// its own check pass. The resolver retains exact host/parent checks
		// and a public scope conveys no private grant or task keys.
		if ev.Type != protocol.EventScope && ev.Type != protocol.EventAccept && ev.Type != protocol.EventDismiss {
			return item, errors.New("history lifecycle is not a public disclosure")
		}
		events, err := participationEventsIn(q, conv, item.PID)
		if err != nil {
			return item, err
		}
		m.historyEvents = append(events, ev)
	}
	info, err := participationIn(q, conv, item.PID, m, a.Address)
	if err != nil {
		return item, err
	}
	if err = disclosedCounted(item.inner(conv), info); err != nil {
		if receiving {
			return item, errLifecycleHistoryProof
		}
		return item, err
	}
	// Resolution checked the exact pinned author/host roster and event hash;
	// the original signed bytes, source ID, LID and timestamp remain unchanged.
	item.From, item.FromKey = ev.Author.Address, ev.Author.Fingerprint
	return item, nil
}

// Existing completed jobs can retain a poisoned transport-author copy. Walk
// their ledger once in bounded primary-key pages, scheduling only those exact
// source refs through normal verification. Neither ciphertext nor cursors are
// reset, and a corrected original-author tuple deduplicates subsequent wakes.
func (a *Agent) repairLifecycleHistory(dev identity.Public) (more, seeded bool, err error) {
	key := "history-lifecycle-author-repair/" + dev.Fingerprint()
	var progress struct {
		Pos  [3]string
		Done bool
	}
	tx, err := a.store.db.Begin()
	if err != nil {
		return false, false, err
	}
	defer tx.Rollback()
	var raw string
	if e := tx.QueryRow(`SELECT v FROM config WHERE k=?`, key).Scan(&raw); e == nil {
		if err = json.Unmarshal([]byte(raw), &progress); err != nil || progress.Done {
			return false, false, err
		}
	} else if !errors.Is(e, sql.ErrNoRows) {
		return false, false, e
	}
	if err = historyRecoveryCurrent(tx, a.Self(), dev); err != nil {
		return false, false, err
	}
	type ref struct{ conv, author, lid, dir, id string }
	rows, err := tx.Query(`SELECT conv,author,lid,source_dir,source_id FROM history_copies WHERE recipient_fp=? AND (conv,author,lid)>(?,?,?) ORDER BY conv,author,lid LIMIT ?`, dev.Fingerprint(), progress.Pos[0], progress.Pos[1], progress.Pos[2], historyPage)
	if err != nil {
		return false, false, err
	}
	var refs []ref
	for rows.Next() {
		var r ref
		if err = rows.Scan(&r.conv, &r.author, &r.lid, &r.dir, &r.id); err != nil {
			rows.Close()
			return false, false, err
		}
		refs = append(refs, r)
	}
	err = rows.Err()
	rows.Close()
	if err != nil {
		return false, false, err
	}
	for _, r := range refs {
		progress.Pos = [3]string{r.conv, r.author, r.lid}
		items, e := a.historySourceRows(tx, "dir=? AND id=?", "id", 1, r.dir, r.id)
		if e != nil {
			return false, false, e
		}
		if len(items) != 1 || items[0].conv != r.conv || items[0].key != r.author || items[0].in.LID != r.lid || items[0].in.Sub != envelope.SubEvent {
			continue
		}
		it := items[0]
		ev, e := protocol.ParseParticipationEvent([]byte(it.in.Body))
		if e != nil || ev.Conv != r.conv || ev.PID != it.in.PID || ev.Author.Fingerprint == r.author {
			continue
		}
		root, _, found, e := conversationIn(tx, r.conv)
		if e != nil {
			return false, false, e
		}
		if !found || root.Kind != protocol.ConvKindDM {
			continue
		}
		if corrected, e := a.historySourceItem(tx, it); e == nil && corrected.FromKey != r.author {
			body, _ := json.Marshal(corrected)
			candidate := outCopy{in: envelope.Inner{Conv: r.conv, Body: string(body)}, env: envelope.Envelope{From: a.Address}}
			if present, e := historyCopyPresent(tx, dev, candidate); e != nil {
				return false, false, e
			} else if present {
				if _, err = tx.Exec(`DELETE FROM history_copies WHERE recipient_fp=? AND conv=? AND author=? AND lid=? AND source_dir=? AND source_id=?`, dev.Fingerprint(), r.conv, r.author, r.lid, r.dir, r.id); err != nil {
					return false, false, err
				}
				continue
			}
		}
		if _, err = tx.Exec(`INSERT OR IGNORE INTO history_deferred(recipient_fp,dir,id) VALUES(?,?,?)`, dev.Fingerprint(), r.dir, r.id); err != nil {
			return false, false, err
		}
		seeded = true
	}
	progress.Done = len(refs) < historyPage
	data, _ := json.Marshal(progress)
	if _, err = tx.Exec(`INSERT INTO config(k,v) VALUES(?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v`, key, string(data)); err != nil {
		return false, false, err
	}
	return !progress.Done, seeded, tx.Commit()
}
