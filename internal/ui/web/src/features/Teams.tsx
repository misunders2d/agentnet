// A team grants no conversation access. Expand a verified snapshot, review
// the people, then send independent invitations (each still needs consent).
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { errorText, type T } from "../api";
import { useApp } from "../context";
import { useStore, type State } from "../store";
import { Button } from "../ui/Button";
import { Sheet } from "../ui/Sheet";
import { Tag } from "../ui/Tag";
import { Card, Hint, input, PageHead, useLoad } from "./Settings.parts";
import { Confirm } from "./Message.actions";
import { NewGroupForm } from "./NewChat";

export function useTeams(enabled = true) {
  const store = useApp();
  const [view, setView] = useState<T.TeamsView | null>(null);
  const [error, setError] = useState("");
  const seq = useRef(0);
  const [checking, setChecking] = useState(false);
  const reload = async (manual = false) => {
    if (manual) setChecking(true);
    const n = ++seq.current;
    try { const v = await store.api.teams(); if (n === seq.current && store.isActive()) { setView(v); setError(""); store.confirmTeamCreation(v); store.confirmTeamChanges(v); } }
    catch (e) {
      if (n !== seq.current || !store.isActive()) return;
      const detail = errorText(e), unsupported = /not found|404/i.test(detail);
      setError(unsupported ? "" : detail);
      setView((v) => ({ ...v, tags: v?.tags || false, legacy_add: v?.legacy_add || false, status: unsupported ? "unsupported" : "unavailable", current: false, reason: detail, teams: v?.teams || [], at: v?.at || "", truncated: v?.truncated || false }));
    } finally {
      // A newer sync read can supersede a manual check. Only its result settles the list.
      if (n === seq.current) setChecking(false);
    }
  };
  useEffect(() => {
    if (!enabled) return;
    void reload();
    const stop = store.host.listen((e) => { if (e.type === "change") void reload(); });
    return () => { ++seq.current; stop(); };
  }, [store, enabled]);
  return { view, error, reload, checking };
}

const personLabel = (o: T.Overview | null, id: string) => o?.person?.person === id ? (o.person.label + " (you)")
  : o?.people?.find((p) => p.person === id)?.label || "Person " + id.slice(0, 8);

function TeamStatus({ view }: { view: T.TeamsView | null }) {
  if (!view) return <Hint>Reading people lists…</Hint>;
  if (view.current && view.status === "available") return null;
  const text: Record<string, string> = { unsupported: "This server does not support people lists.", unavailable: "The server could not be read. These are the last verified people lists.", conflict: "A signed record conflicts. Changes are frozen.", unknown: "People lists are not known yet." };
  return <p role="status" className="text-sm text-muted">{text[view.status] || "Shown as last verified; list records may have changed."}{view.reason && view.status !== "unsupported" && " " + view.reason}{view.at && !view.current && " As of " + view.at + "."}</p>;
}

export function TeamsSection({ titleRef }: { titleRef?: React.Ref<HTMLHeadingElement> }) {
  const store = useApp();
  const o = useStore(store, (s) => s.overview);
  const permissions = useLoad(() => store.api.workspace(), [o?.seq]);
  const { view, error, reload, checking } = useTeams();
  const check = () => reload(true);
  const [query, setQuery] = useState("");
  const [name, setName] = useState("");
  const [chosen, setChosen] = useState<string | null>(null);
  const changes = useStore(store, s => s.teamChanges);
  const pending = chosen ? changes?.[chosen] : undefined;
  const busy = !!pending && !pending.error;
  const creation = useStore(store, s => s.teamCreation);
  const creating = !!creation && !creation.error;
  const navigation = useRef(0), mounted = useRef(true);
  const choose = (id: string | null) => { ++navigation.current; setChosen(id); };
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; ++navigation.current; }; }, []);
  const [draft, setDraft] = useState<T.PersonRef[] | null>(null);
  const [selection, setSelection] = useState<{ id: string; name: string; error?: string } | null>(null);
  const selectionRequest = useRef(0);
  const [change, setChange] = useState<{ c: T.TeamChange; title: string; hint: string } | null>(null);
  const canonical = view?.teams?.find((t) => t.id === chosen);
  const team = canonical && pending?.change.op === "rename" && !pending.error ? { ...canonical, name: pending.change.name || canonical.name } : canonical;
  const act = async (c: T.TeamChange) => {
    if (busy) return;
    if (c.op === "create") {
      const selection = navigation.current, work = store.api.changeTeam(c);
      const pending = store.get().teamCreation?.change;
      try {
        const saved = await work;
        if (!mounted.current || !store.isActive() || !pending || store.get().teamCreation?.change !== pending) return;
        if (selection === navigation.current) setChosen(saved.id);
        void reload();
      } catch { /* shared creation error retains the exact name across navigation */ }
      return;
    }
    const original = view?.teams?.find(t => t.id === c.team);
    if (!original) { store.toast("This list is no longer in the current view.", "error"); return; }
    const work = store.changePeopleList(c, original), started = store.get().teamChanges?.[original.id];
    if (started && started.change !== changes?.[original.id]?.change) {
      setChange(null);
      if ((c.op === "delete" || c.op === "leave") && chosen === c.team) choose(null);
      if (c.op === "rename") setName(value => value.trim() === c.name ? "" : value);
    }
    try { await work; if (mounted.current && store.isActive()) void reload(); }
    catch (error) {
      if (store.isActive() && (!started || store.get().teamChanges?.[original.id]?.change === started.change)) store.toast(errorText(error), "error");
    }
  };
  const create = (e: FormEvent) => { e.preventDefault(); if (name.trim() && !creating && !busy) { void act({ op: "create", v: view?.tags ? 2 : 1, name: name.trim() }); setName(""); } };
  const select = async (source: { id: string; name: string }) => {
    const request = ++selectionRequest.current, self = o?.person?.person;
    choose(null);
    setDraft(null);
    setSelection({ id: source.id, name: source.name });
    try {
      const snapshot = await store.api.teamSnapshot([source.id]);
      if (request !== selectionRequest.current || !store.isActive()) return;
      setDraft((snapshot.persons || []).filter((p) => p.id !== self));
      setSelection(null);
    } catch (error) {
      if (request === selectionRequest.current && store.isActive()) setSelection({ id: source.id, name: source.name, error: errorText(error) });
    }
  };
  const closeDraft = () => { ++selectionRequest.current; setDraft(null); setSelection(null); };
  useEffect(() => () => { ++selectionRequest.current; }, []);
  const confirm = (c: T.TeamChange, title: string, hint: string) => setChange({ c, title, hint });
  return <>
    <PageHead title="People & agent lists" titleRef={titleRef} lead="Shared named sets. Everyone can use a list’s @tag to address its people and agents already in a chat." />
    <div className="space-y-3">
      <TeamStatus view={view} />
      {error && <p role="alert" className="text-danger">{error}</p>}
      {Object.entries(changes || {}).filter(([id]) => id !== team?.id).map(([id, p]) => <TeamChangeCard key={id} pending={p} reveal={!team} checking={checking} check={check} retry={() => act(p.change)} />)}
      {creation && <section aria-label="Pending people list"><Card className="p-3">
        <p className="break-words font-bold">{creation.change.name}</p>
        <p role={creation.error ? "alert" : "status"} className="mt-1 text-sm text-muted">{creation.error ? "Could not confirm this list. " + creation.error : creation.saved ? "List saved; checking the current list…" : "Creating this list…"}</p>
        {creation.error && <Hint>Check the current lists before retrying; the first attempt may have saved.</Hint>}
        {(creation.saved || creation.error) && <Button size="sm" variant="ghost" disabled={checking} onClick={check}>{checking ? "Checking lists…" : "Check people lists"}</Button>}
        {creation.error && <Button size="sm" variant="ghost" onClick={() => void act(creation.change)}>Try creating list again</Button>}
      </Card></section>}
      {o?.person && view && view.status !== "unsupported" && <form onSubmit={create} className="space-y-2">
        <label className="block font-semibold">New list name<input className={input} value={name} maxLength={64} onChange={(e) => setName(e.target.value)} /></label>
        <Hint>{view.tags ? "Choose its people and agents after creating it. You manage this list; everyone can use it." : "This server supports people lists. Update it to create mixed people and agent tags."}</Hint>
        <Button type="submit" disabled={busy || creating || !name.trim()}>Create list</Button>
      </form>}
      <label className="block font-semibold">Search people lists<input className={input} value={query} onChange={(e) => setQuery(e.target.value)} /></label>
      {(view?.teams || []).filter(t => changes?.[t.id]?.change.op !== "delete" || changes[t.id].error).map(t => changes?.[t.id]?.change.op === "rename" && !changes[t.id].error ? { ...t, name: changes[t.id].change.name || t.name } : t).filter((t) => t.name.toLowerCase().includes(query.toLowerCase())).sort((a, b) => Number(a.archived) - Number(b.archived) || a.name.localeCompare(b.name)).map((t) => <Card key={t.id} className="p-3">
        <button type="button" className="w-full min-w-0 text-left" onClick={() => { choose(t.id); setName(""); }}>
          <span className="block break-words font-bold">{t.name}</span>
          <span className="text-sm">{t.members?.length || 0} people · {t.agents?.length || 0} agents</span>
          <span className="ml-2 inline-flex flex-wrap gap-1">{t.archived && <Tag>Archived</Tag>}{t.conflict && <Tag>Frozen</Tag>}{changes?.[t.id] && !changes[t.id].error && ["join", "leave"].includes(changes[t.id].change.op) ? <Tag>{changes[t.id].change.op === "join" ? "Joining…" : "Leaving…"}</Tag> : t.manager ? <Tag>You manage</Tag> : t.member && <Tag>Member</Tag>}</span>
        </button>
      </Card>)}
      {view && !view.teams?.length && view.status !== "unsupported" && <Hint>No people lists yet.</Hint>}
      <Button variant="outline" disabled={checking} onClick={check}>{checking ? "Checking lists…" : "Read lists again"}</Button>
    </div>
    <Sheet open={!!team} onOpenChange={(v) => { if (!v) choose(null); }} title={team?.name || "People list"}>
      {team && <div className="space-y-3">
        <TeamStatus view={view} />
        {pending && <TeamChangeCard pending={pending} checking={checking} check={check} retry={() => act(pending.change)} />}
        {team.conflict && <Hint>Frozen: nothing changes until the conflicting signed record is resolved on the server.</Hint>}
        <TeamTargets team={team} legacyAdd={!!view?.legacy_add} busy={busy} pending={pending} act={act} />
        <ul aria-label="Members" className="space-y-3">
        {pending?.change.op === "add" && !pending.error && <li className="rounded-xl bg-sunken p-3"><p>{personLabel(o, pending.change.target || "")} <Tag>Adding…</Tag></p></li>}
        {pending?.change.op === "join" && !pending.error && <li className="rounded-xl bg-sunken p-3"><p>{personLabel(o, pending.person)} <Tag>Joining…</Tag></p></li>}
        {(team.members || []).filter(id => pending?.change.op !== "remove" || pending.error || pending.change.target !== id).map((id) => <li key={id} className="min-w-0 rounded-xl bg-sunken p-3">
          <p className="break-words font-semibold">{personLabel(o, id)} {pending && !pending.error && pending.change.target === id && pending.change.op.startsWith("manager-") ? <Tag>{pending.change.op === "manager-add" ? "Adding manager role…" : "Removing manager role…"}</Tag> : (team.managers || []).includes(id) && <Tag>Manager</Tag>}</p>
          {team.manager && !team.archived && !team.conflict && (team.version === 2 || id !== o?.person?.person) && <div className="mt-2 flex flex-wrap gap-2">
            <Button size="sm" variant="outline" disabled={busy} onClick={() => confirm({ team: team.id, op: (team.managers || []).includes(id) ? "manager-remove" : "manager-add", target: id }, "Change the manager role?", "Managers rename, delete and manage members. The server refuses removal of the last manager.")}>{(team.managers || []).includes(id) ? "Take manager role" : "Make manager"}</Button>
            <Button size="sm" variant="outline" disabled={busy} onClick={() => confirm({ team: team.id, op: "remove", target: id }, "Remove " + personLabel(o, id) + "?", "Removes them from this list. Their chat membership and permissions stay the same.")}>Remove</Button>
          </div>}
        </li>)}</ul>
        {team.version !== 2 && team.member && team.manager && team.managers?.length === 1 && <Hint>You are the only manager: the server refuses your leaving or losing the role until another manager exists.</Hint>}
        <div className="flex flex-wrap gap-2">
          {team.version !== 2 && o?.person && !team.archived && !team.conflict && <Button disabled={busy} onClick={() => void act({ team: team.id, op: team.member ? "leave" : "join" })}>{pending && !pending.error && ["join", "leave"].includes(pending.change.op) ? pending.change.op === "join" ? "Joining…" : "Leaving…" : team.member ? "Leave list" : "Join list"}</Button>}
          {(team.manager || permissions.data?.can_rename) && !team.conflict && <Button variant="outline" disabled={busy} onClick={() => confirm({ team: team.id, op: "delete" }, "Delete this people list?", "Only the list is deleted. Chats, messages and group membership stay as they are.")}>Delete list</Button>}
          {!team.archived && !team.conflict && !!team.members?.length && <Button variant="act" disabled={busy || !o?.groups} onClick={() => void select(team)}>Select for a conversation…</Button>}
        </div>
        {team.manager && !team.archived && !team.conflict && <form onSubmit={(e) => { e.preventDefault(); if (name.trim()) void act({ team: team.id, op: "rename", name: name.trim() }); }} className="space-y-2">
          <label className="block font-semibold">New name<input className={input} value={name} maxLength={64} onChange={(e) => setName(e.target.value)} /></label><Button type="submit" disabled={busy || !name.trim()}>Rename list</Button>
        </form>}
      </div>}
    </Sheet>
    <Confirm open={!!change} onOpenChange={(v) => { if (!v) setChange(null); }} title={change?.title || "Change people list?"} ok="Confirm change" onOk={() => { if (change) void act(change.c); }}>
      <p>{change?.hint}</p>
    </Confirm>
    <Sheet open={draft !== null || !!selection} onOpenChange={(v) => { if (!v) closeDraft(); }} title="New group" description="Choose who to invite. Each person decides whether to join.">
      {selection && <div className="space-y-3">
        <p role={selection.error ? "alert" : "status"}>{selection.error || "Reading the verified people in “" + selection.name + "”…"}</p>
        {selection.error && <Button variant="act" onClick={() => void select(selection)}>Try again</Button>}
      </div>}
      {draft && <NewGroupForm initialPeople={draft} onBack={closeDraft} onCreated={() => { closeDraft(); choose(null); }} />}
    </Sheet>
  </>;
}

type PendingTeamChange = NonNullable<State["teamChanges"]>[string];
function TeamChangeCard({ pending: p, reveal = true, checking, check, retry }: { pending: PendingTeamChange; reveal?: boolean; checking: boolean; check: () => Promise<void>; retry: () => Promise<void> }) {
  const store = useApp(), o = useStore(store, s => s.overview), c = p.change;
  const region = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    // Rename and lower member controls can be below a scrolled sheet's top.
    // Reveal this action/error once; saved replies never move the reader.
    // A card behind another selected list must not scroll that list or page.
    if (reveal) region.current?.scrollIntoView({ block: "nearest", behavior: "instant" });
  }, [c, p.error, reveal]);
  const person = personLabel(o, c.target || ""), agent = c.agent ? store.get().agentNames[c.agent.id] || "Agent " + c.agent.id.slice(0, 8) : "";
  const action: Record<string, string> = { rename: "Rename to “" + c.name + "”", add: "Add " + person, remove: "Remove " + person,
    "manager-add": "Give " + person + " the manager role", "manager-remove": "Remove " + person + "’s manager role",
    "agent-add": "Add " + agent, "agent-remove": "Remove " + agent, join: "Join list", leave: "Leave list", delete: "Delete list" };
  return <section ref={region} aria-label={"Pending change to " + p.original.name}><Card className="p-3">
    <p className="font-bold">{action[c.op] || "Change list"} · {p.original.name}</p>
    <p role={p.error ? "alert" : "status"} className="mt-1 text-sm text-muted">{p.error ? "Could not confirm this list change. " + p.error : p.saved ? "List change saved; checking current state…" : "Saving list change…"}</p>
    <Hint>List membership and permissions change after verification.</Hint>
    {(p.saved || p.error) && <Button variant="ghost" size="sm" disabled={checking} onClick={check}>{checking ? "Checking lists…" : "Check list change"}</Button>}
    {p.error && <Button variant="ghost" size="sm" onClick={() => void retry()}>Retry list change</Button>}
  </Card></section>;
}

function TeamTargets({team,legacyAdd,busy,pending,act}: {team:T.TeamView;legacyAdd:boolean;busy:boolean;pending?:PendingTeamChange;act:(c:T.TeamChange)=>Promise<void>}) {
  const store=useApp(),o=useStore(store,s=>s.overview);
  const people=useMemo(()=>[...(o?.person?[o.person]:[]),...(o?.people||[])].filter(p=>p.person && (p.state==="self"||p.state==="pinned")),[o?.person,o?.people]);
  const persons=useMemo(()=>[...new Map(people.map(p=>[p.person,p])).values()],[people]);
  const hosts=useMemo(()=>team.version===2?[...new Map(people.flatMap(p=>(p.devices||[]).map(d=>[d.address,{address:d.address,name:p.label+" · "+(d.name||d.address)}] as const))).values()]:[],[people,team.version]);
  const personOptions=useMemo(()=>{const members=new Set(team.members);return persons.filter(p=>!members.has(p.person!)).map(p=>({value:p.person!,label:p.label,search:[p.address,...(p.devices||[]).flatMap(d=>[d.name,d.address])].filter(Boolean).join(" ")}));},[persons,team.members]);
  const hostOptions=useMemo(()=>hosts.filter(h=>h.address!==o?.me.address).map(h=>({value:h.address,label:h.name})),[hosts,o?.me.address]);
  const [person,setPerson]=useState(""),[host,setHost]=useState(""),[agent,setAgent]=useState("");
  const catalog=useLoad(()=>team.version===2?store.api.agents(host):Promise.resolve(null),[host,team.version]);
  const catalogCurrent=!catalog.loading && catalog.data?.host===(host||o?.me.address);
  const available=catalogCurrent ? catalog.data?.agents||[] : [];
  const record=available.find(a=>a.record.id===agent)?.record;
  const canEdit=team.manager&&!team.archived&&!team.conflict&&(team.version===2||legacyAdd);
  const label=(a:T.TeamAgent)=>catalog.data?.agents?.find(x=>x.record.id===a.id&&x.record.host_key===a.host_key)?.record.label || store.get().agentNames[a.id] || "Agent "+a.id.slice(0,8);
  return <>
    <Hint>Everyone can use @{team.name}. It addresses only selected people{team.version===2?" and agents":""} already in that chat. Managed by {(team.managers||[]).map(id=>personLabel(o,id)).join(", ")}.</Hint>
    {team.version===2&&<ul aria-label="Agents in this list" className="space-y-2">
    {pending?.change.op==="agent-add"&&!pending.error&&pending.change.agent&&<li className="rounded-xl bg-sunken p-3">{label(pending.change.agent)} <Tag>Adding…</Tag></li>}
    {(team.agents||[]).filter(a=>pending?.change.op!=="agent-remove"||pending.error||pending.change.agent?.id!==a.id||pending.change.agent?.host!==a.host||pending.change.agent?.host_key!==a.host_key).map(a=><li key={a.host+"/"+a.host_key+"/"+a.id} className="rounded-xl bg-sunken p-3">
      <p className="break-words font-semibold">{label(a)}</p><p className="text-sm text-muted">{a.host}</p>
      {canEdit&&<Button size="sm" variant="outline" disabled={busy} onClick={()=>void act({team:team.id,op:"agent-remove",agent:a})}>Remove agent</Button>}
    </li>)}</ul>}
    {team.version!==2&&!team.manager&&<Hint>Only a manager can add people to this list.</Hint>}
    {team.version!==2&&team.manager&&!legacyAdd&&<Hint>Update the server to add people to this existing list.</Hint>}
    {team.version!==2&&canEdit&&<Hint>Adding a person keeps this list and its current roles. Older apps keep their last readable copy until they update. Chat membership and permissions stay the same.</Hint>}
    {canEdit&&<fieldset disabled={busy} className="space-y-2 rounded-xl border border-hairline p-3">
      <legend className="px-1 font-semibold">Add to this {team.version===2?"tag":"list"}</legend>
      <RosterSelect label="Person" noun="people" placeholder="Choose a person" options={personOptions} value={person} onChange={setPerson} />
      <Button size="sm" disabled={!person||busy} onClick={()=>{void act({team:team.id,op:"add",target:person});setPerson("");}}>Add person</Button>
      {team.version===2&&<>
      <RosterSelect label="Agent’s device" noun="devices" placeholder="This device" options={hostOptions} value={host} onChange={value=>{setHost(value);setAgent("");}} />
      <label className="block">Agent<select aria-label="Agent" className={input} value={agent} disabled={!catalogCurrent} onChange={e=>setAgent(e.target.value)}><option value="">{catalog.loading ? "Reading agents…" : "Choose an agent"}</option>{available.filter(a=>a.enabled&&!team.agents?.some(x=>x.id===a.record.id&&x.host===a.record.host&&x.host_key===a.record.host_key)).map(a=><option key={a.record.id} value={a.record.id}>{a.record.label}</option>)}</select></label>
      {catalog.error&&<p role="alert" className="text-sm text-danger">{catalog.error}</p>}
      <Button size="sm" disabled={!record||busy} onClick={()=>{if(record){void act({team:team.id,op:"agent-add",agent:{id:record.id,host:record.host,host_key:record.host_key}});setAgent("");}}}>Add agent</Button>
      </>}
    </fieldset>}
  </>;
}

// Keep the native chooser small, with full-roster search and explicit paging.
// A selected exact ID/address stays selectable while another search is shown.
function RosterSelect({ label, noun, placeholder, options, value, onChange }: {
  label: string; noun: string; placeholder: string; options: { value: string; label: string; search?: string }[];
  value: string; onChange: (value: string) => void;
}) {
  const pageSize = 40;
  const [query, setQuery] = useState("");
  const [searching, setSearching] = useState(false);
  const chooser = useRef<HTMLSelectElement>(null);
  const searchToggle = useRef<HTMLButtonElement>(null);
  const [limit, setLimit] = useState(pageSize);
  const matches = useMemo(() => {
    const q = query.trim().toLowerCase();
    return q ? options.filter(o => (o.label + " " + o.value + " " + (o.search || "")).toLowerCase().includes(q)) : options;
  }, [options, query]);
  const shown = matches.slice(0, limit);
  const chosen = options.find(o => o.value === value);
  if (chosen && !shown.some(o => o.value === value)) shown.push(chosen);
  return <div className="space-y-2">
    <label className="block">{label}<select ref={chooser} aria-label={label} className={input} value={value} onChange={e => onChange(e.target.value)}>
      <option value="">{placeholder}</option>{shown.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
    </select></label>
    {(options.length > pageSize || searching) && <Hint>Search all {options.length} {noun} by name{noun === "people" ? ", person ID or device address" : " or address"}.</Hint>}
    {searching && <label className="block text-sm">Search all {noun}<input type="search" autoFocus className={input} value={query} onChange={e => { setQuery(e.target.value); setLimit(pageSize); }} /></label>}
    {(searching || options.length > pageSize) && <Button ref={searchToggle} size="sm" variant="outline" onClick={() => {
      if (!searching) { setSearching(true); return; }
      // Move focus before removing the input, so the modal needn't restore it.
      (options.length > pageSize ? searchToggle.current : chooser.current)?.focus({preventScroll:true});
      setSearching(false); setQuery(""); setLimit(pageSize);
    }}>{searching ? <>Close {noun} search</> : <>Search all {noun}</>}</Button>}
    {searching && !matches.length && <Hint>No matching {noun}.</Hint>}
    {matches.length > limit && <Button size="sm" variant="outline" onClick={() => setLimit(n => n + pageSize)}>Show more {noun} ({matches.length - limit})</Button>}
  </div>;
}

export function TeamPeople({ selected, onChange, excluded = [], disabled = false, showSelected = true, onPendingChange }: {
  selected: Pick<T.PersonRef, "id">[]; onChange: (p: Pick<T.PersonRef, "id">[]) => void; excluded?: string[]; disabled?: boolean; showSelected?: boolean; onPendingChange?: (pending: boolean) => void;
}) {
  const store = useApp();
  const o = useStore(store, (s) => s.overview);
  const { view, error } = useTeams();
  const [team, setTeam] = useState("");
  type Selection = { id: string; name: string; owner: string; omitted: Set<string>; error?: string };
  const [selection, setSelection] = useState<Selection | null>(null);
  const request = useRef<Selection | null>(null), selectionRef = useRef<Selection | null>(null);
  const busy = !!selection && !selection.error;
  const [at, setAt] = useState(0);
  const selectionRegion = useRef<HTMLElement>(null);
  // Reveal feedback, not the later action row: moving Cancel beneath Add's
  // pointer turns a rapid repeated Add into an unintended cancellation.
  useLayoutEffect(() => { selectionRegion.current?.querySelector('[role="status"], [role="alert"]')?.scrollIntoView({ block: "nearest", behavior: "instant" }); }, [selection]);
  const latest = useRef({ selected, excluded, disabled, onChange });
  useLayoutEffect(() => {
    const pending = selectionRef.current;
    if (pending) {
      const chosen = new Set(selected.map(p => p.id));
      for (const p of latest.current.selected) if (!chosen.has(p.id)) pending.omitted.add(p.id);
      for (const p of selected) pending.omitted.delete(p.id);
    }
    latest.current = { selected, excluded, disabled, onChange };
  }, [selected, excluded, disabled, onChange]);
  const clear = () => { request.current = null; selectionRef.current = null; setSelection(null); onPendingChange?.(false); };
  useLayoutEffect(() => {
    clear(); setAt(0);
    return () => { request.current = null; selectionRef.current = null; onPendingChange?.(false); };
  }, [store, o?.person?.person]);
  useLayoutEffect(() => { if (disabled) clear(); }, [disabled]);
  const add = async (retry?: Selection) => {
    const source = view?.teams?.find(t => t.id === team), owner = store.get().overview?.person?.person;
    if (request.current || disabled || !view?.current || !owner || !store.isActive() || (retry && retry.owner !== owner) || (!retry && !source)) return;
    const pending = { id: retry?.id || source!.id, name: retry?.name || source!.name, owner, omitted: retry?.omitted || new Set<string>() };
    request.current = pending; selectionRef.current = pending; setSelection(pending); setTeam(""); setAt(0); onPendingChange?.(true);
    const current = () => request.current === pending && store.isActive() && store.get().overview?.person?.person === owner && !latest.current.disabled;
    try {
      const snap = await store.api.teamSnapshot([pending.id]);
      if (!current()) return;
      const props = latest.current, all = new Map(props.selected.map(p => [p.id, p]));
      for (const p of snap.persons || []) if (p.id !== owner && !props.excluded.includes(p.id) && !pending.omitted.has(p.id)) all.set(p.id, p);
      props.onChange([...all.values()]); clear(); setAt(snap.at);
    } catch (e) {
      if (current()) { request.current = null; const failed = { ...pending, error: errorText(e) }; selectionRef.current = failed; setSelection(failed); }
    }
  };
  return <fieldset disabled={disabled} className="space-y-2 rounded-xl border border-hairline p-3">
    <legend className="px-1 font-semibold">Add people from a list</legend>
    <TeamStatus view={view} />
    <label className="block text-sm">People list<select className={input} disabled={busy} value={team} onChange={(e) => setTeam(e.target.value)}>
      <option value="">Choose a people list</option>{(view?.teams || []).filter((t) => t.listed && !t.archived && !t.conflict).map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
    </select></label>
    <Button size="sm" type="button" disabled={!team || !view?.current || busy || disabled} onClick={() => void add()}>Add list’s people</Button>
    {selection && <section ref={selectionRegion} aria-label={"Pending selection from " + selection.name} className="space-y-2 rounded-xl bg-sunken p-3">
      <p className="font-semibold">{selection.name}</p>
      <p role={selection.error ? "alert" : "status"}>{selection.error ? "Could not select this list’s people. " + selection.error : "Checking this list’s current people…"}</p>
      <Hint>Review the selected people before sending invitations.</Hint>
      <div className="flex flex-wrap gap-2">
        {selection.error && <Button size="sm" variant="outline" onClick={() => void add(selection)}>Retry list selection</Button>}
        <Button size="sm" variant="outline" onClick={clear}>Cancel list selection</Button>
      </div>
    </section>}
    {error && <p role="alert" className="text-sm text-danger">{error}</p>}
    {at > 0 && <Hint>People added from this list on {new Date(at * 1000).toLocaleString()}. Later list edits won’t change your choices.</Hint>}
    {showSelected && <ul aria-label="Selected people" className="flex flex-wrap gap-2">{selected.map((p) => <li key={p.id} className="flex min-w-0 items-center gap-2">
      <span className="min-w-0 flex-1 break-words">{personLabel(o, p.id)}</span><Button variant="outline" size="sm" disabled={disabled} onClick={() => onChange(selected.filter((x) => x.id !== p.id))}>Remove {personLabel(o, p.id)}</Button>
    </li>)}</ul>}
    {showSelected && <Hint>Only selected people will receive an invitation. They decide whether to join.</Hint>}
  </fieldset>;
}
