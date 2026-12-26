import { maskSpoilers } from "../linkText";
import { replyText, shownWithoutMarker, withQuoteOf } from "../reply-quote.mjs";
import { joinMedia, mediaWords, splitMedia } from "./media-text.mjs";
import { MediaDraft } from "./PackMedia";
import { useEffect, useRef, useState } from "react";
import { IconChevronDown, IconClock, IconPaperclip, IconPencil, IconX } from "@tabler/icons-react";
import type { T } from "../api";
import { useAgentNames, useApp } from "../context";
import { useRetainedText } from "../retained-text";
import { useStore, type Draft } from "../store";
import { scheduleSaveIDs, type ScheduleSave } from "../schedule-saves";
import { agentName, dueText, participants, plain } from "../model";
import { Button } from "../ui/Button";
import { Sheet } from "../ui/Sheet";
import { Empty, SearchBox, chatName, foldLine, rowMeta, rowText, rowTitle, searchInput } from "./Outbox.parts";
import { sendID } from "../optimistic.mjs";
import { captureSchedule, localScheduleTime, scheduleDue, scheduleEdit, scheduleHeld, scheduleNote, scheduleRefused, scheduleSaveNote, scheduleStanding, scheduleSummary, scheduleTopic, scheduleWaiting, sameSchedule, submitSchedule, type ScheduleAttempt } from "./Composer.schedule-model";

export type SchedulePane = "create" | "list" | null;
type Snapshot = {draft: Draft; body: string; asks?: string[]}; // asks: the tagged agents
const input = "mt-1 block min-h-11 w-full min-w-0 rounded-xl font-normal stroke bg-surface p-3 text-[16px] outline-none focus-visible:outline-3 focus-visible:outline-agent-ink";
const states: Record<string,string> = {pending:"Pending",dispatching:"Preparing to send",sent:"Queued to send",cancelled:"Cancelled",needs_review:"Needs review"};
// The device's own safe words for why it stopped (MEL-908); older rows have none.
const reviewReason = (row: T.ScheduledSend) => row.detail || "The chat, audience or attachments need review before sending.";
const mutable = (row: T.ScheduledSend) => row.state === "pending" || row.state === "needs_review";
const when = (due: string) => {const s=dueText(due);return s.charAt(0).toUpperCase()+s.slice(1);};
// A message as it reads: no mention, quote or media markup.
const shownBody = (body: string) => maskSpoilers(mediaWords(shownWithoutMarker(plain(body))));
const timezone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";

// Keep a rejected edit beside its Save button even in a long list.
const revealEditError = (node: HTMLParagraphElement | null) => node?.scrollIntoView({block:"nearest",behavior:"instant"});

export function ScheduleDialogs({pane,onPane:setPane,conv,dm,capture,reason,page=false,reviewOnly=false}: {
  pane: SchedulePane; onPane:(pane:SchedulePane)=>void; conv:string; dm?:T.DMThread;
  capture:()=>Snapshot; reason:string; page?:boolean; reviewOnly?:boolean;
}) {
  // Its sheet closes a moment after "Scheduled messages" leaves for Outbox, and must not take the cursor back from there.
  const left = useRef(false), onPane = (next:SchedulePane) => {left.current=next==="list"&&!reviewOnly;setPane(next);};
  const store = useApp(), revision = useStore(store,s=>s.contentRevision), overview = useStore(store,s=>s.overview);
  const tab = useStore(store,s=>s.tab), showing = !page || tab === "outbox";
  const [snapshot,setSnapshot] = useState<Snapshot | null>(null), [due,setDue] = useState(localScheduleTime);
  const [audience,setAudience] = useState<T.ScheduledAudience | null>(null);
  const slot=useStore(store,s=>s.scheduleSaves[conv]);
  const blocked=!!slot && slot.status!=="refused";
  const [notice,setNotice] = useState(""), [found,setFound] = useState<{id:string;rows:T.ScheduledSend[]} | null>(null), [forgetting,setForgetting] = useState(false);
  const [rows,setRows] = useState<T.ScheduledSend[]>([]), [selected,setSelected] = useState<T.ScheduledSend | null>(null);
  const [historyOpen,setHistoryOpen] = useState(false);
  const [editOrder,setEditOrder] = useState<string[]>([]);
  const [query,setQuery] = useState("");
  const [body,setBody,retainedBody] = useRetainedText(JSON.stringify(["schedule-edit", conv, selected?.conv, selected?.id, selected?.rev, selected?.body]), replyText(selected?.body || ""));
  const {typed:typedBody,media:bodyMedia} = splitMedia(body);
  const [editTime,setEditTime] = useState("");
  const [editError,setEditError] = useState("");
  const [removeFiles,setRemoveFiles] = useState(false), [review,setReview] = useState<T.ScheduledAudience | "checking" | null>(null), [approved,setApproved] = useState<T.ScheduledAudience | undefined>();
  // The list keeps its rows while a change reads it again: only a first read
  // or a failed one is said, and a failed one never claims an empty list.
  const [listed,setListed] = useState<"" | "active" | "all">(""), [listError,setListError] = useState(false), [again,setAgain] = useState(0);
  const [loading,setLoading] = useState(false), [busy,setBusy] = useState(false), busyRef = useRef(false);
  const [acting,setActing] = useState<Record<string,{text:string;patch:Partial<T.ScheduledSend>}>>({}), actingRef = useRef(new Set<string>());
  const epoch = useRef(0), mounted = useRef(true);
  useEffect(() => {mounted.current=true;return ()=>{mounted.current=false;epoch.current++;};},[]);

  useEffect(() => {
    if (pane !== "create" || reviewOnly) return;
    if(blocked){setSnapshot(null);setAudience(null);setLoading(false);return;}
    let current = true;
    const taken = capture(), next = {...taken,draft:scheduleTopic(taken.draft,sendID)};setSnapshot(next);setDue(localScheduleTime());setAudience(null);setNotice("");setLoading(true);
    store.api.scheduleAudience(conv,next.draft.topic || "").then(a=>{if(current)setAudience(a);},()=>{if(current)setNotice("The current audience could not be verified. Your draft is kept. Close and reopen to review it again.");}).finally(()=>{if(current)setLoading(false);});
    return ()=>{current=false;};
  },[pane,conv,store,blocked,reviewOnly]);
  useEffect(() => {setHistoryOpen(false);},[pane,conv]);
  useEffect(() => {
    if (pane !== "list") { epoch.current++;setSelected(null);setRows([]);setListed("");setListError(false);clearReview();return; }
    if (!showing) { epoch.current++;if (checking.current) clearReview();return; }
    let current = true;const request=++epoch.current;
    store.api.schedules(conv,historyOpen).then(list=>{if(current && request===epoch.current)show(list);},()=>{if(current && request===epoch.current)setListError(true);});
    return ()=>{current=false;};
  },[pane,conv,store,revision,historyOpen,showing,again]);
  // A change that came too late leaves the list like one that was made: say so.
  const unsaved = useRef(new Set<string>());
  function show(list:T.ScheduledSend[] | null) {
    // Asked again with every list until it is answered: one failed lookup must not lose the warning.
    const gone = [...unsaved.current].filter(id=>!(list || []).some(r=>r.id===id&&scheduleWaiting(r)));
    unsaved.current = new Set([...gone,...(list || []).filter(r=>r.sync==="saving"||r.sync==="cancelling").map(r=>r.id)]);
    for (const id of gone) void store.api.schedule(id).then(r=>{
      if(!mounted.current||!store.isActive()||!unsaved.current.delete(id))return;
      if(r.state==="sent"&&r.detail)setNotice(r.detail);
    },(e:unknown)=>{if((e as {status?:number} | null)?.status===404)unsaved.current.delete(id);});
    setRows(list || []);setListed(historyOpen?"all":"active");setListError(false);
  }

  const views = useStore(store,s=>s.views);
  const selectedDM = selected ? views?.[selected.conv] as T.DMThread | undefined : dm;
  const people = [overview?.person,...(overview?.people || []),...(selectedDM?.members || [])].filter((p):p is T.PersonView=>!!p && (p.state === "self" || p.state === "pinned"));
  function chatTitle(row:T.ScheduledSend) {
    return chatName(row.conv,overview,views?.[row.conv]) || "Chat "+row.conv.slice(0,8);
  }
  function audienceText(a: T.ScheduledAudience) {
    const persons = (a.persons || []).map(id=>people.find(p=>p.person===id)?.label || "Verified participant ("+id.slice(0,8)+")");
    const pids = (a.pids || []).map(id=>{const guest=selectedDM?.guests?.find(g=>g.pid===id), agent=selectedDM?.agents?.some(g=>g.pid===id);return guest?.host.label || (agent ? agentText(id,selectedDM?.id) : "Invited participant ("+id.slice(0,8)+")");});
    return [...persons,...pids].join(", ") || "No recipients";
  }
  const names = useAgentNames();
  function agentText(pid: string, chat = conv) {
    const room = (chat ? views?.[chat] as T.DMThread | undefined : undefined) || selectedDM || null;
    const here = participants(room,overview,names).find(p=>p.pid===pid)?.name;
    if (here) return here;
    const left = room?.agents?.find(a=>a.pid===pid); // dismissed since: still that person's agent
    if (left) return agentName(left.agent_id,names,left.host,overview?.person);
    for (const p of [overview?.person,...(overview?.people || [])]) for (const a of p?.agents || []) if (a.dms?.some(d=>d.pid===pid)) return agentName(a.agent_id,names,p,overview?.person);
    return "an agent";
  }
  async function refresh() { if(page&&store.get().tab!=="outbox")return;const request=++epoch.current;const list=await store.api.schedules(conv,historyOpen);if(mounted.current&&store.isActive()&&request===epoch.current)show(list); }
  async function save(attempt: ScheduleAttempt) {
    if (busyRef.current) return;
    try {store.beginScheduleSave(conv,attempt);}catch {setNotice("Resolve the original unconfirmed save before starting another schedule.");return;}
    busyRef.current=true;setBusy(true);setNotice("");
    try {
      await submitSchedule(store.api,attempt);
      store.settleScheduleSave(conv,attempt.payload.id!,"confirmed");
      if(mounted.current&&store.isActive()){onPane(null);if(store.get().overview?.directory?.current===false)store.toast("Saved only on this device. Go online so the server can send it on time.");else store.toast("Scheduled for "+dueText(attempt.payload.due)+" · Outbox → Scheduled", "ok");}
    } catch (error) {
      const refused=scheduleRefused(error);
      store.settleScheduleSave(conv,attempt.payload.id!,refused?"refused":"uncertain",scheduleSaveNote(error));
    } finally { busyRef.current=false;setBusy(false); }
  }
  function start() {
    if (!snapshot || !audience || reason || blocked || busyRef.current) return;
    try { void save(captureSchedule(sendID(),conv,snapshot.body,snapshot.draft,scheduleDue(due),timezone(),audience,snapshot.asks,sendID)); }
    catch {setNotice("Choose a future time and include a message or file. Your draft is kept.");}
  }
  async function lookup(p: ScheduleSave) {
    if(busyRef.current)return;busyRef.current=true;setBusy(true);setFound(null);
    try {
      const ids=scheduleSaveIDs(p),rows=(await Promise.all(ids.map(id=>store.api.schedule(id).catch(()=>null)))).filter(row=>row!==null);
      if(!rows.length||rows.some(row=>!ids.includes(row.id)||row.conv!==conv))throw Error("Saved state did not match this chat.");
      store.settleScheduleSave(conv,p.id,"uncertain",rows.length<ids.length?"Found "+rows.length+" of "+ids.length+" copies, one for each agent. The others could not be confirmed. Your draft is kept.":p.attempt?"Saved state found; confirm with same-ID save. The lookup alone cannot verify attachment contents and does not clear your draft.":"Saved state found. Compare it with your draft before explicitly finishing this review. Your draft is kept.");
      if(mounted.current&&store.isActive())setFound({id:p.id,rows});
    } catch {store.settleScheduleSave(conv,p.id,"uncertain","Saved state could not be confirmed. It may still be saved by an earlier request. This original intent is kept; no new ID was allocated.");}
    finally {busyRef.current=false;setBusy(false);}
  }
  function edit(row:T.ScheduledSend) {setEditError("");setEditOrder(activeRows.map(r=>r.id));setSelected(row);setEditTime(localScheduleTime(new Date(row.due)));setRemoveFiles(false);clearReview();setNotice("");}
  const checking = useRef<object | null>(null);
  function clearReview() {
    checking.current = null;
    setReview(null);
    setApproved(undefined);
  }
  async function reviewAudience(row: T.ScheduledSend) {
    if (busyRef.current || checking.current) return;
    const attempt = { row };
    checking.current = attempt;
    const current = () => checking.current === attempt && mounted.current && store.isActive();
    setNotice(""); setEditError(""); setApproved(undefined); setReview("checking");
    try {
      const fresh = await store.api.scheduleAudience(row.conv, row.topic);
      if (current()) setReview(fresh);
    } catch {
      if (!current()) return;
      setReview(null);
      setEditError("The current audience could not be verified. The saved audience is unchanged.");
    } finally {
      if (checking.current === attempt) checking.current = null;
    }
  }
  // A row's action shows at once and waits on that row alone, as tdlib applies
  // a change locally before the server answers. The refreshed list then decides.
  async function action(id:string,text:string,patch:Partial<T.ScheduledSend>,done:Partial<T.ScheduledSend>,run:()=>Promise<T.ScheduledSend | void>) {
    if(busyRef.current||actingRef.current.has(id))return;
    actingRef.current.add(id);setActing(all=>({...all,[id]:{text,patch}}));setNotice("");
    if(selected?.id===id){setSelected(null);clearReview();}
    let failed=false,unread=false;
    let result:T.ScheduledSend | void = undefined;
    // It may be sent before the next list: that one leaving is to be explained too.
    try {result=await run();unsaved.current.add(id);} catch {failed=true;}
    try {if(mounted.current&&store.isActive())await refresh();} catch {unread=true;}
    actingRef.current.delete(id);
    if(mounted.current&&store.isActive()){
      // It succeeded: an unread list must not bring the old row back.
      if(unread&&!failed)setRows(list=>list.map(r=>{
        if(r.id!==id)return r;
        if(result?.id===id)return r.rev<=result.rev?result:r;
        return {...r,...done};
      }));
      setActing(all=>{const {[id]:_done,...rest}=all;return rest;});
      if(failed)setNotice("The action was not confirmed or the revision changed. Review the refreshed list before trying again. No audience was changed automatically.");
      else if(unread)setNotice(result?.state==="needs_review"?"This message still needs review. The list could not refresh.":"Done. This list could not refresh; it catches up with the next change.");
    }
  }
  const previous = slot?.attempt;
  const same = !!snapshot && sameSchedule(previous,snapshot.body,snapshot.draft,snapshot.asks || [],due,audience);
  const localTimezone = pane ? timezone() : ""; // read only while shown: not on every keystroke
  const matches = (row:T.ScheduledSend) => !query.trim() || (chatTitle(row)+" "+shownBody(row.body)+" "+(row.files || []).map(f=>f.name).join(" ")).toLowerCase().includes(query.trim().toLowerCase());
  // Moving a keyed DOM row can still drop native input focus. Keep its place
  // while an editor is open; new pending rows append until the edit closes.
  const positions = new Map(selected ? editOrder.map((id,i)=>[id,i]) : []);
  const activeRows = rows.filter(scheduleWaiting).sort((a,b)=>(positions.get(a.id) ?? Number.MAX_SAFE_INTEGER)-(positions.get(b.id) ?? Number.MAX_SAFE_INTEGER)||a.due.localeCompare(b.due));
  const historyRows = rows.filter(row=>!scheduleWaiting(row));
  const close = () => {if(!busyRef.current){retainedBody.discard();onPane(null);setNotice("");setSelected(null);clearReview();}};

  const renderRow = (current:T.ScheduledSend) => {
    const expanded = selected?.id===current.id;
    // A push may replace the list row; an open edit keeps its captured revision.
    const act = acting[current.id];
    const row = expanded ? selected! : act ? {...current,...act.patch} : current;
    const status = states[(act ? row : current).state] || "Unavailable", standing = scheduleStanding(current);
    const label = act?.text || standing.label || (row.state!=="pending" ? status : "");
    return <article key={row.id} className="border-b border-hairline" aria-label={"Scheduled message: "+(standing.label || status)}>
    {/* The pencil answers for the whole line: a tap anywhere on it opens the details. */}
    <div className="relative flex min-w-0 items-start rounded-xl py-2.5 pl-2 hover:bg-sunken">
      <div className="min-w-0 flex-1">
        <p className={rowTitle}>{chatTitle(row)}</p>
        {/* Why it needs review matters more than its second line. */}
        <p className={row.state==="needs_review"?rowText.replace("line-clamp-2","line-clamp-1"):rowText}>{shownBody(row.body).slice(0,180) || (row.files?.length ? row.files.length+" attachment"+(row.files.length===1?"":"s") : "Message")}</p>
        <p className={rowMeta}><time className="whitespace-nowrap tnum" dateTime={row.due}>{when(row.due)}</time>{row.ask_pid&&<span className="min-w-0 truncate">{"Asks "+agentText(row.ask_pid,row.conv)}</span>}{label&&<span className={"whitespace-nowrap font-semibold "+(row.state==="needs_review"&&!act?"text-approval-ink":"")} role={act?"status":undefined}>{label}</span>}{!!row.files?.length&&<span className="inline-flex items-center gap-1 whitespace-nowrap"><IconPaperclip size={14} aria-hidden="true"/>{row.files.length+" file"+(row.files.length===1?"":"s")}</span>}</p>
        {row.state==="needs_review"&&!expanded&&!act&&<p className="mt-0.5 line-clamp-2 break-words text-[14px] text-text-2">{reviewReason(row)}</p>}
      </div>
      <Button size="sm" variant="ghost" className="w-11 shrink-0 !px-0 text-text-2 before:absolute before:inset-0 before:content-['']" disabled={busy||!!act} aria-expanded={expanded} aria-label={expanded?"Close details":mutable(row)?"Edit schedule":"View schedule"} title={expanded?"Close details":mutable(row)?"Edit schedule":"View schedule"} onClick={()=>{if(expanded){retainedBody.discard();setSelected(null);clearReview();}else edit(current);}}>{expanded?<IconX size={20} aria-hidden="true"/>:mutable(row)?<IconPencil size={19} aria-hidden="true"/>:<IconChevronDown size={20} aria-hidden="true"/>}</Button>
    </div>
    {expanded&&<div className="mb-3 mt-1 rounded-xl bg-surface p-3 stroke">
    <p className="font-semibold">{new Date(row.due).toLocaleString([], {dateStyle:"medium",timeStyle:"short"})}</p>
    <p className="mt-1 text-sm text-text-2">{standing.label || status}{row.topic && " · "+(selectedDM?.topics?.find(t=>t.id===row.topic)?.title || (selectedDM ? "New topic" : "Topic"))}</p>
    {/* An editable message is read in its own field below. */}
    {!(mutable(row)&&mutable(current))&&<p className="mt-2 whitespace-pre-wrap break-words text-sm">{shownBody(row.body)}</p>}
    {row.files?.map((f,i)=><p key={i} className="mt-1 break-all text-sm text-text-2">{f.name}</p>)}
    {current.state==="needs_review"&&<p className="mt-2 text-sm text-text-2">{reviewReason(current)}</p>}
    {!act&&(standing.detail||current.state==="sent"&&current.detail)&&<p className="mt-2 text-sm text-text-2">{standing.detail||current.detail}</p>}
    {current.state==="dispatching"&&<p className="mt-2 text-sm text-text-2">Preparing to send. Delivery is confirmed separately.</p>}
    {mutable(row)&&mutable(current)&&!act&&<div className="mt-3 flex flex-wrap gap-2"><Button size="sm" disabled={busy} onClick={()=>void action(row.id,states.dispatching!,{},{state:"dispatching"},()=>store.api.sendScheduleNow(row.id,row.rev))}>Send now</Button><Button size="sm" variant="ghost" disabled={busy} onClick={()=>void action(row.id,"Cancelling…",{},{state:"cancelled"},()=>store.api.cancelSchedule(row.id,row.rev))}>Cancel schedule</Button></div>}
    <details className="mt-2 text-sm text-text-2">
      <summary className="min-h-11 cursor-pointer py-3 font-semibold">Recipients</summary>
      <p className="break-words">{audienceText(row.audience)}</p>
      {row.timezone!==localTimezone&&<p className="mt-1">Saved timezone: {row.timezone}</p>}
    </details>
    {mutable(row)&&mutable(current)&&selected?.id===row.id&&<div className="mt-3 space-y-3 border-t border-hairline pt-3">
      <MediaDraft items={bodyMedia} disabled={busy} onRemove={at=>setBody(joinMedia(typedBody,bodyMedia.filter((_,i)=>i!==at)))}/>
      <label className="block text-sm font-semibold">Message<textarea aria-label="Scheduled message text" className={input} value={typedBody} onChange={e=>{if(editError)setEditError("");setBody(joinMedia(e.target.value,bodyMedia));}} disabled={busy}/></label>
      <fieldset className="min-w-0"><legend className="text-sm font-semibold">Change send time</legend>
        <div className="grid min-w-0 grid-cols-[repeat(auto-fit,minmax(min(100%,10rem),1fr))] gap-3">
          <label className="min-w-0 text-sm">Reschedule date<input aria-label="Reschedule date" type="date" className={input} value={editTime.split("T")[0]} onChange={e=>{if(editError)setEditError("");setEditTime(e.target.value+"T"+(editTime.split("T")[1] || ""));}} disabled={busy}/></label>
          <label className="min-w-0 text-sm">Reschedule time<input aria-label="Reschedule time" type="time" className={input} value={editTime.split("T")[1] || ""} onChange={e=>{if(editError)setEditError("");setEditTime(editTime.split("T")[0]+"T"+e.target.value);}} disabled={busy}/></label>
        </div>
        <p className="mt-2 text-sm text-text-2">{scheduleSummary(editTime)}</p>
      </fieldset>
      {!!row.files?.length&&<label className="flex min-h-11 items-center gap-2 text-sm"><input type="checkbox" checked={removeFiles} onChange={e=>{if(editError)setEditError("");setRemoveFiles(e.target.checked);}} disabled={busy}/>Remove all attachments</label>}
      <p className="text-sm text-text-2">{approved?"New audience explicitly confirmed: "+audienceText(approved):"Changing the text or time keeps the same recipients and attachments."}</p>
      <Button size="sm" disabled={busy||review==="checking"} onClick={()=>void reviewAudience(row)}>{review==="checking"?"Checking audience…":"Review audience"}</Button>
      {review&&review!=="checking"&&<div className="rounded-xl bg-sunken p-3 text-sm"><p>{audienceText(review)}</p><Button size="sm" disabled={busy} onClick={()=>{setApproved(review);setReview(null);}}>Confirm reviewed audience</Button></div>}
      {editError&&<p ref={revealEditError} role="alert" className="rounded-xl bg-sunken p-3 text-sm">{editError}</p>}
      <div className="flex flex-wrap gap-2">
        <Button variant="act" size="sm" disabled={busy||review==="checking"} onClick={()=>{
          const typed=body.trim();
          if(!typed&&(removeFiles||!selected.files?.length)){
            setEditError("Include a message or keep an attachment. No change was saved.");
            return;
          }
          try {
            const change=scheduleEdit(selected,withQuoteOf(selected.body,typed),scheduleDue(editTime),timezone(),removeFiles,approved);
            const confirmed=retainedBody.capture(), patch={body:change.body,due:change.due};
            void action(row.id,"Saving…",patch,patch,async()=>{await store.api.editSchedule(change);confirmed();});
          } catch {setEditError("Choose a date and time in the future. No change was saved.");}
        }}>Save schedule changes</Button>
        <Button variant="ghost" size="sm" disabled={busy} onClick={()=>{retainedBody.discard();setSelected(null);clearReview();}}>Keep saved schedule</Button>
      </div>
    </div>}
    </div>}
  </article>;
  };

  const content = <>
    {!page&&<nav aria-label="Scheduling" className="flex flex-wrap gap-2 pt-2">
      {!reviewOnly&&<Button size="sm" variant={pane==="create"?"outline":"ghost"} aria-pressed={pane==="create"} disabled={!!reason||busy} onClick={()=>{if(!reason&&!busyRef.current&&pane!=="create")onPane("create");}}>Schedule message</Button>}
      <Button size="sm" variant={pane==="list"?"outline":"ghost"} aria-pressed={pane==="list"} disabled={busy} onClick={()=>{if(!busyRef.current&&pane!=="list")onPane("list");}}>Scheduled messages</Button>
    </nav>}
    {notice && <p role="status" className="my-3 rounded-xl bg-sunken p-3 text-sm">{notice}</p>}
    {pane==="create" && !blocked && !reviewOnly && <div className="space-y-4 pt-2">
      {reason && <p role="alert" className="text-sm text-danger">{reason}</p>}
      <div className="rounded-xl bg-surface p-3 stroke"><p className="whitespace-pre-wrap break-words text-sm">{shownBody(snapshot?.body || "") || "Attachment message"}</p>{snapshot?.draft.files?.map(f=><p key={f.key} className="mt-1 break-all text-sm text-text-2">{f.name}</p>)}</div>
      <fieldset className="min-w-0"><legend className="text-sm font-semibold">When to send</legend>
        <div className="grid min-w-0 grid-cols-[repeat(auto-fit,minmax(min(100%,10rem),1fr))] gap-3">
          <label className="min-w-0 text-sm">Send date<input aria-label="Send date" type="date" value={due.split("T")[0]} onChange={e=>setDue(e.target.value+"T"+(due.split("T")[1] || ""))} className={input} disabled={busy}/></label>
          <label className="min-w-0 text-sm">Send time<input aria-label="Send time" type="time" value={due.split("T")[1] || ""} onChange={e=>setDue(due.split("T")[0]+"T"+e.target.value)} className={input} disabled={busy}/></label>
        </div>
        <p className="mt-2 text-sm text-text-2">Local timezone: {timezone()}<span className="block">{scheduleSummary(due)}</span></p>
      </fieldset>
      {(snapshot?.draft.newTopic||!!snapshot?.asks?.length)&&<p className="text-sm">{[snapshot.draft.newTopic&&"Opens a new topic.",!!snapshot.asks?.length&&"Asks "+snapshot.asks.map(pid=>agentText(pid)).join(", ")+"."].filter(Boolean).join(" ")}</p>}
      <div className="text-sm"><p className="font-semibold">Approved audience</p><p>{loading?"Verifying current audience…":audience?audienceText(audience):"Audience unavailable"}</p><p className="mt-1 text-text-2">Only the people listed here can get it. The chat is checked again before sending.</p></div>
      <Button variant="act" disabled={busy||loading||!audience||!!reason||same||blocked} onClick={start}>{slot?"Save changed schedule":"Save schedule"}</Button>
      {slot && <p className="text-sm text-text-2">A changed save starts a separate schedule after the prior refusal.</p>}
    </div>}
    {slot && <div aria-label="Unconfirmed schedule save" className="mt-4 rounded-xl bg-sunken p-3 text-sm">
      <p className="font-semibold">{slot.status==="saving"?"Saving schedule…":slot.status==="refused"?"Save refused":"Unconfirmed save"}</p>
      {slot.attempt && <><p className="whitespace-pre-wrap break-words">{shownBody(slot.attempt.payload.body)}</p><p>{new Date(slot.attempt.payload.due).toLocaleString()} · {slot.attempt.payload.timezone}</p></>}
      {slot.files.map((f,i)=><p key={i} className="break-all">{f.name} · {f.size} bytes</p>)}
      <p>{slot.note}</p>
      {!slot.durable&&<p role="status">This unconfirmed save won’t be remembered if the page reloads. Keep AgentNet open until you resolve it.</p>}
      <div className="mt-2 flex flex-wrap gap-2">
        {slot.attempt&&<Button size="sm" disabled={busy||slot.status==="saving"} onClick={()=>void save(slot.attempt!)}>Retry same save</Button>}
        <Button size="sm" variant="ghost" disabled={busy||slot.status==="saving"} onClick={()=>void lookup(slot)}>Check saved state</Button>
        <Button size="sm" variant="ghost" disabled={busy||slot.status==="saving"} onClick={()=>setForgetting(true)}>Forget…</Button>
      </div>
      {found?.id===slot.id&&!slot.attempt&&<div className="mt-3 rounded-xl bg-surface p-3">{found.rows.map(row=><div key={row.id} className="mb-3"><p className="whitespace-pre-wrap break-words">{shownBody(row.body)}</p>{row.ask_pid&&<p>{"Asks "+agentText(row.ask_pid)}</p>}<p>{new Date(row.due).toLocaleString()} · {row.timezone} · {scheduleStanding(row).label || states[row.state] || "Unavailable"}</p>{row.files?.map((f,i)=><p key={i}>{f.name} · {f.size} bytes</p>)}</div>)}<p>Compare this saved state with your draft. Attachment names and sizes do not prove identical contents.</p><Button size="sm" disabled={busy} onClick={()=>{store.forgetScheduleSave(conv,slot.id);setFound(null);onPane("list");setNotice("Saved-state review finished. Your draft is kept; compare it before saving another schedule.");}}>Keep draft and finish review</Button></div>}
      {forgetting&&<div className="mt-3"><p>It may already be scheduled. Check Scheduled messages before saving again.</p><Button size="sm" variant="danger" disabled={busy||slot.status==="saving"} onClick={()=>{store.forgetScheduleSave(conv,slot.id);setForgetting(false);setFound(null);}}>Forget unconfirmed save</Button></div>}
    </div>}
    {pane==="list" && <div className={page?"":"pt-3"}>
      {page&&(activeRows.length>0||historyOpen&&historyRows.length>0||!!query)&&<SearchBox><input type="search" aria-label="Find scheduled messages" className={searchInput} value={query} onChange={e=>setQuery(e.target.value)} placeholder="Chat, message or attachment"/></SearchBox>}
      {listError ? <div role="alert" className="my-2 flex items-center gap-2 rounded-xl bg-sunken p-3 text-[14px]"><p className="min-w-0 flex-1">{listed?"This list could not be read again. It may be out of date.":"Scheduled messages could not be loaded."}</p><Button size="sm" onClick={()=>{setListError(false);setAgain(n=>n+1);}}>Try again</Button></div>
        : !listed && <p role="status" className="py-6 text-center text-[14px] text-text-2">Loading scheduled messages…</p>}
      {!!listed&&!activeRows.length&&<Empty icon={<IconClock size={24}/>} title={page?"No scheduled messages.":"No scheduled messages in this chat."}>{page&&"Choose Schedule… beside a message you are writing."}</Empty>}
      {!!query.trim()&&!!activeRows.length&&!activeRows.some(matches)&&<p role="status" className="py-6 text-center text-[14px] text-text-2">No pending messages match your search.</p>}
      <section aria-label="Active scheduled messages" className="mt-1">
      {activeRows.filter(matches).map(renderRow)}
      </section>
      {!!listed&&<div className="mt-2">
        <Button size="sm" variant="ghost" className={foldLine} aria-label={historyOpen?"Hide history":"Show history"} aria-expanded={historyOpen} onClick={()=>setHistoryOpen(open=>!open)}>History{historyOpen&&listed==="all"&&" ("+historyRows.length+")"}<IconChevronDown size={16} aria-hidden="true" className={"transition-transform motion-reduce:transition-none "+(historyOpen?"rotate-180":"")}/></Button>
        {historyOpen&&<section aria-label="Scheduled message history">{historyRows.filter(matches).map(renderRow)}</section>}
        {historyOpen&&!listError&&(listed!=="all"?<p role="status" className="px-3 text-[14px] text-text-2">Loading history…</p>:!historyRows.length&&<p className="px-3 text-[14px] text-text-2">No scheduled message history.</p>)}
      </div>}
      <p className="mt-3 px-2 text-[14px] text-text-2">{page&&!!activeRows.length&&scheduleNote+" "}Local timezone: {localTimezone}</p>
    </div>}
  </>;
  return page ? <section aria-label="Scheduled messages">{content}</section>
    : <Sheet open={!!pane} finalFocus={()=>!left.current} onOpenChange={open=>{if(!open)close();}} title={pane==="create"?"Schedule message":"Scheduled messages"} description={pane==="create"?scheduleHeld+" Be online when you save.":scheduleNote}>{content}</Sheet>;
}
