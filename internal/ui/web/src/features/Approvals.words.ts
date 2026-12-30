// Words for decisions: who asked, which agent of yours, what happens if
// you allow it. Everything is read from the server's views; the phase of a
// request comes from its actions[] (what may be done now) and stored state.
import { dismissedApproval } from "./Message.model";
import type { T } from "../api";
import { mediaWords } from "./media-text.mjs";
import { agentName, agentWhere, askerWords, chatName, deviceWho, firstLine, isMine, latestReviewReport, nameOf, niceDevice, personName, personOf, plain, whoName } from "../model";

// The words shared with the chat list live in model.ts; re-exported for this screen's files.
export { Reason, chatName, chatOf, convTitle, decidable, isMine, nameOf, personOf, senderOf } from "../model";

export type Req = T.DMMessage | T.Message;

export const isThreadMsg = (m: Req): m is T.Message => "author" in m;
const isRequest = (m: Req) => m.kind === "question" || m.kind === "task";

/** "your Phone", "Vitalii’s Desk": a device in a sentence (its name as shown
 *  everywhere; a look-alike name with its key, model.deviceWho). */
export function deviceWords(address: string, o: T.Overview | null) {
  const w = deviceWho(address, o);
  if (w.relation === "own" || w.relation === "this") return "your " + w.device;
  return w.relation === "person" ? whoName(w) + "’s " + w.device : w.device;
}

export const capital = (s: string) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);

/** "Your agent" → "your agent", for the middle of a sentence; own names stay. */
export const inSentence = (name: string) => name.replace(/^Your /, "your ");

/** The participation a DM request went through. */
export const participationOf = (m: Req, dm?: T.DMThread | null) =>
  !isThreadMsg(m) && m.pid ? (dm?.agents || []).find((a) => a.pid === m.pid) : undefined;

/** Which agent a request is for, as model.agentName calls it everywhere, with
 *  its real owner: "Your Codex", "Vitalii’s Claude". named says it has a name. */
export function myAgent(m: Req, names: Record<string, string>, o: T.Overview | null, dm?: T.DMThread | null) {
  const a = participationOf(m, dm);
  const id = a?.agent_id || m.target?.agent_id;
  const named = !!id && !!names[id];
  const me = o?.person;
  const address = a?.host.address || m.target?.address || m.continuation?.host || m.exec?.host || o?.me.address || "";
  // A request you sent can be for someone else's agent: name that person, never "your".
  const host = personOf(address, o) || a?.host || me;
  const name = me ? agentName(id, names, host, me) : (id && names[id]) || "Your agent";
  return { name, named, address, where: me ? agentWhere(host, address, me) : niceDevice(address) };
}

/** myAgentName: the same, in a sentence ("your agent", "Ledger"). */
export const myAgentName = (m: Req, names: Record<string, string>, o: T.Overview | null, dm?: T.DMThread | null) =>
  inSentence(myAgent(m, names, o, dm).name);

/** The seed for an agent's face: its id when named, else the device it runs on. */
export function myAgentSeed(m: Req, o: T.Overview | null, dm?: T.DMThread | null) {
  const a = participationOf(m, dm);
  return a?.agent_id || m.target?.agent_id || a?.host.address || m.target?.address || m.continuation?.host || m.exec?.host || o?.me.address || "agent";
}

/** Rich detail is shared only in the host's authenticated owner report. Use
 * its newest snapshot before matching the exact continuation; never revive an
 * older reason after a settled or changed snapshot. This grants no actions. */
export function remoteNeedsHumanDetail(m: Req, o: T.Overview | null): string {
  const c = m.continuation;
  if (!c?.host || !m.exec || m.exec.host !== c.host || m.exec.state !== "needs_human" || m.exec.attempt !== c.attempt) return "";
  const reports = (o?.review || []).filter(r => r.notice && r.peer === c.host && r.report?.host === c.host);
  const item = latestReviewReport(reports)?.report?.items?.find(x => x.id === c.id && x.key === c.key && x.attempt === c.attempt && x.kind === m.kind && x.state === "needs_human" && !x.conv);
  return item?.excerpt || "";
}

/** Who asked. name reads in a sentence ("Vitalii", "Vitalii’s desk"); title
 *  and sub label their face ("Desk", "Vitalii’s agent"). */
export interface Asker { name: string; title: string; sub: string; person: string; seed: string; agent: boolean; you: boolean }

/** Who asked: a person in a chat, or the agent on the other end of a device thread. */
export function askerOf(m: Req, o: T.Overview | null, names: Record<string, string>, dm?: T.DMThread | null): Asker {
  if (isThreadMsg(m)) {
    if (m.dir === "out") return { name: "You", title: "You", sub: "", person: "You", seed: o?.person?.person || o?.me.address || "me", agent: false, you: true };
    // A device that runs no agent is its person: "Question from you · Pixel", "Vitalii asked your agent".
    const w = askerWords(m.from, o, names);
    if (!w.agent) {
      const p = deviceWho(m.from, o).person;
      return w.you ? { name: "You", title: "You", sub: "From " + w.device, person: "You", seed: o?.person?.person || o?.me.address || "me", agent: false, you: true }
        : { name: w.name, title: w.name, sub: "From " + w.device, person: w.name, seed: p?.person || p?.address || m.from, agent: false, you: false };
    }
    const a = peerAgent(m.from, o, names, m.agent_id);
    return { name: a.name, title: a.title, sub: a.sub, person: a.owner || a.name, seed: m.agent_id || m.from, agent: true, you: false };
  }
  // Verified agent authorship wins over an own host's address/direction.
  // The target participation is distinct from the asking agent's PID.
  const author = m.agent_author_pid && m.verified_agent ? dm?.agents?.find(a => a.pid === m.agent_author_pid) : undefined;
  if (author && (author.host.address === m.from || author.host.devices?.some(d => d.address === m.from))) {
    const name = agentName(author.agent_id, names, author.host, o?.person);
    return { name, title: name, sub: agentWhere(author.host, m.from, o?.person), person: name, seed: author.agent_id || m.from, agent: true, you: false };
  }
  const you = m.dir === "out" || isMine(m.from, o);
  const p = you ? o?.person : [dm?.peer, ...(dm?.members || []), ...(o?.people || [])].find((x) => x && (x.address === m.from || (x.devices || []).some((d) => d.address === m.from)));
  const name = you ? "You" : p ? personName(p) : niceDevice(m.from);
  return { name, title: name, sub: "", person: name, seed: p?.person || p?.address || m.from, agent: false, you };
}

/** The agent at the other end of a device conversation, in the shared
 *  wording: name for a sentence ("Bohdan’s agent", "your agent on Phone"),
 *  title and sub for its face ("Bohdan’s agent" / "On Desk"). */
export function peerAgent(address: string, o: T.Overview | null, names: Record<string, string>, agentId?: string) {
  const owner = personOf(address, o);
  const me = o?.person;
  const own = !!agentId && !!names[agentId];
  if (own) return { name: names[agentId!], title: names[agentId!], sub: owner ? agentWhere(owner, address, me) : "On " + niceDevice(address), owner: owner ? personName(owner) : "" };
  if (isMine(address, o)) return { name: "your agent on " + niceDevice(address), title: "Your agent", sub: "On " + niceDevice(address), owner: "You" };
  if (owner) {
    const name = agentName(undefined, names, owner, me);
    return { name, title: name, sub: "On " + niceDevice(address), owner: personName(owner) };
  }
  return { name: "the agent on " + niceDevice(address), title: niceDevice(address), sub: "An agent", owner: "" };
}

/** Where a request was asked, for a sentence: "in your chat with Vitalii". */
export function placeOf(dm?: T.DMThread | null, thread?: T.Thread | null, o?: T.Overview | null) {
  if (dm) return dm.kind === "group" ? "in " + (dm.title || "the group") : "in your chat with " + personName(dm.peer);
  if (thread) return "from " + deviceWords(thread.peer, o || null);
  return "";
}

/** The phase a request to your agent is in, from what may be done now. */
export type Phase = "decide" | "running" | "stopped" | "closing";

const state = (m: Req) => m.dir === "in" ? m.state || "" : m.exec?.state || "";

export function phaseOf(m: Req): Phase | null {
  const acts = m.actions || [];
  const outcome = m.dir === "in" ? m.state : m.exec?.state;
  if (isRequest(m) && ["done", "answered", "manual", "resolved", "declined", "proposal", "unavailable"].includes(outcome || "")) return null;
  if (dismissedApproval(m)) return null; // Keep the exact reason on the message.
  // An agent's needs_human result is its own chat message (Message.tsx
  // AgentNeedsHumanTurn), answered by an ordinary tagged reply: never a card.
  if (m.continuation || state(m) === "needs_human") return null;
  if (acts.includes("cancel")) return "running";
  const terminal = m.dir === "in" ? m.state : m.exec?.stale ? "" : m.exec?.state;
  if (isRequest(m) && ["interrupted","failed","cancelled","stopped","timeout","not_run"].includes(terminal || "")) return "stopped";
  if (!acts.length) return null;
  if (!isRequest(m)) return acts.includes("resolve") ? "closing" : null; // a report, or a follow-up that needs a person
  if (["interrupted", "failed", "cancelled"].includes(state(m))) return "stopped";
  if (acts.includes("resolve")) return null;
  return "decide";
}

/** Requests that wait for someone else's OK, as the executing device said. */
export function waitsElsewhere(m: Req): boolean {
  return isRequest(m) && !(m.actions || []).length && !!m.exec && ["awaiting", "held"].includes(m.exec.state) &&
    !m.exec.stale && !dismissedApproval(m);
}

export const requestText = (m: Req) => plain(mediaWords(m.deleted ? "" : m.edited ? m.text || "" : m.body));
export const headlineOf = (m: Req) => firstLine(requestText(m), 140);
export const longer = (m: Req) => requestText(m).trim() !== headlineOf(m);

export const kindWord = (kind: string) => (kind === "task" ? "task" : kind === "question" ? "question" : "message");

/** Plain words for a review item's reason: names instead of addresses. */
export function whyWords(why: string, peer: string, o: T.Overview | null) {
  if (/^Tasks run only if you accept them/.test(why) || /without standing permission for tasks/.test(why)) return "Runs only if you allow it";
  if (/is not approved for automatic answers$/.test(why)) return "Answered only if you allow it";
  return capital(why.split(peer).join(nameOf(peer, o)));
}

// ---- conversation items (overview.needs_you and .held, ui.ConvItem) ------------

/** Self-consent notices: your own agent joined a chat without your accept
 *  because you invited it from a device of yours (owner decision D3). */
export const isSelfConsent = (r: T.ReviewItem) => r.reason === "self_consented";

/** "in your chat with Vitalii": where a conversation item is, for a sentence. */
export const inChat = (conv: string, o: T.Overview | null) => "in " + chatName(conv, o);
