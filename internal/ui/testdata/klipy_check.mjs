// Mocked unit & security verification for internal/ui/static/klipy.mjs (MEL-951).
// Runs in Node without network traffic or real keys.
import assert from 'node:assert/strict';
import test from 'node:test';
import { createKlipy } from '../static/klipy.mjs';

const MOCK_KEY = 'klipy_mock_live_9876543210';

const WEBP_BYTES = new Uint8Array([
  0x52, 0x49, 0x46, 0x46, 0x1a, 0x00, 0x00, 0x00,
  0x57, 0x45, 0x50, 0x50, // wait -> WEBP is 0x57 0x45 0x42 0x50
]);
WEBP_BYTES[10] = 0x42; // 'B' -> RIFF....WEBP

const GIF_BYTES = new Uint8Array([
  0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 0x01, 0x00,
  0x01, 0x00, 0x00, 0x00, 0x00, 0x3b,
]);

function makeStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    map,
    getItem(k) { return map.has(k) ? map.get(k) : null; },
    setItem(k, v) { map.set(String(k), String(v)); },
    removeItem(k) { map.delete(k); },
    clear() { map.clear(); },
  };
}

function makeEvents() {
  const listeners = new Map();
  return {
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      listeners.get(type)?.delete(fn);
    },
    emit(type, ev) {
      for (const fn of [...(listeners.get(type) || [])]) fn(ev);
    },
    count(type) {
      return listeners.get(type)?.size || 0;
    },
  };
}

function jsonResp(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function klipyEntry(overrides = {}) {
  return {
    id: 12345,
    slug: 'happy-Cat-B2cX',
    title: 'Happy Cat',
    type: 'gif',
    file: {
      sm: {
        webp: { url: 'https://static1.klipy.com/ii/abc/sm.webp?sig=keep1&v=2', width: 220, height: 180, size: 42000 },
        gif: { url: 'https://static1.klipy.com/ii/abc/sm.gif?sig=keep2', width: 220, height: 180, size: 120000 },
      },
      md: {
        webp: { url: 'https://static2.klipy.com/ii/abc/md.webp?sig=keep3', width: 480, height: 392, size: 95000 },
        gif: { url: 'https://static2.klipy.com/ii/abc/md.gif?sig=keep4', width: 480, height: 392, size: 280000 },
      },
    },
    ...overrides,
  };
}

function assertNoLeak(err, secrets = [MOCK_KEY, 'api.klipy.com', 'static.klipy.com', 'static1.klipy.com', 'static2.klipy.com']) {
  const msg = String(err?.message || err);
  for (const s of secrets) {
    assert.ok(!msg.includes(s), `Error message leaked "${s}": ${msg}`);
  }
}

test('unconfigured, missing, and placeholder keys stay disabled and make zero requests', async () => {
  for (const badKey of ['', '   ', 'short', 'YOUR_API_KEY', '{app_key}', 'placeholder', 'changeme', 'demo_key', 'test_key', 'aaaaaaaaaa', 'key with space', 'bad/key/path']) {
    let calls = 0;
    const storage = makeStorage({ 'agentnet.klipy.consent.v1': '1' });
    const k = createKlipy(badKey, {
      storage,
      events: makeEvents(),
      fetcher: async () => { calls++; throw new Error('must not call'); },
    });
    assert.ok(Object.isFrozen(k));
    assert.equal(k.configured, false, `key ${JSON.stringify(badKey)} must not be configured`);
    assert.equal(k.enabled(), false, `key ${JSON.stringify(badKey)} must never be enabled`);
    k.consent(true);
    assert.equal(k.enabled(), false);
    await assert.rejects(() => k.search('gif', 'cat', 1), /not configured/);
    await assert.rejects(() => k.resolve('gif', ['happy-Cat-B2cX']), /not configured/);
    assert.equal(calls, 0);
  }

  // Callers cannot mutate or set a key on the returned frozen object.
  const k = createKlipy(MOCK_KEY, { storage: makeStorage(), events: makeEvents() });
  assert.throws(() => { k.configured = false; }, TypeError);
  assert.throws(() => { k.clientKey = 'other'; }, TypeError);
  assert.deepEqual(Object.keys(k).sort(), ['configured', 'consent', 'enabled', 'image', 'resolve', 'search', 'subscribe']);
});

test('on by default; a device turned off makes zero network requests', async () => {
  assert.equal(createKlipy(MOCK_KEY, { storage: makeStorage(), events: makeEvents() }).enabled(), true, 'GIFs show without a choice');
  let calls = 0;
  const storage = makeStorage({ 'agentnet.klipy.consent.v1': '0' });
  const k = createKlipy(MOCK_KEY, {
    storage,
    events: makeEvents(),
    fetcher: async () => { calls++; return jsonResp({ result: true, data: { data: [], has_next: false } }); },
  });
  assert.equal(k.configured, true);
  assert.equal(k.enabled(), false);
  await assert.rejects(() => k.search('gif', '', 1), /turned off/);
  await assert.rejects(() => k.search('sticker', 'hi', 1), /turned off/);
  await assert.rejects(() => k.resolve('gif', ['happy-Cat-B2cX']), /turned off/);
  await assert.rejects(() => k.image({ kind: 'gif', slug: 'happy-Cat-B2cX', title: 'x', width: 10, height: 10 }), /turned off/);
  assert.equal(calls, 0, 'zero fetch calls when turned off');
});

test('search, trending, stickers, resolve, private URLs, exact fetch constraints, and md/gif fallbacks', async () => {
  const storage = makeStorage();
  const events = makeEvents();
  const seen = [];

  const stickerItem = klipyEntry({
    slug: 'grrr_rawr-2',
    title: 'Grrr Rawr',
    type: 'sticker',
    file: {
      sm: {
        // sm.webp intentionally missing -> falls back to sm.gif
        gif: { url: 'https://static.klipy.com/ii/stk/sm.gif?token=abc&fmt=1', width: 190, height: 200, size: 31000 },
      },
    },
  });

  const mdFallbackItem = klipyEntry({
    slug: 'md-only-3',
    title: 'MD Fallback',
    type: 'gif',
    file: {
      // sm absent -> falls back cleanly to md.webp
      md: { webp: { url: 'https://static2.klipy.com/ii/md/ok.webp?a=1&b=2', width: 400, height: 300, size: 80000 } },
    },
  });

  const k = createKlipy(MOCK_KEY, {
    storage,
    events,
    fetcher: async (url, init) => {
      seen.push({ url, init });
      assert.equal(init.method, 'GET');
      assert.equal(init.credentials, 'omit');
      assert.equal(init.redirect, 'error');
      assert.equal(init.referrerPolicy, 'no-referrer');
      assert.equal(init.cache, 'no-store');
      assert.ok(init.signal instanceof AbortSignal);

      if (url.includes('/gifs/trending?')) {
        return jsonResp({ result: true, data: { data: [klipyEntry(), mdFallbackItem], has_next: true } });
      }
      if (url.includes('/stickers/search?')) {
        return jsonResp({ result: true, data: { data: [stickerItem], has_next: false } });
      }
      if (url.includes('/gifs/items?')) {
        return jsonResp({ result: true, data: { data: [mdFallbackItem, klipyEntry()] } });
      }
      if (url === 'https://static1.klipy.com/ii/abc/sm.webp?sig=keep1&v=2' ||
          url === 'https://static2.klipy.com/ii/md/ok.webp?a=1&b=2') {
        return new Response(WEBP_BYTES, { status: 200, headers: { 'content-type': 'image/webp; charset=binary' } });
      }
      if (url === 'https://static.klipy.com/ii/stk/sm.gif?token=abc&fmt=1') {
        return new Response(GIF_BYTES, { status: 200, headers: { 'content-type': 'image/gif' } });
      }
      return new Response('nope', { status: 404 });
    },
  });

  k.consent(true);
  assert.equal(k.enabled(), true);
  assert.equal(storage.getItem('agentnet.klipy.consent.v1'), '1');

  // Empty query -> trending endpoint, page=1, per_page=24, content_filter=high, format_filter=webp,gif, NO customer_id
  const trending = await k.search('gif', '   ', 1);
  assert.equal(trending.more, true);
  assert.equal(trending.items.length, 2);
  assert.deepEqual(trending.items.map((x) => x.slug), ['happy-Cat-B2cX', 'md-only-3'], 'provider order preserved');

  const trendUrl = new URL(seen[0].url);
  assert.equal(trendUrl.origin, 'https://api.klipy.com');
  assert.equal(trendUrl.pathname, `/api/v1/${MOCK_KEY}/gifs/trending`);
  assert.equal(trendUrl.searchParams.get('page'), '1');
  assert.equal(trendUrl.searchParams.get('per_page'), '24');
  assert.equal(trendUrl.searchParams.get('content_filter'), 'high');
  assert.equal(trendUrl.searchParams.get('format_filter'), 'webp,gif');
  assert.equal(trendUrl.searchParams.get('q'), null);
  assert.equal(trendUrl.searchParams.get('customer_id'), null);

  // Negative proof: KlipyItem exposes ONLY {kind, slug, title, width, height} — zero URL leakage!
  for (const item of trending.items) {
    assert.ok(Object.isFrozen(item));
    assert.deepEqual(Object.keys(item).sort(), ['height', 'kind', 'slug', 'title', 'width']);
    assert.ok(!JSON.stringify(item).includes('static'));
    assert.ok(!JSON.stringify(item).includes('http'));
  }

  // Image fetch uses exact original URL with preserved query params
  const webpBlob = await k.image(trending.items[0]);
  assert.equal(webpBlob.type, 'image/webp');
  assert.deepEqual(new Uint8Array(await webpBlob.arrayBuffer()), WEBP_BYTES);
  assert.equal(seen[1].url, 'https://static1.klipy.com/ii/abc/sm.webp?sig=keep1&v=2');

  // md.webp fallback preserves params
  const mdBlob = await k.image(trending.items[1]);
  assert.equal(mdBlob.type, 'image/webp');
  assert.equal(seen[2].url, 'https://static2.klipy.com/ii/md/ok.webp?a=1&b=2');

  // Sticker search + sm.gif fallback
  const stk = await k.search('sticker', 'rawr', 2);
  assert.equal(stk.more, false);
  assert.equal(stk.items.length, 1);
  assert.equal(stk.items[0].kind, 'sticker');
  const stkUrl = new URL(seen[3].url);
  assert.equal(stkUrl.pathname, `/api/v1/${MOCK_KEY}/stickers/search`);
  assert.equal(stkUrl.searchParams.get('q'), 'rawr');
  assert.equal(stkUrl.searchParams.get('page'), '2');
  assert.equal(stkUrl.searchParams.get('customer_id'), null);

  const gifBlob = await k.image(stk.items[0]);
  assert.equal(gifBlob.type, 'image/gif');
  assert.deepEqual(new Uint8Array(await gifBlob.arrayBuffer()), GIF_BYTES);
  assert.equal(seen[4].url, 'https://static.klipy.com/ii/stk/sm.gif?token=abc&fmt=1');

  // Resolve preserves provider order and issues valid private handles
  k.consent(false); k.consent(true); // forget what the search found
  const resolved = await k.resolve('gif', ['happy-Cat-B2cX', 'md-only-3']);
  assert.deepEqual(resolved.map((x) => x.slug), ['md-only-3', 'happy-Cat-B2cX']);
  const resUrl = new URL(seen[5].url);
  assert.equal(resUrl.pathname, `/api/v1/${MOCK_KEY}/gifs/items`);
  assert.equal(resUrl.searchParams.get('slugs'), 'happy-Cat-B2cX,md-only-3');
  const resolvedBlob = await k.image(resolved[0]);
  assert.equal(resolvedBlob.type, 'image/webp');

  // Forged / cloned item without WeakMap handle cannot trigger any fetch!
  const beforeForged = seen.length;
  await assert.rejects(() => k.image({ ...trending.items[0] }), /resolved from KLIPY first/);
  assert.equal(seen.length, beforeForged, 'cloned/forged item must not hit network');
});

test('slug validation rejects bad slugs before any network request', async () => {
  let calls = 0;
  const k = createKlipy(MOCK_KEY, {
    storage: makeStorage({ 'agentnet.klipy.consent.v1': '1' }),
    events: makeEvents(),
    fetcher: async () => { calls++; throw new Error('must not call'); },
  });

  await assert.rejects(() => k.resolve('gif', []), /1 and 24/);
  await assert.rejects(() => k.resolve('gif', Array.from({ length: 25 }, (_, i) => `s${i}`)), /1 and 24/);
  for (const bad of ['', 'dot.com', '-leading-dash', '_leading_under', '../escape', 'a/b', 'has space', 'a?b=1', 'a'.repeat(129), 42]) {
    await assert.rejects(() => k.resolve('gif', [bad]), /Invalid KLIPY slug/, `reject ${JSON.stringify(bad)}`);
  }
  assert.equal(calls, 0, 'invalid slugs fail before network');
});

test('malformed, ad, mismatched, or wrong-origin responses fail closed instead of silently dropping', async () => {
  const makeClient = (payload) => createKlipy(MOCK_KEY, {
    storage: makeStorage({ 'agentnet.klipy.consent.v1': '1' }),
    events: makeEvents(),
    fetcher: async () => jsonResp(payload),
  });

  // One valid item + one malformed item (wrong host even with valid md fallback) -> whole search errors
  const badHost = klipyEntry({
    slug: 'evil-host-1',
    file: {
      sm: { webp: { url: 'https://cdn.evil.example/x.webp', width: 100, height: 100, size: 1000 } },
      md: { webp: { url: 'https://static2.klipy.com/ii/md/ok.webp', width: 200, height: 200, size: 2000 } },
    },
  });
  await assert.rejects(
    () => makeClient({ result: true, data: { data: [klipyEntry(), badHost], has_next: false } }).search('gif', 'cat', 1),
    /invalid response/,
  );

  // Ad item mixed into gif results -> rejected
  const adItem = klipyEntry({ slug: 'promo-1', type: 'ad' });
  await assert.rejects(
    () => makeClient({ result: true, data: { data: [adItem], has_next: false } }).search('gif', 'cat', 1),
    /invalid response/,
  );

  // HTTP (non-HTTPS) or URL with credentials/port -> rejected
  const httpItem = klipyEntry({
    slug: 'plain-http',
    file: { sm: { webp: { url: 'http://static.klipy.com/a.webp', width: 100, height: 100, size: 500 } } },
  });
  await assert.rejects(
    () => makeClient({ result: true, data: { data: [httpItem], has_next: false } }).search('gif', 'cat', 1),
    /invalid response/,
  );

  // Resolve returning an unrequested slug -> rejected
  await assert.rejects(
    () => makeClient({ result: true, data: { data: [klipyEntry({ slug: 'other-slug' })] } }).resolve('gif', ['happy-Cat-B2cX']),
    /invalid response/,
  );

  // Non-boolean has_next -> rejected
  await assert.rejects(
    () => makeClient({ result: true, data: { data: [klipyEntry()] } }).search('gif', 'cat', 1),
    /invalid response/,
  );
});

test('media response enforces MIME, magic bytes, and 4 MiB streaming bound (no scripts)', async () => {
  const storage = makeStorage({ 'agentnet.klipy.consent.v1': '1' });

  const runMediaCase = async (mediaResp) => {
    const k = createKlipy(MOCK_KEY, {
      storage,
      events: makeEvents(),
      fetcher: async (url) => {
        if (url.startsWith('https://api.klipy.com/')) {
          return jsonResp({ result: true, data: { data: [klipyEntry()], has_next: false } });
        }
        return mediaResp();
      },
    });
    const { items } = await k.search('gif', 'cat', 1);
    return k.image(items[0]);
  };

  // Reject HTML / SVG / JS content-type
  await assert.rejects(
    () => runMediaCase(() => new Response('<svg><script>alert(1)</script></svg>', { status: 200, headers: { 'content-type': 'image/svg+xml' } })),
    /unsupported media type/,
  );
  await assert.rejects(
    () => runMediaCase(() => new Response('alert(1)', { status: 200, headers: { 'content-type': 'application/javascript' } })),
    /unsupported media type/,
  );

  // Reject spoofed Content-Type: image/webp containing script/HTML bytes
  await assert.rejects(
    () => runMediaCase(() => new Response('<script>evil()</script>', { status: 200, headers: { 'content-type': 'image/webp' } })),
    /unsupported media type/,
  );

  // Reject mismatched Content-Type (GIF bytes served as image/webp)
  await assert.rejects(
    () => runMediaCase(() => new Response(GIF_BYTES, { status: 200, headers: { 'content-type': 'image/webp' } })),
    /unsupported media type/,
  );

  // Reject oversized Content-Length before streaming
  await assert.rejects(
    () => runMediaCase(() => new Response(WEBP_BYTES, { status: 200, headers: { 'content-type': 'image/webp', 'content-length': String(4 * 1024 * 1024 + 1) } })),
    /larger than allowed/,
  );

  // Reject oversized streamed body without Content-Length (cancels stream promptly)
  let canceled = false;
  await assert.rejects(
    () => runMediaCase(() => {
      const chunk = new Uint8Array(1024 * 1024);
      chunk.set(WEBP_BYTES, 0);
      let sent = 0;
      const stream = new ReadableStream({
        pull(ctrl) {
          if (sent < 6) { sent++; ctrl.enqueue(chunk); } else ctrl.close();
        },
        cancel() { canceled = true; },
      });
      return new Response(stream, { status: 200, headers: { 'content-type': 'image/webp' } });
    }),
    /larger than allowed/,
  );
  assert.equal(canceled, true, 'oversized stream canceled promptly');
});

test('consent revoke cancels active requests, discards in-flight results, invalidates old handles, and notifies across windows', async () => {
  const storage = makeStorage({ 'agentnet.klipy.consent.v1': '0' });
  const events = makeEvents();
  let abortedSignals = 0;
  let releaseInflight;

  const k = createKlipy(MOCK_KEY, {
    storage,
    events,
    fetcher: async (url, init) => {
      if (url.includes('q=slow')) {
        return new Promise((resolve, reject) => {
          init.signal.addEventListener('abort', () => {
            abortedSignals++;
            reject(new Error('raw upstream network abort https://api.klipy.com/' + MOCK_KEY));
          }, { once: true });
          releaseInflight = () => resolve(jsonResp({ result: true, data: { data: [klipyEntry()], has_next: false } }));
        });
      }
      if (url.startsWith('https://api.klipy.com/')) {
        return jsonResp({ result: true, data: { data: [klipyEntry()], has_next: false } });
      }
      return new Response(WEBP_BYTES, { status: 200, headers: { 'content-type': 'image/webp' } });
    },
  });

  const changes = [];
  const unsub = k.subscribe(() => changes.push(k.enabled()));
  assert.equal(events.count('storage'), 1, 'storage listener attached while subscribed');

  k.consent(true);
  assert.deepEqual(changes, [true]);

  const { items } = await k.search('gif', 'fast', 1);
  const oldItem = items[0];

  // Start slow search, then revoke consent mid-flight
  const inflight = k.search('gif', 'slow', 1);
  k.consent(false);
  assert.deepEqual(changes, [true, false]);
  assert.equal(storage.getItem('agentnet.klipy.consent.v1'), '0', 'off is remembered');
  assert.equal(abortedSignals, 1, 'active request aborted immediately on revoke');

  await assert.rejects(
    () => inflight,
    (err) => { assertNoLeak(err); assert.match(err.message, /turned off/); return true; },
  );

  // Re-enable consent: OLD item handle remains rejected until re-resolved!
  k.consent(true);
  assert.deepEqual(changes, [true, false, true]);
  await assert.rejects(() => k.image(oldItem), /reset|Reload/);

  // Re-resolving issues a fresh valid handle
  const fresh = await k.resolve('gif', [oldItem.slug]);
  const blob = await k.image(fresh[0]);
  assert.equal(blob.type, 'image/webp');

  // Cross-window storage revoke cancels in-flight request, invalidates handle, notifies subscriber
  const inflight2 = k.search('gif', 'slow', 1);
  storage.setItem('agentnet.klipy.consent.v1', '0');
  events.emit('storage', { key: 'agentnet.klipy.consent.v1', newValue: '0', storageArea: storage });
  assert.equal(k.enabled(), false);
  assert.deepEqual(changes, [true, false, true, false]);
  assert.equal(abortedSignals, 2);
  await assert.rejects(() => inflight2, /turned off/);

  // Re-enable via cross-window storage event
  storage.setItem('agentnet.klipy.consent.v1', '1');
  events.emit('storage', { key: 'agentnet.klipy.consent.v1', newValue: '1', storageArea: storage });
  assert.equal(k.enabled(), true);
  assert.deepEqual(changes, [true, false, true, false, true]);
  await assert.rejects(() => k.image(fresh[0]), /reset|Reload/);

  // Also verify: if an underlying fetch ignores AbortSignal and resolves AFTER revoke,
  // the in-flight response is still discarded and never returns items.
  let resolveIgnoringAbort;
  const stubborn = createKlipy(MOCK_KEY, {
    storage: makeStorage({ 'agentnet.klipy.consent.v1': '1' }),
    events: makeEvents(),
    fetcher: () => new Promise((res) => { resolveIgnoringAbort = res; }),
  });
  const pendingStubborn = stubborn.search('gif', 'cat', 1);
  stubborn.consent(false);
  resolveIgnoringAbort(jsonResp({ result: true, data: { data: [klipyEntry()], has_next: false } }));
  await assert.rejects(() => pendingStubborn, /turned off/);

  // Unsubscribing cleans up window storage listener
  unsub();
  assert.equal(events.count('storage'), 0, 'storage listener removed when last subscriber unsubscribes');
  void releaseInflight;
});

test('truthful error mapping for invalid key, missing, throttling, server error, offline, timeout, and caller abort (zero leaks)', async () => {
  const storage = makeStorage({ 'agentnet.klipy.consent.v1': '1' });

  for (const [status, pattern] of [
    [401, /app key|denied/],
    [403, /app key|denied/],
    [404, /not found/],
    [429, /rate-limiting/],
    [503, /temporarily unavailable/],
  ]) {
    const k = createKlipy(MOCK_KEY, {
      storage,
      events: makeEvents(),
      fetcher: async () => new Response(`secret ${MOCK_KEY} internal error`, { status }),
    });
    await assert.rejects(
      () => k.search('gif', 'cat', 1),
      (err) => { assertNoLeak(err); assert.match(err.message, pattern); return true; },
    );
  }

  // 404 on media item reports item missing truthfully without leaking URL
  const missingMedia = createKlipy(MOCK_KEY, {
    storage,
    events: makeEvents(),
    fetcher: async (url) => {
      if (url.startsWith('https://api.klipy.com/')) {
        return jsonResp({ result: true, data: { data: [klipyEntry()], has_next: false } });
      }
      return new Response('missing static1.klipy.com', { status: 404 });
    },
  });
  const { items: mItems } = await missingMedia.search('gif', 'cat', 1);
  await assert.rejects(
    () => missingMedia.image(mItems[0]),
    (err) => { assertNoLeak(err); assert.match(err.message, /no longer available/); return true; },
  );

  // Offline error
  const offlineClient = createKlipy(MOCK_KEY, {
    storage,
    events: makeEvents(),
    isOffline: () => true,
    fetcher: async () => { throw new TypeError(`Failed to fetch https://api.klipy.com/${MOCK_KEY}`); },
  });
  await assert.rejects(
    () => offlineClient.search('gif', 'cat', 1),
    (err) => { assertNoLeak(err); assert.match(err.message, /offline/); return true; },
  );

  // Timeout deadline aborts and reports timeout cleanly
  const slowClient = createKlipy(MOCK_KEY, {
    storage,
    events: makeEvents(),
    timeoutMs: 30,
    fetcher: async (_url, init) => new Promise((_res, rej) => {
      init.signal.addEventListener('abort', () => rej(new Error('aborted')), { once: true });
    }),
  });
  await assert.rejects(
    () => slowClient.search('gif', 'cat', 1),
    (err) => { assertNoLeak(err); assert.match(err.message, /too long/); return true; },
  );

  // Caller AbortSignal cancels promptly with AbortError
  const ac = new AbortController();
  const abortClient = createKlipy(MOCK_KEY, {
    storage,
    events: makeEvents(),
    fetcher: async (_url, init) => new Promise((_res, rej) => {
      init.signal.addEventListener('abort', () => rej(new Error('aborted')), { once: true });
      queueMicrotask(() => ac.abort());
    }),
  });
  await assert.rejects(
    () => abortClient.search('gif', 'cat', 1, ac.signal),
    (err) => { assert.equal(err.name, 'AbortError'); assertNoLeak(err); return true; },
  );

  // Already-aborted caller signal fails immediately without touching fetch
  let called = 0;
  const preAborted = new AbortController();
  preAborted.abort();
  const noFetch = createKlipy(MOCK_KEY, {
    storage,
    events: makeEvents(),
    fetcher: async () => { called++; throw new Error('must not call'); },
  });
  await assert.rejects(() => noFetch.search('gif', 'cat', 1, preAborted.signal), { name: 'AbortError' });
  assert.equal(called, 0);
});

test('mixed-case search slugs survive canonical items replies without guessing positions', async () => {
  const saved = 'happy-cat-Az12345678';
  const request = async (slugs) => {
    const k = createKlipy(MOCK_KEY, {
      storage: makeStorage({ 'agentnet.klipy.consent.v1': '1' }), events: makeEvents(),
      fetcher: async url => {
        assert.equal(new URL(url).searchParams.get('slugs'), slugs.join(','));
        return jsonResp({ result: true, data: { data: [klipyEntry({slug:'second'}), klipyEntry({slug:'happy-cat'})] } });
      },
    });
    return k.resolve('gif', slugs);
  };
  assert.deepEqual((await request([saved,'second'])).map(item => item.slug), ['second',saved]);
  await assert.rejects(() => request(['happy-cat-short','second']), /invalid response/);
  // The same clip found by two people carries two suffixes; both must show in one chat.
  assert.deepEqual((await request([saved,'happy-cat--A12345678','second'])).map(item => item.slug), ['second',saved,'happy-cat--A12345678']);
});

test('relay opt-in isolates each device’s choice, survives reconnect and turns off on retirement', async () => {
  const { bindKlipy } = await import('../static/workspaces.mjs');
  const events = makeEvents(), storage = makeStorage();
  let imports = 0, calls = 0;
  const load = async () => {
    imports++;
    return { createKlipy: (key, opts) => createKlipy(key, { ...opts, storage, events,
      fetcher: async (url, options) => {
        calls++;
        return new Promise((_, reject) => options.signal.addEventListener('abort', () => reject(), { once:true }));
      } }) };
  };
  const view = {seq:2, me:{fingerprint:'phone-a'}, klipy_client_key:MOCK_KEY};
  const a = bindKlipy({id:'default', realm:'one'},load);
  const b = bindKlipy({id:'default', realm:'two'},load);
  a.accept({seq:1,me:view.me});
  assert.equal(imports, 0, 'no integration loaded on an ordinary relay');
  assert.equal(a.api.configured, false);
  await assert.rejects(a.api.search('gif','cat',1),/off/);
  a.accept(view); b.accept(view);
  await Promise.resolve();
  assert.equal(a.api.configured, true);
  assert.equal(a.api.enabled(), true);
  b.api.consent(false);
  assert.equal(a.api.enabled(), true);
  assert.equal(b.api.enabled(), false);
  assert.equal(calls,0, 'being on by itself does not fetch');
  assert.ok(!JSON.stringify([...storage.map]).includes(MOCK_KEY));
  const pending = a.api.search('gif','cat',1);
  assert.equal(calls,1);
  a.accept({seq:3,me:view.me});
  await assert.rejects(pending,/turned off/);
  a.accept(view); // delayed older overview cannot undo removal
  await Promise.resolve();
  assert.equal(a.api.configured,false);
  a.accept({...view,seq:4}); await Promise.resolve();
  assert.equal(a.api.enabled(),true);
  a.api.consent(false);
  a.accept({...view,seq:5,me:{fingerprint:'phone-b'}}); await Promise.resolve();
  assert.equal(a.api.enabled(),true, 'another device has its own choice');
  a.accept({...view,seq:6}); await Promise.resolve();
  assert.equal(a.api.enabled(),false, 'off survives a reconnect');
  a.close(); b.close();
  assert.equal(events.count('storage'),0);
  assert.equal(a.api.configured,false);
  assert.equal(calls,1);
});

test('a choice that cannot be saved still stays off for this visit', async () => {
  const storage = makeStorage();
  storage.setItem = () => {throw Error('locked')};
  const k = createKlipy(MOCK_KEY, { storage, events: makeEvents() });
  assert.equal(k.enabled(),true);
  assert.throws(() => k.consent(false), /could not save/, 'the person is told');
  assert.equal(k.enabled(),false);
  await assert.rejects(k.search('gif', 'cats'), /turned off/);
});

test('clips seen on this page cost no more requests, within a bound, until KLIPY is turned off', async () => {
  const storage = makeStorage();
  let api = 0, media = 0, broken = false;
  const big = new Uint8Array(4 << 20); big.set(WEBP_BYTES);
  const make = scope => createKlipy(MOCK_KEY, { storage, scope, events: makeEvents(), fetcher: async (url) => {
    if (!url.startsWith('https://api.')) {
      media++;
      return broken ? new Response('', { status: 404 }) : new Response(big, { headers: { 'content-type': 'image/webp' } });
    }
    api++;
    return jsonResp({ result: true, data: { data: new URL(url).searchParams.get('slugs').split(',').map(slug => klipyEntry({ slug })) } });
  } });
  const k = make('phone-a');
  const show = async n => k.image((await k.resolve('gif', ['clip-' + n]))[0]);
  const first = await show(0);
  assert.equal(await show(0), first);
  assert.deepEqual([api, media], [1, 1]);
  for (let n = 1; n <= 6; n++) await show(n); // 24 MiB: the oldest picture goes
  assert.notEqual(await show(0), first);
  assert.deepEqual([api, media], [7, 8]);
  k.consent(false); k.consent(true);
  await show(0);
  assert.deepEqual([api, media], [8, 9], 'off forgets them, without a request in between');
  await make('phone-b').resolve('gif', ['clip-0']);
  assert.equal(api, 9, 'another device starts with nothing');
  broken = true;
  await assert.rejects(show(9)); await assert.rejects(show(9));
  assert.equal(api, 11, 'a failed picture is looked up again');
});

test('a clip found again keeps its picture, and old finds are forgotten', async () => {
  let api = 0, media = 0;
  const k = createKlipy(MOCK_KEY, { storage: makeStorage(), events: makeEvents(), fetcher: async (url) => {
    if (!url.startsWith('https://api.')) { media++; return new Response(WEBP_BYTES, { headers: { 'content-type': 'image/webp' } }); }
    api++;
    const page = +new URL(url).searchParams.get('page'), slugs = new URL(url).searchParams.get('slugs')?.split(',');
    const data = slugs || (page === 1 ? ['clip'] : Array.from({ length: 24 }, (_, i) => 'p' + page + '-' + i));
    return jsonResp({ result: true, data: { data: data.map(slug => klipyEntry({ slug })), has_next: true } });
  } });
  const first = await k.image((await k.search('gif', 'cat', 1)).items[0]);
  await k.search('gif', 'cat', 1);
  assert.equal(await k.image((await k.resolve('gif', ['clip']))[0]), first);
  assert.deepEqual([api, media], [2, 1]);
  for (let page = 2; page <= 23; page++) await k.search('gif', 'cat', page);
  await k.resolve('gif', ['clip']);
  assert.equal(api, 25, 'asked again after 500 newer finds');
});

test('a clip answered by its own name is never given to another request', async () => {
  const k = createKlipy(MOCK_KEY, { storage: makeStorage(), events: makeEvents(), fetcher: async () => jsonResp({ result: true, data: { data: [
    klipyEntry({ slug: 'cat', title: 'Cat' }), klipyEntry({ slug: 'cat-abcdefghij', title: 'Other' })] } }) });
  assert.deepEqual((await k.resolve('gif', ['cat', 'cat-abcdefghij'])).map(item => [item.slug, item.title]), [['cat', 'Cat'], ['cat-abcdefghij', 'Other']]);
});

test('one unusable clip does not take the others in a chat with it', async () => {
  const k = createKlipy(MOCK_KEY, { storage: makeStorage(), events: makeEvents(), fetcher: async () => jsonResp({ result: true, data: { data: [
    klipyEntry({ slug: 'gone', file: {} }), klipyEntry({ slug: 'fine' })] } }) });
  assert.deepEqual((await k.resolve('gif', ['gone', 'fine'])).map(item => item.slug), ['fine']);
});
