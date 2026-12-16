// Who is in a conversation and what each guest was shown, derived only from
// the server's views: membership from the thread, guests and agents from
// their participations, permissions from their can_* flags. Shared by the
// "In this chat" panel and the "Bring someone in" sheet.
import type { T } from "../api";
import { agentName, agentWhere, deviceKind, firstLine, niceDevice, personName, type DeviceKind } from "../model";
import { eventKind } from "./Message.model";

/** online: true when the Hub lists the device as connected now, false when it
 *  lists it otherwise, null when nothing current is known. This computer is online. */
export function online(o: T.Overview | null, address: string): boolean | null {
  if (!o) return null;
  if (address === o.me.address) return true;
  if (!o.directory?.current) return null;
  const m = (o.directory.members || []).find((x) => x.address === address);
  return m ? m.presence === "connected" : null;
}

/** hostNote: why an invited agent's device cannot take the invitation now,
 *  in words, from the Hub's current member list: "" when nothing is known. */
export function hostNote(o: T.Overview | null, address: string): string {
  if (!o || address === o.me.address || !o.directory?.current) return "";
  const m = (o.directory.members || []).find((x) => x.address === address);
  if (!m) return "";
  const device = niceDevice(address);
  if (m.suspended) return device + "’s AgentNet is behind · update it there";
  return m.presence === "connected" ? "" : device + " is offline · joins when it’s back";
}

const holds = (p: T.PersonView | undefined | null, address: string) =>
  !!p && (p.address === address || (p.devices || []).some((d) => d.address === address));

export const isMine = (o: T.Overview | null, address: string) => holds(o?.person, address) || address === o?.me.address;

/** callName is a name inside a sentence: "Bring your agent in". */
export const callName = (name: string) => name.replace(/^Your /, "your ");

/** shortName fits a button: an agent without a name of its own is "it". */
export const shortName = (g: { kind: string; name: string }) =>
  g.kind === "agent" && / agent$/.test(g.name) ? "it" : g.name;

/** them: the pronoun for a guest: "it" for an agent, "them" for a person. */
export const them = (kind: string) => (kind === "agent" ? "it" : "them");

export interface Speaker { name: string; seed: string; agent: boolean; me: boolean }

/** speaker says who wrote a message in this conversation, in words. */
export function speaker(m: T.DMMessage, t: T.DMThread, o: T.Overview | null, names: Record<string, string>): Speaker {
  const a = m.pid ? (t.agents || []).find((x) => x.pid === (m.agent_author_pid || m.pid)) : undefined;
  if (a && m.verified_agent && holds(a.host, m.from))
    return { name: agentName(a.agent_id, names, a.host, o?.person), seed: a.agent_id || a.host.address, agent: true, me: false };
  if (m.dir === "out" || isMine(o, m.from)) return { name: "You", seed: o?.person?.person || o?.me.address || "me", agent: false, me: true };
  const people = [t.peer, ...(t.members || []), ...(t.guests || []).map((g) => g.host)];
  const p = people.find((x) => holds(x, m.from));
  if (p) return { name: personName(p), seed: p.person || p.address, agent: false, me: false };
  return { name: niceDevice(m.from), seed: m.from, agent: false, me: false };
}

/** unmark drops Markdown emphasis and block markers from a one-line preview. */
const unmark = (s: string) => s.replace(/^(?:#{1,6}|>|[-*+]|\d+\.)\s+/, "").replace(/\*\*|__|~~|`/g, "").replace(/\[([^\]]+)\]\([^)]*\)/g, "$1");

/** A message line for previews: its first line, or its files. */
export const lineOf = (m: T.DMMessage) => unmark(firstLine(m.edited ? m.text || "" : m.body, 140)) || (m.attachments?.length ? "📎 " + m.attachments.map((f) => f.name).join(", ") : "");

/** The conversation's messages, without participation records. */
const timeline = (t: T.DMThread) => (t.messages || []).filter((m) => !m.event && !m.deleted && lineOf(m) !== "");

/** Messages a person could be shown: every real message of this conversation,
 * whoever wrote it and whichever device holds it (own other devices' and own
 * agents' messages arrive here as copies and are shareable too), but not
 * excerpts shared with a guest of this computer, history copies, messages
 * of an earlier DM with the same person, or sends still waiting or failed
 * here, kept (queued_send) or only on this screen (_local): never sent, so
 * not a message of the conversation yet. */
export const shareable = (t: T.DMThread) => timeline(t).filter((m) => !m.queued_send && !(m as { _local?: boolean })._local && (t.role === "human_guest" ? !!guestParent(t, m.topic || "") : !m.excerpt_pid && !m.synced_from && !m.other_dm));

// ---- the room -----------------------------------------------------------------

export interface Member { email?: string; key: string; person?: string; name: string; seed: string; me: boolean; admin: boolean; online: boolean | null; note: string }

export interface Guest {
  topic?: string;
  scope?: string;
  key: string;
  pid: string;
  kind: "agent" | "person";
  member?: boolean;
  name: string;
  seed: string;
  agentIdentity?: string;      // signed host and configured agent, across visits
  groupKey?: string;           // one row per agent: host device and configured agent, across topics
  parts?: Guest[];             // this agent's participations (one per topic invitation) shown as this row
  scopes?: string[];           // the topics of those participations, when there are several
  who: string;                 // the invite sheet's key for this same person or agent ("Bring back")
  line: string;                // "Your agent · Laptop" / "Invited by you"
  device?: DeviceKind;
  online: boolean | null;
  where?: string;
  hostName: string;            // whose agent, or the person
  hostHere: boolean;           // this installation hosts it (it is me, or my agent)
  ownerInvited?: boolean;
  invitedBy: string;           // "you" or the inviter's name
  note?: string;               // the inviter's note ("Why?"), agents only
  state: string;
  stateText: string;
  shared: T.DMMessage[];       // exactly the earlier messages shared with it, as found here
  missing: number;             // shared, but not on this computer
  invitedAt?: string;
  sinceAt?: string;            // when it joined, from its participation records
  endedAt?: string;
  endedBy?: string;            // who ended it: "you", a name, or "" when it left on its own
  joined: boolean;             // it was in the room at some point (not only invited)
  working: boolean;
  can: { decide: boolean; dismiss: boolean; end: boolean; leave: boolean };
}

export interface Waiting { id: string; text: string; asker: string; agent: string; decider: string; mine: boolean }

export interface GroupInvite { id: string; target: string; name: string; state: string; canCancel: boolean; canRefresh: boolean; error?: string }

/** A reissued invitation replaces only its own inviter's stale proposal. */
export function incomingGroupInvites(invitations: readonly T.GroupInvitationView[] = []): T.GroupInvitationView[] {
  const incoming = invitations.filter(i => i.direction === "in" && ["pending", "stale"].includes(i.status));
  const current = new Set(invitations.filter(i => i.direction === "in" && ["pending", "accepted", "declined"].includes(i.status)).map(i => JSON.stringify([i.conv, i.inviter])));
  return incoming.filter(i => i.status !== "stale" || !current.has(JSON.stringify([i.conv, i.inviter])));
}

/** Outbound proposals are invitations, never members before publication. */
export function pendingGroupInvites(t: T.DMThread, o: T.Overview | null): GroupInvite[] {
  if (t.kind !== "group") return [];
  const members = new Set((t.members || []).map(m => m.person));
  const seen = new Set<string>();
  return (o?.group_invitations || []).filter(i => i.conv === t.id && i.direction === "out" &&
    (["pending", "accepted", "stale", "reissue", "history-unavailable"].includes(i.status)) && !members.has(i.target)).sort((a, b) => Number(["pending", "accepted"].includes(b.status)) - Number(["pending", "accepted"].includes(a.status))).flatMap(i => {
      if (seen.has(i.target)) return [];
      seen.add(i.target);
      return [{ id: i.id, target: i.target, state: i.status, canCancel: !!i.can_cancel, canRefresh: !!i.can_refresh, ...(i.error ? { error: i.error } : {}),
        name: o?.people?.find(p => p.person === i.target)?.label || "Person " + i.target.slice(0, 8) }];
    });
}

export interface Room {
  members: Member[];
  guests: Guest[];             // in the room now
  groupInvites: GroupInvite[]; // outbound member proposals, separate from guests
  invited: Guest[];            // verified invitation, not in yet
  waiting: Waiting[];          // requests here that wait for an owner's OK
  past: Guest[];               // latest dismissed, left or declined visit per identity
  earlierAgents: Guest[];      // older visits by those same agents
}

const LIVE = new Set(["active", "conflict"]);
const ENDED = new Set(["dismissed", "declined"]);

export function room(t: T.DMThread, o: T.Overview | null, names: Record<string, string>): Room {
  const me = o?.person;
  const msgs = t.messages || [];
  const events = (pid: string) => msgs.filter((m) => m.event && m.pid === pid).sort((a, b) => a.at.localeCompare(b.at));
  // A member's own records say when someone was invited, joined and left; a
  // guest's copies say only when they reached it, so a guest sees no "since".
  const member = !t.role || t.role === "member";
  // Its records say when it was invited, when it joined and who ended it
  // (the server's sentences, read by eventKind as the history dividers are).
  const times = (pid: string, state: string, invited?: string) => {
    const ev = events(pid);
    const last = ev.length > 1 ? ev[ev.length - 1].at : undefined;
    const kinds = ev.map((m) => eventKind(m));
    const end = ENDED.has(state) ? kinds[kinds.length - 1] : null;
    return {
      invitedAt: ev[0]?.at || invited, sinceAt: member && LIVE.has(state) ? last : undefined, endedAt: ENDED.has(state) ? last : undefined,
      endedBy: end?.kind === "left" ? (/^you$/i.test(end.by) ? "you" : end.by) : undefined,
      joined: LIVE.has(state) || kinds.some((k) => k?.kind === "joined") || (state === "dismissed" && ev.length >= 3),
    };
  };
  const inviterWord = (p: T.PersonView) => (p.person && p.person === me?.person ? "you" : personName(p));
  const working = (pid: string) => msgs.some((m) => m.pid === pid && (m.exec?.state === "running" || m.state === "running"));

  const holders = t.members?.length ? t.members : [me, t.peer].filter((p): p is T.PersonView => !!p);
  const members: Member[] = holders.map((p) => {
    const self = !!me && !!p.person && p.person === me.person;
    // Each agent once, however many topics it takes part in.
    const agents = [...new Set((t.agents || []).filter((a) => LIVE.has(a.state) && a.host.person && a.host.person === p.person).flatMap((a) => (a.agent_id && names[a.agent_id] ? [names[a.agent_id]] : [])))];
    const admin = "admin" in p && !!(p as T.GroupMemberView).admin;
    return {
      key: p.person || p.address, person: p.person, email: p.email, name: personName(p), seed: p.person || p.address, me: self, admin,
      online: self ? null : online(o, p.address),
      note: agents.length ? agents.join(", ") + "’s owner" : "",
    };
  });

  const agents: Guest[] = (t.agents || []).map((a) => {
    const name = agentName(a.agent_id, names, a.host, me);
    return {
      topic: a.topic, scope: a.topic !== undefined ? a.topic ? t.topics?.find(x => x.id === a.topic)?.title || "Selected topic" : "Main flow" : undefined,
      key: "a:" + a.pid, pid: a.pid, kind: "agent", name, seed: a.agent_id || a.host.address,
      agentIdentity: JSON.stringify([a.host.address, a.host.fingerprint, a.agent_id || ""]),
      groupKey: JSON.stringify([a.host.address, a.agent_id || name]),
      who: "a:" + a.host.address + "#" + (a.agent_id || ""),
      member: a.member,
      line: a.member ? "Invited by " + (a.inviters?.length ? a.inviters : [a.inviter]).map(inviterWord).join(" and ") : agentWhere(a.host, a.host.address, me), device: a.member ? undefined : deviceKind(a.host.address),
      where: a.host_here ? "this computer" : niceDevice(a.host.address),
      online: online(o, a.host.address), hostName: a.host_here ? "you" : personName(a.host), hostHere: a.host_here,
      invitedBy: inviterWord(a.inviter), note: a.note?.trim() || undefined,
      state: a.state, stateText: (a.state === "invited" && !a.host_here && hostNote(o, a.host.address)) || a.state_text, ownerInvited: a.owner_invited,
      shared: msgs.filter((m) => (a.shared || []).includes(m.id)), missing: a.missing,
      ...times(a.pid, a.state, a.invited && !a.invited.startsWith("0001") ? a.invited : undefined), working: working(a.pid),
      can: { decide: a.can_decide, dismiss: a.can_dismiss, end: false, leave: false },
    };
  });
  const people: Guest[] = (t.guests || []).map((g) => {
    const lids = new Set(g.shared || []);
    const shared = msgs.filter((m) => lids.has(m.lid || m.id));
    return {
      topic: g.topic, scope: g.topic !== undefined ? g.topic ? t.topics?.find(x => x.id === g.topic)?.title || "Selected topic" : "Main flow" : undefined,
      key: "g:" + g.pid, pid: g.pid, kind: "person", name: personName(g.host), seed: g.host.person || g.host.address,
      who: "p:" + (g.host.person || g.host.address),
      line: "Invited by " + inviterWord(g.inviter), invitedBy: inviterWord(g.inviter), device: undefined,
      online: g.host_here ? null : online(o, g.host.address), hostName: personName(g.host), hostHere: g.host_here,
      state: g.state, stateText: g.state_text, shared, missing: g.missing + (lids.size - shared.length),
      ...times(g.pid, g.state), working: false,
      can: { decide: g.can_decide, dismiss: false, end: g.can_end, leave: g.can_leave },
    };
  });
  const all = [...people, ...agents];
  const guests = byAgent(all.filter((g) => LIVE.has(g.state)));
  const invited = byAgent(all.filter((g) => g.state === "invited"));
  const byTime = (a: Guest, b: Guest) => (b.endedAt || b.invitedAt || "").localeCompare(a.endedAt || a.invitedAt || "");
  // Past lists agents not here now, once each; an agent present now is
  // never also "past" (owner, 2026-12-01: no duplicate Pi rows).
  const seen = new Set<string>([...guests, ...invited].flatMap(g => g.groupKey ? [g.groupKey] : []));
  const past: Guest[] = [], earlierAgents: Guest[] = [];
  for (const g of all.filter(g => ENDED.has(g.state)).sort(byTime)) {
    const identity = g.groupKey || g.agentIdentity || g.who;
    if (!seen.has(identity)) {
      seen.add(identity);
      past.push(g);
    } else if (g.kind === "agent" && !guests.some(x => x.groupKey === identity) && !invited.some(x => x.groupKey === identity)) {
      earlierAgents.push(g);
    }
  }

  const waiting: Waiting[] = [];
  for (const m of msgs) {
    if (!m.pid || (m.kind !== "task" && m.kind !== "question")) continue;
    const state = m.exec?.state || m.state;
    if (state !== "awaiting" && state !== "held") continue;
    const a = (t.agents || []).find((x) => x.pid === m.pid);
    if (!a || a.state === "pending") continue;
    waiting.push({
      id: m.id, text: lineOf(m), asker: speaker(m, t, o, names).name, agent: agentName(a.agent_id, names, a.host, me),
      decider: a.host_here ? "you" : personName(a.host), mine: a.host_here,
    });
  }

  return {
    members,
    guests,
    groupInvites: pendingGroupInvites(t, o),
    invited,
    waiting,
    past,
    earlierAgents,
  };
}

/** byAgent: one row per agent. Each topic invitation is its own participation,
 *  but people see one Pi on one device; the row lists its topics and acts on
 *  all of them (owner, 2026-12-01: "how can this show two Pi's from bezos?"). */
function byAgent(list: Guest[]): Guest[] {
  const groups = new Map<string, Guest[]>();
  const order: (Guest | string)[] = [];
  for (const g of list) {
    if (!g.groupKey) { order.push(g); continue; }
    const parts = groups.get(g.groupKey);
    if (parts) parts.push(g);
    else { groups.set(g.groupKey, [g]); order.push(g.groupKey); }
  }
  return order.map((x) => {
    if (typeof x !== "string") return x;
    const parts = groups.get(x)!;
    if (parts.length === 1) return parts[0];
    const start = (g: Guest) => g.sinceAt || g.invitedAt || "";
    const rep = [...parts].sort((a, b) => start(b).localeCompare(start(a)))[0];
    const topics = parts.some((g) => g.scope === undefined) ? [] : [...new Set(parts.map((g) => g.scope!))];
    const ids = new Set<string>();
    return {
      ...rep, parts,
      scope: topics.length === 1 ? topics[0] : undefined,
      scopes: topics.length > 1 ? topics : undefined,
      state: parts.some((g) => g.state === "conflict") ? "conflict" : rep.state,
      shared: parts.flatMap((g) => g.shared).filter((m) => !ids.has(m.id) && !!ids.add(m.id)),
      missing: parts.reduce((n, g) => n + g.missing, 0),
      sinceAt: parts.map((g) => g.sinceAt).filter(Boolean).sort()[0] || rep.sinceAt,
      working: parts.some((g) => g.working),
      can: {
        decide: parts.some((g) => g.can.decide), dismiss: parts.some((g) => g.can.dismiss),
        end: parts.some((g) => g.can.end), leave: parts.some((g) => g.can.leave),
      },
    };
  });
}

/** canBringIn: whether this person may invite anyone into t at all. */
export const guestParent = (t: T.DMThread | null, topic?: string) => t?.guests?.find(g => g.host_here && g.can_send && g.state === "active" && !g.held && !!g.topic && (topic === undefined || g.topic === topic));
export const canBringIn = (t: T.DMThread | null, topic?: string) => !!t && !t.frozen && (!t.role || t.role === "member" || t.role === "human_guest" && !!guestParent(t, topic));

// ---- what a guest was shown ---------------------------------------------------------

export interface Exposure { cells: boolean[]; label: string; range: string }

/** exposure draws what was shared against the conversation as it stood: one
 *  cell per message up to the last one shared (at most 14), filled when shared. */
export function exposure(t: T.DMThread, g: Guest, timeOf: (s: string) => string): Exposure {
  const n = g.shared.length + g.missing;
  // A guest's own copy of the chat may hold an earlier visit's messages, so
  // only a member's view can tell shared from private: a guest gets the count.
  if (t.role && t.role !== "member") {
    const s = g.shared;
    return { cells: [], label: n ? "Saw " + plural(n, "message") : "Saw nothing from before", range: s.length ? span(timeOf(s[0].at), timeOf(s[s.length - 1].at)) : "" };
  }
  if (!g.shared.length) return { cells: [], label: g.missing ? "Saw " + plural(g.missing, "message") + " not on this computer" : "Saw nothing from before", range: "" };
  const list = timeline(t);
  const ids = new Set(g.shared.map((m) => m.id));
  const idx = list.flatMap((m, i) => (ids.has(m.id) ? [i] : []));
  if (!idx.length) return { cells: [], label: g.missing ? "Saw " + plural(g.missing, "message") + " not on this computer" : "Saw nothing from before", range: "" };
  const first = idx[0], end = idx[idx.length - 1];
  const start = Math.max(0, end - 13);
  const cells = list.slice(start, end + 1).map((m) => ids.has(m.id));
  const before = g.invitedAt || "";
  const run = idx.length === end - first + 1 && !list.slice(end + 1).some((m) => before && m.at <= before);
  return {
    cells,
    label: run && !g.missing ? "Saw the last " + plural(n, "message") : "Saw " + plural(n, "message"),
    range: span(timeOf(list[first].at), timeOf(list[end].at)),
  };
}

export const plural = (n: number, word: string) => n + " " + word + (n === 1 ? "" : "s");

/** span joins two times, once when they read the same. */
export const span = (a: string, b: string) => (a === b ? a : a + "–" + b);

/** Labels describe a wait; only a unique known person can be its DM target. */
export function guestUpdatePeople(waiting: string[], candidates: (T.PersonView | null | undefined)[], self?: string) {
  const people = [...new Map(candidates.filter((p): p is T.PersonView => !!p).map(p => [p.person || p.address, p])).values()];
  return people.filter(p => p.person !== self && p.state !== "self" && waiting.includes(p.label) && people.filter(x => x.label === p.label).length === 1);
}

export function guestUpdateDraft(member: boolean) {
  return (member ? "Could you update AgentNet? Our chat needs it for a guest to join." : "Could you update AgentNet? I'd like to bring you into a chat.") + " Get AgentNet: https://github.com/misunders2d/agentnet/releases";
}

/** Exact current agent identity, separate from the past PID and its grants. */
export function agentRejoinState(t: T.DMThread, pid?: string): string {
  const old = (t.agents || []).find(a => a.pid === pid || a.pids?.includes(pid || ""));
  if (!old?.host.fingerprint) return "";
  if (["active", "invited"].includes(old.state)) return old.state === "active" ? "Already in this chat" : "Rejoin pending";
  const current = (t.agents || []).find(a => a.pid !== old.pid &&
    a.host.address === old.host.address && a.host.fingerprint === old.host.fingerprint &&
    a.topic === old.topic &&
    (a.agent_id || "") === (old.agent_id || "") && ["active", "invited"].includes(a.state));
  return current ? current.state === "active" ? "Already in this chat" : "Rejoin pending" : "";
}
