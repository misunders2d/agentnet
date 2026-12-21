// The message rail: a slim column of ticks at the conversation's left edge,
// one per message of the open chat or topic (owner, 2026-11-27 and
// 2026-12-01: "the sidebar scroller, like in T3"). At rest it is one faint
// thin line whose darker segment marks the messages in view; hovering or
// focusing it opens the ladder of ticks, like Notion's page outline (owner,
// 2026-12-02: "a thin line that expands to ladder when hovered"). Ticks of
// the messages in view are lit; hovering or focusing a tick shows that message's first line
// and a few lines of the reply after it, as plain text, with when it was
// sent ("Yesterday, 4:42 PM", owner 2026-12-02); a click, Enter or
// Space jumps there.
//
// Reused from T3 Code's TimelineMinimap (github.com/pingdotgg/t3code at
// 03e9365d37f4ca3bf90e73046b50dc63bc589345, MIT): apps/web/src/components/
// chat/TimelineMinimap.tsx (one button over the rail, the pointer's height
// picks the item, arrows/Home/End move a roving item, Enter/Space select,
// a display-only card beside the strip), timelineMinimapItems.ts (bounded
// plain-text previews made only for the active item) and
// MessagesTimeline.logic.ts (8px natural spacing, strips closer than 5px
// merge, the pointer-to-item and item-to-strip math, the in-view state
// written straight to each strip's data attribute without a render).
// AgentNet's adaptations: a tick is a message (people, groups and agents
// alike), not a user turn; the reply is the next message by someone else;
// the text goes through the chat list's preview projection with spoilers
// masked; the rail shows only with a fine pointer on a screen at least
// 640px wide, and makes room left of a column that fills the pane.
import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent, type RefObject, type WheelEvent } from "react";
import { maskSpoilers, previewText } from "../linkText";
import { dayLabel, plain, timeOf } from "../model";
import { shownText, whoWrote, type AnyMsg, type Ctx } from "./Message.model";
import { replyText } from "../reply-quote.mjs";
import { mediaWords } from "./media-text.mjs";

const SPACING = 8;     // px between ticks while every tick fits
const MIN_STRIP = 5;   // px: ticks any closer share one strip
const MIN_ITEMS = 2;
const GUTTER = 44;     // px the rail needs left of the message column
const PREVIEW = 1500;  // characters of a message read for its card

/** The message rows ([data-mid]) a node is or contains, for mutation records. */
export const rowsWithin = (node: Node): HTMLElement[] => {
  if (!(node instanceof HTMLElement)) return [];
  const rows = [...node.querySelectorAll<HTMLElement>("[data-mid]")];
  return node.matches("[data-mid]") ? [node, ...rows] : rows;
};
export const railMarks = (n: number, height: number) =>
  height <= 0 ? 0 : Math.min(n, Math.max(2, Math.floor(height / MIN_STRIP) + 1));
export const railMarkOf = (i: number, n: number, marks: number) =>
  marks >= n ? i : Math.round((i / (n - 1)) * (marks - 1));
const percent = (i: number, n: number) => (n <= 1 ? 0 : (Math.max(0, Math.min(i, n - 1)) / (n - 1)) * 100);
const fromPointer = (n: number, top: number, height: number, y: number) =>
  n <= 0 || height <= 0 ? null : n === 1 ? 0 : Math.round(Math.max(0, Math.min(1, (y - top) / height)) * (n - 1));

// Plain text only: spoilers masked over the whole text before it is cut,
// then the same projection chat previews use (literal HTML stays text).
function preview(m: AnyMsg): string {
  const text = replyText(shownText(m)); // a quote reply previews its own text (MEL-905)
  if (!text) return "";
  return previewText(plain(maskSpoilers(mediaWords(text)).slice(0, PREVIEW))).replace(/[ \t]+/g, " ").trim();
}

function card(items: AnyMsg[], i: number, ctx: Ctx) {
  const m = items[i];
  const who = whoWrote(m, ctx);
  const text = preview(m);
  const lines = text.split("\n").map(l => l.trim()).filter(Boolean);
  const files = ("attachments" in m && m.attachments) || [];
  const at = m.at || "", sent = at && Number.isFinite(new Date(at).getTime()) ? dayLabel(at) + ", " + timeOf(at) : "";
  const title = m.deleted ? "Deleted message" : lines[0] || (files.length ? files.map(f => f.name).join(", ") : "Message");
  for (let j = i + 1; j < items.length; j++) {
    const r = whoWrote(items[j], ctx);
    if (r.key === who.key || items[j].deleted) continue;
    const reply = preview(items[j]).replace(/\s*\n\s*/g, " ");
    if (reply) return { who: who.name, at, sent, title, by: r.name, snippet: reply };
    break;
  }
  return { who: who.name, at, sent, title, by: "", snippet: lines.slice(1).join(" ") };
}

export const MessageRail = memo(function MessageRail({ items, ctx, box, log, onSelect }: {
  items: AnyMsg[]; ctx: Ctx;
  box: RefObject<HTMLDivElement | null>;   // the scrolling timeline
  log: RefObject<HTMLDivElement | null>;   // its message column
  onSelect: (id: string) => void;
}) {
  const rail = useRef<HTMLDivElement>(null);
  const hit = useRef<HTMLButtonElement>(null);
  const strips = useRef<(HTMLSpanElement | null)[]>([]);
  const segment = useRef<HTMLSpanElement>(null);
  const [active, setActive] = useState<number | null>(null);
  const [height, setHeight] = useState(0);
  const current = useRef<number | null>(null);
  const paint = useRef(() => {});
  const n = items.length;
  // The CSS-hidden rail has no height on touch and narrow screens. Keep
  // its resize target, but build no ticks or row observer until it appears.
  const marks = n < MIN_ITEMS ? 0 : railMarks(n, height);
  const ticks = useMemo(() => {
    if (!marks) return [];
    const groups: string[][] = Array.from({ length: marks }, () => []);
    items.forEach((m, i) => groups[railMarkOf(i, items.length, marks)].push(m.id));
    return groups.map(ids => ids.join(" "));
  }, [items, marks]);
  const at = active !== null && active < n ? active : null;
  const shown = useMemo(() => at === null ? null : card(items, at, ctx), [items, at, ctx]);

  // The rail's own height decides how many strips fit.
  useEffect(() => {
    const el = hit.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setHeight(Math.round(e.contentRect.height)));
    ro.observe(el);
    return () => ro.disconnect();
  }, [n >= MIN_ITEMS]);

  // A column that fills the pane makes room for a rail that is shown; a
  // wide pane keeps the rail in its gutter. Sizes are read only on resize.
  useEffect(() => {
    const root = box.current, column = log.current, el = rail.current;
    if (!root || !column || !el) return;
    const place = () => {
      const visible = n >= MIN_ITEMS && getComputedStyle(el).display !== "none";
      const pad = visible && (root.clientWidth - column.offsetWidth) / 2 < GUTTER ? "pad" : "";
      if ((column.dataset.rail || "") !== pad) { if (pad) column.dataset.rail = pad; else delete column.dataset.rail; }
    };
    const ro = new ResizeObserver(place);
    ro.observe(root);
    place();
    return () => { ro.disconnect(); delete column.dataset.rail; };
  }, [box, log, n >= MIN_ITEMS]);

  // Which messages are in view, from one intersection observer over the
  // mounted rows; lit strips are written to the DOM in one frame, never
  // through a render, and nothing is measured on scroll.
  useEffect(() => {
    const root = box.current, column = log.current;
    if (!root || !column || !marks) return;
    const index = new Map(items.map((m, i) => [m.id, i]));
    const visible = new Set<number>(), rows = new Map<Element, number>();
    let frame: number | undefined;
    const draw = () => {
      frame = undefined;
      const count = strips.current.length, lit = new Set<number>();
      let first: number | null = null;
      let lo = Infinity, hi = -Infinity;
      for (const i of visible) { const j = railMarkOf(i, n, count); lit.add(j); lo = Math.min(lo, j); hi = Math.max(hi, j); if (first === null || i < first) first = i; }
      current.current = first;
      const seg = segment.current;
      if (seg) {
        const top = lit.size ? percent(lo, count) : 0, h = lit.size ? percent(hi, count) - top : 0;
        seg.style.top = top + "%"; seg.style.height = `calc(${h}% + 4px)`; seg.hidden = !lit.size;
      }
      strips.current.forEach((s, j) => { if (!s) return; const v = lit.has(j) ? "true" : "false"; if (s.dataset.inView !== v) s.dataset.inView = v; });
    };
    paint.current = () => { if (frame === undefined) frame = requestAnimationFrame(draw); };
    const io = new IntersectionObserver(entries => {
      for (const e of entries) {
        const i = rows.get(e.target);
        if (i === undefined) continue;
        if (e.isIntersecting) visible.add(i); else visible.delete(i);
      }
      paint.current();
    }, { root });
    const add = (row: HTMLElement) => {
      const i = index.get(row.dataset.mid || "");
      if (i !== undefined && column.contains(row) && !rows.has(row)) { rows.set(row, i); io.observe(row); }
    };
    const drop = (row: HTMLElement) => {
      const i = rows.get(row);
      if (i === undefined || column.contains(row)) return;
      io.unobserve(row);
      rows.delete(row);
      if (visible.delete(i)) paint.current();
    };
    // A page of older rows touches only the rows it adds or removes: the
    // mutation records name them, so a prepend never rescans the retained log.
    const mo = new MutationObserver(records => {
      for (const r of records) {
        for (const n of r.removedNodes) rowsWithin(n).forEach(drop);
        for (const n of r.addedNodes) rowsWithin(n).forEach(add);
      }
    });
    mo.observe(column, { childList: true, subtree: true });
    rowsWithin(column).forEach(add);
    paint.current();
    return () => {
      mo.disconnect(); io.disconnect();
      if (frame !== undefined) cancelAnimationFrame(frame);
      paint.current = () => {};
    };
  }, [items, box, log, marks > 0]);
  useLayoutEffect(() => { strips.current.length = marks; paint.current(); }, [marks]);

  if (n < MIN_ITEMS) return <div ref={rail} hidden />;

  // The button reaches 8px past the end ticks; those margins pick the end messages.
  const pick = (e: MouseEvent<HTMLElement>) => { const r = e.currentTarget.getBoundingClientRect(); return fromPointer(n, r.top + 8, r.height - 16, e.clientY); };
  const move = (d: number) => setActive(a => Math.max(0, Math.min(n - 1, (a ?? current.current ?? n - 1) + d)));
  const key = (e: KeyboardEvent<HTMLButtonElement>) => {
    const k = e.key;
    if (k === "ArrowDown" || k === "ArrowUp") { e.preventDefault(); move(k === "ArrowDown" ? 1 : -1); }
    else if (k === "Home") { e.preventDefault(); setActive(0); }
    else if (k === "End") { e.preventDefault(); setActive(n - 1); }
    else if (k === "Escape" && at !== null) { e.preventDefault(); e.stopPropagation(); setActive(null); }
    else if (k === "Enter" || k === " ") { e.preventDefault(); const i = at ?? current.current; if (i !== null) { setActive(i); onSelect(items[i].id); } }
  };
  // The rail does not scroll; a wheel over it scrolls the messages.
  const wheel = (e: WheelEvent) => { const el = box.current; if (el) el.scrollTop += e.deltaMode === 1 ? e.deltaY * 16 : e.deltaMode === 2 ? e.deltaY * el.clientHeight : e.deltaY; };
  const activeMark = at === null ? null : railMarkOf(at, n, marks);
  const open = at !== null;

  return (
    <div ref={rail} data-part="message-rail" className="pointer-events-none absolute inset-y-0 left-2 z-20 hidden w-8 sm:[@media(pointer:fine)]:block" onWheel={wheel}>
      <div className="absolute inset-x-0 top-1/2 -translate-y-1/2" style={{ height: `min(${(n - 1) * SPACING}px, max(4rem, calc(100% - 12rem)))` }}>
        <button ref={hit} type="button" data-part="message-rail-ticks"
          aria-label={shown ? "Jump to message: " + shown.title : "Messages in this chat: " + n + ". Arrow keys choose one, Enter jumps to it."}
          className="pointer-events-auto absolute -inset-y-2 inset-x-0 cursor-pointer rounded-md bg-transparent"
          onMouseDown={e => e.preventDefault()}
          onMouseMove={e => setActive(pick(e))}
          onMouseLeave={e => { if (!e.currentTarget.matches(":focus-visible")) setActive(null); }}
          onClick={e => { const i = e.detail === 0 ? at ?? current.current : pick(e); if (i !== null) onSelect(items[i].id); }}
          onFocus={() => setActive(a => a ?? current.current ?? n - 1)}
          onBlur={() => setActive(null)}
          onKeyDown={key}>
          {/* At rest: one thin line, its darker segment over the messages in view. */}
          <span aria-hidden="true" data-part="message-rail-line" data-open={open ? "true" : undefined}
            className={"pointer-events-none absolute left-1 inset-y-2 w-0.5 rounded-full bg-muted/30 transition-opacity duration-150 motion-reduce:transition-none " + (open ? "opacity-0" : "opacity-100")}>
            <span ref={segment} className="absolute inset-x-0 -translate-y-0.5 rounded-full bg-ink/70" />
          </span>
          <span aria-hidden="true" className={"pointer-events-none absolute inset-x-0 inset-y-2 transition-opacity duration-150 motion-reduce:transition-none " + (open ? "opacity-100" : "opacity-0")}>
            {ticks.map((ids, j) => {
              const d = activeMark === null ? null : Math.abs(j - activeMark);
              return (
                // Only transform and opacity change: lit strips flip on every scroll.
                <span key={j} data-rail-tick={ids} data-active={d === 0 ? "true" : undefined}
                  ref={el => { strips.current[j] = el; }}
                  className={"absolute left-1 h-0.5 w-5 origin-left -translate-y-1/2 rounded-full bg-muted/45 transition-transform duration-150 motion-reduce:transition-none after:absolute after:inset-0 after:rounded-full after:bg-ink after:opacity-0 after:transition-opacity after:duration-150 after:motion-reduce:transition-none data-[in-view=true]:after:opacity-80 data-[active=true]:after:opacity-100 " +
                    (d === 0 ? "scale-x-100" : d === 1 ? "scale-x-[0.75]" : "scale-x-[0.5] [&[data-in-view=true]]:scale-x-[0.8]")}
                  style={{ top: percent(j, marks) + "%" }} />
              );
            })}
          </span>
        </button>
        {shown && at !== null && (
          // Display only: the strip keeps tracking the pointer under it.
          <div role="tooltip" data-part="message-rail-card" className="pointer-events-none absolute left-9 w-[min(20rem,calc(100vw-7rem))] -translate-y-1/2 rounded-xl border border-outline/25 bg-surface p-3 text-left shadow-pop-sm"
            style={{ top: percent(at, n) + "%" }}>
            <span className="flex items-baseline gap-2 text-[14px] font-semibold text-muted">
              <span className="min-w-0 truncate">{shown.who}</span>
              {shown.sent && <time dateTime={shown.at} data-part="message-rail-time" className="ml-auto shrink-0 font-normal tnum">{shown.sent}</time>}
            </span>
            <span className="block truncate text-[14px] font-semibold leading-5 text-ink">{shown.title}</span>
            {shown.snippet && (
              // line-clamp-3 sets display:-webkit-box itself; a separate `block` class sorts after it and undoes the clamp (MEL-891).
              <span className="mt-1 line-clamp-3 text-[14px] leading-5 text-text-2 [overflow-wrap:anywhere]">
                {shown.by && <span className="font-semibold">{shown.by}: </span>}{shown.snippet}
              </span>
            )}
          </div>
        )}
      </div>
    </div>
  );
});
