// Volpeon's Blobfox and BunHD PNG and APNG stickers (Apache-2.0).
// Google Noto stickers (WebP) from https://googlefonts.github.io/noto-emoji-files/
//   - Animated stickers: Google Animated Noto Emoji, CC BY 4.0
//   - Static transparent stickers: Google Noto Color Emoji, Apache-2.0
//
// Asset bytes live in one lazy data module (./media-pack-data.mjs) so startup
// stays lean, skins remain within the 32-file cap, and runtime makes zero
// remote calls. mediaURL(item) decodes an allowlisted item into a cached
// blob: URL compatible with AgentNet's `img-src 'self' blob:` CSP.

export const mediaPackVersion = "an1";

export const mediaPackAttribution = Object.freeze({
  credit: "Blobfox and BunHD by Volpeon · Noto Emoji by Google",
  source: "https://googlefonts.github.io/noto-emoji-files/?view=docs",
  licenses: Object.freeze({
    animated: "CC-BY-4.0",
    sticker: "Apache-2.0",
  }),
});

/** @type {readonly Readonly<{id:string, kind:"gif"|"sticker", name:string, emoji:string, keywords:string, src:string}>[]} */
export const mediaPack = Object.freeze([
  Object.freeze({ id: "an1/ablobfoxbongo", kind: "sticker", animated: true, pack: "Blobfox", name: "Bongo fox", emoji: "🥁", keywords: "fox drums music party dance", src: "m/media-pack/ablobfoxbongo.png" }),
  Object.freeze({ id: "an1/blobfoxcomfycomputer", kind: "sticker", pack: "Blobfox", name: "Working late", emoji: "🦊", keywords: "fox comfy laptop computer code", src: "m/media-pack/blobfoxcomfycomputer.png" }),
  Object.freeze({ id: "an1/blobfoxcofe", kind: "sticker", pack: "Blobfox", name: "Coffee break", emoji: "🫖", keywords: "fox morning drink tea", src: "m/media-pack/blobfoxcofe.png" }),
  Object.freeze({ id: "an1/blobfoxbonk", kind: "sticker", pack: "Blobfox", name: "Bonk", emoji: "🔨", keywords: "fox hit stop", src: "m/media-pack/blobfoxbonk.png" }),
  Object.freeze({ id: "an1/blobfoxfacepalm", kind: "sticker", pack: "Blobfox", name: "Facepalm", emoji: "🤦", keywords: "fox oops tired really", src: "m/media-pack/blobfoxfacepalm.png" }),
  Object.freeze({ id: "an1/blobfoxdealwithit", kind: "sticker", pack: "Blobfox", name: "Deal with it", emoji: "🕶️", keywords: "fox sunglasses cool confident", src: "m/media-pack/blobfoxdealwithit.png" }),
  Object.freeze({ id: "an1/blobfoxlurk", kind: "sticker", pack: "Blobfox", name: "Just watching", emoji: "👀", keywords: "fox lurk peek wait", src: "m/media-pack/blobfoxlurk.png" }),
  Object.freeze({ id: "an1/blobfoxdrakedislike", kind: "sticker", pack: "Blobfox", name: "No thanks", emoji: "🙅", keywords: "fox disagree dislike pass", src: "m/media-pack/blobfoxdrakedislike.png" }),
  Object.freeze({ id: "an1/blobfoxdrakelike", kind: "sticker", pack: "Blobfox", name: "That one", emoji: "👉", keywords: "fox yes agree like this", src: "m/media-pack/blobfoxdrakelike.png" }),
  Object.freeze({ id: "an1/blobfoxcry", kind: "sticker", pack: "Blobfox", name: "Fox tears", emoji: "😭", keywords: "fox sad cry", src: "m/media-pack/blobfoxcry.png" }),
  Object.freeze({ id: "an1/blobfoxcheer", kind: "sticker", pack: "Blobfox", name: "Cheering", emoji: "📣", keywords: "fox happy yes yay cheer", src: "m/media-pack/blobfoxcheer.png" }),
  Object.freeze({ id: "an1/blobfoxdoubt", kind: "sticker", pack: "Blobfox", name: "Not sure", emoji: "🤨", keywords: "fox doubt unsure really", src: "m/media-pack/blobfoxdoubt.png" }),
  Object.freeze({ id: "an1/abunhdhappyhop", kind: "sticker", animated: true, pack: "BunHD", name: "Happy hop", emoji: "🐇", keywords: "bunny jump joy", src: "m/media-pack/abunhdhappyhop.png" }),
  Object.freeze({ id: "an1/bunhdheart", kind: "sticker", pack: "BunHD", name: "Love you", emoji: "💌", keywords: "bunny heart thanks", src: "m/media-pack/bunhdheart.png" }),
  Object.freeze({ id: "an1/bunhdcomfysleep", kind: "sticker", pack: "BunHD", name: "Nap time", emoji: "💤", keywords: "bunny tired comfy sleep night blanket", src: "m/media-pack/bunhdcomfysleep.png" }),
  Object.freeze({ id: "an1/bunhdcry", kind: "sticker", pack: "BunHD", name: "Crying", emoji: "😢", keywords: "bunny sad tear cry", src: "m/media-pack/bunhdcry.png" }),
  Object.freeze({ id: "an1/bunhdgrumpy", kind: "sticker", pack: "BunHD", name: "Grumpy", emoji: "😠", keywords: "bunny annoyed angry mad", src: "m/media-pack/bunhdgrumpy.png" }),
  Object.freeze({ id: "an1/bunhdhappy", kind: "sticker", pack: "BunHD", name: "Happy bunny", emoji: "🐰", keywords: "bunny smile glad joy", src: "m/media-pack/bunhdhappy.png" }),
  Object.freeze({ id: "an1/bunhdlurk", kind: "sticker", pack: "BunHD", name: "Lurking", emoji: "🫣", keywords: "bunny hide shy peek", src: "m/media-pack/bunhdlurk.png" }),
  Object.freeze({ id: "an1/bunhdpeek", kind: "sticker", pack: "BunHD", name: "Peek", emoji: "👁️", keywords: "bunny look watch sneak", src: "m/media-pack/bunhdpeek.png" }),
  Object.freeze({ id: "an1/bunhdsmug", kind: "sticker", pack: "BunHD", name: "Smug", emoji: "😏", keywords: "bunny proud", src: "m/media-pack/bunhdsmug.png" }),
  Object.freeze({ id: "an1/bunhdprelurkcofe", kind: "sticker", pack: "BunHD", name: "First coffee", emoji: "🫗", keywords: "bunny drink morning", src: "m/media-pack/bunhdprelurkcofe.png" }),
  Object.freeze({ id: "an1/bunhdthinking", kind: "sticker", pack: "BunHD", name: "Let me think", emoji: "💭", keywords: "bunny thinking wonder question", src: "m/media-pack/bunhdthinking.png" }),
  Object.freeze({ id: "an1/bunhdaww", kind: "sticker", pack: "BunHD", name: "Aww", emoji: "🥹", keywords: "bunny cute adorable love", src: "m/media-pack/bunhdaww.png" }),
  // 12 curated animated Noto WebP stickers (CC BY 4.0)
  Object.freeze({ id: "an1/grin", kind: "sticker", animated: true, pack: "Noto Moves", name: "Grin", emoji: "😄", keywords: "grin smile happy joy haha lol cheerful", src: "m/media-pack/grin.webp" }),
  Object.freeze({ id: "an1/laugh", kind: "sticker", animated: true, pack: "Noto Moves", name: "Laugh", emoji: "😂", keywords: "laugh lol haha tears joy funny lmao", src: "m/media-pack/laugh.webp" }),
  Object.freeze({ id: "an1/wave", kind: "sticker", animated: true, pack: "Noto Moves", name: "Wave", emoji: "👋", keywords: "wave hi hello hey bye greet welcome", src: "m/media-pack/wave.webp" }),
  Object.freeze({ id: "an1/thumbs-up", kind: "sticker", animated: true, pack: "Noto Moves", name: "Thumbs up", emoji: "👍", keywords: "thumbs up ok yes approve good nice lgtm +1", src: "m/media-pack/thumbs-up.webp" }),
  Object.freeze({ id: "an1/clap", kind: "sticker", animated: true, pack: "Noto Moves", name: "Clap", emoji: "👏", keywords: "clap bravo applause congrats well done", src: "m/media-pack/clap.webp" }),
  Object.freeze({ id: "an1/party", kind: "sticker", animated: true, pack: "Noto Moves", name: "Party", emoji: "🎉", keywords: "party celebrate confetti hooray ship launch yay", src: "m/media-pack/party.webp" }),
  Object.freeze({ id: "an1/fire", kind: "sticker", animated: true, pack: "Noto Moves", name: "Fire", emoji: "🔥", keywords: "fire lit hot awesome flame great", src: "m/media-pack/fire.webp" }),
  Object.freeze({ id: "an1/heart", kind: "sticker", animated: true, pack: "Noto Moves", name: "Heart", emoji: "❤️", keywords: "heart love care warm like appreciate", src: "m/media-pack/heart.webp" }),
  Object.freeze({ id: "an1/thinking", kind: "sticker", animated: true, pack: "Noto Moves", name: "Thinking", emoji: "🤔", keywords: "thinking hmm consider wonder question", src: "m/media-pack/thinking.webp" }),
  Object.freeze({ id: "an1/mind-blown", kind: "sticker", animated: true, pack: "Noto Moves", name: "Mind blown", emoji: "🤯", keywords: "mind blown wow amazed shock explode", src: "m/media-pack/mind-blown.webp" }),
  Object.freeze({ id: "an1/cool", kind: "sticker", animated: true, pack: "Noto Moves", name: "Cool", emoji: "😎", keywords: "cool sunglasses chill nice smooth", src: "m/media-pack/cool.webp" }),
  Object.freeze({ id: "an1/thanks", kind: "sticker", animated: true, pack: "Noto Moves", name: "Thanks", emoji: "🙏", keywords: "thanks thank you please grateful appreciate", src: "m/media-pack/thanks.webp" }),

  // 12 distinct transparent static Noto WebP stickers (Apache-2.0)
  Object.freeze({ id: "an1/rocket", kind: "sticker", pack: "Noto Objects", name: "Rocket", emoji: "🚀", keywords: "rocket launch ship fast deploy go", src: "m/media-pack/rocket.webp" }),
  Object.freeze({ id: "an1/coffee", kind: "sticker", pack: "Noto Objects", name: "Coffee", emoji: "☕", keywords: "coffee morning tea break caffeine mug", src: "m/media-pack/coffee.webp" }),
  Object.freeze({ id: "an1/sparkles", kind: "sticker", pack: "Noto Objects", name: "Sparkles", emoji: "✨", keywords: "sparkles magic shine clean polish new", src: "m/media-pack/sparkles.webp" }),
  Object.freeze({ id: "an1/trophy", kind: "sticker", pack: "Noto Objects", name: "Trophy", emoji: "🏆", keywords: "trophy win winner award champion goal", src: "m/media-pack/trophy.webp" }),
  Object.freeze({ id: "an1/idea", kind: "sticker", pack: "Noto Objects", name: "Idea", emoji: "💡", keywords: "idea lightbulb tip thought bright", src: "m/media-pack/idea.webp" }),
  Object.freeze({ id: "an1/done", kind: "sticker", pack: "Noto Objects", name: "Done", emoji: "✅", keywords: "done check ok complete ready verified", src: "m/media-pack/done.webp" }),
  Object.freeze({ id: "an1/hundred", kind: "sticker", pack: "Noto Objects", name: "100", emoji: "💯", keywords: "100 hundred perfect agree exact", src: "m/media-pack/hundred.webp" }),
  Object.freeze({ id: "an1/target", kind: "sticker", pack: "Noto Objects", name: "Target", emoji: "🎯", keywords: "target bullseye goal focus exact hit", src: "m/media-pack/target.webp" }),
  Object.freeze({ id: "an1/robot", kind: "sticker", pack: "Noto Objects", name: "Robot", emoji: "🤖", keywords: "robot bot agent ai assistant automation", src: "m/media-pack/robot.webp" }),
  Object.freeze({ id: "an1/cat", kind: "sticker", pack: "Noto Objects", name: "Cat", emoji: "🐱", keywords: "cat kitty meow pet cute", src: "m/media-pack/cat.webp" }),
  Object.freeze({ id: "an1/pizza", kind: "sticker", pack: "Noto Objects", name: "Pizza", emoji: "🍕", keywords: "pizza food lunch dinner snack", src: "m/media-pack/pizza.webp" }),
  Object.freeze({ id: "an1/laptop", kind: "sticker", pack: "Noto Objects", name: "Laptop", emoji: "💻", keywords: "laptop computer code dev work build", src: "m/media-pack/laptop.webp" }),
]);

const byId = new Map();
const byText = new Map();

// Only a provider, kind and opaque item slug travel in a chat or a favorite.
// Online display names, URLs, search terms, app keys and bytes stay out.
const onlineID = /^klipy\/(gif|sticker)\/([a-zA-Z0-9][a-zA-Z0-9_-]{0,127})$/;
const marker = /^(🎞️ \[GIF|🏷️ \[Sticker) · KLIPY · ([a-zA-Z0-9][a-zA-Z0-9_-]{0,127})\]$/;

export function savedItem(id) {
  if (typeof id !== "string") return;
  if (byId.has(id)) return byId.get(id);
  const match = onlineID.exec(id);
  if (!match) return;
  const [, kind, slug] = match;
  // A tracking suffix is useful to the provider, never part of the caption.
  const name = slug.replace(/-(?:-[a-zA-Z0-9_-]{9}|(?=[a-zA-Z0-9_]*[A-Z0-9])[a-zA-Z0-9_]{10})$/, "").replace(/[-_]+/g, " ");
  return Object.freeze({ id, kind, name, emoji: kind === "gif" ? "🎞️" : "🏷️", keywords: slug, src: "", pack: "KLIPY",
    width: kind === "gif" ? 4 : 1, height: kind === "gif" ? 3 : 1, animated: true });
}

export function onlineItem(result) {
  const saved = savedItem("klipy/" + result.kind + "/" + result.slug);
  if (!saved) throw new TypeError("Invalid KLIPY item");
  return Object.freeze({ ...saved, name: result.title || saved.name, width: result.width, height: result.height, remote: result });
}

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
  const online = typeof item?.id === "string" && onlineID.exec(item.id);
  if (online && online[1] === item.kind && item.src === "") {
    const label = item.kind === "gif" ? "🎞️ [GIF" : "🏷️ [Sticker";
    return label + " · KLIPY · " + online[2] + "]";
  }
  const entry = allowlisted(item);
  if (!entry) throw new TypeError("Unknown media pack item");
  return formatCanonical(entry);
}

/** Exact allowlist lookup from message text; never trims or derives paths/URLs. */
export function mediaFromText(text) {
  if (typeof text !== "string" || !text) return undefined;
  const known = byText.get(text);
  if (known) return known;
  const match = marker.exec(text);
  if (match) return savedItem("klipy/" + (match[1].endsWith("GIF") ? "gif/" : "sticker/") + match[2]);
}

// A saved list or chat can reveal many items in one frame. Resolve up to one
// page together. Keep no URLs, and nothing beyond this page's memory.
const queues = new WeakMap();
async function resolveBatch(client, kind, batch) {
  const work = batch.filter(job => !job.signal.aborted);
  if (!work.length) return;
  const controller = new AbortController();
  const cancel = () => { if (work.every(job => job.signal.aborted)) controller.abort(); };
  for (const job of work) job.signal.addEventListener("abort", cancel);
  try {
    const resolved = await client.resolve(kind, [...new Set(work.map(job => job.slug))], controller.signal);
    const bySlug = new Map(resolved.map(hit => [hit.slug, hit]));
    for (const job of work) {
      const hit = bySlug.get(job.slug);
      if (!hit || hit.kind !== kind) job.reject(new Error("Unavailable on KLIPY"));
      else job.resolve(hit);
    }
  } catch (error) {
    for (const job of work) job.reject(error);
  } finally {
    for (const job of work) job.signal.removeEventListener("abort", cancel);
  }
}

export async function onlinePicture(client, item, signal, onCredit) {
  const match = onlineID.exec(item.id);
  if (!client?.enabled()) shownClips.delete(client);
  if (!match || match[1] !== item.kind || !client?.enabled()) throw new Error("KLIPY is off");
  const [, kind, slug] = match;
  const shown = shownClips.get(client)?.get(item.id);
  if (shown) {
    keepShown(client, item.id, shown);
    if (shown.credit) onCredit?.(shown.credit);
    return shown.blob;
  }
  let hit = item.remote;
  if (!hit) {
    hit = await new Promise((resolve, reject) => {
      let queue = queues.get(client);
      if (!queue) queues.set(client, queue = new Map());
      let batch = queue.get(kind);
      if (!batch || batch.length >= 24) {
        queue.set(kind, batch = []);
        queueMicrotask(() => {
          if (queue.get(kind) === batch) queue.delete(kind);
          void resolveBatch(client, kind, batch);
        });
      }
      const abort = () => reject(new DOMException("Canceled", "AbortError"));
      if (signal.aborted) return abort();
      signal.addEventListener("abort", abort, { once: true });
      batch.push({ slug, signal, resolve, reject });
    });
  }
  if (hit.kind !== kind || hit.slug !== slug) throw new Error("Wrong KLIPY item");
  if (hit.credit) onCredit?.(hit.credit);
  const blob = await client.image(hit, signal);
  keepShown(client, item.id, { blob, credit: hit.credit });
  return blob;
}

// Clips on screen a moment ago, in memory only and gone with the page: going
// back to a chat shows them at once and spends none of the relay's requests.
const shownClips = new WeakMap(), shownBytes = 24 << 20;
function keepShown(client, id, clip) {
  let clips = shownClips.get(client);
  if (!clips) shownClips.set(client, clips = new Map());
  clips.delete(id);
  clips.set(id, clip); // the newest is last
  let bytes = 0;
  for (const { blob } of clips.values()) bytes += blob.size;
  for (const [old, { blob }] of clips) {
    if (bytes <= shownBytes) break;
    clips.delete(old); bytes -= blob.size;
  }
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
 * from the lazy local data module. Never caches failures. Callers must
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
    const url = URL.createObjectURL(new Blob([bytes], { type: entry.src.endsWith(".png") ? "image/png" : "image/webp" }));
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
