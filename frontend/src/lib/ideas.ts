import { texts } from "../i18n";
import { randomFrom, readServing } from "../plate/read";
import type { Recipe, RecipeWithIngredients } from "../types";
import { atHome } from "./aisles";
import { dayAndMonth } from "../dateUtils";
import { minutesOf } from "../kitchen/recipes";

export interface Idea {
  recipe: Recipe;
  /** Why this one, in a few words. */
  reason: string;
}

interface Known {
  recipes: Recipe[];
  details: Record<number, RecipeWithIngredients>;
  pantry: string[];
  lastCooked: Record<number, string>;
}

const BASICS = /^(?:salt|peppar|svartpeppar|black pepper|vatten|water|olja|olivolja|olive oil|smör|butter)$/i;

/** The ingredients that take a trip to the shop, and how many of them are at home already. */
export function coverage(recipe: RecipeWithIngredients | undefined, have: string[]) {
  const needed = recipe?.ingredients.filter((i) => !BASICS.test(i.name.trim())) ?? [];
  const found = needed.filter((i) => atHome(have, i.name));
  return { needed: needed.length, found: found.map((i) => i.name) };
}

const main = (recipe: Recipe, details: Known["details"]) =>
  readServing(recipe.title, details[recipe.id]?.ingredients.map((i) => i.name) ?? []).food[0];

/**
 * Dinners from the person's own recipes for a day, best first. It prefers what
 * hasn't been cooked lately, what is mostly at home, quick things from Monday
 * to Thursday, and something other than the days around it. `round` gives
 * another order.
 */
export function ideasFor(day: number, known: Known, taken: number[], nearby: number[], round = 0): Idea[] {
  const { recipes, details, pantry, lastCooked } = known;
  const say = texts().ideas;
  const close = nearby.flatMap((id) => recipes.filter((r) => r.id === id).map((r) => main(r, details)));
  return recipes
    .filter((r) => !taken.includes(r.id))
    .map((recipe) => {
      const minutes = minutesOf(recipe.id, details);
      const last = lastCooked[recipe.id];
      const { needed, found } = coverage(details[recipe.id], pantry);
      const share = needed ? found.length / needed : 0;
      const quick = minutes !== null && minutes <= 30;
      let score = randomFrom(`${recipe.id}/${day}/${round}`)() * (round ? 4 : 1.2);
      score += last ? 0 : 1.5;
      score += share * 3;
      if (day < 4) score += quick ? 1.5 : minutes !== null && minutes > 60 ? -2.5 : 0;
      if (close.includes(main(recipe, details))) score -= 2.5;
      const reason =
        share >= 0.5
          ? say.home(found.length, needed)
          : quick && day < 4
            ? say.minutes(minutes)
            : last
              ? say.last(dayAndMonth(last))
              : minutes !== null
                ? say.minutes(minutes)
                : say.notLately;
      return { idea: { recipe, reason }, score };
    })
    .sort((a, b) => b.score - a.score)
    .map(({ idea }) => idea);
}
