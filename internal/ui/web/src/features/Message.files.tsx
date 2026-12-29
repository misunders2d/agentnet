// A message's files: pictures as thumbnails (fetched only when scrolled into
// view, and only when their bytes are a picture), everything else as a chip
// with name, size and Download. Files come checked and decrypted from
// host.file; a download is a link the browser saves where it saves things,
// so nothing here claims where the file went. SVG shows only as a picture
// (a PNG drawn from it, never the SVG itself: Message.files.svg.ts); CSV and PDF open
// in a viewer from Preview (Message.files.preview.tsx); HTML opens only in the
// sandboxed viewer (Message.files.html.tsx), never in this page.
import { createContext, Fragment, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { IconDownload, IconFile, IconFileText, IconFileZip, IconFileTypePdf, IconFileTypeCsv, IconFileTypeSvg, IconPhoto, IconCloudDownload, IconMovie, IconPlayerPlayFilled, IconLoader2, IconMusic } from "@tabler/icons-react";
import { errorText, type Api, type FileProgress } from "../api";
import { useStore } from "../store";
import { useApp } from "../context";
import { usePortal } from "../owned";
import { niceDevice, size as bytes } from "../model";
import { Sheet } from "../ui/Sheet";
import { ImageViewer, type ImageNavigation } from "../ui/ImageViewer";
import { VideoViewer, type VideoPlace } from "../ui/VideoViewer";
import { Button, pictureLook } from "../ui/Button";
import { useLeaving } from "../ui/Motion";
import { openPictureEditor, sniffAudio, sniffVideo } from "../pictures.mjs";
import { isThreadMsg, shownText, type AnyMsg } from "./Message.model";
import { SaveToDrive } from "./Drive";
import { previewText, textPreviewName, TEXT_PREVIEW_LIMIT } from "./Message.files.text";
import { SVG_PICTURE_LIMIT, svgName, svgPicture, svgProblem } from "./Message.files.svg";
import { FilePreview, viewerKind } from "./Message.files.preview";
import { Markdown } from "./Markdown";
import { interleaveMp4 } from "./video-interleave";
import { capturePoster } from "./video-poster";
import { ALBUM_WIDTH, groupRanges, layoutMediaGroup, validRatio, type GroupKind } from "./Message.groups";
import { youtubeLinks, youtubePreviewID, youtubeTitle } from "../youtube";
import { YouTubeMessageCard } from "./YouTubePreview";
import { HTML_VIEW_LIMIT, HtmlSender, HtmlViewButton, htmlViewName } from "./Message.files.html";
import type { Who } from "./Message.model";
import { canPreview, clearLocalPreviews, peekLocalPreview, releaseLocalPreview, retainLocalPreview } from "../local-previews";
import { AnimatedImage, isAnimatedImageBytes, LocalPicture } from "./AnimatedImage";
import { clearMediaURLs } from "./media-pack.mjs";

interface FileItem { index: number; name: string; size: number; openable: boolean; availability?: string; note?: string; fetch?: string }

const pictureName = /\.(png|jpe?g|gif|webp|svg)$/i;
// An SVG over its limit is a file row from the start: it is never fetched to show.
const isPicture = (f: FileItem) => pictureName.test(f.name) && !(svgName.test(f.name) && f.size > SVG_PICTURE_LIMIT);
const videoName = /\.(mp4|m4v|mov|webm|ogv|ogg)$/i;
const INLINE_VIDEO_LIMIT = 16 * 1024 * 1024;
// The Linux app's webview (and GNOME Web): WebKitGTK, not Chromium or Android.
const webkitGTK = typeof navigator !== "undefined" && /\bLinux\b/.test(navigator.userAgent) && /AppleWebKit/.test(navigator.userAgent) && !/Chrome|Chromium|Android/.test(navigator.userAgent);

// sniff names the picture type of raster bytes; SVG is checked by name and
// text (pictureBlob), never sniffed from bytes.
function sniff(b: Uint8Array): string {
  const at = (i: number, s: string) => [...s].every((c, j) => b[i + j] === c.charCodeAt(0));
  if (b.length >= 8 && b[0] === 0x89 && at(1, "PNG\r\n\x1a\n")) return "image/png";
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (b.length >= 6 && (at(0, "GIF87a") || at(0, "GIF89a"))) return "image/gif";
  if (b.length >= 12 && at(0, "RIFF") && at(8, "WEBP")) return "image/webp";
  return "";
}

// svgProblems: why an SVG did not show as a picture, by pictureKey (its file
// row says so). Cleared with the pictures.
const svgProblems = new Map<string, string>();
// pictureBlob is what a file shows as a picture, or undefined when it is not
// one: the bytes as sent, typed by their own signature, or for an SVG a PNG
// drawn from it (never the SVG: Message.files.svg.ts).
async function pictureBlob(m: AnyMsg, f: FileItem, b: Uint8Array): Promise<Blob | undefined> {
  if (!svgName.test(f.name)) {
    const type = sniff(b);
    return type ? new Blob([b as BlobPart], { type }) : undefined;
  }
  const problem = svgProblem(b);
  const drawn = problem ? { problem } : await svgPicture(b);
  if ("problem" in drawn) { svgProblems.set(pictureKey(m, f), drawn.problem); return undefined; }
  return drawn.png;
}
const asSent = (b: Uint8Array) => URL.createObjectURL(new Blob([b as BlobPart], { type: "application/octet-stream" }));

function filesOf(m: AnyMsg): FileItem[] {
  if (isThreadMsg(m)) return (m.files || []).map((f, i) => ({ index: f.index ?? i, name: f.name, size: f.size, openable: f.openable, availability: f.availability, note: f.note, fetch: f.fetch }));
  return (m.attachments || []).map((f, i) => ({ index: f.index ?? i, name: f.name, size: f.size, openable: f.openable, availability: f.availability, note: f.note, fetch: f.fetch }));
}

/** Where a file stands for this device: openable here, to ask for, asked, or not here. */
function standing(m: AnyMsg, f: FileItem): "open" | "request" | "requested" | "gone" | "sent" {
  const imported = m.synced_from || (isThreadMsg(m) ? m.history : m.via);
  const sentHere = m.dir === "out" && !imported;
  if (sentHere) return f.openable ? "open" : "sent";
  if (f.availability === "requestable") return "request";
  if (f.availability === "requested") return "requested";
  if (f.availability === "unavailable" || f.openable === false) return "gone";
  return "open";
}

/** hasFiles: the message shows attachments (its text then goes under them, as Telegram's caption). */
export const hasFiles = (m: AnyMsg) => filesOf(m).length > 0;

const audioName = /\.(mp3|m4a|aac|flac|wav|opus|oga|weba)$/i;
// MEL-845: MP3 and WAV play inline on the video path (VideoFile), typed by their bytes.
const playableAudio = /\.(mp3|wav)$/i;
// Pictures whose bytes are not a picture (sniff): they leave the album and
// show as files, as before. A fetch or decode that failed instead shows the
// file row only while that MessageFiles is mounted, and is tried again on
// the next open. clearPictures forgets both.
const notPictures = new Set<string>();
const gifName = /\.gif$/i;

// kindOf is Telegram's album type for one attachment (attach_prepare.cpp
// AlbumType): photos and videos share the mosaic; audio and other files each
// form a column. A GIF is AlbumType::None there (GroupRanges): never in an
// album, always on its own. A file not here (to ask for, gone, sent from
// elsewhere) is a file row. A message still sending keeps its pictures and
// videos in the album, so the album shows at once and stays when it is sent.
function kindOf(m: AnyMsg, f: FileItem, broken: Set<string>): GroupKind {
  if (gifName.test(f.name)) return "single";
  const st = standing(m, f);
  const shown = st === "open" || (!!m._local && st === "sent") || isOptimisticEditFile(m, f.index);
  const key = pictureKey(m, f);
  if (shown && videoName.test(f.name)) return "media";
  if (shown && isPicture(f) && !notPictures.has(key) && !broken.has(key)) return "media";
  if (audioName.test(f.name)) return "music";
  return "file";
}

// drawsPicture: this attachment is drawn as its picture. One still sending, or
// projecting an attachment edit (pending or saved awaiting view reconciliation),
// is drawn from its own bytes at once.
function drawsPicture(m: AnyMsg, f: FileItem): boolean {
  if (!isPicture(f) || notPictures.has(pictureKey(m, f))) return false;
  const st = standing(m, f);
  return st === "open" || ((!!m._local && st === "sent") || isOptimisticEditFile(m, f.index)) && (canPreview(m._files?.[f.index]) || !!peekLocalPreview(previewLid(m), f.index));
}

/** picturesOnly: everything attached is drawn as pictures or an album of them,
 *  so the message may give them its whole bubble, or go without one. broken:
 *  what could not be loaded (MessageFiles). */
export function picturesOnly(m: AnyMsg, broken: Set<string>): boolean {
  const files = filesOf(m);
  if (!files.length || files.some(f => youtubePreviewID(f.name))) return false;
  return groupRanges(files.map(f => kindOf(m, f, broken))).every(g => g.album ? g.kind === "media" : files.slice(g.from, g.till).every(f => drawsPicture(m, f) && !broken.has(pictureKey(m, f))));
}
export const fileIndexes = (m: AnyMsg) => filesOf(m).map(f => f.index);

/** How a message holds its pictures: "card", each a framed block among other
 *  things; "flush", edge to edge in the bubble, which clips them; "bare", no
 *  bubble at all (a hairline keeps a white picture's edge on a white chat). */
export type PictureHold = "card" | "flush" | "bare";
const bareLook = "rounded-[var(--an-bubble-radius,18px)] ring-1 ring-ink/10";
// Playback sits on the left: the other corner may have the message's time.
const playCorner = "left-1.5 bottom-1.5";

type Viewer = { index: number; opener: HTMLButtonElement };

/** time: put on the last picture's corner, for a message without a bubble.
 *  broken: files that could not be loaded as pictures, kept by the message
 *  until it is opened again; onBroken: one more, so it is drawn again. */
export function MessageFiles({ m, className = "mt-1.5", who = null, hold = "card", time, broken, onBroken }: { m: AnyMsg; className?: string; who?: Who | null; hold?: PictureHold; time?: ReactNode; broken: Set<string>; onBroken: () => void }) {
  const [viewer, setViewer] = useState<Viewer | null>(null);
  // Each tile's width:height once known (a picture's decoded size, a
  // video's poster or 16:9). The album lays out once all its pictures are known.
  const [ratios, setRatios] = useState(() => new Map<string, number>());
  const attached = filesOf(m);
  const hasPreview = attached.some(f => youtubePreviewID(f.name));
  const originalLinks = hasPreview ? youtubeLinks(m.body) : undefined;
  const visibleLinks = hasPreview && m.edited ? youtubeLinks(shownText(m)) : originalLinks;
  const preview = attached.find(f => {
    const id = youtubePreviewID(f.name);
    return id && originalLinks?.has(id) && visibleLinks?.has(id);
  });
  const files = attached.filter(f => {
    const id = youtubePreviewID(f.name);
    return !id || !originalLinks?.has(id);
  });
  const kinds = files.map(f => kindOf(m, f, broken));
  const groups = groupRanges(kinds).map(g => ({ ...g, files: files.slice(g.from, g.till) }));
  const album = viewer ? groups.find(g => g.album && g.kind === "media" && g.files.some(f => f.index === viewer.index)) : undefined;
  const lone = viewer && !album ? files.find(f => f.index === viewer.index && isPicture(f) && standing(m, f) === "open" && !notPictures.has(pictureKey(m, f)) && !broken.has(pictureKey(m, f))) : undefined;
  const shown = album?.files || (lone ? [lone] : []);
  const selected = viewer ? shown.findIndex(f => f.index === viewer.index) : -1;
  // A removed or no longer openable attachment closes its viewer.
  if (viewer && selected < 0) setViewer(null);
  if (!files.length && !preview) return null;
  const known = (key: string, ratio: number) => setRatios(current => current.get(key) === ratio ? current : new Map(current).set(key, ratio));
  // notPicture: the bytes were sniffed and are not a picture; otherwise the
  // fetch or decode failed, which is tried again on the next open.
  const failed = (key: string, notPicture: boolean) => { (notPicture ? notPictures : broken).add(key); onBroken(); };
  const lastFile = files[files.length - 1];
  return (
    <HtmlSender.Provider value={who}>
    <div className={"flex min-w-0 flex-col " + (hold === "card" ? "gap-1.5 " : "gap-1 ") + className}>
      {preview && standing(m, preview) === "open" && <YouTubeAttachment key={pictureKey(m, preview)} m={m} f={preview} id={youtubePreviewID(preview.name)!} />}
      {groups.map(g => {
        const key = pictureKey(m, g.files[0]);
        if (g.album && g.kind === "media") return <MediaAlbum key={"album\n" + key} m={m} hold={hold} files={g.files} ratios={ratios} onKnown={known} onFailed={failed} time={g.files.includes(lastFile) ? time : undefined}
          onOpen={(f, opener) => setViewer({ index: f.index, opener })} />;
        if (g.album) return <FileColumn key={"column\n" + key} m={m} files={g.files} music={g.kind === "music"} />;
        // Not an album: each file on its own (one, or a run of GIFs).
        return g.files.map(f => {
          const fileKey = pictureKey(m, f);
          const open = standing(m, f) === "open";
          const picture = drawsPicture(m, f) && !broken.has(fileKey);
          return <Fragment key={fileKey}>
            {picture ? <Picture m={m} f={f} hold={hold} time={f === lastFile ? time : undefined} onFailed={notPicture => failed(fileKey, notPicture)} onOpen={opener => setViewer({ index: f.index, opener })} /> :
              <div className="min-w-0 space-y-1">
                {open && (g.kind === "media" && videoName.test(f.name) || playableAudio.test(f.name)) ? <VideoFile m={m} f={f} /> : <FileChip m={m} f={f} music={g.kind === "music"} />}
                {open && !isThreadMsg(m) && <SaveToDrive m={m} index={f.index} />}
              </div>}
          </Fragment>;
        });
      })}
      {viewer && selected >= 0 && <MediaGallery m={m} f={shown[selected]} inAlbum={!!album}
        opener={viewer.opener} onClose={() => setViewer(null)}
        navigation={album ? {
          index: selected, total: shown.length,
          step: delta => setViewer(current => {
            if (!current) return current;
            const position = shown.findIndex(item => item.index === current.index);
            const next = position < 0 ? undefined : shown[position + delta];
            return next ? { ...current, index: next.index } : current;
          }),
        } : undefined} />}
    </div>
    </HtmlSender.Provider>
  );
}

// MediaAlbum is Telegram's Mode::Grid: LayoutMediaGroup at 430 px, scaled
// with its spacing to the bubble (history_view_media_grouped.cpp
// countCurrentSize), so positions are percentages of the block. Only the
// block's outer corners are rounded, by itself or by the bubble it fills. Until every picture's size is known the
// tiles are squares (Telegram Android's default ratio); the album then lays
// out once.
function MediaAlbum({ m, hold, files, ratios, onKnown, onFailed, onOpen, time }: {
  m: AnyMsg; hold: PictureHold; files: FileItem[]; ratios: Map<string, number>; time?: ReactNode;
  onKnown: (key: string, ratio: number) => void; onFailed: (key: string, notPicture: boolean) => void;
  onOpen: (f: FileItem, opener: HTMLButtonElement) => void;
}) {
  const keys = files.map(f => pictureKey(m, f));
  const ratioOf = (f: FileItem, key: string) => ratios.get(key) ?? (videoName.test(f.name) ? undefined : pictures.get(key)?.ratio);
  const ready = files.every((f, i) => videoName.test(f.name) || ratioOf(f, keys[i]) !== undefined);
  const sizes = files.map((f, i) => {
    const ratio = ready ? validRatio(ratioOf(f, keys[i]) ?? 16 / 9) : 1;
    return { width: Math.round(ratio * 1000), height: 1000 };
  });
  const tiles = layoutMediaGroup(sizes);
  const width = Math.max(...tiles.map(t => t.x + t.width)), height = Math.max(...tiles.map(t => t.y + t.height)); // as wide as its tiles, like Telegram's
  const pct = (v: number, of: number) => (v / of * 100).toFixed(4) + "%";
  return (
    <div data-image-group="" data-album="media" data-album-ready={ready ? "" : undefined} role="group" aria-label={"Album, " + files.length + " items"}
      className={"relative max-w-full overflow-hidden bg-sunken " + (hold === "flush" ? "mx-auto" : hold === "bare" ? bareLook : "rounded-xl")} style={{ width, aspectRatio: width + " / " + height }}>
      {files.map((f, i) => {
        const t = tiles[i];
        return <div key={keys[i]} data-tile={i} className="absolute overflow-hidden"
          style={{ left: pct(t.x, width), top: pct(t.y, height), width: pct(t.width, width), height: pct(t.height, height) }}>
          {videoName.test(f.name)
            ? <VideoTile m={m} f={f} onKnown={ratio => onKnown(keys[i], ratio)} onOpen={opener => onOpen(f, opener)} />
            : <PictureTile m={m} f={f} onKnown={ratio => onKnown(keys[i], ratio)} onFailed={notPicture => onFailed(keys[i], notPicture)} onOpen={opener => onOpen(f, opener)} />}
        </div>;
      })}
      {time}
    </div>
  );
}

function useInUse(key: string) {
  useEffect(() => {
    inUse.set(key, (inUse.get(key) || 0) + 1);
    return () => { const n = (inUse.get(key) || 1) - 1; if (n) inUse.set(key, n); else inUse.delete(key); };
  }, [key]);
}

// The album's pictures load together: they are fetched once the block is
// near the screen, as single pictures are.
function useNearScreen<T extends HTMLElement>(enabled: boolean, deps: unknown[], onNear: () => void) {
  const ref = useRef<T>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el || !enabled) return;
    const io = new IntersectionObserver((seen) => {
      if (!seen.some((s) => s.isIntersecting)) return;
      io.disconnect();
      onNear();
    }, { rootMargin: "200px" });
    io.observe(el);
    return () => io.disconnect();
  }, deps);
  return ref;
}

function PictureTile({ m, f, onKnown, onFailed, onOpen }: {
  m: AnyMsg; f: FileItem; onKnown: (ratio: number) => void; onFailed: (notPicture: boolean) => void; onOpen: (opener: HTMLButtonElement) => void;
}) {
  const store = useApp();
  const key = pictureKey(m, f);
  const known = pictures.get(key);
  const [url, setUrl] = useState(known?.picture ? known.url : "");
  const [animated, setAnimated] = useState(!!known?.animated);
  const [shown, setShown] = useState(!!url && known?.ratio !== undefined);
  const local = !!m._local || isOptimisticEditFile(m, f.index);
  const preview = useLocalPreview(m, f, shown);
  const [previewShown, setPreviewShown] = useState(false);
  useInUse(key);
  const alive = useRef(true);
  useEffect(() => () => { alive.current = false; }, []);
  const box = useNearScreen<HTMLButtonElement>(!url && !local, [key, local], () => {
    fetchPicture(store.api, m, f).then((p) => {
      if (!alive.current) return;
      if (p.picture) { setAnimated(!!p.animated); setUrl(p.url); } else onFailed(true);
    }).catch(() => { if (alive.current) onFailed(false); });
  });
  useEffect(() => { if (known?.ratio !== undefined) onKnown(known.ratio); }, [key]);
  if (url && animated) {
    return (
      <AnimatedImage
        src={url}
        alt={f.name}
        animated
        previewSrc={preview}
        busy={local}
        tile className="size-full rounded-none border-0" controlClassName={playCorner}
        mediaClassName="block size-full object-cover"
        onOpen={onOpen}
        openLabel={"Open picture " + f.name}
        openTitle={f.name}
        onDimensions={(w, h) => {
          const ratio = w / h;
          const cached = pictures.get(key);
          if (cached?.url === url) cached.ratio = ratio;
          onKnown(ratio);
          setShown(true);
        }}
        onError={() => onFailed(false)}
      />
    );
  }
  return (
    <button ref={box} type="button" onClick={e => { if (url) onOpen(e.currentTarget); }} aria-label={"Open picture " + f.name} title={f.name}
      aria-busy={local || undefined} className={"relative block size-full overflow-hidden bg-sunken " + tileFocus}>
      {preview && <LocalPicture src={preview} alt={url ? "" : f.name} local onReady={image => {
        if (!pictures.get(key)?.ratio) onKnown(image.naturalWidth / image.naturalHeight);
        setPreviewShown(true);
      }} className="absolute inset-0 size-full object-cover" />}
      {url && <img src={url} alt={f.name} onLoad={({ currentTarget: image }) => {
        const ratio = image.naturalWidth / image.naturalHeight;
        const cached = pictures.get(key);
        if (cached?.url === url) cached.ratio = ratio;
        onKnown(ratio);
        setShown(true);
      }} onError={() => onFailed(false)} decoding="async"
        className={"absolute inset-0 size-full object-cover " + (preview ? "" : "transition-opacity duration-200 motion-reduce:transition-none ") + (shown ? "opacity-100" : "opacity-0")} />}
      {!shown && !(preview && previewShown) && <span className="absolute inset-0 grid place-items-center text-muted"><IconPhoto size={28} stroke={1.6} className="animate-pulse motion-reduce:animate-none" /></span>}
    </button>
  );
}

// The focus ring of an album tile is drawn inside it: the album clips
// anything outside its rounded block. An outline paints above the picture
// (an inset box-shadow would sit under it).
const tileFocus = "focus-visible:rounded-none focus-visible:outline-3 focus-visible:-outline-offset-3 focus-visible:outline-agent-ink";

// A video in the album: its poster (made here, as on its own card) with
// Telegram's play badge; a tap opens the viewer, which plays it.
function VideoTile({ m, f, onKnown, onOpen }: { m: AnyMsg; f: FileItem; onKnown: (ratio: number) => void; onOpen: (opener: HTMLButtonElement) => void }) {
  const store = useApp();
  const key = pictureKey(m, f);
  const download = useDownload(m, f);
  const here = download.phase === "here" && !m._local;
  const inline = Number.isSafeInteger(f.size) && f.size > 0 && f.size <= INLINE_VIDEO_LIMIT;
  const [poster, setPoster] = useState<Poster | null>(() => posters.get(key) || null);
  useInUse(key);
  useEffect(() => { onKnown(poster?.url ? poster.width / poster.height : 16 / 9); }, [key, poster]);
  const alive = useRef(true);
  useEffect(() => () => { alive.current = false; }, []);
  const box = useNearScreen<HTMLButtonElement>(here && inline && !poster, [key, here, inline, !!poster], () => {
    void fetchPoster(store.api, m, f).then((p) => { if (alive.current && p) setPoster(p); });
  });
  const still = poster?.url || "";
  return (
    <button ref={box} type="button" onClick={e => onOpen(e.currentTarget)} aria-label={"Open video " + f.name} title={f.name}
      aria-busy={m._local || undefined} data-poster={still ? "ready" : here && inline && !poster ? "loading" : here && inline ? "none" : "waiting"}
      className={"group relative block size-full overflow-hidden bg-black text-white " + tileFocus}>
      {still && <img src={still} alt="" draggable={false} decoding="async" className="absolute inset-0 size-full object-cover" />}
      <span className="absolute inset-0 grid place-items-center">
        <span className="grid size-11 place-items-center rounded-full bg-black/60 shadow-lg transition-transform duration-150 group-hover:scale-105 motion-reduce:transition-none">
          {here && inline ? <IconPlayerPlayFilled size={22} className="translate-x-px" /> : download.phase !== "here" && !m._local ? <IconDownload size={20} /> : <IconMovie size={22} stroke={1.6} />}
        </span>
      </span>
      {(!here || !inline) && <span className="absolute bottom-1.5 left-1.5 rounded-full bg-black/60 px-2 py-0.5 text-[14px] tnum">{bytes(f.size)}</span>}
    </button>
  );
}

// FileColumn is Telegram's Mode::Column: documents (or audio) as rows of
// one block, each row keeping its own name, size and actions.
function FileColumn({ m, files, music }: { m: AnyMsg; files: FileItem[]; music: boolean }) {
  return (
    <div data-album={music ? "music" : "file"} role="group" aria-label={(music ? "Audio, " : "Files, ") + files.length + " items"}
      className="min-w-0 divide-y divide-outline/20 overflow-hidden rounded-xl border border-outline/25 bg-surface/80">
      {files.map(f => {
        const open = standing(m, f) === "open";
        return <div key={pictureKey(m, f)} className="min-w-0 space-y-1 py-0.5">
          {open && playableAudio.test(f.name) ? <div className="px-2.5"><VideoFile m={m} f={f} bare /></div> : <FileChip m={m} f={f} bare music={music} />}
          {open && !isThreadMsg(m) && <div className="px-2.5 pb-1"><SaveToDrive m={m} index={f.index} /></div>}
        </div>;
      })}
    </div>
  );
}

// useFileBytes fetches one file into object URLs, freed when the message
// goes: url holds the bytes as sent (to save), picture what it shows as a
// picture ("" when it is not one; for an SVG, a PNG drawn from it).
function useFileBytes() {
  const store = useApp();
  const urls = useRef<string[]>([]);
  useEffect(() => () => { urls.current.forEach((u) => URL.revokeObjectURL(u)); }, []);
  return async (m: AnyMsg, f: FileItem) => {
    const { bytes: b } = await store.api.file(m.id, m._fileSourceIndex?.[f.index] ?? f.index, m.dir);
    const shown = await pictureBlob(m, f, b);
    const url = shown && !svgName.test(f.name) ? URL.createObjectURL(shown) : asSent(b);
    const picture = !shown ? "" : svgName.test(f.name) ? URL.createObjectURL(shown) : url;
    urls.current.push(url);
    if (picture && picture !== url) urls.current.push(picture);
    return { url, picture, bytes: b };
  };
}

// save hands the file to the browser through a link clicked inside the
// skin's own tree (never the page's body).
export function save(url: string, name: string, into: HTMLElement) {
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.rel = "noopener";
  a.hidden = true;
  into.append(a);
  a.click();
  a.remove();
}

// Pictures already fetched, by message, file and direction: a conversation
// opened again (or a topic switched back to) shows them at once instead of
// fetching and decrypting them again. The most recent PICTURES_KEPT stay,
// and any picture on screen: an object URL is freed only once no mounted
// Picture uses it. clearPictures frees them all (unmount). warmPictures
// fetches the newest pictures of a conversation about to open.
const PICTURES_KEPT = 48;
// url is what shows; download, when set, the bytes as sent (an SVG's).
type Pic = { url: string; download?: string; blob?: Blob; picture: boolean; animated?: boolean; ratio?: number; youtube?: string };
const pictures = new Map<string, Pic>();
const fetchingPics = new Map<string, Promise<Pic>>();
const inUse = new Map<string, number>(); // mounted Pictures per key
// Keyed by the message's logical identity: an outgoing chat message keeps
// its lid while its id changes from the send id to the stored id, so a
// picture loaded (or shown from its own bytes) stays shown, never blank.
// A received message is keyed by its own (physical) id: a lid it carries is
// the sender's and never names one of its pictures here.
// Fetching still names the message's current id.
const isOptimisticFileEdit = (m: AnyMsg) => !!m._change && m._change.status !== "failed" && !!m._change.hasFileChanges;
const isOptimisticEditFile = (m: AnyMsg, index: number) => isOptimisticFileEdit(m) && !!m._files?.[index];
const pictureKey = (m: AnyMsg, f: FileItem) => {
  const revKey = m.revision_key ? "rk:" + m.revision_key + "\n" : "";
  const qRev = !isThreadMsg(m) && (m.queued_send?.rev || 0) > 1 ? "q" + m.queued_send!.rev + "\n" : "";
  const editTag = isOptimisticFileEdit(m) ? "edit:" + (m._change!.token ?? 0) + ":" + (m._fileSourceIndex?.[f.index] ?? "new") + "\n" : "";
  return (!isThreadMsg(m) && m.dir === "out" && m.lid || m.id) + "\n" + (m.revision || 0) + "\n" + revKey + qRev + editTag + f.index + "\n" + f.name + "\n" + f.size + "\n" + m.dir;
};
// The lid a sending picture's own bytes are kept under (local-previews.ts).
// Never reuse the initial-send preview once a message has been edited or its
// queued send revision advanced past initial creation.
const previewLid = (m: AnyMsg) => !isThreadMsg(m) && m.dir === "out" && !m.edited && !(m.revision && m.revision > 0) && !m.revision_key && !((m.queued_send?.rev || 0) > 1) ? m.lid : undefined;
// A sending picture's own bytes, shown until the stored picture is drawn
// (shown). Its URL is made as the picture mounts, before it paints, and held
// while it stays mounted: through the row's _local -> stored change (same
// lid, same picture), until the stored picture is drawn or it leaves the
// screen; then freed once no other mounted picture holds it. While the
// message is still sending its row keeps the bytes (_files) to show again.
function useLocalPreview(m: AnyMsg, f: FileItem, shown: boolean): string | undefined {
  const lid = previewLid(m);
  const editBlob = isOptimisticEditFile(m, f.index) ? m._files?.[f.index] : undefined;
  const file = useRef(m._files?.[f.index]);
  file.current = m._files?.[f.index] ?? file.current;
  const [held, setHeld] = useState<string | undefined>(undefined);
  useLayoutEffect(() => {
    if (shown) { setHeld(undefined); return; }
    if (editBlob && canPreview(editBlob)) {
      const url = URL.createObjectURL(editBlob);
      setHeld(url);
      return () => URL.revokeObjectURL(url);
    }
    if (!lid) { setHeld(undefined); return; }
    const url = retainLocalPreview(lid, f.index, file.current);
    setHeld(url);
    return () => releaseLocalPreview(lid, f.index, url);
  }, [shown, lid, f.index, editBlob]);
  return shown ? undefined : held;
}

export function clearPictures() {
  clearLocalPreviews();
  clearMediaURLs();
  notPictures.clear();
  svgProblems.clear();
  for (const p of pictures.values()) { URL.revokeObjectURL(p.url); if (p.download) URL.revokeObjectURL(p.download); }
  pictures.clear();
  fetchingPics.clear();
  for (const p of posters.values()) if (p.url) URL.revokeObjectURL(p.url);
  posters.clear();
  fetchingPosters.clear();
}

function keep<T extends { url: string; download?: string }>(map: Map<string, T>, key: string, p: T) {
  map.set(key, p);
  for (const [k, old] of map) {
    if (map.size <= PICTURES_KEPT) break;
    if (inUse.get(k)) continue; // on screen: kept until it is not
    map.delete(k);
    if (old.url) URL.revokeObjectURL(old.url);
    if (old.download) URL.revokeObjectURL(old.download);
  }
}
const rememberPicture = (key: string, p: Pic) => keep(pictures, key, p);

// Video posters (video-poster.ts), kept like pictures and under the same key:
// a still made here from the file once it is here, or url "" when a capture
// gave none (Play stays). Captures run one at a time, only for cards on
// screen, only for files Play could open (at most INLINE_VIDEO_LIMIT).
type Poster = { url: string; width: number; height: number };
const noPoster: Poster = { url: "", width: 0, height: 0 };
const posters = new Map<string, Poster>();
const fetchingPosters = new Map<string, Promise<Poster | null>>();
let posterTurn: Promise<unknown> = Promise.resolve();

function fetchPoster(api: Api, m: AnyMsg, f: FileItem): Promise<Poster | null> {
  const key = pictureKey(m, f);
  const have = posters.get(key);
  if (have) return Promise.resolve(have);
  let p = fetchingPosters.get(key);
  if (p) return p;
  const job = posterTurn.then(async (): Promise<Poster | null> => {
    if (!inUse.get(key)) return null; // left before its turn: asked again when shown
    let b = (await api.file(m.id, m._fileSourceIndex?.[f.index] ?? f.index, m.dir)).bytes;
    let type = b.byteLength === f.size && b.byteLength <= INLINE_VIDEO_LIMIT ? sniffVideo(b) : "";
    if (!type) return noPoster;
    // The same bytes Play gives WebKitGTK (video-interleave.ts).
    if (webkitGTK && (type === "video/mp4" || type === "video/quicktime")) {
      try { b = interleaveMp4(b); type = "video/mp4"; } catch { /* the bytes as sent */ }
    }
    const blob = new Blob([b as BlobPart], { type });
    b = new Uint8Array(0);
    const still = await capturePoster(blob);
    return still ? { url: URL.createObjectURL(still.blob), width: still.width, height: still.height } : noPoster;
  }).catch(() => noPoster);
  posterTurn = job;
  p = job.then((r) => {
    if (!r) return null;
    if (fetchingPosters.get(key) !== p) { if (r.url) URL.revokeObjectURL(r.url); return null; } // cleared meanwhile
    keep(posters, key, r);
    return r;
  }).finally(() => { if (fetchingPosters.get(key) === p) fetchingPosters.delete(key); });
  fetchingPosters.set(key, p);
  return p;
}

function fetchPicture(api: Api, m: AnyMsg, f: FileItem): Promise<Pic> {
  const key = pictureKey(m, f);
  const have = pictures.get(key);
  if (have) return Promise.resolve(have);
  let p = fetchingPics.get(key);
  if (!p) {
    p = api.file(m.id, m._fileSourceIndex?.[f.index] ?? f.index, m.dir).then(async ({ bytes: b }) => {
      const blob = await pictureBlob(m, f, b);
      const svg = !!blob && svgName.test(f.name);
      const animated = !!blob && !svg && (blob.type === "image/gif" || blob.type === "image/webp") && isAnimatedImageBytes(b);
      const pic: Pic = { url: blob ? URL.createObjectURL(blob) : asSent(b), download: svg ? asSent(b) : undefined, blob, picture: !!blob, animated,
        youtube: blob?.type === "image/jpeg" && youtubePreviewID(f.name) ? youtubeTitle(b) : undefined };
      if (fetchingPics.get(key) === p) rememberPicture(key, pic);
      return pic;
    }).finally(() => fetchingPics.delete(key));
    fetchingPics.set(key, p);
  }
  return p;
}

function YouTubeAttachment({ m, f, id }: { m: AnyMsg; f: FileItem; id: string }) {
  const { api } = useApp();
  const key = pictureKey(m, f);
  const [picture, setPicture] = useState(() => pictures.get(key));
  const [failed, setFailed] = useState(false);
  useInUse(key);
  useEffect(() => {
    let active = true;
    void fetchPicture(api, m, f).then(result => { if (active) setPicture(result); })
      .catch(() => { if (active) setFailed(true); });
    return () => { active = false; };
  }, [api, key]);
  if (failed || !picture?.youtube) return null;
  return <YouTubeMessageCard id={id} title={picture.youtube} url={picture.url} failed={() => setFailed(true)} />;
}

/** warmPictures fetches the newest few pictures of a conversation (the ones
 *  its first screen shows), so they are there when it opens. */
export function warmPictures(api: Api, messages: AnyMsg[] | null | undefined, n = 4) {
  const want: [AnyMsg, FileItem][] = [];
  for (const m of [...(messages || [])].reverse()) {
    for (const f of filesOf(m)) if (want.length < n && standing(m, f) === "open" && isPicture(f)) want.push([m, f]);
    if (want.length >= n) break;
  }
  for (const [m, f] of want) fetchPicture(api, m, f).catch(() => {});
}

// MediaGallery is the existing viewer for one picture, or for an album:
// Previous/Next, arrows and swipe step through the album's photos and
// videos in order. A video plays in the viewer with its own card (Play,
// download states and limits as on its own).
function MediaGallery({ m, f, inAlbum, opener, onClose, navigation }: {
  m: AnyMsg; f: FileItem; inAlbum: boolean; opener: HTMLButtonElement; onClose: () => void;
  navigation?: ImageNavigation;
}) {
  const store = useApp(), portal = usePortal();
  const hasPerson = useStore(store, state => state.overview?.person?.state === "self");
  const key = pictureKey(m, f);
  const video = videoName.test(f.name);
  const [loaded, setLoaded] = useState<{ key: string; picture: Pic | null } | null>(null);
  const cached = pictures.get(key);
  const result = loaded?.key === key ? loaded.picture : cached;
  useEffect(() => {
    if (video || pictures.has(key)) return;
    let current = true;
    fetchPicture(store.api, m, f).then(
      picture => { if (current) setLoaded({ key, picture }); },
      () => { if (current) setLoaded({ key, picture: null }); },
    );
    return () => { current = false; };
  }, [key, store]);

  const drive = inAlbum && !isThreadMsg(m) && <SaveToDrive m={m} index={f.index} />;
  if (video) return <ImageViewer name={f.name} imageKey={key} loadFailed={false} onClose={onClose} opener={opener} navigation={navigation}
    content={<VideoFile key={key} m={m} f={f} inViewer />} actions={drive} />;
  const src = result?.picture ? result.url : undefined;
  return <ImageViewer src={src} blob={result?.blob} animated={!!result?.animated} nativeCopy={store.host.android?.copyImage} name={f.name} imageKey={key} loadFailed={result !== undefined && !src}
    onClose={onClose} opener={opener} navigation={navigation}
    openInApp={src && store.api.host.platform === "daemon" && !svgName.test(f.name) ? () => store.api.openImage(m.id, m._fileSourceIndex?.[f.index] ?? f.index, m.dir) : undefined}
    actions={src && <><Button icon={<IconDownload size={20} />} onClick={() => save(result?.download || src, f.name, portal)}>Download</Button>
      {hasPerson && <Button onClick={async () => {
        if (await openPictureEditor({ into: portal, look: pictureLook, src, save: png => store.api.setPersonPicture(png) })) await store.refetch();
      }}>Use as my picture</Button>}
      {drive}</>} />;
}

// A timeline may defer the resize until a pressed control receives its click.
export const PictureLayout = createContext<(apply: () => void) => void>(apply => apply());

function Picture({ m, f, hold, time, onFailed, onOpen }: { m: AnyMsg; f: FileItem; hold: PictureHold; time?: ReactNode; onFailed: (notPicture: boolean) => void; onOpen: (opener: HTMLButtonElement) => void }) {
  const store = useApp();
  const layout = useContext(PictureLayout);
  const box = useRef<HTMLButtonElement>(null);
  const key = pictureKey(m, f);
  const known = pictures.get(key);
  const [url, setUrl] = useState(known?.picture ? known.url : "");
  const [animated, setAnimated] = useState(!!known?.animated);
  const [shown, setShown] = useState(!!url); // a picture seen before shows at once; a new one fades in
  const local = !!m._local || isOptimisticEditFile(m, f.index);
  // While sending (and until the stored picture is drawn) its own bytes show.
  const preview = useLocalPreview(m, f, shown);
  useInUse(key);
  useEffect(() => {
    const el = box.current;
    if (!el || url || local) return;
    let alive = true;
    const io = new IntersectionObserver((seen) => {
      if (!seen.some((s) => s.isIntersecting)) return;
      io.disconnect();
      fetchPicture(store.api, m, f).then((p) => {
        if (!alive) return;
        if (p.picture) { setAnimated(!!p.animated); setUrl(p.url); } else onFailed(true);
      }).catch(() => { if (alive) onFailed(false); });
    }, { rootMargin: "200px" });
    io.observe(el);
    return () => { alive = false; io.disconnect(); };
  }, [key, local]);
  // Beside other files each has its own link; a message of pictures offers it in its menu.
  const drive = hold === "card" && !isThreadMsg(m) && <SaveToDrive m={m} index={f.index} />;
  // Narrower than its bubble's words: the rest is the picture itself, out of
  // focus, as in Telegram (history_view_photo.cpp, blurred background).
  const [narrow, setNarrow] = useState(false);
  useLayoutEffect(() => {
    const picture = hold === "flush" && shown ? box.current?.querySelector("img,canvas") : null;
    setNarrow(!!picture && picture.clientWidth < box.current!.clientWidth - 1);
  }, [hold, shown, url]);
  if (url && animated) {
    return (
      <div className="min-w-0 space-y-1">
        <div className={"relative max-w-full " + (hold === "flush" ? "" : "w-fit")}>
        <AnimatedImage
          className={hold === "flush" ? "!flex min-w-full !rounded-none !border-0" : hold === "bare" ? "!flex min-w-48 !rounded-[var(--an-bubble-radius,18px)] !border-0 ring-1 ring-ink/10" : ""}
          controlClassName={playCorner}
          src={url}
          alt={f.name}
          animated
          previewSrc={preview}
          busy={local}
          mediaClassName="block h-auto max-h-[min(60dvh,480px)] w-auto max-w-full object-contain"
          onOpen={onOpen}
          openLabel={"Open picture " + f.name}
          openTitle={"Open full image: " + f.name}
          onDimensions={(w, h) => {
            const cached = pictures.get(key);
            if (cached?.url === url) cached.ratio = w / h;
            if (!shown) layout(() => setShown(true));
          }}
          onError={() => onFailed(false)}
        />
        {time}
        </div>
        {drive}
      </div>
    );
  }
  // Keep a placeholder while loading; a single picture keeps its whole
  // aspect ratio, bounded by the conversation and viewport.
  // The fetch above already waits until the picture is near the screen, so
  // the img loads at once (a lazy img could stay unloaded when it replaces
  // an album tile that already had the picture). The placeholder keeps its
  // size until the img has loaded: dropping it at the url collapsed the box
  // until decode, moving the rows around it, even under a pressed pointer.
  const sized = shown || !!preview;
  return (
    <div className="min-w-0 space-y-1">
      <div className={"relative max-w-full " + (hold === "flush" ? "" : "w-fit")}>
      <button ref={box} type="button" onClick={e => { if (url) onOpen(e.currentTarget); }} aria-label={"Open picture " + f.name} title={"Open full image: " + f.name}
        className={"relative flex max-w-full items-center justify-center overflow-hidden bg-sunken " + (hold === "flush" ? "min-h-11 min-w-full " + tileFocus : hold === "bare" ? "min-h-11 min-w-36 " + bareLook : "rounded-xl border border-outline/30")}
        aria-busy={local || undefined}
        style={sized ? { width: "fit-content" } : { width: 360, aspectRatio: "4 / 3" }}>
        {narrow && url && <span aria-hidden="true" className="absolute inset-0 scale-110 bg-cover bg-center blur-xl" style={{ backgroundImage: "url(" + url + ")" }} />}
        {preview && <LocalPicture src={preview} alt={url ? "" : f.name} local
          className="relative block h-auto max-h-[min(60dvh,480px)] w-auto max-w-full object-contain" />}
        {url && <img src={url} alt={f.name} onLoad={({ currentTarget: image }) => {
          const cached = pictures.get(key);
          if (cached?.url === url) cached.ratio = image.naturalWidth / image.naturalHeight;
          if (!shown) layout(() => setShown(true));
        }} onError={() => onFailed(false)} decoding="async"
          className={(preview || !shown ? "absolute inset-0 size-full object-contain " : "relative block h-auto max-h-[min(60dvh,480px)] w-auto max-w-full object-contain ") + (preview ? "" : "transition-opacity duration-200 motion-reduce:transition-none ") + (shown ? "opacity-100" : "opacity-0")} />}
        {!shown && !preview && <span className="absolute inset-0 grid place-items-center text-muted"><IconPhoto size={28} stroke={1.6} className="animate-pulse motion-reduce:animate-none" /></span>}
      </button>
      {time}
      </div>
      {drive}
    </div>
  );
}

// Big received files wait for a tap, as on Telegram (FileView.fetch: videos
// over 10 MiB, other files over 3 MiB, cleared copies). The download runs in
// this device's AgentNet whatever the page does; the page follows it one
// step at a time (each progress answer comes once it moved) and shares one
// state per file between the chip and the video around it.
type Download = { phase: "wait" | "fetching" | "failed" | "gone" | "here"; have: number; total: number; error?: string };
const downloads = new Map<string, Download>();
const downloadSubs = new Map<string, Set<() => void>>();
const following = new Set<string>();

function setDownload(key: string, d: Download) {
  downloads.set(key, d);
  downloadSubs.get(key)?.forEach((fn) => fn());
}

async function follow(api: Api, key: string, m: AnyMsg, f: FileItem, p: FileProgress) {
  if (following.has(key)) return;
  following.add(key);
  try {
    for (;;) {
      if (p.done) return setDownload(key, { phase: "here", have: p.total, total: p.total });
      if (p.gone) return setDownload(key, { phase: "gone", have: 0, total: p.total, error: p.error });
      if (p.error) return setDownload(key, { phase: "failed", have: p.have, total: p.total, error: p.error });
      if (!p.fetching) return setDownload(key, { phase: "wait", have: p.have, total: p.total }); // nothing runs now (a restart): offer it again
      setDownload(key, { phase: "fetching", have: p.have, total: p.total });
      p = await api.fileProgress(m.id, f.index, m.dir, p.have);
    }
  } catch (e) {
    setDownload(key, { phase: "failed", have: downloads.get(key)?.have || 0, total: downloads.get(key)?.total || f.size, error: errorText(e) });
  } finally { following.delete(key); }
}

// useDownload is where a waiting file stands here, and start() downloads it:
// the progress shows at once, before the request leaves.
function useDownload(m: AnyMsg, f: FileItem) {
  const store = useApp();
  const key = pictureKey(m, f);
  const subscribe = useCallback((fn: () => void) => {
    let subs = downloadSubs.get(key);
    if (!subs) downloadSubs.set(key, subs = new Set());
    subs.add(fn);
    return () => { subs!.delete(fn); if (!subs!.size) downloadSubs.delete(key); };
  }, [key]);
  const known = useSyncExternalStore(subscribe, () => downloads.get(key));
  const waiting = f.fetch === "wait" || f.fetch === "fetching";
  useEffect(() => { // a download started earlier, maybe elsewhere: follow it again
    if (f.fetch !== "fetching" || known || following.has(key)) return;
    following.add(key); // held through the first request, so the file's other card asks once
    void store.api.fileProgress(m.id, f.index, m.dir, -1).then((p) => { following.delete(key); return follow(store.api, key, m, f, p); }).catch(() => { following.delete(key); });
  }, [key, f.fetch]);
  const d: Download = !waiting ? { phase: "here", have: f.size, total: f.size } : known || { phase: f.fetch === "fetching" ? "fetching" : "wait", have: 0, total: f.size };
  const start = () => {
    if (d.phase === "fetching" && following.has(key)) return;
    setDownload(key, { phase: "fetching", have: d.phase === "failed" ? d.have : 0, total: d.total || f.size });
    store.api.fetchFile(m.id, f.index, m.dir).then((p) => follow(store.api, key, m, f, p))
      .catch((e) => setDownload(key, { phase: "failed", have: 0, total: f.size, error: errorText(e) }));
  };
  return { ...d, start };
}

function DownloadState({ f, d }: { f: FileItem; d: ReturnType<typeof useDownload> }) {
  const pct = d.total > 0 ? Math.min(100, Math.floor((d.have / d.total) * 100)) : 0;
  if (d.phase === "fetching") return (
    <div className="w-full space-y-1" data-download="fetching">
      <div role="progressbar" aria-label={"Downloading " + f.name} aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct}
        className="h-1.5 w-full overflow-hidden rounded-full bg-sunken">
        <div className="h-full rounded-full bg-accent transition-[width] duration-200 motion-reduce:transition-none" style={{ width: pct + "%" }} />
      </div>
      <p className="text-[14px] text-muted tnum">Downloading {pct}% · {bytes(Math.round(f.size * pct / 100))} of {bytes(f.size)}</p>
    </div>);
  if (d.phase === "failed") return (
    <div className="flex flex-wrap items-center gap-2" data-download="failed">
      <p role="status" className="text-[14px] text-text-2">Couldn’t download: {d.error}</p>
      <Button className="min-h-11" aria-label={"Retry download " + f.name} onClick={d.start}>Retry</Button>
    </div>);
  if (d.phase === "gone") return <p role="status" className="text-[14px] text-text-2" data-download="gone">This file is no longer on the relay.</p>;
  return (
    <Button className="min-h-11" icon={<IconDownload size={18} />} aria-label={"Download " + f.name + ", " + bytes(f.size)} data-download="wait" onClick={d.start}>
      Download · {bytes(f.size)}
    </Button>);
}

// Each open owns one Blob. Closing or leaving invalidates a pending read;
// host.file has no AbortSignal, so its late bytes are discarded, not cached.
function VideoFile({ m, f, inViewer = false, bare = false }: { m: AnyMsg; f: FileItem; inViewer?: boolean; bare?: boolean }) {
  const store = useApp();
  const leaving = useLeaving();
  const leavingRef = useRef(leaving);
  leavingRef.current = leaving;
  const audio = playableAudio.test(f.name);
  const noun = audio ? "audio" : "video";
  const media = useRef<HTMLMediaElement>(null);
  // Keep the element through React's ref detach so unmount cleanup can pause
  // and unload it before revoking the Blob, even after removal from the DOM.
  const bindMedia = useCallback((node: HTMLMediaElement | null) => { if (node) media.current = node; }, []);
  const owned = useRef("");
  const generation = useRef(0);
  const mounted = useRef(true);
  const pending = useRef(false);
  const startPaused = useRef(false);
  const [url, setURL] = useState("");
  const [phase, setPhase] = useState<"idle" | "loading" | "ready" | "failed">("idle");
  const [playAfterDownload, setPlayAfterDownload] = useState(false);
  const [note, setNote] = useState("");
  const [expanded, setExpanded] = useState<VideoPlace | null>(null);
  const download = useDownload(m, f);
  const inline = Number.isSafeInteger(f.size) && f.size > 0 && f.size <= INLINE_VIDEO_LIMIT;
  const key = pictureKey(m, f);
  const here = download.phase === "here";
  const opening = phase === "loading" || playAfterDownload;
  const frame = useRef<HTMLElement | null>(null);
  const [poster, setPoster] = useState<Poster | null>(() => posters.get(key) || null);
  useInUse(key);
  // The poster is asked for once the card is near the screen and its file is
  // here; nothing else waits for it.
  useEffect(() => {
    const el = frame.current;
    if (!el || audio || !here || !inline || poster || opening) return;
    let alive = true;
    const io = new IntersectionObserver((seen) => {
      if (!seen.some((s) => s.isIntersecting)) return;
      io.disconnect();
      void fetchPoster(store.api, m, f).then((p) => { if (alive && p) setPoster(p); });
    }, { rootMargin: "200px" });
    io.observe(el);
    return () => { alive = false; io.disconnect(); };
  }, [key, here, inline, !!poster, !!url, opening]);

  function release(reset = true) {
    generation.current++;
    pending.current = false;
    const video = media.current;
    if (video) { video.pause(); video.removeAttribute("src"); video.load(); }
    if (owned.current) { URL.revokeObjectURL(owned.current); owned.current = ""; }
    if (mounted.current) { setExpanded(null); setPlayAfterDownload(false); }
    if (reset && mounted.current) { setURL(""); setPhase("idle"); setNote(""); }
  }
  // Where native fullscreen is off (the Linux app), the window-size view.
  function expand() {
    const v = media.current;
    if (!v || !owned.current) return;
    const playing = !v.paused && !v.ended;
    v.pause();
    setExpanded({ time: v.currentTime, playing });
  }
  function collapse(to: VideoPlace) {
    setExpanded(null);
    const v = media.current;
    if (!v || !owned.current) return;
    v.currentTime = to.time;
    if (to.playing) void v.play().catch(() => {});
  }
  function failed(message: string) {
    release(false);
    if (mounted.current) { setURL(""); setPhase("failed"); setNote(message); }
  }
  useEffect(() => {
    // Keep the inert outgoing node mounted, but unload it immediately.
    // A cancelled transition can return this same card: offer Play again.
    if (leaving) release(false);
    else if (url && !owned.current) release();
  }, [leaving]);
  useEffect(() => {
    mounted.current = true;
    const hidden = () => { if (document.hidden) release(); };
    const leave = () => release();
    document.addEventListener("visibilitychange", hidden);
    window.addEventListener("pagehide", leave);
    const off = store.api.host.android?.onVisibility(visible => { if (!visible) release(); });
    return () => {
      mounted.current = false;
      document.removeEventListener("visibilitychange", hidden);
      window.removeEventListener("pagehide", leave);
      off?.(); release(false);
    };
  }, [store]);
  useEffect(() => {
    if (!url || !media.current || leavingRef.current || startPaused.current) return;
    const visit = generation.current;
    // This follows an explicit Play click; async decrypt may consume its
    // transient activation. Keep controls for a second native Play tap.
    void media.current.play().catch((e: unknown) => {
      if (!mounted.current || generation.current !== visit) return;
      if (e instanceof DOMException && e.name === "NotAllowedError") setNote("Tap Play in the " + noun + " controls to start.");
      else failed("This " + noun + " can’t be played here. Download to play it.");
    });
  }, [url]);
  async function open(paused = false) {
    if (!inline || leavingRef.current || pending.current || owned.current || document.hidden || store.api.host.android?.visible() === false) return;
    const visit = ++generation.current;
    pending.current = true; setPhase("loading"); setNote("Loading " + noun + "…");
    try {
      let b = (await store.api.file(m.id, f.index, m.dir)).bytes;
      if (!mounted.current || leavingRef.current || generation.current !== visit || !store.isActive()) return;
      if (b.byteLength > INLINE_VIDEO_LIMIT || b.byteLength !== f.size) throw Error((audio ? "Audio" : "Video") + " size differs from its attachment details. Download to play it.");
      let type = audio ? sniffAudio(b) : sniffVideo(b);
      if (!type) throw Error("This " + noun + " can’t be played here. Download to play it.");
      // WebKitGTK's player reads the wrong bytes in files whose sound and
      // picture lie far apart (video-interleave.ts): play the same packets in
      // time order. If that fails, the file as sent.
      if (webkitGTK && (type === "video/mp4" || type === "video/quicktime")) {
        try { b = interleaveMp4(b); type = "video/mp4"; } catch { /* the bytes as sent */ }
      }
      const prepare = (window as Window & { __agentnetBundledMediaReady?: () => Promise<void> }).__agentnetBundledMediaReady;
      if (prepare) {
        await prepare();
        if (!mounted.current || leavingRef.current || generation.current !== visit || !store.isActive()) return;
      }
      const blob = new Blob([b as BlobPart], { type });
      b = new Uint8Array(0);
      owned.current = URL.createObjectURL(blob);
      startPaused.current = paused;
      setURL(owned.current); setPhase("ready"); setNote(paused ? "Tap Play in the " + noun + " controls to start." : "");
    } catch (e) {
      if (mounted.current && !leavingRef.current && generation.current === visit) failed(errorText(e));
    } finally { if (generation.current === visit) pending.current = false; }
  }
  // A Play tap on Android can request the same download as the file chip.
  // Keep the intent on this card only. A completed download can outlive it.
  const deferred = store.api.host.platform === "android" && inline && !here && download.phase !== "gone";
  function play() {
    if (here) { void open(); return; }
    if (!deferred || playAfterDownload || leavingRef.current || document.hidden || store.api.host.android?.visible() === false) return;
    setPlayAfterDownload(true);
    if (download.phase !== "fetching") download.start();
  }
  // Opened from an album tile: that tap is the Play tap, as in Telegram's viewer.
  useEffect(() => { if (inViewer && here) void open(); }, []);
  useEffect(() => {
    if (!playAfterDownload) return;
    if (here) { setPlayAfterDownload(false); void open(true); }
    else if (download.phase !== "fetching") setPlayAfterDownload(false);
  }, [playAfterDownload, download.phase]);

  // The card's frame: the poster (or a plain dark frame while it is made, or
  // when none could be), with Play over it when this device can open the
  // video, as Telegram draws Play/Download in the middle of its thumbnail
  // (5ff61571 history_view_gif.cpp 794–871).
  const still = poster?.url || "";
  const ratio = still && poster ? poster.width / poster.height : 16 / 9;
  const frameStyle = { aspectRatio: still && poster ? poster.width + " / " + poster.height : "16 / 9", width: still ? "min(100%, calc(min(60dvh, 480px) * " + ratio.toFixed(4) + "))" : "min(360px, 100%)" };
  const frameClass = "relative block max-w-full overflow-hidden rounded-xl border border-outline/30 bg-black text-white";
  const playable = (here && inline) || deferred;
  const preparing = here && inline && !poster;
  const face = <>
    {still && <img src={still} alt="" draggable={false} decoding="async" className="absolute inset-0 size-full object-contain" />}
    {preparing && <span className="absolute inset-0 animate-pulse bg-white/10 motion-reduce:animate-none" />}
    {!playable && <span className="absolute inset-0 grid place-items-center text-white/70"><IconMovie size={32} stroke={1.5} /></span>}
  </>;
  const posterState = still ? "ready" : preparing ? "loading" : here && inline ? "none" : "waiting";
  const playLabel = "Play " + noun + " " + f.name;
  const playButton = (
    <span className="grid size-14 place-items-center rounded-full bg-black/60 shadow-lg transition-transform duration-150 group-hover:scale-105 motion-reduce:transition-none">
      {opening ? <IconLoader2 size={26} className="animate-spin motion-reduce:animate-none" /> : <IconPlayerPlayFilled size={26} className="translate-x-px" />}
    </span>);
  const failedPlay = () => { if (owned.current) failed("This " + noun + " can’t be played here. Download to play it."); };
  return (
    <div role="group" aria-label={(audio ? "Audio " : "Video ") + f.name} className={"w-full min-w-0 space-y-1.5 " + (inViewer ? "max-w-[min(100%,960px)]" : "max-w-[480px]")}>
      {audio ? <div className="flex min-w-0 items-center gap-2">
          {!url && playable && <button type="button" aria-label={playLabel} title={"Play " + f.name} aria-busy={opening || undefined} onClick={play}
            className="group shrink-0 text-white">{playButton}</button>}
          <div className="min-w-0 flex-1"><FileChip m={m} f={f} music bare={bare} /></div>
        </div>
      : url ? null : playable
        ? <button ref={(el) => { frame.current = el; }} type="button" aria-label={playLabel} title={"Play " + f.name} aria-busy={opening || undefined}
            data-poster={posterState} onClick={play} className={frameClass + " group"} style={frameStyle}>
            {face}
            <span className="absolute inset-0 grid place-items-center">{playButton}</span>
          </button>
        : <div ref={(el) => { frame.current = el; }} aria-hidden="true" data-poster={posterState} className={frameClass} style={frameStyle}>{face}</div>}
      {/* preload="auto": the bytes are in memory; "none" froze a few seconds in on the Linux app (October 29, 2026). */}
      {url && (audio ? <audio ref={bindMedia} src={url} controls preload="auto" aria-label={f.name} className="block w-full" onError={failedPlay} />
        : <video ref={bindMedia} src={url} controls playsInline preload="auto" aria-label={f.name}
        className={"block w-full rounded-xl bg-black object-contain " + (inViewer ? "max-h-[65dvh]" : "max-h-[min(60dvh,480px)]")} onError={failedPlay} />)}
      {!audio && <FileChip m={m} f={f} />}
      {inline ? (opening || phase === "ready") && <div className="flex flex-wrap items-center gap-2">
        <Button className="min-h-11" aria-label={"Close " + noun + " " + f.name} onClick={() => release()}>Close {noun}</Button>
        {!audio && phase === "ready" && !inViewer && !document.fullscreenEnabled && <Button className="min-h-11" aria-label={"Expand video " + f.name} onClick={expand}>Expand</Button>}
      </div> : here && <p className="text-[14px] text-muted">{f.size > INLINE_VIDEO_LIMIT ? (audio ? "Audio files" : "Videos") + " up to 16 MiB can play here." : "This " + noun + "’s size is unknown."} Download to play this file.</p>}
      {note && <p role="status" className="text-[14px] text-text-2">{note}</p>}
      {url && expanded && <VideoViewer src={url} name={f.name} from={expanded} onClose={collapse} />}
    </div>
  );
}

// A file row that opens a viewer is one button (as Slack's file rows); its
// label shows only on wider screens.
const rowButton = "-my-1 flex min-h-11 min-w-0 flex-1 items-center gap-2.5 rounded-lg py-1 text-left hover:bg-sunken/60 focus-visible:outline-2 focus-visible:outline-accent disabled:opacity-50";
const rowLabel = (text: string) => <span aria-hidden="true" className="inline-flex min-h-11 shrink-0 items-center rounded-full bg-surface px-4 text-[15px] font-semibold text-ink stroke shadow-pop-sm max-sm:hidden">{text}</span>;

type TextPreview = { phase: "loading" } | { phase: "ready"; text: string; url: string } | { phase: "failed"; error: string; url?: string };

function FileChip({ m, f, wrapName = false, bare = false, music = false }: { m: AnyMsg; f: FileItem; wrapName?: boolean; bare?: boolean; music?: boolean }) {
  const store = useApp();
  const hasPerson = useStore(store, s => s.overview?.person?.state === "self");
  const portal = usePortal();
  const load = useFileBytes();
  const [busy, setBusy] = useState(false);
  const [pictureURL, setPictureURL] = useState("");
  // The text viewer opens at the tap, as the CSV and PDF viewers do
  // (Message.files.preview.tsx): a loading line, then the text, or the
  // reason it can't show with Retry when the read failed. Each open has its
  // own number: a read that finishes after its viewer closed, another open
  // or another file changes nothing.
  const [preview, setPreview] = useState<TextPreview | null>(null);
  const previewMounted = useRef(false);
  const previewSeq = useRef(0);
  if (preview !== null) previewMounted.current = true;
  const fileKey = pictureKey(m, f);
  const viewer = viewerKind(f.name);
  const [viewing, setViewing] = useState(false);
  useEffect(() => { previewSeq.current++; setPreview(null); setPictureURL(""); setViewing(false); setBusy(false); }, [fileKey]);
  useEffect(() => () => { previewSeq.current++; }, []);
  const st = standing(m, f);
  const download = useDownload(m, f);
  const waits = st === "open" && download.phase !== "here";
  const from = m.synced_from ? "your " + niceDevice(m.synced_from) : "the device it came from";
  const Icon = music ? IconMusic : /\.(zip|tar|gz|tgz|7z|rar)$/i.test(f.name) ? IconFileZip : viewer === "pdf" ? IconFileTypePdf : viewer === "csv" ? IconFileTypeCsv
    : svgName.test(f.name) ? IconFileTypeSvg : /\.(txt|md|json|log|docx?)$/i.test(f.name) ? IconFileText : IconFile;
  const svgNote = svgName.test(f.name) && (f.size > SVG_PICTURE_LIMIT ? "too large to show (over 1 MiB)" : svgProblems.get(fileKey));

  const closeText = () => { previewSeq.current++; setPreview(null); setBusy(false); };
  const open = async () => {
    setBusy(true);
    try { const opened = await load(m, f); if (opened.picture) setPictureURL(opened.picture); save(opened.url, f.name, portal); }
    catch (e) { store.toast("Couldn’t open " + f.name + ": " + errorText(e), "error"); }
    setBusy(false);
  };
  const ask = async () => {
    setBusy(true);
    await store.run((a) => a.requestFile(m.id, f.index), "Asked " + from + " for it. It opens here once that device sends it.");
    setBusy(false);
  };
  const showText = async () => {
    const seq = ++previewSeq.current;
    setBusy(true);
    setPreview({ phase: "loading" });
    let url: string | undefined;
    try {
      const opened = await load(m, f);
      url = opened.url;
      const text = previewText(f.name, opened.bytes);
      if (seq === previewSeq.current && store.isActive()) setPreview({ phase: "ready", text, url });
    } catch (e) { if (seq === previewSeq.current && store.isActive()) setPreview({ phase: "failed", error: "Couldn’t preview " + f.name + ": " + errorText(e), url }); }
    finally { if (seq === previewSeq.current && store.isActive()) setBusy(false); }
  };
  const previewURL = preview && preview.phase !== "loading" ? preview.url : undefined;

  const previewable = st === "open" && !waits && (!!viewer || (textPreviewName(f.name) && f.size <= TEXT_PREVIEW_LIMIT));
  // An HTML file's row opens the sandboxed viewer (Message.files.html.tsx).
  const htmlRow = !previewable && st === "open" && !waits && htmlViewName(f.name) && f.size <= HTML_VIEW_LIMIT;
  // A previewable row keeps its size on one line (the row is the button).
  const about = <>
      <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-sunken text-text-2" aria-hidden="true"><Icon size={20} stroke={1.7} /></span>
      <span className="min-w-0 flex-1">
        <span className={"block text-[14px] font-semibold " + (wrapName ? "[overflow-wrap:anywhere]" : "truncate")} title={f.name}>{f.name}</span>
        <span className={"block text-[14px] text-muted tnum" + (previewable || htmlRow ? " truncate" : "")}>
          {busy && st === "open" && !preview ? "Preparing download…" : bytes(f.size)}
          {st === "requested" && " · asked " + from + " for it"}
          {st === "gone" && " · not available here"}
          {st === "sent" && " · sent, not kept here"}
          {f.note && " · " + f.note}
          {st === "open" && svgNote && " · " + svgNote}
        </span>
      </span>
  </>;
  const row = (
    <div className={"flex min-w-0 items-center gap-2.5 py-1.5 pl-2.5 pr-1 text-ink " + (bare ? "" : "rounded-xl border border-outline/25 bg-surface/80")}>
      {previewable ? (
        // The whole row opens the viewer, as in Slack. On a phone the row is
        // the only Preview control, so the name and size keep the width.
        <button type="button" disabled={busy} aria-label={"Preview " + f.name} onClick={() => { if (viewer) setViewing(true); else void showText(); }} className={rowButton}>
          {about}{rowLabel("Preview")}
        </button>
      ) : htmlRow ? (
        <HtmlViewButton m={m} f={f} className={rowButton}>{about}{rowLabel("View")}</HtmlViewButton>
      ) : about}
      {st === "open" && !waits && (
        <button type="button" onClick={open} disabled={busy} aria-label={"Download " + f.name}
          className="grid size-11 shrink-0 place-items-center rounded-full hover:bg-sunken disabled:opacity-50"><IconDownload size={20} /></button>
      )}
      {previewMounted.current && <Sheet open={preview !== null} onOpenChange={(open) => { if (!open) closeText(); }} title={f.name} description={bytes(f.size)} wide
        footer={<Button variant="act" disabled={!preview} onClick={() => { if (previewURL) save(previewURL, f.name, portal); else void open(); }}>Download</Button>}>
        <TextPreviewBody name={f.name} preview={preview} retry={() => void showText()} />
      </Sheet>}
      {viewing && viewer && <FilePreview key={fileKey} cacheKey={fileKey} kind={viewer} name={f.name} size={f.size} load={() => load(m, f)}
        onDownload={url => { if (url) save(url, f.name, portal); else void open(); }} onClose={() => setViewing(false)} />}
      {hasPerson && pictureURL && <Button onClick={async () => { if (await openPictureEditor({ into: portal, look: pictureLook, src: pictureURL, save: png => store.api.setPersonPicture(png) })) await store.refetch(); }}>Use as my picture</Button>}
      {st === "request" && (
        <button type="button" onClick={ask} disabled={busy} className="inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-full px-3 text-[14px] font-semibold hover:bg-sunken disabled:opacity-50">
          <IconCloudDownload size={18} />{busy ? "Asking…" : "Get it"}
        </button>
      )}
    </div>
  );
  return waits ? <div className="min-w-0 space-y-1.5">{row}<DownloadState f={f} d={download} /></div> : row;
}

// The text viewer's body: loading, the text (Markdown only for .md, through
// the safe renderer), or the reason; Retry only when the read failed.
function TextPreviewBody({ name, preview, retry }: { name: string; preview: TextPreview | null; retry: () => void }) {
  return (
    <div data-file-viewer="text" data-phase={preview?.phase}>
      {preview?.phase === "loading" && <p role="status" className="flex items-center gap-2 py-6 text-[14px] text-text-2"><IconLoader2 size={18} className="animate-spin motion-reduce:animate-none" />Opening {name}…</p>}
      {preview?.phase === "failed" && <div className="flex flex-wrap items-center gap-2">
        <p role="alert" className="rounded-xl bg-sunken p-3 text-[14px] text-text-2">{preview.error}</p>
        {!preview.url && <Button className="min-h-11" aria-label={"Retry preview " + name} onClick={retry}>Retry</Button>}
      </div>}
      {preview?.phase === "ready" && (/\.md$/i.test(name)
        ? <Markdown spoilers="literal" text={preview.text} className="text-[14px] leading-relaxed" />
        : <pre className="whitespace-pre-wrap break-words text-[14px] [overflow-wrap:anywhere]">{preview.text}</pre>)}
    </div>
  );
}
