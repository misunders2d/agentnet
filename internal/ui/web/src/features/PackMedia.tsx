// One GIF or sticker of the built-in pack, in a message or waiting above the
// draft (MEL-951). Its bytes come from the package itself (mediaURL), never
// from an address in a message.
import { useEffect, useState } from "react";
import { IconX } from "@tabler/icons-react";
import { AnimatedImage } from "./AnimatedImage";
import { mediaURL, type MediaItem } from "./media-pack.mjs";
import { mediaLabel } from "./media-text.mjs";

/** usePackURL: the item's picture; undefined while it loads, null when it could not. */
export function usePackURL(item: MediaItem, attempt = 0): string | null | undefined {
  const [got, setGot] = useState<{ id: string; url: string | null }>();
  useEffect(() => {
    let live = true;
    mediaURL(item).then((url) => { if (live) setGot({ id: item.id, url }); }, () => { if (live) setGot({ id: item.id, url: null }); });
    return () => { live = false; };
  }, [item, attempt]);
  return got?.id === item.id ? got.url : undefined;
}

/** PackMedia keeps one size from the first frame, so a chat never jumps when the picture arrives. */
export function PackMedia({ item, small }: { item: MediaItem; small?: boolean }) {
  const [attempt, setAttempt] = useState(0);
  const url = usePackURL(item, attempt);
  const size = small ? "size-24" : "size-36";
  if (url === null) return (
    <button type="button" onClick={(e) => { e.stopPropagation(); setAttempt((n) => n + 1); }}
      className={"grid place-items-center rounded-xl bg-ink/[.06] p-2 text-center text-[14px] font-semibold " + size}>
      <span>{mediaLabel(item)}<span className="block font-normal underline">Show again</span></span>
    </button>
  );
  return <span className={"block " + size}>
    {url && <AnimatedImage src={url} alt={item.name + (item.kind === "gif" ? " GIF" : " sticker")} animated={item.kind === "gif"} kind="sticker" className="size-full" mediaClassName="block size-full object-contain" />}
  </span>;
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
          <button type="button" aria-label={"Remove " + item.name} title="Remove" disabled={disabled} onClick={() => onRemove(i)}
            className="grid size-11 shrink-0 place-items-center rounded-full hover:bg-sunken"><IconX size={18} aria-hidden="true" /></button>
        </li>
      ))}
    </ul>
  );
}
