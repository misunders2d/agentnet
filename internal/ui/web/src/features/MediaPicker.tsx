// The GIF and sticker picker (MEL-951), beside the emoji picker and the same
// size. As in Telegram Desktop's selector, favorites and recent ones come
// before the full set and a search replaces them. Everything is in the
// package: a search asks nobody. A choice joins the draft; Send sends it.
import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { IconPhotoPlus, IconSearch, IconStar, IconStarFilled, IconX } from "@tabler/icons-react";
import { useReducedMotion } from "./AnimatedImage";
import { mediaPack, mediaPackAttribution, type MediaItem, type MediaKind } from "./media-pack.mjs";
import { readChoices, recordRecent, searchMedia, toggleFavorite } from "./media-choices";
import { usePackURL } from "./PackMedia";

const kinds: { kind: MediaKind; label: string; one: string }[] = [
  { kind: "gif", label: "GIFs", one: "GIF" },
  { kind: "sticker", label: "Stickers", one: "sticker" },
];
let lastKind: MediaKind = "gif"; // the tab last used, for this visit

export function MediaPicker({ onPick, onClose, onFile, fileWhy }: { onPick: (item: MediaItem) => void; onClose: () => void; onFile: () => void; fileWhy?: string }) {
  const [kind, setKind] = useState(lastKind);
  const [search, setSearch] = useState("");
  const [choices, setChoices] = useState(() => readChoices());
  const [current, setCurrent] = useState(""); // the one tile in the Tab order; arrows move it
  const reduced = useReducedMotion();
  const list = useRef<HTMLDivElement>(null);
  const tabs = useRef<HTMLDivElement>(null);

  const show = (next: MediaKind) => { lastKind = next; setKind(next); setCurrent(""); list.current?.scrollTo({ top: 0 }); };
  const { label, one } = kinds.find((k) => k.kind === kind)!;
  const all = mediaPack.filter((item) => item.kind === kind);
  const known = (ids: string[]) => ids.flatMap((id) => all.find((item) => item.id === id) || []);
  const asked = !!search.trim();
  const sections = asked ? [{ title: "Results", items: searchMedia(all, search) }]
    : [{ title: "Favorites", items: known(choices.favorites) }, { title: "Recent", items: known(choices.recent) }, { title: "All " + label, items: all }];
  const shown = sections.filter((s) => s.items.length);
  const keys = shown.flatMap((s) => s.items.map((item) => s.title + "/" + item.id));
  const active = keys.includes(current) ? current : keys[0];
  const other = kinds.find((k) => k.kind !== kind)!;
  const elsewhere = asked && !shown.length ? searchMedia(mediaPack.filter((item) => item.kind === other.kind), search).length : 0;

  const pick = (item: MediaItem) => { recordRecent(item); onPick(item); };

  const move = (e: KeyboardEvent<HTMLButtonElement>) => {
    if (!/^(Arrow(Left|Right|Up|Down)|Home|End)$/.test(e.key) || e.ctrlKey || e.metaKey || e.altKey) return;
    e.preventDefault();
    const tiles = [...list.current!.querySelectorAll<HTMLButtonElement>("[data-media-tile]")];
    const at = tiles.indexOf(e.currentTarget), here = e.currentTarget.getBoundingClientRect();
    const down = e.key === "ArrowDown";
    const to = e.key === "Home" ? tiles[0] : e.key === "End" ? tiles[tiles.length - 1]
      : e.key === "ArrowLeft" ? tiles[at - 1] : e.key === "ArrowRight" ? tiles[at + 1]
      // The nearest row that way, then the nearest tile in it.
      : tiles.map((tile) => ({ tile, box: tile.getBoundingClientRect() })).filter(({ box }) => down ? box.top > here.top + 1 : box.top < here.top - 1)
        .sort((a, b) => Math.abs(a.box.top - here.top) - Math.abs(b.box.top - here.top) || Math.abs(a.box.left - here.left) - Math.abs(b.box.left - here.left))[0]?.tile;
    if (!to) return;
    setCurrent(to.dataset.mediaTile!);
    to.focus();
  };

  return (
    <div data-media-picker="" className="flex h-[min(680px,80dvh,calc(var(--an-viewport-h,100dvh)_-_24px))] max-h-[var(--available-height,100dvh)] fine-only:max-h-[min(500px,var(--available-height,100dvh))] w-[min(408px,calc(100vw-24px))] flex-col overflow-hidden rounded-2xl bg-surface text-ink stroke shadow-pop">
      <div className="flex items-center gap-1.5 p-2 pb-1">
        <label className="flex h-11 min-w-0 flex-1 items-center gap-2 rounded-full bg-canvas px-3.5 stroke focus-within:border-agent-ink">
          <IconSearch size={18} stroke={2.2} className="shrink-0 text-muted" aria-hidden="true" />
          <input type="search" value={search} onChange={(e) => { setSearch(e.target.value); setCurrent(""); }} placeholder={"Search " + label} aria-label={"Search " + label}
            autoComplete="off" style={{ fontSize: 16, outline: "none" }} className="h-full min-w-0 flex-1 bg-transparent placeholder:text-muted [&::-webkit-search-cancel-button]:hidden" />
        </label>
        <button type="button" onClick={onClose} aria-label="Close GIFs and stickers" className="grid size-11 shrink-0 place-items-center rounded-full hover:bg-sunken">
          <IconX size={20} className="text-text-2" aria-hidden="true" />
        </button>
      </div>
      <div ref={tabs} role="tablist" aria-label="GIFs and stickers" className="flex shrink-0 gap-1 border-b border-hairline px-2"
        onKeyDown={(e) => {
          if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
          e.preventDefault(); show(other.kind);
          tabs.current?.querySelector<HTMLElement>(`[data-kind="${other.kind}"]`)?.focus();
        }}>
        {kinds.map((k) => (
          <button key={k.kind} type="button" role="tab" data-kind={k.kind} aria-selected={k.kind === kind} tabIndex={k.kind === kind ? 0 : -1} onClick={() => show(k.kind)}
            className={"min-h-11 flex-1 border-b-[3px] px-3 text-[15px] font-semibold " + (k.kind === kind ? "border-agent-ink text-ink" : "border-transparent text-text-2 hover:bg-sunken")}>{k.label}</button>
        ))}
      </div>
      <div ref={list} role="tabpanel" aria-label={label} className="relative min-h-[4.75rem] flex-1 overflow-y-auto overscroll-contain px-2 pb-2">
        {shown.map((s) => (
          <section key={s.title} aria-label={s.title}>
            <h3 className="px-1 pt-2 pb-1 text-[14px] font-semibold text-muted">{s.title}</h3>
            <div className="grid grid-cols-3 gap-1.5 fine-only:grid-cols-4">
              {s.items.map((item) => {
                const key = s.title + "/" + item.id;
                return <Tile key={key} id={key} item={item} one={one} reduced={reduced} active={key === active} favorite={choices.favorites.includes(item.id)}
                  onPick={() => pick(item)} onMove={move} onFocus={() => setCurrent(key)} onFavorite={() => setChoices(toggleFavorite(item))} />;
              })}
            </div>
          </section>
        ))}
        {!shown.length && <div role="status" className="grid h-full place-content-center justify-items-center gap-2 px-6 text-center text-[14px] text-text-2">
          <p>No {one} for “{search.trim()}”.</p>
          {elsewhere > 0 && <button type="button" onClick={() => show(other.kind)} className="min-h-11 rounded-full px-4 font-semibold text-ink stroke hover:bg-sunken">Show {elsewhere} in {other.label}</button>}
        </div>}
      </div>
      <div className="flex min-h-12 shrink-0 items-center gap-2 border-t border-hairline px-2">
        <button type="button" onClick={onFile} aria-disabled={!!fileWhy} title={fileWhy || "Send a GIF or picture of your own as a file"}
          className="flex min-h-11 items-center gap-2 rounded-full px-3 text-[14px] font-semibold hover:bg-sunken aria-disabled:opacity-45">
          <IconPhotoPlus size={19} stroke={2} aria-hidden="true" />Add your own
        </button>
        <span className="ml-auto truncate pr-1 text-[13px] text-muted" title={mediaPackAttribution.credit + ". GIFs " + mediaPackAttribution.licenses.gif + ", stickers " + mediaPackAttribution.licenses.sticker}>Google Noto Emoji</span>
      </div>
    </div>
  );
}

// A tile is still; the one under the pointer or the focus moves, unless this
// person asked for less motion. Until its picture is ready it shows its emoji,
// so it can be chosen at once.
function Tile({ id, item, one, reduced, active, favorite, onPick, onMove, onFocus, onFavorite }: {
  id: string; item: MediaItem; one: string; reduced: boolean; active: boolean; favorite: boolean;
  onPick: () => void; onMove: (e: KeyboardEvent<HTMLButtonElement>) => void; onFocus: () => void; onFavorite: () => void;
}) {
  const url = usePackURL(item);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [still, setStill] = useState(false);
  const [near, setNear] = useState(false);
  const gif = item.kind === "gif";
  useEffect(() => {
    if (!url || !gif) return;
    const img = new Image();
    img.onload = () => {
      const c = canvas.current, ctx = c?.getContext("2d");
      if (!c || !ctx) return;
      c.width = img.naturalWidth; c.height = img.naturalHeight;
      ctx.drawImage(img, 0, 0);
      setStill(true);
    };
    img.src = url;
    return () => { img.onload = null; };
  }, [url, gif]);
  const moving = !!url && (!gif || near && !reduced);
  const picture = "size-full object-contain ";
  return (
    <div className="relative" onPointerEnter={(e) => { if (e.pointerType === "mouse") setNear(true); }} onPointerLeave={() => setNear(false)}>
      <button type="button" data-media-tile={id} tabIndex={active ? 0 : -1} aria-label={item.name + " " + one} title={item.name}
        onClick={onPick} onKeyDown={onMove} onFocus={() => { onFocus(); setNear(true); }} onBlur={() => setNear(false)}
        className="grid aspect-square w-full place-items-center rounded-xl bg-canvas p-2.5 hover:bg-sunken focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-agent-ink">
        {moving && <img src={url!} alt="" draggable={false} className={picture} />}
        {gif && <canvas ref={canvas} aria-hidden="true" className={picture + (moving || !still ? "hidden" : "")} />}
        {!moving && !still && <span aria-hidden="true" className="text-[34px] leading-none">{item.emoji}</span>}
      </button>
      <button type="button" aria-pressed={favorite} aria-label={"Favorite " + item.name} title={favorite ? "Remove from favorites" : "Add to favorites"} tabIndex={active ? 0 : -1} onClick={onFavorite}
        className={"absolute top-0 right-0 grid size-11 place-items-start justify-items-end rounded-xl p-1.5 fine-only:size-8 " + (favorite ? "text-act" : "text-muted hover:text-ink")}>
        {favorite ? <IconStarFilled size={17} aria-hidden="true" /> : <IconStar size={17} stroke={2} aria-hidden="true" />}
      </button>
    </div>
  );
}
