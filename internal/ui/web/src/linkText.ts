import { Lexer, type Token, type Tokens, type TokenizerThis, type MarkedOptions } from "marked";
import { hiddenText, maskSpoilers, spoilerRanges } from "./spoilers.mjs";
export { fieldSelection, formats, formatText } from "./features/TextFormatting.model";
export { hiddenText, maskSpoilers, spoilerRanges, replaceSpoilers } from "./spoilers.mjs";
export { localRunningDetail } from "./runningDetail";
export { requestResultText } from "./requestResult";

const entities: Record<string,string> = {amp:"&",lt:"<",gt:">",quot:'"',apos:"'",nbsp:" "};
export const markdownText = (s: string): string => s.replace(/&(#x[0-9a-f]{1,6}|#[0-9]{1,7}|[a-z]{2,6});/gi, (all, ref: string) => {
  if (ref[0] !== "#") return entities[ref.toLowerCase()] ?? all;
  const n = /^#x/i.test(ref) ? parseInt(ref.slice(2),16) : parseInt(ref.slice(1),10);
  return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : all;
});
type SpoilerMode = "mask" | "reveal" | "literal";
type Extensions = NonNullable<MarkedOptions["extensions"]>;

function underline(this: TokenizerThis, source: string): Tokens.Generic | undefined {
  const pair = /^\^\^(?!\^)([^\s^][^\n^]*?)\^\^(?!\^)/.exec(source);
  if (pair && !/\s$/.test(pair[1])) return {type: "underline", raw: pair[0], text: pair[1], tokens: this.lexer.inlineTokens(pair[1])};
}

// Canonical portable navigation anchors; the host still validates local access.
export const portableLink = (value: string): boolean => /^agentnet:\/\/open#realm=[0-9a-f]{32}&(?:conv=[0-9a-f]{64}&topic=(?:main|[0-9a-f]{32})|thread=[0-9a-f]{32})$/.test(value);

const portableStart = "agentnet://open#";
const portableBoundary = /(?:[(\["'“‘—]|(?:\p{Extended_Pictographic}|\p{Emoji_Modifier}|\p{Regional_Indicator})\uFE0F?)$/u;

// Bound both sides, including punctuation. An overlong uninterrupted word
// stays text, so truncation cannot turn a path or extended URL into a link.
const contextLimit = 256;
const whitespace = /\s/;
function portablePrefix(source: string, end: number): boolean {
  let start = end;
  while (start > 0 && end - start < contextLimit && !whitespace.test(source[start - 1])) start--;
  if (end - start === contextLimit) return false;
  const prefix = source.slice(start, end);
  return !prefix || /^link:$/i.test(prefix) || (portableBoundary.test(prefix) && !/[/:\\]/.test(prefix));
}

function portableAddress(source: string, start: number): string | undefined {
  const word = /^\S+/.exec(source.slice(start, start + contextLimit))?.[0];
  if (!word || word.length === contextLimit) return;
  const href = word.replace(/[.,!?;:)\]"'”’…]+$/, "");
  if (portableLink(href)) return href;
}

type PortableScan = { source: string; next: number; cursor: number };
const portableScans = new WeakMap<Lexer, PortableScan>();

class LinkLexer extends Lexer {
  inlineTokens(source: string, tokens?: Token[]): Token[] {
    if (!this.options.extensions?.startInline?.includes(startPortable)) return super.inlineTokens(source, tokens);
    // Each nested Markdown span has its own source and cursor. Restore the
    // enclosing scan when Marked returns to that span.
    const parent = portableScans.get(this);
    portableScans.set(this, {source, next: -1, cursor: 0});
    try {
      return super.inlineTokens(source, tokens);
    } finally {
      if (parent) portableScans.set(this, parent);
      else portableScans.delete(this);
    }
  }
}

function startPortable(this: { lexer: Lexer }, remaining: string): number {
  const scan = portableScans.get(this.lexer);
  if (!scan) return -1;
  // Marked passes source.slice(1). Its length identifies the current offset
  // within this inline span. Advance over each rejected candidate only once.
  const offset = scan.source.length - remaining.length;
  if (scan.next >= offset) return scan.next - offset;
  scan.cursor = Math.max(offset, scan.cursor);
  for (let at = scan.source.indexOf(portableStart, scan.cursor); at !== -1; at = scan.source.indexOf(portableStart, scan.cursor)) {
    scan.cursor = at + portableStart.length;
    if (portablePrefix(scan.source, at) && portableAddress(scan.source, at)) {
      scan.next = at;
      return at - offset;
    }
  }
  scan.cursor = scan.source.length;
  return -1;
}

function barePortable(this: TokenizerThis, source: string, tokens: Token[]): Tokens.Link | undefined {
  if (this.lexer.state.inLink || this.lexer.state.inRawBlock || !source.startsWith(portableStart)) return;
  const previous = tokens.at(-1);
  if (previous && !portablePrefix(previous.raw, previous.raw.length)) return;
  const href = portableAddress(source, 0);
  if (href) return {type: "link", raw: href, href, text: href, tokens: [{type: "text", raw: href, text: href}]};
}

const markdownOptions = { gfm: true, breaks: true };
const portableExtensions: Extensions = {
  renderers: {}, childTokens: {}, inline: [barePortable], startInline: [startPortable],
};
const underlineExtensions: Extensions = {
  ...portableExtensions,
  inline: [underline, ...portableExtensions.inline!],
  startInline: [source => source.indexOf("^^"), ...portableExtensions.startInline!],
};
const underlineOnly: Extensions = {
  renderers: {}, childTokens: {}, inline: [underline], startInline: [source => source.indexOf("^^")],
};
const markdownExtensions = (text: string) => text.includes(portableStart)
  ? (text.includes("^^") ? underlineExtensions : portableExtensions)
  : (text.includes("^^") ? underlineOnly : undefined);

export function markdownInlineTokens(text: string): Token[] {
  return new LinkLexer({ ...markdownOptions, extensions: markdownExtensions(text) }).inlineTokens(text);
}

export function markdownTokens(text: string, spoilers: SpoilerMode = "mask"): Token[] {
  if (!text.includes("||") || spoilers === "literal") {
    return new LinkLexer({ ...markdownOptions, extensions: markdownExtensions(text) }).lex(text);
  }
  if (spoilers === "mask") return markdownTokens(maskSpoilers(text), "literal");
  const ranges = spoilerRanges(text);
  if (!ranges.length) return markdownTokens(text, "literal");

  // Shield spans before block lexing. GFM otherwise splits on blank lines,
  // table pipes and quote markers before an inline tokenizer can see the pair.
  const occupied = new Set(Array.from(text.matchAll(/\uE000AN(\d+):/g), match => match[1]));
  let nonce = 0;
  while (occupied.has(String(nonce))) nonce++;
  const prefix = "\uE000AN" + nonce + ":";
  const seen = new Set<number>();
  const prose = markdownExtensions(text);
  const extensions: Extensions = {
    renderers: {}, childTokens: {},
    inline: [source => {
      if (!source.startsWith(prefix)) return;
      const match = /^(\d+)\uE001/.exec(source.slice(prefix.length));
      if (!match) return;
      const index = Number(match[1]);
      const range = ranges[index];
      if (!range) return;
      seen.add(index);
      return {type: "spoiler", raw: prefix + match[0], text: text.slice(range.start + 2, range.end - 2)};
    }, ...(prose?.inline ?? [])],
    startInline: [source => source.indexOf(prefix), ...(prose?.startInline ?? [])],
  };
  function shield(onlySeen = false) {
    let source = "", at = 0;
    for (const [index, range] of ranges.entries()) {
      if (onlySeen && !seen.has(index)) continue;
      source += text.slice(at, range.start) + prefix + index + "\uE001";
      at = range.end;
    }
    return source + text.slice(at);
  }
  const lex = (source: string) => new LinkLexer({ ...markdownOptions, extensions }).lex(source);
  const tokens = lex(shield());
  if (seen.size === ranges.length) return tokens;
  // GFM can consume a marker as literal code, HTML or a link destination.
  // A reparse can move text between tokens, even within the same layout.
  // Accept only expansion of each literal's own markers in place.
  const marker = new RegExp(prefix + "(\\d+)\uE001", "g");
  const expand = (value: string): string => value.replace(marker, (whole, index) => {
    const range = ranges[Number(index)];
    return range ? text.slice(range.start, range.end).replace(/\r\n?/g, "\n") : whole;
  });
  const restored = seen.size ? lex(shield(true)) : markdownTokens(text, "literal");
  return sameProse(tokens, restored, expand) ? restored : tokens;
}

const unindent = (value: string) => value.replace(/^[ \t]+/gm, "");

function sameProse(before: Token[], after: Token[], expand: (value: string) => string): boolean {
  return before.length === after.length && before.every((token, i) => {
    const a = token as Tokens.Generic, b = after[i] as Tokens.Generic;
    if (a.type !== b.type) return false;
    switch (a.type) {
      case "code":
        // The lexer strips list or fence indentation from the restored lines.
        return unindent(expand(a.text)) === unindent(b.text);
      case "codespan": case "html": return expand(a.text) === b.text;
      case "def": return expand(a.raw) === b.raw;
      case "link": case "image":
        if (a.autolink !== b.autolink || a.title !== b.title || expand(a.href) !== b.href) return false;
        if (a.href !== b.href && /\s/.test(b.href)) return false;
        if (a.autolink) return expand(a.text) === b.text;
        break;
      case "list": return sameProse(a.items, b.items, expand);
      case "table": {
        const aRows = [a.header, ...a.rows], bRows = [b.header, ...b.rows];
        return aRows.length === bRows.length && aRows.every((row, j) =>
          row.length === bRows[j].length && row.every((cell: Tokens.TableCell, k: number) => sameProse(cell.tokens, bRows[j][k].tokens, expand)));
      }
    }
    if (a.tokens && b.tokens) return sameProse(a.tokens, b.tokens, expand);
    return (a.text ?? a.raw) === (b.text ?? b.raw);
  });
}

// Marked keeps certain constructs (such as HTML and link destinations) as a
// single token. If they swallowed a placeholder, keep its replacement inert.
const unresolvedSpoiler = /\uE000AN\d+:\d+\uE001/g;
export const spoilerFallback = (text: string) => text.includes("\uE000AN") ? text.replace(unresolvedSpoiler, hiddenText) : text;
export const hasSpoilerPlaceholder = (text: string) => spoilerFallback(text) !== text;

// Only previews use this projection. Literal code/escapes and raw HTML remain
// text; the message's signed body, copy target and user-chosen title stay intact.
export function previewText(text: string): string {
  if (!text.includes("^^") && !text.includes("||") && !/[\\`*_~[\]<>!&#\n]|^\s*(?:[-+>]\s|\d+[.)]\s)/.test(text)) return text;
  const read = (tokens: Token[]): string => tokens.map(token => {
    const t = token as Tokens.Generic;
    if (t.type === "space" || t.type === "br") return "\n";
    if (t.type === "def" || t.type === "hr") return "";
    if (t.type === "list") return (t as Tokens.List).items.map(it => read(it.tokens)).join("\n") + "\n";
    if (t.type === "table") {
      const table=t as Tokens.Table;
      return [table.header,...table.rows].map(row=>row.map(c=>read(c.tokens)).join(" · ")).join("\n")+"\n";
    }
    const value=t.tokens ? read(t.tokens) : t.type === "text" ? markdownText(t.text) : t.text ?? t.raw;
    return value + (["paragraph","heading","blockquote","code"].includes(t.type) ? "\n" : "");
  }).join("");
  return read(markdownTokens(text));
}

// Presentation only. The original message and href remain the copy/open targets.
export function shortLinkLabel(label: string, href: string): string {
  if (label.length <= 64 || !/^https?:\/\//i.test(href)) return label;
  if (label !== href && `https://${label}` !== href && `http://${label}` !== href) return label;
  try {
    const url = new URL(href);
    // Include userinfo when present: never conceal a misleading authority.
    const authority = href.slice(href.indexOf("://") + 3).split(/[/?#]/, 1)[0];
    if (!url.hostname || authority.length > 60) return label;
    return authority + "/…";
  } catch { return label; }
}

export type LinkPart = string | { href: string; label: string };

// Plain-text skins (the Classic and Zoom packages in agentnet-skins) keep
// their formatting and take this as skins/shared/link-text.mjs (build.sh).
// Use the same Markdown lexer as Comic to recognize raw links without
// touching code or descriptive links.
export function rawLinkParts(text: string): LinkPart[] {
  if (!text.includes(portableStart) && (text.length <= 64 || !/https?:\/\/|www\./i.test(text))) return [text];
  const links: { start: number; end: number; href: string; label: string }[] = [];
  function scan(source: string, tokens: Token[], offset: number) {
    let cursor = 0;
    for (const token of tokens) {
      const at = source.indexOf(token.raw, cursor);
      if (at < 0) return; // A normalized construct stays plain text.
      cursor = at + token.raw.length;
      const t = token as Tokens.Generic;
      if (t.type === "link") {
        const label = shortLinkLabel(t.text, t.href);
        if (label !== t.text || portableLink(t.href)) links.push({ start: offset + at, end: offset + cursor, href: t.href, label: portableLink(t.href) ? markdownText(label) : label });
      } else if (!["code", "codespan", "html", "image"].includes(t.type)) {
        if (t.tokens) scan(t.raw, t.tokens, offset + at);
        else if (t.type === "list") scan(t.raw, (t as Tokens.List).items, offset + at);
        else if (t.type === "table") {
          const table = t as Tokens.Table;
          scan(t.raw, [table.header, ...table.rows].flatMap(row => row.flatMap(cell => cell.tokens)), offset + at);
        }
      }
    }
  }
  scan(text, new LinkLexer({ gfm: true, extensions: text.includes(portableStart) ? portableExtensions : undefined }).lex(text), 0);
  const parts: LinkPart[] = [];
  let cursor = 0;
  for (const link of links) {
    if (link.start < cursor) continue;
    parts.push(text.slice(cursor, link.start), { href: link.href, label: link.label });
    cursor = link.end;
  }
  parts.push(text.slice(cursor));
  return parts;
}
