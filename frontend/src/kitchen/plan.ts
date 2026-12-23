import { api } from "../api/client";
import { addDays } from "../dateUtils";
import { read, useStored, write } from "../lib/store";
import { toast } from "../ui/toast";
import type { MealPlanEntry, MealType } from "../types";

const NOTHING: MealPlanEntry[] = [];
const keyOf = (week: string) => `week:${week}`;

export const useWeek = (week: string) => useStored<MealPlanEntry[] | null>(keyOf(week), null)[0];

/** Counts changes, so that an answer asked for before a change doesn't undo it on screen. */
let changes = 0;

export async function loadWeek(week: string): Promise<MealPlanEntry[]> {
  const before = changes;
  const { entries } = await api.getMealPlan(week);
  if (before !== changes) return loadWeek(week);
  write(keyOf(week), entries);
  return entries;
}

export interface Slot {
  recipeId: number | null;
  servingsOverride: number | null;
  note: string | null;
}

export const LEFTOVERS = "Leftovers";
export const EATING_OUT = "Eating out";

/**
 * What a day holds. The API has a recipe or a note; leftovers and eating out
 * are notes that start with those words, which older versions show as they are.
 */
export type Dinner =
  | { kind: "recipe"; id: number; title: string; servings: number; note: string | null }
  | { kind: "leftovers" | "out" | "note"; title: string; detail: string | null }
  | { kind: "none" };

export function dinnerOf(entry: MealPlanEntry | undefined): Dinner {
  if (entry?.recipe_id != null && entry.recipe_title !== null) {
    const servings = entry.servings_override ?? entry.recipe_servings ?? 4;
    return { kind: "recipe", id: entry.recipe_id, title: entry.recipe_title, servings, note: entry.note };
  }
  const note = entry?.note?.trim();
  if (!note) return { kind: "none" };
  for (const [kind, words] of [["leftovers", LEFTOVERS], ["out", EATING_OUT]] as const) {
    if (note.toLowerCase().startsWith(words.toLowerCase())) {
      const detail = note.slice(words.length).replace(/^\s*[:,-]\s*/, "").trim();
      return { kind, title: words, detail: detail || null };
    }
  }
  return { kind: "note", title: note, detail: null };
}

export const entryOn = (entries: MealPlanEntry[] | null, day: number, meal: MealType = "dinner") =>
  entries?.find((e) => e.day_of_week === day && e.meal_type === meal);

const slotOf = (entry: MealPlanEntry | undefined): Slot | null =>
  entry ? { recipeId: entry.recipe_id, servingsOverride: entry.servings_override, note: entry.note } : null;

async function put(week: string, day: number, slot: Slot | null, meal: MealType = "dinner"): Promise<void> {
  changes++;
  const others = () => read(keyOf(week), NOTHING).filter((e) => !(e.day_of_week === day && e.meal_type === meal));
  if (slot === null) {
    await api.clearMealPlanSlot(week, day, meal);
    write(keyOf(week), others());
  } else {
    const saved = await api.setMealPlanSlot(week, day, meal, slot);
    write(keyOf(week), [...others(), saved]);
  }
  changes++;
}

const failed = (week: string) => {
  toast("That wasn't saved. Check the connection and try again.");
  loadWeek(week).catch(() => {});
};

/** Changes one day, with an undo that puts back exactly what was there. */
export async function setDinner(week: string, day: number, slot: Slot | null, said?: string, meal: MealType = "dinner"): Promise<boolean> {
  const before = slotOf(entryOn(read(keyOf(week), NOTHING), day, meal));
  try {
    await put(week, day, slot, meal);
  } catch {
    failed(week);
    return false;
  }
  if (said) toast(said, { label: "Undo", run: () => void put(week, day, before, meal).catch(() => failed(week)) });
  return true;
}

/** Changes several days as one thing: one message, and one undo for all of it. */
export async function setDinners(week: string, wanted: [day: number, slot: Slot | null][], said: string): Promise<void> {
  const before = wanted.map(([day]): [number, Slot | null] => [day, slotOf(entryOn(read(keyOf(week), NOTHING), day))]);
  const putAll = async (days: typeof wanted) => {
    for (const [day, slot] of days) await put(week, day, slot);
  };
  try {
    await putAll(wanted);
  } catch {
    return failed(week);
  }
  toast(said, { label: "Undo", run: () => void putAll(before).catch(() => failed(week)) });
}

/**
 * The server swaps two days in two steps. What the second step still has to do
 * is written down first, so a connection lost in between, or a phone put away,
 * doesn't cost anyone a dinner.
 */
interface Half {
  week: string;
  a: number;
  b: number;
  first: Slot | null;
  second: Slot | null;
}
const HALF = "half-swap";
const same = (x: Slot | null, y: Slot | null) => (x?.recipeId ?? null) === (y?.recipeId ?? null) && (x?.note ?? null) === (y?.note ?? null);

/** Completes a swap that was cut in two: only if both days still hold the same dinner, so nothing newer is touched. */
export async function finishSwap(): Promise<void> {
  const half = read<Half | null>(HALF, null);
  if (!half) return;
  const now = await loadWeek(half.week);
  const holds = (day: number) => same(slotOf(entryOn(now, day)), half.first);
  if (holds(half.a) && holds(half.b)) await put(half.week, half.a, half.second);
  write(HALF, null);
}

/** Swaps what two days hold; moving to an empty day is a swap with nothing. */
export async function swapDinners(week: string, a: number, b: number, said: string, undoable = true): Promise<void> {
  const entries = read(keyOf(week), NOTHING);
  const [first, second] = [entryOn(entries, a), entryOn(entries, b)];
  const moved = (entry: MealPlanEntry | undefined, day: number) => (entry ? [{ ...entry, day_of_week: day }] : []);
  changes++;
  // Shown at once: a drop that jumps back while the server answers feels broken.
  write(keyOf(week), [...entries.filter((e) => e !== first && e !== second), ...moved(first, b), ...moved(second, a)]);
  write(HALF, { week, a, b, first: slotOf(first), second: slotOf(second) } satisfies Half);
  let begun = false;
  try {
    await put(week, b, slotOf(first));
    begun = true;
    await put(week, a, slotOf(second));
    write(HALF, null);
  } catch {
    // Straight away if it was a hiccup, else the next time the week is opened.
    finishSwap().catch(() => {});
    // Nothing reached the server, so nothing moved. After half of it the screen already shows how it ends.
    if (!begun) write(keyOf(week), entries);
    return failed(week);
  }
  if (undoable) toast(said, { label: "Undo", run: () => void swapDinners(week, a, b, "", false) });
}

const PAST_WEEKS = 4;

/** When each recipe was last planned, from the weeks before this one. */
export async function loadHistory(week: string): Promise<void> {
  const weeks = Array.from({ length: PAST_WEEKS }, (_, i) => addDays(week, -7 * (i + 1)));
  const last: Record<number, string> = {};
  for (const past of weeks.reverse()) {
    const { entries } = await api.getMealPlan(past);
    entries.forEach((e) => e.recipe_id !== null && (last[e.recipe_id] = addDays(past, e.day_of_week)));
  }
  write("lastCooked", last);
}
const NEVER: Record<number, string> = {};
export const useLastCooked = () => useStored<Record<number, string>>("lastCooked", NEVER)[0];
