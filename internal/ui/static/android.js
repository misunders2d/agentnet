// Android's trusted local page. Native owns SQLite/identity/transport; Comic
// remains the shared UI. Only bounded, origin-scoped OS actions cross this bridge.
(() => {
  'use strict';
  const bridge = window.AgentNetAndroid;
  if (!bridge || typeof bridge.postMessage !== 'function') return;
  const waiting = new Map();
  let next = 0, back = null, exporting = false, nativeVisible = true;
  const visibility = new Set(), connectionChanges = new Set();
  const request = (type, fields = {}) => new Promise((resolve, reject) => {
    const id = String(++next);
    waiting.set(id, { resolve, reject });
    try { bridge.postMessage(JSON.stringify({ id, type, ...fields })); }
    catch (error) { waiting.delete(id); reject(error); }
  });
  bridge.onmessage = event => {
    let reply;
    try { reply = JSON.parse(event.data); } catch (_) { return; }
    const pending = waiting.get(reply.id);
    if (!pending) return;
    waiting.delete(reply.id);
    if (reply.ok) pending.resolve(reply);
    else pending.reject(new Error(reply.error || 'Android could not complete this action.'));
  };
  const stage = async (operation, blob, fields = {}) => {
    const { transfer } = await request(operation + ':start', { ...fields, size: blob.size });
    try {
      for (let offset = 0; offset < blob.size; offset += 32768) {
        const bytes = new Uint8Array(await blob.slice(offset, offset + 32768).arrayBuffer());
        let raw = '';
        for (const byte of bytes) raw += String.fromCharCode(byte);
        await request(operation + ':chunk', { transfer, data: btoa(raw) });
      }
      await request(operation + ':finish', { transfer });
    } catch (error) {
      await request(operation + ':cancel', { transfer }).catch(() => {});
      throw error;
    }
  };
  // Timing only (mobile/core/openmarks.go): when the list and the chat loaded
  // after opening were drawn. Step names alone cross, for one minute.
  let openedAt = Date.now();
  const openStep = step => { request('open:step', { step }).catch(() => {}); };
  if (typeof PerformanceObserver === 'function') new PerformanceObserver(list => {
    if (Date.now() - openedAt > 60000) return;
    for (const entry of list.getEntries()) {
      const path = new URL(entry.name).pathname;
      const step = path.endsWith('/api/overview') ? 'list drawn' : /\/api\/(dm|thread)$/.test(path) ? 'chat drawn' : '';
      if (step) requestAnimationFrame(() => requestAnimationFrame(() => openStep(step)));
    }
  }).observe({ type: 'resource' });
  window.__agentnetPlatform = 'android';
  // The shell alone chooses release, URL and installer file. This hook
  // replaces the desktop-only HTTP route used by the shared loader.
  window.__agentnetNativeAppJSON = async (action, body) => {
    if (!['status', 'check', 'update'].includes(action)) throw new Error('Unsupported Android app action.');
    if (body !== undefined && (body === null || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).length)) {
      throw new Error('Android updates do not accept caller-supplied installation options.');
    }
    const reply = await request('app:' + action);
    if (!reply.result || typeof reply.result !== 'object' || Array.isArray(reply.result)) throw new Error('Android returned an invalid app result.');
    return reply.result;
  };
  window.__agentnetAndroid = Object.freeze({
    connection: () => request('connection:get'),
    onConnectionChange: fn => {
      connectionChanges.add(fn);
      return () => { connectionChanges.delete(fn); };
    },
    connectionAppSettings: () => request('connection:app-settings'),
    connectionSettings: () => request('connection:settings'),
    setConnection: enabled => request('connection:set', { enabled: !!enabled }),
    requestNotifications: () => request('notifications:request'),
    notificationStatus: () => request('notifications:status'),
    notificationSettings: () => request('notifications:settings'),
    copyText: text => request('clipboard:write', {text}),
    copyImage: async png => {
      if (!navigator.userActivation?.isActive) throw new Error('Tap Copy image to write to the clipboard.');
      const blob = await png;
      if (blob.type !== 'image/png') throw new Error('Android clipboard requires a PNG.');
      await stage('clipboard:image', blob);
    },
    legacyDrafts: () => request('drafts:legacy'),
    acknowledgeLegacyDraft: (key, value) => request('drafts:ack', {key, value}),
    scanQR: () => request('qr:scan'),
    // Whether the Android app is in the foreground. The WebView's own
    // document visibility can lag the activity, so skins check both.
    visible: () => nativeVisible,
    onVisibility: fn => {
      visibility.add(fn);
      return () => { visibility.delete(fn); };
    },
  });
  window.__agentnetOnBack = fn => {
    back = fn;
    return () => { if (back === fn) back = null; };
  };
  window.agentnetNativeBack = () => back ? !!back() : false;
  window.agentnetNativeConnectionChanged = () => {
    for (const fn of [...connectionChanges]) { try { fn(); } catch (_) { /* the skin's own */ } }
  };
  window.agentnetNativeVisibility = visible => {
    nativeVisible = !!visible;
    if (nativeVisible) { openedAt = Date.now(); openStep('page visible'); }
    for (const fn of [...visibility]) { try { fn(nativeVisible); } catch (_) { /* the skin's own */ } }
  };

  // The shared UI downloads already-decrypted bytes via an owned blob URL.
  // Use the Android document picker, never a raw filesystem path or URL loader.
  document.addEventListener('click', event => {
    const link = event.composedPath().find(node => node instanceof HTMLAnchorElement && node.hasAttribute('download'));
    if (!link || !link.href.startsWith('blob:' + location.origin + '/')) return;
    event.preventDefault();
    if (exporting) return;
    exporting = true;
    (async () => {
      const response = await fetch(link.href);
      if (!response.ok) throw new Error('Could not read this attachment. Try Download again.');
      const blob = await response.blob();
      await stage('export', blob, { name: link.download || 'attachment', mime: blob.type || 'application/octet-stream' });
    })().catch(error => {
      window.alert(error.message || 'Could not save this attachment.');
    }).finally(() => { exporting = false; });
  }, true);
})();
