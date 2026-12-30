// MEL-905. Keep selection inside the message sheet. Native long-press belongs
// to message actions and some WebViews do not provide selection handles.
import { useMemo, useState } from "react";
import { IconChevronLeft, IconChevronRight } from "@tabler/icons-react";
import { quoteLeaves, type QuoteLeaf } from "../quote-source";
import { quoteMax, sliceQuote, type ReplyQuote } from "../reply-quote.mjs";
import { Button, IconButton } from "../ui/Button";
import { Sheet } from "../ui/Sheet";
import { mediaFromText } from "./media-pack.mjs";
import { mediaLabel } from "./media-text.mjs";

type Span = { start: number; end: number };
type Word = Span & { text: string; blocked: boolean };

// Offsets always refer to the signed body's projection, including the full
// width of an unquotable link. No lookup by selected words or by URL.
function selectable(leaves: QuoteLeaf[]) {
  const words: Word[] = [], edges: number[] = [];
  const byWord = Intl.Segmenter && new Intl.Segmenter(undefined, { granularity: "word" });
  const byChar = Intl.Segmenter && new Intl.Segmenter(undefined, { granularity: "grapheme" });
  let at = 0;
  for (const leaf of leaves) {
    const item = mediaFromText(leaf.text);
    const blocked = leaf.kind === "spoiler" || leaf.shortLabel !== undefined || !!item;
    if (blocked || leaf.kind === "mention") {
      words.push({ start: at, end: at + leaf.text.length, text: leaf.shortLabel ?? (item ? mediaLabel(item) : leaf.text), blocked });
      edges.push(at);
    } else {
      // Older engines without Segmenter still step by Unicode code point.
      const parts = byWord ? byWord.segment(leaf.text) : Array.from(leaf.text.matchAll(/\s+|\S+/gu), m => ({ segment: m[0], index: m.index! }));
      for (const { segment, index } of parts) {
        words.push({ start: at + index, end: at + index + segment.length, text: segment, blocked: false });
      }
      if (byChar) for (const { index } of byChar.segment(leaf.text)) edges.push(at + index);
      else for (const m of leaf.text.matchAll(/./gsu)) edges.push(at + m.index!);
    }
    at += leaf.text.length;
  }
  edges.push(at);
  return { words, edges };
}

export function QuotePicker({ body, onCancel, onQuote }: {
  body: string; onCancel: () => void; onQuote: (q: Omit<ReplyQuote, "to">) => void;
}) {
  const leaves = useMemo(() => quoteLeaves(body), [body]);
  const { words, edges } = useMemo(() => selectable(leaves), [leaves]);
  const [selection, setSelection] = useState<Span | null>(null);
  const [anchored, setAnchored] = useState(false);
  const tap = (word: Span) => {
    const anchor = anchored && selection;
    setSelection(anchor ? { start: Math.min(anchor.start, word.start), end: Math.max(anchor.end, word.end) } : word);
    setAnchored(!anchor);
  };
  const { start, end } = selection || { start: 0, end: 0 };
  const available = words.some(w => !w.blocked && w.text.trim());
  const blocked = words.some(w => w.blocked && w.start < end && w.end > start);
  const quote = !blocked && sliceQuote(leaves, start, end);
  const adjust = (edge: "start" | "end", delta: number) => {
    const next = edges[edges.indexOf(edge === "start" ? start : end) + delta];
    const disabled = !selection || next === undefined || (edge === "start" ? next >= end : next <= start);
    return <IconButton label={"Move " + edge + (delta < 0 ? " earlier" : " later")} disabled={disabled}
      className="bg-surface stroke disabled:bg-sunken disabled:text-muted"
      onClick={() => { setAnchored(false); setSelection({ start, end, [edge]: next }); }}>
      {delta < 0 ? <IconChevronLeft size={20} /> : <IconChevronRight size={20} />}
    </IconButton>;
  };
  return <Sheet open onOpenChange={open => { if (!open) onCancel(); }} title="Select text"
    description={<span className="[@media(max-height:480px)]:hidden">Tap the first and last words. Use the arrows to adjust by character.</span>}
    footer={<>
      <div className="flex flex-wrap justify-between gap-2 text-sm font-semibold">
        {(["start", "end"] as const).map(edge => <div className="flex items-center gap-1" key={edge}>
          {adjust(edge, -1)}{edge === "start" ? "Start" : "End"}{adjust(edge, 1)}
        </div>)}
      </div>
      <p role="status" className="my-2 text-sm text-text-2">{!available ? "No text here can be quoted."
        : blocked ? "Leave out hidden text, shortened links and media."
        : end - start > quoteMax ? "Select up to 1,024 characters."
        : !quote ? "Tap a word to begin." : anchored ? "Tap the last word or quote this word." : "Tap another word to start over."}</p>
      <div className="flex justify-end gap-2">
        <Button variant="ghost" onClick={onCancel}>Cancel</Button>
        <Button variant="act" disabled={!quote} onClick={() => quote && onQuote(quote)}>Quote</Button>
      </div>
    </>}>
    <div data-quote-picker className="select-none touch-pan-y whitespace-pre-wrap rounded-xl bg-surface p-3 text-[18px] leading-loose [overflow-wrap:anywhere]">
      {words.map(w => {
        if (w.blocked) return <span key={w.start} className="text-muted">{w.text}</span>;
        const left = Math.max(start - w.start, 0), right = Math.min(end - w.start, w.text.length);
        return <span key={w.start} onClick={w.text.trim() ? () => tap(w) : undefined}>{left < right ? <>
          {w.text.slice(0, left)}<mark className="bg-agent-ink text-canvas">{w.text.slice(left, right)}</mark>{w.text.slice(right)}
        </> : w.text}</span>;
      })}
    </div>
  </Sheet>;
}
