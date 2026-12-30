// Editing inserts links in the retained text only. Never select an executor,
// change the new-message draft, or submit anything from the picker.
import { useContext, useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type RefObject } from "react";
import { IconAt } from "@tabler/icons-react";
import { candidates, encode, guestAuthor, matches, shift, spanAgentTargets, trigger, type Candidate, type Span } from "./Composer.mentions";
import { EditCount, MentionList, optionId } from "./Composer.picker";
import { IconButton } from "../ui/Button";
import { keep } from "./Composer.parts";
import { isThreadMsg, type AnyMsg, type Ctx } from "./Message.model";

const mac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
type Range = { from: number; to: number; query: string; text: string };

export function useEditMentions(field: RefObject<HTMLTextAreaElement | null>, m: AnyMsg, ctx: Ctx,
  text: string, spans: Span[], write: (encoded: string) => void) {
  const setEditors = useContext(EditCount);
  useLayoutEffect(() => {
    setEditors?.(n => n + 1);
    return () => setEditors?.(n => n - 1);
  }, [setEditors]);

  const id = useId();
  const [range, setRange] = useState<Range | null>(null);
  const [index, setIndex] = useState(0);
  const caret = useRef<number | null>(null);
  useLayoutEffect(() => {
    if (caret.current === null) return;
    field.current?.setSelectionRange(caret.current, caret.current);
    caret.current = null;
  });

  const { dm } = ctx;
  const topic = isThreadMsg(m) ? "" : m.topic || "";
  const eligible = dm && !m.deleted && !dm.frozen && ctx.canReply && dm.role !== "former_member" &&
    (dm.role !== "human_guest" || !!guestAuthor(dm, topic));
  const open = eligible && range?.text === text;
  const offered = open ? matches(candidates(dm, ctx.overview, ctx.names, topic), range.query) : [];
  const active = Math.min(index, offered.length - 1);
  const controls = offered.length ? id : undefined;
  const close = () => setRange(null);
  function show() {
    const ta = field.current;
    if (!ta || !eligible) return;
    const from = ta.selectionStart, to = ta.selectionEnd;
    ta.focus();
    setRange({ from: open && from === to && to === range.to ? range.from : from, to, query: "", text });
    setIndex(0);
  }
  function change(ta: HTMLTextAreaElement, composing: boolean) {
    const value = ta.value, to = ta.selectionStart;
    const typed = eligible && to === ta.selectionEnd ? trigger(value, to) : null;
    setRange(typed ? { from: typed.start, to, query: typed.query, text: value } : null);
    setIndex(0);
    write(encode(value, shift(spans, text, value, composing ? undefined : to).kept));
  }
  function pick(c: Candidate) {
    if (!open || c.kind === "collective") return;
    const { from, to } = range;
    const start = from + (from > 0 && !/\s/.test(text[from - 1]) ? 1 : 0);
    const token = (start > from ? " " : "") + "@" + c.name + " ";
    const value = text.slice(0, from) + token + text.slice(to);
    // Use the exact replaced range, even when two people have identical labels.
    const kept = spans.flatMap(s => s.start >= to ? [{ ...s, start: s.start + token.length - (to - from) }]
      : s.start + s.name.length + 1 <= from ? [s] : []);
    write(encode(value, [...kept, { start, name: c.name, kind: c.kind, id: c.id }]));
    caret.current = from + token.length;
    close();
    field.current?.focus();
  }
  function key(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229) return true;
    if (eligible && e.code === "Digit2" && (e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey) {
      show();
    } else if (!open) return false;
    else if (e.key === "Escape") close();
    else if (offered.length && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
      setIndex((active + (e.key === "ArrowDown" ? 1 : -1) + offered.length) % offered.length);
    } else if (offered.length && (e.key === "Tab" || e.key === "Enter" && !e.ctrlKey && !e.metaKey && !e.shiftKey)) {
      pick(offered[active]);
    } else return false;
    e.preventDefault();
    e.stopPropagation();
    return true;
  }
  return {
    key, change, close,
    select: (ta: HTMLTextAreaElement) => {
      if (range && (ta.selectionStart !== range.from && ta.selectionStart !== range.to || ta.selectionEnd !== range.to)) close();
    },
    aria: { "aria-autocomplete": "list" as const, "aria-controls": controls,
      "aria-activedescendant": controls ? optionId(id, active) : undefined },
    list: open && <MentionList editing id={id} items={offered} active={active} query={range.query} onPick={pick} onHover={setIndex} />,
    button: eligible && <IconButton label="Mention someone in edit" aria-haspopup="listbox" aria-expanded={!!open}
      aria-controls={controls} aria-keyshortcuts={mac ? "Meta+2" : "Control+2"} title={"Mention someone (" + (mac ? "⌘2" : "Ctrl+2") + ")"}
      onMouseDown={keep} onClick={show} className="mr-auto shrink-0">
      <IconAt size={21} stroke={2.2} aria-hidden="true" />
    </IconButton>,
    note: spans.some(s => spanAgentTargets(s).length) && <p role="status" className="text-[14px] text-text-2">
      This mention only links to the agent. It won’t start or rerun work.
    </p>,
  };
}
