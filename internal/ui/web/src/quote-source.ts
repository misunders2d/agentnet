// The quote projection of a message (MEL-905): its shown text as leaves, in
// the order Markdown.tsx renders them. Every client rebuilds the same leaves
// from the signed body, so a quote's AT/LEN (reply-quote.mjs) mean the same
// place everywhere. Mentions use the label written in the body, not the name a
// device shows today; spoilers are one masked leaf, never their words.
import { type Token, type Tokens } from "marked";
import { parseCollective } from "./collective-mentions.mjs";
import { mediaLines } from "./features/media-lines";
import { mediaText } from "./features/media-pack.mjs";
import { mediaLabel } from "./features/media-text.mjs";
import { hasSpoilerPlaceholder, hiddenText, markdownText, markdownTokens, shortLinkLabel, spoilerFallback } from "./linkText";
import { parseQuote } from "./reply-quote.mjs";

export type QuoteLeaf = { text: string; kind: "text" | "mention" | "spoiler" | "break" | "gap"; marks?: string[]; pickerLabel?: string };

const mentionHref = /^agentnet:(person|guest|agent)\/([A-Za-z0-9_-]{1,64})$/;

/** quoteLeaves: the leaves of a message body, without the body's own quote. */
export function quoteLeaves(body: string): QuoteLeaf[] {
  const text = parseQuote(body)?.rest ?? body;
  const out: QuoteLeaf[] = [];
  const brk = () => { if (out.length && out[out.length - 1].kind !== "break") out.push({ text: "\n", kind: "break" }); };
  const leaf = (t: string, marks: string[], kind: QuoteLeaf["kind"] = "text") => { if (t) out.push(marks.length ? { text: t, kind, marks } : { text: t, kind }); };
  const inline = (tokens: Token[], marks: string[]) => { for (const t of tokens) span(t as Tokens.Generic, marks); };
  function span(t: Tokens.Generic, marks: string[]) {
    switch (t.type) {
      case "text": if (t.tokens) inline(t.tokens, marks); else leaf(markdownText(spoilerFallback(t.text)), marks); return;
      case "escape": case "html": leaf(spoilerFallback(t.text), marks); return;
      case "strong": inline(t.tokens || [], [...marks, "b"]); return;
      case "em": inline(t.tokens || [], [...marks, "i"]); return;
      case "del": inline(t.tokens || [], [...marks, "s"]); return;
      case "underline": inline(t.tokens || [], [...marks, "u"]); return;
      case "codespan": leaf(spoilerFallback(t.text), [...marks, "code"]); return;
      case "spoiler": out.push({ text: hiddenText, kind: "spoiler" }); return;
      case "br": brk(); return;
      case "checkbox": return;
      case "link": {
        const l = t as Tokens.Link;
        if ((parseCollective(l.href) || mentionHref.test(l.href)) && l.text.startsWith("@")) { leaf(l.text, marks, "mention"); return; }
        const first = out.length;
        inline(l.tokens || [], marks);
        // The picker must show only the same shortened label as the bubble.
        // Retain every original leaf and offset for quotes after the link.
        const label = hasSpoilerPlaceholder(l.text + l.href + (l.title || "")) ? l.text : shortLinkLabel(l.text, l.href);
        if (label !== l.text) for (let i = first; i < out.length; i++) out[i].pickerLabel = i === first ? label : "";
        return;
      }
      case "image": leaf(spoilerFallback((t as Tokens.Image).text || (t as Tokens.Image).href), marks); return;
      default: leaf(spoilerFallback(t.raw), marks);
    }
  }
  function block(t: Tokens.Generic, top = false) {
    switch (t.type) {
      case "space": case "def": case "hr": return;
      case "paragraph": {
        // Only top-level paragraph lines become pictures in Markdown.
        const parts = top && mediaLines(t);
        if (!parts) inline(t.tokens || [], []);
        else for (const part of parts) {
          if (Array.isArray(part)) inline(part, []);
          else out.push({ text: mediaText(part), kind: "text", pickerLabel: mediaLabel(part) });
          brk();
        }
        break;
      }
      case "heading": inline(t.tokens || [], []); break;
      case "text": if (t.tokens) inline(t.tokens, []); else leaf(markdownText(spoilerFallback(t.text)), []); break;
      case "code": for (const [i, line] of spoilerFallback((t as Tokens.Code).text).split("\n").entries()) { if (i) brk(); leaf(line, ["code"]); } break;
      case "blockquote": for (const c of t.tokens || []) block(c as Tokens.Generic); break;
      case "list": for (const it of (t as Tokens.List).items) { for (const c of it.tokens) block(c as Tokens.Generic); brk(); } break;
      case "table": {
        const tb = t as Tokens.Table;
        for (const row of [tb.header, ...tb.rows]) { for (const [i, c] of row.entries()) { if (i) leaf(" ", [], "gap"); inline(c.tokens, []); } brk(); }
        break;
      }
      default: if (t.tokens) inline(t.tokens, []); else leaf(spoilerFallback(t.raw), []);
    }
    brk();
  }
  for (const t of markdownTokens(text, "reveal")) block(t as Tokens.Generic, true);
  while (out.length && out[out.length - 1].kind === "break") out.pop();
  return out;
}
