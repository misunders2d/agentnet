// Copy link (MEL-895). A message link's own context menu (right-click, the
// context-menu key, a long press) offers Open link and Copy link, and the
// message's actions list Copy link for each link it shows, as Telegram does:
// tdesktop a8de5f9 history_inner_widget.cpp adds "Copy Link" with the
// handler's full url (copyToClipboardText) to a link's context menu; Telegram
// Android 7606ec2 ChatActivity.didLongPressLink shows Open and Copy Link for a
// long-pressed link. Copying puts the exact address on the clipboard, never
// the shortened label; opening is the link's own click, so every existing
// rule for where and how a link opens stays as it is.
import { useContext, useRef, useState, type MouseEvent, type ReactNode } from "react";
import { Menu } from "@base-ui/react/menu";
import { IconCopy, IconExternalLink } from "@tabler/icons-react";
import { type Token, type Tokens } from "marked";
import { parseCollective } from "../collective-mentions.mjs";
import { StoreContext } from "../context";
import { hasSpoilerPlaceholder, markdownTokens } from "../linkText";
import { OwnedContext } from "../owned";
import type { Store } from "../store";
import { copyText } from "./Settings.parts";

const safeHref = /^(https?:\/\/|mailto:)/i;
export const portableHref = /^agentnet:\/\/open#realm=[0-9a-f]{32}&(?:conv=[0-9a-f]{64}&topic=(?:main|[0-9a-f]{32})|thread=[0-9a-f]{32})$/;
export const sourceHref = /^agentnet:message\/([0-9a-f]{32})(?:\?conv=([0-9a-f]{64}))?$/;
/** webLink: an address Markdown shows as an ordinary link (web, mail or a portable AgentNet link). */
export const webLink = (href: string) => portableHref.test(href) || safeHref.test(href);
export const imageLink = (href: string) => safeHref.test(href) && !hasSpoilerPlaceholder(href);

/** messageLinks: the distinct addresses of the links Markdown shows for this
 *  text, in order. Same rules as its renderer; unrevealed spoilers, code,
 *  mentions and message references are not links. */
export function messageLinks(text: string): string[] {
  const found: string[] = [];
  const add = (href: string) => { if (!found.includes(href)) found.push(href); };
  const walk = (tokens: Token[]) => {
    for (const token of tokens) {
      const t = token as Tokens.Generic;
      if (t.type === "link") {
        const l = t as Tokens.Link;
        if (hasSpoilerPlaceholder(l.href) || hasSpoilerPlaceholder(l.title || "")) { walk(l.tokens); continue; }
        if (parseCollective(l.href) && !hasSpoilerPlaceholder(l.text) && l.text.startsWith("@")) continue;
        if (sourceHref.test(l.href) || !webLink(l.href)) { walk(l.tokens); continue; }
        add(l.href);
      } else if (t.type === "image") {
        if (imageLink(t.href)) add(t.href);
      } else if (["code", "codespan", "html"].includes(t.type)) {
        continue;
      } else if (t.type === "list") walk((t as Tokens.List).items);
      else if (t.type === "table") {
        const table = t as Tokens.Table;
        walk([table.header, ...table.rows].flatMap(row => row.flatMap(cell => cell.tokens)));
      } else if (t.tokens) walk(t.tokens);
    }
  };
  walk(markdownTokens(text, "mask"));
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
 *  outside it) the link keeps the platform's menu. */
export function Link({ href, title, label, portable, className, children }: {
  href: string; title?: string; label?: string; portable?: boolean; className: string; children: ReactNode;
}) {
  const store = useContext(StoreContext), owned = useContext(OwnedContext);
  const anchor = useRef<HTMLAnchorElement>(null);
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  const context = (event: MouseEvent<HTMLAnchorElement>) => {
    if (event.shiftKey) return;
    event.preventDefault();
    event.stopPropagation();
    const box = event.currentTarget.getBoundingClientRect();
    setAt({ x: event.clientX || box.left, y: event.clientY || box.bottom });
  };
  return <>
    <a ref={anchor} href={href} target={portable ? undefined : "_blank"} rel="noopener noreferrer" title={title} aria-label={label}
      className={className} onContextMenu={store && owned ? context : undefined}>{children}</a>
    {at && store && owned && <Menu.Root open modal={false} onOpenChange={open => { if (!open) setAt(null); }}>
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
