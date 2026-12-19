// A chat's mute changes on screen at input (skins 9d9bab5; Telegram Web A
// f67a408's local change -> request -> reconcile). One request per chat at a
// time, in input order: when it answers, the latest choice is sent only if it
// differs from what was confirmed. The server's list wins once nothing is
// pending; a refusal restores it and says why. Presentation only: the
// canonical mute list and notification permission stay the host's.
import type { Api } from "./api";
import type { State, Toast } from "./store.types";

type Deps = {
  alive: () => boolean; get: () => State; set: (patch: Partial<State>) => void; api: () => Api;
  refetch: () => Promise<void>; toast: (text: string, tone?: Toast["tone"]) => void; errorText: (e: unknown) => string;
};

export function chatMutes(d: Deps) {
  const work = new Map<string, Promise<void>>();
  const drop = (conv: string, want?: { muted: boolean }) => {
    const changes = d.get().muteChanges;
    if (!d.alive() || !changes[conv] || want && changes[conv] !== want) return;
    const muteChanges = { ...changes }; delete muteChanges[conv]; d.set({ muteChanges });
  };
  const run = async (conv: string) => {
    let confirmed = !!d.get().overview?.notify?.mutes?.includes(conv);
    try {
      for (;;) {
        const want = d.get().muteChanges[conv];
        if (!d.alive() || !want) return;
        if (want.muted !== confirmed) {
          try { await d.api().notify("mute", { conv, muted: want.muted }); }
          catch (e) {
            drop(conv);
            if (d.alive() && d.errorText(e) !== "stale or disconnected workspace")
              d.toast((want.muted ? "Could not mute this chat: " : "Could not turn notifications on for this chat: ") + d.errorText(e), "error");
            return;
          }
          confirmed = want.muted;
          if (!d.alive()) return;
          if (d.get().muteChanges[conv] !== want) continue; // chosen again meanwhile
          d.toast(want.muted ? "This chat won’t notify you" : "Notifications on for this chat", "ok");
        }
        await d.refetch();
        if (d.alive() && d.get().muteChanges[conv] !== want) continue;
        drop(conv, want);
        return;
      }
    } finally { work.delete(conv); }
  };
  return {
    set(conv: string, muted: boolean) {
      if (!d.alive()) return;
      d.set({ muteChanges: { ...d.get().muteChanges, [conv]: { muted } } });
      if (!work.has(conv)) work.set(conv, run(conv)); // a running request sends the latest choice next
    },
    dispose() { work.clear(); },
  };
}
