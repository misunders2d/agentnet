// Telegram Android: tap the message, hold a word, drag, then refine either
// end. Keep the range in the original bubble, independent of OS selection.
import { useLayoutEffect, useRef, useState, type PointerEvent, type RefObject } from "react";
import { createPortal } from "react-dom";
import { useApp } from "../context";
import { useOwned } from "../owned";
import { quoteMax, type ReplyQuote } from "../reply-quote.mjs";
import { Button } from "../ui/Button";
import { focusComposer } from "./Composer.focus";

export type StartQuote = (e: PointerEvent) => boolean;
export const touchText = (target: EventTarget | null) => target instanceof Element &&
  !target.closest("a, button, input, textarea, summary, [role=button], [data-quote-skip], [data-quote-link], [data-spoiler]") &&
  target.closest("[data-quote-root]");

const byWord = Intl.Segmenter && new Intl.Segmenter(undefined, { granularity: "word" });

function hit(host: Element, x: number, y: number, word: boolean) {
  const tree = host.getRootNode();
  const point = document.caretPositionFromPoint?.(x, y, { shadowRoots: tree instanceof ShadowRoot ? [tree] : [] });
  const node = point?.offsetNode;
  if (!(node instanceof Text) || !point || !host.contains(node) || node.parentElement?.closest("[data-quote-skip],[data-quote-link],[data-spoiler]")) return;
  const r = document.createRange();
  r.setStart(node, point.offset);
  r.collapse(true);
  if (!word) return r;
  const segments = byWord.segment(node.data);
  // A caret on the right half of the last letter falls after the word.
  for (const i of [point.offset, point.offset - 1]) {
    const part = segments.containing(i);
    if (!part?.segment.trim()) continue;
    // Hit-test one character, even for an unbroken word spanning many lines.
    r.setStart(node, i);
    r.setEnd(node, i + 1);
    for (const box of r.getClientRects()) {
      if (x >= box.left && x <= box.right && y >= box.top - 3 && y <= box.bottom + 3) {
        r.setStart(node, part.index);
        r.setEnd(node, part.index + part.segment.length);
        return r;
      }
    }
  }
}

type Edge = "start" | "end";
type Drag = { anchor: Range; edge?: Edge; dx: number; dy: number };

function caretBox(range: Range, start: boolean) {
  const caret = range.cloneRange();
  caret.collapse(start);
  return caret.getBoundingClientRect();
}

export function InlineQuote({ bubble, begin, cancel, read, conv, y }: {
  bubble: RefObject<HTMLElement | null>; begin: RefObject<StartQuote | null>; cancel: () => void;
  read: (range: Range) => ReplyQuote | null; conv: string; y: number;
}) {
  const store = useApp();
  const { root, portals } = useOwned();
  const panel = useRef<HTMLDivElement>(null);
  const drag = useRef<Drag | null>(null);
  const [selection, setSelection] = useState<Range | null>(null);
  const [moving, setMoving] = useState(false);

  useLayoutEffect(() => {
    const el = bubble.current!, layer = panel.current!;
    begin.current = e => {
      const host = touchText(e.target);
      if (!host || !el.contains(host)) return false;
      const anchor = hit(host, e.clientX, e.clientY, true);
      if (!anchor) return false; // older WebView or blank space: keep the sheet
      drag.current = { anchor, dx: 0, dy: 0 };
      setSelection(anchor);
      setMoving(true);
      return true;
    };
    const outside = (e: globalThis.PointerEvent) => {
      if (!e.isPrimary || (!layer.contains(e.target as Node) && (!el.contains(e.target as Node) || !touchText(e.target)))) cancel();
    };
    const escape = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopPropagation();
      cancel();
    };
    const move = (e: TouchEvent) => {
      const d = drag.current;
      if (!d || e.touches.length > 1) return;
      // Until the hold wins, the timeline keeps its native vertical scroll.
      if (e.type === "touchmove" && e.cancelable) e.preventDefault();
      const host = el.querySelector("[data-quote-root]");
      const finger = e.changedTouches[0];
      const next = host && hit(host, finger.clientX + d.dx, finger.clientY + d.dy, !d.edge);
      if (!next) return;
      const r = d.anchor.cloneRange();
      if (d.edge === "start" || (!d.edge && next.compareBoundaryPoints(Range.START_TO_START, r) < 0)) {
        r.setStart(next.startContainer, next.startOffset);
      } else r.setEnd(next.endContainer, next.endOffset);
      if (!r.collapsed) setSelection(r);
    };
    // WebView can coalesce the last movement into the release.
    const end = (e: TouchEvent) => {
      // A short handle drag can synthesize a tap on the message underneath
      // before the handle resumes hit testing. That tap would cancel selection.
      if (drag.current?.edge && e.cancelable) e.preventDefault();
      move(e);
      drag.current = null;
      setMoving(false);
    };
    const stop = new AbortController(), options = { signal: stop.signal, capture: true };
    root.addEventListener("pointerdown", outside, options);
    root.addEventListener("keydown", escape, options);
    root.addEventListener("scroll", cancel, options);
    window.addEventListener("resize", cancel, options);
    for (const target of [el, layer]) {
      target.addEventListener("touchmove", move, { ...options, passive: false });
      target.addEventListener("touchend", end, { ...options, passive: false });
      target.addEventListener("touchcancel", cancel, options);
    }
    return () => { stop.abort(); begin.current = null; };
  }, [begin, bubble, cancel]);

  const valid = selection && !moving && read(selection);
  const submit = () => {
    const quote = selection && read(selection);
    if (!quote) return;
    cancel();
    store.setDraft(conv, { ...store.draft(conv), replyTo: quote.to, quote });
    focusComposer(root, conv);
  };
  // The original handle is the touch target through release. Keep it mounted
  // past the limit without measuring and painting every line of a long range.
  const oversized = selection && (selection.startContainer === selection.endContainer
    ? selection.endOffset - selection.startOffset : selection.toString().length) > quoteMax;
  const rects = selection && !oversized
    ? [...selection.getClientRects()].filter(r => r.width && r.height) : [];
  const first = rects[0] ?? (selection && caretBox(selection, true));
  const last = rects.at(-1) ?? (selection && caretBox(selection, false));
  // Keep the hint off the message, even when the tap was near its end.
  const box = bubble.current?.getBoundingClientRect();
  const above = box && box.top >= 82 ? box.top : first?.top ?? y;
  const below = box && box.bottom < innerHeight - 100 ? box.bottom : last?.bottom ?? y;
  const top = above >= 82 ? above - 74 : Math.min(innerHeight - 64, below + 40);
  const handle = (edge: Edge, x: number, box: DOMRect) =>
    <span data-quote-handle={edge} aria-hidden="true"
      // The touch stays bound to this node. Let caretPositionFromPoint see
      // the text underneath it during small adjustments and on release.
      className={"fixed grid size-11 touch-none place-items-center " + (moving ? "pointer-events-none" : "pointer-events-auto")}
      style={{ left: x - 22, top: edge === "start" ? box.top - 30 : box.bottom - 14 }}
      onPointerDown={e => {
        if (!selection || e.pointerType !== "touch") return;
        e.stopPropagation();
        drag.current = { anchor: selection, edge, dx: x - e.clientX, dy: box.top + box.height / 2 - e.clientY };
        setMoving(true);
      }}>
      <span className="size-4 rounded-full bg-agent-ink" />
    </span>;
  return createPortal(<div ref={panel} data-inline-quote className="pointer-events-none fixed inset-0 z-30 select-none text-ink">
    {rects.map(({ left, top, width, height }, i) =>
      <span key={i} className="fixed bg-agent-ink/25" style={{ left, top, width, height }} />)}
    {first && last && <>{handle("start", first.left, first)}{handle("end", last.right, last)}</>}
    {!moving && <div className="pointer-events-auto fixed left-1/2 flex w-max max-w-[95vw] -translate-x-1/2 items-center gap-2 rounded-2xl bg-surface px-2 text-sm shadow-pop stroke" style={{ top }}>
      <span role="status" className="w-max max-w-[55vw]">{!selection ? "Hold and drag to select text" : valid ? ""
        : oversized ? "Select up to 1,024 characters." : !selection.toString().trim() ? "Select a word."
        : "Leave out hidden text, shortened links and media."}</span>
      <Button variant="ghost" onClick={cancel}>Cancel</Button>
      {selection && <Button variant="act" disabled={!valid} onClick={submit}>Quote</Button>}
    </div>}
  </div>, portals);
}
