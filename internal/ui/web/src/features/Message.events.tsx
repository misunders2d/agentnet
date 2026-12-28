// Who came and went in a chat: one quiet line for a whole run of joining,
// inviting and leaving records, as Slack folds them ("X joined, Y left").
// Owner, 2026-12-25: the pile of full records read as technical noise. Each
// record's own words (who invited or dismissed, which device, the full time,
// what it saw) are one press away, under the line.
import { IconChevronDown, IconEye } from "@tabler/icons-react";
import { useMemo, useState, type ReactNode } from "react";
import type { T } from "../api";
import { fullStamp, personName, stampOf, timeOf } from "../model";
import { agentLabel, agentOf, eventKind, eventSummary, guestOf, guestWasRemoved, joinedBefore, lower, type AnyMsg, type Ctx } from "./Message.model";
import { WhatTheySaw } from "./RoomPanel.cards";
import { room } from "./RoomPanel.model";

const line = "mx-auto max-w-[min(94%,680px)] px-4 text-center text-[14px] leading-snug text-muted [overflow-wrap:anywhere] ";

export function EventLine({ events, ctx, all }: { events: T.DMMessage[]; ctx: Ctx; all: AnyMsg[] }) {
  const [open, setOpen] = useState(false);
  const last = events[events.length - 1];
  const clauses = useMemo(() => eventSummary(events, ctx, all), [events, ctx, all]);
  // "Joined" already says who invited it and what it saw.
  const records = events.filter((m) => eventKind(m)?.kind !== "invited" || !events.some((j) => j.pid === m.pid && eventKind(j)?.kind === "joined"));
  // Not a record of someone's part here (or one this device can't name): its own words.
  if (!clauses.length) return <p data-mid={last.id} role="note" className={line + "my-2"}>{last.event} · {stampOf(last.at)}</p>;
  return (
    <div data-mid={last.id} data-message-ids={events.map((m) => m.id).join(" ")} role="note" data-event="participation" className="my-1.5 fine-only:my-0.5">
      <button type="button" data-event-action aria-expanded={open} onClick={() => setOpen(!open)} title={fullStamp(last.at)}
        className={line + "block min-h-11 py-1 hover:text-ink fine-only:min-h-8"}>
        {clauses.map((c, i) => <span key={i}>{i > 0 && " · "}{c.before}{c.names.map((n, j) => <span key={j}>{j === 0 ? "" : j === c.names.length - 1 ? " and " : ", "}<b className="font-semibold text-text-2">{n}</b></span>)}{c.after}</span>)}
        <span className="whitespace-nowrap"> · {timeOf(last.at)}<IconChevronDown size={14} aria-hidden="true" className={"ml-1 inline-block align-[-2px] transition-transform duration-150 " + (open ? "rotate-180" : "")} /></span>
      </button>
      {open && <div data-event-details>{records.map((m) => <EventRecord key={m.id} m={m} ctx={ctx} all={all} />)}</div>}
    </div>
  );
}

/** EventRecord: one record in full. The words are the room panel's: "Ledger
 *  joined to help · invited by you", "Ledger left · dismissed by you". */
function EventRecord({ m, ctx, all }: { m: T.DMMessage; ctx: Ctx; all: AnyMsg[] }) {
  const [saw, setSaw] = useState<boolean | null>(null);
  const k = eventKind(m);
  const a = agentOf(ctx, m.pid);
  const g = guestOf(ctx, m.pid);
  const me = ctx.overview?.person;
  const by = (w: string) => (w === "You" ? "you" : w);
  const visit = useVisit(ctx, m.pid);
  let name = "", words: ReactNode = m.event, sub = "", seen = 0;
  if (k && (a || g) && visit) {
    const selfGuest = !!g && (g.host_here || !!g.host.person && g.host.person === me?.person);
    name = a ? agentLabel(a, ctx) : selfGuest ? "You" : personName(g!.host);
    const n = visit.shared.length + visit.missing;
    if (k.kind === "joined") {
      const inviter = a ? a.inviter : g!.inviter;
      words = <><b>{name}</b> joined to help</>;
      // "saw 17 messages" is itself the link to what it saw (below).
      sub = (n ? "" : "saw nothing · ") + "invited by " + (inviter && me && inviter.person === me.person ? "you" : personName(inviter));
      seen = n;
    } else if (k.kind === "invited") {
      words = <><b>{k.by ? cap(by(k.by)) : "Someone"}</b> invited {lower(name)}</>;
      sub = n ? n + " earlier " + (n === 1 ? "message" : "messages") + " to share" : "";
    } else if (k.kind === "declined") {
      words = <><b>{name}</b> won’t join</>;
      sub = k.by ? "declined by " + by(k.by) : "";
    } else if (joinedBefore(all, m.pid || "", all.indexOf(m)) === false) {
      // Ended before it joined: an invitation taken back, not a departure.
      words = <><b>{name}</b> won’t join</>;
      sub = "invite cancelled" + (k.by ? " by " + by(k.by) : "");
    } else if (selfGuest && k.by && guestWasRemoved(m.event)) words = <><b>{name}</b> were removed by {by(k.by)}</>;
    else words = <><b>{name}</b> left{k.by && " · dismissed by " + by(k.by)}</>;
  }
  const sawText = "saw " + seen + (seen === 1 ? " message" : " messages");
  return (<>
    <p data-event-record={k?.kind} className={line + "my-1"}>
      {words}{sub && <span> · {sub}</span>}<span className="whitespace-nowrap"> · {stampOf(m.at)}</span>
      {seen > 0 && <>{" · "}
        <button type="button" data-event-action onClick={() => setSaw(true)} aria-label={name + " " + sawText + ", show them"}
          className="relative inline-flex items-baseline gap-1 font-semibold text-agent-ink underline decoration-agent-ink/40 underline-offset-2 before:absolute before:-inset-x-1 before:top-1/2 before:h-6 before:-translate-y-1/2 before:content-[''] hover:decoration-agent-ink">
          <IconEye size={14} className="self-center" aria-hidden="true" />{sawText}
        </button></>}
    </p>
    {saw !== null && ctx.dm && <WhatTheySaw t={ctx.dm} g={visit!} open={saw} onOpenChange={setSaw} />}
  </>);
}

/** useVisit: one participation as the room panel reads it (what it was shown,
 *  whose it is), so the line and "In this chat" count the same messages. */
function useVisit(ctx: Ctx, pid?: string) {
  const t = ctx.dm;
  return useMemo(() => {
    if (!t || !pid) return null;
    const one = { ...t, agents: (t.agents || []).filter((x) => x.pid === pid), guests: (t.guests || []).filter((x) => x.pid === pid) };
    const r = room(one, ctx.overview, ctx.names);
    return [...r.guests, ...r.invited, ...r.past][0] || null;
  }, [t, pid, ctx.overview, ctx.names]);
}

const cap = (s: string) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);
