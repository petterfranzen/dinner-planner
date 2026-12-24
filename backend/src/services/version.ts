import crypto from "node:crypto";
import type { MealPlanEntryRow, RecipeWithIngredients } from "../types.js";

// A version is a hash of what is stored, not a counter: nothing to keep in step,
// and it is right even after the previous release, which knows no versions, has
// written to the database.

const hashOf = (content: unknown[]) =>
  crypto.createHash("sha256").update(JSON.stringify(content)).digest("base64url").slice(0, 22);

/** The same for two recipes exactly when a person would call them the same. */
export function recipeVersion(recipe: Omit<RecipeWithIngredients, "version" | "photo">): string {
  return hashOf([
    recipe.title,
    recipe.servings,
    recipe.instructions,
    recipe.source_url,
    recipe.ingredients.map((ing) => [ing.raw_text, ing.quantity, ing.unit, ing.name]),
  ]);
}

export function entryVersion(entry: MealPlanEntryRow): string {
  return hashOf([entry.recipe_id, entry.servings_override, entry.note]);
}

/**
 * True when a client says which version it was looking at, and that is no longer
 * the one stored (null: nothing is). A client that says nothing overwrites.
 */
export function isStale(seen: unknown, current: string | null): boolean {
  return seen !== undefined && seen !== current;
}
