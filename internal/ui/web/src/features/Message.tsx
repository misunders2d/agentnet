// MessageView: one message of the open conversation. People's bubbles are
// round (yours butter, on the right), agents speak in caption boxes, and a
// participation record is a centred divider. Under a bubble: reactions,
// what a request asked of an agent and how far it got (only what its
// executor or an answer proves), and the approval card when the server
// lists actions for it. Delivery says only what receipts prove.
import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { savedReadOnly } from "../saved-storage";
import { Popover } from "@base-ui/react/popover";
import { parseCollective } from "../collective-mentions.mjs";
import { sendID } from "../optimistic.mjs";
import { localRunningDetail } from "../runningDetail";
import { maskSpoilers } from "../linkText";
import { mediaWords } from "./media-text.mjs";
import { mediaFromText } from "./media-pack.mjs";
import { parseQuote, quoteMatches, replyText, sliceQuote, type ReplyQuote as Picked } from "../reply-quote.mjs";
import { quoteLeaves } from "../quote-source";
import { InlineQuote, touchText, type StartQuote } from "./Message.inline-quote";
import { contentVersion } from "../message-changes";
import { QuoteFragment } from "./Markdown";
import { requestResultText } from "../requestResult";
import { forwardName, parseForward, type ForwardItem } from "../forwarded.mjs";
import {
  IconArrowBackUp, IconBolt, IconMessageQuestion, IconCheck, IconChecks, IconClock, IconAlertTriangle, IconCircleCheckFilled, IconCircle,
} from "@tabler/icons-react";
import { errorText, type T } from "../api";
import { useApp, useHoverPointer, useWide } from "../context";
import { agentName, deliveryWord, deviceName, firstLine, fullStamp, owner, personName, plain, reminderOf, stampOf, timeOf } from "../model";
import { AgentAvatar, PersonAvatar } from "../ui/Avatar";
import { Tag } from "../ui/Tag";
import { ApprovalCard } from "./Approvals";
import { SaveToDriveDialog, useDriveReady } from "./Drive";
import { deviceWords, phaseOf, remoteNeedsHumanDetail } from "./Approvals.words";
import { focusComposer } from "./Composer.focus";
import { AnswerSheet, AttentionReplyStatus, ConfirmSheet } from "./Approvals.sheets";
import { useStore } from "../store";
import { dismissMessageKey } from "../dismiss-projection";
import { Markdown, MessageLinks, type RenderMention } from "./Markdown";
import { AssignMessage } from "./Message.assign";
import { ReportSheet } from "./Report";
import { MessageFiles, fileIndexes, hasFiles, picturesOnly } from "./Message.files";
import { EmojiDialog, Reactions, ReactionTargets } from "./Message.reactions";
import { ActionSheet, DeleteMessage, DetailsSheet, EditBox, MessageMenu, Toolbar, inside, toolRoom, toolsHeld, useTouchGestures, discardEditDraft, currentQuote, type QuoteChoice, type Acts, type Can } from "./Message.actions";
import {
  adjacentMessage, agentLabel, agentOf, agentReplied, answerTo, dismissedApproval, ev, excerpt, historicalTargetLabel, isReply, isRequest, isThreadMsg, lower, problem, referenceParent, requestLabel, requestState, shownText, whoWrote, working,
  type AnyMsg, type Ctx, type Who,
} from "./Message.model";
import { RemindSheet, ReminderLine, ReminderChangeStatus } from "./Reminders";
import { EventLine } from "./Message.events";
import { copyText } from "./Settings.parts";
import { copyLink, shownLinks } from "./Message.links";
import { sendFailure } from "./Message.send-error";
import { useOwned, usePortal } from "../owned";

export interface MessageProps {
  m: AnyMsg;
  ctx: Ctx;
  all: AnyMsg[];
  first?: boolean;           // first of a run by one author: name line
  last?: boolean;            // last of the run: avatar and tail corner
  status?: boolean;          // name whose devices are suspended under it
  compact?: boolean;          // another target of the same explicit human send
  grouped?: boolean;          // one bubble, with an exact outcome row per target
  targets?: AnyMsg[];         // verified children represented by one authored message
  selectedIds?: string[];
  outcomeOnly?: boolean;     // exact target controls inside the shared message's disclosure
  readOnly?: boolean;        // shown for reading only ("What Zen saw")
  onJump?: (id: string) => void;
  selecting?: boolean;
  selected?: boolean;
  onSelect?: (id: string) => void;   // toggles in selection mode; starts it otherwise
  onMove?: (id: string) => void;     // "Move to topic…" for exactly this message; absent where moving is not allowed
  tabStop?: boolean;         // the timeline's current keyboard entry
  onEntryFocus?: (id: string) => void;
  formatTime?: (at: string) => string;
  inRun?: boolean;           // the timeline's RunFace draws the author's face
}

export const MessageView = memo(function MessageView(p: MessageProps) {
  if (ev(p.m)) return <EventLine events={(p.targets || [p.m]) as T.DMMessage[]} ctx={p.ctx} all={p.all} />;
  return <ReactionTargets.Provider value={p.targets}><Bubble {...p} /></ReactionTargets.Provider>;
});

function Bubble({ m, ctx, all, first = true, last = true, status, compact, grouped, targets, selectedIds, outcomeOnly, readOnly, onJump, selecting, selected, onSelect, onMove, tabStop, onEntryFocus, formatTime = stampOf, inRun }: MessageProps) {
  const store = useApp();
  const wide = useWide();
  // Every window with a mouse has the corner button; a phone width draws no
  // control beside a message (owner, 2026-12-04): long-press, right-click and
  // the focusable hidden button stay.
  const hoverPointer = useHoverPointer(), tools = useHoverPointer(640) || wide;
  const who = whoWrote(m, ctx);
  const bubbleRef = useRef<HTMLDivElement>(null);
  // Sheets and menus mount on first use: a long conversation keeps none of them around unopened.
  const [sheet, setSheet] = useState<boolean | null>(null);
  // Text selected in this message when its actions open: offered as Quote (MEL-905).
  const [picked, setPicked] = useState<QuoteChoice | null>(null);
  const [holdSheet, setHoldSheet] = useState(false);
  const beforeHold = useRef<QuoteChoice | null>(null);
  const openHoldSheet = () => {
    if (sheet) return;
    // The browser may start selecting the pressed word after our sheet
    // opens. Only offer a quote that existed before this touch.
    const quote = beforeHold.current;
    beforeHold.current = null;
    setPicked(quote);
    setHoldSheet(!quote);
    setSheet(true);
  };
  const openSheet = () => { setHoldSheet(false); setPicked(selectedQuote(bubbleRef.current, m, text)); setSheet(true); };
  // A mouse's right-click opens the same small menu as "…", where it clicked.
  const [menuAt, setMenuAt] = useState<{ x: number; y: number } | null>(null);
  const [details, setDetails] = useState<boolean | null>(null);
  const [confirm, setConfirm] = useState<boolean | null>(null);
  const [emoji, setEmoji] = useState<boolean | null>(null);
  const [hot, setHot] = useState(false);
  // An open actions menu keeps its toolbar, and its open state lives here: a pointer
  // leaving or a redraw while it opens (macOS WKWebView) must not unmount or close it.
  const [menuOpen, setMenuOpen] = useState(false);
  const [editing, setEditing] = useState(false);
  // Edit in place keeps the bubble's width (MEL-912): long text never rewraps
  // under the cursor; a short one widens only enough for Save and Cancel.
  const [editWidth, setEditWidth] = useState<number>();
  const startEditing = () => { setEditWidth(bubbleRef.current?.getBoundingClientRect().width || undefined); setEditing(true); };
  const gutter = hoverPointer && !editing && !wide; // room for the corner button from sm up
  const [remind, setRemind] = useState<boolean | null>(null);
  const [assign, setAssign] = useState<boolean | null>(null);
  const [report, setReport] = useState<boolean | null>(null);
  const [outcomesOpen, setOutcomesOpen] = useState(false);
  const [broken] = useState(() => new Set<string>()); // pictures that did not load: file rows until the next open
  const [, redraw] = useState(0);
  const [drive, setDrive] = useState<boolean | null>(null);

  const live = !m._local && !readOnly && !m.deleted && !excerpt(m);
  // An ordinary outgoing chat message still sending here offers Edit, Delete
  // and Reply at once (its row's can, optimistic.mjs); React waits for storage.
  const early = !!m._local && !m._failed && !readOnly && !m.deleted && !excerpt(m) && !targets && !grouped && !!ctx.dm && m.dir === "out" && (m.can || []).length > 0;
  const menu = live || early;
  // A desktop window: every message starts on the left, as in Telegram
  // Desktop's wide chats, with its face and name on top. It follows the
  // window (useWide), so opening a side panel never moves a message.
  const roomy = wide && !readOnly;
  const attention = !targets && !readOnly && store.canMarkUnread(m);
  const pictures = !m.deleted && !editing && !compact && !(m.kind === "task" && m.proposal?.proposal_id) && picturesOnly(m, broken);
  const driveReady = useDriveReady(pictures && live && !isThreadMsg(m));
  useEffect(() => { if (!driveReady) setDrive(null); }, [driveReady]);
  // A reminder on a stored message, where this device keeps reminders (a computer).
  const reminder = live ? reminderOf(ctx.overview, m.id) : undefined;
  const remindable = { id: m.id, text: reminder || remind !== null ? firstLine(replyText(shownText(m)), 90) : "" };
  const has = (what: string) => menu && (m.can || []).includes(what);
  const can: Can = {
    react: live && has("react"),
    reply: !targets && (live || early && has("reply")) && ctx.canReply,
    edit: !targets && has("edit") && (!m._change || m._change.status === "failed"),
    del: !targets && has("delete") && (!m._change || m._change.status === "failed"),
    select: !targets && live && ctx.canReply && !!onSelect && (ctx.thread || ctx.dm && (ctx.dm.role || "member") === "member") ? true : false,
    remind: !targets && live && !!ctx.overview?.remind,
  };
  const acts: Acts = {
    unread: attention ? () => { void store.markUnread(m.id); } : undefined,
    unreadFrom: attention ? () => { void store.markUnread(m.id, true); } : undefined,
    assign: !targets && live && ctx.overview?.person?.state === "self" ? () => setAssign(true) : undefined,
    drive: driveReady ? () => setDrive(true) : undefined,
    report: !targets && live && !who.mine && m.dir !== "out" ? () => setReport(true) : undefined,
    move: onMove && (() => onMove(m.id)),
    reply: () => store.setDraft(ctx.conv, { ...store.draft(ctx.conv), replyTo: m.id, quote: undefined }),
    copy: () => {
      void copyText(plain(maskSpoilers(replyText(shownText(m)))), store.host.android).then(ok => store.toast(ok ? "Copied" : "Couldn’t copy here", ok ? "ok" : "error"));
    },
    copyLink: href => copyLink(store, href),
    links: () => shownLinks(bubbleRef.current),
    edit: startEditing,
    del: () => setConfirm(true),
    details: () => targets ? setOutcomesOpen(true) : setDetails(true),
    detailsLabel: targets ? "Agent outcomes" : undefined,
    select: onSelect && (() => onSelect(m.id)),
    remind: () => setRemind(true),
    reminded: !!reminder,
  };
  const [armed, setArmed] = useState<{ version: string; y: number } | null>(null);
  const beginQuote = useRef<StartQuote | null>(null);
  const touch = useTouchGestures(e => {
    if (!readOnly && !beginQuote.current?.(e)) openHoldSheet();
  }, can.reply ? acts.reply : null);
  // Rendering mentions depends on author/participant metadata, not unrelated
  // messages or the overview's change counter. Keep text subtrees reusable.
  const mention = useMemo(() => mentionFor(ctx), [ctx.overview?.person, ctx.dm?.guests, ctx.dm?.agents, ctx.dm?.peer, ctx.dm?.members, ctx.names]);

  // A quote reply's own quote (MEL-905) is read from the signed text first; the
  // ask chip applies only to what the person wrote after it.
  const marked = useMemo(() => parseQuote(shownText(m)), [m]);
  const text = useMemo(() => { const own = marked ? marked.rest : shownText(m); return grouped ? own : askChip(own, m, ctx); }, [m, ctx, grouped, marked]);
  // A message shared from another chat shows like a Telegram forward (MEL-838).
  const forward = useMemo(() => parseForward(text), [text]);
  const answer = answerTo(m, all, ctx);
  const terminal = !selecting && !readOnly && !grouped && phaseOf(m) === "stopped";
  const time = useMemo(() => <Meta m={m} who={who} shared={grouped} targets={targets} answered={!!answer} formatTime={formatTime} />, [m, who.mine, who.agent, grouped, targets, !!answer, formatTime]);
  // The header's parent is only the signed, persisted display parent
  // (m.quote; ReplyTo/Followup stay the execution binding). A body quote
  // (MEL-905) never picks a parent: its fragment shows in that header only when
  // its marker names that same message and the words are still at that place.
  // Otherwise (no m.quote, another message, edited, deleted, unloaded) it is an
  // ordinary blockquote and the header, if any, stays the same.
  const parent = referenceParent(all,m.quote);
  const verified = useMemo(() => !!marked && !!parent && !parent.deleted && (parent.id === marked.to || !isThreadMsg(parent) && parent.lid === marked.to) && quoteMatches(marked, quoteLeaves(shownText(parent))), [marked, parent]);
  const quote=!!m.quote;
  const request=referenceParent(all,m.reply_to);
  const output=isReply(m)||(isThreadMsg(m)&&m.status==="progress")||(!isThreadMsg(m)&&m.verified_agent&&m.kind==="message");
  const link=output&&request&&!adjacentMessage(all,request,m);
  const approved = m.kind === "task" && !!m.proposal?.proposal_id;
  const selectableText = !compact && !approved && !forward && !editing && !!text;
  const canArm = can.reply && selectableText && !selecting && !sheet && !menuAt && !menuOpen &&
    typeof document.caretPositionFromPoint === "function" && typeof Intl.Segmenter === "function";
  const version = () => JSON.stringify([ctx.conv, m.id, "topic" in m ? m.topic : "", contentVersion(m)]);
  const inline = armed && canArm && armed.version === version();
  useLayoutEffect(() => { if (armed && !inline) setArmed(null); }, [armed, inline]);
  const proposal = approved ? referenceParent(all, m.proposal!.proposal_id) : undefined;

  const shape = who.agent ? "rounded-xl bg-agent text-ink"
    : (who.mine ? "rounded-[20px] bg-mine text-mine-ink" : "rounded-[20px] bg-theirs text-ink")
      + (roomy ? first ? " rounded-tl-md" : "" : !last ? "" : who.mine ? " rounded-br-md" : " rounded-bl-md");
  // Words keep a comfortable line; a table or code takes the chat's whole width.
  const wideWords = !roomy ? "" : "has-[table,pre]:max-w-[calc(100%-var(--tools))] has-[table,pre]:[&_:is(p,ul,ol,blockquote)]:max-w-[var(--an-bubble-max,40rem)] " +
    // There its time still ends the bubble, not that shorter line.
    "has-[table,pre]:[&_p:has([data-part=message-time])]:pb-4 has-[table,pre]:[&_p_[data-part=message-time]]:absolute has-[table,pre]:[&_p_[data-part=message-time]]:right-3.5 has-[table,pre]:[&_p_[data-part=message-time]]:bottom-2 ";
  const measure = (roomy ? "max-w-[min(100%-var(--tools),var(--an-bubble-max,40rem))] " : "max-w-full ") + wideWords;
  // A picture's bubble is as wide as the picture or its words, at most 430px (chat.style msgMaxWidth).
  const pictureMeasure = (roomy ? "max-w-[min(100%-var(--tools),430px)] " : "max-w-[min(100%,430px)] ") + wideWords;

  // An agent's needs_human result, from its host's record here or its signed
  // owner report: shown as that agent's own chat message, never a card.
  // A conversation agent posts its needs_human result as its own reply
  // (finishAgentNeedsHuman): that reply is the message, so the request does not repeat it.
  const needsHuman = isRequest(m) && !m._local && !m.deleted && (isThreadMsg(m) || !agentReplied(m, ctx.dm?.messages || [])) && (m.dir === "in" ? m.state : m.exec?.stale ? "" : m.exec?.state) === "needs_human";
  const needsHumanDetail = !needsHuman ? "" : (isThreadMsg(m) ? m.detail : m.job_detail) || remoteNeedsHumanDetail(m, ctx.overview) ||
    (ctx.overview?.needs_you || []).find(c => c.conv === ctx.conv && c.id === m.id && c.reason === "agent_needs_human")?.why || "";

  const editClass = editing ? " min-w-[min(100%,260px)]" : "";
  // Telegram shows a message's text under its photos and files, as the
  // caption of the last group (send_files_box.cpp), so attachments come first.
  const filesFirst = !m.deleted && !editing && !approved && hasFiles(m);
  // A GIF sent on its own is the message, as in Telegram: no bubble around it,
  // and the time on the picture. What it answers, or where it was forwarded
  // from, is a small card of its own above it.
  const shared = forward?.length === 1 && !forward[0].notes.length ? forward[0].body : "";
  const toAgent = !isThreadMsg(m) && isRequest(m) && !!m.pid;
  const alone = !compact && !grouped && !editing && !m.deleted && !m._change && !m._failed && !approved && !toAgent;
  const bareGif = alone && !hasFiles(m) && (!marked || verified) && mediaFromText(shared || text)?.kind === "gif";
  // Pictures fill the bubble edge to edge, and without words they are the
  // message, like that GIF (Telegram's history_view_photo.cpp; a reply keeps its line above).
  // Sending says so on the picture, so nothing moves when it is done.
  const sendingOver = pictures && !grouped && !!m._local && !m._failed && !!(m.state_text || m._discard);
  const barePictures = pictures && alone && !text && !marked;
  const bare = bareGif || barePictures;
  const headed = !!link || !!quote || !grouped && !!m._local && !sendingOver || !grouped && toAgent; // a line of its own stands above the pictures
  const onPicture = bare ? <span className="pointer-events-none absolute right-1.5 bottom-1.5 flex h-6 items-center rounded-full bg-black/65 px-2 [&_*]:!m-0 [&_*]:!text-white">{time}</span> : null;
  const face = <Face who={who} ctx={ctx} />;
  const body = (
    <div ref={bubbleRef} data-bare-gif={bare ? "" : undefined} data-message-bubble data-part="bubble" tabIndex={(wide || tabStop !== undefined) && (menu || attention) && !selecting ? tabStop === false ? -1 : 0 : undefined} role={(wide || tabStop !== undefined) && (menu || attention) ? "group" : undefined} aria-label={(wide || tabStop !== undefined) && (menu || attention) ? who.name + ", " + formatTime(m.at) : undefined}
      onClick={canArm ? e => {
        if ((e.nativeEvent as PointerEvent).pointerType !== "touch" || (!touchText(e.target) && e.target !== e.currentTarget)) return;
        setArmed(armed ? null : { version: version(), y: e.clientY });
      } : undefined}
      style={editing && editWidth ? { width: Math.max(editWidth, 260) } : undefined}
      className={"relative min-w-0 " + (inline ? "select-none ring-2 ring-agent-ink " : sheet && holdSheet ? "select-none " : "") + (pictures ? pictureMeasure + (bare ? "" : "min-w-[min(100%,200px)] ") : measure) + "focus-visible:outline-offset-2 " + (bare ? "rounded-[var(--an-bubble-radius,18px)]" : "stroke px-3.5 py-2 " + shape) + editClass + (selected ? " ring-[3px] ring-agent-ink ring-offset-2 ring-offset-canvas" : "")}>
      {tools && (hot || menuOpen) && (menu || attention) && !selecting && !editing && <Toolbar m={m} ctx={ctx} can={can} acts={acts} left={who.mine && !roomy} menuOpen={menuOpen} onMenuOpen={setMenuOpen} onMoreEmoji={() => setEmoji(true)} quoteOf={() => selectedQuote(bubbleRef.current, m, text)} title={outcomeOnly ? exactRequestLabel(m, ctx) : undefined} />}
      {!roomy && last && !who.mine && !inRun && <span className="absolute -left-10 bottom-0">{face}</span>}
      {link && <button type="button" className={"mb-1 block truncate text-left text-[14px] text-muted " + (bare ? "rounded-lg px-2 py-1 " + overBare : "max-w-full")} onClick={()=>onJump?.(request!.id)}>↳ {m.kind==="message"?"update on":"answer to"} {plain(maskSpoilers(mediaWords(replyText(shownText(request!))))).split("\n")[0]}</button>}
      {!grouped && m._local && !sendingOver && <div className="text-[14px] text-muted" role="status" data-local-send={m._failed ? "stopped" : "waiting"}>{sendFailure(m.state_text, ctx.overview?.role === "admin")?.reason || m.state_text}<LocalSendActions m={m} /></div>}
      {!grouped && !m.deleted && !isThreadMsg(m) && isRequest(m) && m.pid && <p className="mb-1 text-[14px]" data-agent-recipient title={m.pid}>To {mention("agent", m.pid, agentOf(ctx, m.pid) ? agentLabel(agentOf(ctx, m.pid)!, ctx) : "agent")}</p>}
      {!m.deleted && approved && <p className="mb-1 text-[14px] text-muted" data-proposal-provenance>{m.proposal?.edited ? (who.mine ? "You edited and sent this task" : "Edited and sent this task") : (who.mine ? "You approved this task" : "Approved this task")} · suggested by {!isThreadMsg(m) && agentOf(ctx, m.pid) ? agentLabel(agentOf(ctx, m.pid)!, ctx) : "the agent"}</p>}
      {!compact && quote && <ReplyQuote parent={parent} fragment={verified ? marked!.text : undefined} ctx={ctx} onJump={onJump} bare={bare} />}
      {filesFirst && <div className={pictures && !bare ? "relative -mx-3.5 overflow-hidden " + (headed ? "mt-1" : "-mt-2 rounded-t-[inherit]") : "relative"}>
        <MessageFiles m={m} who={who} className="" hold={barePictures ? "bare" : pictures ? "flush" : "card"} time={barePictures ? onPicture : undefined} broken={broken} onBroken={() => redraw(n => n + 1)} />
        {sendingOver && <div role="status" data-local-send="waiting" className="absolute left-1.5 top-1.5 flex min-h-8 items-center rounded-full bg-black/65 px-3 text-[14px] text-white">{m.state_text}<LocalSendActions m={m} /></div>}
      </div>}
      {editing ? <EditBox m={m} ctx={ctx} wide={wide} onDone={() => setEditing(false)} />
        : m.deleted ? <p className="flow-root italic text-muted">{m._change?.status === "pending" ? "Deleting message…" : "Message deleted"}{time}</p>
          : approved ? <>
            {proposal && !proposal.deleted && onJump && <button type="button" className="block min-h-11 text-left text-[14px] underline" onClick={() => onJump(proposal.id)}>View proposal</button>}
            <details data-approved-task-text>
              <summary className="min-h-11 cursor-pointer py-2.5 text-[14px] underline">Approved task text</summary>
              <Markdown text={m.body} mention={mention} spoilers="reveal" media="show" />
              {m.edited && <><p className="mt-2 text-[14px] text-muted">Edited message</p><Markdown text={shownText(m)} mention={mention} spoilers="reveal" media="show" /></>}
            </details>
            <div className="flow-root">{time}</div>
          </> : !compact && forward ? <Forwarded items={forward} ctx={ctx} mention={mention} tail={bare ? undefined : time} formatTime={formatTime} />
          : !compact && marked && !forward ? <>
            {!verified && <Markdown text={marked.quoted} mention={mention} spoilers="reveal" className={filesFirst ? "mt-1.5" : undefined} />}
            {text && <Markdown text={text} mention={mention} tail={bare ? undefined : time} spoilers="reveal" media={m._local ? "sending" : "show"} quoteRoot className={filesFirst || !verified ? "mt-1.5" : undefined} />}
          </>
          : !compact && text ? <Markdown text={text} mention={mention} tail={bare ? undefined : time} spoilers="reveal" media={m._local ? "sending" : "show"} quoteRoot className={filesFirst ? "mt-1.5" : undefined} />
            : null}
      {!filesFirst && !m.deleted && !editing && <MessageFiles m={m} who={who} broken={broken} onBroken={() => redraw(n => n + 1)} />}
      {m._change && <p role="status" className="mt-1 text-[14px] text-muted" data-message-change={m._change.status}>
        {m._change.status === "failed" ? <>{m._change.action === "edit" ? "Edit" : "Deletion"} couldn’t be confirmed. {m._change.error}
          {m._change.action === "edit" && can.edit && <button type="button" className="ml-2 min-h-11 underline" onClick={startEditing}>Edit again</button>}
          {m._change.action === "edit" && <button type="button" className="ml-2 min-h-11 underline" onClick={() => discardEditDraft(store, m, ctx)}>Discard edit</button>}</>
          : m._change.status === "saved" ? "Saved here · updating view…" : m._change.action === "edit" ? "Saving edit…" : "Deletion pending…"}
      </p>}
	  {!readOnly&&!isThreadMsg(m)&&m.verified_agent&&m.topic_event?.request&&m.origin==="agent:organization"&&ctx.dm&&(ctx.dm.role||"member")==="member"&&ctx.canReply&&<UndoTopicMove m={m} conv={ctx.dm.id} />}
      {inline && <InlineQuote bubble={bubbleRef} y={armed.y} begin={beginQuote} cancel={() => setArmed(null)}
        read={range => rangeQuote(bubbleRef.current, m, text, range)}
        conv={ctx.conv} />}
      {bareGif && onPicture}
      {(!text || compact) && !bare && !m.deleted && !editing && <div className="flow-root">{time}</div>}
    </div>
  );

  return (
    <MessageLinks.Provider value={(id, conv) => { void store.openMessage(id, {conv}); }}>
    <div data-mid={outcomeOnly ? undefined : m.id} data-message-ids={targets?.map(target => target.id).join(" ")} data-part={outcomeOnly ? undefined : "message"} data-agent-outcome={outcomeOnly ? m.id : undefined} data-from={who.mine ? "me" : who.agent ? "agent" : "person"} data-author={who.key} data-send-target={outcomeOnly && !isThreadMsg(m) ? m.pid : undefined} className={"min-w-0 [overflow-wrap:anywhere] " + (first && !compact ? "mt-3.5" : "mt-1")}>
      <div hidden={terminal} className={"group/msg relative flex px-3 sm:px-4 [touch-action:pan-y] " + (who.mine && !roomy ? "justify-end" : "justify-start") + (selecting ? " cursor-pointer" : "")}
        onClick={selecting && can.select ? (e) => { if (inside(e)) onSelect?.(m.id); } : undefined}
        onPointerEnter={tools ? () => setHot(true) : undefined} onFocus={() => { if (tools) setHot(true); onEntryFocus?.(m.id); }}
        onPointerLeave={tools ? (e) => { if (!toolsHeld(e.currentTarget)) setHot(false); } : undefined}
        onBlur={tools ? (e) => { const row = e.currentTarget; if (row.contains(e.target) && !row.contains(e.relatedTarget) && !row.matches(":hover") && !toolsHeld(row)) setHot(false); } : undefined}
        {...(readOnly || selecting ? {} : touch.handlers)}
        onPointerDown={readOnly || selecting ? undefined : e => {
          if (editing && (e.target as Element).closest("textarea")) return;
          if (e.pointerType === "touch" && inside(e) && !(e.target as Element).closest("a[href]")) {
            beforeHold.current = selectedQuote(bubbleRef.current, m, text);
          }
          touch.handlers.onPointerDown(e);
        }}
        onPointerMove={e => { if (tools && !hot) setHot(true); if (!readOnly && !selecting) touch.handlers.onPointerMove(e); }}
        onContextMenu={readOnly || selecting ? undefined : e => {
          if (!inside(e) || (e.target as Element).closest(editing ? "a[href], textarea" : "a[href]")) return;
          if (!menu && !attention) return;
          e.preventDefault();
          if (inline && touchText(e.target) && (touch.releasing() || (e.nativeEvent as globalThis.PointerEvent).pointerType === "touch")) return;
          if ((e.nativeEvent as globalThis.PointerEvent).pointerType === "touch" || touch.releasing()) { openHoldSheet(); return; }
          const at = bubbleRef.current?.getBoundingClientRect();
          setPicked(selectedQuote(bubbleRef.current, m, text));
          setMenuAt({ x: e.clientX || at?.left || 0, y: e.clientY || at?.bottom || 0 }); // the keyboard's menu key has no point
        }}>
        {selecting && (
          <span className={"mr-2 grid size-11 shrink-0 place-items-center self-center " + (can.select ? "text-agent-ink" : "text-hairline")} aria-hidden="true">
            {selected ? <IconCircleCheckFilled size={26} /> : <IconCircle size={26} stroke={1.6} />}
          </span>
        )}
        {touch.dx > 0 && (
          <span className="absolute left-4 top-1/2 grid size-9 -translate-y-1/2 place-items-center rounded-full bg-surface stroke" aria-hidden="true"
            style={{ opacity: Math.min(1, touch.dx / 64) }}><IconArrowBackUp size={18} /></span>
        )}
        <div className={roomy ? "relative ml-10 flex min-w-0 max-w-[calc(100%-2.5rem)] flex-1 flex-col items-start " + toolRoom : "flex min-w-0 flex-col " + (who.mine ? "items-end " : "ml-10 items-start ") + (who.mine ? "max-w-[85%] " + (gutter ? "sm:max-w-[calc(100%-3rem)] " : "") + "lg:max-w-[var(--an-bubble-max,70%)]" : "max-w-[calc(100%-3rem)] " + (gutter ? "sm:max-w-[calc(100%-5.5rem)] " : "sm:max-w-[80%] ") + "lg:max-w-[var(--an-bubble-max,70%)]")}
          style={touch.dx ? { transform: "translateX(" + touch.dx + "px)" } : undefined}>
          {/* The face stays in view while a long message scrolls, as Telegram's does. */}
          {roomy && first && !outcomeOnly && !inRun && <span className="pointer-events-none absolute -left-10 inset-y-0"><span data-part="message-face" className="sticky top-2 block">{face}</span></span>}
          {first && !outcomeOnly && (roomy || !who.mine) && <NameLine m={m} who={who} />}
          {first && !roomy && who.mine && excerpt(m) && <span className="mb-1 text-[14px] text-muted">From before you joined</span>}
          {!compact && !terminal && body}
          {grouped && !targets && m._local && <div className="mt-1 text-[14px] text-muted" role="status" data-local-send={m._failed ? "stopped" : "waiting"}>
            {requestLabel(m, ctx)} · {sendFailure(m.state_text, ctx.overview?.role === "admin")?.reason || m.state_text}
            <LocalSendActions m={m} />
          </div>}
          <div data-part="message-tail" className={"flex min-w-0 max-w-full flex-col " + (who.mine && !roomy ? "items-end" : "items-start")}>
          {!outcomeOnly && <Reactions m={m} ctx={ctx} can={can.react} wide={wide} />}
          {!targets && !m._local && <Under m={m} ctx={ctx} all={all} who={who} status={!!status} answer={answer} left={roomy} onDetails={acts.details} onJump={onJump} readOnly={readOnly} handledAbove={!!needsHumanDetail} />}
          {compact && live && !selecting && <button type="button" className="min-h-11 px-1 text-[14px] underline"
            aria-label={"Actions for " + requestLabel(m, ctx)} onClick={openSheet}>Actions</button>}
          {reminder && !selecting && <ReminderLine r={reminder} m={remindable} />}
          {live && !selecting && <ReminderChangeStatus message={m.id} />}
          </div>
        </div>
        {!outcomeOnly && !tools && (menu || attention) && !selecting && (
          <button type="button" aria-label={hoverPointer ? "More actions" : "Message actions"} onClick={openSheet}
            className="sr-only focus:not-sr-only focus:absolute focus:right-2 focus:top-0 focus:inline-flex focus:min-h-11 focus:items-center focus:rounded-full focus:bg-surface focus:px-3 focus:stroke">
            {hoverPointer ? "More actions" : "Message actions"}
          </button>
        )}
        {sheet !== null && <ActionSheet open={sheet} onOpenChange={setSheet} m={m} ctx={ctx} can={can} acts={acts} who={who.name} onMoreEmoji={() => setEmoji(true)} title={outcomeOnly ? exactRequestLabel(m, ctx) : undefined} quote={can.reply ? currentQuote(picked, m) : null} selectableText={selectableText} />}
        {menuAt && <MessageMenu at={menuAt} onClose={() => setMenuAt(null)} m={m} ctx={ctx} can={can} acts={acts} onMoreEmoji={() => setEmoji(true)} title={outcomeOnly ? exactRequestLabel(m, ctx) : undefined} quote={can.reply ? currentQuote(picked, m) : null} />}
        {emoji !== null && <EmojiDialog open={emoji} onOpenChange={setEmoji} m={m} ctx={ctx} />}
        {details !== null && <DetailsSheet open={details} onOpenChange={setDetails} m={m} ctx={ctx} who={who.name} />}
        {confirm !== null && <DeleteMessage open={confirm} onOpenChange={setConfirm} m={m} ctx={ctx} />}
        {remind !== null && <RemindSheet open={remind} onOpenChange={setRemind} m={remindable} r={reminder} />}
        {drive !== null && <SaveToDriveDialog open={drive} onOpenChange={setDrive} m={m} files={fileIndexes(m)} />}
        {assign !== null && <AssignMessage open={assign} onOpenChange={setAssign} m={m} ctx={ctx} />}
        {report !== null && <ReportSheet open={report} onOpenChange={setReport} subject={{
          name: who.name, address: m.from, where: ctx.dm?.title || ctx.dm?.peer?.label,
          person: (ctx.overview?.people || []).find(p => p.address === m.from || (p.devices || []).some(d => d.address === m.from))?.person,
          message: shownText(m) }} />}
      </div>
      {targets && <details data-agent-outcomes open={outcomesOpen} className="mx-3 mt-1 rounded-xl bg-surface/60 px-3 sm:mx-4" onToggle={event => setOutcomesOpen(event.currentTarget.open)}>
        <summary className="min-h-11 cursor-pointer py-2.5 text-[14px] font-semibold text-text-2">{targets.length} agent outcomes{targets.some(target => target._failed || phaseOf(target) === "decide") ? " · needs attention" : ""}</summary>
        {outcomesOpen && <div className="max-h-64 overflow-y-auto overscroll-contain pb-2">{targets.map(target => <MessageView key={target.id} m={target} ctx={ctx} all={all} compact grouped outcomeOnly readOnly={readOnly} onJump={onJump} selecting={selecting} selected={selectedIds?.includes(target.id)} onSelect={onSelect} onMove={onMove} formatTime={formatTime} />)}</div>}
      </details>}
      {!targets && !readOnly && needsHumanDetail && <AgentNeedsHumanTurn m={m} ctx={ctx} detail={needsHumanDetail} />}
      {/* The approval card is a system card across the timeline, never part of the bubble. */}
      {!targets && !readOnly && (isRequest(m) || (m.actions || []).length > 0) && (
        <div className="mx-auto mt-2.5 w-full max-w-[600px] px-3 empty:hidden sm:px-4">
          <ApprovalCard message={m} dm={ctx.dm} thread={ctx.thread} compact={grouped} content={terminal ? <div className="mb-3">{body}{live && <button className="min-h-11 text-[14px] underline" type="button" onClick={()=>setSheet(true)}>Message actions</button>}</div> : undefined} />
        </div>
      )}
    </div>
    </MessageLinks.Provider>
  );
}

/** An agent's needs_human result, as that agent's ordinary chat message to
 *  whoever asked. Reply (or any message replying to the request) is the exact
 *  linked follow-up (Composer.followup.ts, MEL-497): it continues this same
 *  request under the agent's existing permissions; nothing reruns by itself. */
export function AgentNeedsHumanTurn({m, ctx, detail}: {m:AnyMsg; ctx:Ctx; detail:string}) {
  const store = useApp();
  const { root } = useOwned();
  const roomy = useWide(); // face and name on top, as Bubble draws a message there
  const target = isThreadMsg(m) ? undefined : m.target;
  const host = isThreadMsg(m) ? m.exec?.host || m.to || "" : target?.address || "";
  const name = (isThreadMsg(m) ? "Agent" : historicalTargetLabel(target, ctx.names)) + (host ? " on " + deviceWords(host, ctx.overview) : "");
  const asker = whoWrote(m, ctx);
  const requester = asker.mine && ctx.overview?.person ? personName(ctx.overview.person) : asker.name;
  const reply = ctx.canReply && !(ctx.dm && ctx.dm.frozen);
  // A request run on another device of yours carries its exact continuation:
  // the reply goes to that host, which checks it before continuing (MEL-497).
  // Without it, your own request's Reply is the composer's exact linked
  // follow-up; another person's request has no continuation from here.
  const c = m.continuation;
  const target_ = c ? {host:c.host || "",id:c.id,key:c.key,attempt:c.attempt,action:"continue",expect:"needs_human",report:""} : null;
  const version = target_ ? store.attentionReplyVersion(target_) : "";
  const pending = useStore(store, () => store.attentionReply(target_, version));
  const dismiss = useStore(store, () => store.pendingDismiss(m, ctx.dm || ctx.thread));
  const canResolve = (m.actions || []).includes("resolve") && !ctx.dm?.frozen;
  const messageVersion = dismissMessageKey(m);
  const [answer, setAnswer] = useState(false);
  const [resolveVersion, setResolveVersion] = useState<string | null>(null);
  const resolveOpen = canResolve && !dismiss && resolveVersion === messageVersion;
  useEffect(() => { if (resolveVersion && !resolveOpen) setResolveVersion(null); }, [resolveVersion, resolveOpen]);
  return <div data-agent-needs-you data-from="agent" className="mt-2 flex justify-start px-3 sm:px-4">
    <div className="relative ml-10 flex min-w-0 max-w-[calc(100%-3rem)] flex-col items-start sm:max-w-[80%] lg:max-w-[min(calc(100%-2.5rem),var(--an-bubble-max,40rem))]">
      <div className="mb-1 pl-1 text-[14px] font-bold leading-tight text-agent-ink">{name}</div>
      <div role="group" aria-label={name + " says"} className="relative min-w-0 max-w-full rounded-xl bg-agent px-3.5 py-2 text-ink stroke">
        <span className={"absolute -left-10 " + (roomy ? "-top-[22px]" : "bottom-0")}><AgentAvatar seed={target?.agent_id || host || "agent"} size={32} /></span>
        <Markdown text={"**@" + requester + "** " + requestResultText(detail)} />
      </div>
      {pending && target_ && <div className="mt-1"><AttentionReplyStatus pending={pending} onRetry={() => store.retryAttentionReply(target_, version)} /></div>}
      {dismiss ? (
        <p role="status" data-dismiss-pending className="mt-1 text-[14px] text-muted">{dismiss.saved ? "Marked as handled. No reply was sent." : "Marking as handled…"}</p>
      ) : ((target_ || reply && asker.mine) && !pending || canResolve) && (
        <div className="mt-1 flex flex-wrap items-center gap-x-3">
          {(target_ || reply && asker.mine) && !pending && <button type="button" className="inline-flex min-h-11 items-center gap-1 px-1 text-[14px] underline" onClick={() => {
            if (target_) { setAnswer(true); return; }
            store.setDraft(ctx.conv, { ...store.draft(ctx.conv), replyTo: m.id, quote: undefined });
            focusComposer(root, ctx.conv);
          }}><IconArrowBackUp size={16} aria-hidden="true" />Reply</button>}
          {canResolve && <button type="button" className="inline-flex min-h-11 items-center gap-1 px-1 text-[14px] underline" onClick={() => setResolveVersion(messageVersion)}>Mark as handled</button>}
        </div>
      )}
    </div>
    {answer && target_ && <AnswerSheet draftKey={JSON.stringify(["answer", ctx.conv, c!.host, c!.id, c!.key, c!.attempt])} question={detail} onClose={() => setAnswer(false)}
      onSend={text => store.submitAttentionReply(target_, version, text)} />}
    {canResolve && <ConfirmSheet open={resolveOpen} onOpenChange={(v) => { if (!v) setResolveVersion(null); }}
      title="Mark as handled?" body="No reply is sent and the request is not run again. A closed status may sync to participants and your other devices. Other pending requests stay untouched."
      confirm="Mark as handled" onConfirm={() => { if (!resolveOpen) return; setResolveVersion(null); return store.run(api => api.act({ do: "resolve", id: m.id }), "Marked as handled. No reply was sent."); }} />}
  </div>;
}

function NameLine({ m, who }: { m: AnyMsg; who: Who }) {
  const fromBefore = excerpt(m);
  const ink = "font-bold " + (who.agent ? "text-agent-ink" : "text-ink");
  const sub = who.mine ? "" : who.sub; // which of your devices sent it is under Details
  if (!who.guest && !sub && !fromBefore)
    return <span data-part="message-name" className={"mb-1 max-w-full pl-1 text-[14px] leading-tight " + ink}>{who.name}</span>;
  return (
    <div data-part="message-name" className="mb-1 flex max-w-full flex-wrap items-center gap-x-1.5 gap-y-0.5 pl-1 text-[14px] leading-tight">
      <span className={ink}>{who.name}</span>
      {who.guest && <Tag tone="guest">Guest</Tag>}
      {sub && <span className="text-muted">{sub}</span>}
      {fromBefore && <span className="text-muted">· from before you joined</span>}
    </div>
  );
}

// sentState: how far your message got. One asked of several agents got only as
// far as the copy that got least far, and says nothing it does not know.
function sentState(m: AnyMsg, targets?: AnyMsg[]): { s: string; uncertain: boolean } {
  const state = (x: AnyMsg) => ("delivery" in x ? x.delivery : undefined) ?? x.state ?? "", all = targets?.length ? targets : [m], states = all.map(state);
  const s = states.find(x => problem(x) && x !== "waiting") ?? ["waiting", "queued"].find(x => states.includes(x)) ?? (states.every(x => x === "delivered" || x === "custody") && states.includes("custody") ? "custody" : states.every(x => x === states[0]) ? states[0] : "");
  return { s, uncertain: all.some(x => x.delivery_uncertain) };
}

/** metaMark: your message's delivery tick, or null when there is nothing to say. */
function metaMark(m: AnyMsg, who: Who, { s, uncertain }: { s: string; uncertain: boolean }, answered?: boolean): ReactNode {
  if (!who.mine || who.agent || excerpt(m)) return null;
  if (uncertain) return <IconAlertTriangle size={15} className="text-approval-ink" />;
  if (s === "delivered") return <IconChecks size={15} className="text-ok-ink" />;
  if (s === "custody") return <IconCheck size={15} />;
  if (problem(s) && s !== "waiting") return <IconAlertTriangle size={15} className="text-danger" />;
  return (s === "queued" || s === "waiting") && !answered ? <IconClock size={14} /> : null;
}

/** Meta: the time and, for your messages, how far it got, at the end of every
 *  message and always visible, as in every Telegram bubble (BottomInfo). */
function Meta({ m, who, shared, targets, answered, formatTime }: { m: AnyMsg; who: Who; shared?: boolean; targets?: AnyMsg[]; answered?: boolean; formatTime: (at: string) => string }) {
  const sent = sentState(m, targets), s = sent.s;
  const tick = shared && !targets ? null : metaMark(m, who, sent, answered);
  const at = m.sent_at || m.at;
  const time = <time className="text-[13px] tnum" dateTime={at} title={fullStamp(at)}>{formatTime(at)}</time>;
  return (
    <span data-quote-skip="" data-part="message-time" className="float-right ml-2.5 mt-[0.5em] inline-flex items-center gap-1 text-[14px] leading-none text-muted">
      {m.edited && !m.deleted && <span>edited</span>}
      {time}
      {tick && <span aria-hidden="true" data-delivery={s} className="-mr-0.5">{tick}</span>}
      {tick && <span className="sr-only">{sent.uncertain ? "Delivery unconfirmed" : deliveryWord(s)}</span>}
    </span>
  );
}

// selectedQuote: the quote ({to, at, len, text}) for the selection made in this
// message's text (its [data-quote-root]), mapped onto the message's quote
// leaves by the rendered nodes it covers: the actual range, never a search for
// the same words. A selection touching a spoiler, masked or revealed, is
// refused; a mention counts whole, by its written name. rendered is the text
// that root shows (the body with any ask chip), shown the message's own text.
// The skin renders in a shadow root: Chromium reads its selection there
// (ShadowRoot.getSelection); WebKit and Firefox expose it as composed ranges.
function selectedQuote(bubble: HTMLElement | null, m: AnyMsg, rendered: string): QuoteChoice | null {
  if (!bubble || m.deleted || typeof window === "undefined") return null;
  const root = bubble.getRootNode() as (Node & { getSelection?: () => Selection | null });
  const host = bubble.querySelector("[data-quote-root]");
  if (!host) return null;
  const inside = (a: Node | null, b: Node | null) => !!a && !!b && host.contains(a) && host.contains(b);
  let range: Range | undefined;
  for (const sel of [root.getSelection?.(), window.getSelection()]) {
    if (!sel) continue;
    // To the page a selection in here looks empty in WebKit, so only a range in this message is judged by it.
    const r0 = sel.rangeCount ? sel.getRangeAt(0) : null;
    if (r0 && !r0.collapsed && inside(r0.startContainer, r0.endContainer)) { range = r0; break; }
    const composed = (sel as Selection & { getComposedRanges?: (...a: unknown[]) => StaticRange[] }).getComposedRanges;
    if (typeof composed !== "function" || !(root instanceof ShadowRoot)) continue;
    let r: StaticRange | undefined;
    try { r = composed.call(sel, { shadowRoots: [root] })[0]; } catch { try { r = composed.call(sel, root)[0]; } catch { r = undefined; } }
    if (!r || r.collapsed || !inside(r.startContainer, r.endContainer)) continue;
    range = document.createRange();
    range.setStart(r.startContainer, r.startOffset); range.setEnd(r.endContainer, r.endOffset);
    break;
  }
  const quote = range && rangeQuote(bubble, m, rendered, range);
  return quote ? { quote, version: contentVersion(m) } : null;
}

function rangeQuote(bubble: HTMLElement | null, m: AnyMsg, rendered: string, range: Range): Picked | null {
  const host = bubble?.querySelector("[data-quote-root]");
  if (!host || m.deleted || !host.contains(range.commonAncestorContainer)) return null;
  for (const el of host.querySelectorAll("[data-spoiler]")) if (range.intersectsNode(el)) return null;
  const view = quoteLeaves(rendered);
  const starts: number[] = [];
  view.reduce((at, l) => { starts.push(at); return at + l.text.length; }, 0);
  // Rendered nodes bind to the projection strictly in order: each one must be
  // exactly the next leaves (a code block's node spans its lines and their
  // breaks). A node that is not (a shortened link label, say) loses the
  // binding, and a selection touching it or anything after it is refused:
  // never matched to the same-looking words elsewhere (integration finding).
  let cursor = 0, lost = false, start = Infinity, end = -Infinity;
  const next = () => { let i = cursor; while (i < view.length && (view[i].kind === "break" || view[i].kind === "gap")) i++; return i; };
  const takeMention = () => { const i = next(); if (i < view.length && view[i].kind === "mention") { cursor = i + 1; return i; } return -1; };
  const takeText = (data: string) => {
    const i = next();
    let j = i, acc = "";
    while (j < view.length && acc.length < data.length && (view[j].kind === "text" || view[j].kind === "break" && j > i)) acc += view[j++].text;
    if (acc !== data) return -1;
    cursor = j;
    return i;
  };
  const seen = new Set<Element>();
  const walker = document.createTreeWalker(host, NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode() as Text | null; n; n = walker.nextNode() as Text | null) {
    const el = n.parentElement;
    if (el?.closest("[data-quote-skip]")) continue;
    // A spoiler, masked or revealed, is one masked leaf (a selection touching
    // it was refused above).
    const veil = el?.closest("[data-spoiler]");
    if (veil && host.contains(veil)) {
      if (seen.has(veil)) continue;
      seen.add(veil);
      const i = lost ? -1 : next();
      if (i >= 0 && i < view.length && view[i].kind === "spoiler") cursor = i + 1; else lost = true;
      continue;
    }
    // A shortened link shows a label the projection does not have: it binds by
    // its written text as one unit, and a selection touching it is no quote.
    const link = el?.closest("[data-quote-link]");
    if (link && host.contains(link)) {
      if (seen.has(link)) continue;
      seen.add(link);
      const i = lost ? -1 : takeText(link.getAttribute("data-quote-link") || "");
      if (i < 0) lost = true;
      if (range.intersectsNode(link)) return null;
      continue;
    }
    const atom = el?.closest("[data-quote-atom]");
    if (atom && host.contains(atom)) {
      if (seen.has(atom)) continue;
      seen.add(atom);
      const i = lost ? -1 : takeMention();
      if (i < 0) { lost = true; if (range.intersectsNode(atom)) return null; continue; }
      if (range.intersectsNode(atom)) { start = Math.min(start, starts[i]); end = Math.max(end, starts[i] + view[i].text.length); }
      continue;
    }
    // A fenced block's stored quote projection collapses blank lines and
    // omits empty edges. Apply the same mapping to DOM offsets.
    const code = !!el?.closest("pre > code");
    const projected = (s: string) => code ? s.replace(/^\n+/, "").replace(/\n+/g, "\n") : s;
    const data = code ? projected(n.data).replace(/\n$/, "") : n.data;
    const i = lost ? -1 : takeText(data);
    if (i < 0 && !lost && !n.data.trim()) continue; // layout whitespace outside the projection carries no words
    if (i < 0) { lost = true; if (range.intersectsNode(n)) return null; continue; }
    if (!range.intersectsNode(n)) continue;
    const from = n === range.startContainer ? range.startOffset : 0;
    const to = n === range.endContainer ? range.endOffset : n.data.length;
    if (from < to) {
      start = Math.min(start, starts[i] + Math.min(projected(n.data.slice(0, from)).length, data.length));
      end = Math.max(end, starts[i] + Math.min(projected(n.data.slice(0, to)).length, data.length));
    }
  }
  if (!(start < end)) return null;
  const q = sliceQuote(quoteLeaves(shownText(m)), start, end);
  return q && { to: m.id, ...q }; // to binds the draft to replyTo; the body names the logical id (Composer)
}

// Above a GIF without a bubble, a line about it has its own background and is
// never wider than the picture.
const overBare = "w-0 min-w-full bg-theirs ";

function ReplyQuote({ parent, fragment, ctx, onJump, bare }: { parent?: AnyMsg; fragment?: string; ctx: Ctx; onJump?: (id: string) => void; bare?: boolean }) {
  if (!parent) return <p className={"mb-1.5 rounded-lg border-l-[3px] border-outline/30 px-2 py-1 text-[14px] text-muted " + (bare ? overBare : "bg-ink/[.05]")}>Reply to a message not shown here</p>;
  const who = whoWrote(parent, ctx);
  const line = parent.deleted ? "Message deleted" : plain(maskSpoilers(mediaWords(replyText(shownText(parent))))).split("\n")[0] || "Files";
  return (
    <button type="button" data-reply-quote={fragment ? "fragment" : "message"} onClick={(e) => { e.stopPropagation(); onJump?.(parent.id); }}
      className={"mb-1.5 block rounded-lg border-l-[3px] border-agent-ink/60 px-2 py-1 text-left text-[14px] leading-snug " + (bare ? overBare : "w-full min-w-0 bg-ink/[.05] hover:bg-ink/[.08]")}>
      <span className="block font-bold text-agent-ink">{who.name}</span>
      <span className="line-clamp-2 whitespace-pre-line text-text-2 [overflow-wrap:anywhere]">{fragment ? <QuoteFragment text={fragment} /> : line}</span>
    </button>
  );
}

// Under a bubble: what a request asked and how far it got, or (for your
// latest message, or one with a problem) its delivery in words.
function Under({ m, ctx, all, who, status, answer, left, onDetails, onJump, readOnly, handledAbove }: { m: AnyMsg; ctx: Ctx; all: AnyMsg[]; who: Who; status: boolean; answer?: AnyMsg; left?: boolean; onDetails: () => void; onJump?: (id: string) => void; readOnly?: boolean; handledAbove?: boolean }) {
  const store = useApp();
  const [resolveVersion, setResolveVersion] = useState<string | null>(null);
  const dismiss = useStore(store, () => store.pendingDismiss(m, ctx.dm || ctx.thread));
  const messageVersion = dismissMessageKey(m);
  const inlineResolve = !readOnly && !handledAbove && !m.deleted && !ctx.dm?.frozen && isRequest(m) && (m.actions || []).includes("resolve") && (m.dir === "in" ? m.state : m.exec?.stale ? "" : m.exec?.state) === "needs_human";
  const resolveOpen = inlineResolve && !dismiss && resolveVersion === messageVersion;
  useEffect(() => { if (resolveVersion && !resolveOpen) setResolveVersion(null); }, [resolveVersion, resolveOpen]);
  const failure = sendFailure(m.detail, ctx.overview?.role === "admin") || sendFailure(m.state_text, ctx.overview?.role === "admin");
  if (failure && who.mine && !m.deleted) return <SendFailure m={m} ctx={ctx} failure={failure} onDetails={onDetails} />;
  const label = requestLabel(m, ctx); // which device and exact agent: Details
  const right = who.mine && !left;
  const rawDetail = isThreadMsg(m) ? m.detail : m.job_detail || m.detail;
  const detail = dismissedApproval(m) ? "" : localRunningDetail(rawDetail || "", working(m, all, ctx));
  const edit = m.edited && !m.deleted && editOutcome(m.edit_execution);
  if (label || edit || inlineResolve) {
    const st = requestState(m, all, ctx);
    const tone = st.tone === "ok" ? "text-ok-ink" : st.tone === "work" ? "text-agent-ink" : st.tone === "wait" ? "text-approval-ink" : st.tone === "bad" ? "text-danger" : "text-muted";
    return (
      <div className={"mt-1 flex max-w-full flex-col px-1 text-[14px] " + (right ? "items-end text-right" : "items-start")}>
        {(label || answer && onJump || inlineResolve && !dismiss) && <div className={"flex max-w-full flex-wrap items-center gap-x-3 " + (right ? "justify-end" : "")}>
          {label && <button type="button" onClick={onDetails} className="inline-flex min-h-11 items-center gap-1.5 font-semibold text-text-2 fine-only:min-h-8">
            {m.kind === "task" ? <IconBolt size={14} className="text-agent-ink" /> : <IconMessageQuestion size={14} className="text-agent-ink" />}
            <span>{label}</span>
            {st.text && <><span aria-hidden="true" className="text-muted">·</span><span className={tone}>{st.text}</span></>}
          </button>}
          {answer && onJump && <button type="button" className="inline-flex min-h-11 items-center font-semibold text-agent-ink hover:underline fine-only:min-h-8" onClick={() => onJump(answer.id)}>View reply</button>}
          {inlineResolve && !dismiss && <button type="button" className="inline-flex min-h-11 items-center font-semibold text-text-2 underline fine-only:min-h-8" onClick={() => setResolveVersion(messageVersion)}>Mark as handled</button>}
        </div>}
        {inlineResolve && dismiss && <span role="status" data-dismiss-pending className="mt-0.5 text-muted">{dismiss.saved ? "Marked as handled. No reply was sent." : "Marking as handled…"}</span>}
        {detail && (!(m.actions || []).length || inlineResolve && !answer) && <span className="mt-0.5 text-muted [overflow-wrap:anywhere]">{firstLine(requestResultText(detail), 140)}</span>}
        {edit && <span className="mt-0.5 text-muted" role="status">{edit}</span>}
        {inlineResolve && <ConfirmSheet open={resolveOpen} onOpenChange={(v) => { if (!v) setResolveVersion(null); }}
          title="Mark as handled?" body="No reply is sent and the request is not run again. A closed status may sync to participants and your other devices. Other pending requests stay untouched."
          confirm="Mark as handled" onConfirm={() => { if (!resolveOpen) return; setResolveVersion(null); return store.run(api => api.act({ do: "resolve", id: m.id }), "Marked as handled. No reply was sent."); }} />}
      </div>
    );
  }
  if (!who.mine || who.agent || m.deleted) return null;
  const s = ("delivery" in m ? m.delivery : undefined) ?? m.state ?? "";
  const bad = problem(s);
  // A device the relay suspended until it updates: named, never the headline.
  const paused = isThreadMsg(m) ? [] : (m.copies || []).filter((c) => c.suspended && !c.own && c.state !== "delivered");
  // How far it got is the mark beside the time; words only for what a mark cannot say.
  if (!problem(s) && !(status && paused.length)) return null;
  const word = deliveryWord(s);
  if (!word) return null;
  const pausedText = !paused.length ? "" : " · " + (paused.length > 1 ? paused.length + " devices are" : (paused[0].person || "Someone") + "’s " + deviceName(paused[0].to) + " is") + " suspended until " + (paused.length > 1 ? "they update" : "it updates") + " AgentNet";
  return (
    <button type="button" onClick={onDetails}
      className={"relative mt-1 px-1 text-[14px] font-semibold before:absolute before:left-1/2 before:top-1/2 before:h-11 before:w-full before:min-w-11 before:-translate-x-1/2 before:-translate-y-1/2 before:content-[''] " + (bad ? "text-danger" : "text-muted")}>
      {word}{bad && m.state_text ? " · " + m.state_text : ""}{pausedText}
    </button>
  );
}

// MEL-825: whether the correction reached the live run or is a follow-up.
function editOutcome(state?: string) {
  switch (state) {
    case "queued": return "Edit queued as a follow-up";
    case "running": return "Sending the edit to the running agent";
    case "followup": return "Agent answering the edit as a follow-up";
    case "steered": return "Edit reached the running agent";
    case "answered": return "Agent replied to the edit as a follow-up";
    case "unconfirmed": return "Couldn’t confirm whether the agent received the edit";
    case "failed": return "Edit could not be applied to the agent’s work";
    default: return "";
  }
}

function exactRequestLabel(m: AnyMsg, ctx: Ctx) {
  const target = !isThreadMsg(m) ? agentOf(ctx, m.pid) : undefined;
  const duplicateName = target && (ctx.dm?.agents || []).some(a => a.pid !== target.pid && agentLabel(a, ctx) === agentLabel(target, ctx));
  const label = requestLabel(m, ctx);
  return label + (label && duplicateName ? " · " + deviceWords(target.host.address, ctx.overview) + " · " + (target.agent_id || target.pid).slice(0, 8) : "");
}

// What the person can do about a message not yet stored for sending. The short
// reason is above; the technical cause stays behind Details.
function LocalSendActions({m}: {m: AnyMsg}) {
  const store = useApp();
  const run = (action?: () => unknown) => { void Promise.resolve().then(action).catch(e => store.toast(errorText(e), "error")); };
  return <>
    {m._failed && m._retry && <button type="button" className="ml-2 min-h-11 underline" data-send-retry onClick={() => run(m._retry)}>Retry</button>}
    {m._discard && <button type="button" className="ml-2 min-h-11 underline" data-send-discard onClick={() => run(m._discard)}>{m._failed ? "Discard" : savedReadOnly() ? "Stop" : "Cancel"}</button>}
    {m._diagnostic && <details data-send-diagnostic><summary className="cursor-pointer underline">Details</summary><code className="block whitespace-pre-wrap break-words">{m._diagnostic}</code></details>}
  </>;
}

function SendFailure({m,ctx,failure,onDetails}: {m:AnyMsg;ctx:Ctx;failure:NonNullable<ReturnType<typeof sendFailure>>;onDetails:()=>void}) {
  const store = useApp(), inFlight = useRef(false);
  const [busy, setBusy] = useState(false);
  const failed = (("delivery" in m ? m.delivery : undefined) ?? m.state) === "failed";
  // The server rechecks intact ciphertext and proven non-handover. A copied
  // old error string alone never authorizes retry, and no new send ID is made.
  const retryable = failed && (failure.code === "relay_quota" || failure.code === "relay_disk_full");
  const retry = async () => {
    if (inFlight.current) return;
    inFlight.current = true; setBusy(true);
    try {
      const result = await store.run(a => a.retryStorageSend(isThreadMsg(m) ? "" : ctx.conv, isThreadMsg(m) ? m.id : m.lid || m.id));
      if (result) store.toast(result.retried ? "Retry queued. Delivery is not yet confirmed." : "This stored message cannot be retried safely. Check its delivery details.", result.retried ? "ok" : "error");
    } finally { inFlight.current = false; setBusy(false); }
  };
  return <div className="mt-1 max-w-sm px-1 text-[14px] text-danger" role="status" data-send-error={failure.code}>
    <p className="font-semibold">{failure.reason}</p><p className="text-text-2">{failure.action}</p>
    <div className="flex flex-wrap gap-3">
      {failure.storage && <button type="button" className="min-h-11 underline" onClick={() => store.showTab("settings", "storage")}>Open Storage</button>}
      {retryable && <button type="button" disabled={busy} className="min-h-11 underline disabled:opacity-50" onClick={() => void retry()}>{busy ? "Queuing retry…" : "Retry this message"}</button>}
      <button type="button" className="min-h-11 underline" onClick={onDetails}>Delivery details</button>
    </div>
  </div>;
}

function UndoTopicMove({m,conv}:{m:T.DMMessage;conv:string}){
	const store=useApp(),id=useRef(sendID()),running=useRef(false),[busy,setBusy]=useState(false),[done,setDone]=useState(false);
	const undo=async()=>{if(running.current||done)return;running.current=true;setBusy(true);try{const result=await store.run(a=>a.undoTopicOrganization({conv,lid:m.lid||m.id,author:m.send_group_author||m.claimed_key||"",id:id.current}));if(result){setDone(true);store.toast("Restored selected messages","ok");}}finally{running.current=false;setBusy(false);}};
	return <button type="button" className="mt-2 min-h-11 rounded-lg px-2 text-[14px] underline" disabled={busy||done} onClick={()=>{void undo();}}>{done?"Topic move undone":busy?"Restoring…":"Undo topic move"}</button>;
}

// ---- the addressed agent ---------------------------------------------------------------

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** askChip: a question or task names its agent as "@Name" in plain text (the
 *  ask itself goes by participation id). Shown, that name becomes the agent's
 *  chip, by the id the request was sent to; the stored text stays as sent. */
// Telegram's forward header (messageFwdHeader): "Forwarded from" its source,
// then each original's sender and time; tapping the time opens the original.
function Forwarded({ items, ctx, mention, tail, formatTime }: { items: ForwardItem[]; ctx: Ctx; mention: RenderMention; tail?: ReactNode; formatTime: (at: string) => string }) {
  const store = useApp();
  const nameOf = (address: string) => { const p = (ctx.overview?.people || []).find(p => p.address === address || (p.devices || []).some(d => d.address === address)); return p ? personName(p) : ""; };
  const chat = items[0].conv ? (ctx.overview?.dms || []).find(d => d.id === items[0].conv) : undefined;
  const bare = !tail, line = bare ? " px-2 " + overBare : "";
  return <div data-forwarded>
    <p className={"text-[14px] font-semibold text-muted" + (bare ? line + "rounded-t-lg pt-1" : "")}>Forwarded from {!chat ? "another chat" : chat.kind === "group" ? chat.title || "Group" : personName(chat.peer)}</p>
    {items.map(i => <div key={i.id} data-forwarded-item className={bare ? "" : "mt-1.5 border-l-2 border-hairline pl-2.5"}>
      <p className={"text-[14px] font-semibold" + (bare ? line + "mb-1.5 rounded-b-lg pb-1" : "")}>{forwardName(i.label, nameOf)} <button type="button" className="font-normal text-muted hover:underline" title={fullStamp(i.at) + " · open original"}
        aria-label={"Open original, " + formatTime(i.at)} onClick={() => { void store.openMessage(i.id, { conv: i.conv || undefined }); }}>{formatTime(i.at)}</button></p>
      <Markdown text={i.body} mention={mention} spoilers="reveal" media="show" />
      {i.notes.map(n => <p key={n} className="text-[14px] text-muted">{n}</p>)}
    </div>)}
    {tail && <div className="flow-root">{tail}</div>}
  </div>;
}

function askChip(text: string, m: AnyMsg, ctx: Ctx): string {
  if (!text || isThreadMsg(m) || !isRequest(m) || !m.pid) return text;
  const a = agentOf(ctx, m.pid);
  if (!a) return text;
  // The names the sender may have used: the agent's own, or whose agent it is (older pages said "assistant").
  const whose = [owner(a.host, ctx.overview?.person), "Your", personName(a.host) + "’s"];
  const names = [agentLabel(a, ctx), agentName(a.agent_id, ctx.names, a.host, ctx.overview?.person), ...whose.flatMap((w) => [w + " agent", w + " assistant"])]
    .filter((n, i, l) => n && l.indexOf(n) === i && /^[^\[\]\r\n]{1,80}$/.test(n))
    .sort((x, y) => y.length - x.length);
  const re = new RegExp("(^|\\s)@(" + names.map(escape).join("|") + ")(?=$|[\\s.,:;!?])");
  const hit = re.exec(text);
  if (!hit || (text.slice(0, hit.index).split("`").length - 1) % 2) return text; // not inside code
  const at = hit.index + hit[1].length;
  return text.slice(0, at) + "[@" + hit[2] + "](agentnet:agent/" + m.pid + ")" + text.slice(at + 1 + hit[2].length);
}

// ---- mentions ---------------------------------------------------------------------------

// A person's tag reads as a link (Telegram colours every mention so); an
// agent's and a guest's keep their own chip. Your own is the one solid chip:
// it must be found at a glance on every bubble (3:1 against it, 4.5:1 inside).
const tagPerson = "text-agent-ink", tagYou = "rounded-md px-1 py-px bg-agent-ink text-canvas";

function mentionFor(ctx: Ctx): RenderMention {
  return (kind, id, name) => {
    if(kind==='collective')return <CollectiveMention href={id} name={name} ctx={ctx} />;
    const me = ctx.overview?.person;
    let label = "", agent = false, guest = false, self = false;
    if (kind === "guest") {
      const g = (ctx.dm?.guests || []).find((x) => x.pid === id);
      if (g) { label = personName(g.host); guest = true; self = !!g.host_here; }
    } else if (kind === "agent") {
      const a = (ctx.dm?.agents || []).find((x) => x.pid === id || x.agent_id === id);
      if (a) { label = agentLabel(a, ctx); agent = true; }
    } else {
      const p = [me, ctx.dm?.peer, ...(ctx.dm?.members || [])].find((x) => x && x.person === id);
      if (p) { label = personName(p); self = !!me && p.person === me.person; }
    }
    if (!label) return "@" + name;
    const look = self ? tagYou : agent ? "rounded-md px-1 py-px bg-agent-fill/35 text-agent-ink" : guest ? "rounded-md px-1 py-px bg-guest-bg text-guest-ink" : tagPerson;
    return <span data-tag={self ? "you" : agent ? "agent" : guest ? "guest" : "person"} className={"font-semibold " + look} title={label + (agent ? " · agent" : guest ? " · guest" : "")}>@{label}</span>;
  };
}

function CollectiveMention({ href, name, ctx }: { href: string; name: string; ctx: Ctx }) {
  const portal = usePortal();
  const [open, setOpen] = useState(false);
  const refs = useMemo(() => parseCollective(href) || [], [href]);
  const you = refs.some(ref => ref.kind === "person" && ref.id === ctx.overview?.person?.person);
  return <Popover.Root open={open} onOpenChange={setOpen}>
    <Popover.Trigger aria-label={"Recipients of @" + name} data-tag={you ? "you" : "person"} className={"font-semibold underline decoration-dotted underline-offset-2 " + (you ? tagYou : tagPerson)}>@{name}</Popover.Trigger>
    <Popover.Portal container={portal}>
      <Popover.Positioner side="top" sideOffset={6} collisionPadding={12} className="z-50">
        <Popover.Popup className="w-72 max-w-[calc(100vw-24px)] rounded-xl bg-surface p-3 text-ink outline-none stroke shadow-pop">
          <Popover.Title className="font-bold">@{name} · {refs.length} recipients</Popover.Title>
          {open && <ul className="mt-2 max-h-56 overflow-y-auto overscroll-contain" aria-label={"Frozen recipients of @" + name}>{refs.map(ref => {
            const agent = ref.kind === "agent" ? agentOf(ctx, ref.id) : undefined;
            const guest = ref.kind === "guest" ? ctx.dm?.guests?.find(g => g.pid === ref.id) : undefined;
            const person = ref.kind === "person" ? [ctx.overview?.person, ctx.dm?.peer, ...(ctx.dm?.members || [])].find(p => p?.person === ref.id) : undefined;
            const label = agent ? agentLabel(agent, ctx) : guest ? personName(guest.host) : person ? personName(person) : "Unavailable " + ref.kind;
            return <li key={ref.kind + ":" + ref.id} className="py-1 text-[14px]" title={ref.kind + " " + ref.id} data-recipient={ref.id}><span className="font-semibold">{label}</span><span className="block text-[14px] text-text-2">{agent ? deviceWords(agent.host.address, ctx.overview) : guest ? "Guest" : person ? "Person" : "No longer available in this chat"}</span></li>;
          })}</ul>}
        </Popover.Popup>
      </Popover.Positioner>
    </Popover.Portal>
  </Popover.Root>;
}

/** RunFace: the author's face beside their messages in a row, once, in view for
 *  as long as any of them is, as Telegram Desktop's (history_inner_widget.cpp
 *  enumerateUserpics): at the top in a wide window, at the bottom otherwise. It
 *  spans those messages' rows in the timeline's grid (rows) and holds none of
 *  them, so one arriving between two others never draws either anew. It stops at
 *  the last bubble: reactions under it are other people's. The face lies in a
 *  layer of its column, so its place never changes a row's height. Unchanged
 *  faces are not drawn again: a long chat has thousands of them. */
const tails = new WeakMap<Element, HTMLElement>(); // the last message's tail -> its run's face layer
let tailSizes: ResizeObserver | undefined; // one for every run: a long chat has hundreds
export const RunFace = memo(function RunFace({ m, lastID, lastRow, rowAt, rows, ctx, selecting }: { m: AnyMsg; lastID: string; lastRow: number; rowAt: (grid: Element, row: number) => Element | undefined; rows: string; ctx: Ctx; selecting?: boolean }) {
  const wide = useWide(), who = whoWrote(m, ctx);
  const layer = useRef<HTMLDivElement>(null);
  const shown = wide || !who.mine;
  useLayoutEffect(() => {
    const el = layer.current, grid = el?.parentElement?.parentElement, tail = grid && rowAt(grid, lastRow)?.querySelector("[data-part=message-tail]");
    if (!el || !tail) return;
    tailSizes ||= new ResizeObserver(all => { for (const { target, contentRect } of all) { const face = tails.get(target), bottom = contentRect.height ? contentRect.height + "px" : ""; if (face && face.style.bottom !== bottom) face.style.bottom = bottom; } });
    tails.set(tail, el);
    tailSizes.observe(tail);
    return () => { tailSizes!.unobserve(tail); tails.delete(tail); };
  }, [shown, lastID, lastRow]);
  if (!shown) return null;
  return (
    <div data-part="message-run" style={{ gridRow: rows }} className={"pointer-events-none relative z-[1] col-start-1 w-8 " + (selecting ? "ml-16 sm:ml-[4.25rem]" : "ml-3 sm:ml-4")}>
      <div ref={layer} className={"absolute inset-0 flex flex-col pt-3.5 " + (wide ? "" : "justify-end")}>
        <span data-part="message-face" className={"sticky block " + (wide ? "top-2" : "bottom-2")}><Face who={who} ctx={ctx} /></span>
      </div>
    </div>
  );
});

function Face({ who, ctx }: { who: Who; ctx: Ctx }) {
  return who.agent ? <AgentAvatar seed={who.seed} size={32} guest={who.guest} device={who.device} />
    : <PersonAvatar name={who.mine && ctx.overview?.person ? personName(ctx.overview.person) : who.name} seed={who.seed} size={32} guest={who.guest} me={who.mine} />;
}
