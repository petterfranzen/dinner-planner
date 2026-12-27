import { parseIngredientLine } from "./ingredientParser.js";
import { MOST_SERVINGS, RECIPE_LIMITS, recipeSizeError } from "./recipeSize.js";
import type { ParsedIngredient } from "../types.js";
import { say } from "../messages.js";

// Reads the recipe out of a fetched page. The page is untrusted and up to 2 MB,
// so every step here takes time in proportion to the page's length, whatever is
// in it:
//   - no regex that can scan ahead from one starting point past the next one
//     (`<script[^>]+type` over "<script <script ..." is quadratic);
//   - nested values are walked with an explicit stack, not recursion, so depth
//     costs nothing extra and cannot overflow the call stack;
//   - what comes out is within RECIPE_LIMITS, so it is small.
// It runs in a process of its own with a time and memory limit (see importProcess.ts), which is
// what holds if one of these is ever missed.

export class RecipeImportError extends Error {
  status: number;
  constructor(message: string, status = 422) {
    super(message);
    this.status = status;
  }
}

/** What to do when a page can't be fetched or read here. Names the form's second way. */
export const PASTE_INSTEAD =
  say('Open the recipe in your own browser, copy it, and paste it under "Paste a copied recipe".');

/** What a page says about its recipe, within RECIPE_LIMITS. */
export interface PageRecipe {
  title: string;
  servings: number;
  instructions: string;
  ingredients: ParsedIngredient[];
  /** How many ingredient lines were too long to keep whole. */
  shortenedIngredients: number;
}

// --- finding the JSON-LD ---------------------------------------------------

// Tolerates the "+" being HTML-entity-encoded (arla.se emits
// type="application/ld&#x2B;json", which a plain literal "+" silently misses -
// found while testing against a real Arla Köket page).
const LD_JSON_TYPE = /[\s"'/]type\s*=\s*(["'])application\/ld(?:\+|&#x2b;|&#43;|&plus;)json\1/i;

/** The text of each <script type="application/ld+json">, in page order. */
function* ldJsonBlocks(html: string): Generator<string> {
  const open = /<script/gi;
  const close = /<\/script/gi;
  while (open.exec(html)) {
    const tagEnd = html.indexOf(">", open.lastIndex);
    if (tagEnd === -1) return;
    const attributes = html.slice(open.lastIndex, tagEnd);
    open.lastIndex = tagEnd + 1;
    if (!LD_JSON_TYPE.test(attributes)) continue;
    close.lastIndex = tagEnd + 1;
    const end = close.exec(html);
    if (!end) return;
    yield html.slice(tagEnd + 1, end.index);
    open.lastIndex = close.lastIndex;
  }
}

function parseJson(raw: string): unknown {
  try {
    return JSON.parse(raw);
  } catch {
    return undefined; // malformed block on the page - skip, don't fail the whole import
  }
}

type JsonObject = Record<string, unknown>;

const isObject = (value: unknown): value is JsonObject =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * Every value inside nested arrays, in order, without the arrays. `inside` may
 * name an array within an object to walk next.
 */
function* flatten(root: unknown, inside?: (value: JsonObject) => unknown): Generator<unknown> {
  const stack: { items: unknown[]; next: number }[] = [{ items: [root], next: 0 }];
  while (stack.length > 0) {
    const level = stack[stack.length - 1];
    if (level.next >= level.items.length) {
      stack.pop();
      continue;
    }
    const value = level.items[level.next++];
    if (Array.isArray(value)) {
      stack.push({ items: value, next: 0 });
      continue;
    }
    yield value;
    const more = inside && isObject(value) ? inside(value) : undefined;
    if (Array.isArray(more)) stack.push({ items: more, next: 0 });
  }
}

// --- finding the picture ---------------------------------------------------

/** Pictures worth trying: a page can list hundreds, usually the same one in many sizes. */
const MOST_PICTURES = 3;
const MAX_ADDRESS = 2048;

/** What the page shows when it is shared: og:image, or twitter:image. */
function* sharedPictures(html: string): Generator<string> {
  const open = /<meta(?=[\s/])/gi;
  while (open.exec(html)) {
    const tagEnd = html.indexOf(">", open.lastIndex);
    if (tagEnd === -1) return;
    const attributes = html.slice(open.lastIndex, Math.min(tagEnd, open.lastIndex + 2 * MAX_ADDRESS));
    open.lastIndex = tagEnd + 1;
    if (!/(?:property|name)\s*=\s*["']?(?:og|twitter):image(?::src|:url|:secure_url)?["'\s/]/i.test(attributes)) continue;
    const content = /[\s"'/]content\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(attributes);
    if (content) yield content[1] ?? content[2];
  }
}

/** The addresses of the recipe's own pictures, then of the page's, as full links. */
function pictureAddresses(node: JsonObject, html: string, pageUrl: string): string[] {
  const found = new Set<string>();
  const add = (address: unknown) => {
    if (typeof address !== "string" || !address.trim() || address.length > MAX_ADDRESS) return;
    try {
      found.add(new URL(address.trim().replaceAll("&amp;", "&"), pageUrl).href);
    } catch {
      // not an address
    }
  };
  for (const image of flatten(node.image)) {
    if (found.size >= MOST_PICTURES) break;
    if (isObject(image)) for (const address of flatten([image.url ?? image.contentUrl])) add(address);
    else add(image);
  }
  const own = [...found].slice(0, MOST_PICTURES - 1); // leaves room for the page's
  found.clear();
  own.forEach((address) => found.add(address));
  for (const address of sharedPictures(html)) {
    if (found.size >= MOST_PICTURES) break;
    add(address);
  }
  return [...found];
}

function hasType(obj: JsonObject, type: string): boolean {
  const t = obj["@type"];
  return Array.isArray(t) ? t.includes(type) : t === type;
}

function findRecipe(html: string): JsonObject | null {
  for (const block of ldJsonBlocks(html)) {
    for (const node of flatten(parseJson(block), (value) => value["@graph"])) {
      if (isObject(node) && hasType(node, "Recipe")) return node;
    }
  }
  return null;
}

// --- reading the recipe ----------------------------------------------------

/**
 * The texts of schema.org recipeInstructions (strings, HowToStep, HowToSection,
 * or one big string), as ordered lines.
 */
function instructionLines(value: unknown): string[] {
  const lines: string[] = [];
  const steps = (obj: JsonObject) => (hasType(obj, "HowToSection") ? obj.itemListElement : undefined);
  for (const item of flatten(value, steps)) {
    if (typeof item === "string") {
      for (const line of splitInstructionText(item)) lines.push(line);
    } else if (isObject(item)) {
      const line = stepText(item, Array.isArray(steps(item)));
      if (line !== null) lines.push(line);
    }
  }
  return lines;
}

// Some sites put the whole method as one newline/HTML-separated string.
function splitInstructionText(value: string): string[] {
  return value
    .split(/\r?\n|<\/p>|<br\s*\/?>/i)
    .map((s) => s.replace(/<[a-z/!][^<>]*>/gi, "").trim())
    .filter(Boolean);
}

/** The heading of a HowToSection with steps, or the text of a HowToStep-like object. */
function stepText(obj: JsonObject, isSection: boolean): string | null {
  if (isSection) return typeof obj.name === "string" ? `${obj.name}:` : null;
  const text = [obj.text, obj.name].find((v) => typeof v === "string") as string | undefined;
  return text === undefined ? null : text.trim();
}

const DEFAULT_SERVINGS = 4; // when the site doesn't say

function servingsOf(value: unknown): number {
  for (const candidate of flatten(value)) {
    if (typeof candidate === "number" && candidate > 0 && candidate <= MOST_SERVINGS) return candidate;
    const match = typeof candidate === "string" ? candidate.match(/\d+(?:[.,]\d+)?/) : null;
    const servings = match ? Number(match[0].replace(",", ".")) : 0;
    if (servings > 0 && servings <= MOST_SERVINGS) return servings;
  }
  return DEFAULT_SERVINGS;
}

/** Text cut to `max` characters, between two words if there is a space late enough. */
export function cut(text: string, max: number): string {
  if (text.length <= max) return text;
  const kept = text.slice(0, max - 1);
  const space = kept.lastIndexOf(" ");
  const end = space > max / 2 ? space : kept.length;
  // Not between the two halves of an emoji.
  return `${kept.slice(0, end).replace(/[\uD800-\uDBFF]$/, "").trimEnd()}…`;
}

/**
 * One ingredient line. Some sites put a remark or half a method on it, which
 * shouldn't cost the whole recipe: the line, and the name taken from it, are cut
 * to what can be stored.
 */
export function ingredientOf(line: string): { ingredient: ParsedIngredient; shortened: boolean } {
  const parsed = parseIngredientLine(line);
  const rawText = cut(parsed.rawText, RECIPE_LIMITS.ingredientTextMax);
  const name = cut(parsed.name, RECIPE_LIMITS.ingredientNameMax);
  return {
    ingredient: { ...parsed, rawText, name },
    shortened: rawText !== parsed.rawText || name !== parsed.name,
  };
}

function ingredientLines(value: unknown): string[] {
  const lines: string[] = [];
  for (const line of flatten(value)) {
    if (typeof line === "string" && line.trim() !== "") lines.push(line);
    // One over is enough for recipeSizeError to refuse it.
    if (lines.length > RECIPE_LIMITS.ingredientCountMax) break;
  }
  return lines;
}

/** The recipe a page publishes as JSON-LD. Throws a RecipeImportError without one. */
export const parseRecipePage = (html: string): PageRecipe => readRecipePage(html, "https://localhost/").recipe;

/** The same, and where its pictures are, best first. Nothing about those addresses has been checked. */
export function readRecipePage(html: string, pageUrl: string): { recipe: PageRecipe; pictures: string[] } {
  const node = findRecipe(html);
  if (!node) {
    throw new RecipeImportError(
      `${say(
        "Could not find recipe data (schema.org/Recipe structured data) on that page. This site may not publish it, or the page may not actually be a single recipe.",
      )} ${PASTE_INSTEAD}`,
      422,
    );
  }
  const lines = ingredientLines(node.recipeIngredient ?? node.ingredients).map(ingredientOf);
  if (lines.length === 0) {
    throw new RecipeImportError(
      `${say("Found a recipe on that page, but it has no ingredient list we could read.")} ${PASTE_INSTEAD}`,
      422,
    );
  }
  const recipe: PageRecipe = {
    title: typeof node.name === "string" ? node.name : "Imported recipe",
    servings: servingsOf(node.recipeYield),
    instructions: instructionLines(node.recipeInstructions).join("\n"),
    ingredients: lines.map((line) => line.ingredient),
    shortenedIngredients: lines.filter((line) => line.shortened).length,
  };
  // The route checks again; here it keeps a huge result from being copied out.
  const error = recipeSizeError({ ...recipe, sourceUrl: null, sourceSite: null });
  if (error) throw new RecipeImportError(error, 400);
  return { recipe, pictures: pictureAddresses(node, html, pageUrl) };
}
