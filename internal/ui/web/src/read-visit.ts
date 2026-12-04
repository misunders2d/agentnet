// The open conversation's read visit: host-free transitions on one record
// the store owns (store.ts readAcknowledged). Identity is the fence: a late
// viewport report or read acknowledgement holding a superseded record, Set or
// ReadVisit changes nothing current, so these mutate in place or replace
// exactly as the store always did. The store keeps every host call
// (api.markRead), the optimistic overlays and publishing. No imports: this
// file never depends on store.ts or api.ts (TestNodeReadVisitImportsNoStoreOrAPI).

// One ephemeral entry, never a second unread source. Its identity fences late
// viewport callbacks; the first unread is frozen before any acknowledgement.
export interface ReadVisit { readonly scope: string; readonly firstUnread?: string }

// The fields of a conversation row a read visit looks at.
export interface ReadRow { id: string; unread?: boolean; dir?: string; topic?: string; attention?: { rev: number; writer: string } }

export interface ReadVisitState<E> {
  id: string;                    // the scope ids/visible/visit belong to; "" before one is shown
  ids: Set<string>;              // read keys acknowledged in this scope
  entry: Map<string, string>;    // id → read key when this entry's view loaded
  entering: E | null;            // the open still waiting for its first fresh load
  visit: ReadVisit | null;
  visible: Map<string, string>;  // id → read key the viewport last reported
  explicit: boolean;             // a deliberate entry: a loaded view or an open
}

// A row's read identity: an attention row is read per generation.
export function readKey(m: ReadRow): string {
  return m.attention ? JSON.stringify([m.id, m.attention.rev, m.attention.writer]) : m.id;
}

export function readScope(kind: string, id: string, topic: string, fresh: boolean): string { return JSON.stringify([kind, id, topic, fresh]); }

// One DM topic's rows; a fresh (new) topic shows Main flow's untopiced rows.
export function topicRows<R extends ReadRow>(rows: readonly R[], topic: string, fresh: boolean): R[] {
  return rows.filter(m => (m.topic || "") === (fresh ? "" : topic));
}

const keys = (rows?: readonly ReadRow[] | null) => new Map((rows || []).map(m => [m.id, readKey(m)]));

// A new visit. A superseded visit's in-flight work keeps only its own record.
export function newVisit<E>(view?: { messages?: readonly ReadRow[] | null }, entering: E | null = null): ReadVisitState<E> {
  return { id: "", ids: new Set<string>(), entering, explicit: !!view || !!entering, visit: null, visible: new Map<string, string>(), entry: keys(view?.messages) };
}

// The entry's first committed fresh load arms deliberate reads.
export function armEntry<E>(s: ReadVisitState<E>, rows?: readonly ReadRow[] | null) {
  s.entry = keys(rows);
  s.entering = null;
}

// Shows scope: another scope starts with fresh acknowledgements (a new ids
// Set, so an older scope's late success lands in its own), and the first
// unread among rows() is frozen once the entry has loaded.
export function enterScope<E, R extends ReadRow>(s: ReadVisitState<E>, scope: string, rows: () => readonly R[], canMark: (m: R) => boolean): ReadVisit | null {
  if (s.id !== scope) {
    if (s.id !== "") s.entry = new Map<string, string>();
    s.id = scope; s.ids = new Set<string>(); s.visible.clear(); s.visit = null;
  }
  if (!s.visit && !s.entering) s.visit = { scope, firstUnread: rows().find(m => m.unread && canMark(m))?.id };
  return s.visit;
}

// A topic change while the entry still loads: the pending full-conversation
// load also contains the new topic. Clears in place.
export function clearScope<E>(s: ReadVisitState<E>) {
  s.id = ""; s.ids.clear(); s.entry.clear(); s.visit = null; s.visible.clear();
}

// shown, when it is this record's current visit of scope.
export function shownVisit<E>(s: ReadVisitState<E>, shown: ReadVisit | null, scope: string): ReadVisit | null {
  return shown && shown === s.visit && shown.scope === scope ? shown : null;
}

// The viewport's rows for visit; a stale visit's report changes nothing.
export function reportVisible<E>(s: ReadVisitState<E>, shown: ReadVisit | null, visit: ReadVisit, rows: readonly ReadRow[]): boolean {
  if (visit !== shown || visit !== s.visit) return false;
  s.visible = keys(rows);
  return true;
}

// The rows to acknowledge now: unread (or, in a device thread, sent) rows the
// viewport shows exactly as they are, not being read or already acknowledged.
// An attention generation counts only as present at entry, or as arrived after
// a deliberate entry. Forgets acknowledgements of rows no longer in rows; a
// failed read is never acknowledged, so its row is offered again.
export function readable<E, R extends ReadRow>(s: ReadVisitState<E>, rows: readonly R[], thread: boolean, reading: ReadonlySet<string>, canMark: (m: R) => boolean): R[] {
  const present = new Set(rows.flatMap(m => [m.id, readKey(m)]));
  for (const id of s.ids) if (!present.has(id)) s.ids.delete(id);
  return rows.filter(m => canMark(m) && (m.unread || thread && m.dir === "out") && s.visible.get(m.id) === readKey(m) &&
    (!m.attention || s.explicit && !s.entry.has(m.id) || s.entry.get(m.id) === readKey(m)) &&
    !reading.has(readKey(m)) && !s.ids.has(readKey(m)));
}
