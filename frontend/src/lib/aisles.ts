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

/** Not "färsk eller fryst lax", which is with the fresh fish, nor "ej fryst". The server has the same. */
const FROZEN =
  /^(?!.*(?:\b(?:ej|inte|icke|not|never)[\s-]+|\bo|un)(?:fryst|frozen))(?!(?=.*(?:färsk|fresh))(?=.*(?:\/|\b(?:eller|el|or)\b)).*(?:fryst|frozen)).*(?:fryst|frozen)/i;

/** What a food is made into decides its aisle, not what is in it. Looked at first, as on the server. */
const MADE_INTO: [RegExp, Aisle][] = [
  [/frystork/i, "Pantry"],
  [FROZEN, "Frozen"],
  [/korvbröd|hamburgerbröd|burger bun|potatismjöl|potato flour/i, "Bakery"],
  [/korv|sausage/i, "Meat & Fish"],
  [/ravioli|tortellini|buljong|bouillon|\b(?:stock|broth)\b|prawn cracker|räkchips/i, "Pantry"],
  // Fresh herbs are with the vegetables, dried ones with the spices.
  [/^(?!.*(?:färsk|fresh)).*(?:\btorkad|\bdried\b).*(?:basil|persilj|parsley|dill|timjan|thyme|oregano|rosmarin|rosemary|salvia|\bsage\b|mynta|\bmint\b|dragon|tarragon|koriander|coriander)/i, "Pantry"],
  [/disksvamp/i, "Other"],
];

/** Foods the server learned later: lists made from recipes saved before that still lack their aisle. */
const LEARNED: [RegExp, Aisle][] = [
  [/cauliflower|palsternack|parsnip|rödbet|beetroot|jordärtskock|champinjon|kantarell|salvia|\bsage\b/i, "Produce"],
  [/högrev/i, "Meat & Fish"],
  [/turmeric|gurkmeja/i, "Pantry"],
];

/** Common words for things written on the list by hand, which the server never sorts. */
const EVERYDAY: [RegExp, Aisle][] = [
  ...MADE_INTO,
  [/tortilla|spaghetti|tagliatelle|penne|makaron|macaroni|fusilli/i, "Pantry"],
  [/parmesan|mozzarella|cheddar|feta|ricotta|halloumi|mjölk|\bfil\b|yoghurt|\bost\b|hamburgerost|smör|margarin|grädde|kvarg|ägg|\bmilk|cheese|butter|cream\b|eggs?\b/i, "Dairy"],
  [/bröd|fralla|knäcke|limpa|mjöl(?!ig|ad)|bread|buns?\b|flour(?!y|ed)/i, "Bakery"],
  [/kyckling|färs(?!k)|skinka|bacon|\blax|\bfisk|torsk|räk(?:a|or)|kött|chicken|shrimp|prawn|salmon|mince|\b(?![a-zåäö]*graham\b)[a-zåäö]*ham\b|hamburg|fish\b/i, "Meat & Fish"],
  [/äpple|banan|frukt|sallad|tomat|gurka|lök|potatis|morot|morötter|paprika|citron|spenat|spinach|broccoli|svamp|mushroom|basilika|basil\b|persilja|parsley|\bdill\b|kål\b|purjo|\bhallon\b|bär\b|berry\b|berries|apples?\b|bananas?\b|fruit/i, "Produce"],
  [/glass\b|ice cream/i, "Frozen"],
  [/kaffe|\bte\b|pasta|\bris\b|socker|coffee|\btea\b|\brice\b|sugar/i, "Pantry"],
  ...LEARNED,
];
export const guessAisle = (name: string): Aisle => EVERYDAY.find(([words]) => words.test(name))?.[1] ?? "Other";

/** Words the server files under the wrong aisle, or under none. */
const CORRECTIONS: [RegExp, Aisle][] = [
  ...MADE_INTO,
  [/avokado|haricots|sparris|koriander|coriander|mynta|\bmint|timjan|thyme|fänkål|fennel|aubergine|rosmarin|gräslök|chives|spring onion/i, "Produce"],
  [/gräddfil|crème|halloumi|parmesan|pecorino|mozzarella|feta|cheddar|ricotta/i, "Dairy"],
  [/kokosmjölk|coconut milk|krossade tomater|chopped tomatoes|tomatpuré|passata|currypasta|spiskummin|paprikapulver|linser|ärtor|bönor|olivolja|sylt|senap|soja|miso|saffran|sesam|oliver|tortilla|spaghetti|tagliatelle|penne|makaron|macaroni|fusilli|peppar|ströbröd|buljong|vin\b/i, "Pantry"],
  [/torsk|räkor|pancetta|biff/i, "Meat & Fish"],
  ...LEARNED,
];

const FREE = /^(?:kallt |varmt |kokande |cold |boiling )?(?:vatten|water)$/i;

export interface Row {
  key: string;
  name: string;
  amount: string;
  parts: Part[];
  aisle: Aisle;
}

function aisleOf(item: ShoppingListItem): Aisle {
  const fixed = CORRECTIONS.find(([words]) => words.test(item.name));
  if (fixed) return fixed[1];
  // Saved when the word alone was enough.
  if (item.category === "Frozen" && /fryst|frozen/i.test(item.name)) {
    const guess = guessAisle(item.name);
    return guess === "Other" ? "Frozen" : guess;
  }
  return AISLES.find((aisle) => aisle === item.category) ?? "Other";
}

/** One of the amounts a row is made of. */
export interface Part {
  quantity: number | null;
  unit: string | null;
}
export const amountOf = (parts: Part[]) =>
  parts
    .map((part) => formatAmount(part.quantity, part.unit))
    .filter(Boolean)
    .join(" + ");

/** One row per food, with its amounts added up or, when units differ, side by side. */
export function toRows(items: ShoppingListItem[]): Row[] {
  const rows = new Map<string, Row>();
  for (const item of items) {
    if (FREE.test(item.name.trim())) continue;
    const key = stem(item.name);
    const part = { quantity: item.quantity, unit: item.unit };
    const parts = [...(rows.get(key)?.parts ?? []), part];
    rows.set(key, { key, name: item.name, aisle: aisleOf(item), ...rows.get(key), parts, amount: amountOf(parts) });
  }
  return [...rows.values()];
}

export const atHome = (pantry: string[], name: string) => pantry.some((mark) => isMarked(mark, name));
