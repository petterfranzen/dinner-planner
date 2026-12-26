import { parseLine } from "../lib/ingredients";
import { keyOf } from "../lib/recipeFile";
import type { Recipe } from "../types";
import file from "./recipes.json?url";

/**
 * Our own starter recipes, written for this app and not copied from anywhere.
 * Someone picks some; after that they are theirs. The texts are a file of their
 * own, fetched the first time they are shown.
 */
interface Text {
  title: string;
  ingredients: string[];
  steps: string[];
}

export interface StarterFile {
  id: string;
  from: "sweden" | "britain" | "away";
  vegetarian: boolean;
  minutes: number;
  servings: number;
  sv: Text;
  /** Kept for a language choice. Nothing shows it yet. */
  en: Text;
}

export interface Starter extends Omit<StarterFile, "sv" | "en">, Text {
  /** The key it is saved under, by which the server knows it and never makes a second one. */
  key: string;
}

/** The file isn't on the server any more: this page is from before an update. */
export class OldPage extends Error {}

let loaded: Starter[] | null = null;

export const startersHere = () => loaded;

export async function loadStarters(): Promise<Starter[]> {
  if (loaded) return loaded;
  const answer = await fetch(file);
  if (answer.status === 404) throw new OldPage();
  if (!answer.ok) throw new Error(`starter recipes: ${answer.status}`);
  const found = (await answer.json()) as StarterFile[];
  loaded = await Promise.all(found.map(async ({ sv, en: _, ...rest }) => ({ ...rest, ...sv, key: await keyOf(["starter", rest.id]) })));
  return loaded;
}

const named = (title: string) => title.trim().toLowerCase();

/** The recipe someone already has for this one. By name too: those added before there were keys have none. */
export const hadAs = (starter: Starter, recipes: Recipe[]) =>
  recipes.find((r) => r.import_key === starter.key) ?? recipes.find((r) => named(r.title) === named(starter.title));

export const starterPayload = (starter: Starter) => ({
  title: starter.title,
  servings: starter.servings,
  instructions: starter.steps.join("\n"),
  ingredients: starter.ingredients.map(parseLine),
  importKey: starter.key,
});
