import { useEffect, useRef, useState } from "react";
import { IconLink } from "@tabler/icons-react";
import { errorText, type T } from "../api";
import { useApp, useWide } from "../context";
import { Button, IconButton } from "../ui/Button";
import { Sheet } from "../ui/Sheet";

const topicID = /^[0-9a-f]{32}$/;

type ScopeMeta = { rev: number; writer: string };

// A draft edits one scope's independent LWW register: "" is the whole group
// (Main and every topic, every legacy link), otherwise one exact topic id
// (MEL-914). Scope and pinned topic are captured when editing starts so moving
// topics never saves into another topic.
type Draft = { base: ScopeMeta; baseLinks: T.ResourceLink[]; scope: string; topic: string; links: T.ResourceLink[]; editingSave?: number };

type PendingSave = {
  links: T.ResourceLink[];
  base: ScopeMeta;
  accepted?: ScopeMeta;
  status: "saving" | "saved" | "failed";
  error: string;
  gen: number;
};

const scopeMeta = (r: T.ConversationResources, scope: string): ScopeMeta => {
  if (!scope) return { rev: r.rev, writer: r.writer };
  const m = r.topic_meta?.[scope];
  return { rev: m?.rev ?? 0, writer: m?.writer ?? "" };
};

const scopeLinks = (r: T.ConversationResources, scope: string) =>
  (scope ? r.topics?.[scope] ?? [] : r.links ?? []).map(link => ({ name: link.name, url: link.url }));

// The optional projection is also the read capability: guests and agent hosts
// never receive it. Drafts and pending optimistic saves stay local across pushes.
export function ConversationLinks({ thread, topic }: { thread: T.DMThread; topic: string }) {
  const store = useApp();
  const wide = useWide();
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [pending, setPending] = useState<Record<string, PendingSave>>({});
  const [error, setError] = useState("");
  const genRef = useRef(0);
  const openRef = useRef(open);
  openRef.current = open;
  const convRef = useRef(thread.id);
  convRef.current = thread.id;

  useEffect(() => {
    setDraft(null);
    setPending({});
    setError("");
  }, [thread.id]);

  const resources = thread.resources;
  // Reconcile settled optimistic saves once the host projection catches up.
  useEffect(() => {
    if (!resources) return;
    setPending(prev => {
      let changed = false;
      const next: Record<string, PendingSave> = {};
      for (const [scope, entry] of Object.entries(prev)) {
        const cur = scopeMeta(resources, scope);
        if (entry.status === "saved" && (cur.rev !== entry.base.rev || cur.writer !== entry.base.writer)) {
          changed = true;
          continue;
        }
        next[scope] = entry;
      }
      return changed ? next : prev;
    });
  }, [resources]);

  if (thread.kind !== "group" || thread.role !== "member" || !resources) return null;
  const inTopic = topicID.test(topic);
  const groupPending = pending[""];
  const topicPending = inTopic ? pending[topic] : undefined;
  // The write returns the exact saved scope before the next chat read. Edit
  // the links on screen with that revision. A different push takes precedence.
  const localSave = (scope: string) => {
    const p = pending[scope];
    if (!p || p.status === "failed") return;
    if (p.status === "saving") return p;
    const cur = scopeMeta(resources, scope);
    if (cur.rev === p.base.rev && cur.writer === p.base.writer) return p;
  };
  const visibleLinks = (scope: string) => localSave(scope)?.links ?? scopeLinks(resources, scope);
  const visibleMeta = (scope: string) => localSave(scope)?.accepted ?? scopeMeta(resources, scope);
  const groupLinks = visibleLinks("");
  const topicLinks = inTopic ? visibleLinks(topic) : [];
  const editable = !thread.frozen;
  const draftMeta = draft ? visibleMeta(draft.scope) : null;
  const changed = !!draft && !!draftMeta && (draft.base.rev !== draftMeta.rev || draft.base.writer !== draftMeta.writer);
  const topicTitle = (id: string) => thread.topics?.find(t => t.id === id)?.title || "this topic";
  const edit = (scope = inTopic ? topic : "", pinned = inTopic ? topic : "", seedLinks?: T.ResourceLink[], seedBase?: ScopeMeta) => {
    const currentLinks = visibleLinks(scope), saving = localSave(scope);
    setDraft({ base: seedBase ?? saving?.accepted ?? saving?.base ?? scopeMeta(resources, scope), baseLinks: currentLinks, scope, topic: pinned, links: seedLinks ?? currentLinks,
      editingSave: !seedBase && saving?.status === "saving" ? saving.gen : undefined });
    setError("");
  };
  const modified = !!draft && JSON.stringify(draft.links) !== JSON.stringify(draft.baseLinks);
  const close = (value: boolean) => {
    setOpen(value);
    if (!value) { setDraft(null); setError(""); }
  };
  const update = (index: number, field: "name" | "url", value: string) => {
    setDraft(current => current && ({ ...current, links: current.links.map((link, i) => i === index ? { ...link, [field]: value } : link) }));
  };
  const submit = (scope: string, links: T.ResourceLink[], base: ScopeMeta) => {
    const api = store.api, convID = thread.id, gen = ++genRef.current;
    // Apply immediate local feedback before waiting for the backend; Close and
    // unrelated controls remain immediately usable while saving reconciles.
    setDraft(null);
    setError("");
    setPending(prev => ({ ...prev, [scope]: { links, base, status: "saving", error: "", gen } }));
    void api.setConversationResources({ conv: convID, ...(scope ? { topic: scope } : {}), links, rev: base.rev, writer: base.writer }).then(result => {
      if (!store.isActive() || convRef.current !== convID) return;
      const accepted = scopeMeta(result, scope), savedLinks = scopeLinks(result, scope);
      setPending(prev => prev[scope]?.gen === gen ? { ...prev, [scope]: { ...prev[scope], status: "saved", links: savedLinks, accepted } } : prev);
      setDraft(d => d?.editingSave === gen ? { ...d, base: accepted, baseLinks: savedLinks, editingSave: undefined } : d);
      store.toast(scope ? "Topic links saved." : "Group links saved.", "ok");
      void store.refetch();
    }, e => {
      if (!store.isActive() || convRef.current !== convID) return;
      const msg = errorText(e);
      setPending(prev => prev[scope]?.gen === gen ? { ...prev, [scope]: { ...prev[scope], status: "failed", error: msg } } : prev);
      if (!openRef.current) store.toast(msg, "error");
    });
  };
  const save = () => {
    if (!draft || !editable) return;
    const links = draft.links.map(link => ({ name: link.name.trim(), url: link.url.trim() }));
    for (const link of links) {
      if (!link.name || /\p{Cc}/u.test(link.name)) { setError("Give every link a name without control characters."); return; }
      try {
        const url = new URL(link.url);
        if (!/^https?:$/.test(url.protocol) || !url.hostname || url.username || url.password) throw Error();
      } catch { setError("Use a full http:// or https:// URL without a username or password."); return; }
    }
    submit(draft.scope, links, draft.base);
  };
  const scopeStatus = (scope: string, entry?: PendingSave) => {
    if (!entry) return null;
    if (entry.status === "saving") return <p role="status" className="mt-1 text-[14px] text-text-2">Saving…</p>;
    if (entry.status === "failed") {
      const cur = scopeMeta(resources, scope);
      const stale = cur.rev !== entry.base.rev || cur.writer !== entry.base.writer;
      return <div role="alert" className="mt-2 rounded-xl border border-danger/40 bg-sunken p-2.5 text-[14px]">
        <p className="font-semibold text-danger">Not saved: {entry.error}</p>
        {stale && <p className="mt-1 text-text-2">Links changed while your save failed. Retry won’t overwrite newer links—review your draft or discard it.</p>}
        <div className="mt-2 flex flex-wrap gap-2">
          <Button size="sm" onClick={() => submit(scope, entry.links, entry.base)}>Retry</Button>
          <Button size="sm" variant="outline" onClick={() => { setPending(prev => { const n = { ...prev }; delete n[scope]; return n; }); edit(scope, inTopic ? topic : "", entry.links, entry.base); }}>Edit draft</Button>
          <Button size="sm" variant="ghost" onClick={() => setPending(prev => { const n = { ...prev }; delete n[scope]; return n; })}>Discard</Button>
        </div>
      </div>;
    }
    return null;
  };
  const field = "min-h-12 w-full min-w-0 rounded-xl stroke bg-surface px-3.5 text-[16px] text-ink outline-none focus-visible:outline-3 focus-visible:outline-agent-ink";
  const list = (links: T.ResourceLink[], empty: string) => links.length ? <ul className="flex flex-col gap-2">
    {links.map((link, index) => <li key={index} className="min-w-0"><a href={link.url} target="_blank" rel="noopener noreferrer" className="block min-h-11 rounded-xl px-2 py-2 font-bold underline [overflow-wrap:anywhere] hover:bg-sunken">{link.name}<span className="mt-0.5 block text-[14px] font-normal text-text-2">{link.url}</span></a></li>)}
  </ul> : <p className="text-text-2">{empty}</p>;
  const heading = "mb-1 text-[14px] font-bold text-text-2";
  const draftSaving = !!draft && pending[draft.scope]?.status === "saving";
  return <>
    {/* A phone header has room for icons only (MEL-887); the name stays "Links". */}
    {wide ? <Button variant="ghost" size="sm" className="shrink-0" icon={<IconLink size={19} />} onClick={() => setOpen(true)}>Links</Button>
      : <IconButton label="Links" className="shrink-0" onClick={() => setOpen(true)}><IconLink size={21} /></IconButton>}
    <Sheet open={open} onOpenChange={close} title={inTopic ? "Links" : "Group links"}
      description={inTopic ? "Links for this topic, and links shared with the whole group. Guests don’t receive them." : "Named links shared with group members, shown in Main and every topic. Guests don’t receive them."}
      footer={<div className="flex flex-col gap-2">
        {error && <p role="alert" className="text-[14px] font-semibold text-danger">{error}</p>}
        {draft ? <>
          {changed && <p role="status" className="text-[14px] text-text-2">The links changed while you were editing. Your draft is kept; saving this revision will fail. Load the latest links to edit them instead.</p>}
          {changed && <Button variant="outline" onClick={() => edit(draft.scope, draft.topic)}>Discard draft and load latest links</Button>}
          <Button disabled={draftSaving || !editable} onClick={save}>{draft.scope ? "Save topic links" : "Save group links"}</Button>
          <Button variant="ghost" onClick={() => { setDraft(null); setError(""); }}>Cancel edit</Button>
        </> : editable && <Button onClick={() => edit()}>Edit links</Button>}
        <Button variant="ghost" onClick={() => close(false)}>Close</Button>
      </div>}>
      {draft ? <div className="flex flex-col gap-4">
        {draft.topic ? <fieldset disabled={!editable} className="min-w-0 rounded-2xl bg-sunken p-3">
          <legend className="px-1 text-[14px] font-bold">Show these links in</legend>
          {[{ scope: draft.topic, label: "This topic only", hint: "“" + topicTitle(draft.topic) + "”. Not in Main or other topics." },
            { scope: "", label: "Whole group", hint: "Main and every topic." }].map(option =>
            <label key={option.scope || "group"} className="flex min-h-11 items-start gap-3 py-1.5">
              <input type="radio" name="link-scope" className="mt-1 size-5 shrink-0" checked={draft.scope === option.scope}
                disabled={modified && draft.scope !== option.scope} onChange={() => edit(option.scope, draft.topic)} />
              <span className="min-w-0"><span className="block font-bold">{option.label}</span><span className="block text-[14px] text-text-2 [overflow-wrap:anywhere]">{option.hint}</span></span>
            </label>)}
          {modified && <p className="text-[14px] text-text-2">Save or cancel this edit to change where links show.</p>}
        </fieldset> : <p className="text-[14px] text-text-2">These links show in Main and every topic of the group.</p>}
        {draft.links.map((link, index) => <fieldset key={index} disabled={!editable} className="min-w-0 rounded-2xl bg-sunken p-3">
          <legend className="px-1 text-[14px] font-bold">Link {index + 1}</legend>
          <label className="block text-[14px] font-bold">Name<input className={field + " mt-1"} value={link.name} autoComplete="off" onChange={e => update(index, "name", e.target.value)} /></label>
          <label className="mt-3 block text-[14px] font-bold">URL<input className={field + " mt-1"} type="url" inputMode="url" autoComplete="off" spellCheck={false} value={link.url} onChange={e => update(index, "url", e.target.value)} /></label>
          <Button variant="ghost" size="sm" className="mt-2" onClick={() => setDraft(current => current && ({ ...current, links: current.links.filter((_, i) => i !== index) }))}>Remove link {index + 1}</Button>
        </fieldset>)}
        {!draft.links.length && <p className="text-text-2">{draft.scope ? "No links. Save to clear this topic’s links, or add one." : "No links. Save to clear the group’s links, or add one."}</p>}
        <Button variant="outline" disabled={!editable} onClick={() => setDraft(current => current && ({ ...current, links: [...current.links, { name: "", url: "" }] }))}>Add link</Button>
      </div> : inTopic ? <div className="flex flex-col gap-4">
        <section aria-label="This topic’s links"><h3 className={heading}>This topic</h3>{list(topicLinks, "No links for this topic yet.")}{scopeStatus(topic, topicPending)}</section>
        <section aria-label="Whole group links"><h3 className={heading}>Whole group</h3>{list(groupLinks, "No group links yet.")}{scopeStatus("", groupPending)}</section>
      </div> : <div>{list(groupLinks, "No links yet.")}{scopeStatus("", groupPending)}</div>}
    </Sheet>
  </>;
}
