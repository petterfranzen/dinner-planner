import { db } from "../db.js";
import { textError } from "./textLimits.js";

/**
 * Ceilings on one recipe's fields. Real recipes are a few KB even when long and
 * detailed, so these sit far above anything a person types or a recipe page
 * carries, while keeping a single recipe - and the JSON body that carries it -
 * small enough that many of them cannot exhaust the backend's memory.
 */
export const RECIPE_LIMITS = {
  titleMax: 300,
  ingredientCountMax: 100,
  ingredientNameMax: 200,
  ingredientTextMax: 500,
  ingredientUnitMax: 50,
  instructionsMax: 20000,
  sourceUrlMax: 2048,
  sourceSiteMax: 255,
} as const;

/** Longest free-text note a meal-plan slot may carry. */
export const NOTE_MAX = 2000;

/** Default total recipe storage one account may keep: 25 MiB of text. */
const STORAGE_BYTES_DEFAULT = 25 * 1024 * 1024;

/** Text one account may store across all its recipes; MAX_STORAGE_BYTES_PER_USER to change. */
export function storageBytesCap(): number {
  const raw = Number(process.env.MAX_STORAGE_BYTES_PER_USER);
  return Number.isFinite(raw) && raw > 0 ? raw : STORAGE_BYTES_DEFAULT;
}

/**
 * The fields of a recipe (typed in or imported) that the size rules cover. The
 * unit is optional because a manual ingredient line need not carry one.
 */
export interface SizedRecipe {
  title: string;
  instructions: string;
  sourceUrl: string | null;
  sourceSite: string | null;
  ingredients: { name: string; rawText: string; unit: string | null }[];
}

/** What is wrong with the first field that can't be stored, or null when all can. */
export function recipeSizeError(recipe: SizedRecipe): string | null {
  const L = RECIPE_LIMITS;
  if (recipe.ingredients.length > L.ingredientCountMax) {
    return `Recipe has too many ingredients (maximum ${L.ingredientCountMax}).`;
  }
  const fields: [label: string, value: string | null, max: number][] = [
    ["Recipe title", recipe.title, L.titleMax],
    ...recipe.ingredients.flatMap((ing): [string, string | null, number][] => [
      ["Ingredient name", ing.name, L.ingredientNameMax],
      ["Ingredient unit", ing.unit, L.ingredientUnitMax],
      ["Ingredient text", ing.rawText, L.ingredientTextMax],
    ]),
    ["Instructions", recipe.instructions, L.instructionsMax],
    ["Recipe source URL", recipe.sourceUrl, L.sourceUrlMax],
    ["Recipe source name", recipe.sourceSite, L.sourceSiteMax],
  ];
  for (const [label, value, max] of fields) {
    const error = textError(label, value, max);
    if (error) return error;
  }
  return null;
}

const bytes = (text: string | null) => (text === null ? 0 : Buffer.byteLength(text, "utf8"));

/**
 * Bytes one recipe would add to its owner's stored total. Counts the same text
 * fields as storedRecipeBytes, the same way (UTF-8).
 */
export function recipeBytes(recipe: SizedRecipe): number {
  return (
    bytes(recipe.title) +
    bytes(recipe.instructions) +
    bytes(recipe.sourceUrl) +
    bytes(recipe.sourceSite) +
    recipe.ingredients.reduce((sum, ing) => sum + bytes(ing.rawText) + bytes(ing.name) + bytes(ing.unit), 0)
  );
}

/**
 * Bytes of text already stored for one account, across its recipes and their
 * ingredient lines. Only the text a user can grow is counted, which is what the
 * storage cap is there to bound. OCTET_LENGTH, not LENGTH: that counts
 * characters, and stops at a NUL, which rows from before textError may hold.
 */
export function storedRecipeBytes(owner: number | null): number {
  const row = db
    .prepare(
      `SELECT
         (SELECT COALESCE(SUM(OCTET_LENGTH(title) + OCTET_LENGTH(instructions)
                                + COALESCE(OCTET_LENGTH(source_url), 0) + COALESCE(OCTET_LENGTH(source_site), 0)), 0)
            FROM recipe WHERE user_id IS ?) AS recipe_bytes,
         (SELECT COALESCE(SUM(OCTET_LENGTH(raw_text) + OCTET_LENGTH(name) + COALESCE(OCTET_LENGTH(unit), 0)), 0)
            FROM recipe_ingredient ri JOIN recipe r ON r.id = ri.recipe_id
           WHERE r.user_id IS ?) AS ingredient_bytes`,
    )
    .get(owner, owner) as { recipe_bytes: number; ingredient_bytes: number };
  return row.recipe_bytes + row.ingredient_bytes;
}

/** Message returned with the 413 when an account is out of storage. */
export const STORAGE_LIMIT_MESSAGE =
  "Recipe storage is full - delete some recipes to free space.";

/**
 * True when this account cannot take another recipe of this size. The household
 * has no owner and so no cap, the same as the recipe count (see owner.ts).
 */
export function overStorageLimit(owner: number | null, recipe: SizedRecipe): boolean {
  if (owner === null) return false;
  return storedRecipeBytes(owner) + recipeBytes(recipe) > storageBytesCap();
}

/**
 * True when replacing a stored recipe with `next` would take the account over
 * its cap. The recipe's old bytes already count in storedRecipeBytes, so they
 * come off first: an edit that does not grow the account is never refused.
 */
export function overStorageLimitOnEdit(
  owner: number | null,
  previous: SizedRecipe,
  next: SizedRecipe,
): boolean {
  if (owner === null) return false;
  return storedRecipeBytes(owner) - recipeBytes(previous) + recipeBytes(next) > storageBytesCap();
}
