import { useEffect, useRef, useState, type RefObject } from "react";
import { IconArchive } from "@tabler/icons-react";
import type { T } from "../api";
import { useApp } from "../context";
import { plain, scopeMatches, threadAgentID } from "../model";
import { savedReadOnly } from "../saved-storage";
import { stashShelf, type Stash } from "../stashes.mjs";
import type { Draft, Store, StagedFile } from "../store";
import { Button } from "../ui/Button";
import { Sheet } from "../ui/Sheet";
import { draftFiles, releaseFiles } from "./Composer.files";
import { composerReply, replyAgentAuthor, replyFollowupAgent } from "./Composer.followup";
import { agentTargets, decode } from "./Composer.mentions";
import { toolButton } from "./Composer.parts";
import { mediaWords, splitMedia } from "./media-text.mjs";
import { maskSpoilers } from "../linkText";

type Snapshot = {
  draft: Omit<Draft, "files">;
  recipients: string;
  attachments: {name: string; index: number; original?: number; mediaMode?: StagedFile["mediaMode"]; mediaNote?: string}[];
};
const occupied = (d?: Draft) => !!(d?.text || d?.files?.length || d?.replyTo || d?.agent || d?.quote || d?.newTopic || d?.mediaMode);
const unavailable = "The reply or recipients changed or are unavailable. Check the original chat.";

// The same owner can still list and delete snapshots after the audience
// changes. draftOwner validates the current mount, whose handle rotates.
function destination(store: Store, conv: string) {
  const {open, drafts, overview} = store.get();
  const owner = store.draftOwner();
  if (!store.isActive() || savedReadOnly() || !owner?.workspace || open?.id !== conv || !overview) return "";
  return JSON.stringify(["comic", owner.workspace, owner.endpoint, owner.realm, owner.address, owner.fingerprint,
    overview.person?.person || "", open.kind, conv, drafts[conv]?.topic || ""]);
}

// Native PersonInfo and the browser's personView can describe different
// devices of one person. Compare only the exact device the target names.
function device(p: T.PersonView | undefined, overview: T.Overview) {
  if (!p?.address || !["self", "pinned"].includes(p.state)) throw Error(unavailable);
  const fingerprint = p.fingerprint || p.devices?.find(d => d.address === p.address)?.fingerprint;
  if (!fingerprint) throw Error(unavailable);
  const known = p.person && (overview.person?.person === p.person ? overview.person :
    overview.people?.find(k => k.person === p.person));
  if (known) {
    const fp = known.devices?.find(d => d.address === p.address)?.fingerprint ||
      (known.address === p.address ? known.fingerprint : undefined);
    if (!["self", "pinned"].includes(known.state) || fp !== fingerprint) throw Error(unavailable);
  }
  return [p.person, p.address, fingerprint];
}

function audience(dm: T.DMThread, overview: T.Overview, topic: string, spans: ReturnType<typeof decode>["spans"]) {
  const group = dm.kind === "group";
  const people = group || dm.role === "human_guest" || dm.role === "visitor" ? dm.members : [dm.peer];
  if (!people?.length) throw Error(unavailable);
  // A group is addressed by membership, not any one member's device.
  // A frozen member cannot hold up an ordinary draft to the group.
  const members = group ? people.map(p => p?.person).sort() : people.map(p => device(p, overview)).sort();
  const guests = (dm.guests || []).filter(g => g.state === "active" && scopeMatches(g, topic));
  for (const span of spans) for (const ref of span.refs || [span]) {
    if (ref.kind === "person") {
      const p = people.find(p => p?.person === ref.id);
      if (!p || !["self", "pinned"].includes(p.state)) throw Error(unavailable);
    }
    if (ref.kind === "guest" && !guests.some(g => g.pid === ref.id)) throw Error(unavailable);
  }
  return [group, dm.role || "member", members, guests.map(g => [g.pid, g.host?.person, g.host?.address, g.host?.fingerprint]).sort()];
}

// Reply can implicitly target a helper or a pending manual answer. Do not
// reinterpret that choice if sync changed the reply while the stash waited.
function binding(store: Store, conv: string, d: Draft) {
  const {dm, thread, overview, agentNames, groupContextPending} = store.get();
  if (!overview || groupContextPending === conv || dm?.frozen || dm?.audience_pending) throw Error(unavailable);
  const topic = d.newTopic ? "__new__" : d.topic || "";
  const {text, spans} = decode(splitMedia(d.text).typed);
  const targets = agentTargets(text, spans, d.agent);
  let recipients;
  if (thread?.id === conv) {
    // Plain device topics can name this device as host without an agent ID.
    // Bind both pins exactly as the thread supplied them, independent of Send.
    const address = thread.topic?.agent_host || thread.peer;
    const host = address === thread.peer ? thread.key : thread.agent_host_key;
    if (!thread.key.pinned || thread.key.pending || !host?.pinned || host.pending ||
        address !== thread.peer && !thread.topic?.agent_key ||
        address === overview.me.address && host.pinned !== overview.me.fingerprint ||
        thread.topic?.agent_key && thread.topic.agent_key !== host.pinned) throw Error(unavailable);
    recipients = [thread.peer, thread.key.pinned, address, host.pinned, threadAgentID(thread)];
  } else if (dm?.id === conv) recipients = audience(dm, overview, topic, spans);
  else throw Error(unavailable);
  let parent;
  if (d.replyTo) {
    const m = composerReply(dm, d.replyTo);
    const direct = thread?.messages?.find(m => m.id === d.replyTo);
    if (m && !m.deleted && (m.topic || "") === topic) {
      const ctx = {conv, dm, thread, overview, names:agentNames, canReply:true};
      const follow = !d.plainReply && replyFollowupAgent(dm || undefined, topic, ctx, d.replyTo);
      const tag = !d.plainReply && !follow && replyAgentAuthor(dm || undefined, topic, d.replyTo);
      if (tag) targets.push(tag);
      else if (follow) targets.push(follow);
      parent = [m.dir, m.from, m.claimed_key, m.pid, m.kind, follow, tag];
    } else if (direct && !direct.deleted) {
      parent = [direct.from, direct.from_key, direct.kind, !!direct.actions?.includes("reply")];
    } else throw Error(unavailable);
  }
  const agents = targets.map(pid => {
    const agent = dm?.agents?.find(a => a.pid === pid && a.can_ask && a.state === "active" && scopeMatches(a, topic));
    if (!agent) throw Error(unavailable);
    return [pid, agent.agent_id, device(agent.host, overview)];
  });
  return JSON.stringify([recipients, parent, agents]);
}

function capture(store: Store, conv: string, d: Draft) {
  const {files = [], ...draft} = d;
  const copies: File[] = [];
  const attachments = files.map(f => {
    if (f.nativeError || f.nativeReading || f.preparing) throw Error("Finish adding files or remove unavailable files first.");
    return {name:f.name, index:copies.push(f.file) - 1, mediaNote:f.mediaNote, mediaMode:f.mediaMode,
      original:f.original && f.original !== f.file ? copies.push(f.original) - 1 : undefined};
  });
  return {data:{draft, attachments, recipients:binding(store, conv, d)}, copies};
}

function unpack(data: Snapshot, copies: File[]): Draft {
  const files = data.attachments.map(a => {
    const file = draftFiles([copies[a.index]])[0];
    return {...file, name:a.name, mediaMode:a.mediaMode, mediaNote:a.mediaNote,
      original:a.original === undefined ? undefined : copies[a.original]};
  });
  return {...data.draft, files};
}

export function Stashes({conv, draft, field, sending, restored, manageOnly = false}: {
  conv: string; draft: Draft; field: RefObject<HTMLTextAreaElement | null>; sending: boolean; manageOnly?: boolean; restored: (d: Draft) => void;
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
    if (lock.current || sending || manageOnly && (action === "save" || action === "restore")) return;
    const scope = destination(store, conv);
    if (!scope || shown && scope !== shown) { store.toast(unavailable, "error"); return; }
    const start = visit.current;
    const current = () => live.current && scope === destination(store, conv);
    const shelf = stashShelf<Snapshot>(scope, current);
    const before = store.get().drafts[conv];
    const report = (e: unknown, prefix = "") => {
      const message = prefix + (e instanceof Error && !(e instanceof DOMException) ? e.message : "Storage unavailable. Check free space and try again.");
      if (current() && start === visit.current && (shown || action === "list")) setError(message);
      else if (store.isActive()) store.toast(message, "error");
    };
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
          try {
            if (binding(store, conv, before) !== data.recipients) throw Error(unavailable);
            store.saveDraftIfCurrent(conv, before, {text:"", topic:before.topic});
            releaseFiles(before.files || []);
            if (!shown) setNotice("Message stashed on this device.");
          } catch (e) {
            // The snapshot already committed. Keep its row visible even if clearing failed.
            report(e, "Message stashed. Draft not cleared. ");
          }
        } else setNotice("Message stashed. Your newer draft was kept.");
        if (!shown || start !== visit.current) return;
      } else if (action === "restore") {
        const {data, files} = await shelf.read(id);
        if (start !== visit.current) return;
        if (!current() || (data.draft.topic || "") !== (before?.topic || "") ||
            binding(store, conv, data.draft) !== data.recipients) throw Error(unavailable);
        if (occupied(before) || before !== store.get().drafts[conv]) throw Error("Stash the current draft first.");
        const next = unpack(data, files);
        try { store.saveDraftIfCurrent(conv, before, next); } catch (e) { releaseFiles(next.files || []); throw e; }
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
      report(e);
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
      {manageOnly && <p className="py-2 text-text-2">Restore is unavailable while writing is paused.</p>}
      {!manageOnly && occupied(draft) && <Button variant="act" disabled={!!busy} onClick={() => void run("save")}>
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
          <Button size="sm" disabled={!!busy || manageOnly || occupied(draft)} onClick={() => void run("restore", id)}>Restore</Button>
          {confirm === id ? <>
            <Button size="sm" variant="danger" onClick={() => void run("delete", id)}>Confirm delete</Button>
            <Button size="sm" variant="ghost" onClick={() => setConfirm("")}>Cancel</Button>
          </> : <Button size="sm" variant="ghost" disabled={!!busy} onClick={() => setConfirm(id)}>Delete</Button>}
        </div>
      </div>)}
    </Sheet>
  </>;
}
