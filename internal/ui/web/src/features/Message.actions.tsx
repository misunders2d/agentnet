// What a person can do to one message: react, reply, copy, select it to
// bring someone in, edit or delete their own (only when the server's can[]
// says so), and read its details. Desktop shows a hover toolbar; phones a
// sheet on long-press. Nothing destructive happens by gesture alone: delete
// always asks first.
import { maskSpoilers } from "../linkText";
import { useTextFormatting } from "./TextFormatting";
import { useEffect, useLayoutEffect, useRef, useState, type ClipboardEvent, type DragEvent, type MouseEvent, type PointerEvent, type ReactNode } from "react";
import { QuotePicker } from "./Message.quote";
import { useLongPress } from "./Message.press";
import { flushSync } from "react-dom";
import { Dialog } from "@base-ui/react/dialog";
import { Menu } from "@base-ui/react/menu";
import {
  IconArrowBackUp, IconMoodPlus, IconCopy, IconQuote, IconDots, IconPencil, IconTrash, IconInfoCircle, IconMoodSmile, IconSquareCheck,
  IconChecks, IconCheck, IconClock, IconAlertTriangle, IconChevronDown, IconAlarm, IconFlag, IconArrowsMove, IconLink, IconMail, IconMailDown, IconRobot, IconBrandGoogleDrive,
} from "@tabler/icons-react";
import { useApp } from "../context";
import { discardRetainedText, useRetainedText } from "../retained-text";
import { contentVersion, logicalID } from "../message-changes";
import {
  attachmentsDiffer, captureRetainedEditFiles, discardRetainedEditFiles, getRetainedEditFiles, initialEditAttachments, isBlankEditText, nextEditFileKey, setRetainedEditFiles,
  type EditDraftItem, type EditSubmission,
} from "../edit-attachments";
import { overLimit } from "./Composer.files";
import { EditAttachmentsEditor } from "./Message.edit";
import { MESSAGES, deviceName, plain, timeOf } from "../model";
import { Sheet } from "../ui/Sheet";
import { Button } from "../ui/Button";
import { Markdown } from "./Markdown";
import { ReactPopover, controlRef, useReact, useReactionView } from "./Message.reactions";
import { QuickReactions, quickReactions } from "./Emoji";
import { decode, encode, shift } from "./Composer.mentions";
import { joinMedia, mediaWords, splitMedia } from "./media-text.mjs";
import { MediaDraft } from "./PackMedia";
import { focusComposer } from "./Composer.focus";
import { copyText, deviceWords, isRequest, isThreadMsg, shownText, type AnyMsg, type Ctx } from "./Message.model";
import { useModal, useOwned, usePortal } from "../owned";
import { linkLabel, type ShownLink } from "./Message.links";
import { replyText, withQuoteOf, type ReplyQuote } from "../reply-quote.mjs";

// A stored ID or body revision may change while a context menu is open.
export type QuoteChoice = { quote: ReplyQuote; version: string };
export const currentQuote = (choice: QuoteChoice | null, m: AnyMsg) =>
  choice && choice.quote.to === m.id && choice.version === contentVersion(m) ? choice.quote : null;

export interface Can { react: boolean; reply: boolean; edit: boolean; del: boolean; select: boolean; remind: boolean }

export interface Acts {
  reply: () => void;
  copy: () => void;
  copyLink?: (href: string) => void; // "Copy link": one link's exact address (MEL-895)
  links?: () => ShownLink[];          // the links the message shows now (shownLinks)
  edit: () => void;
  del: () => void;
  details: () => void;
  detailsLabel?: string;
  select?: () => void;
  remind?: () => void;        // "Remind me…" (or "Change reminder…" when it has one)
  unread?: () => void;
  unreadFrom?: () => void;
  reminded?: boolean;         // it has a pending reminder
  move?: () => void;          // "Move to topic…": the bulk move review with exactly this message (MEL-910)
  assign?: () => void;
  drive?: () => void;         // "Save to Google Drive…": copies of its pictures
  report?: () => void;        // "Report…": someone else's message, to the workspace's admins
}

// ---- desktop: the hover toolbar ---------------------------------------------------

// Focus leaving an open menu closes it only when the person moved it (Tab, a
// press). A redraw that moves focus (macOS WKWebView) must not close it.
let personInput = -Infinity;
if (typeof document !== "undefined") for (const type of ["keydown", "pointerdown"]) document.addEventListener(type, () => { personInput = performance.now(); }, true);

// One small button on the message's corner, as Telegram Desktop's reaction
// button (history_view_reactions_button.cpp; chat.style reactionCornerCenter),
// on the left for a message on the right; pointing at it opens Slack's row of a
// few emoji, all emoji, Reply and "…" (owner, 2026-12-26). The button never
// moves: the row opens beside it over the empty side of the chat, or below it
// where there is none, so it covers neither the message's words nor its time
// (above it only for the last message of the chat, with no room below). A message that takes no reactions has "…" there instead. In a message
// taller than the window it stays in view. toolRoom is its overhang.
export const toolRoom = "[--tool:2.75rem] fine-only:[--tool:2rem] [--tools:var(--tool)]";
export function Toolbar({ m, ctx, can, acts, left, menuOpen, onMenuOpen, title, onMoreEmoji, quoteOf }: { m: AnyMsg; ctx: Ctx; can: Can; acts: Acts; left?: boolean; menuOpen: boolean; onMenuOpen: (open: boolean) => void; title?: string; onMoreEmoji: () => void; quoteOf: () => QuoteChoice | null }) {
  const portal = usePortal();
  const { root } = useOwned();
  const store = useApp();
  const react = useReact(m, ctx);
  const mine = useReactionView(m, ctx).list.filter((r) => r.mine).map((r) => r.emoji);
  const bar = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [side, setSide] = useState<"" | "above" | "below">(""); // "": beside the button
  // The words selected as "…" was pressed (the press may clear them), or as a key opened it.
  const pressed = useRef<QuoteChoice | null>(null);
  const [choice, setQuote] = useState<QuoteChoice | null>(null);
  const quote = currentQuote(choice, m);
  const pane = () => bar.current?.closest("[role=log]")?.parentElement || document.documentElement;
  const place = () => {
    const el = bar.current;
    if (!el) return;
    const at = el.getBoundingClientRect(), room = pane().getBoundingClientRect(), row = at.height * 6.5 + 8; // from the button's far edge: an open row makes the bar wider
    const fits = left ? at.right - row >= room.left : at.left + row <= room.right;
    setSide(fits ? "" : at.bottom + at.height + 8 <= room.bottom ? "below" : "above");
  };
  const show = () => {
    if (!bar.current || open || !can.react) return;
    place();
    setOpen(true);
  };
  // An open row keeps its place in the chat when the chat gets narrower (a
  // smaller window, an opened side panel): beside the button it would leave it.
  const shown = open || menuOpen;
  useEffect(() => {
    if (!shown) return;
    const sized = new ResizeObserver(place);
    sized.observe(pane());
    return () => sized.disconnect();
  }, [shown, left]);
  const hide = () => { if (bar.current && !toolsHeld(bar.current)) setOpen(false); };
  // Its menu or window has closed: with the mouse elsewhere the row goes as well.
  const closed = (open: boolean) => { if (!open && !bar.current?.matches(":hover")) hide(); };
  const btn = "grid size-11 fine-only:size-8 shrink-0 place-items-center rounded-[inherit] text-text-2 hover:bg-sunken hover:text-ink data-[popup-open]:bg-sunken data-[popup-open]:text-ink";
  const pill = "flex w-max items-center rounded-[inherit] bg-surface stroke shadow-pop-sm" + (left ? " flex-row-reverse" : "");
  const answer = (quote?: ReplyQuote) => {
    flushSync(() => { onMenuOpen(false); setOpen(false); });
    if (quote) { store.setDraft(ctx.conv, { ...store.draft(ctx.conv), replyTo: m.id, quote }); window.getSelection()?.removeAllRanges(); } else acts.reply();
    focusComposer(root, ctx.conv);
  };
  const more = <Menu.Root modal={false} open={menuOpen} onOpenChange={(open, details) => {
    // Cancelled, not only ignored: an ignored close still runs the menu's own close.
    if (!open && details.reason === "focus-out" && performance.now() - personInput > 1000) { details.cancel(); return; }
    setQuote(open && can.reply ? pressed.current || quoteOf() : null);
    pressed.current = null;
    onMenuOpen(open);
  }} onOpenChangeComplete={closed}>
    <Menu.Trigger aria-label="More actions" title="More actions" onPointerDown={() => { pressed.current = menuOpen ? null : quoteOf(); }} className={btn}><IconDots size={18} /></Menu.Trigger>
    <Menu.Portal container={portal}>
      <Menu.Positioner side="bottom" align={left ? "start" : "end"} sideOffset={6} collisionPadding={12} className="z-50">
        <MenuCard can={can} acts={acts} m={m} ctx={ctx} title={title} beside={can.react} onMoreEmoji={onMoreEmoji}
          onReply={() => answer()} onQuote={quote ? () => answer(quote) : undefined} />
      </Menu.Positioner>
    </Menu.Portal>
  </Menu.Root>;
  const row = can.react && (open || menuOpen) && <div className="flex items-center rounded-[inherit]">
    {quickReactions().slice(0, 3).map(e => <button key={e} type="button" tabIndex={-1} aria-label={"React " + e} aria-pressed={mine.includes(e)} onClick={() => { react(e, mine.includes(e)); setOpen(false); }}
      className={btn + (mine.includes(e) ? " [box-shadow:inset_0_0_0_1.5px_var(--an-agent-ink)]" : "")}><span className="text-[18px] leading-none">{e}</span></button>)}
    <span aria-hidden="true" className="mx-1 h-4 w-px bg-hairline" />
    {can.reply && <button type="button" aria-label="Reply" title="Reply" onClick={() => answer()} className={btn}><IconArrowBackUp size={18} /></button>}
    {more}
  </div>;
  return (
    <div className={"pointer-events-none absolute inset-y-0 -bottom-1 z-10 flex w-11 flex-col justify-end fine-only:w-8 " + (left ? "right-[calc(100%-8px)] items-end" : "left-[calc(100%-8px)] items-start")}>
      <div ref={bar} data-part="message-tools" data-open={open || undefined}
        onPointerEnter={e => { if (e.pointerType !== "touch") show(); }} onFocus={e => { if (e.target.matches(":focus-visible")) show(); }} onPointerLeave={hide}
        onBlur={e => { if (!e.currentTarget.contains(e.relatedTarget) && !e.currentTarget.matches(":hover")) hide(); }}
        onKeyDown={e => {
          if (e.key !== "Escape" || !open || !e.currentTarget.contains(e.target as Node)) return; // a menu's own keys pass through here too
          e.preventDefault(); e.stopPropagation();
          setOpen(false);
          e.currentTarget.closest<HTMLElement>("[data-message-bubble]")?.focus();
        }}
        className="pointer-events-auto sticky bottom-2 rounded-full opacity-0 transition-opacity duration-150 group-hover/msg:opacity-100 group-has-[:focus-visible]/msg:opacity-100 has-[[data-popup-open]]:opacity-100 data-[open]:opacity-100">
        <div className={pill}>
          {can.react ? <ReactPopover m={m} ctx={ctx} wide all onDone={() => setOpen(false)} onClosed={closed}
            trigger={<button type="button" aria-label="React" title="All emoji" className={btn}><IconMoodSmile size={18} /></button>} /> : more}
          {/* One element wherever it is placed, so that an open menu stays open as it moves. */}
          {row && <div className={"rounded-[inherit] " + (!side ? "contents" : "absolute " + (side === "above" ? "bottom-full pb-1.5 " : "top-full pt-1.5 ") + (left ? "left-0" : "right-0"))}><div className={side ? pill : "contents rounded-[inherit]"}>{row}</div></div>}
        </div>
      </div>
    </div>
  );
}

/** toolsHeld: something of el's is in use: an open menu, or the keyboard's
 *  focus. The skin lives in a shadow root, whose focus the document hides. */
export function toolsHeld(el: Element): boolean {
  const focus = (el.getRootNode() as Document | ShadowRoot).activeElement;
  return !!el.querySelector("[data-popup-open]") || !!focus && el.contains(focus) && focus.matches(":focus-visible");
}

const menuItem = "flex min-h-11 fine-only:min-h-8 cursor-pointer items-center gap-3 rounded-lg px-2.5 text-[15px] font-medium outline-none data-[highlighted]:bg-sunken ";

/** MenuCard: a message's actions on a desktop, for both "…" and a right-click.
 *  beside: opened from the row that already offers the emoji and Reply. */
function MenuCard({ can, acts, m, ctx, title, beside, onReply, onQuote, onMoreEmoji }: { can: Can; acts: Acts; m: AnyMsg; ctx: Ctx; title?: string; beside?: boolean; onReply: () => void; onQuote?: () => void; onMoreEmoji: () => void }) {
  // Reply, Quote and Edit put the cursor in a field: the closing menu must not take it back.
  const writing = useRef(false);
  const write = (fn: () => void) => () => { writing.current = true; fn(); };
  return (
    <Menu.Popup data-message-menu finalFocus={() => !writing.current} className="max-h-[var(--available-height)] min-w-56 max-w-[min(320px,calc(100vw-24px))] overflow-y-auto overscroll-contain rounded-xl bg-surface p-1 text-ink outline-none stroke shadow-pop transition-[opacity,scale] duration-150 data-[ending-style]:opacity-0 motion-reduce:transition-opacity">
      {title && <p className="px-2.5 py-1.5 text-[14px] text-muted">{title}</p>}
      {!beside && can.react && <MenuReactions m={m} ctx={ctx} onMore={onMoreEmoji} />}
      {can.reply && onQuote && <Menu.Item onClick={write(onQuote)} className={menuItem}><IconQuote size={20} />Quote and Reply</Menu.Item>}
      {!onQuote && can.reply && <Menu.Item onClick={write(onReply)} className={menuItem}><IconArrowBackUp size={20} />Reply</Menu.Item>}
      <Items can={can} acts={{ ...acts, edit: write(acts.edit) }} m={m} render={(icon, label, onClick, danger, detail) => (
        <Menu.Item key={detail ? "link " + detail : label} onClick={onClick} className={menuItem + (danger ? "text-danger" : "")}>
          {icon}{detail ? <LinkLabel label={label} href={detail} /> : label}
        </Menu.Item>
      )} />
    </Menu.Popup>
  );
}

function MenuReactions({ m, ctx, onMore }: { m: AnyMsg; ctx: Ctx; onMore: () => void }) {
  const react = useReact(m, ctx);
  const mine = useReactionView(m, ctx).list.filter((r) => r.mine).map((r) => r.emoji);
  const face = "grid size-11 fine-only:size-8 shrink-0 cursor-pointer place-items-center rounded-lg outline-none data-[highlighted]:bg-sunken ";
  return <>
    <div role="group" aria-label="React" className="flex items-center justify-between">
      {quickReactions().map(e => <Menu.CheckboxItem key={e} checked={mine.includes(e)} closeOnClick aria-label={"React " + e} onCheckedChange={() => react(e, mine.includes(e))}
        className={face + (mine.includes(e) ? "bg-agent [box-shadow:inset_0_0_0_1.5px_var(--an-agent-ink)]" : "")}><span className="text-[20px] leading-none">{e}</span></Menu.CheckboxItem>)}
      <Menu.Item aria-label="More reactions" title="More reactions" onClick={onMore} className={face}><IconMoodPlus size={18} className="text-text-2" /></Menu.Item>
    </div>
    <div aria-hidden="true" className="mx-1 my-1 h-px bg-hairline" />
  </>;
}

/** MessageMenu: the same small menu where a mouse right-clicked a message. */
export function MessageMenu({ at, onClose, m, ctx, can, acts, title, quote, onMoreEmoji }: {
  at: { x: number; y: number }; onClose: () => void; m: AnyMsg; ctx: Ctx; can: Can; acts: Acts; title?: string; quote?: ReplyQuote | null; onMoreEmoji: () => void;
}) {
  const portal = usePortal();
  const { root } = useOwned();
  const store = useApp();
  // Closed first: a reply moves the cursor to the message field, and the closing menu must not take it back.
  const then = (fn: () => void) => () => { flushSync(onClose); fn(); focusComposer(root, ctx.conv); };
  const quoteReply = then(() => {
    store.setDraft(ctx.conv, { ...store.draft(ctx.conv), replyTo: m.id, quote: quote! });
    window.getSelection()?.removeAllRanges();
  });
  return (
    <Menu.Root open modal={false} onOpenChange={open => { if (!open) onClose(); }}>
      <Menu.Portal container={portal}>
        <Menu.Positioner anchor={{ getBoundingClientRect: () => DOMRect.fromRect(at) }} side="bottom" align="start" sideOffset={2} collisionPadding={12} className="z-50 outline-none">
          <MenuCard can={can} acts={acts} m={m} ctx={ctx} title={title} onMoreEmoji={onMoreEmoji} onReply={then(acts.reply)} onQuote={quote ? quoteReply : undefined} />
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.Root>
  );
}

/** LinkLabel: a Copy link choice by the link's shown label, with its exact full address under it. */
function LinkLabel({ label, href }: { label: string; href: string }) {
  return <span className="flex min-w-0 flex-col"><span>{label}</span><span className="break-all text-[13px] font-normal text-muted">{href}</span></span>;
}

function Items({ can, acts, m, render }: { can: Can; acts: Acts; m: AnyMsg; render: (icon: ReactNode, label: string, onClick: () => void, danger?: boolean, detail?: string) => ReactNode }) {
  const text = !m.deleted && !!shownText(m);
  // Only mounted while the menu or sheet is open: the links the bubble shows
  // right now, each by its own label and exact address.
  const links = text && acts.copyLink && acts.links ? acts.links() : [];
  return (
    <>
      {text && render(<IconCopy size={20} />, "Copy text", acts.copy)}
      {links.map(l => render(<IconLink size={20} />, links.length === 1 ? "Copy link" : "Copy link: " + linkLabel(l.label), () => acts.copyLink!(l.href), false, l.href))}
      {can.edit && render(<IconPencil size={20} />, "Edit", acts.edit)}
      {acts.unread && render(<IconMail size={20} />, "Mark unread", acts.unread)}
      {acts.unreadFrom && render(<IconMailDown size={20} />, "Mark unread from here", acts.unreadFrom)}
      {acts.assign && render(<IconRobot size={20} />, "Assign to your agent…", acts.assign)}
      {can.select && acts.move && render(<IconArrowsMove size={20} />, "Move to topic…", acts.move)}
      {can.select && acts.select && render(<IconSquareCheck size={20} />, "Select", acts.select)}
      {can.remind && acts.remind && render(<IconAlarm size={20} />, acts.reminded ? "Change reminder…" : "Remind me…", acts.remind)}
      {acts.drive && render(<IconBrandGoogleDrive size={20} />, "Save to Google Drive…", acts.drive)}
      {render(<IconInfoCircle size={20} />, acts.detailsLabel || "Details", acts.details)}
      {acts.report && render(<IconFlag size={20} />, "Report…", acts.report, true)}
      {can.del && render(<IconTrash size={20} />, "Delete…", acts.del, true)}
    </>
  );
}

// ---- phones: the long-press sheet ----------------------------------------------------

export function ActionSheet({ open, onOpenChange, m, ctx, can, acts, who, onMoreEmoji, title, quote, selectableText }: {
  open: boolean; onOpenChange: (o: boolean) => void; m: AnyMsg; ctx: Ctx; can: Can; acts: Acts; who: string; onMoreEmoji: () => void; title?: string;
  selectableText: boolean;
  quote?: ReplyQuote | null; // the selection in this message's text, mapped to its quote position (MEL-905)
}) {
  const { root } = useOwned();
  const close = (fn: () => void) => () => { onOpenChange(false); fn(); };
  // Reply puts the cursor in the message field within this tap (iOS opens
  // its keyboard only for a focus() in the tap's own handler): the sheet
  // lets go of the app first, then the field takes the focus.
  const reply = () => { flushSync(() => onOpenChange(false)); acts.reply(); focusComposer(root, ctx.conv); };
  // Quote: a reply to this message that carries the selected words, as Telegram's "Reply with quote".
  const store = useApp();
  const [picking, setPicking] = useState(false);
  const quoteReply = (selection: ReplyQuote) => {
    flushSync(() => onOpenChange(false));
    store.setDraft(ctx.conv, { ...store.draft(ctx.conv), replyTo: m.id, quote: selection });
    window.getSelection()?.removeAllRanges();
    focusComposer(root, ctx.conv);
  };
  const react = useReact(m, ctx);
  const mine = useReactionView(m, ctx).list.filter((r) => r.mine).map((r) => r.emoji);
  const canPick = open && can.reply && selectableText && !m.deleted;
  useLayoutEffect(() => {
    if (picking && !canPick) {
      setPicking(false);
      if (open) onOpenChange(false);
    }
  }, [picking, canPick, open, onOpenChange]);
  if (picking && !canPick) return null;
  if (picking && canPick) return <QuotePicker key={contentVersion(m)} body={shownText(m)}
    onCancel={() => onOpenChange(false)} onQuote={q => quoteReply({ to: m.id, ...q })} />;
  const snippet = plain(maskSpoilers(mediaWords(replyText(shownText(m))))).split("\n")[0];
  return (
    <Sheet open={open} onOpenChange={onOpenChange} title={title || (who === "You" ? "Your message" : who + "’s message")}
      description={snippet ? <span className="line-clamp-2">{snippet}</span> : undefined}>
      {can.react && (
        <div className="mb-3 flex justify-center">
          <QuickReactions chosen={mine} onPick={(e) => { onOpenChange(false); react(e, mine.includes(e)); }} onMore={close(onMoreEmoji)} />
        </div>
      )}
      <div className="flex flex-col">
        {can.reply && quote && <SheetItem icon={<IconQuote size={20} />} label="Quote" onClick={() => quoteReply(quote)} />}
        {can.reply && <SheetItem icon={<IconArrowBackUp size={20} />} label="Reply" onClick={reply} />}
        {canPick && !quote && <SheetItem icon={<IconQuote size={20} />} label="Select text" onClick={() => setPicking(true)} />}
        <Items can={can} acts={{ ...acts, copy: close(acts.copy), copyLink: acts.copyLink && (href => { onOpenChange(false); acts.copyLink!(href); }), unread: acts.unread && close(acts.unread), unreadFrom: acts.unreadFrom && close(acts.unreadFrom), edit: close(acts.edit), del: close(acts.del), details: close(acts.details), select: acts.select && close(acts.select), remind: acts.remind && close(acts.remind), move: acts.move && close(acts.move), assign: acts.assign && close(acts.assign), drive: acts.drive && close(acts.drive) }} m={m}
          render={(icon, label, onClick, danger, detail) => <SheetItem key={detail ? "link " + detail : label} icon={icon} label={detail ? <LinkLabel label={label} href={detail} /> : label} onClick={onClick} danger={danger} />} />
      </div>
    </Sheet>
  );
}

function SheetItem({ icon, label, onClick, danger }: { icon: ReactNode; label: ReactNode; onClick: () => void; danger?: boolean }) {
  return (
    <button type="button" onClick={onClick}
      className={"flex min-h-11 items-center gap-4 rounded-2xl px-3 text-left text-[16px] font-semibold hover:bg-sunken active:bg-sunken " + (danger ? "text-danger" : "text-ink")}>
      <span className="text-text-2 [&>svg]:shrink-0" aria-hidden="true">{icon}</span>{label}
    </button>
  );
}

// ---- long-press and swipe (touch only) ---------------------------------------------

/** inside: the event happened in the row's own DOM. React also bubbles
 *  events from portals (the row's sheets and menus) to the row; those are not the row's. */
export const inside = (e: { currentTarget: Element; target: EventTarget }) => e.currentTarget.contains(e.target as Node);

/** useTouchGestures: long-press opens the sheet; swiping right past 64px replies.
 *  Vertical scrolling stays native (touch-action: pan-y on the row). */
export function useTouchGestures(onLongPress: (event: PointerEvent) => void, onSwipe: (() => void) | null) {
  const { root } = useOwned();
  const [dx, setDx] = useState(0);
  const press = useLongPress(root);
  const end = () => {
    if (!press.stop()) return;
    setDx((d) => { if (d > 64 && onSwipe) onSwipe(); return 0; });
  };
  return {
    dx,
    releasing: press.releasing,
    handlers: {
      onPointerDown: (e: PointerEvent) => {
        // A link's own hold opens its menu (Message.links.tsx).
        if (e.pointerType !== "touch" || !inside(e) || (e.target as Element).closest("a[href]")) return;
        press.start(e, () => onLongPress(e));
      },
      onPointerMove: (e: PointerEvent) => {
        const s = press.move(e);
        if (!s) return;
        if (onSwipe && s.moved && s.x > 0 && Math.abs(s.y) < 24) setDx(Math.min(s.x, 88));
        else if (Math.abs(s.y) >= 24) setDx(0);
      },
      onPointerUp: end,
      onPointerCancel: () => { press.stop(); setDx(0); },
      onContextMenu: (e: MouseEvent) => {
        // A link's own menu handles links (Message.links.tsx; Shift keeps the browser's).
        if ((e.target as Element).closest("a[href]")) return;
        if ((e.nativeEvent as globalThis.PointerEvent).pointerType === "touch" || press.active()) e.preventDefault();
      },
    },
  };
}

// ---- confirm ----------------------------------------------------------------------------

/** Confirm: a plain question with the change it makes, and a clear way out. */
export function Confirm({ open, onOpenChange, title, children, ok, onOk, danger = true, cancel = "Keep it" }: {
  open: boolean; onOpenChange: (o: boolean) => void; title: string; children: ReactNode; ok: string; onOk: () => void; danger?: boolean; cancel?: string;
}) {
  const portal = usePortal();
  const modal = useModal(open);
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange} modal="trap-focus" disablePointerDismissal>
      <Dialog.Portal container={portal}>
        <Dialog.Backdrop className="fixed inset-0 z-40 bg-scrim/40" />
        <Dialog.Popup {...modal} role="alertdialog" className="fixed left-1/2 top-1/2 z-50 w-[min(440px,calc(100vw-32px))] -translate-x-1/2 -translate-y-1/2 rounded-3xl bg-canvas p-5 text-ink outline-none stroke shadow-pop">
          <Dialog.Title className="font-display text-[22px] font-extrabold leading-tight">{title}</Dialog.Title>
          <Dialog.Description render={<div />} className="mt-2 space-y-2 text-[15px] text-text-2">{children}</Dialog.Description>
          <div className="mt-5 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <Dialog.Close render={<Button variant="outline">{cancel}</Button>} />
            <Button variant={danger ? "danger" : "act"} onClick={() => { onOpenChange(false); onOk(); }}>{ok}</Button>
          </div>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

export function DeleteMessage({ open, onOpenChange, m, ctx }: { open: boolean; onOpenChange: (o: boolean) => void; m: AnyMsg; ctx: Ctx }) {
  const store = useApp();
  return (
    <Confirm open={open} onOpenChange={onOpenChange} title="Delete this message?" ok="Delete"
      onOk={() => void store.run((a) => a.retract(controlRef(m, ctx)), "Message deleted")}>
      <div className="line-clamp-4 rounded-xl bg-surface px-3 py-2 text-ink stroke">{shownText(m) ? <Markdown text={shownText(m)} interactiveLinks={false} /> : "(files only)"}</div>
      <p>It’s removed here and on devices that can read deletions. Anyone who already read it, saved its files or gave it to an agent keeps what they have.</p>
      {isRequest(m) && <p>What was sent to the agent stays on record under Details.</p>}
    </Confirm>
  );
}

// ---- edit in place ------------------------------------------------------------------------

// The editor's words and files follow the message's logical identity and exact
// observed source version: a message edited while still sending keeps them when
// its stored id replaces its send id, while a newer revision never silently
// inherits stale keep indices.
const editDraftKeyFor = (m: AnyMsg, ctx: Ctx, version: string) =>
  JSON.stringify(["edit", ctx.conv || "", logicalID(m), m.dir, version]);
const editDraftKey = (m: AnyMsg, ctx: Ctx) => editDraftKeyFor(m, ctx, contentVersion(m));
// A change begun while the message was sending names it by its lid.
const changeRef = (m: AnyMsg, ctx: Ctx) => m._change?.control || controlRef(m, ctx);

interface EditBase {
  rev: number;
  revisionKey?: string;
  version: string;
  text: string;
  draftKey: string;
  initial: ReturnType<typeof initialEditAttachments>;
  rebasedFromFailed: boolean;
}

const makeEditBase = (m: AnyMsg, ctx: Ctx, rebasedFromFailed = false): EditBase => {
  const version = contentVersion(m);
  return {
    rev: m.revision || 0,
    ...(m.revision_key ? { revisionKey: m.revision_key } : {}),
    version,
    text: shownText(m),
    draftKey: editDraftKeyFor(m, ctx, version),
    initial: initialEditAttachments(m),
    rebasedFromFailed,
  };
};

export function discardEditDraft(store: ReturnType<typeof useApp>, m: AnyMsg, ctx: Ctx) {
  const key = editDraftKey(m, ctx);
  discardRetainedText(store, key);
  discardRetainedEditFiles(store, key);
  const failedOrig = m._change?.action === "edit" && m._change.status === "failed" ? m._change.content : "";
  if (failedOrig) {
    const oldKey = editDraftKeyFor(m, ctx, failedOrig);
    if (oldKey !== key) {
      discardRetainedText(store, oldKey);
      discardRetainedEditFiles(store, oldKey);
    }
  }
  store.discardFailedEdit(changeRef(m, ctx));
}

export function EditBox({ m, ctx, wide, onDone }: { m: AnyMsg; ctx: Ctx; wide: boolean; onDone: () => void }) {
  const store = useApp();
  // Shown as @Name; a mention left untouched keeps its exact reference when saved, an edited one becomes text.
  const failed = m._change?.action === "edit" && m._change.status === "failed" ? m._change : undefined;
  const failedVersion = failed?.content || "";
  const [base, setBase] = useState<EditBase>(() => makeEditBase(m, ctx, !!failed && failedVersion !== contentVersion(m)));
  const failedText = failed && (failedVersion === base.version || failed.edit?.baseText === undefined || failed.control.text !== failed.edit.baseText)
    ? failed.control.text
    : undefined;
  const [initialText, setInitialText] = useState(() => replyText(failedText ?? base.text));
  const [draft, setDraft, retained] = useRetainedText(base.draftKey, initialText);
  const [items, setItemsState] = useState<EditDraftItem[]>(() => {
    const retainedFiles = getRetainedEditFiles(store, base.draftKey);
    if (retainedFiles) return retainedFiles;
    if (failed?.edit?.items) {
      if (failedVersion === base.version) return failed.edit.items;
      const carriedNew = failed.edit.items.filter((it): it is Extract<EditDraftItem, { kind: "new" }> => it.kind === "new");
      return carriedNew.length ? [...base.initial.items, ...carriedNew] : base.initial.items;
    }
    return base.initial.items;
  });
  const staleBase = contentVersion(m) !== base.version;
  const setItems = (next: EditDraftItem[] | ((cur: EditDraftItem[]) => EditDraftItem[])) => {
    setItemsState((cur) => {
      const resolved = typeof next === "function" ? next(cur) : next;
      setRetainedEditFiles(store, base.draftKey, resolved);
      return resolved;
    });
  };
  const { typed, media } = splitMedia(draft); // a GIF or sticker shows as a picture above the words
  const { text, spans } = decode(typed);
  const setWords = (words: string) => setDraft(joinMedia(words, media));
  const discardFailedOriginKey = () => {
    if (!failedVersion) return;
    const oldKey = editDraftKeyFor(m, ctx, failedVersion);
    if (oldKey !== base.draftKey) {
      discardRetainedText(store, oldKey);
      discardRetainedEditFiles(store, oldKey);
    }
  };
  const cancel = () => {
    retained.discard();
    discardRetainedEditFiles(store, base.draftKey);
    discardFailedOriginKey();
    store.discardFailedEdit(changeRef(m, ctx));
    onDone();
  };
  const reloadLatest = () => {
    if (m.deleted) return;
    const oldKey = base.draftKey;
    const currentDraft = draft;
    const textEdited = currentDraft !== replyText(base.text);
    const nextBase = makeEditBase(m, ctx, false);
    const carriedNew = items.filter((it): it is Extract<EditDraftItem, { kind: "new" }> => it.kind === "new");
    const nextItems = carriedNew.length ? [...nextBase.initial.items, ...carriedNew] : nextBase.initial.items;
    retained.discard();
    discardRetainedEditFiles(store, oldKey);
    if (!textEdited) discardRetainedText(store, nextBase.draftKey);
    setInitialText(textEdited ? currentDraft : replyText(nextBase.text));
    setBase(nextBase);
    setItemsState(nextItems);
    if (carriedNew.length) setRetainedEditFiles(store, nextBase.draftKey, nextItems);
  };
  const area = useRef<HTMLTextAreaElement>(null);
  const formatting = useTextFormatting(area, m.id, text, spans, (value, refs) => setWords(encode(value, refs)), store.host.platform === "browser", text => store.toast(text, "error"));
  useEffect(() => {
    const el = area.current;
    if (!el) return;
    el.focus();
    el.setSelectionRange(el.value.length, el.value.length);
  }, []);
  useLayoutEffect(() => {
    const el = area.current;
    if (!el) return;
    let width: number;
    const fit = () => {
      // Measure the full field width without a scrollbar taking space from the text.
      el.style.overflowY = "hidden";
      el.style.height = "";
      const borders = el.offsetHeight - el.clientHeight;
      el.style.height = el.scrollHeight + borders + "px";
      el.style.overflowY = "";
      width = el.offsetWidth;
    };
    fit();
    const observer = new ResizeObserver(() => {
      if (width !== el.offsetWidth) fit();
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [text]);
  const change = (v: string) => setWords(encode(v, shift(spans, text, v).kept));
  const filesChanged = attachmentsDiffer(base.initial.items, items);
  const lim = ctx.overview?.files;
  const newItems = items.filter((it): it is Extract<EditDraftItem, { kind: "new" }> => it.kind === "new");
  const limitError = !filesChanged ? ""
    : items.length > (lim?.max_count ?? 8) ? "One message takes at most " + (lim?.max_count ?? 8) + " files. Remove " + (items.length - (lim?.max_count ?? 8)) + " to save."
      : newItems.length ? overLimit(newItems, lim) : "";
  const canSave = !staleBase && !m.deleted && !limitError && (!isBlankEditText(text) || media.length > 0 || items.length > 0);
  const addFiles = (picked: File[]) => {
    const valid = picked.filter((f) => f.size > 0);
    if (!valid.length) return;
    setItems((cur) => [...cur, ...valid.map((file): EditDraftItem => ({ key: nextEditFileKey(), kind: "new", file, name: file.name || "file", size: file.size }))]);
  };
  const onPaste = (e: ClipboardEvent<HTMLTextAreaElement>) => {
    if (!lim) return;
    const picked = [...(e.clipboardData?.files || [])].filter((f) => f.size > 0);
    if (!picked.length) return;
    e.preventDefault();
    addFiles(picked);
  };
  const onDrop = (e: DragEvent<HTMLDivElement>) => {
    if (!lim) return;
    const picked = [...(e.dataTransfer?.files || [])].filter((f) => f.size > 0);
    if (!picked.length) return;
    e.preventDefault();
    addFiles(picked);
  };
  const save = async () => {
    if (staleBase || m.deleted || !canSave) return;
    // A quote reply keeps its quote; only what the person wrote is edited (MEL-905).
    const body = withQuoteOf(base.text, media.length && draft !== initialText ? joinMedia(typed.trim(), media) : draft.trim());
    if (body === base.text && !filesChanged) { cancel(); return; }
    const confirmed = retained.capture();
    const confirmedFiles = captureRetainedEditFiles(store, base.draftKey);
    const submission: EditSubmission = {
      baseRev: base.rev,
      ...(base.revisionKey ? { baseRevisionKey: base.revisionKey } : {}),
      baseVersion: base.version,
      baseText: base.text,
      filesChanged,
      items,
      hiddenKept: base.initial.hiddenKept,
    };
    const work = store.run((a) => a.edit({ ...controlRef(m, ctx), text: body }, submission));
    onDone();
    const saved = await work;
    if (saved) {
      // A saved edit may have skipped readers. Keep the host's explanation.
      store.toast(saved.note || "Edited");
      confirmed();
      confirmedFiles();
      discardFailedOriginKey();
    }
  };
  return (
    <div className="flex flex-col gap-2" onDragOver={(e) => { if (lim && e.dataTransfer?.types?.includes("Files")) e.preventDefault(); }} onDrop={onDrop}>
      {staleBase && (
        <div role="alert" data-edit-stale-base className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-sunken px-3 py-2 text-[14px] text-ink">
          <span>{m.deleted ? "This message was deleted." : "This message changed while you were editing. Reload the latest version before saving."}</span>
          {!m.deleted && <Button size="sm" variant="outline" data-edit-reload-latest onClick={reloadLatest}>Reload latest</Button>}
        </div>
      )}
      {!staleBase && base.rebasedFromFailed && (
        <p role="status" data-edit-rebased className="rounded-xl bg-sunken px-3 py-2 text-[14px] text-text-2">
          This message changed since the failed edit. Attachments show the latest version plus any new files you added; review before saving.
        </p>
      )}
      <MediaDraft items={media} onRemove={(at) => setDraft(joinMedia(typed, media.filter((_, i) => i !== at)))} />
      <EditAttachmentsEditor m={m} items={items} limits={lim} limitError={limitError} stale={staleBase}
        onRemove={(key) => setItems((cur) => cur.filter((it) => it.key !== key))}
        onReplace={(key, file) => setItems((cur) => cur.map((it) => it.key === key ? { key: nextEditFileKey(), kind: "new", file, name: file.name || "file", size: file.size, replaced: true } : it))}
        onAdd={addFiles} />
      {formatting.controls(<textarea ref={area} value={text} onChange={(e) => change(e.target.value)} onPaste={onPaste} rows={3} aria-label="New text"
        placeholder={items.length > 0 || media.length > 0 ? "Add a caption (optional)" : undefined}
        onSelect={e => formatting.select(e.currentTarget)}
        onKeyDown={(e) => {
          if (formatting.key(e)) return;
          if (e.key === "Escape") { e.preventDefault(); cancel(); }
          if (e.key === "Enter" && !e.nativeEvent.isComposing && (e.metaKey || e.ctrlKey || !e.shiftKey && !e.altKey)) { e.preventDefault(); void save(); }
        }}
        className={"w-full resize-none overflow-y-auto rounded-xl bg-surface px-3 py-2 text-ink outline-none stroke focus-visible:outline-none " +
          (wide ? "max-h-[min(240px,45dvh)]" : "max-h-[min(140px,45dvh)]")} />, {floating: false, clipboard: true})}
      {isRequest(m) && <p className="text-[14px] text-text-2">The agent keeps what it already got; nothing runs again.</p>}
      <div className="flex justify-end gap-2">
        <Button size="sm" variant="ghost" onClick={cancel}>Cancel</Button>
        <Button size="sm" variant="act" onClick={() => void save()} disabled={!canSave}>Save</Button>
      </div>
    </div>
  );
}

// ---- details --------------------------------------------------------------------------------

const copyIcon = (state: string) =>
  state === "delivered" ? <IconChecks size={18} className="text-ok-ink" />
    : state === "custody" ? <IconCheck size={18} className="text-text-2" />
      : ["failed", "expired", "quarantined"].includes(state) ? <IconAlertTriangle size={18} className="text-danger" />
        : <IconClock size={18} className="text-muted" />;

export function DetailsSheet({ open, onOpenChange, m, ctx, who }: { open: boolean; onOpenChange: (o: boolean) => void; m: AnyMsg; ctx: Ctx; who: string }) {
  const copies = isThreadMsg(m) ? [] : (m.copies || []);
  const at = new Date(m.sent_at || m.at);
  const origin = (m as { origin?: string }).origin || "";
  const rows: [string, string][] = [
    ["Sent", at.toLocaleString()],
    ...(Date.parse(m.at)-at.getTime()>=MESSAGES.ARRIVED_NOTE_AFTER*1000?[["Arrived here",new Date(m.at).toLocaleString()] as [string,string]]:[]),
    ["Message", m.id],
    ["Kind", m.kind],
    ["Stored state", m.state || "—"],
    ...(m.delivery_uncertain ? [["Delivery", "Unconfirmed; stopping local retries does not confirm cancellation"] as [string,string]] : []),
    ...(isThreadMsg(m) || m.delivery_uncertain ? [] : [["Delivery", m.state_text || m.delivery || m.state || "—"] as [string, string]]),
    ...(("delivery" in m ? m.delivery : m.state) === "waiting" && m.detail ? [["Waiting for", m.detail.replace(/^peer_update:\s*/, "")] as [string, string]] : []),
    ...(("delivery" in m ? m.delivery : m.state) !== "waiting" && m.detail ? [["Send detail", m.detail] as [string,string]] : []),
    ["From device", m.from],
    ...(!isThreadMsg(m) && m.via ? [["Sent from", m.via] as [string, string]] : []),
    ...(!isThreadMsg(m) && m.synced_from ? [["Copied here from", m.synced_from] as [string, string]] : []),
    ...(!isThreadMsg(m) && m.excerpt_pid ? [["Shared under", m.excerpt_pid] as [string, string]] : []),
    ...(!isThreadMsg(m) && m.claimed_key ? [["Claimed author key", m.claimed_key] as [string, string]] : []),
    ...(origin ? [["Written by, as its device says", origin === "ui" ? "a person" : origin.replace(/^agent:/, "an agent (") + (origin.startsWith("agent:") ? ")" : "")] as [string, string]] : []),
    ...(m.exec ? [["Executor’s word", m.exec.state + " on " + m.exec.host + (m.exec.attempt ? " · attempt " + m.exec.attempt : "")] as [string, string]] : []),
    ...(m.revision ? [["Revision", String(m.revision)] as [string, string]] : []),
  ];
  return (
    <Sheet open={open} onOpenChange={onOpenChange} title="Message details"
      description={"Sent " + at.toLocaleDateString([], { weekday: "long", month: "short", day: "numeric" }) + " at " + timeOf(m.sent_at || m.at)}>
      <div className="flex flex-col gap-4 pb-2">
        {m.dir === "out" && copies.length > 0 && (
          <section>
            <h3 className="mb-1.5 text-[14px] font-semibold text-muted">Where it is</h3>
            <ul className="divide-y divide-hairline rounded-2xl bg-surface stroke">
              {copies.map((c) => (
                <li key={c.to} className="flex items-center gap-3 px-3.5 py-2.5">
                  <span aria-hidden="true">{copyIcon(c.state)}</span>
                  <span className="min-w-0 flex-1">
                    <span className="block font-semibold">{capital(c.own?"your "+deviceName(c.to):(c.person||"Someone")+"’s "+deviceName(c.to))}</span>
                    <span className="block text-[14px] text-text-2">{c.delivery_uncertain ? "Delivery unconfirmed" : copyText(c.state)}</span>
                    {c.suspended && c.state !== "delivered" && <span className="block text-[14px] text-approval-ink" data-suspended>{capital(c.own ? "your " + deviceName(c.to) : (c.person || "Someone") + "’s " + deviceName(c.to))} is suspended until it updates AgentNet</span>}
                    {c.detail && <span className="block text-[14px] text-muted [overflow-wrap:anywhere]">{c.detail}</span>}
                  </span>
                </li>
              ))}
            </ul>
            <p className="mt-1.5 text-[14px] text-muted">Delivered means their AgentNet stored it. It doesn’t mean anyone read it.</p>
          </section>
        )}
        {m.dir === "in" && <p className="text-[15px]">From {who}, as their AgentNet says.</p>}
        {m.edited && !m.deleted && (
          <section>
            <h3 className="mb-1.5 text-[14px] font-semibold text-muted">Before it was edited</h3>
            <p className="whitespace-pre-wrap rounded-2xl bg-surface px-3.5 py-2.5 stroke [overflow-wrap:anywhere]">{plain(m.body)}</p>
          </section>
        )}
        {m.deleted && isRequest(m) && m.body && (
          <section>
            <h3 className="mb-1.5 text-[14px] font-semibold text-muted">What was sent to the agent</h3>
            <p className="whitespace-pre-wrap rounded-2xl bg-surface px-3.5 py-2.5 stroke [overflow-wrap:anywhere]">{plain(m.body)}</p>
          </section>
        )}
        <details className="group rounded-2xl bg-sunken px-3.5 py-1">
          <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between font-semibold [&::-webkit-details-marker]:hidden">
            Technical details <IconChevronDown size={18} className="transition-transform motion-reduce:transition-none group-open:rotate-180" />
          </summary>
          <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 pb-2 text-[14px]">
            {rows.map(([k, v]) => [
              <dt key={k + "k"} className="text-muted">{k}</dt>,
              <dd key={k + "v"} className="min-w-0 break-all font-mono text-[14px] text-text-2">{v}</dd>,
            ])}
          </dl>
        </details>
      </div>
    </Sheet>
  );
}

const capital = (s: string) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);
