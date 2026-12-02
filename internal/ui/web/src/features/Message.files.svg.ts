// SVG attachments show as pictures, and only as pictures: a PNG drawn from
// the SVG (svgPicture), never the SVG itself. The SVG is decoded as an image
// (browsers run no scripts, load no external resources and follow no links
// in an SVG used as an image) and its object URL is revoked once drawn. No
// SVG URL is kept: an SVG opened on its own (a new tab, a pasted address)
// would be a document of this origin and run its scripts. The markup is
// never put into the page and never framed. svgProblem checks the bytes
// first: bounded UTF-8 text whose root element is <svg>.
export const SVG_PICTURE_LIMIT = 1024 * 1024;
export const svgName = /\.svg$/i;

/** svgProblem says why these bytes are not an SVG picture to show, or "" when they are. */
export function svgProblem(bytes: Uint8Array): string {
  if (bytes.byteLength > SVG_PICTURE_LIMIT) return "too large to show (over 1 MiB)";
  let text: string;
  try { text = new TextDecoder("utf-8", { fatal: true }).decode(bytes); }
  catch { return "not UTF-8 SVG text"; }
  if (/[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(text)) return "contains binary data";
  // The prolog (an XML declaration, comments, a doctype) may come before the root.
  const rest = text.replace(/^\ufeff?(?:\s+|<\?xml[^>]*\?>|<!--[\s\S]*?-->|<!DOCTYPE[^>[]*(?:\[[\s\S]*?\])?\s*>)*/i, "");
  if (!/^<svg[\s>/]/.test(rest)) return "not an SVG picture";
  return "";
}

// The drawing: sharp at twice the SVG's size, at least 2048 px on its long
// side, at most 4096 px on it and 16 M pixels in all.
const SVG_DRAW_LONG = 4096, SVG_DRAW_PIXELS = 16 * 1024 * 1024;

/** svgPicture draws an SVG checked by svgProblem into a PNG, or says why it can't. */
export async function svgPicture(bytes: Uint8Array): Promise<{ png: Blob } | { problem: string }> {
  const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: "image/svg+xml" }));
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const w = img.naturalWidth, h = img.naturalHeight;
    if (!(w > 0 && h > 0)) return { problem: "has no size to show" };
    const long = Math.max(w, h);
    const scale = Math.min(Math.max(2, 2048 / long), SVG_DRAW_LONG / long, Math.sqrt(SVG_DRAW_PIXELS / (w * h)));
    const c = document.createElement("canvas");
    c.width = Math.max(1, Math.round(w * scale));
    c.height = Math.max(1, Math.round(h * scale));
    const g = c.getContext("2d");
    if (!g) return { problem: "can’t be drawn here" };
    g.drawImage(img, 0, 0, c.width, c.height);
    const png = await new Promise<Blob | null>(done => c.toBlob(done, "image/png"));
    c.width = c.height = 0;
    return png ? { png } : { problem: "can’t be drawn here" };
  } catch {
    return { problem: "can’t be drawn here" };
  } finally {
    URL.revokeObjectURL(url);
  }
}
