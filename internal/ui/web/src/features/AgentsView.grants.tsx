// Standing permissions: who your agent answers or works for without asking
// you. Read saved person and advanced device grants directly, including
// people with no recent conversation and frozen grants that can be revoked.
// Shown in Agents and in Settings → Permissions.
import { useEffect, useState, useSyncExternalStore } from "react";
import type { T } from "../api";
import { useApp } from "../context";
import { useStore, type Store } from "../store";
import { Button } from "../ui/Button";
import { capital, deviceWords } from "./Approvals.words";
import { DeviceGrantConfirm, grantKey, grantSaving, useGrantSave, type GrantChange } from "./Trust";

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
  return (
    <article className="rounded-2xl bg-surface p-4 stroke">
      <p className="pb-3 text-[14px] text-muted">Permissions on {host}. Set other receiving computers separately; this does not change them.</p>
      {own && <>
        <h3 className="font-bold">My devices</h3>
        <p className="pt-1 text-[14px] text-text-2">All your verified devices, including phones and devices you link later. Removed devices, changed keys and frozen identities stay blocked.</p>
        <p className="pt-2 text-[14px] font-semibold">Invitations, questions and tasks from your personal devices never need another AgentNet approval.</p>
        <Grants saving={saving} title="" empty="" what="automatic answers" rows={[{ key:own.peer, name:"My agents", display:"Questions sent by your agent hosts", note:own.approved ? "Automatic question permission: " + (own.questionStatus && own.questionStatus !== "active" ? own.questionStatus : "on") : "Automatic question permission: off", on:own.approved, run:() => setChange({what:own.approved ? "unapprove" : "approve", g:own}) }]} />
        <Grants saving={saving} title="" empty="" what="tasks without asking" rows={[{ key:own.peer, name:"My devices", display:"Tasks sent by your agent hosts", note:own.tasks ? (own.tasks === "active" ? "Standing task permission for agent hosts: on" : "Standing task permission for agent hosts: " + own.tasks) : "Standing task permission for agent hosts: off", on:!!own.tasks, run:() => setChange({what:own.tasks ? "revoke_tasks" : "grant_tasks", g:own}) }]} />
        <p className="pt-1 text-[14px] text-muted">Uses this computer’s normal agent permissions. Your human devices remain allowed if you turn these separate agent-host grants off.</p>
        {devices.length > 0 && <ul aria-label="Your devices and current permissions" className="mt-3 divide-y divide-ink/10 rounded-xl bg-sunken px-3">{devices.map(d => <li key={d.address} className="py-2 text-[14px]"><p className="font-semibold">{capital(deviceWords(d.address, o))}{d.this ? " · this device" : ""}</p><p>Questions: {sourceWords(d.questions)}</p><p>Tasks: {sourceWords(d.tasks)}</p></li>)}</ul>}
        <div className="my-3 border-t-2 border-dashed border-ink/15" />
      </>}
      <Grants saving={saving} title="Answers questions automatically from" empty="No other standing question permissions." what="automatic answers"
        rows={answers.map((g) => ({ key: g.peer, name: name(g), note: g.person ? (g.questionStatus === "active" ? "All current and future verified devices" : "Paused: " + g.questionStatus) : separateNote(g, "questions"), separate:g.ownDevice?.questions === "person" || g.ownDevice?.questions === "own", on: true, run: () => setChange({ what: "unapprove", g }) }))} />
      {others.length > 0 && (
        <Grants saving={saving} title="Their questions wait for you" empty="" what="automatic answers"
          rows={others.map((g) => ({ key: g.peer, name: name(g), note: "", on: false, run: () => setChange({ what: "approve", g }) }))} />
      )}
      <div className="my-3 border-t-2 border-dashed border-ink/15" />
      <Grants saving={saving} title="Other standing task permissions" empty="No other person or device task grants." what="tasks without asking"
        rows={tasks.filter((g) => g !== own).map((g) => ({ key: g.peer, name: name(g), note: g.tasks === "active" ? (g.person ? "All current and future verified devices" : separateNote(g, "tasks")) : "Paused: " + g.tasks, separate:g.ownDevice?.tasks === "person" || g.ownDevice?.tasks === "own", on: true, run: () => setChange({ what: "revoke_tasks", g }) }))} />
      {native.length > 0 && <div className="pt-3"><p className="font-bold">Separate device permissions</p><ul>{native.map((g) => <li key={g.peer} className="pt-2 text-[14px]"><span className="font-semibold">{name(g)}</span><span className="block text-[14px] text-muted">{g.nativeTasks === "active" ? "Direct tasks allowed" : "Direct tasks paused: " + g.nativeTasks}. Managed through this computer’s device trust.</span></li>)}</ul></div>}
      <p className="pt-3 text-[14px] text-muted">In chats, an agent’s accepted invitation may also allow tasks from particular devices. Those permissions and one-time task approvals are separate.</p>
      <DeviceGrantConfirm change={change?.what || null} onClose={() => setChange(null)} onSave={save} peer={change?.g.peer || ""} inherited={change?.g.ownDevice?.[change.what === "unapprove" ? "questions" : "tasks"] === "person" || change?.what === "unapprove" && change.g.ownDevice?.questions === "own"} thread={{ task_grant: change?.g.tasks }} />
    </article>
  );
}

function Grants({ title, empty, what, rows, saving }: { title: string; empty: string; what: string; saving: Record<string, GrantChange>; rows: { key: string; name: string; display?: string; note: string; separate?: boolean; on: boolean; run: () => void }[] }) {
  return (
    <div className="[&+&]:mt-3">
      <p className="font-bold">{title}</p>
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
