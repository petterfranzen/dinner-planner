import { parseLine } from "../lib/ingredients";
import type { Lang } from "../i18n";
import type { Recipe } from "../types";
import file from "./recipes.json?url";

/**
 * Our own starter recipes, written for this app and not copied from anywhere.
 * Someone picks some; after that they are theirs. The texts are a file of their
 * own, fetched the first time they are shown.
 */
export interface StarterText {
  title: string;
  ingredients: string[];
  steps: string[];
}

export interface Starter {
  id: string;
  /**
   * The key it is saved under, by which the server knows it and never makes a second one. Never change it.
   * It is the SHA-256 of ["starter", id], written out here because browsers only make those over https.
   */
  key: string;
  from: "sweden" | "britain" | "away";
  vegetarian: boolean;
  minutes: number;
  servings: number;
  sv: StarterText;
  en: StarterText;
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
  return (loaded = (await answer.json()) as Starter[]);
}

const named = (title: string) => title.trim().toLowerCase();

/** The recipe someone already has for this one, in either language. By name too: those added before there were keys have none. */
export const hadAs = (starter: Starter, recipes: Recipe[]) =>
  recipes.find((r) => r.import_key === starter.key) ?? recipes.find((r) => [starter.sv.title, starter.en.title].some((title) => named(r.title) === named(title)));

export const starterPayload = (starter: Starter, lang: Lang) => ({
  title: starter[lang].title,
  servings: starter.servings,
  instructions: starter[lang].steps.join("\n"),
  ingredients: starter[lang].ingredients.map(parseLine),
  importKey: starter.key,
});
