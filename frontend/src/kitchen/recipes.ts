import { api } from "../api/client";
import { read, useStored, write } from "../lib/store";
import { stepsOf } from "../lib/text";
import { roughMinutes } from "../lib/timers";
import type { Dish } from "../plate/Plate";
import type { Recipe, RecipeWithIngredients } from "../types";

type Details = Record<number, RecipeWithIngredients>;
const NONE: Details = {};

/** Most recipes whose ingredients are fetched ahead, for the drawings and for offline cooking. */
const AHEAD = 200;
const AT_ONCE = 3;

export const useRecipes = () => useStored<Recipe[] | null>("recipes", null)[0];
export const useDetails = () => useStored<Details>("details", NONE)[0];

const keep = (found: RecipeWithIngredients[]) =>
  write("details", { ...read("details", NONE), ...Object.fromEntries(found.map((r) => [r.id, r])) });

/** Loads the list, then the ingredients of any recipe not seen on this device yet. */
export async function loadRecipes(): Promise<Recipe[]> {
  const recipes = await api.listRecipes();
  write("recipes", recipes);
  const known = read("details", NONE);
  const current: Details = Object.fromEntries(recipes.flatMap((r) => (known[r.id] ? [[r.id, known[r.id]]] : [])));
  if (Object.keys(current).length !== Object.keys(known).length) write("details", current);
  void loadAhead(recipes.filter((r) => !current[r.id]).slice(0, AHEAD));
  return recipes;
}

async function loadAhead(missing: Recipe[]): Promise<void> {
  for (let i = 0; i < missing.length; i += AT_ONCE) {
    const found = await Promise.allSettled(missing.slice(i, i + AT_ONCE).map((r) => api.getRecipe(r.id)));
    const good = found.flatMap((f) => (f.status === "fulfilled" ? [f.value] : []));
    if (good.length === 0) return; // offline or signed out: next visit tries again
    keep(good);
  }
}

export async function loadRecipe(id: number): Promise<void> {
  keep([await api.getRecipe(id)]);
}

export type RecipeInput = Parameters<typeof api.createRecipe>[0];

export async function saveRecipe(input: RecipeInput, id: number | null): Promise<RecipeWithIngredients> {
  const saved = id === null ? await api.createRecipe(input) : await api.updateRecipe(id, input);
  keep([saved]);
  await loadRecipes();
  return saved;
}

export async function importLink(url: string): Promise<RecipeWithIngredients> {
  const saved = await api.importRecipe(url);
  keep([saved]);
  await loadRecipes();
  return saved;
}

export async function deleteRecipe(id: number): Promise<void> {
  await api.deleteRecipe(id);
  await loadRecipes();
}

/** What a recipe's plate is drawn from. */
export const dishOf = (recipe: { id: number; title: string }, details: Details): Dish => ({
  title: recipe.title,
  foods: details[recipe.id]?.ingredients.map((i) => i.name),
});

export const minutesOf = (id: number, details: Details): number | null =>
  details[id] ? roughMinutes(stepsOf(details[id].instructions).join(" ")) : null;
