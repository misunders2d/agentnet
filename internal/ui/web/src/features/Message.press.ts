// The touch hold that message rows (the sheet) and message links (their
// Open link / Copy link menu, MEL-895) share: one deadline, one movement
// limit, one cancel, and one guard for the click the opening touch raises
// on release, so a held link never opens.
import { useEffect, useRef, type PointerEvent } from "react";
import { flushSync } from "react-dom";

type Gesture = { x: number; y: number; timer: number; frame: number; moved: boolean; id: number };

/** useLongPress: start(e, open) on a touch's pointerdown; open runs after
 *  200 ms unless the touch moved more than 8 px, ended or was cancelled.
 *  After it runs, that touch's release click is swallowed within root. */
export function useLongPress(root: HTMLElement | null) {
  const g = useRef<Gesture | null>(null);
  const releaseGuard = useRef<(() => void) | null>(null);
  const stop = () => {
    const s = g.current;
    if (!s) return false;
    clearTimeout(s.timer); cancelAnimationFrame(s.frame);
    g.current = null;
    return true;
  };
  useEffect(() => () => { stop(); releaseGuard.current?.(); }, [root]);
  const guardOpeningClick = (id: number) => {
    releaseGuard.current?.();
    if (!root) return;
    let timer: number | undefined;
    const clear = () => {
      window.clearTimeout(timer);
      root.removeEventListener("click", click, true);
      root.removeEventListener("pointerdown", next, true);
      window.removeEventListener("pointerup", up, true);
      window.removeEventListener("pointercancel", cancel, true);
      if (releaseGuard.current === clear) releaseGuard.current = null;
    };
    const click = (e: globalThis.MouseEvent) => {
      const pointer = e as globalThis.PointerEvent;
      if (e.detail === 0 || pointer.pointerType && (pointer.pointerType !== "touch" || pointer.pointerId !== id)) return;
      e.preventDefault(); e.stopImmediatePropagation(); clear();
    };
    // A new primary press is an intentional gesture, even inside the short
    // compatibility-click window. It must never be swallowed by this guard.
    const next = (e: globalThis.PointerEvent) => { if (e.isPrimary) clear(); };
    const up = (e: globalThis.PointerEvent) => { if (e.pointerId === id) timer = window.setTimeout(clear, 400); };
    const cancel = (e: globalThis.PointerEvent) => { if (e.pointerId === id) clear(); };
    root.addEventListener("click", click, true);
    root.addEventListener("pointerdown", next, true);
    // Only the initiating pointer's end is observed outside the owned root;
    // the finger may leave it. Click interception stays in this skin's root.
    window.addEventListener("pointerup", up, true);
    window.addEventListener("pointercancel", cancel, true);
    releaseGuard.current = clear;
  };
  const start = (e: PointerEvent, onLongPress: () => void) => {
    stop();
    const gesture: Gesture = { x: e.clientX, y: e.clientY, timer: 0, frame: 0, moved: false, id: e.pointerId };
    // Match the inspected Telegram Web A message-context gesture. The
    // former 450 ms hold left almost no room in the 500 ms feedback budget.
    const delay = 200;
    const deadline = performance.now() + delay;
    const open = () => {
      if (g.current !== gesture || gesture.moved) return;
      clearTimeout(gesture.timer); cancelAnimationFrame(gesture.frame);
      guardOpeningClick(gesture.id);
      g.current = null;
      navigator.vibrate?.(8);
      flushSync(onLongPress);
    };
    // Browsers may defer timer tasks during touch handling. Use an available
    // animation frame at the same deadline, retaining the timer when frames
    // are held. Both paths recognize this one gesture and cancel each other.
    const frame = () => {
      if (g.current !== gesture || gesture.moved) return;
      if (performance.now() >= deadline) open();
      else gesture.frame = requestAnimationFrame(frame);
    };
    g.current = gesture;
    gesture.timer = window.setTimeout(open, delay);
    gesture.frame = requestAnimationFrame(frame);
  };
  /** move: the touch's offset from where it started, or null when it is not this hold's. */
  const move = (e: PointerEvent) => {
    const s = g.current;
    if (!s || e.pointerId !== s.id) return null;
    const x = e.clientX - s.x, y = e.clientY - s.y;
    if (!s.moved && Math.hypot(x, y) > 8) { s.moved = true; clearTimeout(s.timer); cancelAnimationFrame(s.frame); }
    return { x, y, moved: s.moved };
  };
  // releasing: the opened hold's touch has not finished releasing (its click
  // is still guarded). A menu it opened ignores that release as an outside press.
  return { start, move, stop, active: () => g.current !== null, releasing: () => releaseGuard.current !== null };
}
