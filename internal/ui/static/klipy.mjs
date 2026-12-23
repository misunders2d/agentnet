// Direct browser client for KLIPY GIF & Sticker discovery (MEL-951).
// Complies with https://docs.klipy.com/integration-requirements:
//   - Direct client-side calls to https://api.klipy.com and media loads from
//     https://static.klipy.com, static1.klipy.com, static2.klipy.com only,
//     preserving returned query parameters verbatim.
//   - No proxy, no rehosting, no media/URL cache beyond this page's memory, no ad endpoints,
//     no customer_id or user telemetry, no keys embedded here.
//   - On by default where the relay has a key (owner, 2026-12-23): GIFs show
//     without a click. A person can turn it off per device, which aborts
//     in-flight work, discards results, invalidates issued item handles, and
//     notifies subscribers (including cross-window localStorage updates).

const API_ORIGIN = 'https://api.klipy.com';
const MEDIA_HOSTS = new Set(['static.klipy.com', 'static1.klipy.com', 'static2.klipy.com']);


const PAGE_SIZE = 24;
const MAX_PAGE = 1000;
const MAX_QUERY_LEN = 200;
const MAX_SLUGS = 24;
const MAX_ITEMS_PER_RESPONSE = 48;
const MAX_DIMENSION = 4096;
const MAX_API_BYTES = 512 * 1024;
const MAX_MEDIA_BYTES = 4 * 1024 * 1024;
const MAX_SHOWN_BYTES = 24 * 1024 * 1024;
const MAX_FOUND = 500;
const DEFAULT_TIMEOUT_MS = 12_000;

const KEY_RE = /^[A-Za-z0-9._-]{8,256}$/;
const SLUG_RE = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,127}$/;
const PLACEHOLDER_KEYS = new Set([
  'your_api_key', 'your-api-key', 'your_app_key', 'your-app-key',
  'klipy_api_key', 'klipy-api-key', 'klipy_app_key', 'klipy-app-key',
  'api_key_here', 'app_key_here', 'replace_me', 'replace-me',
  'placeholder', 'changeme', 'change_me', 'change-me',
  'test_key', 'test-key', 'demo_key', 'demo-key', 'fake_key', 'fake-key',
  'dummy_key', 'dummy-key', 'sample_key', 'sample-key', 'example_key', 'example-key',
  'undefined', 'null', 'none', 'disabled',
]);

const KIND_SEGMENTS = { gif: 'gifs', sticker: 'stickers' };
const MEDIA_MIMES = new Set(['image/webp', 'image/gif']);

const REASON_TIMEOUT = Symbol('timeout');
const REASON_REVOKED = Symbol('revoked');
const REASON_CALLER = Symbol('caller');

function validKey(raw) {
  if (typeof raw !== 'string') return '';
  const key = raw.trim();
  if (!KEY_RE.test(key)) return '';
  const lower = key.toLowerCase();
  if (PLACEHOLDER_KEYS.has(lower)) return '';
  if (/^(.)\1+$/.test(lower)) return '';
  return key;
}

function abortError() {
  if (typeof DOMException === 'function') {
    return new DOMException('The request was canceled.', 'AbortError');
  }
  const err = new Error('The request was canceled.');
  err.name = 'AbortError';
  return err;
}

function validMediaURL(raw) {
  if (typeof raw !== 'string' || !raw || raw.length > 2048) return '';
  let parsed;
  try {
    parsed = new URL(raw);
  } catch {
    return '';
  }
  if (parsed.protocol !== 'https:') return '';
  if (parsed.username || parsed.password || parsed.port) return '';
  if (!MEDIA_HOSTS.has(parsed.hostname)) return '';
  // Return the exact provider URL string verbatim so query params stay intact.
  return raw;
}

function pickRendition(file) {
  if (!file || typeof file !== 'object') return null;
  const candidates = [
    ['sm', 'webp', 'image/webp'],
    ['sm', 'gif', 'image/gif'],
    ['md', 'webp', 'image/webp'],
    ['md', 'gif', 'image/gif'],
  ];
  for (const [tier, fmt, expectedMime] of candidates) {
    const group = file[tier];
    if (group === undefined || group === null) continue;
    if (typeof group !== 'object') return null;
    const entry = group[fmt];
    if (entry === undefined || entry === null) continue;
    if (typeof entry !== 'object') return null;
    const url = validMediaURL(entry.url);
    if (!url) return null; // Never ignore a present rendition pointing outside KLIPY hosts.
    const width = entry.width, height = entry.height;
    if (!Number.isInteger(width) || width <= 0 || width > MAX_DIMENSION) return null;
    if (!Number.isInteger(height) || height <= 0 || height > MAX_DIMENSION) return null;
    if (entry.size !== undefined) {
      if (!Number.isInteger(entry.size) || entry.size <= 0 || entry.size > MAX_MEDIA_BYTES) continue;
    }
    return { url, width, height, expectedMime };
  }
  return null;
}

function sniffMediaBytes(bytes) {
  if (bytes.length >= 12 &&
      bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 &&
      bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50) {
    return 'image/webp';
  }
  if (bytes.length >= 6 &&
      bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x38 &&
      (bytes[4] === 0x37 || bytes[4] === 0x39) && bytes[5] === 0x61) {
    return 'image/gif';
  }
  return '';
}

function baseMime(header) {
  if (typeof header !== 'string') return '';
  return header.split(';', 1)[0].trim().toLowerCase();
}

async function readBounded(response, maxBytes, signal, tooLargeMessage) {
  const rawLen = response.headers?.get?.('content-length');
  if (rawLen !== null && rawLen !== undefined && rawLen !== '') {
    const declared = Number(rawLen);
    if (Number.isFinite(declared) && declared > maxBytes) {
      try { await response.body?.cancel?.(); } catch { /* ignore */ }
      throw new Error(tooLargeMessage);
    }
  }
  if (response.body && typeof response.body.getReader === 'function') {
    const reader = response.body.getReader();
    const chunks = [];
    let total = 0;
    try {
      for (;;) {
        if (signal.aborted) {
          try { await reader.cancel(); } catch { /* ignore */ }
          throw signal.reason ?? abortError();
        }
        const { done, value } = await reader.read();
        if (done) break;
        if (!(value instanceof Uint8Array)) continue;
        total += value.byteLength;
        if (total > maxBytes) {
          try { await reader.cancel(); } catch { /* ignore */ }
          throw new Error(tooLargeMessage);
        }
        chunks.push(value);
      }
    } finally {
      try { reader.releaseLock(); } catch { /* ignore */ }
    }
    const out = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
      out.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return out;
  }
  const buf = new Uint8Array(await response.arrayBuffer());
  if (buf.byteLength > maxBytes) throw new Error(tooLargeMessage);
  return buf;
}

function mapHttpStatus(status, forMedia) {
  if (status === 401 || status === 403) return 'KLIPY rejected the app key or denied access.';
  if (status === 404) return forMedia ? 'That media item is no longer available on KLIPY.' : 'KLIPY endpoint was not found.';
  if (status === 429) return 'KLIPY is rate-limiting requests right now. Wait a moment and try again.';
  if (status >= 500 && status <= 599) return 'KLIPY is temporarily unavailable. Try again shortly.';
  return 'KLIPY returned an unexpected error. Try again.';
}

/**
 * Use the relay operator’s client app key for one live workspace binding.
 * Callers cannot mutate the key after creation; media URLs remain private
 * inside the returned closure and are invalidated whenever consent is revoked.
 */
export function createKlipy(clientKey = '', deps = {}) {
  const CONSENT_KEY = 'agentnet.klipy.consent.v1' + (deps.scope ? ':' + deps.scope : '');
  const key = validKey(clientKey);
  let blocked = false;
  const configured = key.length > 0;
  const fetcher = typeof deps.fetcher === 'function'
    ? deps.fetcher
    : (...args) => globalThis.fetch(...args);
  const storage = deps.storage !== undefined
    ? deps.storage
    : (() => { try { return globalThis.localStorage ?? null; } catch { return null; } })();
  const eventTarget = deps.events !== undefined
    ? deps.events
    : (typeof globalThis.addEventListener === 'function' ? globalThis : null);
  const timeoutMs = Number.isInteger(deps.timeoutMs) && deps.timeoutMs > 0
    ? deps.timeoutMs
    : DEFAULT_TIMEOUT_MS;
  const isOffline = typeof deps.isOffline === 'function'
    ? deps.isOffline
    : () => typeof globalThis.navigator !== 'undefined' && globalThis.navigator?.onLine === false;

  // Private state: media URLs never appear on KlipyItem objects.
  const itemMedia = new WeakMap();
  // Clips found and shown on this page, so going back to a chat neither waits
  // nor spends the relay's hourly requests. Turning KLIPY off forgets them.
  const found = new Map(); // kind/slug -> item
  const shown = new Map(); // item -> blob, the newest last
  const activeControllers = new Set();
  const listeners = new Set();
  let epoch = 1;
  let lastEnabled = false;
  let storageBound = false;

  function readStoredConsent() {
    if (!configured || !storage || blocked || deps.signal?.aborted) return false;
    try {
      return storage.getItem(CONSENT_KEY) !== '0'; // on until this person turns it off
    } catch {
      return false;
    }
  }

  function revokeActive() {
    epoch++;
    for (const ctrl of [...activeControllers]) {
      try { ctrl.abort(REASON_REVOKED); } catch { /* ignore */ }
    }
    activeControllers.clear();
    found.clear();
    shown.clear();
  }

  function notify() {
    for (const fn of [...listeners]) {
      try { fn(); } catch { /* isolate subscriber errors */ }
    }
  }

  function syncState(notifyOnChange) {
    const now = readStoredConsent();
    const changed = now !== lastEnabled;
    if (!now && lastEnabled) revokeActive();
    lastEnabled = now;
    if (changed && notifyOnChange) notify();
    return now;
  }

  lastEnabled = readStoredConsent();
  deps.signal?.addEventListener('abort', revokeActive, { once: true });

  function onStorageEvent(ev) {
    if (!ev) return;
    if (ev.storageArea && storage && ev.storageArea !== storage) return;
    if (ev.key !== null && ev.key !== undefined && ev.key !== CONSENT_KEY) return;
    syncState(true);
  }

  function bindStorageEvents() {
    if (storageBound || !eventTarget || typeof eventTarget.addEventListener !== 'function') return;
    syncState(false);
    eventTarget.addEventListener('storage', onStorageEvent);
    storageBound = true;
  }

  function unbindStorageEvents() {
    if (!storageBound || !eventTarget || typeof eventTarget.removeEventListener !== 'function') return;
    eventTarget.removeEventListener('storage', onStorageEvent);
    storageBound = false;
  }

  function enabled() {
    // React reads this per visible tile. Storage events update the snapshot.
    // Each outbound request still checks storage directly.
    return storageBound ? lastEnabled && !deps.signal?.aborted : syncState(false);
  }

  function consent(allow) {
    const next = allow === true;
    const prev = syncState(false);
    if (next) {
      if (!configured || deps.signal?.aborted) return;
      if (!storage) throw new Error('This browser cannot save KLIPY consent.');
      try {
        storage.setItem(CONSENT_KEY, '1');
      } catch {
        throw new Error('This browser cannot save KLIPY consent.');
      }
      blocked = false;
      lastEnabled = true;
      if (!prev) notify();
      return;
    }
    try {
      storage?.setItem(CONSENT_KEY, '0');
    } catch {
      blocked = true;
    }
    revokeActive();
    lastEnabled = false;
    if (prev) notify();
    if (blocked) throw new Error('KLIPY is off for now. This browser could not save the choice, so it is on again next time.');
  }

  function subscribe(listener) {
    if (typeof listener !== 'function') throw new TypeError('Subscriber must be a function.');
    listeners.add(listener);
    bindStorageEvents();
    let active = true;
    return () => {
      if (!active) return;
      active = false;
      listeners.delete(listener);
      if (listeners.size === 0) unbindStorageEvents();
    };
  }

  function requireEnabled() {
    if (!configured) throw new Error('KLIPY is not configured on this relay.');
    if (!syncState(true)) throw new Error('KLIPY is turned off on this device.');
  }

  function validateKind(kind) {
    if (kind !== 'gif' && kind !== 'sticker') throw new Error('Unsupported KLIPY media kind.');
    return KIND_SEGMENTS[kind];
  }

  async function runFetch(url, signal, maxBytes, forMedia, reqEpoch) {
    if (signal?.aborted) throw abortError();
    if (reqEpoch !== epoch || !readStoredConsent()) {
      revokeActive();
      throw new Error('KLIPY is turned off on this device.');
    }

    const controller = new AbortController();
    activeControllers.add(controller);

    const onCallerAbort = () => controller.abort(REASON_CALLER);
    if (signal) signal.addEventListener('abort', onCallerAbort, { once: true });

    const timer = setTimeout(() => {
      controller.abort(REASON_TIMEOUT);
    }, timeoutMs);

    try {
      let response;
      try {
        response = await fetcher(url, {
          method: 'GET',
          credentials: 'omit',
          redirect: 'error',
          referrerPolicy: 'no-referrer',
          cache: 'no-store',
          signal: controller.signal,
        });
      } catch {
        if (controller.signal.aborted) {
          if (controller.signal.reason === REASON_CALLER || signal?.aborted) throw abortError();
          if (controller.signal.reason === REASON_REVOKED || reqEpoch !== epoch) {
            throw new Error('KLIPY is turned off on this device.');
          }
          if (controller.signal.reason === REASON_TIMEOUT) {
            throw new Error('KLIPY took too long to respond. Try again.');
          }
        }
        if (isOffline()) throw new Error('You appear to be offline. Check your connection and try again.');
        throw new Error('KLIPY could not be reached. Check your connection and try again.');
      }

      if (reqEpoch !== epoch || !readStoredConsent()) {
        try { await response.body?.cancel?.(); } catch { /* ignore */ }
        throw new Error('KLIPY is turned off on this device.');
      }

      if (!response || typeof response.status !== 'number') {
        throw new Error('KLIPY returned an invalid response.');
      }
      if (!response.ok) {
        try { await response.body?.cancel?.(); } catch { /* ignore */ }
        throw new Error(mapHttpStatus(response.status, forMedia));
      }

      let mime = '';
      if (forMedia) {
        mime = baseMime(response.headers?.get?.('content-type') || '');
        if (!MEDIA_MIMES.has(mime)) {
          try { await response.body?.cancel?.(); } catch { /* ignore */ }
          throw new Error('KLIPY returned an unsupported media type.');
        }
      }

      let bytes;
      try {
        bytes = await readBounded(
          response,
          maxBytes,
          controller.signal,
          forMedia
            ? 'That media file is larger than allowed (4 MiB max).'
            : 'KLIPY response is larger than allowed.',
        );
      } catch (err) {
        if (controller.signal.aborted) {
          if (controller.signal.reason === REASON_CALLER || signal?.aborted) throw abortError();
          if (controller.signal.reason === REASON_REVOKED || reqEpoch !== epoch) {
            throw new Error('KLIPY is turned off on this device.');
          }
          if (controller.signal.reason === REASON_TIMEOUT) {
            throw new Error('KLIPY took too long to respond. Try again.');
          }
        }
        if (err instanceof Error && (
          err.message.startsWith('That media file is larger') ||
          err.message.startsWith('KLIPY response is larger')
        )) {
          throw err;
        }
        throw new Error('KLIPY connection was interrupted. Try again.');
      }

      if (reqEpoch !== epoch || !readStoredConsent()) {
        throw new Error('KLIPY is turned off on this device.');
      }

      return { bytes, mime };
    } finally {
      clearTimeout(timer);
      if (signal) signal.removeEventListener('abort', onCallerAbort);
      activeControllers.delete(controller);
    }
  }

  function parseJsonResponse(bytes) {
    let parsed;
    try {
      parsed = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
    } catch {
      throw new Error('KLIPY returned an invalid response.');
    }
    if (!parsed || typeof parsed !== 'object' || parsed.result !== true) {
      throw new Error('KLIPY returned an invalid response.');
    }
    if (!parsed.data || typeof parsed.data !== 'object' || !Array.isArray(parsed.data.data)) {
      throw new Error('KLIPY returned an invalid response.');
    }
    if (parsed.data.data.length > MAX_ITEMS_PER_RESPONSE) {
      throw new Error('KLIPY returned an invalid response.');
    }
    return parsed.data;
  }

  function buildItems(rawList, kind, reqEpoch, expectedSlugs) {
    const out = [];
    const seenSlugs = new Set(), exact = new Set(expectedSlugs && rawList.map(raw => raw?.slug));
    for (const raw of rawList) {
      if (!raw || typeof raw !== 'object') {
        throw new Error('KLIPY returned an invalid response.');
      }
      if (typeof raw.slug !== 'string' || !SLUG_RE.test(raw.slug)) {
        throw new Error('KLIPY returned an invalid response.');
      }
      if (raw.type !== undefined && raw.type !== kind) {
        throw new Error('KLIPY returned an invalid response.');
      }
      if (typeof raw.title !== 'string') {
        throw new Error('KLIPY returned an invalid response.');
      }
      // Search includes a ten-character suffix that /items omits. Send
      // the original slug verbatim. Bind the answer back to that exact
      // request, never a partial title match or its position in the page.
      // Two searches give one clip two suffixes, and a chat can hold both:
      // the answer is for every request with that slug.
      let slugs = [raw.slug];
      if (expectedSlugs) {
        slugs = [...expectedSlugs].filter(s => s === raw.slug || s.startsWith(raw.slug + '-') &&
          /^[a-zA-Z0-9_-]{10}$/.test(s.slice(raw.slug.length + 1)));
        if (!slugs.length) throw new Error('KLIPY returned an invalid response.');
        slugs = slugs.filter(s => !seenSlugs.has(s) && (s === raw.slug || !exact.has(s)));
        for (const s of slugs) seenSlugs.add(s);
      }
      const rendition = pickRendition(raw.file);
      if (!rendition) {
        if (expectedSlugs) continue; // this clip is unavailable; the others still show
        throw new Error('KLIPY returned an invalid response.');
      }
      // Optional provider credit is display text, never an address to fetch.
      const credit = [raw.creator, raw.username, raw.source].find(t => typeof t === 'string' && t.trim());
      for (const slug of slugs) {
        const item = Object.freeze({
          ...(credit ? { credit: credit.trim().slice(0, 120) } : {}),
          kind,
          slug,
          title: raw.title.trim().slice(0, 200),
          width: rendition.width,
          height: rendition.height,
        });
        itemMedia.set(item, Object.freeze({
          url: rendition.url,
          expectedMime: rendition.expectedMime,
          epoch: reqEpoch,
        }));
        const id = kind + '/' + slug, before = found.get(id);
        if (shown.has(before)) { shown.set(item, shown.get(before)); shown.delete(before); } // found again: the same picture
        found.delete(id);
        found.set(id, item);
        if (found.size > MAX_FOUND) found.delete(found.keys().next().value);
        out.push(item);
      }
    }
    return Object.freeze(out);
  }

  async function search(kind, query = '', page = 1, signal) {
    const segment = validateKind(kind);
    if (typeof query !== 'string') throw new Error('Search query must be text.');
    const trimmed = query.trim();
    if (trimmed.length > MAX_QUERY_LEN) throw new Error('Search query is too long.');
    if (!Number.isInteger(page) || page < 1 || page > MAX_PAGE) {
      throw new Error('Invalid page number.');
    }
    if (signal?.aborted) throw abortError();
    requireEnabled();

    const reqEpoch = epoch;
    const params = new URLSearchParams({
      page: String(page),
      per_page: String(PAGE_SIZE),
      content_filter: 'high',
      format_filter: 'webp,gif',
    });
    const endpoint = trimmed === '' ? 'trending' : 'search';
    if (trimmed !== '') params.set('q', trimmed);

    const url = `${API_ORIGIN}/api/v1/${encodeURIComponent(key)}/${segment}/${endpoint}?${params.toString()}`;
    const { bytes } = await runFetch(url, signal, MAX_API_BYTES, false, reqEpoch);
    const data = parseJsonResponse(bytes);
    if (typeof data.has_next !== 'boolean') {
      throw new Error('KLIPY returned an invalid response.');
    }
    const items = buildItems(data.data, kind, reqEpoch, null);
    return Object.freeze({ items, more: data.has_next });
  }

  async function resolve(kind, slugs, signal) {
    const segment = validateKind(kind);
    if (!Array.isArray(slugs) || slugs.length < 1 || slugs.length > MAX_SLUGS) {
      throw new Error('Expected between 1 and 24 valid slugs.');
    }
    const orderedUnique = [];
    const expected = new Set();
    for (const s of slugs) {
      if (typeof s !== 'string' || !SLUG_RE.test(s)) {
        throw new Error('Invalid KLIPY slug.');
      }
      if (!expected.has(s)) {
        expected.add(s);
        orderedUnique.push(s);
      }
    }
    if (signal?.aborted) throw abortError();
    requireEnabled();

    const reqEpoch = epoch;
    const known = orderedUnique.map(s => found.get(kind + '/' + s)).filter(Boolean);
    for (const item of known) expected.delete(item.slug);
    if (!expected.size) return Object.freeze(known);
    const params = new URLSearchParams({ slugs: [...expected].join(',') });
    const url = `${API_ORIGIN}/api/v1/${encodeURIComponent(key)}/${segment}/items?${params.toString()}`;
    const { bytes } = await runFetch(url, signal, MAX_API_BYTES, false, reqEpoch);
    const data = parseJsonResponse(bytes);
    return Object.freeze([...known, ...buildItems(data.data, kind, reqEpoch, expected)]);
  }

  async function image(item, signal) {
    if (signal?.aborted) throw abortError();
    requireEnabled();
    const meta = item && typeof item === 'object' ? itemMedia.get(item) : undefined;
    if (!meta) {
      throw new Error('That media item must be resolved from KLIPY first.');
    }
    if (meta.epoch !== epoch) {
      throw new Error('KLIPY access was reset. Reload this item after enabling KLIPY.');
    }
    const safeUrl = validMediaURL(meta.url);
    if (!safeUrl) {
      throw new Error('KLIPY returned an invalid response.');
    }
    const again = shown.get(item);
    if (again) { keep(item, again); return again; }
    const reqEpoch = epoch;
    let answer;
    try {
      answer = await runFetch(safeUrl, signal, MAX_MEDIA_BYTES, true, reqEpoch);
    } catch (err) {
      if (err?.name !== 'AbortError') found.delete(item.kind + '/' + item.slug); // its address may have changed
      throw err;
    }
    const { bytes, mime } = answer;
    const sniffed = sniffMediaBytes(bytes);
    if (!sniffed || sniffed !== mime) {
      throw new Error('KLIPY returned an unsupported media type.');
    }
    const blob = new Blob([bytes], { type: sniffed });
    keep(item, blob);
    return blob;
  }

  function keep(item, blob) {
    shown.delete(item);
    shown.set(item, blob);
    let size = 0;
    for (const b of shown.values()) size += b.size;
    for (const [old, b] of shown) {
      if (size <= MAX_SHOWN_BYTES) break;
      shown.delete(old);
      size -= b.size;
    }
  }

  return Object.freeze({
    configured,
    enabled,
    consent,
    subscribe,
    search,
    resolve,
    image,
  });
}
