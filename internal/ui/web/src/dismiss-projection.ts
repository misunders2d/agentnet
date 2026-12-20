// Pure presentation helpers for optimistic "Mark as handled" (resolve)
// dismissals. Authoritative snapshots stay untouched; newer synced evidence
// (higher seq or changed row/message key) always supersedes pending intent.
import type { T } from "./api";
import type { PendingDismiss, State, View } from "./store.types";

export const dismissMessageKey = (m: T.DMMessage | T.Message): string =>
  JSON.stringify([
    m.id,
    m.dir,
    m.from,
    m.target,
    "pid" in m ? m.pid : undefined,
    m.state,
    m.detail,
    "job_detail" in m ? m.job_detail : undefined,
    m.exec,
    m.continuation,
    m.attention,
    m.actions,
    m.deleted,
  ]);

function dmHasPendingID(dm: T.DMThread, id: string): boolean {
  if (dm.main_topic?.pending_ids?.includes(id)) return true;
  return !!dm.topics?.some((t) => t.pending_ids?.includes(id));
}

function actionableOffscreenRow(
  o: T.Overview | null,
  conv: string,
  id: string,
): T.ConvItem | undefined {
  return (o?.needs_you || []).find(
    (r) =>
      r.conv === conv &&
      r.id === id &&
      !r.decide_on &&
      !r.stale &&
      !!r.actions?.includes("resolve"),
  );
}

/** Capture the exact overview rows and loaded/offscreen view references that
 *  this resolve action is dismissing at click time. */
export function captureDismiss(
  id: string,
  o: T.Overview | null,
  views: State["views"],
): Omit<PendingDismiss, "token"> {
  const rows = [
    ...(o?.needs_you || []),
    ...(o?.held || []),
    ...(o?.review || []),
  ]
    .filter((r) => r.id === id)
    .map((r) => JSON.stringify(r));
  const capturedViews: PendingDismiss["views"] = {};
  for (const [key, v] of Object.entries(views)) {
    const m = v.messages?.find(
      (msg) => msg.id === id && msg.actions?.includes("resolve"),
    );
    if (m) {
      capturedViews[key] = { seq: v.seq || 0, message: dismissMessageKey(m) };
      continue;
    }
    if ("older" in v && v.older && dmHasPendingID(v, id)) {
      const row = actionableOffscreenRow(o, key, id);
      if (row) {
        capturedViews[key] = {
          seq: v.seq || 0,
          message: JSON.stringify(row),
          offscreen: true,
          reason: row.reason,
        };
      }
    }
  }
  return { seq: o?.seq || 0, rows, views: capturedViews };
}

/** Project optimistic dismissals onto overview lists and conversation counts. */
export function projectDismissedOverview(
  o: T.Overview,
  dismissPending: State["dismissPending"],
): T.Overview {
  const hidden = new Set(
    Object.values(dismissPending)
      .filter((p) => o.seq <= p.seq)
      .flatMap((p) => p.rows),
  );
  const needs = (o.needs_you || []).filter((r) => !hidden.has(JSON.stringify(r)));
  const held = (o.held || []).filter((r) => !hidden.has(JSON.stringify(r)));
  const review = (o.review || []).filter((r) => {
    const row = JSON.stringify(r);
    // A device admin notice is one immutable event. An unrelated overview
    // revision cannot supersede dismissal of that exact notice.
    return !hidden.has(row) && !(r.reason === "device_admin" &&
      dismissPending[r.id]?.rows.includes(row));
  });
  if (
    needs.length === (o.needs_you || []).length &&
    held.length === (o.held || []).length &&
    review.length === (o.review || []).length
  ) {
    return o;
  }
  const closedNeeds = (o.needs_you || []).filter((r) =>
    hidden.has(JSON.stringify(r)),
  );
  const closedHeld = (o.held || []).filter((r) =>
    hidden.has(JSON.stringify(r)),
  );
  const closedReview = (o.review || []).filter(
    (r) => !r.notice && hidden.has(JSON.stringify(r)),
  );
  const summary = (t: T.ThreadSummary): T.ThreadSummary => {
    const n = closedReview.filter(
      (r) =>
        r.id === t.id ||
        Object.values(dismissPending).some(
          (p) => p.views[t.id] && p.rows.includes(JSON.stringify(r)),
        ),
    ).length;
    return n ? { ...t, review: Math.max(0, t.review - n) } : t;
  };
  return {
    ...o,
    needs_you: needs,
    held,
    review,
    // Resolving a decision never marks a chat read or completes reminders.
    dms:
      o.dms?.map((d) => {
        const n = closedNeeds.filter(
          (r) => r.conv === d.id && !r.decide_on,
        ).length;
        const h = closedHeld.filter(
          (r) => r.conv === d.id && !r.decide_on,
        ).length;
        return n || h
          ? {
              ...d,
              decide: Math.max(0, d.decide - n),
              held: Math.max(0, d.held - h),
            }
          : d;
      }) || null,
    threads: o.threads?.map(summary) || null,
    topics: o.topics?.map((t) => {
      const latest = summary(t.latest);
      return latest === t.latest ? t : { ...t, latest };
    }),
  };
}

interface MatchedDismiss {
  id: string;
  topic?: string;
  reviewDrop: boolean;
}

function offscreenMatchAllowed(
  id: string,
  viewId: string,
  p: PendingDismiss,
  captured: PendingDismiss["views"][string],
  rawOverview: T.Overview | null,
): boolean {
  const rawRow = (rawOverview?.needs_you || []).find(
    (r) => r.conv === viewId && r.id === id,
  );
  if (!rawOverview || (rawOverview.seq || 0) <= p.seq) {
    return !!rawRow && JSON.stringify(rawRow) === captured.message;
  }
  // Newer overview arrived: if it still reports this item needing attention,
  // newer synced evidence wins over our older pending dismissal.
  return !rawRow;
}

function adjustTopicSummary(
  t: T.ThreadSummary,
  hits: MatchedDismiss[],
): T.ThreadSummary {
  if (!hits.length) return t;
  const ids = new Set(hits.map((h) => h.id));
  const reviewDrop = hits.filter((h) => h.reviewDrop).length;
  const nextReview = Math.max(0, (t.review || 0) - reviewDrop);
  const reviewChanged = reviewDrop > 0 && nextReview !== (t.review || 0);
  const pendingIDs = t.pending_ids?.filter((id) => !ids.has(id));
  const pendingChanged =
    !!t.pending_ids && pendingIDs!.length !== t.pending_ids.length;
  if (!reviewChanged && !pendingChanged) return t;
  return {
    ...t,
    ...(reviewChanged ? { review: nextReview } : {}),
    ...(pendingChanged
      ? {
          pending_ids: pendingIDs,
          pending: pendingIDs!.length > 0,
          ...(pendingIDs!.length === 0 ? { waiting: false, unconfirmed: 0 } : {}),
        }
      : {}),
  };
}

function messageCountsAsReview(
  m: T.DMMessage | T.Message,
  isThread: boolean,
): boolean {
  const st = m.dir === "in" ? m.state : m.exec?.state;
  if (st === "needs_human" || st === "held") return true;
  if (!isThread) return false;
  return (
    st === "awaiting" ||
    (st === "interrupted" && (m.kind === "question" || m.kind === "task"))
  );
}

/** Project optimistic dismissals onto loaded DM/thread topic summaries,
 *  handling both loaded messages and offscreen dm.older messages backed by
 *  overview.needs_you. */
export function projectDismissedViews(
  views: State["views"],
  rawOverview: T.Overview | null,
  dismissPending: State["dismissPending"],
): State["views"] {
  let next: State["views"] | null = null;
  for (const [viewId, view] of Object.entries(views)) {
    if (!view) continue;
    const isDM = "topics" in view || "main_topic" in view;
    const loadedHits: MatchedDismiss[] = [];
    const offscreenHits: MatchedDismiss[] = [];
    for (const [id, p] of Object.entries(dismissPending)) {
      const captured = p.views[viewId];
      if (!captured || (view.seq || 0) > captured.seq) continue;
      if (captured.offscreen) {
        if (
          isDM &&
          (view as T.DMThread).older &&
          offscreenMatchAllowed(id, viewId, p, captured, rawOverview)
        ) {
          offscreenHits.push({
            id,
            reviewDrop: captured.reason === "agent_needs_human",
          });
        }
        continue;
      }
      const m = view.messages?.find((x) => x.id === id);
      if (m && dismissMessageKey(m) === captured.message) {
        loadedHits.push({
          id,
          topic: "topic" in m ? m.topic || "" : "",
          reviewDrop: messageCountsAsReview(m, !isDM),
        });
      }
    }
    if (!loadedHits.length && !offscreenHits.length) continue;
    if (isDM) {
      const dm = view as T.DMThread;
      let changed = false;
      const topics = dm.topics?.map((t) => {
        const hits = [
          ...loadedHits.filter((h) => h.topic === t.id),
          ...offscreenHits.filter((h) => t.pending_ids?.includes(h.id)),
        ];
        const updated = adjustTopicSummary(t, hits);
        if (updated !== t) changed = true;
        return updated;
      });
      const mainHits = [
        ...loadedHits.filter((h) => !h.topic),
        ...offscreenHits.filter((h) =>
          dm.main_topic?.pending_ids?.includes(h.id),
        ),
      ];
      const mainTopic = dm.main_topic
        ? adjustTopicSummary(dm.main_topic, mainHits)
        : dm.main_topic;
      if (mainTopic !== dm.main_topic) changed = true;
      if (changed) {
        next ??= { ...views };
        next[viewId] = {
          ...dm,
          ...(topics ? { topics } : {}),
          ...(mainTopic ? { main_topic: mainTopic } : {}),
        };
      }
    } else if ("topic" in view && view.topic) {
      const th = view as T.Thread;
      const topic = adjustTopicSummary(th.topic!, loadedHits);
      if (topic !== th.topic) {
        next ??= { ...views };
        next[viewId] = { ...th, topic };
      }
    }
  }
  return next || views;
}

export function pendingDismissFor(
  m: T.DMMessage | T.Message,
  view: View | null | undefined,
  dismissPending: State["dismissPending"],
): PendingDismiss | undefined {
  const p = dismissPending[m.id];
  const captured = view && p?.views[view.id];
  return captured &&
    !captured.offscreen &&
    (view?.seq || 0) <= captured.seq &&
    captured.message === dismissMessageKey(m)
    ? p
    : undefined;
}

export function pendingDismissOffscreenFor(
  item: T.ConvItem,
  view: View | null | undefined,
  rawOverview: T.Overview | null,
  dismissPending: State["dismissPending"],
): PendingDismiss | undefined {
  if (!item.id || !view) return undefined;
  const p = dismissPending[item.id];
  const captured = p?.views[view.id];
  if (!captured?.offscreen || (view.seq || 0) > captured.seq) return undefined;
  return offscreenMatchAllowed(item.id, view.id, p, captured, rawOverview)
    ? p
    : undefined;
}

export function pruneDismissPending(
  current: State["dismissPending"],
  overview: T.Overview | null,
  views: State["views"],
): State["dismissPending"] {
  let pending: State["dismissPending"] | null = null;
  for (const [id, p] of Object.entries(current)) {
    if (!p.saved) continue;
    const now = captureDismiss(id, overview, views);
    const oldOverview =
      (now.seq <= p.seq && now.rows.some((r) => p.rows.includes(r))) ||
      overview?.review?.some((r) => r.reason === "device_admin" &&
        r.id === id && p.rows.includes(JSON.stringify(r)));
    const oldView =
      Object.entries(now.views).some(
        ([key, v]) =>
          p.views[key] &&
          v.seq <= p.views[key].seq &&
          v.message === p.views[key].message &&
          !!v.offscreen === !!p.views[key].offscreen,
      ) ||
      Object.entries(p.views).some(([key, prev]) => {
        if (!prev.offscreen) return false;
        const v = views[key];
        return (
          !!v &&
          "older" in v &&
          !!v.older &&
          (v.seq || 0) <= prev.seq &&
          dmHasPendingID(v, id) &&
          offscreenMatchAllowed(id, key, p, prev, overview)
        );
      });
    if (!oldOverview && !oldView) {
      pending ??= { ...current };
      delete pending[id];
    }
  }
  return pending || current;
}
