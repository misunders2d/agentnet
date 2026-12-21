// Favorite and recent GIFs and stickers: a convenience of this device, never
// message state. Bounded, and still usable when storage refuses a write.
import type { MediaItem } from "./media-pack.mjs";

export interface MediaChoices { favorites: string[]; recent: string[] }
type ChoiceStorage = () => Pick<Storage, "getItem" | "setItem">;

// One list for every skin on this device, as reaction-preferences.mjs keeps.
export const choicesKey = "agentnet.messenger.media-choices.v1";
export const mediaLimits = { favorites: 48, recent: 8 };
const local: ChoiceStorage = () => localStorage;
const heard = new Set<() => void>();
/** onChoices: told after each change here, so the picker and the draft agree. */
export const onChoices = (changed: () => void) => { heard.add(changed); return () => { heard.delete(changed); }; };
let unsaved: MediaChoices | undefined; // what a refused write would have kept, for this visit

const ids = (value: unknown, max: number) =>
  Array.isArray(value) ? [...new Set(value.filter((id): id is string => typeof id === "string" && !!id && id.length <= 150))].slice(0, max) : [];

export function readChoices(storage = local): MediaChoices {
  if (unsaved) return unsaved;
  try {
    const raw = storage().getItem(choicesKey);
    const saved = raw && raw.length <= 16384 ? JSON.parse(raw) as Partial<MediaChoices> | null : null;
    return { favorites: ids(saved?.favorites, mediaLimits.favorites), recent: ids(saved?.recent, mediaLimits.recent) };
  } catch { return { favorites: [], recent: [] }; }
}

function save(next: MediaChoices, storage: ChoiceStorage) {
  try { storage().setItem(choicesKey, JSON.stringify(next)); unsaved = undefined; } catch { unsaved = next; }
  heard.forEach((changed) => changed());
  return next;
}

/** toggleFavorite: newest first; at the limit the oldest favorite leaves. */
export function toggleFavorite(item: MediaItem, storage = local): MediaChoices {
  const now = readChoices(storage), kept = now.favorites.filter((id) => id !== item.id);
  return save({ ...now, favorites: kept.length < now.favorites.length ? kept : [item.id, ...kept].slice(0, mediaLimits.favorites) }, storage);
}

export function recordRecent(item: MediaItem, storage = local): MediaChoices {
  const now = readChoices(storage);
  return save({ ...now, recent: [item.id, ...now.recent.filter((id) => id !== item.id)].slice(0, mediaLimits.recent) }, storage);
}

const words = (s: string) => s.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().split(/\s+/).filter(Boolean);

/** searchMedia: every typed word starts a word of the item's name or keywords, or is its emoji. */
export function searchMedia(items: readonly MediaItem[], query: string): MediaItem[] {
  const asked = words(query);
  return items.filter((item) => {
    const has = [...words(item.name), ...words(item.keywords), ...words(item.emoji)];
    return asked.every((word) => has.some((h) => h.startsWith(word)));
  });
}
