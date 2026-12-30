import { dinnerOf, useWeek } from "./plan";
import { useDetails } from "./recipes";
import { stem } from "../lib/ingredients";
import { oneName } from "../lib/sameWords";
import type { About } from "../types";

/** "Ugnslax" of "Ugnslax med potatis". */
export const shortTitle = (title: string) => title.split(/ (?:med|och|with|and) /i)[0];

/** Which of the week's dishes want what is in a row of the list, given its key. */
export function useDishesFor(week: string): (key: string) => About["dishes"] {
  const entries = useWeek(week);
  const details = useDetails();
  return (key) => {
    const dishes = new Map<number, string>();
    for (const entry of entries ?? []) {
      const dinner = dinnerOf(entry);
      if (dinner.kind === "recipe" && details[dinner.id]?.ingredients.some((i) => oneName(stem(i.name)) === key)) dishes.set(dinner.id, dinner.title);
    }
    return [...dishes].map(([id, title]) => ({ id, title }));
  };
}

/** Which of the week's dishes want a food, by the first word of each: "Ugnslax, Tacos". */
export function useFoodUses(week: string): (name: string) => string {
  const entries = useWeek(week);
  const details = useDetails();
  const uses = new Map<string, Set<string>>();
  for (const entry of entries ?? []) {
    const dinner = dinnerOf(entry);
    if (dinner.kind !== "recipe") continue;
    const short = shortTitle(dinner.title);
    for (const i of details[dinner.id]?.ingredients ?? []) {
      const key = stem(i.name);
      uses.set(key, (uses.get(key) ?? new Set()).add(short));
    }
  }
  return (name) => [...(uses.get(stem(name)) ?? [])].join(", ");
}
