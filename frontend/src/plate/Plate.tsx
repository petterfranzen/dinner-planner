import { memo, useState } from "react";
import { Icon } from "../ui/Icon";
import { plateFor, type Dish } from "./render";

export type { Dish } from "./render";
export { plateFor } from "./render";

/** One of three strokes of paint, always the same one for a dish. */
const strokeOf = (title: string) => (title.length % 3) + 1;

/**
 * The dish on a wash of its own colour: painted from its photo when it has one,
 * otherwise an empty plate, with a camera when it is waiting for a photo.
 * Decorative: the dish's name is always written next to it.
 */
export const DishArt = memo(function DishArt({ dish, className }: { dish: Dish; className?: string }) {
  const plate = plateFor(dish);
  // Without a connection a picture may not be there.
  const [broken, setBroken] = useState<string[]>([]);
  const photo = [dish.photo?.painted, dish.photo?.original].find((src) => src && !broken.includes(src));
  return (
    <span className={`art ${className ?? ""}`} data-ground={plate.ground} aria-hidden="true">
      <span className="wash" data-stroke={strokeOf(dish.title)} />
      {photo ? (
        <img className="plate painted" src={photo} alt="" draggable={false} loading="lazy" decoding="async" onError={() => setBroken((before) => [...before, photo])} />
      ) : (
        <img className="plate" src={plate.src} alt="" draggable={false} />
      )}
      {!photo && (
        <span className="initial">
          {dish.photo === null ? <Icon name="camera" size={24} /> : <span>{plate.initial}</span>}
        </span>
      )}
    </span>
  );
});
