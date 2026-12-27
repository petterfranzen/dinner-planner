import { memo, useLayoutEffect, useMemo, useRef, useSyncExternalStore, type RefObject } from "react";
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

const root = document.documentElement;
const onTheme = (changed: () => void) => {
  const watch = new MutationObserver(changed);
  watch.observe(root, { attributeFilter: ["data-theme"] });
  return () => watch.disconnect();
};
const useDark = () => useSyncExternalStore(onTheme, () => root.dataset.theme === "dark");

/** Where the page stops being visible: at the menu or the button that lies over its end, or at the edge of the screen. */
const visibleTo = () =>
  Math.min(
    innerHeight,
    ...[...document.querySelectorAll(".top nav, .welcome-foot")].filter((e) => getComputedStyle(e).position !== "static").map((e) => e.getBoundingClientRect().top),
  );

/** Keeps each ingredient out of sight until all of it is above the bottom bar, so that none is met cut in half. */
function useArrival(box: RefObject<HTMLDivElement>, names: unknown) {
  useLayoutEffect(() => {
    let frame = 0;
    const look = () => {
      frame ||= requestAnimationFrame(() => {
        frame = 0;
        const waiting = [...box.current!.children].filter((piece) => !piece.hasAttribute("data-arrived"));
        const end = waiting.length ? visibleTo() : 0;
        const arrived = waiting.filter((piece) => piece.getBoundingClientRect().bottom <= end);
        arrived.forEach((piece) => piece.setAttribute("data-arrived", ""));
      });
    };
    look();
    const sizes = new ResizeObserver(look);
    sizes.observe(document.body);
    addEventListener("scroll", look, { passive: true });
    addEventListener("resize", look);
    return () => {
      sizes.disconnect();
      removeEventListener("scroll", look);
      removeEventListener("resize", look);
      cancelAnimationFrame(frame);
    };
  }, [box, names]);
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

  const dark = useDark();
  useArrival(box, names);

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
          <img src={loosePicture(name, dark)} alt="" draggable={false} />
        </span>
      ))}
    </div>
  );
});

const BENCH = ["citron", "basilika", "rödlök", "tomat", "champinjon", "morot", "gröna bönor", "vitlök", "paneer", "chili", "broccoli", "ägg", "salladslök", "aubergine", "dill", "avokado", "nudlar"];

/**
 * A row of ingredients that ends a page. It has its own room, and holds as many
 * as fit beside each other. With `foods` it shows only those, and nothing when
 * there are too few to make a row: a recipe never ends with food it doesn't use.
 */
export const Bench = memo(function Bench({ from = 0, foods }: { from?: number; foods?: string[] }) {
  const names = looseFrom(foods ?? [...BENCH.slice(from), ...BENCH.slice(0, from)]);
  return foods && names.length < 3 ? null : <Row names={names} />;
});

function Row({ names }: { names: ReturnType<typeof looseFrom> }) {
  const box = useRef<HTMLDivElement>(null);
  const dark = useDark();
  useArrival(box, names.join());
  return (
    <div className="bench" ref={box} aria-hidden="true">
      {names.map((name) => (
        <span key={name}>
          <img src={loosePicture(name, dark)} alt="" draggable={false} />
        </span>
      ))}
    </div>
  );
}
