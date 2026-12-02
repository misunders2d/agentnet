// Messages in the chat list's search (GET /api/search): after the matching
// chats, the messages themselves, newest first, as Telegram's global
// search lists them ("Found N messages": the chat, its sender, the date
// and the text with the query highlighted; choosing one opens the chat at
// that message). All, Links and Files narrow it, as Telegram's search
// tabs do. Each device searches what it holds; nothing goes to the relay.
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { useAgentNames, useApp } from "../context";
import { useStore } from "../store";
import type { T } from "../api";
import { TOPICS, chatList, threadRow, when } from "../model";
import { personAt } from "./ChatList.words";
import { usePagedChoices } from "./Conversation.choices";
import { AgentAvatar, PersonAvatar } from "../ui/Avatar";
import { Button } from "../ui/Button";

export type SearchScope = "all" | "links" | "files";
export const searchScopes: { id: SearchScope; label: string }[] = [
  { id: "all", label: "All" }, { id: "links", label: "Links" }, { id: "files", label: "Files" },
];
const SEARCH_PAGE = 20;
const hitKey = (h: T.SearchHit) => h.kind + "/" + (h.conv || h.thread || "") + "/" + h.id;

/** Where a hit opens: its chat (or agent topic) at that message. */
export function hitOpen(h: T.SearchHit) {
  return h.kind === "thread"
    ? { kind: "thread" as const, id: h.thread || h.id, peer: h.peer, focus: h.id }
    : { kind: "dm" as const, id: h.conv || "", focus: h.id };
}

/** Highlight: the query's words marked in plain text (never HTML). */
export function Highlighted({ text, words }: { text: string; words: string[] }) {
  const parts = useMemo(() => {
    const ws = words.filter(Boolean).map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
    if (!ws.length) return [text];
    const re = new RegExp("(" + ws.join("|") + ")", "giu");
    return text.split(re);
  }, [text, words]);
  return <>{parts.map((p, i) => i % 2 ? <mark key={i} className="rounded-sm bg-act px-0.5 text-act-ink">{p}</mark> : p)}</>;
}

export function MessageResults({ query, scope, onState }: {
  query: string; scope: SearchScope;
  onState: (s: { count: number; done: boolean }) => void;
}) {
  const store = useApp();
  const overview = useStore(store, (s) => s.overview);
  const revision = useStore(store, (s) => s.contentRevision);
  const names = useAgentNames();
  const [q, setQ] = useState(query.trim());
  useEffect(() => { const timer = setTimeout(() => setQ(query.trim()), TOPICS.searchDelay); return () => clearTimeout(timer); }, [query]);
  const long = [...q].length >= TOPICS.searchMin && !!overview?.message_search;
  const filter = scope === "all" ? "" : scope;
  const page = usePagedChoices<T.SearchHit>(long, "message-search/" + filter + "/" + q, revision, SEARCH_PAGE, hitKey, async (before, limit) => {
    const p = await store.api.search({ q, filter, before, limit: Math.min(limit, 50) });
    const rows = p.hits || [];
    return { rows, total: rows.length + (p.next ? 1 : 0), next: p.next };
  });
  const settled = !long || (!page.loading && (page.loaded || !!page.error)) && q === query.trim();
  useEffect(() => onState({ count: page.rows.length, done: settled }), [page.rows.length, settled]);
  const words = useMemo(() => q.toLowerCase().split(/\s+/).filter(Boolean), [q]);
  const agents = useMemo(() => new Map(chatList(overview, names).filter((i) => i.open.kind === "thread").map((i) => [i.peer || "", i.title])), [overview, names]);
  const chats = useMemo(() => {
    const m = new Map<string, string>();
    for (const i of chatList(overview, names)) {
      if (i.open.kind !== "dm") continue;
      m.set(i.open.id, i.title);
      for (const c of i.conversations || []) m.set(c.id, i.title);
    }
    return m;
  }, [overview, names]);
  if (!long) return null;
  const where = (h: T.SearchHit) => h.kind === "thread"
    ? agents.get(h.peer || "") || threadRow(h.peer || "", overview, names).title
    : chats.get(h.conv || "") || "Chat";
  const who = (h: T.SearchHit): { label: string; face: ReactNode } => {
    if (h.dir === "out") return { label: "You", face: <PersonAvatar name={overview?.person?.label || "Me"} seed={overview?.person?.person || "me"} size={36} /> };
    if (h.kind === "thread") return { label: where(h), face: <AgentAvatar seed={h.peer || h.from} size={36} /> };
    const p = personAt(h.from, overview);
    return { label: p?.label || "Someone", face: <PersonAvatar name={p?.label || "Someone"} seed={p?.person || p?.address || h.from} size={36} /> };
  };
  const heading = scope === "links" ? "Links" : scope === "files" ? "Files" : "Messages";
  if (scope === "all" && settled && !page.error && !page.rows.length) return null; // the list says "Nothing matches" when nothing does
  return (
    <div className="px-2 pt-4 lg:px-1" data-part="message-results">
      <h2 className="px-4 pb-1 text-[12px] font-extrabold uppercase tracking-[.08em] text-muted lg:px-3">{heading}</h2>
      {page.error && <p role="alert" className="px-4 text-[14px] text-danger lg:px-3">Messages couldn’t be searched: {page.error} <Button size="sm" onClick={page.retry}>Try again</Button></p>}
      {!page.error && page.loading && !page.rows.length && <p role="status" className="px-4 py-2 text-[14px] text-text-2 lg:px-3">Searching messages…</p>}
      {!page.error && settled && !page.rows.length && (
        <p className="px-4 py-2 text-[14px] text-text-2 [overflow-wrap:anywhere] lg:px-3">
          {scope === "links" ? "No links match “" + q + "”." : "No files match “" + q + "”."}
        </p>
      )}
      {page.rows.length > 0 && (
        <ul aria-label={"Matching " + heading.toLowerCase()} className="px-2"
          onKeyDown={(e) => {
            if (!["ArrowUp", "ArrowDown"].includes(e.key)) return;
            const rows = [...e.currentTarget.querySelectorAll<HTMLButtonElement>('[data-part="message-hit"]')];
            const i = rows.indexOf(e.target as HTMLButtonElement);
            if (i < 0) return;
            const next = i + (e.key === "ArrowDown" ? 1 : -1);
            if (next < 0) return; // the list above takes it (ChatList)
            e.preventDefault();
            rows[Math.min(next, rows.length - 1)]?.focus();
          }}>
          {page.rows.map((h) => {
            const s = who(h), place = where(h), topic = h.kind === "thread" ? h.thread_title : h.topic_title;
            return (
              <li key={hitKey(h)}>
                <button type="button" data-part="message-hit" onClick={() => void store.open(hitOpen(h))}
                  aria-label={s.label + " in " + place + (topic ? ", " + topic : "") + ", " + when(h.at) + ": " + h.text}
                  className="flex min-h-11 w-full items-start gap-3 rounded-2xl px-2 py-2 text-left hover:bg-sunken focus-visible:outline-2 focus-visible:outline-agent-ink">
                  <span className="pt-0.5">{s.face}</span>
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-2">
                      <span className="min-w-0 flex-1 truncate text-[15px] font-bold">{place}{topic ? <span className="font-semibold text-text-2"> · {topic}</span> : null}</span>
                      <time dateTime={h.at} className="shrink-0 text-[12px] font-semibold text-muted tnum">{when(h.at)}</time>
                    </span>
                    <span className="mt-0.5 line-clamp-2 text-[13.5px] text-text-2 [overflow-wrap:anywhere]" data-part="message-hit-text">
                      <span className="font-semibold text-ink">{s.label}: </span>
                      {scope === "files" && h.files?.length ? <Highlighted text={h.files.join(", ")} words={words} /> : <Highlighted text={h.text} words={words} />}
                    </span>
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {page.next && !page.error && (
        <div className="flex justify-center px-4 pt-1 lg:px-3">
          <Button size="sm" variant="outline" disabled={page.loading} onClick={page.more}>Show more {heading.toLowerCase()}</Button>
        </div>
      )}
    </div>
  );
}
