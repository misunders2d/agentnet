import { useEffect, useRef, useState } from "react";
import { IconPlayerPlayFilled, IconX } from "@tabler/icons-react";
import { useApp } from "../context";
import { fetchYouTubePreview, youtubeEmbed, youtubeWatch } from "../youtube";

type Preview = { id: string; conv: string; title: string; url: string; file: File; stage?: unknown };

export function useYouTubeDraft(conv: string, id: string | undefined) {
  const store = useApp();
  const [preview, setPreview] = useState<Preview>();
  const [dismissed, setDismissed] = useState<{ conv: string; id: string }>();
  const owned = useRef<Preview | undefined>(undefined);
  const suppressed = dismissed?.conv === conv && dismissed.id === id;
  useEffect(() => {
    if (!suppressed) setDismissed(undefined);
  }, [suppressed]);
  useEffect(() => {
    if (!id || suppressed) return;
    const controller = new AbortController();
    let current: Preview | undefined;
    const discard = (stage: unknown) => {
      if (typeof stage === "string") void store.api.discard([stage]).catch(() => {});
    };
    const delay = setTimeout(async () => {
      const timeout = setTimeout(() => controller.abort(), 5000);
      try {
        const { title, file } = await fetchYouTubePreview(id, controller.signal);
        clearTimeout(timeout);
        if (controller.signal.aborted) return;
        const stage = await store.api.stage(file);
        if (controller.signal.aborted || !store.isActive()) { discard(stage); return; }
        current = { id, conv, title, file, stage, url: URL.createObjectURL(file) };
        owned.current = current;
        setPreview(current);
      } catch { /* the draft remains sendable as a link */ }
      finally { clearTimeout(timeout); }
    }, 250);
    return () => {
      clearTimeout(delay);
      controller.abort();
      if (owned.current === current) owned.current = undefined;
      if (current) {
        URL.revokeObjectURL(current.url);
        discard(current.stage);
      }
    };
  }, [conv, id, store, suppressed]);
  const visible = !suppressed && preview?.conv === conv && preview.id === id ? preview : undefined;
  return {
    visible,
    remove() { if (id) setDismissed({ conv, id }); },
    take() {
      if (!visible || owned.current !== visible) return;
      const stage = visible.stage;
      visible.stage = undefined;
      owned.current = undefined;
      setPreview(undefined);
      return stage;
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
