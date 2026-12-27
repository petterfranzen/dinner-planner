import { api, isConflict } from "../api/client";
import { currentTurn } from "../lib/session";
import { read, useStored, write } from "../lib/store";
import { stepsOf } from "../lib/text";
import { roughMinutes } from "../lib/timers";
import type { Dish } from "../plate/Plate";
import type { Crop, Photo, Recipe, RecipeWithIngredients } from "../types";

type Details = Record<number, RecipeWithIngredients>;
const NONE: Details = {};

/** Most recipes whose ingredients are fetched ahead, for the drawings and for offline cooking. */
const AHEAD = 200;
const AT_ONCE = 3;

export const useRecipes = () => useStored<Recipe[] | null>("recipes", null)[0];
export const useDetails = () => useStored<Details>("details", NONE)[0];

const keep = (found: RecipeWithIngredients[]) =>
  write("details", { ...read("details", NONE), ...Object.fromEntries(found.map((r) => [r.id, r])) });

/** Whether the list says the copy here is old. It has no version, but someone else's change usually shows in it. */
const isOld = (recipe: Recipe, copy: RecipeWithIngredients) =>
  recipe.title !== copy.title || recipe.servings !== copy.servings || (recipe.ingredient_count ?? copy.ingredients.length) !== copy.ingredients.length;

/** Loads the list, then the ingredients of any recipe not seen on this device yet, or changed by someone else. */
export async function loadRecipes(): Promise<Recipe[]> {
  const recipes = await api.listRecipes();
  write("recipes", recipes);
  watchPainting();
  const known = read("details", NONE);
  const current: Details = Object.fromEntries(recipes.flatMap((r) => (known[r.id] ? [[r.id, known[r.id]]] : [])));
  if (Object.keys(current).length !== Object.keys(known).length) write("details", current);
  void loadAhead(recipes.filter((r) => !current[r.id] || isOld(r, current[r.id])).slice(0, AHEAD));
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

/** It is saved, whatever happens to the next request: an error now would make someone save it twice. */
function keepSaved(saved: RecipeWithIngredients): void {
  keepHere(saved);
  loadRecipes().catch(() => {});
}

function keepHere(saved: RecipeWithIngredients): void {
  keep([saved]);
  write("recipes", [saved, ...read<Recipe[]>("recipes", []).filter((r) => r.id !== saved.id)]);
}

/** Saves one of many. The list is not fetched again each time: whoever saves them does that at the end. */
export async function addRecipe(input: RecipeInput): Promise<RecipeWithIngredients> {
  const saved = await api.createRecipe(input);
  keepHere(saved);
  return saved;
}

/** Runs a change of a recipe. If someone else was first, what they made of it is kept here, to be shown. */
async function unlessChanged<T>(change: Promise<T>): Promise<T> {
  try {
    return await change;
  } catch (error) {
    if (isConflict(error) && error.body.current) keep([error.body.current as RecipeWithIngredients]);
    throw error;
  }
}

const versionOf = (id: number) => read("details", NONE)[id]?.version;

/** Puts a photo on a recipe, instead of the one it had. */
export async function setPhoto(id: number, photo: Blob, crop: Crop | null = null, credit: Photo["credit"] = null): Promise<void> {
  keepPhoto(id, await api.setPhoto(id, photo, crop, credit));
}

/** Says which part of a recipe's photo its painted one shows. */
export async function setCrop(id: number, crop: Crop): Promise<void> {
  keepPhoto(id, await api.setCrop(id, crop));
}

function keepPhoto(id: number, photo: Photo): void {
  const recipe = read("details", NONE)[id];
  if (recipe) keep([{ ...recipe, photo }]);
  const list = read<Recipe[] | null>("recipes", null);
  if (list) write("recipes", list.map((r) => (r.id === id ? { ...r, photo } : r)));
  watchPainting();
}

const beingPainted = (recipes: Recipe[]) => recipes.filter((r) => r.photo && r.photo.cropped !== undefined && r.photo.dish === undefined).length;

const FIRST_LOOK = 4000;
const LAST_LOOK = 120_000;
let looking: number | undefined;

/** The server paints a photo after it has answered. Until every one is there, this asks now and then, less often when nothing happens. */
function watchPainting(after = FIRST_LOOK): void {
  const waiting = beingPainted(read<Recipe[]>("recipes", []));
  clearTimeout(looking);
  if (waiting === 0 || after > LAST_LOOK) return;
  const mine = currentTurn();
  looking = window.setTimeout(async () => {
    const found = document.hidden ? null : await api.listRecipes().catch(() => null);
    if (mine !== currentTurn()) return;
    const painted = new Map(found?.flatMap((r) => (r.photo ? [[r.id, r.photo] as const] : [])));
    // Only the pictures: the rest of the list may have been changed here in the meantime.
    const recipes = read<Recipe[]>("recipes", []);
    const next = recipes.map((r) => {
      const photo = painted.get(r.id);
      return photo?.dish !== undefined && r.photo && r.photo.dish === undefined && r.photo.small === photo.small ? { ...r, photo } : r;
    });
    const moved = beingPainted(next) < waiting;
    if (moved) write("recipes", next);
    watchPainting(moved ? FIRST_LOOK : after * 1.6);
  }, after);
}

export type RecipeInput = Parameters<typeof api.createRecipe>[0];

export async function saveRecipe(input: RecipeInput, id: number | null): Promise<RecipeWithIngredients> {
  const saved = id === null ? await api.createRecipe(input) : await unlessChanged(api.updateRecipe(id, { ...input, version: versionOf(id) }));
  keepSaved(saved);
  return saved;
}

export async function deleteRecipe(id: number): Promise<void> {
  await unlessChanged(api.deleteRecipe(id, versionOf(id)));
  write("recipes", read<Recipe[]>("recipes", []).filter((r) => r.id !== id));
  loadRecipes().catch(() => {});
}

/** What a dish is shown with. */
export const artFrom = (photo: Recipe["photo"]): Dish["photo"] => photo && { painted: photo.dish, original: photo.small };

/** Whether every recipe is to have a photo. Only a server from before there were photos can't keep one. */
export const photosKept = (recipes: Recipe[] | null) => !recipes?.some((r) => r.photo === undefined);

/** What a recipe's picture is made from. The list knows of a new photo first. */
export const dishOf = (recipe: { id: number; title: string }, details: Details, photos: Map<number, Recipe["photo"]>): Dish => ({
  title: recipe.title,
  foods: details[recipe.id]?.ingredients.map((i) => i.name),
  photo: artFrom(photos.get(recipe.id)),
});

export const minutesOf = (id: number, details: Details): number | null =>
  details[id] ? roughMinutes(stepsOf(details[id].instructions).join(" ")) : null;
