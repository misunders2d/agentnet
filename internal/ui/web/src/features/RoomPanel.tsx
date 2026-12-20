// "In this chat": who is here (members), who is helping (guests: people and
// agents, each with exactly what they were shown), who is invited, which
// requests wait for an owner's OK, and who has left. Every button comes from
// the server's can_* flags; dismissing stops what is new, never what was shared.
import { useEffect, useId, useRef, useState, type ReactElement } from "react";
import { IconChevronDown, IconLock, IconUserPlus, IconX } from "@tabler/icons-react";
import { errorText, type T } from "../api";
import { useAgentNames, useApp, useWide } from "../context";
import { useStore, type Store } from "../store";
import { PersonAvatar } from "../ui/Avatar";
import { Button, IconButton } from "../ui/Button";
import { Sheet } from "../ui/Sheet";
import { Tag } from "../ui/Tag";
import { PastRow, PendingCard, WaitingRow, busyWith, type Act } from "./RoomPanel.cards";
import { AboutAgents, GuestRow } from "./RoomPanel.rows";
import { agentRejoinState, callName, canBringIn, room, shareable, type Guest, type GroupInvite } from "./RoomPanel.model";
import { BringBackSnack, type Snack } from "./RoomPanel.snack";
import { GroupChanges, GroupFooter, MemberMenu, groupRights, useGroupChange } from "./GroupAdmin";

/** RoomPanel is the desktop side panel, opened explicitly from the chat. */
export function RoomPanel() {
  const store = useApp();
  const wide = useWide();
  const roomy = useMedia("(min-width: 1280px)");
  const open = useStore(store, (s) => s.open);
  const t = useStore(store, (s) => s.dm);
  const panel = useStore(store, (s) => s.panel);
  const [snack, setSnack] = useState<Snack | null>(null);
  const current = wide && open?.kind === "dm" && t?.id === open.id ? t : null;
  const shown = !!current && panel;
  const close = () => store.setPanel(false);
  useEffect(() => setSnack(null), [current?.id]); // a snackbar belongs to its conversation

  useEffect(() => {
    if (!shown || roomy) return;
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") close(); };
    addEventListener("keydown", esc);
    return () => removeEventListener("keydown", esc);
  });

  if (!shown || !current) return null;

  return (
    <>
      {!roomy && <div aria-hidden="true" onClick={close} className="fade-in fixed inset-0 z-30 bg-scrim/30" />}
      <aside aria-label="In this chat"
        className={"fade-in flex w-[360px] shrink-0 flex-col border-l-[1.5px] border-outline bg-surface " + (roomy ? "h-full" : "fixed inset-y-0 right-0 z-40 shadow-pop")}>
        <header className="flex h-16 shrink-0 items-center justify-between gap-3 border-b-[1.5px] border-outline px-5">
          <h2 className="font-display text-[20px] font-extrabold tracking-tight">In this chat</h2>
          <IconButton label="Close panel" onClick={close} className="stroke bg-surface"><IconX size={18} /></IconButton>
        </header>
        <div className="min-h-0 flex-1 overflow-y-auto px-5 pb-5">
          <RoomBody key={current.id} t={current} onDismissed={(s) => { store.setPanel(true); setSnack(s); }} />
          {snack && <BringBackSnack key={snack.id} snack={snack} onClose={() => setSnack(null)}
            onBringBack={agentRejoinState(current, snack.pid) ? undefined : () => { setSnack(null); bringIn(store, current, true, snack.who, undefined, snack.pid); }} />}
        </div>
      </aside>
    </>
  );
}

/** RoomSheet is the same room on phones, opened from the conversation's "In this chat". */
export function RoomSheet() {
  const store = useApp();
  const wide = useWide();
  const open = useStore(store, (s) => s.open);
  const t = useStore(store, (s) => s.dm);
  const o = useStore(store, (s) => s.overview);
  const panel = useStore(store, (s) => s.panel);
  const [snack, setSnack] = useState<Snack | null>(null);
  const current = !wide && open?.kind === "dm" && t?.id === open.id ? t : null;
  // After a dismissal the sheet stays open with the snackbar at its foot, so
  // nothing covers the conversation and its new "left" divider.
  return (
    <Sheet open={panel && !!current} onOpenChange={(v) => { if (!v) { store.setPanel(false); setSnack(null); } }} title="In this chat">
      {current && <RoomBody key={current.id} t={current} onDismissed={setSnack} />}
      {snack && current && <BringBackSnack key={snack.id} snack={snack} onClose={() => setSnack(null)}
        onBringBack={agentRejoinState(current, snack.pid) ? undefined : () => { setSnack(null); bringIn(store, current, false, snack.who, undefined, snack.pid); }} />}
    </Sheet>
  );
}

/** bringIn opens "Bring someone in" for t; for "Bring back", with that person
 *  or agent chosen and what was said since they left already selected. */
export async function bringIn(store: Store, t: T.DMThread, wide: boolean, who?: string, since?: string, pid?: string, showPicker = false) {
  const preset = who ? { who, label: "Since they left" } : undefined;
  const openPicker = (chat: T.DMThread) => {
    const later = since ? shareable(chat).filter((m) => m.at > since).map((m) => m.id) : [];
    if (!wide) store.setPanel(false);
    store.openInvite(chat.id, later.length ? later : undefined, preset);
  };
  if (!pid) { openPicker(t); return; }

  const { open, tab, pending, invite } = store.get();
  if (!store.isActive() || pending || open?.kind !== "dm" || open.id !== t.id || (showPicker && invite)) return;
  // Show the destination at once. Its picker stays inert until the exact
  // participation is checked and any preselected history is known.
  if (showPicker && preset) store.openInvite(t.id, undefined, { ...preset, checking: true });
  const preview = showPicker && preset ? store.get().invite : null;
  const current = () => store.isActive() && store.get().open === open && !store.get().pending && store.get().tab === tab &&
    (!preview || store.get().invite === preview);
  try {
    const latest = await store.api.dm(t.id);
    if (!current()) return;
    const state = agentRejoinState(latest, pid);
    if (state) {
      if (preview) store.closeInvite();
      store.toast(state, "ok");
      await store.refetch();
      return;
    }
    openPicker(latest);
  } catch (e) {
    if (current()) store.toast(errorText(e), "error");
  } finally {
    if (preview && store.get().invite === preview) store.closeInvite();
  }
}

function GroupInviteCard({ invite: i }: { invite: GroupInvite }) {
  const store = useApp();
  const [action, setAction] = useState<"cancel" | "refresh" | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const run = async () => {
    if (!action || busy) return;
    setBusy(true); setError("");
    try {
      if (action === "cancel") await store.api.cancelGroup(i.id);
      else await store.api.refreshGroup(i.id);
      store.toast(action === "cancel" ? "Invitation retracted. Their device updates when it connects." : "Fresh invitation sent. They need to accept it again.", "ok");
      setAction(null);
      await store.refetch();
    } catch (e) { setError(errorText(e)); }
    finally { setBusy(false); }
  };
  return <li className="min-w-0 rounded-2xl stroke bg-sunken p-3">
    <div className="flex items-center gap-3"><PersonAvatar name={i.name} seed={i.target} size={36} />
      <div className="min-w-0 flex-1"><p className="break-words font-bold">{i.name}</p>
        <p className="text-[14px] text-text-2">{i.state === "accepted" ? "Accepted · waiting to join" : i.state === "pending" ? "Invited as a member · waiting for them to accept" : "Invitation needs refreshing"}</p>
        {i.state === "accepted" && i.error && <p className="text-[14px] text-approval-ink [overflow-wrap:anywhere]" data-publish-error>Not added yet: {i.error} It is tried again.</p>}
      </div>
    </div>
    {(i.canCancel || i.canRefresh) && <div className="mt-2 flex flex-wrap gap-2">
      {i.canCancel && <Button size="sm" variant="outline" onClick={() => { setAction("cancel"); setError(""); }}>Retract invitation</Button>}
      {i.canRefresh && <Button size="sm" variant="ghost" onClick={() => { setAction("refresh"); setError(""); }}>Refresh invitation</Button>}
    </div>}
    <Sheet open={!!action} onOpenChange={v => { if (!v && !busy) setAction(null); }}
      title={(action === "cancel" ? "Retract invitation for " : "Send a fresh invitation to ") + i.name + "?"}
      footer={<Button variant="act" disabled={busy} onClick={() => void run()}>{busy ? "Saving…" : action === "cancel" ? "Retract invitation" : "Send fresh invitation"}</Button>}>
      <p>{action === "cancel" ? "This invitation will no longer let them join. Their device learns about the cancellation when it connects. Existing members stay in the group." : "The old invitation is replaced with the group’s current details and the same selected history. They must review and accept the fresh invitation."}</p>
      {error && <p role="alert" className="mt-3 text-danger">{error}</p>}
    </Sheet>
  </li>;
}

// The chat and optional room panel use the same exact participation action.
function useRoomAction(conv: string, onDismissed?: (s: Snack) => void, sheet?: { current: HTMLDivElement | null }) {
  const [errors, setErrors] = useState<Record<string, string>>({});
  const store = useApp();
  const [busy, setBusy] = useState(() => new Map<string, string>());
  const pending = useRef(busy);
  // act runs one decision or dismissal; the change stream then redraws the room.
  const act: Act = async (g, what) => {
    const selected = store.get().open;
    if (!store.isActive() || selected?.kind !== "dm" || selected.id !== conv || store.get().pending) return;
    // The phone sheet makes the app's toasts inert. If the reader left
    // this room while the request ran, fall back to the usual notice.
    if (sheet && errors[g.key]) setErrors(old => { const next = { ...old }; delete next[g.key]; return next; });
    const showError = sheet ? (message: string) => {
      if (!sheet.current?.isConnected || !store.get().panel || store.get().open !== selected) return false;
      setErrors(old => ({ ...old, [g.key]: message }));
      return true;
    } : undefined;
    // An agent's dismissal waits on its own control (store agentDismissals),
    // never on the room: the next one can go at once, as tdesktop's
    // kickParticipant. Its notice still waits for the refreshed room.
    if (g.kind === "agent" && (what === "dismiss" || what === "cancel")) {
      const current = () => store.isActive() && store.get().open === selected && !store.get().pending;
      // One row may stand for several topic invitations of the same agent: end them all.
      // Filter only grouped rows: a plain Guest may carry no `can` (action refresh fixture).
      const parts = g.parts ? g.parts.filter((p) => p.can.dismiss) : [g];
      const ok = await store.run(() => Promise.all((parts.length ? parts : [g]).map((p) => store.api.dismissAgent(p.pid))), what === "cancel" ? "Invitation cancelled" : undefined, undefined, showError);
      if (ok === undefined || !current() || !await store.refreshOpen()) return;
      if (what === "dismiss" && current()) onDismissed?.({ name: g.name, kind: g.kind, who: g.who, pid: g.pid, id: Date.now() });
      return;
    }
    // Keep the duplicate guard through this participant's refresh. A different
    // invitation may become actionable before the first read finishes.
    if (pending.current.has(g.key)) return;
    pending.current = new Map(pending.current).set(g.key, what);
    setBusy(pending.current);
    const current = () => store.isActive() && store.get().open === selected && !store.get().pending;
    const api = store.api;
    const name = callName(g.name);
    // Your own agent on another of your devices: the decision is sent there (MEL-864).
    const remote = g.kind === "agent" && !g.hostHere;
    const deciding = g.parts ? g.parts.filter((p) => p.can.decide) : [g];
    const decide = (yes: boolean) => g.kind === "agent"
      ? Promise.all((deciding.length ? deciding : [g]).map((p) => api.decideAgent(p.pid, yes)))
      : api.decideGuest(g.pid, yes);
    try {
      const ok = await store.run<unknown>(
        () => what === "accept" ? decide(true)
          : what === "decline" ? decide(false)
          : g.kind === "agent" ? api.dismissAgent(g.pid) : api.endGuest(g.pid),
        what === "accept" ? (g.kind === "agent" ? (remote ? "Sent to your other device. " + cap(name) + " joins once that device confirms" : cap(name) + " joined — it sees only what was shared with it") : "You joined — you’ll see new messages while you’re here")
          : what === "decline" ? (remote ? "Sent to your other device. It declines there" : "Declined. Nothing was shared.") : what === "cancel" ? "Invitation cancelled" : what === "leave" ? "You left. What you saw stays with you." : undefined,
        undefined, showError,
      );
      if (ok !== undefined && current() && !await store.refreshOpen()) return;
      if (ok && current() && what === "dismiss") onDismissed?.({ name: g.name, kind: g.kind, who: g.who, pid: g.kind === "agent" ? g.pid : undefined, id: Date.now() });
    } finally {
      pending.current = new Map(pending.current);
      pending.current.delete(g.key);
      setBusy(pending.current);
    }
  };

  return { busy, act, errors };
}

/** Decisions stay in the conversation even when its room panel is closed. */
export function PendingInvitations({ t }: { t: T.DMThread }) {
  const store = useApp();
  const o = useStore(store, s => s.overview);
  const names = useAgentNames();
  const { busy, act } = useRoomAction(t.id);
  const hasDecision = t.agents?.some(g => g.can_decide) || t.guests?.some(g => g.can_decide);
  const invited = hasDecision ? room(t, o, names).invited.filter(g => g.can.decide) : [];
  if (!invited.length) return null;
  return (
    <section aria-label="Invitations waiting for you" className="flex max-h-[45vh] shrink-0 flex-col gap-2 overflow-y-auto border-b border-outline/25 bg-canvas p-3">
      {invited.map(g => <PendingCard key={g.key} g={g} t={t} busy={busyWith(busy, g)} onAct={act} />)}
    </section>
  );
}

function RoomBody({ t, onDismissed }: { t: T.DMThread; onDismissed: (s: Snack) => void }) {
  const store = useApp();
  const wide = useWide();
  const o = useStore(store, (s) => s.overview);
  const names = useAgentNames();
  const r = room(t, o, names);
  const body = useRef<HTMLDivElement>(null);
  const { busy, act, errors } = useRoomAction(t.id, onDismissed, wide ? undefined : body);

  // Different dismissals may finish out of order. A synced departure
  // removes only its own refusal, even if a late request then fails.
  const failed = Object.keys(errors).length ? [...r.guests, ...r.invited].filter(g => errors[g.key]) : [];
  const currentTopic = useStore(store, (s) => s.drafts[t.id]?.topic || "");
  const invitable = canBringIn(t, currentTopic);
  const rights = groupRights(t, o);
  const change = useGroupChange(t);
  const pendingChange = useStore(store, s => s.groupChanges?.[t.id]);
  const pendingMember = pendingChange && !pendingChange.error ? pendingChange.change : null;
  const [diagnostics, setDiagnostics] = useState(false);
  const unresolved = [...(t.agents || []), ...(t.guests || [])].filter(p => p.state === "pending");
  const memberOf = (person?: string) => (person ? (t.members || []).find((x) => x.person === person) : undefined);
  const pastPeople = r.past.filter(g => g.kind === "person");
  const pastAgents = r.past.filter(g => g.kind === "agent");
  const pastRow = (g: Guest) => {
    const agent = g.kind === "agent";
    const returnState = agent ? agentRejoinState(t, g.pid) : "";
    const canReturn = invitable && (agent ? !!o?.agents && !returnState : t.kind !== "group" && !g.hostHere);
    return <PastRow key={g.key} g={g} returnState={returnState}
      onBringBack={canReturn ? () => bringIn(store, t, wide, g.who, g.joined ? g.endedAt : undefined, agent ? g.pid : undefined, agent) : undefined} />;
  };
  return (
    <div ref={body} className="relative flex flex-col pb-2">
      {failed.length > 0 && <div role="alert" className="sticky top-0 z-10 max-h-[25dvh] overflow-y-auto bg-surface py-2 text-sm font-semibold text-danger">
        {failed.map(g => <p key={g.key}>{g.name} · {errors[g.key]}</p>)}
      </div>}
      <GroupChanges conv={t.id} />
      <Label n={r.members.length}>Members</Label>
      <ul className="flex flex-col">
        {r.members.map((m) => (
          <li key={m.key} className="flex min-h-12 items-center gap-3 py-1">
            {pendingMember?.action === "remove" && pendingMember.person === m.person ? <p role="status" className="text-sm text-muted">{m.name} · Removal pending</p> : <>
            <PersonAvatar name={m.name} seed={m.seed} size={36} online={m.online} />
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5"><b className="truncate text-[15px] font-bold">{m.name}{m.me && " (you)"}</b>{pendingMember && pendingMember.person === m.person && ["promote", "demote"].includes(pendingMember.action) ? <Tag>{pendingMember.action === "promote" ? "Admin pending" : "Member role pending"}</Tag> : m.admin && <Tag>Admin</Tag>}</div>
              {m.email && <div className="truncate text-sm text-muted">{m.email} · verified by this workspace</div>}
              {(m.note || m.online != null) && <div className="truncate text-[14px] font-semibold text-text-2">{m.note || (m.online ? "Online" : "Offline")}</div>}
            </div>
            {rights.admin && (!pendingChange || pendingChange.error) && memberOf(m.person) && <MemberMenu t={t} member={memberOf(m.person)!} me={m.me} onPick={change.pick} />}
            </>}
          </li>
        ))}
      </ul>
      {t.kind === "group" && t.frozen && <p className="mt-1 text-[14px] text-muted">The last members this computer could confirm.</p>}
      {rights.member && (!pendingChange || pendingChange.error) && <GroupFooter admin={rights.admin} builtIn={rights.builtIn} noAdmin={!!t.no_admin} onPick={(a) => change.pick(a)} />}
      {change.sheet}

      {r.guests.some(g => g.member) && <><Label n={r.guests.filter(g => g.member).length}>Agents</Label><ul aria-label="Agents" className="flex flex-col">{r.guests.filter(g => g.member).map(g => <GuestRow key={g.key} g={g} t={t} busy={busy} onAct={act} />)}</ul></>}
      <Label n={r.guests.filter(g => !g.member).length}>Guests</Label>
      {r.guests.length > 0 ? (
        <ul aria-label="Guests" className="flex flex-col">{r.guests.filter(g => !g.member).map((g) => <GuestRow key={g.key} g={g} t={t} busy={busy} onAct={act} />)}</ul>
      ) : (
        <div className="rounded-2xl border-2 border-dashed border-hairline px-4 py-3.5 text-[14px] text-text-2">
          No one is helping here right now.{invitable && " Bring in a person or an agent — they see only what you share."}
        </div>
      )}
      {invitable && (
        <Button size="sm" variant="outline" className="mt-2.5 self-start" icon={<IconUserPlus size={18} />} onClick={() => bringIn(store, t, wide)}>Bring someone in</Button>
      )}

      {r.groupInvites.length > 0 && <>
        <Label n={r.groupInvites.length}>Invited people</Label>
        <ul aria-label="Invited people" className="space-y-2">{r.groupInvites.map(i => <GroupInviteCard key={i.id} invite={i} />)}</ul>
      </>}

      {r.invited.length > 0 && <>
        <Label n={r.invited.length}>Invited</Label>
        <div className="flex flex-col gap-2">{r.invited.map((g) => <PendingCard key={g.key} g={g} t={t} busy={busyWith(busy, g)} onAct={act} />)}</div>
      </>}

      {r.waiting.length > 0 && <>
        <Label n={r.waiting.length}>Waiting on an OK</Label>
        <div className="flex flex-col gap-2">{r.waiting.map((w) => <WaitingRow key={w.id} w={w} onShow={() => { void store.open({ kind: "dm", id: t.id, focus: w.id }); if (!wide) store.setPanel(false); }} />)}</div>
      </>}

      {pastPeople.length > 0 && <>
        <Label>Past guests</Label>
        <ul className="flex flex-col">{pastPeople.map(pastRow)}</ul>
      </>}
      {pastAgents.length > 0 && <PastAgents latest={pastAgents} earlier={r.earlierAgents} renderRow={pastRow} />}

      <p className="mt-5 flex gap-2 border-t-2 border-dashed border-hairline pt-3 text-[14px] font-semibold leading-snug text-text-2">
        <IconLock size={16} className="mt-0.5 shrink-0" aria-hidden="true" />
        Guests see only what was shared with them. Once dismissed, the chat carries on privately.
      </p>
      <AboutAgents />
      {unresolved.length > 0 && <Button size="sm" variant="ghost" className="mt-2 self-start" onClick={() => setDiagnostics(true)}>Troubleshooting</Button>}
      <Sheet open={diagnostics} onOpenChange={setDiagnostics} title="Chat diagnostics">
        <p className="text-sm text-muted">Stored participation records awaiting verification. These are diagnostic details, not permission requests.</p>
        <ul className="mt-3 space-y-3">{unresolved.map(p => <li key={p.pid} className="text-sm [overflow-wrap:anywhere]">{p.pid} · {p.state_text}</li>)}</ul>
      </Sheet>
    </div>
  );
}

function PastAgents({ latest, earlier, renderRow }: {
  latest: Guest[]; earlier: Guest[]; renderRow: (g: Guest) => ReactElement;
}) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [showEarlier, setShowEarlier] = useState(false);
  return (
    <section className="mt-5 border-t border-hairline pt-1">
      <Button size="sm" variant="ghost" className="w-full !justify-between" aria-expanded={open} aria-controls={id}
        onClick={() => setOpen(!open)}>
        Past agents ({latest.length})
        <IconChevronDown size={16} aria-hidden="true" className={open ? "rotate-180" : ""} />
      </Button>
      <div id={id} hidden={!open}>
        {open && <>
          <ul className="flex flex-col" aria-label="Past agents">{latest.map(renderRow)}</ul>
          {earlier.length > 0 && <>
            <Button size="sm" variant="ghost" aria-expanded={showEarlier} aria-controls={id + "-earlier"}
              onClick={() => setShowEarlier(!showEarlier)}>Show earlier</Button>
            <ul id={id + "-earlier"} hidden={!showEarlier} aria-label="Show earlier">
              {showEarlier && earlier.map(renderRow)}
            </ul>
          </>}
        </>}
      </div>
    </section>
  );
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

function Label({ n, children }: { n?: number; children: string }) {
  return (
    <h3 className="mb-1 mt-4 flex items-center gap-2 text-[14px] font-semibold text-text-2">
      {children}
      {n != null && <span className="grid h-5 min-w-5 place-items-center rounded-full bg-sunken px-1.5 text-[13px] tracking-normal text-ink tnum">{n}</span>}
    </h3>
  );
}

function useMedia(q: string): boolean {
  const [on, setOn] = useState(() => matchMedia(q).matches);
  useEffect(() => {
    const m = matchMedia(q);
    const f = () => setOn(m.matches);
    m.addEventListener("change", f);
    return () => m.removeEventListener("change", f);
  }, [q]);
  return on;
}
