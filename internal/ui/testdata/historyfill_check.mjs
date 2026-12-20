// MEL-942 browser sender parity: with on-demand pages (ha2), own-device
// catch-up fills every chat to its first window (wire.HistoryPageEntries
// newest rows) in rank order after the first small pass and before the
// ordinary newest-to-oldest walk. Synthetic relay; real seals, ledger and
// archive parts. Run: node testdata/historyfill_check.mjs
import * as wire from '../static/wire.mjs';
import { Engine } from '../static/engine.mjs';
import { world, assert } from './human_engine_check.mjs';

const fullCaps = [wire.CapEnv2, wire.CapPerson, wire.CapAgentIdentity, wire.CapExternalParticipation, wire.CapHumanParticipation, wire.CapConversationAudience, wire.CapRootSync, wire.CapReadSync, wire.CapOwnSyncV2, wire.CapOwnSyncV3, wire.CapControl];
let checks = 0;
const check = (x, m) => { assert.ok(x, m); checks++; };

// Three DMs, rows each, the chat with index k newest at minute i; c2 is
// most recently active, so it ranks first and c0 last.
async function setup(rows, archive = true) {
  const w = await world(), a = w.alice, peers = [w.bob, w.carol, w.mallory], convs = [w.conv];
  for (const p of peers.slice(1)) convs.push(await a.newDM(p.address));
  const base = 1790000000123 - rows * 60000, ops = [];
  let n = 0;
  for (let i = 0; i < rows; i++) for (let k = 0; k < convs.length; k++) {
    const id = 'f' + (++n).toString(16).padStart(31, '0');
    ops.push({ s: 'inbox', k: id, v: { id, conv: convs[k], lid: id, from: peers[k].address, fp: peers[k].fp, kind: 'message', sub: '', body: 'c' + k + ' #' + i, at: base + i * 60000 + k * 1000, read: true } });
  }
  for (let i = 0; i < ops.length; i += 500) await a.store.write(ops.slice(i, i + 500));
  const phone = await w.sibling(a, 'alice/phone', true);
  await w.caps(phone, archive ? [...fullCaps, wire.CapHistoryArchive] : fullCaps);
  const feats = a.features.bind(a); a.features = async (...x) => [...new Set([...(await feats(...x)), 'env3'])];
  if (a.historyRun) await a.historyRun;
  const dev = a.me.devices.find(d => d.address === phone.address);
  await a.store.write([{ s: 'kv', k: 'history', v: { [dev.address]: { device: dev.address, fingerprint: dev.fingerprint, pos: null, done: 0, total: convs.length, state: 'running' } } }]);
  const newest = new Map(), all = await a.store.all('inbox');
  for (const c of convs) newest.set(c, all.filter(r => r.conv === c).sort((x, y) => y.at - x.at).map(r => r.id));
  return { w, a, dev, convs, newest, total: rows * convs.length };
}
const job = async (e, dev) => (await e.store.get('kv', 'history'))[dev.address];
const step = async (e, dev) => e.historyCatchupStep(dev, await job(e, dev));
// Staged copies for dev in production order, with their source ids.
async function produced(e, dev) {
  const rows = (await e.store.all('outbox')).filter(r => r.to === dev.address && r.sub === 'history');
  rows.sort((x, y) => (x.send_order ?? 0) - (y.send_order ?? 0) || x.id.localeCompare(y.id));
  return rows.map(r => ({ conv: r.conv, src: wire.parseHistory(r.body).id, fresh: !!r.fresh_live }));
}
async function exact(e, dev, total, label) {
  const copies = await produced(e, dev), ledger = (await e.store.prefix('kv', 'history-copy/' + dev.fingerprint + '/')).length;
  check(copies.length === total && new Set(copies.map(c => c.src)).size === total, label + ': every original copied exactly once (' + copies.length + ' copies, ' + new Set(copies.map(c => c.src)).size + ' originals of ' + total + ')');
  check(ledger === total, label + ': one ledger entry per original (' + ledger + ')');
}
// Per-message copies hold the page window until delivered; idealize that.
async function deliver(e, dev) {
  const sent = (await e.store.all('outbox')).filter(r => r.to === dev.address && r.sub === 'history' && r.state === 'queued');
  if (sent.length) await e.store.write(sent.map(r => ({ s: 'outbox', k: r.id, v: { ...r, state: 'delivered' } })));
}
async function finish(e, dev, seen = () => {}) {
  for (let i = 0; i < 400; i++) { const more = await step(e, dev); seen(await job(e, dev)); await deliver(e, dev); if (!more && !(await job(e, dev)).catchup?.stage?.match(/recent|backfill/)) return; }
  throw Error('catch-up did not finish');
}
// When newest k rows of chat conv are all among the first copies produced.
const reach = (copies, newest, conv, k) => {
  const want = new Set(newest.get(conv).slice(0, k));
  for (let i = 0; i < copies.length; i++) { want.delete(copies[i].src); if (!want.size) return i + 1; }
  return Infinity;
};

// 1. End to end through packed and accepted parts, the shipped window (200).
// Base: the last-ranked chat's newest 200 were delivered at copy 800 of 900.
{
  const { a, dev, convs, newest, total } = await setup(300);
  const got = new Map(convs.map(c => [c, 0])), hit = new Map(), parts = [];
  let delivered = 0, idle = 0;
  const settle = async () => { for (let i = 0; i < 64; i++) { const act = [a.historyRun, a.archiveRun, a.outboxPass, a.syncOutboxPass].filter(Boolean); if (!act.length) return; await Promise.all(act); } };
  for (let s = 0; s < 200 && idle < 4; s++) {
    a.runHistory().catch(e => { throw e; });
    await settle();
    a.connected = true; await a.archives().wake(); await settle(); a.connected = false;
    let progressed = false;
    for (const part of (await a.store.prefix('kv', 'history-archive/out/')).sort((x, y) => x.order - y.order)) {
      if (part.to !== dev.address || !['prepared', 'published'].includes(part.state)) continue;
      const d = await a.store.get('outbox', part.id);
      if (!d) continue;
      progressed = true;
      const kids = await Promise.all(part.children.map(id => a.store.get('outbox', id)));
      await a.store.write([{ s: 'outbox', k: d.id, v: { ...d, state: 'delivered' } }]);
      await a.archives().receipt({ ...d, state: 'delivered' });
      parts.push({ conv: part.page?.conv || '', n: kids.length, convs: new Set(kids.map(r => r.conv)).size });
      for (const r of kids) {
        delivered++;
        const src = wire.parseHistory(r.body).id;
        if (newest.get(r.conv).slice(0, 200).includes(src)) { const v = got.get(r.conv) + 1; got.set(r.conv, v); if (v === 200) hit.set(r.conv, delivered); }
      }
    }
    idle = progressed ? 0 : idle + 1;
  }
  await settle();
  check(delivered === total, 'every staged copy delivered in parts (' + delivered + ')');
  check(parts.every(p => p.conv && p.convs === 1 && p.n <= wire.HistoryPageEntries), 'every part is one chat page of at most HistoryPageEntries rows');
  const at = convs.map(c => hit.get(c) ?? Infinity), slowest = Math.max(...at);
  check(slowest <= 600, 'every chat has its newest 200 delivered by copy 600 of ' + total + ' (c0,c1,c2 at ' + at.join(',') + ')');
  await exact(a, dev, total, 'archive end to end');
  console.log('parts:', parts.map(p => 'c' + convs.indexOf(p.conv) + ':' + p.n).join(' '), '; newest 200 delivered at', at.join(','));
}

// 2. Directly paced steps, window lowered to 100 as tests lower it: the fill
// is saved in progress, resumes after a restart on a fresh Engine on the same
// store, keeps the live tail first, and never adds a duplicate.
{
  const { a, dev, convs, newest, total } = await setup(150);
  a.historyPageEntries = 100;
  let mid;
  for (let i = 0; i < 100 && !mid; i++) {
    await step(a, dev);
    const p = (await job(a, dev)).catchup;
    if (p.stage === 'recent' && p.window != null && p.rank === 1 && p.older) mid = p;
  }
  check(mid && mid.window === 50, 'mid-fill progress keeps its remaining window on the existing cursor (' + JSON.stringify(mid && { rank: mid.rank, window: mid.window }) + ')');
  const before = await produced(a, dev);
  check(reach(before, newest, convs[2], 100) <= 200, 'first-ranked chat filled to its window right after the first pass');
  // A live arrival during the fill goes first in the next step.
  const live = { id: 'f' + 'e'.repeat(31), conv: convs[0], lid: 'f' + 'e'.repeat(31), from: 'mallory/desk', fp: (await a.store.get('pins', 'mallory/desk')).fingerprint, kind: 'message', sub: '', body: 'live', at: 1790000000123 + 5000, read: true };
  await a.store.write([{ s: 'inbox', k: live.id, v: live }]);
  const restarted = new Engine({ store: a.store, base: a.base, fetch: a.fetch, now: a.now });
  for (const k of ['keys', 'address', 'pub', 'fp', 'me', 'roster', 'connected', 'features', 'supports', 'ctlSupport', 'historyPageEntries']) restarted[k] = a[k];
  await step(restarted, dev);
  const afterLive = await produced(restarted, dev);
  check(afterLive.slice(before.length).some(c => c.src === live.id && c.fresh), 'a live arrival mid-fill is copied in the very next step');
  const p = (await job(restarted, dev)).catchup;
  check(p.stage === 'recent' && p.rank === 2 && p.window === 100 && !p.older, 'restarted engine resumes the saved fill cursor and finishes that chat\'s window');
  await finish(restarted, dev);
  const copies = await produced(restarted, dev), order = copies.filter(c => !c.fresh);
  check(reach(order, newest, convs[1], 100) <= 250 && reach(order, newest, convs[0], 100) <= 300, 'every chat reaches its window before any chat goes below it (second at ' + reach(order, newest, convs[1], 100) + ', last at ' + reach(order, newest, convs[0], 100) + ' of ' + total + ')');
  await exact(restarted, dev, total + 1, 'restart mid-fill');
}

// 3. Progress an older reader wrote (no window on a mid-fill cursor), a job
// mid-way in the ordinary walk, and a job from before ranking all complete
// with nothing dropped or doubled.
for (const [label, edit, at] of [
  ['mid-fill cursor without window', p => { delete p.window; }, p => p.stage === 'recent' && p.window != null && p.rank === 1 && p.older],
  ['saved before ranking', p => { delete p.window; delete p.convs; delete p.rank; p.older = null; }, p => p.stage === 'recent' && p.window != null && p.rank === 1 && p.older],
  ['ordinary walk saved by a release without the fill', () => {}, p => p.stage === 'backfill' && p.rank === 1 && p.older],
]) {
  const { a, dev, total } = await setup(150);
  a.historyPageEntries = 100;
  const helper = a.archives(), onDemand = helper.onDemand;
  if (label.startsWith('ordinary')) helper.onDemand = async () => false; // as before this change
  let reached = false;
  for (let i = 0; i < 100 && !reached; i++) {
    await step(a, dev);
    reached = !!at((await job(a, dev)).catchup);
  }
  check(reached, label + ': progress reached the saved cursor under test');
  helper.onDemand = onDemand;
  const book = await a.store.get('kv', 'history'), j = book[dev.address];
  edit(j.catchup);
  await a.store.write([{ s: 'kv', k: 'history', v: book }]);
  let windows = false;
  await finish(a, dev, j => { windows ||= j.catchup?.stage === 'backfill' && j.catchup.window != null; });
  check(!windows, label + ': the ordinary walk never carries a window');
  await exact(a, dev, total, label);
}

// 4. Without on-demand pages the order is the ordinary one: no fill.
{
  const { a, dev, convs, newest, total } = await setup(150, false);
  a.historyPageEntries = 100;
  let windows = false;
  await finish(a, dev, j => { windows ||= j.catchup?.window != null; });
  check(!windows, 'per-message catch-up (no ha2) never starts a fill');
  const copies = await produced(a, dev);
  check(reach(copies, newest, convs[2], 150) === 250, 'per-message catch-up walks the first-ranked chat to its end after the first pass');
  await exact(a, dev, total, 'no ha2');
}
// A partial first page per chat already covered the list. Do not read
// them all a third time just to find that each page is complete.
{
  const { a, dev, total } = await setup(3);
  let windows = false;
  await finish(a, dev, j => { windows ||= j.catchup?.window != null; });
  check(!windows, 'short chats need no extra pass');
  await exact(a, dev, total, 'short chats');
}
console.log('historyfill_check: ' + checks + ' checks passed');
process.exit(0);
