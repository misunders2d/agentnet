import { hostNote, pendingGroupInvites } from "./RoomPanel.model";
// The conversation's header (who this is, whether their computer is on,
// Bring in, and the overflow menu) and, on phones, the guest bar: who is
// helping here right now, with Dismiss said in words.
import { useEffect, useState } from "react";
import { Menu } from "@base-ui/react/menu";
import {
  IconChevronLeft, IconDotsVertical, IconUserPlus, IconUsers, IconBell, IconBellOff, IconTrash, IconHandStop, IconFlag,
  IconAlarm, IconPencil, IconDoorExit, IconMessageCheck, IconMessagePause, IconBoltOff, IconBan, IconPlus,
  IconLink, IconExternalLink, IconArrowForwardUp, IconFolder,
} from "@tabler/icons-react";
import type { Api, T } from "../api";
import { useApp } from "../context";
import { useStore } from "../store";
import { deviceKind, deviceOwner, directChatKey, personName, removedDevice, threadRow, reminderOf, timeOf, type DeviceKind } from "../model";
import { AgentAvatar, GroupAvatar, PersonAvatar } from "../ui/Avatar";
import { Button, IconButton } from "../ui/Button";
import { Tag } from "../ui/Tag";
import { Confirm } from "./Message.actions";
import { RemindSheet, latestReceived } from "./Reminders";
import { ReportSheet } from "./Report";
import { BlockConfirm, useBlocked } from "./Block";
import { groupRights, useGroupChange } from "./GroupAdmin";
import { DeviceGrantConfirm, grantSaving, type GrantChange } from "./Trust";
import { useGrantUpdates } from "./AgentsView.grants";
import { agentLabel, eventKind, hostOf, roomTitle, threadAgentName, type Ctx } from "./Message.model";
import { usePortal } from "../owned";
import { ProjectSpaceSheet } from "./Drive";
import { AgentHistoryRecovery } from "./AgentChat";
import { copyText } from './Settings.parts';
import { ConversationLinks } from "./Conversation.links";
import { phoneChip } from "./Conversation.topics";

// ---- who is helping -------------------------------------------------------------------

export interface Helper {
  pid: string;
  who: string;             // the invite sheet's key for them, to bring them back ("p:<person>", "a:<host>#<agent id>")
  name: string;
  agent: boolean;
  member?: boolean;
  seed: string;
  device?: DeviceKind;     // an agent's device badge
  sub: string;             // "since 10:33", "Waiting for your OK", "Waiting for Anna to join"
  active: boolean;         // in the room now; otherwise invited, not a guest yet
  dismiss?: () => Promise<unknown>;
  review: boolean;         // invited, and this person decides
}

/** helpers: agents and people taking part as guests (active or invited), from the server's views. */
export function helpers(ctx: Ctx, run: <R>(fn: (a: Api) => Promise<R>) => Promise<R | undefined>): Helper[] {
  const t = ctx.dm;
  if (!t) return [];
  const joined = (pid: string) => (t.messages || []).find((m) => m.pid === pid && m.event && eventKind(m)?.kind === "joined")?.at;
  const out: Helper[] = [];
  // One entry per agent: its topic invitations are one Pi, not several
  // (owner, 2026-12-01). The entry acts on every participation it stands for.
  const seen = new Map<string, Helper>();
  for (const a of t.agents || []) {
    if (a.state !== "active" && a.state !== "invited") continue;
    const since = joined(a.pid) || a.invited;
    const note = a.state === "invited" && !a.host_here ? hostNote(ctx.overview, a.host.address) : "";
    const key = JSON.stringify([a.host.address, a.agent_id || agentLabel(a, ctx), a.state]);
    const prior = seen.get(key);
    if (prior) {
      const before = prior.dismiss;
      if (a.can_dismiss) prior.dismiss = () => Promise.all([before?.(), run((x) => x.dismissAgent(a.pid))]);
      prior.review ||= a.can_decide;
      continue;
    }
    out.push({
      pid: a.pid, who: "a:" + a.host.address + "#" + (a.agent_id || ""), name: agentLabel(a, ctx), agent: true, member:!!a.member, seed: a.agent_id || a.host.address, device: a.member ? undefined : deviceKind(a.host.address), active: a.state === "active",
      // Only the host's actual acceptance makes it active. An owner's signed
      // invitation already gives consent while that confirmation is in flight.
      sub: a.state === "active" ? "since " + timeOf(since) : note || (a.owner_invited ? a.state_text : a.host_here ? "Waiting for your OK" : "Waiting for " + personName(a.host) + "’s OK"),
      dismiss: a.can_dismiss ? () => run((x) => x.dismissAgent(a.pid)) : undefined, review: a.can_decide,
    });
    seen.set(key, out[out.length - 1]);
  }
  for (const g of t.guests || []) {
    if (g.state !== "active" && g.state !== "invited") continue;
    const since = joined(g.pid) || "";
    out.push({
      pid: g.pid, who: g.host.person ? "p:" + g.host.person : "", name: personName(g.host), agent: false, seed: g.host.person || g.host.address, active: g.state === "active",
      sub: g.state === "active" ? (since ? "since " + timeOf(since) : "here now") : g.host_here ? "You’re invited to help" : "Waiting for " + personName(g.host) + " to join",
      dismiss: g.can_end && !g.host_here ? () => run((x) => x.endGuest(g.pid)) : undefined, review: g.can_decide,
    });
  }
  return out;
}

/** headcount: "2 guests", "1 guest · 1 invited" — someone invited is not a guest yet. */
export function headcount(hs: Helper[]): string {
  const members=hs.filter(h=>h.member&&h.active).length;
  if(members) {
    const rest=hs.filter(h=>!h.member||!h.active);
    return members+(members===1?" agent":" agents")+(rest.length?" · "+headcount(rest):"");
  }
  const here = hs.filter((h) => h.active).length, asked = hs.length - here;
  return [here && here + (here === 1 ? " guest" : " guests"), asked && asked + " invited"].filter(Boolean).join(" · ");
}

/** HelperTag: GUEST while in the room; INVITED (yellow when it waits for you) until then. */
function HelperTag({ h }: { h: Helper }) {
  return h.active ? h.member ? <Tag>Agent</Tag> : <Tag tone="guest">Guest</Tag> : <Tag tone={h.review ? "act" : "muted"}>Invited</Tag>;
}

// ---- presence -------------------------------------------------------------------------

/** presence: the Hub's word on any of these devices, only while its view is current. */
export function presence(addresses: string[], o: T.Overview | null): { online: boolean | null; text: string } {
  const d = o?.directory;
  if (!d || d.status !== "listed") return { online: null, text: "" };
  // Not current: this device's own link to the server is (re)connecting, so nobody's presence is known.
  if (!d.current) return { online: null, text: "Connecting…" };
  const seen = addresses.map((a) => ({ a, p: (d.members || []).find((m) => m.address === a)?.presence })).filter((x) => x.p);
  const on = seen.find((x) => x.p === "connected");
  if (on) return { online: true, text: "Online" }; // a person is online; which device is a detail (design review 2026-12-20)
  if (seen.some((x) => x.p === "reconnecting")) return { online: false, text: "Reconnecting" };
  return seen.length ? { online: false, text: "Offline" } : { online: null, text: "" };
}

// chatTopics: how many topics a whole device chat's delete takes, archived
// ones too (PeerTopics.total counts them; one PeerTopics per chat row).
function chatTopics(key: string, o: T.Overview | null | undefined) {
  const n = (o?.topics || []).filter(c => directChatKey(c.latest) === key).reduce((n, c) => n + c.total, 0)
    || new Set((o?.threads || []).filter(t => directChatKey(t) === key).map(t => t.id)).size;
  return n <= 1 ? "This chat’s one topic is deleted" : "All " + n + " topics of this chat are deleted";
}

// deviceKeeper: who still has the chat afterwards, said only as far as it is
// known (client.DeviceChatKeeper, engine deviceChatKeeper): nobody for
// another current device of yours (it gets the deletion too).
function deviceKeeper(peer: string, o: T.Overview | null | undefined) {
  if (!o || peer === o.me.address || (o.person?.devices || []).some(d => d.address === peer)) return "";
  const gone = removedDevice(peer, o);
  if (gone) return gone.person === o.person?.person ? " Your removed device is not told." : " That removed device keeps its copy.";
  const owner = deviceOwner(peer, o), name = owner && owner.person !== o.person?.person ? personName(owner).trim() : "";
  return name ? " " + name + " keeps their copy." : " That device keeps its copy.";
}

const presenceTitle = "Whether the server sees their AgentNet running now. It doesn’t mean a person is there.";

// ---- header -------------------------------------------------------------------------------

export function Header({ ctx, wide, helpers: hs, canInvite, onContinue }: { ctx: Ctx; wide: boolean; helpers: Helper[]; canInvite: boolean; onContinue?: () => void }) {
  const portal = usePortal();
  const store = useApp();
  const currentTopic=useStore(store,s=>s.drafts[ctx.conv]?.topic||'main');
  const overview = ctx.overview;
  const t = ctx.dm, th = ctx.thread;
  const [del, setDel] = useState(false);
  const [remind, setRemind] = useState<boolean | null>(null);
  const [report, setReport] = useState<boolean | null>(null);
  // A direct chat with another person: Report (and Block) apply to them.
  const dmPeer = t && t.kind !== "group" && t.peer.address && t.peer.person !== overview?.person?.person ? t.peer : undefined;
  const [block, setBlock] = useState(false);
  const blocked = useBlocked(dmPeer?.person);
  const [grant, setGrant] = useState<GrantChange | null>(null);
  const grantSave = useGrantUpdates(), savingWords = th ? Object.entries(grantSave.saving).filter(([k]) => [th.peer, th.question_target, th.task_target].some(p => p && k.startsWith(p + " "))).map(([, c]) => grantSaving[c]).join(" · ") : "";
  const [space, setSpace] = useState(false);
  const rights = groupRights(t, overview);
  const change = useGroupChange(t);
  // "Remind me about this chat": its newest received message (a computer keeps reminders; a browser doesn't).
  const latest = overview?.remind ? latestReceived((t ? t.messages : th?.messages) || []) : null;
  const latestReminder = latest ? reminderOf(overview, latest.id) : undefined;
  // Standing permissions for a device's agent: kept on a computer only.
  const grants = !!th && store.host.platform === "daemon";

  const me = overview?.person;
  let title = "", sub = "", online: boolean | null = null, avatar = null;
  if (t && t.kind === "group") {
    const others = (t.members || []).filter((m) => !(me && m.person === me.person)).map((m) => m.label);
    title = t.title || "Group";
    const n = (t.members || []).length;
    const labels = (t.members || []).some(m => me && m.person === me.person) ? ["you", ...others] : others;
    sub = n + (n === 1 ? " member" : " members") + (labels.length ? " · " + labels.join(", ") : "");
    const pending = pendingGroupInvites(t, overview).length;
    if (pending) sub += " · " + pending + " invited";
    avatar = <GroupAvatar names={others.length ? others : [title]} seed={t.id} size={wide ? 48 : 36} />;
  } else if (t && (t.role === "human_guest" || t.role === "visitor")) {
    title = roomTitle(t);
    // Accepted on this device or on another of yours: you are the guest either way.
    const own = (t.guests || []).filter((g) => g.host_here || !!me?.person && g.host.person === me.person);
    const mine = own.find((g) => g.state === "active") || own.find((g) => g.host_here) || own[0];
    const visitorAgent=t.agents?.find(a=>a.host_here);
    sub = t.role === "visitor" ? (visitorAgent?agentLabel(visitorAgent,ctx):"Shared agent")+" view · only what was shared"
      : mine?.state === "active" ? "You’re a guest here" : mine?.state === "invited" ? "You’re invited as a guest" : "You were a guest here";
    const names = (t.members || []).map((p) => personName(p));
    avatar = <GroupAvatar names={names.length ? names : [title]} seed={t.id} size={wide ? 48 : 36} />;
  } else if (t) {
    title = personName(t.peer);
    const p = presence([t.peer.address, ...(t.peer.devices || []).map((d) => d.address)], overview);
    online = p.online;
    sub = p.text;
    avatar = <PersonAvatar name={title} seed={t.peer.person || t.peer.address} size={wide ? 48 : 36} online={online} />;
  } else if (th) {
    // An agent only where one runs (model.threadRow): your phone is you, Vitalii's phone is Vitalii.
    const row = threadRow(th.peer, overview, ctx.names,th.topic);
    title = row.title;
    const p = presence([th.peer], overview);
    online = p.online;
    sub = [row.subtitle, p.text.replace(/ · .*$/, "")].filter(Boolean).join(" · ");
    avatar = row.kind === "agent"
      ? <AgentAvatar seed={row.seed} size={wide ? 48 : 36} device={deviceKind(row.local ? overview?.me.address : th.peer)} mood={online === false && !row.local ? "asleep" : "neutral"} />
      : <PersonAvatar name={row.title} seed={row.seed} size={wide ? 48 : 36} online={online} />;
  }

  const notify = overview?.notify;
  const muteChange = useStore(store, s => t ? s.muteChanges[t.id] : undefined);
  const muted = !!t && !!notify && (muteChange ? muteChange.enabled : (notify.mutes || []).includes(t.id));
  // Shown in the header while the menu is closed: pending, then the state.
  const muteWords = !t || !notify?.available ? "" : muteChange ? muteChange.enabled ? "Muting…" : "Unmuting…" : muted ? "Muted" : "";
  // A device chat's row holds every topic with that peer: "Delete chat"
  // removes all of them. One topic is never deleted, only archived or marked
  // done (owner, 2026-11-27; docs/DECISIONS.md).
  const chatKey = th ? directChatKey(th.topic || { peer: th.peer }) : "";
  const remove = () => void (t ? store.deleteChat(t.id, { conv: t.id })
    : store.deleteChat(th!.topic?.id || ctx.conv, { peer: th!.peer, thread: th!.topic?.id || ctx.conv, chat: true }, chatKey));

  const item = "flex min-h-11 cursor-pointer items-center gap-3 rounded-xl px-3 text-[15px] font-medium outline-none data-[highlighted]:bg-sunken";
  const copyLink=async(topic:string)=>{
    try {
      const value=store.host.linkTo!(t?{conv:t.id,topic}:{thread:th!.id});
      const ok=await copyText(value,store.host.android);store.toast(ok?'Link copied':'Couldn’t copy here',ok?'ok':'error');
    }catch(e){store.toast(e instanceof Error?e.message:'Could not create this link');}
  };
  return (
    <><header data-part="conversation-head" className={"flex shrink-0 items-center border-b-[1.5px] border-outline bg-surface " + (wide ? "h-[76px] gap-2 px-5" : "min-h-14 gap-1 px-1")}>
      {/* A phone's app bar (Telegram Android: 56dp, an arrow back, icon
          actions, the rest in the overflow menu) never pushes an action off
          screen: the title gives way and truncates. */}
      {!wide && (
        <button type="button" onClick={() => store.close()} aria-label={store.returningToReview ? "Back to Requests" : "Back to chats"} title={store.returningToReview ? "Back to Requests" : "Back to chats"}
          className="grid size-11 shrink-0 place-items-center rounded-full hover:bg-sunken">
          <IconChevronLeft size={26} stroke={2.2} />
        </button>
      )}
      <button type="button" onClick={t ? () => store.setPanel(true) : undefined} disabled={!t}
        className={"flex flex-1 items-center rounded-2xl py-1 pr-2 text-left " + (wide ? "min-w-[min(220px,40%)] gap-3" : "min-w-0 gap-2.5") + " enabled:hover:bg-sunken/60 disabled:cursor-default"}
        aria-label={t ? title + ". Who’s in this chat" : undefined}>
        {avatar}
        <span className="min-w-0">
          <span className={"block truncate font-display font-bold leading-tight " + (wide ? "text-[22px]" : "text-[18px]")}>{title || " "}</span>
          {(sub || muteWords || savingWords) && (
            <span className="flex items-center gap-1.5 truncate text-[14px] text-text-2" title={online != null ? presenceTitle : undefined}>
              {muteWords && <span data-mute={muteChange ? "pending" : "muted"} className="flex shrink-0 items-center gap-1"><IconBellOff size={14} aria-hidden="true" />{muteWords}</span>}
              {savingWords && <span data-grant="pending" className="truncate">{savingWords}</span>}
              {sub && !savingWords && <span className="truncate">{sub}</span>}
            </span>
          )}
        </span>
      </button>

      {wide && hs.length > 0 && <GuestChips helpers={hs} />}
      {t && <ConversationLinks key={t.id} thread={t} topic={currentTopic} />}

      {canInvite && (wide
        ? <Button variant="outline" icon={<IconUserPlus size={20} />} onClick={() => store.openInvite(ctx.conv)} className="shrink-0">Bring in</Button>
        : <IconButton label="Bring someone in" onClick={() => store.openInvite(ctx.conv)} className="shrink-0 bg-surface stroke"><IconUserPlus size={21} /></IconButton>)}

      <Menu.Root modal={false}>
        <Menu.Trigger aria-label="More" title="More" className="grid size-11 shrink-0 place-items-center rounded-full hover:bg-sunken data-[popup-open]:bg-sunken">
          <IconDotsVertical size={22} />
        </Menu.Trigger>
        <Menu.Portal container={portal}>
          <Menu.Positioner side="bottom" align="end" sideOffset={6} collisionPadding={12} className="z-[70]">
            <Menu.Popup className="max-h-[var(--available-height,calc(100dvh_-_24px))] overflow-y-auto overscroll-contain min-w-60 rounded-2xl bg-surface p-1.5 text-ink outline-none stroke shadow-pop transition-[opacity,scale] duration-150 data-[ending-style]:opacity-0 motion-reduce:transition-opacity">
              {t && <Menu.Item className={item} onClick={() => store.setPanel(true)}><IconUsers size={20} />In this chat</Menu.Item>}
              {/* The topics bar is hidden while there is only the main topic (owner, 2026-12-20). */}
              {t && !(t.topics?.length) && !t.frozen && t.role !== "former_member" && <Menu.Item className={item} onClick={() => store.setDraft(t.id, { ...store.draft(t.id), newTopic: true, replyTo: undefined })}><IconPlus size={20} />New topic</Menu.Item>}
              {store.host.linkTo && <>
                <Menu.Item className={item} onClick={()=>void copyLink('main')}><IconLink size={20} />Copy chat link</Menu.Item>
                {t && <Menu.Item className={item} onClick={()=>void copyLink(currentTopic)}><IconLink size={20} />Copy topic link</Menu.Item>}
              </>}
              {store.host.openLink && <Menu.Item className={item} onClick={()=>{const value=window.prompt('Paste an AgentNet link');if(value)void store.host.openLink!(value).catch(()=>{});}}><IconExternalLink size={20} />Open link…</Menu.Item>}
              {onContinue && <Menu.Item className={item} onClick={onContinue}><IconArrowForwardUp size={20} />Continue topic elsewhere…</Menu.Item>}
              {t?.peer.person && <Menu.Item className={item} onClick={() => setSpace(true)}><IconFolder size={20} />Project space</Menu.Item>}
              {t && notify?.available && (
                <Menu.Item className={item} onClick={() => void store.setMuted(t.id, !muted)}>
                  {muted ? <IconBell size={20} /> : <IconBellOff size={20} />}{muted ? "Turn notifications on" : "Mute notifications"}
                </Menu.Item>
              )}
              {latest && (
                <Menu.Item className={item} onClick={() => setRemind(true)}><IconAlarm size={20} />{latestReminder ? "Change reminder…" : "Remind me about this chat…"}</Menu.Item>
              )}
              {rights.admin && !rights.builtIn && <Menu.Item className={item} onClick={() => change.pick("rename")}><IconPencil size={20} />Rename group…</Menu.Item>}
              {grants && th && (th.approved
                ? <Menu.Item className={item} onClick={() => setGrant("unapprove")}><IconMessagePause size={20} />Stop answering their questions automatically…</Menu.Item>
                : <Menu.Item className={item} onClick={() => setGrant("approve")}><IconMessageCheck size={20} />Answer their questions automatically…</Menu.Item>)}
              {grants && th?.task_grant && <Menu.Item className={item} onClick={() => setGrant("revoke_tasks")}><IconBoltOff size={20} />Stop running their tasks without asking…</Menu.Item>}
              {(t || th) && <Menu.Separator className="mx-2 my-1 h-px bg-hairline" />}
              {dmPeer && <Menu.Item className={item + " text-danger"} onClick={() => setReport(true)}><IconFlag size={20} />Report {personName(dmPeer)}…</Menu.Item>}
              {dmPeer?.person && overview?.block && (blocked
                ? <Menu.Item className={item} onClick={() => void store.setBlocked(dmPeer.person!, false, personName(dmPeer))}><IconBan size={20} />Unblock {personName(dmPeer)}</Menu.Item>
                : <Menu.Item className={item + " text-danger"} onClick={() => setBlock(true)}><IconBan size={20} />Block {personName(dmPeer)}…</Menu.Item>)}
              {rights.member && !rights.builtIn && <Menu.Item className={item + " text-danger"} onClick={() => change.pick("leave")}><IconDoorExit size={20} />Leave group…</Menu.Item>}
              {th && <Menu.Item className={item + " text-danger"} onClick={() => setDel(true)}><IconTrash size={20} />Delete chat…</Menu.Item>}
              {t && <Menu.Item className={item + " text-danger"} onClick={() => setDel(true)}><IconTrash size={20} />Delete conversation…</Menu.Item>}
            </Menu.Popup>
          </Menu.Positioner>
        </Menu.Portal>
      </Menu.Root>

      {change.sheet}
      {t?.peer.person && <ProjectSpaceSheet conv={t.id} open={space} onOpenChange={setSpace} />}
      {dmPeer?.person && <BlockConfirm person={dmPeer.person} name={personName(dmPeer)} open={block} onOpenChange={setBlock} />}
      {report !== null && dmPeer && <ReportSheet open={report} onOpenChange={setReport} subject={{ name: personName(dmPeer), address: dmPeer.address, person: dmPeer.person }} />}
      {remind !== null && latest && <RemindSheet open={remind} onOpenChange={setRemind} m={latest} r={latestReminder} />}
      {grants && th && <DeviceGrantConfirm change={grant} onClose={() => setGrant(null)} onSave={grantSave.save} peer={grant === "revoke_tasks" ? (th.task_target || th.peer) : grant === "unapprove" ? (th.question_target || th.peer) : th.peer} thread={th} />}
      <Confirm open={del} onOpenChange={o => { if (!o) setDel(false); }} ok="Delete" onOk={remove}
        title={th ? "Delete this whole chat from your devices?" : "Delete this conversation from your devices?"}>
        {th ? <p>{chatTopics(chatKey, overview)} here and, once they connect and update, on your other linked devices.{deviceKeeper(th.peer, overview)} A new message starts the chat again.</p> : <>
          <p>The messages go from this device and, once they connect, from your other linked devices.</p>
          <p>Everyone else keeps their copies. Anything already running finishes first. Members and guests stay as they are; a new message brings the chat back.</p>
        </>}
      </Confirm>
    </header>
    {th&&overview&&<AgentHistoryRecovery thread={th} overview={overview}/>}
    {/* The last reported model lives in "In this chat" (the agent's row), Agents and the composer's recipients, not in this header (MEL-924). */}
    </>
  );
}

// GuestChips: a summary of who is helping, for the desktop header while the
// "In this chat" panel is closed; the panel is where guests are managed. It
// opens on its own when someone is helping, so the chips hide while it shows.
function GuestChips({ helpers: hs }: { helpers: Helper[] }) {
  const store = useApp();
  const panel = useStore(store, (s) => s.panel);
  if (panel) return null;
  const one = hs.length === 1 ? hs[0] : null;
  return (
    <button type="button" onClick={() => store.setPanel(true)} title={hs.map((h) => h.name + (h.active ? "" : " (invited)")).join(", ") + " · open “In this chat”"}
      className="flex h-11 min-w-0 shrink items-center rounded-full px-1 hover:bg-sunken [body:has(aside[aria-label='In_this_chat'])_&]:hidden">
      <span className="inline-flex h-9 min-w-0 items-center gap-1.5 rounded-full border-[1.5px] border-dashed border-guest bg-guest-bg pl-1 pr-2 text-[14px] font-bold text-ink">
        <span className="flex shrink-0 -space-x-1.5">
          {hs.slice(0, 3).map((h) => <span key={h.pid} className="rounded-full ring-2 ring-guest-bg">{h.agent ? <AgentAvatar seed={h.seed} size={24} /> : <PersonAvatar name={h.name} seed={h.seed} size={24} />}</span>)}
        </span>
        <span className="min-w-0 truncate">{one ? one.name : headcount(hs)}</span>
        {one && <HelperTag h={one} />}
      </span>
    </button>
  );
}

// ---- the phone guest bar ----------------------------------------------------------------------

// Drawn 36px tall in its strip, pressed at 44 (phoneChip).
const barButton = phoneChip + "ml-auto !min-h-9";

export function GuestBar({ thread, helpers: hs, onDismissed }: { thread: T.DMThread; helpers: Helper[]; onDismissed: (h: Helper) => void }) {
  const store = useApp();
  const [pending, setPending] = useState<Helper | null>(null);
  useEffect(() => {
    if (!pending || !store.isActive() || store.get().open?.id !== thread.id || store.get().pending) return;
    const current = (pending.agent ? thread.agents : thread.guests)?.find(p => p.pid === pending.pid);
    if (current?.state === "active" || current?.state === "invited") return;
    setPending(null);
    if (current?.state === "dismissed") onDismissed(pending);
  }, [thread, pending, onDismissed]);
  if (!hs.length) return null;
  if (hs.length > 1) {
    return (
      <div className="flex min-h-12 shrink-0 flex-wrap items-center gap-x-2.5 border-b-[1.5px] border-outline bg-guest-bg py-0.5 pl-3 pr-2">
        <span className="flex shrink-0 -space-x-2" aria-hidden="true">
          {hs.slice(0, 3).map((h) => <span key={h.pid} className="rounded-full ring-2 ring-guest-bg">{h.agent ? <AgentAvatar seed={h.seed} size={28} /> : <PersonAvatar name={h.name} seed={h.seed} size={28} />}</span>)}
        </span>
        <p className="min-w-20 flex-1 truncate text-[14px]"><b className="font-bold">{headcount(hs)}</b><span className="text-text-2"> · {hs.map((h) => h.name).join(", ")}</span></p>
        <Button size="sm" variant="outline" className={barButton} onClick={() => store.setPanel(true)}>Manage</Button>
      </div>
    );
  }
  const h = hs[0];
  const dismiss = async () => {
    if (!h.dismiss || pending) return;
    const selected = store.get().open;
    if (!store.isActive() || selected?.kind !== "dm" || selected.id !== thread.id) return;
    setPending(h);
    const r = await h.dismiss();
    if (r === undefined || (store.get().open === selected && !await store.refreshOpen())) {
      setPending(current => current === h ? null : current);
    }
  };
  return (
    <div className="flex min-h-12 shrink-0 flex-wrap items-center gap-x-2.5 border-b-[1.5px] border-outline bg-guest-bg py-0.5 pl-3 pr-2">
      {h.agent ? <AgentAvatar seed={h.seed} size={28} guest={!h.member} device={h.device} mood={h.active ? "neutral" : "waiting"} /> : <PersonAvatar name={h.name} seed={h.seed} size={28} guest />}
      {/* Large system text: the name keeps room and the button wraps under it. */}
      <span className="min-w-20 flex-1 leading-tight">
        <span className="flex items-center gap-1.5"><b className="truncate text-[14px] font-bold">{h.name}</b><HelperTag h={h} /></span>
        <span className={"block truncate text-[14px] " + (!h.active && h.review ? "font-semibold text-approval-ink" : "text-text-2")}>{h.sub}</span>
      </span>
      {h.review ? <Button size="sm" variant="act" className={barButton} onClick={() => store.setPanel(true)}>Review</Button>
        : h.dismiss && (
          <Button size="sm" variant="outline" className={barButton} icon={<IconHandStop size={18} />} disabled={!!pending} onClick={dismiss}
            title="Stops new messages. What was already shared stays with them.">{pending ? "Dismissing…" : h.member ? "Remove agent" : "Dismiss"}</Button>
        )}
    </div>
  );
}
