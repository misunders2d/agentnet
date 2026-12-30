// MEL-905. Native long-press belongs to message actions. Some WebViews do
// not provide selection handles, so keep both endpoints in the sheet.
import { useLayoutEffect, useMemo, useRef, useState, type MouseEvent } from "react";
import { IconChevronLeft, IconChevronRight } from "@tabler/icons-react";
import { quoteLeaves, type QuoteLeaf } from "../quote-source";
import { quoteMax, sliceQuote, type ReplyQuote } from "../reply-quote.mjs";
import { Button, IconButton } from "../ui/Button";
import { Sheet } from "../ui/Sheet";

type Span = { start: number; end: number };
type Chunk = Span & { label?: string };

function lowerBound(values: number[], at: number) {
  let lo = 0, hi = values.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (values[mid] < at) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

// Index once in signed projection coordinates. Each label, even a link
// spanning several formatting leaves, has only its two visible boundaries.
function selectable(leaves: QuoteLeaf[]) {
  const text = leaves.map(l => l.text).join("");
  const words: Span[] = [], starts: number[] = [], edges: number[] = [], blocked: number[] = [], chunks: Chunk[] = [];
  const byWord = Intl.Segmenter && new Intl.Segmenter(undefined, { granularity: "word" });
  const byChar = Intl.Segmenter && new Intl.Segmenter(undefined, { granularity: "grapheme" });
  let at = 0, from = 0;
  const flush = (end: number) => {
    if (from < end) chunks.push({ start: from, end });
    from = end;
  };
  const word = (start: number, end: number) => {
    // Bound hit testing to a short run, without creating a node per word.
    if (words.length % 64 === 0) flush(start);
    starts.push(start);
    words.push({ start, end });
  };
  for (const leaf of leaves) {
    const end = at + leaf.text.length;
    if (leaf.pickerLabel === "") {
      chunks[chunks.length - 1].end = from = end;
    } else if (leaf.kind === "spoiler" || leaf.pickerLabel !== undefined) {
      flush(at);
      chunks.push({ start: at, end, label: leaf.pickerLabel ?? leaf.text });
      from = end;
      blocked.push(at);
      edges.push(at);
    } else if (leaf.kind === "mention") {
      word(at, end);
      edges.push(at);
    } else {
      if (byWord) {
        for (const { segment, index } of byWord.segment(leaf.text)) {
          if (segment.trim()) word(at + index, at + index + segment.length);
        }
      } else for (const m of leaf.text.matchAll(/\S+/gu)) word(at + m.index!, at + m.index! + m[0].length);
      if (byChar) for (const { index } of byChar.segment(leaf.text)) edges.push(at + index);
      else for (const m of leaf.text.matchAll(/./gsu)) edges.push(at + m.index!);
    }
    at = end;
  }
  flush(at);
  edges.push(at);
  return { text, words, starts, edges, blocked, chunks };
}

export function QuotePicker({ body, onCancel, onQuote }: {
  body: string; onCancel: () => void; onQuote: (q: Omit<ReplyQuote, "to">) => void;
}) {
  const leaves = useMemo(() => quoteLeaves(body), [body]);
  const { text, words, starts, edges, blocked, chunks } = useMemo(() => selectable(leaves), [leaves]);
  const [selection, setSelection] = useState<Span | null>(null);
  const [anchored, setAnchored] = useState(false);
  const [cursor, setCursor] = useState(0);
  const [navigating, setNavigating] = useState(false);
  const active = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    if (navigating) active.current?.scrollIntoView({ block: "nearest" });
  }, [cursor, navigating]);
  const choose = (index: number) => {
    const word = words[index], anchor = anchored && selection;
    setCursor(index);
    setSelection(anchor ? { start: Math.min(anchor.start, word.start), end: Math.max(anchor.end, word.end) } : word);
    setAnchored(!anchor);
  };
  // DOM ranges work inside the skin's shadow root, including on WebViews
  // without shadow-aware caretPositionFromPoint. Never alter native selection.
  const tap = (event: MouseEvent<HTMLDivElement>) => {
    const el = event.target as HTMLElement, node = el.firstChild;
    if (!el.hasAttribute("data-at") || !(node instanceof Text)) return;
    const at = Number(el.dataset.at), range = document.createRange();
    for (let i = Math.max(0, lowerBound(starts, at) - 1); i < words.length && words[i].start < at + node.length; i++) {
      const { start, end } = words[i];
      if (end <= at) continue;
      range.setStart(node, Math.max(start - at, 0));
      range.setEnd(node, Math.min(end - at, node.length));
      for (const r of range.getClientRects()) {
        if (event.clientX >= r.left && event.clientX <= r.right && event.clientY >= r.top && event.clientY <= r.bottom) {
          setNavigating(false);
          choose(i);
          return;
        }
      }
    }
  };
  const { start, end } = selection || { start: 0, end: 0 };
  const crosses = blocked[lowerBound(blocked, start)] < end;
  const excerpt = crosses ? "" : text.slice(start, end).trim();
  const valid = !!excerpt && excerpt.length <= quoteMax;
  const submit = () => {
    const quote = valid && sliceQuote(leaves, start, end);
    if (quote) onQuote(quote);
  };
  const adjust = (edge: "start" | "end", delta: number) => {
    const next = edges[lowerBound(edges, edge === "start" ? start : end) + delta];
    const disabled = !selection || next === undefined || (edge === "start" ? next >= end : next <= start);
    return <IconButton label={"Move " + edge + (delta < 0 ? " earlier" : " later")} disabled={disabled}
      className="bg-surface stroke disabled:bg-sunken disabled:text-muted"
      onClick={() => { setAnchored(false); setSelection({ start, end, [edge]: next }); }}>
      {delta < 0 ? <IconChevronLeft size={20} /> : <IconChevronRight size={20} />}
    </IconButton>;
  };
  const current = words[cursor];
  const render = (chunk: Chunk) => {
    if (chunk.label !== undefined) return <span key={chunk.start} className="text-muted">{chunk.label}</span>;
    const cuts = [start, end, ...(navigating && current ? [current.start, current.end] : [])]
      .filter(x => x > chunk.start && x < chunk.end).sort((a, b) => a - b);
    let at = chunk.start;
    return [...new Set([...cuts, chunk.end])].map(to => {
      const left = at;
      at = to;
      const focused = navigating && current && left >= current.start && to <= current.end;
      const Tag = start <= left && end >= to ? "mark" : "span";
      return <Tag key={left} data-at={left} ref={focused ? active : undefined}
        className={(Tag === "mark" ? "bg-agent-ink text-canvas " : "") + (focused ? "outline outline-2" : "")}>{text.slice(left, to)}</Tag>;
    });
  };
  return <Sheet open onOpenChange={open => { if (!open) onCancel(); }} title="Select text"
    description={<span className="[@media(max-height:480px)]:hidden">Tap the first and last words. Use the arrows to adjust by character.</span>}
    footer={<>
      {current && <div className="sr-only focus-within:not-sr-only focus-within:flex items-center gap-2">
        <input type="range" aria-label="Word" aria-valuetext={text.slice(current.start, current.end) + ", " + (cursor + 1) + " of " + words.length}
          min={0} max={words.length - 1} value={cursor} onFocus={() => setNavigating(true)}
          onChange={e => { setNavigating(true); setCursor(e.target.valueAsNumber); }}
          onKeyDown={e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); choose(cursor); } }} />
        <Button size="sm" onClick={() => choose(cursor)}>Select word</Button>
      </div>}
      <div className="flex flex-wrap justify-between gap-2 text-sm font-semibold">
        {(["start", "end"] as const).map(edge => <div className="flex items-center gap-1" key={edge}>
          {adjust(edge, -1)}{edge === "start" ? "Start" : "End"}{adjust(edge, 1)}
        </div>)}
      </div>
      <p role="status" aria-atomic="true" className="my-2 text-sm text-text-2">
        {!current ? "No text here can be quoted." : crosses ? "Leave out hidden text, shortened links and media."
          : excerpt.length > quoteMax ? "Select up to 1,024 characters."
          : !valid ? "Choose a word to begin." : anchored ? "Choose the last word or quote this word." : "Choose another word to start over."}
        {selection && <span className="sr-only"> Start {start + 1}, end {end}. {valid ? "Selected: " + excerpt : "Cannot quote this selection."}</span>}
      </p>
      <div className="flex justify-end gap-2">
        <Button variant="ghost" onClick={onCancel}>Cancel</Button>
        <Button variant="act" disabled={!valid} onClick={submit}>Quote</Button>
      </div>
    </>}>
    <div data-quote-picker onClick={tap} className="select-none touch-pan-y whitespace-pre-wrap rounded-xl bg-surface p-3 text-[18px] leading-loose [overflow-wrap:anywhere]">
      {chunks.map(render)}
    </div>
  </Sheet>;
}
