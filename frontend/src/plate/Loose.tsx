import { memo, useLayoutEffect, useMemo, useRef } from "react";
import { looseFrom, loosePicture } from "./render";

/** Room between an ingredient and anything there is to read or press, with the drift counted in. */
const ROOM = 12;

interface Box {
  left: number;
  right: number;
  top: number;
  bottom: number;
  /** A plate or a round button: its corners are free. */
  round?: boolean;
}

/** How far a point is from a box, or from the circle in it. */
const away = (x: number, y: number, b: Box) =>
  b.round
    ? Math.hypot(x - (b.left + b.right) / 2, y - (b.top + b.bottom) / 2) - (b.right - b.left) / 2
    : Math.hypot(x - Math.min(Math.max(x, b.left), b.right), y - Math.min(Math.max(y, b.top), b.bottom));

/** Where there is something to read, press or look at. */
function taken(page: Element): Box[] {
  const boxes: Box[] = [];
  const words = document.createTreeWalker(page, NodeFilter.SHOW_TEXT);
  const range = document.createRange();
  while (words.nextNode()) {
    const node = words.currentNode as Text;
    if (!node.data.trim() || node.parentElement!.closest(".hidden, .art, .loose, option")) continue;
    range.selectNodeContents(node);
    boxes.push(...range.getClientRects());
  }
  for (const e of page.querySelectorAll("a, button, input, textarea, select, label, .plate, .photo, .notice")) {
    const { left, right, top, bottom } = e.getBoundingClientRect();
    boxes.push({ left, right, top, bottom, round: e.matches(".plate:not(.painted)") || getComputedStyle(e).borderRadius === "50%" });
  }
  return boxes.filter((b) => b.right > b.left && b.bottom > b.top);
}

/** Ingredients that would touch something, or each other, step aside: with a long name, a small screen or large text there is less room for them. */
function giveWay(box: HTMLElement) {
  const boxes = taken(document.getElementById("root")!);
  const pieces = [...box.children] as HTMLElement[];
  const lying: { x: number; y: number; reach: number }[] = [];
  const hidden = pieces.map((piece) => {
    const { left, right, top, bottom, width } = piece.getBoundingClientRect();
    if (width === 0) return true;
    // Its middle stays put however it is turned.
    const [x, y, reach] = [(left + right) / 2, (top + bottom) / 2, piece.offsetWidth / 2 + ROOM];
    const touches = boxes.some((b) => away(x, y, b) < reach);
    if (touches || lying.some((other) => Math.hypot(x - other.x, y - other.y) < reach + other.reach)) return true;
    lying.push({ x, y, reach });
    return false;
  });
  pieces.forEach((piece, i) => piece.toggleAttribute("data-shown", !hidden[i]));
}

/**
 * Loose cartoon ingredients in the open parts of a page. The styles say where
 * they lie; the ones that would touch text, a button or a plate are left out.
 * They sway a little, but not for people who ask for less motion. Decorative.
 */
export const Loose = memo(function Loose({ foods, places = 8 }: { foods: string[]; places?: number }) {
  const box = useRef<HTMLDivElement>(null);
  const names = useMemo(() => {
    const found = looseFrom(foods);
    if (found.length === 0) return [];
    // Few ingredients come round again; the herbs and small things repeat best.
    return Array.from({ length: Math.min(places, Math.max(3, found.length * 2)) }, (_, i) => found[i % found.length]);
  }, [foods, places]);

  useLayoutEffect(() => {
    const own = box.current!;
    const page = own.parentElement!;
    let frame = 0;
    const look = () => {
      frame ||= requestAnimationFrame(() => {
        frame = 0;
        giveWay(own);
      });
    };
    const sizes = new ResizeObserver(look);
    sizes.observe(page);
    sizes.observe(document.body);
    // Their size follows the text size, which may change on a page that keeps its own.
    for (const piece of own.children) sizes.observe(piece);
    // Words can change without the page changing size.
    const words = new MutationObserver(look);
    words.observe(page, { childList: true, characterData: true, subtree: true });
    void document.fonts.ready.then(look);
    giveWay(own);
    return () => {
      sizes.disconnect();
      words.disconnect();
      cancelAnimationFrame(frame);
    };
  }, [names]);

  return (
    <div className="loose" ref={box} aria-hidden="true">
      {names.map((name, i) => (
        <span key={i} data-place={i + 1}>
          <img src={loosePicture(name)} alt="" draggable={false} />
        </span>
      ))}
    </div>
  );
});

const BENCH = ["citron", "basilika", "rödlök", "tomat", "champinjon", "morot", "gröna bönor", "vitlök", "paneer", "chili", "broccoli", "ägg", "salladslök", "aubergine", "dill", "avokado", "nudlar"];

/** A row of ingredients that ends a page. It has its own room, and holds as many as fit beside each other. */
export const Bench = memo(function Bench({ from = 0 }: { from?: number }) {
  return (
    <div className="bench" aria-hidden="true">
      {looseFrom([...BENCH.slice(from), ...BENCH.slice(0, from)]).map((name) => (
        <img key={name} src={loosePicture(name)} alt="" draggable={false} />
      ))}
    </div>
  );
});
