import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type MouseEvent, type ReactNode, type RefObject } from "react";
import { Dialog } from "@base-ui/react/dialog";
import { Menu } from "@base-ui/react/menu";
import { IconChevronRight } from "@tabler/icons-react";
import { useModal, usePortal } from "../owned";
import { Button } from "../ui/Button";
import { coarse } from "./Composer.focus";
import type { Span } from "./Composer.mentions";
import { fieldSelection, formats, formatText, type Format, type Selection } from "./TextFormatting.model";

const mac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
const popup = "min-w-44 max-h-[var(--available-height)] overflow-y-auto rounded-xl bg-surface p-1 text-ink outline-none stroke shadow-pop";
const item = "flex min-h-9 cursor-pointer items-center justify-between gap-4 rounded-lg px-2.5 text-sm outline-none select-none data-[highlighted]:bg-sunken lg:min-h-8";

type LinkSelection = { scope: string; text: string; selection: Selection };

export function useTextFormatting(
  field: RefObject<HTMLTextAreaElement | null>, scope: string, text: string, refs: Span[],
  write: (value: string, refs: Span[]) => void, browser: boolean,
  // problem: tell the person what could not be done (the clipboard was refused).
  problem?: (text: string) => void,
) {
  const trigger = useId();
  const [hasSelection, setHasSelection] = useState(false);
  // edit: the right-click menu of a message field (MEL-925) with Undo, Redo,
  // Cut, Copy, Paste and Select all; range: the field's selection when it opened.
  const [menu, setMenu] = useState<{ anchor?: { getBoundingClientRect(): DOMRect }; edit?: boolean; range?: [number, number] } | null>(null);
  const [link, setLink] = useState<LinkSelection | null>(null);
  const [url, setURL] = useState("");
  const restore = useRef<{ text: string; selection: Selection } | null>(null);
  const portal = usePortal();
  const modal = useModal(!!link);
  const touch = coarse();
  // generation: a clipboard answer that arrives after the field moved on
  // (another chat or topic in the same textarea) changes nothing.
  const generation = useRef(0);
  useEffect(() => { generation.current++; setLink(null); setMenu(null); setHasSelection(false); restore.current = null; }, [scope]);
  useEffect(() => {
    const element = field.current;
    if (!element) return;
    // Chromium's native textarea selection events can stay inside the
    // skin's shadow root, outside React's delegated selection listener.
    const read = () => setHasSelection(!!fieldSelection(element));
    element.addEventListener("select", read);
    element.addEventListener("selectionchange", read);
    return () => {
      element.removeEventListener("select", read);
      element.removeEventListener("selectionchange", read);
    };
  }, [field, scope]);

  useLayoutEffect(() => {
    const change = restore.current;
    if (change?.text !== text || !field.current) return;
    restore.current = null;
    const {from, to, direction} = change.selection;
    field.current.setSelectionRange(from, to, direction);
  }, [text, field]);

  function select(element: HTMLTextAreaElement) {
    setHasSelection(!!fieldSelection(element));
  }

  function commit(style: Format, selection: Selection, href = "") {
    const change = formatText(text, refs, selection, style, href);
    if (!change) return false;
    restore.current = { text: change.value, selection: change.selection };
    write(change.value, change.refs);
    return true;
  }

  function run(style: Format) {
    const element = field.current;
    const selection = element && fieldSelection(element);
    if (!selection || !element || element.value !== text) return;
    if (style === "link") {
      setURL("");
      setLink({ scope, text, selection });
    } else {
      commit(style, selection);
      element.focus(touch ? undefined : { preventScroll: true });
    }
  }

  function key(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (!(event.ctrlKey || event.metaKey) || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229 || !fieldSelection(event.currentTarget)) return false;
    const format = formats.find(action => action.key === event.code && (event.altKey
      ? "browserShortcut" in action && event.ctrlKey && !event.shiftKey && !event.getModifierState("AltGraph")
      : action.shortcut.startsWith("Shift+") === event.shiftKey));
    if (!format) return false;
    event.preventDefault();
    event.stopPropagation();
    run(format.id);
    return true;
  }

  function items() {
    return formats.map(format => {
      const primary = (mac ? "⌘" : "Ctrl+") + format.shortcut;
      const alternate = "browserShortcut" in format ? "Ctrl+Alt+" + format.browserShortcut : "";
      return <Menu.Item key={format.id} className={item} onClick={() => run(format.id)}
        title={alternate ? primary + " / " + alternate : undefined}>
        {format.label}
        {!touch && <span className="text-[14px] text-muted" aria-hidden="true">{browser && alternate ? alternate : primary}</span>}
      </Menu.Item>;
    });
  }

  function context(event: MouseEvent, disabled: boolean, clipboard: boolean) {
    const element = field.current;
    // A touch screen keeps its own long-press menu; Shift+right-click the browser's.
    const edit = clipboard && !touch;
    if (disabled || event.shiftKey || !element || event.target !== element || !edit && !fieldSelection(element)) return;
    event.preventDefault();
    event.stopPropagation();
    const { left, top } = element.getBoundingClientRect();
    const x = event.clientX || left, y = event.clientY || top;
    setMenu({ anchor: { getBoundingClientRect: () => new DOMRect(x, y, 0, 0) }, edit, range: [element.selectionStart, element.selectionEnd] });
  }

  // Each command acts on the field as the person left it, through the
  // browser's own editing (execCommand), so the field's input handling,
  // mention references and undo history stay as with typing.
  function editCommand(what: "undo" | "redo" | "cut" | "copy" | "paste" | "selectAll") {
    const element = field.current, range = menu?.range;
    if (!element) return;
    element.focus({ preventScroll: true });
    if (range) element.setSelectionRange(range[0], range[1]);
    const picked = element.value.slice(element.selectionStart, element.selectionEnd);
    const exec = (command: string, value?: string) => { try { return document.execCommand(command, false, value); } catch { return false; } };
    if (what === "selectAll") { element.select(); setHasSelection(!!element.value); return; }
    if (what === "undo" || what === "redo") { exec(what); return; }
    // The field as the command found it: an answer from the clipboard acts
    // only on that same field, still shown, with the same text and selection.
    const token = generation.current, before = element.value, from = element.selectionStart, to = element.selectionEnd;
    const focused = () => {
      const root = element.getRootNode?.();
      const active = root && "activeElement" in root ? (root as Document | ShadowRoot).activeElement : document.activeElement;
      return active === element;
    };
    const unchanged = () =>
      element.isConnected &&
      field.current === element &&
      generation.current === token &&
      element.value === before &&
      element.selectionStart === from &&
      element.selectionEnd === to;
    const refused = "Couldn’t access the clipboard here. Use " + (mac ? "⌘" : "Ctrl+");
    if (what === "paste") {
      const read = navigator.clipboard?.readText?.();
      if (!read) { if (!focused() || !exec("paste")) problem?.(refused + "V to paste."); return; }
      void read.then(text => {
        if (!unchanged()) { problem?.("The text changed before the clipboard answered. Paste again."); return; }
        element.focus({ preventScroll: true });
        element.setSelectionRange(from, to);
        if (text) exec("insertText", text);
      }, () => {
        // Reading was refused: the browser's own paste, if it allows one here
        // and this exact field still holds focus.
        if (!unchanged() || !focused() || !exec("paste")) problem?.(refused + "V to paste.");
      });
      return;
    }
    if (!picked) return;
    // Only fall back to execCommand("copy") while this exact field is still
    // active: if focus moved elsewhere while writeText was pending, exec("copy")
    // would copy another field's selection and a Cut would then delete ours.
    const fallbackCopy = () => unchanged() && focused() && element.value.slice(from, to) === picked && exec("copy");
    const copied = navigator.clipboard?.writeText ? navigator.clipboard.writeText(picked).then(() => true, fallbackCopy) : Promise.resolve(fallbackCopy());
    void copied.then(ok => {
      if (!ok) { problem?.(refused + (what === "cut" ? "X to cut." : "C to copy.")); return; }
      if (what !== "cut") return;
      // Never remove what was not copied, nor text that changed meanwhile.
      if (!unchanged() || element.value.slice(from, to) !== picked) return;
      element.focus({ preventScroll: true });
      element.setSelectionRange(from, to);
      exec("delete");
    });
  }

  function editItems() {
    const range = menu?.range, picked = !!range && range[1] > range[0];
    const canPaste = typeof navigator !== "undefined" && !!navigator.clipboard?.readText;
    const key = (k: string) => <span className="text-[14px] text-muted" aria-hidden="true">{(mac ? "⌘" : "Ctrl+") + k}</span>;
    return <>
      <Menu.Item className={item} onClick={() => editCommand("undo")}>Undo{key("Z")}</Menu.Item>
      <Menu.Item className={item} onClick={() => editCommand("redo")}>Redo{key(mac ? "⇧Z" : "Y")}</Menu.Item>
      <Menu.Separator className="mx-2 my-1 h-px bg-hairline" />
      <Menu.Item className={item} disabled={!picked} onClick={() => editCommand("cut")}>Cut{key("X")}</Menu.Item>
      <Menu.Item className={item} disabled={!picked} onClick={() => editCommand("copy")}>Copy{key("C")}</Menu.Item>
      <Menu.Item className={item} disabled={!canPaste} onClick={() => editCommand("paste")}>Paste{key("V")}</Menu.Item>
      <Menu.Item className={item} onClick={() => editCommand("selectAll")}>Select all{key("A")}</Menu.Item>
    </>;
  }

  // menu: false leaves out the touch "Formatting" button that follows a
  // selection (the composer has its own Aa Formatting toggle and strip).
  // clipboard: a right-click opens the edit menu (MEL-925) even without a selection.
  function controls(children: ReactNode, { disabled = false, className = "", floating = true, menu: selectionButton = true, clipboard = false } = {}) {
    const selected = hasSelection && !disabled;
    const position = "z-50 outline-none";
    const validURL = /^(https?:\/\/|mailto:)[^<>\s]+$/i.test(url);
    return <div className={"relative min-w-0 " + className} onContextMenu={event => context(event, disabled, clipboard)}>
      {children}
      <Menu.Root open={!!menu} triggerId={trigger} modal={false} onOpenChange={open => setMenu(current => open ? current || {} : null)}>
        <Menu.Trigger id={trigger} hidden={!selected || !touch || !selectionButton} onMouseDown={event => event.preventDefault()}
          className={"min-h-11 rounded-full bg-surface px-3 text-sm font-semibold text-ink stroke shadow-pop " +
            (floating ? "absolute right-2 bottom-full z-30 mb-1" : "mt-1")}>Formatting</Menu.Trigger>
        <Menu.Portal container={portal}>
          <Menu.Positioner anchor={menu?.anchor} positionMethod={menu?.anchor ? "fixed" : "absolute"} side={touch ? "top" : "bottom"} align={touch ? "end" : "start"}
            className={position} sideOffset={4} collisionPadding={8}>
            <Menu.Popup className={popup} finalFocus={() => link ? false : field.current}>
              {menu?.edit && editItems()}
              {menu?.edit && menu.range && menu.range[1] > menu.range[0] && <Menu.Separator className="mx-2 my-1 h-px bg-hairline" />}
              {menu?.edit && !(menu.range && menu.range[1] > menu.range[0]) ? null : touch ? items() : <Menu.SubmenuRoot>
                <Menu.SubmenuTrigger className={item} openOnHover={false}>Formatting <IconChevronRight size={15} aria-hidden /></Menu.SubmenuTrigger>
                <Menu.Portal container={portal}>
                  <Menu.Positioner className={position} sideOffset={4} collisionPadding={8}>
                    <Menu.Popup className={popup}>{items()}</Menu.Popup>
                  </Menu.Positioner>
                </Menu.Portal>
              </Menu.SubmenuRoot>}
            </Menu.Popup>
          </Menu.Positioner>
        </Menu.Portal>
      </Menu.Root>
      <Dialog.Root open={!!link} onOpenChange={open => { if (!open) setLink(null); }} modal="trap-focus">
        <Dialog.Portal container={portal}>
          <Dialog.Backdrop className="fixed inset-0 z-50 bg-scrim/40" />
          <Dialog.Popup {...modal} finalFocus={field}
            className="fixed top-1/2 left-1/2 z-50 w-[min(380px,calc(100%-24px))] -translate-1/2 rounded-2xl bg-canvas p-4 text-ink outline-none stroke shadow-pop">
            <Dialog.Title className="mb-2 text-lg font-bold">Add link</Dialog.Title>
            <form onSubmit={event => {
              event.preventDefault();
              event.stopPropagation();
              if (link?.scope === scope && link.text === text && validURL && commit("link", link.selection, url)) setLink(null);
            }}>
              <input aria-label="Link URL" value={url} onChange={event => setURL(event.target.value)} autoComplete="off" inputMode="url"
                className="min-h-11 w-full rounded-lg bg-surface px-2 text-[16px] stroke" />
              <div className="mt-3 flex justify-end gap-2">
                <Dialog.Close render={<Button variant="ghost">Cancel</Button>} />
                <Button type="submit" variant="act" disabled={!validURL}>Apply link</Button>
              </div>
            </form>
          </Dialog.Popup>
        </Dialog.Portal>
      </Dialog.Root>
    </div>;
  }

  // run and selected serve the composer's formatting strip: its buttons act
  // only on a selection, like the menu, and say so while there is none.
  return { select, key, controls, run, selected: hasSelection };
}
