import { historicalAgentName, concreteAgentLabel } from "../model";
// What one message in the open conversation says, in words: who wrote it,
// what it asked of an agent and how far that got, where its copies are.
// DM messages (T.DMMessage) and device-thread messages (T.Message) differ in
// shape; everything here reads both. Nothing decides: states are the
// server's, actions come from its can[] and actions[] lists.
import type { T } from "../api";
import type { MessageChange } from "../message-changes";
import { agentName, agentWhere, deliveryWord, deviceKind, deviceOwner, deviceWho, jobWord, niceDevice, owner, personName, threadAuthor, threadRow, whoName, type DeviceKind } from "../model";

export type AnyMsg = (T.DMMessage | T.Message) & { _local?: boolean; _failed?: boolean; _retry?: () => unknown; _discard?: () => unknown; _diagnostic?: string; _change?: MessageChange; _files?: (Blob | undefined)[]; _fileSourceIndex?: (number | undefined)[] };

/** Everything a message needs to know about the conversation it is in. */
export interface Ctx {
  conv: string;                      // the open conversation's id (also its draft key)
  dm: T.DMThread | null;
  thread: T.Thread | null;
  overview: T.Overview | null;
  names: Record<string, string>;     // agent catalog names (useAgentNames)
  canReply: boolean;                 // the conversation takes new messages from this person
}

export const isThreadMsg = (m: AnyMsg): m is T.Message => "author" in m;
export const isRequest = (m: AnyMsg) => m.kind === "question" || m.kind === "task";
export const isReply = (m: AnyMsg) => m.kind === "answer" || m.kind === "result";
export const shownText = (m: AnyMsg) => (m.deleted ? "" : m.edited ? m.text || "" : m.body || "");
export const ev = (m: AnyMsg) => (isThreadMsg(m) ? "" : m.event || "");
export const excerpt = (m: AnyMsg) => !isThreadMsg(m) && !!m.excerpt_pid;

const isMe = (p: T.PersonView | null | undefined, o: T.Overview | null) => !!p && !!o?.person?.person && p.person === o.person.person;

// ---- agents -------------------------------------------------------------------

/** agentLabel: what an agent in this conversation is called: whose agent,
 *  which agent and its device (owner, 2026-11-09), "Your Pi · Linux laptop" /
 *  "Vitalii’s agent · Zenbook", so two agents of one person never read alike. */
export const agentLabel = (a: T.AgentView, ctx: Pick<Ctx, "names" | "overview">) =>
  agentName(a.agent_id, ctx.names, a.host, ctx.overview?.person) + (a.agent_id && ctx.names[a.agent_id] && a.host?.address ? " · " + niceDevice(a.host.address) : ""); // an unnamed one already says "… on Device"

/** hostOf: the person (you or someone in the directory) one of whose devices is this address. */
export function hostOf(address: string, o: T.Overview | null): T.PersonView | null {
  const holds = (p?: T.PersonView | null) => !!p && (p.address === address || (p.devices || []).some((d) => d.address === address));
  if (o?.person && holds(o.person)) return o.person;
  return (o?.people || []).find(holds) || null;
}

/** lower: "Your agent" reads "your agent" inside a sentence; names stay as they are. */
export const lower = (s: string) => (/^(Your|Their) /.test(s) ? s.charAt(0).toLowerCase() + s.slice(1) : s);

/** roomTitle: a DM by the person in it; one you are a guest or visitor in, by its two people. */
export function roomTitle(t: T.DMThread) {
  const two = (t.members || []).map((p) => personName(p));
  return (t.role === "human_guest" || t.role === "visitor") && two.length ? two.join(" & ") : personName(t.peer);
}

export const agentOf = (ctx: Pick<Ctx, "dm">, pid?: string) => (pid ? (ctx.dm?.agents || []).find((a) => a.pid === pid) : undefined);
export const guestOf = (ctx: Pick<Ctx, "dm">, pid?: string) => (pid ? (ctx.dm?.guests || []).find((g) => g.pid === pid) : undefined);

/** A detached heading names the original target. Catalog aliases require its
 * exact host/key; today's program or default cannot label an older run. */
export function historicalTargetLabel(target: T.Target | undefined, names: Record<string, string>): string {
  const id = target?.agent_id;
  if (!id) return "Unknown agent";
  const sameHost = !target.address || names[id + "#host"] === target.address;
  const sameKey = !target.fingerprint || names[id + "#host_key"] === target.fingerprint;
  return historicalAgentName(id, sameHost && sameKey ? names : {});
}

/** The device thread's other end, as the chat list names it (model.threadRow):
 *  its agent where one runs ("Bohdan’s agent"; its device is said apart,
 *  "on Desk"), this computer's agent for your own device that runs none, or
 *  the person whose device it is ("Vitalii"). */
export function threadAgentName(ctx: Pick<Ctx, "thread" | "names" | "overview">) {
  return threadRow(ctx.thread?.peer || "", ctx.overview, ctx.names,ctx.thread?.topic).title;
}

// ---- authors ------------------------------------------------------------------

export interface Who {
  key: string;            // identity for grouping consecutive messages
  name: string;
  sub?: string;           // "Your agent · Laptop", "on your Phone"
  agent: boolean;         // drawn as an agent (caption box, robot face)
  mine: boolean;          // this person wrote it (right side, butter bubble)
  guest: boolean;
  seed: string;
  device?: DeviceKind;    // an agent's device badge, when its name says what it is
}

export function whoWrote(m: AnyMsg, ctx: Ctx): Who {
  const o = ctx.overview, me = o?.person;
  if (isThreadMsg(m)) {
    // An agent only where one runs: what is typed on your phone is yours (model.threadAuthor).
    const a = threadAuthor(m, o, ctx.names, ctx.thread?.peer || m.from, ctx.thread?.messages || []);
    return { ...a, guest: false, device: a.agent ? deviceKind(m.dir === "out" ? o?.me.address : m.from) : undefined };
  }
  const t = ctx.dm;
  // An agent's turn only when the server proved it came from that agent's
  // exact host (verified_agent); a claimed origin or agent id proves nothing.
  const agentMsg = m.verified_agent;
  if (agentMsg) {
    const a = agentOf(ctx, m.agent_author_pid || m.pid);
    if (a) {
      // A named agent says whose it is; "Your agent" already does, so it says where.
      const named = !!(a.agent_id && ctx.names[a.agent_id]);
      const sub = a.member ? (named ? owner(a.host, me) + " agent" : undefined) : named ? agentWhere(a.host, a.host.address, me) : "on " + niceDevice(a.host.address);
      return { key: "a:" + a.pid, name: (a.agent_id&&historicalAgentName(a.agent_id,ctx.names))||"Unknown agent", sub, agent: true, mine: false, guest: !a.member, seed: a.agent_id || a.host.address, device: a.member ? undefined : deviceKind(a.host.address) };
    }
    const host = hostOf(m.from, o);
    return {
      key: "a:" + m.from, name: (m.agent_id&&historicalAgentName(m.agent_id,ctx.names))||"Unknown agent", sub: "on " + niceDevice(m.from),
      agent: true, mine: false, guest: false, seed: m.agent_id || m.from, device: deviceKind(m.from),
    };
  }
  if (m.dir === "out" && !m.excerpt_pid) {
    return { key: "me", name: "You", sub: m.via ? "on your " + niceDevice(m.via) : undefined, agent: false, mine: true, guest: false, seed: me?.person || me?.address || "me" };
  }
  const guest = (t?.guests || []).find((g) => g.host.address === m.from || (g.host.devices || []).some((d) => d.address === m.from));
  if (guest) return { key: "g:" + guest.pid, name: personName(guest.host), agent: false, mine: false, guest: true, seed: guest.host.person || guest.host.address };
  const owns = (x?: T.PersonView | null) => !!x && (x.address === m.from || (x.devices || []).some(d => d.address === m.from));
  const p = (owns(t?.peer) ? t?.peer : undefined) || t?.members?.find(owns) || deviceOwner(m.from, o);
  if (p) return { key: "p:" + (p.person || p.address), name: isMe(p, o) ? "You" : personName(p), agent: false, mine: false, guest: false, seed: p.person || p.address };
  return { key: "p:" + m.from, name: niceDevice(m.from) || "Someone", agent: false, mine: false, guest: false, seed: m.from };
}

/** deviceWords names a device for a sentence: "your Phone", "Vitalii’s Desk"
 *  (a look-alike name with its key: "Sergey · 19c77bce’s Desk"). */
export function deviceWords(address: string, o: T.Overview | null) {
  const w = deviceWho(address, o);
  if (w.relation === "own" || w.relation === "this") return "your " + w.device;
  return w.relation === "person" ? whoName(w) + "’s " + w.device : w.device;
}

// ---- requests to agents --------------------------------------------------------

/** requestLabel: "Asked Zen" / "Task for Zen" under a question or task sent to an agent. */
export function requestLabel(m: AnyMsg, ctx: Ctx): string {
  if (!isRequest(m)) return "";
  let to = "";
  if (isThreadMsg(m)) {
    const t = m.target;
    to = t?.agent_id ? historicalAgentName(t.agent_id,ctx.names)
      : m.responder && m.responder !== "manual" ? concreteAgentLabel({id:"",label:m.responder,harness:m.responder}) : "unknown agent";
  } else {
    const a = agentOf(ctx, m.pid);
    if (!a) return "";
    to = lower(agentLabel(a, ctx));
  }
  return (m.kind === "task" ? "Task for " : "Asked ") + to;
}

const localJob: Record<string, string> = {
  steered: "Accepted into current run", queued: "Queued", stopped: "Stopped", not_run: "Not run", resolved: "Closed", cancel_requested: "Stopping…",
  part_waiting: "Not started yet", not_delivered: "Reply kept here", manual: "Answered by hand", conv_held: "Held for you",
  helpers_waiting: "Waiting for the agents it asked",
};
function requestWord(m: AnyMsg, clarification: boolean, state?: string) {
  if (clarification) {
    if (state === "needs_human" && m.dir === "out") return "Needs you";
    if (state === "resolved") return "Resolved";
    if (m.kind === "question" && (state === "answered" || state === "done")) return "Answered";
  }
  return jobWord(state) || (state ? localJob[state] || "" : "");
}

const stopTerminalLabels: Record<string, string> = {
  done: "Host reports finished", answered: "Host reports finished: answered",
  failed: "Host reports failed", timeout: "Host reports timed out",
  cancelled: "Host reports cancelled", stopped: "Host reports stopped",
  declined: "Host reports declined", resolved: "Host reports closed", not_run: "Host reports not run",
};

// An old decision is a host snapshot, not proof that Stop caused its outcome
// or that a newer execution attempt has ended. Never promote execution here.
export function terminalStopLabel(request?: T.StopAction, exec?: T.ExecView): string {
  if (request && exec?.attempt && exec.attempt > request.attempt) return "";
  const state=request?.result?.state || "";
  return Object.hasOwn(stopTerminalLabels,state) ? stopTerminalLabels[state] : "";
}

// One pass over a timeline's messages, kept per array: who replies to an id,
// and the chat's messages per logical id. answerTo then reads its few
// candidates, not the whole chat for every request shown (MEL-748 S5: it ran
// once per message per render, a scan each, nested for logical ids).
interface MsgIndex { pos: Map<AnyMsg, number>; byID: Map<string, AnyMsg>; replies: Map<string, AnyMsg[]>; lids: Map<string, AnyMsg[]> }
const indexes = new WeakMap<AnyMsg[], MsgIndex>();
function msgIndex(all: AnyMsg[]): MsgIndex {
  let ix = indexes.get(all);
  if (ix) return ix;
  ix = { pos: new Map(), byID: new Map(), replies: new Map(), lids: new Map() };
  const add = (m: Map<string, AnyMsg[]>, k: string, x: AnyMsg) => { const l = m.get(k); if (l) l.push(x); else m.set(k, [x]); };
  all.forEach((x, i) => {
    ix!.pos.set(x, i);
    if (!ix!.byID.has(x.id)) ix!.byID.set(x.id, x);
    if ("reply_to" in x && x.reply_to) add(ix!.replies, x.reply_to, x);
    if (!isThreadMsg(x) && x.lid) add(ix!.lids, x.lid, x);
  });
  indexes.set(all, ix);
  return ix;
}

/** O(1) lookup for a quoted or replied-to message by exact id or unique logical id. */
export function referenceParent(all: AnyMsg[], id?: string): AnyMsg | undefined {
  if (!id) return undefined;
  const ix = msgIndex(all);
  const exact = ix.byID.get(id);
  if (exact) return exact;
  const logical = ix.lids.get(id);
  return logical && logical.length === 1 ? logical[0] : undefined;
}

/** Whether message a is the immediately preceding non-event row before message b. */
export function adjacentMessage(all: AnyMsg[], a: AnyMsg, b: AnyMsg): boolean {
  const i = msgIndex(all).pos.get(b);
  if (i === undefined) return false;
  for (let j = i - 1; j >= 0; j--) if (!ev(all[j])) return all[j] === a;
  return false;
}

/** Whether an agent in the chat answered request m with a message of its own. */
export const agentReplied = (m: T.DMMessage, all: AnyMsg[]) => [m.id, m.lid].some((id) => id && msgIndex(all).replies.get(id)?.some((r) => isReply(r) && !isThreadMsg(r) && !!r.pid));

/** A stored reply from this request's exact executor. A final reply takes
 * precedence over a clarification. A quotation is inert. */
export function answerTo(m: AnyMsg, all: AnyMsg[], ctx?: Pick<Ctx, "overview">) {
  if (!isRequest(m) || m._local || excerpt(m)) return undefined;
  const ix = msgIndex(all);
  const byID = ix.replies.get(m.id) || [], byLid = !isThreadMsg(m) && m.lid && m.lid !== m.id ? ix.replies.get(m.lid) || [] : [];
  const candidates = byLid.length ? [...byID, ...byLid].sort((a, b) => ix.pos.get(a)! - ix.pos.get(b)!) : byID;
  let clarification: AnyMsg | undefined;
  for (const x of candidates) {
    if (!isReply(x) || x._local || excerpt(x) || !x.reply_to) continue;
    const logical = !isThreadMsg(m) && !!m.lid && x.reply_to === m.lid;
    if (x.reply_to !== m.id && !logical) continue;
    if (logical && (ix.lids.get(m.lid!) || []).some(other => other !== m && other.id !== m.id)) continue;
    if (isThreadMsg(m)) {
      if (!isThreadMsg(x)) continue;
      const host = m.target?.address || m.to;
      const from = x.from || (x.dir === "out" ? ctx?.overview?.me.address : "");
      if (!host || from !== host || (m.target?.agent_id || "") !== (x.agent_id || "") ||
        (x.history && m.target?.fingerprint && x.from_key !== m.target.fingerprint)) continue;
    } else if (isThreadMsg(x) || !m.pid || !m.target?.address || !x.verified_agent || x.pid !== m.pid ||
      x.from !== m.target.address || (x.agent_id || "") !== (m.target.agent_id || "")) continue;
    if (x.status !== "needs_human") return x;
    clarification ??= x;
  }
  return clarification;
}

export function dismissedApproval(m: AnyMsg): boolean {
  if (isThreadMsg(m) || !isRequest(m) || !m.pid || m.excerpt_pid || m.exec?.attempt) return false;
  const reason = "not run: the agent left the chat";
  // Only the host has a local job. Its zero-attempt dismissal can be
  // visible before any status was sent, or alongside the old approval.
  if (m.dir === "in" && !m.replica && m.state === "not_run" && m.job_detail === reason &&
      (!m.exec || m.exec.state === "awaiting")) return true;
  if (m.exec?.state !== "not_run") return false;
  // For an outgoing request executed here, Live keeps the reason on
  // the local job and projects just its state and attempt into exec.
  return m.exec.detail === reason || (!m.exec.detail && m.dir === "out" && !m.replica && m.job_detail === reason);
}

/** requestState: how far a question or task got, only as its executor or the
 *  conversation proves it: an answer here, the executor's word, the local job. */
export function requestState(m: AnyMsg, all: AnyMsg[], ctx?: Pick<Ctx, "overview">): { text: string; tone: "ok" | "work" | "wait" | "bad" | "muted" } {
  const answer = answerTo(m, all, ctx);
  // A proposal (MEL-521) answers with a task the agent may not run itself:
  // nothing was done. Confirmation comes from the host's actions[] list.
  if (answer?.status === "proposal") return { text: "Suggested a task · not run", tone: "wait" };
  const clarification = answer?.status === "needs_human";
  // A clarification is a linked reply, but its executor still owns the
  // request lifecycle. Keep the link while showing the host's current state.
  if (answer && !clarification) return { text: m.kind === "task" ? "Done" : "Answered", tone: "ok" };
  const snapshot = terminalStopLabel(m.stop,m.exec);
  if (snapshot) return {text:snapshot,tone:"muted"};
  if (dismissedApproval(m)) return { text: "Not run: the agent left the chat", tone: "muted" };
  const e = m.exec;
  if (e && e.state) {
    if (e.state === "unavailable") return { text: "Host removed", tone: "muted" };
    const w = requestWord(m, clarification, e.state);
    if (w) return { text: w + (e.stale ? " · last known" : ""), tone: tone(e.state) };
  }
  if (m.dir === "in" && (isThreadMsg(m) || m.pid)) {
    const w = requestWord(m, clarification, m.state);
    if (w) return { text: w, tone: tone(m.state || "") };
  }
  if ((m.actions || []).includes("cancel")) return { text: "Working…", tone: "work" };
  if (clarification) return { text: requestWord(m, true, "needs_human"), tone: "wait" };
  if (m.delivery_uncertain) return { text: "Delivery unconfirmed", tone: "wait" };
  if (m.send_stopped && ["failed","not_delivered"].includes(m.state || "")) return {text:"Not sent",tone:"muted"};
  const d = deliveryWord(("delivery" in m ? m.delivery : undefined) ?? m.state ?? "");
  return { text: d, tone: ["failed", "expired", "quarantined"].includes(m.state || "") ? "bad" : "muted" };
}

function tone(state: string): "ok" | "work" | "wait" | "bad" | "muted" {
  if (state === "running") return "work";
  if (["answered", "done", "manual", "resolved"].includes(state)) return "ok";
  if (["awaiting", "held", "needs_human", "part_waiting", "conv_held", "helpers_waiting"].includes(state)) return "wait";
  if (["failed", "declined", "interrupted", "expired", "not_run", "not_delivered"].includes(state)) return "bad";
  return "muted";
}

/** working: a request its executor says is running now (and not answered yet). */
export function working(m: AnyMsg, all: AnyMsg[], ctx?: Pick<Ctx, "overview">) {
  if (!isRequest(m) || terminalStopLabel(m.stop,m.exec)) return false;
  const answer = answerTo(m, all, ctx);
  if (answer && answer.status !== "needs_human") return false;
  if (m.exec?.state === "running") return !m.exec.stale;
  return m.state === "running" || (m.actions || []).includes("cancel");
}

// ---- delivery ----------------------------------------------------------------

export const problem = (state?: string) => ["failed", "expired", "quarantined", "waiting", "not_delivered"].includes(state || "");

const copyWord: Record<string, string> = {
  delivered: "Delivered", custody: "On the server, until it connects", queued: "Waiting to send from here",
  waiting: "Kept here, not sent yet", failed: "Not sent", expired: "Not delivered", quarantined: "Couldn’t be verified there",
  not_delivered: "Not sent",
};
export const copyText = (state: string) => copyWord[state] || deliveryWord(state) || state;

// ---- participation dividers ------------------------------------------------------

type EventKind = "invited" | "joined" | "declined" | "left";

/** eventKind reads the structured participation record, with a text fallback
 *  for older projections (liveagent.go eventText/humanEventText). Ending
 *  someone's part reads one way for people and agents: they left, dismissed
 *  by whoever ended it ("by" is empty when they left on their own). */
export function eventKind(event: string | Pick<T.DMMessage,"event"|"event_type"|"event_by">): { kind: EventKind; by: string } | null {
  if (typeof event !== "string" && event.event_type) {
    const kinds: Record<string,EventKind> = {invite:"invited",scope:"invited",accept:"joined",decline:"declined",dismiss:"left"};
    const kind = Object.hasOwn(kinds,event.event_type) ? kinds[event.event_type] : undefined;
    return kind ? {kind,by:event.event_by || ""} : null;
  }
  const text = typeof event === "string" ? event : event.event || "";
  const by = (re: RegExp) => (re.exec(text)?.[1] || "").trim();
  if (/ invited .+ into this (DM|group)\.$/.test(text)) return { kind: "invited", by: by(/^(.+?) invited /) };
  if (/accepted: the agent (joins|participates)|accepted participation| joined this (DM|group)\.$/.test(text)) return { kind: "joined", by: by(/^(.+?) accepted/) };
  if (/declined the invitation/.test(text)) return { kind: "declined", by: by(/^(.+?) declined/) };
  if (/ dismissed the agent/.test(text)) return { kind: "left", by: by(/^(.+?) dismissed /) };
  if (/ removed .+ from this (DM|group)\.$/.test(text)) return { kind: "left", by: by(/^(.+?) removed /) };
  if (/ left this (DM|group)\.$/.test(text)) return { kind: "left", by: "" };
  return null;
}

export const guestWasRemoved = (text?: string) => / removed .+ from this (DM|group)\.$/.test(text || "");

/** joinedBefore: whether a participation's records here show it joined before
 *  the record at index i (an invitation ended before that was cancelled, not left). */
export function joinedBefore(all: AnyMsg[], pid: string, i: number): boolean | null {
  let invited = false;
  for (let j = 0; j < i; j++) {
    const m = all[j];
    if (isThreadMsg(m) || m.pid !== pid || !m.event) continue;
    const k = eventKind(m)?.kind;
    if (k === "joined") return true;
    if (k === "invited") invited = true;
  }
  return invited ? false : null; // null: its invitation isn't on record here
}

/** foldable: a record of someone joining, being invited or leaving here. */
export const foldable = (m: AnyMsg, ctx: Pick<Ctx, "dm">) =>
  !isThreadMsg(m) && !!m.event && !!eventKind(m) && !!(agentOf(ctx, m.pid) || guestOf(ctx, m.pid));

/** eventSummary: a run of such records in as few words as say what came of
 *  it, one clause per outcome: "Your agy joined · Masao's Codex left". Whoever
 *  left and came back in the same run simply joined. A device is named only
 *  when two agents here would otherwise read alike. */
export function eventSummary(events: AnyMsg[], ctx: Pick<Ctx, "dm" | "names" | "overview">, all: AnyMsg[]) {
  type State = "joined" | "visited" | "left" | "removed" | "invited" | "wont";
  const part = (pid?: string) => {
    const a = agentOf(ctx, pid), g = guestOf(ctx, pid);
    if (a) {
      const named = !!a.agent_id && !!ctx.names[a.agent_id], bare = owner(a.host, ctx.overview?.person) + " agent";
      return { id: "a:" + a.host.address + "#" + (a.agent_id || ""), full: named ? agentLabel(a, ctx) : bare + " on " + niceDevice(a.host.address), name: named ? agentLabel(a, ctx).split(" · ")[0] : bare };
    }
    if (g) {
      const selfGuest = g.host_here || !!g.host.person && g.host.person === ctx.overview?.person?.person;
      const name = selfGuest ? "You" : personName(g.host);
      return { id: "p:" + (g.host.person || g.host.address), full: name, name, selfGuest };
    }
    return null;
  };
  const alike = new Map<string, Set<string>>();
  for (const pid of [...events.map((m) => isThreadMsg(m) ? "" : m.pid), ...(ctx.dm?.agents || []).filter((a) => a.state === "active").map((a) => a.pid)]) {
    const p = part(pid); if (p) alike.set(p.name, (alike.get(p.name) || new Set()).add(p.id));
  }
  const ends = new Map<string, { name: string; state: State; by: string; came: boolean }>();
  for (const m of events) {
    const k = !isThreadMsg(m) && foldable(m, ctx) ? eventKind(m) : null, p = k && part((m as { pid?: string }).pid);
    if (!k || !p) continue;
    const before = joinedBefore(all, (m as { pid?: string }).pid || "", all.indexOf(m)), prior = ends.get(p.id);
    // Its invitation can arrive after it already joined.
    if (k.kind === "invited" && before) continue;
    const came = prior ? prior.came : k.kind !== "left" || before === false;
    const state: State = k.kind === "joined" ? "joined" : k.kind === "invited" ? "invited" : k.kind === "declined" || before === false ? "wont" : "selfGuest" in p && p.selfGuest && !isThreadMsg(m) && guestWasRemoved(m.event) ? "removed" : came ? "visited" : "left";
    ends.delete(p.id); // the latest outcome comes last
    ends.set(p.id, { name: alike.get(p.name)!.size > 1 ? p.full : p.name, state, by: k.by, came });
  }
  const clauses: { state: State; by: string; before: string; names: string[]; after: string }[] = [];
  for (const e of ends.values()) {
    const by = e.state === "invited" ? e.by || "Someone" : "";
    let c = clauses.find((c) => c.state === e.state && c.by === by);
    if (!c) clauses.push(c = { state: e.state, by, before: by && by + " invited ", names: [], after: { joined: " joined", visited: " joined and left", left: " left", removed: " were removed", invited: "", wont: " won’t join" }[e.state] });
    c.names.push(e.name);
  }
  return clauses.map((c, i) => ({ before: c.before, after: c.after, names: c.names.map((n, j) => i || j || c.before ? lower(n) : n) }));
}
