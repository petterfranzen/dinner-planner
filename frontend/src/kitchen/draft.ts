import type { RecipeWithIngredients } from "../types";
import type { RecipeDraft } from "../api/client";
import { currentLang, type Texts } from "../i18n";
import { lineOf } from "../lib/ingredients";
import { splitLeftovers } from "../lib/text";
import { currentTurn } from "../lib/session";
import { read, write } from "../lib/store";

/** Something to look at in a recipe that was read: which text, and what it is about. */
export interface Check {
  say: keyof Texts["edit"]["checks"];
  about: string;
}

/** What is in the recipe editor. Every change to the text is kept, also when the page is left or the phone is closed. The photo isn't (see `keepPhoto`): after a reload a page's own is fetched again, and the form asks for any other. */
export interface Draft {
  title: string;
  servings: number;
  /** One ingredient per line. */
  ingredients: string;
  /** One step per line. */
  method: string;
  /** Whether it was read from copied text and has not been looked at. */
  read: boolean;
  /** What to look at before saving, for a recipe that was read from a page. Earlier versions kept the words themselves. */
  checks: (Check | string)[];
  /** Page text taken off the end of the method, in case it belonged there. */
  leftOut: string;
  /** The page it was read from, if it came from a link. */
  source?: { url: string; site: string | null; /** Whether the page's own picture is the one to use. */ picture?: boolean };
  /** The saved recipe as it was when this change of it began (see `printOf`). */
  from?: string;
}

export const BLANK: Draft = { title: "", servings: 4, ingredients: "", method: "", read: false, checks: [], leftOut: "" };

export const draftKey = (id: number | null) => `draft:${id ?? "new"}`;
export const unsaved = () => read<Draft | null>(draftKey(null), null);
export const keepDraft = (id: number | null, draft: Draft | null) => {
  if (!draft) keepPhoto(id, null);
  write(draftKey(id), draft);
};

/** The photo chosen for a draft. In memory only, as it is too large to keep with the rest, and for whoever chose it. */
let chosen: { id: number | null; photo: Blob; turn: number } | null = null;
export const photoFor = (id: number | null) => (chosen && chosen.id === id && chosen.turn === currentTurn() ? chosen.photo : null);
export function keepPhoto(id: number | null, photo: Blob | null): void {
  if (photo) chosen = { id, photo, turn: currentTurn() };
  else if (chosen?.id === id) chosen = null;
}

/** The picture that came with a page, as if they had chosen it. The app may not fetch a data: address, so it is unpacked here. */
export const photoOfPage = ({ photo }: RecipeDraft) =>
  photo ? new Blob([Uint8Array.from(atob(photo), (c) => c.charCodeAt(0))], { type: "image/webp" }) : null;

export const fromRecipe = (recipe: RecipeWithIngredients, lang = currentLang()): Draft => ({
  ...BLANK,
  title: recipe.title,
  servings: recipe.servings,
  ingredients: recipe.ingredients.map((i) => lineOf(i, lang)).join("\n"),
  method: recipe.instructions,
});

/** To see whether a recipe has changed. The same in both languages, and as earlier versions wrote it. */
export const printOf = (recipe: RecipeWithIngredients | null) => JSON.stringify(recipe ? fromRecipe(recipe, "en") : BLANK);

/** `certain`: the page itself said what the recipe is called, so the name isn't a guess from its text. */
export function fromPage(page: RecipeDraft, heading: string, certain: boolean): Draft {
  const { method, leftOut } = splitLeftovers(page.instructions);
  const title = heading || page.title;
  const checks: Check[] = [];
  const look = (say: Check["say"], about = "") => checks.push({ say, about });
  if (!title) look("noName");
  else if (!heading && !certain) look("guessedName", title);
  if (page.servings === null) look("noServings");
  if (!method) look("noMethod");
  if (page.shortenedIngredients > 0) look("shortened");
  if (page.leftOut.length > 0) look("leftOut", page.leftOut.join(", "));
  return { title, servings: page.servings ?? 4, ingredients: page.ingredients.map((i) => lineOf(i)).join("\n"), method, read: true, checks, leftOut, ...(page.source?.url && { source: { url: page.source.url, site: page.source.site, ...(page.photo && { picture: true }) } }) };
}
