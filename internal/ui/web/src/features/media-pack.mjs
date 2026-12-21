// Curated offline starter pack of animated WebP GIF reactions and transparent
// WebP stickers from Google's Noto Emoji collection
// (https://googlefonts.github.io/noto-emoji-files/?view=docs):
//   - Animated GIF reactions: Google Animated Noto Emoji, CC BY 4.0
//   - Static transparent stickers: Google Noto Color Emoji, Apache-2.0
//
// Asset bytes live in one lazy data module (./media-pack-data.mjs) so startup
// stays lean, skins remain within the 32-file cap, and runtime makes zero
// remote calls. mediaURL(item) decodes an allowlisted item into a cached
// blob: URL compatible with AgentNet's `img-src 'self' blob:` CSP.

export const mediaPackVersion = "an1";

export const mediaPackAttribution = Object.freeze({
  credit: "Google Noto Emoji (Animated Noto Emoji & Noto Color Emoji)",
  source: "https://googlefonts.github.io/noto-emoji-files/?view=docs",
  licenses: Object.freeze({
    gif: "CC-BY-4.0",
    sticker: "Apache-2.0",
  }),
});

/** @type {readonly Readonly<{id:string, kind:"gif"|"sticker", name:string, emoji:string, keywords:string, src:string}>[]} */
export const mediaPack = Object.freeze([
  // 12 curated animated Noto WebP GIF reactions (CC BY 4.0)
  Object.freeze({ id: "an1/grin", kind: "gif", name: "Grin", emoji: "😄", keywords: "grin smile happy joy haha lol cheerful", src: "m/media-pack/grin.webp" }),
  Object.freeze({ id: "an1/laugh", kind: "gif", name: "Laugh", emoji: "😂", keywords: "laugh lol haha tears joy funny lmao", src: "m/media-pack/laugh.webp" }),
  Object.freeze({ id: "an1/wave", kind: "gif", name: "Wave", emoji: "👋", keywords: "wave hi hello hey bye greet welcome", src: "m/media-pack/wave.webp" }),
  Object.freeze({ id: "an1/thumbs-up", kind: "gif", name: "Thumbs up", emoji: "👍", keywords: "thumbs up ok yes approve good nice lgtm +1", src: "m/media-pack/thumbs-up.webp" }),
  Object.freeze({ id: "an1/clap", kind: "gif", name: "Clap", emoji: "👏", keywords: "clap bravo applause congrats well done", src: "m/media-pack/clap.webp" }),
  Object.freeze({ id: "an1/party", kind: "gif", name: "Party", emoji: "🎉", keywords: "party celebrate confetti hooray ship launch yay", src: "m/media-pack/party.webp" }),
  Object.freeze({ id: "an1/fire", kind: "gif", name: "Fire", emoji: "🔥", keywords: "fire lit hot awesome flame great", src: "m/media-pack/fire.webp" }),
  Object.freeze({ id: "an1/heart", kind: "gif", name: "Heart", emoji: "❤️", keywords: "heart love care warm like appreciate", src: "m/media-pack/heart.webp" }),
  Object.freeze({ id: "an1/thinking", kind: "gif", name: "Thinking", emoji: "🤔", keywords: "thinking hmm consider wonder question", src: "m/media-pack/thinking.webp" }),
  Object.freeze({ id: "an1/mind-blown", kind: "gif", name: "Mind blown", emoji: "🤯", keywords: "mind blown wow amazed shock explode", src: "m/media-pack/mind-blown.webp" }),
  Object.freeze({ id: "an1/cool", kind: "gif", name: "Cool", emoji: "😎", keywords: "cool sunglasses chill nice smooth", src: "m/media-pack/cool.webp" }),
  Object.freeze({ id: "an1/thanks", kind: "gif", name: "Thanks", emoji: "🙏", keywords: "thanks thank you please grateful appreciate", src: "m/media-pack/thanks.webp" }),

  // 12 distinct transparent static Noto WebP stickers (Apache-2.0)
  Object.freeze({ id: "an1/rocket", kind: "sticker", name: "Rocket", emoji: "🚀", keywords: "rocket launch ship fast deploy go", src: "m/media-pack/rocket.webp" }),
  Object.freeze({ id: "an1/coffee", kind: "sticker", name: "Coffee", emoji: "☕", keywords: "coffee morning tea break caffeine mug", src: "m/media-pack/coffee.webp" }),
  Object.freeze({ id: "an1/sparkles", kind: "sticker", name: "Sparkles", emoji: "✨", keywords: "sparkles magic shine clean polish new", src: "m/media-pack/sparkles.webp" }),
  Object.freeze({ id: "an1/trophy", kind: "sticker", name: "Trophy", emoji: "🏆", keywords: "trophy win winner award champion goal", src: "m/media-pack/trophy.webp" }),
  Object.freeze({ id: "an1/idea", kind: "sticker", name: "Idea", emoji: "💡", keywords: "idea lightbulb tip thought bright", src: "m/media-pack/idea.webp" }),
  Object.freeze({ id: "an1/done", kind: "sticker", name: "Done", emoji: "✅", keywords: "done check ok complete ready verified", src: "m/media-pack/done.webp" }),
  Object.freeze({ id: "an1/hundred", kind: "sticker", name: "100", emoji: "💯", keywords: "100 hundred perfect agree exact", src: "m/media-pack/hundred.webp" }),
  Object.freeze({ id: "an1/target", kind: "sticker", name: "Target", emoji: "🎯", keywords: "target bullseye goal focus exact hit", src: "m/media-pack/target.webp" }),
  Object.freeze({ id: "an1/robot", kind: "sticker", name: "Robot", emoji: "🤖", keywords: "robot bot agent ai assistant automation", src: "m/media-pack/robot.webp" }),
  Object.freeze({ id: "an1/cat", kind: "sticker", name: "Cat", emoji: "🐱", keywords: "cat kitty meow pet cute", src: "m/media-pack/cat.webp" }),
  Object.freeze({ id: "an1/pizza", kind: "sticker", name: "Pizza", emoji: "🍕", keywords: "pizza food lunch dinner snack", src: "m/media-pack/pizza.webp" }),
  Object.freeze({ id: "an1/laptop", kind: "sticker", name: "Laptop", emoji: "💻", keywords: "laptop computer code dev work build", src: "m/media-pack/laptop.webp" }),
]);

const byId = new Map();
const byText = new Map();

function formatCanonical(entry) {
  const label = entry.kind === "gif" ? "GIF" : "Sticker";
  return `${entry.emoji} [${label} · ${entry.name} · ${entry.id}]`;
}

for (const entry of mediaPack) {
  byId.set(entry.id, entry);
  byText.set(formatCanonical(entry), entry);
}

function allowlisted(item) {
  if (!item || typeof item !== "object" || typeof item.id !== "string") return undefined;
  const entry = byId.get(item.id);
  if (!entry) return undefined;
  if (item.kind !== undefined && item.kind !== entry.kind) return undefined;
  if (item.src !== undefined && item.src !== entry.src) return undefined;
  return entry;
}

/** Deterministic exact human-readable whole-line token for an allowlisted item. */
export function mediaText(item) {
  const entry = allowlisted(item);
  if (!entry) throw new TypeError("Unknown media pack item");
  return formatCanonical(entry);
}

/** Exact allowlist lookup from message text; never trims or derives paths/URLs. */
export function mediaFromText(text) {
  if (typeof text !== "string" || !text) return undefined;
  return byText.get(text);
}

let dataPromise = null;
let generation = 0;
const urlMemo = new Map();
const inflight = new Map();

function loadData() {
  if (!dataPromise) {
    dataPromise = import("./media-pack-data.mjs").then(
      (mod) => {
        if (!mod || !mod.mediaPackData || typeof mod.mediaPackData !== "object") {
          dataPromise = null;
          throw new Error("Media pack data is invalid");
        }
        return mod.mediaPackData;
      },
      (err) => {
        dataPromise = null;
        throw err;
      },
    );
  }
  return dataPromise;
}

function decodeBase64(b64) {
  const raw = globalThis.atob(b64);
  const bytes = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
  return bytes;
}

/**
 * Resolves an exact allowlisted catalog item to a cached `blob:` URL decoded
 * from the lazy local WebP data module. Never caches failures. Callers must
 * not revoke the returned URL.
 */
export function mediaURL(item) {
  const entry = allowlisted(item);
  if (!entry) return Promise.reject(new TypeError("Unknown media pack item"));
  const existing = urlMemo.get(entry.id);
  if (existing) return Promise.resolve(existing);
  const pending = inflight.get(entry.id);
  if (pending) return pending;
  const gen = generation;
  const job = loadData().then((data) => {
    if (gen !== generation) throw new Error("Media pack cleared");
    const b64 = Object.prototype.hasOwnProperty.call(data, entry.src) ? data[entry.src] : undefined;
    if (typeof b64 !== "string" || !b64) throw new Error("Missing media pack asset: " + entry.id);
    const bytes = decodeBase64(b64);
    const url = URL.createObjectURL(new Blob([bytes], { type: "image/webp" }));
    if (gen !== generation) {
      URL.revokeObjectURL(url);
      throw new Error("Media pack cleared");
    }
    urlMemo.set(entry.id, url);
    return url;
  }).finally(() => {
    if (inflight.get(entry.id) === job) inflight.delete(entry.id);
  });
  inflight.set(entry.id, job);
  return job;
}

/** Revokes cached pack blob URLs and cancels pending creations (for unmount/tests; normal callers never revoke). */
export function clearMediaURLs() {
  generation++;
  for (const url of urlMemo.values()) URL.revokeObjectURL(url);
  urlMemo.clear();
  inflight.clear();
}

// Personal uploads use the same player, with bytes from the encrypted file path.
const ASCII = (b, off, s) => {
  if (!(b instanceof Uint8Array) || off < 0 || off + s.length > b.length) return false;
  for (let i = 0; i < s.length; i++) if (b[off + i] !== s.charCodeAt(i)) return false;
  return true;
};

/** Reports whether WebP bytes declare animation (VP8X animation bit or ANIM chunk). */
export function isAnimatedWebPBytes(b) {
  if (b.length < 16 || !ASCII(b, 0, "RIFF") || !ASCII(b, 8, "WEBP")) return false;
  let off = 12;
  while (off + 8 <= b.length) {
    const size = (b[off + 4] | (b[off + 5] << 8) | (b[off + 6] << 16) | (b[off + 7] << 24)) >>> 0;
    if (ASCII(b, off, "VP8X") && size >= 4 && off + 8 < b.length) {
      if ((b[off + 8] & 0x02) !== 0) return true;
    } else if (ASCII(b, off, "ANIM")) {
      return true;
    }
    const step = 8 + size + (size & 1);
    if (step <= 8 || off + step > b.length) break;
    off += step;
  }
  return false;
}

/** Reports whether GIF87a/GIF89a bytes contain more than one image frame. */
export function isAnimatedGifBytes(b) {
  if (b.length < 14 || (!ASCII(b, 0, "GIF87a") && !ASCII(b, 0, "GIF89a"))) return false;
  let pos = 13;
  const packed = b[10];
  if ((packed & 0x80) !== 0) {
    pos += 3 * (1 << ((packed & 0x07) + 1));
  }
  const skipSubBlocks = () => {
    while (pos < b.length) {
      const len = b[pos++];
      if (len === 0) return true;
      pos += len;
      if (pos > b.length) return false;
    }
    return false;
  };
  let frames = 0;
  while (pos < b.length) {
    const intro = b[pos++];
    if (intro === 0x3b) break; // Trailer
    if (intro === 0x2c) {
      // Image Descriptor: 9 bytes (left, top, width, height, packed)
      if (pos + 9 > b.length) break;
      const imgPacked = b[pos + 8];
      pos += 9;
      if ((imgPacked & 0x80) !== 0) {
        pos += 3 * (1 << ((imgPacked & 0x07) + 1));
      }
      if (pos >= b.length) break;
      frames++;
      if (frames >= 2) return true;
      pos++; // LZW minimum code size
      if (!skipSubBlocks()) break;
    } else if (intro === 0x21) {
      // Extension block
      if (pos >= b.length) break;
      pos++; // Extension label
      if (!skipSubBlocks()) break;
    } else {
      break;
    }
  }
  return false;
}

/** Reports whether GIF or WebP bytes are animated. Static images return false. */
export function isAnimatedImageBytes(b) {
  return isAnimatedWebPBytes(b) || isAnimatedGifBytes(b);
}
