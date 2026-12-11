// The messenger's state: what the server says (overview and the open
// conversation), how the connection stands, and the person's unsent drafts.
// Local intent appears immediately; the server confirms it or supplies failure.
//
// One store serves one membership's host: the UI host mounts the interface
// again with a new host when the person switches workspace, so nothing here
// can act on another workspace by accident.
import { pendingSends, sendID } from "./optimistic.mjs";
import { savedSendDrafts, readPending, type SavedDraftOwner, type SavedSendDraft } from "./send-journal.mjs";
import { savedStorage, savedReadOnly, readOnlyTitle } from "./saved-storage";
import { useSyncExternalStore } from "react";
import { api, errorText, type Api, type ReminderResult, type T } from "./api";
import type { Host, HostEvent, OpenContext } from "./host";
import { currentCatalogAgents, directChatKey, messageTarget, latestReviewReport } from "./model";
import { mainPreferences, personRoots } from "./person-topics.mjs";
import { skin as brand } from "./skin/brand";
import { share } from "./structural";
import { scheduleSaves, type ScheduleSave } from "./schedule-saves";
import { clearScheduledDraft, type ScheduleAttempt } from "./features/Composer.schedule-model";
import { replyText } from "./reply-quote.mjs";
import { messageChangeKey, messageVersion, messageMatches, changeConfirmed, presentMessage, type MessageChange } from "./message-changes";
import { presentTopic, topicVersion, type TopicPreview } from "./topic-changes";
import { invitationResult, type InvitationSend, type InvitationTarget } from "./invitation-sends";
import { readKey, readScope, topicRows, newVisit, armEntry, enterScope, clearScope, shownVisit, reportVisible, readable, type ReadVisit, type ReadVisitState } from "./read-visit";

export type Conn = "loading" | "live" | "lost" | "updating" | "gone";
// A thread names its agent's device (peer) whenever that is known: an
// agent's topics are one conversation on screen, and what is on screen must
// not change identity when the messages arrive (store.open fills it in).
export type Open = null | { kind: "dm"; id: string; focus?: string; preview?: string; focusSeq?: number; unread?: boolean } | { kind: "thread"; id: string; focus?: string; focusSeq?: number; unread?: boolean; peer?: string };

export interface Draft {
  text: string;
  replyTo?: string;          // a message id in the open conversation
  quote?: { to: string; at: number; len: number; text: string }; // selected fragment of replyTo (MEL-905, reply-quote.mjs); ignored once replyTo changes
  agent?: string;            // legacy/single-button fallback; exact multi-target PIDs live in text mention references
  topic?: string;
  newTopic?: boolean;        // in an agent's conversation: start a separate one with the next send
  plainReply?: boolean;      // this Reply stays an ordinary message instead of continuing the replied agent's request
  files?: StagedFile[];
  mediaMode?: "original" | "smaller";
}

export interface StagedFile {
  key: string;               // local identity in the composer
  name: string;
  size: number;
  type: string;
  url?: string;              // object URL for an image preview (revoked when dropped)
  staged?: unknown;          // what host.stage returned (an id on a daemon, a file handle in a browser)
  file: File;
  original?: File;           // untouched source for an explicit Original file choice
  prepared?: { file: File; note: string }; // its smaller version, kept for a later Smaller choice
  mediaMode?: "original" | "smaller";
  preparing?: boolean;
  nativeReading?: boolean;
  nativeError?: string;
  mediaProgress?: number;
  mediaNote?: string;
}

interface PendingSendDraft {
  workspace: string;
  handle?: string;
  address?: string;
  fingerprint?: string;
  revision?: string;
  durable?: string;
  missingFiles?: boolean;
  hold?: boolean;        // its files cannot be put back in a draft here: Cancel holds it on the host
  draft: Draft;
}

export interface Toast { id: number; text: string; tone?: "ok" | "error" }
export interface MessageLanding {
  target: { id: string; context?: OpenContext };
  busy: boolean;
  error: string;
  legacyMiss?: boolean; // automatic retries check only the exact thread or a cached conversation
}

export type Tab = "chats" | "agents" | "oks" | "outbox" | "settings";

/** A conversation as last loaded: a DM or group, or a device thread (one topic). */
export type View = T.DMThread | T.Thread;
type ConfirmedRead = { kind: "dm" | "thread"; id: string; seq: number; unread: number; group?: string; archived_unread?: number };
const WRITE_NOTICE_MS = 600; // how long a write may go unanswered before the app says it is still working
const VIEWS_KEPT = 24; // conversations kept for an instant reopen (loaded again when opened)

export interface PendingReaction {
  change: T.ControlAction;
  selected: NonNullable<Open>;
  self: T.Reactor;
  token: number;
  confirmed?: boolean; // durable desired remove/add; projection still pending
  priorRead?: Promise<View>; // latest read before the durable acknowledgement
}
export interface ReminderIntent {
  message: string;
  action: "set" | "done" | "cancel";
  due?: string;
  title?: string;
}
export interface ReminderChange {
  intent: ReminderIntent;
  original: string;
  seq: number;
  reminder: T.ReminderView | null;
  status: "saving" | "confirming" | "failed";
  error?: string;
}
const reminderVersion = (r?: T.ReminderView) => JSON.stringify(r ? [r.message, r.conv, r.from, r.due, r.revision, r.writer] : null);
export const reactionScope = (c: T.ControlAction) => JSON.stringify([c.conv || "", c.id, c.dir]);

interface PendingDismiss {
  token: number;
  seq: number;
  rows: string[];
  views: Record<string, { seq: number; message: string }>;
  saved?: boolean;
}

const dismissMessageKey = (m: T.DMMessage | T.Message) => JSON.stringify([
  m.id, m.dir, m.from, m.target, "pid" in m ? m.pid : undefined, m.state,
  m.detail, "job_detail" in m ? m.job_detail : undefined, m.exec,
  m.continuation, m.attention, m.actions, m.deleted,
]);

export type AttentionReplyTarget = Pick<T.DecisionAction, "host" | "id" | "key" | "attempt" | "action" | "expect" | "report">;
export interface AttentionReply {
  request: T.DecisionAction;
  version: string;
  actor: string;
  refusal: string;
  status: "pending" | "submitted" | "failed";
  error?: string;
}

export interface State {
  tab: Tab;
  overview: T.Overview | null;
  open: Open;
  pending: Open;               // selected destination whose messages are still loading
  views: Record<string, View>; // the last loaded view of recently opened conversations, by id
  dm: T.DMThread | null;
  thread: T.Thread | null;
  typing: T.TypingView | null;
  invitations: T.GroupInvitationView[];
  conn: Conn;
  version: string;           // the program serving this page when it loaded
  newVersion: string;        // a newer program now serves it (reload to use)
  unsent: boolean;           // a send begun here is not yet stored, or failed with its Retry (sends.unsent)
  drafts: Record<string, Draft>;
  scheduleSaves: Record<string, ScheduleSave>;
  toasts: Toast[];
  // A write the server has not answered for a noticeable time.
  working: boolean;
  messageLanding: MessageLanding | null; // one exact notification, only for this mounted workspace
  loadError: string;
  groupContextPending: string; // selected group keeps its last verified view while its new context arrives
  invite: null | { conv: string; selected?: string[]; who?: string; label?: string; topic?: string; checking?: boolean };  // the "Bring someone in" sheet
  section: string;                                        // the open settings section, when chosen from elsewhere
  agentNames: Record<string, string>;                     // agent ids → the names their owners gave them
  topicBusy: Record<string, string>;
  topicPreviews: Record<string, TopicPreview>;
  attentionReplies: Record<string, AttentionReply>;
  reactionPending: Record<string, Record<string, PendingReaction>>;
  dismissPending: Record<string, PendingDismiss>;
  messageChanges: Record<string, MessageChange>;
  reminderChanges: Record<string, ReminderChange>;
  blockPending: Record<string, boolean>; // person -> blocked, shown before the host confirms
  pictureChange?: { person: T.PersonView; seq: number; png: string; saved?: T.PersonView };
  personRename?: { request: { person: string; original: string; label: string }; saved?: T.PersonView; error?: string };
  personCreation?: { request: { address: string; fingerprint: string; label: string }; saved?: { person: T.PersonView; note: string }; error?: string };
  workspaceRename?: { request: { address: string; fingerprint: string; person?: string; original: string; name: string }; saved?: T.WorkspaceInfoView; error?: string };
  googleAccessChange?: { request: { address: string; fingerprint: string; person?: string; change: T.GoogleAccessChange }; saved?: boolean; error?: string };
  deviceDecisions?: Record<string, { link: T.LinkRequest; person: string; accept: boolean; saved?: boolean }>;
  deviceRemovals?: Record<string, { device: T.DeviceView; person: string; saved?: boolean }>;
  // Each agent being dismissed, by participation: its own control shows the
  // wait while every other control stays usable (tdesktop kickParticipant).
  agentDismissals?: Record<string, { conv: string; saved?: boolean }>;
  groupDecisions?: Record<string, { invitation: T.GroupInvitationView; person: string; accept: boolean; saved?: boolean }>;
  groupChanges?: Record<string, PendingGroupChange>;
  groupCreation?: { request: { title: string; people: string[] }; person: string; remaining: string[]; id?: string; done?: boolean; error?: string };
  invitationSends?: Record<string, InvitationSend>;
  teamCreation?: { change: T.TeamChange; person: string; saved?: T.TeamState; error?: string };
  teamChanges?: Record<string, { change: T.TeamChange; person: string; original: T.TeamView; saved?: T.TeamState; error?: string }>;
  panel: boolean;                                         // "In this chat" (desktop panel, phone sheet)
  readVisit: ReadVisit | null;
  contentRevision: number; // successful content loads; typing/presence do not advance choice lists
}

export interface PendingGroupChange {
  change: T.GroupChange;
  person: string;
  original: T.DMThread;
  summary?: string;
  saved?: boolean;
  queued?: boolean;
  error?: string;
}

// Message arrival/reads do not replace a group mutation. A newer group name,
// membership, role or freeze does. These are comparison keys, never authority.
const groupVersion = (t: T.DMThread | T.DMSummary) => JSON.stringify([
  t.title, t.role, t.frozen, t.members?.map(m => [m.person, m.admin]).sort(),
]);

export const topicChangeKey = (c: Pick<T.TopicChange, "conv" | "peer" | "id" | "root">) => JSON.stringify([c.conv || "", c.peer || "", c.root ? "root" : c.id || ""]);

const draftsKey = (ws: string) => brand.storage + ".drafts." + ws;

// unsentIn: what a reload would lose: a draft's text or files, or a send
// not yet stored.
export const unsentIn = (s: Pick<State, "drafts" | "unsent"> & Partial<Pick<State,"scheduleSaves" | "messageChanges" | "reminderChanges" | "pictureChange" | "personRename" | "personCreation" | "workspaceRename" | "googleAccessChange" | "deviceDecisions" | "deviceRemovals" | "agentDismissals" | "groupDecisions" | "groupChanges" | "groupCreation" | "invitationSends" | "teamCreation" | "teamChanges">>) => s.unsent || !!s.googleAccessChange && !s.googleAccessChange.saved && !s.googleAccessChange.error || !!s.workspaceRename && !s.workspaceRename.saved && !s.workspaceRename.error || !!s.personCreation && !s.personCreation.saved && !s.personCreation.error || !!s.personRename && !s.personRename.saved && !s.personRename.error || Object.values(s.invitationSends || {}).some(p => !p.done && !p.error) || !!s.groupCreation && !s.groupCreation.done && !s.groupCreation.error || Object.values(s.teamChanges || {}).some(p => !p.saved && !p.error) || !!s.teamCreation && !s.teamCreation.saved && !s.teamCreation.error || Object.values(s.groupChanges || {}).some(p => !p.saved && !p.error) || Object.values(s.groupDecisions || {}).some(p => !p.saved) || Object.values(s.deviceDecisions || {}).some(p => !p.saved) || Object.values(s.deviceRemovals || {}).some(p => !p.saved) || Object.values(s.agentDismissals || {}).some(p => !p.saved) || !!s.pictureChange && !s.pictureChange.saved || Object.keys(s.reminderChanges || {}).length > 0 || Object.values(s.messageChanges || {}).some(p => p.status === "pending" || p.status === "failed" && p.action === "edit") || Object.values(s.scheduleSaves || {}).some(slot=>!!slot.attempt && (slot.status==="saving" || slot.status==="uncertain")) || Object.values(s.drafts).some((d) => d.text || (d.files && d.files.length));

const recovery = { update: [500, 1000, 2000, 4000, 8000, 15000, 30000], missed: [1000, 3000, 8000] };
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

export class Store {
  unreadReviewSize = 50;
  // Workspace-owned presentation only. Refresh reconciles authoritative unread.
  unreadReview: import("./features/Conversation.choices").ChoiceCache<T.UnreadRow> = {};
  readonly api: Api;
  readonly sends: ReturnType<typeof pendingSends>;
  private draftWrites = new Map<string, string>();
  private readonly savedDrafts: ReturnType<typeof savedSendDrafts>;
  private readonly draftHandle: string;
  private draftStorageError = false;
  private olderTabNoticed = false;
  private readonly scheduled: ReturnType<typeof scheduleSaves>;
  private state: State;
  private subs = new Set<() => void>();
  private stopListen: (() => void) | null = null;
  private refresh: Promise<void> | null = null;
  private openRefresh: Promise<boolean> | null = null;
  private openAgain = 0;
  private openShown?: { open: Open; seq: number };
  private overviewRequest = 0;
  private confirmedReads = new Map<string, ConfirmedRead>();
  private confirmedReminders = new Map<string, { seq: number; reminder: T.ReminderView | null }>();
  private reminderWork = new Map<string, { intent: string; work: Promise<ReminderResult | undefined> }>();
  private reminderState?: { source: State; value: State };
  private pictureState?: { source: State; value: State };
  private pictureWork?: { png: string; work: Promise<T.PersonView> };
  private deviceDecisionWork = new Map<string, { accept: boolean; work: Promise<{ note: string }> }>();
  private deviceDecisionState?: { source: State; value: State };
  private deviceRemovalWork = new Map<string, Promise<{ note: string }>>();
  private agentDismissalWork = new Map<string, Promise<T.AgentView>>();
  private groupDecisionWork = new Map<string, { accept: boolean; work: Promise<{ recorded: boolean }> }>();
  private groupDecisionState?: { source: State; value: State };
  private groupChangeWork = new Map<string, { change: T.GroupChange; work: Promise<T.GroupChangeResult> }>();
  private groupChangeState?: { source: State; value: State };
  private teamCreationWork?: { change: T.TeamChange; work: Promise<T.TeamState> };
  private teamChangeWork = new Map<string, { change: T.TeamChange; work: Promise<T.TeamState> }>();
  private dmStartWork = new Map<string, Promise<{ id: string }>>();
  private groupCreationWork?: Promise<string>;
  private invitationWork = new Map<string, Promise<InvitationSend>>();
  private personRenameWork?: Promise<T.PersonView>;
  private personCreationWork?: Promise<{ person: T.PersonView; note: string }>;
  private workspaceRenameWork?: Promise<T.WorkspaceInfoView>;
  private workspaceRenameState?: { source: State; value: State };
  private googleAccessWork?: Promise<unknown>;
  private personRenameState?: { source: State; value: State };
  private reminderOverviewCache?: { source: T.Overview; changes: State["reminderChanges"]; value: T.Overview };
  private reactionSequence = 0;
  private reacting = new Map<string, { pending: PendingReaction; work: Promise<{ note: string } | undefined> }>();
  private dismissSequence = 0;
  private dismissing = new Map<string, { intent: string; token: number; work: Promise<{ note: string }> }>();
  private dismissOverview?: { source: T.Overview; pending: State["dismissPending"]; value: T.Overview };
  private dismissState?: { source: State; value: State };
  private messageState?: { source: State; value: State };
  private topicState?: { source: State; value: State };
  private messageViews?: { source: State["views"]; changes: State["messageChanges"]; value: State["views"] };
  private topicViews?: { source: State["views"]; overview: State["overview"]; previews: State["topicPreviews"]; views: State["views"]; shownOverview: State["overview"] };
  private messageWork = new Map<string, { action: MessageChange["action"]; text?: string; work: Promise<{ note: string }>; early?: { send: string; superseded?: boolean } }>();
  private topicChanges = new Map<string, Promise<{ note: string } | undefined>>();
  private again = 0; private loadedSeq = 0; // the change seq the overview must reach, and the one it shows
  changeSeq = 0; // the last change heard of
  private catalogsAgain = false;
  private recovering = false;
  private refreshed = new Set<string>(); // conversations already asked about this open
  private toastSeq = 0;
  private focusSeq = 0;
  private topicFocusSeq = 0;
  private messageRefresh: { target: MessageLanding["target"]; again: boolean; manual: boolean; promise: Promise<void> } | null = null;
  private alive = true;
  private unreadReturn: Open = null;
  private unreadLanding = 0;
  private chooseMain: ReturnType<typeof mainPreferences>;
  private hiddenChange = false;
  private mobileHidden = () => this.host.platform === "android" &&
    (document.visibilityState === "hidden" || this.host.android?.visible() === false);
  private offNativeVisibility?: () => void;
  private mobileVisible = () => {
    if (!this.alive) return;
    if (this.mobileHidden()) { this.hiddenChange = true; return; }
    // A pending read acknowledgement may have paused while Android was hidden.
    if (!this.hiddenChange) { this.markOpenRead(); void this.retryMessageLanding(); return; }
    this.hiddenChange = false;
    if (!this.recovering && (this.state.conn === "lost" || this.state.conn === "updating")) void this.recover([0, ...recovery.missed]);
    else { this.namesRead.clear(); void this.refetch(true); }
  };

  constructor(readonly host: Host) {
    this.savedDrafts = savedSendDrafts(savedStorage(), draftsKey(host.workspace.id));
    this.draftHandle = host.workspace.handle || "";
    this.chooseMain = mainPreferences(host.workspace.id, () => localStorage);
    const calls = api(this.watchWrites(host));
    this.api = { ...calls, act: action => action.do === "resolve" ? this.dismiss(action, calls) : calls.act(action),
      edit: c => this.changeMessage("edit", c, calls), retract: c => this.changeMessage("delete", c, calls),
      setPersonPicture: png => this.changePicture(png, calls),
      renamePerson: label => this.renamePerson(label, calls),
      createPerson: label => this.createPerson(label, calls),
      renameWorkspaceForEveryone: name => this.renameWorkspace(name, calls),
      changeGoogleAccess: change => this.changeGoogleAccess(change, calls),
      decideDevice: (id, accept) => this.decideDevice(id, accept, calls),
      removeDevice: address => this.removeDevice(address, calls),
      dismissAgent: pid => this.dismissAgent(pid, calls),
      decideGroup: (id, accept) => this.decideGroup(id, accept, calls),
      manageGroup: change => this.changeGroup(change, calls),
      newDM: address => this.startDM(address, calls),
      changeTeam: change => change.op === "create" ? this.createTeam(change, calls) : calls.changeTeam(change) };
    this.sends = pendingSends(host, () => {
      const o = this.state?.open;
      // A send clears its draft as it begins: until it is stored, a reload
      // waits for it (hasUnsent).
      this.set({ ...(o ? this.viewPatch(o, this.state.views[o.id] ?? null, true) : {}), unsent: this.sends.unsent() });
    }, (conv, draft) => this.restoreSendDraft(conv, draft as PendingSendDraft),
      (conv, message, prior) => this.captureQueuedSendDraft(conv, message as NonNullable<T.DMThread["messages"]>[number], prior as PendingSendDraft | undefined),
      (id, conv) => this.releaseSendDraft(id, conv));
    this.state = {
      tab: "chats", overview: null, open: null, pending: null, views: {}, dm: null, thread: null, typing: null, invitations: [], attentionReplies: {}, reactionPending: {}, dismissPending: {}, messageChanges: {}, reminderChanges: {}, blockPending: {},
      conn: "loading", version: "", newVersion: "", unsent: false, drafts: this.loadDrafts(), scheduleSaves:{}, toasts: [], working: false, messageLanding: null, loadError: "", groupContextPending: "", invite: null, topicBusy: {}, topicPreviews: {}, panel: false, section: "", agentNames: {}, readVisit: null, contentRevision: 0,
    };
    const saved=host.workspaces?.state?.(host.workspace.id)?.comicDrafts as {handle?:string;open:Open;dm:T.DMThread|null;thread:T.Thread|null;tab:State['tab'];draftWrites?:Map<string,string>}|undefined;
    if(saved&&saved.handle===host.workspace.handle){
      Object.assign(this.state,{open:saved.open,dm:saved.dm,thread:saved.thread,tab:saved.tab});
      if(saved.draftWrites){for(const [conv,rev] of this.draftWrites)saved.draftWrites.set(conv,rev);this.draftWrites=saved.draftWrites;}
    }
    this.scheduled=scheduleSaves(host,()=>this.syncScheduleSaves());
    this.state.scheduleSaves=this.scheduled.snapshot();
  }

  // ---- subscription
  get = () => {
    const s = this.presentWorkspaceRename(this.presentPersonRename(this.presentGroupChanges(this.presentGroupDecisions(this.presentDeviceDecisions(this.presentPicture(this.presentReminders(this.presentMessages(this.presentReads(this.presentTopics())))))))));
    if (!s.overview || !Object.keys(s.dismissPending).length) return s;
    if (this.dismissState?.source === s) return this.dismissState.value;
    if (this.dismissOverview?.source !== s.overview || this.dismissOverview.pending !== s.dismissPending) {
      this.dismissOverview = { source: s.overview, pending: s.dismissPending, value: this.dismissedOverview(s.overview) };
    }
    const value = this.dismissOverview.value === s.overview ? s : { ...s, overview: this.dismissOverview.value };
    this.dismissState = { source: s, value };
    return value;
  };

  // Keep native snapshots intact: a failed write restores the current snapshot,
  // while every stale refresh is presented through the same exact-key overlay.
  private localReads = new Map<string, Map<string, { kind: "dm" | "thread"; id: string; saved: boolean; accepted?: number }>>();
  // A chat's unread mark shows before the server is asked, as Telegram sets its
  // own first (TDLib toggle_dialog_is_marked_as_unread), until a list read after
  // the answer says. Never below what the list says: arrivals keep counting.
  // Marks the server has not answered yet, per chat. Each request clears alone.
  private localUnreads = new Map<string, { kind: "dm" | "thread"; requests: Set<string[]> }>();
  private readState?: { source: State; value: State };
  private readIdentity(m: T.DMMessage | T.Message): string {
    return JSON.stringify([readKey(m), m.dir, (m as T.DMMessage).lid || m.id,
      (m as T.DMMessage).topic || "", (m as T.DMMessage).send_group_author || (m as T.DMMessage).claimed_key || (m as T.Message).from_key]);
  }
  private publishReads() {
    this.readState = undefined;
    for (const fn of this.subs) fn();
  }
  private presentReads(s: State): State {
    if (!this.localReads.size && !this.localUnreads.size && !this.deletingChats.size && !this.deletingRows.size) return s;
    if (this.readState?.source === s) return this.readState.value;
    let overview = s.overview;
    const views = { ...s.views };
    for (const [id, reads] of this.localReads) {
      const view = views[id];
      if (!view) continue;
      const kind = reads.values().next().value!.kind;
      let cleared = 0, waiting = 0;
      const messages = (view.messages || []).map(m => {
        const record = m.unread && reads.get(this.readIdentity(m));
        if (!record) return m;
        cleared++;
        // An overview loaded before acceptance predates this commit.
        if (!record.saved || (s.overview?.seq || 0) <= (record.accepted ?? -1)) waiting++;
        return { ...m, unread: false };
      });
      if (!cleared) continue;
      const projected = { ...view, messages } as View;
      if (kind === "dm") {
        const dm = projected as T.DMThread;
        dm.topics = dm.topics?.map(t => ({ ...t, unread: messages.filter(m => m.unread && "topic" in m && m.topic === t.id).length }));
        if (dm.main_topic) dm.main_topic = { ...dm.main_topic, unread: messages.filter(m => m.unread && !("topic" in m && m.topic)).length };
      }
      if (kind === "thread" && (projected as T.Thread).topic) {
        const thread = projected as T.Thread;
        thread.topic = { ...thread.topic!, unread: messages.filter(m => m.unread).length };
      }
      views[id] = share(view, projected);
      const summary = kind === "dm" ? overview?.dms?.find(d => d.id === id) : overview?.threads?.find(t => t.id === id) || overview?.topics?.find(t => t.latest.id === id)?.latest;
      const group = kind === "thread" ? this.archivedRead(view) : undefined;
      // A newer overview may include newer arrivals the view lacks, and after
      // acceptance possibly this commit: subtract only exact rows still
      // awaiting the write, bounded by the view's remainder and the overview.
      const newer = (overview?.seq || 0) > (view.seq || 0);
      const project = (base: number, left: number) => newer ? Math.min(base, Math.max(left, base - waiting)) : left;
      const left = messages.filter(m => m.unread).length;
      const latest = group && overview?.topics?.find(t => JSON.stringify([t.peer, directChatKey(t.latest)]) === group.group);
      if (overview && (summary || group)) {
        overview = this.readOverview(overview, { kind, id, seq: view.seq || 0,
          unread: summary ? Math.min(summary.unread, project(summary.unread, left)) : left,
          ...(group ? { ...group, archived_unread: latest ? project(latest.archived_unread, Math.max(0, group.archived_unread - cleared)) : Math.max(0, group.archived_unread - cleared) } : {}) });
      }
    }
    for (const [id, mark] of this.localUnreads) {
      const summary = mark.kind === "dm" ? overview?.dms?.find(d => d.id === id) : overview?.threads?.find(t => t.id === id) || overview?.topics?.find(t => t.latest.id === id)?.latest;
      const shown = views[id]?.messages;
      const waiting = [...new Set([...mark.requests].flat())].filter(m => !shown?.some(x => x.id === m && x.unread)).length;
      if (overview && summary && waiting) overview = this.readOverview(overview, { kind: mark.kind, id, seq: overview.seq || 0, unread: summary.unread + waiting });
    }
    if (overview && this.deletingChats.size) {
      const kept = (c: { id: string; last_at: string; last_id?: string }) => this.deletingChats.get(c.id) !== this.chatStamp(c);
      overview = { ...overview, dms: overview.dms?.filter(kept) ?? null, threads: overview.threads?.filter(kept) ?? null, topics: overview.topics?.filter(t => kept(t.latest)) ?? overview.topics };
    }
    if (overview && this.deletingRows.size) { // a whole device chat: its row leaves at once; a newer message keeps it
      const kept = (t: T.ThreadSummary) => { const at = this.deletingRows.get(directChatKey(t)); return at === undefined || (t.last_at || "") > at; };
      overview = { ...overview, threads: overview.threads?.filter(kept) ?? null, topics: overview.topics?.filter(t => kept(t.latest)) ?? overview.topics };
    }
    const value = { ...s, views, overview,
      dm: s.dm && (views[s.dm.id] as T.DMThread || s.dm),
      thread: s.thread && (views[s.thread.id] as T.Thread || s.thread) };
    this.readState = { source: s, value };
    return value;
  }

  private presentPicture(s: State): State {
    const p = s.pictureChange, o = s.overview;
    if (!p || !o?.person || o.seq !== p.seq || o.person.person !== p.person.person) return s;
    if (this.pictureState?.source === s) return this.pictureState.value;
    const person = { ...o.person, picture: p.png ? "pending" : undefined,
      picture_url: p.png ? "data:image/png;base64," + p.png : undefined };
    const value = { ...s, overview: { ...o, person } };
    this.pictureState = { source: s, value };
    return value;
  }

  private presentPersonRename(s: State): State {
    const p = s.personRename, o = s.overview;
    if (!p || p.error || !o?.person || o.person.person !== p.request.person || o.person.label !== p.request.original) return s;
    if (this.personRenameState?.source === s) return this.personRenameState.value;
    const value = { ...s, overview: { ...o, person: { ...o.person, label: p.request.label } } };
    this.personRenameState = { source: s, value };
    return value;
  }

  private renamePerson(label: string, calls: Api): Promise<T.PersonView> {
    const person = this.state.overview?.person;
    if (!this.alive || !person?.person) return Promise.reject(Error("This verified person is no longer available."));
    if (this.personRenameWork) return this.state.personRename?.request.label === label ? this.personRenameWork : Promise.reject(Error("Wait for the current name change to finish."));
    const old = this.state.personRename;
    if (old?.saved) return old.request.label === label ? Promise.resolve(old.saved) : Promise.reject(Error("Check the saved name before changing it again."));
    const request = { person: person.person, original: person.label, label };
    const current = () => this.alive && this.state.overview?.person?.person === request.person && this.state.personRename?.request === request;
    this.set({ personRename: { request } });
    const work = Promise.resolve().then(async () => {
      try {
        if (!current()) throw Error("This name change's workspace or person changed.");
        const saved = await calls.renamePerson(label);
        if (current()) this.set({ personRename: { request, saved } });
        return saved;
      } catch (error) {
        if (current()) {
          this.set({ personRename: { request, error: errorText(error) } });
          this.toast("Name change not confirmed. Open Profile to review or retry the exact name.", "error");
        }
        throw error;
      } finally {
        if (this.personRenameWork === work) this.personRenameWork = undefined;
        if (current()) void this.refetch();
      }
    });
    this.personRenameWork = work;
    return work;
  }

  clearPersonRename(request: NonNullable<State["personRename"]>["request"]) {
    if (!this.personRenameWork && this.state.personRename?.request === request && this.state.personRename.error) this.set({ personRename: undefined });
  }

  private createPerson(label: string, calls: Api): ReturnType<Api["createPerson"]> {
    const o = this.state.overview;
    if (!this.alive || !o?.persons || o.person || o.role !== "unset" || o.link?.state === "pending") return Promise.reject(Error("Person setup is no longer available on this device."));
    if (this.personCreationWork) return this.state.personCreation?.request.label === label ? this.personCreationWork : Promise.reject(Error("Wait for the current person setup to finish."));
    const old = this.state.personCreation;
    if (old?.saved) return old.request.label === label ? Promise.resolve(old.saved) : Promise.reject(Error("Check the saved person before trying setup again."));
    const request = { address: o.me.address, fingerprint: o.me.fingerprint, label };
    const current = () => this.alive && this.state.personCreation?.request === request;
    this.set({ personCreation: { request } });
    const work = Promise.resolve().then(async () => {
      try {
        if (!current()) throw Error("This person setup's workspace or device changed.");
        const saved = await calls.createPerson(label);
        if (current()) this.set({ personCreation: { request, saved } });
        return saved;
      } catch (error) {
        if (current()) {
          this.set({ personCreation: { request, error: errorText(error) } });
          this.toast("Person setup not confirmed. Open Profile to check its status or retry.", "error");
        }
        throw error;
      } finally {
        if (this.personCreationWork === work) this.personCreationWork = undefined;
        if (current()) void this.refetch();
      }
    });
    this.personCreationWork = work;
    return work;
  }

  clearPersonCreation(request: NonNullable<State["personCreation"]>["request"]) {
    if (!this.personCreationWork && this.state.personCreation?.request === request && this.state.personCreation.error) this.set({ personCreation: undefined });
  }

  private presentWorkspaceRename(s: State): State {
    const p = s.workspaceRename, o = s.overview;
    if (!p || p.error || !o?.workspace || o.workspace.name !== p.request.original) return s;
    if (this.workspaceRenameState?.source === s) return this.workspaceRenameState.value;
    const value = { ...s, overview: { ...o, workspace: { ...o.workspace, name: p.request.name } } };
    this.workspaceRenameState = { source: s, value };
    return value;
  }

  private renameWorkspace(name: string, calls: Api): Promise<T.WorkspaceInfoView> {
    const o = this.state.overview;
    if (!this.alive || !o) return Promise.reject(Error("This workspace is no longer available."));
    if (this.workspaceRenameWork) return this.state.workspaceRename?.request.name === name ? this.workspaceRenameWork : Promise.reject(Error("Wait for the current workspace name change to finish."));
    const old = this.state.workspaceRename;
    if (old?.saved) return old.request.name === name ? Promise.resolve(old.saved) : Promise.reject(Error("Check the saved workspace name before changing it again."));
    const request = { address: o.me.address, fingerprint: o.me.fingerprint, person: o.person?.person, original: o.workspace?.name || "", name };
    const current = () => this.alive && this.state.workspaceRename?.request === request;
    this.set({ workspaceRename: { request } });
    const work = Promise.resolve().then(async () => {
      try {
        if (!current()) throw Error("This name change's workspace or device changed.");
        const saved = await calls.renameWorkspaceForEveryone(name);
        if (current()) this.set({ workspaceRename: { request, saved } });
        return saved;
      } catch (error) {
        if (current()) {
          this.set({ workspaceRename: { request, error: errorText(error) } });
          this.toast("Workspace name change not confirmed. Open Workspaces to review or retry.", "error");
        }
        throw error;
      } finally {
        if (this.workspaceRenameWork === work) this.workspaceRenameWork = undefined;
        if (current()) void this.refetch();
      }
    });
    this.workspaceRenameWork = work;
    return work;
  }

  clearWorkspaceRename(request: NonNullable<State["workspaceRename"]>["request"]) {
    if (!this.workspaceRenameWork && this.state.workspaceRename?.request === request && this.state.workspaceRename.error) this.set({ workspaceRename: undefined });
  }

  private changeGoogleAccess(change: T.GoogleAccessChange, calls: Api): Promise<unknown> {
    const o = this.state.overview;
    if (!this.alive || !o) return Promise.reject(Error("This workspace is no longer available."));
    const key = (c: T.GoogleAccessChange) => JSON.stringify([c.email || "", c.domain || "", c.remove, c.admin ?? null]);
    const old = this.state.googleAccessChange, same = old && key(old.request.change) === key(change);
    if (this.googleAccessWork) return same ? this.googleAccessWork : Promise.reject(Error("Wait for the current access change to finish."));
    if (old?.saved) return same ? Promise.resolve(undefined) : Promise.reject(Error("Check the saved access change before changing it again."));
    if (old && !same) return Promise.reject(Error("Review the previous access change before starting another."));
    const request = { address: o.me.address, fingerprint: o.me.fingerprint, person: o.person?.person, change: structuredClone(change) };
    const current = () => this.alive && this.state.googleAccessChange?.request === request;
    this.set({ googleAccessChange: { request } });
    const work = Promise.resolve().then(async () => {
      try {
        if (!current()) throw Error("This access change's workspace or device changed.");
        const result = await calls.changeGoogleAccess(request.change);
        if (current()) this.set({ googleAccessChange: { request, saved: true } });
        return result;
      } catch (error) {
        if (current()) {
          this.set({ googleAccessChange: { request, error: errorText(error) } });
          this.toast("Access change not confirmed. Open Workspaces to check current access or retry.", "error");
        }
        throw error;
      } finally {
        if (this.googleAccessWork === work) this.googleAccessWork = undefined;
      }
    });
    this.googleAccessWork = work;
    return work;
  }

  confirmGoogleAccess(request: NonNullable<State["googleAccessChange"]>["request"], value: T.GoogleAccess) {
    const p = this.state.googleAccessChange;
    if (!this.alive || this.googleAccessWork || p?.request !== request || !value.can_admin) return;
    // Only confirmed writes retire automatically after a fresh read. An
    // uncertain access change stays available for the person's review.
    if (p.saved) this.set({ googleAccessChange: undefined });
  }

  clearGoogleAccess(request: NonNullable<State["googleAccessChange"]>["request"]) {
    const p = this.state.googleAccessChange;
    if (!this.googleAccessWork && p?.request === request && (p.error || p.saved)) this.set({ googleAccessChange: undefined });
  }

  private changePicture(png: string, calls: Api): Promise<T.PersonView> {
    if (!this.alive) return Promise.reject(Error("stale or disconnected workspace"));
    if (this.pictureWork) return this.pictureWork.png === png ? this.pictureWork.work : Promise.reject(Error("Wait for the current picture change to finish."));
    const o = this.state.overview;
    if (!o?.person) return calls.setPersonPicture(png);
    const change = { person: o.person, seq: o.seq, png };
    const current = () => this.alive && this.state.pictureChange?.person === change.person;
    this.set({ pictureChange: change });
    const work = Promise.resolve().then(async () => {
      try {
        const saved = await calls.setPersonPicture(png);
        if (current()) this.set({ pictureChange: { ...change, saved } });
        return saved;
      } catch (error) {
        if (current()) {
          this.set({ pictureChange: undefined }); // reveal current state, never restore an old snapshot
          void this.refetch(); // a lost reply may follow a successful save
        }
        throw error;
      } finally {
        if (this.pictureWork?.work === work) this.pictureWork = undefined;
      }
    });
    this.pictureWork = { png, work };
    return work;
  }

  private startDM(address: string, calls: Api): Promise<{ id: string }> {
    const person = this.state.overview?.person?.person;
    if (!this.alive || !person) return Promise.reject(Error("Your verified person is not available in this workspace."));
    const key = person + ":" + address, prior = this.dmStartWork.get(key);
    if (prior) return prior;
    // Each native create starts a separate signed conversation. Share only
    // concurrent identical input; never replay a creation after a lost reply.
    const work = Promise.resolve().then(() => {
      if (!this.alive || this.state.overview?.person?.person !== person) throw Error("This workspace or person changed before the chat could start.");
      return calls.newDM(address);
    }).finally(() => {
      if (this.dmStartWork.get(key) === work) this.dmStartWork.delete(key);
    });
    this.dmStartWork.set(key, work);
    return work;
  }

  createGroup(title: string, people: string[]): Promise<string> {
    const person = this.state.overview?.person?.person;
    if (!this.alive || !person) return Promise.reject(Error("Your verified person is not available in this workspace."));
    const old = this.state.groupCreation;
    const same = old?.person === person && old.request.title === title && JSON.stringify(old.request.people) === JSON.stringify(people);
    if (old && !same) return Promise.reject(Error("Review the group already being created before starting another."));
    if (this.groupCreationWork) return this.groupCreationWork;
    if (old?.done && old.id) return Promise.resolve(old.id);
    const request = old?.request || { title, people: [...people] };
    let pending: NonNullable<State["groupCreation"]> = old ? { ...old, error: undefined } : { request, person, remaining: [...people] };
    const current = () => this.alive && this.state.overview?.person?.person === person && this.state.groupCreation?.request === request;
    this.set({ groupCreation: pending });
    const work = Promise.resolve().then(async () => {
      try {
        if (!current()) throw Error("This workspace or person changed before the group could start.");
        // Creation is not replayed automatically after an uncertain response.
        // Once its real ID is known, retry only the remaining invitations.
        if (!pending.id) {
          const { id } = await this.api.newGroup(title);
          if (!current()) throw Error("This workspace or person changed while the group was being created.");
          pending = { ...pending, id }; this.set({ groupCreation: pending });
        }
        const id = pending.id;
        if (!id) throw Error("The group response did not include its conversation ID.");
        for (const target of pending.remaining) {
          if (!current()) throw Error("This workspace or person changed before the next invitation.");
          await this.api.inviteToGroup({ conv: id, person: target, history: {} });
          if (!current()) throw Error("This workspace or person changed while inviting people.");
          pending = { ...pending, remaining: pending.remaining.filter(p => p !== target) };
          this.set({ groupCreation: pending });
        }
        pending = { ...pending, done: true }; this.set({ groupCreation: pending });
        return id;
      } catch (error) {
        if (current()) this.set({ groupCreation: { ...pending, error: errorText(error) } });
        throw error;
      } finally {
        if (this.groupCreationWork === work) this.groupCreationWork = undefined;
        if (current()) void this.refetch();
      }
    });
    this.groupCreationWork = work;
    return work;
  }

  clearGroupCreation(request: NonNullable<State["groupCreation"]>["request"]) {
    const pending = this.state.groupCreation;
    if (!this.groupCreationWork && pending?.request === request && (pending.done || pending.error)) this.set({ groupCreation: undefined });
  }

  sendInvitations(conv: string, targets: InvitationTarget[]): Promise<InvitationSend> {
    const person = this.state.overview?.person?.person, old = this.state.invitationSends?.[conv];
    if (!this.alive || !person || !targets.length || targets.some(t => t.input.conv !== conv)) return Promise.reject(Error("This invitation's verified conversation or person is unavailable."));
    if (old && JSON.stringify(old.targets) !== JSON.stringify(targets)) return Promise.reject(Error("Review this chat's pending invitations before sending another."));
    const running = this.invitationWork.get(conv);
    if (running) return running;
    if (old?.done) return Promise.resolve(old);
    const captured = old?.targets || structuredClone(targets);
    let pending: InvitationSend = old ? { ...old, error: undefined } : { targets: captured, person, next: 0, agents: {} };
    const current = () => this.alive && this.state.overview?.person?.person === person && this.state.invitationSends?.[conv]?.targets === captured;
    const update = () => this.set({ invitationSends: { ...this.state.invitationSends, [conv]: pending } });
    update();
    const work = Promise.resolve().then(async () => {
      try {
        for (let i = pending.next; i < captured.length; i++) {
          if (!current()) throw Error("This workspace or person changed before the next invitation.");
          const target = captured[i];
          if (target.route === "agent") {
            // Native and browser APIs both verify the named host catalog and
            // exact history/permission scope before admitting this invitation.
            let value = pending.agents[i] || await this.api.inviteAgent(target.input);
            if (!current()) throw Error("This invitation's workspace or person changed.");
            pending = { ...pending, agents: { ...pending.agents, [i]: value } }; update();
            if (target.joinOwn && value.state !== "active" && !value.owner_invited && value.can_decide) {
              value = await this.api.decideAgent(value.pid, true);
              if (!current()) throw Error("This invitation's workspace or person changed.");
              pending = { ...pending, agents: { ...pending.agents, [i]: value } };
            }
          } else if (target.route === "guest") await this.api.inviteGuest(target.input);
          else await this.api.inviteToGroup(target.input);
          if (!current()) throw Error("This invitation's workspace or person changed.");
          pending = { ...pending, next: i + 1 }; update();
        }
        pending = { ...pending, done: true }; update();
        this.toast(invitationResult(pending), "ok");
        return pending;
      } catch (error) {
        if (current()) { pending = { ...pending, error: errorText(error) }; update(); this.toast("Invitation not confirmed. Reopen Bring in to review or retry the exact selection.", "error"); }
        throw error;
      } finally {
        if (this.invitationWork.get(conv) === work) this.invitationWork.delete(conv);
        if (current()) void this.refetch();
      }
    });
    this.invitationWork.set(conv, work);
    return work;
  }

  clearInvitationSend(conv: string, targets: InvitationTarget[]) {
    const pending = this.state.invitationSends?.[conv];
    if (this.invitationWork.has(conv) || pending?.targets !== targets || !pending.done && !pending.error) return;
    const invitationSends = { ...this.state.invitationSends }; delete invitationSends[conv];
    this.set({ invitationSends });
  }

  private deviceDecisionMatches(p: NonNullable<State["deviceDecisions"]>[string], o: T.Overview): boolean {
    const l = o.links?.find(l => l.id === p.link.id);
    return o.person?.person === p.person && !!l && l.state === "pending" &&
      l.address === p.link.address && l.fingerprint === p.link.fingerprint &&
      l.expires === p.link.expires && l.requested_at === p.link.requested_at;
  }

  private presentDeviceDecisions(s: State): State {
    if (!s.overview || !Object.keys(s.deviceDecisions || {}).length) return s;
    if (this.deviceDecisionState?.source === s) return this.deviceDecisionState.value;
    const links = s.overview.links?.filter(l => {
      const p = s.deviceDecisions?.[l.id];
      return !p || !this.deviceDecisionMatches(p, s.overview!);
    });
    // This removes an already-made local choice from attention, never adds a
    // device or grants membership. Only the authoritative roster does that.
    const value = { ...s, overview: { ...s.overview, links } };
    this.deviceDecisionState = { source: s, value };
    return value;
  }

  private pruneDeviceDecisions() {
    const o = this.state.overview;
    if (!o || !this.state.deviceDecisions) return;
    const pending = Object.entries(this.state.deviceDecisions).filter(([, p]) => this.deviceDecisionMatches(p, o));
    if (pending.length !== Object.keys(this.state.deviceDecisions).length) this.set({ deviceDecisions: Object.fromEntries(pending) });
  }

  private decideDevice(id: string, accept: boolean, calls: Api): Promise<{ note: string }> {
    if (!this.alive) return Promise.reject(Error("stale or disconnected workspace"));
    const prior = this.deviceDecisionWork.get(id);
    if (prior) return prior.accept === accept ? prior.work : Promise.reject(Error("Wait for this device decision to finish."));
    if (this.state.deviceDecisions?.[id]) return Promise.reject(Error("Check the pending device decision before trying again."));
    const o = this.state.overview, link = o?.links?.find(l => l.id === id && l.state === "pending");
    if (!link || !o?.person?.person) return calls.decideDevice(id, accept);
    const change = { link, person: o.person.person, accept };
    const current = () => this.alive && this.state.deviceDecisions?.[id]?.link === link;
    this.set({ deviceDecisions: { ...this.state.deviceDecisions, [id]: change } });
    const work = Promise.resolve().then(async () => {
      try {
        const result = await calls.decideDevice(id, accept);
        if (current()) {
          this.set({ deviceDecisions: { ...this.state.deviceDecisions, [id]: { ...change, saved: true } } });
          this.pruneDeviceDecisions();
          void this.refetch();
        }
        return result;
      } catch (error) {
        if (current()) {
          const pending = { ...this.state.deviceDecisions }; delete pending[id];
          this.set({ deviceDecisions: pending }); // reveal current state, never replay an old snapshot
          void this.refetch(); // a lost reply may follow a stored decision
        }
        throw error;
      } finally {
        if (this.deviceDecisionWork.get(id)?.work === work) this.deviceDecisionWork.delete(id);
      }
    });
    this.deviceDecisionWork.set(id, { accept, work });
    return work;
  }

  private pruneDeviceRemovals() {
    const o = this.state.overview, changes = this.state.deviceRemovals;
    if (!o || !changes) return;
    const pending = Object.entries(changes).filter(([, p]) => o.person?.person === p.person &&
      o.person.devices?.some(d => d.address === p.device.address && d.fingerprint === p.device.fingerprint));
    if (pending.length !== Object.keys(changes).length) this.set({ deviceRemovals: Object.fromEntries(pending) });
  }

  // dismissAgent sends one exact dismissal; a repeat while it runs is that
  // same request. Only this agent's control waits. Presentation only: the
  // participation stays as the server reports it until a refresh shows it
  // ended, and a failure restores the control with the error.
  private dismissAgent(pid: string, calls: Api): Promise<T.AgentView> {
    if (!this.alive) return Promise.reject(Error("stale or disconnected workspace"));
    const prior = this.agentDismissalWork.get(pid);
    if (prior) return prior;
    const conv = this.state.dm?.agents?.some(a => a.pid === pid) ? this.state.dm.id : "";
    const change = { conv };
    const current = () => this.alive && this.state.agentDismissals?.[pid] === change;
    this.set({ agentDismissals: { ...this.state.agentDismissals, [pid]: change } });
    const work = Promise.resolve().then(async () => {
      try {
        const result = await calls.dismissAgent(pid);
        if (current()) this.set({ agentDismissals: { ...this.state.agentDismissals, [pid]: { ...change, saved: true } } });
        return result;
      } catch (error) {
        if (current()) {
          const pending = { ...this.state.agentDismissals }; delete pending[pid];
          this.set({ agentDismissals: pending });
        }
        throw error;
      } finally {
        if (this.agentDismissalWork.get(pid) === work) this.agentDismissalWork.delete(pid);
      }
    });
    this.agentDismissalWork.set(pid, work);
    return work;
  }

  private removeDevice(address: string, calls: Api): Promise<{ note: string }> {
    if (!this.alive) return Promise.reject(Error("stale or disconnected workspace"));
    const prior = this.deviceRemovalWork.get(address);
    if (prior) return prior;
    if (this.state.deviceRemovals?.[address]) return Promise.reject(Error("Check the pending device removal before trying again."));
    const person = this.state.overview?.person, device = person?.devices?.find(d => d.address === address);
    if (!device || !person?.person) return calls.removeDevice(address);
    const change = { device, person: person.person };
    const current = () => this.alive && this.state.deviceRemovals?.[address]?.device === device;
    // Presentation only. Never remove the device from the authoritative roster
    // used by permission, routing, and identity selectors before confirmation.
    this.set({ deviceRemovals: { ...this.state.deviceRemovals, [address]: change } });
    const work = Promise.resolve().then(async () => {
      try {
        const result = await calls.removeDevice(address);
        if (current()) {
          this.set({ deviceRemovals: { ...this.state.deviceRemovals, [address]: { ...change, saved: true } } });
          this.pruneDeviceRemovals();
          void this.refetch();
        }
        return result;
      } catch (error) {
        if (current()) {
          const pending = { ...this.state.deviceRemovals }; delete pending[address];
          this.set({ deviceRemovals: pending });
          void this.refetch();
        }
        throw error;
      } finally {
        if (this.deviceRemovalWork.get(address) === work) this.deviceRemovalWork.delete(address);
      }
    });
    this.deviceRemovalWork.set(address, work);
    return work;
  }

  private presentGroupChanges(s: State): State {
    const renames = Object.values(s.groupChanges || {}).filter(p => p.change.action === "rename" && !p.error);
    if (!renames.length) return s;
    if (this.groupChangeState?.source === s) return this.groupChangeState.value;
    // Only the displayed name changes. Membership and roles stay verified.
    const names = new Map(renames.map(p => [p.change.conv, p.change.title]));
    const show = <V extends T.DMThread | T.DMSummary>(t: V): V => names.has(t.id) ? { ...t, title: names.get(t.id) } : t;
    const value = { ...s, dm: s.dm ? show(s.dm) : null,
      overview: s.overview ? { ...s.overview, dms: s.overview.dms?.map(show) || null } : null };
    this.groupChangeState = { source: s, value };
    return value;
  }

  private createTeam(input: T.TeamChange, calls: Api): Promise<T.TeamState> {
    if (!this.alive) return Promise.reject(Error("stale or disconnected workspace"));
    const prior = this.teamCreationWork;
    if (prior) return this.state.teamCreation && JSON.stringify(prior.change) === JSON.stringify(input)
      ? prior.work : Promise.reject(Error("Wait for this people list to finish saving."));
    if (this.state.teamCreation && !this.state.teamCreation.error) return Promise.reject(Error("Check the pending people list before creating another."));
    const person = this.state.overview?.person?.person;
    if (!person) return Promise.reject(Error("Your verified person is not available in this workspace."));
    const change = { ...input }, pending = { change, person };
    const current = () => this.alive && this.state.teamCreation?.change === change;
    this.set({ teamCreation: pending });
    const work = Promise.resolve().then(async () => {
      try {
        const saved = await calls.changeTeam(change);
        if (current()) this.set({ teamCreation: { ...pending, saved } });
        return saved;
      } catch (error) {
        if (current()) this.set({ teamCreation: { ...pending, error: errorText(error) } });
        throw error;
      } finally {
        if (this.teamCreationWork?.work === work) this.teamCreationWork = undefined;
      }
    });
    this.teamCreationWork = { change, work };
    return work;
  }

  confirmTeamCreation(view: T.TeamsView) {
    const pending = this.state.teamCreation;
    if (!pending?.saved || !view.current || view.status !== "available") return;
    const saved = pending.saved, current = view.teams?.find(t => t.id === saved.id);
    if (current && !current.conflict && current.seq >= saved.seq) this.set({ teamCreation: undefined });
  }

  changePeopleList(input: T.TeamChange, original: T.TeamView): Promise<T.TeamState> {
    if (!this.alive || input.team !== original.id || input.op === "create") return Promise.reject(Error("This people list is no longer selected."));
    const id = original.id, prior = this.teamChangeWork.get(id);
    if (prior) return this.state.teamChanges?.[id] && JSON.stringify(prior.change) === JSON.stringify(input) ? prior.work : Promise.reject(Error("Wait for this list's pending change to finish."));
    const old = this.state.teamChanges?.[id], person = this.state.overview?.person?.person;
    if (old && !old.error) return Promise.reject(Error("Check the pending list change before trying again."));
    if (!person) return Promise.reject(Error("Your verified person is not available in this workspace."));
    const change = { ...input, ...(input.agent ? { agent: { ...input.agent } } : {}) }, pending = { change, person, original };
    const current = () => this.alive && this.state.teamChanges?.[id]?.change === change;
    this.set({ teamChanges: { ...this.state.teamChanges, [id]: pending } });
    const work = Promise.resolve().then(async () => {
      try {
        const saved = await this.api.changeTeam(change);
        if (current()) this.set({ teamChanges: { ...this.state.teamChanges, [id]: { ...pending, saved } } });
        return saved;
      } catch (error) {
        if (current()) this.set({ teamChanges: { ...this.state.teamChanges, [id]: { ...pending, error: errorText(error) } } });
        throw error;
      } finally {
        if (this.teamChangeWork.get(id)?.work === work) this.teamChangeWork.delete(id);
      }
    });
    this.teamChangeWork.set(id, { change, work });
    return work;
  }

  confirmTeamChanges(view: T.TeamsView) {
    if (!view.current || view.status !== "available" || !this.state.teamChanges) return;
    const version = (t: T.TeamView) => JSON.stringify([t.realm_id, t.id, t.version, t.seq, t.hash, t.name, t.members, t.managers, t.agents, t.archived, t.conflict]);
    const entries = Object.entries(this.state.teamChanges), keep = entries.filter(([id, p]) => {
      const current = view.teams?.find(t => t.id === id);
      return current ? current.seq < p.original.seq || version(current) === version(p.original) : view.truncated;
    });
    if (keep.length !== entries.length) this.set({ teamChanges: Object.fromEntries(keep) });
  }

  private changeGroup(input: T.GroupChange, calls: Api): Promise<T.GroupChangeResult> {
    if (!this.alive) return Promise.reject(Error("stale or disconnected workspace"));
    const prior = this.groupChangeWork.get(input.conv);
    if (prior) return this.state.groupChanges?.[input.conv] && JSON.stringify(prior.change) === JSON.stringify(input) ? prior.work : Promise.reject(Error("Wait for this group change to finish."));
    const old = this.state.groupChanges?.[input.conv];
    if (old && !old.error) return Promise.reject(Error("Check the pending group change before trying again."));
    const original = this.state.views[input.conv] as T.DMThread | undefined || old?.original, person = this.state.overview?.person?.person;
    if (!original || original.kind !== "group" || !person) return calls.manageGroup(input);
    const change = { ...input }, summary = this.state.overview?.dms?.find(d => d.id === input.conv);
    const pending: PendingGroupChange = { change, original, person, summary: summary && groupVersion(summary) };
    const current = () => this.alive && this.state.groupChanges?.[input.conv]?.change === change;
    this.set({ groupChanges: { ...this.state.groupChanges, [input.conv]: pending } });
    // Leaving navigates now. A later reply never closes another selected chat.
    if (input.action === "leave" && this.state.open?.kind === "dm" && this.state.open.id === input.conv) {
      this.setPanel(false); this.close();
    }
    const work = Promise.resolve().then(async () => {
      try {
        const result = await calls.manageGroup(change);
        if (current()) {
          this.set({ groupChanges: { ...this.state.groupChanges, [input.conv]: { ...pending, saved: true, queued: result.queued } } });
          void this.refetch();
        }
        return result;
      } catch (error) {
        if (current()) {
          this.set({ groupChanges: { ...this.state.groupChanges, [input.conv]: { ...pending, error: errorText(error) } } });
          void this.refetch();
        }
        throw error;
      } finally {
        if (this.groupChangeWork.get(input.conv)?.work === work) this.groupChangeWork.delete(input.conv);
      }
    });
    this.groupChangeWork.set(input.conv, { change: input, work });
    return work;
  }

  /** Close a refused group change. Only a failed one: nothing changed in
   * the group, so the current signed group view stays the truth. */
  dismissGroupChange(id: string) {
    const pending = this.state.groupChanges?.[id];
    if (!pending?.error || this.groupChangeWork.has(id)) return;
    const next = { ...this.state.groupChanges };
    delete next[id];
    this.set({ groupChanges: next });
  }

  async checkGroupChange(id: string) {
    const pending = this.state.groupChanges?.[id], before = this.state.views[id];
    if (!pending || !this.alive) return;
    const view = await this.api.dm(id);
    if (!this.alive || this.state.groupChanges?.[id] !== pending || this.state.views[id] !== before) return;
    if (view.id !== id) throw Error("The exact group could not be confirmed.");
    this.keep(id, view);
    if (this.state.open?.kind === "dm" && this.state.open.id === id && this.state.dm === before) this.set({ dm: this.state.views[id] as T.DMThread });
    void this.refetch();
  }

  private groupDecisionMatches(p: NonNullable<State["groupDecisions"]>[string], o: T.Overview): boolean {
    const i = o.group_invitations?.find(i => i.id === p.invitation.id), original = p.invitation;
    return o.person?.person === p.person && !!i && i.direction === "in" &&
      i.status === original.status && i.conv === original.conv && i.inviter === original.inviter &&
      i.target === original.target && i.title === original.title && JSON.stringify(i.history) === JSON.stringify(original.history);
  }

  private presentGroupDecisions(s: State): State {
    if (!s.overview || !Object.keys(s.groupDecisions || {}).length) return s;
    if (this.groupDecisionState?.source === s) return this.groupDecisionState.value;
    const keep = (i: T.GroupInvitationView) => {
      const p = s.groupDecisions?.[i.id];
      return !p || !this.groupDecisionMatches(p, s.overview!);
    };
    // Remove only decided attention. Acceptance is never group membership or
    // a history grant; the signed current group remains the sole authority.
    const value = { ...s, invitations: s.invitations.filter(keep),
      overview: { ...s.overview, group_invitations: s.overview.group_invitations?.filter(keep) } };
    this.groupDecisionState = { source: s, value };
    return value;
  }

  private pruneGroupDecisions() {
    const o = this.state.overview, changes = this.state.groupDecisions;
    if (!o || !changes) return;
    const pending = Object.entries(changes).filter(([, p]) => this.groupDecisionMatches(p, o));
    if (pending.length !== Object.keys(changes).length) this.set({ groupDecisions: Object.fromEntries(pending) });
  }

  private decideGroup(id: string, accept: boolean, calls: Api): Promise<{ recorded: boolean }> {
    if (!this.alive) return Promise.reject(Error("stale or disconnected workspace"));
    const prior = this.groupDecisionWork.get(id);
    if (prior) return prior.accept === accept ? prior.work : Promise.reject(Error("Wait for this group decision to finish."));
    if (this.state.groupDecisions?.[id]) return Promise.reject(Error("Check the pending group decision before trying again."));
    const o = this.state.overview, invitation = o?.group_invitations?.find(i => i.id === id && i.direction === "in" && ["pending", "stale"].includes(i.status));
    if (!invitation || !o?.person?.person) return calls.decideGroup(id, accept);
    const change = { invitation, person: o.person.person, accept };
    const current = () => this.alive && this.state.groupDecisions?.[id]?.invitation === invitation;
    this.set({ groupDecisions: { ...this.state.groupDecisions, [id]: change } });
    const work = Promise.resolve().then(async () => {
      try {
        const result = await calls.decideGroup(id, accept);
        if (current()) {
          this.set({ groupDecisions: { ...this.state.groupDecisions, [id]: { ...change, saved: true } } });
          this.pruneGroupDecisions();
          void this.refetch();
        }
        return result;
      } catch (error) {
        if (current()) {
          const pending = { ...this.state.groupDecisions }; delete pending[id];
          this.set({ groupDecisions: pending });
          void this.refetch();
        }
        throw error;
      } finally {
        if (this.groupDecisionWork.get(id)?.work === work) this.groupDecisionWork.delete(id);
      }
    });
    this.groupDecisionWork.set(id, { accept, work });
    return work;
  }

  private presentReminders(s: State): State {
    if (!s.overview || !Object.keys(s.reminderChanges).length) return s;
    if (this.reminderState?.source === s) return this.reminderState.value;
    const cached = this.reminderOverviewCache;
    let overview = s.overview;
    if (cached?.source === overview && cached.changes === s.reminderChanges) overview = cached.value;
    else {
      for (const p of Object.values(s.reminderChanges)) {
        const current = overview.reminders?.find(r => r.message === p.intent.message);
        // A newer generation wins even when another device chose the same time.
        // Hosts without generation metadata use the more conservative sequence.
        if (p.status === "failed" || reminderVersion(current) !== p.original ||
            (!current?.revision && overview.seq !== p.seq)) continue;
        overview = this.reminderOverview(overview, p.intent.message, p.reminder);
      }
      this.reminderOverviewCache = { source: s.overview, changes: s.reminderChanges, value: overview };
    }
    const value = overview === s.overview ? s : { ...s, overview };
    this.reminderState = { source: s, value };
    return value;
  }

  private presentTopics(): State {
    const s = this.state;
    if (!Object.keys(s.topicPreviews).length) return s;
    if (this.topicState?.source === s) return this.topicState.value;
    let views = s.views, overview = s.overview;
    const cached = this.topicViews;
    if (cached?.source === s.views && cached.overview === s.overview && cached.previews === s.topicPreviews) {
      views = cached.views; overview = cached.shownOverview;
    } else {
      for (const p of Object.values(s.topicPreviews)) {
        const c = p.change;
        if (c.conv) {
          const v = views[c.conv] as T.DMThread | undefined;
          if (v?.topics) views = { ...views, [c.conv]: { ...v, topics: v.topics.map(t => t.id === c.id ? presentTopic(t, p) : t) } };
        } else {
          const v = views[c.id] as T.Thread | undefined;
          if (v?.topic) views = { ...views, [c.id]: { ...v, topic: presentTopic(v.topic, p) } };
          if (overview) overview = { ...overview,
            threads: overview.threads?.map(t => t.id === c.id ? presentTopic(t, p) : t) || null,
            topics: overview.topics?.map(t => t.latest.id === c.id ? { ...t, latest: presentTopic(t.latest, p) } : t) };
        }
      }
      this.topicViews = { source: s.views, overview: s.overview, previews: s.topicPreviews, views, shownOverview: overview };
    }
    const value = { ...s, views, overview, dm: s.dm ? views[s.dm.id] as T.DMThread ?? s.dm : null, thread: s.thread ? views[s.thread.id] as T.Thread ?? s.thread : null };
    this.topicState = { source: s, value };
    return value;
  }

  private presentMessages(s: State): State {
    if (!Object.keys(s.messageChanges).length) return s;
    if (this.messageState?.source === s) return this.messageState.value;
    let views = s.views;
    const cached = this.messageViews;
    if (cached?.source === s.views && cached.changes === s.messageChanges) views = cached.value;
    else {
      for (const p of Object.values(s.messageChanges)) {
        const v = views[p.view];
        if (!v?.messages) continue;
        const at = v.messages.findIndex(m => messageMatches(m, p.control));
        if (at < 0) continue;
        const m = v.messages[at], shown = presentMessage(m, p);
        if (shown === m) continue;
        const messages = [...v.messages]; messages[at] = shown;
        views = { ...views, [v.id]: { ...v, messages } as View };
      }
      this.messageViews = { source: s.views, changes: s.messageChanges, value: views };
    }
    const value = views === s.views ? s : { ...s, views,
      dm: s.dm ? views[s.dm.id] as T.DMThread ?? s.dm : null,
      thread: s.thread ? views[s.thread.id] as T.Thread ?? s.thread : null };
    this.messageState = { source: s, value };
    return value;
  }

  private changeMessage(action: MessageChange["action"], control: T.ControlAction, calls: Api): Promise<{ note: string; cancelled?: boolean }> {
    if (!this.alive) return Promise.reject(Error("stale or disconnected workspace"));
    const key = messageChangeKey(control), prior = this.messageWork.get(key);
    const selected = this.state.open;
    const view = control.conv || (selected?.kind === "thread" ? selected.id : "");
    const original = this.state.views[view]?.messages?.find(m => messageMatches(m, control));
    const call = () => action === "edit" ? calls.edit(control) : calls.retract(control);
    // A change still riding with its unsubmitted send (intend) gives way to a
    // newer one, which rides in its place; the earlier one then ends quietly.
    let replaces: string | undefined;
    if (prior?.early && !prior.early.superseded && (prior.action !== action || prior.text !== control.text) &&
      original?.can?.includes(action) && this.sends.intend(prior.early.send, { action, text: control.text })) {
      prior.early.superseded = true;
      replaces = prior.early.send;
      this.messageWork.delete(key);
    } else if (prior) {
      if (prior.action !== action || prior.text !== control.text) return Promise.reject(Error("The previous message change is still pending. Your edit is kept; try again after it finishes."));
      return prior.work;
    }
    // The server still validates every action. Never manufacture local authority.
    if (!original || !original.can?.includes(action)) return call();
    // A message still being sent here (_local: its /api/dm/send is in flight)
    // shows the change at once. Before its request is submitted (files still
    // staging) the change rides with it: an edit becomes its words, a
    // deletion withdraws it, and no original reaches anyone first. Once
    // submitted, the change goes after that send settles, naming the same
    // lid (the host resolves its queued or stored row).
    const sending = !!(original as { _local?: boolean })._local && this.sends.has(original.id) ? original.id : "";
    const early: { send: string; superseded?: boolean } | undefined = replaces ? { send: replaces } : sending && this.sends.intend(sending, { action, text: control.text }) ? { send: sending } : undefined;
    let p: MessageChange = { action, control: { ...control }, view, original: messageVersion(original), status: "pending" };
    // An earlier failed change on this same message gives way to this one.
    const messageChanges = Object.fromEntries(Object.entries(this.state.messageChanges).filter(([k, c]) => k === key || c.view !== view || c.status !== "failed" || !messageMatches(original, c.control)));
    this.set({ messageChanges: { ...messageChanges, [key]: p } });
    const since = this.changeSeq;
    let unsent = false, finished = false;
    const forget = () => { if (!this.alive || this.state.messageChanges[key] !== p) return; const messageChanges = { ...this.state.messageChanges }; delete messageChanges[key]; this.set({ messageChanges }); };
    const work = Promise.resolve().then(async (): Promise<{ note: string; cancelled?: boolean }> => {
      try {
        if (early) {
          let stored = true;
          try { await this.sends.settled(early.send); } catch { stored = false; }
          if (early.superseded) { finished = true; return { note: "" }; } // a newer change took its place
          if (action === "delete") {
            // Withdrawn before it was submitted: nothing was sent, so it is gone.
            if (!stored) { finished = true; forget(); return { note: "Deleted." }; }
          } else if (stored) {
            // Sent with the edited words: its stored row is the edit.
            finished = true; forget(); return { note: "Edited." };
          } else {
            unsent = true;
            throw Error("The message wasn’t sent, so the edit wasn’t saved. Your edited text is kept.");
          }
          // A deletion whose send was submitted anyway (raced): delete it as usual.
        } else if (sending) {
          try { await this.sends.settled(sending); }
          catch {
            unsent = true;
            throw Error(action === "edit" ? "The message wasn’t sent, so the edit wasn’t saved. Your edited text is kept." : "The message wasn’t sent; it was not deleted.");
          }
          // The stored row may present other fields than the sending one did.
          const now = this.state.views[view]?.messages?.find(m => messageMatches(m, control));
          if (now && this.state.messageChanges[key] === p) { p = { ...p, original: messageVersion(now) }; this.set({ messageChanges: { ...this.state.messageChanges, [key]: p } }); }
        }
        const result = await call();
        if (action === "delete" && (result as { cancelled?: boolean } | undefined)?.cancelled === true) {
          // The host withdrew it before it was sent (a queued message): its
          // sending row and original draft leave now; no stored row will come.
          this.sends.withdraw(control.id, (original as { lid?: string }).lid, sending);
          forget();
          return result;
        }
        if (this.alive) this.set({ messageChanges: { ...this.state.messageChanges, [key]: { ...p, status: "saved" } } });
        return result;
      } catch (error) {
        if (this.alive) this.set({ messageChanges: { ...this.state.messageChanges, [key]: { ...p, status: "failed", error: errorText(error) } } });
        throw error;
      } finally {
        if (this.messageWork.get(key)?.work === work) this.messageWork.delete(key);
        if (this.alive && !finished) this.afterMessageChange(view, control, key, since, unsent);
      }
    });
    this.messageWork.set(key, { action, text: control.text, work, ...(early ? { early } : {}) });
    return work;
  }

  // Read current truth even after a lost write response; never replay work.
  // A saved change the shown view already confirms, after a sequenced change
  // event heard since it began, needs no second read of the whole view: that
  // event's own refetch covers it (as Composer's send does).
  private afterMessageChange(view: string, control: T.ControlAction, key: string, since: number, unsent: boolean) {
    const p = this.state.messageChanges[key];
    if (unsent) {
      // Nothing was sent: a deletion of a message that was never sent leaves
      // nothing to show; a failed edit keeps its words for Edit again.
      const gone = !this.state.views[view]?.messages?.some(m => messageMatches(m, control));
      if (p?.action === "delete" || gone) { const messageChanges = { ...this.state.messageChanges }; delete messageChanges[key]; this.set({ messageChanges }); }
      // Its row left (a phone keeps the exact request in Saved messages): the
      // edited words go back to an empty composer rather than being lost.
      const draft = control.conv ? this.draft(control.conv) : undefined;
      if (p?.action === "edit" && gone && control.conv && control.text && !draft?.text && !(draft?.files || []).length) this.setDraft(control.conv, { ...draft, text: replyText(control.text) });
      return;
    }
    const m = this.state.views[view]?.messages?.find(m => messageMatches(m, control));
    if (p?.status === "saved" && m && changeConfirmed(m, p) && this.changeSeq > 0 && this.changeSeq !== since) {
      const messageChanges = { ...this.state.messageChanges }; delete messageChanges[key];
      this.set({ messageChanges });
      void this.refetch(false, this.changeSeq);
      return;
    }
    void this.loadOpen(this.state.open?.id === view ? this.state.open : { kind: control.conv ? "dm" : "thread", id: view }, true);
    void this.load(false);
  }

  /** localChange: the edit or deletion the person made on a message still being sent here, by its send id. */
  localChange(id: string): MessageChange | undefined {
    return Object.values(this.state.messageChanges).find(p => p.control.id === id && p.control.dir === "out");
  }

  discardFailedEdit(control: T.ControlAction) {
    const key = messageChangeKey(control), p = this.state.messageChanges[key];
    if (p?.action !== "edit" || p.status !== "failed" || this.messageWork.has(key)) return;
    const messageChanges = { ...this.state.messageChanges }; delete messageChanges[key];
    this.set({ messageChanges });
  }
  get returningToReview() { return !!this.state.open && this.unreadReturn === this.state.open; }
  subscribe = (fn: () => void) => { this.subs.add(fn); return () => this.subs.delete(fn); };
  private set(patch: Partial<State>) {
    if (!this.alive) return;
    if (Object.keys(patch).every(key => Object.is(this.state[key as keyof State], patch[key as keyof State]))) return;
    this.state = { ...this.state, ...patch };
    if (this.state.groupCreation && patch.overview && patch.overview.person?.person !== this.state.groupCreation.person) {
      this.state = { ...this.state, groupCreation: undefined };
      this.groupCreationWork = undefined;
    }
    if (this.state.invitationSends && patch.overview) {
      const entries = Object.entries(this.state.invitationSends), keep = entries.filter(([, p]) => p.person === patch.overview?.person?.person);
      if (keep.length !== entries.length) {
        const kept = new Set(keep.map(([id]) => id));
        for (const [id] of entries) if (!kept.has(id)) this.invitationWork.delete(id);
        this.state = { ...this.state, invitationSends: Object.fromEntries(keep) };
      }
    }
    if (this.state.personRename && patch.overview && this.state.personRename.request.person !== patch.overview.person?.person) {
      this.state = { ...this.state, personRename: undefined }; this.personRenameWork = undefined;
    }
    if (this.state.personCreation && patch.overview) {
      const { request } = this.state.personCreation, o = patch.overview;
      if (o.person || !o.persons || o.role !== "unset" || o.link?.state === "pending" || o.me.address !== request.address || o.me.fingerprint !== request.fingerprint) {
        this.state = { ...this.state, personCreation: undefined }; this.personCreationWork = undefined;
      }
    }
    if (this.state.workspaceRename && patch.overview) {
      const { request } = this.state.workspaceRename, o = patch.overview;
      if (o.me.address !== request.address || o.me.fingerprint !== request.fingerprint || o.person?.person !== request.person) {
        this.state = { ...this.state, workspaceRename: undefined }; this.workspaceRenameWork = undefined;
      }
    }
    if (this.state.googleAccessChange && patch.overview) {
      const { request } = this.state.googleAccessChange, o = patch.overview;
      if (o.me.address !== request.address || o.me.fingerprint !== request.fingerprint || o.person?.person !== request.person) {
        this.state = { ...this.state, googleAccessChange: undefined }; this.googleAccessWork = undefined;
      }
    }
    if (this.state.teamCreation && patch.overview && patch.overview.person?.person !== this.state.teamCreation.person) this.state = { ...this.state, teamCreation: undefined };
    if (this.state.teamChanges && patch.overview) {
      const entries = Object.entries(this.state.teamChanges), keep = entries.filter(([, p]) => p.person === patch.overview?.person?.person);
      if (keep.length !== entries.length) this.state = { ...this.state, teamChanges: Object.fromEntries(keep) };
    }
    if (this.state.groupChanges && (patch.views || patch.overview)) {
      const entries = Object.entries(this.state.groupChanges);
      const keep = entries.filter(([id, p]) => {
        const view = this.state.views[id] as T.DMThread | undefined;
        const summary = this.state.overview?.dms?.find(d => d.id === id);
        return this.state.overview?.person?.person === p.person &&
          (!view || groupVersion(view) === groupVersion(p.original)) &&
          (p.summary === undefined || !!summary && groupVersion(summary) === p.summary);
      });
      if (keep.length !== entries.length) this.state = { ...this.state, groupChanges: Object.fromEntries(keep) };
    }
    if (this.state.agentDismissals && (patch.dm || patch.views)) {
      // A saved dismissal waits for the conversation to show it ended.
      const entries = Object.entries(this.state.agentDismissals), keep = entries.filter(([pid, p]) => {
        const t = this.state.dm?.id === p.conv ? this.state.dm : this.state.views[p.conv] as T.DMThread | undefined;
        const agent = t?.agents?.find(a => a.pid === pid);
        return !p.saved || !!agent && (agent.state === "active" || agent.state === "invited");
      });
      if (keep.length !== entries.length) this.state = { ...this.state, agentDismissals: Object.fromEntries(keep) };
    }
    for (const fn of this.subs) fn();
  }

  // ---- lifecycle
  // start listens before the first load: a change told while that load
  // runs (an arrival, the relay connection coming up) causes one more load
  // right after it, as during any load (refetch), instead of staying unseen
  // until the next change. A large history makes that first load long.
  // A handle that cannot listen (stale, blocked) cannot load either: the
  // first load then says why.
  async start() {
    this.syncScheduleSaves();
    window.addEventListener("storage", this.draftStorageChanged);
    if (this.host.platform === "android") {
      document.addEventListener("visibilitychange", this.mobileVisible);
      this.offNativeVisibility = this.host.android?.onVisibility(this.mobileVisible);
      window.addEventListener("focus", this.mobileVisible);
    }
    try { this.listen(); } catch { /* the first load fails and shows it */ }
    await Promise.all([this.load(true), this.refreshOpen()]);
    this.hydrateSendDrafts();
    this.refreshDraftStorage();
    await this.retryMessageLanding(true);
  }

  stop() {
    window.removeEventListener("storage", this.draftStorageChanged);
    ++this.unreadLanding;this.unreadReturn=null;
    this.dismissMessageLanding();
    // A native grant belongs to this renderer. Keep an interrupted draft
    // truthful on workspace/skin return; late reads cannot reactivate it.
    for (const [conv, draft] of Object.entries(this.state.drafts)) {
      if (draft.files?.some(file => file.nativeReading)) this.setDraft(conv, { ...draft, files: draft.files.map(file => file.nativeReading ? { ...file, nativeReading: false, nativeError: "Attachment interrupted. Remove it and drop it again." } : file) });
    }
    const saved=this.host.workspaces?.state?.(this.host.workspace.id);
    if(saved)saved.comicDrafts={handle:this.host.workspace.handle,drafts:this.state.drafts,draftWrites:this.draftWrites,open:this.state.open,dm:this.state.dm,thread:this.state.thread,tab:this.state.tab};
    this.alive = false;this.savedDrafts.flush();
    if (this.host.platform === "android") {
      document.removeEventListener("visibilitychange", this.mobileVisible);
      this.offNativeVisibility?.(); this.offNativeVisibility = undefined;
      window.removeEventListener("focus", this.mobileVisible);
    }
    for (const work of [this.reacting, this.dismissing, this.deviceDecisionWork, this.deviceRemovalWork, this.agentDismissalWork, this.groupDecisionWork,
      this.groupChangeWork, this.teamChangeWork, this.dmStartWork, this.invitationWork]) work.clear();
    this.pictureWork = this.teamCreationWork = this.groupCreationWork = this.personRenameWork = this.personCreationWork = this.workspaceRenameWork = this.googleAccessWork = undefined;
    this.sends.dispose();
    this.scheduled.dispose();
    this.stopListen?.();
    this.stopListen = null;
  }

  isActive() { return this.alive; }

  private syncScheduleSaves() {
    if(!this.alive)return;
    for(const slot of this.scheduled.takeConfirmed())this.setDraft(slot.conv,clearScheduledDraft(this.draft(slot.conv),slot.attempt!));
    this.set({scheduleSaves:this.scheduled.snapshot()});
  }
  beginScheduleSave(conv:string,attempt:ScheduleAttempt) {if(!this.alive)throw Error("This workspace is closed. Your draft is kept.");this.scheduled.begin(conv,attempt);}
  // A late response settles only the shared slot; its current renderer, or the
  // next start, owns guarded draft clearing. A stopped Store never reactivates.
  settleScheduleSave(conv:string,id:string,status:ScheduleSave["status"],note?:string) {this.scheduled.settle(conv,id,status,note);}
  forgetScheduleSave(conv:string,id:string) {if(this.alive)this.scheduled.forget(conv,id);}


  private listen() {
    this.stopListen?.();
    this.stopListen = this.host.listen((e: HostEvent) => {
      if (!this.alive) return;
      if (e.type !== "change") { this.loadedSeq = 0; this.openShown = undefined; } // a restart counts anew
      // The native connection may keep syncing with the screen off. Render one
      // authoritative snapshot on return, not a UI refresh for every carrier.
      if (this.mobileHidden()) {
        this.hiddenChange = true;
        if (e.type !== "change") this.set({ conn: e.type === "restart" ? "updating" : "lost" });
        return;
      }
      if (e.type === "change") {
        if (e.hint === "typing") void this.loadTyping();
        else if (e.hint === "presence") { void this.load(false, false); void this.loadTyping(); }
        else { this.changeSeq = e.seq || 0; void (e.keys ? this.scopedRefetch(e.keys, e.seq || undefined) : this.refetch(false, e.seq || undefined)); }
      }
      else if (e.type === "restart") { this.set({ conn: "updating" }); void this.recover(recovery.update); }
      else { this.set({ conn: "lost" }); void this.recover(recovery.missed); }
    });
  }

  // refetch loads what is shown once per burst of changes: changes that
  // arrive while it loads cause one more load, not one each. A change that
  // what is shown already includes (its seq) causes none.
  async refetch(retryLegacy = false, seq = Infinity): Promise<void> {
    const overview = this.load(false, true, seq);
    await this.refreshOpen(seq);
    await this.retryMessageLanding(!retryLegacy);
    await overview;
  }

  // A change that names its keys reads again only what they touch, as Telegram
  // applies one chat's update to that chat alone (TDLib updateChatLastMessage,
  // td_api.tl at 03220f6b): the open chat only when a key is its own, or no
  // chat's ("*", "p:" a peer's device threads), or it does not say its scope.
  // "h" is the list's history-copy progress, which no chat's view reads.
  scopedRefetch(keys: string[], seq = Infinity): Promise<void> {
    if (!keys.length) return this.refetch(false, seq); // the host sends none; any doubt reads everything
    const open = this.state.open;
    const scope = open?.kind === "dm" ? (this.state.views[open.id] as T.DMThread | undefined)?.scope : undefined;
    const mine = !scope || keys.some(k => k !== "h" && (!k.startsWith("c:") || scope.includes(k)));
    if (!mine) return this.load(false, true, seq);
    return this.refetch(false, seq);
  }

  // A slow workspace overview never holds the open chat's receipt/arrival
  // behind it. Each lane coalesces independently, including continuous traffic.
  refreshOpen(seq = Infinity): Promise<boolean> {
    const behind = (seq: number) => seq > (this.openShown?.open === this.state.open && this.openShown?.seq || 0);
    if (!this.openRefresh && !behind(seq)) return Promise.resolve(true);
    this.openAgain = Math.max(this.openAgain, seq);
    if (!this.openRefresh) this.openRefresh = (async () => {
      try {
        let loaded = false;
        do {
          this.openAgain = 0;
          const open = this.state.open; loaded = await this.loadOpen(open);
          this.openShown = loaded && open ? { open, seq: this.state.views[open.id]?.seq || 0 } : undefined;
        } while (behind(this.openAgain) && this.alive);
        return loaded;
      } finally { this.openRefresh = null; }
    })();
    return this.openRefresh;
  }

  // load is that one load under way. The first one (start) also says why it
  // failed; a later failure waits for the next change, or the person.
  private load(first: boolean, catalogs = true, seq = Infinity): Promise<void> {
    if (!this.refresh && seq <= this.loadedSeq) return Promise.resolve();
    this.again = Math.max(this.again, seq);
    this.catalogsAgain ||= catalogs;
    if (!this.refresh) this.refresh = (async () => {
      try {
        do {
          this.again = 0;
          const refreshCatalogs = this.catalogsAgain;
          this.catalogsAgain = false;
          try { await this.reload(first, refreshCatalogs); }
          catch (e) { if (!first) throw e; this.set({ loadError: errorText(e), conn: "lost" }); }
          first = false;
        } while (this.again > this.loadedSeq && this.alive);
      } catch { /* the next change, or the person, tries again */ }
      finally { this.refresh = null; }
    })();
    return this.refresh;
  }

  // One exact topic action stays busy through its view refresh. Multiple
  // controls cannot enqueue duplicate lifecycle records against a stale view.
  changeTopic(what: Parameters<Api["changeTopic"]>[0], c: T.TopicChange) {
    const key = topicChangeKey(c);
    const pending = this.topicChanges.get(key);
    if (pending) return pending;
    const source = c.conv ? (this.state.views[c.conv] as T.DMThread | undefined)?.topics?.find(t => t.id === c.id)
      : (this.state.views[c.id] as T.Thread | undefined)?.topic || this.state.overview?.threads?.find(t => t.id === c.id);
    this.set({ topicBusy: { ...this.state.topicBusy, [key]: what },
      ...(source && !c.root ? { topicPreviews: { ...this.state.topicPreviews, [key]: { action: what, change: { ...c }, original: topicVersion(source) } } } : {}) });
    const selected = this.state.open;
    const selectedTarget = selected && (c.conv
      ? selected.kind === "dm" && selected.id === c.conv
      : selected.kind === "thread" && selected.id === c.id);
    const work = (async () => {
      try {
        const result = await this.api.changeTopic(what, c);
        if (!this.alive) return undefined;
        const overview = this.load(false);
        if (selectedTarget) {
          if (this.state.open !== selected || this.state.pending) return undefined;
          if (!await this.refreshOpen()) return undefined;
          if (!this.alive || this.state.open !== selected || this.state.pending) return undefined;
        } else {
          await overview;
          if (!this.alive || this.state.open !== selected || this.state.pending) return undefined;
        }
        return result;
      } catch (e) {
        if (errorText(e) !== "stale or disconnected workspace") this.toast(errorText(e), "error");
        return undefined;
      } finally {
        this.topicChanges.delete(key);
        const topicBusy = { ...this.state.topicBusy }; delete topicBusy[key];
        const topicPreviews = { ...this.state.topicPreviews }; delete topicPreviews[key];
        this.set({ topicBusy, topicPreviews });
      }
    })();
    this.topicChanges.set(key, work);
    return work;
  }

  private async reload(first: boolean, catalogs = true) {
    const request = ++this.overviewRequest;
    const o = await this.api.overview();
    if (!this.alive || request !== this.overviewRequest) return false;
    const patch: Partial<State> = { ...(catalogs ? {contentRevision:this.state.contentRevision+1}:{}), overview: share(this.state.overview, this.attentionOverview(o)), loadError: "", conn: "live" };
    if (first || !this.state.version) patch.version = o.version;
    else if (o.version && o.version !== this.state.version) patch.newVersion = o.version;
    this.set(patch);
    const picture = this.state.pictureChange;
    if (picture?.saved && (o.seq > picture.seq || o.person?.picture === picture.saved.picture)) this.set({ pictureChange: undefined });
    const rename = this.state.personRename;
    if (rename && !this.personRenameWork && o.person?.person === rename.request.person &&
      (o.person.label === rename.request.label || rename.saved && o.person.label !== rename.request.original)) this.set({ personRename: undefined });
    const workspaceRename = this.state.workspaceRename;
    if (workspaceRename && !this.workspaceRenameWork && o.workspace &&
      (o.workspace.name === workspaceRename.request.name || workspaceRename.saved && o.workspace.name !== workspaceRename.request.original)) this.set({ workspaceRename: undefined });
    this.pruneDeviceDecisions();
    this.pruneDeviceRemovals();
    this.pruneGroupDecisions();
    this.pruneDismissals();
    if (o.groups) this.set({ invitations: share(this.state.invitations, o.group_invitations || []) });
    if (catalogs) { this.loadedSeq = o.seq || 0; void this.loadAgentNames(); }
    return true;
  }

  // A small committed result can arrive before an older workspace build.
  // Preserve only its exact attention scope until the overview catches up.
  private attentionOverview(o: T.Overview): T.Overview {
    for (const [key, read] of this.confirmedReads) {
      if (o.seq >= read.seq) this.confirmedReads.delete(key);
      else o = this.readOverview(o, read);
    }
    for (const [message, result] of this.confirmedReminders) {
      if (o.seq >= result.seq) this.confirmedReminders.delete(message);
      else o = this.reminderOverview(o, message, result.reminder);
    }
    return o;
  }

  private readOverview(o: T.Overview, read: ConfirmedRead): T.Overview {
    if (read.group && read.archived_unread !== undefined) {
      const group = o.topics?.find(t => JSON.stringify([t.peer, directChatKey(t.latest)]) === read.group);
      if (!group) return o;
      const delta = read.archived_unread - group.archived_unread;
      return { ...o,
        ...(typeof o.unread_total === "number" ? { unread_total: Math.max(0, o.unread_total + delta) } : {}),
        ...(typeof o.alert_total === "number" ? { alert_total: Math.max(0, o.alert_total + delta) } : {}),
        topics: o.topics!.map(t => t === group ? { ...t, archived_unread: read.archived_unread!,
          ...(t.latest.id === read.id ? { latest: { ...t.latest, unread: read.unread } } : {}) } : t),
      };
    }
    const summary = read.kind === "dm" ? o.dms?.find(d => d.id === read.id)
      : o.threads?.find(t => t.id === read.id) || o.topics?.find(t => t.latest.id === read.id)?.latest;
    if (!summary || summary.unread === read.unread) return o;
    const delta = read.unread - summary.unread;
    const totals = {
      ...(typeof o.unread_total === "number" ? { unread_total: Math.max(0, o.unread_total + delta) } : {}),
      ...(typeof o.alert_total === "number" && !(read.kind === "dm" && o.notify?.mutes?.includes(read.id)) ? { alert_total: Math.max(0, o.alert_total + delta) } : {}),
    };
    if (read.kind === "dm") return { ...o, ...totals, dms: o.dms!.map(d => d.id === read.id ? { ...d, unread: read.unread } : d) };
    return { ...o, ...totals,
      threads: o.threads?.map(t => t.id === read.id ? { ...t, unread: read.unread } : t) || null,
      topics: o.topics?.map(t => t.latest.id === read.id ? { ...t, latest: { ...t.latest, unread: read.unread },
        ...(t.latest.state === "archived" ? { archived_unread: Math.max(0, t.archived_unread + delta) } : {}) } : t),
    };
  }

  // A fresh exact view proves personal read state, including failed CAS and
  // newer deliberate unread. Never infer a read from the action response.
  unreadReviewRows(rows: T.UnreadRow[], seq = 0, fresh?: View): T.UnreadRow[] {
    return rows.filter(row => {
      const id = row.kind === "chat" ? row.conv : row.thread;
      const view = id && (fresh?.id === id ? fresh : this.state.views[id]);
      if (!view || typeof view.seq !== "number" || view.seq < seq || row.kind === "device" && (view as T.Thread).peer !== row.peer) return true;
      const message = view.messages?.find(m => m.id === row.id && m.dir === row.dir);
      // Native message JSON omits unread when false.
      if (!message || message.unread || ((message as T.DMMessage).lid || message.id) !== row.lid) return true;
      const author = row.kind === "chat" ? (message as T.DMMessage).send_group_author || (message as T.DMMessage).claimed_key : (message as T.Message).from_key;
      if (author && author !== row.author || row.kind === "chat" && ((message as T.DMMessage).topic || "") !== (row.topic || "")) return true;
      return false;
    });
  }

  private reconcileUnreadReview(view: View) {
    const cached = this.unreadReview.value, seq = view.seq;
    if (!cached || typeof seq !== "number" || seq < (cached.seq || 0)) return;
    const rows = this.unreadReviewRows(cached.rows, cached.seq, view);
    if (rows.length === cached.rows.length) return;
    this.unreadReview.value = { ...cached, rows, total: Math.max(0, cached.total - (cached.rows.length - rows.length)), seq };
  }

  private confirmReadOverview(o: NonNullable<Open>, view: View) {
    const overview = this.state.overview, seq = view.seq;
    if (!overview || typeof seq !== "number" || seq < overview.seq) return;
    const group = o.kind === "thread" && !overview.threads?.some(t => t.id === o.id) ? this.archivedRead(view) : undefined;
    const read = { kind: o.kind, id: o.id, seq, unread: (view.messages || []).filter(m => m.unread).length, ...group };
    const key = group ? "archived:" + group.group : JSON.stringify([o.kind, o.id]);
    if ((this.confirmedReads.get(key)?.seq || 0) > seq) return;
    this.confirmedReads.set(key, read);
    this.reconcileUnreadReview(view);
    this.set({ overview: share(overview, this.readOverview(overview, read)) });
  }

  private archivedRead(view: View) {
    const t = view as T.Thread, group = t.peer_topics;
    if (t.topic?.state !== "archived" || t.topic.notice_only || !group || group.peer !== t.peer || t.topic.peer !== t.peer ||
        directChatKey(group.latest) !== directChatKey(t.topic) || !Number.isSafeInteger(group.archived_unread) || group.archived_unread < 0) return undefined;
    return { group: JSON.stringify([group.peer, directChatKey(group.latest)]), archived_unread: group.archived_unread };
  }

  private reminderOverview(o: T.Overview, message: string, reminder: T.ReminderView | null): T.Overview {
    const reminders = (o.reminders || []).filter(r => r.message !== message);
    if (reminder) reminders.push(reminder);
    reminders.sort((a, b) => a.due.localeCompare(b.due) || a.message.localeCompare(b.message));
    return { ...o, reminders };
  }

  changeReminder(intent: ReminderIntent, ok?: string): Promise<ReminderResult | undefined> {
    if (!this.alive) return Promise.resolve(undefined);
    const key = intent.message, identity = JSON.stringify([intent.action, intent.due]);
    const running = this.reminderWork.get(key);
    if (running) {
      if (running.intent === identity) return running.work;
      this.toast("Wait for this reminder change to finish.", "error");
      return Promise.resolve(undefined);
    }
    if (this.state.reminderChanges[key]?.status === "confirming") {
      this.toast("Check the saved reminder before changing it again.", "error");
      return Promise.resolve(undefined);
    }
    const o = this.state.overview, original = o?.reminders?.find(r => r.message === key);
    const expected = original?.revision !== undefined ? { revision: original.revision, writer: original.writer } : original ? undefined : { revision: 0 };
    const view = this.state.open && this.state.views[this.state.open.id];
    const message = view?.messages?.find(m => m.id === key);
    const reminder = intent.action === "set" ? { ...original, message: key, due: intent.due!, overdue: false,
      title: original?.title || intent.title || "A message", from: original?.from || message?.from || o?.me.address || "",
      conv: original?.conv || (message && this.state.open?.kind === "dm" ? this.state.open.id : undefined) } : null;
    this.set({ reminderChanges: { ...this.state.reminderChanges, [key]: {
      intent: { ...intent, title: intent.title || original?.title }, original: reminderVersion(original), seq: o?.seq || 0, reminder, status: "saving",
    } } });
    const work = (async () => {
      try {
        const result = await (intent.action === "set" ? this.api.remind(key, new Date(intent.due!), expected) :
          intent.action === "done" ? this.api.remindDone(key, expected) : this.api.remindCancel(key, expected));
        if (!this.alive) return undefined;
        const o = this.state.overview;
        if (typeof result.seq === "number" && result.message === key && result.reminder !== undefined) {
          const reminderChanges = { ...this.state.reminderChanges }; delete reminderChanges[key];
          let overview = o;
          if (o && result.seq >= o.seq && result.seq >= (this.confirmedReminders.get(key)?.seq || 0)) {
            this.confirmedReminders.set(key, { seq: result.seq, reminder: result.reminder });
            overview = share(o, this.reminderOverview(o, key, result.reminder));
          }
          this.set({ overview, reminderChanges });
          void this.refetch();
        } else {
          this.set({ reminderChanges: { ...this.state.reminderChanges, [key]: { ...this.state.reminderChanges[key], status: "confirming" } } });
          void this.confirmReminder(key);
        }
        if (ok) this.toast("Reminder change saved", "ok");
        return result;
      } catch (e) {
        if (this.alive) this.set({ reminderChanges: { ...this.state.reminderChanges, [key]: {
          ...this.state.reminderChanges[key], status: "failed", error: errorText(e),
        } } });
        if (this.alive) void this.refetch();
        return undefined;
      } finally { this.reminderWork.delete(key); }
    })();
    this.reminderWork.set(key, { intent: identity, work });
    return work;
  }

  async confirmReminder(message: string) {
    const change = this.state.reminderChanges[message];
    if (change?.status !== "confirming") return;
    try {
      const applied = await this.reload(false, false);
      if (applied && this.state.reminderChanges[message] === change) {
        const reminderChanges = { ...this.state.reminderChanges }; delete reminderChanges[message];
        this.set({ reminderChanges });
      }
    } catch (e) {
      if (this.state.reminderChanges[message] === change) this.set({ reminderChanges: {
        ...this.state.reminderChanges, [message]: { ...change, error: errorText(e) },
      } });
    }
  }

  discardReminderError(message: string) {
    if (this.state.reminderChanges[message]?.status !== "failed") return;
    const reminderChanges = { ...this.state.reminderChanges }; delete reminderChanges[message];
    this.set({ reminderChanges });
  }

  private async recover(schedule: number[]) {
    if (this.recovering) return;
    this.recovering = true;
    try {
      for (const wait of schedule) {
        if (wait) await pause(wait);
        if (!this.alive) return;
        try {
          this.namesRead.clear();
          await Promise.all([this.reload(false), this.refreshOpen()]);
          this.listen();
          await this.retryMessageLanding();
          return;
        } catch (e) {
          // The daemon was replaced under a workspace of this computer: the
          // host binds the same membership again (identity-checked) and
          // mounts Comic again over it. Text drafts are kept per
          // workspace; staged files and sends under way are not replayed.
          if (errorText(e) === "stale or disconnected workspace" && this.host.reconnect) {
            try { await this.host.reconnect(); } catch { /* next attempt */ }
            if (!this.alive) return; // mounted again over the new binding
          }
        }
      }
      this.set({ conn: this.state.conn === "updating" ? "gone" : "lost" });
    } finally {
      this.recovering = false;
    }
  }

  retryNow() { void this.recover([0]); }

  // ---- the open conversation
  // A UI preference selects an existing signed Main root, never a new scope.
  // Reloads and late history cannot silently change its audience or draft.
  personMain(dm: T.DMThread | T.DMSummary): string {
    const person = dm.peer?.person;
    if (!person || dm.kind === "group" || dm.role && dm.role !== "member") return "";
    const roots = personRoots(this.state.overview, dm as T.DMThread);
    return this.chooseMain(roots, person);
  }

  async openChat(o: Open) {
    // A row's last_id identifies its actual root/topic, not an exact jump
    // past older unread. Quotes and notifications use open/openMessage.
    if (o?.kind === "dm" && o.focus) return this.open({ ...o, focus: undefined, preview: o.focus });
    if (o?.kind !== "dm" || o.focus) return this.open(o);
    const dm = this.state.overview?.dms?.find(d => d.id === o.id);
    const main = dm && this.personMain(dm);
    if (!main) return this.open(o);
    return this.open({ kind: "dm", id: main });
  }

  // A new destination appears on input; cached content is shown immediately,
  // otherwise its header/loading view appears while the exact request runs.
  async open(o: Open) {
    ++this.unreadLanding;this.unreadReturn=null;this.savedDrafts.flush();this.namesRead.clear();
    this.dismissMessageLanding();
    if (!o) { this.close(); return; }
    if (!o.focus) o = { ...o, unread: true };
    if (o.focus || o.kind === "dm" && o.preview) o = { ...o, focusSeq: ++this.focusSeq };
    if (o.kind === "thread" && !o.peer) {
      const id = o.id;
      const peer = (this.state.views[id] as T.Thread | undefined)?.peer || (this.state.overview?.threads || []).find((t) => t.id === id)?.peer;
      if (peer) o = { ...o, peer };
    }
    const cur = this.state.open;
    const cached = this.state.views[o.id];
    const differentPending = this.state.pending && (this.state.pending.kind !== o.kind || this.state.pending.id !== o.id);
    if (!cur || cur.kind !== o.kind || cur.id !== o.id || differentPending) this.beginReadVisit(undefined, o);
    else if (this.readAcknowledged.entering === cur) this.readAcknowledged.entering = o;
    if ((cur && cur.kind === o.kind && cur.id === o.id) || cached) {
      this.set({ tab: "chats", open: o, pending: null, ...this.viewPatch(o, cached ?? null, cur?.id === o.id) });
      await this.loadOpen(o);
    } else {
      this.set({ tab: "chats", open: o, pending: o, dm: null, thread: null, typing: null });
      await this.loadOpen(o);
    }
    if (this.state.open === o && !this.refreshed.has(o.id)) { // once per open: receipts the server still holds
      this.refreshed.add(o.id);
      this.api.refresh(o.id).catch(() => {});
    }
  }

  // Topic/count entry uses the loaded conversation, with no history lookup.
  // Explicit reply/search/notification focus is kept by their ordinary paths.
  async openUnread(o: NonNullable<Open>, topic = "") {
    ++this.unreadLanding;this.unreadReturn=null;
    if (o.kind === "dm") this.setDraft(o.id, { ...this.draft(o.id), topic: topic || undefined, newTopic: false }, true);
    const next = { ...o, unread: true, focusSeq: ++this.focusSeq };
    if (this.state.open?.id === o.id && this.state.open.kind === o.kind && this.state.views[o.id] && !this.state.pending && !this.readAcknowledged.entering) {
      this.dismissMessageLanding();
      this.set({ open: next, tab: "chats" });
    } else await this.open(next);
  }

  // Review already binds the exact local scope: one GET, no overview search,
  // remote refresh, or action. Only the existing viewport can acknowledge it.
  async openUnreadRow(row: T.UnreadRow): Promise<boolean> {
    const request=++this.unreadLanding,previous=this.state.open,pending=this.state.pending,tab=this.state.tab;
    const current=()=>this.alive&&request===this.unreadLanding&&this.state.open===previous&&this.state.pending===pending&&this.state.tab===tab;
    try{
      const chat=row.kind==="chat";
      if((!chat&&row.kind!=="device")||!row.id||!row.author||!row.lid||(chat?!row.conv:!row.peer||!row.thread))throw Error("That unread destination is no longer available.");
      const view:View=chat?await this.api.dm(row.conv!):await this.api.thread(row.thread!);
      if(!current())return false;
      const message=(view.messages||[]).find(m=>m.id===row.id&&m.dir===row.dir);
      const author=message&&(chat?(message as T.DMMessage).send_group_author||(message as T.DMMessage).claimed_key:(message as T.Message).from_key||(row.dir==="out"?this.state.overview?.me.fingerprint:undefined));
      if(view.id!==(chat?row.conv:row.thread)||(!chat&&(view as T.Thread).peer!==row.peer)||!message||message.deleted||(chat?!author||author!==row.author:!!author&&author!==row.author)||((message as T.DMMessage).lid||message.id)!==row.lid||(chat&&((message as T.DMMessage).topic||"")!==(row.topic||"")))throw Error("That unread message changed or is no longer available here. Refresh Review and choose it again.");
      this.dismissMessageLanding();
      const o:NonNullable<Open>=chat?{kind:"dm",id:row.conv!,focus:row.id,focusSeq:++this.focusSeq}:{kind:"thread",id:row.thread!,peer:row.peer,focus:row.id,focusSeq:++this.focusSeq};
      this.beginReadVisit(view);
      this.unreadReturn=o;
      this.set({...this.viewPatch(o,view,this.state.open?.id===o.id),open:o,pending:null,tab:"chats"});
      return true;
    }catch(error){if(current())this.toast(errorText(error),"error");return false;}
  }

  // viewPatch: the state that shows o with view v (null: not loaded yet).
  async openLinkTarget(id: string, kind: 'topic' | 'thread', context?: OpenContext) {
    ++this.unreadLanding;this.unreadReturn=null;
    this.dismissMessageLanding();
    const view=kind==='topic'?await this.api.dm(id):await this.api.thread(id);
    if(!this.alive||view.id!==id)throw new Error('That exact conversation is not available on this device.');
    if(kind==='topic'){
      const dm=view as T.DMThread, topic=context?.topic;
      if(dm.frozen||(topic!=='main'&&!dm.topics?.some(t=>t.id===topic))||(topic==='main'&&(dm.role==='visitor'||dm.role==='human_guest')&&!dm.main_topic))throw new Error('That exact topic is not available on this device.');
      this.setDraft(id,{...this.draft(id),topic:topic==='main'?'':topic,newTopic:false});
    }else{
      const thread=view as T.Thread;
      if(thread.topic?.id!==id||!thread.messages?.some(m=>m.id===id&&!m.deleted))throw new Error('That exact conversation root is not available on this device.');
    }
    const o: NonNullable<Open>=kind==='topic'?{kind:'dm',id}:{kind:'thread',id,peer:(view as T.Thread).peer};
    this.beginReadVisit(view);
    this.set({...this.viewPatch(o,view,this.state.open?.id===id),open:o,pending:null,tab:'chats'});
    // Link landing never invokes ordinary open's remote history refresh.
  }

  private viewPatch(o: NonNullable<Open>, v: View | null, same: boolean): Partial<State> {
    if (same && !v) return {};
    if (v) v = share(this.state.views[o.id], { ...v, messages: this.sends.merge<T.DMMessage | T.Message>(o.id, v.messages || []) } as View);
    // A request arrow chooses its actual topic, including Main flow. Keep
    // unsent text, staged files and reply intact; only the displayed topic changes.
    // Resolve an ordinary preview only on the fresh entry. A prefetched
    // copy may still name the message's previous topic.
    const focus = o.kind === "dm" ? o.focus || (!this.readAcknowledged.entering ? o.preview : undefined) : undefined;
    const target = o.kind === "dm" && focus && o.focusSeq !== this.topicFocusSeq && v ? messageTarget((v as T.DMThread).messages || [], focus) : undefined;
    if (target) this.topicFocusSeq = o.focusSeq || 0;
    const draft = this.draft(o.id);
    const drafts = target ? { drafts: { ...this.state.drafts, [o.id]: { ...draft, topic: target.topic || "", newTopic: false } } } : {};
    const typing = same ? {} : { typing: null };
    const views = v && this.state.views[o.id] !== v ? { views: { ...this.state.views, [o.id]: v } } : {};
    const readVisit = v ? this.prepareReadScope(o, v, drafts.drafts?.[o.id] || draft) : null;
    return o.kind === "dm" ? { dm: (v as T.DMThread | null), thread: null, ...views, ...typing, ...drafts, readVisit } : { thread: (v as T.Thread | null), dm: null, ...views, ...typing, readVisit };
  }

  // prefetch loads a conversation the person is about to open (a press or a
  // pause over its row), so that opening it shows it at once; an open that
  // follows uses the same request. A read only: nothing is marked read by
  // it. It answers the view (loaded before, or now), or null.
  private fetching = new Map<string, Promise<View>>();
  private latestFetch = new Map<string, Promise<View>>();
  prefetch(o: Open): Promise<View | null> {
    if (!o) return Promise.resolve(null);
    const have = this.state.views[o.id];
    if (have) return Promise.resolve(have);
    let f = this.fetching.get(o.id);
    if (!f) {
      f = (o.kind === "dm" ? this.api.dm(o.id) : this.api.thread(o.id)) as Promise<View>;
      this.fetching.set(o.id, f);
      this.latestFetch.set(o.id, f);
      f.then((v) => { if (this.latestFetch.get(o.id) === f && !this.state.views[o.id]) this.keep(o.id, v); }, () => {
        if (this.latestFetch.get(o.id) === f && !this.state.views[o.id]) this.latestFetch.delete(o.id);
      }).finally(() => { if (this.fetching.get(o.id) === f) this.fetching.delete(o.id); });
    }
    return f.catch(() => null);
  }

  // keep remembers a loaded view (the most recent VIEWS_KEPT, and the open one).
  private keep(id: string, v: View) {
    if (typeof v.seq === "number" && (this.state.views[id]?.seq || 0) > v.seq) return;
    const reads = this.localReads.get(id);
    if (reads) {
      const read = new Set((v.messages || []).filter(m => !m.unread).map(m => m.id));
      for (const [key, record] of reads) if (record.saved && read.has(record.id)) reads.delete(key);
      if (!reads.size) this.localReads.delete(id);
    }
    v = share(this.state.views[id], { ...v, messages: this.sends.merge<T.DMMessage | T.Message>(id, v.messages || []) } as View);
    if (v === this.state.views[id]) return;
    const views: Record<string, View> = { ...this.state.views };
    delete views[id];
    views[id] = v;
    const ids = Object.keys(views);
    for (const old of ids.slice(0, Math.max(0, ids.length - VIEWS_KEPT))) if (old !== this.state.open?.id) {
      delete views[old];
      this.localReads.delete(old);
      if (!this.fetching.has(old)) this.latestFetch.delete(old);
    }
    this.reconcileUnreadReview(v);
    this.set({ views });
  }

  showTab(tab: Tab, section = "") {
    ++this.unreadLanding;this.unreadReturn=null;
    this.dismissMessageLanding();
    const previous = this.state.tab;
    this.set({ tab, section });
    if (tab === "chats" && previous !== "chats") this.markOpenRead();
  }
  openInvite(conv: string, selected?: string[], preset?: { who: string; label: string; checking?: boolean }) {
    this.dismissMessageLanding();
    // Capture the visible scope once. Empty means Main flow, never all topics.
    this.set({ invite: { conv, selected, ...preset, topic: this.draft(conv).topic || "" } });
  }
  closeInvite() { this.set({ invite: null }); }
  setPanel(panel: boolean) { this.set({ panel }); }

  // Keep the exact destination until local views can prove it. Cached targets
  // open immediately; other enriched taps read just their bound DM.
  async openMessage(id: string, context?: OpenContext) {
    if (!/^[0-9a-f]{32}$/.test(id) || context?.conv !== undefined && !/^[0-9a-f]{64}$/.test(context.conv) ||
      context?.dir !== undefined && context.dir !== "in" && context.dir !== "out") {
      this.dismissMessageLanding();
      this.toast("This notification destination is invalid.", "error"); return;
    }
    const previous = this.state.messageLanding;
    if (previous?.busy && previous.target.id === id && previous.target.context?.conv === context?.conv && previous.target.context?.dir === context?.dir) {
      await (this.messageRefresh?.promise || this.retryMessageLanding()); return;
    }
    this.dismissMessageLanding();
    this.set({ tab: "chats", pending: null, messageLanding: { target: { id, context: context && { ...context } }, busy: true, error: "" } });
    await this.retryMessageLanding();
  }

  dismissMessageLanding() { if (this.state.messageLanding) this.set({ messageLanding: null }); }

  retryMessageLanding(automatic = false): Promise<void> {
    const landing = this.state.messageLanding;
    if (!landing || !this.alive) return Promise.resolve();
    if (this.messageRefresh?.target === landing.target) {
      this.messageRefresh.again = true;
      this.messageRefresh.manual ||= !automatic;
      return this.messageRefresh.promise;
    }
    const run = { target: landing.target, again: false, manual: !automatic, promise: Promise.resolve() };
    const current = () => this.alive && this.state.messageLanding?.target === run.target;
    run.promise = Promise.resolve().then(async () => {
      do {
        run.again = false;
        if (!current()) return;
        const pendingAutomatic = !run.manual;
        run.manual = false;
        this.set({ messageLanding: { ...this.state.messageLanding!, busy: true, error: "" } });
        try { await this.resolveMessageLanding(run.target, current, pendingAutomatic); }
        catch (e) {
          if (current()) this.set({ messageLanding: { ...this.state.messageLanding!, busy: false, error: errorText(e) } });
        }
      } while (current() && run.again);
    }).finally(() => { if (this.messageRefresh === run) this.messageRefresh = null; });
    this.messageRefresh = run;
    return run.promise;
  }

  private async resolveMessageLanding(target: MessageLanding["target"], current: () => boolean, automatic = false) {
    const { id, context } = target;
    const contains = (view: View) => {
      const m = messageTarget((view.messages || []).filter(m => !context?.dir || m.dir === context.dir), id);
      return !!m && !m.deleted;
    };
    const knownThread = !context?.conv && (this.state.overview?.threads || []).some(t => t.id === id);
    const cachedThread = this.state.views[id];
    const cached = context?.conv ? this.state.views[context.conv]
      : (cachedThread?.id === id ? cachedThread : undefined) || (!knownThread ? Object.values(this.state.views).find(v => /^[0-9a-f]{64}$/.test(v.id) && !(v as T.DMThread).frozen && contains(v)) : undefined);
    let view = cached && (!context?.conv || cached.id === context.conv) && !(cached as T.DMThread).frozen && contains(cached) ? cached : undefined;
    let kind: "dm" | "thread" = view && /^[0-9a-f]{32}$/.test(view.id) ? "thread" : "dm";
    // A bound chat remains useful while catch-up has not supplied its exact
    // message. Keep the destination/retry notice and the person's draft topic;
    // never substitute another message or manufacture a read acknowledgement.
    const showContext = (v: View) => {
      if (!current() || v.id !== context?.conv || (v as T.DMThread).frozen || messageTarget<T.DMMessage | T.Message>(v.messages || [], id)) return;
      const o = { kind: "dm" as const, id: v.id };
      this.beginReadVisit(v);
      this.set({ ...this.viewPatch(o, v, this.state.open?.id === o.id), open: o, pending: null, tab: "chats" });
    };
    if (!view && context?.conv) {
      // Automatic retries follow refetch's open-view lane. A failed or
      // still-missing view needs the next push/manual retry, not a duplicate GET.
      const refreshedContext = automatic && cached && this.state.open?.kind === "dm" && this.state.open.id === context.conv;
      if (cached) showContext(cached);
      view = refreshedContext && cached ? cached : await this.api.dm(context.conv);
      if (!current()) return;
      if (view.id !== context.conv || (view as T.DMThread).frozen || !contains(view)) {
        showContext(view);
        throw new Error("The notified message is not available in this chat. Try again after reconnecting.");
      }
    } else if (!view) {
      // Read an exact local device thread ahead of the overview or legacy chat scan.
      try { const v = await this.api.thread(id); if (v.id === id && contains(v)) { view = v; kind = "thread"; } }
      catch { /* A conversation message or legacy tap: search chats below. */ }
      if (!current()) return;
    }
    if (!view && !context?.conv && !(automatic && this.state.messageLanding?.legacyMiss)) {
      if (!this.state.overview) await (this.refresh || this.load(true));
      if (!current()) return;
      if (!this.state.overview) throw new Error("Your chats have not loaded. Try again after reconnecting.");
      // The exact read above already answered for a known device thread.
      if (!(this.state.overview.threads || []).some(t => t.id === id)) {
        for (const d of this.state.overview.dms || []) {
          if (!current()) return;
          try {
            const v = await this.api.dm(d.id);
            if (v.id === d.id && !v.frozen && contains(v)) { view = v; break; }
          } catch { /* Legacy taps may belong to another admitted conversation. */ }
        }
      }
    }
    if (!view) { // only a route without conv reaches here: a bound miss threw above
      if (current()) this.set({ messageLanding: { ...this.state.messageLanding!, legacyMiss: true } });
      throw new Error("The notified message is not available on this device. Try again after reconnecting.");
    }
    if (!current()) return;
    const o: NonNullable<Open> = kind === "dm" ? { kind, id: view.id, focus: id, focusSeq: ++this.focusSeq }
      : { kind, id: view.id, focus: id, focusSeq: ++this.focusSeq, peer: (view as T.Thread).peer };
    this.beginReadVisit(view);
    this.set({ ...this.viewPatch(o, view, this.state.open?.id === o.id), open: o, pending: null, tab: "chats", messageLanding: null });
    this.markOpenRead();
    if (kind === "dm") void this.loadTyping();
  }

  // openChannel opens the conversation a browser notification's channel
  // names; one this device does not have opens nothing in its place.
  async openChannel(chan: string) {
    this.dismissMessageLanding();
    this.set({ tab: "chats" });
    try {
      const r = await this.api.notifyResolve(chan);
      const conv = r?.conv || "";
      if (/^[0-9a-f]{64}$/.test(conv)) { await this.open({ kind: "dm", id: conv }); return; }
    } catch { /* said below */ }
    this.toast("The conversation of that notification is not on this device.");
  }

  // close leaves the conversation; its view stays remembered (a phone
  // slides it away, and opening it again is instant).
  close() {
    ++this.unreadLanding;const review=this.returningToReview;this.unreadReturn=null;this.savedDrafts.flush();
    this.dismissMessageLanding();
    if (this.state.open) this.refreshed.delete(this.state.open.id);
    this.beginReadVisit();
    this.set({ open: null, pending: null, dm: null, thread: null, typing: null, readVisit: null, groupContextPending: "", ...(review?{tab:"oks" as const}:{}) });
  }

  // loadOpen loads o (the open conversation, or the one being opened) and
  // shows it while it is still the one wanted; a load that lost the race is
  // only remembered.
  private async loadOpen(o: Open = this.state.open, fresh = false): Promise<boolean> {
    if (!o) return false;
    const visit = this.readAcknowledged;
    const wanted = () => this.alive && (this.state.open === o || this.state.pending === o);
    let request: Promise<View> | undefined;
    try {
      // Being opened: a prefetch already under way for it is that load.
      let ahead = fresh ? undefined : this.fetching.get(o.id);
      if (!ahead) {
        ahead = (o.kind === "dm" ? this.api.dm(o.id) : this.api.thread(o.id)) as Promise<View>;
        this.fetching.set(o.id, ahead);
        this.latestFetch.set(o.id, ahead);
        const loading = ahead;
        void ahead.finally(() => { if (this.fetching.get(o.id) === loading) this.fetching.delete(o.id); }).catch(() => {});
      }
      request = ahead;
      const loaded: View = await ahead;
      if (!this.alive) return false;
      // A newer same-ID load superseded this response: it is not applied, so
      // it proves nothing about a write made before that newer load.
      const applied = this.latestFetch.get(o.id) === ahead;
      if (applied) this.keep(o.id, loaded);
      if (this.latestFetch.get(o.id) === ahead) {
        const changes = { ...this.state.messageChanges };
        for (const [key, p] of Object.entries(changes)) {
          if (p.view !== o.id) continue;
          const m = this.state.views[o.id]?.messages?.find(m => messageMatches(m, p.control));
          if (m && (changeConfirmed(m, p) || p.status === "saved" && messageVersion(m) !== p.original)) delete changes[key];
        }
        if (Object.keys(changes).length !== Object.keys(this.state.messageChanges).length) this.set({ messageChanges: changes });
      }
      // A newer same-ID load may already be kept. It still completes this
      // exact pending open; returning early would strand its focus/entry.
      const v = this.state.views[o.id] || loaded;
      if (!wanted()) return false; // another conversation was opened meanwhile
      const first = this.state.pending === o;
      const newHost = o.kind === "dm" && ((v as T.DMThread).agents || []).some((a) => !(this.state.dm?.agents || []).some((b) => b.host.address === a.host.address));
      // Only this entry's first committed fresh load arms deliberate reads.
      // Cached display and routine acknowledgement calls cannot consume it.
      if (this.readAcknowledged === visit && visit.entering === o && (first || this.state.open === o) && v.id === o.id) {
        armEntry(visit, v.messages);
      }
      this.set({ ...(first ? { open: o, pending: null } : {}),
        ...(this.state.groupContextPending === o.id && this.latestFetch.get(o.id) === ahead ? {groupContextPending: ""} : {}),
        ...this.viewPatch(o, v, this.state.open?.id === o.id) });
      this.settleReactions(o, v, ahead);
      this.pruneDismissals();
      // A newer deliberate mark/arrival may follow a confirmed read while
      // its older overview is still blocked. Advance that exact snapshot too.
      const group = o.kind === "thread" ? this.archivedRead(v) : undefined;
      if (this.confirmedReads.has(group ? "archived:" + group.group : JSON.stringify([o.kind, o.id]))) this.confirmReadOverview(o, v);
      if (newHost) void this.loadAgentNames();
      this.markOpenRead();
      if (o.kind === "dm") void this.loadTyping();
      return applied;
    } catch (e) {
      const groupPending = o.kind === "dm" && e !== null && typeof e === "object" && "code" in e && e.code === "group_context_pending";
      if (groupPending && this.latestFetch.get(o.id) !== request) return false;
      if (!this.fetching.has(o.id) && !this.state.views[o.id]) this.latestFetch.delete(o.id);
      if (!wanted()) return false;
      // Its placeholder then says it is still opening, with Try again.
      if (this.state.pending === o) this.set({ open: o, pending: null, dm: null, thread: null, typing: null });
      if (groupPending) { this.set({groupContextPending: o.id}); return false; }
      this.toast(errorText(e), "error");
      return false;
    }
  }

  // Reading one topic does not read the other topics returned by the same
  // conversation endpoint. Match Conversation's visible-message selection.
  private reading = new Set<string>();
  // The visit's transitions live in read-visit.ts; host calls stay here.
  private readAcknowledged: ReadVisitState<Open> = newVisit<Open>();
  private beginReadVisit(view?: View, entering: Open = null) {
    // A superseded entry's request must not become a later entry's baseline.
    if (this.readAcknowledged.entering) this.fetching.delete(this.readAcknowledged.entering.id);
    this.readAcknowledged = newVisit(view, entering);
  }

  private readScope(o: NonNullable<Open>, draft?: Draft) { return readScope(o.kind, o.id, o.kind === "dm" ? draft?.topic || "" : "", o.kind === "dm" && !!draft?.newTopic); }
  private prepareReadScope(o: NonNullable<Open>, view: View, draft: Draft): ReadVisit | null {
    const rows = (): (T.DMMessage | T.Message)[] => o.kind === "dm" ? topicRows((view as T.DMThread).messages || [], draft.topic || "", !!draft.newTopic) : view.messages || [];
    return enterScope(this.readAcknowledged, this.readScope(o, draft), rows, m => this.canMarkUnread(m));
  }

  readVisit(o: NonNullable<Open>, topic = "", fresh = false): ReadVisit | null {
    return this.state.open?.kind === o.kind && this.state.open.id === o.id ? shownVisit(this.readAcknowledged, this.state.readVisit, readScope(o.kind, o.id, topic, fresh)) : null;
  }

  reportVisible(visit: ReadVisit, rows: readonly (T.DMMessage | T.Message)[]) {
    if (reportVisible(this.readAcknowledged, this.state.readVisit, visit, rows)) this.markOpenRead();
  }

  canMarkUnread(m: T.DMMessage | T.Message): boolean {
    const notice = this.state.open?.kind === "thread" && m.kind === "message" && m.status === "review_notice" &&
      !m.reply_to && !("files" in m && m.files?.length);
    return !("_local" in m && m._local) && !m.deleted && !("event" in m && m.event) &&
      !("topic_event" in m && m.topic_event) && !notice && ["message", "question", "task", "answer", "result"].includes(m.kind);
  }

  async markUnread(id: string, fromHere = false) {
    const o = this.state.open, view = o && this.state.views[o.id];
    if (!o || !view) return;
    const draft = this.draft(o.id);
    const messages: (T.DMMessage | T.Message)[] = o.kind === "dm" ? topicRows((view as T.DMThread).messages || [], draft.topic || "", !!draft.newTopic) : view.messages || [];
    const anchor = messages.findIndex(m => m.id === id && this.canMarkUnread(m));
    if (anchor < 0) { this.toast("That message is no longer available here.", "error"); return; }
    const ids = [...new Set((fromHere ? messages.slice(anchor) : [messages[anchor]]).filter(m => this.canMarkUnread(m)).map(m => m.id))];
    const request = messages.filter(m => ids.includes(m.id) && !m.unread).map(m => m.id);
    const summary = o.kind === "dm" ? this.state.overview?.dms?.find(d => d.id === o.id)
      : this.state.overview?.threads?.find(t => t.id === o.id) || this.state.overview?.topics?.find(t => t.latest.id === o.id)?.latest;
    const mark = this.localUnreads.get(o.id) || { kind: o.kind, requests: new Set<string[]>() };
    if (request.length && summary) { mark.requests.add(request); this.localUnreads.set(o.id, mark); this.publishReads(); }
    const clear = () => {
      if (!mark.requests.delete(request)) return;
      if (!mark.requests.size && this.localUnreads.get(o.id) === mark) this.localUnreads.delete(o.id);
      this.publishReads();
    };
    if (await this.run(a => a.act({ do: "unread", id, ids })) === undefined) clear(); // refused: its toast says so
    await this.refetch();
    clear();
  }

  private markOpenRead() {
    const o = this.state.open;
    if (!this.alive || !o || this.state.tab !== "chats" || o.kind === "dm" && o.focus && o.focusSeq !== this.topicFocusSeq) return;
    if (this.state.pending && this.state.pending !== o) return;
    if (document.visibilityState !== "visible" || !document.hasFocus() || this.mobileHidden()) return;
    const v = this.state.views[o.id];
    if (!v) return;
    const draft = this.state.drafts[o.id];
    const messages: (T.DMMessage | T.Message)[] = o.kind === "dm" ? topicRows((v as T.DMThread).messages || [], draft?.topic || "", !!draft?.newTopic) : v.messages || [];
    if (!shownVisit(this.readAcknowledged, this.state.readVisit, this.readScope(o, draft)) || this.readAcknowledged.entering) return;
    const acknowledged = this.readAcknowledged.ids;
    // A catch-up row absent at entry is readable as soon as it is visible.
    // A newer deliberate mark on an already-present row keeps its own generation.
    const pending = readable(this.readAcknowledged, messages, o.kind === "thread", this.reading, m => this.canMarkUnread(m));
    const ids = pending.map(m => m.id);
    if (!ids.length) return;
    const keys = pending.map(m => readKey(m));
    const attention = Object.fromEntries(pending.filter(m => m.attention).map(m => [m.id, m.attention!]));
    keys.forEach(key => this.reading.add(key));
    const overlays = this.localReads.get(o.id) || new Map<string, { kind: "dm" | "thread"; id: string; saved: boolean; accepted?: number }>();
    this.localReads.set(o.id, overlays);
    const batch = pending.map(m => { const key = this.readIdentity(m); const record: { kind: "dm" | "thread"; id: string; saved: boolean; accepted?: number } = { kind: o.kind, id: m.id, saved: false }; overlays.set(key, record); return { key, record }; });
    this.publishReads();
    let readAccepted = false;
    // The change stream brings the committed read state. Keep exact successful
    // acknowledgements so refreshing a sent device-thread row cannot loop.
    void this.api.markRead(ids, Object.keys(attention).length ? attention : undefined).then(async () => {
      readAccepted = true;
      const accepted = this.state.overview?.seq || 0;
      batch.forEach(({ record }) => { record.saved = true; record.accepted = accepted; });
      keys.forEach(key => { acknowledged.add(key); this.reading.delete(key); });
      // The native action also writes legacy read state. A cleared sent row
      // returns to its plain ID; keep that acknowledgement within this visit.
      pending.filter(m => m.attention).forEach(m => acknowledged.add(m.id));
      if (!this.alive || !pending.some(m => m.unread)) return;
      // Reuse a completed committed push; an older in-flight view cannot
      // hold this read behind it. The exact fresh view proves a CAS result.
      const unread = new Set(pending.filter(m => m.unread).map(m => readKey(m)));
      const stale = () => this.state.views[o.id]?.messages?.some(m => unread.has(readKey(m)) && m.unread);
      if (this.state.open?.id === o.id && stale()) {
        const refreshed = await this.loadOpen(this.state.open, true);
        if (refreshed && stale()) {
          // Acceptance alone is not a committed read. A fresh exact view that
          // still carries this generation wins over the optimistic presentation.
          batch.forEach(({ key, record }) => { if (overlays.get(key) === record) overlays.delete(key); });
          if (!overlays.size && this.localReads.get(o.id) === overlays) this.localReads.delete(o.id);
          this.publishReads();
          this.readNotConfirmed();
        }
      }
      if (!this.alive) return;
      const current = this.state.views[o.id];
      if (this.state.open?.id === o.id && current) this.confirmReadOverview(o, current);
      const summary = o.kind === "dm" ? this.state.overview?.dms?.find(d => d.id === o.id) : this.state.overview?.threads?.find(t => t.id === o.id);
      if (this.state.open?.id === o.id && current && !stale() && summary?.unread === (current.messages || []).filter(m => m.unread).length) return;
      void this.load(false, false);
    }).catch(error => {
      if (!readAccepted) {
        batch.forEach(({ key, record }) => { if (overlays.get(key) === record) overlays.delete(key); });
        if (!overlays.size && this.localReads.get(o.id) === overlays) this.localReads.delete(o.id);
        this.publishReads();
      }
      // A timed-out write may have committed. Keep unread truthful until a
      // fresh view proves otherwise, and warn even after returning to Review.
      // A departed workspace or superseding read/generation owns no warning.
      if (readAccepted || !this.alive || this.state.conn !== "live" || errorText(error) === "stale or disconnected workspace") return;
      const identity = (m: T.DMMessage | T.Message) => JSON.stringify([m.id, m.dir,
        (m as T.DMMessage).lid || m.id, (m as T.DMMessage).topic || "",
        o.kind === "dm" ? (m as T.DMMessage).send_group_author || (m as T.DMMessage).claimed_key : (m as T.Message).from_key,
        readKey(m)]);
      const failed = new Set(pending.filter(m => m.unread).map(identity));
      if (!this.state.views[o.id]?.messages?.some(m => m.unread && failed.has(identity(m)))) return;
      this.readNotConfirmed();
    }).finally(() => keys.forEach(key => this.reading.delete(key)));
  }

  // One warning, however many read batches could not be confirmed.
  private readNotConfirmed() {
    const text = "Read status not confirmed. Reopen this chat to retry.";
    if (!this.state.toasts.some(t => t.tone === "error" && t.text === text)) this.toast(text, "error");
  }

  private typingLoading = false;
  private typingAgain = false;
  private async loadTyping() {
    this.typingAgain = true;
    if (this.typingLoading) return;
    this.typingLoading = true;
    try {
      do {
        this.typingAgain = false;
        const o = this.state.open;
        if (o?.kind !== "dm") return;
        try {
          const typing = await this.api.typing({ conv: o.id });
          if (this.alive && this.state.open === o) this.set({ typing: share(this.state.typing, typing) });
        } catch { /* a later push retries; the ordinary view remains usable */ }
      } while (this.typingAgain && this.alive);
    } finally { this.typingLoading = false; }
  }

  // loadAgentNames reads this installation's agent catalog once per change,
  // and another host's only for an agent not yet looked for there.
  private namesLoading = false;
  private async loadAgentNames() {
    if (this.namesLoading) return;
    this.namesLoading = true;
    try {
      const local=this.state.overview?.me.address;
      const hosts = new Map<string,string[]>([[local||"",[]]]);
      const pin=(host:string)=>{
        const owner=[this.state.overview?.person,...(this.state.overview?.people||[])].find(p=>p?.address===host||p?.devices?.some(d=>d.address===host));
        return host===local?this.state.overview?.me.fingerprint:owner?.devices?.find(d=>d.address===host)?.fingerprint||(owner?.address===host?owner.fingerprint:undefined);
      };
      const add=(host:string,...agent:unknown[])=>{if(host)hosts.set(host,[...(hosts.get(host)||[]),JSON.stringify([host,pin(host),...agent])]);}; // a held record may name no host yet
      for (const a of this.state.dm?.agents || []) add(a.host.address,a.agent_id);
      const next: Record<string, string> = { ...this.state.agentNames };
      const th=this.state.thread;if(th)add(th.topic?.agent_host||th.peer,th.topic?.agent_id,th.topic?.agent_key);
      for(const t of [...(this.state.overview?.threads||[]),...(this.state.overview?.topics||[]).map(t=>t.latest)])if(t.agent_host)add(t.agent_host,t.agent_id,t.agent_key);
      for(const p of [this.state.overview?.person,...(this.state.overview?.people||[])])for(const a of p?.agents||[])if(a.dms?.some(d=>d.state==="active"))add(a.address,a.agent_id);
      const addresses=[...hosts.keys()].filter(h=>h===(local||"")||hosts.get(h)!.some(a=>!this.namesRead.has(a))),catalogs=await Promise.allSettled(addresses.map(h=>this.api.agents(h===local?undefined:h||undefined)));
      for(const [index,result] of catalogs.entries())if(result.status==="fulfilled"){
        const view=result.value,agents=view.agents||[];
        const requested=addresses[index]||local||view.host;
        for(const key of Object.keys(next))if(key.endsWith("#host")&&next[key]===requested){const id=key.slice(0,-5);delete next[id+"#host"];delete next[id+"#host_key"];delete next[id+"#current"];}
        next[requested+"#catalog"]="current";
        if(view.host!==requested||agents.some(a=>a.record.host!==requested||!/^[0-9a-f]{32}$/.test(a.record.id)||!a.record.host_key))continue;
        for(const a of hosts.get(addresses[index]!)||[])this.namesRead.add(a);
        for(const a of agents){next[a.record.id]=a.record.label;next[a.record.id+"#harness"]=a.record.harness||"";}
        const pinned=pin(requested);
        for(const a of currentCatalogAgents(agents,view.local)){
          if(pinned&&a.record.host_key!==pinned)continue;
          next[a.record.id+"#host"]=a.record.host;next[a.record.id+"#host_key"]=a.record.host_key;next[a.record.id+"#current"]="true";
        }
      }
      if ([...new Set([...Object.keys(next),...Object.keys(this.state.agentNames)])].some(id => this.state.agentNames[id] !== next[id])) this.set({ agentNames: next });
    } finally { this.namesLoading = false; }
  }
  private namesRead = new Set<string>(); // the agents looked for in their host's catalog

  // ---- drafts, kept per workspace and conversation; File objects stay in memory
  private loadDrafts(): Record<string, Draft> {
    const saved=this.host.workspaces?.state?.(this.host.workspace.id)?.comicDrafts as
      {handle?:string;drafts:Record<string,Draft>;draftWrites?:Map<string,string>}|undefined;
    try {
      const persisted=this.savedDrafts.all();
      return Object.fromEntries(Object.entries(persisted).map(([conv,value])=>{
        this.draftWrites.set(conv,value.revision);
        const memory=saved && saved.handle===this.host.workspace.handle && saved.draftWrites?.get(conv)===value.revision ? saved.drafts[conv] : undefined;
        const draft=memory || value.draft;
        return [conv,{...draft,files:memory?.files?.map(f=>f.preparing?{...f,preparing:false,mediaProgress:undefined,mediaNote:"Preparation was interrupted. The original file is kept."}:f)}];
      }));
    } catch {
      this.draftStorageError=true;
      return saved && saved.handle===this.host.workspace.handle ? {...saved.drafts} : {};
    }
  }

  private draftOwner(): SavedDraftOwner | undefined {
    const me=this.state.overview?.me,workspace=this.host.workspace,members=this.host.workspaces;
    if(!me?.address || !me.fingerprint || (workspace.handle || "")!==this.draftHandle
      || workspace.address && workspace.address!==me.address || workspace.state && workspace.state!=="enrolled")return;
    if(members?.has && !members.has(workspace.id))return;
    if(members?.list){
      const current=members.list().find(w=>w.id===workspace.id);
      if(!current || current.state!=="enrolled" || (current.handle || "")!==this.draftHandle
        || current.address && current.address!==me.address || current.endpoint!==workspace.endpoint || (current.realm || "")!==(workspace.realm || ""))return;
    }
    return {workspace:this.host.workspace.id,handle:this.draftHandle,endpoint:this.host.workspace.endpoint || "",realm:this.host.workspace.realm || "",address:me.address,fingerprint:me.fingerprint};
  }
  private draftStorageChanged = (event: StorageEvent) => {
    if(this.alive && this.savedDrafts.isStorageKey(event.key)){
      // Every older write is recorded (a reload trusts only the last one seen); the notice shows once.
      if(this.savedDrafts.olderWriterSeen() && !this.olderTabNoticed){this.olderTabNoticed=true;
        this.toast("AgentNet is also open in an older version in another tab. Close that tab: drafts typed there are not kept here.","error");}
      this.hydrateSendDrafts();this.refreshDraftStorage();}
  };
  private refreshDraftStorage() {
    // Storage cannot be authoritative over an edit it refused to save.
    // Keep that input in this window until an explicit edit can persist it.
    if(this.draftStorageError)return;
    const owner=this.draftOwner();if(!owner)return;
    try {
      const values=this.savedDrafts.all(owner),drafts={...this.state.drafts};let changed=false;
      for(const [conv,value] of Object.entries(values))if(this.draftWrites.get(conv)!==value.revision){
        // Cross-window scalar changes never discard this renderer's File objects.
        drafts[conv]={...value.draft,files:drafts[conv]?.files};this.draftWrites.set(conv,value.revision);changed=true;
      }
      if(changed)this.set({drafts});
      if(this.draftStorageError)this.toast("Some draft changes could not be saved. Keep this window open until storage is available.","error");
    }catch{this.draftStorageError=true;this.toast("Saved drafts could not be read. Current input was kept.","error");}
  }
  private savedCapture(record: SavedSendDraft): PendingSendDraft {
    return {workspace:record.owner.workspace,handle:this.draftHandle,address:record.owner.address,fingerprint:record.owner.fingerprint,
      revision:record.revision,durable:record.id,missingFiles:record.hadFiles,draft:{...record.draft}};
  }
  private hydrateSendDrafts() {
    const owner=this.draftOwner();if(!owner)return;
    for(const record of this.savedDrafts.entries(owner))this.sends.rememberDraft(record.id,record.conversation,this.savedCapture(record));
    for(const [conv,view] of Object.entries(this.state.views))this.sends.merge<NonNullable<T.DMThread["messages"]>[number] | NonNullable<T.Thread["messages"]>[number]>(conv,view.messages || []);
  }
  private releaseSendDraft(id:string,conv:string) {
    const owner=this.draftOwner();if(!owner || savedReadOnly())return; // a read-only window keeps saved recovery as it is
    try{this.savedDrafts.release(id,conv,owner);}catch{this.toast("The send finished, but its original draft recovery could not be cleared. It remains saved.","error");}
  }

  draft(conv: string): Draft { return this.state.drafts[conv] || { text: "" }; }

  private captureQueuedSendDraft(conv: string, message: NonNullable<T.DMThread["messages"]>[number], prior?: PendingSendDraft): PendingSendDraft | undefined {
    const owner=this.draftOwner();if(!owner)throw Error("Current workspace identity is unavailable. The message was kept.");
    const record=this.savedDrafts.pending(message.id,conv,owner);
    if(record){
      // Its files can't be put back in a draft after a restart: Cancel holds it (host keeps the files).
      if(record.hadFiles && !prior?.draft.files?.length)return {...this.savedCapture(record),hold:true};
      return prior?.durable===record.id && !prior.missingFiles ? prior : this.savedCapture(record);
    }
    if(prior)return prior;
    // Legacy sends have no original editor metadata. Keep the narrower body
    // recovery; it never claims original whitespace, File or routing context.
    const current = this.draft(conv), me = this.state.overview?.me;
    if (this.draftWrites.get(conv)?.startsWith("legacy:")===false || current.replyTo || current.topic || current.newTopic || current.agent || current.mediaMode
      || message.dir !== "out" || message.from !== me?.address || message.kind !== "message"
      || typeof message.body !== "string" || !message.body || message.topic || message.reply_to || message.quote || message.pid
      || message.attachments?.length || ("files" in message && Array.isArray(message.files) && message.files.length)) return;
    const captured=this.captureSendDraft(conv,{text:message.body});if(!captured)return;
    this.savedDrafts.prepare(message.id,conv,owner,captured.draft,captured.revision || "");
    return {...captured,durable:message.id};
  }

  captureOriginalDraft(conv:string,draft:Draft): PendingSendDraft | undefined {
    const owner=this.draftOwner();if(!this.alive || !owner)return;
    const revision=this.draftWrites.get(conv) || this.savedDrafts.read(conv,owner).revision;
    if(!this.draftWrites.has(conv))this.draftWrites.set(conv,revision);
    return {workspace:owner.workspace,handle:owner.handle,address:owner.address,fingerprint:owner.fingerprint,
      revision,draft:{...draft,files:draft.files?.map(f=>({...f,staged:undefined}))}};
  }
  captureSendDraft(conv: string, draft: Draft): PendingSendDraft | undefined {
    if(this.draft(conv).text || this.draft(conv).files?.length)return;
    return this.captureOriginalDraft(conv,draft);
  }
  clearSendDrafts(conv:string,items:{id:string;original:PendingSendDraft|undefined}[],next:Draft):PendingSendDraft[] {
    const owner=this.draftOwner(),ok=(o:PendingSendDraft|undefined):o is PendingSendDraft=>!!owner&&!!o&&o.workspace===owner.workspace&&(o.handle||"")===owner.handle&&o.address===owner.address&&o.fingerprint===owner.fingerprint;
    if(!items.length||items.some(x=>!ok(x.original)))throw Error("The selected workspace identity changed. Your draft was kept.");
    const existed=items.map(x=>this.savedDrafts.pending(x.id,conv,owner!));
    if(existed.every(Boolean))return items.map((x,i)=>({...this.savedCapture(existed[i]!),missingFiles:existed[i]!.hadFiles&&!x.original!.draft.files?.length,draft:{...existed[i]!.draft,files:x.original!.draft.files}}));
    const current=this.savedDrafts.read(conv,owner!);
    if(current.revision!==this.draftWrites.get(conv))throw Error("This draft changed in another window. Nothing was submitted; keep the newer draft first.");
    const revision=this.savedDrafts.nextRevision(),prepared:string[]=[],records:PendingSendDraft[]=[];
    const release=()=>{for(const id of prepared)try{this.savedDrafts.release(id,conv,owner!);}catch{this.toast("Send was not submitted. Its original draft recovery remains saved.","error");}};
    try{
      for(const [i,{id,original}] of items.entries()){
        if(existed[i]){records.push({...this.savedCapture(existed[i]!),missingFiles:existed[i]!.hadFiles&&!original!.draft.files?.length,draft:{...existed[i]!.draft,files:original!.draft.files}});continue;}
        const r=this.savedDrafts.prepare(id,conv,owner!,original!.draft,original!.revision===current.revision?revision:"");
        prepared.push(id);records.push({...original!,revision:r.revision,durable:id});
      }
    }catch(e){release();throw e;}
    try{this.changeDraft(conv,next,false,revision,true);}
    catch(e){let intact=false;try{intact=this.savedDrafts.read(conv,owner!).revision===current.revision;}catch{}if(intact)release();else if(prepared.length)this.toast("Send was not submitted. Its original draft recovery remains saved.","error");throw e;}
    return records;
  }
  clearSendDraft(conv:string,id:string,original:PendingSendDraft|undefined,next:Draft):PendingSendDraft {return this.clearSendDrafts(conv,[{id,original}],next)[0];}

  private restoreSendDraft(conv: string, captured: PendingSendDraft): boolean {
    const me = this.state.overview?.me,owner=this.draftOwner();
    if (!owner || !captured.address || !captured.fingerprint || captured.workspace !== this.host.workspace.id || (captured.handle || "") !== (this.host.workspace.handle || "")
      || captured.address !== me?.address || captured.fingerprint !== me?.fingerprint || captured.missingFiles
      || captured.revision !== this.draftWrites.get(conv)) return false;
    const saved = this.host.workspaces?.state?.(this.host.workspace.id)?.comicDrafts as
      {handle?:string;drafts:Record<string,Draft>;draftWrites?:Map<string,string>} | undefined;
    const drafts = this.alive ? this.state.drafts : (saved?.handle || "") === (captured.handle || "") && saved?.draftWrites === this.draftWrites ? saved.drafts : undefined;
    if (!drafts || drafts[conv]?.text || drafts[conv]?.files?.length) return false;
    let restored,revision:string|undefined;
    const draft = () => ({...captured.draft,files:captured.draft.files?.map(f=>{
      let url: string | undefined;
      try {if(f.url)url=URL.createObjectURL(f.file);} catch { /* original File remains usable without a preview */ }
      return {...f,staged:undefined,url};
    })});
    try{
      if(captured.durable){restored=this.savedDrafts.restore(captured.durable,conv,owner);if(!restored)return false;}
      revision=restored?.revision || this.savedDrafts.write(conv,captured.draft);
    }catch{
      // Storage is full or damaged: show the text here, keep the saved original.
      this.draftStorageError=true;
      this.toast("Your draft is back here but could not be saved. Keep this window open until storage is available.","error");
      if(this.alive)this.set({drafts:{...drafts,[conv]:draft()}});
      else if(saved)saved.drafts={...drafts,[conv]:draft()};
      return !captured.durable;
    }
    this.draftWrites.set(conv,revision);
    const shown=draft();
    if (this.alive) this.set({drafts:{...drafts,[conv]:shown}});
    else if(saved)saved.drafts={...drafts,[conv]:shown};
    return true;
  }

  /** Kept original drafts with no send this window knows about. "offer": the chat's
   *  loaded view has no stored message or queued row with that ID, no send here
   *  and no Retry request holds it, so its text may go back into an empty
   *  composer. "check": the chat is not loaded yet; open it first. */
  keptOriginals(): (SavedSendDraft & {state:"offer"|"check";replaced?:boolean})[] {
    const owner=this.draftOwner();if(!owner||!this.alive)return [];
    let retry:Set<string>;try{retry=new Set(readPending(savedStorage(),this.host.workspace.id).map(e=>e.id));}catch{return [];}
    const sends=this.savedDrafts.entries(owner).flatMap(r=>{
      if(this.sends.has(r.id)||retry.has(r.id))return [];
      const view=this.state.views[r.conversation];
      if(view?.messages?.some(m=>m.id===r.id||("lid" in m && m.lid===r.id)))return [];
      return [{...r,state:view?"offer" as const:"check" as const}];
    });
    // Drafts an older AgentNet version replaced in this workspace's storage (shown
    // only to its current verified identity, like the drafts themselves).
    let replaced:ReturnType<typeof this.savedDrafts.replaced>=[];try{replaced=this.savedDrafts.replaced();}catch{ /* none readable */ }
    return [...sends,...replaced.map(r=>({version:1 as const,id:"replaced:"+r.conversation+":"+r.revision,conversation:r.conversation,owner,draft:r.draft,
      revision:r.revision,hadFiles:false,replaced:true,state:this.state.views[r.conversation]?"offer" as const:"check" as const}))];
  }
  private releaseKept(kept:{id:string;conversation:string;revision:string;replaced?:boolean},owner:SavedDraftOwner) {
    if(kept.replaced)this.savedDrafts.releaseReplaced(kept.conversation,kept.revision);else this.savedDrafts.release(kept.id,kept.conversation,owner);
  }
  /** Puts a kept original's text into its chat's empty composer, then lets it go. */
  putBackKept(id:string,conv:string) {
    const owner=this.draftOwner();if(!owner)throw new Error("Your workspace identity is unavailable. The saved text was kept.");
    const kept=this.keptOriginals().find(r=>r.id===id&&r.conversation===conv&&r.state==="offer");
    if(!kept)throw new Error("This saved text can't be put back now. It was kept.");
    const cur=this.draft(conv);
    if(cur.text||cur.files?.length||cur.replyTo||cur.agent||cur.newTopic||cur.mediaMode||(cur.topic&&cur.topic!==(kept.draft.topic||"")))
      throw new Error("There is already a draft in this chat. Keep or send it first, then put this text back.");
    this.saveDraftNow(conv,{...kept.draft});
    try{this.releaseKept(kept,owner);}catch{this.toast("The text is back in the draft, but its saved copy could not be cleared. You can discard it.","error");}
  }
  /** Lets a kept original go; the chat's draft is unchanged. */
  discardKept(id:string,conv:string) {
    const owner=this.draftOwner();if(!owner)throw new Error("Your workspace identity is unavailable. The saved text was kept.");
    const kept=this.keptOriginals().find(r=>r.id===id&&r.conversation===conv);
    if(kept)this.releaseKept(kept,owner);else this.savedDrafts.release(id,conv,owner);
  }

  /** Saves a draft durably before returning. Throws when storage refuses; if only the copy older
   *  versions read lags, the record is already saved here and the earlier source stays untouched. */
  saveDraftNow(conv: string, d: Draft) {
    const revision=this.savedDrafts.nextRevision();
    try{this.changeDraft(conv,d,false,revision,true);}
    catch{
      // Saved here (its revision is tracked); only the older versions' copy lags: show it and say so.
      if(this.draftWrites.get(conv)===revision){this.changeDraft(conv,d,false,revision,false);return;}
      throw new Error("This draft could not be saved on this device. The earlier copy was kept.");
    }
  }

  setDraft(conv: string, d: Draft, topicSelected = false, preserveRevision = false) {
    this.changeDraft(conv,d,topicSelected,preserveRevision ? this.draftWrites.get(conv) || this.savedDrafts.nextRevision() : this.savedDrafts.nextRevision(),false);
  }
  private changeDraft(conv:string,d:Draft,topicSelected:boolean,revision:string,strict:boolean) {
    const lagging=()=>this.toast("Draft saved. Older AgentNet versions may still show an earlier copy until the next save.","error");
    try{this.savedDrafts.write(conv,d,revision,strict||!d.text?undefined:lagging);this.draftStorageError=false;}
    catch(e){
      if(strict){
        // A lagging mirror means the record is already saved: track it, so the
        // next attempt is not refused as a change from another window.
        if(e instanceof Error && /older versions may still show/.test(e.message))this.draftWrites.set(conv,revision);
        throw Error("The original draft could not be saved. Nothing was submitted; your current draft was kept.");
      }
      // Saved here; only the copy older versions read lags behind. Say exactly that.
      if(e instanceof Error && /older versions may still show/.test(e.message)){this.draftStorageError=false;lagging();}
      else if(savedReadOnly())this.toast(readOnlyTitle+": this change wasn’t saved.","error");
      else{if(!this.draftStorageError)this.toast("Your draft could not be saved. Keep this window open; Send will not clear unsaved input.","error");
        this.draftStorageError=true;}
    }
    this.draftWrites.set(conv, revision);
    const prior = this.state.drafts[conv];
    if (topicSelected || (prior?.topic || "") !== (d.topic || "") || !!prior?.newTopic !== !!d.newTopic) this.dismissMessageLanding();
    const drafts = { ...this.state.drafts };
    if (!d.text && !d.replyTo && !d.agent && !d.newTopic && !d.topic && !d.mediaMode && !(d.files && d.files.length)) delete drafts[conv];
    else drafts[conv] = d;
    const changedScope = (prior?.topic || "") !== (d.topic || "") || !!prior?.newTopic !== !!d.newTopic;
    const selected = this.state.open?.id === conv && (topicSelected || changedScope);
    if (selected) {
      if ((prior?.topic || "") !== (d.topic || "") || !!prior?.newTopic !== !!d.newTopic) {
        const entering = this.readAcknowledged.entering;
        if (entering) clearScope(this.readAcknowledged); // the pending load also holds the new topic
        else this.beginReadVisit(this.state.views[conv]);
      }
      this.topicFocusSeq = this.state.open!.focusSeq || 0;
    }
    const o = this.state.open, view = this.state.views[conv];
    this.set({ drafts, ...(selected && o && view ? { readVisit: this.prepareReadScope(o, view, d) } : {}),
      ...(selected && topicSelected && o && !this.readAcknowledged.entering ? { open: { ...o, focus: undefined, ...(o.kind === "dm" ? { preview: undefined } : {}), focusSeq: undefined, unread: true } } : {}) });
    if (selected) this.markOpenRead();
  }

  hasUnsent(): boolean { return !!this.groupCreationWork || this.dmStartWork.size > 0 ||
    Object.values(this.state.attentionReplies).some(p => p.actor === this.attentionReplyActor() && p.status !== "submitted" && this.attentionReplyVersion(p.request) === p.version && this.attentionReplyRefusal(p.request) === p.refusal) || unsentIn(this.state); }

  // ---- feedback
  // Telegram Web A's local-change -> async request -> reconciliation pattern
  // (f67a408, actions/api/reactions.ts:234-272). Only presentation changes here;
  // the existing resolve operation and native authority remain unchanged.
  private captureDismiss(id: string): Omit<PendingDismiss, "token"> {
    const o = this.state.overview;
    const rows = [...(o?.needs_you || []), ...(o?.held || []), ...(o?.review || [])]
      .filter(r => r.id === id).map(r => JSON.stringify(r));
    const views: PendingDismiss["views"] = {};
    for (const [key, v] of Object.entries(this.state.views)) {
      const m = v.messages?.find(m => m.id === id && m.actions?.includes("resolve"));
      if (m) views[key] = { seq: v.seq || 0, message: dismissMessageKey(m) };
    }
    return { seq: o?.seq || 0, rows, views };
  }

  private dismissedOverview(o: T.Overview): T.Overview {
    const hidden = new Set(Object.values(this.state.dismissPending).filter(p => o.seq <= p.seq).flatMap(p => p.rows));
    const needs = (o.needs_you || []).filter(r => !hidden.has(JSON.stringify(r)));
    const held = (o.held || []).filter(r => !hidden.has(JSON.stringify(r)));
    const review = (o.review || []).filter(r => !hidden.has(JSON.stringify(r)));
    if (needs.length === (o.needs_you || []).length && held.length === (o.held || []).length && review.length === (o.review || []).length) return o;
    const closedNeeds = (o.needs_you || []).filter(r => hidden.has(JSON.stringify(r)));
    const closedHeld = (o.held || []).filter(r => hidden.has(JSON.stringify(r)));
    const closedReview = (o.review || []).filter(r => !r.notice && hidden.has(JSON.stringify(r)));
    const summary = (t: T.ThreadSummary): T.ThreadSummary => {
      const n = closedReview.filter(r => r.id === t.id || Object.values(this.state.dismissPending).some(p => p.views[t.id] && p.rows.includes(JSON.stringify(r)))).length;
      return n ? { ...t, review: Math.max(0, t.review - n) } : t;
    };
    return { ...o, needs_you: needs, held, review,
      // Resolving a decision never marks a chat read or completes reminders.
      dms: o.dms?.map(d => {
        const n = closedNeeds.filter(r => r.conv === d.id && !r.decide_on).length;
        const h = closedHeld.filter(r => r.conv === d.id && !r.decide_on).length;
        return n || h ? { ...d, decide: Math.max(0, d.decide - n), held: Math.max(0, d.held - h) } : d;
      }) || null,
      threads: o.threads?.map(summary) || null,
      topics: o.topics?.map(t => { const latest = summary(t.latest); return latest === t.latest ? t : { ...t, latest }; }),
    };
  }

  pendingDismiss(m: T.DMMessage | T.Message, view: View | null | undefined): PendingDismiss | undefined {
    const p = this.state.dismissPending[m.id], captured = view && p?.views[view.id];
    return captured && (view?.seq || 0) <= captured.seq && captured.message === dismissMessageKey(m) ? p : undefined;
  }

  private pruneDismissals() {
    const current = this.state.dismissPending, pending = { ...current };
    for (const [id, p] of Object.entries(current)) {
      if (!p.saved) continue;
      const now = this.captureDismiss(id);
      const oldOverview = now.seq <= p.seq && now.rows.some(r => p.rows.includes(r));
      const oldView = Object.entries(now.views).some(([key, v]) => p.views[key] && v.seq <= p.views[key].seq && v.message === p.views[key].message);
      if (!oldOverview && !oldView) delete pending[id];
    }
    if (Object.keys(pending).length !== Object.keys(current).length) this.set({ dismissPending: pending });
  }

  private dismiss(action: T.Action, calls: Api): Promise<{ note: string }> {
    if (!this.alive) return Promise.reject(Error("stale or disconnected workspace"));
    const id = action.id;
    if (!id) return calls.act(action);
    const captured = this.captureDismiss(id), intent = JSON.stringify(captured);
    const prior = this.dismissing.get(id);
    if (prior?.intent === intent) return prior.work;
    const p = { ...captured, token: ++this.dismissSequence };
    const current = () => this.alive && this.state.dismissPending[id]?.token === p.token;
    this.set({ dismissPending: { ...this.state.dismissPending, [id]: p } });
    const work = Promise.resolve().then(async () => {
      try {
        const result = await calls.act(action);
        if (current()) {
          this.set({ dismissPending: { ...this.state.dismissPending, [id]: { ...p, saved: true } } });
          // A pre-commit GET must not occupy the exact confirmation lane.
          if (this.state.open && p.views[this.state.open.id]) void this.loadOpen(this.state.open, true);
          // The caller's existing run/refetch owns the overview lane.
          this.pruneDismissals();
        }
        return result;
      } catch (error) {
        if (current()) {
          const pending = { ...this.state.dismissPending }; delete pending[id];
          this.set({ dismissPending: pending }); // reveal current DTO, never a captured stale copy
          // The response can be lost after a successful write. Fetch current
          // truth as well as displaying the error; never repeat the operation.
          if (this.state.open && p.views[this.state.open.id]) void this.loadOpen(this.state.open, true);
          void this.load(false);
        }
        throw errorText(error) === "stale or disconnected workspace" ? error : Error("Couldn’t confirm this item was marked as handled. " + errorText(error));
      } finally {
        if (this.dismissing.get(id)?.token === p.token) this.dismissing.delete(id);
      }
    });
    this.dismissing.set(id, { intent, token: p.token, work });
    return work;
  }

  toast(text: string, tone?: Toast["tone"]) {
    const id = ++this.toastSeq;
    this.set({ toasts: [...this.state.toasts, { id, text, tone }] });
    setTimeout(() => this.dismissToast(id), tone === "error" ? 7000 : 3500);
  }

  dismissToast(id: number) {
    const toasts = this.state.toasts.filter(t => t.id !== id);
    if (toasts.length !== this.state.toasts.length) this.set({ toasts });
  }

  // Hide this notice for the current write burst. Its requests still settle normally.
  dismissWorking() { this.set({ working: false }); }

  // Nothing a person asks for may look ignored. Most actions show their own
  // change at once; any write still unanswered after a moment also says so, as
  // tdesktop's connecting widget does, so a slow server is never silence. Sends
  // and reactions have their own pending row; the rest here nobody asked for.
  private watchWrites(host: Host): Host {
    const own = /^\/api\/(typing|notify\/seen|upload|refresh|dm\/send|send\b|message\/react|topic\/transfer\/location|dm\/guest\/check)/;
    const watched = <R>(path: string, body?: unknown): Promise<R> => {
      const work = host.api<R>(path, body);
      return body === undefined || own.test(path) || (body as { do?: string }).do === "read" ? work : this.trackWrite(work);
    };
    // Hosts are frozen, so this shadows host.api rather than assigning it.
    return Object.create(host, { api: { value: watched } }) as Host;
  }
  private writes = 0;
  private writeTimer?: ReturnType<typeof setTimeout>;
  private trackWrite<R>(work: Promise<R>): Promise<R> {
    if (this.writes++ === 0) this.writeTimer = setTimeout(() => { if (this.alive && this.writes > 0) this.set({ working: true }); }, WRITE_NOTICE_MS);
    return work.finally(() => {
      if (--this.writes > 0) return;
      clearTimeout(this.writeTimer);
      this.dismissWorking();
    });
  }

  // A deleted chat leaves at once, as tdlib deletes a chat's messages locally
  // before the server answers. A refusal puts it back and says why.
  // Only what was there when deleted: a message arriving meanwhile brings it back.
  private deletingChats = new Map<string, string>();
  private deletingRows = new Map<string, string>(); // a whole device chat (directChatKey) → its newest last_at when deleted
  private chatStamp(c: { last_at: string; last_id?: string }) { return c.last_at + "\0" + (c.last_id || ""); }
  async deleteChat(id: string, ref: Parameters<Api["deleteConversation"]>[0], row?: string) {
    const open = this.state.open, o = this.state.overview;
    const summary = o?.dms?.find(d => d.id === id) || o?.threads?.find(t => t.id === id) || o?.topics?.find(t => t.latest.id === id)?.latest;
    const stamp = summary ? this.chatStamp(summary) : "";
    this.deletingChats.set(id, stamp);
    const rowAt = row === undefined ? "" : [...(o?.threads || []), ...(o?.topics || []).map(t => t.latest)].filter(t => directChatKey(t) === row).map(t => t.last_at || "").sort().pop() || "";
    if (row !== undefined) this.deletingRows.set(row, rowAt);
    this.publishReads();
    this.close();
    const result = await this.run(a => a.deleteConversation(ref));
    if (result) await this.refetch();
    // A later delete of what came back meanwhile keeps its own hold.
    const latest = this.deletingChats.get(id) === stamp;
    if (latest) this.deletingChats.delete(id);
    if (row !== undefined && this.deletingRows.get(row) === rowAt) this.deletingRows.delete(row);
    this.publishReads();
    if (!this.alive) return;
    if (result?.note) this.toast(result.note, "ok");
    if (latest && !result && open && !this.state.open && !this.state.pending) void this.open(open);
  }

  // run performs one action and reports its failure in words; the change
  // stream then brings what it changed.
  // Block or unblock a person's direct messages (MEL-612). The chat changes at
  // once; a failure restores it and says so.
  async setBlocked(person: string, blocked: boolean, name: string) {
    const pending = (p: Record<string, boolean>) => this.set({ blockPending: p });
    pending({ ...this.state.blockPending, [person]: blocked });
    try {
      await this.api.setBlocked(person, blocked);
      await this.refetch();
      if (this.alive) this.toast((blocked ? "Blocked " : "Unblocked ") + name, "ok");
    } catch (e) {
      if (this.alive) this.toast((blocked ? "Could not block " : "Could not unblock ") + name + ": " + errorText(e), "error");
    } finally {
      if (this.alive && this.state.blockPending[person] === blocked) {
        const p = { ...this.state.blockPending }; delete p[person]; pending(p);
      }
    }
  }

  async run<R>(fn: (a: Api) => Promise<R>, ok?: string): Promise<R | undefined> {
    try {
      const r = await fn(this.api);
      if (this.alive && ok) this.toast(ok, "ok");
      if (this.alive) void this.refetch();
      return r;
    } catch (e) {
      // A workspace being left or replaced answers its old view this way:
      // the host remounts the interface, so there is nothing to tell.
      if (this.alive && errorText(e) !== "stale or disconnected workspace") this.toast(errorText(e), "error");
      return undefined;
    }
  }

  private attentionReplyWork = new Map<string, Promise<boolean>>();
  attentionReplyKey(target: AttentionReplyTarget) {
    return JSON.stringify([target.host || this.state.overview?.me.address, target.id, target.key, target.attempt]);
  }
  private attentionReplyActor() {
    const me = this.state.overview?.me;
    return JSON.stringify([this.host.workspace.id, me?.address, me?.fingerprint]);
  }
  attentionReplyVersion(target: AttentionReplyTarget): string {
    const host = target.host || this.state.overview?.me.address;
    if (target.action === "reply") {
      const report = latestReviewReport((this.state.overview?.review || []).filter(r => r.peer === host));
      const item = report?.report?.items?.find(x => x.id === target.id && x.key === target.key && x.attempt === target.attempt);
      return item ? JSON.stringify([host,item.id,item.key,item.attempt,item.state,item.result]) : "";
    }
    for (const view of Object.values(this.state.views)) for (const message of view.messages || []) {
      const c = message.continuation;
      if (!c || (c.host || this.state.overview?.me.address) !== host || c.id !== target.id || c.key !== target.key || c.attempt !== target.attempt) continue;
      return JSON.stringify([view.id,message.id,message.state,message.exec?.state,c,message.detail,(message as T.DMMessage).job_detail,
        this.state.overview?.needs_you?.find(x => x.conv === view.id && x.id === message.id)?.why]);
    }
    return "";
  }
  private attentionReplyRefusal(target: AttentionReplyTarget): string {
    const host = target.host || this.state.overview?.me.address;
    const report = latestReviewReport((this.state.overview?.review || []).filter(r => r.peer === host));
    const item = report?.report?.items?.find(x => x.id === target.id && x.key === target.key && x.attempt === target.attempt);
    if (item?.result?.refused) return JSON.stringify(item.result);
    return "";
  }
  attentionReply(target: AttentionReplyTarget | null, version: string): AttentionReply | undefined {
    if (!target) return;
    const pending = this.state.attentionReplies[this.attentionReplyKey(target)];
    if (!pending || pending.request.expect !== target.expect || pending.actor !== this.attentionReplyActor()) return;
    if (this.attentionReplyRefusal(target) !== pending.refusal || pending.request.action === target.action && pending.version !== version) return;
    return pending;
  }
  submitAttentionReply(target: AttentionReplyTarget, version: string, text: string): Promise<boolean> {
    if (!this.alive || !text.trim() || !version || this.attentionReplyVersion(target) !== version) return Promise.resolve(false);
    const key = this.attentionReplyKey(target), actor = this.attentionReplyActor();
    const running = this.attentionReplyWork.get(key);
    const prior = this.state.attentionReplies[key];
    const superseded = prior && (prior.actor !== actor || prior.request.expect !== target.expect ||
      this.attentionReplyRefusal(target) !== prior.refusal || prior.request.action === target.action && prior.version !== version);
    if (running && !superseded) return running;
    // Only explicit Retry resubmits an unchanged frozen request. A newer
    // authoritative refusal/attempt is a new choice, never an old callback.
    if (prior && !superseded) return Promise.resolve(false);
    const pending: AttentionReply = {request: {...target, text: text.trim(), send_id: sendID()}, version, actor, refusal: this.attentionReplyRefusal(target), status: "pending"};
    return this.sendAttentionReply(key, pending);
  }
  retryAttentionReply(target: AttentionReplyTarget, version: string): Promise<boolean> {
    const key = this.attentionReplyKey(target), running = this.attentionReplyWork.get(key);
    const pending = this.attentionReply(target, version);
    if (running && pending) return running;
    if (!this.alive || pending?.status !== "failed") return Promise.resolve(false);
    return this.sendAttentionReply(key, {...pending, status: "pending", error: undefined});
  }
  private sendAttentionReply(key: string, pending: AttentionReply): Promise<boolean> {
    const request = pending.request;
    // Publish the local answer synchronously, before scheduling any I/O. One
    // Store owns the guard across sheets, navigation and responsive remounts.
    this.set({attentionReplies: {...this.state.attentionReplies, [key]: pending}});
    const current = () => this.alive && this.attentionReplyActor() === pending.actor && this.state.attentionReplies[key]?.request === request && this.attentionReplyRefusal(request) === pending.refusal && this.attentionReplyVersion(request) === pending.version;
    const work = Promise.resolve().then(async () => {
      try {
        if (!current()) return false;
        const result = request.host ? await this.api.decide(request)
          : await this.api.act({do:"continue",id:request.id,key:request.key,attempt:request.attempt,body:request.text,send_id:request.send_id});
        if (current()) {
          this.set({attentionReplies: {...this.state.attentionReplies, [key]: {...pending, status: "submitted"}}});
          this.toast(result.note || "Answer submitted.");
          void this.refetch();
        }
        return current();
      } catch (error) {
        if (current()) {
          this.set({attentionReplies: {...this.state.attentionReplies, [key]: {...pending, status: "failed", error: "Answer not confirmed. " + errorText(error)}}});
          void this.refetch();
        }
        return false;
      } finally {
        if (this.attentionReplyWork.get(key) === work) this.attentionReplyWork.delete(key);
      }
    });
    this.attentionReplyWork.set(key, work);
    return work;
  }

  // Pending feedback is local to this exact view and verified human actor.
  // The authoritative DTO is never edited; peer and assistant marks stay intact.
  reactionIsCurrent(p: PendingReaction): boolean {
    const selected = this.state.open;
    const self = p.change.conv ? this.state.overview?.person?.person : this.state.overview?.me.address;
    const view = selected?.kind === "dm" ? this.state.dm : this.state.thread;
    return this.alive && this.state.tab === "chats" && selected === p.selected && !this.state.pending && self === p.self.id &&
      !!view?.messages?.some(m => m.id === p.change.id && m.dir === p.change.dir && !m.deleted);
  }

  // A previous visit may still be storing this exact human's add. A remove
  // chosen after returning must queue behind it even before the add is read.
  reactionInFlight(change: T.ControlAction): boolean {
    const p = this.reacting.get(JSON.stringify([reactionScope(change), change.emoji]))?.pending;
    const selected = this.state.open;
    const self = change.conv ? this.state.overview?.person?.person : this.state.overview?.me.address;
    return !!p && this.alive && p.self.id === self && p.selected.id === selected?.id && p.selected.kind === selected.kind;
  }

  private pendingReaction(p: PendingReaction, clear = false) {
    const scope = reactionScope(p.change), emoji = p.change.emoji!;
    const prior = this.state.reactionPending[scope] || {};
    if (clear && prior[emoji]?.token !== p.token) return;
    const slots = { ...prior };
    if (clear) delete slots[emoji]; else slots[emoji] = p;
    const all = { ...this.state.reactionPending };
    if (Object.keys(slots).length) all[scope] = slots; else delete all[scope];
    this.set({ reactionPending: all });
  }

  private settleReactions(o: NonNullable<Open>, view: View, request?: Promise<View>) {
    for (const slots of Object.values(this.state.reactionPending)) for (const p of Object.values(slots)) {
      if (p.selected !== o || p.confirmed === undefined) continue;
      const m = view.messages?.find(m => m.id === p.change.id && m.dir === p.change.dir);
      // A newer authoritative linked-device change may disagree with this
      // write. A post-ack current read wins; a preexisting stale read does not.
      const currentRead = !!request && request !== p.priorRead && this.latestFetch.get(o.id) === request;
      if (currentRead || !m || m.deleted || !!m.reactions?.some(r => r.emoji === p.change.emoji && r.mine) === !p.confirmed) this.pendingReaction(p, true);
    }
  }

  react(change: T.ControlAction): Promise<{ note: string } | undefined> {
    const selected = this.state.open;
    const self = change.conv ? this.state.overview?.person?.person : this.state.overview?.me.address;
    if (!selected || !self || !change.emoji || (change.conv ? selected.kind !== "dm" || selected.id !== change.conv : selected.kind !== "thread")) return Promise.resolve(undefined);
    const scope = reactionScope(change), key = JSON.stringify([scope, change.emoji]);
    const prior = this.reacting.get(key);
    if (prior && this.reactionIsCurrent(prior.pending)) {
      if (!!prior.pending.change.remove !== !!change.remove) {
        prior.pending = { ...prior.pending, change: { ...change, remove: !!change.remove }, confirmed: undefined };
        this.pendingReaction(prior.pending);
      }
      return prior.work;
    }
    const p: PendingReaction = { change: { ...change, remove: !!change.remove }, selected,
      self: { id: self, label: this.state.overview?.person?.label || "You" }, token: ++this.reactionSequence };
    if (!this.reactionIsCurrent(p)) return Promise.resolve(undefined);
    const slot = { pending: p, work: Promise.resolve(undefined) as Promise<{ note: string } | undefined> };
    // A revisit gets its own local feedback, but an older exact control
    // still in flight must finish before this newer intent is dispatched.
    const work = Promise.resolve(prior?.work).then(async () => {
      try {
        while (this.reactionIsCurrent(slot.pending)) {
          const sent = { ...slot.pending.change }, since = this.changeSeq;
          const result = await this.api.react(sent);
          if (!this.reactionIsCurrent(slot.pending)) return undefined;
          if (!!slot.pending.change.remove === !!sent.remove) {
            slot.pending = { ...slot.pending, confirmed: !!sent.remove, priorRead: this.latestFetch.get(selected.id) };
            this.pendingReaction(slot.pending);
          }
          // R1: a pre-commit history request must not hold this fresh load.
          // Keep the existing latest-fetch fence and the pending overlay until
          // a current authoritative projection confirms the desired mark.
          const projected = await this.loadOpen(selected, true);
          if (!this.reactionIsCurrent(slot.pending)) return undefined;
          if (!!slot.pending.change.remove !== !!sent.remove) continue;
          if (slot.pending.confirmed !== !!sent.remove) {
            slot.pending = { ...slot.pending, confirmed: !!sent.remove };
            this.pendingReaction(slot.pending);
          }
          const view = selected.kind === "dm" ? this.state.dm : this.state.thread;
          if (projected) this.pendingReaction(slot.pending, true);
          else if (view) this.settleReactions(selected, view);
          // A sequenced change heard meanwhile already reloads the overview (once per burst).
          void (this.changeSeq > 0 && this.changeSeq !== since ? this.load(false, true, this.changeSeq) : this.load(false));
          return result;
        }
      } catch (e) {
        if (this.reactionIsCurrent(slot.pending) && errorText(e) !== "stale or disconnected workspace") this.toast(errorText(e), "error");
        this.pendingReaction(slot.pending, true);
      } finally {
        if (this.reacting.get(key) === slot) this.reacting.delete(key);
        if (!this.reactionIsCurrent(slot.pending)) this.pendingReaction(slot.pending, true);
      }
      return undefined;
    });
    slot.work = work;
    this.reacting.set(key, slot);
    this.pendingReaction(p);
    return work;
  }

}

export function useStore<S>(store: Store, select: (s: State) => S): S {
  return useSyncExternalStore(store.subscribe, () => select(store.get()));
}
