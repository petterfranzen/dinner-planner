import { texts, type Say, type Texts } from "../i18n";
import type { Crop } from "../types";
import { MOST_SERVINGS } from "./text";

/**
 * Reads a file of recipes (the format is described in the README). Everything
 * happens in the browser: nothing is sent until someone saves a recipe.
 */
export interface FileRecipe {
  /** Says which recipe this is, so that the same file can be used twice without making copies. */
  key: string;
  title: string;
  servings: number;
  /** One per line, as in the editor. */
  ingredients: string;
  method: string;
  sourceUrl: string | null;
  photo: Blob | null;
  /** The part of the photo a round picture should show. */
  crop: Crop | null;
  /** What to look at before saving. */
  notes: Say[];
}

export const FORMAT = "dinner-planner-recipes";
export const MOST_RECIPES = 500;
const MOST_BYTES = 150 * 1024 * 1024;
const PHOTO_TYPES = ["image/jpeg", "image/png", "image/webp"];

/** Something about the whole file, said in words meant for whoever chose it. */
export class FileProblem extends Error {
  constructor(readonly say: Say) {
    super(say(texts()));
  }
}

const words = (value: unknown) => (typeof value === "string" ? value.normalize("NFC").trim() : "");
const oneLine = (value: unknown) => words(value).replace(/\s+/g, " ");
const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

async function keyOf(parts: unknown[]): Promise<string> {
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify(parts)));
  return [...new Uint8Array(hash)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

function linkOf(value: string): string | null {
  try {
    const url = new URL(value);
    return /^https?:$/.test(url.protocol) && !url.username && !url.password && value.length <= 2048 ? value : null;
  } catch {
    return null;
  }
}

function photoOf(value: unknown): Blob | null {
  if (!isObject(value) || typeof value.data !== "string" || !PHOTO_TYPES.includes(value.type as string)) return null;
  try {
    const text = atob(value.data);
    const bytes = new Uint8Array(text.length);
    for (let i = 0; i < text.length; i++) bytes[i] = text.charCodeAt(i);
    return bytes.length ? new Blob([bytes], { type: value.type as string }) : null;
  } catch {
    return null; // Not base64.
  }
}

function cropOf(value: unknown): Crop | null {
  const { x, y, radius } = isObject(value) ? value : {};
  const within = (part: unknown, most: number): part is number => typeof part === "number" && part >= 0 && part <= most;
  return within(x, 1) && within(y, 1) && within(radius, 0.5) && radius > 0 ? { x, y, radius } : null;
}

async function recipeOf(value: unknown): Promise<FileRecipe> {
  const from = isObject(value) ? value : {};
  const title = oneLine(from.title);
  const lines = (Array.isArray(from.ingredients) ? from.ingredients : []).map(oneLine).filter(Boolean);
  const method = Array.isArray(from.instructions) ? from.instructions.map(oneLine).filter(Boolean).join("\n") : words(from.instructions);
  const link = words(from.sourceUrl);
  const sourceUrl = link ? linkOf(link) : null;
  const says = typeof from.servings === "number" && from.servings > 0;
  const serves = says && (from.servings as number) <= MOST_SERVINGS;
  const photo = photoOf(from.photo);
  const checks: unknown[] = [
    says && !serves && ((t: Texts) => t.file.tooManyServings(MOST_SERVINGS)),
    !says && ((t: Texts) => t.file.noServings),
    !method && ((t: Texts) => t.file.noMethod),
    link && !sourceUrl && ((t: Texts) => t.file.badLink),
    from.photo && !photo && ((t: Texts) => t.file.filePhotoUnfit),
  ];
  const notes = checks.filter((note): note is Say => typeof note === "function");
  return { key: await keyOf([title, link, lines, method]), title, servings: serves ? (from.servings as number) : 4, ingredients: lines.join("\n"), method, sourceUrl, photo, crop: photo && isObject(from.photo) ? cropOf(from.photo.crop) : null, notes };
}

export async function readRecipeFile(file: Blob): Promise<FileRecipe[]> {
  // Over plain http, as on a home network, browsers have nothing to make the keys with.
  if (!crypto.subtle) throw new FileProblem((t) => t.file.needsHttps);
  if (file.size > MOST_BYTES) throw new FileProblem((t) => t.file.tooLarge);
  let content: unknown;
  try {
    content = JSON.parse((await file.text()).replace(/^\uFEFF/, ""));
  } catch {
    throw new FileProblem((t) => t.file.unreadable);
  }
  if (!isObject(content) || content.format !== FORMAT || !Array.isArray(content.recipes)) throw new FileProblem((t) => t.file.notRecipes);
  if (content.version !== 1) throw new FileProblem((t) => t.file.otherVersion);
  if (content.recipes.length === 0) throw new FileProblem((t) => t.file.empty);
  const many = content.recipes.length;
  if (many > MOST_RECIPES) throw new FileProblem((t) => t.file.tooManyRecipes(many, MOST_RECIPES));
  const found = new Map<string, FileRecipe>();
  for (const value of content.recipes) {
    const recipe = await recipeOf(value);
    const same = found.get(recipe.key);
    if (!same) found.set(recipe.key, recipe);
    else if (!same.photo && recipe.photo) found.set(recipe.key, recipe);
  }
  return [...found.values()];
}
