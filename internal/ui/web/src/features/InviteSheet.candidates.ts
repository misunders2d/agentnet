import { collectiveRef, parseCollective } from '../collective-mentions.mjs';
// Who can be brought into a conversation: people known here who are not in
// it yet, and agents their owners publish (plus this computer's own default
// agent). Nothing is suggested by guesswork: a person is marked only for a
// stated local reason, a mention in the recent messages.
import { useEffect, useState } from "react";
import type { Api, T } from "../api";
import { concreteAgentLabel, agentName, agentWhere, bringInDevices, deviceKind, personName, runsAgent, timeOf, type DeviceKind } from "../model";
import { isMine, speaker } from "./RoomPanel.model";

export type Route = "agent" | "guest" | "group";
export type HumanInviteMode = "guest" | "member";

export interface Candidate {
  key: string;                 // "p:<person>" | "a:<host>#<agent id or empty>"
  kind: "person" | "agent";
  name: string;
  subtitle: string;
  seed: string;
  online: boolean | null;
  device?: DeviceKind;
  reason?: string;             // "Mentioned by Vitalii · 10:31"
  reasonAt?: string;
  unavailable?: string;        // why it cannot be chosen now, in words
  person?: T.PersonView;
  host?: string;               // the agent's device address
  ownerName?: string;          // whose agent it is, for "waiting for Vitalii’s OK"
  agentId?: string;
  mine?: boolean;
  alreadyHere?: boolean;
  broadAccess?: boolean;
}

const LIVE = new Set(["active", "invited", "pending", "conflict"]);
const isHex32 = (s: string) => /^[0-9a-f]{32}$/.test(s);

/** readCatalog lists the agents a device publishes, refusing records that do not belong to it. */
export async function readCatalog(api: Api, address: string): Promise<T.AgentRecord[]> {
  const v = await api.agents(address);
  const list = v.agents || [];
  if (v.host !== address || list.some((a) => !a.record || a.record.host !== address || !isHex32(a.record.id)))
    throw new Error("The agent list does not match that computer.");
  return list.filter((a) => a.enabled !== false).map((a) => a.record);
}

interface Catalogs { local: T.CatalogAgent[] | null; remote: Record<string, T.AgentRecord[]>; loading: boolean }

/** useCatalogs loads this computer's agents and those published by each device
 *  given, once per opening, each shown as it arrives; an unreachable list
 *  just offers nothing from it. */
export function useCatalogs(api: Api, addresses: string[], enabled: boolean): Catalogs {
  const [c, setC] = useState<Catalogs>({ local: null, remote: {}, loading: true });
  const want = addresses.join(" ");
  useEffect(() => {
    if (!enabled) return;
    let alive = true, left = addresses.length + 1;
    setC({ local: null, remote: {}, loading: true });
    const arrive = (add: (x: Catalogs) => Partial<Catalogs>) => { const loading = --left > 0; if (alive) setC((x) => ({ ...x, ...add(x), loading })); };
    void api.agents().then((v) => (v.local ? v.agents || [] : [])).catch(() => []).then((local) => arrive(() => ({ local })));
    for (const a of addresses) void readCatalog(api, a).catch(() => []).then((r) => arrive((x) => ({ remote: { ...x.remote, [a]: r } })));
    return () => { alive = false; };
  }, [want, enabled]);
  return enabled ? c : { ...c, loading: false };
}

/** The devices whose published agents are worth asking about here: only
 *  devices that run an agent (a phone or a browser publishes none). */
export function catalogHosts(t: T.DMThread, o: T.Overview): string[] {
  const out = new Set<string>();
  const people = t.role === "human_guest" ? [o.person] : [o.person, ...(t.members || []), t.peer, ...(o.people || []).filter((p) => p.state === "pinned")];
  for (const p of people) {
    if (!p) continue;
    for (const d of p.devices?.length ? p.devices : [{ address: p.address }]) if (d.address !== o.me.address && runsAgent(d.address, o)) out.add(d.address);
  }
  return [...out].sort();
}

export interface Pool { candidates: Candidate[]; peopleNote: string; pick: string }

/** pool lists the candidates for t, people first, each with what an invite
 *  would do. invitations are this computer's group invitations (for "already
 *  invited"); platform is the host's ("browser": no agent of its own to offer). */
export function pool(t: T.DMThread, o: T.Overview, cat: Catalogs, names: Record<string, string>, invitations: T.GroupInvitationView[] = [], platform = "daemon", mode: HumanInviteMode = "guest", topic?: string): Pool {
  // This immutable directory is shared by every candidate. Preserve the first
  // listed record (the existing online() semantics) without rescanning it per row.
  const presence = new Map<string, boolean>();
  if (o.directory?.current) for (const d of o.directory.members || []) if (!presence.has(d.address)) presence.set(d.address, d.presence === "connected");
  const online = (address: string) => address === o.me.address ? true : presence.get(address) ?? null;
  const me = o.person;
  const group = t.kind === "group";
  const admin = group && (t.members || []).some((m) => m.person && m.person === me?.person && m.admin);
  const inside = new Set<string>([...(t.members || []), t.peer, me].flatMap((p) => (p?.person ? [p.person] : [])));
  for (const g of t.guests || []) if (g.topic === topic && LIVE.has(g.state) && g.host.person) inside.add(g.host.person);
  const guestsHere = (t.guests || []).filter((g) => g.state === "active" || g.state === "invited").length;

  // A group's pending invitations: that person is already asked.
  const asked = new Map<string, string>();
  for (const i of invitations) if (group && i.conv === t.id && i.direction === "out" && (i.status === "pending" || i.status === "accepted")) asked.set(i.target, i.status);

  const out: Candidate[] = [];
  let peopleNote = "";
  if (group && mode === "member" && !admin) peopleNote = "Only a group admin can add permanent members. You can invite a guest instead.";
  else {
    for (const p of o.people || []) {
      if (p.state !== "pinned" || !p.person || inside.has(p.person)) continue;
      const on = online(p.address);
      const was = asked.get(p.person);
      out.push({
        key: "p:" + p.person, kind: "person", name: personName(p), seed: p.person, online: on, person: p,
        broadAccess: topic !== undefined && (t.guests || []).some(g => g.host.person === p.person && g.topic === undefined && LIVE.has(g.state)),
        subtitle: [group && mode === "member" ? "Becomes a member" : "Joins as a guest", on === true ? "Online" : on === false ? "Offline" : ""].filter(Boolean).join(" · ").replace(" · O", " · o"),
        unavailable: was === "pending" ? "Invited · waiting for them to accept" : was ? "Accepted · not added yet"
          : (!group || mode === "guest") && guestsHere >= 16 ? "This chat already has 16 guests." : undefined,
      });
    }
  }

  if (o.agents) { // each device's agents appear as its list arrives
    // One row per agent (its device and id; a migrated default is a concrete catalog identity), none already here.
    const current = new Set((t.agents || []).filter((a) => a.topic === topic && LIVE.has(a.state)).map((a) => a.host.address + "#" + (a.agent_id || "")));
    const broad = new Set((t.agents || []).filter(a => LIVE.has(a.state) && a.topic === undefined).map(a => a.host.address + "#" + (a.agent_id || "")));
    const seen = new Set<string>(group ? [] : current);
    const add = (c: Candidate) => { const k = c.host + "#" + (c.agentId || ""); if (!seen.has(k)) { seen.add(k); c.broadAccess = topic !== undefined && broad.has(k); if (group && current.has(k)) { c.alreadyHere = true; c.subtitle = "Already in this chat · share more messages"; } out.push(c); } };
    // Configured concrete agents on this computer.
    const self: T.PersonView = me || { person: "this computer", label: "", address: o.me.address, state: "" }; // "Your agent"
    for (const a of (cat.local || []).filter((a) => a.enabled&&!!a.record.harness)) add({
      key: "a:" + a.record.host + "#" + a.record.id, kind: "agent", name: concreteAgentLabel(a.record,cat.local||[]), seed: a.record.id,
      subtitle: agentWhere(self, a.record.host, self), online: true, device: deviceKind(a.record.host),
      host: a.record.host, agentId: a.record.id, mine: true,
      unavailable: a.responder && !a.responder.ready ? "Not set up on this computer yet." : undefined,
    });
    // Members' agents: each published agent, or a device's own default agent
    // when it runs one and publishes none (model.bringInDevices).
    const members = [me, ...(group ? t.members || [] : [t.peer])].filter((p): p is T.PersonView => !!p);
    const known = new Map<string, T.PersonView>();
    for (const p of [...members, ...(o.people || [])]) for (const d of p.devices?.length ? p.devices : [{ address: p.address }]) if (!known.has(d.address)) known.set(d.address, p);
    for (const [address, records] of Object.entries(cat.remote)) {
      const p = known.get(address);
      if (!p) continue;
      for (const r of records.filter(r=>!!r.harness)) add({
        key: "a:" + address + "#" + r.id, kind: "agent", name: concreteAgentLabel(r,records.map(record=>({record}))), seed: r.id,
        subtitle: agentLine(p, me, address, online(address)), online: online(address), device: deviceKind(address), host: address, agentId: r.id, ownerName: personName(p), mine: isMine(o, address),
      });
    }

  }

  // A stated local reason: a person named in the last messages here.
  const recent = (t.messages || []).filter((m) => !m.event && !m.deleted).slice(-20).reverse();
  const currentText = (m: T.DMMessage) => (m.edited ? m.text || "" : m.body);
  const scanned = new Map(recent.map(m => [m, scanMentionText(currentText(m))]));
  let pick = "";
  for (const c of out) {
    if (c.kind !== "person" || !c.person) continue;
    const mentioned = mentions(c.person);
    const m = recent.find((m) => mentioned(currentText(m), scanned.get(m)));
    if (!m) continue;
    const who = speaker(m, t, o, names);
    c.reason = "Mentioned by " + (who.me ? "you" : who.name) + " · " + timeOf(m.at);
    c.reasonAt = m.at;
    if (!c.unavailable && (!pick || (out.find((x) => x.key === pick)?.reasonAt || "") < m.at)) pick = c.key;
  }
  return { candidates: t.role === "human_guest" ? out.filter(c => c.kind === "agent" && c.mine) : out, peopleNote, pick };
}

const agentLine = (p: T.PersonView, me: T.PersonView | undefined, address: string, on: boolean | null) =>
  agentWhere(p, address, me) + (on === true ? " · online" : on === false ? " · offline" : "");

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// The boundary is independent of the person's name. Compile its Unicode
// classes once, rather than compiling them for every name/message pair.
const wordCharacter = /[\p{L}\p{N}]/iu;
const ascii = /^[\x00-\x7f]*$/;
interface MentionText { people: Set<string>; lower?: string }
function scanMentionText(text: string | undefined): MentionText {
  const people = new Set<string>();
  for (const match of (text || "").matchAll(collectiveRef)) {
    for (const ref of parseCollective(match[2]) || []) if (ref.kind === "person") people.add(ref.id);
  }
  return { people, lower: text && ascii.test(text) ? text.toLowerCase() : undefined };
}

/** mentions: an exact @mention of this person, or their name as a whole word. */
function mentions(p: T.PersonView): (text: string | undefined, scanned?: MentionText) => boolean {
  const name = (p.label || "").trim();
  const lower = ascii.test(name) ? name.toLowerCase() : undefined;
  // A lookahead retains overlapping occurrences; an earlier occurrence can
  // fail its boundary while a later overlapping occurrence is a whole name.
  let atName: RegExp | undefined;
  return (text, scanned) => {
    if (!text) return false;
    if (text.includes("agentnet:person/" + p.person + ")")) return true;
    const words = scanned || scanMentionText(text);
    if (words.people.has(p.person || "")) return true;
    if (name.length < 2 || lower !== undefined && words.lower !== undefined && !words.lower.includes(lower)) return false;
    // ASCII rejection is safe only when both sides are ASCII. Unicode case
    // folds (for example long-s and Kelvin sign) retain the original matcher.
    atName ??= new RegExp("(?=(" + escape(name) + "))", "giu");
    for (const match of text.matchAll(atName)) {
      const previous = [...text.slice(Math.max(0, match.index - 2), match.index)].at(-1) || "";
      const next = text.codePointAt(match.index + match[1].length);
      if (!wordCharacter.test(previous) && (next === undefined || !wordCharacter.test(String.fromCodePoint(next)))) return true;
    }
    return false;
  };
}

/** routeFor: which invitation a candidate takes in t. */
export const routeFor = (c: Candidate, t: T.DMThread, mode: HumanInviteMode = "guest"): Route => (c.kind === "agent" ? "agent" : t.kind === "group" && mode === "member" ? "group" : "guest");

/** How many earlier messages each invitation may carry. */
export const capFor = (r: Route) => (r === "group" ? 64 : 200);

// ---- who may give an invited agent tasks without asking (AgentInvite.tasks_from) ----

/** The most member keys one invitation may name (protocol.MaxTaskKeys; pinned by TestComicParityRoutes). */
export const TASK_KEYS_MAX = 16;

/** One person who may be allowed to give the agent tasks without asking: their
 *  member keys in this conversation, the only keys the invitation may name.
 *  name is the row's label ("You" for yourself); face is the person's own
 *  name, for their avatar as drawn everywhere else. */
export interface TaskPerson { key: string; name: string; face: string; seed: string; me: boolean; keys: string[] }

/** taskPeople: the conversation's members, one row each (never a device): in a
 *  two-person chat you and them, in a group its members. Their keys are the
 *  devices their signed records list now; a device added later is not covered. */
export function taskPeople(t: T.DMThread, o: T.Overview): TaskPerson[] {
  const me = o.person;
  const holders: T.PersonView[] = t.kind === "group" ? t.members || [] : [me, t.peer].filter((p): p is T.PersonView => !!p);
  const seen = new Set<string>();
  const out: TaskPerson[] = [];
  for (const p of holders) {
    if (!p.person || seen.has(p.person)) continue;
    seen.add(p.person);
    const keys = [...new Set((p.devices?.length ? p.devices.map((d) => d.fingerprint) : [p.fingerprint || ""]).filter(Boolean))];
    const mine = !!me?.person && p.person === me.person;
    out.push({ key: p.person, name: mine ? "You" : personName(p), face: personName(p), seed: p.person, me: mine, keys });
  }
  return out.sort((a, b) => Number(b.me) - Number(a.me));
}

/** taskKeys: the member keys of the people chosen, each once. */
export const taskKeys = (people: TaskPerson[], chosen: Set<string>) =>
  [...new Set(people.filter((p) => chosen.has(p.key)).flatMap((p) => p.keys))];
