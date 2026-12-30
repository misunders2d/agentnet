// Leaving Outbox and coming back, against the actual Comic Store: a held,
// failed or deleted destination never strands the pane, takes the screen back
// late, loses a draft or marks anything read.
import assert from 'node:assert/strict';
import model from './comic_model.mjs';
import { loadComicStore } from './comic_store_vm.mjs';

const a = 'a'.repeat(64), b = 'b'.repeat(64), c = 'c'.repeat(64), mid = 'd'.repeat(32), other = 'e'.repeat(32), agent = 'f'.repeat(32);
const tick = async () => { for (let i = 0; i < 3; i++) await new Promise(resolve => setImmediate(resolve)); };
const from = { from: 'owner/agent' };
function fixture() {
  const values = new Map(), calls = [], gates = new Map();
  const env = { document: { visibilityState: 'visible', hasFocus: () => true, addEventListener() {}, removeEventListener() {} },
    window: { addEventListener() {}, removeEventListener() {} },
    localStorage: { getItem: k => values.get(k) ?? null, setItem: (k, v) => values.set(k, v), removeItem: k => values.delete(k) },
    setTimeout: (fn, ms) => { const t = setTimeout(fn, ms); if (ms) t.unref(); return t; }, clearTimeout };
  const message = (id, extra = {}) => ({ id, dir: 'in', kind: 'message', body: 'Body ' + id[0], unread: true, ...extra });
  let listener, seq = 1;
  const f = { calls, message, views: new Map([a, b, c].map((id, i) => [id, { id, kind: 'dm', peer: { person: 'peer-' + id }, messages: [message(String(i).repeat(32))], agents: [], topics: [] }])), threads: new Map() };
  const host = { platform: 'daemon', workspace: { id: 'default', handle: '1'.repeat(32) }, listen: fn => { listener = fn; return () => {}; },
    async api(path, body) {
      calls.push({ path, body });
      const id = new URL(path, 'https://fixture.test').searchParams.get('id');
      const held = gates.get(id); if (held?.length) await held.shift();
      if (path.startsWith('/api/overview')) return { seq, version: 'test', me: { address: 'me/laptop' }, dms: [a, b, c].map(id => ({ id })), threads: [], people: [] };
      if (path.startsWith('/api/dm?')) { if (!f.views.has(id)) throw Error('Scope unavailable'); return structuredClone(f.views.get(id)); }
      if (path.startsWith('/api/thread?')) { if (!f.threads.has(id)) throw Error('No such thread'); return structuredClone(f.threads.get(id)); }
      if (path.startsWith('/api/agents')) return { agents: [] };
      if (path.startsWith('/api/typing')) return { entries: [] };
      return {};
    } };
  // hold queues one request for id; the returned function answers it.
  f.hold = (id, error) => { let done; const p = new Promise((resolve, reject) => { done = () => error ? reject(error instanceof Error ? error : Error(error)) : resolve(); }); p.catch(() => {}); (gates.get(id) || gates.set(id, []).get(id)).push(p); return done; };
  f.store = new (loadComicStore({ ...env, brand: { storage: 'agentnet.messenger' } }))(host);
  f.change = async () => { listener({ type: 'change', seq: ++seq }); await tick(); };
  f.reconnect = async () => { await f.store.recover([0]); await tick(); };
  f.reads = () => calls.filter(c => c.path === '/api/act' && c.body?.do === 'read' || /\/read/.test(c.path) && c.body).length;
  return f;
}
async function check(name, run) { const f = fixture(); await f.store.start(); try { await run(f, f.store); console.log('PASS ' + name); } finally { f.store.stop(); } }
const outbox = (s, section) => { const v = s.get(); assert.equal(v.tab, 'outbox'); assert.equal(v.section, section); };
const text = 'Newest unsent words';

await check('a held draft retires behind Outbox; its late answer only fills the cache', async (f, s) => {
  s.setDraft(a, { text }); s.showTab('outbox', 'drafts');
  const release = f.hold(a), opening = s.open({ kind: 'dm', id: a }); await tick();
  assert.equal(s.get().tab, 'chats'); assert.equal(s.get().open.id, a); assert.equal(s.draft(a).text, text);
  s.showTab('outbox', 'drafts');
  assert.equal(s.get().open, null, 'no stalled skeleton stays behind Outbox'); assert.equal(s.get().pending, null);
  s.setDraft(a, { text: text + '!' }); release(); await opening; await tick();
  outbox(s, 'drafts'); assert.equal(s.get().open, null, 'the late answer does not reopen the chat');
  assert.equal(f.reads(), 0, 'an unopened chat is not marked read');
  assert.equal(s.draft(a).text, text + '!', 'newer words survive the late answer');
  assert(s.get().views[a], 'the answer is kept for an instant reopen');
});
await check('a held draft asked for again reads afresh, not the stuck request', async (f, s) => {
  s.showTab('outbox', 'drafts'); const release = f.hold(a), first = s.open({ kind: 'dm', id: a }); await tick();
  s.showTab('outbox', 'drafts'); await s.open({ kind: 'dm', id: a });
  assert.equal(s.get().dm?.id, a); release(); await first; await tick(); assert.equal(s.get().dm?.id, a);
});
await check('a second draft wins over the first held one', async (f, s) => {
  s.showTab('outbox', 'drafts'); const release = f.hold(a), first = s.open({ kind: 'dm', id: a }); await tick();
  await s.open({ kind: 'dm', id: b }); release(); await first; await tick();
  assert.equal(s.get().open.id, b); assert.equal(s.get().dm.id, b);
});
await check('a failed chat is not kept behind Outbox; a loaded one is', async (f, s) => {
  f.views.delete(a); await s.open({ kind: 'dm', id: a }); assert.equal(s.get().failedOpen.id, a);
  s.showTab('outbox'); assert.equal(s.get().open, null); assert.equal(s.get().failedOpen, null);
  await s.open({ kind: 'dm', id: b }); s.showTab('outbox', 'reminders'); assert.equal(s.get().open.id, b);
});
await check('a confirmed missing conversation retires a prefetched editor but a temporary outage does not', async (f, s) => {
  const o = { kind: 'thread', id: agent };
  f.threads.set(agent, { id: agent, peer: from.from, messages: [f.message(agent)] });
  s.setDraft(agent, { text }); await s.prefetch(o);
  assert.equal(s.get().views[agent].id, agent);
  f.hold(agent, 'Offline')(); await s.open(o);
  assert.equal(s.get().thread.id, agent, 'offline keeps the last usable view');
  s.showTab('outbox', 'drafts');
  f.hold(agent, Object.assign(Error('Missing thread'), { status: 404 }))(); await s.open(o);
  assert.equal(s.get().thread?.id, undefined, 'the host no longer has this thread');
  assert.equal(s.get().views[agent], undefined); assert.equal(s.get().goneOpen, true);
  assert.equal(s.get().failedOpen, s.get().open); assert.equal(s.draft(agent).text, text);
});
await check('an older not-found cannot evict a newer chat', async (f, s) => {
  await s.open({ kind: 'dm', id: a });
  const o = s.get().open, release = f.hold(a, Object.assign(Error('Gone'), { status: 404 }));
  const first = s.loadOpen(o, true); await tick(); await s.loadOpen(o, true); release(); await first;
  assert.equal(s.get().dm.id, a); assert.equal(s.get().views[a].id, a); assert.equal(s.get().failedOpen, null);
  assert.equal(s.get().toasts.length, 0);
});
await check('a deleted reminder returns to its list and is final', async (f, s) => {
  f.views.get(b).messages.push(f.message(mid, { deleted: true, body: '' }));
  await s.open({ kind: 'dm', id: c }); const before = f.reads();
  s.showTab('outbox', 'reminders'); const release = f.hold(b), opening = s.openMessage(mid, { conv: b }, from); await tick();
  assert.equal(s.get().tab, 'chats'); assert.equal(s.get().open.id, b, 'the destination shows at once');
  release(); await opening;
  outbox(s, 'reminders'); assert.equal(s.get().open.id, c, 'the chat read before stays as it was');
  const landing = s.get().messageLanding;
  assert.equal(landing.error, 'That message was deleted.'); assert.equal(landing.deleted, true); assert.equal(landing.busy, false);
  const calls = f.calls.filter(c => c.path.includes(b)).length;
  await f.change(); await f.reconnect(); await s.retryMessageLanding(false, true);
  outbox(s, 'reminders'); assert.equal(f.calls.filter(c => c.path.includes(b)).length, calls, 'a deletion is never looked up again');
  assert.equal(f.reads(), before, 'nothing in the deleted message’s chat is marked read');
});
await check('a deletion already recorded here opens nothing', async (f, s) => {
  f.views.get(b).messages.push(f.message(mid, { deleted: true, body: '' })); await s.prefetch({ kind: 'dm', id: b });
  s.showTab('outbox', 'reminders'); const before = f.calls.length, tabs = [], stop = s.subscribe(() => tabs.push(s.get().tab));
  await s.openMessage(mid, { conv: b }, from); stop();
  assert(tabs.every(t => t === 'outbox'), 'the list never leaves'); assert.equal(f.calls.length, before);
  assert.equal(s.get().messageLanding.error, 'That message was deleted.');
});
await check('a deleted agent message returns too', async (f, s) => {
  f.threads.set(agent, { id: agent, peer: 'owner/agent', topic: { id: agent }, messages: [f.message(agent, { deleted: true })] });
  s.showTab('outbox', 'reminders'); await s.openMessage(agent, undefined, from);
  outbox(s, 'reminders'); assert.equal(s.get().messageLanding.deleted, true); assert.equal(s.get().open, null);
});
await check('a held chat never stays behind a deleted reminder', async (f, s) => {
  f.views.get(b).messages.push(f.message(mid, { deleted: true })); const release = f.hold(a), first = s.open({ kind: 'dm', id: a }); await tick();
  s.showTab('outbox', 'reminders'); await s.openMessage(mid, { conv: b }, from);
  outbox(s, 'reminders'); assert.equal(s.get().open, null); release(); await first; await tick();
  assert.equal(s.get().open, null); assert.equal(s.get().messageLanding.deleted, true);
});
await check('a reminder without words opens its message: no title is not a deletion', async (f, s) => {
  f.views.get(b).messages.push(f.message(mid, { body: '', attachments: [{ name: 'plan.pdf' }] }));
  s.showTab('outbox', 'reminders'); await s.openMessage(mid, { conv: b }, from);
  assert.equal(s.get().tab, 'chats'); assert.equal(s.get().open.focus, mid); assert.equal(s.get().messageLanding, null);
});
await check('a reminder that fails to load returns, and only an asked retry leaves', async (f, s) => {
  f.hold(b, 'Failed to fetch')(); f.views.get(b).messages.push(f.message(mid));
  s.showTab('outbox', 'reminders'); await s.openMessage(mid, { conv: b }, from);
  outbox(s, 'reminders'); assert.equal(s.get().messageLanding.error, 'Failed to fetch'); assert(!s.get().messageLanding.deleted);
  await f.change(); await f.reconnect(); outbox(s, 'reminders');
  await s.retryMessageLanding(false, true); assert.equal(s.get().open.focus, mid); assert.equal(s.get().messageLanding, null);
});
await check('a message its chat does not hold still shows that chat', async (f, s) => {
  s.showTab('outbox', 'reminders'); await s.openMessage(mid, { conv: b }, from);
  assert.equal(s.get().tab, 'chats'); assert.equal(s.get().open.id, b); assert.match(s.get().messageLanding.error, /not available in this chat/);
  f.views.get(b).messages.push(f.message(mid)); await f.change(); assert.equal(s.get().open.focus, mid, 'it opens once it arrives');
});
await check('leaving a held reminder cancels it; rapid taps keep the last', async (f, s) => {
  f.views.get(a).messages.push(f.message(other)); f.views.get(b).messages.push(f.message(mid));
  s.showTab('outbox', 'reminders'); const release = f.hold(b), first = s.openMessage(mid, { conv: b }, from), again = s.openMessage(mid, { conv: b }, from); await tick();
  const second = s.openMessage(other, { conv: a }, from); release(); await Promise.all([first, again, second]);
  assert.equal(s.get().open.focus, other);
  s.showTab('outbox', 'reminders'); s.set({ views: {} }); const late = f.hold(b), gone = s.openMessage(mid, { conv: b }, from); await tick();
  s.showTab('outbox', 'scheduled'); late(); await gone; await tick(); outbox(s, 'scheduled'); assert.equal(s.get().messageLanding, null);
});

// A recovered person's DMs are one chat: a read of an older one answers with
// the id they are all kept under now. That is not the chat that was asked for.
const moves = (f, from, to) => { const real = f.views.get(from); f.views.set(from, f.views.get(to)); return () => f.views.set(from, real); };
await check('a chat that is part of another now is never shown, kept or read as itself', async (f, s) => {
  moves(f, a, b); const files = [{ key: 'k', name: 'order.pdf', size: 3, type: '', file: {} }], before = f.reads();
  s.setDraft(a, { text, files }); s.showTab('outbox', 'drafts');
  await s.open({ kind: 'dm', id: a }); const o = s.get().open;
  assert(!f.calls.some(c => c.path === '/api/refresh' && c.body.id === a), 'no receipt refresh for a rejected destination');
  assert.equal(o.id, a, 'nobody is taken to the other chat'); assert.equal(s.get().dm, null); assert.equal(s.get().views[a], undefined);
  assert.equal(s.get().pending, null, 'not opening for ever'); assert.equal(s.get().failedOpen, o); assert.equal(s.get().movedOpen, b); assert.equal(s.get().toasts.length, 0);
  await s.retryOpen(o); assert.equal(s.get().movedOpen, b); await f.change(); assert.equal(s.get().toasts.length, 0); assert.equal(s.get().views[a], undefined);
  s.showTab('outbox', 'drafts'); assert.equal(s.get().open, null, 'nothing unloaded stays behind Outbox');
  assert.equal(await s.prefetch({ kind: 'dm', id: a }), null); assert.equal(s.get().views[a], undefined, 'a prefetch does not remember it either');
  await s.open({ kind: 'dm', id: a }); assert.equal(s.get().movedOpen, b, 'an open after the prefetch says the same');
  assert.equal(s.draft(a).text, text); assert.equal(s.draft(a).files[0].name, 'order.pdf'); assert.equal(s.draft(b).text, '', 'the draft is not retargeted');
  assert.equal(f.reads(), before, 'nothing in either chat is marked read');
  await s.open({ kind: 'dm', id: s.get().movedOpen }); assert.equal(s.get().dm.id, b); assert.equal(s.draft(b).text, ''); assert.equal(s.draft(a).text, text);
});
await check('a reminder of a moved chat opens only in the listed chat that holds that message', async (f, s) => {
  f.views.get(b).messages.push(f.message(mid)); moves(f, a, b);
  s.showTab('outbox', 'reminders'); await s.openMessage(mid, { conv: a }, from);
  assert.equal(s.get().tab, 'chats'); assert.equal(s.get().open.id, b); assert.equal(s.get().open.focus, mid); assert.equal(s.get().dm.id, b); assert.equal(s.get().messageLanding, null); assert.equal(s.get().views[a], undefined);
  // Not in it, or not in the chat list: a final answer in the list it came from.
  const final = async id => { s.showTab('outbox', 'reminders'); const before = f.reads(); await s.openMessage(id, { conv: a }, from); outbox(s, 'reminders');
    const landing = s.get().messageLanding; assert.match(landing.error, /part of another chat now/); assert.equal(landing.final, true); assert.equal(landing.busy, false); assert.equal(f.reads(), before); s.dismissMessageLanding(); };
  await final(other);
  s.set({ overview: { ...s.get().overview, dms: s.get().overview.dms.filter(d => d.id !== b) } }); await final(mid);
});
await check('a chat that becomes part of another while it is open closes its composer', async (f, s) => {
  await s.open({ kind: 'dm', id: a }); s.setDraft(a, { text }); assert.equal(s.get().dm.id, a);
  const back = moves(f, a, b); await f.reconnect(); assert.equal(s.get().dm, null); assert.equal(s.get().views[a], undefined); assert.equal(s.get().movedOpen, b); assert.equal(s.draft(a).text, text);
  back(); await f.reconnect(); assert.equal(s.get().dm?.id, a, 'its own answer opens it again'); assert.equal(s.draft(a).text, text);
});
await check('a late answer about another chat changes nothing', async (f, s) => {
  const back = moves(f, a, b), late = f.hold(a), first = s.open({ kind: 'dm', id: a }); await tick();
  // The held call answers with what the host says when released: keep that the other chat.
  const real = f.views.get(a); await s.open({ kind: 'dm', id: c }); late(); await first; await tick(); assert(real);
  assert.equal(s.get().open.id, c); assert.equal(s.get().dm.id, c); assert.equal(s.get().views[a], undefined); assert.equal(s.get().toasts.length, 0);
  // Retried and answered properly before the first answer comes.
  const slow = f.hold(a), second = s.open({ kind: 'dm', id: a }); await tick(); const o = s.get().open;
  back(); await s.retryOpen(o); assert.equal(s.get().dm.id, a);
  f.views.set(a, f.views.get(b)); slow(); await second; await tick();
  assert.equal(s.get().dm.id, a, 'the newer answer stays'); assert.equal(s.get().views[a].id, a);
});
await check('a stale success cannot reopen a draft after a newer response moved its chat', async (f, s) => {
  await s.open({ kind: 'dm', id: a }); s.setDraft(a, { text });
  const o = s.get().open, release = f.hold(a), first = s.loadOpen(o, true); await tick();
  const back = moves(f, a, b); await s.loadOpen(o, true);
  assert.equal(s.get().movedOpen, b); assert.equal(s.get().dm, null);
  // Now the original request returns the view that was valid when it started.
  back(); release(); await first; await tick();
  assert.equal(s.get().dm, null); assert.equal(s.get().views[a], undefined);
  assert.equal(s.get().movedOpen, b); assert.equal(s.draft(a).text, text);
});
await check('a reply sent to a device still opens its own thread', async (f, s) => {
  f.threads.set(agent, { id: agent, peer: 'owner/agent', topic: { id: other }, messages: [f.message(agent)] });
  await s.open({ kind: 'thread', id: agent }); assert.equal(s.get().thread.id, agent);
  // The browser host names the thread by its first message.
  f.threads.set(mid, { id: other, peer: 'owner/agent', topic: { id: other }, messages: [f.message(other), f.message(mid)] });
  s.showTab('outbox', 'reminders'); await s.openMessage(mid, undefined, from); assert.equal(s.get().thread.id, other); assert.equal(s.get().messageLanding, null);
  await s.open({ kind: 'thread', id: mid }); assert.equal(s.get().thread.id, other); assert.equal(s.get().failedOpen, null);
  assert(f.calls.some(c => c.path === '/api/refresh' && c.body.id === mid), 'a reply still refreshes its own thread receipts');
});
await check('the slow retry of a failed reminder starts a fresh read and retires the old one', async (f, s) => {
  s.showTab('outbox', 'reminders'); f.hold(b, 'Failed to fetch')();
  await s.openMessage(mid, { conv: b }, from); outbox(s, 'reminders');
  const release = f.hold(b, 'Late failure'), first = s.retryMessageLanding(false, true); await tick();
  assert.equal(s.get().open?.id, b); assert(s.get().messageLanding.busy);
  f.views.get(b).messages.push(f.message(mid)); await s.retryOpen(s.get().open);
  assert.equal(s.get().open?.focus, mid); assert.equal(s.get().messageLanding, null);
  release(); await first; assert.equal(s.get().open?.focus, mid); assert.equal(s.get().messageLanding, null);
});
await check('a moved target marked final does not read again on queued or later pushes', async (f, s) => {
  moves(f, a, b); const release = f.hold(a), first = s.openMessage(mid, { conv: a }); await tick();
  const again = s.retryMessageLanding(true); release(); await first; await again;
  assert.equal(s.get().messageLanding.final, true); await f.change(); await f.reconnect();
  assert.equal(f.calls.filter(c => c.path.startsWith('/api/dm?id=' + a)).length, 1);
});
await check('a deleted device reply stays deleted after Dismiss without scanning DMs', async (f, s) => {
  f.threads.set(mid, { id: other, peer: 'owner/agent', topic: { id: other }, messages: [f.message(other), f.message(mid, {deleted:true})] });
  s.showTab('outbox','reminders'); await s.openMessage(mid, undefined, from);
  assert.equal(s.get().messageLanding.deleted, true); assert.equal(f.calls.filter(c => c.path.startsWith('/api/dm?')).length, 0);
  s.dismissMessageLanding(); const before = f.calls.length; await s.openMessage(mid, undefined, from);
  outbox(s, 'reminders'); assert.equal(f.calls.length, before); assert(s.get().messageLanding.deleted);
});
await check('a deleted logical message in a recovered DM stays final only for that destination', async (f, s) => {
  moves(f, a, b); f.views.get(b).messages.push(f.message(other, {lid:mid, deleted:true}));
  s.showTab('outbox','reminders'); await s.openMessage(mid, {conv:a}, from);
  assert(s.get().messageLanding.deleted); s.dismissMessageLanding(); const before = f.calls.length;
  await s.openMessage(mid, {conv:a}, from); outbox(s,'reminders'); assert.equal(f.calls.length, before);
  f.views.get(c).messages.push(f.message(mid)); await s.openMessage(mid, {conv:c}, from); assert.equal(s.get().dm.id, c);
});
await check('an older refusal cannot replace newer missing and moved answers', async (f, s) => {
  for (const missing of [true,false]) {
    s.close(); const release = f.hold(a, 'Stale network error'), first = s.open({kind:'dm',id:a}); await tick();
    if (missing) f.hold(a, Object.assign(Error('Gone'),{status:404}))(); else moves(f, a, b);
    await s.loadOpen(s.get().open, true);
    const terminal = () => assert.equal(missing ? s.get().goneOpen : s.get().movedOpen, missing || b);
    terminal(); release(); await first; await tick(); terminal(); assert.equal(s.get().toasts.length,0);
  }
});
await check('a missing prefetched chat still answers the open that joined it', async (f, s) => {
  const release = f.hold(a, Object.assign(Error('Gone'),{status:404})), o = {kind:'dm',id:a};
  const first = s.prefetch(o), second = s.open(o); await tick(); release(); await Promise.all([first,second]);
  assert(s.get().goneOpen); assert.equal(s.get().pending, null); assert.equal(s.get().failedOpen?.id,a);
});

await check('only non-frozen unambiguous deleted originals disable reminder links', async (f) => {
  const removed = f.message(other,{lid:mid,deleted:true});
  assert(model.deletedIn({messages:[removed]}).has(mid));
  for(const extra of [f.message(mid),f.message(agent,{lid:mid})]) {
    const known=model.deletedIn({messages:[removed,extra]});
    assert(known.has(other));assert(!known.has(mid));
  }
  assert.equal(model.deletedIn({messages:[removed],frozen:'Unavailable'}),undefined);
});
