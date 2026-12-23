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
  content?: string;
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
// The exact copy of client.SafeName, from wire.mjs, which a skin bundle cannot
// import; early-actions.test.mjs keeps the two the same.
const utf8 = new TextEncoder();
const windowsReserved = new Set(["CON", "PRN", "AUX", "NUL", ...[1, 2, 3, 4, 5, 6, 7, 8, 9].flatMap((n) => ["COM" + n, "LPT" + n])]);
const unsafeNameChar = /[\p{Cc}\p{Cf}]/u;
export function safeName(name: string): string {
  let s = [...String(name)].map((c) => { const cp = c.codePointAt(0); return (unsafeNameChar.test(c) && cp !== 0x200c && cp !== 0x200d) || '/\\:*?"<>|'.includes(c) ? "_" : c; }).join("");
  s = s.replace(/^[ .]+|[ .]+$/g, "");
  if (!s) return "attachment";
  if (windowsReserved.has(s.split(".")[0].toUpperCase())) s = "_" + s;
  const dot = s.lastIndexOf(".");
  let stem = s, ext = "";
  if (dot > 0 && utf8.encode(s.slice(dot)).length <= 32) [stem, ext] = [s.slice(0, dot), s.slice(dot)];
  const extBytes = utf8.encode(ext).length;
  while (utf8.encode(stem).length + extBytes > 200) stem = [...stem].slice(0, -1).join("");
  return stem + ext;
}
// contentVersion: what the message says, whatever its stage of sending. A person
// can edit at every stage, so going out (_local -> queued_send -> stored) keeps
// it, and only an edit or deletion moves it. The queue's revision is left out:
// it also counts send attempts. File names compare as storing cleans them:
// twice, as cutting a long name can leave an end that the next cleaning trims.
export const contentVersion = (m: Message) => JSON.stringify([
  logicalID(m), m.dir, m.from, m.body, m.revision || 0, m.revision_key || "", !!m.edited, m.edited ? m.text || "" : "", !!m.deleted,
  messageFiles(m).map((f) => [safeName(safeName(f.name)), f.size]),
]);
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
  if (p.content ? contentVersion(m) !== p.content : messageVersion(m) !== p.original) return m;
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
