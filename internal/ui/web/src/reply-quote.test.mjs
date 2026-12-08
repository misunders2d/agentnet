import test from "node:test";
import assert from "node:assert/strict";
import { inlineQuote, parseQuote, quoteMatches, quoteMax, quotedBody, replyText, sliceQuote, withQuoteOf } from "./reply-quote.mjs";

// Leaves as quote-source.ts builds them for:
//   "First we **drain the relay**, then restart [@Brin](agentnet:person/b).\n\nCheck ||secret|| after. drain the relay"
const leaves = [
  { text: "First we ", kind: "text" },
  { text: "drain the relay", kind: "text", marks: ["b"] },
  { text: ", then restart ", kind: "text" },
  { text: "@Brin", kind: "mention" },
  { text: ".", kind: "text" },
  { text: "\n", kind: "break" },
  { text: "Check ", kind: "text" },
  { text: "[Hidden text]", kind: "spoiler" },
  { text: " after. drain the relay", kind: "text" },
];
const canonical = leaves.map(l => l.text).join("");
const at = (s, from = 0) => canonical.indexOf(s, from);

test("a range keeps formatting, position and length", () => {
  const s = at("we"), e = at("then") + 4;
  assert.deepEqual(sliceQuote(leaves, s, e), { at: s, len: e - s, text: "we **drain the relay**, then" });
  // Part of a bold run stays bold; surrounding whitespace is dropped.
  assert.deepEqual(sliceQuote(leaves, at("the relay") - 1, at("the relay") + 3), { at: at("the relay"), len: 3, text: "**the**" });
});

test("a mention counts whole by its written name and stays inert text", () => {
  const q = sliceQuote(leaves, at("restart"), at("@Brin") + 2);
  assert.equal(q.text, "restart @Brin");
  assert.equal(q.len, at("@Brin") + 5 - at("restart"));
  const body = quotedBody({ to: "p".repeat(32), ...q }, "ok");
  assert.doesNotMatch(body, /\[@[^\]]*\]\(agentnet:(person|guest|agent|collective)\//, "a quote tags nobody");
});

test("a range touching a spoiler is refused even when the words recur elsewhere", () => {
  assert.equal(sliceQuote(leaves, at("Check"), at("after") + 5), null);
  assert.equal(sliceQuote(leaves, at("[Hidden") + 2, at("[Hidden") + 4), null);
  // The same words outside the spoiler, at their own place, are fine.
  const tail = at("drain the relay", at("after"));
  assert.equal(sliceQuote(leaves, tail, tail + 15).text, "drain the relay");
});

test("empty, whitespace and over-long ranges give nothing", () => {
  assert.equal(sliceQuote(leaves, 3, 3), null);
  assert.equal(sliceQuote(leaves, at(".\n") + 1, at(".\n") + 2), null);
  const long = [{ text: "a".repeat(quoteMax + 1), kind: "text" }];
  assert.equal(sliceQuote(long, 0, quoteMax + 1), null);
  assert.equal(sliceQuote(long, 0, quoteMax).len, quoteMax);
});

test("Markdown punctuation and line starts in a fragment round-trip as written", () => {
  const raw = [{ text: "- a || b ^^c^^ `d` #e > f", kind: "text" }, { text: "\n", kind: "break" }, { text: "1. g", kind: "text" }, { text: "x`y", kind: "text", marks: ["code"] }];
  const q = sliceQuote(raw, 0, raw.map(l => l.text).join("").length);
  assert.equal(q.text, "\\- a \\|\\| b \\^\\^c\\^\\^ \\`d\\` \\#e \\> f\n1\\. g``x`y``");
  const p = parseQuote(quotedBody({ to: "x", ...q }, "reply"));
  assert.equal(p.text, q.text);
});

test("the explicit v1 marker carries parent, place and fragment; the reply reads back", () => {
  const q = { to: "9".repeat(32), at: 9, len: 15, text: "**drain the relay**\nthen" };
  const body = quotedBody(q, "Which relay?");
  assert.equal(body, "> **drain the relay**\n> then\n> [](agentnet:quote/v1/" + "9".repeat(32) + "/9/15)\n\nWhich relay?");
  assert.deepEqual(parseQuote(body), { ...q, quoted: "> **drain the relay**\n> then", rest: "Which relay?" });
  assert.equal(replyText(body), "Which relay?");
  assert.equal(withQuoteOf(body, "Which one?"), quotedBody(q, "Which one?"));
});

test("a file-only quote has no reply text and still reads back", () => {
  const q = { to: "abc", at: 0, len: 5, text: "First" };
  const body = quotedBody(q, "");
  assert.equal(body, "> First\n> [](agentnet:quote/v1/abc/0/5)");
  assert.deepEqual(parseQuote(body), { ...q, quoted: "> First", rest: "" });
});

test("a hand-typed blockquote is never a quote, even word for word", () => {
  // The historical body Codex found: identical to what an explicit Quote looked like before.
  assert.equal(parseQuote("> restart the relay\n\nWhich relay?"), null);
  assert.equal(parseQuote("> drain the relay\n\nok"), null);
  assert.equal(parseQuote("hi"), null);
  assert.equal(parseQuote("> [](agentnet:quote/v1/abc/0/5)\n\nno fragment"), null);
  assert.equal(parseQuote("> x\n> [](agentnet:quote/v2/abc/0/5)\n\nfuture version"), null);
  assert.equal(parseQuote("> x\n> [](agentnet:quote/v1/abc/0/5)\nno blank line"), null);
  assert.equal(parseQuote("> x\n> [](agentnet:quote/v1/abc/0/5)\n\n   "), null);
  assert.equal(parseQuote("> x\n> [](agentnet:quote/v1/abc/0/0)\n\nzero length"), null);
  assert.equal(replyText("> restart the relay\n\nWhich relay?"), "> restart the relay\n\nWhich relay?");
});

test("the header shows a quote only while the parent still has it there", () => {
  const s = at("drain"), q = { to: "p", ...sliceQuote(leaves, s, s + 15) };
  assert.equal(quoteMatches(q, leaves), true);
  // Same words elsewhere in the parent are not the quoted place.
  assert.equal(quoteMatches({ ...q, at: at("drain the relay", at("after")) }, leaves), false);
  // Edited parent: the words moved or changed.
  assert.equal(quoteMatches(q, [{ text: "Edited: nothing here at all", kind: "text" }]), false);
  // Formatting is part of the quote: an unbolded copy no longer matches.
  assert.equal(quoteMatches({ ...q, text: "drain the relay" }, leaves), false);
  assert.equal(quoteMatches(q, []), false);
  assert.equal(quoteMatches(null, leaves), false);
});

test("ordinary replies and missing quotes leave the body unchanged", () => {
  assert.equal(quotedBody(undefined, "hi"), "hi");
  assert.equal(quotedBody({ to: "x", at: 0, len: 0, text: "x" }, "hi"), "hi");
  assert.equal(quotedBody({ to: "bad id!", at: 0, len: 1, text: "x" }, "hi"), "hi");
  assert.equal(withQuoteOf("plain", "edited"), "edited");
});

test("quoted link syntax, plain or code, never becomes a mention or agent tag in the body", () => {
  const t = "see [@Bot](agentnet:agent/p1) and [@Ann](agentnet:person/a1)";
  const L = [{ text: t, kind: "text" }, { text: "\n", kind: "break" }, { text: t, kind: "text", marks: ["code"] }];
  const q = sliceQuote(L, 0, t.length * 2 + 1);
  const body = quotedBody({ to: "x", ...q }, "ok");
  // client/agenttags.go agentTagRe, mentionreaction.go and readsync.go substrings, bodypreview.go previewMention.
  assert.doesNotMatch(body, /\[@[^\]\r\n]{1,80}\]\(agentnet:agent\/([A-Za-z0-9_-]{1,64})\)/);
  assert.equal(body.includes("](agentnet:agent/"), false);
  assert.equal(body.includes("](agentnet:person/"), false);
  assert.doesNotMatch(body, /\[@([^\[\]\r\n]{1,80})\]\((agentnet:[^\s()]+)\)/);
  assert.equal(parseQuote(body).text, q.text);
});

test("a range outside the projection is refused, never clamped (Codex recheck)", () => {
  const end = canonical.length, last = at("drain the relay", at("after"));
  // In bounds, ending exactly at the end: accepted.
  assert.deepEqual(sliceQuote(leaves, last, end), { at: last, len: end - last, text: "drain the relay" });
  // Same words, LEN past the end: the old clamp returned them with the claimed
  // length, so a forged marker matched. Now no quote.
  assert.equal(sliceQuote(leaves, last, end + 50), null);
  assert.equal(sliceQuote(leaves, end + 1, end + 5), null);
  assert.equal(sliceQuote(leaves, -1, 4), null);
  assert.equal(sliceQuote(leaves, 1.5, 4), null);
  const forged = { to: "p".repeat(32), at: last, len: end - last + 50, text: "drain the relay" };
  assert.equal(quoteMatches(forged, leaves), false);
  assert.equal(quoteMatches({ ...forged, len: end - last }, leaves), true);
});

test("inlineQuote is a plain blockquote: no marker, never parsed as a quote", () => {
  const q = { to: "p".repeat(32), at: 0, len: 5, text: "**First**" };
  const body = inlineQuote(q, "my answer");
  assert.equal(body, "> **First**\n\nmy answer");
  assert.equal(parseQuote(body), null);
  assert.equal(inlineQuote(null, "x"), "x");
});
