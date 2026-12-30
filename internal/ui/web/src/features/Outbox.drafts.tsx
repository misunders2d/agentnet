import { useEffect, useMemo, useState } from "react";
import { IconFileText, IconPaperclip, IconTrash } from "@tabler/icons-react";
import { useAgentNames, useApp } from "../context";
import type { T } from "../api";
import { firstLine, historicalAgentName, personName, threadRow } from "../model";
import { useStore, type Draft, type Open, type View } from "../store";
import { decode } from "./Composer.mentions";
import { memberPerson, mergedDraftDestination } from "../draft-recovery";
import { savedReadOnly } from "../saved-storage";
import { Confirm } from "./Message.actions";
import { Empty, SearchBox, rowIcon, rowMeta, rowText, rowTitle, searchInput } from "./Outbox.parts";

function draftDestination(id: string, draft: Draft, view: View | undefined, overview: T.Overview | null, names: Record<string, string>) {
  const dm = view && typeof view.peer !== "string" ? view as T.DMThread : undefined;
  const thread = view && typeof view.peer === "string" ? view as T.Thread : undefined;
  const summary = overview?.dms?.find(d => d.id === id);
  const topic = thread?.topic || overview?.threads?.find(t => t.id === id) || overview?.topics?.find(t => t.latest.id === id)?.latest;
  const isDM = !!dm || !!summary || !thread && !topic && /^[a-f0-9]{64}$/.test(id);
  const peer = thread?.peer || topic?.peer;
  const target: NonNullable<Open> = isDM ? { kind: "dm", id } : { kind: "thread", id, ...(peer ? { peer } : {}) };
  const room = dm || summary;
  const row = peer && topic ? threadRow(peer, overview, names, topic) : undefined;
  const title = room ? room.kind === "group" ? room.title || "Group" : personName(room.peer) : row?.title || "Saved conversation";
  const agent = dm?.agents?.find(a => a.pid === draft.agent);
  const scope = [
    row?.subtitle || (!isDM ? "Original agent selection" : undefined),
    draft.newTopic ? "New topic" : draft.topic ? dm?.topics?.find(t => t.id === draft.topic)?.title || "Saved topic" : isDM ? "Main" : topic?.title,
    draft.agent ? agent?.agent_id ? historicalAgentName(agent.agent_id, names) : "Saved agent selection" : undefined,
    draft.replyTo ? "Reply draft" : undefined,
  ].filter(Boolean).join(" · ");
  return { target, title, scope };
}

/** Only missing DM keys need a lookup. Keep just the identity for display.
 * Opening always reads the original key again before offering any text. */
export function DraftsView() {
  const store = useApp();
  const drafts = useStore(store, s => s.drafts);
  const views = useStore(store, s => s.views);
  const dm = useStore(store, s => s.dm);
  const thread = useStore(store, s => s.thread);
  const overview = useStore(store, s => s.overview);
  const names = useAgentNames();
  const [query, setQuery] = useState("");
  const [deleting, setDeleting] = useState<{ id: string; draft: Draft; title: string }>();
  const [merged, setMerged] = useState<Record<string, { id: string; person: string }>>({});
  const missing = Object.keys(drafts).filter(id => (drafts[id].text || drafts[id].files?.length) &&
    /^[a-f0-9]{64}$/.test(id) && !overview?.dms?.some(d => d.id === id)).join(",");
  // Activity, timestamps and ordering change on every push. Only changes
  // to the candidate member DMs can invalidate a lookup.
  const recipients = useMemo(() => missing && JSON.stringify(overview?.dms?.filter(memberPerson)
    .map(d => [d.id, memberPerson(d)]).sort()), [missing, overview?.dms]);
  useEffect(() => {
    setMerged({});
    if (!missing || !recipients) return;
    let left = false;
    for (const id of missing.split(",")) {
      void store.api.dm(id).then(view => {
        if (left) return;
        const row = mergedDraftDestination(id, view, store.get().overview);
        if (row) setMerged(old => ({ ...old, [id]: { id: row.id, person: memberPerson(row) } }));
      }).catch(() => { /* The original is still available to open, retry or delete. */ });
    }
    return () => { left = true; };
  }, [store, missing, recipients]);
  const rows = useMemo(() => Object.entries(drafts)
    .filter(([, draft]) => !!draft.text || !!draft.files?.length)
    .map(([id, draft]) => {
      const view = views[id] || (dm?.id === id ? dm : thread?.id === id ? thread : undefined);
      const destination = draftDestination(id, draft, view, overview, names);
      const link = merged[id];
      const moved = link && !overview?.dms?.some(d => d.id === id) &&
        overview?.dms?.find(d => d.id === link.id && memberPerson(d) === link.person);
      if (moved) {
        destination.title = personName(moved.peer);
        destination.scope = "Earlier chat · " + destination.scope;
      }
      const files = draft.files || [];
      // The words as the composer shows them, not their mention markup.
      const text = decode(draft.text).text;
      return { id, draft, text, files, merged: moved ? link : undefined, ...destination,
        search: [id, destination.title, destination.scope, text, ...files.map(f => f.name)].join(" ").toLocaleLowerCase() };
    }), [drafts, views, dm, thread, overview, names, merged]);
  const shown = useMemo(() => {
    const find = query.trim().toLocaleLowerCase();
    return find ? rows.filter(row => row.search.includes(find)) : rows;
  }, [rows, query]);

  return (
    <section aria-label="Drafts">
      {rows.length > 0 && <SearchBox>
        <input type="search" aria-label="Search drafts" placeholder="Search drafts" value={query} onChange={e => setQuery(e.target.value)}
          className={searchInput} />
      </SearchBox>}
      {!rows.length ? <Empty icon={<IconFileText size={24} />} title="No drafts">Messages you start writing appear here.</Empty>
        : !shown.length ? <p role="status" className="py-6 text-center text-[14px] text-text-2">No drafts match your search.</p> : <ul className="mt-2 divide-y divide-hairline">
        {shown.map(row => <li key={row.id} className="flex items-center">
          <button type="button" data-open-draft onClick={() => void store.open(row.target, true, { draft: row.draft, destination: row.merged })}
            className="block flex-1 min-w-0 rounded-xl px-2 py-2.5 text-left hover:bg-sunken focus-visible:outline-3 focus-visible:outline-agent-ink">
            <span className={rowTitle}>{row.title}</span>
            {row.text.trim() && <span className={rowText}>{firstLine(row.text, 160)}</span>}
            {!!row.files.length && <span className="flex min-w-0 items-center gap-1 text-[14.5px]">
              <IconPaperclip size={15} className="shrink-0" aria-hidden="true" />
              <span className="truncate">{row.files.map(file => file.name).join(", ")}</span>
            </span>}
            {row.scope && <span className={rowMeta}><span className="truncate">{row.scope}</span></span>}
          </button>
          {!savedReadOnly() && <button type="button" className={rowIcon} aria-label={"Delete draft for " + row.title}
            onClick={() => setDeleting(row)}><IconTrash size={19} /></button>}
        </li>)}
      </ul>}
      <Confirm open={!!deleting} title="Delete this draft?" ok="Delete draft" onOpenChange={open => { if (!open) setDeleting(undefined); }}
        onOk={() => { if (deleting) store.deleteDraft(deleting.id, deleting.draft); }}>
        <p className="line-clamp-3 wrap-anywhere">Remove the unsent message and its attachments for {deleting?.title} from this device?</p>
      </Confirm>
    </section>
  );
}
