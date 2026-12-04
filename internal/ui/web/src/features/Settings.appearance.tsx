// Appearance: the theme (remembered in this browser only) and which skin
// AgentNet shows. Every interface is a skin over the same chats: Comic
// (this one, built in) and the packages installed on this computer or
// stored in this browser. Switching skin reloads the page, so it first
// makes sure nothing unsent is lost.
import { Radio } from "@base-ui/react/radio";
import { RadioGroup } from "@base-ui/react/radio-group";
import { IconBrush, IconCheck } from "@tabler/icons-react";
import { useEffect, useLayoutEffect, useReducer, useRef, useState, useSyncExternalStore } from "react";
import { errorText } from "../api";
import { useApp } from "../context";
import type { Host, SkinEntry } from "../host";
import { paintTheme, type Theme } from "../owned";
import { Button } from "../ui/Button";
import { Sheet } from "../ui/Sheet";
import { Tag } from "../ui/Tag";
import { SkinGallery } from "./Settings.gallery";
import { Card, GroupLabel, Hint, PageHead } from "./Settings.parts";
import { Mark, skin as brand } from "../skin/brand";

export type { Theme };
const themeKey = brand.themeKey;
/** This skin's own id in the catalog (installed) and in this browser (local:). */
export const COMIC = brand.id;
const isHere = (id: string) => id === brand.id || id === "local:" + brand.id;

export function savedTheme(): Theme {
  try {
    const t = localStorage.getItem(themeKey);
    if (t === "light" || t === "dark") return t;
  } catch { /* storage may be off: follow the system */ }
  return "system";
}

/** applyTheme paints every Comic root; "system" follows the device's setting. */
export function applyTheme(t: Theme) { paintTheme(t); }

// The chosen theme, shared by the picker and the list's summary.
let chosen: Theme | null = null;
const themeSubs = new Set<() => void>();
export const useTheme = () => useSyncExternalStore(
  (f) => { themeSubs.add(f); return () => { themeSubs.delete(f); }; },
  () => (chosen ??= savedTheme()));

function setTheme(t: Theme) {
  chosen = t;
  applyTheme(t);
  try { localStorage.setItem(themeKey, t); } catch { /* remembered for this visit only */ }
  for (const f of themeSubs) f();
}

export const themeWords: Record<Theme, string> = { system: "Automatic", light: "Light", dark: "Dark" };

// The theme previews are little drawings of a chat in each palette: the
// skin's own tokens, scoped to light or dark (data-theme-preview, see the
// skin README), when the skin supplies both palettes; otherwise (an overlay
// without those selectors) these fixed swatches, so Light and Dark differ.
const swatch = {
  light: { canvas: "#FFF8EC", theirs: "#FFFFFF", mine: "#FFF0B8", agent: "#EEEAFF", line: "#1B1530" },
  dark: { canvas: "#15111E", theirs: "#241E33", mine: "#3B3317", agent: "#2B2452", line: "#5A5075" },
};
const skinColours = { canvas: "var(--an-canvas)", theirs: "var(--an-theirs)", mine: "var(--an-mine)", agent: "var(--an-agent)", line: "var(--an-outline)" };

/** True once the skin paints the light and dark previews differently. */
function useOwnPreviews(theme: Theme) {
  const ref = useRef<HTMLElement>(null);
  const [own, setOwn] = useState(false);
  useLayoutEffect(() => {
    const read = (t: string) => { const el = ref.current?.querySelector("[data-theme-preview=" + t + "]"); return el ? getComputedStyle(el).getPropertyValue("--an-canvas").trim() : ""; };
    const light = read("light"), dark = read("dark");
    setOwn(!!light && !!dark && light !== dark);
  }, [theme]);
  return [ref, own] as const;
}

function Preview({ t, own }: { t: "light" | "dark"; own: boolean }) {
  const c = own ? skinColours : swatch[t];
  return (
    <span data-theme-preview={t} className="block h-full w-full">
      <svg viewBox="0 0 120 72" className="block h-full w-full" aria-hidden="true">
        <rect width="120" height="72" style={{ fill: c.canvas }} />
        <rect x="10" y="10" width="62" height="14" rx="7" style={{ fill: c.theirs, stroke: c.line }} strokeWidth="1.5" />
        <rect x="50" y="30" width="60" height="14" rx="7" style={{ fill: c.mine, stroke: c.line }} strokeWidth="1.5" />
        <rect x="10" y="50" width="70" height="14" rx="4" style={{ fill: c.agent, stroke: c.line }} strokeWidth="1.5" />
      </svg>
    </span>
  );
}


const skinWords = (s: SkinEntry) =>
  isHere(s.id) ? brand.blurb
    : s.builtin ? "Built into AgentNet."
    : s.local ? "Stored in this browser. It can read your chats and act as you."
    : "Installed on this computer. It can read your chats and act as you.";

export function AppearanceSection({ titleRef }: { titleRef?: React.Ref<HTMLHeadingElement> }) {
  const store = useApp();
  const host = store.host;
  const theme = useTheme();
  const [previews, own] = useOwnPreviews(theme);
  const [, refresh] = useReducer((n: number) => n + 1, 0);
  const [target, setTarget] = useState<SkinEntry | null>(null);
  // The host refreshes its catalog in place when a package is imported or removed.
  useEffect(() => host.onSkinsChange(refresh), [host]);
  const skins = host.skins.some((s) => isHere(s.id)) ? host.skins : [{ api: 1, id: brand.id, name: brand.name, builtin: ["comic", "office"].includes(brand.id) }, ...host.skins];
  // A gallery skin, once stored, is offered like any other: Use, then trust.
  const pick = (id: string) => setTarget(host.skins.find((s) => s.id === id) || null);

  return (
    <>
      <PageHead title="Appearance" titleRef={titleRef} lead="How AgentNet looks here. Only this browser remembers it." />
      <div className="space-y-6">
        <section ref={previews} aria-labelledby="appearance-theme">
          <GroupLabel id="appearance-theme">Theme</GroupLabel>
          <RadioGroup value={theme} onValueChange={(v) => setTheme(v as Theme)} aria-labelledby="appearance-theme" className="grid grid-cols-3 gap-2.5">
            {(["system", "light", "dark"] as Theme[]).map((t) => (
              <label key={t} className={"press group flex cursor-pointer flex-col overflow-hidden rounded-2xl stroke " + (theme === t ? "bg-agent-fill text-on-agent-fill shadow-pop-sm" : "bg-surface hover:bg-sunken")}>
                <span className="relative block aspect-[5/3] border-b-[1.5px] border-outline lg:border-b">
                  {t === "system"
                    ? <span className="absolute inset-0 grid grid-cols-2"><span className="overflow-hidden"><span className="block h-full w-[200%]"><Preview t="light" own={own} /></span></span><span className="overflow-hidden"><span className="-ml-[100%] block h-full w-[200%]"><Preview t="dark" own={own} /></span></span></span>
                    : <Preview t={t} own={own} />}
                </span>
                <span className="flex min-h-11 items-center justify-between gap-1 px-2.5 py-1.5">
                  <span className="text-[15px] font-semibold">{themeWords[t]}</span>
                  <Radio.Root value={t} className={"grid size-6 shrink-0 place-items-center rounded-full stroke " + (theme === t ? "bg-on-agent-fill text-agent-fill" : "bg-surface")}>
                    <Radio.Indicator><IconCheck size={14} stroke={3} aria-hidden="true" /></Radio.Indicator>
                  </Radio.Root>
                </span>
              </label>
            ))}
          </RadioGroup>
          <Hint className="mt-2.5 px-1">Automatic follows your device’s light or dark setting.</Hint>
        </section>

        <section aria-labelledby="appearance-skin">
          <GroupLabel id="appearance-skin">Skin</GroupLabel>
          <Card className="divide-y divide-hairline">
            {skins.map((s) => {
              const here = isHere(s.id);
              return (
                <div key={s.id} className="flex min-h-16 items-center gap-3 px-4 py-3">
                  {here ? <Mark /> : <span aria-hidden="true" className="grid size-11 shrink-0 place-items-center rounded-xl stroke bg-sunken text-ink"><IconBrush size={22} /></span>}
                  <div className="min-w-0 flex-1">
                    <p className="flex flex-wrap items-center gap-2 font-semibold">{s.name}{here && <Tag tone="ok">In use</Tag>}{s.local && <Tag>This browser</Tag>}</p>
                    <Hint>{skinWords(s)}</Hint>
                  </div>
                  {!here && <Button size="sm" onClick={() => setTarget(s)} aria-label={"Use " + s.name}>Use</Button>}
                </div>
              );
            })}
          </Card>
          <Hint className="mt-2.5 px-1">Anyone can make a skin: a package with its own look that uses the same chats. Skins from other people can read your chats and act as you, so use only ones you trust.</Hint>
          {host.controls && <Button className="mt-3" variant="outline" onClick={e => host.controls!.open(e.currentTarget)}>AgentNet controls</Button>}
          {host.gallery && <SkinGallery gallery={host.gallery} onInstalled={pick} onUse={pick} />}
          {host.manageLocalSkins && <ImportSkins host={host} />}
        </section>
      </div>
      <SwitchSkin skin={target} onClose={() => setTarget(null)} />
    </>
  );
}

// ImportSkins mounts the host's own package manager: it checks and stores
// a skin package in this browser. Choosing it afterwards goes through the
// host's trust step.
function ImportSkins({ host }: { host: Host }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const root = ref.current;
    if (!root || !host.manageLocalSkins) return;
    return host.manageLocalSkins(root);
  }, [host]);
  return (
    <Card className="mt-3 p-4">
      <div ref={ref} className={"space-y-2 text-[15px] [&_h3]:font-semibold [&_h3]:text-ink [&_p]:text-text-2 [&_p]:text-[14px] [&_[role=status]]:font-semibold [&_[role=status]]:text-ink "
        + "[&_.pickers]:flex [&_.pickers]:flex-wrap [&_.pickers]:gap-2 "
        + "[&_label]:flex [&_label]:min-h-11 [&_label]:w-fit [&_label]:cursor-pointer [&_label]:items-center [&_label]:gap-2 [&_label]:rounded-full [&_label]:stroke [&_label]:bg-surface [&_label]:px-4 [&_label]:font-semibold [&_label]:shadow-pop-sm [&_label]:hover:bg-sunken "
        + "[&_input[type=file]]:sr-only [&_label:has(:focus-visible)]:[outline:3px_solid_var(--an-agent-ink)] [&_label:has(:focus-visible)]:outline-offset-2 "
        + "[&_.item]:flex [&_.item]:flex-wrap [&_.item]:items-center [&_.item]:gap-x-2 [&_.item]:rounded-xl [&_.item]:bg-sunken [&_.item]:px-3 [&_.item]:py-1 "
        + "[&_.item_strong]:text-ink [&_.item_span]:text-muted [&_.item_span]:text-[14px] "
        + "[&_button]:ml-auto [&_button]:min-h-11 [&_button]:rounded-full [&_button]:px-3 [&_button]:font-semibold [&_button]:text-danger [&_button]:hover:bg-danger-bg"} />
    </Card>
  );
}

function SwitchSkin({ skin, onClose }: { skin: SkinEntry | null; onClose: () => void }) {
  const store = useApp();
  const drafts = Object.values(store.get().drafts);
  const files = drafts.some((d) => d.files && d.files.length);
  const text = store.hasUnsent();
  // The host refuses a skin this release cannot run (it needs a newer AgentNet).
  const go = () => {
    if (!skin) return;
    try { store.host.selectSkin(skin.id); }
    catch (e) { store.toast(errorText(e), "error"); onClose(); }
  };
  const trusted = !!skin && !!skin.builtin;
  return (
    <Sheet open={!!skin} onOpenChange={(open) => { if (!open) onClose(); }} title={skin ? "Use " + skin.name + "?" : ""}
      footer={<div className="flex flex-col gap-2 sm:flex-row-reverse"><Button variant="act" className="sm:flex-1" disabled={files} onClick={go}>Use {skin?.name}</Button><Button variant="outline" className="sm:flex-1" onClick={onClose}>Stay in {brand.name}</Button></div>}>
      {skin && (
        <div className="space-y-3">
          <p>AgentNet reloads with {skin.name}. {trusted ? "Switch skins anytime in Settings → Appearance." : "Open AgentNet controls to switch back to Comic."}</p>
          {files ? <p className="font-semibold text-danger">Files are waiting in a message you haven’t sent. Send or remove them first: they can’t survive the reload.</p>
            : text ? <p>Your unsent text stays saved here for when you come back.</p> : null}
          {!trusted && <Hint>It can read your chats and act as you, including sending messages and approving work. You’ll be asked to trust it first.</Hint>}
        </div>
      )}
    </Sheet>
  );
}
