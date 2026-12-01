import { useEffect, useRef, useState } from "react";
import { IconPlayerPlayFilled, IconX } from "@tabler/icons-react";
import { useApp } from "../context";
import { fetchYouTubePreview, youtubeEmbed, youtubeWatch } from "../youtube";

type Preview = { id: string; conv: string; title: string; url: string; file: File; stage?: unknown };
type Loaded = { title: string; file: File; stage: unknown };
type Lookup = { conv: string; id: string; controller: AbortController; result: Promise<Loaded | undefined>; start(): void; sent: boolean };
export type SentPreview = { file: File; stage?: unknown };

// A send waits at most this long after Send for a preview still being
// looked up, then goes without it (owner, 2026-12-01: never wait for the
// preview before sending).
export const sendPreviewBound = 3000;

// Looks the video up and stages its preview. It never rejects; a stage made
// after the lookup was abandoned is discarded here.
async function lookup(store: ReturnType<typeof useApp>, id: string, abort: AbortController): Promise<Loaded | undefined> {
  const timeout = setTimeout(() => abort.abort(), 5000);
  try {
    const { title, file } = await fetchYouTubePreview(id, abort.signal);
    if (abort.signal.aborted) return;
    const stage = await store.api.stage(file);
    if (abort.signal.aborted || !store.isActive()) { discard(store, stage); return; }
    return { title, file, stage };
  } catch { return; /* the message goes as a link */ }
  finally { clearTimeout(timeout); }
}
function discard(store: ReturnType<typeof useApp>, stage: unknown) {
  if (typeof stage === "string") void store.api.discard([stage]).catch(() => {});
}

export function useYouTubeDraft(conv: string, id: string | undefined) {
  const store = useApp();
  const [preview, setPreview] = useState<Preview>();
  const [dismissed, setDismissed] = useState<{ conv: string; id: string }>();
  const owned = useRef<Preview | undefined>(undefined);
  const live = useRef<Lookup | undefined>(undefined);
  const suppressed = dismissed?.conv === conv && dismissed.id === id;
  useEffect(() => {
    if (!suppressed) setDismissed(undefined);
  }, [suppressed]);
  useEffect(() => {
    if (!id || suppressed) return;
    const abort = new AbortController();
    let begin: (value: Promise<Loaded | undefined>) => void = () => {};
    const result = new Promise<Loaded | undefined>(resolve => { begin = resolve; });
    let started = false, current: Preview | undefined;
    const entry: Lookup = { conv, id, controller: abort, result, sent: false, start() {
      if (started) return;
      started = true;
      clearTimeout(delay);
      begin(lookup(store, id, abort));
    } };
    const delay = setTimeout(() => entry.start(), 250);
    live.current = entry;
    void result.then(loaded => {
      if (!loaded || entry.sent) return; // a send that took this lookup owns its stage
      if (abort.signal.aborted) { discard(store, loaded.stage); return; }
      current = { id, conv, title: loaded.title, file: loaded.file, stage: loaded.stage, url: URL.createObjectURL(loaded.file) };
      owned.current = current;
      setPreview(current);
    });
    return () => {
      clearTimeout(delay);
      if (live.current === entry) live.current = undefined;
      if (owned.current === current) owned.current = undefined;
      if (current) {
        URL.revokeObjectURL(current.url);
        discard(store, current.stage);
      }
      if (!entry.sent) abort.abort();
    };
  }, [conv, id, store, suppressed]);
  const visible = !suppressed && preview?.conv === conv && preview.id === id ? preview : undefined;
  // shown takes the preview on the card for link, if there is one.
  const shown = (link: string) => {
    const ready = owned.current;
    if (ready?.conv !== conv || ready.id !== link) return;
    const stage = ready.stage;
    ready.stage = undefined;
    owned.current = undefined;
    if (live.current?.id === link) live.current.sent = true;
    setPreview(undefined);
    return { file: ready.file, stage };
  };
  return {
    visible,
    remove() { if (id) setDismissed({ conv, id }); },
    takeShown: (link: string) => shown(link)?.stage,
    // take hands the preview for link to a send pressed now: the one shown,
    // else the lookup under way (or a new one), for at most sendPreviewBound.
    // It never rejects; fits drops a preview the message has no room for.
    take(link: string | undefined, fits: (file: File) => boolean): Promise<SentPreview | undefined> | undefined {
      if (!link || dismissed?.conv === conv && dismissed.id === link) return;
      const ready = shown(link);
      if (ready) {
        if (fits(ready.file)) return Promise.resolve(ready);
        discard(store, ready.stage);
        return;
      }
      const entry = live.current?.conv === conv && live.current.id === link && !live.current.sent ? live.current : undefined;
      if (entry) { entry.sent = true; entry.start(); }
      const abort = entry?.controller || new AbortController();
      const result = entry?.result || lookup(store, link, abort);
      return new Promise(resolve => {
        const timer = setTimeout(() => { abort.abort(); resolve(undefined); }, sendPreviewBound);
        void result.then(loaded => {
          clearTimeout(timer);
          if (!loaded) { resolve(undefined); return; }
          if (abort.signal.aborted || !fits(loaded.file)) { discard(store, loaded.stage); resolve(undefined); return; }
          resolve({ file: loaded.file, stage: loaded.stage });
        });
      });
    },
  };
}

export function YouTubeDraftCard({ title, url, remove }: { title: string; url: string; remove(): void }) {
  return <div data-part="youtube-draft-preview" className="mb-2 flex max-w-sm items-center gap-2 rounded-lg stroke bg-surface p-1.5">
    <img src={url} alt="" className="h-12 w-20 shrink-0 rounded object-cover" />
    <span className="min-w-0 grow truncate text-sm font-semibold" title={title}>{title}</span>
    <button type="button" aria-label="Remove YouTube preview" onClick={remove}
      className="grid size-11 shrink-0 place-items-center rounded-lg hover:bg-sunken"><IconX size={18} aria-hidden="true" /></button>
  </div>;
}

export function YouTubeMessageCard({ id, title, url, failed }: { id: string; title: string; url: string; failed(): void }) {
  const { host } = useApp();
  const [playing, setPlaying] = useState(false);
  // Android blocks remote frames. Tauri's navigation and native bridge
  // policies are for the local messenger, and Windows injects shell scripts
  // even into subframes. Keep the remote player outside those shells.
  const external = host.platform === "android" || host.appControlsAvailable;
  const watch = youtubeWatch(id);
  const poster = <>
    <span className="relative block">
      <img src={url} alt="" onError={failed} className="aspect-video w-full object-cover" />
      <span className="absolute inset-0 grid place-items-center"><span className="rounded-xl bg-black/75 p-2.5 text-white"><IconPlayerPlayFilled size={23} aria-hidden="true" /></span></span>
    </span>
    <span className="block px-2 py-1.5 text-sm font-semibold [overflow-wrap:anywhere]">{title}</span>
  </>;
  return <div data-part="youtube-preview" className="w-72 max-w-full overflow-hidden rounded-lg stroke bg-surface">
    {playing ? <>
      <iframe title={title} src={youtubeEmbed(id)} referrerPolicy="strict-origin-when-cross-origin"
        sandbox="allow-scripts allow-same-origin allow-presentation" allow="autoplay; encrypted-media; fullscreen; picture-in-picture" allowFullScreen
        className="block aspect-video min-h-[200px] w-full border-0" />
      <a href={watch} target="_blank" rel="noopener noreferrer" className="block min-h-11 px-2 py-2 text-sm underline">Open on YouTube</a>
    </> : external ? <a href={watch} target={host.platform === "android" ? "_self" : "_blank"} rel="noopener noreferrer"
      aria-label={"Open on YouTube: " + title} className="block">{poster}</a>
      : <button type="button" aria-label={"Play " + title} onClick={() => setPlaying(true)} className="block w-full text-left">{poster}</button>}
  </div>;
}
