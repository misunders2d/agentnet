import test from "node:test";
import assert from "node:assert/strict";
import { cleanQuote, quoteMax, quoteOf, quotedBody, splitQuote } from "./reply-quote.mjs";

const parent = "Deploy plan\n\nFirst we drain the relay, then restart it.\nCheck [Hidden text] after.";

test("a selection belongs to the exact original's shown text", () => {
  assert.equal(quoteOf("we drain the  relay,\n then", parent), "we drain the relay,\nthen");
  assert.equal(quoteOf("we drain the hub", parent), "");
  assert.equal(quoteOf("   ", parent), "");
  // Masked spoiler text is not in the shown text, so it cannot be quoted.
  assert.equal(quoteOf("Check secret after", parent), "");
});

test("a long selection is capped without splitting a surrogate pair", () => {
  const long = "a".repeat(quoteMax - 1) + "😀tail";
  assert.equal(cleanQuote(long).length, quoteMax - 1);
  assert.equal(quoteOf(long, long), "a".repeat(quoteMax - 1));
});

test("the fragment rides as the reply's leading blockquote and reads back", () => {
  const body = quotedBody("we drain the relay,\nthen", "Which relay?");
  assert.equal(body, "> we drain the relay,\n> then\n\nWhich relay?");
  assert.deepEqual(splitQuote(body, parent), { quote: "we drain the relay,\nthen", rest: "Which relay?" });
});

test("ordinary replies and empty bodies are unchanged", () => {
  assert.equal(quotedBody("", "hi"), "hi");
  assert.equal(quotedBody("x", ""), "");
  assert.equal(splitQuote("hi", parent), null);
  assert.equal(splitQuote("> drain\n\n", parent), null); // nothing after the quote
  assert.equal(splitQuote("> drain\nno blank line", parent), null);
});

test("a fragment no longer in the parent stays an ordinary blockquote", () => {
  // Edited parent, a different parent, or a hand-typed quote from elsewhere.
  assert.equal(splitQuote("> we drain the relay\n\nok", "Edited: nothing here"), null);
  assert.equal(splitQuote("> we drain the relay\n\nok", undefined), null);
});
