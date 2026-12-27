import { Readable } from "node:stream";
import { Router } from "express";
import { db } from "../db.js";
import { atRowLimit, ownerId } from "../owner.js";
import { isBlank, isOptionalNumber, isPlainObject, optionalText } from "../requestBody.js";
import { memoryBudget } from "../middleware/memoryBudget.js";
import { PHOTO_BYTES, PHOTO_COLUMNS, PHOTO_JOIN, photoOf, withPhoto, type PhotoRow } from "../photos.js";
import { categorize, parseIngredientLine } from "../services/ingredientParser.js";
import { pictureFromUpload } from "../services/pictureProcess.js";
import { importRecipeFromUrl, readPastedRecipe } from "../services/importProcess.js";
import { RecipeImportError } from "../services/recipePage.js";
import {
  MOST_SERVINGS,
  overStorageLimit,
  overStorageLimitOnEdit,
  RECIPE_LIMITS,
  recipeCap,
  recipeSizeError,
  STORAGE_LIMIT_MESSAGE,
  type SizedRecipe,
} from "../services/recipeLimits.js";
import { ROW_BYTES, sentBytes, shortened, textError } from "../services/textLimits.js";
import { isStale, recipeVersion } from "../services/version.js";
import type { ParsedIngredient, RecipeIngredientRow, RecipeRow, RecipeWithIngredients } from "../types.js";
import { say } from "../messages.js";

export const recipesRouter = Router();

// Everything but the owner, which no client needs. The list deliberately omits
// instructions: a page of every recipe must not pull a megabyte of instructions
// per row into memory - that over-fetch is what let large recipes crash the
// backend, and the source link, which can be long too and is only shown with
// the opened recipe. An older over-long title is shortened. The single-recipe
// endpoint, which the UI opens on demand, returns everything as stored.
const RECIPE_LIST_COLUMNS = `r.id, ${shortened("r.title", RECIPE_LIMITS.titleMax)} AS title, r.servings,
  ${shortened("r.source_site", RECIPE_LIMITS.sourceSiteMax)} AS source_site, r.created_at, r.import_key`;
const RECIPE_DETAIL_COLUMNS =
  "r.id, r.title, r.servings, r.source_url, r.source_site, r.created_at, r.import_key, r.instructions";

interface ManualIngredientInput {
  rawText?: unknown;
  quantity?: unknown;
  unit?: unknown;
  name?: unknown;
}

/** What gets stored for one recipe, whether typed in or imported. */
interface NewRecipe {
  title: string;
  servings: number;
  instructions: string;
  ingredients: ParsedIngredient[];
  sourceUrl: string | null;
  sourceSite: string | null;
  importKey?: string | null;
}

const atRecipeLimit = (owner: number | null) => atRowLimit("recipe", owner, recipeCap());

const recipeLimitResponse = { error: say("Recipe limit reached - delete some recipes to add more.") };

/** Writes one recipe's ingredient rows, in order. */
function insertIngredients(recipeId: number, ingredients: ParsedIngredient[]): void {
  const stmt = db.prepare(
    `INSERT INTO recipe_ingredient (recipe_id, position, raw_text, quantity, unit, name, category)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  );
  ingredients.forEach((ing, index) =>
    stmt.run(recipeId, index, ing.rawText, ing.quantity, ing.unit, ing.name, ing.category),
  );
}

function insertRecipe(recipe: NewRecipe, owner: number | null): number {
  const { title, servings, instructions, ingredients, sourceUrl, sourceSite } = recipe;
  const insertRecipeStmt = db.prepare(
    `INSERT INTO recipe (user_id, title, servings, instructions, source_url, source_site, import_key)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  );

  const txn = db.transaction(() => {
    const info = insertRecipeStmt.run(
      owner, title, servings, instructions, sourceUrl, sourceSite, recipe.importKey ?? null,
    );
    const recipeId = Number(info.lastInsertRowid);
    insertIngredients(recipeId, ingredients);
    return recipeId;
  });

  return txn();
}

/** Rewrites a recipe in place, keeping its id so planned meals keep pointing at it. */
function updateRecipe(id: number, recipe: NewRecipe): void {
  const { title, servings, instructions, ingredients, sourceUrl, sourceSite } = recipe;
  const txn = db.transaction(() => {
    db.prepare(
      `UPDATE recipe SET title = ?, servings = ?, instructions = ?, source_url = ?, source_site = ?
       WHERE id = ?`,
    ).run(title, servings, instructions, sourceUrl, sourceSite, id);
    db.prepare(`DELETE FROM recipe_ingredient WHERE recipe_id = ?`).run(id);
    insertIngredients(id, ingredients);
  });

  txn();
}

/** The size-rule fields (see recipeLimits.ts) of an already-stored recipe. */
function storedSize(recipe: RecipeWithIngredients): SizedRecipe {
  return {
    title: recipe.title,
    instructions: recipe.instructions,
    sourceUrl: recipe.source_url,
    sourceSite: recipe.source_site,
    ingredients: recipe.ingredients.map((ing) => ({ name: ing.name, rawText: ing.raw_text, unit: ing.unit })),
  };
}

function getRecipeWithIngredients(id: number, owner: number | null): RecipeWithIngredients | null {
  const recipe = db.prepare(`SELECT ${RECIPE_DETAIL_COLUMNS} FROM recipe r WHERE id = ? AND user_id IS ?`).get(id, owner) as
    | RecipeRow
    | undefined;
  if (!recipe) return null;
  const ingredients = db
    .prepare(`SELECT * FROM recipe_ingredient WHERE recipe_id = ? ORDER BY position`)
    .all(id) as RecipeIngredientRow[];
  return { ...recipe, ingredients, version: recipeVersion({ ...recipe, ingredients }), photo: photoOf(id) };
}

const roomForAll = memoryBudget.reserve((req) => {
  const { bytes } = db
    .prepare(
      `SELECT COALESCE(SUM(${sentBytes("title", RECIPE_LIMITS.titleMax)}
                           + ${sentBytes("source_site", RECIPE_LIMITS.sourceSiteMax)} + COALESCE(OCTET_LENGTH(import_key), 0) + ${ROW_BYTES + PHOTO_BYTES}
                           + COALESCE((SELECT OCTET_LENGTH(credit) FROM recipe_photo WHERE recipe_id = recipe.id), 0)), 0) AS bytes
       FROM recipe WHERE user_id IS ?`,
    )
    .get(ownerId(req)) as { bytes: number };
  return bytes;
});

// As stored, so an older recipe can be far larger than a new one.
const roomForOne = memoryBudget.reserve((req) => {
  const row = db
    .prepare(
      `SELECT OCTET_LENGTH(title) + OCTET_LENGTH(instructions) + COALESCE(OCTET_LENGTH(source_url), 0)
              + (SELECT COALESCE(SUM(OCTET_LENGTH(raw_text) + OCTET_LENGTH(name) + COALESCE(OCTET_LENGTH(unit), 0)
                                     + ${ROW_BYTES}), 0)
                   FROM recipe_ingredient WHERE recipe_id = r.id) AS bytes
       FROM recipe r WHERE id = ? AND user_id IS ?`,
    )
    .get(Number(req.params.id), ownerId(req)) as { bytes: number } | undefined;
  return row?.bytes ?? 0;
});

recipesRouter.get("/", roomForAll, (req, res) => {
  const recipes = db
    .prepare(
      `SELECT ${RECIPE_LIST_COLUMNS}, COUNT(ri.id) AS ingredient_count, ${PHOTO_COLUMNS}
       FROM recipe r
       ${PHOTO_JOIN}
       LEFT JOIN recipe_ingredient ri ON ri.recipe_id = r.id
       WHERE r.user_id IS ?
       GROUP BY r.id
       ORDER BY r.created_at DESC`,
    )
    .all(ownerId(req)) as (PhotoRow & { id: number })[];
  res.json(recipes.map(withPhoto));
});

recipesRouter.get("/:id", roomForOne, (req, res) => {
  const id = Number(req.params.id);
  const recipe = getRecipeWithIngredients(id, ownerId(req));
  if (!recipe) return res.status(404).json({ error: say("Recipe not found") });
  res.json(recipe);
});

interface ManualRecipeBody {
  title?: unknown;
  servings?: unknown;
  instructions?: unknown;
  ingredients?: unknown;
  /** The version being edited (see version.ts). */
  version?: unknown;
}

interface NewRecipeBody extends ManualRecipeBody {
  /** Where the recipe comes from, for one drafted from a link or a file. */
  sourceUrl?: unknown;
  /** See import_key in schema.sql. */
  importKey?: unknown;
}

const RECIPE_CHANGED = say("Someone changed this recipe while you had it open.");

function manualRecipeError(body: ManualRecipeBody): string | null {
  if (isBlank(body.title)) return say("title is required");
  if (!isOptionalNumber(body.servings)) return "servings must be a number";
  if (typeof body.servings === "number" && body.servings > MOST_SERVINGS) return say("A recipe can serve {max} at most.", { max: MOST_SERVINGS });
  if (!Array.isArray(body.ingredients)) return say("at least one ingredient is required");
  if (body.ingredients.length === 0) return say("at least one ingredient is required");
  if (!body.ingredients.every(isPlainObject)) return "each ingredient must be an object";
  return null;
}

function toParsedIngredient(ing: ManualIngredientInput): ParsedIngredient {
  if (isBlank(ing.name)) {
    throw Object.assign(new Error(say("each ingredient needs a name")), { status: 400 });
  }
  const name = (ing.name as string).trim();
  const quantity = typeof ing.quantity === "number" ? ing.quantity : null;
  const unit = optionalText(ing.unit);
  return {
    rawText: optionalText(ing.rawText) ?? [quantity, unit, name].filter(Boolean).join(" "),
    quantity,
    unit,
    name,
    category: categorize(name),
  };
}

function servingsOrDefault(servings: unknown): number {
  return typeof servings === "number" && servings > 0 ? servings : 4;
}

function manualRecipe(
  body: ManualRecipeBody,
  ingredients: ParsedIngredient[],
  source: { url: string | null; site: string | null } = { url: null, site: null },
): NewRecipe {
  return {
    title: (body.title as string).trim(),
    servings: servingsOrDefault(body.servings),
    instructions: optionalText(body.instructions) ?? "",
    ingredients,
    sourceUrl: source.url,
    sourceSite: source.site,
  };
}

/** The web address a recipe comes from; the site's name is read from it, never taken on trust. */
function sourceOf(sourceUrl: unknown): { url: string | null; site: string | null } | null {
  if (sourceUrl == null || sourceUrl === "") return { url: null, site: null };
  if (typeof sourceUrl !== "string") return null;
  const text = sourceUrl.trim();
  const url = URL.canParse(text) ? new URL(text) : null;
  if (url === null || !["http:", "https:"].includes(url.protocol)) return null;
  return { url: text, site: url.hostname.replace(/^www\./, "") };
}

const IMPORT_KEY = /^[0-9a-f]{64}$/;

function importedBefore(key: string, owner: number | null): RecipeWithIngredients | null {
  const id = db.prepare(`SELECT MIN(id) FROM recipe WHERE import_key = ? AND user_id IS ?`).pluck().get(key, owner);
  return id === null ? null : getRecipeWithIngredients(id as number, owner);
}

// POST /api/recipes
// With an importKey the household already has, answers 200 with that recipe and adds
// nothing: importing a file again, or after a lost answer, never makes a second copy.
recipesRouter.post("/", (req, res) => {
  const body = req.body as NewRecipeBody;
  const error = manualRecipeError(body);
  if (error) return res.status(400).json({ error });
  const source = sourceOf(body.sourceUrl);
  if (source === null) return res.status(400).json({ error: say("sourceUrl must be a web address") });
  const importKey = body.importKey ?? null;
  if (importKey !== null && (typeof importKey !== "string" || !IMPORT_KEY.test(importKey))) {
    return res.status(400).json({ error: "importKey must be a SHA-256 in hex" });
  }

  const owner = ownerId(req);
  // Before the limits: a full household can still finish a repeated import.
  const already = importKey === null ? null : importedBefore(importKey, owner);
  if (already) return res.json(already);
  if (atRecipeLimit(owner)) return res.status(429).json(recipeLimitResponse);

  try {
    const ingredients = (body.ingredients as ManualIngredientInput[]).map(toParsedIngredient);
    const recipe = { ...manualRecipe(body, ingredients, source), importKey };
    const sizeError = recipeSizeError(recipe);
    if (sizeError) return res.status(400).json({ error: sizeError });
    if (overStorageLimit(owner, recipe)) return res.status(413).json({ error: STORAGE_LIMIT_MESSAGE });
    const id = insertRecipe(recipe, owner);
    res.status(201).json(getRecipeWithIngredients(id, owner));
  } catch (err) {
    const status = (err as { status?: number }).status ?? 500;
    res.status(status).json({ error: (err as Error).message });
  }
});

// PUT /api/recipes/:id
// Edits a recipe in place: only its household may, planned meals keep pointing at
// it, and the size and validation rules are the same as adding one.
recipesRouter.put("/:id", roomForOne, (req, res) => {
  const id = Number(req.params.id);
  const body = req.body as ManualRecipeBody;
  const error = manualRecipeError(body);
  if (error) return res.status(400).json({ error });

  const owner = ownerId(req);
  // Scoped to the owner: another user's recipe, or a missing one, is a 404.
  const previous = getRecipeWithIngredients(id, owner);
  if (!previous) return res.status(404).json({ error: say("Recipe not found") });
  if (isStale(body.version, previous.version)) return res.status(409).json({ error: RECIPE_CHANGED, current: previous });

  try {
    const ingredients = (body.ingredients as ManualIngredientInput[]).map(toParsedIngredient);
    const recipe = manualRecipe(body, ingredients, { url: previous.source_url, site: previous.source_site });
    const sizeError = recipeSizeError(recipe);
    if (sizeError) return res.status(400).json({ error: sizeError });
    if (overStorageLimitOnEdit(owner, storedSize(previous), recipe)) {
      return res.status(413).json({ error: STORAGE_LIMIT_MESSAGE });
    }
    updateRecipe(id, recipe);
    res.json(getRecipeWithIngredients(id, owner));
  } catch (err) {
    const status = (err as { status?: number }).status ?? 500;
    res.status(status).json({ error: (err as Error).message });
  }
});

recipesRouter.post("/import", async (req, res, next) => {
  const url = (req.body as { url?: unknown }).url;
  if (typeof url !== "string" || !url.trim()) {
    return res.status(400).json({ error: "url is required" });
  }
  // Checked again with the recipe, but there is no point in fetching it first.
  const urlError = textError("Recipe source URL", url.trim(), RECIPE_LIMITS.sourceUrlMax);
  if (urlError) return res.status(400).json({ error: urlError });
  if (atRecipeLimit(ownerId(req))) return res.status(429).json(recipeLimitResponse);
  try {
    const { picture: _, ...imported } = await importRecipeFromUrl(url.trim(), ownerId(req));
    const owner = ownerId(req);
    if (atRecipeLimit(owner)) return res.status(429).json(recipeLimitResponse);
    // Imported recipes obey the same size rules as typed-in ones, so a crafted
    // page cannot slip an over-large recipe past the caps.
    const sizeError = recipeSizeError(imported);
    if (sizeError) return res.status(400).json({ error: sizeError });
    if (overStorageLimit(owner, imported)) return res.status(413).json({ error: STORAGE_LIMIT_MESSAGE });
    const id = insertRecipe(imported, owner);
    res
      .status(201)
      .json({ ...getRecipeWithIngredients(id, owner), shortenedIngredients: imported.shortenedIngredients });
  } catch (err) {
    if (err instanceof RecipeImportError) {
      return res.status(err.status).json({ error: err.message });
    }
    next(err);
  }
});

/**
 * The page's picture for the form, as base64 of our own WebP: nothing is kept until
 * the form sends it back like any photo. Null if it can't be read: they add their own.
 */
const photoForForm = (picture: Buffer, owner: number | null) =>
  pictureFromUpload(Readable.from([picture]), owner, { waitMs: 5_000 }).then(
    ({ large }) => large.toString("base64"),
    () => null,
  );

// POST /api/recipes/draft
// Reads a recipe from a link, or one the person copied from a page in their own
// browser. Answers with a draft for the form and saves nothing: they check it, and
// save it with POST /.
recipesRouter.post("/draft", async (req, res, next) => {
  const { url, text } = req.body as { url?: unknown; text?: unknown };
  if (url !== undefined) {
    if (typeof url !== "string" || !url.trim()) return res.status(400).json({ error: "url is required" });
    const urlError = textError("Recipe source URL", url.trim(), RECIPE_LIMITS.sourceUrlMax);
    if (urlError) return res.status(400).json({ error: urlError });
    const owner = ownerId(req);
    if (atRecipeLimit(owner)) return res.status(429).json(recipeLimitResponse);
    try {
      const { sourceUrl, sourceSite, picture, ...recipe } = await importRecipeFromUrl(url.trim(), owner, { picture: true });
      const sizeError = recipeSizeError({ ...recipe, sourceUrl, sourceSite });
      if (sizeError) return res.status(400).json({ error: sizeError });
      const photo = picture && (await photoForForm(picture, owner));
      return res.json({ ...recipe, leftOut: [], source: { url: sourceUrl, site: sourceSite }, photo: photo || null });
    } catch (err) {
      if (err instanceof RecipeImportError) return res.status(err.status).json({ error: err.message });
      return next(err);
    }
  }
  if (typeof text !== "string" || !text.trim()) {
    return res.status(400).json({ error: say("Paste the recipe first.") });
  }
  const owner = ownerId(req);
  if (atRecipeLimit(owner)) return res.status(429).json(recipeLimitResponse);
  try {
    res.json(await readPastedRecipe(text, owner));
  } catch (err) {
    if (err instanceof RecipeImportError) {
      return res.status(err.status).json({ error: err.message });
    }
    next(err);
  }
});

recipesRouter.delete("/:id", (req, res) => {
  const id = Number(req.params.id);
  const owner = ownerId(req);
  if (req.query.version !== undefined) {
    const current = getRecipeWithIngredients(id, owner);
    if (current && isStale(req.query.version, current.version)) {
      return res.status(409).json({ error: RECIPE_CHANGED, current });
    }
  }
  const info = db.prepare(`DELETE FROM recipe WHERE id = ? AND user_id IS ?`).run(id, owner);
  if (info.changes === 0) return res.status(404).json({ error: say("Recipe not found") });
  res.status(204).send();
});

// Lets the manual-add form show a live preview of how a pasted free-text
// ingredient line ("2 dl mjölk") would be parsed, before the recipe is saved.
recipesRouter.post("/ingredients/parse-preview", (req, res) => {
  const text = (req.body as { text?: unknown }).text;
  if (text != null && typeof text !== "string") {
    return res.status(400).json({ error: "text must be a string" });
  }
  const textTooLong = textError("Ingredient text", text ?? null, RECIPE_LIMITS.ingredientTextMax);
  if (textTooLong) return res.status(400).json({ error: textTooLong });
  res.json(parseIngredientLine(text ?? ""));
});
