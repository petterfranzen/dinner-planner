import { useCallback, useMemo } from "react";
import type { Dish } from "../plate/render";
import type { Ground } from "../plate/read";
import { texts, type Lang } from "../i18n";
import { groundOf } from "../ui/bits";
import { useStored } from "../lib/store";
import type { MealPlanEntry } from "../types";
import { dinnerOf, langOfDinner, type Dinner } from "./plan";
import { dishOf, minutesOf, useDetails, useRecipes } from "./recipes";
import { useLastCooked } from "./plan";

const NO_NAMES: string[] = [];

/** What nearly every screen needs to know about the recipes. */
export function useKitchen() {
  const recipes = useRecipes();
  const details = useDetails();
  const lastCooked = useLastCooked();
  const [pantry] = useStored<string[]>("pantry", NO_NAMES);
  const photos = useMemo(() => new Map(recipes?.flatMap((r) => (r.photo?.dish ? [[r.id, r.photo.dish] as const] : []))), [recipes]);
  const dish = useCallback((recipe: { id: number; title: string }): Dish => dishOf(recipe, details, photos), [details, photos]);
  const minutes = useCallback((id: number) => minutesOf(id, details), [details]);
  return { recipes, details, pantry, lastCooked, dish, minutes };
}

export interface DayView {
  day: number;
  iso: string;
  dinner: Dinner;
  title: string;
  /** The language of the title. */
  lang: Lang;
  /** The recipe whose plate is shown, also for its leftovers. */
  recipeId: number | null;
  dish: Dish | null;
  ground: Ground | "paper";
  others: MealPlanEntry[];
}

export function viewOf(day: number, iso: string, entries: MealPlanEntry[] | null, kitchen: ReturnType<typeof useKitchen>): DayView {
  const today = entries?.filter((e) => e.day_of_week === day) ?? [];
  const dinner = dinnerOf(today.find((e) => e.meal_type === "dinner"));
  const others = today.filter((e) => e.meal_type !== "dinner" && dinnerOf(e).kind !== "none");
  const base = { day, iso, dinner, others, lang: langOfDinner(dinner) };
  if (dinner.kind === "recipe") {
    const dish = kitchen.dish(dinner);
    return { ...base, title: dinner.title, recipeId: dinner.id, dish, ground: groundOf(dish) };
  }
  if (dinner.kind === "leftovers") {
    const from = kitchen.recipes?.find((r) => r.title === dinner.detail);
    const dish = from ? kitchen.dish(from) : null;
    return { ...base, title: dinner.detail ?? dinner.title, recipeId: from?.id ?? null, dish, ground: dish ? groundOf(dish) : "linen" };
  }
  if (dinner.kind === "none") return { ...base, title: texts().week.nothing, recipeId: null, dish: null, ground: "paper" };
  return { ...base, title: dinner.detail ?? dinner.title, recipeId: null, dish: null, ground: dinner.kind === "out" ? "lilac" : "linen" };
}
