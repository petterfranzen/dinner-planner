/**
 * Reads one ingredient line ("2 dl mjölk", "1 1/2 tsp salt") the way the
 * server does (backend/src/services/ingredientParser.ts), so the recipe draws
 * itself while it is typed and saves exactly what it showed. It also knows a
 * few packages the server takes for part of the name: kruka, påse.
 */
export interface ParsedLine {
  rawText: string;
  quantity: number | null;
  unit: string | null;
  name: string;
}

const FRACTIONS: Record<string, number> = { "½": 0.5, "⅓": 1 / 3, "⅔": 2 / 3, "¼": 0.25, "¾": 0.75, "⅛": 0.125 };

const UNITS: Record<string, string> = {};
const unit = (canonical: string, ...aliases: string[]) => [canonical, ...aliases].forEach((a) => (UNITS[a] = canonical));
unit("g", "gram", "grams", "gr");
unit("kg", "kilo", "kilogram", "kilograms");
unit("ml", "milliliter", "milliliters", "millilitre", "millilitres");
unit("cl");
unit("dl");
unit("l", "liter", "liters", "litre", "litres");
unit("msk", "matsked", "matskedar");
unit("tsk", "tesked", "teskedar");
unit("krm", "kryddmått");
unit("st", "styck", "stycken");
unit("burk", "burkar");
unit("förp", "förpackning", "förpackningar");
unit("paket");
unit("klyfta", "klyftor");
unit("skiva", "skivor");
unit("knippe");
unit("kruka", "krukor");
unit("cup", "cups");
unit("tbsp", "tablespoon", "tablespoons");
unit("tsp", "teaspoon", "teaspoons");
unit("oz", "ounce", "ounces");
unit("lb", "lbs", "pound", "pounds");
unit("clove", "cloves");
unit("can", "cans");
unit("tin", "tins");
unit("package", "packages", "pkg");
unit("bunch", "bunches");
unit("slice", "slices");
unit("pinch");
unit("dash");
unit("pint", "pints");
unit("quart", "quarts");
unit("port", "portion", "portioner");
unit("påse", "påsar");

const AMOUNT = /^(\d+\s+\d+\/\d+|\d+\/\d+|\d+(?:[.,]\d+)?\s*[½⅓⅔¼¾⅛]?|[½⅓⅔¼¾⅛])\s*/;

function amountOf(token: string): number | null {
  const fraction = token.match(/[½⅓⅔¼¾⅛]/)?.[0];
  const rest = token.replace(/[½⅓⅔¼¾⅛]/, "").trim();
  let total = fraction ? FRACTIONS[fraction] : 0;
  for (const part of rest.split(/\s+/).filter(Boolean)) {
    const [top, bottom] = part.split("/");
    total += bottom ? Number(top) / Number(bottom) : Number(top.replace(",", "."));
  }
  return Number.isFinite(total) ? total : null;
}

export function parseLine(raw: string): ParsedLine {
  const text = raw.trim().replace(/^[-•*]\s*/, "").replace(/\s+/g, " ");
  const match = text.match(AMOUNT);
  if (!match) return { rawText: text, quantity: null, unit: null, name: text };
  const quantity = amountOf(match[1]);
  // A range ("2-3 morötter") keeps its first number, as on the server.
  let rest = text.slice(match[0].length).replace(/^(?:-|–|to|till)\s*\d+(?:[.,]\d+)?\s*/, "");
  const word = rest.match(/^([a-zåäö]+)\.?(?:\s+|$)/i);
  const known = word && Object.hasOwn(UNITS, word[1].toLowerCase()) ? UNITS[word[1].toLowerCase()] : null;
  if (known && word) rest = rest.slice(word[0].length);
  return { rawText: text, quantity, unit: known, name: rest.trim() || text };
}

const NICE = [
  [0.25, "¼"],
  [1 / 3, "⅓"],
  [0.5, "½"],
  [2 / 3, "⅔"],
  [0.75, "¾"],
] as const;
const WEIGHED = new Set(["g", "ml", "kg", "l", "cl"]);

const PLURAL: Record<string, string> = { klyfta: "klyftor", skiva: "skivor", burk: "burkar", påse: "påsar", kruka: "krukor", cup: "cups", clove: "cloves", can: "cans", tin: "tins", slice: "slices", bunch: "bunches", package: "packages" };

/** An amount as a cook would write it: 1½ dl, 450 g, 1,2 kg. */
export function formatAmount(quantity: number | null, unitName: string | null): string {
  if (quantity === null) return "";
  let q = quantity;
  let u = unitName;
  if (u === "g" && q >= 1000) [q, u] = [q / 1000, "kg"];
  if (u === "ml" && q >= 1000) [q, u] = [q / 1000, "l"];
  let shown: string;
  if (u && WEIGHED.has(u)) {
    const step = q >= 100 ? 5 : q >= 10 ? 1 : 0.1;
    shown = String(Math.round(Math.round(q / step) * step * 10) / 10);
  } else {
    let whole = Math.floor(q + 0.04);
    const part = q - whole;
    const nice = part < 0.09 ? null : NICE.reduce((a, b) => (Math.abs(b[0] - part) < Math.abs(a[0] - part) ? b : a));
    if (nice && Math.abs(nice[0] - part) > 0.13) whole += 1;
    const tail = nice && Math.abs(nice[0] - part) <= 0.13 ? nice[1] : "";
    shown = whole === 0 && !tail ? "a little" : `${whole || ""}${tail}`;
  }
  return u ? `${shown}\u00a0${q > 1 ? (PLURAL[u] ?? u) : u}` : shown;
}

/** One line for the editor, from what is stored. */
export const lineOf = (i: { quantity: number | null; unit: string | null; name: string }) =>
  [i.quantity === null ? null : String(Math.round(i.quantity * 1000) / 1000), i.unit, i.name].filter(Boolean).join(" ");

/** The words that identify an ingredient, for matching what is at home. */
export const stem = (name: string) =>
  name
    .toLowerCase()
    .replace(/\([^)]*\)/g, " ")
    .replace(/,.*$/, "")
    .replace(/\s+/g, " ")
    .trim();

/** Whether what someone typed or marked ("lax", "gul lök") covers an ingredient ("laxfilé"). */
export function sameFood(have: string, ingredient: string): boolean {
  const a = singular(stem(have));
  const b = stem(ingredient);
  return a.length > 1 && b.split(" ").some((_, i, words) => words.slice(i).join(" ").startsWith(a));
}

/** Whether a mark in the pantry is this ingredient: "lök" covers "gul lök", but "ris" not "riskakor". */
export function isMarked(mark: string, ingredient: string): boolean {
  const a = singular(stem(mark));
  const words = stem(ingredient).split(" ");
  return a.length > 1 && words.some((_, i) => singular(words.slice(i).join(" ")) === a);
}

const singular = (word: string) =>
  word.length > 5 ? word.replace(/(?:erna|arna|orna|ar|er|or|en|et|es|s)$/, "") : word;
