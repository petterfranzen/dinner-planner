import { api, isConflict, type Version } from "../api/client";
import { addDays } from "../dateUtils";
import { currentTurn } from "../lib/session";
import { read, useStored, write } from "../lib/store";
import { toast } from "../ui/toast";
import type { MealPlanEntry, MealType } from "../types";

const NOTHING: MealPlanEntry[] = [];
const keyOf = (week: string) => `week:${week}`;

export const useWeek = (week: string) => useStored<MealPlanEntry[] | null>(keyOf(week), null)[0];

/** Counts changes, so that an answer asked for before a change doesn't undo it on screen. */
let changes = 0;

/**
 * Changes go one at a time. Each says which version it saw, and the one before
 * decides what that is: two quick taps would else look like two people.
 */
let line: Promise<unknown> = Promise.resolve();
let lineOf = currentTurn();

function inTurn<T>(change: () => Promise<T>): Promise<T> {
  // What was asked for before the page changed hands may never be answered.
  if (lineOf !== currentTurn()) {
    line = Promise.resolve();
    lineOf = currentTurn();
  }
  changes++;
  const result = line.then(change);
  line = result.catch(() => {});
  return result;
}

async function fetchWeek(week: string): Promise<MealPlanEntry[]> {
  const before = changes;
  const { entries } = await api.getMealPlan(week);
  if (before !== changes) return fetchWeek(week);
  write(keyOf(week), entries);
  return entries;
}

export async function loadWeek(week: string): Promise<MealPlanEntry[]> {
  if (lineOf === currentTurn()) await line;
  return fetchWeek(week);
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

const showing = (week: string, day: number, meal: MealType = "dinner") => entryOn(read(keyOf(week), NOTHING), day, meal);

/** A free day is seen as null. Entries kept by an older version of the app have none, and are not compared. */
const versionOf = (entry: MealPlanEntry | undefined): Version => (entry ? entry.version : null);

/** Saves one slot, unless it is no longer what was `seen`, and gives what to send with the next change of it. */
async function put(week: string, day: number, slot: Slot | null, seen: Version, meal: MealType = "dinner"): Promise<Version> {
  const others = () => read(keyOf(week), NOTHING).filter((e) => !(e.day_of_week === day && e.meal_type === meal));
  changes++;
  let saved: MealPlanEntry | undefined;
  if (slot === null) await api.clearMealPlanSlot(week, day, meal, seen);
  else saved = await api.setMealPlanSlot(week, day, meal, { ...slot, version: seen });
  write(keyOf(week), saved ? [...others(), saved] : others());
  changes++;
  return versionOf(saved);
}

const failed = (week: string, error: unknown) => {
  toast(isConflict(error) ? "Someone else changed that day just now. Here is how it is." : "That wasn't saved. Check the connection and try again.");
  loadWeek(week).catch(() => {});
};

/** Changes one day, with an undo that puts back exactly what was there. */
export const setDinner = (week: string, day: number, slot: Slot | null, said?: string, meal: MealType = "dinner"): Promise<boolean> =>
  inTurn(async () => {
    const before = showing(week, day, meal);
    try {
      const saved = await put(week, day, slot, versionOf(before), meal);
      const undo = () => inTurn(() => put(week, day, slotOf(before), saved, meal));
      if (said) toast(said, { label: "Undo", run: () => void undo().catch((error) => failed(week, error)) });
      return true;
    } catch (error) {
      failed(week, error);
      return false;
    }
  });

/** Changes several days as one thing: one message, and one undo for all of it. */
export const setDinners = (week: string, wanted: [day: number, slot: Slot | null][], said: string): Promise<void> =>
  inTurn(async () => {
    const back: [day: number, slot: Slot | null, seen: Version][] = [];
    try {
      for (const [day, slot] of wanted) {
        const before = showing(week, day);
        back.push([day, slotOf(before), await put(week, day, slot, versionOf(before))]);
      }
    } catch (error) {
      return failed(week, error);
    }
    const undo = async () => {
      for (const [day, slot, seen] of back) await put(week, day, slot, seen);
    };
    toast(said, { label: "Undo", run: () => void inTurn(undo).catch((error) => failed(week, error)) });
  });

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
  if (!read<Half | null>(HALF, null)) return;
  await inTurn(async () => {
    const half = read<Half | null>(HALF, null);
    if (!half) return;
    const now = await fetchWeek(half.week);
    const holds = (day: number) => same(slotOf(entryOn(now, day)), half.first);
    if (holds(half.a) && holds(half.b)) await put(half.week, half.a, half.second, versionOf(entryOn(now, half.a)));
    write(HALF, null);
  });
}

/** Swaps what two days hold; moving to an empty day is a swap with nothing. */
export const swapDinners = (week: string, a: number, b: number, said: string): Promise<void> =>
  inTurn(async () => {
    const entries = read(keyOf(week), NOTHING);
    const [first, second] = [entryOn(entries, a), entryOn(entries, b)];
    const swapped = await swap(week, { day: a, entry: first, seen: versionOf(first) }, { day: b, entry: second, seen: versionOf(second) });
    if (!swapped) return;
    // Back again, if both days are still as this left them.
    const undo = () => inTurn(() => swap(week, { day: a, entry: second, seen: swapped.a }, { day: b, entry: first, seen: swapped.b }));
    toast(said, { label: "Undo", run: () => void undo() });
  });

interface Side {
  day: number;
  entry: MealPlanEntry | undefined;
  seen: Version;
}

async function swap(week: string, a: Side, b: Side): Promise<{ a: Version; b: Version } | null> {
  const entries = read(keyOf(week), NOTHING);
  const moved = (entry: MealPlanEntry | undefined, day: number) => (entry ? [{ ...entry, day_of_week: day }] : []);
  const others = entries.filter((e) => !(e.meal_type === "dinner" && (e.day_of_week === a.day || e.day_of_week === b.day)));
  changes++;
  // Shown at once: a drop that jumps back while the server answers feels broken.
  write(keyOf(week), [...others, ...moved(a.entry, b.day), ...moved(b.entry, a.day)]);
  write(HALF, { week, a: a.day, b: b.day, first: slotOf(a.entry), second: slotOf(b.entry) } satisfies Half);
  let begun = false;
  let onB: Version;
  try {
    onB = await put(week, b.day, slotOf(a.entry), b.seen);
    begun = true;
    const onA = await put(week, a.day, slotOf(b.entry), a.seen);
    write(HALF, null);
    return { a: onA, b: onB };
  } catch (error) {
    if (begun && isConflict(error)) {
      // Someone else changed the first day in between. The other day gets its own dinner back, as if this move came too late.
      await put(week, b.day, slotOf(b.entry), onB).then(() => write(HALF, null), () => {});
      failed(week, error);
      return null;
    }
    // Straight away if it was a hiccup, else the next time the week is opened.
    finishSwap().catch(() => {});
    // Nothing reached the server, so nothing moved. After half of it the screen already shows how it ends.
    if (!begun) write(keyOf(week), entries);
    failed(week, error);
    return null;
  }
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
