// The open conversation: a DM, a group, or an agent's own device thread.
// Header and (phones) guest bar on top, the timeline, then the composer, or
// while messages are being chosen to share, the selection bar. Everything
// shown comes from the conversation's loaded view (store.views); actions
// go through the store.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { IconChevronLeft, IconMessages, IconX, IconUserPlus } from "@tabler/icons-react";
import { useAgentNames, useApp, useWide } from "../context";
import type { T } from "../api";
import { useStore, type Open, type State } from "../store";
import { MOTION, Swap, useLeaving } from "../ui/Motion";
import { Button } from "../ui/Button";
import { Composer } from "./Composer";
import { EditCount } from "./Composer.picker";
import { Stashes } from "./Composer.stashes";
import { savedReadOnly } from "../saved-storage";
import { SavedDraft } from "./Composer.saved";
import { InviteSheet } from "./InviteSheet";
import { bringIn, PendingInvitations, RoomSheet } from "./RoomPanel";
import { agentRejoinState } from "./RoomPanel.model";
import { Header, GuestBar, helpers, type Helper } from "./Conversation.header";
import { TopicBar, TopicEnd, TopicStart } from "./Conversation.topics";
import { OrganizeMessages } from "./Conversation.organize";
import { ContributeHistory } from "./Conversation.import";
import { canContinueTopic, TopicContinuation } from "./Conversation.transfer";
import { PersonTopics } from "./PersonTopics";
import { EmptyTimeline, Timeline } from "./Conversation.timeline";
import { roomTitle, threadAgentName, type AnyMsg, type Ctx } from "./Message.model";
import { chatList, deviceKind, personName } from "../model";
import { BlockedBar, useBlocked } from "./Block";
import { AgentAvatar, GroupAvatar, PersonAvatar } from "../ui/Avatar";

/** convKey names what a conversation pane shows: a DM or group by its id,
 *  and an agent's device thread by the agent, so that its topics are one
 *  pane (switching topics swaps only the messages). Use only what was
 *  known on input. A link opened before its agent is listed keeps the
 *  thread id, so the arriving view cannot push a second copy of the chat. */
export function convKey(o: NonNullable<Open>): string {
  return o.kind === "dm" ? "dm:" + o.id : "thread:" + (o.peer || o.id);
}

/** isReady: whether conversation o can be shown now. Not while its view is
 *  still loading, or while an exact link or unread row is being checked. */
export const isReady = (s: State, o: NonNullable<Open>) => !(s.verifying && s.open === o) && !!s.views[o.id];

/** Conversation shows conversation o from its loaded view (store.views):
 *  the open one, or, while it slides or fades away, the one just left.
 *  Until its messages are here (a slow load) it shows its header and a
 *  sketch of messages, which fades into the real thing in place. */
export function Conversation({ o }: { o: NonNullable<Open> }) {
  const key = convKey(o);
  const ready = useStore(useApp(), s => isReady(s, o));
  return (
    <Swap id={ready ? key : key + ":opening"} className="flex min-h-0 min-w-0 flex-1 flex-col" side="flex min-h-0 min-w-0 flex-1 flex-col" enter="" leave="an-ready-out" ms={MOTION.ready} label="opening">
      {ready ? <OpenView open={o} /> : <Loading key={o.id} o={o} />}
    </Swap>
  );
}

function OpenView({ open }: { open: NonNullable<Open> }) {
  const store = useApp();
  const wide = useWide();
  const leaving = useLeaving();
  const view = useStore(store, (s) => s.views[open.id]);
  const groupPending = useStore(store, (s) => s.groupContextPending === open.id);
  const overview = useStore(store, (s) => s.overview);
  const msgOverview = useCtxOverview(overview);
  const names = useAgentNames();
  const [selected, setSelected] = useState<string[] | null>(null);
  const [editors, setEditors] = useState(0);
  const [organize, setOrganize] = useState(false);
  // One message's "Move to topic…" (MEL-910): the same review as a selection's
  // move, with exactly that message; the selection itself is left alone.
  const [moveOne, setMoveOne] = useState<string | null>(null);
  const [contribute, setContribute] = useState(false);
  const [continueTopic, setContinueTopic] = useState(false);
  const [left, setLeft] = useState<Helper | null>(null);

  const t = useMemo(() => open.kind === "dm" && view && view.id === open.id
    ? groupPending ? {...view, frozen: "Updating verified group details. Sending is paused until verification finishes."} as T.DMThread : view as T.DMThread
    : null, [open.kind, open.id, view, groupPending]);
  const th = open.kind === "thread" && view ? view as T.Thread : null;
  const ctxWith = (o: T.Overview | null, dm = t, thread = th): Ctx => ({
    conv: t?.id ?? th?.id ?? open.id, dm, thread, overview: o, names, // the Composer's draft key
    canReply: t ? !t.frozen : th ? !th.key?.pending : false,
  });
  const ctx = useMemo(() => ctxWith(overview), [open.id, t, th, overview, names]);
  // A blocked person's direct chat shows Unblock in the composer's place.
  const blockedPeer = t && t.kind !== "group" && t.peer.person && t.peer.person !== overview?.person?.person ? t.peer : undefined;
  const blocked = useBlocked(blockedPeer?.person);
  // The timeline's messages see the overview only through the fields they read,
  // and their chat again only when more than its seq changed.
  const msgDM = useCtxView(t), msgThread = useCtxView(th);
  const msgCtx = useMemo(() => ctxWith(msgOverview, msgDM, msgThread), [open.id, msgDM, msgThread, msgOverview, names]);
  const hs = useMemo(() => helpers(ctx, (fn) => store.run(fn)), [ctx]);
  const canInvite = !!t && !t.frozen && (!t.role || t.role === "member");
  const topic = useStore(store, s => s.drafts[open.id]?.topic);
  const newTopic = useStore(store, s => s.drafts[open.id]?.newTopic);
  const readVisit = useStore(store, () => store.readVisit(open, open.kind === "dm" ? topic || "" : "", open.kind === "dm" && !!newTopic));
  const personMain=t&&store.personMain(t);
  const messages: AnyMsg[] = useMemo(() => (t ? (t.messages||[]).filter(m => newTopic ? !m.topic : (m.topic||"") === (topic||"")) : th?.messages) || [], [t?.messages, th?.messages, topic, newTopic]);
  const canMove = canInvite || !!th && !th.key?.pending;
  const moveMessage = useCallback((id: string) => setMoveOne(id), []);
  const toggle = useCallback((id: string) => setSelected(s => s ? (s.includes(id) ? s.filter(x => x !== id) : [...s, id]) : [id]), []);

  useEffect(() => {
    if (!selected) return;
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setSelected(null); };
    addEventListener("keydown", esc);
    return () => removeEventListener("keydown", esc);
  }, [!!selected]);
  useEffect(() => { if (!left) return; const x = setTimeout(() => setLeft(null), 9000); return () => clearTimeout(x); }, [left]);
  // Selection belongs to this conversation. Browsing another topic must retain
  // the exact originals for reviewed cross-topic moves and history sharing.
  useEffect(() => setSelected(null), [open.id]);
  useEffect(() => setMoveOne(null), [open]);
  useEffect(() => setContinueTopic(false), [open.id, topic, newTopic]);

  // An evicted view is fading out. Only the incoming pane owns the failure.
  if (!t && !th) return leaving ? null : <Loading key={open.id} o={open} />;

  const title = t ? (t.kind === "group" ? t.title || "this group" : roomTitle(t)) : threadAgentName(ctx);

  return (
    <section aria-label={title} data-part="conversation" className="relative flex min-h-0 min-w-0 flex-1 flex-col bg-canvas">
      <Header ctx={ctx} wide={wide} helpers={hs} canInvite={canInvite} onContinue={canContinueTopic(t ?? undefined, th ?? undefined, !!newTopic) ? () => setContinueTopic(true) : undefined} />
      {t && <PendingInvitations t={t} />}
      {!wide && t && <GuestBar thread={t} helpers={hs} onDismissed={setLeft} />}
      {t&&personMain ? <PersonTopics dm={t} main={personMain} onMain={()=>{
        void store.openUnread({kind:"dm",id:personMain});
      }}/> : <TopicBar thread={ctx.thread||undefined} dm={ctx.dm||undefined} />}
      <TopicContinuation dm={t ?? undefined} thread={th ?? undefined} topic={topic || ""} fresh={!!newTopic} open={continueTopic} onClose={() => setContinueTopic(false)} />
      {/* Two reminders can point to different messages in the same device topic. */}
      <EditCount.Provider value={setEditors}>
      <Swap id={th?.topic?.id || open.id} className="flex min-h-0 flex-1 flex-col" side="flex min-h-0 flex-1 flex-col" enter="an-topic-in" leave="an-topic-out" ms={MOTION.topic} label="timeline">
      <Timeline key={open.id + ":" + (newTopic ? "new" : topic || "main")} ctx={msgCtx} messages={messages} focus={open.focus} focusSeq={open.focusSeq} unread={open.unread} readVisit={readVisit} selected={selected} onSelect={toggle} onMove={canMove ? moveMessage : undefined} start={<TopicStart ctx={ctx} messages={messages} />} end={<TopicEnd ctx={ctx} />}
        footer={left && (
          // The room panel's words; the timeline keeps its last lines clear of it.
          <div role="status" className="pop-in flex items-center gap-3 rounded-2xl stroke bg-ink py-2 pl-4 pr-2 text-canvas shadow-pop">
            <p className="min-w-0 flex-1 text-[14px] font-semibold leading-snug">{left.name} left · dismissed by you</p>
            {t && !agentRejoinState(t, left.pid) && <Button size="sm" variant="act" onClick={() => {
              setLeft(null);
              void bringIn(store, t, wide, left.who, undefined, left.pid);
            }}>Bring back</Button>}
          </div>
        )}
        empty={<EmptyTimeline title={t?.role === "former_member" ? "No saved messages" : th ? "Nothing here yet" : "Say hello"}
          to={t?.role === "former_member" ? "This group is read only here." : t ? "What you write here goes to " + (t.kind === "group" ? "the members of " + title : title) + " only." : "Messages with " + title + " show up here."} />} />
      </Swap>
      </EditCount.Provider>
      {selected
        ? <SelectBar count={selected.length} onCancel={() => setSelected(null)} onMove={canMove ? () => setOrganize(true) : undefined}
            onContribute={canInvite ? () => setContribute(true) : undefined}
            onBringIn={() => { store.openInvite(ctx.conv, selected); setSelected(null); }} />
        : blocked && blockedPeer ? <BlockedBar person={blockedPeer.person!} name={personName(blockedPeer)} />
        : <Composer editing={editors > 0} dm={t ?? undefined} thread={th ?? undefined} />}
      {!wide && !leaving && <RoomSheet />}
      {!leaving && <InviteSheet />}
      {organize && (t || th) && selected && <OrganizeMessages dm={t ?? undefined} thread={th ?? undefined} ids={selected} onClose={() => setOrganize(false)} onDone={() => { setOrganize(false); setSelected(null); }} />}
      {moveOne && (t || th) && <OrganizeMessages key={moveOne} dm={t ?? undefined} thread={th ?? undefined} ids={[moveOne]} onClose={() => setMoveOne(null)} onDone={() => setMoveOne(null)} />}
      {contribute && t && selected && <ContributeHistory dm={t} ids={selected} names={names} onClose={() => setContribute(false)} onDone={() => { setContribute(false); setSelected(null); }} />}
    </section>
  );
}

function SelectBar({ count, onCancel, onBringIn, onMove, onContribute }: { count: number; onCancel: () => void; onBringIn: () => void; onMove?: () => void; onContribute?: () => void }) {
  return (
    <div data-message-selection className="flex shrink-0 flex-wrap items-center gap-2 border-t-[1.5px] border-outline bg-surface px-3 py-2.5 pb-[max(10px,env(safe-area-inset-bottom))]">
      <button type="button" onClick={onCancel} aria-label="Stop selecting" className="grid size-11 place-items-center rounded-full hover:bg-sunken"><IconX size={22} /></button>
      <p className="min-w-0 flex-1 text-[15px] font-semibold" aria-live="polite">{count === 0 ? "Tap messages to select" : count === 1 ? "1 message selected" : count + " messages selected"}</p>
      {onMove && <Button disabled={!count} onClick={onMove}>Move to topic</Button>}
      {onContribute && <Button disabled={!count} onClick={onContribute}>Continue in a group</Button>}
      <Button variant="act" icon={<IconUserPlus size={20} />} disabled={!count} onClick={onBringIn}>Bring someone in</Button>
    </div>
  );
}

function Loading({ o }: { o: NonNullable<Open> }) {
  const store = useApp();
  const wide = useWide();
  const overview = useStore(store, (s) => s.overview);
  const groupPending = useStore(store, (s) => s.groupContextPending === o.id);
  const names = useAgentNames();
  const field = useRef<HTMLTextAreaElement>(null);
  const failed = useStore(store, s => s.failedOpen === o), gone = useStore(store, s => s.failedOpen === o && !!s.goneOpen);
  // Its messages are part of another chat now. That chat opens only when asked, and a draft here is not carried into it.
  // Until the chat list has it, it has no name to give and is not opened; asking for this one again changes nothing.
  const movedTo = useStore(store, s => s.failedOpen === o && s.movedOpen || "");
  const moved = useStore(store, s => movedTo ? s.overview?.dms?.find(d => d.id === movedTo && d.peer) : undefined);
  const drafted = useStore(store, s => !!s.drafts[o.id]?.text || !!s.drafts[o.id]?.files?.length);
  const [phase, setPhase] = useState<"opening" | "slow" | "retry">("opening");
  useEffect(() => {
    if (phase === "slow" || failed) return;
    const timer = setTimeout(() => setPhase("slow"), 6000);
    return () => clearTimeout(timer);
  }, [phase, failed, o.id]);
  // Its header is the chat list's: who it is with, where the real header puts it.
  const item = useMemo(() => chatList(overview, names).find((i) => (o.kind === "dm" ? i.open.kind === "dm" && i.open.id === (moved?.id || o.id) : i.open.kind === "thread" && i.peer === o.peer)), [overview, names, o, moved?.id]);
  const size = wide ? 48 : 36;
  const face = !item ? <span className="shrink-0 rounded-full bg-hairline" style={{ width: size, height: size }} />
    : item.kind === "agent" ? <AgentAvatar seed={item.avatarSeed} size={size} device={deviceKind(item.avatarSeed)} />
    : item.kind === "group" ? <GroupAvatar names={item.members?.length ? item.members : [item.title]} seed={item.avatarSeed} size={size} />
    : <PersonAvatar name={item.title} seed={item.avatarSeed} size={size} />;
  // A sketch of a conversation: outlined bubbles, theirs and yours, with real contrast in both themes.
  const rows = [["w-40", false], ["w-56", true], ["w-32", false], ["w-64", false], ["w-44", true]] as const;
  return (
    <section aria-busy={!failed} aria-label={(failed ? "" : "Opening ") + (item?.title || (failed ? "Conversation" : "conversation"))} className="flex min-h-0 flex-1 flex-col bg-canvas">
      <header className={"flex shrink-0 items-center border-b-[1.5px] border-outline bg-surface " + (wide ? "h-[76px] gap-2 px-5" : "min-h-14 gap-1 px-1")}>
        {!wide && (
          <button type="button" onClick={() => store.close()} aria-label={store.returningToReview ? "Back to Requests" : "Back to chats"} className="grid size-11 shrink-0 place-items-center rounded-full hover:bg-sunken">
            <IconChevronLeft size={26} stroke={2.2} />
          </button>
        )}
        <span className={"flex min-w-0 flex-1 items-center py-1 pr-2 " + (wide ? "gap-3" : "gap-2.5")}>
          {face}
          <span className="min-w-0">
            {item || failed ? <span className={"block truncate font-display font-bold leading-tight " + (wide ? "text-[22px]" : "text-[18px]")}>{item?.title || "Conversation"}</span>
              : <span data-skeleton className="block h-4 w-36 rounded-full bg-hairline" />}
            {/* The real header's second line (presence, members, device): its words, or a sketch of them in their place. */}
            {item?.subtitle ? <span className="block truncate text-[14px] text-text-2">{item.subtitle}</span>
              : !failed && <span className="flex h-[19px] items-center"><span className="block h-2.5 w-24 rounded-full bg-hairline" /></span>}
          </span>
        </span>
      </header>
      <div className="dots flex min-h-0 flex-1 flex-col justify-end gap-3 overflow-hidden px-4 pb-6 lg:px-6">
        {!failed && rows.map(([w, mine], i) => (
          <span key={i} data-skeleton style={{ animationDelay: 500 + i * 90 + "ms" }}
            className={"an-sketch h-10 rounded-[20px] border-[1.5px] border-outline/30 shadow-[2px_2px_0_0_rgb(27_21_48/.08)] " + w + (mine ? " self-end rounded-br-md bg-mine" : " rounded-bl-md bg-surface")} />
        ))}
        {groupPending && <p role="status" className="mt-2 self-center text-[14px] text-text-2">Updating verified group details. Sending is paused until verification finishes.</p>}
        {!groupPending && (phase !== "opening" || failed) && (
          <p role="status" className="mt-2 self-center text-center text-[14px] text-text-2">
            {gone ? "This conversation isn’t on this device." : movedTo ? <>
              {moved ? "These messages are part of your chat with " + personName(moved.peer) + " now." : "These messages are part of another chat now. It isn’t in your chat list."}{drafted && " Your draft stays here, unsent."}{" "}
              {moved && <button type="button" onClick={() => void store.open({ kind: "dm", id: moved.id })} className="min-h-11 font-semibold text-agent-ink underline underline-offset-2">Open that chat</button>}
            </> : phase === "retry" && !failed ? "Trying again…" : <>
              {failed ? "Couldn’t open this conversation." : "Still opening…"}{" "}
              <button type="button" onClick={() => { setPhase("retry"); void store.retryOpen(o); }} className="min-h-11 font-semibold text-agent-ink underline underline-offset-2">Try again</button>
            </>}
          </p>
        )}
      </div>
      {failed && !savedReadOnly() && <Stashes key={o.id} conv={o.id} draft={store.draft(o.id)} field={field}
        sending={false} manageOnly restored={() => {}} />}
      <SavedDraft conv={o.id} />
    </section>
  );
}

export function NothingOpen() {
  const outbox = useStore(useApp(), s => s.tab === "outbox");
  return (
    <section className="dots flex min-h-0 flex-1 flex-col items-center justify-center gap-3 bg-canvas p-8 text-center">
      <span className="grid size-20 place-items-center rounded-3xl bg-mine text-mine-ink stroke"><IconMessages size={40} /></span>
      <p className="font-display text-[26px] font-extrabold">{outbox ? "Nothing open" : "Pick a chat"}</p>
      <p className="max-w-sm text-[15px] text-text-2">{outbox ? "Pick a draft or a reminder to open its chat here." : "Your conversations with people and their agents open here."}</p>
    </section>
  );
}

// The fields of the overview a timeline's messages read (with the helpers they
// call). Every list reload made a new overview, a new ctx and so every memoized
// message render again: per change, the whole chat. Now a reload that changes
// none of these keeps the same object (MEL-748 S5). Header and topic bar keep
// the live overview (they read the list, presence and invitations too).
// Checked by narrowing Ctx.overview to a Pick of exactly these fields: every
// message helper type-checks (agent_devices and group_invitations were missed).
const ctxFields = (o: T.Overview) => [o.me, o.person, o.people, o.role, o.files, o.needs_you, o.notify, o.topic_list, o.remind, o.reminders, o.review, o.directory, o.agent_devices, o.group_invitations];
export function useCtxOverview(o: T.Overview | null): T.Overview | null {
  const kept = useRef<{ key: string; o: T.Overview | null } | null>(null);
  const key = o ? JSON.stringify(ctxFields(o)) : "";
  if (!kept.current || kept.current.key !== key || !o !== !kept.current.o) kept.current = { key, o };
  return kept.current.o;
}

// Every refresh of the open chat carries a new seq; the store keeps each part
// that did not change (structural.ts), so a view that differs only in seq is
// the same chat to its messages.
export function useCtxView<V extends object | null>(v: V): V {
  const kept = useRef(v);
  const was = kept.current as Record<string, unknown> | null, now = v as Record<string, unknown> | null;
  if (!was || !now || Object.keys({ ...was, ...now }).some((k) => k !== "seq" && was[k] !== now[k])) kept.current = v;
  return kept.current;
}
