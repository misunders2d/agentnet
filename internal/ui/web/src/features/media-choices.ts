// Favorite and recent GIFs and stickers: a convenience of this device, never
// message state. Bounded, and still usable when storage refuses a write.
import type { MediaItem } from "./media-pack.mjs";

export interface MediaChoices { favorites: string[]; recent: string[] }
type ChoiceStorage = () => Pick<Storage, "getItem" | "setItem">;

// Skins share choices on this device only within the same membership.
export const choicesKey = "agentnet.messenger.media-choices.v1";
export const mediaLimits = { favorites: 48, recent: 8 };
const local: ChoiceStorage = () => localStorage;
const heard = new Set<(key: string, next: MediaChoices) => void>();
/** onChoices: told after each change here, so the picker and the draft agree. */
export const onChoices = (changed: (key: string, next: MediaChoices) => void) => { heard.add(changed); return () => { heard.delete(changed); }; };
const unsaved = new Map<string, MediaChoices>(); // quota failures stay local to this visit and membership

const ids = (value: unknown, max: number) =>
  Array.isArray(value) ? [...new Set(value.filter((id): id is string => typeof id === "string" && !!id && id.length <= 150))].slice(0, max) : [];

export function readChoices(storage = local, key = choicesKey): MediaChoices {
  const fallback = unsaved.get(key);
  if (fallback) return fallback;
  try {
    const raw = storage().getItem(key);
    const saved = raw && raw.length <= 16384 ? JSON.parse(raw) as Partial<MediaChoices> | null : null;
    return { favorites: ids(saved?.favorites, mediaLimits.favorites), recent: ids(saved?.recent, mediaLimits.recent) };
  } catch { return { favorites: [], recent: [] }; }
}

function save(next: MediaChoices, storage: ChoiceStorage, key: string) {
  try { storage().setItem(key, JSON.stringify(next)); unsaved.delete(key); } catch { unsaved.set(key, next); }
  heard.forEach((changed) => changed(key, next));
  return next;
}

/** toggleFavorite: newest first; at the limit the oldest favorite leaves. */
export function toggleFavorite(item: MediaItem, storage = local, key = choicesKey): MediaChoices {
  const now = readChoices(storage, key), kept = now.favorites.filter((id) => id !== item.id);
  return save({ ...now, favorites: kept.length < now.favorites.length ? kept : [item.id, ...kept].slice(0, mediaLimits.favorites) }, storage, key);
}

export function recordRecent(item: MediaItem, storage = local, key = choicesKey): MediaChoices {
  const now = readChoices(storage, key);
  return save({ ...now, recent: [item.id, ...now.recent.filter((id) => id !== item.id)].slice(0, mediaLimits.recent) }, storage, key);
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
