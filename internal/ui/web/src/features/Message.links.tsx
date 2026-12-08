// Copy link (MEL-895). A message link's own context menu (right-click, the
// context-menu key, a long press) offers Open link and Copy link, and the
// message's actions list Copy link for each link it shows, as Telegram does:
// tdesktop a8de5f9 history_inner_widget.cpp adds "Copy Link" with the
// handler's full url (copyToClipboardText) to a link's context menu; Telegram
// Android 7606ec2 ChatActivity.didLongPressLink shows Open and Copy Link for a
// long-pressed link. Copying puts the exact address on the clipboard, never
// the shortened label; opening is the link's own click, so every existing
// rule for where and how a link opens stays as it is.
import { createContext, useContext, useRef, useState, type KeyboardEvent, type MouseEvent, type PointerEvent, type ReactNode } from "react";
import { Menu } from "@base-ui/react/menu";
import { IconCopy, IconExternalLink } from "@tabler/icons-react";
import { StoreContext } from "../context";
import { hasSpoilerPlaceholder } from "../linkText";
import { OwnedContext } from "../owned";
import type { Store } from "../store";
import { copyText } from "./Settings.parts";
import { useLongPress } from "./Message.press";

const safeHref = /^(https?:\/\/|mailto:)/i;
export const portableHref = /^agentnet:\/\/open#realm=[0-9a-f]{32}&(?:conv=[0-9a-f]{64}&topic=(?:main|[0-9a-f]{32})|thread=[0-9a-f]{32})$/;
export const sourceHref = /^agentnet:message\/([0-9a-f]{32})(?:\?conv=([0-9a-f]{64}))?$/;
export const InteractiveMarkdownLinks = createContext(true);
/** webLink: an address Markdown shows as an ordinary link (web, mail or a portable AgentNet link). */
export const webLink = (href: string) => portableHref.test(href) || safeHref.test(href);
export const imageLink = (href: string) => safeHref.test(href) && !hasSpoilerPlaceholder(href);

export type ShownLink = { href: string; label: string };

/** shownLinks: the links a message's bubble shows now, in order, each
 *  address once: exactly the anchors Link drew there (the renderer's own
 *  rules) that the person can see. A mention, code, a message reference, an
 *  unrevealed spoiler or a closed section draws none, so it offers none; the
 *  address is the anchor's own, never re-parsed (MEL-895 review). */
export function shownLinks(bubble: Element | null): ShownLink[] {
  const found: ShownLink[] = [];
  for (const a of bubble ? Array.from(bubble.querySelectorAll<HTMLAnchorElement>("a[data-message-link]")) : []) {
    const href = a.getAttribute("href") || "";
    if (!href || !a.getClientRects().length || found.some(l => l.href === href)) continue;
    found.push({ href, label: (a.textContent || "").trim() || href });
  }
  return found;
}

/** copyLink: the exact address to the clipboard, with Copy text's note. */
export function copyLink(store: Store, href: string) {
  void copyText(href, store.host.android).then(ok => store.toast(ok ? "Copied" : "Couldn’t copy here", ok ? "ok" : "error"));
}

/** linkLabel: one link of several, shortened for a menu. */
export function linkLabel(href: string) {
  const bare = href.replace(/^(https?:\/\/|mailto:)/i, "");
  return bare.length > 40 ? bare.slice(0, 39) + "…" : bare;
}

const item = "flex min-h-11 cursor-pointer items-center gap-3 rounded-xl px-3 text-[15px] font-medium outline-none data-[highlighted]:bg-sunken";

/** Link: an ordinary message link with its own Open link / Copy link menu.
 *  Shift+right-click keeps the browser's menu. Without the app (a preview
 *  outside it) the link keeps the platform's menu. A touch hold opens the
 *  menu with the message row's hold (Message.press.ts): the release never
 *  opens the link, a tap still does, and the browser's own long-press menu
 *  neither reopens nor moves it. */
export function Link({ href, title, label, quoteLabel, portable, className, children }: {
  href: string; title?: string; label?: string; quoteLabel?: string; portable?: boolean; className: string; children: ReactNode;
}) {
  const store = useContext(StoreContext), owned = useContext(OwnedContext);
  const interactive = useContext(InteractiveMarkdownLinks);
  const anchor = useRef<HTMLAnchorElement>(null);
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  const press = useLongPress(owned?.root ?? null);
  const context = (event: MouseEvent<HTMLAnchorElement>) => {
    if (event.shiftKey) return;
    event.preventDefault();
    event.stopPropagation();
    // A touch's menu is the hold's own (pointer events below).
    if (at || press.active() || (event.nativeEvent as globalThis.PointerEvent).pointerType === "touch") return;
    const box = event.currentTarget.getBoundingClientRect();
    setAt({ x: event.clientX || box.left, y: event.clientY || box.bottom });
  };
  const keyboard = (event: KeyboardEvent<HTMLAnchorElement>) => {
    if (event.target !== event.currentTarget || !(event.key === "ContextMenu" || (event.shiftKey && event.key === "F10"))) return;
    event.preventDefault();
    event.stopPropagation();
    const box = event.currentTarget.getBoundingClientRect();
    setAt({ x: box.left, y: box.bottom });
  };
  const hold = {
    onPointerDown: (event: PointerEvent<HTMLAnchorElement>) => {
      if (event.pointerType !== "touch" || !event.isPrimary || (event.target as Element).closest("a") !== event.currentTarget) return;
      const point = { x: event.clientX, y: event.clientY };
      press.start(event, () => setAt(point));
    },
    onPointerMove: (event: PointerEvent<HTMLAnchorElement>) => { press.move(event); },
    onPointerUp: () => { press.stop(); },
    onPointerCancel: () => { press.stop(); },
  };
  if (!interactive) return <>{children}</>;
  return <>
    <a ref={anchor} href={href} target={portable ? undefined : "_blank"} rel="noopener noreferrer" title={title} aria-label={label} data-quote-link={quoteLabel} data-message-link
      className={className} {...(store && owned ? { onContextMenu: context, onKeyDown: keyboard, ...hold } : {})}>{children}</a>
    {at && store && owned && <Menu.Root open modal={false} onOpenChange={(open, details) => {
      // The finger lifting after a hold opened the menu is not a press outside it.
      if (!open && details.reason === "outside-press" && press.releasing()) { details.cancel(); return; }
      if (!open) setAt(null);
    }}>
      <Menu.Trigger hidden />
      <Menu.Portal container={owned.portals}>
        <Menu.Positioner anchor={{ getBoundingClientRect: () => new DOMRect(at.x, at.y, 0, 0) }} positionMethod="fixed" side="bottom" align="start"
          sideOffset={4} collisionPadding={12} className="z-50 outline-none">
          <Menu.Popup data-link-menu finalFocus={anchor} className="min-w-52 max-w-[min(360px,calc(100vw-24px))] rounded-2xl bg-surface p-1.5 text-ink outline-none stroke shadow-pop">
            <div className="px-3 py-1.5"><p className="line-clamp-2 break-all text-[14px] text-muted">{href}</p></div>
            <Menu.Item className={item} onClick={() => anchor.current?.click()}><IconExternalLink size={20} aria-hidden="true" />Open link</Menu.Item>
            <Menu.Item className={item} onClick={() => copyLink(store, href)}><IconCopy size={20} aria-hidden="true" />Copy link</Menu.Item>
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.Root>}
  </>;
}
