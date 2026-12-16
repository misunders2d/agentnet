// View a received or sent .html file inside the app, as Slack's file viewer
// does: a large overlay over the chat with the sender, "7 minutes ago ·
// name", Download and a … menu, the rendered page filling the body, arrows to
// the message's other HTML files, and X/Esc to close.
//
// The file is untrusted. It never runs in this page: an iframe loads the
// host's fixed frame document, which frames the viewer shell
// (internal/ui/static/htmlview.go). The shell's own response policy
// sandboxes it as an opaque origin without the app's cookies, storage or
// bridges, and the frame document's policy holds the shell's navigations.
// The page posts the decoded text to the frame document once, when it first
// loads. Offline is the default: the file's scripts are off (so nothing,
// WebRTC included, can tell its sender it was opened) and only inline styles
// and data:/blob: URLs render. "Load online content" reopens this one file in
// the online shell, which runs its scripts and allows https: subresources.
// What the frame relays back comes from the shell: a link is only offered
// here, and opens in the browser only when the person presses Open (a real
// link, as the chat's links open). Android's WebView refuses every outside
// request (WebPolicy.kt), so online content is not offered there and files
// stay script-free.
import { Dialog } from "@base-ui/react/dialog";
import { Menu } from "@base-ui/react/menu";
import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { IconChevronLeft, IconChevronRight, IconDotsVertical, IconDownload, IconExternalLink, IconFileTypeHtml, IconWorld, IconWorldOff, IconX } from "@tabler/icons-react";
import { errorText } from "../api";
import { useApp } from "../context";
import { useModal, usePortal } from "../owned";
import { size as bytes } from "../model";
import { Button, IconButton } from "../ui/Button";
import { AgentAvatar, PersonAvatar } from "../ui/Avatar";
import { isThreadMsg, type AnyMsg, type Who } from "./Message.model";

export const HTML_VIEW_LIMIT = 16 * 1024 * 1024;
export const htmlViewName = (name: string): boolean => /\.html?$/i.test(name);
const FRAME = "/html-frame", FRAME_ONLINE = "/html-frame-online";

/** Who sent the message whose files are shown (Message.tsx → MessageFiles). */
export const HtmlSender = createContext<Who | null>(null);

type HtmlFile = { index: number; name: string; size: number };

// The message's HTML files that are here to open, in order.
function viewable(m: AnyMsg): HtmlFile[] {
  const list: { index?: number; name: string; size: number; openable: boolean; availability?: string; fetch?: string }[] = isThreadMsg(m) ? m.files || [] : m.attachments || [];
  return list.map((f, i) => ({ ...f, index: f.index ?? i }))
    .filter(f => htmlViewName(f.name) && f.size <= HTML_VIEW_LIMIT && f.openable !== false && f.fetch !== "wait" && f.fetch !== "fetching" &&
      !["requestable", "requested", "unavailable"].includes(f.availability || ""));
}

// decodeHtml reads the file's text as the browser would: a byte order mark,
// else a <meta charset> near the start, else UTF-8.
export function decodeHtml(b: Uint8Array): string {
  let label = "utf-8";
  if (b[0] === 0xff && b[1] === 0xfe) label = "utf-16le";
  else if (b[0] === 0xfe && b[1] === 0xff) label = "utf-16be";
  else if (!(b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf)) {
    const head = new TextDecoder("windows-1252").decode(b.subarray(0, 1024));
    const meta = /<meta[^>]+charset\s*=\s*["']?\s*([A-Za-z0-9._:-]+)/i.exec(head);
    if (meta) label = meta[1];
  }
  try { return new TextDecoder(label).decode(b); } catch { return new TextDecoder("utf-8").decode(b); }
}

function ago(at: string): string {
  const t = Date.parse(at);
  if (!Number.isFinite(t)) return "";
  const s = Math.round((t - Date.now()) / 1000), a = Math.abs(s);
  const rtf = new Intl.RelativeTimeFormat(undefined, { numeric: "auto" });
  if (a < 45) return rtf.format(0, "second");
  if (a < 3600) return rtf.format(Math.round(s / 60), "minute");
  if (a < 86400) return rtf.format(Math.round(s / 3600), "hour");
  if (a < 30 * 86400) return rtf.format(Math.round(s / 86400), "day");
  return new Date(t).toLocaleDateString();
}

function save(url: string, name: string, into: HTMLElement) {
  const a = document.createElement("a");
  a.href = url; a.download = name; a.rel = "noopener"; a.hidden = true;
  into.append(a); a.click(); a.remove();
}

/** View: the file chip's button that opens the viewer at once, before the
 * bytes arrive. With children it is the whole file row (Message.files.tsx),
 * as Slack's file rows; the label stays "View <name>". */
export function HtmlViewButton({ m, f, className, children }: { m: AnyMsg; f: { index: number; name: string; size: number }; className?: string; children?: ReactNode }) {
  const who = useContext(HtmlSender);
  const [opener, setOpener] = useState<HTMLButtonElement | null>(null);
  if (!htmlViewName(f.name) || f.size > HTML_VIEW_LIMIT) return null;
  return <>
    {children
      ? <button type="button" aria-label={"View " + f.name} className={className} onClick={e => setOpener(e.currentTarget)}>{children}</button>
      : <Button aria-label={"View " + f.name} onClick={e => setOpener(e.currentTarget)}>View</Button>}
    {opener && <HtmlViewer m={m} start={f.index} who={who} opener={opener} onClose={() => setOpener(null)} />}
  </>;
}

type Loaded = { key: string; phase: "loading" } | { key: string; phase: "ready"; html: string; url: string } | { key: string; phase: "failed"; error: string };

function HtmlViewer({ m, start, who, opener, onClose }: { m: AnyMsg; start: number; who: Who | null; opener: HTMLButtonElement; onClose: () => void }) {
  const store = useApp();
  const portal = usePortal(), modal = useModal(true);
  const files = viewable(m);
  const [index, setIndex] = useState(start);
  const at = Math.max(0, files.findIndex(f => f.index === index));
  const file = files[at] || { index: start, name: "", size: 0 };
  const qRev = isThreadMsg(m) ? 0 : m.queued_send?.rev || 0;
  const key = m.id + "\n" + (m.revision || 0) + "\n" + (m.revision_key || "") + "\n" + qRev + "\n" + file.index + "\n" + file.name + "\n" + file.size + "\n" + m.dir;
  const android = store.api.host.platform === "android";
  const [online, setOnline] = useState(false);
  const [loaded, setLoaded] = useState<Loaded>({ key, phase: "loading" });
  const [offer, setOffer] = useState("");
  const frame = useRef<HTMLIFrameElement>(null);
  const posted = useRef("");
  const current = loaded.key === key ? loaded : { key, phase: "loading" as const };

  // Each file is fetched once per open; a later file or close drops late bytes.
  useEffect(() => {
    let alive = true, url = "";
    setOnline(false); setOffer(""); setLoaded({ key, phase: "loading" });
    void (async () => {
      try {
        const b = (await store.api.file(m.id, file.index, m.dir)).bytes;
        if (!alive) return;
        if (b.byteLength > HTML_VIEW_LIMIT) throw Error("This page is too large to view here. Use Download.");
        url = URL.createObjectURL(new Blob([b as BlobPart], { type: "application/octet-stream" }));
        setLoaded({ key, phase: "ready", html: decodeHtml(b), url });
      } catch (e) { if (alive) setLoaded({ key, phase: "failed", error: errorText(e) }); }
    })();
    return () => { alive = false; if (url) URL.revokeObjectURL(url); };
  }, [key]);

  // Only the frame this viewer made may ask; what it asks is untrusted.
  useEffect(() => {
    const heard = (e: MessageEvent) => {
      if (!frame.current || e.source !== frame.current.contentWindow || e.origin !== location.origin) return;
      const d = e.data as { agentnetHtmlView?: unknown; url?: unknown } | null;
      if (d?.agentnetHtmlView === "close") onClose();
      else if (d?.agentnetHtmlView === "open" && typeof d.url === "string" && d.url.length <= 4096) {
        try { const u = new URL(d.url); if ((u.protocol === "https:" || u.protocol === "http:") && u.origin !== location.origin) setOffer(u.href); } catch { /* not a link */ }
      }
    };
    window.addEventListener("message", heard);
    return () => window.removeEventListener("message", heard);
  }, [onClose]);

  const frameKey = key + "\n" + (online ? "online" : "offline");
  const give = () => {
    const w = frame.current?.contentWindow;
    if (!w || current.phase !== "ready" || posted.current === frameKey) return;
    posted.current = frameKey; // once: the file's own load and any later page in this frame get nothing
    w.postMessage({ html: current.html }, location.origin); // the host's frame document, which hands it to the shell
  };
  const reopen = (next: boolean) => { posted.current = ""; setOffer(""); setOnline(next); };
  const step = (delta: -1 | 1) => { const next = files[at + delta]; if (next) { posted.current = ""; setIndex(next.index); } };
  const item = "flex min-h-11 cursor-pointer items-center gap-3 rounded-xl px-3 text-[15px] font-medium outline-none data-[highlighted]:bg-sunken";
  const when = ago(m.at);

  return (
    <Dialog.Root open onOpenChange={open => { if (!open) onClose(); }} modal="trap-focus">
      <Dialog.Portal container={portal}>
        <Dialog.Popup {...modal} finalFocus={() => opener.isConnected ? opener : undefined}
          onKeyDown={e => {
            modal.onKeyDown(e);
            if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || files.length < 2) return;
            if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
            if (e.target instanceof HTMLElement && e.target.closest("input, textarea, [role=menu]")) return;
            e.preventDefault();
            step(e.key === "ArrowLeft" ? -1 : 1);
          }}
          data-html-viewer={online ? "online" : "offline"}
          className="fixed inset-0 z-50 flex flex-col bg-canvas text-ink outline-none">
          <div className="flex shrink-0 items-center gap-3 border-b border-hairline px-3 py-2 pt-[max(8px,env(safe-area-inset-top))]">
            {who ? (who.agent ? <AgentAvatar seed={who.seed} size={36} guest={who.guest} device={who.device} /> : <PersonAvatar name={who.name} seed={who.seed} size={36} guest={who.guest} />)
              : <span aria-hidden="true" className="grid size-9 shrink-0 place-items-center rounded-lg bg-sunken text-text-2"><IconFileTypeHtml size={20} /></span>}
            <div className="min-w-0 flex-1">
              <Dialog.Title className="truncate font-semibold">{file.name}</Dialog.Title>
              <Dialog.Description className="truncate text-sm text-muted">{[who?.name, when].filter(Boolean).join(" · ")}{(who?.name || when) ? " · " : ""}{file.name}</Dialog.Description>
            </div>
            <IconButton label={"Download " + file.name} disabled={current.phase !== "ready"}
              onClick={() => { if (current.phase === "ready") save(current.url, file.name, portal); }}><IconDownload size={20} /></IconButton>
            {!android && <Menu.Root modal={false}>
              <Menu.Trigger aria-label="More" title="More" className="grid size-11 shrink-0 place-items-center rounded-full hover:bg-sunken data-[popup-open]:bg-sunken">
                <IconDotsVertical size={22} />
              </Menu.Trigger>
              <Menu.Portal container={portal}>
                <Menu.Positioner side="bottom" align="end" sideOffset={6} collisionPadding={12} className="z-50">
                  <Menu.Popup className="min-w-60 rounded-2xl bg-surface p-1.5 text-ink outline-none stroke shadow-pop transition-[opacity,scale] duration-150 data-[ending-style]:opacity-0 motion-reduce:transition-opacity">
                    {online
                      ? <Menu.Item className={item} onClick={() => reopen(false)}><IconWorldOff size={20} />Block online content</Menu.Item>
                      : <Menu.Item className={item} disabled={current.phase !== "ready"} onClick={() => reopen(true)}><IconWorld size={20} />Load online content</Menu.Item>}
                  </Menu.Popup>
                </Menu.Positioner>
              </Menu.Portal>
            </Menu.Root>}
            <Dialog.Close aria-label="Close" className="grid size-11 shrink-0 place-items-center rounded-full hover:bg-sunken"><IconX size={20} /></Dialog.Close>
          </div>
          <div className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1 border-b border-hairline bg-surface px-3 py-1.5 text-[14px] text-text-2" data-html-network={online ? "online" : "offline"}>
            <span className="min-w-0 flex-1">{online ? "Scripts and internet content are on: this page can reach the internet, and its sender may learn it was opened."
              : android ? "Scripts and internet content are off in this view."
              : "Offline view: scripts and internet content are off. Load online content to run them."}</span>
            {!android && !online && <Button className="min-h-9" disabled={current.phase !== "ready"} onClick={() => reopen(true)}>Load online content</Button>}
          </div>
          {offer && <div role="status" className="flex shrink-0 flex-wrap items-center gap-2 border-b border-hairline px-3 py-1.5 text-[14px]" data-html-link-offer>
            <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">This page links to <span className="font-semibold">{offer}</span></span>
            <a href={offer} target={android ? "_self" : "_blank"} rel="noopener noreferrer" onClick={() => setOffer("")}
              className="inline-flex min-h-9 items-center gap-1.5 rounded-full bg-act px-3 font-semibold text-act-ink"><IconExternalLink size={16} />Open in browser</a>
            <Button className="min-h-9" onClick={() => setOffer("")}>Dismiss</Button>
          </div>}
          <div className="relative flex min-h-0 flex-1 bg-sunken">
            {current.phase === "ready"
              ? <iframe key={frameKey} ref={frame} src={online ? FRAME_ONLINE : FRAME} title={file.name} onLoad={give}
                  referrerPolicy="no-referrer" className="absolute inset-0 block size-full border-0 bg-white" />
              : <div className="grid flex-1 place-items-center p-6 text-center">
                  {current.phase === "loading" ? <p role="status">Loading page… {file.size ? bytes(file.size) : ""}</p>
                    : <p role="alert">Couldn’t open this page: {current.error}</p>}
                </div>}
            {files.length > 1 && <>
              {/* Placed by a wrapper: a skin's IconButton may be position: relative. */}
              {at > 0 && <span className="absolute left-2 top-1/2 -translate-y-1/2"><IconButton label="Previous file" onClick={() => step(-1)} className="bg-surface stroke shadow-pop"><IconChevronLeft size={24} /></IconButton></span>}
              {at < files.length - 1 && <span className="absolute right-2 top-1/2 -translate-y-1/2"><IconButton label="Next file" onClick={() => step(1)} className="bg-surface stroke shadow-pop"><IconChevronRight size={24} /></IconButton></span>}
            </>}
          </div>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
