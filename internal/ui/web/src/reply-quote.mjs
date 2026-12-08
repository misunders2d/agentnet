// Reply with a quote (MEL-905), as Telegram's "Reply with quote": a person
// selects part of a message and replies to that part. Telegram carries the
// fragment beside the reply (tdlib td_api.tl inputTextQuote {text, position},
// rev d18edaa2992e9caf2968d44b5fb8bec52ebd1e66) and the server refuses one not
// found in the original. AgentNet keeps its wire unchanged: the fragment is the
// reply's leading Markdown blockquote, which every release, history copy and
// agent already reads. Presentation lifts it into the reply header only while
// it still occurs in the exact quoted parent's shown text; otherwise it stays
// an ordinary blockquote in the body. The fragment is the sender's own text.

// Telegram's default message_reply_quote_length_max.
export const quoteMax = 1024;

const squash = (s) => s.replace(/\s+/g, " ").trim();

// The fragment as sent: each line trimmed, blank lines dropped, at most
// quoteMax UTF-16 units without splitting a surrogate pair.
export function cleanQuote(selection) {
  let q = String(selection || "").split(/\r?\n/).map(l => l.replace(/[ \t ]+/g, " ").trim()).filter(Boolean).join("\n");
  if (q.length > quoteMax) {
    let end = quoteMax;
    const c = q.charCodeAt(end - 1);
    if (c >= 0xd800 && c <= 0xdbff) end--;
    q = q.slice(0, end).trimEnd();
  }
  return q;
}

// quoteOf: the fragment if it belongs to the original's shown text, else "".
export function quoteOf(selection, original) {
  const q = cleanQuote(selection);
  return q && squash(String(original || "")).includes(squash(q)) ? q : "";
}

// quotedBody: the reply body that carries the fragment. Nothing to quote, or
// no reply text, leaves the body as it is.
export function quotedBody(quote, body) {
  const q = cleanQuote(quote);
  if (!q || !body) return body;
  return q.split("\n").map(l => "> " + l).join("\n") + "\n\n" + body;
}

// splitQuote: the leading fragment and the rest of a reply's body, when the
// fragment occurs in the quoted parent's shown text; otherwise null.
export function splitQuote(body, original) {
  const m = /^((?:>[^\n]*\n)*>[^\n]*)\n[ \t]*\n([\s\S]*)$/.exec(String(body || ""));
  if (!m || !m[2].trim()) return null;
  const quote = quoteOf(m[1].split("\n").map(l => l.replace(/^> ?/, "")).join("\n"), original);
  return quote ? { quote, rest: m[2] } : null;
}
