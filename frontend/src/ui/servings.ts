import { MOST_SERVINGS } from "../lib/text";

/** How many the dinner is planned for, when a recipe is opened from the week: a whole number that can be planned, or the recipe's own. */
export function askedServings(): number | null {
  const asked = Number(new URLSearchParams(location.search).get("for"));
  return Number.isInteger(asked) && asked > 0 && asked <= MOST_SERVINGS ? asked : null;
}
