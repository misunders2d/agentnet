                                     
                                                  

                                  
                                              
                                                                         
                                                           
                        
                               
 

export function scheduleReason(s                                                                                                                                                                        ) {
  if (!s.supported) return "Scheduled sending is unavailable on this host.";
  if (!s.conv || !s.ordinary || s.followup) return "Only a new message in a chat can be scheduled; answers and follow-ups cannot.";
  if (s.frozen) return "Sending is paused in this chat.";
  if (s.visitor) return "Visitors cannot schedule messages here.";
  if (s.gone) return s.gone;
  if (s.missing) return "The selected topic or reply is unavailable. Your draft is kept.";
  return s.fileReason || "";
}

export function localScheduleTime(date = new Date(Date.now() + 3600000)) {
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0,16);
}
// Keep the local wall-clock parts explicit; do not normalize a mistyped day or
// a DST gap into a different send time without the sender noticing.
export function scheduleSummary(local        ) {
  const date = new Date(local);
  if (!Number.isFinite(date.getTime()) || !/(Z|[+-]\d\d:\d\d)$/.test(local) && localScheduleTime(date) !== local) return "Choose a valid local date and time.";
  return date.toLocaleString([], {dateStyle:"medium",timeStyle:"short"}) + " · UTC" +
    (date.getTimezoneOffset() <= 0 ? "+" : "−") +
    String(Math.floor(Math.abs(date.getTimezoneOffset()) / 60)).padStart(2,"0") + ":" +
    String(Math.abs(date.getTimezoneOffset()) % 60).padStart(2,"0");
}
export function scheduleDue(local        , now = Date.now()) {
  const time = new Date(local).getTime();
  if (!Number.isFinite(time) || time <= now || !/(Z|[+-]\d\d:\d\d)$/.test(local) && localScheduleTime(new Date(time)) !== local) throw Error("Choose a valid date and time in the future.");
  return new Date(time).toISOString();
}
// A message that opens a topic names it from the start, so what is reviewed is what is sent.
export const scheduleTopic = (draft       , newID              )        => draft.newTopic ? {...draft,topic:newID()} : draft;
const sameTopic = (a       , b       ) => !!a.newTopic === !!b.newTopic && (!!a.newTopic || (a.topic || "") === (b.topic || ""));
// asks are the tagged agents: each gets its own copy of the question, as Send gives it.
export function captureSchedule(id        , conv        , body        , draft       , due        , timezone        , audience                     , asks                    = [], newID               = () => "")                  {
  scheduleDue(due);
  if (!body.trim() && !draft.files?.length) throw Error("Write a message or choose a file first.");
  const approved = Object.freeze({...audience, persons:Object.freeze([...(audience.persons || [])]), pids:Object.freeze([...(audience.pids || [])])})                                  ;
  const files = Object.freeze((draft.files || []).map(f => Object.freeze({...f})))                           ;
  const captured = Object.freeze({...draft, files});
  const group = asks.length > 1 ? {send_group:newID()} : {};
  const payloads = Object.freeze((asks.length ? asks : [""]).map((pid,i) => Object.freeze({id:i ? newID() : id,conv,body,topic:draft.topic || "",reply_to:draft.replyTo,quote:draft.replyTo,due,timezone,audience:approved,
    ...(pid ? {ask_pid:pid,kind:"question",...group} : {})})));
  return Object.freeze({payload:payloads[0] ,payloads,draft:captured,files});
}

// Staging handles are single-use even when POST refuses or its response is lost.
// Keep actual Files and restage them for every same-ID confirmation. Browser
// hosts use in-process handles, as in the existing ordinary Composer send.
export async function submitSchedule(api                                                                                               , attempt                 ) {
  const saved = copies.get(attempt) || new Set        (); copies.set(attempt,saved);
  let first                             ;
  try { for (const payload of attempt.payloads || [attempt.payload]) { const row = await submitOne(api,attempt,payload); saved.add(row.id); first ||= row; } }
  catch (e) {
    // One agent's copy was refused: the others' are taken back, so a changed
    // save starts clean. Until each is really cancelled, the save is not refused.
    if (saved.size && scheduleRefused(e)) {
      const gone = await Promise.all([...saved].map(id => takeBack(api,id).catch(() => false)));
      if (!gone.every(Boolean)) throw Object.assign(Error("Some copies were saved."),{code:"scheduled_partial"});
    }
    throw e;
  }
  return first ;
}
// The copies each attempt has saved, its earlier tries included.
const copies = new WeakMap                             ();
// A cancelled copy can still be sent until the server has let go of it.
async function takeBack(api                                                , id        ) {
  if (!api.cancelSchedule || !api.schedule) return false;
  let row = await api.schedule(id);
  if (row.state !== "cancelled") row = await api.cancelSchedule(id,row.rev);
  for (let i = 0; i < 10 && row.sync === "cancelling"; i++) { await new Promise(done => setTimeout(done,300)); row = await api.schedule(id); }
  return row.state === "cancelled" && row.sync !== "cancelling";
}
async function submitOne(api                                              , attempt                 , payload                           ) {
  const staged            = [];
  try { for (const f of attempt.files) staged.push(await api.stage(f.file)); }
  catch (e) {
    const ids = staged.filter((s)              => typeof s === "string");
    if (ids.length) await api.discard(ids).catch(() => {});
    throw e;
  }
  const row = await api.createSchedule({...payload, ...(staged.length ? {files:staged            } : {})});
  if (row.id !== payload.id) throw Error("The saved schedule could not be confirmed.");
  if (row.state === "cancelled") throw Error("The scheduled message changed; review it again.");
  return row;
}

// Where a waiting message is, in the person's words. The server sends what it
// holds with every device off; until it has a change, the earlier version counts.
export const scheduleHeld = "The server sends it on time, even if your devices are off.";
export const scheduleNote = "Messages saved to the server go out on time, even if your devices are off.";
export function scheduleWaiting(row                                        ) {
  return row.sync === "cancelling" || row.state !== "sent" && row.state !== "cancelled";
}
export function scheduleStanding(row                                                , now = Date.now()) {
  if (row.sync === "cancelling") return {label:"Cancelling…",detail:"Not cancelled yet: it can still be sent until this device is online."};
  if (row.state !== "pending") return {label:"",detail:""};
  switch (row.sync) {
  case "server": return {label:Date.parse(row.due) <= now + 2000 ? "Sending…" : "",detail:scheduleHeld};
  case "saving": return {label:"Not saved to the server yet",detail:"Keep this device online until it is saved. An earlier version can still be sent."};
  case "device": return {label:"Only on this device",detail:"The server does not have it yet. This device must be on and online to send it."};
  }
  return {label:"",detail:""};
}

// Invoke the existing clearSent guard only for the captured topic and actual
// unchanged File objects. Its text/reply guards preserve edits made meanwhile.
export function unchangedScheduledFiles(current       , attempt                 ) {
  if (!sameTopic(current, attempt.draft)) return null;
  return attempt.files.filter(f => current.files?.some(now => now.key === f.key && now.file === f.file));
}
export function scheduleEdit(row                 , body        , due        , timezone        , removeFiles         , audience                      )                  {
  scheduleDue(due);
  if (!body.trim() && (removeFiles || !row.files?.length)) throw Error("Include a message or keep an attachment.");
  return {id:row.id,rev:row.rev,conv:row.conv,topic:row.topic,body,reply_to:row.reply_to,quote:row.quote,due,timezone,
    ...(removeFiles ? {files:[]} : {}), ...(audience ? {audience} : {})};
}
export function scheduleRefused(error         ) {
  const e = error                                  ;
  return ["scheduled_id_conflict","scheduled_stale","scheduled_audience"].includes(e?.code || "") ||
    /^(The scheduled message (ID already names different content|changed; review it again|is unavailable or could not be saved)|The approved audience)/i.test(e?.message || "");
}

// What a save that did not succeed leaves the person with.
export function scheduleSaveNote(error         ) {
  if (scheduleRefused(error)) return "Save refused. Your draft is kept. Review the chat, audience, time and attachments before a changed save.";
  if ((error                     )?.code === "scheduled_partial") return "Not every agent’s copy could be saved, and one already saved may still be sent. Check it in the Outbox, then retry this save or forget it. Your draft is kept.";
  return "Save not confirmed. Retry this original same-ID save; it may already be scheduled.";
}
// Nothing changed since a refused save: the same one would be refused again.
export function sameSchedule(attempt                             , body        , draft       , asks                   , due        , audience                            ) {
  return !!attempt && attempt.payload.body===body && attempt.draft.text===draft.text && sameTopic(attempt.draft,draft) && attempt.payload.reply_to===draft.replyTo && localScheduleTime(new Date(attempt.payload.due))===due &&
    (attempt.payloads || [attempt.payload]).map(p=>p.ask_pid || "").join()===(asks.length ? asks.join() : "") && JSON.stringify(attempt.payload.audience)===JSON.stringify(audience) && attempt.files.length===(draft.files || []).length && attempt.files.every((f,i)=>f.file===draft.files?.[i].file);
}
export function clearScheduledDraft(current       , attempt                 )        {
  const unchanged=unchangedScheduledFiles(current,attempt);
  if(unchanged===null)return current;
  const keys=new Set(unchanged.map(f=>f.key));
  const next={...current,files:(current.files || []).filter(f=>!keys.has(f.key))};
  if(current.text===attempt.draft.text){next.text="";if(current.agent===attempt.draft.agent)next.agent=undefined;if(attempt.draft.newTopic)next.newTopic=false;}
  // The same reply and quote (MEL-905); a newer selection on that message stays.
  if(current.replyTo===attempt.draft.replyTo&&JSON.stringify(current.quote||null)===JSON.stringify(attempt.draft.quote||null)){next.replyTo=undefined;next.quote=undefined;}
  return next;
}
