// GIFs and stickers from the built-in pack, as they travel in a message's own
// text (MEL-951): one whole line per item, written and read back only through
// media-pack.mjs's fixed list. No wire field and no address: a line that is not
// exactly a known item stays the readable text it is, here and in any client
// or agent that has never heard of the pack.
import { mediaFromText, mediaText } from "./media-pack.mjs";

/** splitMedia: a draft's typed words, and the items on its last lines (what
 *  the composer and the edit box show as pictures instead of text). */
export function splitMedia(text) {
  const lines = text.split("\n"), media = [];
  for (let item; lines.length && (item = mediaFromText(lines[lines.length - 1])); lines.pop()) media.unshift(item);
  const typed = lines.join("\n");
  return { typed: media.length && typed.endsWith("\n") ? typed.slice(0, -1) : typed, media };
}

/** joinMedia: the words with the items after them. A blank line between keeps
 *  the item its own paragraph after a list, quote or table. */
export const joinMedia = (typed, media) =>
  media.length ? (typed ? typed + "\n\n" : "") + media.map(mediaText).join("\n") : typed;

export const mediaLabel = (item) => item.emoji + " " + item.name + (item.kind === "gif" ? " GIF" : " sticker");

/** mediaWords: the text for previews and lists, with each item in words. */
export const mediaWords = (text) =>
  text.includes("[") ? text.split("\n").map((line) => { const item = mediaFromText(line); return item ? mediaLabel(item) : line; }).join("\n") : text;
