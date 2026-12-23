import { api } from "../api/client";
import { AISLES, atHome, guessAisle, toRows, type Row } from "../lib/aisles";
import { parseLine, formatAmount, stem } from "../lib/ingredients";
import { read, useStored, write } from "../lib/store";
import { toast } from "../ui/toast";
import type { ShoppingListItem } from "../types";

const NO_NAMES: string[] = [];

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
  const [ticked] = useStored<string[]>(`ticked:${week}`, NO_NAMES);
  const [pantry] = useStored<string[]>("pantry", NO_NAMES);
  const extra: Row[] = added.map((line) => {
    const { quantity, unit, name } = parseLine(line);
    const [row] = toRows([{ name, quantity, unit, category: guessAisle(name) }]);
    return { ...(row ?? { name, aisle: "Other" as const }), key: `added ${line}`, amount: formatAmount(quantity, unit) };
  });
  const rows = items && [...toRows(items), ...extra].sort((a, b) => AISLES.indexOf(a.aisle) - AISLES.indexOf(b.aisle) || a.name.localeCompare(b.name, "sv"));
  return { rows, ticked, pantry, home: (row: Row) => !row.key.startsWith("added ") && atHome(pantry, row.name) };
}

const toggled = (list: string[], key: string) => (list.includes(key) ? list.filter((k) => k !== key) : [...list, key]);

export const toggleTick = (week: string, key: string) => write(`ticked:${week}`, toggled(read(`ticked:${week}`, NO_NAMES), key));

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
  const changed = marks.length > 0 ? marks : [stem(name)];
  write("pantry", marks.length > 0 ? pantry.filter((mark) => !marks.includes(mark)) : [...pantry, ...changed]);
  try {
    for (const mark of changed) await api.setPantry(mark);
  } catch {
    write("pantry", pantry);
    toast("That wasn't saved. Check the connection and try again.");
  }
}
