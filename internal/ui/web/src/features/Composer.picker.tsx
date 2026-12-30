// The @ picker: people and agents in this conversation, as a listbox the
// text field drives (arrows move, Enter or Tab picks, Escape closes). It
// floats above the composer or sits inside the edit bubble, keeping text focus.
import { createContext, useEffect, useRef, type Dispatch, type SetStateAction } from "react";
import { AgentAvatar, PersonAvatar } from "../ui/Avatar";
import { Tag } from "../ui/Tag";
import type { Candidate } from "./Composer.mentions";
import { keep } from "./Composer.parts";

// Each conversation owns its editors. Closing one must not re-enable the
// bottom @ button while another message in the same pane is still being edited.
export const EditCount = createContext<Dispatch<SetStateAction<number>> | null>(null);

export const optionId = (list: string, i: number) => list + "-o" + i;

export function MentionList({ id, items, active, query, onPick, onHover, editing }: {
  id: string; items: Candidate[]; active: number; query: string; editing?: boolean;
  onPick: (c: Candidate) => void; onHover: (i: number) => void;
}) {
  const box = useRef<HTMLUListElement>(null);
  useEffect(() => {
    box.current?.querySelector("[data-active]")?.scrollIntoView({ block: "nearest" });
  }, [active]);
  return (
    <div onMouseDown={editing ? keep : undefined}
      className={"overflow-hidden rounded-2xl bg-surface stroke shadow-pop fade-in " + (editing ? "text-ink" : "absolute inset-x-2 bottom-full z-20 mb-2 lg:inset-x-6 lg:max-w-md")}>
      <p className="px-4 pt-3 pb-1 text-[14px] font-semibold text-muted" id={id + "-label"}>
        {items.length ? "Mention someone here" : query ? "No one here matches “" + query + "”" : "No one else is here yet"}
      </p>
      {items.length > 0 && (
        <ul ref={box} id={id} role="listbox" aria-labelledby={id + "-label"} className={"overflow-y-auto px-1.5 pb-1.5 " + (editing ? "max-h-[min(12rem,28dvh)]" : "max-h-72")}>
          {items.map((c, i) => (
            <li key={c.key} id={optionId(id, i)} role="option" aria-selected={i === active} data-active={i === active ? "" : undefined}
              onMouseDown={(e) => e.preventDefault()} onClick={() => onPick(c)} onMouseMove={() => i !== active && onHover(i)}
              className="flex min-h-13 cursor-pointer items-center gap-3 rounded-xl px-2.5 py-1.5 data-[active]:bg-sunken">
              {c.kind === "agent" ? <AgentAvatar seed={c.seed} size={32} device={c.device} /> : <PersonAvatar name={c.name} seed={c.seed} size={32} guest={c.kind === "guest"} />}
              <span className="min-w-0 flex-1">
                <span className="flex items-center gap-1.5">
                  <span className="truncate font-semibold">{c.name}</span>
                  {c.kind === "guest" && <Tag tone="guest">Guest</Tag>}
                </span>
                <span className="block truncate text-[14px] text-muted">{c.sub}</span>
              </span>
              {c.kind === "agent" && <span className="shrink-0 rounded-full bg-agent px-2.5 py-1 text-[14px] font-semibold text-agent-ink">{editing ? "Link" : "Ask"}</span>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
