// UI-only send previews. Durable messages and all authority remain the host's.
const ledgers = new WeakMap();
const ledgerKey = Symbol.for("agentnet.ui.pendingSends");
export function sendID() {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), b => b.toString(16).padStart(2, '0')).join('');
}
// One composer gesture, with independent request rows and actions. Only explicit
// signed grouping from the same exact author is eligible. Legacy, changed or
// inconsistent rows stay fully visible; matching text never creates a group.
export function groupedSends(messages) {
  const buckets = new Map(), keys = new Map();
  for (const m of messages) {
    if (!/^[a-f0-9]{32}$/.test(m.send_group || '') || !m.send_group_author) continue;
    const key = JSON.stringify([m.send_group_author, m.send_group, m.topic || '']);
    if (!buckets.has(key)) buckets.set(key, []);
    buckets.get(key).push(m); keys.set(m, key);
  }
  const eligible = m => ['question','task'].includes(m.kind) && m.origin === 'ui' && m.pid && !m.agent_id && !m.event && !m.excerpt_pid && !m.deleted && !m.edited && !m.proposal;
  const content = m => JSON.stringify([m.kind, m.body || '', m.quote || '', (m.attachments || m.files || []).map(f => [f.name, f.size])]);
  for (const [key, rows] of buckets) {
    if (rows.length < 2 || !rows.every(eligible) || rows.some(m => content(m) !== content(rows[0])) || new Set(rows.map(m => m.pid)).size !== rows.length) buckets.delete(key);
  }
  const out = [], emitted = new Set();
  for (const m of messages) {
    const key = keys.get(m), rows = buckets.get(key);
    if (!rows) { out.push({m, compact:false}); continue; }
    if (emitted.has(key)) continue;
    emitted.add(key);
    rows.forEach((m, i) => out.push({m, compact:i > 0}));
  }
  return out;
}
export function pendingSends(host, changed = () => {}, restoreDraft, captureQueuedDraft, releaseDraft) {
  const state = host.workspaces?.state?.(host.workspace.id);
  // Package-local copies share previews through the public membership state.
  let shared = state ? state[ledgerKey] : ledgers.get(host);
  if (!shared) {
    shared = {ledger: new Map(), changed};
    if (state) state[ledgerKey] = shared; else ledgers.set(host, shared);
  }
  shared.changed = changed; // the currently mounted renderer owns notifications
  shared.restoreDraft = restoreDraft;
  shared.captureQueuedDraft = captureQueuedDraft;
  shared.releaseDraft = releaseDraft;
  const ledger = shared.ledger, notify = () => shared.changed?.();
  // A pushed queued_send retires the preview, not its original owned draft.
  // Keep recovery until cancellation is confirmed or actual storage wins.
  const drafts = shared.drafts ||= new Map();
  // The person's Retry or Discard on a message the host keeps: shown at once,
  // undone if the host refuses, cleared when its own state shows the change.
  const actions = shared.actions ||= new Map();
  const act = async (kind, m, key) => {
    // After process restart the host still owns this pending row, but the
    // renderer's original capture is gone. Capture only eligible local text,
    // before the async cancel; the usual revision/scope/store fences apply.
    // A row held here is stopped even before the host's refreshed row arrives.
    const prior = actions.get(m.id), stopped = m.queued_send.state === 'needs_review' || prior?.kind === 'hold' && prior.detail !== undefined;
    if (prior?.kind === 'hold' && prior.detail === undefined) return; // one hold at a time; its receipt decides
    // A read-only window (host.savedReadOnly: no one-window lock in a native shell) saves no
    // draft: it sends nothing again and discards no original it could not put
    // back. Cancel holds instead, as for an original whose files are gone.
    const readOnly = host.savedReadOnly === true;
    if (readOnly && (kind === 'retry' || stopped)) throw new Error('This message can’t be retried or discarded in this window: drafts are read-only here. It stays as it is.');
    if (kind === 'discard' && !stopped && !readOnly) {
      const prior = drafts.get(m.id)?.value;
      const value = shared.captureQueuedDraft?.(key, m, prior);
      if (value && value !== prior) drafts.set(m.id, {key, value});
    }
    // An original whose files this page can no longer put back (a restart ended
    // its File objects) is held, not cancelled: sending stops and the host keeps
    // the message with its files; nothing returns to the draft.
    const draft = drafts.get(m.id), hold = kind === 'discard' && !stopped && (readOnly || draft?.key === key && !!draft.value?.hold);
    const action = {kind: hold ? 'hold' : kind, rev: m.queued_send.rev, key};
    actions.set(m.id, action);
    notify();
    let result;
    try { result = await host.api('/api/schedule/' + (kind === 'retry' ? 'retry_send' : hold ? 'hold_send' : 'discard_send'), {id: m.id}); }
    catch (e) { if (actions.get(m.id) === action) actions.delete(m.id); notify(); throw e; }
    if (hold) {
      // Only the exact held receipt keeps it shown stopped; anything else shows the host's own state.
      // A receipt for an action already retired by newer host state changes nothing.
      if (actions.get(m.id) !== action) { notify(); return result; }
      if (!(result?.id === m.id && result.state === 'needs_review')) actions.delete(m.id);
      else action.detail = typeof result.detail === 'string' ? result.detail : ''; // the host's own words, until its row arrives
      notify();
      return result;
    }
    // The exact cancelled-ID receipt comes from the host's atomic cancel/store
    // race. A note, lost answer or a stored/custody projection proves no cancel.
    if (kind === 'discard' && result?.id === m.id && result.state === 'cancelled') {
      const discarded = stopped;
      if (discarded || draft?.key === key && drafts.get(m.id) === draft && shared.restoreDraft?.(key, draft.value)) {
        drafts.delete(m.id); shared.releaseDraft?.(m.id, key);
      }
    }
    return result;
  };
  const queuedRow = (m, key) => {
    const action = actions.get(m.id), holding = action?.kind === 'hold' && action.detail === undefined;
    const stopped = (m.queued_send.state === 'needs_review' || action?.kind === 'hold' && !holding) && action?.kind !== 'retry';
    const waiting = !stopped && !action && m.queued_send.state === 'pending' && m.detail;
    // A read-only window (see act) offers no Retry or Discard on a stopped message and says so.
    const readOnly = host.savedReadOnly === true, kept = readOnly && stopped;
    return {...m, _local: true, _failed: stopped, delivery: stopped ? 'failed' : 'queued', state_text: holding ? 'Stopping…' : kept ? 'Stopped and kept. Drafts are read-only in this window, so it can’t be retried or discarded here.' : stopped ? (action?.kind === 'hold' && m.queued_send.state !== 'needs_review' ? action.detail || 'Stopped.' : m.detail || 'Not sent.') : waiting || 'Sending…',
      _retry: kept ? undefined : () => act('retry', m, key), _discard: holding || kept ? undefined : () => act('discard', m, key), _diagnostic: m.queued_send.diagnostic,
      // The host's own controls (edit/delete) on an ordinary row still sending;
      // a stopped or stopping row offers only Retry/Discard. React waits for storage.
      can: stopped || action ? [] : early(m, m.can || []), actions: [], copies: [], reactions: []};
  };
  const when = m => { const t = Date.parse(m.at); return Number.isNaN(t) ? Infinity : t; };
  // early: what an ordinary outgoing chat message offers before it is stored
  // (Telegram Web A edits/deletes a sending message at once). Never an ask,
  // answer, follow-up, grouped target or device-thread row; never React.
  const ordinary = m => m.dir === 'out' && !!m.lid && m.kind === 'message' && !m.pid && !m.send_group && !m._ask && !m.deleted && !m.excerpt_pid && !m._failed;
  // A host-owned queued row offers exactly the edit/delete its host projects.
  const early = (m, host) => !ordinary(m) ? [] : host === undefined ? ['edit', 'delete', 'reply'] : [...(host || []).filter(c => c === 'edit' || c === 'delete'), 'reply'];
  // settled: resolves once this send is stored (finish, or its stored row
  // merged), rejects once it failed or was withdrawn unsent (fail/remove).
  const settle = x => { if (!x.settle) { let resolve, reject; const p = new Promise((res, rej) => { resolve = res; reject = rej; }); p.catch(() => {}); x.settle = {p, resolve, reject}; } return x.settle; };
  const rows = key => [...ledger.values()].filter(x => x.key === key);
  return {
    begin(key, message, retry, draft) {
      const m = { ...message, _local: true, _retry: retry, state: 'queued', delivery: 'queued', state_text: 'Sending…', actions: [], copies: [], reactions: [] };
      m.can = early(m);
      // Each send waits for those before it to be stored, so their order holds;
      // a slow ask (_ask) holds back only a later ask of the same agent.
      const before = rows(key).filter(x => !x.m._ask || m._ask && x.m.pid === m.pid).map(x => x.stored);
      let saved; const stored = new Promise(resolve => { saved = resolve; });
      if (draft) drafts.set(m.id, {key, value: draft});
      ledger.set(m.id, {key, m, ready: Promise.all(before), stored, saved}); notify(); return m.id;
    },
    settled(id) { const x = ledger.get(id); return x ? settle(x).p : Promise.resolve(); },
    // intend: an edit or deletion made while this send is still being
    // prepared (its files staging) rides with it: the composer applies it
    // before submitting (submit), so the original never goes first. False
    // once submitted, finished or failed: the change then follows settled.
    intend(id, change) {
      const x = ledger.get(id);
      if (!x || x.submitted || x.done || x.failed) return false;
      x.amend?.(change);
      x.intent = {action: change.action, text: change.text}; return true;
    },
    // A journaled phone message may still be waiting for an earlier send.
    // Make edits durable until the actual native submission starts.
    waiting(id, amend) {
      const x = ledger.get(id);
      if (!x || x.submitted || x.done || x.failed) return;
      x.amend = amend;
      return x.intent;
    },
    // submit: the composer is about to submit this send; returns the change
    // it must apply first. An edit becomes the row's own words at once.
    submit(id) {
      const x = ledger.get(id); if (!x) return undefined;
      x.submitted = true; x.amend = undefined;
      const intent = x.intent;
      if (intent?.action === 'edit' && typeof intent.text === 'string') { x.m = { ...x.m, body: intent.text }; notify(); }
      return intent;
    },
    // withdraw: a send that will never be stored (deleted before it was
    // submitted, or its queued copy cancelled by the host) leaves at once
    // with its original draft; settled rejects as withdrawn.
    withdraw(...ids) {
      const wanted = new Set(ids.filter(Boolean));
      if (!wanted.size) return;
      for (const [id, x] of ledger) {
        if (!wanted.has(id) && !wanted.has(x.m.id) && !(x.m.lid && wanted.has(x.m.lid))) continue;
        x.saved(); if (!x.done) { const e = new Error('Withdrawn.'); e.withdrawn = true; settle(x).reject(e); }
        ledger.delete(id); wanted.add(id);
      }
      for (const [id, draft] of drafts) if (wanted.has(id)) { drafts.delete(id); shared.releaseDraft?.(id, draft.key); }
      notify();
    },
    has: id => ledger.has(id),
    move(id, key) { const x = ledger.get(id); if (x) { x.key = key; notify(); } },
    ready: id => ledger.get(id)?.ready || Promise.resolve(),
    finish(id, result) {
      if (result && ['custody', 'delivered'].includes(result.state) && (result.id === id || result.lid === id)) {
        const draft = drafts.get(id); if (draft) shared.releaseDraft?.(id, draft.key); drafts.delete(id);
      }
      const x = ledger.get(id); if (!x) return;
      x.saved(); x.done = true; settle(x).resolve(result);
      const state = result?.state || 'queued';
      x.m = { ...x.m, id: result?.id || id, lid: result?.lid || x.m.lid, state, delivery: state,
        state_text: ['custody','delivered'].includes(state) ? (state === 'custody' ? 'On your server' : 'Delivered') : result?.detail || 'Sending…' };
      notify();
    },
    fail(id, reason, unsure) {
      const x = ledger.get(id); if (!x) return false;
      x.saved(); x.failed = true; settle(x).reject(new Error(reason));
      x.m = { ...x.m, can: [], state: 'failed', delivery: 'failed', state_text: (unsure ? 'Not confirmed: ' : 'Not sent: ') + reason, _failed: true,
        _discard: () => { ledger.get(id)?.saved(); ledger.delete(id); drafts.delete(id); shared.releaseDraft?.(id, x.key); notify(); } };
      notify(); return true;
    },
    remove(id) { const x = ledger.get(id); if (x) { x.saved(); if (!x.done) settle(x).reject(new Error('Not sent.')); } ledger.delete(id); notify(); },
    rememberDraft(id, key, value) { if (!drafts.has(id)) drafts.set(id, {key, value}); },
    // unsent: a send begun here and not yet stored, or failed and kept with
    // its Retry. Its draft was cleared as it began: a reload would lose it.
    unsent: () => [...ledger.values()].some(x => !x.done),
    dispose() { if (shared.changed === changed) shared.changed = null; },
    merge(key, messages = []) {
      const actual = messages.some(m => m._local && !m.queued_send) ? messages.filter(m => !m._local || m.queued_send) : messages;
      for (const [id, draft] of drafts) if (draft.key === key && actual.some(m => m.dir === 'out' && !m.queued_send && (m.id === id || m.lid === id))) { drafts.delete(id); shared.releaseDraft?.(id, key); }
      for (const [id, x] of ledger) if (x.key === key && actual.some(m => m.dir === 'out' && (m.id === x.m.id || (m.lid && m.lid === x.m.lid)))) { x.saved(); settle(x).resolve(); ledger.delete(id); }
      for (const [id, action] of actions) {
        if (action.key !== key) continue;
        const row = actual.find(m => m.id === id && m.queued_send);
        if (!row || action.kind === 'retry' && row.queued_send.rev !== action.rev ||
          action.kind === 'hold' && (row.queued_send.state === 'needs_review' || row.queued_send.rev !== action.rev)) actions.delete(id);
      }
      const shown = actual.some(m => m.queued_send) ? actual.filter(m => !m.queued_send || actions.get(m.id)?.kind !== 'discard').map(m => m.queued_send ? queuedRow(m, key) : m) : actual;
      const pending = rows(key);
      if (!pending.length) return shown;
      // A yet-unsent message keeps the place it took, and a failed one keeps it
      // too: later arrivals go below it (TDLib 4c6377aa, MessagesManager.cpp:
      // get_next_yet_unsent_message_id, fail_send_message).
      const out = [...shown];
      for (const {m} of pending) { let i = out.length; while (i > 0 && when(out[i - 1]) > when(m)) i--; out.splice(i, 0, m); }
      return out;
    },
  };
}
