import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";

import {
  clearMediaURLs,
  mediaFromText,
  mediaPack,
  mediaPackAttribution,
  mediaPackVersion,
  mediaText,
  mediaURL,
} from "./media-pack.mjs";
import { mediaPackData } from "./media-pack-data.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const packDir = path.resolve(here, "../../media-pack");

function webpHasAnimation(buf) {
  if (buf.length < 16 || buf.toString("ascii", 0, 4) !== "RIFF" || buf.toString("ascii", 8, 12) !== "WEBP") {
    return { valid: false, animated: false, alpha: false, frames: 0 };
  }
  let animated = false, alpha = false, frames = 0, off = 12;
  while (off + 8 <= buf.length) {
    const fourcc = buf.toString("ascii", off, off + 4);
    const sz = buf.readUInt32LE(off + 4);
    if (fourcc === "VP8X" && sz >= 4 && off + 8 < buf.length) {
      const flags = buf[off + 8];
      if (flags & 0x02) animated = true;
      if (flags & 0x10) alpha = true;
    } else if (fourcc === "ANIM") {
      animated = true;
    } else if (fourcc === "VP8L") {
      alpha = true;
    } else if (fourcc === "ANMF") {
      frames++;
    }
    const step = 8 + sz + (sz & 1);
    if (step <= 8 || off + step > buf.length) break;
    off += step;
  }
  return { valid: true, animated, alpha, frames };
}

test("mediaPack catalog shape, uniqueness, offline relative keys, and attribution", () => {
  assert.equal(mediaPackVersion, "an1");
  assert.ok(Object.isFrozen(mediaPack));
  const animated = mediaPack.filter((x) => x.animated);
  const stickers = mediaPack.filter((x) => x.kind === "sticker");
  assert.equal(animated.length, 14, "14 animated stickers");
  assert.equal(stickers.length, 48, "all bundled items are stickers");

  const ids = new Set();
  const srcs = new Set();
  const emojis = new Set();
  for (const item of mediaPack) {
    assert.ok(Object.isFrozen(item));
    assert.match(item.id, /^an1\/[a-z0-9-]+$/);
    assert.match(item.src, /^m\/media-pack\/[a-z0-9-]+\.(?:webp|png)$/);
    assert.ok(!/^https?:\/\//i.test(item.src), "no remote URLs in catalog");
    assert.ok(item.name.length > 0 && item.emoji.length > 0 && item.keywords.length > 0);
    assert.ok(!ids.has(item.id), `duplicate id ${item.id}`);
    assert.ok(!srcs.has(item.src), `duplicate src ${item.src}`);
    assert.ok(!emojis.has(item.emoji), `duplicate emoji ${item.emoji}`);
    ids.add(item.id);
    srcs.add(item.src);
    emojis.add(item.emoji);
  }

  assert.equal(mediaPackAttribution.source, "https://googlefonts.github.io/noto-emoji-files/?view=docs");
  assert.equal(mediaPackAttribution.licenses.animated, "CC-BY-4.0");
  assert.equal(mediaPackAttribution.licenses.sticker, "Apache-2.0");

  const licenseTxt = fs.readFileSync(path.join(packDir, "LICENSE.txt"), "utf8");
  assert.match(licenseTxt, /CC BY 4\.0/);
  assert.match(licenseTxt, /Apache License, Version 2\.0/);
  assert.match(licenseTxt, /https:\/\/googlefonts\.github\.io\/noto-emoji-files\/\?view=docs/);
});

test("mediaText and mediaFromText are deterministic, human-readable, and exact allowlist only", () => {
  const grin = mediaPack.find((x) => x.id === "an1/grin");
  const rocket = mediaPack.find((x) => x.id === "an1/rocket");
  assert.ok(grin && rocket);
  assert.equal(mediaText(grin), "😄 [Sticker · Grin · an1/grin]");
  assert.equal(mediaText(rocket), "🚀 [Sticker · Rocket · an1/rocket]");

  const seenTokens = new Set();
  for (const item of mediaPack) {
    const token = mediaText(item);
    assert.ok(!token.includes("\n"));
    assert.ok(!seenTokens.has(token));
    seenTokens.add(token);
    assert.equal(mediaFromText(token), item);
  }

  // Exact allowlist rejections: unknown IDs, padded, indented (Markdown code),
  // altered kind/name/emoji, URLs, path traversal, extra text.
  for (const bad of [
    "",
    "   ",
    "hello",
    " 😄 [Sticker · Grin · an1/grin]",
    "😄 [Sticker · Grin · an1/grin] ",
    "😄 [Sticker · Grin · an1/grin]\n",
    "\n😄 [Sticker · Grin · an1/grin]",
    "    😄 [Sticker · Grin · an1/grin]",
    "\t😄 [Sticker · Grin · an1/grin]",
    "😄 [Sticker · Grin · an1/unknown]",
    "😄 [Sticker · Grin · ../etc/passwd]",
    "😄 [GIF · Grin · an1/grin]",
    "😂 [Sticker · Grin · an1/grin]",
    "😄 [Sticker · Wrong · an1/grin]",
    "😄 [Sticker · Grin · AN1/GRIN]",
    "prefix 😄 [Sticker · Grin · an1/grin]",
    "😄 [Sticker · Grin · an1/grin] suffix",
    "😄 [Sticker · Grin · an1/grin]\nsecond line",
    "https://example.com/grin.webp",
    "m/media-pack/grin.webp",
    null,
    undefined,
    42,
    {},
  ]) {
    assert.equal(mediaFromText(bad), undefined, `should reject ${JSON.stringify(bad)}`);
  }

  // mediaText rejects forged/unlisted objects.
  for (const forged of [
    null,
    undefined,
    {},
    { id: "an1/forged", kind: "gif", name: "Forged", emoji: "😄", keywords: "x", src: "m/media-pack/forged.webp" },
    { ...grin, kind: "gif" },
    { ...grin, src: "https://evil.example/x.webp" },
  ]) {
    assert.throws(() => mediaText(forged), TypeError);
  }
});

test("the lazy sticker pack matches the manifest, SHA-256, frame counts and bounded sizes", () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(packDir, "manifest.json"), "utf8"));
  assert.equal(manifest.length, mediaPack.length);
  const bySlug = new Map(manifest.map((m) => [m.slug, m]));

  assert.deepEqual(
    Object.keys(mediaPackData).sort(),
    mediaPack.map((x) => x.src).sort(),
    "mediaPackData keys match mediaPack exactly",
  );

  let totalRaw = 0;
  for (const item of mediaPack) {
    const file = path.basename(item.src);
    const slug = file.replace(/\.(?:webp|png)$/, "");
    const buf = Buffer.from(mediaPackData[item.src], "base64");
    totalRaw += buf.length;

    const entry = bySlug.get(slug);
    assert.ok(entry, `manifest entry exists for ${slug}`);
    assert.equal(entry.kind, item.kind);
    assert.equal(entry.bytes, buf.length);
    assert.equal(crypto.createHash("sha256").update(buf).digest("hex"), entry.sha256);

    if (file.endsWith(".png")) {
      assert.equal(buf.subarray(0, 8).toString("hex"), "89504e470d0a1a0a");
      assert.equal(buf.readUInt32BE(16), 128);
      assert.equal(buf.readUInt32BE(20), 128);
      assert.ok(buf[25] === 6 || buf.includes("tRNS"), "transparent PNG");
      const control = buf.indexOf("acTL");
      assert.equal(control > 0, !!item.animated);
      assert.equal(control > 0 ? buf.readUInt32BE(control + 4) : 1, entry.frames);
      assert.equal(entry.license, "Apache-2.0");
      continue;
    }
    assert.equal(buf.toString("ascii", 12, 16), "VP8X");
    const edge = item.animated ? 128 : 192;
    assert.equal(buf.readUIntLE(24, 3) + 1, edge);
    assert.equal(buf.readUIntLE(27, 3) + 1, edge);
    const info = webpHasAnimation(buf);
    assert.equal(info.valid, true, `${item.id} is valid WebP`);
    assert.equal(info.alpha, true, `${item.id} preserves alpha transparency`);
    if (item.animated) {
      assert.equal(info.frames, entry.frames);
      assert.equal(info.animated, true, `${item.id} sticker is animated WebP`);
      assert.ok(info.frames >= 2, `${item.id} sticker has >= 2 frames`);
    } else {
      assert.equal(info.animated, false, `${item.id} sticker is static WebP`);
    }
  }
  assert.ok(totalRaw < 1024 * 1024, `raw pack stays under 1 MiB (got ${totalRaw})`);
});

test("mediaURL resolves blob: URLs (CSP-safe), memoizes per item, rejects unlisted items, never caches failures", async () => {
  clearMediaURLs();
  const grin = mediaPack.find((x) => x.id === "an1/grin");
  const rocket = mediaPack.find((x) => x.id === "an1/rocket");
  assert.ok(grin && rocket);

  // Concurrent requests share one inflight decode and return identical blob: URL.
  const [u1, u2] = await Promise.all([mediaURL(grin), mediaURL(grin)]);
  assert.ok(u1.startsWith("blob:"), `expected blob: URL for CSP compliance, got ${u1}`);
  assert.ok(!u1.startsWith("data:"), "must not return data: URL (blocked by img-src 'self' blob:)");
  assert.equal(u1, u2, "memoized URL reused per item");

  // Repeat call returns cached URL synchronously-resolved.
  const u3 = await mediaURL(grin);
  assert.equal(u3, u1);

  // Non-allowlisted / forged items reject.
  await assert.rejects(() => mediaURL({ id: "an1/nope", kind: "gif", src: "m/media-pack/nope.webp" }), TypeError);
  await assert.rejects(() => mediaURL({ ...grin, src: "https://evil.example/x.webp" }), TypeError);
  await assert.rejects(() => mediaURL(null), TypeError);

  // Synthetic failure is NEVER cached: fail createObjectURL once for rocket, then retry succeeds.
  const origCreate = URL.createObjectURL;
  let calls = 0;
  URL.createObjectURL = (blob) => {
    calls++;
    if (calls === 1) throw new Error("synthetic blob failure");
    return origCreate.call(URL, blob);
  };
  try {
    await assert.rejects(() => mediaURL(rocket), /synthetic blob failure/);
    const recovered = await mediaURL(rocket);
    assert.ok(recovered.startsWith("blob:"));
    assert.equal(await mediaURL(rocket), recovered);
  } finally {
    URL.createObjectURL = origCreate;
    clearMediaURLs();
  }

  // Unmount (clearMediaURLs) winning during an inflight mediaURL leaves no leaked blob URL.
  clearMediaURLs();
  const wave = mediaPack.find((x) => x.id === "an1/wave");
  assert.ok(wave);
  let createdDuringRace = 0;
  URL.createObjectURL = (blob) => {
    createdDuringRace++;
    return origCreate.call(URL, blob);
  };
  try {
    const pending = mediaURL(wave);
    clearMediaURLs();
    await assert.rejects(() => pending, /Media pack cleared/);
    assert.equal(createdDuringRace, 0, "cleared inflight call must not allocate a leaked blob URL");
    const afterClear = await mediaURL(wave);
    assert.ok(afterClear.startsWith("blob:"));
  } finally {
    URL.createObjectURL = origCreate;
    clearMediaURLs();
  }
});

test("only the chosen provider ID crosses the chat, and only visible IDs resolve in bounded pages", async () => {
  const { onlineItem, onlinePicture, savedItem } = await import("./media-pack.mjs");
  const hit = { kind: "gif", slug: "fox-LmN1234567", title: "private provider text", width: 212, height: 122 };
  const result = onlineItem(hit);
  const mark = mediaText(result);
  assert.equal(mark, "🎞️ [GIF · KLIPY · fox-LmN1234567]");
  const received = mediaFromText(mark);
  assert.deepEqual(received, savedItem(result.id));
  assert.ok(!received.remote && !mark.includes(hit.title));
  for (const bad of ["x " + mark, mark + " ", mark + "\n", mark.replace("KLIPY", "Other"),
    mark.replace(hit.slug, "https://example.com"), mark.replace(hit.slug, "../gif"), mark.replace(hit.slug, "abc?q=1")]) {
    assert.equal(mediaFromText(bad), undefined);
  }
  const groups = [];
  const client = {
    enabled: () => true,
    resolve: async (kind, slugs) => {
      groups.push(slugs.length);
      return slugs.map(slug => ({ ...hit, slug, kind })).reverse();
    },
    image: async item => item.slug,
  };
  const signal = new AbortController().signal;
  assert.equal(await onlinePicture(client, result, signal), hit.slug);
  assert.deepEqual(groups, []);
  const slugs = [hit.slug, ...Array.from({length: 25}, (_, i) => "clip-" + i)];
  const canceled = new AbortController();
  const late = onlinePicture(client, received, canceled.signal);
  canceled.abort();
  await assert.rejects(late, {name:"AbortError"});
  const hits = await Promise.all(slugs.map(s => onlinePicture(client, savedItem("klipy/gif/" + s), signal)));
  assert.deepEqual(hits, slugs);
  assert.deepEqual(groups, [24, 2]);
  await assert.rejects(onlinePicture({ ...client, enabled: () => false }, received, signal), /off/);
  await assert.rejects(onlinePicture({ ...client, resolve: async () => [] }, received, signal), /Unavailable/);
});

test("a clip shown before returns from this page's memory, within a bound, until KLIPY is turned off", async () => {
  const { onlinePicture, savedItem } = await import("./media-pack.mjs");
  const item = (n) => savedItem("klipy/gif/clip-" + n), signal = new AbortController().signal;
  let on = true, asked = 0, credit;
  const client = {
    enabled: () => on,
    resolve: async (kind, slugs) => { asked++; return slugs.map((slug) => ({ kind, slug, credit: "Studio" })); },
    image: async () => new Blob([new Uint8Array(4 << 20)]),
  };
  const first = await onlinePicture(client, item(0), signal);
  assert.equal(await onlinePicture(client, item(0), signal, (text) => { credit = text; }), first);
  assert.equal(credit, "Studio");
  assert.equal(asked, 1);
  for (let n = 1; n <= 6; n++) await onlinePicture(client, item(n), signal); // 24 MiB: the oldest goes
  assert.notEqual(await onlinePicture(client, item(0), signal), first);
  assert.equal(asked, 8);
  on = false;
  await assert.rejects(onlinePicture(client, item(0), signal), /off/);
  on = true;
  await onlinePicture(client, item(0), signal);
  assert.equal(asked, 9, "turning KLIPY off forgets the clips");
});

test("a KLIPY clip's name leaves out the provider's suffix", async () => {
  const { savedItem } = await import("./media-pack.mjs");
  const name = (slug) => savedItem("klipy/gif/" + slug).name;
  assert.equal(name("yes-yeah-116--kUfJ1DmT3"), "yes yeah 116");
  assert.equal(name("fox-LmN1234567"), "fox");
  assert.equal(name("christmas-snoopy"), "christmas snoopy");
});
