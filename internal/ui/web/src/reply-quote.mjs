// Reply with a quote (MEL-905), as Telegram's "Reply with quote": a person
// selects part of a message and replies to that part. Telegram carries the
// fragment beside the reply as formatted text plus its position in the
// original (tdlib td_api.tl inputTextQuote {text, position}, rev
// d18edaa2992e9caf2968d44b5fb8bec52ebd1e66).
//
// AgentNet adds no wire field. The reply's parent is the message's existing
// signed, persisted display parent (envelope Inner.Quote, the UI's m.quote),
// sent as `quote` (DM/group, device), via `reply_to` (ask; askOutgoing) or
// `quote` (/api/request/followup); ReplyTo/Followup stay the execution binding.
// The fragment rides in the reply body as a Markdown blockquote whose last line
// is an explicit, versioned marker:
//
//   > fragment line
//   > another line
//   > [](agentnet:quote/v1/PARENT/AT/LEN)
//
//   reply text
//
// PARENT must name that same display parent (its id or logical id); it never
// selects a parent itself. AT and LEN are UTF-16 offsets in the parent's quote
// projection (quoteLeaves in quote-source.ts), inside its bounds. Only a
// blockquote ending in this exact marker is a quote; a hand-typed blockquote,
// however similar, stays an ordinary blockquote. Older clients show the
// blockquote and an empty link (nothing visible); agents read the Markdown.
// The marker matches no mention grammar, and quoted mentions are plain text,
// so a quote tags nobody. Presentation lifts the fragment into the reply
// header only while the message has that display parent and the parent,
// recomputed at AT/LEN, gives the same text. A send that cannot carry the
// display parent (an answer) sends inlineQuote: a plain blockquote, no marker.
//
// Shared with skins: this file is dependency free. A skin builds leaves from
// the parent's body (see quote-source.ts) and calls sliceQuote / quotedBody /
// parseQuote / quoteMatches.

// Telegram's default message_reply_quote_length_max.
export const quoteMax = 1024;

const marker = /^> \[\]\(agentnet:quote\/v1\/([A-Za-z0-9_-]{1,64})\/(0|[1-9]\d{0,6})\/([1-9]\d{0,3})\)$/;
const markerLine = (q) => "> [](agentnet:quote/v1/" + q.to + "/" + q.at + "/" + q.len + ")";

// Backslash-escape Markdown punctuation, so the fragment shows as written.
// "](" also gets its parenthesis escaped: literal link text quoted from a
// message must never read as a mention or agent tag to anything scanning the
// raw body (client/agenttags.go, mentionreaction.go, readsync.go).
const escape = (s) => s.replace(/[\\`*_~[\]<>|^#&!]/g, "\\$&").replace(/\\\]\(/g, "\\]\\(");
const linkish = /\]\(/;
const openers = { u: "^^", s: "~~", b: "**", i: "*" };
const order = ["u", "s", "b", "i"];

function codespan(s) {
  const run = Math.max(0, ...Array.from(s.matchAll(/`+/g), (m) => m[0].length));
  const fence = "`".repeat(run + 1), pad = /^`|`$/.test(s) ? " " : "";
  return fence + pad + s + pad + fence;
}

function wrap(text, marks) {
  // Whitespace stays outside emphasis markers (CommonMark flanking).
  const lead = /^\s*/.exec(text)[0], trail = /\s*$/.exec(text.slice(lead.length))[0];
  const core = text.slice(lead.length, text.length - trail.length);
  if (!core) return text;
  // Code cannot be escaped: code holding link syntax is quoted as plain text.
  let out = marks.includes("code") && !linkish.test(core) ? codespan(core) : escape(core);
  for (const m of order.slice().reverse()) if (marks.includes(m)) out = openers[m] + out + openers[m];
  return lead + out + trail;
}

/**
 * sliceQuote: the quote for canonical offsets [start, end) of a message's
 * leaves ({text, kind: "text"|"mention"|"spoiler"|"break"|"gap", marks?}), or null.
 * Whitespace at both ends is dropped, a partly selected mention is taken
 * whole, and any overlap with a spoiler (masked or revealed) refuses it.
 * Returns {at, len, text} where text is the fragment's Markdown, formatting
 * kept and mentions as inert "@Name" text.
 */
export function sliceQuote(leaves, start, end) {
  if (!Array.isArray(leaves) || !Number.isInteger(start) || !Number.isInteger(end) || start < 0 || !(start < end)) return null;
  let at = 0;
  const spans = leaves.map((l) => { const s = { ...l, start: at, end: at + l.text.length }; at = s.end; return s; });
  // A range past the projection's end names no words there: refused, never clamped.
  if (end > at) return null;
  for (const l of spans) if (l.kind === "mention" && l.start < end && l.end > start) { start = Math.min(start, l.start); end = Math.max(end, l.end); }
  const canonical = spans.map((l) => l.text).join("");
  while (start < end && /\s/.test(canonical[start])) start++;
  while (end > start && /\s/.test(canonical[end - 1])) end--;
  if (start >= end || end - start > quoteMax) return null;
  if (spans.some((l) => l.kind === "spoiler" && l.start < end && l.end > start)) return null;
  // Group consecutive pieces with the same formatting, so markers pair once.
  const groups = [];
  for (const l of spans) {
    if (l.end <= start || l.start >= end) continue;
    const piece = l.text.slice(Math.max(0, start - l.start), Math.min(l.text.length, end - l.start));
    const marks = l.kind === "break" ? "\n" : (l.marks || []).slice().sort().join(",");
    const last = groups[groups.length - 1];
    if (last && last.marks === marks && marks !== "\n") last.text += piece;
    else groups.push({ marks, text: piece });
  }
  const md = groups.map((g) => g.marks === "\n" ? "\n" : g.text.split("\n").map((t) => wrap(t, g.marks.split(","))).join("\n")).join("");
  const lines = md.split("\n").map((l) => l.trim()).filter(Boolean)
    .map((l) => l.replace(/^[-+=]/, "\\$&").replace(/^(\d+)([.)])/, "$1\\$2"));
  if (!lines.length) return null;
  return { at: start, len: end - start, text: lines.join("\n") };
}

/** quotedBody: the reply body carrying quote q ({to, at, len, text}); without one, body unchanged. */
export function quotedBody(q, body) {
  if (!q || !q.text || !q.to || !(q.len > 0) || !(q.at >= 0)) return body;
  if (!marker.test(markerLine(q))) return body;
  const head = q.text.split("\n").map((l) => "> " + l).join("\n") + "\n" + markerLine(q);
  return body ? head + "\n\n" + body : head;
}

/**
 * inlineQuote: the readable fallback for a send that cannot carry the signed
 * display parent (an answer: envelope.CheckQuote admits no quote on it): the
 * fragment as an ordinary blockquote, no marker, so no header is ever claimed.
 */
export function inlineQuote(q, body) {
  if (!q || !q.text) return body;
  const head = q.text.split("\n").map((l) => "> " + l).join("\n");
  return body ? head + "\n\n" + body : head;
}

/**
 * parseQuote: {to, at, len, text, quoted, rest} for a body that starts with an
 * explicit v1 quote, else null. quoted is the blockquote without its marker
 * (what to show when the parent no longer has the fragment).
 */
export function parseQuote(body) {
  const s = String(body || "");
  const lines = s.split("\n");
  let i = 0;
  while (i < lines.length && /^> ./.test(lines[i]) && !marker.test(lines[i])) i++;
  if (!i || i >= lines.length) return null;
  const m = marker.exec(lines[i]);
  if (!m) return null;
  let rest = "";
  if (i + 1 < lines.length) {
    if (lines[i + 1] !== "" || i + 2 >= lines.length) return null;
    rest = lines.slice(i + 2).join("\n");
    if (!rest.trim()) return null;
  }
  const quoted = lines.slice(0, i).join("\n");
  return { to: m[1], at: Number(m[2]), len: Number(m[3]), text: lines.slice(0, i).map((l) => l.slice(2)).join("\n"), quoted, rest };
}

/** quoteMatches: true when the parent's leaves still give exactly this quote. */
export function quoteMatches(q, leaves) {
  if (!q) return false;
  const again = sliceQuote(leaves, q.at, q.at + q.len);
  return !!again && again.at === q.at && again.len === q.len && again.text === q.text;
}

/** replyText: what a message says without its own quote (for previews, edit and copy). */
export function replyText(body) {
  const q = parseQuote(body);
  return q ? q.rest : String(body || "");
}

/** withQuoteOf: an edited text keeps the original body's quote (with empty text: the quote alone, for a file-only reply). */
export function withQuoteOf(original, text) {
  const q = parseQuote(original);
  return q ? quotedBody(q, text) : text;
}

/** shownWithoutMarker: a body for plain-text views (schedule lists, reviews): the quote as a blockquote, no marker. */
export function shownWithoutMarker(body) {
  const q = parseQuote(body);
  return q ? q.quoted + (q.rest ? "\n\n" + q.rest : "") : String(body || "");
}
