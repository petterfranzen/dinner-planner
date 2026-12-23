import { useState } from "react";
import { saveRecipe, useRecipes } from "../kitchen/recipes";
import { parseLine } from "../lib/ingredients";
import { DishArt, Icon } from "../ui/bits";
import { toast } from "../ui/toast";
import { starterPayload, STARTERS } from "../starters";
import { sizeOf } from "../ui/title";

export const starterDish = (starter: (typeof STARTERS)[number]) => ({
  title: starter.title,
  foods: starter.ingredients.map((line) => parseLine(line).name),
});

/** Our own starter recipes. A tap adds one; the ones already added say so. */
export function StarterShelf() {
  const recipes = useRecipes();
  const [adding, setAdding] = useState<string | null>(null);
  const mine = new Set(recipes?.map((r) => r.title));

  async function add(starter: (typeof STARTERS)[number]) {
    setAdding(starter.title);
    try {
      await saveRecipe(starterPayload(starter), null);
    } catch {
      toast("That recipe wasn't added. Try again.");
    } finally {
      setAdding(null);
    }
  }

  return (
    <ul className="menu starters">
      {STARTERS.map((starter) => {
        const dish = starterDish(starter);
        const added = mine.has(starter.title);
        return (
          <li key={starter.title} data-added={added || undefined}>
            <button disabled={added || adding !== null} onClick={() => add(starter)} aria-label={added ? `${starter.title}, added` : `Add ${starter.title}`}>
              <DishArt dish={dish} />
              <strong lang="sv" data-size={sizeOf(starter.title)}>
                {starter.title}
              </strong>
              <small>{added ? "In your recipes" : adding === starter.title ? "Adding…" : "Tap to add"}</small>
              <span className="tick">
                <Icon name={added ? "check" : "plus"} size={18} />
              </span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}
