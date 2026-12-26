import { useSyncExternalStore } from "react";
import { ApiError } from "../api/client";
import { readLines } from "../lib/ingredients";
import { readyToSend, samePicture } from "../lib/photo";
import { readRecipeFile, type FileRecipe } from "../lib/recipeFile";
import { currentTurn } from "../lib/session";
import { read } from "../lib/store";
import { count } from "../lib/text";
import type { Crop, Photo, Recipe } from "../types";
import { addRecipe, loadRecipes, setCrop, setPhoto } from "./recipes";

/**
 * A chosen file of recipes, while it is looked through and saved. It is kept in
 * memory, so that going to another page doesn't lose it, and belongs to whoever
 * chose it: once the page changes hands it is gone.
 *
 * What is saved already is not written down here. The recipes themselves carry
 * the key of the one in the file, so after any interruption the list says
 * what is left.
 */
export interface Item extends FileRecipe {
  chosen: boolean;
  /** Why the server didn't take it. */
  refused: string | null;
}

export interface FileImport {
  items: Item[];
  /** While saving: how many are done, of how many. */
  saving: { done: number; of: number; stopping: boolean } | null;
  /** Why saving stopped before the end. */
  stopped: string | null;
}

let state: FileImport | null = null;
let owner = -1;
const listeners = new Set<() => void>();

function current(): FileImport | null {
  if (owner !== currentTurn()) state = null;
  return state;
}

function set(next: FileImport | null): void {
  state = next;
  owner = currentTurn();
  listeners.forEach((listener) => listener());
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

export const useFileImport = () => useSyncExternalStore(subscribe, current);

export function changeItem(key: string, part: Partial<Item>): void {
  const now = current();
  if (now) set({ ...now, items: now.items.map((item) => (item.key === key ? { ...item, ...part } : item)) });
}

export function chooseAll(chosen: boolean): void {
  const now = current();
  if (now) set({ ...now, items: now.items.map((item) => ({ ...item, chosen })) });
}

export const forgetFile = () => set(null);

/**
 * "done": in the recipes already. "photo": there, but without the photo in the file. "crop": there with a photo,
 * but nobody has said which part of it the round picture shows, and the file does.
 */
export type Standing = "new" | "namesake" | "photo" | "crop" | "done";

export function standingOf(item: FileRecipe, recipes: Recipe[]): { standing: Standing; recipe?: Recipe } {
  const saved = recipes.find((r) => r.import_key === item.key);
  if (saved) return { standing: item.photo && saved.photo === null ? "photo" : item.photo && item.crop && saved.photo?.cropped === false ? "crop" : "done", recipe: saved };
  const name = item.title.trim().toLowerCase();
  const namesake = recipes.find((r) => r.title.trim().toLowerCase() === name);
  return namesake ? { standing: "namesake", recipe: namesake } : { standing: "new" };
}

export const rowsOf = (item: FileRecipe) => readLines(item.ingredients.split("\n").filter((line) => line.trim()), []);

/** What has to be put right before it can be saved: the same limits as the server's. */
export function problemOf(item: FileRecipe): string | null {
  const rows = rowsOf(item);
  if (!item.title.trim()) return "Give the recipe a name.";
  if (item.title.trim().length > 300) return "The name is too long.";
  if (rows.length === 0) return "Add at least one ingredient.";
  if (rows.length > 100) return `It has ${rows.length} ingredients. There is room for 100.`;
  if (rows.some((row) => row.rawText.length > 500 || row.name.length > 200)) return "One of the ingredients is too long.";
  if (item.method.trim().length > 20_000) return "The method is too long.";
  return null;
}

export async function openFile(file: Blob): Promise<void> {
  const asked = currentTurn();
  // What was saved from another device, or before the page was closed, counts too.
  const [found] = await Promise.all([readRecipeFile(file), loadRecipes().catch(() => {})]);
  if (asked !== currentTurn()) return;
  const recipes = read<Recipe[]>("recipes", []);
  set({ items: found.map((item) => ({ ...item, chosen: standingOf(item, recipes).standing !== "namesake", refused: null })), saving: null, stopped: null });
}

export function stopSaving(): void {
  const now = current();
  if (now?.saving) set({ ...now, saving: { ...now.saving, stopping: true } });
}

const FULL = "There is no more room for photos.";

const wait = (error: ApiError) => `Try again in ${count(Math.max(1, Math.ceil((error.retryAfter ?? 60) / 60)), "minute")}.`;

/** Why nothing more can be saved now. Null: it was only this one. */
export function endOf(error: unknown): string | null {
  if (!(error instanceof ApiError)) return "The connection was lost.";
  if (error.retryAfter !== null) return `That was a lot at once. ${wait(error)}`;
  if (error.status === 429 || error.status === 413) return error.message;
  if (error.status === 400 || error.status === 422) return null;
  return "The server can't save recipes right now.";
}

/**
 * Saves the chosen ones, one after another. Safe to stop anywhere and to begin
 * again: the server knows each recipe by its key, and answers with the one it has.
 */
export async function saveChosen(): Promise<void> {
  const mine = currentTurn();
  const start = current();
  if (!start || start.saving) return;
  const now = (item: Item) => standingOf(item, read<Recipe[]>("recipes", []));
  const queue = start.items.filter((item) => {
    const { standing } = now(item);
    return item.chosen && standing !== "done" && (standing === "photo" || standing === "crop" || !problemOf(item));
  });
  let photosFull = false;
  let photosSaved = 0;
  // Photos have a limit of their own. When it is reached, recipes are still saved, and their photos can follow later.
  let photosLater: ApiError | null = null;
  let stopped: string | null = null;
  set({ ...start, items: start.items.map((item) => ({ ...item, refused: null })), stopped: null, saving: { done: 0, of: queue.length, stopping: false } });

  let done = 0;
  for (const item of queue) {
    if (current()?.saving?.stopping) break;
    const { standing, recipe } = now(item);
    if (standing === "photo" && photosLater) continue;
    try {
      if (standing === "crop") {
        if (!(await cropSaved(recipe!, item.photo!, item.crop!, mine))) changeItem(item.key, { crop: null, notes: [...item.notes, "Its photo has been changed since, so its round picture stays as it is."] });
        step(++done, mine);
        continue;
      }
      const saved = await addRecipe({
        title: item.title.trim(),
        servings: item.servings,
        instructions: item.method.trim(),
        ingredients: rowsOf(item),
        importKey: item.key,
        ...(item.sourceUrl && { sourceUrl: item.sourceUrl }),
      });
      if (item.photo && saved.photo === null && !photosLater) {
        const lost = photosFull ? FULL : await sendPhoto(saved.id, item.photo, item.crop, mine);
        if (lost === FULL) photosFull = true;
        if (lost instanceof ApiError) photosLater = lost;
        else if (!lost) photosSaved++;
        else changeItem(item.key, { photo: null, notes: [...item.notes, `Saved without its photo. ${lost}`] });
      }
    } catch (error) {
      if (mine !== currentTurn()) return;
      stopped = endOf(error);
      if (stopped) break;
      changeItem(item.key, { refused: (error as Error).message });
    }
    // Another person, or another household: what is left of the file is not for them.
    if (mine !== currentTurn()) return;
    step(++done, mine);
  }
  await loadRecipes().catch(() => {});
  const file = current();
  if (!file || mine !== currentTurn()) return;
  const left = queue.filter((item) => now(item).standing === "photo").length;
  if (photosLater && !stopped && left > 0) stopped = `Only so many photos can be saved at once: ${photosSaved} ${photosSaved === 1 ? "was" : "were"} saved now, and ${left} ${left === 1 ? "is" : "are"} left. ${wait(photosLater)}`;
  set({ ...file, saving: null, stopped });
}

function step(done: number, mine: number): void {
  const file = current();
  if (file?.saving && mine === currentTurn()) set({ ...file, saving: { ...file.saving, done } });
}

/** Whether the round picture was given the file's part of the photo. It isn't when the recipe has another photo by now. */
async function cropSaved(recipe: Recipe, photo: Blob, crop: Crop, mine: number): Promise<boolean> {
  const answer = await fetch((recipe.photo as Photo).small);
  if (!answer.ok && answer.status !== 404) throw new Error("no photo to compare with");
  if (!answer.ok || !(await samePicture(await answer.blob(), photo).catch(() => false))) return false;
  if (mine === currentTurn()) await setCrop(recipe.id, crop);
  return true;
}

/** Why the photo couldn't be kept; null when it was. The error itself: no more photos for now. Anything else that may go better later is thrown. */
async function sendPhoto(id: number, photo: Blob, crop: Crop | null, mine: number): Promise<string | ApiError | null> {
  let ready: Blob;
  try {
    ready = await readyToSend(photo);
  } catch {
    return "The photo can't be read.";
  }
  // Scaling takes a while: the page may have changed hands meanwhile.
  if (mine !== currentTurn()) return null;
  try {
    await setPhoto(id, ready, crop);
    return null;
  } catch (error) {
    if (!(error instanceof ApiError)) throw error;
    if (error.retryAfter !== null) {
      if (error.status === 429) return error;
      throw error;
    }
    if (error.status === 429) return FULL;
    if ([413, 415, 422].includes(error.status)) return error.message;
    throw error;
  }
}
