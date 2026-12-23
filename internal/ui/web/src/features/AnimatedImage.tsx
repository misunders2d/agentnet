// GIF and animated WebP playback for messages, local previews and the viewer.
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type CSSProperties, type RefObject } from "react";
import { IconPlayerPauseFilled, IconPlayerPlayFilled } from "@tabler/icons-react";

export {isAnimatedImageBytes, isAnimatedWebPBytes, isAnimatedGifBytes} from "./media-pack.mjs";

// Share the device preference and tab visibility between the picker, chat and viewer.
const preference = typeof matchMedia === "function" ? matchMedia("(prefers-reduced-motion: reduce)") : null;
const subscribeMotion = (changed: () => void) => {
  preference?.addEventListener("change", changed);
  return () => preference?.removeEventListener("change", changed);
};
const subscribeVisibility = (changed: () => void) => {
  document.addEventListener("visibilitychange", changed);
  return () => document.removeEventListener("visibilitychange", changed);
};
const disabled = () => () => {};
export const useReducedMotion = (override?: boolean) => useSyncExternalStore(
  override === undefined ? subscribeMotion : disabled,
  () => override ?? !!preference?.matches,
);

export function usePlayback(key: string, animated: boolean, reducedMotion?: boolean) {
  const reduced = useReducedMotion(animated ? reducedMotion : false);
  const visible = useSyncExternalStore(animated ? subscribeVisibility : disabled, () => !animated || !document.hidden);
  const [choice, setChoice] = useState<{ key: string; play: boolean; reduced: boolean }>();
  const wantsPlay = choice?.key === key && choice.reduced === reduced ? choice.play : !reduced;
  return { wantsPlay, playing: visible && wantsPlay, toggle: () => setChoice({ key, play: !wantsPlay, reduced }) };
}

type PictureProps = {
  src: string; alt: string; className?: string; style?: CSSProperties;
  onReady?: (image: HTMLImageElement) => void; onError?: () => void;
  copySource?: RefObject<HTMLImageElement | null>; local?: boolean;
};

// Only a paused picture needs a canvas. Draw straight into the displayed
// canvas, bounded even for a full-size upload. Keep real dimensions for zoom
// and the original decoded image for Copy in the full viewer only.
export function StillFrame({ src, alt, className, style, onReady, onError, copySource, local }: PictureProps) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [failed, setFailed] = useState("");
  const callbacks = useRef({onReady, onError});
  callbacks.current = {onReady, onError};
  useLayoutEffect(() => {
    const picture = new Image();
    picture.decoding = "async";
    picture.onload = () => {
      const target = canvas.current, w = picture.naturalWidth, h = picture.naturalHeight;
      if (!target || !w || !h) { callbacks.current.onError?.(); return; }
      if (copySource) copySource.current = picture;
      const scale = Math.min(1, (copySource ? 2048 : 768) / Math.max(w, h));
      try {
        target.width = Math.max(1, Math.round(w * scale));
        target.height = Math.max(1, Math.round(h * scale));
        const ctx = target.getContext("2d");
        if (ctx) ctx.drawImage(picture, 0, 0, target.width, target.height);
        else setFailed(src);
      } catch { setFailed(src); }
      callbacks.current.onReady?.(picture);
    };
    picture.onerror = () => callbacks.current.onError?.();
    picture.src = src;
    return () => {
      picture.onload = picture.onerror = null;
      if (copySource?.current === picture) copySource.current = null;
      picture.removeAttribute("src");
    };
  }, [src, copySource]);
  if (failed === src) return <span role="img" aria-label={alt} data-animated-fallback="still-unavailable"
    className="block bg-sunken p-3 text-center text-[14px] text-muted">{local ? alt : "Paused · tap Play to view"}</span>;
  return <canvas ref={canvas} role="img" aria-label={alt} className={className} style={style} data-local-preview={local || undefined} />;
}

// Draft and pending attachments have no stored bytes to inspect yet. Never
// start their animation for someone who asked for reduced motion.
export function LocalPicture({ src, alt, className, onReady, local }: PictureProps) {
  const reduced = useReducedMotion();
  const [failed, setFailed] = useState("");
  if (failed === src) return null;
  if (reduced) return <StillFrame key={src} {...{src, alt, className, onReady}} local onError={() => setFailed(src)} />;
  return <img src={src} alt={alt} className={className} data-local-preview={local || undefined}
    onLoad={e => onReady?.(e.currentTarget)} onError={() => setFailed(src)} decoding="async" />;
}

export interface AnimatedImageProps {
  src: string; alt: string; className?: string; mediaClassName?: string;
  animated?: boolean; kind?: "gif" | "sticker"; reducedMotion?: boolean;
  onOpen?: (opener: HTMLButtonElement) => void; openLabel?: string; openTitle?: string;
  onDimensions?: (width: number, height: number) => void; onError?: () => void;
  previewSrc?: string; busy?: boolean; tile?: boolean; controlClassName?: string;
}

export function AnimatedImage({ src, alt, animated = true, kind, className = "", mediaClassName, onOpen, openLabel,
  openTitle, onDimensions, onError, previewSrc, busy, reducedMotion, tile, controlClassName = "right-1.5 bottom-1.5" }: AnimatedImageProps) {
  const {playing, wantsPlay, toggle} = usePlayback(src, animated, reducedMotion);
  const frame = useRef<HTMLSpanElement>(null);
  const [near, setNear] = useState<boolean>();
  const [status, setStatus] = useState<{src: string; failed: boolean}>();
  const ready = status?.src === src && !status.failed, failed = status?.src === src && status.failed;
  useEffect(() => {
    const el = frame.current;
    if (!animated || !el || typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver(entries => setNear(entries[entries.length - 1].isIntersecting), {rootMargin: "64px"});
    io.observe(el);
    return () => io.disconnect();
  }, [animated]);

  const loaded = (image: HTMLImageElement) => {
    if (ready) return;
    setStatus({src, failed: false});
    onDimensions?.(image.naturalWidth, image.naturalHeight);
  };
  const error = () => { setStatus({src, failed: true}); onError?.(); };
  const play = playing && near !== false;
  const state = failed ? "failed" : !animated ? "static" : !ready ? "loading" : play ? "playing" : "paused";
  const size = mediaClassName ?? (kind === "sticker"
    ? "block h-auto max-h-40 w-auto max-w-40 object-contain"
    : "block h-auto max-h-[min(60dvh,320px)] w-auto max-w-full object-contain");
  // On a small file, the toggle must not cover the picture's center or
  // intercept Open. Album cells have their own dimensions.
  const fit = tile ? "size-full" : "min-h-28 min-w-28";
  const visual = failed
    ? <span role="alert" className="block bg-sunken p-2 text-center text-[14px] text-text-2">Couldn’t display {alt || "animation"}.</span>
    : animated && !play
      ? <StillFrame key={src} src={src} alt={alt} className={size} onReady={loaded} onError={error} />
      : <img key={src} src={src} alt={alt} draggable={false} decoding="async" className={size}
          onLoad={e => loaded(e.currentTarget)} onError={error} />;

  return <span ref={frame} data-animated-image="" data-animated-state={state}
    data-animated-offscreen={animated ? String(near === false) : undefined} aria-busy={busy || undefined}
    className={"relative inline-flex max-w-full items-center justify-center overflow-hidden rounded-xl " +
      (kind === "sticker" ? "" : "border border-outline/30 bg-sunken ") + className}>
    {previewSrc && !ready && !failed && <LocalPicture src={previewSrc} local alt="" className="absolute inset-0 size-full object-contain" />}
    {onOpen && !failed
      ? <button type="button" onClick={e => onOpen(e.currentTarget)} aria-label={openLabel || ("Open picture " + alt)}
          title={openTitle || ("Open full image: " + alt)}
          className={"relative grid max-w-full cursor-pointer place-items-center overflow-hidden focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-agent-ink " + fit}>
          {visual}
        </button>
      : visual}
    {animated && ready && <button type="button" onClick={e => { e.stopPropagation(); toggle(); }}
      aria-label={(wantsPlay ? "Pause " : "Play ") + (alt || "animation")} title={wantsPlay ? "Pause" : "Play"}
      data-animated-control={wantsPlay ? "pause" : "play"}
      className={"absolute z-10 grid size-11 fine-only:size-8 place-items-center rounded-full bg-black/70 text-white shadow-md hover:bg-black/85 focus-visible:outline-2 focus-visible:outline-agent-ink " + controlClassName}>
      {wantsPlay ? <IconPlayerPauseFilled size={16} aria-hidden="true" /> : <IconPlayerPlayFilled size={16} aria-hidden="true" />}
    </button>}
  </span>;
}
