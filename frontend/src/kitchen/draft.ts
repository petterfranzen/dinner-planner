import type { RecipeWithIngredients } from "../types";
import type { RecipeDraft } from "../api/client";
import { lineOf } from "../lib/ingredients";
import { splitLeftovers } from "../lib/text";
import { read, write } from "../lib/store";

/** What is in the recipe editor. Every change is kept, so leaving the page or closing the phone loses nothing. */
export interface Draft {
  title: string;
  servings: number;
  /** One ingredient per line. */
  ingredients: string;
  /** One step per line. */
  method: string;
  /** Whether it was read from copied text and has not been looked at. */
  read: boolean;
  /** What to look at before saving, for a recipe that was read from a page. */
  checks: string[];
  /** Page text taken off the end of the method, in case it belonged there. */
  leftOut: string;
  /** The page it was read from, if it came from a link. */
  source?: { url: string; site: string | null };
  /** The saved recipe as it was when this change of it began. */
  from?: string;
}

export const BLANK: Draft = { title: "", servings: 4, ingredients: "", method: "", read: false, checks: [], leftOut: "" };

export const draftKey = (id: number | null) => `draft:${id ?? "new"}`;
export const unsaved = () => read<Draft | null>(draftKey(null), null);
export const keepDraft = (id: number | null, draft: Draft | null) => write(draftKey(id), draft);

export const fromRecipe = (recipe: RecipeWithIngredients): Draft => ({
  ...BLANK,
  title: recipe.title,
  servings: recipe.servings,
  ingredients: recipe.ingredients.map(lineOf).join("\n"),
  method: recipe.instructions,
});

/** `certain`: the page itself said what the recipe is called, so the name isn't a guess from its text. */
export function fromPage(page: RecipeDraft, heading: string, certain: boolean): Draft {
  const { method, leftOut } = splitLeftovers(page.instructions);
  const title = heading || page.title;
  const checks = [
    !title && "The name wasn't clear from the text.",
    title && !heading && !certain && `The name was taken from the text: ${title}.`,
    page.servings === null && "It didn't say how many it serves, so it is 4 for now.",
    !method && "No method was found.",
    page.shortenedIngredients > 0 && "A very long ingredient line was shortened.",
    page.leftOut.length > 0 && `Left out of the ingredients: ${page.leftOut.join(", ")}.`,
  ].filter((check): check is string => Boolean(check));
  return { title, servings: page.servings ?? 4, ingredients: page.ingredients.map(lineOf).join("\n"), method, read: true, checks, leftOut, ...(page.source?.url && { source: { url: page.source.url, site: page.source.site } }) };
}
