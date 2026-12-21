// Reports from other computers: another device of yours (or a server you
// look after) said requests wait for a person there. A report is that
// device's snapshot, never a live queue; its newest one replaces the older
// ones. A steward's devices get the requests by name, each actionable: the
// decision goes to that device, which applies it only if nothing changed.
// Any other device is told how many wait and who decides them from their
// own devices (MEL-532): never "go to that machine".
import { useEffect, useState } from "react";
import { Collapsible } from "@base-ui/react/collapsible";
import { IconChevronDown, IconDevices } from "@tabler/icons-react";
import type { T } from "../api";
import { useApp } from "../context";
import { pendingWrites } from "../pending-writes";
import { useRetainedText } from "../retained-text";
import { latestReviewReport, ownReportResolution, when } from "../model";
import { Button } from "../ui/Button";
import { Sheet } from "../ui/Sheet";
import { capital, deviceWords, isSelfConsent, kindWord } from "./Approvals.words";
import { ResolveOwnRequest } from "./RequestResolution";
import { AttentionReplyStatus } from "./Approvals.sheets";
import { useStore, type AttentionReplyTarget, type Store } from "../store";
import { NativeRequest } from "./NativeRequest";

type Item = T.ReportItem;
type Decision = "accept" | "decline" | "reply" | "resolve" | "cancel";
const useReportWrites = pendingWrites<Decision>();

// A quick retry supersedes only the refusal of this particular action.
function reportError(store: Store, key: string) {
  const subject = `report:${key}` as const;
  const previous = store.get().toasts.find(t => t.subject === subject);
  if (previous) store.dismissToast(previous.id);
  return (message: string) => { store.toast(message, "error", subject); return true; };
}

// What a device takes in each state it reports (client.admitDecision); it
// still refuses anything no longer possible when the decision arrives.
const byState: Record<string, Decision[]> = {
  awaiting: ["accept", "decline"], held: ["accept", "reply", "decline"], needs_human: ["reply", "resolve"], running: ["cancel"],
  interrupted: ["accept"], failed: ["accept"], cancelled: ["accept"],
};
const stateWords: Record<string, string> = {
  awaiting: "waits for an OK", held: "waits for an OK", needs_human: "needs a person", running: "is running", pending: "is queued",
  accepted: "was accepted", interrupted: "was interrupted", failed: "didn’t finish", cancelled: "was stopped", declined: "was declined",
  resolved: "was closed", answered: "was answered", cancel_requested: "is stopping", queued: "is queued", not_run: "didn’t run", stopped: "was stopped",
};
const label = (d: Decision, again: boolean) =>
  ({ accept: again ? "Ask again there" : "Allow there", decline: "Decline there", reply: "Answer there", resolve: "Mark as handled", cancel: "Stop there" })[d];

/** Who decides a host's requests, as its report says: a sentence for the
 * card, never a command or "decide on that device", and nothing the report
 * does not say. A report naming the requests went to a device that decides
 * them (a steward's or an operator's); a count report names who does
 * (nobody yet when it names no one); a count-text notice says neither. */
export function decidersWords(report: T.Report | undefined, host: string, o: T.Overview | null): string {
  const where = deviceWords(host, o);
  if (!report) return capital(where) + " didn’t say who decides these.";
  const items = report.items || [];
  if (items.length > 0) {
    if (items.some(x => x.native && (x.native.expires === 0 || x.native.expires > Date.now()))) return "You can answer your agent’s native request from this device. Its host applies the response only to that current operation.";
    return items.some((x) => x.actionable)
      ? "You decide these from this device: they’re in Requests, under Reports from other computers."
      : capital(where) + " listed these but didn’t let this device decide them.";
  }
  if (!report.count) return "Nothing waits there any more.";
  const who = report.deciders || [];
  const me = o?.person?.person;
  if (me && who.some((d) => d.person === me)) return "You decide these; this device gets them by name in " + where + "’s next report.";
  if (who.length === 0) return "Nobody can decide these from their devices yet. Whoever installed " + where + " can name a steward on that machine.";
  const names = who.map((d) => (d.person ? d.label || "Someone" : capital(deviceWords(d.address || "", o))));
  const list = names.length === 1 ? names[0] : names.slice(0, -1).join(", ") + " and " + names[names.length - 1];
  return list + (names.length === 1 ? " decides" : " decide") + " these from their devices.";
}

/** reportNotices: what other computers reported, minus self-consent, device
 *  admin and storage rows (their own cards) and reports that only repeat an
 *  agent's chat messages. */
export function reportNotices(o: T.Overview | null): T.ReviewItem[] {
  const onlyAgentMessages = (r: T.ReviewItem) => !!r.report?.items?.length && r.report.items.every(x => !x.native && x.state === "needs_human");
  return (o?.review || []).filter((r) => r.notice && !isSelfConsent(r) && r.reason !== "device_admin" && r.reason !== "relay_storage" && !onlyAgentMessages(r));
}
/** A report with a native or actionable item waits for this person's own
 *  answer: a decision, listed in Requests. The rest go to the Agents page. */
export const nativeReport = (r: T.ReviewItem) => !!r.report?.items?.some(x => x.native || x.actionable);

export function Reports({ notices, o, open, onOpenChange }: { notices: T.ReviewItem[]; o: T.Overview; open?: boolean; onOpenChange?: (open: boolean) => void }) {
  const hosts = [...new Set(notices.map((n) => n.peer))];
  const native = notices.some(n => n.report?.items?.some(x => x.native));
  const [own, setOwn] = useState(native);
  return (
    <Collapsible.Root open={open ?? own} onOpenChange={next => { setOwn(next); onOpenChange?.(next); }} className="mx-4 mt-6 rounded-2xl border-[1.5px] border-ink/15 bg-sunken">
      <Collapsible.Trigger className="group flex min-h-14 w-full items-center gap-3 rounded-2xl px-4 text-left">
        <IconDevices size={20} className="shrink-0 text-text-2" aria-hidden="true" />
        <span className="flex-1 font-bold">{native ? "Requests from your agents" : "Reports from other computers"}</span>
        <span className="tnum grid h-6 min-w-6 place-items-center rounded-full bg-surface px-1.5 text-[13px] font-bold text-text-2 stroke">{hosts.length}</span>
        <IconChevronDown size={20} className="shrink-0 transition-transform duration-200 motion-reduce:transition-none group-data-[panel-open]:rotate-180" aria-hidden="true" />
      </Collapsible.Trigger>
      <Collapsible.Panel className="overflow-hidden px-4 pb-4">
        <p className="text-[14px] text-text-2">{native ? "Your agent is waiting for native permission or input. Answer its exact pending operation here." : "Another computer said requests wait for a person there. Each card says who decides them from their own devices."}</p>
        <div className="pt-3">
          <ul className="flex flex-col gap-3">
            {hosts.map((h) => <HostReport key={h} host={h} notices={notices.filter((n) => n.peer === h)} o={o} />)}
          </ul>
        </div>
      </Collapsible.Panel>
    </Collapsible.Root>
  );
}

function HostReport({ host, notices, o }: { host: string; notices: T.ReviewItem[]; o: T.Overview }) {
  const store = useApp();
  const [busy, setBusy] = useState(false);
  // The newest snapshot says what waits there now; older ones are history.
  const latest = latestReviewReport(notices);
  const newest = [...notices].sort((a, b) => b.at.localeCompare(a.at))[0];
  // An agent's needs_human result is its own chat message there, answered by
  // an ordinary tagged reply: never a report card to handle here.
  const all = latest?.report?.items || [];
  const items = all.filter(x => x.native || x.state !== "needs_human");
  const waiting = items.length || (all.length ? 0 : latest?.report?.count || 0);
  const where = deviceWords(host, o);
  const dismiss = async () => {
    setBusy(true);
    try {
      for (const n of notices) {
        if (!await store.run(api => api.act({ do: "resolve", id: n.id }), undefined, undefined, reportError(store, n.id))) return;
      }
      store.toast("Dismissed here. A newer report from " + where + " shows again if requests still wait.", "ok");
    } finally { setBusy(false); }
  };
  if (all.length && !items.length) return null;
  return (
    <li className="rounded-2xl bg-surface p-3.5 stroke">
      <div className="flex items-baseline gap-2">
        <p className="flex-1 font-bold leading-snug">{capital(where)}: {latest ? waiting ? (waiting === 1 ? "1 request reported" : waiting + " requests reported") : "nothing waits any more" : "something waits for a person"}</p>
        <time dateTime={newest.at} className="tnum shrink-0 text-[13px] text-muted">{when(newest.at)}</time>
      </div>
      {latest && items.length > 0 ? (
        <div className="pt-2">
          <ul className="flex flex-col gap-2">
            {items.map((x) => <ReportRow key={x.id} x={x} host={host} report={latest} o={o} />)}
          </ul>
        </div>
      ) : <p className="pt-1 text-[14px] text-text-2">{decidersWords(latest?.report, host, o)}</p>}
      {host !== o.me.address && <button type="button" disabled={busy} onClick={dismiss}
        className="mt-2 -ml-2 inline-flex min-h-11 items-center rounded-xl px-2 text-[14px] font-bold text-text-2 underline decoration-ink/30 underline-offset-4 hover:bg-sunken disabled:opacity-50">
        {notices.length > 1 ? "Dismiss these reports" : "Dismiss this report"}
      </button>}
    </li>
  );
}

function ReportRow({ x, host, report, o }: { x: Item; host: string; report: T.ReviewItem; o: T.Overview }) {
  const store = useApp();
  const [pick, setPick] = useState<Decision | null>(null);
  const [replyChoice, setReplyChoice] = useState<{target: AttentionReplyTarget; version: string} | null>(null);
  const replyTarget = {host,id:x.id,key:x.key,attempt:x.attempt,action:"reply",expect:x.state,report:report.id};
  const replyVersion = store.attentionReplyVersion(replyTarget);
  const key = store.attentionReplyKey(replyTarget);
  const { saving, run } = useReportWrites(store, active => active[key]);
  const replySlot = useStore(store, () => store.attentionReply(x.actionable && (!x.result || x.result.refused) ? replyTarget : null, replyVersion));
  useEffect(() => { setPick(null); }, [host,report.id,x.key,x.attempt,x.state,replyVersion]);
  if (x.native) return <li><NativeRequest key={x.native.token} n={x.native} report={report.id} result={x.result} /></li>;
  const decided = x.result && !x.result.refused;
  const state = decided ? x.result!.state : x.state;
  const ownResolution = !decided && !x.actionable ? ownReportResolution(x, host, o) : null;
  // A DM or group request is decided here, never answered by hand: its
  // answer belongs in that conversation.
  const acts = x.actionable && !decided ? (byState[x.state] || []).filter((d) => !(x.conv && d === "reply")) : [];
  const again = ["interrupted", "failed", "cancelled"].includes(x.state);
  const pending = !decided && saving;
  const send = async (text: string) => {
    if (!pick) return false;
    if (pick === "reply") return replyChoice && store.submitAttentionReply(replyChoice.target, replyChoice.version, text);
    return run(key, pick, () => store.run(api => api.decide({
      host, id: x.id, key: x.key, action: pick, expect: x.state, attempt: x.attempt, text, report: report.id,
    }), "Sent to " + deviceWords(host, o) + ".", "wait", reportError(store, key)));
  };
  const from = x.from ? capital(deviceWords(x.from, o)) : "Someone";
  return (
    <li className="rounded-xl bg-sunken px-3 py-2.5">
      <p className="text-[15px] leading-snug"><b>{from}</b> {x.kind === "task" ? "gave it a task" : x.kind === "question" ? "asked it something" : "sent a " + kindWord(x.kind)} · {stateWords[state] || state}</p>
      <p className="pt-0.5 line-clamp-2 text-[14px] text-text-2 [overflow-wrap:anywhere]">{x.excerpt ? "“" + x.excerpt + "”" : "Its text isn’t shared with this device."}</p>
      {x.state === "needs_human" && x.excerpt && <details className="mt-2"><summary className="cursor-pointer font-semibold">{decided ? "Earlier blocker" : "Read all available detail"}</summary><p className="pt-2 whitespace-pre-wrap [overflow-wrap:anywhere]">{x.excerpt}</p></details>}
      {state === "needs_human" && !decided && !x.actionable && !ownResolution && <p className="pt-1 text-[14px]">Open it on {deviceWords(host, o)}.</p>}
      {x.state === "running" && !decided && <p role="status" className="pt-1 text-[14px] text-text-2">{x.blocker === "seems_stuck" ? "Seems stuck · " : "Running · "}since {new Date(typeof x.since === "number" ? x.since * 1000 : x.since).toLocaleString()}</p>}
      {x.proposal && <details className="mt-2 text-[14px] [overflow-wrap:anywhere]">
        <summary>How this task was chosen</summary>
        <p>{deviceWords(x.proposal.asker, o)} asked: {x.proposal.question}</p>
        <p>Your agent suggested: {x.proposal.proposal}</p>
        <p>{deviceWords(x.proposal.confirmed_by, o)} {x.proposal.edited ? "edited and sent this task." : "chose Do it."} This uses only their usual task approval.</p>
      </details>}
      {x.result && !pending && (
        <p className={"mt-1 text-[14px] font-semibold " + (x.result.refused ? "text-danger" : "text-ok-ink")}>
          {x.result.refused ? "Not applied: " + x.result.refused : "Sent from here. Now it " + (stateWords[x.result.state] || "is " + x.result.state) + " there."}
        </p>
      )}
      {pending ? <p role="status" className="mt-2 text-[14px] font-semibold">Sending decision…</p>
      : replySlot ? <AttentionReplyStatus pending={replySlot} onRetry={() => store.retryAttentionReply(replyTarget, replyVersion)} /> : acts.length > 0 ? (
        <div className="mt-2 flex flex-wrap gap-2">
          {acts.map((d, i) => <Button key={d} size="sm" variant={i === 0 ? "act" : "outline"} onClick={() => { if(d === "reply") setReplyChoice({target:replyTarget,version:replyVersion}); setPick(d); }}>{label(d, again)}</Button>)}
        </div>
      ) : ownResolution ? <ResolveOwnRequest request={ownResolution} /> : !decided && <p className="pt-1 text-[14px] text-muted">{x.actionable ? "Nothing to decide on it right now." : "This device can’t decide it."}</p>}
      <OperatorSheet open={!!pick} decision={pick} x={x} where={deviceWords(host, o)} again={again}
        draftKey={JSON.stringify(["operator", host, report.id, x.id, x.key, x.attempt, x.state, pick])}
        onOpenChange={(v) => { if (!v) setPick(null); }}
        onSend={send} />
    </li>
  );
}

function OperatorSheet({ open, decision, x, where, again, onOpenChange, onSend, draftKey }: {
  open: boolean; decision: Decision | null; x: Item; where: string; again: boolean; draftKey: string; onOpenChange: (v: boolean) => void; onSend: (text: string) => Promise<unknown>;
}) {
  const [text, setText, retained] = useRetainedText(draftKey, "");
  const cancel = () => { retained.discard(); onOpenChange(false); };
  if (!decision) return null;
  const needText = decision === "reply" || decision === "decline";
  const what = { accept: again ? "It starts fresh there, with that device’s usual permissions." : "It runs there, with that device’s usual permissions.",
    decline: "Nothing runs. The sender is told why.", reply: "Your answer goes to the sender from that device.",
    resolve: "It closes this request there without running it again. The host confirms the result here.", cancel: "It stops there. Whatever it already did stays done." }[decision];
  return (
    <Sheet open={open} onOpenChange={value => { if (value) onOpenChange(true); else cancel(); }} title={label(decision, again) + "?"}
      description={"On " + where + ". It applies this only if the request still " + (stateWords[x.state] || "is as reported") + "."}
      footer={
        <div className="flex flex-col gap-2">
          <Button variant={decision === "decline" || decision === "cancel" ? "danger" : "act"} size="lg" disabled={needText && !text.trim()}
            onClick={() => { const confirmed = retained.capture(); onOpenChange(false); void onSend(text.trim()).then(result => { if (result) confirmed(); }); }}>{label(decision, again)}</Button>
          <Button variant="ghost" size="lg" onClick={cancel}>Cancel</Button>
        </div>
      }>
      {x.excerpt && <p className="rounded-xl bg-sunken px-3.5 py-2.5 text-text-2 [overflow-wrap:anywhere]">“{x.excerpt}”</p>}
      <p className="pt-3 text-text-2">{what}</p>
      {needText && <>
        <label htmlFor="operator-text" className="mt-4 block text-[14px] font-bold">{decision === "reply" ? "Your answer" : "Why, in a few words"}</label>
        <textarea id="operator-text" rows={3} value={text} onChange={(e) => setText(e.target.value)} maxLength={4000}
          className="mt-1.5 w-full resize-none rounded-2xl bg-surface stroke px-3.5 py-2.5 text-[16px] outline-none focus-visible:ring-2 focus-visible:ring-agent-ink" />
      </>}
    </Sheet>
  );
}
