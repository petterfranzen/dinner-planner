import { api, isConflict, isGone, type Version } from "../api/client";
import { addDays, currentWeekStart, dayName, todayIndex } from "../dateUtils";
import { currentLang, texts, type Lang } from "../i18n";
import { currentTurn } from "../lib/session";
import { read, useStored, write } from "../lib/store";
import { langOf } from "../lib/text";
import { toast } from "../ui/toast";
import { loadRecipes } from "./recipes";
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

async function fetchWeek(week: string, wanted: () => boolean): Promise<MealPlanEntry[]> {
  const before = changes;
  const { entries } = await api.getMealPlan(week);
  if (before !== changes) return fetchWeek(week, wanted);
  if (wanted()) write(keyOf(week), entries);
  return entries;
}

/** Gets the week, and shows it if it is still `wanted` when it comes. */
export async function loadWeek(week: string, wanted = () => true): Promise<MealPlanEntry[]> {
  if (lineOf === currentTurn()) await line;
  return fetchWeek(week, wanted);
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
 * are notes that start with those words, in English whatever the app speaks,
 * since one household can use both languages. Each sees them in their own.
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
  const { leftovers, out } = texts().week;
  for (const [kind, words, title] of [["leftovers", LEFTOVERS, leftovers], ["out", EATING_OUT, out]] as const) {
    if (note.toLowerCase().startsWith(words.toLowerCase())) {
      const detail = note.slice(words.length).replace(/^\s*[:,-]\s*/, "").trim();
      return { kind, title, detail: detail || null };
    }
  }
  return { kind: "note", title: note, detail: null };
}

/** The language of what is shown for a day: the app's own words, or what someone wrote. */
export function langOfDinner(dinner: Dinner): Lang {
  if (dinner.kind === "none") return currentLang();
  if (dinner.kind === "recipe" || dinner.kind === "note") return langOf(dinner.title);
  return dinner.detail ? langOf(dinner.detail) : currentLang();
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

/** Fetches what turned out to be old here. */
function relook(week: string, error: unknown): void {
  loadWeek(week).catch(() => {});
  if (isGone(error)) loadRecipes().catch(() => {});
}

const failed = (week: string, error: unknown) => {
  const { week: words, recipe, common } = texts();
  toast(isConflict(error) ? words.someoneElse : isGone(error) ? `${recipe.gone}. ${recipe.goneLead}` : common.notSaved);
  relook(week, error);
};

/** Cooked for another number than the recipe's: doubled for its leftovers, or set by hand. */
const isRaised = (e: MealPlanEntry) => e.servings_override !== null && e.servings_override !== e.recipe_servings;

/**
 * The days that eat what is left of a dinner. A day says which dish it has, not when that was
 * cooked. With the same dish cooked twice it goes with the nearest one before it that was
 * cooked for another number than usual, or else with the nearest.
 */
export function leftoversOf(entries: MealPlanEntry[], cooked: MealPlanEntry): MealPlanEntry[] {
  const dinners = entries.filter((e) => e.meal_type === "dinner").sort((a, b) => a.day_of_week - b.day_of_week);
  return dinners.filter((e) => {
    const dinner = dinnerOf(e);
    if (dinner.kind !== "leftovers" || !dinner.detail || dinner.detail !== cooked.recipe_title) return false;
    const before = dinners.filter((c) => c.day_of_week < e.day_of_week && c.recipe_id !== null && c.recipe_title === dinner.detail);
    return (before.filter(isRaised).at(-1) ?? before.at(-1))?.day_of_week === cooked.day_of_week;
  });
}

/** Whether a later day has leftovers without saying of what: they may be of this one. */
const mayBeEaten = (entries: MealPlanEntry[], cooked: MealPlanEntry) =>
  entries.some((e) => {
    const dinner = dinnerOf(e);
    return e.meal_type === "dinner" && e.day_of_week > cooked.day_of_week && dinner.kind === "leftovers" && dinner.detail === null;
  });

/**
 * A dinner still cooked for as many as before when a day of its leftovers is gone, and what is
 * enough for the days that are left. Whether the app raised the number or someone set it for
 * guests isn't stored, so it is only ever offered.
 */
function stillRaised(week: string, before: (MealPlanEntry | undefined)[]): { entry: MealPlanEntry; enough: number; left: number } | null {
  const now = read(keyOf(week), NOTHING).filter((e) => e.meal_type === "dinner");
  const today = addDays(currentWeekStart(), todayIndex());
  const has = (day: number, title: string) => {
    const dinner = dinnerOf(entryOn(now, day));
    return dinner.kind === "leftovers" && dinner.detail === title;
  };
  for (const was of before) {
    const ate = dinnerOf(was);
    if (!was || ate.kind !== "leftovers" || !ate.detail) continue;
    const title = ate.detail;
    let cooked = now.filter((e) => e.day_of_week < was.day_of_week && e.recipe_id !== null && e.recipe_title === title && isRaised(e));
    // Cooked more than once: it was for the one that nothing eats now, if there is only one such.
    if (cooked.length > 1) cooked = cooked.filter((e) => leftoversOf(now, e).length === 0);
    if (cooked.length !== 1) continue;
    const [entry] = cooked;
    // What was cooked yesterday can't be made smaller.
    if (addDays(week, entry.day_of_week) < today || mayBeEaten(now, entry)) continue;
    const gone = before.filter((e) => {
      const dinner = dinnerOf(e);
      return e && e.day_of_week > entry.day_of_week && dinner.kind === "leftovers" && dinner.detail === title && !has(e.day_of_week, title);
    }).length;
    const left = leftoversOf(now, entry).length;
    const enough = ((entry.servings_override ?? 0) * (1 + left)) / (1 + left + gone);
    if (gone > 0 && enough >= 1 && Number.isInteger(enough)) return { entry, enough, left };
  }
  return null;
}

/** Says what was changed, with an undo for it, and offers to cook less of a dinner that fewer days eat of. */
function sayChanged(week: string, said: string, before: (MealPlanEntry | undefined)[], undo: () => Promise<unknown>): void {
  const words = texts();
  const undoing = (run: () => Promise<unknown>) => ({ label: words.common.undo, run: () => void inTurn(run).catch((error) => failed(week, error)) });
  const raised = stillRaised(week, before);
  if (!raised) return toast(said, undoing(undo));
  const { entry, enough, left } = raised;
  const day = entry.day_of_week;
  const cooksOn = dayName(addDays(week, day));
  const cookLess = async () => {
    // The other one in the household may have planned the leftovers again while this was offered.
    const now = await fetchWeek(week, () => true);
    const still = stillRaised(week, before);
    if (still?.enough !== enough || versionOf(still.entry) !== versionOf(entry)) {
      const cooked = entryOn(now, day);
      const eatenAgain = cooked && versionOf(cooked) === versionOf(entry) && (leftoversOf(now, cooked).length > left || mayBeEaten(now, cooked));
      return toast(eatenAgain ? words.day.staysFor(entry.recipe_title!, entry.servings_override!, cooksOn) : words.week.someoneElse);
    }
    const saved = await put(week, day, { ...slotOf(entry)!, servingsOverride: enough === entry.recipe_servings ? null : enough }, versionOf(entry));
    const both = async () => {
      await undo();
      await put(week, day, slotOf(entry), saved);
    };
    toast(words.day.cooksFor(enough, cooksOn), undoing(both));
  };
  toast(`${said} ${words.day.stillFor(entry.recipe_title!, entry.servings_override!, cooksOn)}`, undoing(undo), {
    label: words.day.cookFor(enough),
    run: () => void inTurn(cookLess).catch((error) => failed(week, error)),
  });
}

/** Changes one day, with an undo that puts back exactly what was there. */
export const setDinner = (week: string, day: number, slot: Slot | null, said?: string, meal: MealType = "dinner"): Promise<boolean> =>
  inTurn(async () => {
    const before = showing(week, day, meal);
    try {
      const saved = await put(week, day, slot, versionOf(before), meal);
      if (said) sayChanged(week, said, meal === "dinner" ? [before] : [], () => put(week, day, slotOf(before), saved, meal));
      return true;
    } catch (error) {
      failed(week, error);
      return false;
    }
  });

/**
 * Changes several days as one thing: one message, and one undo for all of it. When a day
 * can't be saved the message says which were. `apart` goes on with the days after it,
 * and "after the first" does so only when the first day, which the others follow from, was saved.
 */
export const setDinners = (week: string, wanted: [day: number, slot: Slot | null][], said: string, apart: boolean | "after the first" = false): Promise<void> =>
  inTurn(async () => {
    const back: [day: number, slot: Slot | null, seen: Version][] = [];
    const errors: unknown[] = [];
    const were: (MealPlanEntry | undefined)[] = [];
    for (const [day, slot] of wanted) {
      const before = showing(week, day);
      try {
        back.push([day, slotOf(before), await put(week, day, slot, versionOf(before))]);
        were.push(before);
      } catch (error) {
        errors.push(error);
        // Without a connection the next one won't get through either.
        if (!apart || (apart !== true && back.length === 0) || !(isConflict(error) || isGone(error))) break;
      }
    }
    if (errors.length > 0) {
      if (back.length === 0) return failed(week, errors[0]);
      const saved = back.map(([day]) => day);
      const names = (days: number[]) => days.sort((a, b) => a - b).map((day) => dayName(addDays(week, day)));
      const why = errors.every(isConflict) ? "changed" : errors.every(isGone) ? "gone" : errors.some((e) => !isConflict(e) && !isGone(e)) ? "lost" : null;
      said = texts().week.savedSome(names(saved), names(wanted.map(([day]) => day).filter((day) => !saved.includes(day))), why);
      errors.forEach((error) => relook(week, error));
    }
    const undo = async () => {
      for (const [day, slot, seen] of back) await put(week, day, slot, seen);
    };
    sayChanged(week, said, were, undo);
  });

interface Side {
  day: number;
  seen: Version;
}

/** Swaps what two days hold; moving to an empty day is a swap with nothing. The server does it in one step. */
export const swapDinners = (week: string, a: number, b: number, said: string): Promise<void> =>
  inTurn(async () => {
    const seen = (day: number): Side => ({ day, seen: versionOf(showing(week, day)) });
    const swapped = await swap(week, seen(a), seen(b));
    // Back again, if both days are still as this left them.
    if (swapped) toast(said, { label: texts().common.undo, run: () => void inTurn(() => swap(week, ...swapped)) });
  });

async function swap(week: string, a: Side, b: Side): Promise<[a: Side, b: Side] | null> {
  const isOneOfThem = (e: MealPlanEntry) => e.meal_type === "dinner" && (e.day_of_week === a.day || e.day_of_week === b.day);
  const others = () => read(keyOf(week), NOTHING).filter((e) => !isOneOfThem(e));
  const before = read(keyOf(week), NOTHING).filter(isOneOfThem);
  changes++;
  // Shown at once: a drop that jumps back while the server answers feels broken.
  write(keyOf(week), [...others(), ...before.map((e) => ({ ...e, day_of_week: e.day_of_week === a.day ? b.day : a.day }))]);
  try {
    const { from, to } = await api.moveDinner(week, a, b);
    write(keyOf(week), [...others(), ...[from, to].filter((e) => e !== null)]);
    changes++;
    return [
      { day: a.day, seen: versionOf(from ?? undefined) },
      { day: b.day, seen: versionOf(to ?? undefined) },
    ];
  } catch (error) {
    write(keyOf(week), [...others(), ...before]);
    changes++;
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
