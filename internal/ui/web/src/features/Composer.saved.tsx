// What was already written, while its conversation is still opening or cannot
// open. It is shown to read, copy and save, not to edit: the composer needs
// the loaded chat to know its topic, its agents and whether it may be written
// in. Whether storage took it is said by the store, not promised here.
import { IconPaperclip } from "@tabler/icons-react";
import { useApp } from "../context";
import { useStore } from "../store";
import { useLeaving } from "../ui/Motion";
import { decode } from "./Composer.mentions";
import { mediaWords } from "./media-text.mjs";
import { save } from "./Message.files";

function saveFile(file: File, name: string, into: HTMLElement) {
  const url = URL.createObjectURL(file);
  save(url, name, into);
  setTimeout(() => URL.revokeObjectURL(url), 60_000); // the browser reads it after the click
}

export function SavedDraft({ conv }: { conv: string }) {
  const draft = useStore(useApp(), s => s.drafts[conv]);
  const text = draft ? mediaWords(decode(draft.text).text) : "", files = draft?.files || [];
  // Once the chat is here its composer has it: never both, not even while this fades.
  if (useLeaving() || !text && !files.length) return null;
  return (
    // At most two fifths of the pane, however long: the way back and the retry stay on screen.
    <section aria-label="Your draft" className="flex max-h-[40%] shrink-0 flex-col border-t-[1.5px] border-outline bg-surface py-3">
      <p className="shrink-0 px-4 text-[14px] font-semibold text-text-2 lg:px-6">Your draft</p>
      <div role="group" aria-label="Draft text and files" tabIndex={0} className="min-h-0 overflow-y-auto px-4 outline-none focus-visible:outline-3 focus-visible:-outline-offset-3 focus-visible:outline-agent-ink lg:px-6">
        {text && <p className="mt-1 select-text whitespace-pre-wrap text-[16px] wrap-anywhere lg:text-[15px]">{text}</p>}
        {files.length > 0 && <ul>
          {files.map(f => <li key={f.key}>
            {f.nativeReading || f.nativeError || !f.file?.size
              ? <span className="block py-2 wrap-anywhere">{f.name} · {f.nativeReading ? "Adding file…" : "File unavailable"}</span>
              : <button type="button" title={"Save " + f.name} onClick={e => saveFile(f.file, f.name, e.currentTarget.parentElement!)}
                  className="-mx-2 flex min-h-11 max-w-full items-center gap-1.5 rounded-xl px-2 text-left text-[14px] font-semibold text-text-2 hover:bg-sunken hover:text-ink">
                  <IconPaperclip size={16} className="shrink-0" aria-hidden="true" /><span className="sr-only">Save </span><span className="truncate">{f.name}</span>
                </button>}
          </li>)}
        </ul>}
      </div>
    </section>
  );
}
