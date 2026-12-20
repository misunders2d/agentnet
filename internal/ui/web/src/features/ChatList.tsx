// The chat list: the people, groups and agents this person talks with,
// newest first, with what waits for them on top. Phones show it as the
// Chats tab; desktops keep it as the middle column beside the open chat.
import { useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import { IconChevronRight, IconClock, IconRobot, IconSearch, IconX } from "@tabler/icons-react";
import { useAgentNames, useApp, useWide } from "../context";
import { useStore, type Open } from "../store";
import type { T } from "../api";
import { Reason, TOPICS, askerWords, convTitle, currentAgentTarget, decidable, directoryPresence, firstLine, personOf, senderOf, type ChatItem } from "../model";
import { useNeedsYou } from "./Approvals";
import { ChatRow } from "./ChatList.row";
import { chatItems, personAt } from "./ChatList.words";
import { GroupInvitations } from "./ChatList.invites";
import { GroupChanges } from "./GroupAdmin";
import { warmPictures } from "./Message.files";
import { TopicResults } from "./ChatList.topics";
import { MessageResults, searchScopes, type SearchScope } from "./ChatList.messages";
import { CandidateRow, NewChatButton, StartingChat, candidates, matches, useStartChat } from "./NewChat";
import { WorkspacePill } from "./WorkspaceSwitcher";
import { AgentAvatar, PersonAvatar } from "../ui/Avatar";
import { Button, IconButton } from "../ui/Button";
import { words } from "../skin/brand";
import { outboxAttention } from "../outbox-attention";
import { Outbox } from "./Outbox";

type Filter = "all" | ChatItem["kind"];
const filters: { id: Filter; label: string }[] = [
  { id: "all", label: "All" }, { id: "person", label: "People" }, { id: "agent", label: "Agents" }, { id: "group", label: "Groups" },
];
const sections: { kind: ChatItem["kind"]; label: string }[] = [
  { kind: "group", label: "Groups" }, { kind: "person", label: "DMs" }, { kind: "agent", label: "Agents" },
];
const listModeKey = "agentnet.chat-list-mode";

function readListMode() {
  try { return localStorage.getItem(listModeKey) === "recent" ? "recent" : "grouped"; }
  catch { return "grouped"; }
}

// The title's highlighter stripe (--an-title-stripe): Comic's yellow in light; in
// dark the same yellow at about a third, so the light letters stay readable.
const stripe = "relative z-0 after:absolute after:-left-1 after:-right-1.5 after:bottom-0.5 after:-z-10 after:h-[38%] after:-rotate-[1.5deg] after:rounded after:bg-title-stripe after:content-['']";

const isMac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);

export function ChatList() {
  const store = useApp();
  const wide = useWide();
  const overview = useStore(store, (s) => s.overview);
  const loadError = useStore(store, (s) => s.loadError);
  const open = useStore(store, (s) => s.open);
  const pending = useStore(store, (s) => s.pending);
  const tab = useStore(store, (s) => s.tab);
  // The chosen row lights up at once (on a phone too, while its chat loads).
  const lit = wide ? pending ?? open : pending;
  const agentNames = useAgentNames();
  // A press, or a mouse resting on a row, loads that chat ahead, and its
  // newest pictures: it then opens at once, pictures and all.
  // A mouse sweeping the list loads one chat at a time: the one under it when
  // the load before is done, not every row it crossed (MEL-748 S5).
  const hover = useRef(0), hovering = useRef(false), wanted = useRef<Open>(null);
  const load = (o: Open) => store.prefetch(o).then((v) => { if (v) warmPictures(store.api, v.messages); });
  const loadHovered = (o: Open) => {
    if (hovering.current) { wanted.current = o; return; }
    hovering.current = true;
    void load(o).finally(() => {
      hovering.current = false;
      const next = wanted.current;
      wanted.current = null;
      if (next) loadHovered(next);
    });
  };
  const ahead = (o: Open, e: ReactPointerEvent) => {
    clearTimeout(hover.current);
    if (e.type === "pointerdown") void load(o);
    else if (e.pointerType === "mouse") hover.current = window.setTimeout(() => loadHovered(o), 120);
  };
  const leave = (o: Open) => { clearTimeout(hover.current); if (wanted.current?.id === o?.id) wanted.current = null; };
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const [mode, setMode] = useState(readListMode);
  const [collapsed, setCollapsed] = useState<Partial<Record<ChatItem["kind"], boolean>>>({});
  const [searching, setSearching] = useState(false);
  const [topicHits, setTopicHits] = useState(0); // topics the search found (ChatList.topics.tsx)
  const [scope, setScope] = useState<SearchScope>("all"); // the search's All, Links or Files (ChatList.messages.tsx)
  const [found, setFound] = useState({ count: 0, done: true }); // messages the search found
  const search = useRef<HTMLInputElement>(null);
  const results = useRef<HTMLUListElement>(null);
  const messages = useRef<HTMLDivElement>(null);

  const items = useMemo(() => chatItems(overview, agentNames), [overview, agentNames]);
  const threads = useMemo(() => new Map((overview?.threads || []).map((t) => [t.id, t])), [overview]);
  const summaries = useMemo(() => new Map((overview?.dms || []).map((d) => [d.id, d])), [overview]);
  const directory = overview?.directory;
  const onlineFor = useMemo(() => directoryPresence(directory), [directory]);
  const kinds = new Set(items.map((i) => i.kind));
  const shownFilters = kinds.size > 1 ? filters.filter((f) => f.id === "all" || kinds.has(f.id)) : [];
  const q = query.trim();
  // Outbox is a filter of Chats (owner, 2026-12-20): scheduled messages,
  // drafts and reminders. A search always looks through the chats.
  const outbox = tab === "outbox" && !q;
  const due = outboxAttention(overview).total;
  const toChats = () => { if (tab === "outbox") store.showTab("chats"); };
  const outboxChip = (
    <button type="button" aria-pressed={outbox} data-part="outbox-open" onClick={() => store.showTab("outbox")}
      aria-label={"Outbox" + (due ? ", " + due + " " + (due === 1 ? "reminder" : "reminders") + " due" : "")}
      title="Scheduled messages, drafts and reminders" className="group min-w-11 shrink-0 py-1 lg:py-1.5">
      <span className={"flex h-9 min-w-11 items-center justify-center gap-1 whitespace-nowrap rounded-full px-2 text-[14px] font-bold stroke transition-colors duration-200 ease-out-soft lg:h-8 @max-[20rem]:px-0.5 "
        + (outbox ? "bg-ink text-canvas" : "bg-surface text-ink group-hover:bg-sunken")}>
        <IconClock size={16} stroke={2.2} aria-hidden="true" className="@max-[20rem]:hidden" />Outbox
        {due > 0 && <span aria-hidden="true" className="min-w-5 rounded-full bg-danger px-1 text-center text-[13px] font-bold leading-5 text-on-danger tnum">{due}</span>}
      </span>
    </button>
  );
  const grouped = wide && mode === "grouped" && !q && kinds.size > 1;
  const active: Filter = wide && mode === "grouped" || filter === "all" || !kinds.has(filter) ? "all" : filter;
  const shown = items.filter((i) => (active === "all" || i.kind === active)
    && matches(q, i.title, i.subtitle, i.note, i.last, ...(i.members || []), summaries.get(i.open.id)?.title, threads.get(i.open.id)?.title, ...(i.topics || []).map((t) => t.title), ...(i.conversations || []).flatMap((d) => [d.title, d.last])));
  const unread = items.reduce((n, i) => n + i.unread, 0);
  const savedAgentHistory=overview?.threads?.some(t=>t.agent_legacy||!!t.agent_id&&agentNames[(t.agent_host||t.peer)+"#catalog"]==="current"&&!currentAgentTarget(t.agent_id,t.agent_host||t.peer,t.agent_key,agentNames));
  const showSearch = wide || searching || !!q;
  const messageSearch = !!overview?.message_search && [...q].length >= TOPICS.searchMin;
  const chatsShown = scope === "all" || !messageSearch; // Links and Files list messages only
  const hits = () => [...(messages.current?.querySelectorAll<HTMLButtonElement>('[data-part="message-hit"]') || [])];

  // Ctrl K (⌘K) finds a chat from anywhere on this screen.
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setSearching(true);
        requestAnimationFrame(() => { search.current?.focus(); search.current?.select(); });
      }
    };
    window.addEventListener("keydown", on);
    return () => window.removeEventListener("keydown", on);
  }, []);

  const closeSearch = () => { setQuery(""); setSearching(false); setScope("all"); };
  const title = <h1 className={"font-display text-[34px] font-extrabold leading-none tracking-[-.03em] lg:text-[24px] " + stripe} data-part="list-title">{words.chats}</h1>;
  const chooseMode = (next: typeof mode) => {
    setMode(next);
    if (next === "grouped") setFilter("all");
    try { localStorage.setItem(listModeKey, next); } catch { /* keep the current choice */ }
  };
  const row = (i: ChatItem, overview: T.Overview) => (
    <li key={i.key} onPointerDown={(e) => ahead(i.open, e)} onPointerEnter={(e) => ahead(i.open, e)} onPointerLeave={() => leave(i.open)} className={wide ? "" : "relative [&+&]:before:absolute [&+&]:before:top-0 [&+&]:before:right-4 [&+&]:before:left-[76px] [&+&]:before:border-t [&+&]:before:border-hairline"}>
      <ChatRow item={i} summary={summaries.get(i.open.id)} overview={overview} onlineFor={onlineFor} wide={wide}
        selected={!!lit && (lit.id === i.open.id || !!i.conversations?.some((c) => c.id === lit.id))}
        onOpen={() => void store.openChat(i.open)} />
    </li>
  );

  return (
    <section aria-label="Chats" data-part="list" className="pb-8 lg:pb-4">
      {wide ? (
        <div className="flex items-center justify-between gap-3 px-3 pt-3.5">{title}<NewChatButton /></div>
      ) : (
        <>
          <div className="flex items-center gap-2 px-4 pt-3">
            <WorkspacePill />
            <span className="flex-1" />
            <IconButton label="Search chats" onClick={() => { setSearching(true); requestAnimationFrame(() => search.current?.focus()); }}
              aria-expanded={showSearch} className="bg-surface stroke"><IconSearch size={20} stroke={2.2} /></IconButton>
            <NewChatButton />
          </div>
          <div className="flex items-end justify-between px-4 pt-5">
            {title}
            {unread > 0 && <span className="pb-1 text-[14px] font-bold text-text-2 tnum">{unread} unread</span>}
          </div>
        </>
      )}

      {showSearch && (
        <div className="flex items-center gap-1 px-4 pt-3 lg:px-3 lg:pt-2.5">
          <label className="flex h-11 min-w-0 flex-1 items-center gap-2 rounded-xl bg-surface pl-3 stroke has-[input:focus-visible]:outline-3 has-[input:focus-visible]:outline-offset-2 has-[input:focus-visible]:outline-agent-ink">
            <IconSearch size={18} stroke={2.2} aria-hidden="true" className="shrink-0" />
            <span className="sr-only">Search chats</span>
            <input ref={search} type="search" value={query} onChange={(e) => setQuery(e.target.value)} enterKeyHint="search"
              onKeyDown={(e) => {
                if (e.nativeEvent.isComposing) return;
                if (e.key === "Escape") { if (query) setQuery(""); else if (!wide) closeSearch(); }
                else if (q && e.key === "Enter" && chatsShown && shown[0]) { e.preventDefault(); void store.openChat(shown[0].open); }
                else if (q && e.key === "Enter" && hits()[0]) { e.preventDefault(); hits()[0].click(); } // the newest message found
                else if (q && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
                  const rows = [...(chatsShown && results.current?.querySelectorAll<HTMLButtonElement>('[data-part="chat-row"]') || []), ...hits()];
                  const row = e.key === "ArrowDown" ? rows[0] : rows[rows.length - 1];
                  if (row) { e.preventDefault(); row.focus(); }
                }
              }}
              placeholder={overview?.message_search ? "Search chats and messages" : "Search people, agents, groups"} autoComplete="off"
              className="min-w-0 flex-1 bg-transparent text-[16px] outline-none placeholder:text-muted focus-visible:outline-none lg:text-[15px] [&::-webkit-search-cancel-button]:hidden" />
            {query ? <IconButton label="Clear search" onClick={() => { setQuery(""); search.current?.focus(); }} className="shrink-0"><IconX size={18} /></IconButton>
              : wide && <kbd className="mr-2.5 shrink-0 rounded-md @max-[22rem]:hidden border border-hairline px-1.5 py-0.5 font-sans text-[14px] font-bold text-text-2">{isMac ? "⌘ K" : "Ctrl K"}</kbd>}
          </label>
          {!wide && <button type="button" onClick={closeSearch} className="min-h-11 shrink-0 rounded-full px-3 font-semibold text-text-2 hover:bg-sunken">Cancel</button>}
        </div>
      )}
      {messageSearch && (
        <div role="group" aria-label="Search in" className="flex gap-2 overflow-x-auto px-4 pt-3 [scrollbar-width:none] lg:px-3 lg:pt-2">
          {searchScopes.map((f) => (
            <button key={f.id} type="button" aria-pressed={scope === f.id} onClick={() => setScope(f.id)} className="group flex min-h-11 min-w-11 shrink-0 items-center fine-only:min-h-9">
              <span className={"flex h-8 min-w-11 items-center justify-center rounded-full px-3 text-[14px] font-bold stroke transition-colors duration-200 ease-out-soft "
                + (scope === f.id ? "bg-ink text-canvas" : "bg-surface text-ink group-hover:bg-sunken")}>{f.label}</span>
            </button>
          ))}
        </div>
      )}

      {!overview ? (loadError ? <LoadFailed text={loadError} /> : <Skeleton />) : (
        <>
          {!q && !outbox && <NeedsYouBanner overview={overview} agentNames={agentNames} />}
          {!q && !outbox && <GroupInvitations />}
          {!q && !outbox && <GroupChanges />}
          {!q&&!outbox&&savedAgentHistory&&<p className="px-4 pt-3 text-[14px] text-muted">Saved agent history is available in Search chats.</p>}
          {overview.persons && !overview.person && !outbox && <NoName />}
          {wide && !q && (
            <div role="group" aria-label="Chat list layout" className="mx-3 mt-2 flex gap-4 border-b border-hairline px-1">
              {(kinds.size > 1 ? ["grouped", "recent"] as const : ["all"] as const).map((option) => {
                const on = !outbox && (option === "all" || mode === option);
                return (
                  <button key={option} type="button" aria-pressed={on} onClick={() => { if (option !== "all") chooseMode(option); toChats(); }}
                    className={"-mb-px min-h-11 fine-only:min-h-8 border-b-2 px-0.5 text-[14px] font-semibold focus-visible:outline-2 focus-visible:outline-agent-ink "
                      + (on ? "border-ink text-ink" : "border-transparent text-text-2 hover:text-ink")}>
                    {option === "grouped" ? "Grouped" : option === "recent" ? "Recent" : "All"}
                  </button>
                );
              })}
              <button type="button" aria-pressed={outbox} data-part="outbox-open" onClick={() => store.showTab("outbox")}
                aria-label={"Outbox" + (due ? ", " + due + " " + (due === 1 ? "reminder" : "reminders") + " due" : "")} title="Scheduled messages, drafts and reminders"
                className={"-mb-px ml-auto flex min-h-11 items-center gap-1 fine-only:min-h-8 border-b-2 px-0.5 text-[14px] font-semibold focus-visible:outline-2 focus-visible:outline-agent-ink "
                  + (outbox ? "border-ink text-ink" : "border-transparent text-text-2 hover:text-ink")}>
                Outbox{due > 0 && <span aria-hidden="true" className="min-w-5 rounded-full bg-danger px-1 text-center text-[13px] font-bold leading-5 text-on-danger tnum">{due}</span>}
              </button>
            </div>
          )}
          {!wide && (!q || shownFilters.length > 0 && chatsShown) && (
            <div role="group" aria-label="Show" className="flex flex-wrap gap-x-1 px-4 pt-4 @max-[20rem]:gap-x-0.5 @max-[20rem]:px-1">
              {(shownFilters.length ? shownFilters : filters.slice(0, 1)).map((f) => (
                <button key={f.id} type="button" aria-pressed={!outbox && active === f.id} onClick={() => { setFilter(f.id); toChats(); }} className="group min-w-11 shrink-0 py-1">
                  <span className={"flex h-9 min-w-11 items-center justify-center gap-1 whitespace-nowrap rounded-full px-2 text-[14px] font-bold stroke transition-colors duration-200 ease-out-soft @max-[20rem]:px-0.5 "
                    + (!outbox && active === f.id ? "bg-ink text-canvas" : "bg-surface text-ink group-hover:bg-sunken")}>
                    {f.id === "agent" && <IconRobot size={16} stroke={2.2} aria-hidden="true" className="@max-[20rem]:hidden" />}{f.label}
                  </span>
                </button>
              ))}
              {!q && outboxChip}
            </div>
          )}
          {wide && shownFilters.length > 0 && mode !== "grouped" && chatsShown && !outbox && (
            // A narrow desktop column wraps the filters instead of clipping them.
            <div role="group" aria-label="Show" className="flex flex-wrap gap-x-1 px-3 pt-2.5 @max-[20rem]:gap-x-0.5 @max-[20rem]:px-1">
              {shownFilters.map((f) => (
                <button key={f.id} type="button" aria-pressed={active === f.id} onClick={() => setFilter(f.id)} className="group min-w-11 shrink-0 py-1.5">
                  <span className={"flex h-8 min-w-11 items-center justify-center gap-1 whitespace-nowrap rounded-full px-2 text-[14px] font-bold stroke transition-colors duration-200 ease-out-soft @max-[20rem]:px-0.5 "
                    + (active === f.id ? "bg-ink text-canvas" : "bg-surface text-ink group-hover:bg-sunken")}>
                    {f.id === "agent" && <IconRobot size={16} stroke={2.2} aria-hidden="true" className="@max-[20rem]:hidden" />}{f.label}
                  </span>
                </button>
              ))}
            </div>
          )}
          {outbox && <Outbox embedded />}
          {!outbox && chatsShown && shown.length > 0 && (
            <ul ref={results} className={"pt-2 " + (wide ? "flex flex-col gap-0.5 px-1.5" : "")} aria-label={q ? "Matching chats" : "Chats"}
              onKeyDown={e => {
                if (!q || e.defaultPrevented || !["ArrowUp", "ArrowDown"].includes(e.key)) return;
                const rows = [...e.currentTarget.querySelectorAll<HTMLButtonElement>('[data-part="chat-row"]')];
                const index = rows.indexOf(e.target as HTMLButtonElement);
                if (index < 0) return;
                e.preventDefault();
                const next = index + (e.key === "ArrowDown" ? 1 : -1);
                if (next < 0) search.current?.focus(); else if (next >= rows.length && hits()[0]) hits()[0].focus(); else rows[Math.min(next, rows.length - 1)]?.focus();
              }}>
              {grouped ? sections.map(({ kind, label }) => {
                const chats = shown.filter((i) => i.kind === kind);
                if (!chats.length) return null;
                const closed = !!collapsed[kind];
                const unreadCount = chats.reduce((count, i) => count + i.unread, 0);
                const sectionId = "chat-section-" + kind;
                return (
                  <li key={kind} className="border-t border-hairline first:border-t-0">
                    <button type="button" aria-expanded={!closed} aria-controls={sectionId} onClick={() => setCollapsed((prev) => ({ ...prev, [kind]: !prev[kind] }))}
                      className="flex min-h-9 w-full items-center gap-2 rounded-md px-2.5 text-left text-[14px] font-bold text-text-2 hover:bg-sunken focus-visible:outline-2 focus-visible:outline-agent-ink">
                      <IconChevronRight size={14} aria-hidden="true" className={closed ? "" : "rotate-90"} />
                      {label}
                      {closed && unreadCount > 0 && <span className="ml-auto tabular-nums">{unreadCount}<span className="sr-only"> unread</span></span>}
                    </button>
                    <ul id={sectionId} aria-label={label} hidden={closed} className="space-y-0.5">{chats.map((i) => row(i, overview))}</ul>
                  </li>
                );
              }) : shown.map((i) => row(i, overview))}
            </ul>
          )}
          {!q && !outbox && !items.length && overview.person && <NoChats />}
          {q && chatsShown && overview.topic_list && <TopicResults query={q} onCount={setTopicHits} />}
          {q && chatsShown && <SearchExtras query={q} overview={overview} none={!shown.length && !topicHits && found.done && !found.count} />}
          {q && (
            <div ref={messages} onKeyDown={(e) => {
              if (e.defaultPrevented || e.key !== "ArrowUp" || hits()[0] !== e.target) return;
              e.preventDefault(); // above the first message: the last chat found, or the search box
              const rows = chatsShown ? results.current?.querySelectorAll<HTMLButtonElement>('[data-part="chat-row"]') : undefined;
              (rows?.[rows.length - 1] || search.current)?.focus();
            }}>
              <MessageResults query={q} scope={scope} onState={setFound} />
            </div>
          )}
        </>
      )}
    </section>
  );
}

/** What the banner names: the newest thing that waits, and where it is decided. */
interface Named { face: ReactNode; headline: string; line: string; go: () => void }

/** NeedsYouBanner names who wants what, and opens exactly that: the newest
 *  request in its conversation (or device thread), or the OKs when it is
 *  decided there. It counts and names only what this device decides. */
function NeedsYouBanner({ overview: o, agentNames }: { overview: T.Overview; agentNames: Record<string, string> }) {
  const store = useApp();
  const count = useNeedsYou(); // the same count as the OKs badge and header
  if (!count) return null;
  const me = o.person;
  let named: Named | null = null;
  const review = (o.review || []).filter((r) => !r.notice).sort((a, b) => (b.at || "").localeCompare(a.at || ""))[0];
  const conv = decidable(o).sort((a, b) => b.at.localeCompare(a.at))[0];
  const device = (o.links || []).find((l) => l.state === "pending");
  if (review && (!conv || review.at >= conv.at)) { // what is asked, then who asks
    // Who asks: an agent where one runs, else the person ("Question from you · Pixel", "… from Vitalii · Phone").
    const a = askerWords(review.peer, o, agentNames);
    const who = a.agent ? a.name : a.name + " · " + a.device;
    const p = personAt(review.peer, o);
    named = {
      face: a.agent ? <AgentAvatar seed={review.peer} size={40} mood="waiting" /> : <PersonAvatar name={a.you ? me?.label || "Me" : a.name} seed={p?.person || p?.address || review.peer} size={40} />,
      headline: firstLine(review.excerpt, 120) || (review.kind === "task" ? "A task for your agent" : "A question for your agent"),
      line: (review.kind === "task" ? "Task from " : review.kind === "question" ? "Question from " : "From ") + who,
      go: () => void store.open({ kind: "thread", id: review.id, focus: review.id }),
    };
  } else if (conv) {
    const invite = conv.reason === Reason.invite;
    const humanInvite = invite && conv.role === "human";
    const p = personOf(conv.peer, o);
    named = {
      face: invite && !humanInvite ? <AgentAvatar seed={o.me.address} size={40} mood="waiting" /> : <PersonAvatar name={senderOf(conv, o)} seed={p?.person || p?.address || conv.peer} size={40} />,
      headline: invite ? convTitle(conv, o,agentNames) : firstLine(conv.excerpt, 120) || convTitle(conv, o,agentNames),
      line: humanInvite ? "Join when ready" : invite ? "It joins only when you say so" : convTitle(conv, o,agentNames),
      go: () => void store.open({ kind: "dm", id: conv.conv, focus: conv.id }),
    };
  } else if (device) {
    named = {
      face: <PersonAvatar name={me?.label || "Me"} seed={me?.person || "me"} size={40} />,
      headline: "A new device, “" + device.name + "”, wants to join as you",
      line: "Approve it only if it is yours",
      go: () => store.showTab("oks"),
    };
  }
  if (!named) return null; // only group invitations: their cards are right below
  return (
    <div className="px-4 pt-6 lg:px-3">
      <button type="button" onClick={named.go} data-part="attention-banner"
        className="relative flex w-full items-center gap-3 rounded-[18px] bg-act py-3 pl-3 pr-2.5 text-left text-act-ink stroke shadow-pop press">
        <span data-part="attention-count" className="absolute -top-3 left-3.5 -rotate-3 rounded-md bg-white px-2 py-[3px] text-[13px] font-bold leading-none text-on-fill stroke tnum">
          {count === 1 ? "1 needs attention" : count + " need attention"}
        </span>
        <span className="pt-1">{named.face}</span>
        <span className="min-w-0 flex-1 pt-1 text-act-ink">
          <span className="line-clamp-2 font-display text-[16px] font-bold leading-snug">{named.headline}</span>
          <span className="mt-0.5 block truncate text-[14px] font-semibold">{named.line}</span>
        </span>
        <span aria-hidden="true" className="grid size-10 shrink-0 place-items-center rounded-full bg-on-fill text-white"><IconChevronRight size={22} stroke={2.6} /></span>
        <span className="sr-only">Open</span>
      </button>
    </div>
  );
}

/** SearchExtras: people with no chat yet who match, so a search can start one. */
function SearchExtras({ query, overview, none }: { query: string; overview: T.Overview; none: boolean }) {
  const starting = useStartChat();
  const { people, server } = useMemo(() => candidates(overview), [overview]);
  const fresh = people.concat(server).filter((c) => !c.chat && matches(query, c.name));
  if (starting.pending) return <div onClickCapture={starting.onStepClick} className="p-3"><StartingChat flow={starting} /></div>;
  if (!fresh.length) return none ? (
    <div className="px-6 py-8 text-center">
      <p className="font-display text-[20px] font-bold [overflow-wrap:anywhere]">Nothing matches “{query}”</p>
      <p className="mt-1 text-text-2">Try a name, a group, or words from a message.</p>
    </div>
  ) : null;
  return (
    <div onClickCapture={starting.onStepClick} className="px-2 pt-4 lg:px-1">
      <h2 className="px-4 pb-1 text-[14px] font-semibold text-muted lg:px-3">Start a new chat</h2>
      <ul className="px-2">
        {fresh.map((c) => (
          <li key={c.key}><CandidateRow c={c} busy={false} disabled={false}
            onPick={() => void starting.start(c)} /></li>
        ))}
      </ul>
    </div>
  );
}

function NoChats() {
  return (
    <div className="flex flex-col items-center px-6 py-8 text-center">
      <span aria-hidden="true" className="mb-3"><AgentAvatar seed="hello" size={48} mood="waiting" /></span>
      <h2 className="font-display text-[20px] font-bold">No chats yet</h2>
      <p className="mt-1.5 max-w-[30ch] text-[14px] text-text-2">Choose a person or agent, or create a group.</p>
      <div className="mt-4"><NewChatButton size="lg" /></div>
    </div>
  );
}

function NoName() {
  const store = useApp();
  return (
    <div className="mx-4 mt-5 rounded-2xl bg-surface p-4 stroke lg:mx-3">
      <p className="font-display text-[18px] font-bold">Choose the name people see</p>
      <p className="mt-1 text-[14px] text-text-2">You need one before you can chat with people here.</p>
      <Button variant="act" size="sm" className="mt-3" onClick={() => store.showTab("settings")}>Choose my name</Button>
    </div>
  );
}

function LoadFailed({ text }: { text: string }) {
  const store = useApp();
  return (
    <div role="alert" className="mx-4 mt-6 rounded-2xl bg-danger-bg p-4 text-danger stroke lg:mx-3">
      <p className="font-bold">Your chats didn’t load</p>
      <p className="mt-1 text-[14px]">{text}</p>
      <Button variant="outline" size="sm" className="mt-3" onClick={() => store.retryNow()}>Try again</Button>
    </div>
  );
}

function Skeleton() {
  return (
    <ul aria-label="Loading chats" aria-busy="true" className="flex flex-col gap-1 px-4 pt-5 lg:px-3">
      {[0, 1, 2, 3, 4, 5].map((n) => (
        <li key={n} className="flex items-center gap-3 py-2.5 motion-safe:animate-pulse">
          <span className="size-12 shrink-0 rounded-full bg-hairline" />
          <span className="flex flex-1 flex-col gap-2">
            <span className="h-3.5 rounded-full bg-hairline" style={{ width: 40 + ((n * 23) % 35) + "%" }} />
            <span className="h-3 rounded-full bg-hairline/70" style={{ width: 60 + ((n * 17) % 30) + "%" }} />
          </span>
        </li>
      ))}
    </ul>
  );
}
