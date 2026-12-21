// GIFs and more stickers from KLIPY in the picker (MEL-951): there only where the
// relay's owner set a key, and off until the person turns it on, on this device
// only. The host's client owns the choice and the requests; here is the offer,
// its notice, and the results of the tab in view.
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { IconWorldSearch } from "@tabler/icons-react";
import { useApp } from "../context";
import type { Host } from "../host";
import { onlineItem, type MediaItem, type MediaKind } from "./media-pack.mjs";

export type Klipy = NonNullable<Host["klipy"]>;

/** useKlipy: the client while the relay has a key, and whether the person turned it on. Both can change. */
export function useKlipy(): { klipy?: Klipy; on: boolean } {
  const klipy = useApp().host.klipy;
  const subscribe = useCallback((changed: () => void) => klipy?.subscribe(changed) ?? (() => {}), [klipy]);
  const state = useSyncExternalStore(subscribe, () => !klipy?.configured ? "none" : klipy.enabled() ? "on" : "off");
  return { klipy: state === "none" ? undefined : klipy, on: state === "on" };
}

const button = "min-h-11 rounded-full px-4 text-[14px] font-semibold fine-only:min-h-9 ";

/** OnlineOffer says what KLIPY will see before anything is asked of it: at once
 *  where there is nothing else to show (told), behind a button beside stickers. */
export function OnlineOffer({ klipy, told }: { klipy: Klipy; told?: boolean }) {
  const [asked, setAsked] = useState(!!told);
  const [why, setWhy] = useState("");
  const open = useRef<HTMLButtonElement>(null), read = useRef<HTMLDivElement>(null);
  if (!asked) return (
    <button ref={open} type="button" onClick={() => { setAsked(true); requestAnimationFrame(() => read.current?.focus()); }} className={button + "mx-2 mb-1 flex shrink-0 items-center gap-2 self-start text-text-2 stroke hover:bg-sunken hover:text-ink"}>
      <IconWorldSearch size={18} aria-hidden="true" />Search online
    </button>
  );
  return (
    <div ref={read} role="group" tabIndex={-1} aria-label="Search online with KLIPY" className="mx-2 mb-1 shrink-0 rounded-xl bg-sunken p-3 text-left text-[14px] text-ink">
      <p>KLIPY sees your IP address and searches. It can link what you view to your IP and use it for ads. Shared clips load on tap. Chat text stays private.</p>
      {why && <p role="alert" className="mt-1 font-semibold">{why}</p>}
      <div className="mt-2 flex flex-wrap gap-2">
        <button type="button" className={button + "bg-act text-act-ink"} onClick={(event) => {
          // Some browsers leave focus on the previous tab after a pointer
          // press. Own it before this button disappears and the picker restores it.
          event.currentTarget.focus({preventScroll: true});
          try { klipy.consent(true); } catch (e) { setWhy(e instanceof Error ? e.message : String(e)); }
        }}>Enable KLIPY</button>
        <button type="button" className={button + "stroke hover:bg-surface"} onClick={() => { setAsked(false); setWhy(""); requestAnimationFrame(() => open.current?.focus()); }}>Cancel</button>
      </div>
    </div>
  );
}

interface Got { query: string; page: number; items: MediaItem[]; more: boolean }
const nothing: Got = { query: "", page: 0, items: [], more: false };
export interface OnlineResults { items: MediaItem[]; busy: boolean; error: string; more?: () => void; retry: () => void }

/** useOnline: KLIPY's answer to query, in its own order. It asks only while
 *  live (this tab is in view, KLIPY is on), and drops what is no longer wanted. */
export function useOnline(klipy: Klipy | undefined, on: boolean, live: boolean, kind: MediaKind, query: string): OnlineResults {
  const [got, setGot] = useState(nothing);
  const [after, setAfter] = useState<Got>(); // the results a next page was asked for
  const [failed, setFailed] = useState<{ query: string; text: string }>();
  const [attempt, setAttempt] = useState({ query: "", n: 0 });
  if (!on && got !== nothing) setGot(nothing); // the client forgets its items too
  const have = got.query === query ? got : nothing;
  const page = !have.page ? 1 : after === have ? have.page + 1 : have.page;
  const error = failed?.query === query ? failed.text : "";
  const wanted = on && have.page < page;
  useEffect(() => {
    if (!klipy || !live || !wanted) return;
    const stop = new AbortController();
    const ask = async () => {
      try {
        const answer = await klipy.search(kind, query, page, stop.signal);
        if (stop.signal.aborted) return;
        // Preserve the provider's exact page order, including an overlapping result.
        const fresh = answer.items.map(onlineItem);
        setGot({ query, page, items: [...have.items, ...fresh], more: answer.more });
      } catch (e) {
        if (!stop.signal.aborted) setFailed({ query, text: e instanceof Error ? e.message : String(e) });
      }
    };
    setFailed(undefined);
    const wait = setTimeout(ask, query && page === 1 && attempt.query !== query ? 300 : 0); // typing settles first
    return () => { clearTimeout(wait); stop.abort(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- have is what page follows
  }, [klipy, live, wanted, kind, query, page, attempt]);
  return {
    items: have.items, error, busy: wanted && !error,
    more: have.more && !wanted ? () => setAfter(have) : undefined,
    retry: () => setAttempt(({ n }) => ({ query, n: n + 1 })),
  };
}

/** OnlineStatus ends the KLIPY section: loading, what went wrong, or the next page, asked for when it comes into view. */
export function OnlineStatus({ results, live, query }: { results: OnlineResults; live: boolean; query: string }) {
  const { items, busy, error, more, retry } = results;
  const next = useRef<HTMLButtonElement>(null);
  const page = useRef(more);
  page.current = more;
  useEffect(() => {
    if (!live || !next.current) return;
    const io = new IntersectionObserver((seen) => { if (seen[seen.length - 1].isIntersecting) page.current?.(); },
      { root: next.current.closest("[data-media-list]"), rootMargin: "-1px 0px 200px 0px" });
    io.observe(next.current);
    return () => io.disconnect();
  }, [live, !more, items.length]);
  const row = "px-1 py-2 text-[14px] text-text-2";
  if (error) return <div role="alert" className={row}><p>{error}</p><button type="button" onClick={retry} className={button + "mt-2 text-ink stroke hover:bg-sunken"}>Try again</button></div>;
  if (busy) return <p role="status" className={row}>{query ? "Searching KLIPY…" : "Loading from KLIPY…"}</p>;
  if (more) return <button ref={next} type="button" onClick={more} className={button + "mt-2 text-text-2 stroke hover:bg-sunken"}>Load more</button>;
  return items.length ? null : <p role="status" className={row}>{query ? <>Nothing on KLIPY for “{query}”.</> : "Nothing from KLIPY right now."}</p>;
}
