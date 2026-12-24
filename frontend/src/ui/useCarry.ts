import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";

const SLOP = 8;
const EDGE = 90;

export interface Carry {
  from: number;
  over: number | null;
  x: number;
  y: number;
}

/**
 * Picks a dinner up and puts it down on another day, by touch or mouse. Days
 * are found by their data-day attribute. Every move can also be made from the
 * day's own sheet, which is the way for a keyboard or a screen reader.
 */
export function useCarry(drop: (from: number, to: number) => void) {
  const [carry, setCarry] = useState<Carry | null>(null);
  const start = useRef<{ from: number; x: number; y: number } | null>(null);
  const latest = useRef<Carry | null>(null);
  const dropRef = useRef(drop);
  dropRef.current = drop;
  /** Set right after a drop, so that the click that follows it opens nothing. */
  const justDropped = useRef(false);

  useEffect(() => {
    const dayAt = (x: number, y: number) => {
      const day = document.elementFromPoint(x, y)?.closest<HTMLElement>("[data-day]")?.dataset.day;
      return day === undefined ? null : Number(day);
    };
    const update = (next: Carry | null) => {
      latest.current = next;
      setCarry(next);
    };
    const move = (event: PointerEvent) => {
      const from = start.current;
      if (!from) return;
      if (!latest.current && Math.hypot(event.clientX - from.x, event.clientY - from.y) < SLOP) return;
      event.preventDefault();
      if (event.clientY > innerHeight - EDGE) window.scrollBy(0, 9);
      if (event.clientY < EDGE) window.scrollBy(0, -9);
      update({ from: from.from, over: dayAt(event.clientX, event.clientY), x: event.clientX, y: event.clientY });
    };
    const end = (event: PointerEvent) => {
      const carried = latest.current;
      start.current = null;
      if (!carried) return;
      update(null);
      justDropped.current = true;
      setTimeout(() => (justDropped.current = false), 50);
      if (event.type === "pointerup" && carried.over !== null && carried.over !== carried.from) dropRef.current(carried.from, carried.over);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || !latest.current) return;
      start.current = null;
      update(null);
    };
    window.addEventListener("pointermove", move, { passive: false });
    window.addEventListener("pointerup", end);
    window.addEventListener("pointercancel", end);
    window.addEventListener("keydown", escape);
    return () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", end);
      window.removeEventListener("pointercancel", end);
      window.removeEventListener("keydown", escape);
    };
  }, []);

  /** On the handle: any pointer. On the dish itself: a mouse only, so a finger can still scroll. */
  const lift = (from: number, mouseOnly = false) => ({
    onPointerDown: (event: ReactPointerEvent) => {
      if (event.button !== 0 || (mouseOnly && event.pointerType !== "mouse")) return;
      if (event.pointerType !== "mouse") (event.target as Element).releasePointerCapture?.(event.pointerId);
      start.current = { from, x: event.clientX, y: event.clientY };
    },
  });
  return { carry, lift, justDropped };
}
