// Opening a stored draft is the only action that may move it. A redirect
// must prove the same member DM, with its original reply and recipients.
import { errorText, type T } from "./api";
import type { Draft, Open, State } from "./store.types";
import type { Host } from "./host";
import { sameRealm, type SavedDraftOwner, type savedSendDrafts } from "./send-journal.mjs";
import { savedReadOnly } from "./saved-storage";
import { scopeMatches } from "./model";
import { agentTargets, decode } from "./features/Composer.mentions";
import { splitMedia } from "./features/media-text.mjs";
import { composerReply, replyAgentAuthor, replyFollowupAgent, replyToOwnRequest } from "./features/Composer.followup";
import { isRequest } from "./features/Message.model";

// The record owns the words. Files belong only to this workspace handle
// and the same revision, including after a partial move or a skin switch.
export function loadDrafts(host: Host, records: ReturnType<typeof savedSendDrafts>, writes: Map<string, string>, failed: () => void): Record<string, Draft> {
  const saved = host.workspaces?.state?.(host.workspace.id)?.comicDrafts as
    { handle?: string; drafts: Record<string, Draft>; draftWrites?: Map<string, string> } | undefined;
  const memory = saved?.handle === host.workspace.handle ? saved : undefined;
  try {
    return Object.fromEntries(Object.entries(records.all()).map(([conv, value]) => {
      writes.set(conv, value.revision);
      const draft = memory?.draftWrites?.get(conv) === value.revision ? memory.drafts[conv] : undefined;
      const files = draft?.files?.map(f => f.preparing ? { ...f, preparing: false, mediaProgress: undefined,
        mediaNote: "Preparation was interrupted. The original file is kept." } : f);
      return [conv, { ...(draft || value.draft), files }];
    }));
  } catch {
    failed();
    return { ...memory?.drafts };
  }
}

export function draftOwner(host: Host, handle: string, overview: T.Overview | null): SavedDraftOwner | undefined {
  const me = overview?.me, workspace = host.workspace, members = host.workspaces;
  if (!me?.address || !me.fingerprint || (workspace.handle || "") !== handle ||
      workspace.address && workspace.address !== me.address || workspace.state && workspace.state !== "enrolled") return;
  if (members?.has && !members.has(workspace.id)) return;
  if (members?.list) {
    const current = members.list().find(w => w.id === workspace.id);
    if (!current || current.state !== "enrolled" || (current.handle || "") !== handle ||
        current.address && current.address !== me.address || current.endpoint !== workspace.endpoint || !sameRealm(workspace.realm, current.realm)) return;
  }
  return { workspace: workspace.id, handle, endpoint: workspace.endpoint || "", realm: workspace.realm || "", address: me.address, fingerprint: me.fingerprint };
}

export type DraftOpen = { draft: Draft; destination?: { id: string; person: string } };

// Browser DMs omit kind. Both hosts supply role, including for guests.
export function memberPerson(dm: T.DMThread | T.DMSummary) {
  return (dm.kind === undefined || dm.kind === "dm") && dm.role === "member" && !dm.frozen &&
    !("guest_state" in dm && dm.guest_state) && dm.peer?.person || "";
}

export function mergedDraftDestination(from: string, view: T.DMThread, overview: T.Overview | null) {
  const person = memberPerson(view);
  if (!person || !view.id || view.id === from || !view.scope?.includes("c:" + from) ||
      !view.scope.includes("c:" + view.id) || overview?.dms?.some(d => d.id === from)) return;
  return overview?.dms?.find(d => d.id === view.id && memberPerson(d) === person);
}

function cachedRecipient(dm?: T.DMThread) {
  return dm && { id: dm.id, person: memberPerson(dm), seq: dm.seq || 0, scope: dm.scope };
}

// Either root can still show a former person after account recovery. Only
// supersede that view when the user chose the verified destination and the
// fresh family joins previously separate roots without dropping any of them.
function matchesCache(cached: ReturnType<typeof cachedRecipient>, id: string, other: string, view: T.DMThread, labelled: boolean) {
  if (!cached) return true;
  const { person, seq, scope } = cached;
  if (!person || cached.id !== id || seq > (view.seq || 0)) return false;
  if (person === memberPerson(view)) return true;
  return labelled && seq < (view.seq || 0) && !!scope?.includes("c:" + id) &&
    !scope.includes("c:" + other) && scope.every(key => view.scope?.includes(key));
}

function canRestore(view: T.DMThread, draft: Draft, state: State) {
  const topic = draft.newTopic ? "__new__" : draft.topic || "";
  if (draft.topic && !draft.newTopic && !view.topics?.some(t => t.id === topic)) return false;
  const { text, spans } = decode(splitMedia(draft.text).typed);
  const targets = agentTargets(text, spans, draft.agent);
  if (targets.some(pid => !view.agents?.some(a => a.pid === pid && a.can_ask && scopeMatches(a, topic)))) return false;
  if (!draft.replyTo) return true;
  const reply = composerReply(view, draft.replyTo);
  if (!reply || reply.deleted || reply.event || reply.topic_event || reply.event_type || reply.kind === "event" ||
      (reply.topic || "") !== topic) return false;
  if (draft.plainReply || draft.newTopic) return true;
  // Composer derives these chips without writing them into the draft. A
  // missing binding would otherwise turn an agent reply into a person DM.
  const ctx = { conv: view.id, dm: view, thread: null, overview: state.overview, names: state.agentNames, canReply: true };
  const followup = replyFollowupAgent(view, topic, ctx, draft.replyTo);
  if (followup) return true;
  if (reply.verified_agent) return !!replyAgentAuthor(view, topic, draft.replyTo);
  return !((reply.pid || isRequest(reply)) && replyToOwnRequest(view, topic, draft.replyTo));
}

export function draftRecovery(d: {
  state: () => State;
  owner: () => SavedDraftOwner | undefined;
  saved: () => ReturnType<typeof savedSendDrafts>;
  writes: () => Map<string, string>;
  save: (id: string, draft: Draft) => void;
  warn: (message: string) => void;
}) {
  // Only the exact open can be retried. A later visit to the same key
  // never inherits a prior press or its workspace identity.
  const intent = new WeakMap<NonNullable<Open>, DraftOpen & { owner?: SavedDraftOwner; source: ReturnType<typeof cachedRecipient> }>();
  function check(conv: string, expected: Draft | undefined, owner: SavedDraftOwner | undefined) {
    if (!owner || savedReadOnly() || JSON.stringify(d.owner()) !== JSON.stringify(owner))
      throw Error("Drafts cannot be changed in this window.");
    const records = d.saved();
    // An unseen clear has its own revision, even if the editor was empty.
    const revision = d.writes().get(conv) ?? records.absentRevision;
    if (d.state().drafts[conv] !== expected || records.read(conv, owner).revision !== revision)
      throw Error("The draft changed. Check Drafts and try again.");
  }
  function saveIfCurrent(conv: string, expected: Draft | undefined, next: Draft) {
    check(conv, expected, d.owner());
    d.save(conv, next);
  }
  function release(draft: Draft) {
    for (const f of draft.files || []) if (f.url) URL.revokeObjectURL(f.url);
  }
  return {
    saveIfCurrent,
    bind(o: NonNullable<Open>, selection: DraftOpen) {
      const s = d.state(), prior = (s.views[o.id] || (s.dm?.id === o.id ? s.dm : undefined)) as T.DMThread | undefined;
      intent.set(o, { owner: d.owner(), source: cachedRecipient(prior), ...selection });
      if (!prior || (prior.peer && s.overview?.dms?.some(row => row.id === o.id))) return;
      // Never expose an obsolete editor while verifying the earlier key.
      const views = { ...s.views };
      delete views[o.id];
      return views;
    },
    retry: (o: NonNullable<Open>) => intent.get(o),
    remove(id: string, draft: Draft) {
      try {
        saveIfCurrent(id, draft, { text: "", topic: draft.topic });
        release(draft);
      } catch (error) { d.warn(errorText(error)); }
    },
    restore(o: NonNullable<Open>, view: T.DMThread) {
      try {
        const selected = intent.get(o), s = d.state(), from = o.id, to = view.id;
        if (!selected || !mergedDraftDestination(from, view, s.overview)) return false;
        const { draft, owner, source, destination } = selected;
        const known = (s.views[to] || (s.dm?.id === to ? s.dm : undefined)) as T.DMThread | undefined;
        const person = memberPerson(view);
        if ((destination && (destination.id !== to || destination.person !== person)) ||
            !matchesCache(source, from, to, view, !!destination) ||
            !matchesCache(cachedRecipient(known), to, from, view, !!destination))
          throw Error("The destination changed. Check Drafts and try again.");
        check(from, draft, owner);
        const current = s.drafts[to];
        check(to, current, owner);
        if (current?.text || current?.files?.length || current?.replyTo || current?.agent || current?.newTopic)
          throw Error("Both drafts were kept. Send or clear the current draft, then open the earlier one again.");
        if (!canRestore(view, draft, s))
          throw Error("The original topic, reply or agent is unavailable. Your earlier draft was kept.");
        if (draft.files?.some(f => f.nativeReading || f.preparing))
          throw Error("A file is still being prepared. Open this draft again when it finishes.");
        const files = draft.files?.map(f => ({ ...f, staged: undefined, url: f.url ? URL.createObjectURL(f.file) : undefined }));
        const restored = { ...draft, files };
        try { d.save(to, restored); }
        catch (error) { release(restored); throw error; }
        check(to, restored, owner);
        try {
          check(from, draft, owner);
          d.save(from, { text: "" });
          release(draft);
        } catch {
          d.warn("Your draft was restored here. The earlier copy could not be cleared. Both are in Drafts.");
        }
        return true;
      } catch (error) {
        d.warn(errorText(error));
        return false;
      }
    },
  };
}
