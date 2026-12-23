import { db } from "../db.js";
import { aggregateIngredients } from "./aggregator.js";
import type { PlannedRecipe, RecipeForAggregation } from "./aggregator.js";
import { RECIPE_LIMITS } from "./recipeLimits.js";
import { ROW_BYTES, sentBytes, shortened } from "./textLimits.js";
import type { RecipeIngredientRow, ShoppingListItem } from "../types.js";

export type { PlannedRecipe } from "./aggregator.js";

// A week has 21 slots, so at most 2100 ingredient lines within today's limits.
// Older recipes may hold far more lines, and far longer ones; these bound what
// one list loads.
const MAX_LINES = 5000;
const LINE_COLUMNS = `ri.id, ri.recipe_id, ri.position, ri.quantity, ri.category,
              ${shortened("ri.raw_text", RECIPE_LIMITS.ingredientTextMax)} AS raw_text,
              ${shortened("ri.unit", RECIPE_LIMITS.ingredientUnitMax)} AS unit,
              ${shortened("ri.name", RECIPE_LIMITS.ingredientNameMax)} AS name`;

/** About how large a list of these recipes is, without loading them. */
export function shoppingListBytes(recipes: PlannedRecipe[]): number {
  const ids = [...new Set(recipes.map((r) => r.recipeId))];
  const { bytes } = db
    .prepare(
      `SELECT COALESCE(SUM(${sentBytes("name", RECIPE_LIMITS.ingredientNameMax)}
                           + ${sentBytes("unit", RECIPE_LIMITS.ingredientUnitMax)} + ${ROW_BYTES}), 0) AS bytes
       FROM recipe_ingredient WHERE recipe_id IN (${ids.map(() => "?").join(",")})`,
    )
    .get(...ids) as { bytes: number };
  return bytes;
}

/**
 * Builds the consolidated shopping list for a set of planned recipes.
 *
 * The merging rules (unit conversion, combining, rounding, servings
 * scaling, repeated meals) live in `aggregateIngredients`; this only loads
 * the ingredient rows for the planned recipes and hands them over.
 */
export function buildShoppingList(recipes: PlannedRecipe[]): ShoppingListItem[] {
  if (recipes.length === 0) return [];

  const ids = [...new Set(recipes.map((r) => r.recipeId))];
  const placeholders = ids.map(() => "?").join(",");
  const rows = db
    .prepare(
      `SELECT ${LINE_COLUMNS}, r.servings AS recipe_servings
       FROM recipe_ingredient ri
       JOIN recipe r ON r.id = ri.recipe_id
       WHERE ri.recipe_id IN (${placeholders})
       ORDER BY ri.recipe_id, ri.position
       LIMIT ${MAX_LINES}`,
    )
    .all(...ids) as (RecipeIngredientRow & { recipe_servings: number })[];

  const recipesById = new Map<number, RecipeForAggregation>();
  for (const row of rows) {
    let recipe = recipesById.get(row.recipe_id);
    if (!recipe) {
      recipe = { servings: row.recipe_servings, ingredients: [] };
      recipesById.set(row.recipe_id, recipe);
    }
    recipe.ingredients.push({
      id: row.id,
      recipe_id: row.recipe_id,
      position: row.position,
      raw_text: row.raw_text,
      quantity: row.quantity,
      unit: row.unit,
      name: row.name,
      category: row.category,
    });
  }

  return aggregateIngredients(recipes, recipesById);
}
