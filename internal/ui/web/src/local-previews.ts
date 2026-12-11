// Pictures a person is sending, shown from their own bytes at once (as
// Telegram shows a sending photo from its local file) until the stored
// file's picture has loaded. Keyed by the message's lid, which survives its
// _local -> queued_send -> stored transitions, and the attachment index.
// Presentation only: what is sent and stored is unchanged.
//
// URLs are never made while rendering: a picture makes its URL as it mounts
// (retainLocalPreview, from a layout effect, so before it paints) and holds
// a reference while mounted. A URL is revoked once no mounted picture holds
// it: the stored picture was drawn, or the picture left the screen (a row
// still sending keeps its bytes, _files, to show it again). Rendering only
// reads (peekLocalPreview). A mounted picture's URL is never evicted.
type Entry = { url: string; refs: number };
const previews = new Map<string, Entry>();
// Formats every engine draws; others wait for the stored file as before.
const drawable = /^image\/(jpeg|png|gif|webp|avif|bmp)$/;

const key = (lid: string, index: number) => lid + ":" + index;

/** canPreview: these bytes can show as a picture here. */
export const canPreview = (file: Blob | undefined): file is Blob => !!file && drawable.test(file.type);

/** peekLocalPreview: the URL a mounted picture holds for this picture, if any (never makes one). */
export function peekLocalPreview(lid: string | undefined, index: number): string | undefined {
  return lid ? previews.get(key(lid, index))?.url : undefined;
}

/** retainLocalPreview: a mounting picture's reference; makes the URL from
 *  file when there is none yet. Call from an effect, not while rendering. */
export function retainLocalPreview(lid: string | undefined, index: number, file?: Blob): string | undefined {
  if (!lid) return undefined;
  let e = previews.get(key(lid, index));
  if (!e) {
    if (!canPreview(file)) return undefined;
    e = { url: URL.createObjectURL(file), refs: 0 };
    previews.set(key(lid, index), e);
  }
  e.refs++;
  return e.url;
}

/** releaseLocalPreview: a picture let go of exactly this URL; freed once none holds it. */
export function releaseLocalPreview(lid: string | undefined, index: number, url: string | undefined) {
  if (!lid || !url) return;
  const e = previews.get(key(lid, index));
  if (!e || e.url !== url) return;
  if (--e.refs > 0) return;
  previews.delete(key(lid, index));
  URL.revokeObjectURL(url);
}

/** clearLocalPreviews frees them all (the conversation view unmounted). */
export function clearLocalPreviews() {
  for (const e of previews.values()) URL.revokeObjectURL(e.url);
  previews.clear();
}
