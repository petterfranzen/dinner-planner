import { memo } from "react";
import { plateFor, type Dish } from "./render";

export type { Dish } from "./render";
export { plateFor } from "./render";

/** One of three strokes of paint, always the same one for a dish. */
const strokeOf = (title: string) => (title.length % 3) + 1;

/**
 * The dish on its plate, on a wash of its own colour. Decorative: the dish's
 * name is always written next to it.
 */
export const DishArt = memo(function DishArt({ dish, className }: { dish: Dish; className?: string }) {
  const plate = plateFor(dish);
  return (
    <span className={`art ${className ?? ""}`} data-ground={plate.ground} aria-hidden="true">
      <span className="wash" data-stroke={strokeOf(dish.title)} />
      <img className="plate" src={plate.src} alt="" draggable={false} />
      {plate.initial && (
        <span className="initial">
          <span>{plate.initial}</span>
        </span>
      )}
    </span>
  );
});
