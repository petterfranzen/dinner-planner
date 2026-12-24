import { api } from "../api/client";
import { AISLES, amountOf, atHome, guessAisle, toRows, type Part, type Row } from "../lib/aisles";
import { formatAmount, needsMore, parseLine, stem } from "../lib/ingredients";
import { read, useStored, write } from "../lib/store";
import { toast } from "../ui/toast";
import type { ShoppingListItem } from "../types";

const NO_NAMES: string[] = [];

/** What was ticked, with the amounts at the time. Older versions kept only the names. */
type Ticks = Record<string, Part[]>;
const NO_TICKS: Ticks = {};
const ticksOf = (kept: Ticks | string[]): Ticks => (Array.isArray(kept) ? Object.fromEntries(kept.map((key) => [key, []])) : kept);

/**
 * The list and the pantry come from the server. Ticks and things added by hand
 * have no place there yet, so they stay in this browser (docs/redesign.md).
 */
export async function loadShopping(week: string): Promise<void> {
  const [{ items }, { names }] = await Promise.all([api.getShoppingList(week), api.getPantry()]);
  write(`list:${week}`, items);
  write("pantry", names);
}

export function useShopping(week: string) {
  const [items] = useStored<ShoppingListItem[] | null>(`list:${week}`, null);
  const [added] = useStored<string[]>(`added:${week}`, NO_NAMES);
  const ticks = ticksOf(useStored<Ticks | string[]>(`ticked:${week}`, NO_TICKS)[0]);
  const [pantry] = useStored<string[]>("pantry", NO_NAMES);
  const extra: Row[] = added.map((line) => {
    const { quantity, unit, name } = parseLine(line);
    const [row] = toRows([{ name, quantity, unit, category: guessAisle(name) }]);
    return { ...(row ?? { name, aisle: "Other" as const, parts: [] }), key: `added ${line}`, amount: formatAmount(quantity, unit) };
  });
  const rows = items && [...toRows(items), ...extra].sort((a, b) => AISLES.indexOf(a.aisle) - AISLES.indexOf(b.aisle) || a.name.localeCompare(b.name, "sv"));
  const bought = (row: Row) => (Object.hasOwn(ticks, row.key) ? ticks[row.key] : null);
  const ticked = (row: Row) => bought(row) !== null && !needsMore(bought(row)!, row.parts);
  /** What is in the basket of something the plan now wants more of: "600 g". */
  const partly = (row: Row) => (ticked(row) ? "" : amountOf(bought(row) ?? []));
  return { rows, ticked, partly, pantry, home: (row: Row) => !row.key.startsWith("added ") && atHome(pantry, row.name) };
}

/** Puts a row in the basket with the amount it has now, or takes it out. */
export function setTick(week: string, row: Row, on: boolean): void {
  const { [row.key]: _, ...others } = ticksOf(read<Ticks | string[]>(`ticked:${week}`, NO_TICKS));
  write(`ticked:${week}`, on ? { ...others, [row.key]: row.parts } : others);
}

export function addItem(week: string, line: string): void {
  const added = read(`added:${week}`, NO_NAMES);
  if (line.trim() && !added.includes(line.trim())) write(`added:${week}`, [...added, line.trim()]);
}

export const removeItem = (week: string, key: string) =>
  write(`added:${week}`, read(`added:${week}`, NO_NAMES).filter((line) => `added ${line}` !== key));

/** Marks a food as at home, or takes the mark back. */
export async function toggleHome(name: string): Promise<void> {
  const pantry = read("pantry", NO_NAMES);
  // The server keeps marks by their exact text: take back the one that covers this food.
  const marks = pantry.filter((mark) => atHome([mark], name));
  const have = marks.length === 0;
  const changed = have ? [stem(name)] : marks;
  write("pantry", have ? [...pantry, ...changed] : pantry.filter((mark) => !marks.includes(mark)));
  try {
    for (const mark of changed) await api.setPantry(mark, have);
  } catch {
    write("pantry", pantry);
    toast("That wasn't saved. Check the connection and try again.");
  }
}
