import type { ShoppingListItem } from "../types";
import { currentLang } from "../i18n";
import { formatAmount, isMarked, stem } from "./ingredients";
import { allNames, oneName } from "./sameWords";

/** The aisles in the order most Swedish supermarkets put them, from the door to the till. */
export const AISLES = ["Produce", "Bakery", "Meat & Fish", "Dairy", "Pantry", "Frozen", "Other"] as const;
export type Aisle = (typeof AISLES)[number];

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
  // Only when it is what's bought: not "ost till lasagne", "kyckling i öl" or "beer can chicken".
  [/^(?:(?!\b(?:till|i|med|for|in|with|to|on)\s).)*(?:lasagn[ea](?:plattor(?:na)?|platta|blad|ark| sheets?| noodles?)?|gochujang(?:pasta|sås| paste| sauce)?|\b(?:ale|beer)s?|(?:^|[\s(,/-])(?:folk|lätt|stark)?öl)(?:\s*(?:$|[,;.(/)])|\s+(?:till|i|med|for|in|with|to|on|at|of|av|utan|without|från|from|eller|or|och|and)\s)/i, "Pantry"],
  // Fresh herbs are with the vegetables, dried ones with the spices.
  [/^(?!.*(?:färsk|fresh)).*(?:\btorkad|\bdried\b).*(?:basil|persilj|parsley|dill|timjan|thyme|oregano|rosmarin|rosemary|salvia|\bsage\b|mynta|\bmint\b|dragon|tarragon|koriander|coriander)/i, "Pantry"],
  [/disksvamp/i, "Other"],
  [/\bcod\b|ansjovis|anchov|sprats?\b/i, "Meat & Fish"],
  // The spice rack and the jars, not the vegetables or the bread.
  [/peppercorn|(?:black|white|svart|vit) ?pepp[ae]r|allspice|kryddpeppar|bay lea(?:f|ves)|lagerblad|paprika powder|smoked paprika|paprikapulver|^(?!.*färsk).*(?:\bmald|\bground (?:coriander|cumin|ginger|cinnamon|cardamom))/i, "Pantry"],
  [/breadcrumb|ströbröd|panko|tomato (?:pur[ée]e|paste|ketchup)|tomatpuré|ketchup|(?:chopped|crushed|tinned|canned) tomatoes|krossade tomater|coconut milk|kokosmjölk|\bjam\b|sylt\b|marmalad|soy sauce|sojasås|fish sauce|fisksås|curry paste|currypasta|peanut butter|jordnötssmör|lentils?\b|linser|chickpeas?|kikärt|(?:kidney|black|white|butter|baked) beans?|dried .*\b(?:peas|beans)|torkade .*(?:ärt|bön)/i, "Pantry"],
  [/green beans|haricots|sweet potato|sötpotatis/i, "Produce"],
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
  [/kyckling|färs(?!k)|skinka|bacon|\blax|\bfisk|torsk|räk(?:a|or)|kött|chicken|shrimp|prawn|salmon|mince|beef|pork|fläsk|lamb|lamm|turkey|kalkon|\b(?![a-zåäö]*graham\b)[a-zåäö]*ham\b|hamburg|fish\b/i, "Meat & Fish"],
  [/äpple|banan|frukt|sallad|tomat|gurka|lök|potatis|morot|morötter|paprika|citron|spenat|spinach|broccoli|svamp|mushroom|basilika|basil\b|persilja|parsley|\bdill\b|kål\b|purjo|\bhallon\b|bär\b|berry\b|berries|apples?\b|bananas?\b|fruit|tomato|potato|carrot|onion|garlic|cucumber|lemon|\blimes?\b|lettuce|\bleeks?\b|cabbage|avocado|avokado|ginger|ingefära|courgette|zucchini|(?:bell|red|green|yellow|sweet) peppers?\b|celery|selleri|\boranges?\b|apelsin/i, "Produce"],
  [/glass\b|ice cream/i, "Frozen"],
  [/olja|\boil\b|vinegar|vinäger|\bsalt\b|honey|honung|mustard|senap|spice|krydda|kaffe|\bte\b|pasta|\bris\b|socker|coffee|\btea\b|\brice\b|sugar/i, "Pantry"],
  ...LEARNED,
];
/** The Swedish name of a food known in both languages, so that both are sorted alike. */
const forSorting = (name: string) => (oneName(stem(name)) === stem(name) ? name : oneName(stem(name)));
export const guessAisle = (name: string): Aisle => EVERYDAY.find(([words]) => words.test(forSorting(name)))?.[1] ?? "Other";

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
  /** Other names in the row. Ticks from before both languages had one key are kept under them. */
  also: string[];
  name: string;
  amount: string;
  parts: Part[];
  aisle: Aisle;
}

function aisleOf(item: ShoppingListItem): Aisle {
  const sorted = forSorting(item.name);
  const fixed = CORRECTIONS.find(([words]) => words.test(sorted));
  if (fixed) return fixed[1];
  // The server's own guess was made from the word as written.
  const known = allNames(stem(item.name)).length > 1 ? guessAisle(item.name) : "Other";
  if (known !== "Other") return known;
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

/** Adds an amount to the ones there are: together with the same unit, or beside the others. */
function withPart(parts: Part[], { quantity, unit }: Part): Part[] {
  const same = quantity === null ? -1 : parts.findIndex((part) => part.quantity !== null && part.unit === unit);
  return same < 0 ? [...parts, { quantity, unit }] : parts.map((part, i) => (i === same ? { unit, quantity: part.quantity! + quantity! } : part));
}

/** Whether a food has another name in Swedish and this is it, or in English and this is it. */
const isInLang = (name: string, lang = currentLang()) => (oneName(stem(name)) === stem(name)) === (lang === "sv");

/**
 * One row per food, with its amounts added up or, when units differ, side by side.
 * "Mjölk" and "milk" are one row. Names nobody is sure mean the same keep a row each.
 */
export function toRows(items: ShoppingListItem[]): Row[] {
  const rows = new Map<string, Row>();
  for (const item of items) {
    if (FREE.test(item.name.trim())) continue;
    const written = stem(item.name);
    const key = oneName(written);
    const row = rows.get(key);
    const parts = withPart(row?.parts ?? [], { quantity: item.quantity, unit: item.unit });
    const also = [...new Set([...(row?.also ?? []), written])].filter((name) => name !== key);
    // Both names are somebody's own words: show the one in the reader's language.
    const name = row && (stem(row.name) === written || !isInLang(item.name)) ? row.name : item.name;
    rows.set(key, { key, also, name, aisle: row?.aisle ?? aisleOf(item), parts, amount: amountOf(parts) });
  }
  return [...rows.values()];
}

export const atHome = (pantry: string[], name: string) => pantry.some((mark) => isMarked(mark, name));
