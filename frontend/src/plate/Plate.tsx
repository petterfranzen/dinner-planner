import { memo } from "react";
import { usePhoto } from "../lib/photos";
import { plateFor, type Dish } from "./render";

export type { Dish } from "./render";
export { plateFor } from "./render";

/** One of three strokes of paint, always the same one for a dish. */
const strokeOf = (title: string) => (title.length % 3) + 1;

/**
 * The dish on its plate, on a wash of its own colour: drawn from the recipe, or
 * the person's own photo served on the same china. Decorative: the dish's name
 * is always written next to it.
 */
export const DishArt = memo(function DishArt({ dish, photoOf, className, wash = true }: { dish: Dish; photoOf?: number | null; className?: string; wash?: boolean }) {
  const photo = usePhoto(photoOf ? String(photoOf) : null);
  const plate = plateFor(dish);
  return (
    <span className={`art ${className ?? ""}`} data-ground={plate.ground} aria-hidden="true">
      {wash && <span className="wash" data-stroke={strokeOf(dish.title)} />}
      <img className="plate" src={photo ? plate.bare : plate.src} alt="" draggable={false} />
      {photo && <img className="photo" src={photo} alt="" draggable={false} />}
      {plate.initial && !photo && <span className="initial">{plate.initial}</span>}
    </span>
  );
});
