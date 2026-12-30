// Shared entry for Comic and the default Office overlay (docs/UI_SKINS.md).
// The UI host (loader.js) calls mount with a root element inside a shadow
// tree and its host API v1: every read and action goes through host.api,
// host.listen, host.file and host.stage, exactly like any other skin. Comic
// owns that root and nothing else: its theme, popups and focus stay there.
import { createRoot, type Root } from "react-dom/client";
import { useEffect } from "react";
import { CSPProvider } from "@base-ui/react/csp-provider";
import { App } from "./App";
import { StoreContext } from "./context";
import type { Host } from "./host";
import { OwnedContext, ownTheme } from "./owned";
import { Store } from "./store";
import { setSavedReadOnly } from "./saved-storage";
import { applySavedTheme } from "./features/Settings";
import { clearPictures } from "./features/Message.files";
import { loadEmojiFont } from "./features/Emoji";
import { Toasts } from "./features/Status";

let live = 0; // mounted roots
const mounted = new WeakMap<Element, { root: Root; store: Store; stopTheme: () => void; parts: HTMLElement[]; stopBack: (() => void) | undefined }>();

function HostControlsClaim({ host, root }: { host: Host; root: HTMLElement }) {
  useEffect(() => host.controls?.claim(root), [host, root]);
  return null;
}

export async function mount(root: HTMLElement, host: Host): Promise<void> {
  root.classList.add("an-root");
  root.lang = navigator.language || "en";
  // Windows Firefox resolves these families synchronously on first use
  // in Review, the schedule editor and the emoji picker. Do it before
  // the browser process gets busy. FontFaceSet.load left them cold.
  if (!live && /Windows.*Firefox\//.test(navigator.userAgent)) {
    try {
      const ctx = document.createElement("canvas").getContext("2d");
      if (ctx) {
        ctx.font = "14px monospace";
        ctx.measureText("0");
        ctx.font = "14px Tahoma";
        ctx.measureText("0");
        ctx.font = '26px "Segoe UI Emoji"';
        ctx.measureText("✋");
      }
    } catch { /* Font warm-up is optional if canvas is unavailable. */ }
  }
  loadEmojiFont(host.platform);
  const app = document.createElement("div");
  app.className = "an-app relative"; // the frame's box: as tall as root (styles.css)
  const portals = document.createElement("div");
  portals.className = "an-portals";
  root.append(app, portals);
  const stopTheme = ownTheme(root);
  applySavedTheme();
  setSavedReadOnly(host.savedReadOnly === true); // before the store reads saved drafts and sends
  const store = new Store(host);
  // A notification click opens its exact conversation; it never accepts
  // or approves anything (the host routes #conv=, #msg= and #review here).
  host.onOpen((target, kind, context) => {
    if (kind === 'topic' || kind === 'thread') return store.openLinkTarget(target,kind,context);
    if (kind === "conversation" && /^[0-9a-f]{64}$/.test(target)) void store.open({ kind: "dm", id: target });
    else if (kind === "message" && target) return store.openMessage(target, context);
    else if (kind === "review") store.showTab("oks");
    else if (target) void store.openChannel(target); // a browser notification's channel
    else { store.close(); store.showTab("chats"); } // news in more than one conversation
  }, ["channel", "conversation", "message", "review", "topic", "thread"]);
  const escape = (target: Element) => !target.dispatchEvent(
    new KeyboardEvent("keydown", { key: "Escape", code: "Escape", bubbles: true, composed: true, cancelable: true }));
  const dismissQuote = () => {
    const layer = root.querySelector("[data-inline-quote]");
    return layer && escape(layer);
  };
  const stopBack = host.onBack?.(() => {
    if (dismissQuote()) return true;
    // Let the composer consume Escape for its inline picker, even when no
    // candidates remain. Otherwise continue through the visible navigation.
    const focused = (root.getRootNode() as ShadowRoot).activeElement;
    if (focused?.matches('textarea[aria-autocomplete="list"]') && escape(focused)) return true;
    // Dismiss the top sheet/menu through its existing Escape handling first.
    const popups = [...root.querySelectorAll<HTMLElement>('[role="dialog"],[role="alertdialog"],[role="menu"],[role="listbox"]')]
      .filter(el => el.getClientRects().length && !el.closest('[inert]'));
    const popup = popups.at(-1);
    if (popup) {
      escape(focused && (popup.contains(focused) || focused.getAttribute("aria-controls") === popup.id) ? focused : popup);
      return true;
    }
    const state = store.get();
    if (state.messageLanding) { store.dismissMessageLanding(); return true; }
    if (state.invite) { store.closeInvite(); return true; }
    if (state.panel) { store.setPanel(false); return true; }
    if (state.open || state.pending) { store.close(); return true; }
    // Settings owns its nested section; use its existing visible Back button.
    const up = app.querySelector<HTMLButtonElement>('button[data-settings-back]');
    if (up) { up.click(); return true; }
    if (state.tab !== "chats") { store.showTab("chats"); return true; }
    return false;
  });
  const dismissOnEscape = (event: KeyboardEvent) => {
    if (event.key !== "Escape" || event.defaultPrevented || !store.isActive() || !root.isConnected) return;
    const path = event.composedPath();
    if (!path.includes(root)) {
      if (live !== 1 || event.target !== root.ownerDocument.body) return;
      // Touch selection can leave focus on the body, outside the skin.
      if (dismissQuote()) { event.preventDefault(); event.stopImmediatePropagation(); return; }
    }
    const foreground = root.querySelectorAll<HTMLElement>('[role="dialog"],[role="alertdialog"],[role="menu"],[role="listbox"],[data-message-selection]');
    if ([...foreground].some(el => el.getClientRects().length && !el.hasAttribute('data-ending-style') && !el.closest('[inert]'))) return;
    if (store.get().panel) { event.preventDefault(); store.setPanel(false); return; }
    if (event.repeat || event.isComposing || path.some(el => el instanceof HTMLElement &&
      (el.isContentEditable || el.matches('input, textarea, select, [role="textbox"]')))) return;
    const focused = path[0] instanceof Element ? path[0].closest('[data-status-popup]') : null;
    const dismiss = focused?.querySelector<HTMLButtonElement>('button[data-status-dismiss]') ??
      app.querySelector<HTMLButtonElement>('button[data-status-dismiss]');
    if (dismiss) { event.preventDefault(); dismiss.click(); }
  };
  window.addEventListener("keydown", dismissOnEscape);
  const stopNavigation = () => { stopBack?.(); window.removeEventListener("keydown", dismissOnEscape); };
  live++;
  const r = createRoot(app);
  mounted.set(root, { root: r, store, stopTheme, parts: [app, portals], stopBack: stopNavigation });
  r.render(
    <CSPProvider disableStyleElements>
      <OwnedContext.Provider value={{ root, app, portals }}>
        <StoreContext.Provider value={store}>
          <HostControlsClaim host={host} root={root} />
          <App />
          <Toasts />
        </StoreContext.Provider>
      </OwnedContext.Provider>
    </CSPProvider>,
  );
  void store.start();
}

export async function unmount(root: HTMLElement): Promise<void> {
  const m = mounted.get(root);
  if (!m) return;
  mounted.delete(root);
  m.stopBack?.();
  m.store.stop();
  m.root.unmount();
  m.stopTheme();
  if (--live === 0) clearPictures(); // the pictures fetched (object URLs) go with the last mount
  for (const p of m.parts) p.remove();
}
