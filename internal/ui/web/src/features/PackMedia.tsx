// One GIF or sticker of the built-in pack, in a message or waiting above the
// draft (MEL-951). Its bytes come from the package itself (mediaURL), never
// from an address in a message.
import { useEffect, useState } from "react";
import { IconStar, IconStarFilled, IconX } from "@tabler/icons-react";
import { AnimatedImage } from "./AnimatedImage";
import { onChoices, readChoices, toggleFavorite } from "./media-choices";
import { mediaURL, type MediaItem } from "./media-pack.mjs";
import { mediaLabel } from "./media-text.mjs";

/** moves: whether the item has more than one frame. */
export const moves = (item: MediaItem) => item.kind === "gif" || !!item.animated;

export function useFavorites(): string[] {
  const [favorites, setFavorites] = useState(() => readChoices().favorites);
  useEffect(() => onChoices(() => setFavorites(readChoices().favorites)), []);
  return favorites;
}

/** usePackURL: the item's picture; undefined while it loads (or none is wanted yet), null when it could not. */
export function usePackURL(item: MediaItem | undefined, attempt = 0): string | null | undefined {
  const [got, setGot] = useState<{ id: string; url: string | null }>();
  useEffect(() => {
    if (!item) return;
    let live = true;
    mediaURL(item).then((url) => { if (live) setGot({ id: item.id, url }); }, () => { if (live) setGot({ id: item.id, url: null }); });
    return () => { live = false; };
  }, [item, attempt]);
  return got && got.id === item?.id ? got.url : undefined;
}

/** PackMedia keeps one size from the first frame, so a chat never jumps when
 *  the picture arrives: a sticker's square, or a GIF's own shape. */
export function PackMedia({ item, small }: { item: MediaItem; small?: boolean }) {
  const [attempt, setAttempt] = useState(0);
  const url = usePackURL(item, attempt);
  const gif = item.kind === "gif", side = small ? 96 : gif ? 256 : 144;
  const ratio = gif ? (item.width || 4) / (item.height || 3) : 1;
  const box = { width: Math.round(Math.min(side, side * ratio)), aspectRatio: String(ratio) };
  if (url === null) return (
    <button type="button" onClick={(e) => { e.stopPropagation(); setAttempt((n) => n + 1); }} style={{ width: box.width }}
      className="grid min-h-24 max-w-full place-items-center rounded-xl bg-ink/[.06] p-2 text-center text-[14px] font-semibold">
      <span>{mediaLabel(item)}<span className="block font-normal underline">Show again</span></span>
    </button>
  );
  return <span className="block max-w-full" style={box}>
    {url && <AnimatedImage src={url} alt={item.name + (gif ? " GIF" : " sticker")} animated={moves(item)} kind="sticker" className="size-full" mediaClassName={"block size-full " + (gif ? "object-cover" : "object-contain")} />}
  </span>;
}

/** MediaDraft: what a pick added to this message, seen before it is sent. */
export function MediaDraft({ items, disabled, onRemove }: { items: readonly MediaItem[]; disabled?: boolean; onRemove: (index: number) => void }) {
  const favorites = useFavorites();
  if (!items.length) return null;
  return (
    <ul data-composer-media="" aria-label="Added GIF or sticker" className="mb-2 flex flex-wrap gap-2">
      {items.map((item, i) => (
        <li key={i} data-media-item={item.id} className="flex max-w-full items-center gap-2 rounded-xl bg-surface p-1.5 stroke fade-in">
          <PackMedia item={item} small />
          <span className="min-w-0 text-[14px]"><span className="block truncate font-semibold">{item.name}</span><span className="text-text-2">{item.kind === "gif" ? "GIF" : "Sticker"}</span></span>
          <button type="button" aria-pressed={favorites.includes(item.id)} aria-label={"Favorite " + item.name} title={favorites.includes(item.id) ? "Remove from favorites" : "Add to favorites"}
            onClick={() => toggleFavorite(item)} className="grid size-11 shrink-0 place-items-center rounded-full text-text-2 hover:bg-sunken">
            {favorites.includes(item.id) ? <IconStarFilled size={18} className="text-act" aria-hidden="true" /> : <IconStar size={18} aria-hidden="true" />}</button>
          <button type="button" aria-label={"Remove " + item.name} title="Remove" disabled={disabled} onClick={() => onRemove(i)}
            className="grid size-11 shrink-0 place-items-center rounded-full hover:bg-sunken"><IconX size={18} aria-hidden="true" /></button>
        </li>
      ))}
    </ul>
  );
}
