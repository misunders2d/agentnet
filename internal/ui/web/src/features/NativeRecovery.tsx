import { maskSpoilers } from "../linkText";
import { useEffect, useState } from "react";
import { useApp } from "../context";
import { useStore } from "../store";
import { errorText } from "../api";
import { replaySavedSend, savedSendReceipt } from "../send-recovery.mjs";
import { legacyDraft } from "../legacy-drafts.mjs";
import { readPending, acknowledge, recordFailure, onJournalChange, type JournalEntry } from "../send-journal.mjs";
import { savedStorage, savedReadOnly, readOnlyTitle, readOnlyDetail } from "../saved-storage";
import { Sheet } from "../ui/Sheet";
import { Button } from "../ui/Button";
import { copyText } from "./Settings.parts";

// A short sheet may end at the button the reader just pressed.
const revealResult = (node: HTMLElement | null) => node?.scrollIntoView({ block: "nearest", behavior: "instant" });

// A modal makes background notices inert. Keep feedback with the exact
// original being copied, including when the clipboard refuses the request.
function CopySavedText({ text }: { text: string }) {
  const store = useApp();
  const [status, setStatus] = useState<"copying" | "copied" | "failed">();
  const copy = async () => {
    setStatus("copying");
    setStatus(await copyText(text, store.host.android) ? "copied" : "failed");
  };
  return <div className="flex flex-wrap items-center gap-1">
    <Button size="sm" variant="ghost" disabled={status === "copying"} onClick={() => void copy()}>
      {status === "copying" ? "Copying…" : "Copy text"}
    </Button>
    {status === "copied" && <span ref={revealResult} role="status">Copied</span>}
    {status === "failed" && <span ref={revealResult} role="alert" className="text-danger">Couldn’t copy here</span>}
  </div>;
}

/** Appears only for actual saved work. Nothing retries merely by opening it. */
export function NativeRecovery() {
  const store = useApp(), native = store.host.android, workspace = store.host.workspace.id;
  const [legacy, setLegacy] = useState<{key:string;value:string}[]>([]);
  const [recovered] = useState(() => {
    // A card or skin can remount while the same device is still sending.
    // Only a recovered journal or an explicit failure needs a Retry action.
    try { return new Set(native ? readPending(savedStorage(), workspace).filter(e=>!store.sends.has(e.id)).map(e=>e.id) : []); } catch { return new Set<string>(); }
  });
  const [pending, setPending] = useState<JournalEntry[]>([]), [problem, setProblem] = useState("");
  const [open, setOpen] = useState(false), [busy, setBusy] = useState("");
  const [errors, setErrors] = useState<Record<string,string>>({});
  // The banner depends on saved sends and whether a loaded chat already
  // shows them. An ordinary keystroke changes neither.
  useStore(store, s => s.views);
  useStore(store, s => s.overview?.me?.fingerprint);
  const [,setTick] = useState(0);
  const kept = store.keptOriginals();
  useEffect(() => {
    let alive = true;
    if (native && workspace === "default") native.legacyDrafts().then(v=>{if(alive)setLegacy(v.drafts);},()=>{if(alive)setProblem("Could not read saved preview drafts. They remain on this device.");});
    const refresh = () => {
      setTick(t => t + 1);
      if (native) try {setPending(readPending(savedStorage(),workspace).filter(e=>recovered.has(e.id)||e.error));}
      catch {setProblem("Saved sends could not be read. They remain on this device.");}
    };
    const changed = ({key}: StorageEvent) => {
      if (key === null || key.includes(".send-recovery.v1.") || key.includes(".replaced.v1.") ||
          key === "agentnet.android.send-journal.v1." + workspace) refresh();
    };
    const off = onJournalChange(refresh);
    window.addEventListener("storage", changed);
    if (native) refresh();
    return () => { alive = false; off(); window.removeEventListener("storage", changed); };
  }, [native,workspace,recovered]);
  const empty = !kept.length && (!native || (!legacy.length && !pending.length && !problem));
  // A read-only window (saved-storage.ts) shows saved items to read and copy, never to send, restore or discard.
  const ro = savedReadOnly();
  // Once its last item settles the sheet closes, so a later saved item never opens it by itself.
  useEffect(() => { if (empty) setOpen(false); }, [empty]);
  const roNote = ro && <p role="status" className="w-full shrink-0 border-b border-hairline bg-surface px-4 py-2 text-[14px]"><span className="font-semibold">{readOnlyTitle}.</span> {readOnlyDetail}</p>;
  if (empty) return roNote || null;
  const here = native ? "phone" : "device";
  const run = async (key:string, work:()=>Promise<void>) => {
    setBusy(key);setErrors(v=>({...v,[key]:""}));
    try {await work();}catch(e){setErrors(v=>({...v,[key]:errorText(e)}));}finally{setBusy("");}
  };
  // What the explicit retry proved: held, pending, sent or discarded (send-recovery.mjs).
  const submit = (entry: Pick<JournalEntry,"id"|"conversation"|"endpoint"|"request">) => replaySavedSend(store.host,entry);
  const restore = async (record:{key:string;value:string}) => {
    const d=legacyDraft(record);
    if(d.request && d.endpoint) {
      const entry={id:String(d.request.id),conversation:d.conversation,endpoint:d.endpoint as JournalEntry["endpoint"],request:d.request};
      store.toast(savedSendReceipt(await submit(entry)),"ok");
    } else {
      const current=store.draft(d.conversation);
      if(current.text.trim() || current.files?.length) throw new Error("There is already a draft in this chat. Keep or send it first, then restore this one.");
      // Durable write must succeed before the old preference can be acknowledged.
      // The Store's own saved-draft writer keeps other chats and newer edits.
      store.saveDraftNow(d.conversation,{...current,text:d.body});
      await store.open({kind:d.kind,id:d.conversation});
    }
    if(!native)throw new Error("This saved draft belongs to the phone app.");
    const ack=await native.acknowledgeLegacyDraft(record.key,record.value);
    if(!ack.removed) throw new Error("The saved draft changed while restoring it. Its latest version was kept.");
    setLegacy(v=>v.filter(x=>x.key!==record.key));
  };
  return <>{roNote}
    <button className="w-full shrink-0 border-b border-hairline bg-surface px-4 py-2 text-left text-[14px] font-semibold" onClick={()=>setOpen(true)}>
      {problem ? "Saved messages need attention" : `Saved messages (${legacy.length+pending.length+kept.length})`} · Review
    </button>
    <Sheet open={open} onOpenChange={setOpen} title="Saved messages" description={ro ? `These messages are saved on this ${here}. This window only shows them: copy the text, or use AgentNet’s other window.` : `These messages are saved on this ${here}, but sending is not confirmed. Retry keeps the original message; you don’t need to type it again.`}>
      {problem && <p role="alert" className="mb-3 text-danger">{problem}</p>}
      {legacy.map(record=>{
        let d;try{d=legacyDraft(record);}catch{}
        return <section key={record.key} className="mb-3 rounded-2xl border border-hairline bg-surface p-4">
          <p className="font-semibold">{d?.request?"Unconfirmed send from the earlier preview":"Draft from the earlier preview"}</p>
          <p className="my-2 whitespace-pre-wrap break-words">{maskSpoilers(d?.body || "") || "This saved record could not be read. The original remains on this phone."}</p>
          {d?.request && <p className="mb-2 text-[14px] text-muted">Retry uses the same message ID and recipient. A message already in the outbox is not sent again.</p>}
          {d && !ro && <Button size="sm" variant="outline" disabled={!!busy} onClick={()=>void run(record.key,()=>restore(record))}>{busy===record.key?"Restoring…":d.request?"Retry saved send":"Restore draft"}</Button>}
          {errors[record.key] && <p ref={revealResult} role="alert" className="mt-2 text-danger [overflow-wrap:anywhere]">{errors[record.key]}</p>}
        </section>;
      })}
      {pending.map(entry=><section key={entry.id} className="mb-3 rounded-2xl border border-hairline bg-surface p-4">
        <p className="font-semibold">Send not yet confirmed</p>
        <p className="my-2 whitespace-pre-wrap break-words">{maskSpoilers(String(entry.request.body || "Message with attachments"))}</p>
        <p className="mb-2 text-[14px] text-muted">Retry keeps the same recipient and message ID. It does not repeat work already accepted.</p>
        <div className="flex flex-wrap gap-2">{!ro && <Button size="sm" variant="outline" disabled={!!busy} onClick={()=>void run(entry.id,async()=>{
          try {const state=await submit(entry);acknowledge(savedStorage(),workspace,entry.id);store.toast(savedSendReceipt(state),"ok");}
          catch(e){recordFailure(savedStorage(),workspace,entry.id,errorText(e));throw e;}
        })}>{busy===entry.id?"Retrying…":"Retry saved send"}</Button>}
        <CopySavedText text={maskSpoilers(String(entry.request.body||""))} /></div>
        {(errors[entry.id]||entry.error) && <details className="mt-2 min-w-0 text-[14px] text-muted">
          <summary className="min-h-11 cursor-pointer py-3">Why sending wasn’t confirmed</summary>
          <p role="alert" className="[overflow-wrap:anywhere]">{errors[entry.id]||entry.error}</p>
        </details>}
      </section>)}
      {kept.map(k=><section key={k.id} className="mb-3 rounded-2xl border border-hairline bg-surface p-4">
        <p className="font-semibold">{k.replaced ? "Draft replaced by an older AgentNet version" : "Text kept from a message that wasn’t sent"}</p>
        {k.replaced && <p className="mb-2 text-[14px] text-muted">AgentNet open in an older version changed this chat’s draft. This is the text it replaced.</p>}
        <p className="my-2 whitespace-pre-wrap break-words">{k.draft.text || "(no text)"}</p>
        {k.hadFiles && <p className="mb-2 text-[14px] text-muted">Its attachments weren’t kept after the app restarted. Add them again.</p>}
        {k.state==="check" && <p className="mb-2 text-[14px] text-muted">{k.replaced ? "Open the chat first to put it back." : "Open the chat first, so AgentNet can check this message wasn’t sent."}</p>}
        <div className="flex flex-wrap gap-2">
          {ro && k.state==="offer" ? null : k.state==="offer"
            ? <Button size="sm" variant="outline" disabled={!!busy} onClick={()=>void run(k.id,async()=>{store.putBackKept(k.id,k.conversation);store.toast("Text is back in the draft.","ok");})}>Put back in draft</Button>
            : <Button size="sm" variant="outline" disabled={!!busy} onClick={() => {
              const dm = store.get().overview?.dms?.some(d => d.id === k.conversation);
              setOpen(false);
              void store.open({ kind: dm ? "dm" : "thread", id: k.conversation }).catch(e => store.toast(errorText(e), "error"));
            }}>Open chat</Button>}
          <CopySavedText text={k.draft.text} />
          {!ro && <Button size="sm" variant="ghost" disabled={!!busy} onClick={()=>void run(k.id,async()=>{store.discardKept(k.id,k.conversation);})}>Discard</Button>}
        </div>
        {errors[k.id] && <p ref={revealResult} role="alert" className="mt-2 text-danger [overflow-wrap:anywhere]">{errors[k.id]}</p>}
      </section>)}
      {!legacy.length&&!pending.length&&!kept.length&&!problem&&<p>All saved messages have been recovered.</p>}
    </Sheet>
  </>;
}
