import { Button } from "../ui/Button";
import { saveBatch, amendWaiting, attachPreviews, acknowledge, recordFailure, type JournalEntry } from "../send-journal.mjs";
import { savedStorage, savedReadOnly, readOnlyTitle, readOnlyDetail } from "../saved-storage";
import { sendID } from "../optimistic.mjs";
import { pastePictures, pasteTable } from "../pictures.mjs";
// The message composer: attachments, @ picker, text and send. Typing @ offers
// the people and agents here; picking an agent asks it ("Zen should Answer |
// Do it") instead of writing to everyone. In a device conversation, replying
// to a request that waits for you answers it by hand (act reply: it takes the
// request over from your agent). Drafts are kept per conversation and only
// what was sent is cleared. Nothing typed here grants anything: asking goes
// through askAgent, and an owner's OK is never given from text.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ClipboardEvent, type FormEvent, type KeyboardEvent } from "react";
import { Popover } from "@base-ui/react/popover";
import { IconAlertCircle, IconAt, IconChevronUp, IconClock, IconCloudOff, IconLock, IconMoodSmile, IconSticker2, IconPaperclip } from "@tabler/icons-react";
import { errorText, type T } from "../api";
import { useAgentNames, useApp, useWide } from "../context";
import { agentHistoryThread, agentName, deviceTarget, deviceWho, firstLine, niceDevice, participants, personName, scopeMatches, threadAgentHost, threadAgentKey, threadAgentID, threadAuthor, whoName } from "../model";
import { useStore, type Draft, type StagedFile } from "../store";
import { useEmojiPreload } from "./Emoji";
import { DropTarget, FilesTray, bytes, draftFiles, droppedDrafts, overLimit, releaseFiles, useFileDrop } from "./Composer.files";
import type { DroppedFile } from "../host";
import { agentTargets, spanAgentTargets, withoutAgents, candidates, decode, encode, guestAuthor, matches, plainAgentMention, shift, trigger, type Candidate, type PlainAgentMention, type Span } from "./Composer.mentions";
import { Field, FormatStrip, keep, IntentRow, PlusMenu, ReplyChip, SendButton, menuIcons, toolButton, type MenuAction } from "./Composer.parts";
import { skin as brand } from "../skin/brand";
import { MentionList, optionId } from "./Composer.picker";
import { useTeams } from "./Teams";
import { collectiveOptions, collectiveHref } from "../collective-mentions.mjs";
import { useTypingSignal } from "./Composer.typing";
import { coarse, useFieldFocus } from "./Composer.focus";
import { usePortal } from "../owned";
import { TrustNotice } from "./Trust";
import { AgentModelReport } from "./AgentModelReport";
import { composerReply, currentComposerFollowup, currentDirectComposerFollowup, replyAgentAuthor, replyFollowupAgent, type ComposerFollowup } from "./Composer.followup";
import type { Ctx } from "./Message.model";
import { Stashes } from "./Composer.stashes";
import { ScheduleDialogs, type SchedulePane } from "./Composer.schedule";
import { useTextFormatting } from "./TextFormatting";
import { scheduleReason } from "./Composer.schedule-model";
import { mediaKind, prepareMedia } from "./Composer.media";
import { YouTubeDraftCard, useYouTubeDraft } from "./YouTubePreview";
import { youtubeLinks } from "../youtube";
import { inlineQuote, quotedBody, replyText } from "../reply-quote.mjs";
import { previewText } from "../linkText";
import { useKlipy } from "./OnlineMedia";
import { ComposerPicker, pickerLabel, type PickerTab } from "./MediaPicker";
import { MediaDraft } from "./PackMedia";
import { joinMedia, mediaWords, splitMedia } from "./media-text.mjs";
import { mediaText, type MediaItem } from "./media-pack.mjs";

// The quote a reply carries (MEL-905), only while it still replies to that
// message. It rides with typed text or files (a file-only reply keeps it);
// alone it sends nothing.
const draftQuote = (d: Draft) => d.quote && d.quote.to === d.replyTo ? d.quote : undefined;
// The body names the quoted message by the id every member shares: a
// conversation copy's logical id (the daemon also turns quote into it). The
// marker is only written where the send carries that same message as its
// signed display parent (quote, or an ask's reply_to); an answer cannot
// (envelope.CheckQuote), so it gets the plain blockquote and no header.
const withQuote = (d: Draft, typed: string, dm?: T.DMThread, carries = true) => {
  const q = draftQuote(d);
  if (!q || !typed && !d.files?.length) return typed;
  if (!carries) return inlineQuote(q, typed);
  const parent = dm?.messages?.find(m => m.id === q.to);
  return quotedBody({ ...q, to: parent?.lid || q.to }, typed);
};
// What a refused send compares before restoring over the composer (MEL-905).
const draftShape = (d: Draft) => JSON.stringify([d.text || "", d.replyTo || "", d.quote || null, d.agent || "", d.topic || "", !!d.newTopic, d.mediaMode || "", (d.files || []).map(f => f.key)]);
// The same quote in the same reply: what a send or schedule may clear from a newer draft.
const sameQuote = (a: Draft, b: Draft) => JSON.stringify(draftQuote(a) || null) === JSON.stringify(draftQuote(b) || null);

// A draft's text ends with the GIF or sticker it carries (media-text.mjs), so
// the journal, retries and schedules keep it as they keep words. The field
// edits only the words; every write from the field keeps the item.
const readDraft = (s: string) => { const { typed, media } = splitMedia(s); return { ...decode(typed), media }; };
const sentText = ({ text, spans, media }: ReturnType<typeof readDraft>) => joinMedia(encode(text, spans, true).trim(), media);

const EMPTY: Draft = { text: "" };
let mediaTab: PickerTab = "gif"; // GIFs or stickers, whichever was looked at last on this visit
type SendPreview = { file: File; stage?: unknown };
// Whether the desktop formatting strip shows above the draft: closed until
// this device's person opens it with Aa, as on a phone and in Slack/Telegram
// (owner, 2026-12-20; kept on this device only).
const formatKey = brand.storage + ".composer-formatting";
const formatShown = () => { try { return localStorage.getItem(formatKey) === "open"; } catch { return false; } };
// A short window (a landscape phone, a small laptop pane) has no room for the
// strip above the draft: there, as on a phone, Aa swaps it into the tools row.
const shortQuery = "(max-height: 560px)";
const shortSubscribe = (change: () => void) => { const q = matchMedia(shortQuery); q.addEventListener("change", change); return () => q.removeEventListener("change", change); };
const useShort = () => useSyncExternalStore(shortSubscribe, () => matchMedia(shortQuery).matches, () => false);
const mac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);

/** Who a send goes to: the conversation, an agent asked in it, the device of
 *  a device conversation (its agent asked; or, for a person's device that
 *  runs no agent, a plain message: ask false), nothing (your own device that
 *  runs no agent: only its requests are answered, by hand), or (answered by
 *  hand) a request received from it. model.deviceTarget decides which. */
type Target =
  | { kind: "conversation" }
  | { kind: "agent"; pid: string; name: string; seed: string; canAsk: boolean; why?: string }
  | { kind: "device"; name: string; seed: string; ask: boolean }
  | { kind: "none"; note: string }
  | { kind: "readonly"; note: string } // an old device conversation: the draft stays, Send says why not
  | { kind: "answer"; id: string; task: boolean };

export function Composer({ dm, thread, editing }: { dm?: T.DMThread; thread?: T.Thread; editing?: boolean }) {
  const portal = usePortal();
  const store = useApp();
  const wide = useWide();
  const names = useAgentNames();
  const overview = useStore(store, (s) => s.overview);
  const conn = useStore(store, (s) => s.conn);
  const typingView = useStore(store, (s) => s.typing);
  const conv = dm?.id ?? thread?.id ?? "";
  const groupPending = useStore(store, (s) => !!conv && s.groupContextPending === conv);
  const draft = useStore(store, (s) => s.drafts[conv]) ?? EMPTY;
  const lim = overview?.files;
  const words: Words = { overview, names };

  const form = useRef<HTMLFormElement>(null);
  const row = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const plainPaste = useRef(false); // the next paste came from Ctrl+Shift+V
  const mirror = useRef<HTMLDivElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const visible = useRef(conv);
  visible.current = conv;
  const caretNext = useRef<number | null>(null);
  const composingRef = useRef<{ conv: string; text: string; spans: Span[]; agent?: string; draftText: string } | null>(null);
  const emojiButton = useRef<HTMLButtonElement>(null);
  const mediaButton = useRef<HTMLButtonElement>(null);
  const pickerPopup = useRef<HTMLDivElement>(null);
  const [pickerHandle] = useState(() => Popover.createHandle()); // its two buttons sit in the field, outside Popover.Root
  const androidPreparing = useRef(new Set<string>());
  const answering = useRef(new Set<string>());                        // requests this person chose to answer by hand
  const mediaJobs = useRef(new Map<string, { controller: AbortController; cancel: () => void }>());
  useEffect(() => () => { for (const job of mediaJobs.current.values()) job.cancel(); mediaJobs.current.clear(); }, []);

  const [busy, setBusy] = useState<Record<string, string>>({});      // conv → progress words while sending
  const [notice, setNotice] = useState<{ conv: string; text: string; refresh?:boolean } | null>(null);
  const [said, setSaid] = useState("");                               // for screen readers
  const [caret, setCaret] = useState<number | null>(null);            // null while the field is not focused
  const [dismissed, setDismissed] = useState(-1);                     // the "@" whose picker was closed
  const [active, setActive] = useState(0);
  const [mentionRange, setMentionRange] = useState<{from: number; to: number} | null>(null);
  const [droppedAgent, setDroppedAgent] = useState<{ conv: string; name: string; draftText: string } | null>(null);
  useEffect(() => { setMentionRange(null); setDroppedAgent(null); composingRef.current = null; }, [conv]);
  const { klipy } = useKlipy();
  const mediaLabel = klipy ? "GIFs and stickers" : "Stickers";
  const [pickerOpen, setPickerOpen] = useState(false);
  const [pickerTab, setPickerTab] = useState<PickerTab>("emoji");
  const showTab = (tab: PickerTab) => { if (tab !== "emoji") mediaTab = tab; else setEmojiWarm(true); setPickerTab(tab); };
  const [emojiWarm, setEmojiWarm] = useState(false); // load emoji data before the first open
  const [schedulePane, setSchedulePane] = useState<SchedulePane>(null);
  const [audienceOpen, setAudienceOpen] = useState(false);
  const [deskFormat, setDeskFormat] = useState(formatShown);    // desktop: strip above the draft
  const [phoneFormat, setPhoneFormat] = useState(false);        // phone/short: strip in place of the tools
  const short = useShort();
  useEffect(() => setPhoneFormat(false), [conv]);
  useEffect(() => setPickerOpen(false), [conv]);
  useEffect(() => setSchedulePane(null), [conv]);
  useEffect(() => setAudienceOpen(false), [conv]);
  const [zone, setZone] = useState<HTMLElement | null>(null);
  const [edited, setEdited] = useState<{ conv: string; text: string }>();
  useEmojiPreload(emojiWarm);

  const { text, spans, media } = useMemo(() => readDraft(draft.text), [draft.text]);
  const write = (d: Draft, at?: number) => {
    if (at != null) caretNext.current = at;
    if (d.text !== draft.text) setEdited({ conv, text: d.text });
    store.setDraft(conv, d);
  };
  // After a choice made around the text, the cursor goes back to it on a
  // desktop, and on a phone only when the person was typing (Composer.focus.ts).
  const { watch, focusField } = useFieldFocus(field);

  const formattingScope = conv + "\0" + (draft.newTopic ? "__new__" : draft.topic || "");
  const formatting = useTextFormatting(field, formattingScope, text, spans, (value, refs) => {
    setMentionRange(null);
    setCaret(null);
    write({ ...latest(), text: joinMedia(encode(value, refs), splitMedia(latest().text).media) });
    typing.typed(!!value.trim());
  }, store.host.platform === "browser", text => store.toast(text, "error"));

  // ---- who is here and who this goes to
  const {view: teams} = useTeams(!!dm && caret !== null && !!trigger(text, caret));
  const people = useMemo(() => {
    const here = dm ? candidates(dm, overview, names, draft.newTopic ? "__new__" : draft.topic || "") : [];
    return [...collectiveOptions(here, teams), ...here];
  }, [dm, overview, names, teams, draft.topic, draft.newTopic]);
  const humanGuest = dm?.role === "human_guest";
  const visitor = dm?.role === "visitor";
  const author = dm ? guestAuthor(dm, draft.newTopic ? "__new__" : draft.topic || "") : undefined;

  // A received request this person may still answer by hand (its actions say so).
  const answerable = thread && draft.replyTo ? (thread.messages || []).find((m) => m.id === draft.replyTo && (m.actions || []).includes("reply")) : undefined;
  if (answerable) answering.current.add(answerable.id);
  // Chosen to answer by hand, but handled meanwhile (accepted, answered,
  // closed): sending now would ask the device something new instead.
  const handled = !!thread && !!draft.replyTo && !answerable && answering.current.has(draft.replyTo);
  const missingReply = !!draft.replyTo && !messageOf(draft.replyTo, words, dm, thread);
  const missingTopic = !!dm && !draft.newTopic && !!draft.topic && !(dm.topics || []).some(t => t.id === draft.topic);


  const followupContext: Ctx = {conv,dm:dm || null,thread:thread || null,overview:overview || null,names,canReply:true};
  const mentioned = agentTargets(text, spans, draft.agent);
  // Keep exact continuations, and otherwise tag the verified agent author.
  // Removing the chip keeps the quote and sends an ordinary chat reply.
  const replyFollowup = !draft.plainReply && !draft.newTopic ? replyFollowupAgent(dm, draft.topic || "", followupContext, draft.replyTo) : undefined;
  const replyTag = !replyFollowup && !draft.plainReply && !draft.newTopic ? replyAgentAuthor(dm, draft.topic || "", draft.replyTo) : undefined;
  const replyAgent = replyTag || (!mentioned.length ? replyFollowup : undefined);
  const selectedPIDs = replyAgent ? [...new Set([replyAgent, ...mentioned])] : mentioned;
  const audience = useMemo(() => {
    const refs = spans.flatMap(span => span.kind === "collective" ? span.refs || [] : [{ kind: span.kind, id: span.id }]);
    if (replyAgent) refs.push({ kind: "agent", id: replyAgent });
    if (!refs.length) refs.push(...selectedPIDs.map(id => ({ kind: "agent" as const, id })));
    return [...new Map(refs.map(ref => [ref.kind + ":" + ref.id, ref])).values()];
  }, [spans, selectedPIDs.join(" ")]);
  const target = useMemo<Target>(() => { // "device" stays typed until version 1 is deleted (MEL-713 step 2)
    if (thread) {
      // A received request is still answered here; nothing starts a new turn
      // in an old device conversation (MEL-713 step 1).
      if (answerable) return { kind: "answer", id: answerable.id, task: answerable.kind === "task" };
      return { kind: "readonly", note: "Old device conversations are read only now. Write to this agent in your My agents room or in a chat. Your draft and files stay here." };
    }
    if (dm && selectedPIDs.length) {
      const a = (dm.agents || []).find((x) => x.pid === selectedPIDs[0]);
      const p = participants(dm, overview, names).find((x) => x.pid === selectedPIDs[0]);
      const name = p?.name || "This agent";
      return { kind: "agent", pid: selectedPIDs[0], name: selectedPIDs.length > 1 ? selectedPIDs.length + " agents" : name, seed: p?.seed || selectedPIDs[0], canAsk: selectedPIDs.some(pid => dm.agents?.some(x => x.pid === pid && x.can_ask && scopeMatches(x, draft.newTopic ? "__new__" : draft.topic || ""))), why: a ? scopeMatches(a, draft.newTopic ? "__new__" : draft.topic || "") ? a.state_text : "It is invited to a different topic." : "It is no longer in this chat." };
    }
    return { kind: "conversation" };
  }, [dm, thread, draft.agent, draft.text, draft.topic, draft.newTopic, replyAgent, answerable?.id, answerable?.kind, overview, names]);
  const latest = (): Draft => store.get().drafts[conv] ?? EMPTY;
  const selectedFollowup = (pid:string, d: Draft): ComposerFollowup | undefined =>
    d.newTopic || replyTag ? undefined : currentComposerFollowup(dm,pid,d.topic || "",followupContext,d.replyTo);
  const selectedTargetFollowup = (to: Target, d: Draft): ComposerFollowup | undefined =>
    d.newTopic ? undefined : to.kind === "agent" ? selectedFollowup(to.pid,d)
      : to.kind === "device" && to.ask ? currentDirectComposerFollowup(thread,followupContext,d.replyTo) : undefined;

  // Why nothing can be written here now, in words.
  const mine = humanGuest && !author ? (dm?.guests || []).find((g) => g.host_here && scopeMatches(g, draft.newTopic ? "__new__" : draft.topic || "")) : undefined;
  const closed: { title: string; detail?: string } | null =
    savedReadOnly() ? { title: readOnlyTitle, detail: readOnlyDetail }
    : groupPending ? { title: "Updating group details", detail: "Sending is paused until verification finishes. Your draft stays here." }
    : humanGuest && !author ? (mine?.state === "invited" ? { title: "Join to write here", detail: "You’re invited as a guest. Accept the invitation to write; your draft stays." }
      : mine && (mine.state === "dismissed" || mine.state === "left") ? { title: "You’re no longer a guest here", detail: "New messages don’t reach you. What was already shared stays with you." }
      : { title: "You can read this chat but not write in it", detail: dm?.frozen || "Choose the topic you were invited to." })
    : dm?.frozen ? { title: "Nothing more can be sent here", detail: dm.frozen }
    : thread?.key.pending ? { title: "Sending is paused", detail: "This agent’s identity changed. Check it before writing again." }
    : target.kind === "none" ? { title: "Nothing to ask here", detail: target.note + " To answer one of its requests yourself, choose Reply on it." }
    : null;

  const files = draft.files || [];
  const filesAllowed = !!lim && !closed && target.kind !== "answer" && (!visitor || (target.kind === "agent" && target.canAsk));
  const limit = !files.length ? "" : filesAllowed ? overLimit(files, lim)
    : target.kind === "answer" ? "Files can’t go with an answer. Remove them to send." : "Files can’t be sent here. Remove them to send.";
  const sending = store.host.platform === "android" && !!busy[conv]; // Local preparation/submission never proves native admission
  const gone = target.kind === "agent" && !target.canAsk;
  const needsAgent = visitor && target.kind !== "agent";
  const canSend = !closed && !sending && !files.some(f => f.preparing || f.nativeReading || f.nativeError) && !gone && !needsAgent && !handled && !missingReply && !missingTopic && !limit;
  const ready = canSend && (!!text.trim() || media.length > 0 || (files.length > 0 && target.kind !== "answer"));
  const youtubeID = useMemo(() => edited?.conv === conv && edited.text === draft.text
    ? youtubeLinks(text).values().next().value : undefined, [conv, draft.text, edited, text]);
  // Every send that can carry files can carry a link's preview (owner,
  // 2026-12-01): person DMs, groups, agents, replies and topics alike.
  const youtube = useYouTubeDraft(conv, filesAllowed && dm && lim && files.length < lim.max_count ? youtubeID : undefined);
  const youtubeDraft = youtube.visible && !overLimit([...files, youtube.visible.file], lim) ? youtube.visible : undefined;
  // The preview for a send pressed now: Send never waits for it, the send
  // takes it if it is ready within sendPreviewBound (useYouTubeDraft.take).
  const takePreview = (text: string, sent: StagedFile[]) => filesAllowed
    ? youtube.take(youtubeLinks(text).values().next().value, file => !overLimit([...sent, file], lim)) : undefined;

  const typingScope = dm && !closed && !visitor && !(dm.kind === "group" && target.kind === "agent") ? { conv: dm.id } : null;
  const typing = useTypingSignal(store.api, typingScope, typingView);

  // ---- the @ picker
  const trig = dm && !closed && !editing ? mentionRange ? {start: mentionRange.from, query: ""} : caret != null ? trigger(text, caret) : null : null;
  const open = !!trig && (!!mentionRange || trig.start !== dismissed);
  const offered = useMemo(() => (open && trig ? matches(people, trig.query) : []), [open, trig?.query, people]);
  const listId = "mentions-" + conv.slice(0, 12);
  useEffect(() => setActive(0), [trig?.query, open]);

  // ---- keeping the field in shape
  useLayoutEffect(() => {
    const ta = field.current, composer = form.current, container = composer?.parentElement;
    const mirrored = mirror.current, content = mirrored?.firstElementChild;
    if (!ta || !composer || !container || !mirrored || !(content instanceof HTMLElement)) return;
    let frame = 0;
    // Leave room for the actual header, files, reply and audience controls.
    // Like Telegram's MessageInput (f67a408:276-350), measure a natural-height
    // copy, read geometry together, then write only a changed height. Resetting
    // the live textarea to auto forces the whole conversation to lay out again.
    const resize = () => {
      frame = 0;
      if (!ta.isConnected || !content.isConnected) return;
      const padding = getComputedStyle(mirrored);
      const natural = content.offsetHeight + parseFloat(padding.paddingTop) + parseFloat(padding.paddingBottom);
      const fixed = [...container.children].reduce((height, node) => {
        if (node === composer || !(node instanceof HTMLElement)) return height;
        const style = getComputedStyle(node);
        return style.position !== "absolute" && style.position !== "fixed" && Number(style.flexGrow) === 0 ? height + node.offsetHeight : height;
      }, 0);
      const remaining = container.clientHeight - fixed - (composer.offsetHeight - ta.offsetHeight);
      // At least one line: the draft spans the frame above the tools row.
      const floor = parseFloat(padding.lineHeight) + parseFloat(padding.paddingTop) + parseFloat(padding.paddingBottom);
      const height = Math.max(floor, Math.min(natural, wide ? 240 : 140, remaining)) + "px";
      const scroll = ta.scrollTop;
      if (ta.style.height !== height) ta.style.height = height;
      mirrored.scrollTop = scroll;
    };
    const schedule = () => { if (!frame) frame = requestAnimationFrame(resize); };
    const observer = new ResizeObserver(schedule);
    observer.observe(container);
    observer.observe(composer);
    observer.observe(content);
    // Fixed controls and the remaining timeline report changes when a reply,
    // files or a header changes the space available to the field.
    for (const node of container.children) if (node instanceof HTMLElement) observer.observe(node);
    schedule();
    return () => { observer.disconnect(); cancelAnimationFrame(frame); };
  }, [wide, conv, !!closed]);

  useLayoutEffect(() => {
    const ta = field.current;
    if (ta && caretNext.current != null) {
      ta.setSelectionRange(caretNext.current, caretNext.current);
      setCaret(caretNext.current);
      caretNext.current = null;
    }
  }, [text, conv, !!closed]);

  useLayoutEffect(() => { setZone(form.current?.parentElement ?? null); }, [conv, !!closed]);

  // On a wide screen, opening a conversation puts the cursor here (not on a
  // touch screen: that would open its keyboard). A reminder that did not open
  // gives the cursor back to its row in Outbox; the chat beside it leaves it there.
  useEffect(() => { if (wide && conv && !coarse() && !store.get().messageLanding?.returned) field.current?.focus({ preventScroll: true }); }, [conv]);

  // A reply chosen here (from a message, an approval card) puts the cursor
  // here, on a phone too. Reply replaces an armed New topic and keeps the
  // selected agent; the send path verifies its exact request ancestry.
  const lastReply = useRef({ conv, replyTo: draft.replyTo });
  useEffect(() => {
    const prev = lastReply.current;
    lastReply.current = { conv, replyTo: draft.replyTo };
    if (prev.conv !== conv || !draft.replyTo || draft.replyTo === prev.replyTo) return;
    const reply = composerReply(dm, draft.replyTo);
    if (reply || thread?.messages?.some(m => m.id === draft.replyTo)) store.setDraft(conv, { ...latest(), newTopic: false, plainReply: undefined, ...(dm ? {topic: reply?.topic || undefined} : {}) });
    focusField(true);
  }, [conv, draft.replyTo]);

  // ---- editing
  const announce = (s: string) => setSaid(s);

  function edit(cur: string, at?: number, composing = false) {
    const d = latest();
    const was = readDraft(d.text);
    const { kept, dropped } = shift(was.spans, was.text, cur, at);
    const next: Draft = { ...d, text: joinMedia(encode(cur, kept), was.media) };
    const droppedAgents = dropped.filter((s) => spanAgentTargets(s).length > 0);
    if (droppedAgents.length) {
      next.agent = agentTargets(cur, kept)[0];
      if (!composing) {
        setDroppedAgent(!next.agent && cur.includes("@") ? { conv, name: droppedAgents[0].name, draftText: next.text } : null);
        announce(next.agent ? "That mention was removed; the remaining selected agents will still be asked." : "No agents are selected; this goes to everyone here.");
      }
    } else if (next.agent || !cur.includes("@")) {
      setDroppedAgent(null);
    }
    const plain = dropped.filter((s) => s.kind !== "agent");
    if (plain.length && !composing) announce(plain.map((s) => "@" + s.name).join(", ") + (plain.length > 1 ? " are" : " is") + " no longer a mention; the text stays.");
    if (composing && composingRef.current?.conv === conv) composingRef.current.draftText = next.text;
    write(next, at);
  }

  function finishComposition(cur: string, at: number) {
    const snap = composingRef.current;
    composingRef.current = null;
    const d = latest();
    if (!snap || snap.conv !== conv || snap.draftText !== d.text) return;
    const { kept, dropped } = shift(snap.spans, snap.text, cur, at);
    const droppedAgents = dropped.filter((s) => spanAgentTargets(s).length > 0);
    const nextAgent = droppedAgents.length ? agentTargets(cur, kept)[0] : (agentTargets(cur, kept)[0] ?? snap.agent);
    const nextText = joinMedia(encode(cur, kept), splitMedia(d.text).media);
    if (nextText !== d.text || nextAgent !== d.agent) {
      write({ ...d, text: nextText, agent: nextAgent }, at);
    }
    if (droppedAgents.length) {
      setDroppedAgent(!nextAgent && cur.includes("@") ? { conv, name: droppedAgents[0].name, draftText: nextText } : null);
      announce(nextAgent ? "That mention was removed; the remaining selected agents will still be asked." : "No agents are selected; this goes to everyone here.");
    } else if (nextAgent || !cur.includes("@")) {
      setDroppedAgent(null);
    }
  }

  function tagPlainAgent(match: PlainAgentMention) {
    composingRef.current = null;
    if (match.matches.length !== 1) {
      setMentionRange({ from: match.start, to: match.end });
      setDismissed(-1);
      field.current?.focus({ preventScroll: true });
      return;
    }
    const c = match.matches[0], d = latest(), was = readDraft(d.text);
    const token = "@" + c.name;
    if (was.text.slice(match.start, match.end).toLowerCase() !== token.toLowerCase()) return;
    const cur = was.text.slice(0, match.start) + token + was.text.slice(match.end);
    const added: Span = { start: match.start, name: c.name, kind: "agent", id: c.id };
    const kept = was.spans.filter((s) => s.start + s.name.length + 1 <= match.start || s.start >= match.end);
    setDroppedAgent(null);
    write({ ...d, text: joinMedia(encode(cur, [...kept, added]), was.media), agent: agentTargets(cur, [...kept, added])[0] });
    announce("Asking " + c.name + ".");
    focusField();
  }

  function pick(c: Candidate) {
    if (!trig || (caret == null && !mentionRange)) return;
    const d = latest();
    const selected=(c.targets||[c]).filter((p):p is Candidate & {kind: 'person'|'guest'|'agent'}=>p.kind!=='collective');
    if(c.kind==='collective'&&!collectiveHref(selected.map(p=>({kind:p.kind,id:p.id})))){announce('This tag cannot be selected.');return;}
    const prefix = mentionRange && trig.start > 0 && !/\s/.test(text[trig.start-1]) ? ' ' : '';
    const token=prefix+'@'+c.name+' ';
    const cur=text.slice(0,trig.start)+token+text.slice(mentionRange?.to ?? caret!);
    setMentionRange(null);
    const {kept}=shift(spans,text,cur,trig.start+token.length);
    const added:Span=c.kind==='collective'?{start:trig.start+prefix.length,name:c.name,kind:'collective',id:'',refs:selected.map(p=>({kind:p.kind,id:p.id}))}:{start:trig.start+prefix.length,name:c.name,kind:c.kind,id:c.id};
    const agent=agentTargets(cur,[...kept,added],d.agent)[0];
    write({...d,text:joinMedia(encode(cur,[...kept,added]),splitMedia(d.text).media),agent},trig.start+token.length);
    if(c.kind==='collective')announce('@'+c.name+' selects '+selected.length+' exact recipients.');
    else if(agent)announce('Asking '+c.name+'.');
  }

  function openMentions() {
    const ta = field.current;
    if (!dm || !ta || closed || sending || editing) return;
    setMentionRange({from: ta.selectionStart, to: ta.selectionEnd});
    setDismissed(-1);
    ta.focus({preventScroll: true});
  }

  function stopAsking() {
    const d = latest();
    const was = readDraft(d.text);
    write({ ...d, text: joinMedia(encode(was.text, withoutAgents(was.spans)), was.media), agent: undefined, ...(d.replyTo ? { plainReply: true } : {}) });
  }


  function insert(s: string) {
    const ta = field.current;
    const from = ta ? ta.selectionStart : text.length, to = ta ? ta.selectionEnd : text.length;
    edit(text.slice(0, from) + s + text.slice(to), from + s.length);
  }

  // One tap sends into an empty ordinary chat. A caption, reply, new topic
  // or an agent request stays in the composer for explicit review.
  const instantPick = canSend && !!dm && target.kind === "conversation" && !draft.text && !files.length &&
    !draft.replyTo && !draft.quote && !draft.agent && !draft.newTopic && !selectedPIDs.length;
  function setMedia(next: readonly MediaItem[]) {
    const d = latest();
    write({ ...d, text: joinMedia(splitMedia(d.text).typed, next) });
  }
  function chooseItem(item: MediaItem) {
    if (!store.isActive() || store.get().open?.id !== conv || closed || sending || !pickerOpen) return;
    const instant = instantPick && !composingRef.current && latest() === draft;
    setNotice(null);
    setMedia([item]);
    setPickerOpen(false);
    if (instant) { void send(undefined, item); return; }
    announce(item.name + (item.kind === "gif" ? " GIF" : " sticker") + " added. Send when ready.");
  }

  // ---- files
  function addFiles(list: File[], pasted = false) {
    if (!filesAllowed) { setNotice({ conv, text: closed ? closed.title + "." : target.kind === "answer" ? "Files can’t go with an answer." : "Files can’t be sent here." }); return; }
    const add = draftFiles(list, pasted);
    if (!add.length) return;
    setNotice(null);
    const d = latest();
    write({ ...d, files: [...(d.files || []), ...add] });
    if (d.mediaMode === "smaller") for (const f of add.slice(0, lim?.max_count || 0)) if (mediaKind(f.file)) chooseMedia(f.key, "smaller");
  }
  const dropped = useCallback((list: File[]) => addFiles(list), [conv, filesAllowed, closed?.title]);
  const dropError = useCallback((text: string) => setNotice({ conv, text }), [conv]);
  const nativeDropped = useCallback((selected: DroppedFile[]) => {
    const draft = store.draft(conv);
    if (lim && (draft.files?.length || 0) + selected.length > lim.max_count) {
      selected.forEach(file => file.discard()); dropError("Remove files first: one message takes at most " + lim.max_count + " files."); return;
    }
    const pending = droppedDrafts(selected);
    setNotice(null);
    store.setDraft(conv, { ...draft, files: [...(draft.files || []), ...pending] });
    void (async () => {
      for (let i = 0; i < selected.length; i++) {
        const key = pending[i].key;
        if (!store.isActive() || !store.draft(conv).files?.some(file => file.key === key)) { selected[i].discard(); continue; }
        try {
          const actual = draftFiles([await selected[i].read()])[0];
          if (!actual) throw Error("Empty files can’t be attached.");
          const current = store.draft(conv);
          if (!store.isActive() || !current.files?.some(file => file.key === key)) { releaseFiles([actual]); continue; }
          store.setDraft(conv, { ...current, files: current.files.map(file => file.key === key ? { ...actual, key } : file) });
        } catch (error) {
          const current = store.draft(conv);
          if (!store.isActive() || !current.files?.some(file => file.key === key)) continue;
          store.setDraft(conv, { ...current, files: current.files.map(file => file.key === key ? { ...file, nativeReading: false, nativeError: error instanceof Error ? error.message : String(error) } : file) });
          dropError("Couldn’t attach " + selected[i].name + ": " + (error instanceof Error ? error.message : String(error)));
        }
      }
    })();
  }, [store, conv, lim?.max_count, dropError]);
  const nativeDropActive = useCallback(() => store.isActive() && store.get().open?.id === conv, [store, conv]);
  const dragRect = useFileDrop(zone, filesAllowed && !sending, dropped, dropError, store.host.onFileDrop, nativeDropped, nativeDropActive);

  function removeFile(key: string) {
    mediaJobs.current.get(conv + ":" + key)?.cancel();
    const d = latest();
    const f = (d.files || []).find((x) => x.key === key);
    if (!f) return;
    if (f.nativeError) setNotice(notice => notice?.conv === conv ? null : notice);
    releaseFiles([f]);
    if (typeof f.staged === "string") store.api.discard([f.staged]).catch(() => {}); // AgentNet also drops it on its own within the hour
    write({ ...d, files: (d.files || []).filter((x) => x.key !== key) });
    setNotice(null);
  }

  function chooseMedia(key: string, mode: "original" | "smaller") {
    const c = conv, slot = c + ":" + key;
    const f = store.draft(c).files?.find(f => f.key === key);
    if (!f) return;
    const source = f.original || f.file;
    // Smaller again keeps the running or finished preparation; back from
    // Original reuses it. The original is prepared once per draft file.
    if (mode === "smaller" && f.mediaMode === "smaller" && (f.preparing || f.file !== source)) return;
    mediaJobs.current.get(slot)?.cancel();
    const update = (patch: Partial<StagedFile>) => {
      const d = store.draft(c);
      if (!store.isActive() || !d.files?.some(f => f.key === key)) return;
      store.setDraft(c, { ...d, mediaMode: mode, files: d.files.map(f => f.key === key ? { ...f, ...patch } : f) });
    };
    const replace = (file: File, note: string, preparing = false) => {
      const current = store.draft(c).files?.find(f => f.key === key);
      if (!current) return;
      const changed = current.file !== file;
      // Pending/cancel/fallback retain the same bytes. Replacing their URL
      // would restart the native video preview on every status change.
      if (changed) {
        releaseFiles([current]);
        if (typeof current.staged === "string") void store.api.discard([current.staged]).catch(() => {});
      }
      update({ file, name: file.name, size: file.size, type: file.type, original: source, staged: changed ? undefined : current.staged,
        url: !changed ? current.url : /^image\/(png|jpeg|gif|webp)$/.test(file.type) || mediaKind(file) === "video" ? URL.createObjectURL(file) : undefined, mediaMode: mode, preparing, mediaProgress: undefined, mediaNote: note });
    };
    if (mode === "original") { replace(source, "Exact original file. Its bytes and metadata are unchanged."); return; }
    if (f.prepared) { replace(f.prepared.file, f.prepared.note); return; }
    const controller = new AbortController();
    const cancel = () => {
      controller.abort(); mediaJobs.current.delete(slot);
      update({ preparing: false, mediaProgress: undefined, mediaNote: "Preparation cancelled. The original file is kept." });
    };
    mediaJobs.current.set(slot, { controller, cancel });
    replace(source, "", true);
    let previous = -1;
    void prepareMedia(source, store.host, controller.signal, n => {
      const progress = Math.floor(n * 100 / 5) * 5;
      if (!controller.signal.aborted && progress !== previous) { previous = progress; update({ mediaProgress: progress }); }
    }).then(result => {
      if (!controller.signal.aborted) { replace(result.file, result.note); update({ prepared: { file: result.file, note: result.note } }); }
    }).catch(e => {
      if (!controller.signal.aborted) replace(source, errorText(e).replace(/\.?$/, ".") + " Using the original file.");
    }).finally(() => {
      if (mediaJobs.current.get(slot)?.controller === controller) mediaJobs.current.delete(slot);
    });
  }

  const paste = (e: ClipboardEvent) => {
    const plain = plainPaste.current;
    plainPaste.current = false;
    if (sending) return;
    const ta = field.current;
    const host = store.host;
    const here = () => visible.current === conv && field.current === ta;
    // The paste goes where the person pasted: a native read can resolve
    // later, so the text and selection are taken now, and an edit made
    // meanwhile cancels it with a notice rather than replacing other text.
    const pastedInto = readDraft(latest().text).text;
    const from = ta?.selectionStart ?? 0, to = ta?.selectionEnd ?? 0;
    const insertText = (s: string) => {
      if (!here() || !ta) return;
      const value = readDraft(latest().text).text;
      if (value !== pastedInto) { setNotice({ conv, text: "The text changed while pasting. Paste again." }); return; }
      edit(value.slice(0, from) + s + value.slice(to), from + s.length);
    };
    if (pasteTable(e, insertText, plain)) return;
    // A box that takes no files still recovers clipboard text (WPS cells).
    void pastePictures(e, (list) => { if (here()) addFiles(list, true); }, {
      files: filesAllowed,
      clipboardImage: host.clipboardImage ? () => host.clipboardImage!() : undefined,
      clipboardText: host.clipboardText ? () => host.clipboardText!() : undefined,
      insertText,
      error: (text) => { if (here()) setNotice({ conv, text }); },
      plain,
    });
  };

  // ---- sending
  async function send(retry?: { id: string; c: string; d: Draft; to: Target; here?: T.DMThread; device?: T.Thread; fanout?: boolean; group?: string; at?: string; followup?: ComposerFollowup; preview?: SendPreview; previewWait?: Promise<SendPreview | undefined>; body?: string }, picked?: MediaItem) {
    if (!retry && target.kind === "readonly") { setNotice({ conv, text: target.note }); return; }
    if (!retry && ((!dm && !thread) || !(picked ? instantPick && latest().text === mediaText(picked) : ready))) return;
    if (store.host.platform === "android") { if (!retry) await sendAndroid(); return; }
    if (!retry && dm) {
      const captured = latest();
      const pids = selectedPIDs;
      if (pids.length > 1) {
        const topic = captured.newTopic ? sendID() : captured.topic, group = sendID();
        // Each target owns a stable request ID, preview, staged files and retry.
        let plans;
        try { plans = pids.map((pid, index) => {
          const a = dm.agents?.find(x => x.pid === pid);
          const p = participants(dm, overview, names).find(x => x.pid === pid);
          const to: Target = {kind:"agent",pid,name:p?.name || "Unavailable agent",seed:p?.seed || pid,canAsk:!!a?.can_ask && scopeMatches(a, captured.newTopic ? "__new__" : captured.topic || ""),why:a?.state_text};
          const d = {...captured, agent:pid, topic, newTopic:false, files:(captured.files || []).map(f => ({...f,staged:index === 0 ? f.staged : undefined,url:undefined}))};
          return {id:sendID(),c:conv,d,to,here:dm,fanout:true,group,followup:selectedFollowup(pid,captured)} as NonNullable<Parameters<typeof send>[0]>;
        }); } catch(e) { setNotice({conv,text:errorText(e)}); return; }
        // One lookup, taken once the plans stand; each request stages its own copy.
        const previewWait = takePreview(readDraft(captured.text).text, captured.files || []);
        plans.forEach((plan, index) => { plan.previewWait = previewWait?.then(p => p && (index === 0 ? p : { file: p.file })); });
        // Each non-followup target's original is prepared against one shared clear revision.
        const retainPlans = plans.filter(p => !p.followup);
        const original = retainPlans.length ? store.captureOriginalDraft(conv, captured) : undefined;
        try {
          if (!original) clearSent(conv, captured, captured.files || []);
          else {
            const kept = clearSent(conv, captured, captured.files || [], retainPlans.map(({ id, d }) => ({ id, original: { ...original, draft: { ...original.draft, agent: d.agent } } }))) as ReturnType<typeof store.clearSendDrafts>;
            retainPlans.forEach(({ id }, i) => store.sends.rememberDraft(id, conv, kept[i]));
          }
        } catch(e) { setNotice({conv,text:errorText(e)}); return; }
        if (captured.newTopic) store.setDraft(conv, { ...store.draft(conv), newTopic: false, topic });
        await Promise.all(plans.map(plan => send(plan)));
        releaseFiles(captured.files || []);
        return;
      }
    }
    let { c, d: captured, to, here, device } = retry || { c: conv, d: latest(), to: target, here: dm, device: thread };
    let followup: ComposerFollowup | undefined;
    try { followup = retry ? retry.followup : selectedTargetFollowup(to,captured); }
    catch(e) {
      if((e as Error).name!=="ComposerRecovery"||!device||retry){setNotice({conv:c,text:errorText(e)});return;}
      const selected=store.get().open,agent=threadAgentID(device),peer=device.peer,pin=threadAgentKey(device).pinned;
      try { const fresh=await store.api.thread(device.id);
        if(!store.isActive()||store.get().open!==selected||fresh.peer!==peer||threadAgentKey(fresh).pinned!==pin||threadAgentID(fresh)!==agent)throw Error("The selected chat, agent or host key changed. Refresh and choose the destination again; your text and files are kept.");
        followup=currentDirectComposerFollowup(fresh,{...followupContext,thread:fresh},captured.replyTo);device=fresh;
      }catch(error){setNotice({conv:c,text:errorText(error),refresh:true});return;}
    }
    if(device&&to.kind==="device"&&to.ask&&!threadAgentID(device)&&!followup){setNotice({conv:c,text:"This earlier conversation has no concrete agent binding. Choose a configured agent in Agents to start new work. Your text and files are kept."});return;}
    // Allocate the optional topic before yielding so a second send keeps it.
    const d = here && captured.newTopic ? { ...captured, topic: captured.topic && retry ? captured.topic : sendID() } : captured;
    const id = retry?.id || sendID(), group = retry?.group, selectedView = store.get().open;
    const retain = !retry && !!here && (to.kind === "conversation" || to.kind === "agent") && !followup;
    const original = retain ? store.captureOriginalDraft(c,captured) : undefined;
    let recovery = original;
    // A retry names the exact words to send again (see its Retry below).
    let body = retry?.body ?? withQuote(d, sentText(readDraft(d.text)), here, to.kind !== "answer");
    const sent = d.files || [];
    const progress = (s: string) => setBusy((b) => ({ ...b, [c]: s }));
    const title = here ? (here.kind === "group" ? here.title || "the group" : personName(here.peer)) : to.kind === "device" ? to.name : "that chat";
    if (to.kind === "none" || to.kind === "readonly") return;
    const at = retry?.at || new Date().toISOString(); // a retry keeps the place the message took
    // The draft this send left: a refusal restores its draft only over that
    // exact draft, never over anything chosen since (a newer reply or quote
    // selection, even if the later quote was canceled).
    const quoted = !!draftQuote(d);
    let cleared: string | undefined, clearedRevision: string | undefined;
    try {
      if (store.isActive() && !retry) {
        recovery = clearSent(c, d, sent, retain ? {id,original} : undefined) as ReturnType<typeof store.captureOriginalDraft>;
        if (d.newTopic) store.setDraft(c, { ...store.draft(c), newTopic: false, ...(here ? { topic: d.topic } : {}) },false,true);
        const after = store.get().drafts[c] ?? EMPTY;
        cleared = draftShape(after);
        if (quoted) clearedRevision = store.captureOriginalDraft(c, after)?.revision;
      }
    } catch(e){setNotice({conv:c,text:errorText(e)});return;}
    // Taken now, so the bound counts from Send; the retry below keeps what
    // this send settled on (the same preview bytes, or none).
    const previewWait = retry ? retry.previewWait : here && to.kind !== "answer" ? takePreview(body, sent) : undefined;
    let preview = retry?.preview;
    // submitted: the exact words handed to the host (an edit made while the
    // files staged included); certain: it was refused for certain, or never submitted.
    let submitted: string | undefined, certain = false;
    store.sends.begin(c, { id, ...(here ? { lid: id, origin: "ui", send_group: group, send_group_author: store.get().overview?.me.fingerprint, pid: to.kind === "agent" ? to.pid : "" } : { author: { label: "You", about: "" }, to: device?.peer }),
      // An ask in a topic it may be starting still goes before what follows there.
      _ask: to.kind === "agent" && !followup && (!d.topic || !!here?.topics?.some(t => t.id === d.topic)),
      _topic: !!d.newTopic, topic: d.topic, dir: "out", from: store.get().overview?.me.address || "", kind: followup?.kind || (to.kind === "answer" ? "answer" : here && to.kind !== "agent" || to.kind === "device" && !to.ask ? "message" : "question"), body, at,
      reply_to: d.replyTo, quote: d.replyTo, attachments: sent.map(f => ({ name: f.name, size: f.size, openable: false })), files: sent.map(f => ({ name: f.name, size: f.size, openable: false })),
      // A chat message's pictures show from their own bytes at once (local-previews.ts).
      ...(here && sent.length ? { _files: sent.map(f => f.file) } : {}) },
      () => {
        // A refused send retries with its latest words: an edit made to it
        // since is sent in place of the original. One whose answer was lost
        // may already be stored: it is sent again exactly as it was.
        const change = certain ? store.localChange?.(id) : undefined;
        const edited = change?.action === "edit" && change.status === "failed" && typeof change.control.text === "string" ? change.control.text : undefined;
        if (edited !== undefined) store.discardFailedEdit?.(change!.control);
        store.sends.remove(id);
        void send({ id, c, d, to, here, device, fanout:retry?.fanout, group, at, followup, preview, body: edited ?? submitted ?? retry?.body });
      },
      recovery);
    setNotice(null);
    typing.stop();
    try {
      await store.sends.ready(id); // previous turn reaches durable storage before this one is prepared
      if (previewWait) preview = await previewWait; // never rejects; bounded from Send
      // Each file is handed to this computer's AgentNet once; a retry after a
      // failure hands over only the rest. (In a browser device the engine
      // takes the file itself in place of an id.)
      // Files are handed over together, in their order (each keeps its stage).
      if (sent.some(f => !f.staged)) progress(sent.length > 1 ? "Preparing " + sent.length + " files…" : "Preparing the file…");
      // If one fails, every other is waited for (none finishes unseen), and
      // those staged now are discarded and forgotten, so none holds one of
      // the host's bounded stage slots; a retry stages them again. Stages
      // kept from an earlier attempt stay with their files.
      const kept = sent.map(f => !!f.staged);
      const staging = await Promise.allSettled(sent.map(async f => {
        if (f.staged) return f.staged;
        const id = await store.api.stage(f.file);
        f.staged = id;
        if (typeof id === "string") keepStaged(c, f.key, id);
        return id;
      }));
      const stageFailure = staging.find((r): r is PromiseRejectedResult => r.status === "rejected");
      if (stageFailure) {
        const fresh = sent.filter((f, i) => !kept[i] && staging[i].status === "fulfilled");
        const unused = fresh.map(f => f.staged).filter((value): value is string => typeof value === "string");
        for (const f of fresh) f.staged = undefined;
        if (fresh.length) forgetStaged(c, fresh);
        if (unused.length) await store.api.discard(unused).catch(() => {});
        throw stageFailure.reason;
      }
      const ids: unknown[] = staging.map(r => (r as PromiseFulfilledResult<unknown>).value);
      // An explicit retry uses the same bytes as its first request. The
      // daemon may have consumed the stage even when its reply was lost.
      if (preview && !preview.stage) preview.stage = await store.api.stage(preview.file);
      progress(sent.length ? "Sending…" : "");
      const fileIds = ids.length ? (ids as string[]) : undefined;
      if (followup && (!store.isActive() || store.get().open !== selectedView || store.get().pending)) {
        const unused = ids.filter((value): value is string => typeof value === "string");
        if (unused.length) await store.api.discard(unused).catch(() => {});
        for (const f of sent) f.staged = undefined;
        forgetStaged(c, sent);
        throw Error("The chat changed before steering was submitted. The original text and files are kept for an explicit retry.");
      }
      if (d.replyTo && !messageOf(d.replyTo, words, here, device)) throw Error("The message you were replying to is unavailable. Choose another message or cancel the reply.");
      // A reply chosen while its message was sending names its lid; once that
      // message is stored, the reply names its stored id (messageOf().id).
      const reply = d.replyTo && messageOf(d.replyTo, words, (store.get().views?.[c] as T.DMThread | undefined) || here, device)?.id || d.replyTo;
      let r: T.Sent | undefined;
      // An edit or deletion made while its files staged (store.changeMessage)
      // applies now, before anything is submitted: nothing awaits between this
      // and the request, so the original never reaches anyone first.
      const intent = store.sends.submit?.(id);
      if (intent?.action === "delete") {
        const unused = ids.filter((value): value is string => typeof value === "string");
        if (typeof preview?.stage === "string") unused.push(preview.stage);
        if (unused.length) void store.api.discard(unused).catch(() => {});
        for (const f of sent) f.staged = undefined;
        forgetStaged(c, sent); releaseFiles(sent);
        store.sends.withdraw?.(id);
        return;
      }
      if (intent?.action === "edit" && typeof intent.text === "string") {
        body = intent.text;
        // The link preview was taken from the earlier words.
        if (typeof preview?.stage === "string") void store.api.discard([preview.stage]).catch(() => {});
        preview = undefined;
      }
      submitted = body;
      const previewStage = preview?.stage as string | undefined, since = store.changeSeq;
      if (preview) preview.stage = undefined; // a send consumes the local stage
      try {
        if (to.kind === "answer") announce((await store.api.act({ do: "reply", id: to.id, send_id: id, body })).note || "Answer sent.");
        else if (followup) {
          const result = await store.host.api<{note:string}>("/api/request/followup", {id,conv:here ? c : "",ref:followup.ref,attempt:followup.attempt,body,quote:draftQuote(d) ? d.replyTo : undefined,files:fileIds,preview_file:previewStage});
          announce(result.note);
          r = {id,lid:id,state:"queued"};
        }
        else if (to.kind === "agent") r = await store.api.askAgent({ id, send_group: group, pid: to.pid, kind: "question", body, topic:d.topic, reply_to: reply, files: fileIds, preview_file: previewStage });
        else if (device) {
          const last = (device.messages || []).at(-1);
          // A new topic starts a separate conversation with this agent; otherwise the thread continues.
          r = await store.api.send({ id, to: threadAgentHost(device), agent_id: to.kind === "device" && to.ask ? threadAgentID(device) : undefined, kind: to.kind === "device" && !to.ask ? "message" : "question", body, reply_to: d.newTopic ? undefined : last?.id, quote:reply, files: fileIds });
          // Keep the preview in the visible conversation throughout saving;
          // once the new topic exists its loaded view takes over the same id.
          if (d.newTopic) store.sends.move(id, id);
          else if ((last as (T.Message & { _topic?: boolean }) | undefined)?._topic) store.sends.move(id, last!.id);
          if (d.newTopic && r && store.isActive()) { store.setDraft(c, { ...(store.get().drafts[c] ?? EMPTY), newTopic: false }); void store.open({ kind: "thread", id: r.id }); }
        } else {
          r = await store.api.sendDM({ id, conv: c, topic:d.topic,body, reply_to: reply, quote:reply, files: fileIds,
            preview_file: previewStage, ...(here && guestAuthor(here, d.topic || "") ? { pid: guestAuthor(here, d.topic || "")!.pid } : {}) });
        }
      } finally {
        for (const f of sent) f.staged = undefined;
        forgetStaged(c, sent); // a send takes the files it names, sent or refused
      }
      store.sends.finish(id, r);
      releaseFiles(sent);

      if (!r) { /* answered: the request's own card shows what happened */ }
      else if (followup) store.toast(followup.attempt === 0 ? "Reply queued in the original request context." : "Steering sent. Waiting for native acceptance on the current work.");
      else if (r.state === "waiting") store.toast("Kept here, not sent yet: " + (r.detail || "they can’t receive messages right now."));
      else if (r.state === "receiver_waiting" && r.detail) store.toast(r.detail);
      // Skip refetch only when a sequenced SSE event after Send already merged this row.
      const covered = store.changeSeq > 0 && store.changeSeq !== since && !store.sends.has(id);
      void store.refetch(false, covered ? store.changeSeq : undefined);
    } catch (e) {
      if (!store.sends.has(id)) return; // a pushed durable turn already proves this save
      // Only an answer refusing it is definite. No answer may mean it was kept:
      // the row stays with a retry under the same id, never a second draft.
      const status = (e as { status?: unknown }).status;
      const definite = typeof status === "number" && status < 500;
      // Nothing submitted (its files failed to stage) was certainly not sent.
      certain = definite || submitted === undefined;
      if (!store.isActive()) { store.sends.fail(id, errorText(e), !definite); return; }
      const current = store.get().drafts[c] ?? EMPTY;
      // An edit or deletion made while it was sending (store.changeMessage):
      // a deleted unsent message is simply gone; an edited one comes back edited.
      const change = store.localChange?.(id);
      const withdrawn = certain && change?.action === "delete";
      const restored = !withdrawn && definite && !followup && !retry?.fanout && !current.text && !(current.files || []).length && cleared !== undefined && draftShape(current) === cleared &&
        (!quoted || clearedRevision !== undefined && store.captureOriginalDraft(c, current)?.revision === clearedRevision);
      if (restored) { store.setDraft(c, { ...d, ...(change?.action === "edit" && typeof change.control.text === "string" ? { text: replyText(change.control.text) } : {}), files: sent }); store.sends.remove(id); }
      else if (withdrawn) { if (store.sends.withdraw) store.sends.withdraw(id); else store.sends.remove(id); }
      else store.sends.fail(id, errorText(e), !definite);
      const why = errorText(e).replace(/\.?$/, ".");
      if (withdrawn) { /* deleted here before it was sent: nothing to restore */ }
      else if (visible.current === c) setNotice({ conv: c, text: (definite ? "Not sent: " : "Not confirmed: ") + why + (restored ? " Your text and files are restored." : followup ? " The exact steering request and files are kept above. Check the original work before retrying." : current.text || (current.files || []).length ? " Your newer draft is kept. Retry the failed message above." : " It’s kept above. Retry it there.") });
      else store.toast("Not sent to " + title + ": " + why + " It’s kept in that chat.", "error");
    } finally {
      setBusy(({ [c]: _, ...rest }) => rest);
    }
  }

  // Android freezes the complete native request journal before clearing any
  // draft. Recovery retries these payloads explicitly; it never recreates IDs.
  async function sendAndroid() {
    if (androidPreparing.current.has(conv)) return;
    const c = conv, captured = {...latest(),files:latest().files?.map(f=>({...f}))}, here = dm, selectedView = store.get().open;
    const original = here && (target.kind === "conversation" || target.kind === "agent") ? store.captureOriginalDraft(c,captured) : undefined;
    let journaled:string[]=[];
    let device = thread;
    const host = store.host, workspace = host.workspace.id;
    const body = withQuote(captured, sentText(readDraft(captured.text)), here, target.kind !== "answer");
    const pids = here ? selectedPIDs : [];
    const topic = here && captured.newTopic ? sendID() : captured.topic;
    const group = pids.length > 1 ? sendID() : undefined;
    const destinations: Target[] = pids.length > 1 ? pids.map(pid => {
      const a = here!.agents?.find(x => x.pid === pid);
      const person = participants(here!, overview, names).find(x => x.pid === pid);
      return {kind:"agent",pid,name:person?.name || "Unavailable agent",seed:person?.seed || pid,
        canAsk:!!a?.can_ask && scopeMatches(a, captured.newTopic ? "__new__" : captured.topic || ""),why:a?.state_text};
    }) : [target];
    if (destinations.every(to => to.kind === "none" || to.kind === "readonly")) return;
    // A link's preview never holds the send (as on desktop): taken now, before
    // the draft clears, it joins the journaled requests once ready (at most
    // sendPreviewBound after Send) and before any of them is submitted.
    const previewWait = here && target.kind !== "answer" ? takePreview(body, captured.files || []) : undefined;
    const sent = captured.files || [];
    const plans: {entry: JournalEntry; to: Target; followup?: ComposerFollowup}[] = [];
    const edited = new Set<string>(); // never send a preview of superseded text
    let amendmentError: Error | undefined; // only a single ordinary message can be edited
    androidPreparing.current.add(c);
    setBusy(b=>({...b,[c]:"Preparing send…"}));
    // The _local Sending… rows (with their pictures) show at once, before any
    // file is staged; the draft stays until the exact requests are journaled.
    const shown: string[] = [];
    const preview = (entry: JournalEntry, to: Target) => {
      const followup = plans.find(p=>p.entry.id===entry.id)?.followup;
      store.sends.begin(c,{id:entry.id,...(here?{lid:entry.id,origin:"ui",send_group:group,
        send_group_author:overview?.me.fingerprint,pid:to.kind === "agent" ? to.pid : ""}:{author:{label:"You",about:""},to:device?.peer}),
        _topic:!!captured.newTopic,topic,dir:"out",from:overview?.me.address || "",
        kind:followup?.kind || (to.kind === "answer" ? "answer" : to.kind === "agent" || (to.kind === "device" && to.ask) ? "question" : "message"),
        body,at:entry.createdAt,reply_to:captured.replyTo,quote:captured.replyTo,
        attachments:sent.map(f=>({name:f.name,size:f.size,openable:false})),files:sent.map(f=>({name:f.name,size:f.size,openable:false})),
        ...(here && sent.length ? {_files:sent.map(f=>f.file)} : {})});
      shown.push(entry.id);
    };
    try {
      for (const to of destinations) {
        let followup:ComposerFollowup|undefined;
        try{followup=selectedTargetFollowup(to,captured);}catch(e){
          if((e as Error).name!=="ComposerRecovery"||!device)throw e;
          const agent=threadAgentID(device),peer=device.peer,pin=threadAgentKey(device).pinned,fresh=await store.api.thread(device.id);
          if(!store.isActive()||store.get().open!==selectedView||fresh.peer!==peer||threadAgentKey(fresh).pinned!==pin||threadAgentID(fresh)!==agent)throw Error("The selected chat, agent or host key changed. Refresh and choose the destination again; your text and files are kept.");
          followup=currentDirectComposerFollowup(fresh,{...followupContext,thread:fresh},captured.replyTo);device=fresh;
        }
        if(device&&to.kind==="device"&&to.ask&&!threadAgentID(device)&&!followup)throw Error("This earlier conversation has no concrete agent binding. Choose a configured agent in Agents to start new work. Your text and files are kept.");
        if (captured.replyTo && !messageOf(captured.replyTo, words, here, device)) throw Error("The message you were replying to is unavailable. Choose another message or cancel the reply.");
        const id = sendID(), reply = captured.replyTo && messageOf(captured.replyTo, words, (store.get().views?.[c] as T.DMThread | undefined) || here, device)?.id || captured.replyTo;
        let endpoint: JournalEntry["endpoint"], request: Record<string,unknown>;
        if (to.kind === "answer") {endpoint="/api/act";request={do:"reply",id:to.id,send_id:id,body};}
        else if (followup) {endpoint="/api/request/followup";request={id,conv:here ? c : "",ref:followup.ref,attempt:followup.attempt,body,quote:draftQuote(captured) ? captured.replyTo : undefined};}
        else if (to.kind === "agent") {endpoint="/api/dm/agent/ask";request={id,send_group:group,pid:to.pid,kind:"question",body,topic,reply_to:reply};}
        else if (device) {const last=(device.messages || []).at(-1);endpoint="/api/send";request={id,to:threadAgentHost(device),
          agent_id:to.kind === "device" && to.ask ? threadAgentID(device) : undefined,
          kind:to.kind === "device" && !to.ask ? "message" : "question",body,
          reply_to:captured.newTopic ? undefined : last?.id,quote:reply};}
        else {endpoint="/api/dm/send";request={id,conv:c,topic,body,reply_to:reply,quote:reply,
          ...(here && guestAuthor(here, topic || "") ? {pid:guestAuthor(here, topic || "")!.pid} : {})};}
        plans.push({to,followup,entry:{id,conversation:c,endpoint,request,createdAt:new Date().toISOString()}});
      }
      if (store.isActive()) for (const plan of plans) preview(plan.entry, plan.to);
      // Every file of every request is staged together, in order; the first
      // request reuses a stage kept from an earlier attempt.
      if (sent.length) setBusy(b => ({...b,[c]:"Preparing files…"}));
      // If one fails, every other is waited for (none finishes unseen); the
      // other targets' copies are discarded, while the first request's stages
      // stay with the kept draft for the next attempt.
      const staging = await Promise.allSettled(plans.map((_, index) => Promise.allSettled(sent.map(async f => {
        const id = index === 0 && typeof f.staged === "string" ? f.staged : await store.api.stage(f.file);
        if (typeof id !== "string") throw new Error("The native file stage is unavailable.");
        if (index === 0) {f.staged=id;keepStaged(c,f.key,id);}
        return id;
      }))));
      const results = staging.map(r => r.status === "fulfilled" ? r.value : []);
      const stageFailure = results.flat().find((r): r is PromiseRejectedResult => r.status === "rejected");
      if (stageFailure) {
        const unused = results.slice(1).flat().flatMap(r => r.status === "fulfilled" ? [r.value] : []);
        if (unused.length) await store.api.discard(unused).catch(() => {});
        throw stageFailure.reason;
      }
      const staged = results.map(list => list.map(r => (r as PromiseFulfilledResult<string>).value));
      // JSON removes optional undefined fields and captures no File objects.
      plans.forEach((p, index) => { p.entry.request = JSON.parse(JSON.stringify(p.entry.endpoint === "/api/act" ? p.entry.request : {...p.entry.request, files: staged[index].length ? staged[index] : undefined})); });
      if (plans.some(p => p.followup) && (!store.isActive() || store.get().open !== selectedView || store.get().pending)) {
        const unused = staged.flat();
        if (unused.length) await store.api.discard(unused).catch(() => {});
        for (const f of sent) f.staged = undefined;
        forgetStaged(c, sent);
        throw Error("The chat changed before steering was submitted. Your original draft is kept.");
      }
      // An edit or deletion made while the files staged (store.changeMessage)
      // applies before the journal holds the request: nothing awaits between
      // here and saveBatch, so the original words are never recorded or sent.
      const withdrawn = new Set<string>();
      plans.forEach((p, index) => {
        if (!store.sends.has(p.entry.id)) return;
        const intent = p.entry.endpoint !== "/api/dm/send" ? store.sends.submit(p.entry.id) :
          store.sends.waiting(p.entry.id, change => {
            try {
              const unused = amendWaiting(savedStorage(), workspace, p.entry, change);
              edited.add(p.entry.id);
              amendmentError = undefined;
              if (unused.length) void store.api.discard(unused).catch(() => {});
            } catch (e) {
              // Never post the superseded words if the journal refused an edit.
              amendmentError = Error("Send stopped. Could not update the saved message: " + errorText(e));
              throw amendmentError;
            }
          });
        if (intent?.action === "delete") {
          withdrawn.add(p.entry.id);
          const unused = index === 0 ? [] : staged[index]; // the first request's stages go with its draft below
          if (unused.length) void store.api.discard(unused).catch(() => {});
        } else if (intent?.action === "edit" && typeof intent.text === "string" && p.entry.endpoint !== "/api/act") {
          p.entry.request = { ...p.entry.request, body: intent.text };
          edited.add(p.entry.id);
        }
      });
      if (withdrawn.size) {
        for (const id of withdrawn) store.sends.withdraw?.(id);
        plans.splice(0, plans.length, ...plans.filter(p => !withdrawn.has(p.entry.id)));
        if (!plans.length) {
          // Deleted before it was submitted: its words and files leave the
          // composer as if sent, and its stages are freed.
          const unused = staged[0] || [];
          if (unused.length) void store.api.discard(unused).catch(() => {});
          for (const f of sent) f.staged = undefined;
          if (store.isActive()) { forgetStaged(c, sent); clearSent(c, captured, sent); }
          releaseFiles(sent);
          setBusy(({[c]:_,...rest})=>rest); androidPreparing.current.delete(c);
          return;
        }
      }
      journaled=saveBatch(savedStorage(),workspace,plans.map(p=>p.entry));
      if (store.isActive()) {
        const retainPlans = plans.filter(p => !p.followup && (p.entry.endpoint === "/api/dm/send" || p.entry.endpoint === "/api/dm/agent/ask"));
        if (retainPlans.length && original) {
          const kept = clearSent(c, captured, sent, retainPlans.map(({ entry, to }) => ({ id: entry.id, original: to.kind === "agent" ? { ...original, draft: { ...original.draft, agent: to.pid } } : original }))) as ReturnType<typeof store.clearSendDrafts>;
          retainPlans.forEach(({ entry }, i) => { if (kept[i]) store.sends.rememberDraft(entry.id, c, kept[i]); });
        } else clearSent(c, captured, sent);
        if (captured.newTopic) store.setDraft(c,{...store.draft(c),newTopic:false,...(here?{topic}:{})},false,true);
      }
    } catch(e) {
      // No submit call has started. Roll back only these unsubmitted records;
      // if storage refuses that too, the exact records and active draft remain.
      for(const id of journaled){try{acknowledge(savedStorage(),workspace,id);}catch{/* never hide or replace the retained request */}}
      // Nothing was submitted: its preview rows go; the draft was never cleared.
      // An edit made meanwhile keeps its words: over the exact unchanged
      // draft they replace it; over a newer draft the row stays, failed, with
      // its edit to see (Edit again / Discard edit). A deletion is simply gone.
      const current = store.get().drafts[c] ?? EMPTY;
      for (const id of shown) {
        const change = store.localChange?.(id);
        if (change?.action === "delete" && store.sends.withdraw) { store.sends.withdraw(id); continue; }
        if (change?.action === "edit" && typeof change.control.text === "string") {
          if (store.isActive() && draftShape(current) === draftShape(captured)) store.setDraft(c, { ...current, text: replyText(change.control.text) });
          else { store.sends.fail(id, errorText(e)); continue; }
        }
        store.sends.remove(id);
      }
      void previewWait?.then(p => { if (typeof p?.stage === "string") void store.api.discard([p.stage]).catch(() => {}); });
      setNotice({conv:c,text:"Send was not submitted. Your draft is kept: "+errorText(e),refresh:(e as Error).name==="ComposerRecovery"});
      setBusy(({[c]:_,...rest})=>rest);androidPreparing.current.delete(c);return;
    }
    // Once journaled, independent chat turns free the composer. Answers,
    // steering and device turns still depend on the previous native result.
    const early = plans.every(p => !p.followup && (p.entry.endpoint === "/api/dm/send" || p.entry.endpoint === "/api/dm/agent/ask"));
    const turn = store.sends.ready(plans[0].entry.id); // one gate: a fan-out's targets still go together
    if (early) {setBusy(({[c]:_,...rest})=>rest);androidPreparing.current.delete(c);}
    else setBusy(b=>({...b,[c]:"Submitting…"}));
    setNotice(null);typing.stop();
    const submit = async (entry: JournalEntry): Promise<void> => {
      let result: T.Sent & {note?:string};
      const since = store.changeSeq;
      try {
        if (entry.endpoint === "/api/dm/send") {
          if (amendmentError) throw amendmentError;
          if (store.sends.submit(entry.id)?.action === "delete") {
            store.sends.withdraw(entry.id);
            return;
          }
        }
        result = await host.api<T.Sent & {note?:string}>(entry.endpoint,entry.request);
      } catch(e) {
        const why=errorText(e);
        try {recordFailure(savedStorage(),workspace,entry.id,why);} catch(_) { /* original exact request stays retained */ }
        // The native write may have committed before its response was lost.
        // Retire only our local preview; the exact journal offers explicit retry.
        store.sends.remove(entry.id);
        store.toast("Send not confirmed. Saved on this phone; open Saved messages at the top to retry.","error");
        return;
      }
      // The successful native result proves admission. Presentation/storage
      // failures after this point must never relabel the request as failed.
      try {acknowledge(savedStorage(),workspace,entry.id);} catch(e) {
        store.toast("Saved by AgentNet, but the recovery record could not be cleared: "+errorText(e),"error");
      }
      try {
        if (entry.endpoint === "/api/act" || entry.endpoint === "/api/request/followup") {store.sends.finish(entry.id,undefined);announce(result.note || (entry.endpoint === "/api/request/followup" ? "Steering sent; waiting for native acceptance." : "Reply sent."));}
        else {store.sends.finish(entry.id,result);
          if (device && captured.newTopic && store.isActive()) void store.open({kind:"thread",id:result.id}).catch(e=>store.toast("Saved by AgentNet; could not open the conversation: "+errorText(e),"error"));
        }
        // As on desktop: skip the read only when a sequenced event since Send already merged this row.
        const covered = store.changeSeq > 0 && store.changeSeq !== since && !store.sends.has(entry.id);
        void store.refetch(false, covered ? store.changeSeq : undefined);
      } catch(e) {
        store.toast("Saved by AgentNet; could not update the view: "+errorText(e),"error");
      }
    };
    // Its _local Sending… row has shown since Send; only the native result
    // finishes its delivery state.
    const found = previewWait ? await previewWait : undefined;
    if (found) {
      // Each target gets its own staged copy. If any copy or the journal write
      // fails, the requests go as journaled, without the preview.
      const carriers = plans.filter(p => p.entry.endpoint !== "/api/act" && p.entry.endpoint !== "/api/send" && !edited.has(p.entry.id));
      const made: string[] = typeof found.stage === "string" ? [found.stage] : [];
      try {
        const stages: Record<string,string> = {};
        for (const [index, p] of carriers.entries()) {
          const staged = index === 0 && made.length ? made[0] : await store.api.stage(found.file);
          if (typeof staged !== "string") throw Error("The native file stage is unavailable.");
          if (!made.includes(staged)) made.push(staged);
          stages[p.entry.id] = staged;
        }
        // The message may have changed while its preview was staging.
        const current = carriers.filter(p => !edited.has(p.entry.id));
        for (const id of edited) delete stages[id];
        if (current.length) attachPreviews(savedStorage(), workspace, stages);
        for (const p of current) p.entry.request.preview_file = stages[p.entry.id];
        made.splice(0, made.length, ...made.filter(stage => !Object.values(stages).includes(stage)));
      } catch { /* sent as journaled */ }
      if (made.length) void store.api.discard(made).catch(() => {});
    }
    await turn;
    await Promise.all(plans.map(p=>submit(p.entry)));
    // Each request retains its original stage IDs even after failure. A missing
    // stage is a visible retry refusal, never a newly staged replacement intent.
    for (const f of sent) f.staged=undefined;
    forgetStaged(c,sent);releaseFiles(sent);
    if (!early) {androidPreparing.current.delete(c);setBusy(({[c]:_,...rest})=>rest);}
  }

  function keepStaged(c: string, key: string, id: string) {
    const d = store.get().drafts[c];
    if (d?.files) store.setDraft(c, { ...d, files: d.files.map((f) => (f.key === key ? { ...f, staged: id } : f)) },false,true);
  }
  function forgetStaged(c: string, list: StagedFile[]) {
    if (!store.isActive()) return;
    const d = store.get().drafts[c], keys = new Set(list.map((f) => f.key));
    if (d?.files?.some(f=>keys.has(f.key)&&f.staged!==undefined)) store.setDraft(c, { ...d, files: d.files.map((f) => (keys.has(f.key) ? { ...f, staged: undefined } : f)) },false,true);
  }
  // clearSent removes from a conversation's draft exactly what was sent:
  // text typed meanwhile, or files added meanwhile, stay.
  function clearSent(c: string, d: Draft, list: StagedFile[], retained?: {id:string;original:ReturnType<typeof store.captureOriginalDraft>} | {id:string;original:ReturnType<typeof store.captureOriginalDraft>}[]) {
    const cur = store.get().drafts[c] ?? EMPTY, keys = new Set(list.map((f) => f.key));
    const next: Draft = { ...cur, files: (cur.files || []).filter((f) => !keys.has(f.key)) };
    if (cur.text === d.text) {
      next.text = "";
      if (cur.agent === d.agent) next.agent = undefined;
    }
    // A newer selection on the same message is a newer draft: it stays.
    if (cur.replyTo === d.replyTo && sameQuote(cur, d)) { next.replyTo = undefined; next.quote = undefined; }
    if (Array.isArray(retained)) return store.clearSendDrafts(c, retained, next);
    if (retained) return store.clearSendDraft(c, retained.id, retained.original, next);
    store.setDraft(c, next);
  }

  // ---- keys
  function keys(e: KeyboardEvent<HTMLTextAreaElement>) {
    plainPaste.current = (e.ctrlKey || e.metaKey) && e.shiftKey && !e.altKey && (e.code === "KeyV" || e.key.toLowerCase() === "v");
    if (!sending && formatting.key(e)) return;
    if (dm && !closed && !sending && e.code === "Digit2" && (e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && !e.nativeEvent.isComposing && e.nativeEvent.keyCode !== 229) {
      e.preventDefault();
      openMentions();
      return;
    }
    if (open) {
      if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); setDismissed(trig!.start); setMentionRange(null); return; }
      if (offered.length && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
        e.preventDefault();
        setActive((i) => (i + (e.key === "ArrowDown" ? 1 : -1) + offered.length) % offered.length);
        return;
      }
      if (offered.length && ((e.key === "Enter" && !e.ctrlKey && !e.metaKey && !e.shiftKey) || e.key === "Tab")) {
        e.preventDefault();
        pick(offered[Math.min(active, offered.length - 1)]);
        return;
      }
    }
    if (e.key === "Escape" && (draft.replyTo || draft.newTopic)) {
      e.preventDefault(); e.stopPropagation();
      store.setDraft(conv, { ...latest(), replyTo: undefined, quote: undefined, newTopic: false });
      return;
    }
    // Backspace right after a mention takes the whole mention away.
    if (e.key === "Backspace" && !e.altKey && !e.ctrlKey && !e.metaKey && e.currentTarget.selectionStart === e.currentTarget.selectionEnd) {
      const at = e.currentTarget.selectionStart, s = spans.find((x) => x.start + x.name.length + 1 === at);
      if (s) { e.preventDefault(); edit(text.slice(0, s.start) + text.slice(at), s.start); return; }
    }
    if (e.key === "Enter" && !e.nativeEvent.isComposing) {
      if (e.ctrlKey || e.metaKey || (wide && !e.shiftKey && !e.altKey)) { e.preventDefault(); void send(); }
    }
  }

  if (!dm && !thread) return null;

  // ---- what the composer says
  const replyMsg = draft.replyTo ? messageOf(draft.replyTo, words, dm, thread) : undefined;
  const placeholder = target.kind === "answer" ? (target.task ? "Write your reply" : "Write your answer")
    : target.kind === "readonly" ? "Read only: write in a chat"
    : target.kind === "device" && !target.ask ? "Message " + target.name
    : target.kind === "agent" || target.kind === "device" ? "Ask " + target.name
    : visitor ? "Type @ to ask an agent"
    : humanGuest ? "Message everyone here"
    : dm?.kind === "group" ? "Message " + (dm.title || "the group")
    : "Message " + personName(dm?.peer);
  const plainAgent = useMemo(() => (
    dm && !closed && target.kind === "conversation"
      ? plainAgentMention(text, spans, people, open && trig ? trig.start : -1)
      : null
  ), [dm, closed, target.kind, text, spans, people, open, trig?.start]);
  const soloRoom = dm?.kind === "group" && (dm.members?.length || 0) <= 1 && !(dm.guests || []).some(g => g.state === "active");
  const status: Status | null = notice?.conv === conv ? { text: notice.text, kind: "error" }
    : handled ? { text: "This request was handled meanwhile, so it can’t be answered here now. Cancel the reply to send something new.", kind: "error" }
    : files.some(file => file.nativeReading) ? { text: "Adding dropped files…", kind: "progress" }
    : limit ? { text: limit, kind: "error" }
    : sending && busy[conv] ? { text: busy[conv], kind: "progress" }
    : needsAgent ? { text: "You’re here because of your agent. Type @ to ask it something.", kind: "info" }
    : !plainAgent && droppedAgent?.conv === conv && droppedAgent.draftText === draft.text && target.kind === "conversation" && text.includes("@")
      ? { text: "@" + droppedAgent.name + " is no longer tagged — no agent will reply.", kind: "info" }
    : conn === "lost" || conn === "gone" ? { text: "You’re offline. What you send waits here and goes when you’re back online.", kind: "offline" }
    : null;
  const sendLabel = target.kind === "conversation" || target.kind === "none" || target.kind === "readonly" || (target.kind === "device" && !target.ask) ? "Send"
    : target.kind === "answer" ? (target.task ? "Send your reply" : "Send your answer")
    : "Ask " + target.name;
  const scheduleWhy = scheduleReason({supported:overview?.schedules,conv,ordinary:!!dm && (target.kind === "conversation" || target.kind === "agent"),
    frozen:!!closed,visitor,gone:gone && target.kind === "agent" ? target.name + " can’t be asked here now." + (target.why ? " " + target.why : "") : "",missing:missingReply || missingTopic,
    fileReason:limit});
  const showSchedule = (pane: SchedulePane) => { if (pane === "list") { setSchedulePane(null); store.showTab("outbox", "scheduled"); } else setSchedulePane(pane); };
  const scheduleDialogs = <ScheduleDialogs key={conv} pane={schedulePane} onPane={showSchedule} conv={conv} dm={dm} reason={scheduleWhy}
    capture={() => {const current=latest();return {draft:{...current,files:[...(current.files || [])]},asks:target.kind === "agent" ? selectedPIDs : [],body:withQuote(current,sentText(readDraft(current.text)),dm)};}} />;
  // Bring in lives in the conversation header; the paperclip attaches files
  // directly; Schedule is the phone's clock and the desktop Send menu.
  const fileWhy = filesAllowed ? "" : target.kind === "answer" ? "Files can’t go with an answer" : "Files can’t be sent here";
  const fileHint = filesAllowed && lim ? "Attach a file: up to " + lim.max_count + " at once, " + bytes(lim.max_file) + " each" : fileWhy;
  const openSchedule = () => showSchedule(text.trim() || media.length || files.length ? "create" : "list");
  const actions: MenuAction[] = [
    { label: "Schedule…", sub:scheduleWhy || undefined, disabled:!!scheduleWhy, icon:menuIcons.clock, tone:"bg-agent text-agent-ink", run:openSchedule },
  ];
  // A refused tool stays focusable and says why in the status line.
  const refuse = (why: string) => { setNotice({ conv, text: why.replace(/\.?$/, ".") }); };
  const inline = !wide || short; // the strip swaps into the tools row
  const toggleFormat = () => {
    if (inline) { setPhoneFormat(open => !open); return; }
    setDeskFormat(open => { try { localStorage.setItem(formatKey, open ? "closed" : "open"); } catch { /* this visit only */ } return !open; });
  };
  const formatOpen = inline ? phoneFormat : deskFormat;
  const formatId = "composer-format-" + (inline ? "row" : "desk");
  const strip = (className: string) => <FormatStrip id={formatId} selected={formatting.selected && !sending} run={formatting.run}
    shortcut={f => (mac ? "⌘" : "Ctrl+") + f.shortcut} className={className} />;

  // A changed identity: checked and trusted from here (on a computer).
  const manageStashes = closed && !savedReadOnly() && <Stashes key={conv} conv={conv} draft={draft} field={field}
    sending={sending} manageOnly restored={() => {}} />;
  if (closed && thread?.key.pending && !dm) return <div className="flex items-center"><TrustNotice thread={thread} />{manageStashes}</div>;
  if (closed) return (
    <><div className="flex items-start gap-3 border-t-[1.5px] border-outline bg-surface px-4 pt-3 pb-[max(12px,env(safe-area-inset-bottom))] lg:border-t lg:px-6 lg:py-4">
      <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-sunken text-muted"><IconLock size={20} aria-hidden="true" /></span>
      <div className="min-w-0 py-0.5">
        <p className="font-semibold">{closed.title}</p>
        {closed.detail && <p className="text-[14px] text-text-2">{closed.detail}</p>}
      </div>
      {manageStashes}
      {!dm?.frozen && !savedReadOnly() && <PlusMenu actions={actions.filter(a=>a.label === "Schedule…")} finalFocus={()=>!schedulePane} />}
    </div>{!dm?.frozen && !savedReadOnly() && scheduleDialogs}</>
  );

  return (
    <><form ref={form} onSubmit={(e: FormEvent) => { e.preventDefault(); void send(); }} {...watch} aria-label="Write a message" data-conv={conv} data-part="composer"
      className="relative bg-canvas px-2 pt-1.5 pb-[max(6px,env(safe-area-inset-bottom))] lg:px-6 lg:pt-3 lg:pb-4">
      {open && <MentionList id={listId} items={offered} active={active} query={trig?.query || ""} onPick={pick} onHover={setActive} />}
      <p className="sr-only" aria-live="polite">{said}</p>
      {/* What this message carries (reply, files, who it asks, recipients, status). In a short
          window it scrolls within a bounded height, so the draft and Send stay on screen. */}
      <div className="[@media(max-height:560px)]:max-h-[24dvh] [@media(max-height:560px)]:overflow-y-auto [@media(max-height:560px)]:overscroll-contain">
      {missingReply && <ReplyChip title="Reply unavailable" text="" note="Your draft is kept. Choose another message or cancel this reply." cancel="Cancel unavailable reply"
        onCancel={() => { write({ ...latest(), replyTo: undefined, quote: undefined }); focusField(); }} />}
      {missingTopic && <ReplyChip title="Topic unavailable" text="" note="Your draft is kept. Choose a topic above, or return to Main." cancel="Move draft to Main"
        onCancel={() => { write({ ...latest(), topic: undefined, newTopic: false, replyTo: undefined, quote: undefined }); focusField(); }} />}
      {replyMsg && (target.kind === "answer"
        ? <ReplyChip title={"Answering " + replyMsg.who} text={replyMsg.text} cancel="Don’t answer it here"
            note={target.task ? "You reply yourself; your agent won’t run this task." : "You answer this yourself; your agent won’t."}
            onCancel={() => { write({ ...latest(), replyTo: undefined, quote: undefined }); focusField(); }} />
        : <ReplyChip title={"Replying to " + replyMsg.who} text={draftQuote(draft) ? previewText(mediaWords(draftQuote(draft)!.text)).trim() : replyMsg.text} cancel="Cancel reply"
            onCancel={() => { write({ ...latest(), replyTo: undefined, quote: undefined }); focusField(); }} />)}
      {(thread || dm) && draft.newTopic && !replyMsg && (
        <ReplyChip title={"New topic" + ("name" in target ? " with " + target.name : "")} text="Your next message starts a separate conversation." cancel="Keep this conversation"
          onCancel={() => { write({ ...latest(), newTopic: false }); focusField(); }} />
      )}
      <MediaDraft items={media} disabled={sending} onRemove={(at) => { setMedia(media.filter((_, i) => i !== at)); focusField(); }} />
      <FilesTray files={files} lim={lim} busy={sending} onRemove={removeFile} onMedia={chooseMedia} />
      {youtubeDraft && <YouTubeDraftCard title={youtubeDraft.title} url={youtubeDraft.url} remove={() => { youtube.remove(); focusField(); }} />}
      {(target.kind === "agent" || (target.kind === "device" && target.ask)) && !handled && (
        <IntentRow name={target.name} seed={target.seed}
          onStop={target.kind === "agent" ? () => { stopAsking(); focusField(); } : undefined}
          note={gone && target.kind === "agent" ? target.name + " can’t be asked now" + (target.why ? " (" + target.why.replace(/\.$/, "") + ")" : "") + ". Remove the mention to write to everyone instead."
            : undefined} />
      )}
      {dm && overview && audience.length > 0 && !handled && <details data-composer-audience open={audienceOpen} onToggle={event => setAudienceOpen(event.currentTarget.open)}>
        <summary className="min-h-11 cursor-pointer py-2.5 text-[14px] font-semibold text-text-2" onMouseDown={event => event.preventDefault()}>Recipients and details ({audience.length})</summary>
        {audienceOpen && <div className="absolute inset-x-3 bottom-full z-30 mb-2 max-h-[min(12rem,20dvh)] overflow-y-auto overscroll-contain rounded-xl bg-surface px-3 py-2 stroke shadow-pop" data-composer-recipient-list>
          {audience.map(ref => {
            const a = ref.kind === "agent" ? dm.agents?.find(a => a.pid === ref.id) : undefined;
            const candidate = people.find(person => person.kind === ref.kind && person.id === ref.id);
            const own = overview.person?.state === "self" && overview.person.devices?.some(d => d.address === a?.host.address && d.fingerprint === a.host.fingerprint);
            return <div key={ref.kind + ":" + ref.id} className="py-1" data-recipient={ref.id} title={ref.kind + " " + ref.id}>
              <p className="text-[14px] font-semibold">{a ? agentName(a.agent_id, names, a.host, overview.person) : candidate?.name || "Unavailable " + ref.kind}</p>
              <p className="text-[14px] text-text-2">{a ? niceDevice(a.host.address) : candidate?.sub || "No longer available in this chat"}</p>
              {a && own && <div data-part="agent-runtime"><AgentModelReport overview={overview} host={a.host.address} agentId={a.agent_id} /></div>}
            </div>;
          })}
        </div>}
      </details>}
      {plainAgent && !handled && (
        <div role="status" data-plain-agent-warning
          className="mb-2 flex flex-wrap items-center justify-between gap-2 rounded-2xl bg-surface px-3 py-2 stroke fade-in">
          <div className="flex min-w-0 flex-1 items-start gap-2 text-[14px] leading-snug text-ink">
            <IconAlertCircle size={17} stroke={2.2} className="mt-0.5 shrink-0 text-act" aria-hidden="true" />
            <span className="min-w-0 [overflow-wrap:anywhere]">
              <strong className="font-semibold">@{plainAgent.name}</strong> is plain text — {soloRoom ? "no agent will reply." : "goes to chat, no agent will reply."}
            </span>
          </div>
          <Button size="sm" variant="outline" onMouseDown={keep} onClick={() => tagPlainAgent(plainAgent)}
            aria-label={plainAgent.matches.length === 1 ? "Ask " + plainAgent.name : "Choose agent"} className="shrink-0">
            {plainAgent.matches.length === 1 ? "Ask agent" : "Choose agent"}
          </Button>
        </div>
      )}
      {status && <StatusLine status={status} />}
      {notice?.conv===conv&&notice.refresh&&<Button size="sm" variant="outline" onClick={()=>void store.refreshOpen().then(ok=>{if(ok)setNotice(null);},e=>setNotice({conv,text:errorText(e),refresh:true}))}>Refresh work status</Button>}
      </div>

      {/* One frame: (desktop formatting), the full-width draft, then the flat tools row. */}
      <div data-part="composer-field" className="relative min-w-0 rounded-2xl bg-canvas stroke transition-shadow duration-200 focus-within:[box-shadow:0_0_0_3px_color-mix(in_srgb,var(--an-agent-ink)_18%,transparent)]">
        {!inline && formatOpen && strip("flex flex-wrap items-center gap-0.5 border-b border-hairline px-1.5 py-1")}
        {formatting.controls(<Field ref={field} mirror={mirror} wide={wide} text={text} spans={spans} value={text} placeholder={placeholder} aria-label={placeholder}
          enterKeyHint={wide ? "send" : "enter"} autoComplete="off" spellCheck
          aria-autocomplete="list" aria-controls={open && offered.length ? listId : undefined}
          aria-activedescendant={open && offered.length ? optionId(listId, Math.min(active, offered.length - 1)) : undefined}
          onChange={(e) => { const composing = !!(e.nativeEvent as InputEvent).isComposing; setMentionRange(null); edit(e.target.value, composing ? undefined : e.target.selectionStart, composing); setCaret(e.target.selectionStart); setDismissed(-1); typing.typed(!!e.target.value.trim()); }}
          onCompositionStart={() => { const d = latest(); const was = readDraft(d.text); composingRef.current = was.spans.length ? { conv, text: was.text, spans: was.spans, agent: d.agent, draftText: d.text } : null; }}
          onCompositionEnd={(e) => { finishComposition(e.currentTarget.value, e.currentTarget.selectionStart); setCaret(e.currentTarget.selectionStart); }}
          onSelect={(e) => { formatting.select(e.currentTarget); setCaret(e.currentTarget.selectionStart === e.currentTarget.selectionEnd ? e.currentTarget.selectionStart : null); }}
          onBlur={() => { composingRef.current = null; setCaret(null); setMentionRange(null); typing.stop(); }}
          onScroll={(e) => { if (mirror.current) mirror.current.scrollTop = e.currentTarget.scrollTop; }}
          onKeyDown={keys} onPaste={paste} onFocus={() => setEmojiWarm(true)} />, { disabled: sending, menu: false, clipboard: true })}
        <div ref={row} data-part="composer-tools" className="flex min-w-0 items-center lg:gap-0.5 pb-0.5 lg:px-1.5 lg:pb-1.5">
          <button type="button" aria-label="Formatting" title="Formatting" aria-expanded={formatOpen} aria-controls={formatOpen ? formatId : undefined}
            onMouseDown={keep} onClick={toggleFormat} className={toolButton}>
            <span aria-hidden="true" className="text-[15px] font-bold leading-none">Aa</span>
          </button>
          {/* On a phone the strip takes the tools' place in this row; the tools
              stay mounted (the smiley anchors the emoji picker), only hidden.
              On the narrowest phones they scroll sideways, never under Send. */}
          <div className={"min-w-0 flex-1 items-center lg:gap-0.5 overflow-x-auto overscroll-x-contain [scrollbar-width:none] " + (inline && formatOpen ? "hidden" : "flex")}>
            <button type="button" aria-label="Attach a file" title={fileHint} aria-disabled={!filesAllowed || sending} onMouseDown={keep}
              onClick={() => { if (sending) return; if (!filesAllowed) refuse(fileWhy); else picker.current?.click(); }} className={toolButton}>
              <IconPaperclip size={21} stroke={2} aria-hidden="true" />
            </button>
            <Stashes key={conv} conv={conv} draft={draft} field={field} sending={sending}
              restored={d => { lastReply.current = { conv, replyTo:d.replyTo }; setEdited(undefined); }} />
            {dm && <button type="button" aria-label="Mention someone" title={"Mention someone (" + (mac ? "⌘2" : "Ctrl+2") + ")"} aria-keyshortcuts={mac ? "Meta+2" : "Control+2"} aria-haspopup="listbox"
              aria-expanded={open} aria-controls={open && offered.length ? listId : undefined} disabled={sending || editing}
              onMouseDown={keep} onClick={openMentions} className={toolButton + " disabled:opacity-50"}>
              <IconAt size={21} stroke={2.2} aria-hidden="true" />
            </button>}
            <Popover.Trigger handle={pickerHandle} ref={emojiButton} aria-label="Emoji" title="Emoji" disabled={sending}
              onMouseDown={keep} onPointerEnter={() => setEmojiWarm(true)} onClick={() => setEmojiWarm(true)} className={toolButton}>
              <IconMoodSmile size={21} stroke={2} aria-hidden="true" />
            </Popover.Trigger>
            <Popover.Trigger handle={pickerHandle} ref={mediaButton} aria-label={mediaLabel} title={mediaLabel} disabled={sending}
              onMouseDown={keep} className={toolButton}>
              <IconSticker2 size={21} stroke={2} aria-hidden="true" />
            </Popover.Trigger>
          </div>
          {inline && formatOpen && strip("flex min-w-0 flex-1 items-center gap-0.5 overflow-x-auto overscroll-x-contain [scrollbar-width:none]")}
          <div className="ml-auto flex shrink-0 items-center gap-1">
            {!wide && <button type="button" aria-label="Schedule…" title={scheduleWhy || "Schedule message"} aria-disabled={!!scheduleWhy || sending} onMouseDown={keep}
              onClick={() => { if (sending) return; if (scheduleWhy) refuse(scheduleWhy); else openSchedule(); }} className={toolButton + " border-[1.5px] border-hairline"}>
              <IconClock size={20} stroke={2} aria-hidden="true" />
            </button>}
            <SendButton ready={ready} busy={sending} label={sendLabel} />
            {wide && <PlusMenu actions={actions} disabled={sending} finalFocus={() => !schedulePane}
              trigger={{ label: "More send options", icon: <IconChevronUp size={18} stroke={2.4} aria-hidden="true" />, className: toolButton }} />}
          </div>
        </div>
      </div>

      <input ref={picker} type="file" multiple hidden tabIndex={-1} onChange={(e) => { addFiles([...(e.target.files || [])]); e.target.value = ""; }} />
      {dragRect && <DropTarget rect={dragRect} lim={lim} />}

      {/* One panel for both buttons: the smiley opens its emoji, the sticker its GIFs or stickers. */}
      <Popover.Root open={pickerOpen} handle={pickerHandle}
        onOpenChange={(open, { trigger }) => { if (open) showTab(trigger === mediaButton.current ? (klipy ? mediaTab : "sticker") : "emoji"); setPickerOpen(open); }}>
        <Popover.Portal container={portal}>
          {/* Above the whole field, never over the words in it. */}
          <Popover.Positioner anchor={() => emojiButton.current?.closest("[data-part=composer-field]") ?? emojiButton.current} side="top" align="start" sideOffset={8} collisionPadding={12} collisionAvoidance={{ fallbackAxisSide: "none" }} className="z-40">
            {/* On a phone the cursor stays out of the field after a GIF or sticker: the keyboard would cover the choice waiting for Send. */}
            <Popover.Popup ref={pickerPopup} aria-label={pickerLabel(!klipy && pickerTab === "gif" ? "sticker" : pickerTab)}
              initialFocus={(how) => (how === "touch" ? pickerPopup.current : pickerPopup.current?.querySelector<HTMLElement>("input")) ?? true}
              finalFocus={() => (pickerTab !== "emoji" && coarse() ? mediaButton.current : field.current)}
              className="origin-[var(--transform-origin)] outline-none transition-[transform,opacity] duration-200 ease-out-soft data-[ending-style]:scale-95 data-[ending-style]:opacity-0 motion-reduce:transition-opacity">
              <ComposerPicker instant={instantPick} tab={pickerTab} onTab={showTab} onEmoji={(e) => { insert(e); setPickerOpen(false); }} onPick={chooseItem} onClose={() => setPickerOpen(false)} fileWhy={fileWhy}
                onFile={() => { setPickerOpen(false); if (!filesAllowed) refuse(fileWhy); else picker.current?.click(); }} />
            </Popover.Popup>
          </Popover.Positioner>
        </Popover.Portal>
      </Popover.Root>
    </form>{scheduleDialogs}</>
  );
}

interface Status { text: string; kind: "error" | "progress" | "info" | "offline" }

/** StatusLine: one line above the field saying what is wrong or happening, in words. */
function StatusLine({ status }: { status: Status }) {
  const icon = status.kind === "error" ? <IconAlertCircle size={16} stroke={2.2} />
    : status.kind === "offline" ? <IconCloudOff size={16} stroke={2.2} />
    : status.kind === "info" ? <IconAt size={16} stroke={2.2} />
    : <span className="flex gap-0.5 text-[10px] leading-none"><span className="working-dot">●</span><span className="working-dot">●</span><span className="working-dot">●</span></span>;
  return (
    <p role={status.kind === "error" ? "alert" : "status"}
      className={"mb-2 flex items-start gap-1.5 px-1 text-[14px] leading-snug fade-in " + (status.kind === "error" ? "font-semibold text-danger" : "text-text-2")}>
      <span aria-hidden="true" className="mt-px grid h-4 shrink-0 place-items-center">{icon}</span>
      <span className="min-w-0 [overflow-wrap:anywhere]">{status.text}</span>
    </p>
  );
}

interface Words { overview: T.Overview | null; names: Record<string, string> }

/** inSentence: "Your agent" reads "your agent" inside a sentence; names stay. */
const inSentence = (s: string) => (s.startsWith("Your ") ? "your" + s.slice(4) : s);

/** ownerOf finds the person a device address belongs to, as the overview knows them. */
function ownerOf(address: string, o: T.Overview | null): T.PersonView | null {
  const has = (p?: T.PersonView | null) => !!p && (p.address === address || (p.devices || []).some((d) => d.address === address));
  if (!o) return null;
  if (has(o.person) || (o.person && o.me.address === address)) return o.person!;
  return (o.people || []).find(has) || null;
}

/** deviceAgent: the agent a device conversation writes to (the device's
 *  default), as model.agentName words it: "Vitalii’s agent", or the device. */
function deviceAgent(address: string, o: T.Overview | null, names: Record<string, string>, agentId?: string): string {
  const host = ownerOf(address, o);
  return host || (agentId && names[agentId]) ? agentName(agentId, names, host, o?.person) : niceDevice(address);
}

/** messageOf finds a message of the open conversation and says, in words,
 *  who wrote it and how it starts (for the reply chip; mentions read as @Name). */
// id: what a reply names: the stored id, or the lid of a message still sending.
function messageOf(id: string, w: Words, dm?: T.DMThread, thread?: T.Thread): { who: string; text: string; id?: string } | undefined {
  if (dm) {
    // A reply chosen while its message was sending names its lid; the stored row keeps that lid.
    const m = composerReply(dm, id);
    if (!m) return undefined;
    const me = w.overview?.person;
    // An agent wrote it only when the message says so (m.pid alone is also
    // the agent a person asked); otherwise the person whose device sent it.
    const agentWrote = m.verified_agent; // a DM turn is an agent's only when proven
    const author = m.agent_author_pid || m.pid;
    const agent = agentWrote && author ? dm.agents?.find(a => a.pid === author || a.pids?.includes(author)) : undefined;
    const sentFrom = (p?: T.PersonView | null) => !!p && (p.address === m.from || (p.devices || []).some((d) => d.address === m.from));
    const guest = (dm.guests || []).find((g) => sentFrom(g.host));
    const person = [dm.peer, ...(dm.members || []), ...(w.overview?.people || [])].find(sentFrom);
    const who = agent ? inSentence(agentName(agent.agent_id, w.names, agent.host, me))
      : agentWrote ? inSentence(agentName(m.agent_id, w.names, ownerOf(m.from, w.overview), me))
      : m.dir === "out" && !m.excerpt_pid ? "yourself"
      : guest ? personName(guest.host) : person ? personName(person) : niceDevice(m.from) || "someone";
    return { who, text: m.deleted ? "Deleted message" : firstLine(replyText(m.edited ? m.text || "" : m.body), 90) || ((m.attachments || []).length ? "Files" : ""),
      id: (m as { _local?: boolean })._local || m.queued_send ? id : m.id };
  }
  const m = (thread?.messages || []).find((x) => x.id === id);
  if (!m || !thread) return undefined;
  // Who wrote it as model.threadAuthor says: your own phone is you, a person's device that person, an agent device its agent.
  const a = threadAuthor(m, w.overview, w.names, thread.peer, thread.messages || []);
  const who = a.mine ? "yourself" : a.agent ? inSentence(a.name) : a.name;
  return { who, text: m.deleted ? "Deleted message" : firstLine(replyText(m.edited ? m.text || "" : m.body), 90) || ((m.files || []).length ? "Files" : "") };
}
