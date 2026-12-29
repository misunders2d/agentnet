// Emoji: the full picker (search, categories, grid, skin tone) built on
// frimousse with emoji data served from our own origin (offline is normal),
// and the quick reactions row used on messages.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type MouseEvent } from "react";
import { Menu } from "@base-ui/react/menu";
import { EmojiPicker as Picker, defaultEmojiDataResolver, useSkinTone, type EmojiData, type EmojiDataResolver, type EmojiPickerListComponents, type SkinTone } from "frimousse";
import { IconChevronDown, IconClock, IconDots, IconMoodPlus, IconSearch, IconX } from "@tabler/icons-react";
import { usePortal } from "../owned";
import { reactionChoices } from "../reaction-preferences.mjs";
import { skin as brand } from "../skin/brand";

const toneKey = brand.storage + ".skin-tone";
// The emoji data ships in the package (m/emoji/en/), next to this module.
const emojiBase = new URL("m/emoji", import.meta.url).href;
// Comic's Twemoji font (skin/document.css) draws emoji up to Emoji 15, so
// with it the picker offers exactly those, whatever this device's own font
// has. An overlay skin without that face keeps the device's emoji.
const twemoji = () => { try { return [...document.fonts].some((f) => f.family.replace(/["']/g, "") === "Twemoji"); } catch { return false; } };
const emojiVersion = () => (twemoji() ? 15 : undefined);
const emojiFont = '"Twemoji", ' + "'Apple Color Emoji', 'Noto Color Emoji', 'Segoe UI Emoji', sans-serif";

/** emojiData is the picker's list. frimousse first finds out which emoji this
 *  device draws: it paints a few and reads them back, which holds the page up
 *  for 0.2 to 0.3 s on a Mac, just as a chat opens. With our own font the
 *  answer is known, so it is put where frimousse 0.4 keeps it. */
function emojiData(version: number | undefined, signal: AbortSignal) {
  if (version) try {
    const key = "frimousse/metadata/" + emojiBase, known = JSON.parse(sessionStorage.getItem(key) || "{}");
    if (known.countryFlags === undefined) sessionStorage.setItem(key, JSON.stringify({ ...known, emojiVersion: version, countryFlags: !/Windows/.test(navigator.userAgent), revalidated: known.revalidated ?? [] }));
  } catch { /* it finds out by itself */ }
  return Promise.resolve(defaultEmojiDataResolver("en", { emojibaseUrl: emojiBase, emojiVersion: version, signal }));
}
const tones: SkinTone[] = ["none", "light", "medium-light", "medium", "medium-dark", "dark"];

function savedTone(): SkinTone {
  try {
    const t = localStorage.getItem(toneKey) as SkinTone | null;
    return t && tones.includes(t) ? t : "none";
  } catch { return "none"; }
}

const reducedMotion = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

const notLoaded = "Emoji couldn’t be loaded here. You can still type them with your keyboard.";
const loading = <span className="an-late flex items-center gap-1.5">Loading emoji<span className="working-dot">.</span><span className="working-dot">.</span><span className="working-dot">.</span></span>;
const noEmoji: EmojiData = { locale: "en", emojis: [], categories: [], skinTones: { light: "", "medium-light": "", medium: "", "medium-dark": "", dark: "" } };

interface Section { label: string; emoji: string; row: number }

// Frequently used is the first section of the one scrolling list, as in
// Telegram Desktop, so browsing keeps the picker's whole height. Its cells
// carry a mark: the same emoji further down is another cell, and only one of
// them is ever active. Their label is the emoji itself (search is by words,
// so a search never lists an emoji twice); names holds what to read out.
const recentLabel = "Frequently used", recentMark = "recent:";
const names = new Map<string, string>();
const plain = (emoji: string) => emoji.replace(recentMark, "");
const nameOf = (label: string) => names.get(label) ?? label;

function withRecent(d: EmojiData, recent: string[]): EmojiData {
  if (!recent.length) return d;
  const wanted = new Set(recent);
  for (const e of d.emojis) for (const v of [e.emoji, ...Object.values(e.skins ?? {})]) if (wanted.has(v)) names.set(v, e.label);
  return {
    ...d,
    categories: [{ index: -1, label: recentLabel }, ...d.categories],
    emojis: [...recent.map((e) => ({ emoji: recentMark + e, category: -1, label: e, version: 0, tags: [] })), ...d.emojis],
  };
}

/** What fits: smaller cells only where every pointer is fine (CONTRACTS.md,
 *  Access; the same query as `fine-only:`), 44px ones anywhere else. */
interface Size { dense: boolean; columns: number }
function sizeNow(): Size {
  const dense = innerWidth >= 480 && matchMedia("(pointer: fine) and (not (any-pointer: coarse))").matches;
  return { dense, columns: dense ? 10 : innerWidth < 440 ? 7 : innerWidth < 480 ? 8 : 9 };
}
const maxRecentRows = 5;
/** A third of the rows in view, so most of the picker is there to browse. */
function recentRows(height: number, dense: boolean, footer: boolean) {
  const rows = Math.floor((height - (dense ? 94 : 108) - (footer ? dense ? 36 : 48 : 0) - 64) / (dense ? 36 : 44)); // less search, tabs, footer and two headings
  return Math.max(1, Math.min(maxRecentRows, Math.round(rows / 3)));
}

// frimousse uses these as component types. Defining them per render
// replaced the pressed cell before its click when the picker refreshed.
const listParts: EmojiPickerListComponents = {
  CategoryHeader: ({ category, ...props }) => (
    <div {...props} className="flex h-8 items-end bg-surface/95 px-3 pb-1 text-[14px] font-semibold text-muted">{category.label}</div>
  ),
  Row: ({ children, ...props }) => <div {...props} className="px-2">{children}</div>,
  Emoji: function EmojiCell({ emoji, onClick, onPointerEnter, onPointerLeave, ...props }) {
    // The picker can open with an emoji under the pointer: the second click of
    // a double click on what opened it chooses nothing.
    const cell = { ...props, onClick: (e: MouseEvent<HTMLButtonElement>) => { if (e.detail < 2) onClick?.(e); } };
    return (
      <button {...cell} aria-label={nameOf(emoji.label)} data-recent={emoji.emoji.startsWith(recentMark) ? "" : undefined}
        // Scrolling under a stationary mouse fires enter/leave. Only a real
        // move should take the selection back from the arrow keys.
        onPointerMove={e => { if (!emoji.isActive && e.pointerType !== "touch") onPointerEnter?.(e); }}
        onPointerLeave={e => { if (emoji.isActive && !e.currentTarget.closest("[data-emoji-keys]")) onPointerLeave?.(e); }}
        className="grid h-11 in-data-dense:h-9 w-[calc(100%/var(--frimousse-list-columns))] shrink-0 place-items-center rounded-xl data-[active]:bg-sunken">
        <span className="text-[26px] in-data-dense:text-[24px] leading-none transition-transform duration-150 [[data-active]>&]:scale-115 motion-reduce:scale-100!">{plain(emoji.emoji)}</span>
      </button>
    );
  },
};

/** sections places each category the way frimousse lays out its list: a
 *  header, then its emoji in rows of `columns`. */
function sections(d: EmojiData, columns: number): Section[] {
  const groups = new Map<number, { first: string; count: number }>();
  for (const e of d.emojis) {
    const g = groups.get(e.category);
    if (g) g.count++;
    else groups.set(e.category, { first: e.emoji, count: 1 });
  }
  const out: Section[] = [];
  let row = 0;
  for (const c of d.categories) {
    const g = groups.get(c.index);
    if (!g) continue;
    out.push({ label: c.label, emoji: g.first, row });
    row += Math.ceil(g.count / columns);
  }
  return out;
}

/** The composer's picker, with its tabs, is as large as the emoji picker alone. */
export const pickerSize = "h-[min(886px,calc(var(--an-viewport-h,100dvh)_-_24px))] max-[480px]:h-[min(886px,70dvh,calc(var(--an-viewport-h,100dvh)_-_24px))] min-[480px]:fine-only:h-[min(740px,calc(var(--an-viewport-h,100dvh)_-_24px))] max-h-[var(--available-height,100dvh)] w-[min(452px,calc(100vw-24px))] min-[480px]:fine-only:w-[408px]";

// The picker is never taller than what a phone's keyboard leaves visible
// (--an-viewport-h, set by the host while the iOS keyboard covers the page;
// docs/UI_SKINS.md), so its search field and its emoji both stay in view.
// embedded: a tab of the composer's picker (MediaPicker.tsx). It fills the room
// it is given; the tabs above take the footer's place, so it shows as many emoji.
export function EmojiPicker({ onPick, onClose, embedded }: { onPick: (emoji: string) => void; onClose?: () => void; embedded?: boolean }) {
  const [data, setData] = useState<EmojiData | null>(null);
  const [failed, setFailed] = useState(false);
  const [tone, setTone] = useState<SkinTone>(savedTone);
  const [choosingTone, setChoosingTone] = useState(false);
  const [search, setSearch] = useState("");
  const [current, setCurrent] = useState(0);
  const viewport = useRef<HTMLDivElement>(null);
  const root = useRef<HTMLDivElement>(null);
  const [{ dense, columns }, setSize] = useState(sizeNow);
  const [rows, setRows] = useState(0);
  const [saved] = useState(() => reactionChoices([], 64));
  const frequent = useMemo(() => saved.slice(0, rows * columns), [saved, rows, columns]);
  const [version] = useState(emojiVersion);

  // The window, the anchor's room and a phone's keyboard all change the height.
  useLayoutEffect(() => {
    const el = root.current;
    if (!el) return;
    const measure = () => {
      const now = sizeNow();
      setSize((was) => (was.dense === now.dense && was.columns === now.columns ? was : now));
      setRows(recentRows(el.clientHeight, now.dense, !embedded));
    };
    // The parent positioner sets the available height after this layout
    // effect. Use the first resize notification for the initial grid too,
    // so a row of choices cannot disappear under the pointer on opening.
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    addEventListener("resize", measure);
    return () => { ro.disconnect(); removeEventListener("resize", measure); };
  }, [embedded]);

  // The default resolver fetches, caches and drops emoji this device cannot
  // draw. Frequently used shows at once, before the rest has loaded. A failed
  // load shows words, not an error in the console.
  useEffect(() => {
    const c = new AbortController();
    emojiData(version, c.signal)
      .then(setData).catch(() => { if (!c.signal.aborted) setFailed(true); });
    return () => c.abort();
  }, [version]);
  const shown = useMemo(() => withRecent(data ?? noEmoji, frequent), [data, frequent]);
  const parts = useMemo(() => (data ? sections(shown, columns) : []), [data, shown, columns]);
  const ready = rows > 0 && (!!data || failed);
  const resolve = useCallback<EmojiDataResolver>(() => (ready || frequent.length ? shown : new Promise(() => {})), [ready, frequent, shown]);

  const metrics = () => {
    const list = viewport.current?.querySelector("[frimousse-list]");
    if (!list) return null;
    const s = getComputedStyle(list);
    return { row: parseFloat(s.getPropertyValue("--frimousse-row-height")) || 44, head: parseFloat(s.getPropertyValue("--frimousse-category-header-height")) || 32 };
  };
  const topOf = (i: number, m: { row: number; head: number }) => i * m.head + parts[i].row * m.row;

  // A jump glides only a short way (a long glide takes over a second); while
  // it moves, the tab stays on where it goes instead of every category passed.
  const going = useRef<{ to: number; until: number } | null>(null);
  const jump = (i: number) => {
    const m = metrics(), vp = viewport.current;
    if (!m || !vp) return;
    const top = topOf(i, m);
    const glide = !reducedMotion() && Math.abs(top - vp.scrollTop) < 3 * vp.clientHeight;
    going.current = glide ? { to: i, until: Date.now() + 1000 } : null;
    vp.scrollTo({ top, behavior: glide ? "smooth" : "auto" });
    setCurrent(i);
  };

  const scrolled = () => {
    const m = metrics(), vp = viewport.current;
    if (!m || !vp || search) return;
    let i = 0;
    while (i + 1 < parts.length && topOf(i + 1, m) <= vp.scrollTop + 1) i++;
    // As in the sticker picker, a short last category can hit the bottom
    // before its heading reaches the top. Keep the category the user chose.
    if (current > i && current < parts.length && vp.scrollTop > 0 && vp.scrollTop + vp.clientHeight >= vp.scrollHeight - 1) i = current;
    const g = going.current;
    if (g && Date.now() < g.until && i !== g.to) return;
    going.current = null;
    if (i !== current) setCurrent(i);
  };

  const chooseTone = (t: SkinTone) => {
    setTone(t);
    setChoosingTone(false);
    try { localStorage.setItem(toneKey, t); } catch { /* a convenience only */ }
  };

  const keys = (e: KeyboardEvent) => {
    if (e.key.startsWith("Arrow")) e.currentTarget.setAttribute("data-emoji-keys", "");
    if (e.key === "Escape" && onClose) { e.stopPropagation(); onClose(); }
  };

  // frimousse asks for its data again only when an option changes, so this one
  // names what is shown: how many frequent ones fit, and whether the rest came.
  return (
    <Picker.Root ref={root} data-dense={dense ? "" : undefined} locale="en" emojibaseUrl={frequent.length + (ready ? " and all" : "")} emojiVersion={version} resolveEmojiData={resolve} columns={columns} skinTone={tone}
      style={version ? { "--frimousse-emoji-font": emojiFont } as CSSProperties : undefined}
      onEmojiSelect={(e) => onPick(plain(e.emoji))} onKeyDown={keys} aria-label="Emoji"
      onPointerMove={e => e.currentTarget.removeAttribute("data-emoji-keys")}
      className={"flex flex-col " + (embedded ? "size-full" : "h-[min(886px,calc(var(--an-viewport-h,100dvh)_-_24px))] max-[480px]:h-[min(886px,70dvh,calc(var(--an-viewport-h,100dvh)_-_24px))] data-dense:h-[min(740px,calc(var(--an-viewport-h,100dvh)_-_24px))] max-h-[var(--available-height,100dvh)] w-[min(452px,calc(100vw-24px))] data-dense:w-[408px] overflow-hidden rounded-2xl bg-surface text-ink stroke shadow-pop")}>
      <div className="flex items-center gap-1.5 p-2 pb-1">
        <label className="flex h-11 in-data-dense:h-10 min-w-0 flex-1 items-center gap-2 rounded-full bg-canvas px-3.5 stroke focus-within:border-agent-ink">
          <IconSearch size={18} stroke={2.2} className="shrink-0 text-muted" aria-hidden="true" />
          <Picker.Search value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search emoji" aria-label="Search emoji"
            style={{ fontSize: 15, outline: "none" }} className="h-full min-w-0 flex-1 bg-transparent placeholder:text-muted [&::-webkit-search-cancel-button]:hidden" />
        </label>
        <ToneButton tone={tone} open={choosingTone} onToggle={() => setChoosingTone((v) => !v)} />
        {onClose && (
          <button type="button" onClick={onClose} aria-label="Close emoji" className="grid size-11 shrink-0 place-items-center rounded-full hover:bg-sunken">
            <IconX size={20} className="text-text-2" />
          </button>
        )}
      </div>

      {choosingTone ? <ToneRow tone={tone} onChoose={chooseTone} />
        : !search && parts.length > 0 && <CategoryTabs parts={parts} current={current} onJump={jump} dense={dense} brief={embedded} />}

      {/* At least a sticky category heading plus one whole 44px row, so a
          short space (the taller composer leaves less above a message) still
          shows a complete emoji. */}
      <Picker.Viewport ref={viewport} onScroll={scrolled} className="relative min-h-[4.75rem] flex-1 outline-none">
        <Picker.Loading className="absolute inset-0 grid place-items-center text-[14px] text-muted">
          {loading}
        </Picker.Loading>
        <Picker.Empty className="absolute inset-0 grid place-items-center px-6 text-center text-[14px] text-muted">
          {({ search }) => failed ? notLoaded : !data ? loading : <>No emoji for “{search}”.</>}
        </Picker.Empty>
        <Picker.List className="select-none pb-2" components={listParts} />
        {!data && frequent.length > 0 && !search && <div className="px-3 text-[14px] text-muted">{failed ? notLoaded : loading}</div>}
      </Picker.Viewport>

      {!embedded && <div className="flex h-12 in-data-dense:h-9 shrink-0 items-center gap-2.5 border-t border-hairline px-3.5 [@media(max-height:480px)]:hidden" aria-hidden="true">
        <Picker.ActiveEmoji>
          {({ emoji }) => emoji
            ? <><span className="text-[26px] in-data-dense:text-[24px] leading-none">{plain(emoji.emoji)}</span><span className="truncate text-[14px] font-semibold text-text-2 first-letter:uppercase">{nameOf(emoji.label)}</span></>
            : <span className="text-[14px] text-muted">Pick one, or search by name</span>}
        </Picker.ActiveEmoji>
      </div>}
    </Picker.Root>
  );
}

/** CategoryTabs: one tab per category while they all fit at 44px (36px with
 *  only fine pointers); when the
 *  picker is too narrow (phones), the last tabs move into a "More" menu, so
 *  nothing scrolls sideways and no tab is cut. brief: under the composer's own
 *  tabs, a very short window keeps the room for emoji. */
function CategoryTabs({ parts, current, onJump, dense, brief }: { parts: Section[]; current: number; onJump: (i: number) => void; dense: boolean; brief?: boolean }) {
  const portal = usePortal();
  const [box, setBox] = useState<HTMLDivElement | null>(null);
  const [fit, setFit] = useState(parts.length);
  useEffect(() => {
    if (!box) return;
    const measure = () => {
      const s = getComputedStyle(box);
      setFit(Math.max(2, Math.floor((box.clientWidth - parseFloat(s.paddingLeft) - parseFloat(s.paddingRight)) / (dense ? 36 : 44))));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(box);
    return () => ro.disconnect();
  }, [box, dense]);
  const shown = parts.length > fit ? fit - 1 : parts.length;
  const rest = parts.slice(shown);
  const inRest = current >= shown;
  const tab = (on: boolean) => "relative grid h-11 min-w-11 in-data-dense:h-10 in-data-dense:min-w-9 flex-1 place-items-center transition-[filter,opacity] duration-200 "
    + (on ? "" : "opacity-60 grayscale-[.6] hover:opacity-100 hover:grayscale-0");
  const bar = <span aria-hidden="true" className="absolute inset-x-2.5 bottom-0 h-[3px] rounded-full bg-ink" />;
  return (
    <div ref={setBox} className={"flex shrink-0 border-b border-hairline px-1" + (brief ? " [@media(max-height:480px)]:hidden" : "")}>
      <div role="tablist" aria-label="Emoji categories" className="flex min-w-0 flex-[1_1_0]" style={{ flexGrow: shown }}>
        {parts.slice(0, shown).map((p, i) => (
          <button key={p.label} type="button" role="tab" aria-selected={i === current} aria-label={p.label} title={p.label} onClick={() => onJump(i)} className={tab(i === current)}>
            <SectionIcon part={p} />
            {i === current && bar}
          </button>
        ))}
      </div>
      {rest.length > 0 && (
        <Menu.Root modal={false}>
          <Menu.Trigger aria-label={"More categories" + (inRest ? ", now " + parts[current].label : "")} title="More categories"
            className={tab(inRest) + " flex-[1_1_0] rounded-xl data-[popup-open]:bg-sunken data-[popup-open]:opacity-100 data-[popup-open]:grayscale-0"}>
            <span aria-hidden="true" className="flex items-center gap-px">
              {inRest ? <><SectionIcon part={parts[current]} /><IconChevronDown size={14} stroke={2.6} className="text-text-2" /></>
                : <IconDots size={22} stroke={2.4} className="text-text-2" />}
            </span>
            {inRest && bar}
          </Menu.Trigger>
          <Menu.Portal container={portal}>
            <Menu.Positioner side="bottom" align="end" sideOffset={4} collisionPadding={12} className="z-[60] outline-none">
              <Menu.Popup className="min-w-52 origin-[var(--transform-origin)] rounded-2xl bg-surface p-1.5 text-ink outline-none stroke shadow-pop transition-[transform,opacity] duration-200 ease-out-soft data-[ending-style]:scale-95 data-[ending-style]:opacity-0 motion-reduce:transition-opacity">
                {rest.map((p, j) => (
                  <Menu.Item key={p.label} onClick={() => onJump(shown + j)}
                    className="flex min-h-11 cursor-pointer items-center gap-3 rounded-xl px-2.5 outline-none select-none data-[highlighted]:bg-sunken">
                    <SectionIcon part={p} />
                    <span className={"font-semibold first-letter:uppercase " + (shown + j === current ? "" : "text-text-2")}>{p.label}</span>
                  </Menu.Item>
                ))}
              </Menu.Popup>
            </Menu.Positioner>
          </Menu.Portal>
        </Menu.Root>
      )}
    </div>
  );
}

const SectionIcon = ({ part }: { part: Section }) => part.label === recentLabel
  ? <IconClock size={22} stroke={2} aria-hidden="true" className="text-text-2" />
  : <span aria-hidden="true" className="text-[22px] leading-none">{part.emoji}</span>;

function ToneButton({ tone, open, onToggle }: { tone: SkinTone; open: boolean; onToggle: () => void }) {
  const [, , variations] = useSkinTone("✋");
  const shown = variations.find((v) => v.skinTone === tone)?.emoji || "✋";
  return (
    <button type="button" onClick={onToggle} aria-expanded={open} aria-label="Skin tone" title="Skin tone"
      className={"grid size-11 shrink-0 place-items-center rounded-full " + (open ? "bg-sunken stroke" : "hover:bg-sunken")}>
      <span className="text-[22px] leading-none">{shown}</span>
    </button>
  );
}

function ToneRow({ tone, onChoose }: { tone: SkinTone; onChoose: (t: SkinTone) => void }) {
  const [, , variations] = useSkinTone("✋");
  return (
    <div role="radiogroup" aria-label="Skin tone" className="flex shrink-0 items-center gap-1 border-b border-hairline px-2 pb-1 fade-in">
      <span className="mr-auto pl-1.5 text-[14px] font-semibold text-muted">Skin tone</span>
      {variations.map((v) => (
        <button key={v.skinTone} type="button" role="radio" aria-checked={v.skinTone === tone} aria-label={v.skinTone === "none" ? "Default" : v.skinTone.replace("-", " ")}
          onClick={() => onChoose(v.skinTone)}
          className={"grid size-11 place-items-center rounded-full " + (v.skinTone === tone ? "bg-agent stroke" : "hover:bg-sunken")}>
          <span className="text-[22px] leading-none">{v.emoji}</span>
        </button>
      ))}
    </div>
  );
}

const quick = ["👍", "❤️", "😂", "🎉", "🙏", "👀"];

export const quickReactions = () => reactionChoices(quick);

/** QuickReactions: six frequent reactions, with everyday choices as fallback.
 *  `chosen` are the ones this person already added (pressed). */
export function QuickReactions({ onPick, onMore, chosen = [] }: { onPick: (emoji: string) => void; onMore: () => void; chosen?: string[] }) {
  return (
    <div role="group" aria-label="React" className="inline-flex max-w-full flex-wrap items-center gap-0.5 rounded-2xl bg-surface p-1 stroke">
      {quickReactions().map((e) => {
        const on = chosen.includes(e);
        return (
          <button key={e} type="button" onClick={() => onPick(e)} aria-pressed={on} aria-label={"React " + e}
            className={"grid size-11 shrink-0 place-items-center rounded-full transition-colors duration-[180ms] hover:bg-sunken "
              + (on ? "bg-agent [box-shadow:inset_0_0_0_1.5px_var(--an-agent-ink)]" : "")}>
            <span className="text-[22px] leading-none">{e}</span>
          </button>
        );
      })}
      <span aria-hidden="true" className="mx-0.5 h-6 w-px bg-hairline" />
      <button type="button" onClick={onMore} aria-label="More reactions" title="More reactions" className="grid size-11 shrink-0 place-items-center rounded-full hover:bg-sunken">
        <IconMoodPlus size={22} stroke={1.8} className="text-text-2" />
      </button>
    </div>
  );
}

/** loadEmojiFont requests this skin's emoji font as the app opens. Until it
 *  is there, the first emoji on Windows waits for the system's font, 0.2 to
 *  0.8 s once after a restart. Installed apps have the file; other browsers
 *  fetch it (479 kB) with the first emoji they show. */
export function loadEmojiFont(platform: string) {
  if (platform !== "browser" || /Windows/.test(navigator.userAgent)) void document.fonts.load("26px Twemoji", "✋").catch(() => {});
}

export function useEmojiPreload(when: boolean) {
  useEffect(() => {
    if (!when) return;
    const c = new AbortController();
    emojiData(emojiVersion(), c.signal).catch(() => {});
    return () => c.abort();
  }, [when]);
}
