import { memo, useState } from "react";
import { plateFor, type Dish } from "./render";

export type { Dish } from "./render";
export { plateFor } from "./render";

/** One of three strokes of paint, always the same one for a dish. */
const strokeOf = (title: string) => (title.length % 3) + 1;

/**
 * The dish on a wash of its own colour: painted from its photo when it has one,
 * otherwise drawn on a plate from its ingredients. Decorative: the dish's
 * name is always written next to it.
 */
export const DishArt = memo(function DishArt({ dish, className }: { dish: Dish; className?: string }) {
  const plate = plateFor(dish);
  // Without a connection it may not be there, and then the drawn one is.
  const [broken, setBroken] = useState<string | null>(null);
  const photo = dish.photo && dish.photo !== broken ? dish.photo : null;
  return (
    <span className={`art ${className ?? ""}`} data-ground={plate.ground} aria-hidden="true">
      <span className="wash" data-stroke={strokeOf(dish.title)} />
      {photo ? (
        <img className="plate painted" src={photo} alt="" draggable={false} loading="lazy" decoding="async" onError={() => setBroken(photo)} />
      ) : (
        <img className="plate" src={plate.src} alt="" draggable={false} />
      )}
      {!photo && plate.initial && (
        <span className="initial">
          <span>{plate.initial}</span>
        </span>
      )}
    </span>
  );
});
