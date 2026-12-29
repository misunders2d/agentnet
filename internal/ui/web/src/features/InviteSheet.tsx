// "Bring someone in": choose a person or an agent, choose exactly what they
// may see, and explicitly choose guest or permanent group membership.
// Nothing joins until the
// right person says yes; the sheet says who that is.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { IconAt, IconInfoCircle, IconLock, IconPaperclip, IconSearch, IconCheck } from "@tabler/icons-react";
import { errorText, type T } from "../api";
import { useAgentNames, useApp } from "../context";
import { useStore, type Store } from "../store";
import { invitationResult, type InvitationSend, type InvitationTarget } from "../invitation-sends";
import { AgentAvatar, PersonAvatar } from "../ui/Avatar";
import { Button } from "../ui/Button";
import { Sheet } from "../ui/Sheet";
import { TASK_KEYS_MAX, capFor, catalogHosts, pool, routeFor, taskKeys, taskPeople, useCatalogs, type Candidate, type HumanInviteMode, type Route, type TaskPerson } from "./InviteSheet.candidates";
import { Checklist, ContextChoice, Preview, sinceShared, type Mode } from "./InviteSheet.context";
import { inviteAfterText, inviteScopeCopy } from "./InviteSheet.scope";
import { dueText, localInput } from "../model";
import { callName, canBringIn, plural, shareable } from "./RoomPanel.model";
import { TeamPeople } from "./Teams";

export function InviteSheet() {
  const store = useApp();
  const invite = useStore(store, (s) => s.invite);
  // Keep the last invitation drawn while the sheet slides away.
  const [kept, setKept] = useState(invite);
  useEffect(() => { if (invite) setKept(invite); }, [invite]);
  const shown = invite || kept;
  if (!shown) return null;
  return <InviteFlow key={seq(shown)} invite={shown} open={!!invite} />;
}

const seqs = new WeakMap<object, number>();
let next = 0;
const seq = (o: object) => seqs.get(o) ?? (seqs.set(o, ++next), next);

type Invite = NonNullable<ReturnType<Store["get"]>["invite"]>;

function InviteFlow({ invite, open }: { invite: Invite; open: boolean }) {
  const store = useApp();
  const [contentReady, setContentReady] = useState(false);
  useEffect(() => {
    if (!open || invite.checking) return;
    // Commit the destination and its Close control before directory matching,
    // catalog replies and the full picker compete for its first frame.
    let timer: ReturnType<typeof setTimeout> | undefined;
    const frame = requestAnimationFrame(() => { timer = setTimeout(() => setContentReady(true), 0); });
    return () => { cancelAnimationFrame(frame); if (timer !== undefined) clearTimeout(timer); };
  }, [open, invite.checking]);
  const submission = useStore(store, s => s.invitationSends?.[invite.conv]);
  const busy = !!submission && !submission.done && !submission.error;
  const o = useStore(store, (s) => s.overview);
  const openDM = useStore(store, (s) => s.dm);
  const conn = useStore(store, (s) => s.conn);
  const invitations = useStore(store, (s) => s.invitations);
  const names = useAgentNames();

  // The conversation: the open one, or loaded here when the sheet was opened for another.
  const [loaded, setLoaded] = useState<T.DMThread | null>(null);
  const [loadError, setLoadError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const t = openDM?.id === invite.conv ? openDM : loaded;
  useEffect(() => {
    if (!contentReady || !open) return;
    if (openDM?.id === invite.conv) return;
    let alive = true;
    setLoadError("");
    store.api.dm(invite.conv).then((d) => { if (alive) setLoaded(d); }).catch((e) => { if (alive) setLoadError(errorText(e)); });
    return () => { alive = false; };
  }, [invite.conv, attempt, contentReady, open]);

  const guest = t?.role === "human_guest";
  const allowed = canBringIn(t, invite.topic || "");
  const hosts = useMemo(() => (contentReady && t && o ? catalogHosts(t, o) : []), [t?.id, o?.seq, contentReady]);
  const catalogs = useCatalogs(store.api, hosts, !submission && contentReady && open && allowed && !!o?.agents);
  const [humanMode, setHumanMode] = useState<HumanInviteMode>("guest");
  const [scope, setScope] = useState<"topic" | "chat">(invite.topic !== undefined ? "topic" : "chat");
  const selectedTopic = invite.topic || "";
  const topic = guest || scope === "topic" ? selectedTopic : undefined;
  const mainRoot = t ? store.personMain(t) : "";
  const scopeCopy = useMemo(() => inviteScopeCopy(t, o, selectedTopic, mainRoot), [t, o, selectedTopic, mainRoot]);
  const topicName = scopeCopy.topicName;
  const admin = t?.kind === "group" && !!t.members?.some(m => m.person === o?.person?.person && m.admin);
  const [sent, setSent] = useState<{ key: string; name: string }[]>([]); // people invited to a group from this sheet
  const p = useMemo(() => {
    if (submission || !contentReady || !t || !o) return null;
    const x = pool(t, o, catalogs, names, invitations, store.host.platform, humanMode, topic);
    // Until the invitation list catches up, someone just invited stays marked here.
    const asked = new Set(sent.map((s) => s.key));
    return { ...x, candidates: x.candidates.map((c) => (asked.has(c.key) && !c.unavailable ? { ...c, unavailable: "Invited · waiting for them to accept" } : c)) };
  }, [t, o, catalogs, names, invitations, sent, humanMode, topic, contentReady, submission]);

  // Who to preselect ("Bring back") and what the selection is ("Since they left").
  const preset = { who: invite.who || "", label: invite.label || "" };
  const [choice, setChoice] = useState("");
  const [query, setQuery] = useState("");
  const pickable = (k: string) => !!p?.candidates.some((c) => c.key === k && !c.unavailable);
  const chosenKey = choice || (pickable(preset.who) ? preset.who : p?.pick || "");
  const c = p?.candidates.find((x) => x.key === chosenKey);

  const [mode, setMode] = useState<Mode>(invite.selected?.length ? "selected" : "recent");
  const [recent, setRecent] = useState(10);
  const [since, setSince] = useState(() => localInput(new Date(Date.now() - 24 * 3600e3))); // "Since a date": a day ago to start
  // Who may use your own agent without asking, per candidate: it starts with
  // you; anyone else is a tap of yours. Someone else's agent is its owner's
  // to share (owner, December 24, 2026), so nothing is chosen for it here.
  const [tasksFor, setTasksFor] = useState<{ cand: string; chosen: Set<string> } | null>(null);
  const [selected, setSelected] = useState(() => new Set(invite.selected || []));
  const [selection, setSelection] = useState(invite.selected?.length ? preset.label : ""); // what the selection is, until changed
  const [note, setNote] = useState("");
  const [filesOk, setFilesOk] = useState("");
  const [error, setError] = useState("");
  const [teamPeople, setTeamPeople] = useState<Pick<T.PersonRef, "id">[]>([]);
  const [teamPeoplePending, setTeamPeoplePending] = useState(false);
  const [teamHistory, setTeamHistory] = useState(false);

  const route: Route | null = c && t ? routeFor(c, t, humanMode) : null;
  const [guestCheck,setGuestCheck]=useState<T.GuestCheck|null>(null);
  const [checkError,setCheckError]=useState("");
  useEffect(()=>{let alive=true;setGuestCheck(null);setCheckError("");if(route==="guest"&&c?.person?.address&&t)store.api.checkGuest({conv:t.id,host:c.person.address}).then(v=>{if(alive)setGuestCheck(v);}).catch(e=>{if(alive)setCheckError(errorText(e));});return()=>{alive=false;};},[route,c?.key,t?.id]);
  // Group history carried to people needs an exact group_ref; an agent's grant
  // names messages by id, so other agents' messages and their files count too.
  const needsGroupRef = !guest && (route === "group" || (t?.kind === "group" && (route !== "agent" || teamHistory)));
  const [refs, setRefs] = useState<Map<string, T.GroupHistoryRef> | null>(null);
  const [refsError, setRefsError] = useState("");
  useEffect(() => {
    if (!open || !contentReady || !t || !needsGroupRef || submission) return;
    let alive = true;
    setRefsError("");
    store.api.dm(t.id, { groupRefs: true })
      .then((d) => { if (alive) setRefs(new Map((d.messages || []).flatMap((m) => (m.group_ref ? [[m.id, m.group_ref] as const] : [])))); })
      .catch((e) => { if (alive) setRefsError(errorText(e)); });
    return () => { alive = false; };
  }, [t?.id, t?.messages, needsGroupRef, contentReady, open, attempt, !!submission]);
  const refsWait = needsGroupRef && !refs; // until then nothing says how much can be shared
  const list = useMemo(() => (contentReady && t ? shareable(t).filter((m) => (topic === undefined || (m.topic || "") === topic) && (!needsGroupRef || !!refs?.has(m.id))) : []), [t, topic, needsGroupRef, refs, contentReady]);
  const sharedRefs = () => shared.flatMap((m) => refs?.get(m.id) || []);
  const cap = t?.kind === "group" && teamPeople.length > 0 && teamHistory ? capFor("group") : route ? capFor(route) : 200;
  const max = Math.min(cap, list.length);
  const count = Math.min(recent, max);
  const picked = list.filter((m) => selected.has(m.id));
  const sinceSel = sinceShared(list, since, cap);
  const shared = mode === "recent" ? list.slice(list.length - count) : mode === "since" ? sinceSel.shared : picked;
  const tooMany = mode === "selected" && picked.length > cap;
  // An invalid or future cutoff shares nothing and blocks the invitation: never a different slice.
  const sinceBad = mode === "since" && !!sinceSel.problem;
  const files = shared.reduce((n, m) => n + (m.attachments?.length || 0), 0);
  const filesKey = shared.filter((m) => m.attachments?.length).map((m) => m.id).join(",");
  const needFiles = files > 0 && filesOk !== filesKey;
  const gapless = mode === "recent" || mode === "since" || (picked.length > 0 && list.indexOf(picked[picked.length - 1]) - list.indexOf(picked[0]) === picked.length - 1 && picked[picked.length - 1] === list[list.length - 1]);

  const shownName = c ? (c.kind === "agent" ? callName(c.name) : c.name) : "";
  const Who = c ? c.name : "They";
  const after = inviteAfterText(scopeCopy, topic, route, t);
  const offline = conn !== "live";
  const now = route === "agent" && !!c?.mine && !c.alreadyHere; // your own agent joins in this one step

  const people = useMemo(() => (contentReady && t && o && !guest ? taskPeople(t, o) : []), [t, o, guest, contentReady]);
  const chosenTasks = c && tasksFor?.cand === c.key ? tasksFor.chosen : new Set(c?.mine ? people.filter((x) => x.me).map((x) => x.key) : []);
  const tasksFrom = route === "agent" && c?.mine ? taskKeys(people, chosenTasks) : [];
  const tooManyKeys = tasksFrom.length > TASK_KEYS_MAX;
  const toggleTasks = (key: string) => {
    if (!c) return;
    const next = new Set(chosenTasks);
    if (next.has(key)) next.delete(key); else next.add(key);
    setTasksFor({ cand: c.key, chosen: next });
  };

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (p?.candidates || []).filter((x) => !q || (x.name + " " + x.subtitle).toLowerCase().includes(q));
  }, [p, query]);

  async function submit(targets: InvitationTarget[]) {
    if (!open || store.get().invite !== invite || !store.isActive() || busy) return;
    setError("");
    const person = store.get().overview?.person?.person;
    try {
      const result = await store.sendInvitations(invite.conv, targets);
      // A finished old dialog cannot close a newly opened invitation. The
      // retained result remains available after Close or workspace navigation.
      if (store.isActive() && store.get().overview?.person?.person === person && store.get().invite === invite && targets.length === 1 && targets[0].route !== "group") {
        store.clearInvitationSend(invite.conv, result.targets);
        store.closeInvite();
      }
    } catch (e) {
      if (store.isActive() && store.get().invite === invite && !store.get().invitationSends?.[invite.conv]) setError(errorText(e));
    }
  }
  function bring() {
    if (!c || !t || !route || !allowed || !ready) return;
    const who = { key: c.key, name: shownName };
    if (route === "agent") void submit([{ ...who, route, joinOwn: now, more: !!c.alreadyHere,
      input: { conv: t.id, ...(topic !== undefined ? { topic } : {}), host: c.host!, ...(c.agentId ? { agent_id: c.agentId } : {}), share: shared.map(m => m.id), tasks_from: tasksFrom, note: note.trim() } }]);
    else if (route === "guest") void submit([{ ...who, route,
      input: { conv: t.id, ...(topic !== undefined ? { topic } : {}), host: c.person!.address, share: shared.map(m => m.lid || m.id), note: note.trim() } }]);
    else void submit([{ ...who, route, input: { conv: t.id, person: c.person!.person!, history: shared.length ? { refs: sharedRefs() } : {} } }]);
  }
  function bringTeamPeople() {
    if (topic !== undefined || !t || t.kind !== "group" || !allowed || busy || offline || teamPeoplePending || !teamPeople.length || teamHistory && (refsWait || tooMany || needFiles || sinceBad)) return;
    void submit(teamPeople.map(who => ({ key: "p:" + who.id, name: o?.people?.find(p => p.person === who.id)?.label || "Person " + who.id.slice(0, 8), route: "group",
      input: { conv: t.id, person: who.id, history: teamHistory && shared.length ? { refs: sharedRefs() } : {} } })));
  }
  function finishSubmission() {
    if (!submission) return;
    const confirmed = submission.targets.slice(0, submission.next).filter(t => t.route === "group");
    setSent(xs => [...xs, ...confirmed.map(t => ({ key: t.key, name: t.name }))]);
    setTeamPeople(ps => ps.filter(p => !confirmed.some(t => t.key === "p:" + p.id)));
    setChoice("-"); setNote("");
    store.clearInvitationSend(invite.conv, submission.targets);
  }

  // The click itself replaces the problem with the pending text: cleared only
  // in the effect, a quick answer could overtake it on a busy device.
  const refsNote = refsError ? <Problem text={refsError} onRetry={() => { setRefsError(""); setAttempt((n) => n + 1); }} /> : <p role="status" className="mt-2.5 text-[14px] text-muted">Checking which messages can be shared…</p>;
  const body = submission ? <InvitationProgress pending={submission} reveal={open} offline={offline} retry={() => void submit(submission.targets)} finish={finishSubmission} close={() => store.closeInvite()} /> : !contentReady ? <Quiet>Opening the invitation picker…</Quiet> : !t ? (
    loadError ? <Problem text={loadError} onRetry={() => { setLoadError(""); setAttempt((n) => n + 1); }} /> : <Quiet>Opening this chat…</Quiet>
  ) : !allowed ? (
    <Quiet>{t.frozen ? "This chat can’t change right now, so no one can be brought in." : guest ? "Open your accepted topic to bring in your own agent." : "Only the people in this chat can bring someone in."}</Quiet>
  ) : (
    <>
      {guest && <p className="mb-4 text-sm text-text-2">Bring your own agent into {topicName}. It leaves when your visit ends. Share only messages you can already see here.</p>}
      <fieldset className="mb-4 space-y-2">
        <legend className="font-bold">Where can they take part?</legend>
        <label className="flex min-h-12 items-start gap-3 rounded-xl stroke bg-surface p-3">
          <input type="radio" name="invite-scope" checked={guest || scope === "topic"} disabled={busy || guest} onChange={() => { setScope("topic"); setHumanMode("guest"); setTeamPeople([]); setError(""); }} className="mt-1" />
          <span><b>Only this topic: {topicName}</b><span className="block text-sm text-text-2">{scopeCopy.topicDescription}</span></span>
        </label>
        <label className="flex min-h-12 items-start gap-3 rounded-xl stroke bg-surface p-3">
          <input type="radio" name="invite-scope" checked={!guest && scope === "chat"} disabled={busy || guest} onChange={() => { setScope("chat"); setError(""); }} className="mt-1" />
          <span><b>{scopeCopy.chatLabel}</b><span className="block text-sm text-text-2">{scopeCopy.chatDescription}</span></span>
        </label>
      </fieldset>
      {!guest && t.kind === "group" && scope === "chat" && <fieldset className="mb-4 space-y-2">
        <legend className="font-bold">How should people join?</legend>
        <label className="flex min-h-12 items-start gap-3 rounded-xl stroke bg-surface p-3">
          <input type="radio" name="human-invite-mode" value="guest" checked={humanMode === "guest"} disabled={busy} onChange={() => { setHumanMode("guest"); setTeamPeople([]); setError(""); }} className="mt-1" />
          <span><b>Invite as a guest</b><span className="block text-sm text-text-2">Choose earlier messages to share. They see who is in the group and new messages while here; any member can end their visit.</span></span>
        </label>
        <label className="flex min-h-12 items-start gap-3 rounded-xl stroke bg-surface p-3">
          <input type="radio" name="human-invite-mode" value="member" checked={humanMode === "member"} disabled={busy || !admin} onChange={() => { setHumanMode("member"); setError(""); }} className="mt-1" />
          <span><b>Add as a permanent member</b><span className="block text-sm text-text-2">They join the team and receive future group messages.{!admin && " Only an admin can add members."}</span></span>
        </label>
        <p className="text-sm text-muted">Agents join as group members; their owners decide what runs.</p>
      </fieldset>}
      {t.kind === "group" && humanMode === "member" && admin && <section aria-label="Invite team people" className="mb-4 space-y-2">
        <TeamPeople key={t.id} selected={teamPeople} onChange={setTeamPeople} disabled={!open || busy || offline} onPendingChange={setTeamPeoplePending}
          excluded={[...(t.members || []).map((p) => p.person!), ...sent.map((p) => p.key.slice(2)), ...(invitations || []).filter((i) => i.conv === t.id && i.direction === "out" && i.status === "pending").map((i) => i.target)]} />
        {!!teamPeople.length && <>
          <label className="flex min-h-11 items-center gap-2 font-semibold"><input type="checkbox" checked={teamHistory} onChange={(e) => setTeamHistory(e.target.checked)} />Share reviewed history with these people</label>
          {teamHistory && (refsWait ? refsNote : <>
            <ContextChoice mode={mode} onMode={setMode} recent={count} max={max} onRecent={setRecent} picked={picked.length} label={selection} available={list.length}
              since={since} onSince={setSince} sinceCount={sinceSel.total} sinceProblem={sinceSel.problem} cap={cap} />
            {mode === "selected" && <Checklist list={list} t={t} o={o} names={names} selected={selected} onClear={() => setSelected(new Set())} onToggle={(id) => setSelected((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; })} />}
            <Preview who="These people" shared={shared} after="Once they accept, they see all new group messages." t={t} o={o} names={names} gapless={gapless}
              limit={mode === "since" && sinceSel.over ? "Only the newest " + cap + " since " + dueText(since) + " are shared: that’s the most one invitation carries." : undefined} />
            {files > 0 && <label className="flex min-h-11 items-center gap-2"><input type="checkbox" checked={!needFiles} onChange={(e) => setFilesOk(e.target.checked ? filesKey : "")} />Also share the files on these messages</label>}
          </>)}
          <HintForTeams count={teamPeople.length} />
          {teamHistory && tooMany && <p role="alert" className="text-sm text-danger">Choose at most {cap} history messages for each invitation.</p>}
          {teamHistory && !refsWait && <SharedSummary shared={shared} total={mode === "since" ? sinceSel.total : shared.length} problem={sinceBad ? sinceSel.problem : undefined} />}
          <Button variant="act" disabled={busy || offline || teamPeoplePending || teamHistory && (refsWait || tooMany || needFiles || sinceBad)} onClick={() => void bringTeamPeople()}>Invite selected team people</Button>
        </>}
      </section>}
      <label className="relative mt-1 block">
        <span className="sr-only">Search people and agents</span>
        <IconSearch size={20} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-text-2" aria-hidden="true" />
        <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search people & agents" autoComplete="off"
          className="h-12 w-full rounded-2xl stroke bg-surface pl-11 pr-4 text-[16px] text-ink outline-none placeholder:text-muted focus-visible:outline-3 focus-visible:outline-agent-ink lg:text-[15px]" />
      </label>

      <Candidates key={query.trim() + "/" + humanMode + "/" + scope + "/" + selectedTopic} list={visible} chosen={chosenKey} onChoose={(k) => { setChoice(k); setError(""); }} note={query ? "" : p?.peopleNote || ""}
        loading={catalogs.loading} query={query.trim()} total={p?.candidates.length || 0} />

      {c && route && (
        <div className="fade-in" key={route}>
          {c.broadAccess && <p className="mt-3 rounded-xl bg-sunken p-3 text-sm">{c.name} already has a {scopeCopy.hasMultipleRoots ? "whole-conversation" : "whole-chat"} invitation. This separate topic invitation does not remove that access; remove the earlier invitation from “In this chat” to narrow it.</p>}
          <h3 className="mt-5 font-display text-[18px] font-bold leading-tight">{c.alreadyHere ? "Share more messages with " : "What can "}{shownName}{c.alreadyHere ? "" : " see?"}</h3>
          {route === "group" && (
            <p className="mt-1.5 flex gap-2 rounded-xl bg-sunken px-3 py-2 text-[14px] font-semibold text-text-2">
              <IconInfoCircle size={17} className="mt-px shrink-0" aria-hidden="true" />
              You chose permanent membership. Once they accept, they receive new group messages until they leave or an admin removes them.
            </p>
          )}
          {refsWait ? refsNote : list.length === 0 ? (
            <p className="mt-2.5 flex gap-2 rounded-2xl border-2 border-dashed border-outline/35 bg-surface/70 px-3 py-2.5 text-[14px] font-semibold text-text-2">
              <IconLock size={17} className="mt-0.5 shrink-0" aria-hidden="true" />
              <span>No earlier messages are available in this scope.{route === "group" ? "" : " " + after}</span>
            </p>
          ) : (
          <div className="mt-2.5">
            <ContextChoice mode={mode} onMode={setMode} recent={count} max={max} onRecent={setRecent} picked={picked.length} label={selection} available={list.length}
              since={since} onSince={setSince} sinceCount={sinceSel.total} sinceProblem={sinceSel.problem} cap={cap} />
          </div>
          )}
          {!refsWait && mode === "selected" && (
            <Checklist list={list} t={t} o={o} names={names} selected={selected} onClear={() => { setSelected(new Set()); setSelection(""); }}
              onToggle={(id) => { setSelection(""); setSelected((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; }); }} />
          )}
          {tooMany && <p role="alert" className="mt-2 text-[14px] font-semibold text-danger">Pick at most {cap} messages here.</p>}
          {!refsWait && mode === "selected" && selected.size > picked.length && (
            <p className="mt-2 text-[14px] text-muted">{plural(selected.size - picked.length, "picked message")} can’t be shared this way and will stay private.</p>
          )}
          {!tooMany && list.length > 0 && <Preview key={mode + count + picked.length + (mode === "since" ? since : "")} who={Who} shared={shared} after={after} t={t} o={o} names={names} gapless={gapless}
            limit={mode === "since" && sinceSel.over ? "Only the newest " + cap + " since " + dueText(since) + " are shared: that’s the most one invitation carries." : undefined} />}
          {files > 0 && (
            <label className="mt-3 flex min-h-11 cursor-pointer items-center gap-3 rounded-2xl stroke bg-surface px-3 py-2 has-[:focus-visible]:outline-3 has-[:focus-visible]:outline-agent-ink">
              <input type="checkbox" className="sr-only" checked={!needFiles} onChange={(e) => setFilesOk(e.target.checked ? filesKey : "")} />
              <span aria-hidden="true" className={"grid size-[22px] shrink-0 place-items-center rounded-md border-[1.5px] border-outline " + (!needFiles ? "bg-act text-act-ink" : "bg-surface")}>{!needFiles && <IconCheck size={15} stroke={3} />}</span>
              <IconPaperclip size={18} className="shrink-0 text-text-2" aria-hidden="true" />
              <span className="text-[14px] font-semibold">Also share the {plural(files, "file")} on these messages</span>
            </label>
          )}
          {route === "agent" && (c.mine ? people.length > 0 && (
            <TaskChoice people={people} chosen={chosenTasks} onToggle={toggleTasks} keys={tasksFrom.length} />
          ) : (
            <p className="mt-4 text-[14px] text-text-2">{c.ownerName || "Its owner"} decides who can use it. Until then, each question or task waits for their OK.</p>
          ))}
          {route !== "group" && !c.alreadyHere && (
            <label className="mt-3 flex h-12 items-center gap-2 rounded-2xl stroke bg-surface px-3.5 has-[:focus-visible]:outline-3 has-[:focus-visible]:outline-agent-ink">
              <span className="shrink-0 text-[14px] font-extrabold text-text-2">Why?</span>
              <input value={note} onChange={(e) => setNote(e.target.value)} maxLength={200} autoComplete="off" placeholder={"A note for " + (route === "agent" ? "it" : "them") + " (optional)"}
                className="min-w-0 flex-1 bg-transparent text-[16px] text-ink outline-none placeholder:text-muted lg:text-[15px]" />
            </label>
          )}
        </div>
      )}
    </>
  );

  const groupGuestBlocked = route === "guest" && t?.kind === "group" && guestCheck && !guestCheck.ready;
  const sinceBlocks = sinceBad && list.length > 0;
  const ready = !!c && !c.unavailable && !refsWait && !tooMany && !tooManyKeys && !needFiles && !sinceBlocks && !offline && !busy && (route !== "guest" || !!guestCheck) && !groupGuestBlocked;
  const footer = !submission && contentReady && t && allowed ? (
    <div>
      {sent.length > 0 && !error && (
        <p role="status" className="mb-2 flex items-start gap-2 rounded-xl bg-ok-bg px-3 py-2 text-[14px] font-semibold text-ok-ink">
          <IconCheck size={18} stroke={2.6} className="mt-px shrink-0" aria-hidden="true" />
          <span>Invited {joinNames(sent.map((s) => s.name))}. {sent.length === 1 ? "They become a member" : "Each becomes a member"} once they accept.{c ? "" : " Choose someone else, or you’re done."}</span>
        </p>
      )}
      {route === "guest" && <p role="status" className="text-sm text-muted">{checkError || (groupGuestBlocked ? "Update the guest’s app and all group members’ devices before inviting a guest. Nothing has been sent." : guestCheck?.text) || (!guestCheck ? "Checking their app…" : "")}</p>}
      {error && <p role="alert" className="mb-2 rounded-xl bg-danger-bg px-3 py-2 text-[14px] font-semibold text-danger">{error}</p>}
      {offline && <p role="status" className="mb-2 text-[14px] font-semibold text-guest-ink">You’re offline. Invitations go out once you’re connected again.</p>}
      {c && route && list.length > 0 && <SharedSummary shared={shared} total={mode === "since" ? sinceSel.total : shared.length} problem={sinceBlocks ? sinceSel.problem : undefined} />}
      {c && route && needFiles && !offline && <p role="status" className="mb-2 text-[14px] font-semibold text-text-2">These messages carry {plural(files, "file")}: tick “Also share” above, or pick messages without files.</p>}
      {!c && sent.length > 0 ? (
        <Button variant="outline" size="lg" onClick={() => store.closeInvite()} className="min-h-14 text-[17px]">Done</Button>
      ) : (
        <Button variant="act" size="lg" disabled={!ready} onClick={bring} className="min-h-14 text-[17px]"
          icon={c ? <CandidateAvatar c={c} size={28} /> : undefined}>
          {!c ? "Choose who to bring in" : busy ? (c.alreadyHere ? "Sharing more messages…" : "Bringing " + shownName + " in…") : c.alreadyHere ? "Share more messages with " + shownName : route === "guest" && guestCheck?.needs_update?.some(p => p.role === "guest") ? "Invite " + shownName + " — waits for update" : route === "guest" ? "Invite " + shownName + " as a guest" : route === "group" ? "Invite " + shownName + " as a member" : "Bring " + shownName + " in" + (now ? " now" : "")}
        </Button>
      )}
      {c && route && <p className="mt-2.5 pb-1 text-center text-[14px] font-semibold leading-snug text-muted">{consentText(c, route)}</p>}
    </div>
  ) : undefined;

  return (
    <Sheet open={open} onOpenChange={(v) => { if (!v) store.closeInvite(); }} title="Bring someone in"
      description={t?.kind === "group"
        ? "Bring a guest into the conversation, or explicitly add a permanent team member."
        : "They join as a guest and see only what you share. Anyone here can dismiss them."} footer={footer}>
      {body}
    </Sheet>
  );
}

function InvitationProgress({ pending: p, reveal, offline, retry, finish, close }: { pending: InvitationSend; reveal: boolean; offline: boolean; retry: () => void; finish: () => void; close: () => void }) {
  const region = useRef<HTMLElement>(null);
  useLayoutEffect(() => { if (reveal) region.current?.scrollIntoView({ block: "nearest", behavior: "instant" }); }, [p.targets, p.error, reveal]);
  return <section ref={region} aria-label="Pending invitations" className="space-y-3 rounded-2xl bg-surface p-4 stroke">
    <h3 className="font-display text-xl font-bold">{p.done ? "Invitations submitted" : p.error ? "Invitations need review" : "Sending invitations"}</h3>
    <ul className="max-h-48 overflow-y-auto space-y-1">{p.targets.map((t, i) => <li key={t.key} className="break-words"><b>{t.name}</b> · {i < p.next ? "Submitted" : p.agents[i] ? "Invited; completing your choice" : i === p.next ? p.error ? "Needs review" : "Sending…" : "Waiting to send"}</li>)}</ul>
    <p role={p.error ? "alert" : "status"}>{p.error ? "Could not confirm this step. " + p.error : p.done ? invitationResult(p) : "The exact people, history and permissions you reviewed are being submitted. You can close this dialog while it finishes."}</p>
    {p.error && <p className="text-sm text-muted">An invitation may already exist. Check “In this chat” before retrying. Confirmed steps will not be sent again; retry keeps the exact reviewed selection.</p>}
    {!p.done && <p className="text-sm text-muted">Reopen Bring in to check this work. Joining still waits for the required acceptance.</p>}
    <div className="flex flex-wrap gap-2">
      <Button variant="outline" onClick={close}>Close invitation progress</Button>
      {p.error && <Button variant="act" disabled={offline} onClick={retry}>{p.targets.length > 1 ? "Retry remaining invitations" : "Retry this invitation"}</Button>}
      {(p.done || p.error) && <Button variant="ghost" onClick={finish}>{p.done ? "Choose someone else" : "Stop remaining invitations"}</Button>}
    </div>
  </section>;
}

/** SharedSummary: beside the invite action, exactly what it shares: how many
 *  earlier messages (of how many, when capped) and when the first one is from. */
function SharedSummary({ shared, total, problem }: { shared: T.DMMessage[]; total: number; problem?: string }) {
  const first = shared[0];
  return (
    <p data-invite-summary role={problem ? "alert" : "status"} className={"mb-2 text-[14px] font-semibold tnum " + (problem ? "text-danger" : "text-text-2")}>
      {problem ? problem + " The invitation waits until the date and time are fixed."
        : !first ? "Shares no earlier messages."
        : "Shares " + (total > shared.length ? "the newest " + shared.length + " of " + total + " messages" : plural(shared.length, "earlier message")) + ", from " + new Date(first.at).toLocaleString([], { dateStyle: "medium", timeStyle: "short" }) + "."}
    </p>
  );
}

function HintForTeams({ count }: { count: number }) {
  return <p className="text-sm text-muted">{count} people selected. Each receives a separate invitation; none joins until they accept.</p>;
}

/** TaskChoice: who may ask your agent and give it tasks without waiting for you,
 *  one row per person (their devices today). It starts with you ticked. */
function TaskChoice({ people, chosen, onToggle, keys }: {
  people: TaskPerson[]; chosen: Set<string>; onToggle: (key: string) => void; keys: number;
}) {
  return (
    <fieldset className="mt-4">
      <legend className="font-display text-[16px] font-bold leading-tight">Who can use it without asking you</legend>
      <p className="mt-1 text-[14px] text-text-2">
        Their questions and tasks run right away. Everyone else’s wait for your OK.
      </p>
      <div className="mt-2 flex flex-col gap-1">
        {people.map((p) => {
          const on = chosen.has(p.key), none = !p.keys.length;
          return (
            <label key={p.key} className={"flex min-h-12 items-center gap-3 rounded-2xl px-2.5 py-1.5 has-[:focus-visible]:outline-3 has-[:focus-visible]:outline-agent-ink "
              + (none ? "cursor-not-allowed opacity-60" : "cursor-pointer hover:bg-sunken")}>
              <input type="checkbox" className="sr-only" checked={on} disabled={none} onChange={() => onToggle(p.key)} />
              <span aria-hidden="true" className={"grid size-[22px] shrink-0 place-items-center rounded-md border-[1.5px] border-outline " + (on ? "bg-act text-act-ink" : "bg-surface")}>{on && <IconCheck size={15} stroke={3} />}</span>
              <PersonAvatar name={p.face} seed={p.seed} size={28} />
              <span className="min-w-0 flex-1">
                <span className="block truncate font-semibold">{p.name}</span>
                <span className="block truncate text-[14px] text-text-2">
                  {none ? "Their devices aren’t checked here yet" : p.me ? "Your own agent: on by default" : on ? "They can ask it and give it tasks without asking you" : "Each question or task waits for your OK"}
                </span>
              </span>
            </label>
          );
        })}
      </div>
      {keys > TASK_KEYS_MAX
        ? <p role="alert" className="mt-1.5 text-[14px] font-semibold text-danger">One invitation can name at most {TASK_KEYS_MAX} devices, and these people have {keys}. Untick someone.</p>
        : <p className="mt-1.5 text-[14px] text-muted">It covers the devices they have now. A device they add later waits for an OK.</p>}
    </fieldset>
  );
}

function Candidates({ list, chosen, onChoose, note, loading, query, total }: {
  list: Candidate[]; chosen: string; onChoose: (key: string) => void; note: string; loading: boolean; query: string; total: number;
}) {
  const [limit, setLimit] = useState({ people: 40, agents: 40 });
  const people = list.filter((c) => c.kind === "person");
  const agents = list.filter((c) => c.kind === "agent");
  const page = (rows: Candidate[], count: number) => {
    const shown = rows.slice(0, count);
    const selected = rows.find(c => c.key === chosen);
    // Bring back can preselect a candidate beyond the first page. Keep that
    // exact choice visible without mounting the whole directory.
    if (selected && !shown.includes(selected)) shown.push(selected);
    return shown;
  };
  const shownPeople = page(people, limit.people), shownAgents = page(agents, limit.agents);
  const both = people.length > 0 && agents.length > 0;
  return (
    <div role="radiogroup" aria-label="Who to bring in" className="mt-3 flex flex-col gap-1">
      {note && <p className="mb-1 flex gap-2 px-1 text-[14px] font-semibold text-text-2"><IconInfoCircle size={17} className="mt-px shrink-0" aria-hidden="true" />{note}</p>}
      {both && <Section>People</Section>}
      {shownPeople.map((c) => <Row key={c.key} c={c} on={c.key === chosen} onChoose={onChoose} />)}
      {people.length > shownPeople.length && <Button variant="ghost" onClick={() => setLimit(v => ({ ...v, people: v.people + 40 }))}>Show more people ({people.length - shownPeople.length} more)</Button>}
      {both && <Section>Agents</Section>}
      {shownAgents.map((c) => <Row key={c.key} c={c} on={c.key === chosen} onChoose={onChoose} />)}
      {agents.length > shownAgents.length && <Button variant="ghost" onClick={() => setLimit(v => ({ ...v, agents: v.agents + 40 }))}>Show more agents ({agents.length - shownAgents.length} more)</Button>}
      {loading && (
        <p className="flex items-center gap-2 px-2 py-2 text-[14px] font-semibold text-muted" role="status">
          <span className="flex gap-0.5" aria-hidden="true"><i className="working-dot size-1.5 rounded-full bg-muted" /><i className="working-dot size-1.5 rounded-full bg-muted" /><i className="working-dot size-1.5 rounded-full bg-muted" /></span>
          Looking for agents…
        </p>
      )}
      {!loading && !list.length && (
        <p className="px-2 py-3 text-[14px] text-text-2">
          {query ? "No one called “" + query + "” here." : total ? "" : "No one else is known here yet. People show up once their device is checked in a chat with them."}
        </p>
      )}
    </div>
  );
}

const Section = ({ children }: { children: string }) => <h4 className="mt-2 px-1 text-[14px] font-semibold text-muted first:mt-0">{children}</h4>;

function Row({ c, on, onChoose }: { c: Candidate; on: boolean; onChoose: (key: string) => void }) {
  const off = !!c.unavailable;
  return (
    <label className={"flex min-h-16 items-center gap-3 rounded-2xl border-[1.5px] px-2.5 py-2 transition-[background-color,box-shadow,border-color] duration-200 ease-out-soft has-[:focus-visible]:outline-3 has-[:focus-visible]:outline-agent-ink "
      + (off ? "cursor-not-allowed border-transparent opacity-60" : on ? "cursor-pointer border-outline bg-surface shadow-pop-sm" : "cursor-pointer border-transparent hover:bg-sunken")}>
      <input type="radio" name="invite-who" value={c.key} checked={on} disabled={off} onChange={() => onChoose(c.key)} className="sr-only" />
      <CandidateAvatar c={c} size={40} />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[15.5px] font-bold leading-tight">{c.name}</span>
        {c.person?.email && <span className="block truncate text-sm text-muted">{c.person.email} · verified by this workspace</span>}
        <span className={"block truncate text-[14px] font-semibold " + (c.kind === "agent" ? "text-agent-ink" : "text-text-2")}>{c.unavailable || c.subtitle}</span>
        {c.reason && <span className="mt-0.5 flex items-center gap-1 text-[14px] font-semibold text-approval-ink"><IconAt size={14} stroke={2.4} aria-hidden="true" />{c.reason}</span>}
      </span>
      <span aria-hidden="true" data-part="check" className={"grid size-[26px] shrink-0 place-items-center rounded-full border-[1.5px] border-outline transition-colors duration-200 " + (on ? "bg-act text-act-ink" : "bg-surface")}>
        {on && <IconCheck size={16} stroke={3} className="pop-in" />}
      </span>
    </label>
  );
}

function CandidateAvatar({ c, size }: { c: Candidate; size: 28 | 40 }) {
  return c.kind === "agent"
    ? <AgentAvatar seed={c.seed} size={size} device={c.alreadyHere ? undefined : c.device} mood={c.online === false ? "asleep" : "neutral"} />
    : <PersonAvatar name={c.name} seed={c.seed} size={size} online={size >= 32 ? c.online : undefined} />;
}

const Quiet = ({ children }: { children: string }) => <p className="py-6 text-center text-[15px] text-text-2" role="status">{children}</p>;

function Problem({ text, onRetry }: { text: string; onRetry: () => void }) {
  return (
    <div className="flex flex-col items-center gap-3 py-6 text-center" role="alert">
      <p className="text-[15px] font-semibold text-danger">{text}</p>
      <Button size="sm" onClick={onRetry}>Try again</Button>
    </div>
  );
}

/** consentText says who must agree before anything joins. */
function consentText(c: Candidate, r: Route): string {
  if (c.alreadyHere) return "Shares selected messages with the agent already here.";
  if (r === "agent") return c.mine ? "It’s yours, so this is your OK: it joins right away." : "It joins only if " + (c.ownerName || "its owner") + " says yes.";
  return r === "group" ? "They become a member only if they accept." : "They join only if they accept.";
}

/** "Anna", "Anna and Bohdan", "Anna, Bohdan and Vitalii". */
const joinNames = (n: string[]) => (n.length < 2 ? n.join("") : n.slice(0, -1).join(", ") + " and " + n[n.length - 1]);
