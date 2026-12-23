export interface Ingredient {
  id: number;
  recipe_id: number;
  position: number;
  raw_text: string;
  quantity: number | null;
  unit: string | null;
  name: string;
  category: string;
}

export interface Recipe {
  id: number;
  title: string;
  servings: number;
  // These two are absent in the list response, to keep it small (see the
  // backend's recipe list query); present on a single recipe.
  instructions?: string;
  source_url?: string | null;
  source_site: string | null;
  created_at: string;
  ingredient_count?: number;
  /** A photograph of the dish. null = none yet; absent = the server can't keep photos. */
  photo?: { url: string; credit: string | null } | null;
}

export interface RecipeWithIngredients extends Recipe {
  instructions: string;
  ingredients: Ingredient[];
}

export const MEAL_TYPES = ["breakfast", "lunch", "dinner"] as const;
export type MealType = (typeof MEAL_TYPES)[number];

export const DAY_NAMES = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

export interface MealPlanEntry {
  id: number;
  week_start_date: string;
  day_of_week: number;
  meal_type: MealType;
  recipe_id: number | null;
  recipe_title: string | null;
  recipe_servings: number | null;
  servings_override: number | null;
  note: string | null;
}

export interface ShoppingListItem {
  name: string;
  quantity: number | null;
  unit: string | null;
  category: string;
}
