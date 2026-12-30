import type { Token, Tokens } from "marked";
import { mediaFromText, type MediaItem } from "./media-pack.mjs";

// A paragraph's lines, with each whole line that is exactly an item of the
// built-in GIF and sticker pack taken out (media-pack.mjs, lookup only).
export function mediaLines(t: Tokens.Generic): (Token[] | MediaItem)[] | null {
  if (!t.tokens || !String(t.text || "").split("\n").some(mediaFromText)) return null;
  const out: (Token[] | MediaItem)[] = [];
  let line: Token[] = [], words: Token[] = [], gap: Token | undefined;
  const flush = () => { if (words.length) out.push(words); words = []; gap = undefined; };
  const end = () => {
    const item = mediaFromText(line.map((token) => token.raw).join(""));
    if (item) { flush(); out.push(item); }
    else if (line.length) words.push(...(gap ? [gap] : []), ...line);
    line = [];
  };
  for (const token of t.tokens) {
    if (token.type !== "br") { line.push(token); continue; }
    end();
    if (words.length) gap = token;
  }
  end(); flush();
  return out;
}
