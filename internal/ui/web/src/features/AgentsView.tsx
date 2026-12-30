// Agents: yours (this computer's agent, named agents, what they may do
// without asking you) and other people's agents seen in your chats. It says
// only what the daemon proves: a program is installed, never that it is
// signed in or working; a permission holds only as the server lists it.
import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { Switch } from "@base-ui/react/switch";
import { IconChevronRight, IconPlus, IconSettings } from "@tabler/icons-react";
import { errorText, type T } from "../api";
import { useAgentNames, useApp } from "../context";
import { concreteAgentLabel, currentAgentTarget, currentCatalogAgents, agentName, agentWhere, deviceKind, niceDevice, personName } from "../model";
import { useStore, type Store } from "../store";
import { AgentAvatar } from "../ui/Avatar";
import { Button } from "../ui/Button";
import { Tag } from "../ui/Tag";
import { ScreenTitle } from "./Approvals.title";
import { ConfirmSheet, Details, Row } from "./Approvals.sheets";
import { capital, isMine } from "./Approvals.words";
import { AgentSheet, type AgentSetup } from "./AgentsView.forms";
import { AgentChatButton, OwnAgentChats } from "./AgentChat";
import { AgentModelReport } from "./AgentModelReport";
import { AssistantSetup } from "./AssistantSetup";
import { DefaultAgentChoice } from "./DefaultAgent";
import { PermissionsLine, useGrants, warmGrants } from "./AgentsView.grants";
import { Reports, nativeReport, reportNotices } from "./Approvals.reports";
import { eventKind } from "./Message.model";

type Load<V> = { v?: V; error?: string };

// One cache per mounted workspace. Switching tabs keeps both the last
// confirmed answers and an in-flight choice. An earlier read can never
// replace the host's answer to a later change.
type AgentData = { responder: Load<T.ResponderView>; catalog: Load<T.AgentCatalogView>; making: string; turningOff: string[] };
function agentData(store: Store) {
  let value: AgentData = { responder: {}, catalog: {}, making: "", turningOff: [] };
  let generation = 0;
  const listeners = new Set<() => void>();
  function set(patch: Partial<AgentData>) {
    value = { ...value, ...patch };
    for (const fn of listeners) fn();
  }
  // An overview change during an explicit check needs one follow-up read.
  // It must not cancel the check or absorb its error. Saves still win.
  let checking: Promise<void> | undefined;
  let queued = false;
  function check() {
    if (checking) return checking;
    const read = ++generation;
    checking = Promise.all([store.api.responder(), store.api.agents()]).then(([v, c]) => {
      if (read === generation && store.isActive()) set({ responder: { v }, catalog: { v: c } });
    }, error => {
      if (read === generation && store.isActive()) throw error;
    }).finally(() => {
      if (read !== generation) return;
      checking = undefined;
      if (queued && store.isActive()) refresh();
    });
    return checking;
  }
  function refresh() {
    if (checking) { queued = true; return; }
    queued = false;
    const read = ++generation;
    const current = () => read === generation && store.isActive();
    void store.api.responder().then(
      v => current() && set({ responder: { v } }),
      e => {
        if (current() && !value.responder.v) set({ responder: { error: errorText(e) } });
      });
    void store.api.agents().then(
      v => current() && set({ catalog: { v } }),
      e => {
        if (current() && !value.catalog.v) set({ catalog: { error: errorText(e) } });
      });
  }
  function catalogChanged() {
    checking = undefined;
    refresh();
  }
  function saved(v: T.ResponderView) {
    ++generation;
    checking = undefined;
    const c = value.catalog.v;
    const catalog = c?.agents ? { v: { ...c, agents: c.agents.map(a => ({
      ...a, default: !v.manual && a.record.host === c.host && a.record.id === v.agent_id,
    })) } } : value.catalog;
    set({ responder: { v }, catalog, making: "" });
    if (queued) refresh();
  }
  async function makeDefault(a: T.CatalogAgent) {
    if (value.making || value.turningOff.includes(a.record.id)) return;
    set({ making: a.record.id });
    const r = await store.run(api => api.setResponder({ agent_id: a.record.id, manual: false, harness: "", dir: "" }));
    if (!store.isActive()) return;
    if (!r) { set({ making: "" }); return; }
    saved(r);
    store.toast(a.record.label + " answers requests that don’t name an agent.", "ok", "responder");
  }
  async function turnOff(id: string, write: () => Promise<boolean>) {
    if (value.making === id || value.turningOff.includes(id)) return;
    set({ turningOff: [...value.turningOff, id] });
    try { await write(); }
    finally { set({ turningOff: value.turningOff.filter(other => other !== id) }); }
  }
  return { saved, makeDefault, turnOff, refresh, check, catalogChanged, get: () => value,
    subscribe(fn: () => void) { listeners.add(fn); return () => { listeners.delete(fn); }; } };
}
const lastData = new WeakMap<Store, ReturnType<typeof agentData>>();
function dataFor(store: Store) {
  let data = lastData.get(store);
  if (!data) { data = agentData(store); lastData.set(store, data); }
  return data;
}

export function warmAgentData(store: Store) {
  warmGrants(store);
  if (store.host.platform === "daemon" && !lastData.has(store)) dataFor(store).refresh();
}

function useAgentData(o: T.Overview | null) {
  const store = useApp(), data = dataFor(store);
  const browser = store.host.platform !== "daemon";
  const snapshot = useSyncExternalStore(data.subscribe, data.get);
  useEffect(() => { if (o && !browser) data.refresh(); }, [data, o?.seq, browser]);
  return { ...snapshot, browser, refresh: data.check, catalogChanged: data.catalogChanged, saved: data.saved, makeDefault: data.makeDefault, turnOff: data.turnOff };
}

export function AgentsView() {
  const store = useApp();
  const o = useStore(store, (s) => s.overview);
  const data = useAgentData(o);
  const grants = useGrants();
  const pending = data.making && data.catalog.v?.agents?.find(a => a.record.id === data.making && a.record.host === o?.me.address)?.record.label;
  // Kept here: a refused dismiss brings the reports back with their retry showing.
  const [reportsOpen, setReportsOpen] = useState<boolean>();
  if (!o) return <div className="px-4 pt-5" aria-busy="true"><div className="h-7 w-28 rounded-lg bg-sunken" /><div className="mt-6 h-40 rounded-2xl border-[1.5px] border-hairline motion-safe:animate-pulse" /></div>;
  return (
    <div className="pb-10">
      <header className="px-4 pt-5 pb-1">
        <ScreenTitle>Agents</ScreenTitle>
      </header>

      <Section title="Your agents">
        {data.browser ? <BrowserNote /> : <MyAgent refresh={data.refresh} o={o} r={data.responder} onSaved={data.saved} saving={pending || (data.making ? "agent" : "")} />}
        {!data.browser && <NamedAgents o={o} data={data} />}
        <OwnAgentChats overview={o} includeLocal={false} quiet />
      </Section>

      <ReportsNote o={o} open={reportsOpen} onOpenChange={setReportsOpen} />

      {!data.browser && <Section title="Permissions"><PermissionsLine grants={grants} /></Section>}

      <Section title="Other people’s agents"><Others o={o} /></Section>
    </div>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="mt-5 px-4" aria-label={title}>
      <h2 className="pb-2 text-[14px] font-semibold text-muted">{title}</h2>
      <div className="flex min-w-0 flex-col gap-2">{children}</div>
    </section>
  );
}

// ---- this computer's agent ----------------------------------------------------

function MyAgent({ o, r, onSaved, saving, refresh }: { refresh: () => Promise<void>; o: T.Overview; r: Load<T.ResponderView>; saving: string; onSaved: (view: T.ResponderView) => void }) {
  const [editing,setEditing]=useState(false),v=r.v;
  // One line, not a card of its own (design review 2026-12-20); the choice opens full width below it.
  return <div className="space-y-2">
    <div className="flex flex-wrap items-center gap-x-2 text-[15px]">
      <span className="text-text-2 after:content-[':']">Default for requests without an agent</span>
      <span className="font-semibold">{saving ? "Saving " + saving + "…" : v?.harness&&!v.manual?capital(v.harness)+" · "+niceDevice(o.me.address):"Questions and tasks wait for you."}</span>
      {v&&!editing&&<Button size="sm" variant="ghost" disabled={!!saving} aria-label="Change default setting" className="min-h-11 underline decoration-ink/30 underline-offset-4" onClick={()=>setEditing(true)}>Change</Button>}
    </div>
    {!saving&&v?.problem&&<p className="text-[14px] text-muted">{v.problem}</p>}
    {r.error&&<p role="alert">{r.error}</p>}
    {v&&editing&&<DefaultAgentChoice refresh={refresh} view={v} inline saved={value=>{onSaved(value);setEditing(false);}} onCancel={()=>setEditing(false)}/>}
  </div>;
}


function BrowserNote() {
  const store = useApp();
  // A phone or browser asks agents; computers run them (design review 2026-12-20: one quiet line, no competing primary).
  return (
    <p className="flex flex-wrap items-center gap-x-2 px-1 text-[15px] text-text-2" data-part="agents-elsewhere">
      Your agents run on your computers. Ask them from here.
      <Button size="sm" variant="ghost" className="underline decoration-ink/30 underline-offset-4" onClick={() => store.showTab("settings", "assistant")}>Connect an agent on your computer</Button>
    </p>
  );
}

// ---- named agents on this computer ------------------------------------------------

function NamedAgents({ o, data }: { o: T.Overview; data: ReturnType<typeof useAgentData> }) {
  const { catalog, making, makeDefault, turningOff } = data;
  const store = useApp();
  const [sheet, setSheet] = useState<null | { agent?: T.CatalogAgent }>(null);
  const [off, setOff] = useState<T.CatalogAgent | null>(null);
  const [unshared, setUnshared] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const connect = useRef<HTMLButtonElement>(null);
  const c = catalog.v;
  if (catalog.error) return <p className="px-1 text-[14px] text-muted">Agents aren’t available here: {catalog.error}</p>;
  if (!c?.local) return null;
  if (connecting) return <AssistantSetup start onDone={() => { setConnecting(false); requestAnimationFrame(() => connect.current?.focus()); }} />;
  const localAgents=(c.agents || []).filter(a=>a.record.host===o.me.address&&a.record.host_key===o.me.fingerprint);
  const agents = currentCatalogAgents(localAgents,true);
  const occupied=new Set(localAgents.filter(a=>a.enabled).map(a=>a.record.harness));
  const available=(c.harnesses||[]).filter(h=>(h.found||h.install)&&!occupied.has(h.name));
  const editable=(c.harnesses||[]).filter(h=>(h.found||h.install)&&(h.name===sheet?.agent?.record.harness||!occupied.has(h.name)));
  const change = async (body: T.AgentCatalogChange, ok: string) => {
    const publish = body.action === "publish";
    if (publish) setSharing(true);
    const r = await store.run((api) => api.changeAgents(body));
    if (publish) setSharing(false);
    if (!r) return false;
    if (!publish) data.catalogChanged();
    setUnshared(!r.published);
    // The host publishes the whole catalog. A retry supersedes its earlier result.
    if (r.published) store.toast(ok, "ok", "agent-catalog");
    else if (publish) store.toast("Sharing wasn’t confirmed. Try sharing again.", "error", "agent-catalog");
    else store.toast(ok + " Sharing wasn’t confirmed.", undefined, "agent-catalog");
    return true;
  };
  const save = (s: AgentSetup) => {
    if(localAgents.some(a=>a.enabled&&a.record.harness===s.harness&&a.record.id!==sheet?.agent?.record.id)){
      store.toast("That program already has an enabled agent on this computer. Nothing changed.","error");
      return Promise.resolve(false);
    }
    return sheet?.agent
      ? change({ action: "update", id: sheet.agent.record.id, harness: s.harness, dir: s.dir }, sheet.agent.record.label + " is on.")
      : change({ action: "create", label: s.label, harness: s.harness, dir: s.dir }, s.label + " is ready.");
  };
  return (
    <>
      {agents.map((a) => <NamedAgent key={a.record.id} a={a} label={concreteAgentLabel(a.record,agents)} o={o} onToggle={(on) => (on ? setSheet({ agent: a }) : setOff(a))}
        isDefault={making ? making === a.record.id : !!a.default} saving={turningOff.includes(a.record.id) ? "Turning off…" : making === a.record.id ? "Saving…" : ""} onDefault={making ? undefined : () => void makeDefault(a)} />)}
      {unshared && (
        <p className="flex flex-wrap items-center gap-x-3 rounded-2xl bg-guest-bg px-3.5 py-2 text-[14px] font-semibold text-guest-ink">
          Saved here. Sharing hasn’t been confirmed.
          <button type="button" className="min-h-11 font-bold underline underline-offset-2" disabled={sharing}
            onClick={() => change({ action: "publish" }, "Shared.")}>{sharing ? "Sharing…" : "Share again"}</button>
        </p>
      )}
      <div className="flex flex-wrap gap-2 pt-1">
        <Button ref={connect} variant="act" size="sm" icon={<IconPlus size={18} />} onClick={() => setConnecting(true)}>Connect an agent</Button>
        {available.length>0&&<Button variant="outline" size="sm" onClick={() => setSheet({})}>New agent</Button>}
      </div>
      {/* The catalog can fill the last slot before create returns. Keep that
          sheet mounted until its own save settles or the user closes it. */}
      {(sheet||available.length>0)&&<AgentSheet refresh={data.refresh} open={!!sheet} onOpenChange={(v) => !v && setSheet(null)} harnesses={sheet?.agent?editable:available} agent={sheet?.agent} onSave={save} />}
      <ConfirmSheet open={!!off} onOpenChange={(v) => !v && setOff(null)} title={"Turn off " + (off?.record.label || "") + "?"}
        body={"It stops taking questions and tasks on this computer. Earlier messages stay. You can turn it on again."+(off?.default?" Requests that don't name an agent will wait for you. Turning it on again won't restore the default; choose this agent as the default again when you want it to answer those requests.":"")}
        confirm="Turn off" tone="danger" onConfirm={() => {
          const { id, label } = off!.record;
          return data.turnOff(id, () => change({ action: "disable", id }, (label || "It") + " is off."));
        }} />
    </>
  );
}

function NamedAgent({ a, label, o, onToggle, isDefault = !!a.default, saving = "", onDefault }: { a: T.CatalogAgent; label:string; o: T.Overview; onToggle: (on: boolean) => void; isDefault?: boolean; saving?: string; onDefault?: () => void }) {
  const r = a.responder;
  const chats = (o.person?.agents || []).filter((x) => x.address === o.me.address && x.agent_id === a.record.id).flatMap((x) => x.dms || []).filter((d) => d.state === "active");
  // The program's name only when the agent's own name doesn't already say it.
  const program = r?.harness && r.harness.toLowerCase() !== label.toLowerCase() ? capital(r.harness) + " · " : "";
  const status = !a.enabled ? "Turned off" : !r ? "On" : r.ready ? program + "Ready" : program + "Not ready";
  return (
    <article className="rounded-xl bg-surface p-3 stroke">
      <div className="flex items-center gap-3">
        <AgentAvatar seed={a.record.id} size={40} mood={a.enabled && r?.ready ? "neutral" : "asleep"} />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1"><p title={label} className="min-w-0 truncate text-[16px] font-bold leading-tight">{label}</p>{isDefault&&<span className="shrink-0 text-[14px] text-muted">Default</span>}{saving&&<span role="status" className="shrink-0 text-[14px] text-muted">{saving}</span>}</div>
          <p className="pt-1 flex items-start gap-1.5 text-[14px] text-text-2"><span className="shrink-0 pt-1"><Dot tone={!a.enabled ? "off" : r?.ready ? "ok" : "bad"} /></span><span className="min-w-0 [overflow-wrap:anywhere]">{status} · {niceDevice(a.record.host)}</span></p>
        </div>
        <label className="flex min-h-11 shrink-0 cursor-pointer items-center gap-2 pl-2">
          <span className="sr-only">{a.record.label} is {a.enabled ? "on" : "off"}</span>
          <Switch.Root checked={a.enabled} disabled={!!saving} onCheckedChange={(on) => onToggle(on)}
            className="relative flex h-7 w-12 shrink-0 items-center rounded-full bg-sunken p-0.5 stroke transition-colors duration-200 ease-out-soft data-[checked]:bg-ok-ink before:absolute before:-inset-2 before:content-['']">
            <Switch.Thumb className="size-5 rounded-full bg-surface stroke transition-transform duration-200 ease-out-soft motion-reduce:transition-none data-[checked]:translate-x-5" />
          </Switch.Root>
        </label>
      </div>
      <AgentModelReport overview={o} host={a.record.host} agentId={a.record.id} quiet />
      {a.enabled && r && !r.ready && r.problem && <p className="pt-2 text-[14px] text-danger">{r.problem}</p>}
      {chats.length > 0 && <Chats o={o} dms={chats} />}
      <div className="mt-2 flex min-w-0 flex-wrap items-center gap-2 [&>button]:max-w-full [&>button]:[overflow-wrap:anywhere]">
        <AgentChatButton variant="outline" target={{host:a.record.host,agentId:a.record.id,harness:a.record.harness,hostKey:a.record.host_key,label,local:true,unavailable:!a.enabled || !r?.ready ? "This agent is not ready" : undefined}} />
        {a.enabled&&!isDefault&&<Button size="sm" variant="ghost" disabled={!!saving||!onDefault} onClick={onDefault}>Use as default</Button>}
      </div>
      {r && (
        <Details>
          <Row k="Works in"><span className="font-mono text-[14px] [overflow-wrap:anywhere]">{r.dir}</span></Row>
          <Row k="Program">{capital(r.harness || "")}</Row>
        </Details>
      )}
    </article>
  );
}

// ---- your other devices -------------------------------------------------------------


// Your agents on your other devices that this one talks with. A device that
// only sends reports here is not one: it is in ReportsNote.
// ReportsNote: what other computers report waits for a person there, when
// this device decides none of it; those live with the agents, not in Requests
// (owner, 2026-12-20). Reports this device can act on stay in Requests.
function ReportsNote({ o, open, onOpenChange }: { o: T.Overview; open?: boolean; onOpenChange: (open: boolean) => void }) {
  const notices = reportNotices(o).filter((r) => !nativeReport(r));
  if (!notices.length) return null;
  return <Reports notices={notices} o={o} open={open} onOpenChange={onOpenChange} />;
}

// ---- other people's agents -------------------------------------------------------------

interface Other { key: string; seed: string; address: string; agentId?: string; owner: T.PersonView | null; open: () => void; where: string; state: string; conv: string; pid: string }

function Others({ o }: { o: T.Overview }) {
  const store = useApp();
  const names = useAgentNames();
  const me = o.person;
  const dmTitle = (conv: string) => {
    const d = (o.dms || []).find((x) => x.id === conv);
    return !d ? "a chat" : d.kind === "group" ? d.title || "a group" : "your chat with " + personName(d.peer);
  };
  const rows: Other[] = [];
  for (const p of o.people || []) {
    for (const a of p.agents || []) {
      if(!currentAgentTarget(a.agent_id,a.address,names[(a.agent_id||"")+"#host_key"],names))continue;
      const live = (a.dms || []).find((d) => d.state === "active");
      if(!live)continue;
      rows.push({
        key: a.address + "#" + (a.agent_id || ""), seed: a.agent_id || a.address, address: a.address, agentId: a.agent_id, owner: p,
        open: () => live && void store.open({ kind: "dm", id: live.conv }),
        where: live ? "In " + dmTitle(live.conv) : "", state: live?.state || "", conv: live?.conv || "", pid: live?.pid || "",
      });
    }
  }
  for(const t of o.threads||[]){
    const host=t.agent_host||t.peer;
    if(t.notice_only||isMine(host,o)||!currentAgentTarget(t.agent_id,host,t.agent_key,names)||rows.some(r=>r.address===host&&r.agentId===t.agent_id))continue;
    const p=(o.people||[]).find(x=>x.address===host||x.devices?.some(d=>d.address===host))||null;
    rows.push({key:host+"#"+t.agent_id,seed:t.agent_id!,address:host,agentId:t.agent_id,owner:p,open:()=>void store.open({kind:"thread",id:t.id,peer:t.peer}),where:"Direct conversation",state:"active",conv:"",pid:""});
  }
  const joined = useEverJoined(rows.filter((r) => r.state === "dismissed"));
  if (!rows.length) {
    return <p className="py-1 text-[14px] text-text-2">Agents other people bring into your chats appear here.</p>;
  }
  return (
    <ul className="flex flex-col gap-2">
      {rows.map((r) => {
        const named = !!r.agentId && !!names[r.agentId];
        const name = r.owner ? agentName(r.agentId, names, r.owner, me) : named ? names[r.agentId!] : niceDevice(r.address);
        const sub = named && r.owner ? agentWhere(r.owner, r.address, me) : "On " + niceDevice(r.address);
        const tag = stateTag(r.state, joined[r.pid]);
        return (
          <li key={r.key}>
            <LinkRow onOpen={r.open} seed={r.seed} device={deviceKind(r.address)} title={name} sub={sub}
              extra={r.where && <span className="mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-[14px] text-muted">{r.state !== "active" && tag && <span className="shrink-0 whitespace-nowrap"><Tag tone="muted">{tag}</Tag></span>}<span className="min-w-0">{r.where}</span></span>} />
          </li>
        );
      })}
    </ul>
  );
}

// An agent dismissed from a chat either joined first (it left) or was
// dismissed while still invited (its invite was cancelled). The overview
// doesn't say which; the chat's own participation records do.
function useEverJoined(rows: { conv: string; pid: string }[]): Record<string, boolean | undefined> {
  const store = useApp();
  const seq = useStore(store, (s) => s.overview?.seq);
  const [joined, setJoined] = useState<Record<string, boolean | undefined>>({});
  const key = rows.map((r) => r.conv + "/" + r.pid).join(",");
  useEffect(() => {
    let alive = true;
    const convs = [...new Set(rows.map((r) => r.conv).filter(Boolean))];
    Promise.all(convs.map((c) => store.api.dm(c).catch(() => null))).then((ts) => {
      if (!alive) return;
      const next: Record<string, boolean | undefined> = {};
      for (const r of rows) {
        const t = ts[convs.indexOf(r.conv)];
        if (t) next[r.pid] = (t.messages || []).some((m) => m.pid === r.pid && !!m.event && eventKind(m)?.kind === "joined");
      }
      setJoined(next);
    });
    return () => { alive = false; };
  }, [key, seq]);
  return joined;
}

/** The tag for an agent not in a chat now; a dismissal reads only once it is known whether it joined. */
const stateTag = (s: string, joined?: boolean) =>
  s === "dismissed" ? (joined === undefined ? "" : joined ? "Left" : "Invite cancelled")
    : ({ invited: "Invited", pending: "Joining", declined: "Declined", conflict: "Unclear" } as Record<string, string>)[s] || s;

// ---- small pieces -----------------------------------------------------------------

function LinkRow({ onOpen, seed, device, title, sub, extra }: { onOpen: () => void; seed: string; device?: "laptop" | "server" | "phone"; title: string; sub: string; extra?: ReactNode }) {
  return (
    <button type="button" onClick={onOpen} className="press flex w-full items-center gap-3 rounded-2xl bg-surface p-3 text-left stroke hover:bg-sunken">
      <AgentAvatar seed={seed} size={40} device={device} />
      <span className="min-w-0 flex-1">
        <span className="block truncate font-bold leading-tight">{title}</span>
        <span className="block truncate text-[14px] font-semibold text-agent-ink">{sub}</span>
        {extra}
      </span>
      <IconChevronRight size={20} className="shrink-0 text-muted" aria-hidden="true" />
    </button>
  );
}

function Chats({ o, dms }: { o: T.Overview; dms: T.AgentInDM[] }) {
  const store = useApp();
  return (
    <div className="mt-3">
      <p className="text-[14px] font-bold text-muted">Helping in</p>
      <div className="mt-1 flex flex-wrap gap-2">
        {dms.map((d) => {
          const s = (o.dms || []).find((x) => x.id === d.conv);
          const title = !s ? "A chat" : s.kind === "group" ? s.title || "A group" : personName(s.peer);
          return (
            <button key={d.pid} type="button" onClick={() => void store.open({ kind: "dm", id: d.conv })}
              aria-label={"Open " + (s && s.kind !== "group" ? "your chat with " : "") + title}
              className="inline-flex min-h-11 max-w-full items-center gap-1 rounded-full bg-agent px-3.5 text-[14px] font-bold text-agent-ink hover:brightness-95"><span className="truncate">
              {title}</span><IconChevronRight size={16} className="shrink-0" aria-hidden="true" />
            </button>
          );
        })}
      </div>
    </div>
  );
}

function Dot({ tone }: { tone: "ok" | "bad" | "off" }) {
  // Shape carries the meaning as well as colour: filled when ready, a ring when not.
  const cls = tone === "ok" ? "bg-online" : tone === "bad" ? "bg-danger-bg [box-shadow:inset_0_0_0_2.5px_var(--an-danger)]" : "[box-shadow:inset_0_0_0_2px_var(--an-muted)]";
  return <span aria-hidden="true" className={"inline-block size-3 shrink-0 rounded-full " + cls} />;
}
