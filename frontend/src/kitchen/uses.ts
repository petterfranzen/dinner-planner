import { dinnerOf, useWeek } from "./plan";
import { useDetails } from "./recipes";
import { stem } from "../lib/ingredients";

/** Which of the week's dishes want a food, by the first word of each: "Ugnslax, Tacos". */
export function useFoodUses(week: string): (name: string) => string {
  const entries = useWeek(week);
  const details = useDetails();
  const uses = new Map<string, Set<string>>();
  for (const entry of entries ?? []) {
    const dinner = dinnerOf(entry);
    if (dinner.kind !== "recipe") continue;
    const short = dinner.title.split(/ (?:med|och|with|and) /i)[0];
    for (const i of details[dinner.id]?.ingredients ?? []) {
      const key = stem(i.name);
      uses.set(key, (uses.get(key) ?? new Set()).add(short));
    }
  }
  return (name) => [...(uses.get(stem(name)) ?? [])].join(", ");
}
