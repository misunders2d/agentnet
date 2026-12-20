// Saved-row queries and presentation only. Admission and actions retain their
// own current reads and atomic write guards in the engine.
import { deviceHistoryDirection, deviceHistoryPeer } from './devicehistory.mjs';

export function threadPeer(row, store) {
  if (!row || row.conv || !(row.v === 1 || row.control)) return '';
  return deviceHistoryPeer(row, store === 'inbox' ? row.from : row.to) || '';
}

export function threadIndexed(row, store) {
  const value = { ...row }, peer = threadPeer(row, store);
  if (peer) value.thread_peer = peer;
  else delete value.thread_peer;
  return value;
}

// Original execution identity only. Personal display topics never select an
// executor, and an empty legacy agent ID is distinct from every concrete ID.
export function directDestination(row) {
  if(row.destination)return row.destination;
  if(row.target?.address&&row.target?.fingerprint)return {host:row.target.address,fingerprint:row.target.fingerprint,agent_id:row.target.agent_id||""};
  if(["question","task"].includes(row.kind))return row.original_recipient?{host:row.original_recipient,fingerprint:row.original_recipient_key||"",agent_id:""}:null;
  if(["answer","result"].includes(row.kind)||row.status==="progress")return row.from&&row.author_fp?{host:row.from,fingerprint:row.author_fp,agent_id:row.agent_id||""}:null;
  if(!row.reply_to&&row.original_recipient&&row.original_recipient_key)return {host:row.original_recipient,fingerprint:row.original_recipient_key,agent_id:""};
  return null;
}

export async function readThreadRows(store, id) {
  const [incoming, outgoing] = await Promise.all([store.get('inbox', id), store.get('outbox', id)]);
  const peer = threadPeer(incoming, 'inbox') || threadPeer(outgoing, 'outbox');
  if (!peer) return { inbox: [], outbox: [] };
  const [inbox, outbox] = await Promise.all([store.byThreadPeer('inbox', peer), store.byThreadPeer('outbox', peer)]);
  return { inbox, outbox };
}

export function projectDeviceThreads({ inbox, outbox }, { address, fingerprint, erased, placements=[] }) {
  const msgs = [
    ...inbox.filter(m => m.v === 1 && !m.aside && !erased(m)).map(m => ({ ...m, dir: deviceHistoryDirection(m, 'in'), peer: threadPeer(m, 'inbox'), author_fp: m.fp, stored_in: true })),
    ...outbox.filter(m => m.v === 1 && !m.aside && !erased(m)).map(m => ({ ...m, dir: deviceHistoryDirection(m, 'out', m.from || address), peer: threadPeer(m, 'outbox'), author_fp: fingerprint })),
  ];
  const byID = new Map(msgs.map(m => [m.id, m])), parent = new Map(msgs.map(m => [m.id, m.id]));
  const replies = new Map();
  for(const m of msgs){const meta=m.device_history;m.from ||= m.stored_in?m.peer:address;m.original_recipient=meta?.recipient||(m.stored_in?address:m.to);m.original_recipient_key=meta?.recipient_key||(m.stored_in?fingerprint:m.recipient_fp||m.fp);m.peer_key=m.stored_in?m.author_fp:m.recipient_fp||m.fp;m.destination=directDestination(m);}
  for (const m of msgs) {
    if (!m.reply_to || !(["answer", "result"].includes(m.kind) || m.status === "progress")) continue;
    let children = replies.get(m.reply_to);
    if (!children) replies.set(m.reply_to, children = []);
    children.push(m);
  }
  for (const m of msgs) {
    if (!m.destination?.host || m.destination.fingerprint) continue;
    const keys = new Set();
    for (const { destination } of replies.get(m.id) || []) {
      if (destination?.host === m.destination.host && destination.agent_id === m.destination.agent_id && destination.fingerprint) keys.add(destination.fingerprint);
    }
    if (keys.size === 1) m.destination = { ...m.destination, fingerprint: keys.values().next().value };
  }
  // A reply inherits its nearest ancestor's destination. Walk iteratively, as
  // chatDepths does: newest-first rows can nest thousands deep. A missing
  // parent (erased, other peer) or a cycle resolves to null; remember that so
  // a long chain under a deleted root is not walked again for every reply.
  // A repeated ID ends the walk as before. Self-delivery and collisions keep
  // two rows with one ID, so only a true row cycle is remembered as null.
  const unresolved=new Set(),path=[];
  for(const start of msgs){
    path.length=0;
    let m=start;
    const seen=new Set();
    while(m&&!m.destination&&!seen.has(m.id)&&!unresolved.has(m)){seen.add(m.id);path.push(m);m=byID.get(m.reply_to);}
    const repeated=!!m&&seen.has(m.id),found=repeated?null:m?.destination||null;
    const remember=!found&&(!repeated||path.includes(m));
    for(const p of path){p.destination=found;if(remember)unresolved.add(p);}
  }
  const find = x => {
    while (parent.get(x) !== x) { parent.set(x, parent.get(parent.get(x))); x = parent.get(x); }
    return x;
  };
  for (const m of msgs) {
    const reply = m.reply_to && byID.get(m.reply_to);
    if (reply && reply.peer === m.peer && JSON.stringify(m.destination)===JSON.stringify(reply.destination)) parent.set(find(m.id), find(reply.id));
  }
  const groups = new Map();
  // Self-delivery retains both transport copies. Present the sent row once,
  // as the native client does; its ID also reconciles optimistic send previews.
  const sentByID = new Map(outbox.map(m => [m.id, m]));
  for (const m of msgs) {
    const sent = m.stored_in && sentByID.get(m.id);
    if (sent && (m.author_fp === sent.author_fp || m.from === (sent.from || address) || m.fp === fingerprint)) continue;
    const root = find(m.id);
    let group = groups.get(root);
    if (!group) groups.set(root, group = []);
    group.push(m);
  }
  const chronological=(a,b)=>a.at-b.at||(a.id<b.id?-1:1);
  const original=[...groups.values()].map(g=>g.sort(chronological)),held=new Map(),byOriginal=new Map(),dirty=new Set();
  for(const g of original)for(const m of g){m.base_topic=m.display_topic=g[0].id;held.set(m.peer+"/"+m.id,m);byOriginal.set(m.author_fp+"/"+m.id,m);}
  const same=(a,b)=>!!a&&!!b&&a.host===b.host&&a.fingerprint===b.fingerprint&&(a.agent_id||'')===(b.agent_id||''),synthetic=new Map(),conflicts=new Set();
  for(const p of placements){const m=byOriginal.get(p.author+"/"+p.id);if(!m||!same(m.destination,p.destination)||!p.synthetic)continue;const k=m.peer+"/"+p.topic;if(synthetic.has(k)&&!same(synthetic.get(k),p.destination))conflicts.add(k);synthetic.set(k,p.destination);}
  for(const p of placements){const m=byOriginal.get(p.author+"/"+p.id);if(!m||!same(m.destination,p.destination))continue;const k=m.peer+"/"+p.topic,destination=held.get(k);if(conflicts.has(k)||(p.synthetic?!!destination:!destination||!same(destination.destination,p.destination)))continue;dirty.add(m.peer+"/"+m.display_topic);dirty.add(k);m.display_topic=p.topic;}
  const assigned=new Map();for(const g of original)for(const m of g){const k=m.peer+"/"+m.display_topic;if(!assigned.has(k))assigned.set(k,[]);assigned.get(k).push(m);}
  return [...assigned.values()].map(g=>{g.sort(chronological);const k=g[0].peer+"/"+g[0].display_topic,root=held.get(k),topic=synthetic.has(k)||root?.display_topic===g[0].display_topic?g[0].display_topic:g[0].id;for(const m of g){m.organized=dirty.has(m.peer+"/"+m.display_topic);m.display_topic=topic;}return g;});
}

function groupMessages(rows) {
  const groups = new Map();
  for (const row of rows) {
    let messages = groups.get(row.conv);
    if (!messages) groups.set(row.conv, messages = []);
    messages.push(row);
  }
  return groups;
}

// Both inputs are in primary-key order. Do not mutate a snapshot still
// in use by another reader. A moved message leaves its previous chat.
function mergeMessages(rows, keys, values, conv) {
  if (!keys.length) return rows;
  const updated = [];
  let i = 0;
  for (const [j, key] of keys.entries()) {
    while (i < rows.length && rows[i].id < key) updated.push(rows[i++]);
    if (rows[i]?.id === key) i++;
    const value = values[j];
    if (value !== undefined && (conv === undefined || value.conv === conv)) updated.push(value);
  }
  while (i < rows.length) updated.push(rows[i++]);
  return updated;
}

// Only the exclusive device tab can account for every write. Reuse just
// the list's raw rows and conversation index while they remain in memory.
// Authority, membership and attention are always checked separately.
export function messageListReads(db) {
  const latest = new Map(), groups = new WeakMap();
  async function read(store, name, ids) {
    const last = latest.get(name), rows = last?.rows?.deref();
    const index = ids && rows && groups.get(rows);
    if (ids && !index) return null; // cold chat: use the database index
    if (!ids && rows && !last.keys.size) return rows;
    // Only a full list consumes the dirty keys. Register it before yielding
    // so a concurrent write always invalidates the next snapshot.
    const next = ids ? null : {keys: new Set()};
    if (next) latest.set(name, next);
    if (rows) {
      // Re-read committed data, never proposed writes. This also handles
      // transaction aborts and rows normalized by the store.
      const keys = [...last.keys].sort(), values = keys.length ? await store.getMany(name, keys) : [];
      if (values.every((row, i) => row === undefined || row.id === keys[i])) {
        if (ids) return ids.flatMap(id => mergeMessages(index.get(id) || [], keys, values, id));
        const updated = mergeMessages(rows, keys, values);
        next.rows = new WeakRef(updated);
        return updated;
      }
      if (ids) return null;
    }
    // A legacy primary key can differ from the message ID. Never patch
    // such a list by ID. Start both requests together under the device lock.
    const [all, keys] = await Promise.all([store.all(name), db.getAllKeys(name)]);
    if (all.length === keys.length && all.every((r,i) => typeof keys[i] === "string" && r.id === keys[i]))
      next.rows = new WeakRef(all);
    return all;
  }
  return {
    read,
    index(rows) {
      if (!groups.has(rows)) groups.set(rows, groupMessages(rows));
      return groups.get(rows);
    },
    writing(ops) {
      for (const {s, k} of ops) {
        const last = latest.get(s);
        if (!last) continue;
        if (typeof k !== "string" || last.keys.size >= 256) latest.delete(s);
        else last.keys.add(k);
      }
    },
    clear() { latest.clear(); },
  };
}

export function listMessages(store, name) {
  return store.messageLists ? store.messageLists.read(store, name) : store.all(name);
}

export async function readChatView(store, { me, fingerprint }, conv = null, listRead = null, directory = null) {
  const messages = async name => {
    if (conv === null) return (listRead && (await listRead)?.[name]) || listMessages(store, name);
    const ids = Array.isArray(conv) ? conv : [conv];
    // A simultaneous list read has already grouped the rows in primary
    // key order. Keep the selected family only, in the same order as byConv.
    const list = listRead && await listRead.catch(() => null);
    if (list) return ids.flatMap(id => list.byConv[name].get(id) || []);
    if (store.messageLists) {
      const recent = await store.messageLists.read(store, name, ids);
      if (recent) return recent;
    }
    return (await Promise.all(ids.map(id => store.byConv(name, id)))).flat();
  };
  const [incoming, outgoing, persons, convs, groups, reports, decisions] = await Promise.all([
    messages('inbox'), messages('outbox'),
    directory?.persons || store.all('persons'), directory?.convs || store.all('convs'), store.prefix('kv', 'group/'),
    conv === null ? [] : store.inboxStatus('review_notice'),
    conv === null ? [] : store.outboxSub('decision'),
  ]);
  const unique = rows => [...new Map(rows.map(r => [r.id, r])).values()];
  const inbox = reports.length ? unique([...incoming, ...reports]) : incoming;
  const outbox = decisions.length ? unique([...outgoing, ...decisions]) : outgoing;
  const index = conv === null && store.messageLists ? store.messageLists.index : groupMessages;
  const byConv = { inbox:index(inbox), outbox:index(outbox) }, fpPersons = new Map();
  for (const person of [me, ...persons].filter(Boolean)) for (const device of person.known || person.devices || [])
    if (!fpPersons.has(device.fingerprint)) fpPersons.set(device.fingerprint, person.person);
  if (me) fpPersons.set(fingerprint, me.person);
  return { inbox, outbox, persons, convs, aliases: directory?.aliases, family: directory?.family, groups, byConv, fpPersons, parts: new Map() };
}

// Group only conversations joined by a recovered identity. Ordinary roots
// to the same person stay separate. Match continuityDMs' oldest root first.
function recoveredDMs(convs, aliases) {
  const byPeer = new Map();
  for (const [from, to] of aliases) if (from !== to) byPeer.set(to, []);
  if (byPeer.size) {
    for (const c of convs) if (c.kind !== 'group') byPeer.get(aliases.get(c.peer) || c.peer)?.push(c);
    for (const family of byPeer.values()) family.sort((a, b) => a.created - b.created || a.id.localeCompare(b.id));
  }
  return byPeer;
}

// List presentation only. A write must still check current membership,
// including an absent value, against the store.
export async function readListMetadata(store, { convs, persons }, aliases) {
  const peers = new Map(persons.map(p => [p.person, p]));
  const keys = new Set();
  for (const c of convs) {
    const peer = aliases.get(c.peer) || c.peer;
    if (peers.has(peer)) keys.add(peer);
  }
  async function lookup(prefix, ids) {
    if (!ids.length) return new Map();
    const values = await store.getMany('kv', ids.map(id => prefix + id));
    return new Map(ids.map((id, i) => [id, values[i]]));
  }
  const [deleted, memberships] = await Promise.all([
    lookup('deleted-account/', [...keys]),
    lookup('room-memberships/', convs.map(c => c.id)),
  ]);
  return { peers, recovered: recoveredDMs(convs, aliases), deleted, memberships };
}

// A reply may name the local logical ID or any physical copy in this view.
// Preserve the existing last-match rule when resolving legacy references.
function replyAliases(rows) {
  const aliases = new Map();
  for (const m of rows) {
    if (m.id) aliases.set(m.id, m.lid);
    for (const c of m.copies || []) if (c.id) aliases.set(c.id, m.lid);
  }
  return aliases;
}

// Same as client.ChatTopicAssignments before placement changes. Cache the raw
// reference, since translating an alias twice can change which turn it names.
export function replyTopics(rows) {
  const assigned = new Map();
  if (!rows.some(m => m.topic || m.topic_event)) return assigned;
  const aliases = replyAliases(rows), by = new Map(), promoted = new Set();
  for (const m of rows) {
    if (!m.sub) by.set(m.lid, m);
    if (m.topic_event?.action === 'create') promoted.add(m.topic);
  }
  const resolved = new Map(), path = [];
  for (const m of rows) {
    path.length = 0;
    let topic = '';
    for (let ref = m.lid; ref;) {
      if (resolved.has(ref)) { topic = resolved.get(ref); break; }
      // An unfinished reference on this walk is a cycle.
      resolved.set(ref, '');
      path.push(ref);
      const lid = aliases.get(ref) || ref, parent = by.get(lid);
      if (!parent) break;
      if (parent.topic) { topic = parent.topic; break; }
      if (promoted.has(lid)) { topic = lid; break; }
      ref = parent.reply_to;
    }
    if (topic) {
      for (const ref of path) resolved.set(ref, topic);
      assigned.set(m.lid, topic);
    }
  }
  return assigned;
}

// Newest-first delivery can put thousands of descendants before the first
// parent. Walk iteratively, retaining the old depth-zero rule for cycles.
export function chatDepths(rows) {
  const aliases = replyAliases(rows), parents = new Map(), depths = new Map();
  for (const m of rows) {
    const ref = m.reply_to;
    parents.set(m.lid, aliases.get(ref) || ref);
  }
  const path = [];
  for (const m of rows) {
    let ref = m.lid;
    while (!depths.has(ref)) {
      depths.set(ref, 0);
      const parent = parents.get(ref);
      if (!parents.has(parent)) break;
      path.push(ref);
      ref = parent;
    }
    let depth = depths.get(ref);
    while (path.length) depths.set(path.pop(), ++depth);
  }
  return depths;
}

// Keep paging aligned with ui.dmPageOf and ui.pageBounds.
export function dmPageQuery(query) {
  const integer = name => {
    const value = query.get(name) || "0";
    if (!/^[+-]?\d+$/.test(value) || !Number.isSafeInteger(Number(value))) throw Error("bad " + name);
    return Number(value);
  };
  const limit = integer("limit"), offset = integer("offset"), from = query.get("from") || "";
  if (limit < 0 || limit > 100 || offset > 0 || offset < -99 ||
      (limit > 0 && limit < -offset) || (!limit && (from || offset))) throw Error("bad page");
  return {limit, offset, from};
}

// TDLib getChatHistory bounds, applied in AgentNet's existing display order.
export function dmPageWindow(view, {limit, offset, from}) {
  const rows = view.messages;
  let anchor = rows.length - 1;
  if (from) {
    while (anchor >= 0 && rows[anchor].id !== from && rows[anchor].lid !== from) anchor--;
    if (anchor < 0) throw Error("no message with that id in this chat");
  } else {
    const unread = rows.findIndex(m => m.unread);
    if (unread >= 0 && unread < rows.length - limit) {
      anchor = unread;
      offset = -Math.floor(limit / 2);
    }
  }
  const end = Math.min(rows.length, anchor - offset + 1);
  const start = Math.max(0, end - limit);
  view.messages = rows.slice(start, end);
  if (start > 0) view.older = true;
  if (end < rows.length) view.newer = true;
}
