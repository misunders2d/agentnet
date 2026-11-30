import { walkTokens } from "marked";
import { markdownTokens } from "./linkText";

const videoID = /^[A-Za-z0-9_-]{11}$/;
const previewName = /^AgentNet YouTube preview ([A-Za-z0-9_-]{11})\.jpg$/;
const marker = "AgentNet YouTube preview\n";
const maxThumbnail = 96 << 10;
const maxTitle = 1024;

export const youtubeWatch = (id: string) => "https://www.youtube.com/watch?v=" + id;
export const youtubeEmbed = (id: string) => "https://www.youtube-nocookie.com/embed/" + id + "?autoplay=1&playsinline=1";
export const youtubePreviewID = (name: string) => previewName.exec(name)?.[1];

function youtubeID(href: string) {
  try {
    const url = new URL(href);
    if (!/^https?:$/.test(url.protocol) || url.username || url.password || url.port) return;
    let id: string | undefined;
    if (url.hostname === "youtu.be") id = /^\/([^/]+)\/?$/.exec(url.pathname)?.[1];
    else if (["www.youtube.com", "youtube.com", "m.youtube.com"].includes(url.hostname)) {
      if (url.pathname === "/watch" && url.searchParams.getAll("v").length === 1) id = url.searchParams.get("v") ?? undefined;
      else id = /^\/(?:shorts|live|embed)\/([^/]+)\/?$/.exec(url.pathname)?.[1];
    }
    if (id && videoID.test(id)) return id;
  } catch { /* not a URL */ }
}

// Use the same visible links as chat. Code, images and hidden spoilers must
// never trigger a preview lookup or turn an attachment into a playable link.
export function youtubeLinks(text: string): Set<string> {
  const ids = new Set<string>();
  if (/youtu(?:be\.com|\.be)/i.test(text)) walkTokens(markdownTokens(text), token => {
    if (token.type !== "link") return;
    const id = youtubeID(token.href);
    if (id) ids.add(id);
  });
  return ids;
}

function titleText(value: string) {
  return value.replace(/[\p{Cc}\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/gu, " ").replace(/\s+/g, " ").trim();
}

function jpeg(bytes: Uint8Array) {
  return bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
}

// An ordinary JPEG with a UTF-8 comment carries the title in the same
// encrypted attachment as the image. Older clients can still open it.
export function youtubeTitle(bytes: Uint8Array): string {
  if (bytes.length > maxThumbnail + maxTitle + 6 || !jpeg(bytes) || bytes[3] !== 0xfe) return "";
  const length = (bytes[4] << 8 | bytes[5]) - 2;
  if (length <= marker.length || length > maxTitle || length + 6 >= bytes.length) return "";
  try {
    const value = new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(6, length + 6));
    if (value.startsWith(marker)) return titleText(value.slice(marker.length));
  } catch { /* malformed metadata */ }
  return "";
}

async function bounded(response: Response, max: number): Promise<Uint8Array<ArrayBuffer>> {
  if (!response.ok || !response.body || Number(response.headers.get("Content-Length")) > max) {
    void response.body?.cancel().catch(() => {});
    throw Error("Preview unavailable");
  }
  const reader = response.body.getReader();
  const buffer = new Uint8Array(max);
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return buffer.subarray(0, size);
      if (size + value.length > max) throw Error("Preview too large");
      buffer.set(value, size);
      size += value.length;
    }
  } finally {
    void reader.cancel().catch(() => {});
  }
}

export async function fetchYouTubePreview(id: string, signal: AbortSignal) {
  if (!videoID.test(id)) throw Error("Invalid video ID");
  const options: RequestInit = { credentials: "omit", redirect: "error", referrerPolicy: "no-referrer", signal };
  const response = await fetch("https://www.youtube.com/oembed?url=" + encodeURIComponent(youtubeWatch(id)) + "&format=json", options);
  const data = JSON.parse(new TextDecoder().decode(await bounded(response, 8192)));
  if (typeof data?.title !== "string" || typeof data.thumbnail_url !== "string") throw Error("Preview unavailable");
  const title = titleText(data.title);
  const comment = new TextEncoder().encode(marker + title);
  if (!title || comment.length > maxTitle) throw Error("Invalid preview title");
  const thumbnail = new URL(data.thumbnail_url);
  if (thumbnail.origin !== "https://i.ytimg.com" || thumbnail.username || thumbnail.password || thumbnail.search || thumbnail.hash ||
      !/^\/vi\/[A-Za-z0-9_-]{11}\/[A-Za-z0-9_-]+\.jpg$/.test(thumbnail.pathname) || thumbnail.pathname.split("/")[2] !== id) {
    throw Error("Invalid preview thumbnail");
  }
  const image = await bounded(await fetch(thumbnail.href, options), maxThumbnail);
  if (!jpeg(image)) throw Error("Invalid preview image");
  const length = comment.length + 2;
  const header = new Uint8Array([0xff, 0xd8, 0xff, 0xfe, length >> 8, length & 0xff]);
  const file = new File([header, comment, image.subarray(2)], "AgentNet YouTube preview " + id + ".jpg", { type: "image/jpeg" });
  return { title, file };
}
