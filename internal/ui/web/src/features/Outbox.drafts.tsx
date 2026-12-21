import { useMemo, useState } from "react";
import { IconFileText, IconPaperclip } from "@tabler/icons-react";
import { useAgentNames, useApp } from "../context";
import type { T } from "../api";
import { firstLine, historicalAgentName, personName, threadRow } from "../model";
import { useStore, type Draft, type Open, type View } from "../store";
import { decode } from "./Composer.mentions";
import { Empty, SearchBox, rowMeta, rowText, rowTitle, searchInput } from "./Outbox.parts";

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

/** Drafts use their original conversation key. Opening never chooses another
 * topic, agent or person's main chat, and leaves the stored draft untouched. */
export function DraftsView() {
  const store = useApp();
  const drafts = useStore(store, s => s.drafts);
  const views = useStore(store, s => s.views);
  const dm = useStore(store, s => s.dm);
  const thread = useStore(store, s => s.thread);
  const overview = useStore(store, s => s.overview);
  const names = useAgentNames();
  const [query, setQuery] = useState("");
  const rows = useMemo(() => Object.entries(drafts)
    .filter(([, draft]) => !!draft.text || !!draft.files?.length)
    .map(([id, draft]) => {
      const view = views[id] || (dm?.id === id ? dm : thread?.id === id ? thread : undefined);
      const destination = draftDestination(id, draft, view, overview, names);
      const files = draft.files || [];
      // The words as the composer shows them, not their mention markup.
      const text = decode(draft.text).text;
      return { id, text, files, ...destination,
        search: [id, destination.title, destination.scope, text, ...files.map(f => f.name)].join(" ").toLocaleLowerCase() };
    }), [drafts, views, dm, thread, overview, names]);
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
        {shown.map(row => <li key={row.id}>
          <button type="button" onClick={() => void store.open(row.target)}
            className="block w-full min-w-0 rounded-xl px-2 py-2.5 text-left hover:bg-sunken focus-visible:outline-3 focus-visible:outline-agent-ink">
            <span className={rowTitle}>{row.title}</span>
            {row.text.trim() && <span className={rowText}>{firstLine(row.text, 160)}</span>}
            {!!row.files.length && <span className="flex min-w-0 items-center gap-1 text-[14.5px]">
              <IconPaperclip size={15} className="shrink-0" aria-hidden="true" />
              <span className="truncate">{row.files.map(file => file.name).join(", ")}</span>
            </span>}
            {row.scope && <span className={rowMeta}><span className="truncate">{row.scope}</span></span>}
          </button>
        </li>)}
      </ul>}
    </section>
  );
}
