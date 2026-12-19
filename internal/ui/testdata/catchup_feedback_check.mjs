import { Engine, openIDB } from '../static/engine.mjs';
import * as wire from '../static/wire.mjs';

const check = (ok, message) => { if (!ok) throw Error(message); };
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const name = 'catchup-feedback-' + wire.newID();
const store = await openIDB(name);
const engine = new Engine({ store, base: 'https://isolated.invalid', fetch: async () => { throw Error('unexpected relay request'); } });
try {
  const keys = await wire.newKeys(), peerKeys = await wire.newKeys();
  const address = 'fixture/browser', from = 'fixture/sender';
  const pub = await wire.publicEntry(keys, address), peer = await wire.publicEntry(peerKeys, from);
  const fp = await wire.fingerprint(pub), peerFP = await wire.fingerprint(peer);
  Object.assign(engine, { keys, address, fp });
  await store.write([
    { s: 'kv', k: 'identity', v: { keys, address, fingerprint: fp } },
    { s: 'pins', k: from, v: { address: from, fingerprint: peerFP, json: wire.marshalPublic(peer) } },
  ]);

  const seal = (body, ts, id = wire.newID()) => wire.seal({ id, from, to: address, ts, kind: 'message', body }, peerKeys, pub);
  const liveID = wire.newID();
  const live = await seal('live during reconnect', 200, liveID);
  const backlog = await Promise.all(Array.from({ length: 42 }, (_, i) => seal('older ' + i, 100 - i)));
  const updates = [];
  let submittedAt, liveVisibleAt;
  engine.listen(() => {
    updates.push(performance.now());
    if (submittedAt && !liveVisibleAt) {
      engine.api('/api/thread?id=' + liveID).then(view => {
        if (view.messages?.some(m => m.id === liveID)) liveVisibleAt ??= performance.now();
      }).catch(() => {});
    }
  });

  const start = performance.now();
  for (let i = 0; i < backlog.length; i++) {
    const wait = start + i * 85 - performance.now();
    if (wait > 0) await pause(wait);
    if (i === 15) {
      submittedAt = performance.now();
      await engine.dispatch('message', live);
      check((await store.get('receipts', liveID))?.state === 'delivered', 'live admission and receipt must already be durable');
    }
    await engine.dispatch('message', backlog[i]);
  }
  await pause(300);
  const latency = Math.round(liveVisibleAt - submittedAt);
  check(latency < 1100, 'live message in refreshed thread after ' + latency + ' ms, ' + updates.length + ' change events');
  check(updates.length < backlog.length / 2, 'catch-up calls for a batched refresh, got ' + updates.length);
  check((await store.all('inbox')).length === backlog.length + 1, 'all messages survive the burst');
  window.catchupFeedbackResult = { ok: true, latency, updates: updates.length, backlog: backlog.length };
} finally {
  await engine.close();
  store.close();
}
