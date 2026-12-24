import type { Recipe, RecipeWithIngredients } from "../types";
import { count } from "./text";
import { sameFood } from "./ingredients";

/**
 * One box for both questions: "carbonara" finds a dish, and "lax, citron" finds
 * what uses the most of what is lying in the fridge.
 */
export function findRecipes(query: string, recipes: Recipe[], details: Record<number, RecipeWithIngredients>) {
  const text = query.trim().toLowerCase();
  const foods = text.split(/\s*(?:,|\boch\b|\band\b)\s*/).filter((food) => food.length > 1);
  return recipes
    .flatMap((recipe) => {
      const ingredients = details[recipe.id]?.ingredients.map((i) => i.name) ?? [];
      const used = foods.filter((food) => recipe.title.toLowerCase().includes(food) || ingredients.some((name) => sameFood(food, name)));
      const named = recipe.title.toLowerCase().includes(text);
      if (!named && used.length === 0) return [];
      const others = ingredients.length - used.length;
      const reason = foods.length > 1 ? `Uses ${used.join(", ")}` : named && ingredients.length ? count(ingredients.length, "ingredient") : `Uses ${used[0] ?? text}`;
      return [{ recipe, reason, score: (named ? 10 : 0) + used.length - others / 100 }];
    })
    .sort((a, b) => b.score - a.score);
}
