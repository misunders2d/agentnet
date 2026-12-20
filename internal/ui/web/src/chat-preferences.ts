// One writer per conversation mute or person block. Show the last tap
// immediately and send it after any earlier write (Telegram Web A f67a408,
// skins 9d9bab5). An in-flight host response is never permission evidence.
import type { Api } from "./api";
import type { State, Toast } from "./store.types";

type Deps = {
  alive: () => boolean; get: () => State; set: (patch: Partial<State>) => void; api: () => Api;
  reconcile: () => void; toast: (text: string, tone?: Toast["tone"]) => void; errorText: (e: unknown) => string;
};

export function chatPreferences(d: Deps) {
  async function choose(key: "blockPending" | "muteChanges", id: string, enabled: boolean, name = "") {
    const previous = d.get()[key][id];
    if (!d.alive() || previous?.enabled === enabled) return;
    let want = { enabled };
    d.set({ [key]: { ...d.get()[key], [id]: want } });
    if (previous) return; // The first caller owns this key until it settles.

    const block = key === "blockPending";
    while (d.alive()) {
      let failure = "";
      try {
        if (block) await d.api().setBlocked(id, want.enabled);
        else await d.api().notify("mute", { conv: id, muted: want.enabled });
      } catch (e) { failure = d.errorText(e) || "Request failed"; }
      if (!d.alive()) return;
      const state = d.get(), pending = state[key], latest = pending[id], o = state.overview;
      const patch: Partial<State> = {};
      // A second request can fail. Keep the first confirmed value beneath
      // the newer local choice so recovery never reveals an older snapshot.
      if (!failure && o) {
        const next = ((block ? o.blocked : o.notify?.mutes) || []).filter(v => v !== id);
        if (want.enabled) next.push(id);
        if (block) patch.overview = { ...o, blocked: next };
        else if (o.notify) patch.overview = { ...o, notify: { ...o.notify, mutes: next } };
      }
      if (latest !== want && (failure || latest.enabled !== want.enabled)) {
        if (patch.overview) d.set(patch);
        want = latest;
        continue;
      }
      const rest = { ...pending };
      delete rest[id];
      d.set({ ...patch, [key]: rest });
      if (!failure) {
        d.toast(block ? (want.enabled ? "Blocked " : "Unblocked ") + name
          : want.enabled ? "This chat won’t notify you" : "Notifications on for this chat", "ok");
      } else if (failure !== "stale or disconnected workspace") {
        const what = block ? (want.enabled ? "block " : "unblock ") + name
          : want.enabled ? "mute this chat" : "turn notifications on for this chat";
        d.toast("Could not " + what + ": " + failure, "error");
      }
      d.reconcile();
      return;
    }
  }
  return {
    mute: (conv: string, muted: boolean) => choose("muteChanges", conv, muted),
    block: (person: string, blocked: boolean, name: string) => choose("blockPending", person, blocked, name),
  };
}
