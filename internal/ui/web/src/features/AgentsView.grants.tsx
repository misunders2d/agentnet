// Standing permissions: who your agent answers or works for without asking
// you. Read saved person and advanced device grants directly, including
// people with no recent conversation and frozen grants that can be revoked.
// Changed only in Settings → Permissions; Agents shows one line about them.
import { useEffect, useState, useSyncExternalStore } from "react";
import type { T } from "../api";
import { useApp } from "../context";
import { useStore, type Store } from "../store";
import { Button } from "../ui/Button";
import { capital, deviceWords } from "./Approvals.words";
import { DeviceGrantConfirm, grantKey, grantSaving, useGrantSave, type GrantChange } from "./Trust";
import { Details } from "../ui/Details";

export interface Grant { peer: string; approved: boolean; tasks: string; person?: string; label?: string; questionStatus?: string; nativeTasks?: string; ownDevice?: T.OwnDevicePermission }

/** The newest device conversation with each other device. */
export function latestThreads(o: T.Overview | null) {
  const out = new Map<string, T.ThreadSummary>();
  for (const t of [...(o?.threads || []), ...(o?.topics || []).map((c) => c.latest)]) { // an agent whose topics are all archived: its latest
    const had = out.get(t.peer);
    if (!had || (t.last_at || "") > (had.last_at || "")) out.set(t.peer, t);
  }
  return [...out.values()];
}

function readGrants(store: Store, o: T.Overview): Promise<Grant[]> {
  return store.api.approvals().then(v => {
    const rows = new Map<string, Grant>();
    for (const q of v.questions || []) {
      const key = q.person || q.address;
      if (!key) continue;
      rows.set(key, { peer:key, approved:true, tasks:"", person:q.person, label:q.label, questionStatus:q.status });
    }
    for (const t of v.tasks || []) {
      const key=t.person || t.address, had=rows.get(key);
      rows.set(key, { ...had, peer:key, approved:had?.approved || false, tasks:t.status, person:t.person, label:t.label });
    }
    for (const t of v.native_tasks || []) {
      const had = rows.get(t.address);
      rows.set(t.address, { ...had, peer:t.address, approved:had?.approved || false, tasks:had?.tasks || "", nativeTasks:t.status });
    }
    for (const d of v.own_devices || []) {
      const had = rows.get(d.address);
      rows.set(d.address, { ...had, peer:d.address, approved:had?.approved || false, tasks:had?.tasks || "", ownDevice:d });
    }
    // This exact verified person is the setting's target, even before any
    // device has sent a task. A display name or address prefix is never one.
    const own = o.person;
    if (own?.person && own.state === "self" && !rows.has(own.person)) rows.set(own.person, { peer:own.person, person:own.person, label:own.label, approved:false, tasks:"" });
    const personOf = new Map<string, string>();
    for (const p of [...(o.people || []), ...(own ? [own] : [])]) for (const d of p.devices || []) if (p.person) personOf.set(d.address, p.person);
    // A historical thread is not a current permission target. Current
    // signed rosters and a fresh directory keep legitimate devices available.
    const current = new Set([...personOf.keys(), ...(o.directory?.current ? o.directory.members || [] : []).map(d => d.address)]);
    const removed = new Set(v.removed_devices || []);
    for (const t of latestThreads(o)) {
      if (!current.has(t.peer) || removed.has(t.peer)) continue;
      const person = personOf.get(t.peer);
      if (!rows.has(t.peer) && (!own?.person || person !== own.person) && !(person && rows.get(person)?.approved)) rows.set(t.peer, { peer: t.peer, approved: false, tasks: "" });
    }
    return [...rows.values()];
  });
}

// The Permissions screen and device header can be open at once. A save
// and the overview change it causes share a single read per workspace.
// An older reply can never overwrite a later read or a revoked grant.
function grantList(store: Store) {
  let value: Grant[] | null = null;
  let source: T.Overview | undefined, read: Promise<void> | undefined;
  const listeners = new Set<() => void>();
  function publish(v: Grant[] | null) {
    value = v;
    for (const fn of listeners) fn();
  }
  function load(o: T.Overview, force = false) {
    if (!force && source === o && read) return read;
    source = o;
    const work = readGrants(store, o).then(g => {
      if (read === work && store.isActive()) publish(g);
    }, () => {
      if (read !== work || !store.isActive()) return;
      source = undefined;
      publish(null);
      if (listeners.size) store.toast("Could not check permissions. Reopen Permissions to try again.", "error");
    });
    read = work;
    return work;
  }
  return { load, get: () => value,
    subscribe(fn: () => void) { listeners.add(fn); return () => { listeners.delete(fn); }; } };
}
const lists = new WeakMap<Store, ReturnType<typeof grantList>>();
function listFor(store: Store) {
  let list = lists.get(store);
  if (!list) { list = grantList(store); lists.set(store, list); }
  return list;
}

export function warmGrants(store: Store) {
  const o = store.get().overview;
  if (o && store.host.platform === "daemon" && !lists.has(store)) void listFor(store).load(o);
}

export function useGrants(): Grant[] | null {
  const store = useApp(), list = listFor(store);
  const o = useStore(store, s => s.overview);
  useEffect(() => { if (o && store.host.platform === "daemon") void list.load(o); }, [list, o?.seq]);
  return useSyncExternalStore(list.subscribe, list.get);
}

export function useGrantUpdates() {
  const store = useApp();
  return useGrantSave(async before => {
    const o = store.get().overview;
    if (o) await lists.get(store)?.load(o, before === o);
  });
}

export function Permissions({ grants }: { grants: Grant[] | null }) {
  const store = useApp();
  const o = useStore(store, (s) => s.overview);
  // Each change says what it means first (the device thread's menu asks the same way).
  const [change, setChange] = useState<{ what: GrantChange; g: Grant } | null>(null);
  const { saving, save } = useGrantUpdates();
  if (store.host.platform !== "daemon") return <p className="px-1 text-[14px] text-muted">Set automatic task permissions in AgentNet on the computer that receives and runs the tasks.</p>;
  if (!grants) return <p className="px-1 text-[14px] text-muted" aria-busy="true">Checking…</p>;
  const own = grants.find((g) => g.person && g.person === o?.person?.person);
  const answers = grants.filter((g) => g.approved && g !== own);
  const others = grants.filter((g) => !g.approved && g !== own && !g.nativeTasks && !g.ownDevice); // explicit device grants remain separate
  const tasks = grants.filter((g) => g.tasks);
  const name = (g: Grant) => g === own ? "My devices" : g.person ? g.label || "Verified person" : capital(deviceWords(g.peer, o));
  const native = grants.filter((g) => g.nativeTasks && !g.ownDevice);
  const host = o ? deviceWords(o.me.address, o) : "this computer";
  const devices = grants.flatMap(g => g.ownDevice ? [g.ownDevice] : []);
  const sourceWords = (source: string) => source === "own" ? "you, on your own device" : source === "person" ? "allowed by My devices" : source === "device" ? "separate device permission" : source === "native" ? "allowed by device trust" : source === "identity" ? "paused: identity needs attention" : "asks for approval";
  const separateNote = (g: Grant, kind: "questions" | "tasks") => (g.ownDevice?.[kind] === "person" || g.ownDevice?.[kind] === "own") ? "Separate permission. Your verified device remains allowed when this separate permission is removed." : "This device only";
  // Two plain controls (owner, 2026-12-20): who your agents answer, and who
  // may give tasks without asking. The fine print folds under More detail.
  const ownQ = own ? [{ key:own.peer, name:"My agents", note:"Your agents on your other computers · " + (own.approved ? (own.questionStatus && own.questionStatus !== "active" ? "Paused: " + own.questionStatus : "On") : "Off"), on:own.approved, run:() => setChange({what:own.approved ? "unapprove" : "approve", g:own}) }] : [];
  const ownT = own ? [{ key:own.peer, name:"My devices", note:"Your agents on your other computers · " + (own.tasks ? (own.tasks === "active" ? "On" : "Paused: " + own.tasks) : "Off"), on:!!own.tasks, run:() => setChange({what:own.tasks ? "revoke_tasks" : "grant_tasks", g:own}) }] : [];
  const qRows = [...ownQ,
    ...answers.map((g) => ({ key: g.peer, name: name(g), note: g.questionStatus && g.questionStatus !== "active" ? "Paused: " + g.questionStatus : g.person ? "All their verified devices" : separateNote(g, "questions"), separate:g.ownDevice?.questions === "person" || g.ownDevice?.questions === "own", on: true, run: () => setChange({ what: "unapprove", g }) })),
    ...others.map((g) => ({ key: g.peer, name: name(g), note: "Asks you first", on: false, run: () => setChange({ what: "approve", g }) }))];
  const tRows = [...ownT, ...tasks.filter((g) => g !== own).map((g) => ({ key: g.peer, name: name(g), note: g.tasks === "active" ? (g.person ? "All their verified devices" : separateNote(g, "tasks")) : "Paused: " + g.tasks, separate:g.ownDevice?.tasks === "person" || g.ownDevice?.tasks === "own", on: true, run: () => setChange({ what: "revoke_tasks", g }) }))];
  return (
    <article className="rounded-2xl bg-surface p-4 stroke">
      <Grants saving={saving} title="Answer questions automatically for" empty="Only you. Everyone else’s questions wait for you in Requests." what="automatic answers" rows={qRows} />
      <div className="my-3 border-t-2 border-dashed border-ink/15" />
      <Grants saving={saving} title="Run tasks without asking for" empty="Only you. Other people’s tasks wait for your OK in Requests." what="tasks without asking" rows={tRows} />
      {native.length > 0 && <h3 className="pt-3 font-bold">Allowed by device trust</h3>}
      {native.length > 0 && <ul aria-label="Tasks allowed by device trust">{native.map((g) => <li key={g.peer} className="pt-2 text-[14px]"><span className="font-semibold">{name(g)}</span><span className="block text-[14px] text-muted">{g.nativeTasks === "active" ? "Direct tasks allowed" : "Direct tasks paused: " + g.nativeTasks}. Managed through this computer’s device trust.</span></li>)}</ul>}
      <p className="pt-3 text-[14px] text-text-2">Your own verified phones and computers never need asking.</p>
      <Details label="More detail">
        <div className="space-y-2 pt-1 text-[14px] text-muted">
          <p>These permissions are for {host}. Other computers that run your agents keep their own.</p>
          {own && <p>Your own devices include phones and devices you link later. Removed devices, changed keys and frozen identities stay blocked. Turning off the rows for your other computers leaves your phones and computers you use yourself allowed.</p>}
          {devices.length > 0 && <ul aria-label="Your devices and current permissions" className="divide-y divide-ink/10 rounded-xl bg-sunken px-3 text-text">{devices.map(d => <li key={d.address} className="py-2"><p className="font-semibold">{capital(deviceWords(d.address, o))}{d.this ? " · this device" : ""}</p><p>Questions: {sourceWords(d.questions)}</p><p>Tasks: {sourceWords(d.tasks)}</p></li>)}</ul>}
          <p>Agents work with this computer’s normal permissions. In a chat, an agent’s accepted invitation may also allow tasks from particular devices; those and one-time OKs are separate.</p>
          <p>Nothing anyone types in a chat can approve anything.</p>
        </div>
      </Details>
      <DeviceGrantConfirm change={change?.what || null} onClose={() => setChange(null)} onSave={save} peer={change?.g.peer || ""} inherited={change?.g.ownDevice?.[change.what === "unapprove" ? "questions" : "tasks"] === "person" || change?.what === "unapprove" && change.g.ownDevice?.questions === "own"} thread={{ task_grant: change?.g.tasks }} />
    </article>
  );
}

/** PermissionsLine: the Agents page's one line about who may use your agents, linking to Settings → Permissions. */
export function PermissionsLine({ grants }: { grants: Grant[] | null }) {
  const store = useApp();
  const o = useStore(store, (s) => s.overview);
  const me = o?.person?.person;
  // Standing grants on this computer that hold now, for other people or
  // devices; one verified person counts once however many of their devices
  // hold a grant. Your own devices never count, paused grants do not allow,
  // and an agent's accepted chat invitation is separate (Codex review, 2026-12-20).
  const personOf = new Map<string, string>();
  for (const p of [...(o?.person ? [o.person] : []), ...(o?.people || [])]) for (const d of p.devices || []) if (p.person) personOf.set(d.address, p.person);
  const live = (g: Grant) => g.approved && (!g.questionStatus || g.questionStatus === "active") || g.tasks === "active" || g.nativeTasks === "active";
  const others = new Set((grants || []).filter((g) => !g.ownDevice && live(g)).map((g) => g.person || personOf.get(g.peer) || g.peer).filter((k) => k !== me));
  const who = !grants ? "Checking…" : others.size === 0 ? "Only you" : others.size === 1 ? "You and 1 other" : "You and " + others.size + " others";
  return (
    <p className="flex flex-wrap items-center gap-x-2 text-[15px]" data-part="permissions-line">
      <span className="text-text-2">Allowed without asking on this computer:</span>
      <span className="font-semibold" aria-busy={!grants || undefined}>{who}</span>
      <Button size="sm" variant="ghost" className="underline decoration-ink/30 underline-offset-4" onClick={() => store.showTab("settings", "permissions")} aria-label="Change who can use your agents">Change</Button>
    </p>
  );
}

function Grants({ title, empty, what, rows, saving }: { title: string; empty: string; what: string; saving: Record<string, GrantChange>; rows: { key: string; name: string; display?: string; note: string; separate?: boolean; on: boolean; run: () => void }[] }) {
  return (
    <div className="[&+&]:mt-3">
      {title && <h3 className="font-bold">{title}</h3>}
      {!rows.length ? <p className="pt-1 text-[14px] text-text-2">{empty}</p> : (
        <ul>
          {rows.map((r) => { const busy = saving[grantKey(r.key, what === "automatic answers" ? "approve" : "grant_tasks")]; return (
            <li key={r.key} className="flex min-h-12 items-center gap-3">
              <span className="min-w-0 flex-1">
                <span className="block truncate font-semibold">{r.display || r.name}</span>
                {r.note && <span className="block text-[14px] text-guest-ink">{r.note}</span>}
              </span>
              <Button size="sm" variant="ghost" className="underline decoration-ink/30 underline-offset-4" disabled={!!busy} aria-busy={!!busy || undefined} onClick={r.run} aria-label={busy ? grantSaving[busy].slice(0, -1) + " for " + r.name : (r.separate ? "Remove separate permission for " : r.on ? "Turn off " + what + " for " : "Turn on " + what + " for ") + r.name}>{busy ? "Saving…" : r.separate ? "Remove separate" : r.on ? "Turn off" : "Turn on"}</Button>
            </li>
          ); })}
        </ul>
      )}
    </div>
  );
}
