import { db } from "../db.js";
import type { SizedRecipe } from "./recipeSize.js";
import { say } from "../messages.js";

export * from "./recipeSize.js";

/** Default ceiling on the recipes of one user's household. */
const RECIPES_DEFAULT = 500;

export function recipeCap(): number {
  const raw = Number(process.env.MAX_RECIPES_PER_USER);
  return Number.isFinite(raw) && raw > 0 ? raw : RECIPES_DEFAULT;
}

/** Default total recipe storage one account may keep: 25 MiB of text. */
const STORAGE_BYTES_DEFAULT = 25 * 1024 * 1024;

/** Text one account may store across all its recipes; MAX_STORAGE_BYTES_PER_USER to change. */
export function storageBytesCap(): number {
  const raw = Number(process.env.MAX_STORAGE_BYTES_PER_USER);
  return Number.isFinite(raw) && raw > 0 ? raw : STORAGE_BYTES_DEFAULT;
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
  say("Recipe storage is full - delete some recipes to free space.");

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
 * its cap. An edit that does not grow the account is never refused, also when
 * the account is already over.
 */
export function overStorageLimitOnEdit(
  owner: number | null,
  previous: SizedRecipe,
  next: SizedRecipe,
): boolean {
  if (owner === null) return false;
  const growth = recipeBytes(next) - recipeBytes(previous);
  return growth > 0 && storedRecipeBytes(owner) + growth > storageBytesCap();
}
