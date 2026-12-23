// The composer's one picker (MEL-951): Emoji, Stickers and GIFs as tabs of the
// same panel, as Telegram Desktop b85b8f67 lays its selector out
// (chat_helpers/tabbed_selector.cpp, stickers_list_widget.cpp,
// gifs_list_widget.cpp): search with a few shortcuts, sticker packs under their
// names five across with a strip of packs below, and GIFs in justified rows
// that keep each clip's own shape. Sticker packs come with the package and ask
// nobody. GIFs, and more stickers, are KLIPY's: there only where the relay has a
// key, and asked for only once the person turned it on (OnlineMedia.tsx). An empty ordinary chat
// sends one pick immediately. Otherwise it joins the draft for review.
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { IconClock, IconConfetti, IconHeart, IconMoodSad, IconMoodSmile, IconPhotoPlus, IconSearch, IconStar, IconStarFilled, IconThumbDown, IconThumbUp, IconWorldSearch, IconX, type Icon } from "@tabler/icons-react";
import { StillFrame, useReducedMotion } from "./AnimatedImage";
import { EmojiPicker, pickerSize } from "./Emoji";
import { mediaPack, mediaPackAttribution, savedItem, type MediaItem, type MediaKind } from "./media-pack.mjs";
import { searchMedia } from "./media-choices";
import { OnlineOffer, OnlineStatus, useKlipy, useOnline, type Klipy } from "./OnlineMedia";
import { moves, useMediaChoices, usePackPicture, ProviderCredit } from "./PackMedia";

export type PickerTab = "emoji" | MediaKind;
const tabs: { id: PickerTab; label: string }[] = [{ id: "emoji", label: "Emoji" }, { id: "sticker", label: "Stickers" }, { id: "gif", label: "GIFs" }];
export const pickerLabel = (tab: PickerTab) => tabs.find((t) => t.id === tab)!.label;

// Words a shortcut searches for; one shows only where it finds something.
const shortcuts: { word: string; Icon: Icon }[] = [
  { word: "love", Icon: IconHeart }, { word: "yes", Icon: IconThumbUp }, { word: "no", Icon: IconThumbDown },
  { word: "party", Icon: IconConfetti }, { word: "happy", Icon: IconMoodSmile }, { word: "sad", Icon: IconMoodSad },
];

const finePointer = () => matchMedia("(pointer: fine) and (not (any-pointer: coarse))").matches;

export function ComposerPicker({ instant, tab: chosen, onTab, onEmoji, onPick, onClose, onFile, fileWhy }: {
  instant: boolean; tab: PickerTab; onTab: (tab: PickerTab) => void; onEmoji: (emoji: string) => void; onPick: (item: MediaItem) => void;
  onClose: () => void; onFile: () => void; fileWhy?: string;
}) {
  const { klipy, on } = useKlipy();
  const offered = klipy ? tabs : tabs.filter((t) => t.id !== "gif"), n = offered.length;
  const tab = offered.some((t) => t.id === chosen) ? chosen : "sticker";
  // A visited tab stays as it was left, so going back to it is immediate.
  const [visited, setVisited] = useState<PickerTab[]>([tab]);
  if (!visited.includes(tab)) setVisited([...visited, tab]);
  const [search, setSearch] = useState("");
  const [was, setWas] = useState(on);
  if (was !== on) { setWas(on); if (on) setSearch(""); } // words typed before KLIPY was on were for this device only
  const root = useRef<HTMLDivElement>(null);
  const typing = useRef(false);
  useLayoutEffect(() => {
    if (typing.current) root.current?.querySelector<HTMLElement>(`[data-picker-pane="${tab}"] input`)?.focus();
    typing.current = false;
  }, [tab]);
  // Turning KLIPY on or off takes its button away: the search, or the tab, is next.
  const opened = useRef(false);
  useLayoutEffect(() => {
    if (!opened.current) { opened.current = true; return; }
    // A pointer press can leave focus on the popup itself. Keep focus on
    // any surviving control, including a field being edited in another tab.
    const active = (root.current!.getRootNode() as Document | ShadowRoot).activeElement;
    if (active && active !== document.body && active !== root.current!.closest('[role="dialog"]')) return;
    (on && finePointer() && root.current!.querySelector<HTMLElement>(`[data-picker-pane="${tab}"] input`)
      || root.current!.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]'))?.focus();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only that change
  }, [on, !klipy]);
  const go = (e: KeyboardEvent) => {
    const at = offered.findIndex((t) => t.id === tab);
    const to = offered[{ ArrowLeft: (at + n - 1) % n, ArrowRight: (at + 1) % n, Home: 0, End: n - 1 }[e.key] ?? -1];
    if (!to) return;
    e.preventDefault();
    onTab(to.id);
    root.current?.querySelector<HTMLElement>(`[data-picker-tab="${to.id}"]`)?.focus();
  };
  return (
    <div ref={root} data-composer-picker={tab} className={"flex flex-col overflow-hidden rounded-2xl bg-surface text-ink stroke shadow-pop " + pickerSize}>
      <div role="tablist" aria-label={klipy ? "Emoji, stickers and GIFs" : "Emoji and stickers"} onKeyDown={go} className="flex shrink-0 border-b border-hairline px-2">
        {offered.map((t) => (
          <button key={t.id} type="button" role="tab" data-picker-tab={t.id} aria-selected={t.id === tab} tabIndex={t.id === tab ? 0 : -1}
            onClick={(e) => { typing.current = e.detail > 0 && t.id !== tab && finePointer(); onTab(t.id); }}
            className={"relative h-11 min-w-0 flex-1 text-[15px] font-semibold fine-only:h-9 " + (t.id === tab ? "text-agent-ink" : "text-text-2 hover:text-ink")}>
            {t.label}
            {t.id === tab && <span aria-hidden="true" className="absolute inset-x-5 bottom-0 h-[3px] rounded-full bg-agent-ink" />}
          </button>
        ))}
      </div>
      <div className="relative min-h-0 flex-1">
        {offered.filter((t) => visited.includes(t.id)).map((t) => (
          <div key={t.id} role="tabpanel" aria-label={t.label} data-picker-pane={t.id} className={"absolute inset-0 " + (t.id === tab ? "" : "invisible")}>
            {t.id === "emoji" ? <EmojiPicker embedded onPick={onEmoji} onClose={onClose} />
              : <MediaPane instant={instant} kind={t.id} live={t.id === tab} klipy={klipy} on={on} label={t.label} search={search} onSearch={setSearch} onPick={onPick} onClose={onClose} onFile={onFile} fileWhy={fileWhy} />}
          </div>
        ))}
      </div>
    </div>
  );
}

interface Section { title: string; items: MediaItem[]; icon: ReactNode; online?: boolean }

// KLIPY may include the same clip twice, even on adjacent pages.
const tileKey = (section: Section, item: MediaItem, i: number) =>
  section.title + "/" + (section.online ? i + "/" : "") + item.id;

function MediaPane({ instant, kind, live, klipy, on, label, search, onSearch, onPick, onClose, onFile, fileWhy }: {
  instant: boolean; kind: MediaKind; live: boolean; klipy?: Klipy; on: boolean; label: string; search: string; onSearch: (s: string) => void;
  onPick: (item: MediaItem) => void; onClose: () => void; onFile: () => void; fileWhy?: string;
}) {
  const { favorites, recent, favorite, recentPick } = useMediaChoices();
  const [unsaved, setUnsaved] = useState(""); // turned off, but only for this visit
  const [current, setCurrent] = useState(""); // the one tile in the Tab order; arrows move it
  const [at, setAt] = useState(0);            // the section in view
  const reduced = useReducedMotion();
  const list = useRef<HTMLDivElement>(null);
  const gif = kind === "gif", one = gif ? "GIF" : "sticker";
  const all = useMemo(() => mediaPack.filter((item) => item.kind === kind), [kind]);
  const searchable = on || all.length > 0, asked = searchable ? search.trim() : "";

  const online = useOnline(klipy, on, live, kind, asked);

  const sections = useMemo((): Section[] => {
    const local = searchMedia(all, asked);
    const klipySection: Section[] = on ? [{ title: asked ? "From KLIPY" : "Trending on KLIPY", items: online.items, online: true, icon: <IconWorldSearch size={20} aria-hidden="true" /> }] : [];
    if (asked) return [{ title: "Results", items: local, icon: null }, ...klipySection];
    const known = (ids: string[]) => ids.flatMap((id) => { const item = on || !id.startsWith("klipy/") ? savedItem(id) : undefined; return item?.kind === kind ? [item] : []; });
    const saved = (title: string, items: MediaItem[], icon: ReactNode) => gif ? [{ title, items, icon }] : [
      { title, items: items.filter((item) => item.src), icon },
      { title: title + " · KLIPY", items: items.filter((item) => !item.src), icon },
    ];
    const packs = new Map<string, MediaItem[]>();
    for (const item of local) { const name = item.pack || "Stickers"; packs.set(name, [...packs.get(name) || [], item]); }
    return [
      ...saved("Favorites", known(favorites), <IconStar size={20} aria-hidden="true" />),
      ...saved("Recent", known(recent).slice(0, gif ? 4 : 5), <IconClock size={20} aria-hidden="true" />),
      ...[...packs].map(([title, items]) => ({ title, items, icon: <PackIcon item={items[0]} /> })),
      ...klipySection,
    ];
  }, [all, asked, favorites, recent, gif, kind, on, online.items]);
  const shown = sections.filter((s) => s.items.length || s.online);
  const keys = shown.flatMap((s) => s.items.map((item, i) => tileKey(s, item, i)));
  const active = keys.includes(current) ? current : keys[0];
  const words = shortcuts.filter((s) => on || searchMedia(all, s.word).length);

  const look = (word: string) => { onSearch(word); setCurrent(""); setAt(0); list.current?.scrollTo({ top: 0 }); };
  const heads = () => [...list.current!.querySelectorAll<HTMLElement>("section")];
  const scrolled = () => {
    const el = list.current!, tops = heads().map((s) => s.offsetTop);
    const end = el.scrollTop + el.clientHeight >= el.scrollHeight - 1 && el.scrollTop > 0;
    setAt(end && at >= 0 && tops[at] > el.scrollTop ? at : Math.max(0, tops.findLastIndex((top) => top <= el.scrollTop + 8)));
  };

  const move = (e: KeyboardEvent<HTMLButtonElement>) => {
    if (!/^(Arrow(Left|Right|Up|Down)|Home|End)$/.test(e.key) || e.ctrlKey || e.metaKey || e.altKey) return;
    e.preventDefault();
    const tiles = [...list.current!.querySelectorAll<HTMLButtonElement>("[data-media-tile]")];
    const from = tiles.indexOf(e.currentTarget), here = e.currentTarget.getBoundingClientRect();
    const down = e.key === "ArrowDown";
    const to = e.key === "Home" ? tiles[0] : e.key === "End" ? tiles[tiles.length - 1]
      : e.key === "ArrowLeft" ? tiles[from - 1] : e.key === "ArrowRight" ? tiles[from + 1]
      // The nearest row that way, then the nearest tile in it.
      : tiles.map((tile) => ({ tile, box: tile.getBoundingClientRect() })).filter(({ box }) => down ? box.top > here.top + 1 : box.top < here.top - 1)
        .sort((a, b) => Math.abs(a.box.top - here.top) - Math.abs(b.box.top - here.top) || Math.abs(a.box.left - here.left) - Math.abs(b.box.left - here.left))[0]?.tile;
    if (!to) return;
    setCurrent(to.dataset.mediaTile!);
    to.focus();
  };

  return (
    <div data-media-picker={kind} className="flex h-full flex-col">
      <div className="flex shrink-0 items-center gap-1 p-2 pb-1">
        {!searchable ? <span className="flex-1" /> : <div className="flex h-11 min-w-0 flex-1 items-center rounded-full bg-canvas pl-3.5 stroke focus-within:border-agent-ink fine-only:h-10">
          <IconSearch size={18} stroke={2.2} className="mr-2 shrink-0 text-muted" aria-hidden="true" />
          <input type="search" value={search} onChange={(e) => look(e.target.value)} placeholder={on ? "Search KLIPY" : "Search"} aria-label={on ? "Search KLIPY for " + label : "Search " + label}
            autoComplete="off" style={{ fontSize: 16, outline: "none" }} className={"h-full w-16 flex-1 bg-transparent placeholder:text-muted [&::-webkit-search-cancel-button]:hidden " + (on ? "min-w-28" : "min-w-16")} />
          {search ? <button type="button" aria-label="Clear search" title="Clear search" onClick={(e) => { look(""); e.currentTarget.parentElement!.querySelector("input")!.focus(); }}
              className="grid size-11 shrink-0 place-items-center rounded-full text-text-2 hover:bg-sunken fine-only:size-9"><IconX size={17} aria-hidden="true" /></button>
            : words.length > 0 && <div role="group" aria-label="Search shortcuts" className="flex min-w-0 overflow-x-auto overscroll-x-contain rounded-r-full pr-1 [scrollbar-width:none]">
              {words.map(({ word, Icon }) => (
                <button key={word} type="button" aria-label={"Search for " + word} title={word} onClick={() => look(word)}
                  className="grid size-11 shrink-0 place-items-center rounded-full text-text-2 hover:bg-sunken hover:text-ink fine-only:size-9"><Icon size={20} stroke={1.8} aria-hidden="true" /></button>
              ))}
            </div>}
        </div>}
        <button type="button" onClick={onClose} aria-label={"Close " + label} title="Close" className="grid size-11 shrink-0 place-items-center rounded-full hover:bg-sunken fine-only:size-10">
          <IconX size={20} className="text-text-2" aria-hidden="true" />
        </button>
      </div>

      {klipy && !on && unsaved && <p role="alert" className="shrink-0 px-3 pb-1 text-[14px] font-semibold">{unsaved}</p>}
      {klipy && !on && !gif && <OnlineOffer klipy={klipy} />}

      <div ref={list} onScroll={scrolled} data-media-list="" className="relative min-h-0 flex-1 overflow-y-auto overscroll-contain px-2 pt-0.5 pb-2">
        {shown.map((s) => (
          <section key={s.title} aria-label={s.title}>
            <div className="flex items-center gap-2 px-1 pt-1.5 pb-1 text-[14px] text-muted">
              <h3 className="min-w-0 flex-1 truncate font-semibold">{s.title}</h3>
              {s.online && <button type="button" onClick={() => { try { klipy!.consent(false); } catch (e) { setUnsaved(e instanceof Error ? e.message : String(e)); } }} title="KLIPY sees your IP address, searches and the clips you view" className="min-h-11 shrink-0 px-1 underline hover:text-ink fine-only:min-h-8">Turn off KLIPY</button>}
            </div>
            <div className={gif ? "flex flex-wrap gap-[3px]" : "grid grid-cols-[repeat(auto-fill,minmax(4rem,1fr))] gap-1"}>
              {s.items.map((item, i) => {
                const key = tileKey(s, item, i);
                return <Tile key={key} instant={instant} live={live} klipy={on ? klipy : undefined} id={key} item={item} one={one} reduced={reduced} active={key === active} favorite={favorites.includes(item.id)}
                  onPick={() => { recentPick(item); onPick(item); }} onMove={move} onFocus={() => setCurrent(key)} onFavorite={() => favorite(item)} />;
              })}
              {gif && <span aria-hidden="true" className="h-0 grow-[3]" />}
            </div>
            {s.online && <OnlineStatus results={online} live={live} query={asked} />}
          </section>
        ))}
        {all.length > 0 && !asked && <p className="px-1 pt-3 text-[14px] text-muted">{mediaPackAttribution.credit}</p>}
        {!shown.length && <div className="grid min-h-full place-content-center justify-items-center gap-2 px-2 text-center text-[14px] text-text-2">
          <p role="status">{asked ? <>No {one} for “{asked}”.</> : <>GIFs come from KLIPY, which is off on this device.</>}</p>
          {gif && klipy && !on && <OnlineOffer klipy={klipy} told />}
        </div>}
      </div>

      <div className="flex h-12 shrink-0 items-center gap-1 border-t border-hairline px-1.5 fine-only:h-11 [@media(max-height:480px)]:hidden">
        <nav aria-label={gif ? "GIF sections" : "Sticker packs"} className="flex min-w-0 flex-1 overflow-x-auto overscroll-x-contain [scrollbar-width:none]">
          {!asked && shown.length > 1 && shown.map((s, i) => (
            <button key={s.title} type="button" aria-label={s.title} title={s.title} aria-current={i === at ? "true" : undefined}
              onClick={() => { list.current!.scrollTo({ top: heads()[i].offsetTop }); setAt(i); }}
              className={"grid size-11 shrink-0 place-items-center rounded-xl fine-only:size-9 " + (i === at ? "bg-sunken text-ink" : "text-text-2 hover:bg-sunken")}>{s.icon}</button>
          ))}
        </nav>
        <button type="button" onClick={onFile} aria-disabled={!!fileWhy} aria-label="Add your own" title={fileWhy || "Send a GIF or picture of your own as a file"}
          className="flex h-11 min-w-11 shrink-0 items-center justify-center gap-2 rounded-full px-2.5 text-[14px] font-semibold text-text-2 hover:bg-sunken aria-disabled:opacity-45 fine-only:h-9">
          <IconPhotoPlus size={20} stroke={2} aria-hidden="true" />{gif && "Add your own"}
        </button>
      </div>
    </div>
  );
}

function PackIcon({ item }: { item: MediaItem }) {
  const {url} = usePackPicture(item);
  if (!url) return <span aria-hidden="true" className="text-[20px] leading-none">{item.emoji}</span>;
  const size = "size-6 object-contain";
  return <span aria-hidden="true">{moves(item) ? <StillFrame src={url} alt="" className={size} /> : <img src={url} alt="" draggable={false} className={size} />}</span>;
}

// As in Telegram's rows, a clip about keeps its shape and the row is filled
// (it asks for a little less than its 96px height needs, so narrow phones still
// fit two). The picture is there only while its tile is in or near view. GIFs
// play in view; a moving sticker plays under the pointer or the focus; neither does for a
// person who asked for less motion. Only the button takes the pointer: the still
// gives way to the moving picture under it, which must not lose the click.
function Tile({ instant, live, klipy, id, item, one, reduced, active, favorite, onPick, onMove, onFocus, onFavorite }: {
  instant: boolean; live: boolean; klipy?: Klipy; id: string; item: MediaItem; one: string; reduced: boolean; active: boolean; favorite: boolean;
  onPick: () => void; onMove: (e: KeyboardEvent<HTMLButtonElement>) => void; onFocus: () => void; onFavorite: () => void;
}) {
  const gif = item.kind === "gif";
  const box = useRef<HTMLDivElement>(null);
  const [near, setNear] = useState(false);
  const [hot, setHot] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const {url, credit} = usePackPicture(live && near ? item : undefined, klipy, attempt);
  useEffect(() => {
    const el = box.current!;
    const io = new IntersectionObserver((seen) => setNear(seen[seen.length - 1].isIntersecting), { root: el.closest("[data-media-list]"), rootMargin: "160px" });
    io.observe(el);
    return () => io.disconnect();
  }, []);
  const ratio = Math.min(2.4, Math.max(0.6, (item.width || 4) / (item.height || 3)));
  const still = moves(item) && (reduced || !gif && !hot);
  const picture = gif ? "size-full object-cover" : "size-full object-contain";
  return (
    <div ref={box} style={gif ? { flex: ratio + " 1 " + Math.round(ratio * 82) + "px" } : undefined} className={"relative min-w-0 fine-only:hover:[--tile-star:1] fine-only:focus-within:[--tile-star:1] " + (gif ? "h-24" : "aspect-square")}
      onPointerEnter={(e) => { if (e.pointerType === "mouse") setHot(true); }} onPointerLeave={() => setHot(false)}>
      <button type="button" data-media-tile={id} data-media-state={!url ? "loading" : still || !moves(item) ? "still" : "moving"} tabIndex={active ? 0 : -1} aria-label={item.name + " " + one}
        title={url === null ? "Try again" : (instant ? "Send " : "Add ") + item.name} aria-disabled={url === undefined}
        onClick={() => { if (url) onPick(); else if (url === null) setAttempt(n => n + 1); }} onKeyDown={onMove}
        onFocus={() => { onFocus(); setNear(true); setHot(true); }} onBlur={() => setHot(false)}
        className={"grid size-full place-items-center overflow-hidden [&_*]:pointer-events-none focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-agent-ink "
          + (gif ? "rounded-md bg-sunken" : "rounded-xl p-1 hover:bg-sunken")}>
        {url && near ? still ? <StillFrame src={url} alt="" className={picture} /> : <img src={url} alt="" draggable={false} decoding="async" className={picture} />
          : url === null && <span className="px-1 text-center text-[14px] text-text-2">Try again</span>}
      </button>
      {url && credit && <ProviderCredit credit={credit} />}
      {/* Beside the picture only while it is pointed at or focused; on a touch
          screen the draft and the sent picture both have a star. In WebKit,
          display:none loses Tab between the tile and the star. Inherit scale
          from the tile so a focus change needn't restyle the whole chat. */}
      <button type="button" aria-pressed={favorite} aria-label={"Favorite " + item.name} title={favorite ? "Remove from favorites" : "Add to favorites"} tabIndex={active ? 0 : -1} onClick={onFavorite}
        className="absolute top-0 right-0 hidden size-8 place-items-center fine-only:grid [scale:var(--tile-star,0)]">
        <span className="grid size-6 place-items-center rounded-full bg-black/65 text-white hover:bg-black/85">{favorite ? <IconStarFilled size={14} aria-hidden="true" /> : <IconStar size={14} stroke={2.2} aria-hidden="true" />}</span>
      </button>
    </div>
  );
}
