// Pictures a person is sending, shown from their own bytes at once (as
// Telegram shows a sending photo from its local file) until the stored
// file's picture has loaded. Keyed by the message's lid, which survives its
// _local -> queued_send -> stored transitions, and the attachment index.
// Presentation only: what is sent and stored is unchanged. A URL lives
// while a picture shows it: it is freed once the stored picture is drawn,
// when its picture leaves the screen, or when the view unmounts.
const previews = new Map<string, string>();
const KEPT = 64; // a bounded number of local object URLs; the oldest go first
// Formats every engine draws; others wait for the stored file as before.
const drawable = /^image\/(jpeg|png|gif|webp|avif|bmp)$/;

const key = (lid: string, index: number) => lid + ":" + index;

/** canPreview: these bytes can show as a picture here. */
export const canPreview = (file: Blob | undefined): file is Blob => !!file && drawable.test(file.type);

/** localPreview: the sending picture's own bytes as a URL, made from file
 *  when there is none yet (and the bytes are still here). */
export function localPreview(lid: string | undefined, index: number, file?: Blob): string | undefined {
  if (!lid) return undefined;
  const have = previews.get(key(lid, index));
  if (have || !canPreview(file)) return have;
  const url = URL.createObjectURL(file);
  previews.set(key(lid, index), url);
  for (const [k, old] of previews) {
    if (previews.size <= KEPT) break;
    if (k !== key(lid, index)) { previews.delete(k); URL.revokeObjectURL(old); }
  }
  return url;
}

/** releaseLocalPreview frees one picture's URL (only that exact URL). */
export function releaseLocalPreview(lid: string | undefined, index: number, url?: string) {
  if (!lid) return;
  const have = previews.get(key(lid, index));
  if (!have || url !== undefined && url !== have) return;
  previews.delete(key(lid, index)); URL.revokeObjectURL(have);
}

/** clearLocalPreviews frees them all (the conversation view unmounted). */
export function clearLocalPreviews() {
  for (const url of previews.values()) URL.revokeObjectURL(url);
  previews.clear();
}
