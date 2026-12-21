import { useSyncExternalStore } from "react";
import type { Store } from "./store";

// The same action can appear on several screens or remount during a write.
// Own the pending state per workspace and check the live key on every press.
export function pendingWrites<T extends string>() {
  type Active = Readonly<Record<string, T>>;
  function create() {
    let active: Active = {};
    const listeners = new Set<() => void>();
    const subscribe = (f: () => void) => {
      listeners.add(f);
      return () => { listeners.delete(f); };
    };
    const set = (next: Active) => {
      active = next;
      for (const f of listeners) f();
    };
    const run = async <R>(key: string, value: T, work: () => Promise<R>) => {
      if (active[key]) return;
      set({ ...active, [key]: value });
      try { return await work(); }
      finally {
        const { [key]: _, ...rest } = active;
        set(rest);
      }
    };
    return { subscribe, run, get: () => active };
  }
  const stores = new WeakMap<Store, ReturnType<typeof create>>();
  return function useWrites<R>(store: Store, select: (active: Active) => R) {
    let writes = stores.get(store);
    if (!writes) stores.set(store, writes = create());
    const { subscribe, run, get } = writes;
    const saving = useSyncExternalStore(subscribe, () => select(get()));
    return { saving, run };
  };
}
