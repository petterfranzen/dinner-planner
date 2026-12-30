import { api } from "../api/client";
import { addDays } from "../dateUtils";
import { texts } from "../i18n";
import { AISLES, amountOf, atHome, guessAisle, toRows, type Part, type Row } from "../lib/aisles";
import { formatAmount, needsMore, parseLine, stem } from "../lib/ingredients";
import { isSameThing } from "../lib/sameWords";
import { read, useStored, write } from "../lib/store";
import { useWeek } from "./plan";
import { isTicked, loadTicks, newId, ownItems, tapped, useTicks, type OwnItem } from "./ticks";
import { toast } from "../ui/toast";
import type { About, ShoppingListItem } from "../types";

const NO_NAMES: string[] = [];

/**
 * A row of the list. What someone wrote themselves has `own`. What was bought for a dinner
 * that is no longer planned has `spare`, and is there only for as long as it is ticked.
 */
export type ShopRow = Row & { own?: OwnItem; spare?: { key: string; about: About } };

/** Counts marks set here, so that an answer asked for before one doesn't take it back on screen. */
let marked = 0;
/** Marks on their way to the server, whose answers don't have them yet. */
let marking = 0;

/** The list, what is at home, and what is ticked. The list itself comes also when the ticks don't. */
export async function loadShopping(week: string): Promise<void> {
  const ticks = loadTicks(week).catch(() => {});
  const before = marked;
  const [{ items }, { names }] = await Promise.all([api.getShoppingList(week), api.getPantry(), ticks]);
  write(`list:${week}`, items);
  if (before === marked && marking === 0) write("pantry", names);
}

const fits = (text: string) => text.slice(0, 200).replace(/[\uD800-\uDBFF]$/, ""); // what the server takes
const asKey = (name: string) => fits(name) || "-";
const keyOf = (row: Row) => asKey(row.key);

function ownRow(own: OwnItem): ShopRow {
  const { rawText, quantity, most, unit, name } = parseLine(own.text);
  // "2-3 dl" is shown as it was written.
  const amount = (most !== undefined && rawText.slice(0, -name.length).trim()) || formatAmount(quantity, unit);
  const [row] = toRows([{ name, quantity, unit, category: guessAisle(name) }]);
  return { ...(row ?? { name, aisle: "Other" as const, parts: [], also: [] }), key: `own ${own.id}`, amount, own };
}

function spareRow(key: string, about: About, parts: Part[]): ShopRow {
  return { key: `spare ${key}`, name: about.name, aisle: guessAisle(about.name), parts, also: [], amount: amountOf(parts), spare: { key, about } };
}

export const inOrder = (a: ShopRow, b: ShopRow) => AISLES.indexOf(a.aisle) - AISLES.indexOf(b.aisle) || a.name.localeCompare(b.name, "sv");

export function useShopping(week: string) {
  const [items] = useStored<ShoppingListItem[] | null>(`list:${week}`, null);
  const [pantry] = useStored<string[]>("pantry", NO_NAMES);
  const { ticks, about, items: written } = useTicks(week);
  const planned = items && toRows(items);
  const wanted = new Set(planned?.flatMap((row) => [row.key, ...row.also].map(asKey)));
  // Ticks from before the app sent it don't say what they were about. They can't be shown.
  const spare = [...about].filter(([key, { name }]) => !wanted.has(key) && !atHome(pantry, name)).map(([key, what]) => spareRow(key, what, ticks.get(key) ?? []));
  const rows: ShopRow[] | null = planned && [...planned, ...spare, ...written.map(ownRow)].sort(inOrder);
  const bought = (row: ShopRow) => {
    if (row.own) return null;
    const had = [row.key, ...row.also].flatMap((name) => ticks.get(asKey(name)) ?? []);
    return [row.key, ...row.also].some((name) => ticks.has(asKey(name))) ? had : undefined;
  };
  const ticked = (row: ShopRow) => {
    if (row.own) return row.own.ticked;
    if (row.spare) return ticks.has(row.spare.key);
    const had = bought(row);
    return had !== undefined && had !== null && !needsMore(had, row.parts);
  };
  /** What is in the basket of something the plan now wants more of: "600 g". */
  const partly = (row: ShopRow) => (ticked(row) ? "" : amountOf(bought(row) ?? []));
  return { rows, ticked, partly, pantry, home: (row: ShopRow) => !row.own && !row.spare && atHome(pantry, row.name) };
}

/**
 * What was bought the week before for a dinner that has since been moved to this one. The
 * list can only tell: whether it is still there, and enough, is for the person to say.
 */
export function useBoughtBefore(week: string): (row: ShopRow) => ShopRow | undefined {
  const { rows } = useShopping(addDays(week, -7));
  const entries = useWeek(week);
  const moved = (rows ?? []).filter((row) => row.spare?.about.dishes.some(({ id }) => entries?.some((entry) => entry.recipe_id === id)));
  return (row) => (row.own || row.spare ? undefined : moved.find(({ spare }) => [row.key, ...row.also].map(asKey).includes(spare!.key)));
}

/** Puts a row in the basket with the amount it has now and the dishes it is for, or takes it out. */
export function setTick(week: string, row: ShopRow, ticked: boolean, dishes: About["dishes"] = []): void {
  const at = Date.now();
  if (row.own) tapped(week, { type: "item", id: row.own.id, text: row.own.text, ticked, at });
  else if (row.spare) {
    const { key, about } = row.spare;
    tapped(week, { type: "tick", key, ticked, ...(ticked && { bought: row.parts, about }), at });
  } else {
    // The row's one tick says it all from here on.
    for (const name of row.also) if (isTicked(week, asKey(name))) tapped(week, { type: "tick", key: asKey(name), ticked: false, at });
    const about = { name: fits(row.name) || "-", dishes: dishes.slice(0, 7).map(({ id, title }) => ({ id, title: fits(title) || "-" })) };
    tapped(week, { type: "tick", key: keyOf(row), ticked, ...(ticked && { bought: row.parts.slice(0, 20), about }), at });
  }
}

export function addItem(week: string, line: string): void {
  const text = line.trim();
  if (!text) return;
  // Written again: it is needed again, not twice.
  const wanted = parseLine(text);
  const alike = ownItems(week).filter((item) => {
    const { quantity, most, unit, name } = parseLine(item.text);
    return quantity === wanted.quantity && most === wanted.most && unit === wanted.unit && isSameThing(name, wanted.name);
  });
  const same = alike.find((item) => !item.ticked) ?? alike[0];
  if (!same || same.ticked) tapped(week, { type: "item", id: same?.id ?? newId(), text: same?.text ?? text, ticked: false, at: Date.now() });
}

export const removeItem = (week: string, own: OwnItem) => tapped(week, { type: "removeItem", id: own.id, at: Date.now() });

/** Marks a food as at home, or takes the mark back. */
export async function toggleHome(name: string): Promise<void> {
  const pantry = read("pantry", NO_NAMES);
  // The server keeps marks by their exact text: take back the one that covers this food.
  const marks = pantry.filter((mark) => atHome([mark], name));
  const have = marks.length === 0;
  const changed = have ? [stem(name)] : marks;
  marked++;
  marking++;
  write("pantry", have ? [...pantry, ...changed] : pantry.filter((mark) => !marks.includes(mark)));
  try {
    for (const mark of changed) await api.setPantry(mark, have);
  } catch {
    write("pantry", pantry);
    toast(texts().common.notSaved);
  } finally {
    marking--;
    marked++;
  }
}
