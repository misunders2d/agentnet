// Mentions in the composer. A person mention travels inside the signed text
// as a readable reference to that exact person or guest participation:
// [@Name](agentnet:person/ID) or [@Name](agentnet:guest/PID) (the wire format
// app.js reads too). It is attention only, never routing or a grant. The
// addressed agent is the draft's `agent` (a pid); its "@Name" goes out as
// plain text, and the ask goes through askAgent.
//
// The draft keeps its text in this encoded form (agent mentions included, as
// agentnet:agent/PID), so exact mentions survive switching conversations and
// reloads; model.plain() reads it back as "@Name".
import { collectiveRef, collectiveHref, parseCollective, type CollectiveRef } from '../collective-mentions.mjs';
import type { T } from "../api";
import { deviceKind, mentionRef, participants, personName, scopeMatches, type DeviceKind } from "../model";

export type RefKind = "person" | "guest" | "agent";

/** Span: one exact mention in the editable text, "@" + name at start. */
export interface Span { start: number; name: string; kind: RefKind | 'collective'; id: string; refs?: CollectiveRef[] }

export const mentionName = (s: string | undefined) => String(s || "").replace(/[\[\]\r\n]/g, "").trim().slice(0, 80);

const intact = (text: string, s: Span) =>
  /^[^\[\]\r\n]{1,80}$/.test(s.name) && (s.kind === 'collective' ? !!s.refs && !!collectiveHref(s.refs) : /^[A-Za-z0-9_-]{1,64}$/.test(s.id)) && text.slice(s.start, s.start + s.name.length + 1) === "@" + s.name;

/** decode turns a draft's text into what is edited ("@Name") and its exact mentions. */
export function decode(s: string): { text: string; spans: Span[] } {
  const spans: Span[] = [];
  let text = "", last = 0;
  const refs = [...s.matchAll(mentionRef)].map(m => ({m, span: {name:m[1],kind:m[2] as RefKind,id:m[3]}}));
  const groups = [...s.matchAll(collectiveRef)].flatMap(m => {const targets=parseCollective(m[2]);return targets ? [{m,span:{name:m[1],kind:'collective' as const,id:'',refs:targets}}] : [];});
  for (const {m,span} of [...refs,...groups].sort((a,b)=>a.m.index!-b.m.index!)) {
    text += s.slice(last, m.index);
    spans.push({start:text.length,...span});
    text += '@'+span.name;
    last=m.index!+m[0].length;
  }
  return { text: text + s.slice(last), spans };
}

/** encode writes each intact mention as its reference; `plainAgents` writes
 *  agent mentions as the "@Name" they read as (what is sent). */
export function encode(text: string, spans: Span[], plainAgents = false): string {
  let out = text;
  for (const s of spans.filter((s) => intact(text, s)).sort((a, b) => b.start - a.start)) {
    if (plainAgents && s.kind === "agent") continue;
    const href=s.kind==='collective'?collectiveHref(s.refs!):'agentnet:'+s.kind+'/'+s.id;
    out = out.slice(0, s.start) + "[@" + s.name + "](" + href + ")" + out.slice(s.start + s.name.length + 1);
  }
  return out;
}

/** Routing comes only from intact explicit agent references, never visible labels.
 *  Preserve first mention order and deduplicate exact participation IDs. */
export function agentTargets(text: string, spans: Span[], legacy?: string): string[] {
  const pids = [...new Set(spans.filter(s => intact(text, s)).sort((a, b) => a.start - b.start).flatMap(spanAgentTargets))];
  return pids.length ? pids : legacy ? [legacy] : [];
}

export const spanAgentTargets = (s: Span): string[] => s.kind==='agent'?[s.id]:s.kind==='collective'?(s.refs||[]).filter(r=>r.kind==='agent').map(r=>r.id):[];
export function withoutAgents(spans: Span[]): Span[] {
  return spans.flatMap(s=>s.kind==='agent'?[]:s.kind==='collective'?((s.refs||[]).some(r=>r.kind!=='agent')?[{...s,refs:s.refs!.filter(r=>r.kind!=='agent')}]:[]):[s]);
}

/** shift follows one edit from prev to cur: mentions before or after it move
 *  with the text; one the edit touched is dropped (it reads as plain text now). */
export function shift(spans: Span[], prev: string, cur: string, caret?: number): { kept: Span[]; dropped: Span[] } {
  if (prev === cur) return { kept: spans, dropped: [] };
  const max = Math.min(prev.length, cur.length);
  let p = 0, s = 0;
  while (p < max && prev[p] === cur[p]) p++;
  // The post-edit caret disambiguates deleting one of two identical labels.
  // Without it, a common prefix can mistake the first exact PID for the last.
  const anchored = Number.isInteger(caret) && caret! >= 0 && caret! <= cur.length;
  if (anchored) p = Math.min(p, Math.max(0, caret! - Math.max(0, cur.length - prev.length)));
  const suffixMax = anchored ? Math.min(max - p, cur.length - caret!) : max;
  while (s < suffixMax && prev[prev.length - 1 - s] === cur[cur.length - 1 - s]) s++;
  const rawP = p, rawS = s;
  if (!anchored && p + s > max) {
    // IME or unknown edits may fit several equal labels. Keep only refs
    // outside every possible edit, rather than guess a recipient identity.
    const prefix = max - s, suffix = max - p;
    p = prefix; s = suffix;
  }
  const oldEnd = prev.length - s, rawOldEnd = prev.length - rawS, delta = cur.length - prev.length;
  const kept: Span[] = [], dropped: Span[] = [];
  for (const m of spans) {
    const end = m.start + m.name.length + 1;
    let moved = end <= p ? m : m.start >= oldEnd ? { ...m, start: m.start + delta } : null;
    if (!moved && !anchored && rawP + rawS > max) {
      // An unanchored IME edit whose suffix overlaps the mention's tail (for
      // example Android Gboard composing " laptop" after "@Your Pi · Linux laptop")
      // is unambiguous when the whole mention label fits at only one position
      // and no duplicate label in prev could have been deleted in its place.
      const before = end <= rawP && intact(cur, m);
      const after = m.start >= rawOldEnd && intact(cur, { ...m, start: m.start + delta });
      if (before !== after) {
        const twin = delta < 0 ? (before ? m.start - delta : m.start + delta) : -1;
        const dup = twin >= 0 && prev.slice(twin, twin + m.name.length + 1) === "@" + m.name;
        if (!dup) moved = before ? m : { ...m, start: m.start + delta };
      }
    }
    if (moved && intact(cur, moved)) kept.push(moved);
    else dropped.push(m);
  }
  return { kept, dropped };
}

export interface PlainAgentMention {
  start: number;
  end: number;
  name: string;
  matches: Candidate[];
}

/** plainAgentMention finds the first plain-text "@<agent name>" in text that
 *  matches an askable agent here without an intact mention span. It is advisory
 *  only: routing still requires an explicit user action to select the agent. */
export function plainAgentMention(text: string, spans: Span[], people: Candidate[], ignoreStart = -1): PlainAgentMention | null {
  const byName = new Map<string, Candidate[]>();
  for (const c of people) {
    if (c.kind !== "agent" || !c.name) continue;
    const key = c.name.toLowerCase();
    const list = byName.get(key);
    if (list) list.push(c);
    else byName.set(key, [c]);
  }
  if (!byName.size) return null;
  const groups = [...byName.entries()].sort((a, b) => b[0].length - a[0].length);
  const covered = spans.filter((s) => intact(text, s));
  for (let i = text.indexOf("@"); i >= 0; i = text.indexOf("@", i + 1)) {
    if (i === ignoreStart) continue;
    if (i > 0 && !/\s/.test(text[i - 1])) continue;
    if (covered.some((s) => i >= s.start && i < s.start + s.name.length + 1)) continue;
    for (const [key, list] of groups) {
      const end = i + 1 + key.length;
      if (end > text.length) continue;
      if (text.slice(i + 1, end).toLowerCase() !== key) continue;
      if (end < text.length && !/[\s,.:;!?)\]]/.test(text[end])) continue;
      return { start: i, end, name: list[0].name, matches: list };
    }
  }
  return null;
}

/** trigger finds "@query" being typed right before the caret. */
export function trigger(text: string, caret: number): { start: number; query: string } | null {
  const before = text.slice(0, caret);
  const m = before.match(/(?:^|\s)@([^@\s]{0,40})$/);
  return m ? { start: before.length - m[1].length - 1, query: m[1] } : null;
}

/** Candidate: someone the picker offers. */
export interface Candidate {
  key: string;
  kind: RefKind | "collective";
  id: string;            // person id, guest pid, or agent pid
  name: string;
  sub: string;           // who they are here, in words
  seed: string;
  device?: DeviceKind;   // an agent's device badge
  targets?: Candidate[];
  person?: string;
  agentID?: string;
  host?: string;
  hostKey?: string;
}

/** guestAuthor is this installation's own joined guest participation in a
 *  conversation it is a temporary guest of (it sends with that pid). */
export const guestAuthor = (t: T.DMThread, topic = "") =>
  t.role === "human_guest" ? (t.guests || []).find((g) => g.host_here && g.can_send && scopeMatches(g, topic)) : undefined;

/** candidates are the agents that can be asked here and the people here
 *  besides you: members (or the DM's two people) and active guests. */
export function candidates(t: T.DMThread, o: T.Overview | null, agentNames: Record<string, string>, topic = ""): Candidate[] {
  const humanGuest = t.role === "human_guest";
  const out: Candidate[] = [];
  if (!humanGuest || guestAuthor(t, topic)) {
    // One selected executor appears once even if it has both a whole-chat
    // invitation and a narrower invitation. Prefer the exact topic PID.
    const eligible = new Map<string, ReturnType<typeof participants>[number]>();
    for (const p of participants(t, o, agentNames)) {
      if (p.kind !== "guest-agent" || p.state !== "active" || !p.can.ask || !p.pid || !scopeMatches(p.agent!, topic)) continue;
      const a = p.agent!, key = [a.host.address, a.host.fingerprint, a.agent_id || ""].join("/");
      const old = eligible.get(key);
      if (!old || old.agent?.topic === undefined && a.topic === topic) eligible.set(key, p);
    }
    for (const p of eligible.values()) {
      const name = mentionName(p.name);
      if (name) out.push({ key: "a:" + p.pid, kind: "agent", id: p.pid!, name, sub: p.subtitle, seed: p.seed, device: deviceKind(p.agent?.host.address), agentID: p.agent?.agent_id, host: p.agent?.host.address, hostKey: p.agent?.host.fingerprint });
    }
  }
  const me = o?.person?.person;
  const group = t.kind === "group";
  const originals: (T.PersonView | T.GroupMemberView | undefined)[] = group ? t.members || []
    : humanGuest ? (t.members?.length ? t.members : [t.peer, ...(t.guests || []).map((g) => g.inviter)])
    : [t.peer];
  const people = new Map<string, Candidate>();
  for (const p of originals) {
    if (!p) continue;
    // A summary may arrive before its full peer view. Resolve only an exact
    // device from an already verified person; listed claims grant no identity.
    const known = !p.person && p.address ? o?.people?.find((x) => x.state === "pinned" && x.person &&
      (x.address === p.address || x.devices?.some((d) => d.address === p.address))) : undefined;
    const person = p.person || known?.person;
    if (!person || person === me) continue;
    const name = mentionName(p.label || known?.label);
    if (!name || people.has("p:" + person)) continue;
    const admin = "admin" in p && p.admin;
    people.set("p:" + person, { key: "p:" + person, kind: "person", id: person, name, sub: group ? (admin ? "Group admin" : "In this group") : "In this chat", seed: person });
  }
  for (const g of t.guests || []) {
    if (g.state !== "active" || g.host_here || !scopeMatches(g, topic)) continue;
    const name = mentionName(g.host.label);
    if (name) people.set("g:" + g.pid, { key: "g:" + g.pid, kind: "guest", id: g.pid, name, sub: "Guest · invited by " + personName(g.inviter), seed: g.host.person || g.host.address, person: g.host.person });
  }
  return [...out, ...people.values()];
}

/** matches ranks candidates for a query: name starts, then word starts, then
 *  anywhere; the closest (shortest) name first within each. */
export function matches(all: Candidate[], query: string): Candidate[] {
  const q = query.toLowerCase();
  if (!q) return all;
  const rank = (c: Candidate) => {
    const n = c.name.toLowerCase();
    return n.startsWith(q) ? 0 : n.split(/\s+/).some((w) => w.startsWith(q)) ? 1 : n.includes(q) ? 2 : -1;
  };
  return all.map((c) => [rank(c), c] as const).filter(([r]) => r >= 0)
    .sort((a, b) => a[0] - b[0] || a[1].name.length - b[1].name.length).map(([, c]) => c);
}
