import { useEffect, useRef, useState, type RefObject } from "react";
import { IconArchive } from "@tabler/icons-react";
import type { T } from "../api";
import { useApp } from "../context";
import { plain, scopeMatches, threadAgentHost, threadAgentID, threadAgentKey } from "../model";
import { savedReadOnly } from "../saved-storage";
import { stashShelf, type Stash } from "../stashes.mjs";
import type { Draft, Store, StagedFile } from "../store";
import { Button } from "../ui/Button";
import { Sheet } from "../ui/Sheet";
import { draftFiles, releaseFiles } from "./Composer.files";
import { replyAgentAuthor, replyFollowupAgent } from "./Composer.followup";
import { agentTargets, decode } from "./Composer.mentions";
import { toolButton } from "./Composer.parts";
import { mediaWords, splitMedia } from "./media-text.mjs";
import { maskSpoilers } from "../linkText";

type Snapshot = {
  draft: Omit<Draft, "files">;
  reply: string;
  attachments: {name: string; index: number; original?: number; mediaMode?: StagedFile["mediaMode"]; mediaNote?: string}[];
};
const occupied = (d?: Draft) => !!(d?.text || d?.files?.length || d?.replyTo || d?.agent || d?.quote || d?.newTopic || d?.mediaMode);
const unavailable = "The chat, reply or recipients changed. Check the original destination.";

// The live mount must still own this workspace. Only its transient handle
// rotates on restart. Bind recipients to IDs and keys, never their labels.
function destination(store: Store, conv: string) {
  const { open, dm, thread, groupContextPending, drafts, overview } = store.get();
  const owner = store.draftOwner(), topic = drafts[conv]?.topic || "";
  if (!store.isActive() || savedReadOnly() || !owner?.workspace || open?.id !== conv || !overview ||
      groupContextPending === conv || dm?.frozen || dm?.audience_pending) return "";
  const key = ["comic", owner.workspace, owner.endpoint, owner.realm, owner.address, owner.fingerprint,
    overview.person?.person || "", open.kind, conv, topic];
  if (thread?.id === conv) {
    const host = threadAgentKey(thread);
    if (!thread.key.pinned || thread.key.pending || !host.pinned || host.pending ||
        thread.topic?.agent_key && thread.topic.agent_key !== host.pinned) return "";
    return JSON.stringify([...key, thread.peer, thread.key.pinned, threadAgentHost(thread), host.pinned, threadAgentID(thread)]);
  }
  if (dm?.id !== conv) return "";
  const people = dm.kind === "group" || dm.role === "human_guest" || dm.role === "visitor" ? dm.members : [dm.peer];
  if (!people?.length) return "";
  const identity = (p: T.PersonView) => JSON.stringify([p.person, p.address, p.fingerprint,
    p.devices?.map(d => [d.address, d.fingerprint]).sort()]);
  const knownPeople = new Map(overview.people?.map(p => [p.person, p]));
  const members = people.map(p => {
    if (!p.person || !p.address || !p.fingerprint || !["self","pinned"].includes(p.state)) return "";
    const known = knownPeople.get(p.person);
    if (known && (known.state !== "pinned" || identity(known) !== identity(p))) return "";
    return identity(p);
  });
  if (members.includes("")) return "";
  const guests = (dm.guests || []).filter(g => g.state === "active" && scopeMatches(g, topic));
  const agents = (dm.agents || []).filter(a => a.state === "active" && scopeMatches(a, topic));
  return JSON.stringify([...key, dm.kind, dm.role, members.sort(),
    guests.map(g => [g.pid, identity(g.host)]).sort(),
    agents.map(a => [a.pid, a.agent_id, a.host.address, a.host.fingerprint]).sort()]);
}

// Reply can implicitly target a helper or a pending manual answer. Do not
// reinterpret that choice if sync changed the reply while the stash waited.
function binding(store: Store, conv: string, d: Draft) {
  const {dm, thread, overview, agentNames} = store.get();
  const topic = d.newTopic ? "__new__" : d.topic || "";
  const {text, spans} = decode(splitMedia(d.text).typed);
  const targets = agentTargets(text, spans, d.agent);
  let parent;
  if (d.replyTo) {
    const m = dm?.messages?.find(m => m.id === d.replyTo || m.lid === d.replyTo);
    const direct = thread?.messages?.find(m => m.id === d.replyTo);
    if (m && !m.deleted && (m.topic || "") === topic) {
      const ctx = {conv, dm, thread, overview, names:agentNames, canReply:true};
      const follow = !d.plainReply && replyFollowupAgent(dm || undefined, topic, ctx, d.replyTo);
      const tag = !d.plainReply && !follow && replyAgentAuthor(dm || undefined, topic, d.replyTo);
      if (tag) targets.push(tag);
      else if (follow) targets.push(follow);
      parent = [m.from, m.claimed_key, m.pid, m.kind, follow, tag];
    } else if (direct && !direct.deleted) {
      parent = [direct.from, direct.from_key, direct.kind, !!direct.actions?.includes("reply")];
    } else throw Error(unavailable);
  }
  for (const pid of targets) {
    const agent = dm?.agents?.find(a => a.pid === pid && a.can_ask && a.state === "active" && scopeMatches(a, topic));
    if (!agent?.host.address || !agent.host.fingerprint || !["self", "pinned"].includes(agent.host.state)) throw Error(unavailable);
  }
  return JSON.stringify([parent, targets]);
}

function capture(store: Store, conv: string, d: Draft) {
  const {files = [], ...draft} = d;
  const copies: File[] = [];
  const attachments = files.map(f => {
    if (f.nativeError || f.nativeReading || f.preparing) throw Error("Finish adding files or remove unavailable files first.");
    return {name:f.name, index:copies.push(f.file) - 1, mediaNote:f.mediaNote, mediaMode:f.mediaMode,
      original:f.original && f.original !== f.file ? copies.push(f.original) - 1 : undefined};
  });
  return {data:{draft, attachments, reply:binding(store, conv, d)}, copies};
}

function unpack(data: Snapshot, copies: File[]): Draft {
  const files = data.attachments.map(a => {
    const file = draftFiles([copies[a.index]])[0];
    return {...file, name:a.name, mediaMode:a.mediaMode, mediaNote:a.mediaNote,
      original:a.original === undefined ? undefined : copies[a.original]};
  });
  return {...data.draft, files};
}

export function Stashes({conv, draft, field, sending, restored}: {
  conv: string; draft: Draft; field: RefObject<HTMLTextAreaElement | null>; sending: boolean; restored: (d: Draft) => void;
}) {
  const store = useApp();
  const [shown, show] = useState("");
  const [rows, setRows] = useState<Stash<Snapshot>[]>([]);
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");
  const [notice, setNotice] = useState("");
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(""), 3000);
    return () => clearTimeout(timer);
  }, [notice]);
  const lock = useRef(false);
  const live = useRef(true);
  const visit = useRef(0);
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  const open = !!shown && shown === destination(store, conv);
  useEffect(() => { if (shown && !open) { show(""); setRows([]); } }, [shown, open]);
  const close = () => { visit.current++; show(""); setConfirm(""); setError(""); setRows([]); };
  async function run(action: "list" | "save" | "restore" | "delete", id = "") {
    if (lock.current || sending) return;
    const scope = destination(store, conv);
    if (!scope || shown && scope !== shown) { store.toast(unavailable, "error"); return; }
    const start = visit.current;
    const current = () => live.current && scope === destination(store, conv);
    const shelf = stashShelf<Snapshot>(scope, current);
    const before = store.get().drafts[conv];
    lock.current = true;
    setBusy({list:"Loading…", save:"Stashing…", restore:"Restoring…", delete:"Deleting…"}[action]);
    setError(""); setConfirm(""); setNotice("");
    if (action === "list") show(scope);
    try {
      if (action === "save") {
        if (!before || !occupied(before) || before !== draft) throw Error("Check your draft and try again.");
        const {data, copies} = capture(store, conv, before);
        await shelf.add(data, copies);
        if (!current()) throw Error(unavailable);
        if (before === store.get().drafts[conv]) {
          if (binding(store, conv, before) !== data.reply) throw Error(unavailable);
          store.saveDraftNow(conv, {text:"", topic:before.topic});
          releaseFiles(before.files || []);
          if (!shown) setNotice("Message stashed on this device.");
        } else setNotice("Message stashed. Your newer draft was kept.");
        if (!shown || start !== visit.current) return;
      } else if (action === "restore") {
        const {data, files} = await shelf.read(id);
        if (start !== visit.current) return;
        if (!current() || (data.draft.topic || "") !== (before?.topic || "") ||
            binding(store, conv, data.draft) !== data.reply) throw Error(unavailable);
        if (occupied(before) || before !== store.get().drafts[conv]) throw Error("Stash the current draft first.");
        const next = unpack(data, files);
        try { store.saveDraftNow(conv, next); } catch (e) { releaseFiles(next.files || []); throw e; }
        restored(next);
        close();
        return;
      } else if (action === "delete") {
        await shelf.remove(id);
        setRows(rows => rows.filter(row => row.id !== id));
        return;
      }
      const result = await shelf.list();
      if (current() && start === visit.current) setRows(result);
    } catch (e) {
      const message = e instanceof Error && !(e instanceof DOMException) ? e.message : "Storage unavailable. Check free space and try again.";
      if (current() && start === visit.current && (shown || action === "list")) setError(message);
      else if (store.isActive()) store.toast(message, "error");
    } finally { lock.current = false; setBusy(""); }
  }
  useEffect(() => {
    const form = field.current?.form;
    const key = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey || (e.code !== "KeyS" && e.key.toLowerCase() !== "s")) return;
      e.preventDefault();
      if (!e.repeat && !e.isComposing && e.keyCode !== 229) void run(occupied(draft) ? "save" : "list");
    };
    form?.addEventListener("keydown", key);
    return () => form?.removeEventListener("keydown", key);
  });
  return <>
    <button type="button" title="Stashed messages (Ctrl+S)" aria-label="Stashed messages" aria-keyshortcuts="Control+S Meta+S"
      aria-haspopup="dialog" aria-expanded={open} disabled={!!busy || sending} className={toolButton} onClick={() => void run("list")}>
      <IconArchive size={21} aria-hidden="true" />
    </button>
    {(busy || notice) && !open && <span role="status" className="absolute inset-x-3 bottom-full z-10 mx-auto w-fit rounded-xl bg-surface px-3 py-2 stroke">{busy || notice}</span>}
    <Sheet open={open} onOpenChange={value => { if (!value) close(); }} title="Stashed messages"
      description="On this device, in this chat or topic. Restoring keeps a copy until you delete it." finalFocus={field}>
      {occupied(draft) && <Button variant="act" disabled={!!busy} onClick={() => void run("save")}>
        {rows.length ? "Stash current draft first" : "Stash current draft"}
      </Button>}
      {busy && <p role="status" className="py-2">{busy}</p>}
      {error && <p role="alert" className="py-2 text-danger">{error}</p>}
      {!rows.length && !busy && !error && <p className="py-3 text-text-2">No stashed messages here.</p>}
      {rows.map(({id, data, at}) => <div key={id} className="mt-3 rounded-2xl bg-surface p-3 stroke">
        <p className="text-sm text-muted">{new Date(at).toLocaleString()}{data.draft.replyTo && " · Reply"}{data.draft.newTopic && " · New topic"}</p>
        <p className="my-1 line-clamp-3 whitespace-pre-wrap [overflow-wrap:anywhere]">{maskSpoilers(plain(mediaWords(data.draft.text)))}</p>
        {data.attachments.map((a,i) => <p key={i} className="truncate text-sm text-text-2">{a.name}</p>)}
        <div className="mt-2 flex flex-wrap gap-2">
          <Button size="sm" disabled={!!busy || occupied(draft)} onClick={() => void run("restore", id)}>Restore</Button>
          {confirm === id ? <>
            <Button size="sm" variant="danger" onClick={() => void run("delete", id)}>Confirm delete</Button>
            <Button size="sm" variant="ghost" onClick={() => setConfirm("")}>Cancel</Button>
          </> : <Button size="sm" variant="ghost" disabled={!!busy} onClick={() => setConfirm(id)}>Delete</Button>}
        </div>
      </div>)}
    </Sheet>
  </>;
}
