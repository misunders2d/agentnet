// What was already written, while its conversation is still opening or cannot
// open. It is shown to read and copy, not to edit: the composer needs the
// loaded chat to know its topic, its agents and whether it may be written in.
import { IconPaperclip } from "@tabler/icons-react";
import { useApp } from "../context";
import { useStore } from "../store";
import { decode } from "./Composer.mentions";

export function SavedDraft({ conv }: { conv: string }) {
  const draft = useStore(useApp(), s => s.drafts[conv]);
  const text = draft ? decode(draft.text).text : "", files = draft?.files || [];
  if (!text && !files.length) return null;
  return (
    <section aria-label="Your saved draft" className="shrink-0 border-t-[1.5px] border-outline bg-surface px-4 py-3 lg:px-6">
      <p className="text-[14px] font-semibold text-text-2">Your draft is saved</p>
      {text && <p tabIndex={0} className="mt-1 max-h-40 select-text overflow-y-auto whitespace-pre-wrap text-[16px] outline-none wrap-anywhere focus-visible:outline-3 focus-visible:outline-agent-ink lg:text-[15px]">{text}</p>}
      {files.length > 0 && <ul className="mt-1 text-[14px] text-text-2">
        {files.map(f => <li key={f.key} className="flex min-w-0 items-center gap-1.5"><IconPaperclip size={15} className="shrink-0" aria-hidden="true" /><span className="truncate select-text">{f.name}</span></li>)}
      </ul>}
    </section>
  );
}
