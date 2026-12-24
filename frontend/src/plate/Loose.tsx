import { memo, useEffect, useMemo, useRef } from "react";
import { looseFrom, loosePicture } from "./render";

/**
 * The dish's raw ingredients around its name, at three depths: far ones small
 * and soft, near ones large, out of focus and cut by the edge. They drift a
 * little, and move apart when the page scrolls. Still for people who ask for
 * less motion. Decorative.
 */
export const Loose = memo(function Loose({ foods, places = 8 }: { foods: string[]; places?: number }) {
  const box = useRef<HTMLDivElement>(null);
  const names = useMemo(() => {
    const found = looseFrom(foods);
    if (found.length === 0) return [];
    // Few ingredients come round again; the herbs and small things repeat best.
    return Array.from({ length: Math.min(places, Math.max(3, found.length * 2)) }, (_, i) => found[i % found.length]);
  }, [foods, places]);

  useEffect(() => {
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    let frame = 0;
    const move = () => {
      frame ||= requestAnimationFrame(() => {
        frame = 0;
        if (scrollY < 900) box.current?.style.setProperty("--scrolled", `${scrollY}px`);
      });
    };
    addEventListener("scroll", move, { passive: true });
    return () => {
      removeEventListener("scroll", move);
      cancelAnimationFrame(frame);
    };
  }, []);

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
