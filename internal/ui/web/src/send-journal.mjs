// Android's explicit send gestures survive process death. This records exact
// API requests, not delivery claims; only a successful native admission clears
// an entry. Reading never retries or grants authority.
const endpoints = new Set(["/api/send", "/api/dm/send", "/api/dm/agent/ask", "/api/act", "/api/request/followup"]);
const key = workspace => "agentnet.android.send-journal.v1." + workspace;
const clone = value => JSON.parse(JSON.stringify(value));
function valid(entry) {
  return entry && /^[0-9a-f]{32}$/.test(entry.id) && typeof entry.conversation === "string" &&
    endpoints.has(entry.endpoint) && entry.request && typeof entry.request === "object" && !Array.isArray(entry.request) &&
    (entry.endpoint === "/api/act" ? entry.request.do === "reply" && entry.request.send_id === entry.id : entry.request.id === entry.id);
}
export function readPending(storage, workspace) {
  const value = JSON.parse(storage.getItem(key(workspace)) || "[]");
  if (!Array.isArray(value) || value.some(e => !valid(e)) || new Set(value.map(e => e.id)).size !== value.length)
    throw new Error("The saved send journal is damaged. Nothing was retried.");
  return clone(value);
}
// Comic's own change notice: listeners in this package, not page events.
const changed = new Set();
export function onJournalChange(fn) { changed.add(fn); return () => { changed.delete(fn); }; }
function write(storage, workspace, entries) {
  storage.setItem(key(workspace), JSON.stringify(entries));
  notifyJournal();
}
function notifyJournal() {
  // A listener's failure is its own: the journal is already written.
  for (const fn of [...changed]) { try { fn(); } catch (_) { /* the listener's own */ } }
}
export function saveBatch(storage, workspace, entries) {
  const pending = readPending(storage, workspace), added=[];
  for (const original of entries) {
    const entry = clone(original);
    if (!valid(entry)) throw new Error("Cannot save an incomplete send request.");
    const existing = pending.find(e => e.id === entry.id);
    if (existing) {
      if (existing.endpoint !== entry.endpoint || existing.conversation !== entry.conversation || JSON.stringify(existing.request) !== JSON.stringify(entry.request))
        throw new Error("This send ID already belongs to a different request.");
    } else {pending.push(entry);added.push(entry.id);}
  }
  // One synchronous write freezes every target before any target is submitted.
  write(storage, workspace, pending);
  return added; // only these new records belong to an aborted preparation
}

// Only a live, unsubmitted ordinary chat send may change. Compare the whole
// request before touching storage. Never rewrite a retry or change a target.
export function amendWaiting(storage, workspace, entry, change) {
  const pending = readPending(storage, workspace), saved = pending.find(e => e.id === entry.id);
  if (!saved || saved.error !== undefined || saved.endpoint !== "/api/dm/send" ||
      saved.endpoint !== entry.endpoint || saved.conversation !== entry.conversation ||
      JSON.stringify(saved.request) !== JSON.stringify(entry.request))
    throw Error("This saved message changed. Review it in Saved messages.");
  const {preview_file, ...request} = saved.request;
  const unused = preview_file ? [preview_file] : [];
  if (change.action === "delete") {
    write(storage, workspace, pending.filter(e => e !== saved));
    return unused.concat(request.files || []);
  }
  if (change.action !== "edit" || typeof change.text !== "string") throw Error("Missing message edit.");
  saved.request = {...request, body: change.text};
  write(storage, workspace, pending);
  entry.request = saved.request;
  return unused;
}
// A link preview found after Send joins its batch's requests in one write,
// before any of them is submitted, so each submit still matches its record.
// Answers and device sends take no preview; a request that already failed or
// already carries one is never changed.
const previewEndpoints = new Set(["/api/dm/send", "/api/dm/agent/ask", "/api/request/followup"]);
export function attachPreviews(storage, workspace, stages) {
  const pending = readPending(storage, workspace), ids = Object.keys(stages);
  for (const id of ids) {
    const e = pending.find(x => x.id === id);
    if (!e || e.error !== undefined || e.request.preview_file !== undefined || !previewEndpoints.has(e.endpoint) || typeof stages[id] !== "string" || !stages[id])
      throw new Error("Cannot add a preview to this saved send.");
  }
  write(storage, workspace, pending.map(e => ids.includes(e.id) ? { ...e, request: { ...e.request, preview_file: stages[e.id] } } : e));
}
export function acknowledge(storage, workspace, id) {
  write(storage, workspace, readPending(storage, workspace).filter(e => e.id !== id));
}
export function recordFailure(storage, workspace, id, error) {
  write(storage, workspace, readPending(storage, workspace).map(e => e.id === id ? { ...e, error: String(error) } : e));
}

// Original editor context is not a Retry request. Keep it separately so native
// admission can acknowledge the request without losing a cancellable draft.
// Revision tombstones remain readable by older Comic versions (text is still
// text); older writes invalidate recovery rather than resurrecting old input.
const revisionField = "__an_draft_revision";
// Each record write gets its own token, never supplied by callers: a
// restoration binds to that exact write, so rewriting the same revision and
// content later never brings it back.
const writeField = "__an_draft_write";
// quote (MEL-905) is the selected fragment of replyTo: {to, at, len, text}.
const draftFields = ["text", "replyTo", "agent", "topic", "newTopic", "plainReply", "mediaMode", "quote"];
const scalarDraft = draft => Object.fromEntries(draftFields.filter(k => draft[k] !== undefined && (k !== "quote" || !!draft.quote)).map(k => [k, k === "quote" ? {to: draft.quote.to, at: draft.quote.at, len: draft.quote.len, text: draft.quote.text} : draft[k]]));
const count = n => Number.isInteger(n) && n >= 0;
const validQuote = q => q === undefined || !!q && typeof q === "object" && !Array.isArray(q) && typeof q.to === "string" && typeof q.text === "string" && count(q.at) && count(q.len);
const validDraft = d => d && typeof d === "object" && !Array.isArray(d) && typeof d.text === "string" && validQuote(d.quote) &&
  ["replyTo","agent","topic","mediaMode"].every(k => d[k] === undefined || typeof d[k] === "string") &&
  ["newTopic","plainReply"].every(k => d[k] === undefined || typeof d[k] === "boolean");
const ownerFields = ["workspace","handle","endpoint","realm","address","fingerprint"];
const validOwner = o => o && ownerFields.every(k => typeof o[k] === "string") && !!o.workspace && !!o.address && !!o.fingerprint;
// Native mount handles rotate on a core restart. A fresh renderer can read its
// same verified membership's saved text; in-flight callbacks still fence the
// exact current handle in Store. This never grants a transport capability.
// A first visit opens, and saves, before its server has stated a realm: the same
// workspace once the realm is known. A known realm never matches another or none.
export const sameRealm = (before,now) => !before || before===now;
const sameOwner = (saved,now) => validOwner(saved) && validOwner(now) &&
  ownerFields.every(k => k==="handle" || (k==="realm" ? sameRealm(saved.realm,now.realm) : saved[k]===now[k]));
const token = () => crypto.randomUUID().replaceAll("-", "");

export function savedSendDrafts(storage, draftsKey) {
  const pendingPrefix = draftsKey + ".send-recovery.v1.";
  // Each conversation's draft is its own record, so a write to one chat can never
  // replace another's. The ordinary map at draftsKey is what older versions read:
  // it is rebuilt from these records after every write here, and rebuilt again
  // if another window's stale whole-map write lands in between.
  const recordPrefix = draftsKey + ".draft.v1.";
  const recordKey = conv => recordPrefix + conv;
  const restoredKey = conv => draftsKey + ".restored.v1." + conv;
  // A record that adopting an older version's map would remove is first kept
  // here, under its own revision: the composer follows the older version (its
  // edits and erasures win, nothing comes back by itself), and the replaced text
  // stays recoverable in Saved messages. Storage cannot always tell an older tab
  // that never knew this draft from a real rollback that erased it.
  const replacedPrefix = draftsKey + ".replaced.v1.";
  const nonEmpty = d => !!(d.text || d.replyTo || d.agent || d.topic || d.newTopic || d.mediaMode);
  // True when the record may go (kept, or nothing to lose); false for a damaged
  // record, which stays for repair. Throws when storage refuses the copy.
  const keepReplaced = (conv, olderRaw) => {
    let r; try { r = ownRecord(conv); } catch { return false; }
    if (!r) return true;
    const d = scalarDraft(r.draft);
    if (!nonEmpty(d) || olderRaw !== undefined && JSON.stringify(scalarDraft(olderRaw)) === JSON.stringify(d)) return true; // nothing lost
    const text = JSON.stringify(d);
    for (const k of keysWith(replacedPrefix + conv + ".")) { try { if (JSON.stringify(JSON.parse(storage.getItem(replacedPrefix + conv + "." + k)).draft) === text) return true; } catch { /* a damaged copy is not a match */ } }
    storage.setItem(replacedPrefix + conv + "." + r.revision, JSON.stringify({version: 1, conversation: conv, draft: d, revision: r.revision}));
    notifyJournal();
    return true;
  };
  const pendingKey = id => pendingPrefix + id;
  const keysWith = prefix => {
    const out=[];
    for(let i=0;i<storage.length;i++){const k=storage.key(i);if(k?.startsWith(prefix))out.push(k.slice(prefix.length));}
    return out;
  };
  const legacyRevision = raw => "legacy:"+JSON.stringify(raw ?? null);
  // An older version rewrites the whole map from its own memory, without
  // revisions, and drops empty drafts. When it wrote last, the map speaks for
  // every conversation: its edits and its deletions win over records it never
  // knew. A map nobody has written yet says nothing.
  // An older version still open in another tab rewrites the map from what it
  // loaded long ago; while it is seen, this page's records stay authoritative
  // and none is removed (its edits to chats with records are not adopted).
  // The sighting is also kept in storage, bound to the exact map text seen, so a
  // reload while that older write is still the last one keeps the same rule.
  let olderLive = false;
  const olderKey = draftsKey + ".older-seen.v1";
  // Bind the sighting and all per-chat choices to the same map text.
  // A mirror round takes a fresh snapshot even if the previous one just ran.
  const map = () => {
    const raw = storage.getItem(draftsKey), values = JSON.parse(raw || "{}");
    if (!values || typeof values !== "object" || Array.isArray(values)) throw Error("Saved drafts are damaged. Your current draft was kept.");
    let seen = olderLive;
    if (!seen && raw !== null) try { seen = storage.getItem(olderKey) === raw; } catch { /* no sighting */ }
    const legacy = raw !== null && !Object.values(values).some(v => typeof v?.[revisionField] === "string");
    return {raw, values, seen, legacy, older: legacy && !seen};
  };
  const ownRecord = conv => {
    const raw=storage.getItem(recordKey(conv));
    if(raw===null)return;
    let r;try{r=JSON.parse(raw);}catch{throw Error("This saved draft is damaged. It was not replaced.");}
    if(!validDraft(r) || typeof r[revisionField]!=="string")throw Error("This saved draft is damaged. It was not replaced.");
    return {draft:scalarDraft(r),revision:r[revisionField],write:typeof r[writeField]==="string"?r[writeField]:undefined};
  };
  const recordSpeaks = (conv,{values,seen,older}) => {
    const raw=values[conv];
    if(seen && storage.getItem(recordKey(conv))!==null)return true;
    return typeof raw?.[revisionField]==="string" || raw===undefined && !older;
  };
  const base = (conv, snapshot) => {
    const raw = snapshot.values[conv];
    if (raw !== undefined && !validDraft(raw)) throw Error("This saved draft is damaged. It was not replaced.");
    if (recordSpeaks(conv,snapshot)) {
      const r=ownRecord(conv);if(r)return r;
      // This version's map entry without its record is an undone write, never a draft.
      // Entries adopted from an older version carry a "legacy:" revision instead.
      if(raw!==undefined && !raw[revisionField].startsWith("legacy:"))return {draft:{text:""},revision:legacyRevision(undefined)};
    }
    return {draft:raw ? scalarDraft(raw) : {text:""}, revision:raw?.[revisionField] || legacyRevision(raw)};
  };
  // A restoration applies only while the record still holds the revision the
  // send cleared it to. Any newer edit or erase, in any window, wins.
  const restoredOver = (conv,current,owner) => {
    const raw=storage.getItem(restoredKey(conv));
    if(!raw)return;
    let r;try{r=JSON.parse(raw);}catch{return;}
    if(r?.version===1 && r.conversation===conv && (!owner || sameOwner(r.owner,owner)) && validDraft(r.draft) &&
      r.expected===current.revision && r.cleared===JSON.stringify(scalarDraft(current.draft)) && typeof r.write==="string" && r.write===current.write && typeof r.revision==="string") return {draft:scalarDraft(r.draft),revision:r.revision};
  };
  const effective = (conv,snapshot,owner) => {const current=base(conv,snapshot);return restoredOver(conv,current,owner) || current;};
  // Rebuild the older versions' map from the records. Each round reads storage
  // afresh, so a whole-map write from another window that landed meanwhile is
  // repaired on the next round instead of standing. The last step is always a
  // check, never a write: if the map still disagrees, this call fails.
  // `own` is the conversation this call just wrote: its record speaks for it.
  const rounds = 8;
  const project = (own,pending) => {
    for(let round=0;round<=rounds;round++){
      const snapshot=map(), {values,older,seen}=snapshot, next={};
      for(const conv of new Set([...Object.keys(values),...keysWith(recordPrefix),...(pending?[own]:[])])){
        const raw=values[conv];
        if(raw!==undefined && !validDraft(raw))throw Error("This saved draft is damaged. It was not replaced.");
        let value;
        const mine=conv===own && (pending || ownRecord(conv));
        if(mine)value=restoredOver(conv,mine)||mine;
        else{
          if(!seen && !(typeof raw?.[revisionField]==="string" || raw===undefined && !older)){
            // Kept first; if that fails (quota, damage) the record stays and this call fails.
            let gone;try{gone=keepReplaced(conv,raw);}catch{throw Error("A draft an older AgentNet version replaced could not be kept. It was not removed.");}
            if(gone)storage.removeItem(recordKey(conv));
          }
          if(raw===undefined && older)continue;
          // A damaged record stays as it is for repair; it never blocks other chats.
          try{value=effective(conv,snapshot);}catch{if(raw!==undefined)next[conv]=raw;continue;}
        }
        next[conv]={...scalarDraft(value.draft),[revisionField]:value.revision};
      }
      const text=JSON.stringify(next);
      if(storage.getItem(draftsKey)===text)return;
      if(round===rounds)break;
      storage.setItem(draftsKey,text);
      // This version now wrote the map: an earlier sighting no longer describes it.
      if(storage.getItem(olderKey)!==null)try{storage.removeItem(olderKey);}catch{ /* bound to old text; inert */ }
      if(pending)return; // one commit ahead of the record; the caller checks after it
    }
    throw Error("Drafts kept changing in another window. Older versions may show an earlier copy.");
  };
  // Nothing written here is ever undone. Each operation commits first the side
  // where text cannot be lost by a crash or refusal before the second commit:
  // a write commits its record first (the map, read by older versions, still
  // holds the earlier text; a send's original is kept separately); a
  // restoration commits the map first (the record still holds the cleared
  // revision and the original stays kept until released).
  const repair = own => {try{project(own);}catch{ /* reported by the caller's error */ }};
  // The map is only a mirror: rebuild it once more before reporting it unverified.
  const mirror = own => {try{project(own);}catch(e){try{project(own);}catch{throw Error("This draft is saved here, but older versions may still show an earlier copy. "+e.message);}}};
  // Typing saves its record at once; the mirror, which reads every saved draft,
  // follows when it pauses (write's `later`), or at flush or leaving the page.
  let due;
  const cancelDue = () => {
    if(!due)return;
    clearTimeout(due.timer);
    globalThis.removeEventListener?.("pagehide",flush);globalThis.document?.removeEventListener("visibilitychange",hidden);
    const was=due;due=undefined;return was;
  };
  const flush = () => {const was=cancelDue();if(was)try{mirror(was.conv);}catch(e){was.later(e);}};
  const hidden = () => {if(document.visibilityState==="hidden")flush();};
  const mirrorLater = (conv,later) => {
    cancelDue();
    due={conv,later,timer:setTimeout(flush,250)};
    globalThis.addEventListener?.("pagehide",flush);globalThis.document?.addEventListener("visibilitychange",hidden);
  };
  const validRecord = r => r && r.version===1 && /^[a-f0-9]{32}$/.test(r.id) && typeof r.conversation==="string" &&
    validOwner(r.owner) && validDraft(r.draft) && Object.keys(r.draft).every(k=>draftFields.includes(k)) && typeof r.revision==="string" && typeof r.hadFiles==="boolean";
  const pending = id => {
    const raw=storage.getItem(pendingKey(id));
    if(raw===null)return;
    let r;try{r=JSON.parse(raw);}catch{throw Error("Original send recovery is damaged. The message was kept.");}
    if(!validRecord(r)||r.id!==id)throw Error("Original send recovery is unsupported or damaged. The message was kept.");
    return r;
  };
  // Without an owner (a cold load, before identity is known) a restoration applies as it
  // already does in the older versions' map; with one, it must be that owner's.
  const read = (conv,owner) => effective(conv,map(),owner);
  return {
    read,
    absentRevision: legacyRevision(undefined),
    all(owner) {
      const snapshot=map(), convs=new Set(Object.keys(snapshot.values));
      if(!snapshot.older)for(const conv of keysWith(recordPrefix))convs.add(conv);
      return Object.fromEntries([...convs].map(conv=>[conv,effective(conv,snapshot,owner)]));
    },
    // `later` (told of a mirror that failed then) lets the mirror wait.
    write(conv,draft,revision=token(),later) {
      if(!validDraft(draft))throw Error("Cannot save an incomplete draft.");
      if(due && due.conv!==conv)flush();
      let snapshot=map(); // a damaged map is kept, never replaced
      // An older version wrote the map last: adopt its edits and deletions into
      // the map first, so this record can never later look superseded by them.
      if(snapshot.older){project();snapshot=map();}
      storage.setItem(recordKey(conv),JSON.stringify({...scalarDraft(draft),[revisionField]:revision,[writeField]:token()}));
      // Only a map already holding this chat's revision leaves its record in
      // charge; before that it must learn of the record now.
      if(later && typeof snapshot.values[conv]?.[revisionField]==="string")mirrorLater(conv,later);
      else{cancelDue();mirror(conv);}
      // A restoration bound to an earlier revision stays inert; it is never removed here.
      return revision;
    },
    prepare(id,conv,owner,draft,revision) {
      if(!validOwner(owner))throw Error("Your current workspace identity is unavailable. The draft was kept.");
      const r={version:1,id,conversation:conv,owner:{...owner},draft:scalarDraft(draft),revision,hadFiles:!!draft.files?.length};
      if(!validRecord(r))throw Error("Cannot retain an incomplete original draft.");
      const old=pending(id);
      if(old){
        if(old.conversation!==conv || !sameOwner(old.owner,owner) || JSON.stringify(old.draft)!==JSON.stringify(r.draft))
          throw Error("This send ID already belongs to another original draft.");
        return old;
      }
      storage.setItem(pendingKey(id),JSON.stringify(r));
      notifyJournal();
      return r;
    },
    pending(id,conv,owner) {
      const r=pending(id);
      if(!r)return;
      if(r.conversation!==conv || !sameOwner(r.owner,owner))throw Error("Original draft belongs to another conversation or identity. The message was kept.");
      return clone(r);
    },
    entries(owner,views) {
      const entries = keysWith(pendingPrefix).flatMap(id=>{
        try { const r=pending(id); return sameOwner(r.owner,owner) ? [r] : []; }
        catch { return []; }
      });
      if (!views || !entries.length) return entries;
      // Only index retained IDs. A long loaded chat then takes one pass and
      // cannot hide a matching ID in a different chat or erase the original.
      const unseen = new Map(entries.map(r=>[r.id,r.conversation]));
      for (const conv of new Set(unseen.values())) {
        for (const {id,lid} of views[conv]?.messages || []) {
          if (unseen.get(id) === conv) unseen.delete(id);
          if (lid && unseen.get(lid) === conv) unseen.delete(lid);
        }
      }
      return entries.filter(r=>unseen.has(r.id));
    },
    restore(id,conv,owner) {
      const r=this.pending(id,conv,owner);
      if(!r || !r.revision || read(conv,owner).revision!==r.revision)return;
      // The record is never overwritten here. A newer write in another window
      // wins even if it races this one: the restoration applies only while its
      // expected revision still matches. The map shows it to older versions.
      // Bound to the exact cleared revision AND its content, so a later write
      // reusing that revision with other content never brings this back.
      let now=read(conv,owner);
      // A base read from an older version's map has no write of its own: save
      // that same content as a record first, so the restoration binds to it.
      if(!now.write){this.write(conv,now.draft,now.revision);now=read(conv,owner);if(now.revision!==r.revision||!now.write)return;}
      const cleared=JSON.stringify(scalarDraft(now.draft));
      const overlay={version:1,conversation:conv,owner:{...owner},draft:r.draft,expected:r.revision,cleared,write:now.write,revision:token()};
      project(conv,{draft:scalarDraft(r.draft),revision:overlay.revision});
      try{storage.setItem(restoredKey(conv),JSON.stringify(overlay));}catch(e){repair(conv);throw e;}
      mirror(conv);
      const current=read(conv,owner);
      return current.revision===overlay.revision ? current : undefined;
    },
    release(id,conv,owner) {
      if (!this.pending(id,conv,owner)) return;
      storage.removeItem(pendingKey(id));
      notifyJournal();
    },
    // Drafts an older version replaced here, kept for Saved messages.
    replaced() {
      return keysWith(replacedPrefix).flatMap(k => {
        try { const r = JSON.parse(storage.getItem(replacedPrefix + k));
          return r?.version === 1 && typeof r.conversation === "string" && k === r.conversation + "." + r.revision && validDraft(r.draft) && typeof r.revision === "string" ? [{conversation: r.conversation, revision: r.revision, draft: scalarDraft(r.draft)}] : []; }
        catch { return []; }
      });
    },
    releaseReplaced(conv, revision) { storage.removeItem(replacedPrefix + conv + "." + revision); notifyJournal(); },
    nextRevision:token,
    flush,
    // Called for another tab's storage change: true once an older version's
    // whole-map write is seen while this page runs.
    olderWriterSeen() {
      // This page holds the one-window lock, so any map write another tab reports
      // without revisions, an empty one included, is an older version's.
      try{const {raw,legacy}=map();
        if(legacy){olderLive=true;try{storage.setItem(olderKey,raw);}catch{ /* this page still knows */ }}
      }catch{ /* a damaged map is reported by reads */ }
      return olderLive;
    },
    isStorageKey(key) {return key===draftsKey || key?.startsWith(pendingPrefix) || key?.startsWith(recordPrefix) || key?.startsWith(draftsKey+".restored.v1.");},
  };
}
