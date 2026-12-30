// Typed calls over the host's JSON API (docs/UI_SKINS.md "Routes"). Every
// call is bound to the host it was made with: an operation started in one
// workspace never moves to another when the person switches.
import type { EditSubmission } from "./edit-attachments";
import type * as T from "./api.gen";
import type { Host } from "./host";

export type { T };

// Older/non-live providers may still return only the action's note.
export interface ReminderResult { note: string; seq?: number; message?: string; reminder?: T.ReminderView | null }

export interface TopicOrganizationRequest {
	main?: boolean;
  conv: string; peer?: string; ids: string[]; topic: string; merge?: string; new?: boolean; title?: string;
}
export interface TopicOrganizationReview extends TopicOrganizationRequest {
  operation: string; token: string; parent?: string;
  destination?: { host: string; fingerprint: string; agent_id?: string };
  synthetic_topics?: string[];
  moves: { lid: string; author: string; hash: string; topic?: string }[];
}

export interface HistoryContributionRequest {
  source: string; ids: string[]; destination: string; topic?: string; new_topic?: boolean; title?: string;
  files?: { id: string; index: number }[];
}
export interface HistoryContributionReview extends HistoryContributionRequest {
  operation: string; token: string; body: string; imported_at: string; audience_pending?: boolean;
  items: { id: string; lid: string; author: string; hash: string; from: string; label?: string; sent_at: string; body: string; reply_to?: string; selected_parent?: number;
    files: { index: number; name: string; size: number; sha256: string; available: boolean; selected: boolean; unsupported?: string }[] }[];
  audience: { person: string; address: string; fingerprint: string; label: string; role: "member" | "guest" | "agent"; topic?: string; pid?: string; agent_id?: string }[];
}

export interface TopicTransferRequest {
  source?: string; topic?: string; peer?: string; thread?: string; destination: string; destination_topic?: string; new_topic?: boolean; title?: string;
}
export type TopicTransferScope = Pick<TopicTransferRequest, "source" | "topic" | "peer" | "thread">;
export interface TopicTransferReview extends TopicTransferRequest {
  id: string; token: string; created_at: string; cutoff: number; total_items: number; total_batches: number; total_files: number; total_bytes: number;
  cursor: number; state: "review" | "partial" | "queued" | "canceled"; audience: HistoryContributionReview["audience"]; audience_pending: boolean; audience_total: number; audience_next: number;
}
export interface TopicTransferPage {
  id: string; token: string; after: number; next: number; done: boolean; items: HistoryContributionReview["items"]; body: string;
  audience?: HistoryContributionReview["audience"]; audience_total?: number; audience_next?: number;
}
export interface TopicTransferLocation {
  scope: string; topic: string; destination: string; destination_topic: string; operation: string; at: number; writer: string; revision: number; available: boolean;
}

// A received file waiting for a tap (FileView.fetch): its download runs in
// this device's AgentNet; each progress answer comes once it moved past
// after bytes, ended, or a while passed. Bytes are ciphertext bytes.
export interface FileProgress { have: number; total: number; done: boolean; fetching?: boolean; gone?: boolean; error?: string }

// Read-only folder listings use the daemon's generated contract.
export type FoldersView = T.FoldersView;
export type FolderEntry = T.FolderView;

export type NotificationSound = T.NotificationSound & { source: "system" | "chime" | "custom" };

const q = (path: string, params: Record<string, string>) =>
  path + "?" + Object.entries(params).map(([k, v]) => k + "=" + encodeURIComponent(v)).join("&");

// A browser missing its peer record can omit the view (personView(undefined)).
// Use the native empty display shape. It carries no recipient identity.
// Never normalize the loaded thread. A missing DM peer must fail the open.
const withPeer = (d: T.DMSummary): T.DMSummary =>
  d.peer ? d : {...d, peer:{address:"", label:"", state:""}};

export function api(host: Host) {
  const get = <R>(path: string) => host.api<R>(path);
  const post = <R>(path: string, body: unknown) => host.api<R>(path, body);
  return {
    host,
    // topics=1: archived topics are counted, not listed (they are paged through topics below).
    overview: () => get<T.Overview>("/api/overview?topics=1").then(o =>
      o.dms?.some(d => !d.peer) ? {...o, dms:o.dms.map(withPeer)} : o),
    unread: (p: { after?: string; limit?: number } = {}) => get<T.UnreadPage>(q("/api/unread", Object.fromEntries(Object.entries(p).filter(([,v])=>v!==undefined&&v!=="").map(([k,v])=>[k,String(v)])))),
    schedules: (conv = "", all = false) => get<T.ScheduledSend[]>(q("/api/schedules", { conv, all: all ? "1" : "0" })),
    schedule: (id: string) => get<T.ScheduledSend>(q("/api/schedules", { id })),
    scheduleAudience: (conv: string, topic = "") => get<T.ScheduledAudience>(q("/api/schedule/audience", { conv, topic })),
    createSchedule: (d: T.ScheduleDraft) => post<T.ScheduledSend>("/api/schedule/create", d),
    editSchedule: (d: T.ScheduleDraft) => post<T.ScheduledSend>("/api/schedule/edit", d),
    cancelSchedule: (id: string, rev: number) => post<T.ScheduledSend>("/api/schedule/cancel", { id, rev }),
    sendScheduleNow: (id: string, rev: number) => post<T.ScheduledSend>("/api/schedule/send_now", { id, rev }),
    // group_ref (an invite's exact history) costs a group selection: read only where it is used.
    dm: (id: string, opts?: { groupRefs?: boolean }) => get<T.DMThread>(q("/api/dm", { id, group_refs: opts?.groupRefs ? "1" : "0" })),
    setConversationResources: (change: T.ConversationResourcesChange) => post<T.ConversationResources>("/api/dm/resources", change),
    // One older history page from the Hub (MEL-646): answers the chat's page state at once.
    olderHistory: (id: string) => post<{ history_older: string }>("/api/dm/history/older", { id }),
    approvals: () => get<T.ApprovalsView>("/api/approvals"),
    thread: (id: string) => get<T.Thread>(q("/api/thread", { id })),
    refresh: (id: string) => post<T.Presence>("/api/refresh", { id }),

    // Conversations between persons (DMs and groups)
    newDM: (address: string) => post<{ id: string }>("/api/dm/new", { address }),
    sendDM: (d: T.DMDraft) => post<T.Sent>("/api/dm/send", d),
    deleteConversation: (a: T.DeleteConversationAction) => post<{ note: string }>("/api/conversation/delete", a),

    // Assistants in a conversation
    inviteAgent: (a: T.AgentInvite) => post<T.AgentView>("/api/dm/agent/invite", a),
    decideAgent: (pid: string, accept: boolean) => post<T.AgentView>("/api/dm/agent/decide", { pid, accept }),
    dismissAgent: (pid: string) => post<T.AgentView>("/api/dm/agent/dismiss", { pid }),
    askAgent: (a: T.AgentAsk) => post<T.Sent>("/api/dm/agent/ask", a),
    agents: (hostAddress?: string) => get<T.AgentCatalogView>(hostAddress ? q("/api/agents", { host: hostAddress }) : "/api/agents"),
    changeAgents: (c: T.AgentCatalogChange) => post<T.AgentCatalogChangeResult>("/api/agents", c),
    // Open Claude chats and recent Codex Desktop chats on this computer (Linux), connectable as named agents
    desktopChats: () => get<T.DesktopChatsView>("/api/desktop-chats"),
    connectDesktopChat: (c: T.DesktopChatConnect) => post<T.AgentCatalogChangeResult>("/api/desktop-chats", c),

    // People invited as guests in a DM or group
    checkGuest: (c: T.GuestCheckRequest) => post<T.GuestCheck>("/api/dm/guest/check", c),
    inviteGuest: (a: T.GuestAction) => post<T.GuestView>("/api/dm/guest/invite", a),
    decideGuest: (pid: string, accept: boolean) => post<T.GuestView>("/api/dm/guest/decide", { pid, accept }),
    endGuest: (pid: string) => post<T.GuestView>("/api/dm/guest/end", { pid }),

    // Groups
    groupInvitations: () => get<T.GroupInvitationView[] | null>("/api/groups/invitations"),
    newGroup: (title: string) => post<{ id: string }>("/api/groups/new", { title }),
    inviteToGroup: (d: T.GroupInviteDraft) => post<T.GroupInvitationView>("/api/groups/invite", d),
    decideGroup: (id: string, accept: boolean) => post<{ recorded: boolean }>("/api/groups/decide", { id, accept }),
    publishGroup: (id: string) => post<{ published: boolean }>("/api/groups/publish", { id }),
    cancelGroup: (id: string) => post<{ cancelled: boolean }>("/api/groups/cancel", { id }),
    refreshGroup: (id: string) => post<T.GroupInvitationView>("/api/groups/refresh", { id }),
    manageGroup: (c: T.GroupChange) => post<T.GroupChangeResult>("/api/groups/manage", c),
    // A relay admin answers a member of a group whose admins are all gone.
    decideGroupAdmin: (d: T.GroupAdminDecisionDraft) => post<{ recorded: boolean }>("/api/groups/admin-requests", d),

    // Messages
    react: (c: T.ControlAction) => post<{ note: string }>("/api/message/react", c),
    edit: (c: T.ControlAction, _edit?: EditSubmission) => post<{ note: string }>("/api/message/edit", c),
    // cancelled: the host withdrew a queued, never-sent message (nothing reached anyone).
    retract: (c: T.ControlAction) => post<{ note: string; cancelled?: boolean }>("/api/message/delete", c),

    // Device conversations (one agent's own threads) and decisions
    send: (d: T.Draft) => post<T.Sent>("/api/send", d),
    act: (a: T.Action) => post<{ note: string }>("/api/act", a),
    markRead: (ids: string[], attention?: T.Action["attention"]) => post<{ note: string }>("/api/act", { do: "read", ids, ...(attention ? {attention} : {}) } satisfies T.Action),
    decide: (d: T.DecisionAction) => post<{ note: string }>("/api/operator/decide", d),

    // Topics (an agent's separate conversations): one page of the All topics
    // list, and the person's own changes, which follow their linked devices.
    topics: (p: { agent_host?:string;agent_key?:string;agent_id?:string;conv?: string; peer?: string; state?: string; q?: string; before?: string; limit?: number }) =>
      get<T.TopicPage>(q("/api/topics", Object.fromEntries(Object.entries(p).filter(([, v]) => v !== undefined && v !== "").map(([k, v]) => [k, String(v)])))),
    // Messages, links and files in what this device holds (GET /api/search).
    search: (p: { q: string; filter?: string; before?: string; limit?: number }) =>
      get<T.SearchPage>(q("/api/search", Object.fromEntries(Object.entries(p).filter(([, v]) => v !== undefined && v !== "").map(([k, v]) => [k, String(v)])))),
    changeTopic: (what: "create" | "archive" | "delete" | "rename" | "done" | "reopen", c: T.TopicChange) => post<{ note: string }>("/api/topic/" + what, c),
    previewTopicOrganization: (d: TopicOrganizationRequest) => post<TopicOrganizationReview>("/api/topic/organization/preview", d),
    applyTopicOrganization: async (d: TopicOrganizationReview) => {const v=await post<T.Sent & {ID?:string;LID?:string;State?:string}>("/api/topic/organization/apply", d);return {...v,id:v.id||v.ID||"",lid:v.lid||v.LID,state:v.state||v.State||""};},
	undoTopicOrganization:(d:{conv:string;peer?:string;lid:string;author:string;id:string})=>post<T.Sent[]>("/api/topic/organization/undo",d),
    previewHistoryContribution: (d: HistoryContributionRequest) => post<HistoryContributionReview>("/api/history/contribution/preview", d),
    applyHistoryContribution: (d: HistoryContributionReview) => post<T.Sent>("/api/history/contribution/apply", d),
    previewTopicTransfer: (d: TopicTransferRequest) => post<TopicTransferReview>("/api/topic/transfer/preview", d),
    topicTransferPage: (d: {id: string; token: string; after?: number; audience_after?: number}) => post<TopicTransferPage>("/api/topic/transfer/page", d),
    applyTopicTransfer: (d: {id: string; token: string; cursor: number}) => post<TopicTransferReview>("/api/topic/transfer/apply", d),
    topicTransferStatus: (d: TopicTransferScope & {id?: string}) => post<TopicTransferReview | null>("/api/topic/transfer/status", d),
    cancelTopicTransfer: (d: {id: string; token: string}) => post<TopicTransferReview>("/api/topic/transfer/cancel", d),
    topicTransferLocation: (d: TopicTransferScope) => post<TopicTransferLocation | null>("/api/topic/transfer/location", d),

    // Files
    stage: (file: File) => host.stage(file),
    discard: (ids: string[]) => post<unknown>("/api/upload/discard", { ids }),
    file: (id: string, index: number, dir?: string) => host.file(id, index, dir),
    openImage: (id: string, index: number, dir: string) => post<unknown>("/api/file/open-image", { id, index, dir }),
    requestFile: (id: string, index: number) => post<unknown>("/api/file/request", { id, index }),
    fetchFile: (id: string, index: number, dir: string) => post<FileProgress>(q("/api/files/" + encodeURIComponent(id) + "/" + index + "/fetch", { dir }), {}),
    fileProgress: (id: string, index: number, dir: string, after: number) => get<FileProgress>(q("/api/files/" + encodeURIComponent(id) + "/" + index + "/progress", { dir, after: String(after) })),

    // Typing (ephemeral; never content)
    typing: (scope: T.TypingScope) => get<T.TypingView>(q("/api/typing", { conv: scope.conv || "", peer: scope.peer || "", thread: scope.thread || "" })),
    sendTyping: (scope: T.TypingScope, active: boolean) => post<T.TypingResult>("/api/typing", { scope, active }),
    typingPreferences: (p: T.TypingPreferences) => post<T.TypingPreferences>("/api/typing/preferences", p), // this device's own: share mine, show others

    // Me, my devices, my assistant
    createPerson: (label: string) => post<{ person: T.PersonView; note: string }>("/api/person", { label }),
    setPersonPicture: (png: string) => post<T.PersonView>("/api/person/picture", { png }),
    serviceRole: () => post<{ note: string }>("/api/device/service", {}),
    renamePerson: (label: string) => post<T.PersonView>("/api/person/label", { label }),
    deleteAccount: (person: string) => post<{ note: string; deleted: string[] }>("/api/person/delete", { person }),
    setBlocked: (person: string, blocked: boolean) => post<{ note: string; person: string; blocked: boolean }>("/api/person/block", { person, blocked }),
	googleAccess: () => get<T.GoogleAccess>("/api/google/access"),
	changeGoogleAccess: (c: T.GoogleAccessChange) => post<unknown>("/api/google/access", c),
    deviceLink: () => post<T.DeviceLink>("/api/device/link", {}),
    getApp: () => get<T.GetAppView>("/api/get-app"),
    decideDevice: (id: string, accept: boolean) => post<{ note: string }>("/api/device/decide", { id, accept }),
    removeDevice: (address: string) => post<{ note: string }>("/api/device/remove", { address }),
    responder: () => get<T.ResponderView>("/api/responder"),
    setResponder: (c: T.ResponderChange) => post<T.ResponderView & { note?: string }>("/api/responder", c),
    // Connecting coding sessions (hooks): read the tools, review a change, apply exactly that change.
    assistantSetup: (r?: T.AssistantSetupRequest) => (r ? post<T.AssistantSetupView>("/api/assistant-setup", r) : get<T.AssistantSetupView>("/api/assistant-setup")),
    // A folder on this computer and its subfolders, read-only: the folder browser (never a typed path).
    createFolder: (path: string, name: string) => post<T.FolderView>("/api/folders", { path, name }),
    folders: (path?: string) => get<FoldersView>(path ? q("/api/folders", { path }) : "/api/folders"),

    // Reminders and notifications
    remind: (id: string, due: Date, expected?: { revision: number; writer?: string }) => post<ReminderResult>("/api/remind", { id, due: Math.floor(due.getTime() / 1000), expected }), // unix seconds
    remindDone: (id: string, expected?: { revision: number; writer?: string }) => post<ReminderResult>("/api/remind/done", { id, expected }),
    remindCancel: (id: string, expected?: { revision: number; writer?: string }) => post<ReminderResult>("/api/remind/cancel", { id, expected }),
    notifyResolve: (chan: string) => get<{ conv?: string }>(q("/api/notify/resolve", { chan })), // a browser notification's channel
    notify: (what:"enable" | "disable" | "mute" | "allow" | "seen" | "preview", body: { conv?: string; person?: string; muted?: boolean; allowed?: boolean; ids?: string[]; preview?: "" | "full" | "sender" | "hidden" } = {}) => post<{ note: string }>("/api/notify/" + what, body),
    notificationSound: () => get<NotificationSound>("/api/notify/sound"),
    changeNotificationSound: (preview: boolean, body: T.NotificationSoundChange) =>
      post<NotificationSound>(preview ? "/api/notify/sound-preview" : "/api/notify/sound", body),

    // Teams and storage
    teams: () => get<T.TeamsView>("/api/teams"),
    changeTeam: (c: T.TeamChange) => post<T.TeamState>("/api/team", c),
    teamSnapshot: (teams: string[]) => post<T.TeamSnapshot>("/api/teams/snapshot", { teams }),
    storage: () => get<T.StorageSummary>("/api/storage"),
    changeStorageQuota: (quota_bytes: number) => post<T.StorageSummary>("/api/storage/quota", {quota_bytes, confirm: true}),
    storageCache: () => get<T.StorageCacheSelection>("/api/storage/cache"),
    clearStorageCache: (selection: T.StorageCacheFile[]) => post<T.StorageCacheResult>("/api/storage/cache", {selection, confirm: true}),
    retryStorageSend: (conv: string, id: string) => post<T.StorageSendRetried>("/api/storage/retry_send", {conv, id}),

    // The workspace's own name (its admin names it for everyone)
    workspace: () => get<T.WorkspaceInfoView>("/api/workspace"),
    renameWorkspaceForEveryone: (name: string) => post<T.WorkspaceInfoView>("/api/workspace/name", { name } satisfies T.WorkspaceNameChange),
  };
}

export type Api = ReturnType<typeof api>;

// requestFailed: the request got no HTTP answer at all (the fetch itself
// rejected). Browsers say only that, not why: a lost connection, or a
// browser refusing to queue more requests.
export function requestFailed(e: unknown): boolean {
  return e instanceof TypeError && /^(Failed to fetch|NetworkError when attempting to fetch resource\.?|Load failed|fetch failed)$/i.test(e.message);
}

// errorText is what a failed call says, for the person.
export function errorText(e: unknown): string {
  if (requestFailed(e))
    return "AgentNet is not reachable. Check the connection and try again.";
  if (e instanceof Error) return e.message || "Something went wrong.";
  return String(e || "Something went wrong.");
}
