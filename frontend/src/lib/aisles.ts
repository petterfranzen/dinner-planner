import type { ShoppingListItem } from "../types";
import { formatAmount, isMarked, stem } from "./ingredients";

/** The aisles in the order most Swedish supermarkets put them, from the door to the till. */
export const AISLES = ["Produce", "Bakery", "Meat & Fish", "Dairy", "Pantry", "Frozen", "Other"] as const;
export type Aisle = (typeof AISLES)[number];

export const AISLE_NAME: Record<Aisle, string> = {
  Produce: "Fruit and vegetables",
  Bakery: "Bread and baking",
  "Meat & Fish": "Meat and fish",
  Dairy: "Dairy and eggs",
  Pantry: "Cupboard",
  Frozen: "Frozen",
  Other: "Everything else",
};

/** Words the server files under the wrong aisle, or under none. */
const CORRECTIONS: [RegExp, Aisle][] = [
  [/avokado|haricots|sparris|koriander|coriander|mynta|\bmint|timjan|thyme|fänkål|fennel|aubergine|rosmarin|gräslök|chives|spring onion/i, "Produce"],
  [/gräddfil|crème|halloumi|parmesan|pecorino|mozzarella|feta/i, "Dairy"],
  [/kokosmjölk|coconut milk|krossade tomater|chopped tomatoes|tomatpuré|passata|currypasta|spiskummin|paprikapulver|linser|ärtor|bönor|olivolja|sylt|senap|soja|miso|saffran|sesam|oliver|spaghetti|peppar|ströbröd|buljong|vin\b/i, "Pantry"],
  [/torsk|räkor|falukorv|pancetta|biff/i, "Meat & Fish"],
];

const FREE = /^(?:kallt |varmt |kokande |cold |boiling )?(?:vatten|water)$/i;

export interface Row {
  key: string;
  name: string;
  amount: string;
  aisle: Aisle;
}

function aisleOf(item: ShoppingListItem): Aisle {
  const fixed = CORRECTIONS.find(([words]) => words.test(item.name));
  if (fixed) return fixed[1];
  return AISLES.find((aisle) => aisle === item.category) ?? "Other";
}

/** One row per food, with its amounts added up or, when units differ, side by side. */
export function toRows(items: ShoppingListItem[]): Row[] {
  const rows = new Map<string, Row>();
  for (const item of items) {
    if (FREE.test(item.name.trim())) continue;
    const key = stem(item.name);
    const amount = formatAmount(item.quantity, item.unit);
    const row = rows.get(key);
    if (row) row.amount = [row.amount, amount].filter(Boolean).join(" + ");
    else rows.set(key, { key, name: item.name, amount, aisle: aisleOf(item) });
  }
  return [...rows.values()];
}

export const atHome = (pantry: string[], name: string) => pantry.some((mark) => isMarked(mark, name));
