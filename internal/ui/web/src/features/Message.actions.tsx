// What a person can do to one message: react, reply, copy, select it to
// bring someone in, edit or delete their own (only when the server's can[]
// says so), and read its details. Desktop shows a hover toolbar; phones a
// sheet on long-press. Nothing destructive happens by gesture alone: delete
// always asks first.
import { maskSpoilers } from "../linkText";
import { useTextFormatting } from "./TextFormatting";
import { useEffect, useLayoutEffect, useRef, useState, type MouseEvent, type PointerEvent, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { Dialog } from "@base-ui/react/dialog";
import { Menu } from "@base-ui/react/menu";
import {
  IconArrowBackUp, IconCopy, IconDots, IconPencil, IconTrash, IconInfoCircle, IconMoodSmile, IconSquareCheck,
  IconChecks, IconCheck, IconClock, IconAlertTriangle, IconChevronDown, IconAlarm, IconFlag, IconArrowsMove, IconLink,
} from "@tabler/icons-react";
import { useApp } from "../context";
import { discardRetainedText, useRetainedText } from "../retained-text";
import { MESSAGES, deviceName, plain, timeOf } from "../model";
import { Sheet } from "../ui/Sheet";
import { Button } from "../ui/Button";
import { Markdown } from "./Markdown";
import { ReactPopover, controlRef, useReact, useReactionView } from "./Message.reactions";
import { QuickReactions } from "./Emoji";
import { decode, encode, shift } from "./Composer.mentions";
import { focusComposer } from "./Composer.focus";
import { copyText, deviceWords, isRequest, isThreadMsg, shownText, type AnyMsg, type Ctx } from "./Message.model";
import { useModal, useOwned, usePortal } from "../owned";
import { linkLabel, messageLinks } from "./Message.links";

export interface Can { react: boolean; reply: boolean; edit: boolean; del: boolean; select: boolean; remind: boolean }

export interface Acts {
  reply: () => void;
  copy: () => void;
  copyLink?: (href: string) => void; // "Copy link": one link's exact address (MEL-895)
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
  report?: () => void;        // "Report…": someone else's message, to the workspace's admins
}

// ---- desktop: the hover toolbar ---------------------------------------------------

// Focus leaving an open menu closes it only when the person moved it (Tab, a
// press). A redraw that moves focus (macOS WKWebView) must not close it.
let personInput = -Infinity;
if (typeof document !== "undefined") for (const type of ["keydown", "pointerdown"]) document.addEventListener(type, () => { personInput = performance.now(); }, true);

export function Toolbar({ m, ctx, can, acts, mine, menuOpen, onMenuOpen }: { m: AnyMsg; ctx: Ctx; can: Can; acts: Acts; mine: boolean; menuOpen: boolean; onMenuOpen: (open: boolean) => void }) {
  const portal = usePortal();
  const btn = "grid size-11 place-items-center rounded-full text-text-2 hover:bg-sunken hover:text-ink data-[popup-open]:bg-sunken";
  return (
    <div className={"absolute bottom-0 z-10 flex items-center rounded-2xl bg-surface p-1 stroke opacity-0 shadow-pop-sm transition-opacity duration-150 group-hover/msg:opacity-100 group-has-[:focus-visible]/msg:opacity-100 has-[[data-popup-open]]:opacity-100 "
      + (mine ? "right-full mr-2" : "left-full ml-2")}>
      {can.react && (
        <ReactPopover m={m} ctx={ctx} wide
          trigger={<button type="button" aria-label="React" title="React" className={btn}><IconMoodSmile size={20} /></button>} />
      )}
      {can.reply && <button type="button" aria-label="Reply" title="Reply" onClick={acts.reply} className={btn}><IconArrowBackUp size={20} /></button>}
      <Menu.Root modal={false} open={menuOpen} onOpenChange={(open, details) => {
        // Cancelled, not only ignored: an ignored close still runs the menu's own close.
        if (!open && details.reason === "focus-out" && performance.now() - personInput > 1000) { details.cancel(); return; }
        onMenuOpen(open);
      }}>
        <Menu.Trigger aria-label="More actions" title="More actions" className={btn + " data-[popup-open]:bg-sunken"}><IconDots size={20} /></Menu.Trigger>
        <Menu.Portal container={portal}>
          <Menu.Positioner side="bottom" align={mine ? "end" : "start"} sideOffset={6} collisionPadding={12} className="z-50">
            <Menu.Popup className="min-w-52 rounded-2xl bg-surface p-1 text-ink outline-none stroke shadow-pop transition-[opacity,scale] duration-150 data-[ending-style]:opacity-0 motion-reduce:transition-opacity">
              <Items can={can} acts={acts} m={m} render={(icon, label, onClick, danger) => (
                <Menu.Item key={label} onClick={onClick}
                  className={"flex min-h-11 fine-only:min-h-9 cursor-pointer items-center gap-3 rounded-xl px-3 text-[15px] font-medium outline-none data-[highlighted]:bg-sunken " + (danger ? "text-danger" : "")}>
                  {icon}{label}
                </Menu.Item>
              )} />
            </Menu.Popup>
          </Menu.Positioner>
        </Menu.Portal>
      </Menu.Root>
    </div>
  );
}

function Items({ can, acts, m, render }: { can: Can; acts: Acts; m: AnyMsg; render: (icon: ReactNode, label: string, onClick: () => void, danger?: boolean) => ReactNode }) {
  const text = !m.deleted && !!shownText(m);
  // Only mounted while the menu or sheet is open. Several links: each one, shortened.
  const links = text && acts.copyLink ? messageLinks(shownText(m)) : [];
  const labels: string[] = [];
  for (const href of links) {
    const base = links.length === 1 ? "Copy link" : "Copy link: " + linkLabel(href);
    let label = base;
    for (let n = 2; labels.includes(label); n++) label = base + " (" + n + ")";
    labels.push(label);
  }
  return (
    <>
      {text && render(<IconCopy size={20} />, "Copy text", acts.copy)}
      {links.map((href, i) => render(<IconLink size={20} />, labels[i], () => acts.copyLink!(href)))}
      {acts.unread && render(<IconClock size={20} />, "Mark unread", acts.unread)}
      {acts.unreadFrom && render(<IconClock size={20} />, "Mark unread from here", acts.unreadFrom)}
      {acts.assign && render(<IconSquareCheck size={20} />, "Assign to your agent…", acts.assign)}
      {can.select && acts.move && render(<IconArrowsMove size={20} />, "Move to topic…", acts.move)}
      {can.select && acts.select && render(<IconSquareCheck size={20} />, "Select", acts.select)}
      {can.remind && acts.remind && render(<IconAlarm size={20} />, acts.reminded ? "Change reminder…" : "Remind me…", acts.remind)}
      {can.edit && render(<IconPencil size={20} />, "Edit", acts.edit)}
      {render(<IconInfoCircle size={20} />, acts.detailsLabel || "Details", acts.details)}
      {acts.report && render(<IconFlag size={20} />, "Report…", acts.report, true)}
      {can.del && render(<IconTrash size={20} />, "Delete…", acts.del, true)}
    </>
  );
}

// ---- phones: the long-press sheet ----------------------------------------------------

export function ActionSheet({ open, onOpenChange, m, ctx, can, acts, who, onMoreEmoji, title }: {
  open: boolean; onOpenChange: (o: boolean) => void; m: AnyMsg; ctx: Ctx; can: Can; acts: Acts; who: string; onMoreEmoji: () => void; title?: string;
}) {
  const { root } = useOwned();
  const close = (fn: () => void) => () => { onOpenChange(false); fn(); };
  // Reply puts the cursor in the message field within this tap (iOS opens
  // its keyboard only for a focus() in the tap's own handler): the sheet
  // lets go of the app first, then the field takes the focus.
  const reply = () => { flushSync(() => onOpenChange(false)); acts.reply(); focusComposer(root, ctx.conv); };
  const react = useReact(m, ctx);
  const mine = useReactionView(m, ctx).list.filter((r) => r.mine).map((r) => r.emoji);
  const snippet = plain(maskSpoilers(shownText(m))).split("\n")[0];
  return (
    <Sheet open={open} onOpenChange={onOpenChange} title={title || (who === "You" ? "Your message" : who + "’s message")}
      description={snippet ? <span className="line-clamp-2">{snippet}</span> : undefined}>
      {can.react && (
        <div className="mb-3 flex justify-center">
          <QuickReactions chosen={mine} onPick={(e) => { onOpenChange(false); react(e, mine.includes(e)); }} onMore={close(onMoreEmoji)} />
        </div>
      )}
      <div className="flex flex-col">
        {can.reply && <SheetItem icon={<IconArrowBackUp size={22} />} label="Reply" onClick={reply} />}
        <Items can={can} acts={{ ...acts, copy: close(acts.copy), copyLink: acts.copyLink && (href => { onOpenChange(false); acts.copyLink!(href); }), unread: acts.unread && close(acts.unread), unreadFrom: acts.unreadFrom && close(acts.unreadFrom), edit: close(acts.edit), del: close(acts.del), details: close(acts.details), select: acts.select && close(acts.select), remind: acts.remind && close(acts.remind), move: acts.move && close(acts.move), assign: acts.assign && close(acts.assign) }} m={m}
          render={(icon, label, onClick, danger) => <SheetItem key={label} icon={icon} label={label} onClick={onClick} danger={danger} />} />
      </div>
    </Sheet>
  );
}

function SheetItem({ icon, label, onClick, danger }: { icon: ReactNode; label: string; onClick: () => void; danger?: boolean }) {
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
export function useTouchGestures(onLongPress: () => void, onSwipe: (() => void) | null) {
  const { root } = useOwned();
  const [dx, setDx] = useState(0);
  const g = useRef<{ x: number; y: number; timer: number; frame: number; moved: boolean; id: number } | null>(null);
  const releaseGuard = useRef<(() => void) | null>(null);
  useEffect(() => () => { if (g.current) { clearTimeout(g.current.timer); cancelAnimationFrame(g.current.frame); } releaseGuard.current?.(); }, [root]);
  const guardOpeningClick = (id: number) => {
    releaseGuard.current?.();
    let timer: number | undefined;
    const clear = () => {
      window.clearTimeout(timer);
      root.removeEventListener("click", click, true);
      root.removeEventListener("pointerdown", next, true);
      window.removeEventListener("pointerup", up, true);
      window.removeEventListener("pointercancel", cancel, true);
      if (releaseGuard.current === clear) releaseGuard.current = null;
    };
    const click = (e: globalThis.MouseEvent) => {
      const pointer = e as globalThis.PointerEvent;
      if (e.detail === 0 || pointer.pointerType && (pointer.pointerType !== "touch" || pointer.pointerId !== id)) return;
      e.preventDefault(); e.stopImmediatePropagation(); clear();
    };
    // A new primary press is an intentional gesture, even inside the short
    // compatibility-click window. It must never be swallowed by this guard.
    const next = (e: globalThis.PointerEvent) => { if (e.isPrimary) clear(); };
    const up = (e: globalThis.PointerEvent) => { if (e.pointerId === id) timer = window.setTimeout(clear, 400); };
    const cancel = (e: globalThis.PointerEvent) => { if (e.pointerId === id) clear(); };
    root.addEventListener("click", click, true);
    root.addEventListener("pointerdown", next, true);
    // Only the initiating pointer's end is observed outside the owned root;
    // the finger may leave it. Click interception stays in this skin's root.
    window.addEventListener("pointerup", up, true);
    window.addEventListener("pointercancel", cancel, true);
    releaseGuard.current = clear;
  };
  const end = () => {
    const s = g.current;
    if (!s) return;
    clearTimeout(s.timer); cancelAnimationFrame(s.frame);
    g.current = null;
    setDx((d) => { if (d > 64 && onSwipe) onSwipe(); return 0; });
  };
  return {
    dx,
    handlers: {
      onPointerDown: (e: PointerEvent) => {
        if (e.pointerType !== "touch" || !inside(e) || (e.target as Element).closest("a[href]")) return;
        if (g.current) { clearTimeout(g.current.timer); cancelAnimationFrame(g.current.frame); }
        const gesture = { x: e.clientX, y: e.clientY, timer: 0, frame: 0, moved: false, id: e.pointerId };
        // Match the inspected Telegram Web A message-context gesture. The
        // former 450 ms hold left almost no room in the 500 ms feedback budget.
        const delay = 200;
        const deadline = performance.now() + delay;
        const open = () => {
          if (g.current !== gesture || gesture.moved) return;
          clearTimeout(gesture.timer); cancelAnimationFrame(gesture.frame);
          guardOpeningClick(gesture.id);
          g.current = null;
          navigator.vibrate?.(8);
          flushSync(onLongPress);
        };
        // Browsers may defer timer tasks during touch handling. Use an available
        // animation frame at the same deadline, retaining the timer when frames
        // are held. Both paths recognize this one gesture and cancel each other.
        const frame = () => {
          if (g.current !== gesture || gesture.moved) return;
          if (performance.now() >= deadline) open();
          else gesture.frame = requestAnimationFrame(frame);
        };
        g.current = gesture;
        gesture.timer = window.setTimeout(open, delay);
        gesture.frame = requestAnimationFrame(frame);
      },
      onPointerMove: (e: PointerEvent) => {
        const s = g.current;
        if (!s || e.pointerId !== s.id) return;
        const x = e.clientX - s.x, y = e.clientY - s.y;
        if (!s.moved && Math.hypot(x, y) > 8) { s.moved = true; clearTimeout(s.timer); cancelAnimationFrame(s.frame); }
        if (onSwipe && s.moved && x > 0 && Math.abs(y) < 24) setDx(Math.min(x, 88));
        else if (Math.abs(y) >= 24) setDx(0);
      },
      onPointerUp: end,
      onPointerCancel: () => { if (g.current) { clearTimeout(g.current.timer); cancelAnimationFrame(g.current.frame); } g.current = null; setDx(0); },
      onContextMenu: (e: MouseEvent) => {
        // A link's own menu handles links (Message.links.tsx; Shift keeps the browser's).
        if ((e.target as Element).closest("a[href]")) return;
        if ((e.nativeEvent as globalThis.PointerEvent).pointerType === "touch" || g.current) e.preventDefault();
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
        <Dialog.Backdrop className="fixed inset-0 z-40 bg-scrim/40 transition-opacity duration-[120ms] data-[ending-style]:opacity-0" />
        <Dialog.Popup {...modal} role="alertdialog" className="fixed left-1/2 top-1/2 z-50 w-[min(440px,calc(100vw-32px))] -translate-x-1/2 -translate-y-1/2 rounded-3xl bg-canvas p-5 text-ink outline-none stroke shadow-pop transition-[opacity,scale] duration-[140ms] ease-out-soft data-[ending-style]:opacity-0 motion-reduce:transition-opacity">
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
      <div className="line-clamp-4 rounded-xl bg-surface px-3 py-2 text-ink stroke">{shownText(m) ? <Markdown text={shownText(m)} /> : "(files only)"}</div>
      <p>It’s removed here and on devices that can read deletions. Anyone who already read it, saved its files or gave it to an agent keeps what they have.</p>
      {isRequest(m) && <p>What was sent to the agent stays on record under Details.</p>}
    </Confirm>
  );
}

// ---- edit in place ------------------------------------------------------------------------

const editDraftKey = (m: AnyMsg, ctx: Ctx) => JSON.stringify(["edit", controlRef(m, ctx), m.revision, shownText(m)]);
export function discardEditDraft(store: ReturnType<typeof useApp>, m: AnyMsg, ctx: Ctx) {
  discardRetainedText(store, editDraftKey(m, ctx));
  store.discardFailedEdit(controlRef(m, ctx));
}

export function EditBox({ m, ctx, wide, onDone }: { m: AnyMsg; ctx: Ctx; wide: boolean; onDone: () => void }) {
  const store = useApp();
  // Shown as @Name; a mention left untouched keeps its exact reference when saved, an edited one becomes text.
  const attempted = m._change?.action === "edit" && m._change.status === "failed" ? m._change.control.text : undefined;
  const [draft, setDraft, retained] = useRetainedText(editDraftKey(m, ctx), attempted ?? shownText(m));
  const { text, spans } = decode(draft);
  const cancel = () => { retained.discard(); store.discardFailedEdit(controlRef(m, ctx)); onDone(); };
  const area = useRef<HTMLTextAreaElement>(null);
  const formatting = useTextFormatting(area, m.id, text, spans, (value, refs) => setDraft(encode(value, refs)), store.host.platform === "browser");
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
  const change = (v: string) => setDraft(encode(v, shift(spans, text, v).kept));
  const save = async () => {
    const body = draft.trim();
    if (!body) return;
    if (body === shownText(m)) { cancel(); return; }
    const confirmed = retained.capture();
    const work = store.run((a) => a.edit({ ...controlRef(m, ctx), text: body }), "Edited");
    onDone();
    if (await work) confirmed();
  };
  return (
    <div className="flex flex-col gap-2">
      {formatting.controls(<textarea ref={area} value={text} onChange={(e) => change(e.target.value)} rows={3} aria-label="New text"
        onSelect={e => formatting.select(e.currentTarget)}
        onKeyDown={(e) => {
          if (formatting.key(e)) return;
          if (e.key === "Escape") { e.preventDefault(); cancel(); }
          if (e.key === "Enter" && !e.nativeEvent.isComposing && (e.metaKey || e.ctrlKey || !e.shiftKey && !e.altKey)) { e.preventDefault(); void save(); }
        }}
        className={"w-full resize-none overflow-y-auto rounded-xl bg-surface px-3 py-2 text-ink outline-none stroke focus-visible:outline-none " +
          (wide ? "max-h-[min(240px,45dvh)]" : "max-h-[min(140px,45dvh)]")} />, {floating: false})}
      {isRequest(m) && <p className="text-[14px] text-text-2">The agent keeps what it already got; nothing runs again.</p>}
      <div className="flex justify-end gap-2">
        <Button size="sm" variant="ghost" onClick={cancel}>Cancel</Button>
        <Button size="sm" variant="act" onClick={() => void save()} disabled={!text.trim()}>Save</Button>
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
            <h3 className="mb-1.5 text-[14px] font-bold uppercase tracking-wide text-muted">Where it is</h3>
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
            <h3 className="mb-1.5 text-[14px] font-bold uppercase tracking-wide text-muted">Before it was edited</h3>
            <p className="whitespace-pre-wrap rounded-2xl bg-surface px-3.5 py-2.5 stroke [overflow-wrap:anywhere]">{plain(m.body)}</p>
          </section>
        )}
        {m.deleted && isRequest(m) && m.body && (
          <section>
            <h3 className="mb-1.5 text-[14px] font-bold uppercase tracking-wide text-muted">What was sent to the agent</h3>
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
