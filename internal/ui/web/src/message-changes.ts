// Presentation only. Signed messages and their execution input stay untouched.
// Like Telegram Web A's edit/deletion flow (f67a408), show local intent before
// waiting for I/O. A newer authoritative revision always wins over that intent.
import type { T } from "./api";

export type Message = T.DMMessage | T.Message;
export interface MessageChange {
  action: "edit" | "delete";
  control: T.ControlAction;
  view: string;
  original: string;
  status: "pending" | "saved" | "failed";
  error?: string;
}
export const messageChangeKey = (c: T.ControlAction) => JSON.stringify([c.conv || "", c.id, c.dir]);
// An ordinary outgoing chat message keeps its lid while its id changes from
// the local send id to the stored id (_local -> queued_send -> outbox). Its
// pending edit/deletion, open editor and pictures follow that identity.
export const logicalID = (m: Message) => (m.dir === "out" && (m as T.DMMessage).lid) || m.id;
// Fields a sending row and its stored row may present differently (an absent
// revision, unedited text) normalize, so a change made while it was sending
// still applies to the stored row.
export const messageVersion = (m: Message) => JSON.stringify([logicalID(m), m.dir, m.from, m.body, m.revision || 0, !!m.edited, m.edited ? m.text || "" : "", !!m.deleted]);
export const messageMatches = (m: Message, c: T.ControlAction) => m.dir === c.dir && (m.id === c.id || m.dir === "out" && !!(m as T.DMMessage).lid && (m as T.DMMessage).lid === c.id);
export const changeConfirmed = (m: Message, p: MessageChange) => p.action === "delete" ? !!m.deleted : !!m.edited && m.text === p.control.text;

export function presentMessage(m: Message, p: MessageChange): Message & { _change?: MessageChange } {
  if (changeConfirmed(m, p)) return m;
  if (p.status === "failed") return { ...m, _change: p };
  if (messageVersion(m) !== p.original) return m;
  return { ...m, ...(p.action === "delete" ? { deleted: true } : { edited: true, text: p.control.text }), _change: p };
}
