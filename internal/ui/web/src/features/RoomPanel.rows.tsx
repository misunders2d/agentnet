// "In this chat" as a members list: one compact row per agent or guest, the
// way Slack's channel member list and Telegram's group info members read
// (avatar, name, one muted status line; actions behind the row). An agent
// present in several topics is one row with its topics listed; each topic's
// own participation keeps its own "What it saw" and Remove when the row is
// opened. Long explanations live once, in the panel's "About" note.
import { useId, useState } from "react";
import { IconChevronDown, IconDoorExit, IconEye, IconHandStop } from "@tabler/icons-react";
import type { T } from "../api";
import { useApp } from "../context";
import { timeOf } from "../model";
import { useStore } from "../store";
import { AgentAvatar, PersonAvatar } from "../ui/Avatar";
import { Button, IconButton } from "../ui/Button";
import { Tag } from "../ui/Tag";
import { OwnAgentModel, WhatTheySaw, busyWith, type Act } from "./RoomPanel.cards";
import { exposure, shortName, type Guest } from "./RoomPanel.model";

/** A record that needs its person's attention, said on the closed row. */
const trouble = (g: Guest) => g.state === "conflict" || /Some of its records do not count|no responder|not ready|runs no agent/.test(g.stateText);

/** rowLine: the one muted line under a row's name: where it takes part and since when. */
export function rowLine(g: Guest): string {
  const parts = g.parts || [g];
  const scopes = [...new Set(parts.map(p => p.scope || ""))];
  const named = scopes.filter(Boolean);
  const where = named.length > 1 ? named.length + " topics: " + named.join(", ") : named[0] === "Main flow" ? "Main flow" : named.length ? "Topic: " + named[0] : "";
  const since = parts.map(p => p.sinceAt || "").filter(Boolean).sort()[0];
  const head = g.kind === "agent" ? (g.online === false ? "Offline · requests wait" : g.working ? "Working" : "") : "Invited by " + g.invitedBy;
  // One hosted outside the group says so up front; a group member agent
  // brought in by someone else says by whom (your own need not say "you").
  const outside = g.kind === "agent" && parts.some(p => /outside this group/.test(p.stateText)) ? "Runs outside this group" : "";
  const by = g.kind === "agent" && g.member && g.line !== "Invited by you" ? g.line : "";
  return [head, outside, where, by, since && "since " + timeOf(since)].filter(Boolean).join(" · ");
}

/** GuestRow is one agent or guest; g may stand for several topic
 *  participations of the same agent (g.parts, RoomPanel.model byAgent). */
export function GuestRow({ g, t, busy, onAct }: { g: Guest; t: T.DMThread; busy: ReadonlyMap<string, string>; onAct: Act }) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const parts = g.parts || [g];
  const agent = g.kind === "agent";
  const bad = parts.find(trouble);
  const device = agent ? g.where : undefined;
  const name = g.name + (g.kind === "person" && g.hostHere ? " (you)" : "");
  return (
    <li aria-label={g.name + (g.member ? ", member" : ", guest")} data-room-row className="min-w-0">
      <button type="button" aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)}
        className="flex min-h-11 w-full items-center gap-2.5 rounded-xl px-1.5 py-1 text-left hover:bg-sunken">
        {agent
          ? <AgentAvatar seed={g.seed} size={32} guest={!g.member} device={g.device} mood={g.online === false ? "asleep" : g.working ? "working" : "neutral"} />
          : <PersonAvatar name={g.name} seed={g.seed} size={32} guest online={g.online} />}
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-1.5">
            <b className="truncate text-[14.5px] font-bold">{name}</b>
            {device && <span className="shrink-0 truncate text-[14px] text-text-2">· {device === "this computer" ? "This computer" : device}</span>}
            {!g.member && <Tag tone="guest">Guest</Tag>}
          </span>
          <span className={"block truncate text-[14px] leading-tight " + (bad ? "font-semibold text-danger" : "text-muted")}>{bad ? bad.stateText : rowLine(g)}</span>
        </span>
        <IconChevronDown size={16} aria-hidden="true" className={"shrink-0 text-text-2 " + (open ? "rotate-180" : "")} />
      </button>
      <div id={id} hidden={!open}>
        {open && <ul aria-label={"Where " + g.name + " takes part"} className="mb-1.5 ml-[46px] flex flex-col gap-1">
          {agent && <li><OwnAgentModel g={g} t={t} /></li>}
          {[...new Set(parts.filter(p => p.stateText && !trouble(p)).map(p => p.stateText))].map(text =>
            <li key={text} className="px-1 text-[14px] leading-snug text-text-2">{text}</li>)}
          {parts.map(p => <ScopeRow key={p.key} g={p} t={t} busy={busyWith(busy, p)} onAct={onAct} many={parts.length > 1} />)}
          {parts.length > 1 && (g.can.dismiss || g.can.end) && <li>
            <Button size="sm" variant="ghost" disabled={!!busyWith(busy, g)} icon={<IconHandStop size={16} />} onClick={() => onAct(g, "dismiss")}>
              {g.member ? "Remove from all topics" : "Dismiss from all topics"}
            </Button>
          </li>}
        </ul>}
      </div>
    </li>
  );
}

// One participation of a row: its topic, what it was shown, and its own actions.
function ScopeRow({ g, t, busy, onAct, many }: { g: Guest; t: T.DMThread; busy: string; onAct: Act; many: boolean }) {
  const [seeing, setSeeing] = useState(false);
  const dismissing = useStore(useApp(), s => g.kind === "agent" && !!s.agentDismissals?.[g.pid]) || busy === "dismiss";
  const ending = busy === "leave" ? "Leaving…" : dismissing ? g.member ? "Removing…" : "Dismissing…" : "";
  const x = exposure(t, g, timeOf);
  const scope = g.scope || (g.kind === "agent" ? "Whole chat" : "");
  const from = many && scope ? " from " + scope : "";
  const remove = g.member ? "Remove agent" : "Dismiss";
  const saw = (g.hostHere && g.kind === "person" ? "What you saw" : "What " + shortName(g) + " saw") + (many && scope ? " in " + scope : "");
  return (
    <li data-scope className="flex items-center gap-1 rounded-xl bg-sunken py-0.5 pl-2.5 pr-0.5">
      <p className="min-w-0 flex-1 text-[14px] leading-snug">
        {scope && <b className="font-bold">{scope}</b>}{scope && " · "}
        {ending ? <span className="font-semibold text-text-2">{ending}</span>
          : <span className="text-text-2">{x.label}{x.range && " · " + x.range}</span>}
        {g.stateText && trouble(g) && <span className="block font-semibold text-danger">{g.stateText}</span>}
      </p>
      <IconButton label={saw} className="shrink-0" onClick={() => setSeeing(true)}><IconEye size={18} aria-hidden="true" /></IconButton>
      {(g.can.dismiss || g.can.end) && <IconButton label={dismissing ? ending : remove + from} className="shrink-0" disabled={!!busy || dismissing} onClick={() => onAct(g, "dismiss")}><IconHandStop size={18} aria-hidden="true" /></IconButton>}
      {g.can.leave && <IconButton label={busy === "leave" ? ending : "Leave"} className="shrink-0" disabled={!!busy} onClick={() => onAct(g, "leave")}><IconDoorExit size={18} aria-hidden="true" /></IconButton>}
      <WhatTheySaw t={t} g={g} open={seeing} onOpenChange={setSeeing} />
    </li>
  );
}

/** AboutAgents: the explanations every card used to repeat, said once. */
export function AboutAgents() {
  return (
    <details className="mt-3 text-[14px] leading-snug text-text-2" onToggle={e => {
      if (e.currentTarget.open) e.currentTarget.scrollIntoView({ block: "nearest", behavior: "instant" });
    }}>
      <summary className="flex min-h-11 cursor-pointer items-center font-semibold">About agents and guests here</summary>
      <p className="mb-1.5">An agent invited into a topic takes part only in that topic; its owner decides what runs. It can be asked while here.</p>
      <p>Removing an agent or dismissing a guest stops new requests and messages; what was already shared stays with them.</p>
    </details>
  );
}
