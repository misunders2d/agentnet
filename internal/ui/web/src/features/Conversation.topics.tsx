// Topics: an agent's separate conversations (docs/plans/TOPICS.md). Each is
// its own reply chain, so its own session on the agent's side. The bar under
// the header shows at most TOPICS.barMax chips: the topics that need you,
// then unread ones, the open one and the most recent active ones, as many as
// fit, and last "All topics (N)", which lists every topic. The open topic's
// chip is its menu: rename, mark done, reopen. A done or archived topic says
// so at the end of its messages.
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from "react";
import { Menu } from "@base-ui/react/menu";
import {
  IconAlertCircle, IconArchive, IconChevronDown, IconCircleCheck, IconClock, IconClockQuestion, IconListSearch, IconPencil, IconPlus, IconRotateClockwise,
} from "@tabler/icons-react";
import type { T } from "../api";
import { useAgentNames, useApp, useWide } from "../context";
import { TOPICS, directChatKey, chatList, dayLabel, firstLine, newestFirst, timeOf, topicMark, topicOf, type Topic } from "../model";
import { topicChangeKey, useStore } from "../store";
import { dismissMessageKey } from "../dismiss-projection";
import { Button } from "../ui/Button";
import { Sheet } from "../ui/Sheet";
import { Tag } from "../ui/Tag";
import { focusedIn, usePortal } from "../owned";
import { useSteadyChoices, unreadTopicOrder } from "./Conversation.choices";
import { AllTopics } from "./Conversation.alltopics";
import { OrganizeMessages } from "./Conversation.organize";
import { deviceWords, isThreadMsg, requestState, shownText, threadAgentName, type AnyMsg, type Ctx } from "./Message.model";
import { remoteNeedsHumanDetail } from "./Approvals.words";
import { ConfirmSheet } from "./Approvals.sheets";
import { requestResultText } from "../requestResult";
import { replyText } from "../reply-quote.mjs";
import { online } from "./RoomPanel.model";
import { TopicIntro } from "../skin/TopicIntro";
import { useRetainedText } from "../retained-text";

/** barTopics picks the bar's chips: what needs you, then unread, then the
 *  open topic, then the most recent active ones; the open topic always gets
 *  a chip when there is room for one. */
export function barTopics(topics: Topic[], open: Topic | null, room: number): Topic[] {
  const pick: Topic[] = [];
  const add = (t: Topic) => { if (pick.length < room && !pick.some((p) => p.id === t.id)) pick.push(t); };
  const newest = [...topics].sort(newestFirst);
  newest.filter((t) => t.unread > 0).forEach(add);
  newest.filter((t) => t.needsYou > 0).forEach(add);
  if (open) add(open);
  newest.filter((t) => t.state === "active").forEach(add);
  if (open && room > 0 && !pick.some((p) => p.id === open.id)) pick[pick.length - 1] = open;
  return pick;
}

/** steadyBar keeps the chips where they were across changes: barTopics says
 *  which topics belong in the bar, but a chip that may stay keeps its slot
 *  (so the bar never reorders under the pointer), and the topic just left
 *  keeps its chip (switching back is one click). A topic that must show
 *  (the open one, then ones that need you, the one just left, ones with
 *  news) takes the last slot of one that need not. prev: the bar's last chips; left: the topic just left. */
export function steadyBar(prev: string[], topics: Topic[], open: Topic | null, left: string, room: number): Topic[] {
  const ranked = barTopics(topics, open, room);
  if (!prev.length) return ranked;
  const by = new Map(topics.map((t) => [t.id, t]));
  if (open) by.set(open.id, open);
  const may = (id: string) => { const t = by.get(id); return !!t && (id === open?.id || id === left || t.needsYou > 0 || t.unread > 0 || t.state === "active"); };
  const must: string[] = [];
  const was = by.get(left);
  for (const t of [...(open ? [open] : []), ...ranked.filter((t) => t.needsYou > 0), ...(was ? [was] : []), ...ranked.filter((t) => t.unread > 0)]) {
    if (must.length < room && !must.includes(t.id)) must.push(t.id);
  }
  const slots = prev.filter(may);
  // The slot a must-show topic may take: the last one that need not show, sparing the topic just left.
  const free = () => {
    for (const spare of [true, false]) {
      for (let i = slots.length - 1; i >= 0; i--) if (!must.includes(slots[i]) && !(spare && slots[i] === left)) return i;
    }
    return -1;
  };
  while (slots.length > room) { const i = free(); slots.splice(i >= 0 ? i : slots.length - 1, 1); }
  for (const id of must) {
    if (slots.includes(id)) continue;
    if (slots.length < room) slots.push(id);
    else { const i = free(); if (i >= 0) slots[i] = id; }
  }
  for (const t of ranked) if (slots.length < room && !slots.includes(t.id)) slots.push(t.id);
  return slots.map((id) => by.get(id)!);
}

const markIcon = { needs: IconAlertCircle, archived: IconArchive, done: IconCircleCheck, waiting: IconClock, unconfirmed: IconClockQuestion } as const;
const markTone = { needs: "act", archived: "muted", done: "ok", waiting: "agent", unconfirmed: "muted" } as const;

/** TopicMark shows a topic's state in words (compact: an icon, with the words for screen readers and on hover). */
export function TopicMark({ t, compact, onInk }: { t: Topic; compact?: boolean; onInk?: boolean }) {
  const m = topicMark(t);
  if (!m) return null;
  const Icon = markIcon[m.key];
  if (compact) {
    return (
      <span title={m.word} className={"inline-grid size-5 shrink-0 place-items-center rounded-full " + (m.key === "needs" ? "bg-act text-act-ink" : onInk ? "" : m.key === "done" ? "text-ok-ink" : m.key === "waiting" ? "text-agent-ink" : "text-muted")}>
        <Icon size={16} stroke={2.4} aria-hidden="true" /><span className="sr-only">{m.word}</span>
      </span>
    );
  }
  return <Tag tone={markTone[m.key]} className="shrink-0"><Icon size={12} stroke={2.6} aria-hidden="true" />{m.word}</Tag>;
}

/** topicLabel: what a screen reader hears for a topic chip or row. */
export const topicLabel = (t: Topic) =>
  [t.title || "Untitled topic", topicMark(t)?.word, t.unread ? t.unread + " unread" : ""].filter(Boolean).join(", ");

/** phoneChip: a phone's topic chip is drawn 36px tall (Telegram/Material
 *  chips) and grows with the system text size; its tap target stays 44px,
 *  the extra above and below (inside any 1.5px stroke) taken from the bar's padding (MEL-887). */
export const phoneChip = "relative min-h-9 before:absolute before:inset-x-0 before:-inset-y-1.5 ";

/** useBarRoom: how many topic chips fit beside a topic bar's fixed controls
 *  (never fewer than min, at most barMax less the reserved All topics). */
export function useBarRoom(nav: RefObject<HTMLElement | null>, fixedRefs: RefObject<HTMLButtonElement | null>[], min: number, reserved: number, deps: unknown[]) {
  const [room, setRoom] = useState<number>(TOPICS.barMax - 1);
  const [menuFits, setMenuFits] = useState(false);
  useLayoutEffect(() => {
    const el = nav.current;
    if (!el) return;
    const fit = () => {
      const cs = getComputedStyle(el), gap = parseFloat(cs.columnGap) || 8;
      // Each fixed control contributes its actual width and one gap around the
      // spacer/chips. Keep fractional widths so a compact menu fits exactly.
      const fixed = fixedRefs.reduce((width, { current }) => width + (current ? current.getBoundingClientRect().width + gap : 0), 0);
      const free = el.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight) - fixed;
      setRoom(Math.max(min, Math.min(TOPICS.barMax - reserved, Math.floor(free / (TOPICS.chipMinWidth + gap)))));
      setMenuFits(free >= 44 + gap);
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    for (const { current } of fixedRefs) if (current) ro.observe(current);
    return () => ro.disconnect();
  }, deps);
  return { room, menuFits };
}

export function TopicBar({ thread,dm }: { thread?: T.Thread;dm?:T.DMThread }) {
  const store = useApp();
  const wide = useWide();
  const overview = useStore(store, (s) => s.overview);
  const names = useAgentNames();
  const topic = useStore(store, (s) => s.drafts[dm?.id||thread!.id]?.topic);
  const fresh = useStore(store, (s) => !!s.drafts[dm?.id||thread!.id]?.newTopic);
  const [all, setAll] = useState(false);
  const [directMerge,setDirectMerge]=useState<{thread:T.Thread;source:string;ids:string[]}|null>(null);
  const item = dm ? undefined : chatList(overview, names).find((i) => i.open.kind === "thread" && (thread?.topic?i.key==="agent:"+directChatKey(thread.topic):i.peer===thread?.peer));
  const current=dm?.topics?.find(t=>t.id===topic);
  const open = dm ? current?topicOf(current):null : thread?.topic ? topicOf(thread.topic) : null;
  const topics = dm ? (dm.topics||[]).filter(t=>t.state!=="archived"||t.unread>0).map(topicOf) : item?.topics || [];
  const total = dm ? dm.topics?.length||0 : item?.topicTotal ?? topics.length;
  const listed = !!overview?.topic_list;
  const agent = dm ? dm.title||dm.peer.label : item?.title || "this agent";
  const canStartTopic = !dm?.frozen && dm?.role !== "former_member";

  // As many chips as fit: the rest are under All topics, never in a scroll.
  const nav = useRef<HTMLElement>(null), mainRef = useRef<HTMLButtonElement>(null), allRef = useRef<HTMLButtonElement>(null), newRef = useRef<HTMLButtonElement>(null);
  const { room, menuFits } = useBarRoom(nav, [mainRef, allRef, newRef], dm ? 0 : 1, listed ? 1 : 0, [total, listed, wide, !!dm, canStartTopic]);

  // The topic being opened (its messages are on their way): its chip lights up at once.
  const pending = useStore(store, (s) => s.pending);
  const going = pending?.kind === "thread" && topics.some((t) => t.id === pending.id) ? pending.id : "";
  // The bar stays as it is across topics: the chosen chip keeps focus when
  // it becomes the open topic's menu, and is kept in view without moving the row.
  const refocus = useRef("");
  useLayoutEffect(() => {
    const el = nav.current, id = going || open?.id;
    if (!el || !id) return;
    const c = el.querySelector<HTMLElement>("[data-topic=\"" + CSS.escape(id) + "\"]");
    if (!c) return;
    if (refocus.current === id && !going && !c.contains(focusedIn(el))) { c.focus({ preventScroll: true }); refocus.current = ""; }
    const l = c.getBoundingClientRect().left - el.getBoundingClientRect().left + el.scrollLeft, r = l + c.offsetWidth;
    const behavior = matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth";
    if (l < el.scrollLeft) el.scrollTo({ left: l - 12, behavior });
    else if (r > el.scrollLeft + el.clientWidth) el.scrollTo({ left: r - el.clientWidth + 12, behavior });
  }, [going, open?.id]);

  // The chips stay in their slots across a topic switch (steadyBar).
  const shown = useRef<{ ids: string[]; open: string; left: string }>({ ids: [], open: open?.id || "", left: "" });
  if ((open?.id || "") !== shown.current.open) shown.current = { ...shown.current, open: open?.id || "", left: shown.current.open };
  const ranked=steadyBar(shown.current.ids, topics, open, shown.current.left, room).sort(unreadTopicOrder);
  const [menuHeld,setMenuHeld]=useState(false);
  // Explicit navigation changes the current menu even when the old bar
  // retains focus. Ordinary pushes still keep the other chips in place.
  const choices=useSteadyChoices(ranked,t=>t.id,JSON.stringify([dm?.id||thread?.peer||"",open?.id||""]),menuHeld,true);
  const compact = room === 0 && open && !fresh && listed && menuFits;
  const pick=compact&&open?[open]:choices.choices.slice(0,room).map(c=>c.row),present=new Set(topics.map(t=>t.id));
  if(open)present.add(open.id);
  shown.current.ids=pick.map(t=>t.id);
  const hidden = topics.filter((t) => !pick.some((p) => p.id === t.id));
  const hiddenUnread = dm ? (dm.topics || []).filter(t => !pick.some(p => p.id === t.id)).reduce((n,t) => n + t.unread, 0)
    : hidden.reduce((n,t) => n + t.unread, 0) + ((overview?.topics || []).find(c => c.peer === thread?.peer)?.archived_unread || 0);
  const hiddenNeeds = hidden.filter((t) => t.needsYou > 0).length; // never archived: what needs you is pending
  const leaveNew = () => { if (fresh) store.setDraft(dm?.id||thread!.id, { ...store.draft(dm?.id||thread!.id), newTopic: false }); };
  const chip = "inline-flex " + (wide ? "h-11 " : phoneChip) + "min-w-0 items-center gap-1.5 rounded-full px-3.5 text-[14px] font-semibold ";

  const mainTopic = dm?.main_topic ? { ...topicOf({ ...dm.main_topic, conv: dm.id }), root: true } : null;
  const mainMark = mainTopic ? topicMark(mainTopic) : null;
  const openNeedsTopic = dm ? (!topic && !fresh ? mainTopic : open) : open;
  // A person chat with only its main topic shows no bar: New topic is in the
  // chat menu until a second topic exists (owner, 2026-12-20).
  if (dm && total === 0 && !topic && !fresh) return <TopicNeedsBar topic={openNeedsTopic} dm={dm} thread={thread} />;

  return (
    <>
    <nav {...choices.bind} ref={nav} aria-label={"Topics with " + agent} data-part="topic-bar" className="flex shrink-0 items-center gap-2 overflow-hidden border-b border-hairline bg-canvas px-3 py-1 lg:px-5 lg:py-1.5">
      {dm && <button ref={mainRef} type="button" aria-pressed={!topic&&!fresh} aria-label={[wide?"Main flow":"Main", mainMark?.word, dm.main_topic?.unread ? dm.main_topic.unread+" unread" : ""].filter(Boolean).join(", ")} className={chip+"shrink-0 "+(!topic&&!fresh?"bg-ink text-canvas":"bg-surface stroke")} onClick={()=>void store.openUnread({kind:"dm",id:dm.id})}>{mainTopic && <TopicMark t={mainTopic} compact onInk={!topic&&!fresh} />}{wide?"Main flow":"Main"}{!!dm.main_topic?.unread && <span aria-hidden="true" className="grid h-5 min-w-5 place-items-center rounded-full bg-danger px-1 text-[13px] font-bold text-on-danger tnum">{dm.main_topic.unread}</span>}</button>}
      {pick.map((t) => {
        const current = !!open && t.id === open.id && !fresh;
        const lit = going ? t.id === going : current;
        const body = (
          <>
            <TopicMark t={t} compact onInk={lit} />
            <span className="min-w-0 truncate">{firstLine(t.title, TOPICS.barTitle, t.renamed) || "Untitled"}</span>
            {t.unread > 0 && <span aria-hidden="true" className="grid h-5 min-w-5 shrink-0 place-items-center rounded-full bg-danger px-1 text-[13px] font-bold text-on-danger tnum">{t.unread}</span>}
          </>
        );
        const width = { minWidth: compact ? 44 : TOPICS.chipMinWidth, maxWidth: wide ? TOPICS.chipMaxWidth : undefined };
        if (current && listed && present.has(t.id)) {
          return (
            <TopicMenu key={t.id} topic={t} onHeldChange={setMenuHeld} onAll={() => setAll(true)} onDirectMerge={thread?ids=>setDirectMerge({thread,source:t.id,ids}):undefined}
              trigger={<Menu.Trigger data-topic={t.id} aria-current="true" aria-label={topicLabel(t) + ", open topic, menu"} title={t.title}
                style={width} className={chip + (lit ? "bg-ink text-canvas" : "bg-surface stroke text-ink") + " data-[popup-open]:ring-2 data-[popup-open]:ring-act"}>
                {body}<IconChevronDown size={16} stroke={2.4} aria-hidden="true" className="shrink-0" />
              </Menu.Trigger>} />
          );
        }
        return (
          <button key={t.id} data-topic={t.id} type="button" aria-disabled={!present.has(t.id)} aria-current={current ? "true" : undefined} aria-label={topicLabel(t)} title={t.title + " · " + dayLabel(t.lastAt) + " " + timeOf(t.lastAt)}
            onClick={() => { if(!present.has(t.id))return;choices.release();leaveNew(); refocus.current = t.id; if (!open || t.id !== open.id) void store.openUnread(dm ? {kind:"dm",id:dm.id} : {kind:"thread",id:t.id,peer:thread!.peer}, dm ? t.id : ""); }}
            style={width} className={chip + (lit ? "bg-ink text-canvas" : "bg-surface stroke text-ink hover:bg-sunken")}>
            {body}
          </button>
        );
      })}
      <span aria-hidden="true" className="ml-auto" />
      {listed && (
        <button ref={allRef} type="button" aria-haspopup="dialog" onClick={() => setAll(true)} title={"All topics (" + total + ")"}
          aria-label={"All topics (" + total + ")" + (hiddenNeeds ? ", " + hiddenNeeds + (hiddenNeeds === 1 ? " needs you" : " need you") : "")
            + (hiddenUnread ? ", " + hiddenUnread + " unread in other topics" : "")}
          className={chip + "shrink-0 bg-surface stroke text-ink hover:bg-sunken " + (wide ? "" : "gap-1 px-3")}>
          {hiddenNeeds > 0
            ? <span aria-hidden="true" className="grid h-5 min-w-5 shrink-0 place-items-center rounded-full bg-act px-1 text-[13px] font-bold text-act-ink tnum">
                {wide ? (hiddenNeeds > 99 ? "99+" : hiddenNeeds) : <IconAlertCircle size={14} stroke={2.6} />}
              </span>
            : <IconListSearch size={18} stroke={2.2} aria-hidden="true" className="shrink-0" />}
          {/* A phone keeps the words short: its one topic chip keeps room for its name. */}
          <span className="tnum max-[359px]:hidden">{wide ? "All topics (" + total + ")" : "All " + total}</span>
          {hiddenUnread > 0 && (wide
            ? <span aria-hidden="true" className="grid h-5 min-w-5 place-items-center rounded-full bg-danger px-1 text-[13px] font-bold text-on-danger tnum">{hiddenUnread > 99 ? "99+" : hiddenUnread}</span>
            : <span aria-hidden="true" className="size-2.5 shrink-0 rounded-full bg-danger" />)}
        </button>
      )}
      {canStartTopic && <button ref={newRef} type="button" aria-pressed={fresh} aria-label={wide ? undefined : "New topic"} title="New topic: your next message starts a separate conversation"
        onClick={() => store.setDraft(dm?.id||thread!.id, { ...store.draft(dm?.id||thread!.id), newTopic: !fresh, replyTo: undefined })}
        className={chip + "shrink-0 " + (wide ? "" : "min-w-11 justify-center px-2 ") + (fresh ? "bg-act text-act-ink stroke" : "text-agent-ink hover:bg-sunken")}>
          <IconPlus size={18} stroke={2.2} aria-hidden="true" /><span className="max-[639px]:hidden">New topic</span>
      </button>}
      {listed && <AllTopics open={all} onOpenChange={setAll} peer={thread?.peer||""} binding={thread?.topic?.agent_id||thread?.topic?.agent_legacy?thread.topic:undefined} conv={dm?.id} agent={agent} current={open?.id} />}
      {directMerge&&<OrganizeMessages thread={directMerge.thread} ids={directMerge.ids} merge={directMerge.source} onClose={()=>setDirectMerge(null)} onDone={()=>setDirectMerge(null)} />}
    </nav>
    <TopicNeedsBar topic={openNeedsTopic} dm={dm} thread={thread} />
    </>
  );
}

/** TopicMenu: the open topic's menu (its chip): rename, mark done or reopen, all topics. */
export function TopicMenu({ topic, trigger, onAll, onHeldChange,onDirectMerge }: { topic: Topic; trigger: ReactNode; onAll: () => void; onHeldChange?: (held:boolean)=>void;onDirectMerge?:(ids:string[])=>void }) {
  const store = useApp();
  const portal = usePortal();
  const busy = useStore(store, s => s.topicBusy[topicChangeKey(topic)]);
  const [rename, setRename] = useState(false);
  const [pending, setPending] = useState(false);
  const [merge, setMerge] = useState<string[] | null>(null);
  const scopeKey = topicScopeKey(topic);
  useEffect(() => { setPending(false); }, [scopeKey]);
  const overview = useStore(store, s => s.overview);
  const dm = useStore(store, s => topic.conv ? s.views[topic.conv] as T.DMThread | undefined : undefined);
  const thread=useStore(store,s=>!topic.conv && s.open?.kind==="thread" ? s.views[s.open.id] as T.Thread | undefined:undefined);
  const view = dm || (thread?.id === topic.id ? thread : undefined);
  const pendingItems = useMemo(() => pendingItemsFor(topic, dm, view, overview), [topic, dm, view, overview]);
  const item = "flex min-h-11 cursor-pointer items-center gap-3 rounded-xl px-3 text-[15px] font-medium outline-none data-[highlighted]:bg-sunken";
  return (
    <>
      <Menu.Root modal={false} onOpenChange={onHeldChange}>
        {trigger}
        <Menu.Portal container={portal}>
          <Menu.Positioner side="bottom" align="start" sideOffset={6} collisionPadding={12} className="z-50">
            <Menu.Popup className="min-w-60 rounded-2xl bg-surface p-1.5 text-ink outline-none stroke shadow-pop transition-[opacity,scale] duration-150 data-[ending-style]:opacity-0 motion-reduce:transition-opacity">
              {!!pendingItems.length && <Menu.Item className={item} onClick={() => setPending(true)}><IconClock size={20} aria-hidden="true" />Show pending requests ({pendingItems.length})</Menu.Item>}
              <Menu.Item disabled={!!busy} className={item} onClick={() => setRename(true)}><IconPencil size={20} aria-hidden="true" />Rename…</Menu.Item>
              {dm && !dm.frozen && (!dm.role || dm.role === "member") && <Menu.Item className={item} onClick={() => setMerge((dm.messages || []).filter(m => m.topic === topic.id && !m.topic_event && !m.event && !m.deleted && !m.excerpt_pid).map(m => m.id))}>Merge into another topic…</Menu.Item>}
              {thread && !thread.key?.pending && <Menu.Item className={item} onClick={() => {const ids=(thread.messages||[]).filter(m=>!m.deleted).map(m=>m.id);if(onDirectMerge)onDirectMerge(ids);else setMerge(ids);}}>Merge into another topic…</Menu.Item>}
              {topic.state === "active"
                ? <Menu.Item disabled={!!busy} className={item} onClick={() => void changeTopic(store, topic.root ? "archive" : "done", topic)}><IconCircleCheck size={20} aria-hidden="true" />{topic.root ? "Archive" : "Mark done"}</Menu.Item>
                : <Menu.Item disabled={!!busy} className={item} onClick={() => void changeTopic(store, "reopen", topic)}><IconRotateClockwise size={20} aria-hidden="true" />Reopen</Menu.Item>}
              <Menu.Separator className="mx-2 my-1 h-px bg-hairline" />
              <Menu.Item className={item} onClick={onAll}><IconListSearch size={20} aria-hidden="true" />All topics</Menu.Item>
            </Menu.Popup>
          </Menu.Positioner>
        </Menu.Portal>
      </Menu.Root>
      <RenameTopic open={rename} onOpenChange={setRename} topic={topic} />
      <PendingTopic open={pending} onOpenChange={setPending} topic={topic} items={pendingItems} view={view} history={view?.messages || []} />
      {merge && (dm || thread) && <OrganizeMessages dm={dm} thread={thread} ids={merge} merge={topic.id} onClose={() => setMerge(null)} onDone={() => setMerge(null)} />}
    </>
  );
}

export interface PendingItem {
  id: string;
  kind: string;
  body: string;
  message?: AnyMsg;
  convItem?: T.ConvItem;
}

const DECISION_ACTIONS = new Set(["resolve", "accept", "accept_always", "decline", "reply", "approve"]);
const NEEDS_YOU_REASONS = new Set(["agent_needs_human", "agent_awaiting", "agent_interrupted"]);
const RESOLVE_CONFIRM_BODY = "No reply is sent and the request is not run again. A closed status may sync to participants and your other devices. Other pending requests stay untouched.";
const RESOLVE_OK_TOAST = "Marked as handled. No reply was sent.";

function topicScopeKey(topic: Topic | null): string {
  return topic ? (topic.conv || "") + ":" + (topic.peer || "") + ":" + (topic.root ? "root" : topic.id) : "";
}

function pendingItemVersion(item: PendingItem): string {
  return item.message ? dismissMessageKey(item.message) : JSON.stringify(item.convItem || null);
}

/** Host-supplied local action rights for one pending item: loaded messages use
 *  their own actions; offscreen dm.older items use overview.needs_you actions
 *  only when local (never decide_on/stale). */
export function itemActions(item: PendingItem): string[] {
  if (item.message) return item.message.actions || [];
  if (item.convItem && !item.convItem.decide_on && !item.convItem.stale) return item.convItem.actions || [];
  return [];
}

export function isLocalNeedsYouItem(item: PendingItem): boolean {
  const actions = itemActions(item);
  if (!actions.some(a => DECISION_ACTIONS.has(a))) return false;
  if (item.message) {
    const m = item.message;
    if (m.deleted) return false;
    const st = m.dir === "in" ? m.state : m.exec?.stale ? "" : m.exec?.state;
    if (st === "needs_human" || st === "held" || st === "awaiting") return true;
    if (st === "interrupted") return m.kind === "question" || m.kind === "task";
    return isThreadMsg(m) && m.dir === "out" && actions.includes("resolve");
  }
  return !!item.convItem && !item.convItem.decide_on && !item.convItem.stale && NEEDS_YOU_REASONS.has(item.convItem.reason);
}

export function pendingItemsFor(topic: Topic, dm: T.DMThread | undefined, view: T.DMThread | T.Thread | undefined, overview: T.Overview | null): PendingItem[] {
  if (dm?.frozen || !topic.pendingIDs?.length || !view?.messages) return [];
  const byID = new Map<string, AnyMsg>(view.messages.map(m => [m.id, m]));
  const items: PendingItem[] = [];
  for (const id of topic.pendingIDs) {
    const message = byID.get(id);
    if (message && !message.deleted) {
      items.push({ id, kind: message.kind, body: firstLine(replyText(shownText(message))) || "Message without text", message });
    } else if (dm?.older) {
      const convItem = (overview?.needs_you || []).find(c => c.conv === topic.conv && c.id === id);
      if (convItem) items.push({ id, kind: convItem.kind || "", body: firstLine(convItem.excerpt) || "Message without text", convItem });
    }
  }
  return items;
}

export function needsYouItemsFor(topic: Topic, dm: T.DMThread | undefined, view: T.DMThread | T.Thread | undefined, overview: T.Overview | null): PendingItem[] {
  return pendingItemsFor(topic, dm, view, overview).filter(isLocalNeedsYouItem);
}

export function pendingReason(item: PendingItem, overview: T.Overview | null, conv?: string): string {
  if (item.message) {
    const m = item.message;
    const st = m.dir === "in" ? m.state : m.exec?.stale ? "" : m.exec?.state;
    if (st !== "needs_human" && st !== "held" && st !== "awaiting" && st !== "interrupted" && !(m.actions || []).includes("resolve")) return "";
    const raw = (isThreadMsg(m) ? m.detail : m.job_detail) || remoteNeedsHumanDetail(m, overview) ||
      (overview?.needs_you || []).find(c => c.conv === conv && c.id === m.id)?.why || "";
    return raw ? firstLine(requestResultText(raw), 180) : "";
  }
  return item.convItem?.why ? firstLine(requestResultText(item.convItem.why), 180) : "";
}

/** Compact explanation bar shown under the topic bar when the open topic has
 *  decisions waiting for this device (e.g. an older needs_human job), linking
 *  directly to the exact local needs-you items and their host-supplied actions. */
export function TopicNeedsBar({ topic, dm, thread }: { topic: Topic | null; dm?: T.DMThread; thread?: T.Thread }) {
  const store = useApp();
  const overview = useStore(store, s => s.overview);
  useStore(store, s => s.dismissPending);
  const [open, setOpen] = useState(false);
  const [resolveTarget, setResolveTarget] = useState<{ id: string; scope: string; version: string } | null>(null);
  const view = dm || thread;
  const scopeKey = topicScopeKey(topic);
  useEffect(() => { setOpen(false); setResolveTarget(null); }, [scopeKey]);
  const items = useMemo(() => (topic ? needsYouItemsFor(topic, dm, view, overview) : []), [topic, dm, view, overview]);
  const liveResolveTarget = resolveTarget && resolveTarget.scope === scopeKey && !dm?.frozen
    ? items.find(x =>
      x.id === resolveTarget.id &&
      itemActions(x).includes("resolve") &&
      pendingItemVersion(x) === resolveTarget.version &&
      !(x.message ? store.pendingDismiss(x.message, view) : x.convItem ? store.pendingDismissOffscreen(x.convItem, view) : undefined)
    ) || null
    : null;
  useEffect(() => { if (resolveTarget && !liveResolveTarget) setResolveTarget(null); }, [resolveTarget, liveResolveTarget]);
  if (!topic || topic.needsYou <= 0 || !items.length || dm?.frozen) return null;
  const single = items.length === 1 ? items[0] : null;
  const singleReason = single ? pendingReason(single, overview, topic.conv) : "";
  const singleDismiss = single ? (single.message ? store.pendingDismiss(single.message, view) : single.convItem ? store.pendingDismissOffscreen(single.convItem, view) : undefined) : undefined;
  const singleCanResolve = !!single && !singleDismiss && itemActions(single).includes("resolve");
  return (
    <>
      <div data-part="topic-needs-bar" role="status" className="flex shrink-0 flex-wrap items-center gap-2 border-b border-hairline bg-surface/80 px-3 py-1.5 text-[14px] lg:px-5">
        <TopicMark t={topic} />
        <span className="min-w-0 flex-[1_1_10rem] line-clamp-2 break-words text-text-2">
          {singleReason || (items.length === 1 ? "1 request needs your attention in this topic" : items.length + " requests need your attention in this topic")}
        </span>
        {singleCanResolve && (
          <Button size="sm" variant="outline" className="shrink-0" onClick={() => setResolveTarget({ id: single.id, scope: scopeKey, version: pendingItemVersion(single) })}>
            Mark as handled
          </Button>
        )}
        <Button size="sm" variant="outline" className="shrink-0" onClick={() => setOpen(true)}>
          {items.length === 1 ? "Review item" : "Review items (" + items.length + ")"}
        </Button>
      </div>
      <PendingTopic open={open} onOpenChange={setOpen} topic={topic} items={items} view={view} history={view?.messages || []} title="Needs your attention" />
      <ConfirmSheet open={!!liveResolveTarget} onOpenChange={(v) => { if (!v) setResolveTarget(null); }}
        title="Mark as handled?"
        body={RESOLVE_CONFIRM_BODY}
        confirm="Mark as handled"
        onConfirm={() => {
          if (!liveResolveTarget) return;
          const id = liveResolveTarget.id;
          setResolveTarget(null);
          return store.run(api => api.act({ do: "resolve", id }), RESOLVE_OK_TOAST);
        }} />
    </>
  );
}

/** pendingLine: one pending request as recorded here — its job here, its
 *  executor's word, or no result recorded — and what is known of the device
 *  that runs it now. It never guesses an outcome from other messages. */
function pendingLine(m: AnyMsg, all: AnyMsg[], o: T.Overview | null): string {
  const here = isThreadMsg(m) ? m.dir === "in" : m.dir === "in" && !!m.to && m.to === o?.me.address;
  const host = m.target?.address || m.exec?.host || "";
  const words = [m.exec || here ? requestState(m, all).text : "No result recorded"];
  if (host) words.push("on " + deviceWords(host, o));
  if (host && !here) {
    // A copy this device holds for that device, waiting on its older program;
    // else the relay's current word on it.
    const update = (d?: string) => !!d && d.startsWith("peer_update: ") && d.includes(host + " ");
    if ((!isThreadMsg(m) && (m.copies || []).some(c => c.to === host && c.state === "waiting" && update(c.detail))) || update(m.detail)) words.push("needs an AgentNet update");
    else if (online(o, host) === false) words.push("not connected now");
  }
  return words.join(" · ");
}

/** Navigation to the exact contributing requests, with their existing actions. */
function PendingTopic({ open, onOpenChange, topic, items, view, history, title = "Pending requests" }: { open: boolean; onOpenChange: (open: boolean) => void; topic: Topic; items: PendingItem[]; view?: T.DMThread | T.Thread; history: AnyMsg[]; title?: string }) {
  const store = useApp();
  const overview = useStore(store, s => s.overview);
  useStore(store, s => s.dismissPending);
  const scopeKey = topicScopeKey(topic);
  const [resolveTarget, setResolveTarget] = useState<{ id: string; scope: string; version: string } | null>(null);
  useEffect(() => { setResolveTarget(null); }, [scopeKey, open]);
  const liveResolveTarget = open && resolveTarget && resolveTarget.scope === scopeKey
    ? items.find(x =>
      x.id === resolveTarget.id &&
      itemActions(x).includes("resolve") &&
      pendingItemVersion(x) === resolveTarget.version &&
      !(x.message ? store.pendingDismiss(x.message, view) : x.convItem ? store.pendingDismissOffscreen(x.convItem, view) : undefined)
    ) || null
    : null;
  useEffect(() => { if (resolveTarget && !liveResolveTarget) setResolveTarget(null); }, [resolveTarget, liveResolveTarget]);
  return <>
    <Sheet open={open} onOpenChange={onOpenChange} title={title}
      description={(topic.state === "done" ? "This topic is already done. Requests can still need attention. " : "") +
        "Open one to see its current status and available actions."}>
      <div className="grid gap-2">
        {!!items.length && title === "Pending requests" && (topic.unconfirmed || 0) > 0 && <p className="text-[14px] text-text-2">“No result recorded”: no answer and no current status has reached this device from the device that runs the request. Nothing is guessed or run again.</p>}
        {items.map((item, i) => {
          const m = item.message;
          const reason = pendingReason(item, overview, topic.conv);
          const actions = itemActions(item);
          const dismiss = m ? store.pendingDismiss(m, view) : item.convItem ? store.pendingDismissOffscreen(item.convItem, view) : undefined;
          return (
            <div key={item.id} className="flex flex-col gap-1">
              <Button key={item.id} variant="ghost" className="h-auto min-h-12 justify-start whitespace-normal text-left" onClick={() => {
                onOpenChange(false);
                // The loaded direct topic already proves this request's scope. Its
                // child ID is not a conversation root and needs no global lookup.
                if (!topic.conv) void store.open({ kind: "thread", id: topic.id, peer: topic.peer, focus: item.id });
                else void store.openMessage(item.id, { conv: topic.conv });
              }}>
                <span><span className="block text-[14px] text-text-2">Open pending {item.kind === "task" ? "task" : item.kind === "question" ? "question" : "item"} {i + 1}</span>
                  <span>{item.body}</span>
                  <span className="block pt-1 text-[14px] text-text-2">{m ? pendingLine(m, history, overview) : "Needs a person"}</span>
                  {reason && <span className="block pt-1 text-[14px] text-ink">{reason}</span>}
                </span>
              </Button>
              {actions.includes("resolve") && (dismiss ? (
                <p role="status" data-dismiss-pending className="px-3 text-[14px] text-muted">{dismiss.saved ? RESOLVE_OK_TOAST : "Marking as handled…"}</p>
              ) : (
                <div className="px-3 pb-1">
                  <Button size="sm" variant="outline" onClick={() => setResolveTarget({ id: item.id, scope: scopeKey, version: pendingItemVersion(item) })}>Mark as handled</Button>
                </div>
              ))}
            </div>
          );
        })}
        {!items.length && <p className="text-text-2">No pending requests remain in this topic.</p>}
      </div>
    </Sheet>
    <ConfirmSheet open={!!liveResolveTarget} onOpenChange={(v) => { if (!v) setResolveTarget(null); }}
      title="Mark as handled?"
      body={RESOLVE_CONFIRM_BODY}
      confirm="Mark as handled"
      onConfirm={() => {
        if (!liveResolveTarget) return;
        const id = liveResolveTarget.id;
        setResolveTarget(null);
        return store.run(api => api.act({ do: "resolve", id }), RESOLVE_OK_TOAST);
      }} />
  </>;
}

/** changeTopic sends one of your changes to a topic and says what it did. */
export function changeTopic(store: ReturnType<typeof useApp>, what: "rename" | "done" | "reopen" | "archive", t: Topic, title?: string) {
  // count: the messages this view showed, so a mark never covers one you have not seen.
  return store.changeTopic(what, { ...(t.root ? {root:true} : {}), peer: t.peer, conv:t.conv,id: t.id, ...(what === "rename" ? { title: title || "" } : { count: t.count }) }).then((r) => {
    if (r?.note) store.toast(r.note, "ok");
    return !!r;
  });
}

/** Named people-chat topics share names; Main/device names stay personal. */
function RenameTopic({ open, onOpenChange, topic }: { open: boolean; onOpenChange: (o: boolean) => void; topic: Topic }) {
  const store = useApp();
  const shared = !!topic.conv && !!topic.id && !topic.root;
  const [title, setTitle, retained] = useRetainedText(JSON.stringify(["rename-topic", topicChangeKey(topic), topic.title]), topic.title);
  const [busy, setBusy] = useState(false);
  const save = async (name: string) => {
    setBusy(true);
    const confirmed = retained.capture();
    const work = changeTopic(store, "rename", topic, name);
    onOpenChange(false);
    if (await work) confirmed();
    setBusy(false);
  };
  return (
    <Sheet open={open} onOpenChange={onOpenChange} title="Rename topic"
      description={shared ? "This name changes for everyone with access to this topic. Resetting restores the automatic title for everyone." : "The name syncs across your linked devices. Other people keep their own names."}
      footer={
        <div className="flex flex-wrap items-center justify-end gap-2">
          {topic.renamed && <Button variant="ghost" disabled={busy} onClick={() => void save("")}>{shared ? "Use automatic title for everyone" : "Use its first message"}</Button>}
          <Button variant="act" type="submit" form="rename-topic" disabled={busy || !title.trim() || title.trim() === topic.title}>Save</Button>
        </div>
      }>
      <form id="rename-topic" onSubmit={(e) => { e.preventDefault(); if (title.trim()) void save(title); }}>
        <label className="block text-[14px] font-semibold text-text-2" htmlFor="rename-topic-name">Name</label>
        <input id="rename-topic-name" value={title} maxLength={TOPICS.titleMax} autoFocus onChange={(e) => setTitle(e.target.value)} autoComplete="off"
          className="mt-1.5 h-12 w-full rounded-xl bg-surface px-3 text-[16px] stroke outline-none focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-agent-ink" />
        {topic.renamed && topic.autoTitle && <p className="mt-2 text-[14px] text-text-2">Its first message: “{topic.autoTitle}”</p>}
      </form>
    </Sheet>
  );
}

/** TopicEnd closes a done or archived topic's messages: what the agent
 *  concluded (its own words, labelled as its), or your own final reply when
 *  you answered it by hand here, or that you marked it done, or that it is
 *  archived; Reopen makes it active again. */
/** TopicStart hands the skin's topic intro (skin/TopicIntro.tsx) the facts
 *  about what this view shows: a topic, or a people chat's main flow. */
export function TopicStart({ ctx, messages }: { ctx: Ctx; messages: { at?: string }[] }) {
  const store = useApp();
  const draft = useStore(store, s => s.drafts[ctx.conv]);
  const overview = useStore(store, s => s.overview);
  const names = useAgentNames();
  // The same topic the topic bar shows as open: a people chat's chosen topic,
  // or the agent thread that is one of this agent's topics.
  const listed = ctx.dm?.topics;
  const current = listed?.find(t => t.id === draft?.topic);
  const agentTopics = ctx.thread ? chatList(overview, names).find(i => i.open.kind === "thread" && i.peer === ctx.thread?.peer)?.topics || [] : [];
  const threadTopic = ctx.thread ? (ctx.thread.topic ? topicOf(ctx.thread.topic) : agentTopics.find(t => t.id === ctx.thread?.id) || null) : null;
  const t = current ? topicOf(current) : threadTopic;
  const main = !t && !!ctx.dm;
  if (!t && !main) return null;
  const at = current && listed ? listed.indexOf(current) : threadTopic ? agentTopics.findIndex(x => x.id === threadTopic.id) : -1;
  const index = at >= 0 ? at + 1 : undefined;
  return <TopicIntro title={t ? t.title : "Main"} main={main} state={t ? t.state : "active"} index={index || undefined}
    at={messages.find(m => m.at)?.at} count={messages.length} />;
}

export function TopicEnd({ ctx }: { ctx: Ctx }) {
  const store = useApp();
  const draft=useStore(store,s=>s.drafts[ctx.conv]);
  const current=ctx.dm?.topics?.find(t=>t.id===draft?.topic);
  const t = current?topicOf(current):ctx.thread?.topic ? topicOf(ctx.thread.topic) : null;
  const busy = useStore(store, s => t ? s.topicBusy[topicChangeKey(t)] : undefined);
  if (!t || !ctx.overview?.topic_list) return null;
  if (t.state === "active" && !t.redirect) return busy ? <p role="status" className="mx-3 mt-4 text-[14px] text-text-2 lg:mx-5">Saving change…</p> : null;
  if (t.redirect && ctx.dm) return <section aria-label="Merged topic" className="mx-3 mt-4 rounded-2xl bg-surface p-4 stroke lg:mx-5">
    <p className="text-[14px]">Selected messages moved to another topic. Later posts stay here.</p>
    <Button className="mt-2" onClick={() => store.setDraft(ctx.conv, { ...store.draft(ctx.conv), topic: t.redirect, newTopic: false, replyTo: undefined }, true)}>Open {ctx.dm.topics?.find(x => x.id === t.redirect)?.title || "destination topic"}</Button>
  </section>;
  const agent = t.concludedBy && t.concludedBy === ctx.overview?.me.address ? "Your agent" : threadAgentName(ctx);
  const archived = t.state === "archived";
  return (
    <section aria-label="Topic state" className="mx-3 mt-4 rounded-2xl bg-surface p-4 stroke lg:mx-5">
      <div className="flex flex-wrap items-center gap-2">
        {archived ? <Tag tone="muted"><IconArchive size={12} stroke={2.6} aria-hidden="true" />Archived</Tag> : <Tag tone="ok"><IconCircleCheck size={12} stroke={2.6} aria-hidden="true" />Done</Tag>}
        {busy && <span role="status" className="text-[14px] text-text-2">Saving change…</span>}
        {t.doneBy === "you" && !t.conclusion && <span className="text-[14px] text-text-2">You marked it done.</span>}
        {t.doneBy === "person" && <span className="text-[14px] text-text-2">{t.concludedBy===ctx.overview?.me.address?"You":ctx.overview?.people?.find(p=>p.address===t.concludedBy||p.devices?.some(d=>d.address===t.concludedBy))?.label||"A participant"} marked this done for everyone.</span>}
        {t.doneBy === "agent" && !archived && <span className="text-[14px] text-text-2">{agent} closed this topic.</span>}
      </div>
      {t.conclusion && (
        <p className="mt-2 text-[15px]"><span className="font-bold">{agent + "’s conclusion:"}</span> <span className="text-text-2">{t.conclusion}</span></p>
      )}
      {archived && (
        <p className="mt-2 text-[14px] text-text-2">
          Quiet since {dayLabel(t.quietSince).toLowerCase() === "today" ? "today" : new Date(t.quietSince).toLocaleDateString([], { month: "short", day: "numeric" })}, with nothing waiting. Nothing was deleted: a new message here makes it active again.
        </p>
      )}
      <div className="mt-3">
        <Button size="sm" variant="outline" disabled={!!busy} aria-busy={!!busy} icon={<IconRotateClockwise size={18} aria-hidden="true" />} onClick={() => void changeTopic(store, "reopen", t)}>{busy === "reopen" ? "Reopening…" : "Reopen"}</Button>
      </div>
    </section>
  );
}
