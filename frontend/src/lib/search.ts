import type { Recipe, RecipeWithIngredients } from "../types";
import { texts } from "../i18n";
import { sameFood } from "./ingredients";
import { allNames } from "./sameWords";

/** "något med kyckling" asks for kyckling. */
const ASKING = /^(?:(?:något|nåt|nån|någon|some|something|anything)(?:\s+|$))?(?:(?:med|with)\s+)?/;
const BETWEEN = /\s*(?:,|\s(?:och|and|med|with)\s)\s*/;

/** Without accents, for a phone keyboard in a hurry: "kottfarssas" is "köttfärssås". */
const plain = (text: string) => text.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "");
const wordsOf = (text: string) => text.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
/** "lok" is in "gul lök", but "öl" is not in "olja". Two letters are in many words, so they must start or end one: "öl" is not in "mjölk". */
const has = (text: string, typed: string) => [text.toLowerCase(), plain(text)].some((t) => (typed.length > 2 ? t.includes(typed) : wordsOf(t).some((word) => word.startsWith(typed) || word.endsWith(typed))));

/** Whether `typed` is `word`, or the start of it, but for one slip: a letter missing, extra, wrong or swapped with the next. */
function nearly(typed: string, word: string): boolean {
  if (typed.length < 5) return false;
  let i = 0;
  while (i < typed.length && typed[i] === word[i]) i++;
  // The first letter is seldom the wrong one, and "lingon" is not "ingon".
  if (i === 0) return false;
  const rest = typed.slice(i);
  const goal = word.slice(i);
  return (
    goal.startsWith(rest.slice(1)) ||
    goal.slice(1).startsWith(rest) ||
    goal.slice(1).startsWith(rest.slice(1)) ||
    (rest.length > 1 && goal.startsWith(rest[1] + rest[0] + rest.slice(2)))
  );
}

/**
 * One box for both questions: "carbonara" finds a dish, and "lax, citron" finds
 * what uses the most of what is lying in the fridge. Only when nothing is found
 * is a slip of the finger allowed for.
 */
export function findRecipes(query: string, recipes: Recipe[], details: Record<number, RecipeWithIngredients>) {
  const t = texts();
  const text = query.trim().toLowerCase().replace(/\s+/g, " ");
  const foods = text.replace(ASKING, "").split(BETWEEN).filter((food) => food.length > 1);
  const typed = wordsOf(foods.join(" "));

  const look = (inTitle: (title: string) => boolean, isIn: (food: string, name: string) => boolean) =>
    recipes
      .flatMap((recipe) => {
        const { title } = recipe;
        const ingredients = details[recipe.id]?.ingredients.map((i) => i.name) ?? [];
        const used = foods.filter((food) => allNames(food).some((name) => has(title, name)) || ingredients.some((name) => isIn(food, name)));
        const named = has(title, text) || inTitle(title);
        if (!named && used.length === 0) return [];
        const others = ingredients.length - used.length;
        const reason = foods.length > 1 && used.length > 0 ? t.recipes.uses(used.join(", ")) : named && ingredients.length ? t.count.ingredients(ingredients.length) : t.recipes.uses(used[0] ?? text);
        return [{ recipe, reason, score: (named ? 10 : 0) + used.length - others / 100 }];
      })
      .sort((a, b) => b.score - a.score);

  const found = look(
    (title) => typed.length > 0 && typed.every((word) => has(title, word)),
    (food, name) => sameFood(food, name) || sameFood(food, plain(name)),
  );
  if (found.length > 0 || typed.length === 0) return found;
  const near = (word: string, among: string[]) => among.some((other) => other.startsWith(word) || nearly(word, other));
  return look(
    (title) => typed.every((word) => near(plain(word), wordsOf(plain(title)))),
    (food, name) => wordsOf(plain(food)).every((word) => near(word, wordsOf(plain(name)))),
  );
}
