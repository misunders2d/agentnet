// What Scheduled, Drafts and Reminders share, so that one narrow column reads
// as one list: the search field, a row's lines and an empty section. The
// search field itself stays in each section, with its own name and handler.
import type { ReactNode } from "react";
import { IconSearch } from "@tabler/icons-react";
import type { T } from "../api";
import { personName } from "../model";
import type { View } from "../store";

export const searchInput = "min-w-0 flex-1 bg-transparent py-2 text-[16px] outline-none placeholder:text-muted lg:text-[15px]";
export function SearchBox({ children }: { children: ReactNode }) {
  return (
    <label className="flex min-h-11 items-center gap-2 rounded-xl bg-surface px-3 stroke focus-within:outline-3 focus-within:outline-offset-2 focus-within:outline-agent-ink">
      <IconSearch size={18} stroke={2.2} className="shrink-0" aria-hidden="true" />{children}
    </label>
  );
}

// A row: its name, up to two lines of the message, then when and with whom.
export const rowTitle = "block truncate text-[15px] font-bold leading-snug";
export const rowText = "line-clamp-2 text-[14.5px] leading-snug wrap-anywhere";
export const rowMeta = "mt-0.5 flex min-w-0 flex-wrap gap-x-2 text-[14px] text-text-2";
export const rowIcon = "grid size-11 shrink-0 place-items-center rounded-full text-text-2 hover:bg-sunken hover:text-ink disabled:opacity-50";
// The history of a section is folded behind one line under its list.
export const foldLine = "inline-flex min-h-11 cursor-pointer select-none items-center gap-1 rounded-full px-3 text-[14px] font-semibold text-text-2 hover:bg-sunken hover:text-ink";

export function Empty({ icon, title, children }: { icon: ReactNode; title: string; children?: ReactNode }) {
  return (
    <div className="px-4 py-8 text-center">
      <span aria-hidden="true" className="mx-auto mb-2 grid size-12 place-items-center rounded-2xl bg-sunken text-text-2">{icon}</span>
      <p className="font-semibold">{title}</p>
      {children && <p className="mt-1 text-[14px] text-text-2">{children}</p>}
    </div>
  );
}

/** chatName: a chat as the chat list names it; "" when this device lists no such chat. */
export function chatName(id: string, overview: T.Overview | null, view?: View): string {
  const room = overview?.dms?.find(d => d.id === id) || (view && typeof view.peer !== "string" ? view as T.DMThread : undefined);
  return !room ? "" : room.kind === "group" ? room.title || "Group" : personName(room.peer);
}
