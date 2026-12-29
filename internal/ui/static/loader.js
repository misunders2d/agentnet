// UI host v1 (docs/UI_SKINS.md). AgentNet is the core: the program and the
// documented skin contract this file serves. Every interface is a skin, a
// complete package loaded the same way: its manifest from the catalog
// (/assets/skins/index.json, plus the packages stored in this browser),
// its document rules (fonts) adopted by the page, its stylesheet and root
// inside a shadow tree of #skin, and its entry's mount/unmount. Built-in
// skins (Comic and Office) are packages too; only trust differs: a
// built-in one is trusted by this host's fixed list, any other one after
// the person accepts its exact digest. A shadow tree is styling isolation,
// not a sandbox: every skin runs with the page's full trust.
//
// Gallery and installed skins get the host's switcher (skinbar.mjs),
// with a step back to Comic. The built-in skins draw their own skin and
// workspace controls.
//
// Workspaces: when the program serves /assets/workspaces.mjs, the host keeps
// one shell with one immutable transport per membership (a home of this
// computer's AgentNet, or a browser enrollment with its own engine). What a
// skin holds when an operation starts (a send, an upload, a file open) stays
// bound to that membership: choosing another workspace never retargets it;
// the skin is mounted again over a host bound to the new one.
(async () => {
  "use strict";
  const page = document.getElementById("skin");
  let bar = null, controlsRoot = null;
  const browser = window.agentnetEngine;
  let openPortable;

  // ---- what the page waits for, and how long
  //
  // Start the catalog with the host modules. If the catalog and the
  // selected built-in manifest both stall, only the two packages shipped
  // with this host have pinned launch paths. Late catalogs and fonts still
  // take effect. Never guess the entry or trust of an installed skin.
  const CATALOG_WAIT = 100, MANIFEST_WAIT = 100, DOCUMENT_WAIT = 100, LATE = Symbol("late");
  const within = (promise, ms) => {
    let timer;
    return Promise.race([promise, new Promise((resolve) => { timer = setTimeout(resolve, ms, LATE); })]).finally(() => clearTimeout(timer));
  };
  const fetchJSON = (path, what) => fetch(path).then(async (r) => {
    if (!r.ok) throw new Error("Could not load " + what);
    return r.json();
  });

  // ---- the page is what a phone's keyboard leaves visible
  //
  // Android shrinks the layout viewport with the keyboard (index.html:
  // interactive-widget=resizes-content), so the page and every skin follow
  // it by themselves. iOS ignores that and shrinks only the visual
  // viewport: there the host sizes the page from it (--an-viewport-h, read
  // by core.css) and says how much of the screen's bottom the keyboard
  // covers (--an-keyboard, for a skin's fixed bottom popups). Both are the
  // host's own names, set on <html> and inherited into the skin's shadow
  // tree, and absent while nothing covers the page or the person zooms in.
  // Events only, no polling.
  const fitViewport = (vv) => {
    const style = document.documentElement.style;
    const fit = () => {
      if (innerHeight - vv.height > 1 && Math.abs(vv.scale - 1) < 0.01) {
        style.setProperty("--an-viewport-h", vv.height + "px");
        style.setProperty("--an-keyboard", Math.max(0, innerHeight - vv.height - vv.offsetTop) + "px");
        if (scrollX || scrollY) scrollTo(0, 0); // iOS scrolled the page to show the field; it fits now, so back to its top
      } else {
        style.removeProperty("--an-viewport-h");
        style.removeProperty("--an-keyboard");
      }
    };
    vv.addEventListener("resize", fit);
    vv.addEventListener("scroll", fit);
    fit();
  };
  if (window.visualViewport) fitViewport(window.visualViewport);

  // ---- one active tab for this page's saved state
  //
  // Drafts and send recovery live in this origin's localStorage, which has no
  // compare-and-set between tabs or windows. As in the browser device
  // (device.mjs, which holds its own lock before loading this file) and
  // Telegram Web, one page is active; another waits, writing nothing, until it
  // closes. Every host takes it, the desktop and Android shells included. A
  // plain browser without tab locks (missing, or the request refused) is
  // refused, as the browser device is. A native shell without them opens
  // read-only (saved-storage.ts): refusing it would take away its update and
  // Saved messages, and its own single-window guard cannot be relied on, so it
  // reads saved drafts and send recovery but writes neither: no message box,
  // no retry or discard of an unsent message (Cancel holds it).
  if (!browser) {
    const native = typeof window.__agentnetNativeAppJSON === "function" || window.__agentnetPlatform === "android";
    const say = (text) => { const p = document.createElement("p"); p.setAttribute("role", "status");
      p.style.cssText = "margin:2rem auto;max-width:32rem;padding:0 1rem;font:16px/1.5 system-ui,sans-serif"; p.textContent = text; document.body.prepend(p); return p; };
    let granted = false, note = null, refused = !navigator.locks;
    if (!refused) {
      const held = new Promise((resolve, reject) => {
        try { navigator.locks.request("agentnet-local-ui", () => { granted = true; resolve(); return new Promise(() => {}); }).catch(reject); } catch (e) { reject(e); }
      });
      const later = setTimeout(() => { if (!granted) note = say("AgentNet is open in another tab or window. Use that one, or close it to continue here: this one waits and changes nothing."); }, 300);
      try { await held; } catch { refused = true; }
      clearTimeout(later); note?.remove();
    }
    if (refused) {
      window.__agentnetSingleWindow = native ? "readonly" : "none";
      if (!native) { say("This browser cannot run AgentNet here: it lacks tab locks, so two tabs could overwrite each other's drafts. Try an up-to-date browser."); return; }
    } else window.__agentnetSingleWindow = "lock";
  }

  // The catalog is asked for here, alongside the host's own modules, and
  // after the viewport fitting: nothing that can fail comes before that.
  const catalogAsked = Date.now();
  const catalog = fetchJSON("/assets/skins/index.json", "the list of skins").then((list) => list.filter((s) => s && s.api === 1));
  catalog.catch(() => { /* seen where it is used */ });
  // Which skin opens and whether it needs consent: built-in skins are
  // trusted by the host's fixed list, never by a manifest (skin-choice.mjs).
  // These are the host's own fixed modules. Start their loads together
  // after taking the page lock. Skin packages still wait for trust below.
  const localSkinsModule = import("/assets/local-skins.mjs").catch(() => null);
  const galleryModule = import("/assets/skin-gallery.mjs").catch(() => null);
  const workspacesModule = import("/assets/workspaces.mjs").catch(() => null);
  const [
    { BUILT_IN, HOME, FRESH, mark, choose, trusted: isTrusted, takenName },
    { parseLink, linkTo, matchingWorkspace, checkTarget },
    { daemonDriveProvider, boundDriveProvider },
    { browserBackNavigation },
  ] = await Promise.all([
    import("/assets/skin-choice.mjs"),
    import("/assets/conversation-links.mjs"),
    import("/assets/drivespace.mjs"),
    import("/assets/browser-back.mjs"),
  ]);
  // Leaving the page starts no API request and ends those it still waits
  // on. From beforeunload until the next document commits (pagehide), WebKit
  // refuses every load the page starts (CachedResource::load: the frame's
  // load is provisional) and reports each as a page error ("Fetch API cannot
  // load ... due to access control checks"); work still running then, such
  // as a view mounting or a refresh after an answer, would start them. From
  // beforeunload a new request is an ordinary refused request instead, which
  // every caller already handles, and pagehide ends those under way (the
  // browser cuts them off silently by then anyway). A navigation that does
  // not happen leaves the page in use (Android's WebView cancels every
  // external link after beforeunload and hands it to another app; a
  // download, a mail link): it asks again on the person's next input, on
  // focus or on becoming visible again, and at the latest once a navigation
  // has not committed within 2 s, so live updates never stall. A page
  // restored from the back/forward cache asks again with a fresh signal.
  let leaving = new AbortController(), unloading = 0;
  const stay = () => { clearTimeout(unloading); unloading = 0; };
  addEventListener("beforeunload", () => { clearTimeout(unloading); unloading = setTimeout(stay, 2000); });
  for (const kind of ["pointerdown", "keydown"]) addEventListener(kind, stay, true);
  addEventListener("focus", stay); // the window's own focus, not an element's a script moves it to
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") stay(); });
  addEventListener("pagehide", () => leaving.abort());
  addEventListener("pageshow", (e) => { stay(); if (e.persisted) leaving = new AbortController(); });
  const pageFetch = (url, init = {}) => unloading ? Promise.reject(new DOMException("The page is being left.", "AbortError"))
    : fetch(url, init.signal ? init : { ...init, signal: leaving.signal });
  const json = async (path, body) => {
    if (!path.startsWith("/api/")) throw new Error("Expected an AgentNet API path");
    if (browser) return browser.api(path, body);
    const r = await pageFetch(path, body === undefined ? {} : { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    if (!r.ok) throw Object.assign(new Error((await r.text()).trim() || r.statusText), { status: r.status }); // as a workspace's host does: an answer is not a lost request
    return r.json();
  };
  const nativeAppJSON = typeof window.__agentnetNativeAppJSON === "function" ? window.__agentnetNativeAppJSON : null;
  const nativeFileDrop = typeof window.__agentnetSubscribeFileDrop === "function" ? window.__agentnetSubscribeFileDrop : null;
  const appJSON = async (path, body) => {
    if (browser) throw new Error("Open the AgentNet app for this computer's settings.");
    if (nativeAppJSON) {
      const action = { "/api/app/status": "status", "/api/app/check": "check", "/api/app/update": "update", "/api/app/cli": "cli" }[path];
      if (!action) throw new Error("Unknown app action.");
      return nativeAppJSON(action, body);
    }
    const response = await fetch(path, body === undefined ? {} : { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    if (!response.ok) throw new Error((await response.text()).trim() || response.statusText);
    return response.json();
  };
  // single is the one-workspace transport of a program without the
  // workspace module.
  const single = {
    platform: browser ? "browser" : "daemon", api: json,
    workspace: { id: "default", name: "This computer", endpoint: location.origin, address: "", realm: "", handle: "", state: "enrolled" },
    listen(fn) {
      if (browser) return browser.listen((seq, keys) => fn({ type: "change", seq, ...(keys ? { keys } : {}) }));
      const es = new EventSource("/events");
      for (const kind of ["change", "typing", "presence"]) es.addEventListener(kind, (e) => fn({ type: "change", seq: Number(e.data), ...(kind === "change" ? {} : { hint: kind }) }));
      es.addEventListener("restart", () => { es.close(); fn({ type: "restart" }); });
      es.onerror = () => { es.close(); fn({ type: "disconnect" }); };
      return () => es.close();
    },
    async file(id, index, dir) { // dir: the message's own dir ("in" or "out"); it makes the reference exact
      const q = dir ? "&dir=" + encodeURIComponent(dir) : "";
      if (browser) return json("/api/file?id=" + encodeURIComponent(id) + "&i=" + index + q);
      const r = await fetch("/api/files/" + encodeURIComponent(id) + "/" + index + (dir ? "?dir=" + encodeURIComponent(dir) : ""));
      if (!r.ok) throw new Error((await r.text()).trim() || r.statusText);
      return { bytes: new Uint8Array(await r.arrayBuffer()) };
    },
    async stage(file) {
      if (browser) return { name: file.name, size: file.size, arrayBuffer: () => file.arrayBuffer() };
      const r = await fetch("/api/upload?name=" + encodeURIComponent(file.name), { method: "POST", headers: { "Content-Type": "application/octet-stream" }, body: file });
      if (!r.ok) throw new Error((await r.text()).trim() || r.statusText);
      return (await r.json()).id;
    },
  };

  single.drive = boundDriveProvider(browser ? browser.driveService() : daemonDriveProvider(json, (path, init) => fetch(path, init)));

  // ---- what every host carries: notification routing, the catalog
  //
  // onOpen(fn, kinds): fn(target, kind, context). Every skin gets "channel"
  // (a browser notification's channel) and "conversation" (a DM id);
  // "message" ({conv, dir} in context) and "review" only when it lists
  // them. A destination the skin does not take is offered by the host's
  // switcher, with the way to open it in Comic.
  let openHandler = null, openKinds = new Set(), pendingChannel;
  const deliverChannel = (chan) => { if (openHandler) openHandler(chan, "channel"); else pendingChannel = chan; };
  window.agentnetOpen = deliverChannel; // device.mjs: a notification was clicked
  const skinsListeners = new Set();
  const go = (id, hash) => { const u = new URL(location.href); u.searchParams.set("skin", id); if (hash !== undefined) u.hash = hash; location.assign(u); };
  // The release serving this page, as its overviews say (host.api below), and
  // the gallery's release comparison once its module has loaded.
  let runningVersion = "", newerRelease = null, updateGallerySkins = () => {};
  // galleryUpdated: what the open skin does once this page's gallery update
  // stored new versions (set after the skin mounts; MEL-819).
  let galleryUpdated = () => {}, galleryStored = null;
  // Writes this page has under way through any workspace's host: API
  // requests with a body, staged uploads, video preparation and Drive
  // uploads. A skin update waits for none of them to be running.
  let writing = 0;
  const writeSettled = new Set();
  const tracked = (fn) => (...args) => {
    writing++;
    let done = false;
    const settle = () => { if (done) return; done = true; writing--; for (const f of [...writeSettled]) { try { f(); } catch (_) { /* its own */ } } };
    try {
      const r = fn(...args);
      if (r && typeof r.then === "function") { r.then(settle, settle); return r; }
      settle(); return r;
    } catch (e) { settle(); throw e; }
  };
  const onBack = window.__agentnetPlatform === "android" ? window.__agentnetOnBack : !nativeAppJSON ? browserBackNavigation() : undefined;
  const mediaReady = window.__agentnetBundledMediaReady;
  const common = {
    version: 1,
    ...(typeof mediaReady === "function" ? { waitForMediaPlayback: () => mediaReady() } : {}),
    ...(onBack ? { onBack } : {}),
    openLink: (value) => openPortable(value),
    ...(window.__agentnetPlatform === "android" ? { platform: "android", android: window.__agentnetAndroid, onBack: window.__agentnetOnBack } : {}),
    ...(typeof window.__agentnetNativeClipboardImage === "function" ? { clipboardImage: () => window.__agentnetNativeClipboardImage() } : {}),
    ...(typeof window.__agentnetNativeClipboardText === "function" ? { clipboardText: () => window.__agentnetNativeClipboardText() } : {}),
    // A native window without tab locks writes no saved drafts or sends (above; saved-storage.ts).
    ...(window.__agentnetSingleWindow === "readonly" ? { savedReadOnly: true } : {}),
    // Computer-wide app actions stay on this loopback origin; switching a
    // workspace never sends an updater request to a remote membership.
    appControlsAvailable: !!nativeAppJSON,
    appStatus: () => appJSON("/api/app/status"),
    appCheckUpdate: () => appJSON("/api/app/check"),
    appUpdate: () => appJSON("/api/app/update", {}),
    appReplaceCommand: () => appJSON("/api/app/cli", { replace: true }),
    onOpen(fn, kinds) {
      openHandler = typeof fn === "function" ? fn : null;
      openKinds = new Set(["channel", "conversation", ...(Array.isArray(kinds) ? kinds.filter((k) => k === "message" || k === "review" || k === "topic" || k === "thread") : [])]);
      if (openHandler && pendingChannel !== undefined) { const c = pendingChannel; pendingChannel = undefined; openHandler(c, "channel"); }
    },
    skins: [],
    onSkinsChange(fn) { skinsListeners.add(fn); return () => { skinsListeners.delete(fn); }; },
    selectSkin(id) {
      const skin = common.skins.find((s) => s.id === id);
      if (!skin) throw new Error("Unknown skin");
      // Once this page knows its release (from an overview), a package that
      // names a newer one is not chosen (static/skins.go does the same for
      // installed packages; a browser-local one would otherwise still run).
      if (skin.agentnet && newerRelease && newerRelease(skin.agentnet, runningVersion)) throw new Error("This skin needs AgentNet " + skin.agentnet + " or newer. Update AgentNet first.");
      go(id);
    },
  };
  // The browser-local package manager (local-skins.mjs): the same consent
  // and storage rules wherever a skin draws it.
  const localSkins = await localSkinsModule;
  let offered = [];
  const refreshSkins = async () => {
    const local = localSkins ? await localSkins.catalog().catch(() => []) : [];
    // builtin is the host's word, set by mark from its own list, never a manifest's.
    // Every immutable workspace host keeps this SAME array reference.
    common.skins.splice(0, common.skins.length, ...offered.map(mark), ...local.filter((s) => s.local && !takenName(s.name)).map(mark));
    for (const fn of [...skinsListeners]) { try { fn(); } catch (_) { /* one listener's failure is its own */ } }
  };
  if (localSkins) common.manageLocalSkins = (root) => localSkins.manager(root, { changed: refreshSkins });
  // The skin gallery (skin-gallery.mjs): published packages from one fixed
  // repository, verified, stored like an import; choosing one asks for trust.
  // The running version comes from the overviews this page has read. Once
  // this page knows it, every gallery skin stored here is updated to its
  // newest compatible version, keeping trust given to the version replaced.
  const galleryAPI = await galleryModule;
  if (galleryAPI) try {
    const { gallery, newer, updateInstalled } = galleryAPI;
    newerRelease = newer;
    const trust = {
      get: (id) => localStorage.getItem("agentnet.skin.trusted." + id),
      set: (id, digest) => localStorage.setItem("agentnet.skin.trusted." + id, digest),
    };
    common.gallery = gallery({ running: () => runningVersion, changed: refreshSkins, trust });
    let started = false;
    updateGallerySkins = () => {
      if (started || !runningVersion) return;
      started = true; // once per page; the next open checks again
      updateInstalled(common.gallery, localSkins, (id) => {
        if (id !== selected?.id || !selected.local || !workspaces?.state) return;
        const from = selected.digest;
        return { from, ready: (next) => { galleryStored = { next, from }; galleryUpdated(next, from); } };
      }).catch(() => { /* offline or unsupported: next open */ });
    };
  } catch (_) { /* a program without it: import still works */ }

  // ---- workspaces: one shell, immutable bound transports
  //
  // The daemon's page lists its memberships from the program; a browser
  // device brings its own shell and enrollments (device.mjs). Without the
  // module there is one workspace on the single transport.
  let shell = null, bindKlipy, activeMedia;
  const memberships = window.agentnetWorkspaces || null;
  try {
    const ws = await workspacesModule;
    bindKlipy = ws?.bindKlipy;
    if (ws && memberships) shell = memberships.shell;
    else if (!browser && ws) { shell = new ws.WorkspaceShell({ fetch: pageFetch }); await shell.load(); }
  } catch (e) { shell = null; }
  if (shell && !shell.active) shell = null; // nothing enrolled: the single transport
  const entryOf = (id) => shell && shell.members.get(id);
  // Reconnect routes a membership disconnected here again: this computer's
  // program only (a browser enrollment has no program to ask).
  const canReconnect = !!shell && !memberships && typeof shell.reconnect === "function";
  // Rename sets this device's own label of a membership ("" clears it, and
  // the workspace's own name shows): wherever the shell can keep it.
  const canRename = !!shell && (!memberships || typeof shell.renameBrowser === "function");
  const workspaces = shell ? Object.freeze({
    list: () => shell.list(),
    active: () => shell.active,
    has: (id) => !!(entryOf(id) && entryOf(id).connected), // known and connected here, by local registration only
    select: (id) => { if (!workspaces.has(id)) throw new Error("Unknown workspace"); switchTo(id); },
    state: (id) => shell.state(id), // this membership's own view state (drafts, open conversation), kept by the skin
    onChange: (fn) => shell.onChange(fn),
    join: (body) => (memberships ? memberships.join(body) : shell.join(body)),
    disconnect: (id) => (memberships ? memberships.disconnect(id) : shell.disconnect(id)),
    ...(canReconnect ? {
      disconnected: () => shell.disconnected(), // memberships disconnected here, with their state
      reconnect: (id) => shell.reconnect(id),
    } : {}),
    ...(canRename ? { rename: (id, name) => shell.rename(id, name) } : {}),
  }) : null;
  const switchTo = (id) => { if (id !== shell.active) shell.select(id); };

  // hostFor binds one membership: the transport is that membership's own
  // and never changes; what the host adds (skins, notification routing,
  // the workspace list) is the same for every one. The identity a
  // membership proved in its overview is what host.reconnect checks.
  const known = new Map(); // membership id -> { address, fingerprint } from its own overview
  // The skin bar's listeners: each overview a skin reads (it reads one on
  // its changes anyway) also tells the bar its workspace's name, so the bar
  // reads none per change of its own.
  const overviewSeen = new Set();
  const canRebind = !!shell && !memberships && !browser && typeof shell.recoverNative === "function";
  let remount = null, rebinding = null;
  const hostFor = (id, active = false) => {
    const bound = shell ? shell.bind(id) : single;
    const wid = bound.workspace.id;
    const media = active ? bindKlipy?.(bound.workspace, () => import("/assets/klipy.mjs")) : undefined;
    if (active) { activeMedia?.close(); activeMedia = media; }
    const write = tracked((path, body) => bound.api(path, body));
    const api = async (path, body) => {
      let r = await (body === undefined ? bound.api(path, body) : write(path, body));
      // Any overview read (with or without query) proves this membership's
      // identity for reconnect and names it in the switcher.
      if (body === undefined && path.split("?")[0] === "/api/overview" && r) {
        if (window.agentnet === host) media?.accept(r);
        if ("klipy_client_key" in r) { const { klipy_client_key, ...view } = r; r = view; }
        if (typeof r.version === "string") { runningVersion = r.version; updateGallerySkins(); }
        if (r.me && r.me.fingerprint) known.set(wid, { address: r.me.address, fingerprint: r.me.fingerprint });
        for (const fn of [...overviewSeen]) { try { fn(wid, r); } catch (_) { /* the bar's own */ } }
      }
      return r;
    };
    const controls = { open(trigger) { if (window.agentnet === host) bar?.open(trigger); },
      claim(root) { return window.agentnet === host && root === controlsRoot && root.isConnected ? bar.claim() : () => {}; } };
    const writes = { ...(typeof bound.stage === "function" ? { stage: tracked((...a) => bound.stage(...a)) } : {}),
      ...(typeof bound.prepareVideo === "function" ? { prepareVideo: tracked((...a) => bound.prepareVideo(...a)) } : {}),
      ...(bound.drive && typeof bound.drive.driveUpload === "function" ? { drive: Object.freeze({ ...bound.drive, driveUpload: tracked((...a) => bound.drive.driveUpload(...a)) }) } : {}) };
    const host = Object.freeze(Object.assign({}, bound, common, writes, { api, klipy: media?.api, workspaces, linkTo: (target) => linkTo(workspaces?.list().find(w=>w.id===wid)?.realm || bound.workspace.realm, target) }, bar ? { controls } : {}, nativeFileDrop && bound.platform === "daemon" ? { onFileDrop: handler => nativeFileDrop(drop => window.agentnet === host && handler(drop)) } : {}, canRebind && bound.platform === "daemon" ? { reconnect: () => rebind(host) } : {}));
    return host;
  };
  // rebind: this computer's program restarted and retired the membership's
  // handle. The host binds the same membership again, only when the
  // program still names it with the same endpoint, realm, address and key
  // it proved before, and mounts the skin again over the new binding.
  // Nothing under way is retargeted or replayed: the old host's staged
  // files and sends stay with the old binding.
  const rebind = (host) => {
    if (rebinding) return rebinding;
    rebinding = (async () => {
      const id = host.workspace.id;
      if (window.agentnet !== host || shell.active !== id) throw new Error("Workspace changed during reconnect");
      const before = entryOf(id);
      await shell.recoverNative(id, known.get(id));
      if (shell.active !== id) throw new Error("Workspace changed during reconnect");
      if (entryOf(id) === before) return; // the same binding still holds
      window.agentnet = hostFor(id, true);
      if (remount) await remount();
    })().finally(() => { rebinding = null; });
    return rebinding;
  };
  window.agentnet = hostFor(shell ? shell.active : "default", true); // the host bound to the workspace shown now (the host's own pointer)
  if (shell) shell.onChange((e) => { window.agentnet = hostFor(e.id, true); }); // new operations take the new host; ones under way keep theirs

  // ---- the host's own pages and parts
  const text = (tag, value, cls) => { const e = document.createElement(tag); e.textContent = value; if (cls) e.className = cls; return e; };
  const button = (label, fn, cls) => { const b = text("button", label, "btn" + (cls ? " " + cls : "")); b.type = "button"; b.onclick = fn; return b; };
  // Read the exact local row in parallel with skin startup. This display is
  // independent of the skin's refreshed view and never acknowledges a read.
  let notificationPreview = null;
  const clearNotificationPreview = (opening = notificationPreview) => {
    if (opening && notificationPreview === opening) {
      opening.panel?.remove();
      notificationPreview = null;
    }
  };
  const previewNotification = (hash) => {
    if (window.__agentnetPlatform !== "android" || !hash.startsWith("#msg=")) return null;
    if (notificationPreview?.hash === hash) return notificationPreview;
    clearNotificationPreview();
    const fields = new URLSearchParams(hash.slice(1));
    const keys = [...fields.keys()];
    const id = fields.get("msg"), conv = fields.get("conv") || "", dir = fields.get("dir");
    const wid = fields.get("workspace") || shell?.active || "default";
    if (!/^[0-9a-f]{32}$/.test(id || "") || conv && !/^[0-9a-f]{64}$/.test(conv) ||
      dir !== "in" && dir !== "out" || new Set(keys).size !== keys.length ||
      keys.some(key => !["msg", "conv", "dir", "workspace"].includes(key)) ||
      (workspaces ? !workspaces.has(wid) || shell.active !== wid : wid !== "default")) return null;
    const bound = shell ? shell.bind(wid) : single;
    const binding = entryOf(wid);
    const opening = { hash, wid, panel: null, delivered: false };
    notificationPreview = opening;
    const query = new URLSearchParams({ id, conv, dir });
    void bound.api("/api/notify/message?" + query).then((message) => {
      if (notificationPreview !== opening || !message?.body ||
        (!opening.delivered && location.hash !== hash) ||
        (shell && (!workspaces.has(wid) || shell.active !== wid || entryOf(wid) !== binding))) return;
      const panel = text("section", "", "skin-message-landing");
      panel.setAttribute("role", "status");
      panel.dataset.notificationMessage = id;
      panel.append(text("strong", message.title), text("p", message.body));
      opening.panel = panel;
      document.body.append(panel);
    }).catch(() => {}); // the ordinary exact route reports unavailable messages
    return opening;
  };
  const previewCurrentNotification = () => {
    const hash = location.hash;
    if (notificationPreview?.hash !== hash) clearNotificationPreview();
    previewNotification(hash);
  };
  if (window.__agentnetPlatform === "android") {
    window.addEventListener("hashchange", previewCurrentNotification);
    previewCurrentNotification();
  }
  window.addEventListener("pagehide", () => clearNotificationPreview());
  document.addEventListener("pointerdown", () => clearNotificationPreview(), true);
  if (shell) shell.onChange(({ id }) => { if (notificationPreview?.wid !== id) clearNotificationPreview(); });
  const link = (href, into) => new Promise((resolve, reject) => {
    const l = document.createElement("link"); l.rel = "stylesheet"; l.href = href;
    l.onload = () => resolve(l); l.onerror = () => reject(new Error("Could not load " + href));
    into.append(l);
  });
  const card = (into, { title, lines, actions, mark, alert }) => {
    const gate = text("div", "", "skin-gate");
    const c = text("section", "", "skin-card");
    if (alert) c.setAttribute("role", "alert");
    const h = text("h1", title); h.id = "skin-gate-title"; c.setAttribute("aria-labelledby", h.id);
    if (mark) { const m = text("span", mark, "skin-card-mark"); m.setAttribute("aria-hidden", "true"); c.append(m); }
    c.append(h, ...lines);
    const row = text("div", "", "skin-card-actions"); row.append(...actions); c.append(row);
    gate.append(c);
    into.replaceChildren(gate);
    (actions[0] || h).focus();
  };
  // loadDocumentRules: a package's document rules (manifest "document"). The
  // page keeps only its @font-face and @property rules, with every URL
  // resolved inside the package; anything else in it is dropped. Browsers
  // ignore both kinds inside a shadow tree, so they apply at document level.
  const loadDocumentRules = async (href, base) => {
    const r = await fetch(href);
    if (!r.ok) throw new Error("Could not load the skin’s fonts");
    const parsed = new CSSStyleSheet();
    parsed.replaceSync(await r.text()); // never follows @import
    const kept = new CSSStyleSheet(), inside = new URL(base, location.href);
    for (const rule of parsed.cssRules) {
      if (typeof CSSPropertyRule !== "undefined" && rule instanceof CSSPropertyRule) kept.insertRule(rule.cssText, kept.cssRules.length);
      else if (rule instanceof CSSFontFaceRule) {
        let ok = true;
        const css = rule.cssText.replace(/url\(\s*(["']?)([^"')]*)\1\s*\)/g, (_, q, u) => {
          const abs = new URL(u, new URL(href, location.href));
          if (abs.origin !== inside.origin || !abs.pathname.startsWith(inside.pathname)) ok = false;
          return 'url("' + abs.href + '")';
        });
        if (ok) kept.insertRule(css, kept.cssRules.length);
      }
    }
    return kept;
  };
  let documentSheet = null;
  const useDocumentRules = (sheet) => {
    if (documentSheet === sheet) return;
    const sheets = [...document.adoptedStyleSheets].filter((rule) => rule !== documentSheet);
    if (sheet) sheets.push(sheet);
    document.adoptedStyleSheets = sheets;
    documentSheet = sheet;
  };

  let selected = null, surface = page, homeName = "Comic", fallback = false;
  try {
    let saved = null, packageChoice = false;
    try { saved = localStorage.getItem("agentnet.skin"); packageChoice = localStorage.getItem("agentnet.skin.package") === saved; } catch (_) { /* local preference */ }
    const query = new URL(location.href).searchParams.get("skin");
    const listed = await within(catalog, Math.max(0, catalogAsked + CATALOG_WAIT - Date.now())).catch(() => LATE);
    if (listed !== LATE) offered = listed;
    else {
      // A late catalog must not force a different built-in skin. Fetch the
      // selected built-in (Office for a fresh profile) from its fixed path.
      // Comic remains the fallback for a skin that needs the full catalog.
      const requested = query || saved || FRESH;
      const builtin = requested === "local:" + FRESH ? FRESH : BUILT_IN.includes(requested) ? requested : HOME;
      const own = fetchJSON("/assets/skins/" + builtin + "/skin.json", "Built-in skin").then((m) => {
        if (!m || m.api !== 1 || m.id !== builtin) throw new Error("This program could not open its built-in skin");
        return [m];
      });
      own.catch(() => { /* seen by Promise.any, or the list answered */ });
      // Both failed: the list's own failure says why, as before.
      const first = await within(Promise.any([catalog.then((list) => ({ list })), own.then((list) => ({ list, own: true }))]), MANIFEST_WAIT)
        .catch((e) => { throw e.errors[0]; });
      // TestBuiltinSkinCatalog pins these fields for both built-in packages.
      offered = first === LATE ? [{
        id: builtin, name: builtin === HOME ? "Comic" : "Office", api: 1,
        entry: "entry.mjs", style: "style.css", document: "document.css",
      }] : first.list;
      if (first === LATE || first.own) {
        fallback = true;
        catalog.then((list) => { offered = list; return refreshSkins(); }).catch(() => { /* the built-in skin stays open */ });
      }
    }
    await refreshSkins();
    // A choice saved before Comic was a package ("default", "classic")
    // opens Comic and is rewritten once; ?skin=default names Comic too.
    const choice = choose(common.skins, { query, saved, packageChoice });
    const home = choice.home;
    if (!choice.selected || (!home && !choice.selected.builtin)) throw new Error("This program has no Comic skin");
    if (home) homeName = home.name;
    if (choice.save) try { localStorage.setItem("agentnet.skin", choice.save); } catch (_) { /* local preference */ }
    selected = choice.selected;

    // The switcher over every skin not built in (Comic and Office carry
    // their own skin choice in Settings): before trust is asked, so the way
    // back is there from the first moment.
    if (!selected.builtin) {
      const { mountSkinBar } = await import("/assets/skinbar.mjs");
      bar = mountSkinBar(document.body, {
        skins: () => common.skins, selected, home, choose: (id) => go(id), host: () => window.agentnet, workspaces,
        manage: common.manageLocalSkins || null, overviews: (fn) => { overviewSeen.add(fn); return () => overviewSeen.delete(fn); },
      });
      await bar.ready; // No unstyled host controls before the skin’s first paint.
      window.agentnet = hostFor(shell ? shell.active : "default", true);
    }

    let trusted = isTrusted(selected, null);
    if (!trusted) try { trusted = isTrusted(selected, localStorage.getItem("agentnet.skin.trusted." + selected.id)); } catch (_) { /* ask */ }
    if (!trusted) await new Promise((resolve) => {
      const digest = text("p", "Fingerprint " + selected.digest.slice(0, 16) + "…" + selected.digest.slice(-8), "skin-card-digest");
      card(page, {
        title: "Use the skin “" + selected.name + "”?", mark: "✦",
        lines: [
          text("p", "This skin was made by someone else. It can read your chats and act as you, including sending messages and approving work. Use it only if you trust whoever made it."),
          text("p", (selected.local ? "It is stored in this browser" : "It is installed on this computer") + ". You are asked again whenever it changes, except when the skin gallery updates a version you trusted."),
          digest,
        ],
        actions: [
          button("Use this skin", (event) => {
            event.currentTarget.disabled = true;
            event.currentTarget.textContent = "Opening " + selected.name + "…";
            try { localStorage.setItem("agentnet.skin.trusted." + selected.id, selected.digest); } catch (_) {} resolve();
          }, "primary"),
          button("Use " + homeName, () => go(HOME)),
        ],
      });
    });
    if (selected.local) await localSkins.activate();
    // Versions a gallery update replaced, except the one this page opens.
    if (localSkins) localSkins.prune(selected.local ? [selected.digest] : []).catch(() => { /* next open */ });
    let base = selected.local ? "/local-skins/" + selected.digest + "/" : "/assets/skins/" + selected.id + "/";
    let documentReady;
    if (selected.document) {
      // A failure seen before the skin mounts stops it, as always; the rules
      // arriving after DOCUMENT_WAIT are adopted then, and a late failure
      // leaves the fallback fonts.
      const opening = selected;
      const rules = loadDocumentRules(base + selected.document, base).then((sheet) => {
        if (selected === opening) useDocumentRules(sheet);
      });
      documentReady = within(rules, DOCUMENT_WAIT);
    }
    page.replaceChildren();
    surface = page.attachShadow({ mode: "open" });
    // Start independent downloads together. Insert the base sheet first for
    // the cascade, and keep skin evaluation behind the stylesheet barrier.
    const entry = base + selected.entry;
    const preload = document.createElement("link");
    preload.rel = "modulepreload";
    preload.href = entry;
    document.head.append(preload);
    let sheet, module;
    try {
      [, sheet] = await Promise.all([
        link("/assets/skin-base.css", surface),
        selected.style ? link(base + selected.style, surface) : null,
        documentReady,
      ]);
      module = await import(entry);
    } finally {
      preload.remove();
    }
    if (typeof module.mount !== "function") throw new Error("This skin has no mount function");

    // mountSkin gives the skin a fresh root over the host of the workspace
    // shown now. On a workspace switch (or a rebind) it is mounted again:
    // unmount first, and what it held for the old membership goes out with
    // its root; operations it started keep the host they started with.
    let root = null, rootModule = null, mountedHost = null, mounting = Promise.resolve();
    const mountSkin = async () => {
      bar?.reset(); controlsRoot = null;
      mountedHost = null; openHandler = null; openKinds = new Set();
      if (root) { if (rootModule && typeof rootModule.unmount === "function") { try { await rootModule.unmount(root); } catch (_) { /* replaced anyway */ } } root.remove(); }
      root = document.createElement("div");
      root.id = "skin";
      root.className = "skin-root";
      surface.append(root);
      controlsRoot = root;
      rootModule = module; // the package that draws this root, whose unmount it gets
      const host = window.agentnet;
      await module.mount(root, host);
      if (!openHandler) throw new Error("This skin must register notification handling with host.onOpen");
      mountedHost = host;
    };
    const failed = (e) => {
      bar?.reset(); controlsRoot = null;
      const box = text("div", ""); box.className = "skin-root";
      if (root) root.replaceWith(box); else surface.append(box);
      root = box;
      card(box, { title: "Couldn’t open " + selected.name, lines: [text("p", e.message || "Loading failed.")], alert: true,
        actions: selected.id === HOME ? [button("Reload", () => location.reload(), "primary")] : [button("Use " + homeName, () => go(HOME), "primary"), button("Reload", () => location.reload())] });
    };
    remount = () => (mounting = mounting.then(mountSkin).catch(failed));
    await mountSkin();
    if (shell) shell.onChange(() => { remount(); });

    // ---- a gallery update of the skin shown now (MEL-819)
    //
    // This open's gallery check can stage a verified compatible replacement
    // of the skin on screen. The replacement can open in place if the exact
    // version it replaces is still trusted. It is mounted the way a workspace
    // switch mounts it, so the skin keeps its open chat, drafts and attached
    // files in its workspace's state. It waits while that would interrupt
    // anything: a write or upload under way, a pressed pointer, a dialog or
    // menu open, or typing in a field of a visible page; each of those
    // ending tries again (events, never a timer). Without a workspace to keep
    // that state in, the next open shows it. The installed version and trust
    // are advanced only after the replacement has mounted successfully.
    if (selected.local && workspaces && workspaces.state) {
      let pending = null, pressed = false, finished = false, queued = false;
      const trustKey = "agentnet.skin.trusted." + selected.id;
      const trustedDigest = (skin) => {
        try { return isTrusted(skin, localStorage.getItem(trustKey)); } catch (_) { return false; }
      };
      const discard = (next, from) => localSkins.discardUpdate(next.id, from, next.digest).catch(() => { /* prune on a later open */ });
      const surfaces = [surface, bar?.element.shadowRoot].filter(Boolean);
      const editing = () => surfaces.some(({ activeElement: a }) => a && (a.isContentEditable || a.matches('input, textarea, select, [role="textbox"]')));
      const foreground = () => !!root && [...root.querySelectorAll('dialog[open],[role="dialog"],[role="alertdialog"],[role="menu"],[role="listbox"]')].some((el) => el.getClientRects().length > 0);
      const busy = () => writing > 0 || !!rebinding || pressed || bar?.busy() || foreground() || (document.visibilityState === "visible" && editing());
      const listen = [["pointerdown", () => { pressed = true; }], ["pointerup", () => { setTimeout(() => { pressed = false; attempt(); }); }], ["pointercancel", () => { pressed = false; attempt(); }],
        ["focusout", () => setTimeout(attempt)], ["keyup", () => attempt()], ["visibilitychange", () => attempt()]];
      const inside = [["close", () => attempt()], ["animationend", () => attempt()], ["transitionend", () => attempt()]];
      const stop = () => {
        finished = true; pending = null;
        for (const [k, f] of listen) document.removeEventListener(k, f, true);
        for (const target of surfaces) for (const [k, f] of inside) target.removeEventListener(k, f, true);
        writeSettled.delete(attempt);
      };
      // attempt runs on those events; it swaps at most once per page.
      const attempt = () => {
        if (!pending || finished || queued || busy()) return;
        queued = true;
        mounting = mounting.then(async () => {
          if (!pending || finished || busy()) { queued = false; return; }
          const { next, from, nextBase, nextSheet, nextModule, nextDocument } = pending;
          const current = await localSkins.hasUpdate(next.id, from, next.digest).catch(() => false);
          queued = false;
          if (!current || !trustedDigest(selected)) {
            stop(); nextSheet?.remove(); await discard(next, from); return;
          }
          if (busy()) return;
          stop();
          const was = { module, sheet, base, selected, documentSheet };
          if (was.sheet) was.sheet.media = "not all";
          if (nextSheet) nextSheet.media = "";
          useDocumentRules(nextDocument);
          module = nextModule; sheet = nextSheet; base = nextBase; selected = next;
          try {
            await mountSkin();
            if (!await localSkins.commitUpdate(next.id, was.selected.digest, next.digest, () => trustedDigest(was.selected))) {
              throw new Error("The installed skin changed during the update");
            }
            try { if (trustedDigest(was.selected)) localStorage.setItem(trustKey, next.digest); } catch (_) { /* ask next open */ }
            was.sheet?.remove();
            bar?.setSelected(next);
            refreshSkins().catch(() => { /* next open */ });
          } catch (_) {
            module = was.module; sheet = was.sheet; base = was.base; selected = was.selected;
            nextSheet?.remove();
            useDocumentRules(was.documentSheet);
            if (was.sheet) was.sheet.media = "";
            try { await mountSkin(); } finally { await discard(next, from); }
          }
        }).catch(failed);
      };
      galleryUpdated = async (next, from) => {
        if (finished || pending) return;
        if (next.id !== selected.id || selected.digest !== from || next.api !== 1 ||
            (next.agentnet && newerRelease && newerRelease(next.agentnet, runningVersion)) || !trustedDigest(selected)) {
          await discard(next, from); return;
        }
        finished = true; // one try per page, whatever happens next
        const nextBase = "/local-skins/" + next.digest + "/";
        let nextSheet = null;
        try {
          const nextDocument = next.document ? await loadDocumentRules(nextBase + next.document, nextBase) : null;
          // Loaded now, applied only when it opens: the running version keeps its look.
          if (next.style) { nextSheet = document.createElement("link"); nextSheet.rel = "stylesheet"; nextSheet.media = "not all"; nextSheet.href = nextBase + next.style;
            await new Promise((resolve, reject) => { nextSheet.onload = resolve; nextSheet.onerror = () => reject(new Error("Could not load " + nextSheet.href)); surface.append(nextSheet); }); }
          const nextModule = await import(nextBase + next.entry);
          if (typeof nextModule.mount !== "function") throw new Error("This skin has no mount function");
          finished = false;
          pending = { next, from, nextBase, nextSheet, nextModule, nextDocument };
          for (const [k, f] of listen) document.addEventListener(k, f, true);
          for (const target of surfaces) for (const [k, f] of inside) target.addEventListener(k, f, true);
          writeSettled.add(attempt);
          attempt();
        } catch (_) { nextSheet?.remove(); await discard(next, from); /* the installed version stays */ }
      };
      if (galleryStored) galleryUpdated(galleryStored.next, galleryStored.from); // stored while the skin was mounting
    }

    // A notification's destination: #conv=<64 hex>, #msg=<32 hex>[&conv=…][&dir=in|out]
    // or #review, each with an optional &workspace=<id>. The workspace must
    // be one registered here; an unknown one opens nothing (never the
    // current workspace instead).
    let routeNotice;
    const notice = (words, action, fragment = location.hash) => {
      if (bar) { bar.notify(words, action ? { label: action, run: () => go(HOME, fragment) } : null); return; }
      if (!routeNotice) { routeNotice = text('div', '', 'skin-route-notice'); routeNotice.setAttribute('role', 'alert'); document.body.append(routeNotice); }
      routeNotice.replaceChildren();routeNotice.hidden=!words;
      if(words){routeNotice.append(text('span',words));if(action)routeNotice.append(button(action,()=>go(HOME,fragment)));routeNotice.append(button('Dismiss',()=>notice('')));}
    };
    const clear = () => history.replaceState(history.state, "", location.pathname + location.search);
    let linkSequence=0;
    openPortable = async (value) => {
      const sequence=++linkSequence, previous=shell?.active;
      let selectedByLink;
      try {
        const target=parseLink(value), binding=matchingWorkspace(target,workspaces?workspaces.list():[window.agentnet.workspace]);
        if(workspaces&&!workspaces.has(binding.id))throw new Error('This workspace is not connected on this device.');
        const bound=hostFor(binding.id);
        await checkTarget(target,bound.api);
        if(sequence!==linkSequence||shell?.active!==previous)throw new Error('The workspace changed while opening this link. Try it again.');
        const kind=target.thread?'thread':'topic', exact=target.thread||target.conv;
        if(!openKinds.has(kind)){notice('This skin cannot open this exact destination.', 'Open it in '+homeName, '#'+(value.startsWith('#')?value.slice(1):value.slice(16)));return;}
        if(shell&&binding.id!==shell.active){selectedByLink=binding.id;switchTo(binding.id);await mounting;}
        if(sequence!==linkSequence||window.agentnet.workspace.id!==binding.id)throw new Error('The workspace changed while opening this link. Try it again.');
        if(!openHandler||!openKinds.has(kind))throw new Error('This skin cannot open this exact destination.');
        notice('');
        await openHandler(exact,kind,Object.freeze(target.thread?{}:{topic:target.topic}));
      }catch(e){
        if(selectedByLink&&sequence===linkSequence&&shell.active===selectedByLink&&workspaces.has(previous)){switchTo(previous);await mounting;}
        notice(e.message||'This destination could not be opened.');throw e;
      }
    };
    document.addEventListener('click',event=>{
      if(event.defaultPrevented)return;
      const anchor=event.composedPath().find(node=>node?.tagName==='A'), value=anchor?.getAttribute('href');
      if(!value||!/^agentnet:\/\//i.test(value)||!value.includes('#'))return;
      const fields=new URLSearchParams(value.slice(value.indexOf('#')+1));
      if(!['realm','topic','thread'].some(key=>fields.has(key)))return;
      event.preventDefault();void openPortable(value).catch(()=>{});
    });
    // An invitation or device link opened in the AgentNet app once this
    // computer has joined (agentnet://open#…): taken out of the address at
    // once (it is a secret), never acted on. The same server needs no
    // second person; another server is joined from the workspace menu.
    // TODO(integrate:P2): open P2's workspace join sheet with it, the
    // server's host shown and a click required.
    const invitation = () => {
      const hash = location.hash || "";
      if (browser || !/^#agentnet-(invite-v1|link-v2):/.test(hash)) return false;
      clear();
      let host = "";
      try {
        const code = decodeURIComponent(hash.slice(1));
        const raw = code.startsWith("agentnet-link-v2:") ? null : JSON.parse(atob(code.slice(code.indexOf(":") + 1).replace(/-/g, "+").replace(/_/g, "/")));
        host = raw && typeof raw.hub === "string" ? new URL(raw.hub).host : "";
      } catch (_) { host = ""; }
      notice(hash.startsWith("#agentnet-link-v2:") ? "A device link opens on a new device: this computer is already one of yours."
        : "This computer has joined AgentNet already. To join " + (host ? "the server " + host : "another server") + " with that invitation, use Join a workspace in the workspace menu.");
      return true;
    };
    let routeSequence = 0;
    const route = () => {
      const sequence = ++routeSequence;
      const hash = location.hash || "";
      if (notificationPreview?.hash !== hash) clearNotificationPreview();
      notice("");
      if (invitation()) return;
      const destinationFields=new URLSearchParams(hash.slice(1));
      if(['realm','topic','thread'].some(key=>destinationFields.has(key))){clear();void openPortable(hash).catch(()=>{});return;}
      const review = hash === "#review" || hash.startsWith("#review&"), msg = hash.startsWith("#msg="), conv = hash.startsWith("#conv=");
      const chats = /^#workspace=[^&]+$/.test(hash);
      if (!review && !msg && !conv && !chats) return;
      const q = destinationFields, wid = q.get("workspace");
      const keys=[...q.keys()];
      if(new Set(keys).size!==keys.length||keys.some(key=>!['review','msg','conv','dir','workspace'].includes(key))){clear();notice('This AgentNet link is invalid.');return;}
      let target = "", kind = chats ? "channel" : "review", context;
      if (conv) {
        target = q.get("conv") || ""; kind = "conversation";
        if (!/^[0-9a-f]{64}$/.test(target)) { clear(); return; }
      } else if (msg) {
        target = q.get("msg") || ""; kind = "message";
        if (!/^[0-9a-f]{32}$/.test(target)) return;
        const c = q.get("conv"), d = q.get("dir");
        context = Object.freeze({ ...(c && /^[0-9a-f]{64}$/.test(c) ? { conv: c } : {}), ...(d === "in" || d === "out" ? { dir: d } : {}) });
      }
      if (wid !== null && (!workspaces || !workspaces.has(wid))) {
        if (conv) clear();
        else notice("A notification is for a workspace that isn’t on this device.");
        return;
      }
      if (!openKinds.has(kind)) { // never consumed until the person opens it
        clearNotificationPreview();
        notice(kind === "review" ? "Something is waiting for your decision." : "A notification is waiting for you.", "Open it in " + homeName);
        return;
      }
      clear();
      const workspace = wid ?? shell?.active ?? "default";
      const binding = entryOf(workspace);
      const deliver = () => {
        if (sequence !== routeSequence || mountedHost !== window.agentnet ||
          mountedHost?.workspace.id !== workspace || entryOf(workspace) !== binding ||
          !openHandler || !openKinds.has(kind)) return;
        const preview = previewNotification(hash);
        if (preview) preview.delivered = true;
        Promise.resolve(openHandler(target, kind, context)).finally(() => {
          if (preview) requestAnimationFrame(() => clearNotificationPreview(preview));
        }).catch(() => {});
      };
      if (wid !== null && wid !== shell.active) { const once = shell.onChange(() => { once(); mounting.then(deliver); }); switchTo(wid); return; }
      deliver();
    };
    window.addEventListener("hashchange", route);
    route();
    // Only a skin someone chose is recorded: a new profile's Office is not,
    // and a saved choice whose package is missing for now is kept.
    if (!fallback && choice.remember) try { localStorage.setItem("agentnet.skin", selected.id); localStorage.setItem("agentnet.skin.package", selected.id); } catch (_) {}
  } catch (e) {
    clearNotificationPreview();
    bar?.reset(); controlsRoot = null;
    const box = text("div", "");
    box.className = "skin-root";
    surface.replaceChildren(...(surface === page ? [] : [...surface.querySelectorAll("link")]), box);
    const name = selected ? selected.name : homeName;
    card(box, { title: "Couldn’t open " + name, lines: [text("p", e.message || "Loading failed.")], alert: true,
      actions: !selected || selected.id === HOME ? [button("Reload", () => location.reload(), "primary")] : [button("Use " + homeName, () => go(HOME), "primary"), button("Reload", () => location.reload())] });
  }
})();
