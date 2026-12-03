import test from "node:test";
import assert from "node:assert/strict";
import { parseForward, forwardName } from "./forwarded.mjs";
import { contributionText } from "../../static/historycontribution.mjs";

const id = "a".repeat(32), id2 = "b".repeat(32), conv = "c".repeat(64);
const disclaimer = "Original speakers and times below are attributed by the person sharing this snapshot. Source tasks and permissions stay in the source chat.";

test("browser history contribution reads back as forwarded items", () => {
  const text = contributionText([
    { id, label: "Sergey (admin/linux-laptop)", from: "admin/linux-laptop", sent_at: "2026-11-26T17:28:41.000Z", body: "first line\nsecond", files: [{ name: "a.md", size: 3, selected: true }, { name: "b.md", size: 4 }] },
    { id: id2, from: "bob/desk", sent_at: "2026-11-26T17:29:00.000Z", body: "", reply_to: id, selected_parent: 1, files: [] },
  ], "admin/linux-laptop", "2026-11-26T18:00:00.000Z", conv);
  assert.deepEqual(parseForward(text), [
    { label: "Sergey (admin/linux-laptop)", at: "2026-11-26T17:28:41.000Z", body: "first line\nsecond", id, conv, notes: ["1 source file(s) omitted."] },
    { label: "bob/desk", at: "2026-11-26T17:29:00.000Z", body: "", id: id2, conv, notes: ["Reply to selected item 1."] },
  ]);
});

test("native history contribution (Go builder, shared earlier)", () => {
  // Go writes the share time with time.RFC3339Nano (trailing zeros trimmed) and item times with time.RFC3339.
  const text = "Shared by admin/linux-laptop at 2026-11-26T18:00:00.123456789Z · quoted context from another chat.\n\n" + disclaimer + "\n" +
    "\n1. Sergey — 2026-11-26T17:28:41Z\n\n> hello\n> > nested\n\n[Open source message](agentnet:message/" + id + "?conv=" + conv + ")\n" +
    "\nReply outside the selected history; parent not shared.\n" +
    "\n2. Agent 0123456789ab, answer; host person: Sergey — 2026-11-26T17:30:00Z\n\n> done\n\n[Open source message](agentnet:message/" + id2 + "?conv=" + conv + ")\n";
  const items = parseForward(text);
  assert.equal(items.length, 2);
  assert.equal(items[0].body, "hello\n> nested");
  assert.deepEqual(items[0].notes, ["Reply outside the selected history; parent not shared."]);
  assert.equal(forwardName(items[1].label), "Agent 0123456789ab · Sergey");
});

test("topic transfer, native and browser wording, with and without a source chat", () => {
  const go = "Shared by admin/zenbook at 2026-11-26T18:00:00.5Z · quoted topic snapshot from another chat.\n\n" + disclaimer +
    " Mention links in quoted text are inert. Later posts and running work remain there.\n" +
    "\nbob/desk — 2026-11-26T17:28:41Z\n\n> see [Ann](agentnet&#58;person/ann)\n\n[Open source message](agentnet:message/" + id + ")\n" +
    "\nOriginal reply relationship retained in the source chat.\n\nAttached source file: x.png (10 bytes).\n";
  assert.deepEqual(parseForward(go), [{ label: "bob/desk", at: "2026-11-26T17:28:41Z", body: "see [Ann](agentnet&#58;person/ann)", id, conv: "", notes: [] }]);
  const js = "Shared by admin/zenbook at 2026-11-26T18:00:00.000Z · quoted topic snapshot from another chat.\n\n" + disclaimer +
    " Quoted mention links are inert. Later messages and running work remain there.\n\n" +
    "Claimed agent 0123456789ab, message; host person: Sergey (admin/linux-laptop) — 2026-11-26T17:28:41.000Z\n\n> hi\n\n[Open source message](agentnet:message/" + id + "?conv=" + conv + ")\n";
  const [item] = parseForward(js);
  assert.equal(item.conv, conv);
  assert.equal(forwardName(item.label), "Unverified agent 0123456789ab · Sergey");
});

test("names never show device addresses", () => {
  assert.equal(forwardName("Sergey (admin/linux-laptop)"), "Sergey");
  assert.equal(forwardName("bob/desk"), "bob");
  assert.equal(forwardName("bob/desk", a => a === "bob/desk" ? "Bob" : ""), "Bob");
  assert.equal(forwardName("Ann (as shared by bob/desk, not verified here)"), "Ann (unverified)");
  // client/agentjob.go contextSpeaker for a claimed speaker, as historycontribution.go labels it, with and without a device suffix.
  assert.equal(forwardName("Bob (as shared by anna/phone, not verified here) (bob/laptop)"), "Bob (unverified)");
  assert.equal(forwardName("bob/laptop (as shared by anna/phone, not verified here)", a => a === "bob/laptop" ? "Bob" : ""), "Bob (unverified)");
  assert.equal(forwardName("Agent 0123, answer; host person: Bob (as shared by anna/phone, not verified here)"), "Agent 0123 · Bob (unverified)");
  assert.equal(forwardName("Claimed agent 0123, message; host: admin/zenbook"), "Unverified agent 0123 · admin");
});

test("look-alike plain text is left alone", () => {
  const ok = contributionText([{ id, from: "bob/desk", sent_at: "2026-11-26T17:28:41.000Z", body: "x", files: [] }], "bob/desk", "2026-11-26T18:00:00.000Z", conv);
  assert.ok(parseForward(ok));
  for (const text of [
    "", "Shared by Sergey at noon · quoted context from another chat.",
    ok.replace("Source tasks", "Source jobs"),                       // different disclaimer
    ok + "\nAnd one more thing I typed.\n",                           // extra text after the items
    "Note: " + ok,                                                    // anything before the header
    ok.replace("[Open source message]", "[Open message]"),            // link changed
    ok.replace("\n> x\n", "\nx\n"),                                   // body not quoted
    ok.split("\n").slice(0, 4).join("\n") + "\n",                     // header without items
    ok.replace("quoted context", "quoted topic snapshot"),            // topic header without its topic disclaimer
    ok.replace("\n1. ", "\n").replace("?conv=" + conv, ""),           // unnumbered history item without its source chat
    ok.replace("2026-11-26T17:28:41", "2026-13-26T17:28:41"),         // invalid month
    ok.replace("\n1. ", "\n2. "),                                     // numbering out of order
    ok.replace("\n1. ", "\n01. "),                                    // numbering not exactly 1..n
  ]) assert.equal(parseForward(text), null, JSON.stringify(text));
  const two = contributionText([{ id, from: "bob/desk", sent_at: "2026-11-26T17:28:41.000Z", body: "x", files: [] }, { id: id2, from: "bob/desk", sent_at: "2026-11-26T17:28:42.000Z", body: "y", files: [] }], "bob/desk", "2026-11-26T18:00:00.000Z", conv);
  assert.ok(parseForward(two));
  for (const text of [
    two.replace(id2 + "?conv=" + conv, id2 + "?conv=" + "d".repeat(64)),  // items from different source chats
  ]) assert.equal(parseForward(text), null, JSON.stringify(text));
});
