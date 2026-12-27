import { textError } from "./textLimits.js";
import { say, type Message } from "../messages.js";

// No database import here: the import process loads this file too.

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

/** As many as a recipe, or a day in the plan, can be for. */
export const MOST_SERVINGS = 999;

/** Longest free-text note a meal-plan slot may carry. */
export const NOTE_MAX = 2000;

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
    return say("Recipe has too many ingredients (maximum {max}).", { max: L.ingredientCountMax });
  }
  const fields: [label: Message, value: string | null, max: number][] = [
    ["Recipe title", recipe.title, L.titleMax],
    ...recipe.ingredients.flatMap((ing): [Message, string | null, number][] => [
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
