// Per-chat, in input order (skins 9d9bab5, Telegram Web A f67a408).
// Acknowledged host writes update the confirmed value. A newer tap stays
// visible above it. Nothing here grants OS notification permission.
import type { Api } from "./api";
import type { State, Toast } from "./store.types";

type Deps = {
  alive: () => boolean; get: () => State; set: (patch: Partial<State>) => void; api: () => Api;
  reconcile: () => void; toast: (text: string, tone?: Toast["tone"]) => void; errorText: (e: unknown) => string;
};

export function chatMutes(d: Deps) {
  const busy = new Set<string>();
  const run = async (conv: string) => {
    busy.add(conv);
    try {
      while (d.alive()) {
        const want = d.get().muteChanges[conv];
        if (!want) return;
        let failed = "";
        try { await d.api().notify("mute", { conv, muted: want.muted }); }
        catch (e) { failed = d.errorText(e) || "Request failed"; }
        if (!d.alive()) return;
        const { overview, muteChanges } = d.get();
        const latest = muteChanges[conv];
        const settled = latest === want || !failed && latest?.muted === want.muted;
        const patch: Partial<State> = {};
        if (!failed && overview?.notify) {
          const mutes = (overview.notify.mutes || []).filter(id => id !== conv);
          if (want.muted) mutes.push(conv);
          patch.overview = { ...overview, notify: { ...overview.notify, mutes } };
        }
        if (settled) {
          patch.muteChanges = { ...muteChanges };
          delete patch.muteChanges[conv];
        }
        d.set(patch);
        if (!settled) continue; // even a lost first response must not discard the next choice
        if (!failed) d.toast(want.muted ? "This chat won’t notify you" : "Notifications on for this chat", "ok");
        else if (failed !== "stale or disconnected workspace")
          d.toast((want.muted ? "Could not mute this chat: " : "Could not turn notifications on for this chat: ") + failed, "error");
        d.reconcile();
        return;
      }
    } finally { busy.delete(conv); }
  };
  return {
    set(conv: string, muted: boolean) {
      if (!d.alive() || d.get().muteChanges[conv]?.muted === muted) return;
      d.set({ muteChanges: { ...d.get().muteChanges, [conv]: { muted } } });
      if (!busy.has(conv)) void run(conv);
    },
  };
}
