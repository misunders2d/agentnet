// The package supplies local stickers. The relay's client resolves an exact
// provider ID for an online item. A message never supplies a fetch URL.
import { useEffect, useRef, useState } from "react";
import { IconStar, IconStarFilled, IconX } from "@tabler/icons-react";
import { AnimatedImage } from "./AnimatedImage";
import { useApp } from "../context";
import { useStore } from "../store";
import { choicesKey, onChoices, readChoices, recordRecent, toggleFavorite } from "./media-choices";
import { useKlipy, type Klipy } from "./OnlineMedia";
import { mediaURL, onlinePicture, type MediaItem } from "./media-pack.mjs";
import { mediaLabel } from "./media-text.mjs";

/** moves: whether the item has more than one frame. */
export const moves = (item: MediaItem) => item.kind === "gif" || !!item.animated;

export function useMediaChoices() {
  const store = useApp(), workspace = store.host.workspace;
  const fingerprint = useStore(store, (state) => state.overview?.me.fingerprint);
  const key = choicesKey + "." + JSON.stringify([workspace.id, workspace.realm || workspace.endpoint, fingerprint]);
  const [state, set] = useState(() => ({ key, ...readChoices(undefined, key) }));
  if (key !== state.key) set({ key, ...readChoices(undefined, key) });
  useEffect(() => onChoices((changed, next) => { if (key === changed) set({ key, ...next }); }), [key]);
  return { ...state, favorite: (item: MediaItem) => toggleFavorite(item, undefined, key),
    recentPick: (item: MediaItem) => recordRecent(item, undefined, key) };
}

function Favorite({ item, overlay = false }: { item: MediaItem; overlay?: boolean }) {
  const { favorites, favorite } = useMediaChoices();
  const saved = favorites.includes(item.id);
  return <button type="button" aria-pressed={saved} aria-label={"Favorite " + item.name} title={saved ? "Remove from favorites" : "Add to favorites"}
    onClick={(e) => { e.stopPropagation(); favorite(item); }}
    className={"grid size-11 shrink-0 place-items-center rounded-full " + (overlay
      ? "absolute top-0 right-0 z-10 text-white fine-only:size-9 fine-only:opacity-0 group-hover/media:opacity-100 focus-visible:opacity-100 aria-pressed:opacity-100"
      : "text-text-2 hover:bg-sunken")}>
    <span className={overlay ? "grid size-7 place-items-center rounded-full bg-black/65" : ""}>
      {saved ? <IconStarFilled size={18} className={overlay ? "text-yellow-300" : "text-act"} aria-hidden="true" /> : <IconStar size={18} aria-hidden="true" />}
    </span>
  </button>;
}

/** usePackPicture: the item's picture; undefined while it loads (or none is wanted yet), null when it could not. */
export function usePackPicture(item: MediaItem | undefined, klipy?: Klipy, attempt = 0) {
  const id = item?.id, remote = item?.remote;
  const online = !!id?.startsWith("klipy/");
  const [got, setGot] = useState<{ id: string; attempt: number; url: string | null; credit?: string }>();
  useEffect(() => {
    if (!item || !id || online && !klipy) { setGot(undefined); return; }
    const controller = new AbortController(), { signal } = controller;
    let temporary: string | undefined;
    const load = async () => {
      try {
        let url: string, credit: string | undefined;
        if (online && klipy) {
          const blob = await onlinePicture(klipy, item, signal, text => { credit = text; });
          if (signal.aborted || !klipy.enabled()) return;
          url = temporary = URL.createObjectURL(blob);
        } else url = await mediaURL(item);
        if (!signal.aborted) setGot({ id, attempt, url, credit });
      } catch { if (!signal.aborted) setGot({ id, attempt, url: null }); }
    };
    void load();
    return () => {
      controller.abort();
      if (temporary) URL.revokeObjectURL(temporary);
    };
  }, [id, remote, online, klipy, attempt]);
  return id && got?.id === id && got.attempt === attempt && (!online || klipy) ? got : {url: undefined, credit: undefined};
}

/** PackMedia takes a sticker's square, or a GIF's own shape. A message names no
 *  size, so a GIF new to this page holds 4:3 until its picture arrives. */
const shapes = new Map<string, number>();
type PackProps = { item: MediaItem; small?: boolean; sending?: boolean };

export function PackMedia(props: PackProps) {
  if (props.item.src) return <Picture {...props} />;
  return <SharedClip {...props} />;
}

function SharedClip(props: PackProps) {
  const { klipy, on } = useKlipy();
  if (!on) return <span className="block rounded-[var(--an-bubble-radius,18px)] bg-ink/[.06] p-3 pb-9 text-sm">
    {mediaLabel(props.item)}<span className="block text-text-2">{klipy ? "KLIPY is off on this device. Turn it on in the picker to view." : "Online media is off for this workspace."}</span>
  </span>;
  return <Picture {...props} klipy={klipy} />;
}

function Picture({ item, small, sending, klipy }: PackProps & { klipy?: Klipy }) {
  // A clip shows without a click (owner, 2026-12-23). An online one is asked
  // for as it comes near view, so a long history doesn't fetch every clip.
  const [attempt, setAttempt] = useState(1);
  const [near, setNear] = useState(!!small || !!sending || !klipy);
  const frame = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (near) return;
    const io = new IntersectionObserver((seen) => { if (seen[seen.length - 1].isIntersecting) setNear(true); }, { rootMargin: "200px" });
    io.observe(frame.current!);
    return () => io.disconnect();
  }, [near]);
  const {url, credit} = usePackPicture(near ? item : undefined, klipy, attempt);
  const failed = url === null;
  useEffect(() => { // back online: a failed clip is asked for again once it is in view
    if (!failed || !klipy) return;
    const again = () => setNear(false);
    addEventListener("online", again);
    return () => removeEventListener("online", again);
  }, [failed, klipy]);
  const gif = item.kind === "gif", side = small ? 96 : gif ? 256 : 144;
  const [seen, setSeen] = useState(() => shapes.get(item.id));
  const ratio = gif ? seen || (item.width || 4) / (item.height || 3) : 1;
  const box = { width: Math.round(Math.min(side, side * 1.25 * ratio)), aspectRatio: String(ratio) }; // at most 320px high
  return <span ref={frame} className="group/media relative block max-w-full" style={box}>
    {failed && (
      <button type="button" onClick={(e) => { e.stopPropagation(); setAttempt((n) => n + 1); }}
        className="grid size-full max-w-full place-items-center overflow-hidden rounded-[var(--an-bubble-radius,18px)] bg-ink/[.06] p-2 text-center text-[14px] font-semibold">
        <span className="min-w-0 max-w-full"><span className="block truncate">{klipy ? "Couldn’t load from KLIPY" : mediaLabel(item)}</span><span className="block font-normal underline">Show again</span></span>
      </button>
    )}
    {url === undefined && klipy && <span role="status" className="grid size-full place-items-center rounded-[var(--an-bubble-radius,18px)] bg-ink/[.06] text-sm">Loading…</span>}
    {url && <AnimatedImage src={url} alt={item.name + (gif ? " GIF" : " sticker")} animated={moves(item)} kind="sticker" className={"size-full" + (gif ? " !flex !rounded-[var(--an-bubble-radius,18px)]" : "")} mediaClassName="block size-full object-contain"
      controlClassName={gif && !small ? "left-0 top-0 !bg-transparent !shadow-none [&>svg]:size-7 [&>svg]:rounded-full [&>svg]:bg-black/65 [&>svg]:p-1.5 fine-only:data-[animated-control=pause]:opacity-0 group-hover/media:!opacity-100 focus-visible:!opacity-100" : undefined}
      onDimensions={(w, h) => { if (gif && w && h) { shapes.set(item.id, w / h); setSeen(w / h); } }} />}
    {url && klipy && <ProviderCredit credit={credit} />}
    {!small && url && <Favorite item={item} overlay />}
  </span>;
}

export function ProviderCredit({credit}: {credit?: string}) {
  return <span className="pointer-events-none absolute bottom-1 left-1 max-w-[90%] truncate rounded bg-black/65 px-1 text-[14px] text-white" dir="auto">{credit ? "KLIPY · " + credit : "KLIPY"}</span>;
}

/** MediaDraft: what a pick added to this message, seen before it is sent. */
export function MediaDraft({ items, disabled, onRemove }: { items: readonly MediaItem[]; disabled?: boolean; onRemove: (index: number) => void }) {
  if (!items.length) return null;
  return (
    <ul data-composer-media="" aria-label="Added GIF or sticker" className="mb-2 flex flex-wrap gap-2">
      {items.map((item, i) => (
        <li key={i} data-media-item={item.id} className="flex max-w-full items-center gap-2 rounded-xl bg-surface p-1.5 stroke fade-in">
          <PackMedia item={item} small />
          <span className="min-w-0 text-[14px]"><span className="block truncate font-semibold">{item.name}</span><span className="text-text-2">{item.kind === "gif" ? "GIF" : "Sticker"}</span></span>
          <Favorite item={item} />
          <button type="button" aria-label={"Remove " + item.name} title="Remove" disabled={disabled} onClick={() => onRemove(i)}
            className="grid size-11 shrink-0 place-items-center rounded-full hover:bg-sunken"><IconX size={18} aria-hidden="true" /></button>
        </li>
      ))}
    </ul>
  );
}
