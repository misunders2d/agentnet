import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { stripTypeScriptTypes } from "node:module";
import vm from "node:vm";

const src = stripTypeScriptTypes(
  (await readFile(new URL("./features/Composer.mentions.ts", import.meta.url), "utf8"))
    .replace(/^import .*;\n/gm, ""),
).replace(/^export /gm, "");

const ctx = {
  collectiveRef: /a^/g,
  collectiveHref: () => "",
  parseCollective: () => null,
  mentionRef: /\[@([^\[\]\r\n]{1,80})\]\(agentnet:(person|guest|agent)\/([A-Za-z0-9_-]{1,64})\)/g,
  deviceKind: () => undefined,
  participants: () => [],
  personName: () => "",
  scopeMatches: () => true,
};
vm.createContext(ctx);
vm.runInContext(src, ctx);
const { shift, plainAgentMention } = ctx;

const ids = (list) => Array.from(list, (s) => s.id);

test("shift preserves unambiguous mention across Android IME tail overlap", () => {
  const name = "Your Pi · Linux laptop";
  const span = [{ start: 0, name, kind: "agent", id: "pid-pi" }];
  const base = "@" + name;
  assert.deepEqual(ids(shift(span, base, base + " laptop").kept), ["pid-pi"]);
  assert.deepEqual(ids(shift(span, base + " laptop", base).kept), ["pid-pi"]);
  assert.deepEqual(ids(shift(span, base + " ", base + "  ").kept), ["pid-pi"]);
  assert.deepEqual(ids(shift(span, base, base.slice(0, -1)).kept), []);
});

test("shift still fails closed on ambiguous duplicate labels without caret", () => {
  const token = "@Brin’s Analyst ";
  const a = { start: 0, name: "Brin’s Analyst", kind: "agent", id: "pid-a" };
  const b = { start: token.length, name: "Brin’s Analyst", kind: "agent", id: "pid-b" };
  assert.deepEqual(ids(shift([a, b], token + token, token).kept), []);
  assert.deepEqual(ids(shift([a], token + token, token).kept), []);
  assert.deepEqual(ids(shift([a], token, token + token).kept), []);
});

test("plainAgentMention finds untagged agent names and handles ambiguity safely", () => {
  const pi = { key: "a:pid-pi", kind: "agent", id: "pid-pi", name: "Your Pi · Linux laptop", sub: "Your agent", seed: "s1" };
  const shortPi = { key: "a:pid-short", kind: "agent", id: "pid-short", name: "Your Pi", sub: "Your agent", seed: "s2" };
  const person = { key: "p:p1", kind: "person", id: "p1", name: "Vitalii", sub: "In this group", seed: "p1" };

  // Matches longest agent name first at word boundary.
  const hit = plainAgentMention("@Your Pi · Linux laptop morning!", [], [shortPi, pi, person]);
  assert.equal(hit?.name, "Your Pi · Linux laptop");
  assert.equal(hit?.start, 0);
  assert.equal(hit?.end, 23);
  assert.deepEqual(ids(hit?.matches || []), ["pid-pi"]);

  // Case-insensitive match with punctuation boundary.
  const ci = plainAgentMention("hey @your pi · linux laptop, weather?", [], [pi]);
  assert.equal(ci?.start, 4);
  assert.equal(ci?.end, 27);

  // Skips already-tagged spans, active picker trigger, people, and email-like strings.
  assert.equal(plainAgentMention("@Your Pi · Linux laptop morning!", [{ start: 0, name: pi.name, kind: "agent", id: pi.id }], [pi]), null);
  assert.equal(plainAgentMention("@Your Pi · Linux laptop", [], [pi], 0), null);
  assert.equal(plainAgentMention("@Vitalii hello", [], [pi, person]), null);
  assert.equal(plainAgentMention("foo@Your Pi · Linux laptop", [], [pi]), null);

  // Duplicate visible labels return all matching candidates (never guess one PID).
  const dup = { ...pi, key: "a:pid-pi-2", id: "pid-pi-2" };
  const multi = plainAgentMention("@Your Pi · Linux laptop check", [], [pi, dup]);
  assert.deepEqual(ids(multi?.matches || []), ["pid-pi", "pid-pi-2"]);
});
