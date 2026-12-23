// Presentation only. Signed messages and their execution input stay untouched.
// Like Telegram Web A's edit/deletion flow (f67a408), show local intent before
// waiting for I/O. A newer authoritative revision always wins over that intent.
import type { T } from "./api";
import type { EditSubmission, OptimisticEditFiles } from "./edit-attachments";

export type Message = T.DMMessage | T.Message;
export interface MessageChange {
  action: "edit" | "delete";
  control: T.ControlAction;
  view: string;
  original: string;
  status: "pending" | "saved" | "failed";
  error?: string;
  token?: number;
  baseRev?: number;
  baseRevisionKey?: string;
  baseQueuedRev?: number;
  fromLocalSend?: boolean;
  ackFetchSeq?: number;
  hasFileChanges?: boolean;
  edit?: EditSubmission;
  optimisticFiles?: OptimisticEditFiles;
}
export const messageChangeKey = (c: T.ControlAction) => JSON.stringify([c.conv || "", c.id, c.dir]);
// An ordinary outgoing chat message keeps its lid while its id changes from
// the local send id to the stored id (_local -> queued_send -> outbox). Its
// pending edit/deletion, open editor and pictures follow that identity.
export const logicalID = (m: Message) => (m.dir === "out" && (m as T.DMMessage).lid) || m.id;
export const queuedRev = (m: Message): number => ("queued_send" in m && m.queued_send ? m.queued_send.rev : -1);
const messageFiles = (m: Message): T.FileView[] => ("files" in m && !("attachments" in m) ? m.files || [] : (m as T.DMMessage).attachments || []);
// Fields a sending row and its stored row may present differently (an absent
// revision, unedited text) normalize, so a change made while it was sending
// still applies to the stored row.
export const messageVersion = (m: Message) => JSON.stringify([
  logicalID(m), m.dir, m.from, m.body, m.revision || 0, m.revision_key || "", !!m.edited, m.edited ? m.text || "" : "", !!m.deleted,
  queuedRev(m),
  messageFiles(m).map((f) => [f.name, f.size]),
]);
// changedSince: whether the message is another one than a person began to edit
// at that version. Going out (_local -> queued_send -> stored) is not a change:
// a message can be edited at every stage. Only while it stays queued does its
// queue revision tell another edit. File names do not count, since storing may
// clean one ("10:30.png"); a file edit always moves a revision.
export const changedSince = (m: Message, version: string): boolean => {
  const now = JSON.parse(messageVersion(m)), then = JSON.parse(version), queued = 9, files = 10;
  if (now[queued] >= 0 && then[queued] >= 0 && now[queued] !== then[queued]) return true;
  for (const v of [now, then]) { v[queued] = 0; v[files] = v[files].map((f: [string, number]) => f[1]); }
  return JSON.stringify(now) !== JSON.stringify(then);
};
export const messageMatches = (m: Message, c: T.ControlAction) => m.dir === c.dir && (m.id === c.id || m.dir === "out" && !!(m as T.DMMessage).lid && (m as T.DMMessage).lid === c.id);

function expectedFilesMatch(m: Message, opt?: OptimisticEditFiles): boolean {
  if (!opt) return false;
  const actual = messageFiles(m);
  return actual.length === opt.expectedFiles.length &&
    actual.every((f, i) => f.name === opt.expectedFiles[i].name && f.size === opt.expectedFiles[i].size);
}

export function changeConfirmed(m: Message, p: MessageChange): boolean {
  if (p.action === "delete") return !!m.deleted;
  const wantText = p.control.text || "";
  if (p.hasFileChanges) {
    // Never confirm a pending or failed file edit without call acknowledgement:
    // another device's same-text (or same-name/same-size) revision cannot prove
    // our file replacement landed, and must never erase a failed draft.
    if (p.status !== "saved") return false;
    if (messageVersion(m) === p.original) return false;
    if (!expectedFilesMatch(m, p.optimisticFiles)) return false;
    if (m.edited) {
      if (p.baseRevisionKey && m.revision_key && m.revision_key === p.baseRevisionKey) return false;
      return (m.text || "") === wantText && (m.revision || 0) > (p.baseRev ?? 0);
    }
    const q = queuedRev(m), baseQ = p.baseQueuedRev ?? -1;
    const queuedAdvanced = baseQ >= 0 ? (q > baseQ || q === -1) : false;
    return (p.baseRev ?? 0) === 0 && (m.body || "") === wantText && queuedAdvanced;
  }
  if (!m.edited || (m.text || "") !== wantText) return false;
  if (p.baseRev !== undefined && m.revision !== undefined && (m.revision || 0) <= p.baseRev) return false;
  if (p.baseRevisionKey && m.revision_key && m.revision_key === p.baseRevisionKey) return false;
  return true;
}

export function canRetireMessageChange(m: Message, p: MessageChange, fetchSeq: number): boolean {
  if (p.status === "pending") return false;
  if (p.hasFileChanges) {
    if (p.status !== "saved") return false;
    if (fetchSeq <= (p.ackFetchSeq ?? -1)) return false;
    if (changeConfirmed(m, p)) return true;
    if (messageVersion(m) !== p.original) return true;
    return !!p.fromLocalSend && !(m as { _local?: boolean })._local;
  }
  return changeConfirmed(m, p) || (p.status === "saved" && messageVersion(m) !== p.original);
}

export function presentMessage(m: Message, p: MessageChange): Message & { _change?: MessageChange; _files?: (Blob | undefined)[]; _fileSourceIndex?: (number | undefined)[] } {
  if (changeConfirmed(m, p)) return m;
  if (p.status === "failed") return { ...m, _change: p };
  if (changedSince(m, p.original)) return m;
  if (p.action === "delete") return { ...m, deleted: true, _change: p };
  const opt = p.optimisticFiles;
  return {
    ...m,
    edited: true,
    text: p.control.text,
    ...(opt?.attachments ? { attachments: opt.attachments } : {}),
    ...(opt?.files ? { files: opt.files } : {}),
    ...(opt ? { _files: opt.blobs, _fileSourceIndex: opt.sourceIndex } : {}),
    _change: p,
  };
}
