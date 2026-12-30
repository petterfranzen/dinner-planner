import { currentLang, texts } from "../i18n";
import { allNames, NOT_ITS_LAST_WORD } from "./sameWords";

/**
 * Reads one ingredient line ("2 dl mjölk", "1 1/2 tsp salt") the way the
 * server does (backend/src/services/ingredientParser.ts), so the recipe draws
 * itself while it is typed and saves exactly what it showed. It also knows a
 * few packages the server takes for part of the name: kruka, påse, tin.
 */
export interface ParsedLine {
  rawText: string;
  quantity: number | null;
  /** The second number of a range: 3 in "2-3 morötter". */
  most?: number;
  unit: string | null;
  name: string;
}

const FRACTIONS: Record<string, number> = { "½": 0.5, "⅓": 1 / 3, "⅔": 2 / 3, "¼": 0.25, "¾": 0.75, "⅛": 0.125, "⅜": 0.375, "⅝": 0.625, "⅞": 0.875 };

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
unit("knippe", "knippen");
unit("nypa", "nypor");
unit("kruka", "krukor");
unit("cup", "cups");
unit("tbsp", "tbsps", "tablespoon", "tablespoons");
unit("tsp", "tsps", "teaspoon", "teaspoons");
unit("oz", "ounce", "ounces");
unit("lb", "lbs", "pound", "pounds");
unit("clove", "cloves");
unit("can", "cans");
unit("tin", "tins");
unit("package", "packages", "pkg");
unit("bunch", "bunches");
unit("slice", "slices");
unit("pinch", "pinches");
unit("dash");
unit("pint", "pints");
unit("quart", "quarts");
unit("port", "portion", "portioner");
unit("påse", "påsar");

const AMOUNT = /^(\d+\s+\d+\/\d+|\d+\/\d+|\d+(?:[.,]\d+)?\s*[½⅓⅔¼¾⅛⅜⅝⅞]?|[½⅓⅔¼¾⅛⅜⅝⅞])\s*/;

function amountOf(token: string): number | null {
  const fraction = token.match(/[½⅓⅔¼¾⅛⅜⅝⅞]/)?.[0];
  const rest = token.replace(/[½⅓⅔¼¾⅛⅜⅝⅞]/, "").trim();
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
  const upTo = text.slice(match[0].length).match(/^(?:-|–|to|till)\s*(\d+(?:[.,]\d+)?)\s*/);
  let rest = text.slice(match[0].length + (upTo?.[0].length ?? 0));
  const word = rest.match(/^([a-zåäö]+)\.?(?:\s+|$)/i);
  const known = word && Object.hasOwn(UNITS, word[1].toLowerCase()) ? UNITS[word[1].toLowerCase()] : null;
  if (known && word) rest = rest.slice(word[0].length);
  return { rawText: text, quantity, ...(upTo && { most: Number(upTo[1].replace(",", ".")) }), unit: known, name: rest.trim() || text };
}

const NICE = [
  [0, ""],
  [0.25, "¼"],
  [1 / 3, "⅓"],
  [0.5, "½"],
  [2 / 3, "⅔"],
  [0.75, "¾"],
  [1, ""],
] as const;
/** For when those are too far off: 1.1 tsk is not 1 tsk, and 0.1 tsk is not nothing. */
const FINE = [...NICE, [0.125, "⅛"], [0.375, "⅜"], [0.625, "⅝"], [0.875, "⅞"]] as const;
/** Read off a jug or a scale, where 1.1 can be seen between the lines. */
const IN_TENTHS = new Set(["dl", "oz", "lb"]);
const WEIGHED = new Set(["g", "ml", "kg", "l", "cl"]);

const PLURAL: Record<string, string> = { nypa: "nypor", pinch: "pinches", klyfta: "klyftor", skiva: "skivor", burk: "burkar", påse: "påsar", kruka: "krukor", cup: "cups", clove: "cloves", can: "cans", tin: "tins", slice: "slices", bunch: "bunches", package: "packages" };

/** How finely a scale or a measuring jug is read: never more than 5 % from the real amount. */
function weighed(q: number, unitName: string): number {
  const large = unitName === "kg" || unitName === "l";
  const decimals = large ? (q >= 10 ? 1 : 2) : q >= 10 ? 0 : q >= 1 ? 1 : 2;
  if (!large && q >= 100) return Math.round(q / 5) * 5;
  return Number(q.toFixed(decimals));
}

const nearest = (part: number, all: readonly (readonly [number, string])[]) =>
  all.reduce((a, b) => (Math.abs(b[0] - part) < Math.abs(a[0] - part) ? b : a));

/** 1.2 in English, 1,2 in Swedish. */
const decimal = (n: number, lang = currentLang()) => (lang === "sv" ? String(n).replace(".", ",") : String(n));

/** An amount as a cook would write it: 1½ dl, 450 g, 1.2 kg. Always the nearest one, up or down, and a plain fraction only when it is within 5 %. */
export function formatAmount(quantity: number | null, unitName: string | null): string {
  if (quantity === null) return "";
  let q = quantity;
  let u = unitName;
  if (u === "g" && weighed(q, u) >= 1000) [q, u] = [q / 1000, "kg"];
  else if (u === "ml" && weighed(q, u) >= 1000) [q, u] = [q / 1000, "l"];
  else if (u === "kg" && q < 0.1 && !isExact(q)) [q, u] = [q * 1000, "g"];
  else if (u === "l" && q < 0.1 && !isExact(q)) [q, u] = [q * 1000, "ml"];
  let value: number;
  let shown: string;
  if (u && WEIGHED.has(u)) {
    value = weighed(q, u);
    shown = decimal(value);
  } else {
    const whole = Math.floor(q);
    const part = q - whole;
    let [near, sign] = nearest(part, NICE);
    const plain = Math.abs(near - part) <= q * 0.05;
    if (!plain) [near, sign] = nearest(part, FINE);
    value = whole + near;
    shown = `${Math.floor(value) || ""}${sign}`;
    if (!plain && u && IN_TENTHS.has(u) && value !== q) {
      value = Number(q.toFixed(q >= 1 ? 1 : 2));
      shown = decimal(value);
    }
  }
  if (value === 0) return texts().recipe.aLittle;
  return u ? `${shown}\u00a0${value > 1 ? (PLURAL[u] ?? u) : u}` : shown;
}

/** What can be compared: grams with kilos, spoons with decilitres. Anything else only with itself. */
const SIZES: Record<string, ["weight" | "volume", number]> = {
  g: ["weight", 1], kg: ["weight", 1000], oz: ["weight", 28.35], lb: ["weight", 453.6],
  krm: ["volume", 1], ml: ["volume", 1], tsp: ["volume", 4.93], tsk: ["volume", 5], cl: ["volume", 10], tbsp: ["volume", 14.79], msk: ["volume", 15],
  dl: ["volume", 100], cup: ["volume", 236.6], pint: ["volume", 473], quart: ["volume", 946], l: ["volume", 1000],
};
interface Amount {
  quantity: number | null;
  unit: string | null;
}
function totals(amounts: Amount[]): Map<string, number> {
  const sums = new Map<string, number>();
  for (const { quantity, unit: name } of amounts) {
    if (quantity === null) continue;
    const [kind, size] = SIZES[name ?? ""] ?? [name ?? "", 1];
    sums.set(kind, (sums.get(kind) ?? 0) + quantity * size);
  }
  return sums;
}

/** Whether more is needed than there was. An amount nobody knew can't have grown. */
export function needsMore(had: Amount[], need: Amount[]): boolean {
  const before = totals(had);
  return before.size > 0 && [...totals(need)].some(([kind, sum]) => sum > (before.get(kind) ?? 0) * 1.01);
}

/** Whether two decimals say it all: 0.05 l does, 0.033 l is better as 33 ml. */
const isExact = (q: number) => Math.abs(q * 100 - Math.round(q * 100)) < 1e-6;

/** One line for the editor, from what is stored. */
export const lineOf = (i: { quantity: number | null; unit: string | null; name: string }, lang = currentLang()) =>
  [i.quantity === null ? null : decimal(Math.round(i.quantity * 1000) / 1000, lang), i.unit, i.name].filter(Boolean).join(" ");

/** The same line whichever language its decimals were written in. */
const sameLine = (line: string) => line.trim().replace(/^(\d+),(?=\d)/, "$1.");

/**
 * The editor's lines, read back. A recipe's own units ("stor burk") are not in
 * the table above, so a line nobody changed stays exactly what is stored, with
 * the words it was written in, and a changed one keeps the unit it had.
 */
export function readLines(lines: string[], stored: { raw_text: string; quantity: number | null; unit: string | null; name: string }[]): ParsedLine[] {
  const before = new Map<string, typeof stored>();
  for (const i of stored) before.set(sameLine(lineOf(i)), [...(before.get(sameLine(lineOf(i))) ?? []), i]);
  // "Nypa salt" has no number, so a unit from the table isn't seen in it either.
  const own = stored.flatMap(({ unit: u, quantity }) => (u && (quantity === null || !Object.hasOwn(UNITS, u.toLowerCase())) ? [u] : [])).sort((a, b) => b.length - a.length);
  return lines.map((line) => {
    const read = parseLine(line);
    // Two lines can read the same and have been written differently: each takes its own.
    const alike = before.get(sameLine(line));
    const same = alike && alike.length > 1 ? alike.shift() : alike?.[0];
    // Older recipes can hold a longer original than the server now takes.
    if (same) return { rawText: same.raw_text && same.raw_text.length <= 500 ? same.raw_text : read.rawText, quantity: same.quantity, unit: same.unit, name: same.name };
    const kept = read.unit === null && own.find((u) => read.name.toLowerCase().startsWith(`${u.toLowerCase()} `));
    return kept ? { ...read, unit: kept, name: read.name.slice(kept.length).trim() } : read;
  });
}

/** The words that identify an ingredient, for matching what is at home. */
export const stem = (name: string) =>
  name
    .toLowerCase()
    .replace(/\([^)]*\)/g, " ")
    .replace(/,.*$/, "")
    .replace(/\s+/g, " ")
    .trim();

/** Whether what someone typed ("lax", "gul lök") covers an ingredient ("laxfilé"), in either language. */
export function sameFood(have: string, ingredient: string): boolean {
  const typed = allNames(stem(have)).map(singular).filter((word) => word.length > 1);
  return allNames(stem(ingredient)).some((name) =>
    name.split(" ").some((_, i, words) => typed.some((word) => words.slice(i).join(" ").startsWith(word))),
  );
}

/** Whether a mark in the pantry is this ingredient: "lök" covers "gul lök" and "yellow onion", but "ris" not "riskakor". */
export function isMarked(mark: string, ingredient: string): boolean {
  const a = singular(stem(mark));
  if (a.length < 2) return false;
  const names = allNames(stem(ingredient));
  return names.includes(stem(mark)) || names.some((name) => {
    const words = NOT_ITS_LAST_WORD.test(name) ? [name] : name.split(" ");
    return words.some((_, i) => singular(words.slice(i).join(" ")) === a);
  });
}

/** "Peppar" and "pepper" have no ending to take off, and are not always the same food. Nor has "chicken": "chick" is in "chickpeas". */
const singular = (word: string) =>
  word.length > 5 && !/(?:pepp[ae]r|chicken)$/.test(word) ? word.replace(/(?:erna|arna|orna|ar|er|or|en|et|es|s)$/, "") : word;
