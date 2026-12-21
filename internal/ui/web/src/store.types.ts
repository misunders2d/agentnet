// Store state types and pure comparison keys, extracted from store.ts so
// Store methods stay focused.
import type { T } from "./api";
import type { OpenContext } from "./host";
import type { ScheduleSave } from "./schedule-saves";
import type { MessageChange } from "./message-changes";
import type { TopicPreview } from "./topic-changes";
import type { InvitationSend } from "./invitation-sends";
import type { ReadVisit } from "./read-visit";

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

export interface PendingSendDraft {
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

export interface Toast { id: number; text: string; tone?: "ok" | "error"; subject?: "responder" | "agent-catalog" | `report:${string}` }
export interface MessageLanding {
  target: { id: string; context?: OpenContext; reminder?: NonNullable<Open> };
  opening?: boolean; // only while following a tap, never an automatic retry
  busy: boolean;
  error: string;
  legacyMiss?: boolean; // automatic retries check only the exact thread or a cached conversation
  deleted?: boolean; // target was confirmed deleted: a final answer, never looked up again
  final?: boolean; // asking again gives the same answer: no retry is offered
  back?: Pick<State, "tab" | "section">; // the Outbox list a reminder was opened from
  returned?: boolean; // that list is shown again: only the person's own retry leaves it
}

export type Tab = "chats" | "agents" | "oks" | "outbox" | "settings";

/** A conversation as last loaded: a DM or group, or a device thread (one topic). */
export type View = T.DMThread | T.Thread;
export type ConfirmedRead = { kind: "dm" | "thread"; id: string; seq: number; unread: number; group?: string; archived_unread?: number };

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

export interface PendingDismiss {
  token: number;
  seq: number;
  rows: string[];
  views: Record<string, { seq: number; message: string; offscreen?: boolean; reason?: string }>;
  saved?: boolean;
}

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
  verifying?: boolean;         // exact link or Review read in progress, no cached audience yet
  pending: Open;               // selected destination whose messages are still loading
  failedOpen?: Open;           // only this visit's rejected read can expose immediate retry
  goneOpen?: boolean;          // that read said this device has no such conversation: asking again changes nothing
  movedOpen?: string;          // or that its messages are part of this other chat now ("" for any other failure)
  views: Record<string, View>; // the last loaded view of recently opened conversations, by id
  dm: T.DMThread | null;
  thread: T.Thread | null;
  typing: T.TypingView | null;
  invitations: T.GroupInvitationView[];
  conn: Conn;
  retrying?: boolean;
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
  deletedReminders?: ReadonlyMap<string, string>; // exact message → original conversation (empty for device threads)
  blockPending: Record<string, { enabled: boolean }>; // person -> blocked, shown before the host confirms
  muteChanges: Record<string, { enabled: boolean }>; // conversation -> chosen mute, shown before the host confirms
  pictureChange?: { person: T.PersonView; seq: number; png: string; saved?: T.PersonView };
  personRename?: { request: { person: string; original: string; label: string }; saved?: T.PersonView; error?: string };
  serviceSaving?: boolean;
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
