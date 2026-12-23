import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import express from "express";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { once } from "node:events";
import { afterAll, afterEach, beforeAll, describe, expect, test } from "@jest/globals";

// The recipes router (and the meal-plan one, to prove a planned meal keeps
// pointing at an edited recipe) against a real database. Three apps: the
// household (login off, owner null) and two signed-in users, so ownership is
// exercised as well as the edit itself. createApp() is not used - it drags in
// openid-client, which needs a fake provider.
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "dpl-edit-"));
process.env.DATA_DIR = dataDir;

let db: typeof import("../src/db.js")["db"];
let recipesRouter: typeof import("../src/routes/recipes.js")["recipesRouter"];
let mealPlanRouter: typeof import("../src/routes/mealPlan.js")["mealPlanRouter"];
let limits: typeof import("../src/services/recipeLimits.js");
let bodyLimit: typeof import("../src/bodyLimit.js");

const L = { titleMax: 300, ingredientCountMax: 100, ingredientNameMax: 200, instructionsMax: 20000 };
const long = (n: number) => "x".repeat(n);
const WEEK = "2026-11-02";
const servers: Server[] = [];
const bases: Record<string, string> = {};

async function listen(app: express.Express): Promise<string> {
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  servers.push(server);
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

function errorHandler(err: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction): void {
  const status = (err as { status?: number })?.status;
  res.status(typeof status === "number" ? status : 500).json({ error: status === 413 ? "Request body too large" : "Bad request" });
}

function appFor(owner: number | null) {
  const app = express();
  app.use(express.json({ limit: bodyLimit.requestBodyLimit() }));
  app.use((req, _res, next) => {
    if (owner !== null) (req as { user?: { id: number } }).user = { id: owner };
    next();
  });
  app.use("/api/recipes", recipesRouter);
  app.use("/api/meal-plan", mealPlanRouter);
  app.use(errorHandler);
  return app;
}

async function call(base: string, method: string, url: string, body?: unknown) {
  const res = await fetch(`${base}${url}`, {
    method,
    headers: body === undefined ? {} : { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : undefined };
}

/** A minimal valid recipe; spread `over` to push one field past a limit. */
function recipeBody(over: Record<string, unknown> = {}) {
  return {
    title: "Soup",
    servings: 4,
    instructions: "Stir.",
    ingredients: [{ name: "Salt", rawText: "1 tsk Salt", quantity: 1, unit: "tsk" }],
    ...over,
  };
}

function resetData() {
  db.exec(
    "DELETE FROM recipe_ingredient; DELETE FROM recipe; DELETE FROM meal_plan_entry; DELETE FROM user_meal_plan_entry; DELETE FROM user_pantry_have;",
  );
}

/** Insert straight into the DB, bypassing the routes, to mimic grandfathered data. */
function insertStored(owner: number | null, title: string, instructions: string) {
  const info = db
    .prepare("INSERT INTO recipe (user_id, title, servings, instructions) VALUES (?, ?, 4, ?)")
    .run(owner, title, instructions);
  const id = Number(info.lastInsertRowid);
  db.prepare(
    "INSERT INTO recipe_ingredient (recipe_id, position, raw_text, quantity, unit, name, category) VALUES (?, 0, '1 tsk Salt', 1, 'tsk', 'Salt', 'other')",
  ).run(id);
  return id;
}

beforeAll(async () => {
  ({ db } = await import("../src/db.js"));
  ({ recipesRouter } = await import("../src/routes/recipes.js"));
  ({ mealPlanRouter } = await import("../src/routes/mealPlan.js"));
  limits = await import("../src/services/recipeLimits.js");
  bodyLimit = await import("../src/bodyLimit.js");

  db.prepare("INSERT INTO user (id, provider, provider_subject, display_name) VALUES (1, 'test', 'u1', 'One')").run();
  db.prepare("INSERT INTO user (id, provider, provider_subject, display_name) VALUES (2, 'test', 'u2', 'Two')").run();

  bases.household = await listen(appFor(null));
  bases.u1 = await listen(appFor(1));
  bases.u2 = await listen(appFor(2));
}, 120000);

afterAll(async () => {
  await Promise.all(servers.map((s) => new Promise<void>((done) => s.close(() => done()))));
  fs.rmSync(dataDir, { recursive: true, force: true });
});

const TUNING = ["MAX_RECIPES_PER_USER", "MAX_STORAGE_BYTES_PER_USER", "REQUEST_BODY_LIMIT"];
afterEach(() => {
  for (const name of TUNING) delete process.env[name];
  resetData();
});

const edited = recipeBody({
  title: "Winter soup",
  servings: 6,
  instructions: "Simmer longer.",
  ingredients: [
    { name: "Carrot", rawText: "2 Carrot", quantity: 2, unit: null },
    { name: "Stock", quantity: 1, unit: "l" },
  ],
});

describe("editing a recipe in place", () => {
  test("rewrites the recipe and keeps planned meals pointing at it", async () => {
    const created = await call(bases.u1, "POST", "/api/recipes", recipeBody());
    expect(created.status).toBe(201);
    const id = created.body.id;

    // Plan the recipe for Monday's dinner, so the edit's effect on the plan shows.
    const plan = await call(bases.u1, "PUT", `/api/meal-plan/${WEEK}/0/dinner`, { recipeId: id, servingsOverride: null, note: null });
    expect(plan.status).toBe(200);

    const res = await call(bases.u1, "PUT", `/api/recipes/${id}`, edited);
    expect(res.status).toBe(200);
    expect(res.body.id).toBe(id);
    expect(res.body.title).toBe("Winter soup");
    expect(res.body.servings).toBe(6);
    expect(res.body.instructions).toBe("Simmer longer.");
    expect(res.body.ingredients.map((i: { raw_text: string }) => i.raw_text)).toEqual(["2 Carrot", "1 l Stock"]);

    // The plan still points at the same recipe, now showing the edited title.
    const after = await call(bases.u1, "GET", `/api/meal-plan?week=${WEEK}`);
    const entry = after.body.entries.find((e: { meal_type: string }) => e.meal_type === "dinner");
    expect(entry.recipe_id).toBe(id);
    expect(entry.recipe_title).toBe("Winter soup");
    expect(entry.recipe_servings).toBe(6);
  });

  test("keeps the recipe's source link an import set", async () => {
    const info = db
      .prepare("INSERT INTO recipe (user_id, title, servings, instructions, source_url, source_site) VALUES (1, 'From a page', 4, '', 'https://example.com/r', 'example.com')")
      .run();
    const id = Number(info.lastInsertRowid);
    const res = await call(bases.u1, "PUT", `/api/recipes/${id}`, edited);
    expect(res.status).toBe(200);
    expect(res.body.source_url).toBe("https://example.com/r");
    expect(res.body.source_site).toBe("example.com");
  });

  test("the household (login off) edits its own recipe", async () => {
    const created = await call(bases.household, "POST", "/api/recipes", recipeBody());
    const res = await call(bases.household, "PUT", `/api/recipes/${created.body.id}`, edited);
    expect(res.status).toBe(200);
    expect(res.body.title).toBe("Winter soup");
  });

  test("a recipe that does not exist is a 404", async () => {
    const res = await call(bases.u1, "PUT", "/api/recipes/99999", edited);
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: "Recipe not found" });
  });
});

describe("only the owner may edit", () => {
  test("another user's recipe is invisible and a 404, and is left untouched", async () => {
    const created = await call(bases.u1, "POST", "/api/recipes", recipeBody({ title: "Mine" }));
    const id = created.body.id;

    expect((await call(bases.u2, "GET", `/api/recipes/${id}`)).status).toBe(404);
    const res = await call(bases.u2, "PUT", `/api/recipes/${id}`, edited);
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: "Recipe not found" });

    const still = await call(bases.u1, "GET", `/api/recipes/${id}`);
    expect(still.body.title).toBe("Mine");
    expect(still.body.ingredients).toHaveLength(1);
  });
});

describe("an edit obeys the same rules as adding one", () => {
  const cases: [string, Record<string, unknown>, string][] = [
    ["title just over", { title: long(L.titleMax + 1) }, `Recipe title is too long (maximum ${L.titleMax} characters).`],
    ["instructions just over", { instructions: long(L.instructionsMax + 1) }, `Instructions are too long (maximum ${L.instructionsMax} characters).`],
    ["too many ingredients", { ingredients: Array.from({ length: L.ingredientCountMax + 1 }, () => ({ name: "Flour" })) }, `Recipe has too many ingredients (maximum ${L.ingredientCountMax}).`],
    ["ingredient name just over", { ingredients: [{ name: long(L.ingredientNameMax + 1) }] }, `Ingredient name is too long (maximum ${L.ingredientNameMax} characters).`],
    ["NUL in the title", { title: "a\0b" }, "Recipe title: remove the invalid character (NUL)."],
  ];

  for (const [name, over, message] of cases) {
    test(`${name} -> 400`, async () => {
      const created = await call(bases.u1, "POST", "/api/recipes", recipeBody());
      const res = await call(bases.u1, "PUT", `/api/recipes/${created.body.id}`, recipeBody(over));
      expect(res.status).toBe(400);
      expect(res.body).toEqual({ error: message });
    });
  }

  test("a missing title, no ingredients, or a non-object ingredient keep the add-form messages", async () => {
    const created = await call(bases.u1, "POST", "/api/recipes", recipeBody());
    const id = created.body.id;
    const base = bases.u1;
    expect((await call(base, "PUT", `/api/recipes/${id}`, recipeBody({ title: "  " }))).body).toEqual({ error: "title is required" });
    expect((await call(base, "PUT", `/api/recipes/${id}`, recipeBody({ ingredients: [] }))).body).toEqual({ error: "at least one ingredient is required" });
    expect((await call(base, "PUT", `/api/recipes/${id}`, recipeBody({ ingredients: [1] }))).body).toEqual({ error: "each ingredient must be an object" });
  });

  test("exactly at every limit -> 200", async () => {
    const created = await call(bases.u1, "POST", "/api/recipes", recipeBody());
    const atLimits = recipeBody({
      title: long(L.titleMax),
      instructions: long(L.instructionsMax),
      ingredients: [
        { name: long(L.ingredientNameMax), quantity: 1, unit: "g" },
        ...Array.from({ length: L.ingredientCountMax - 1 }, () => ({ name: "Flour", rawText: long(500) })),
      ],
    });
    const res = await call(bases.u1, "PUT", `/api/recipes/${created.body.id}`, atLimits);
    expect(res.status).toBe(200);
    expect(res.body.title.length).toBe(L.titleMax);
    expect(res.body.ingredients).toHaveLength(L.ingredientCountMax);
  });

  test("an edit that does not grow the account is allowed even at the storage cap", async () => {
    const created = await call(bases.u1, "POST", "/api/recipes", recipeBody());
    const id = created.body.id;
    process.env.MAX_STORAGE_BYTES_PER_USER = String(limits.storedRecipeBytes(1));
    // The edit changes nothing the rules count (same title length), so it is not growth.
    expect((await call(bases.u1, "PUT", `/api/recipes/${id}`, recipeBody({ title: "Stew" }))).status).toBe(200);
  });

  test("an account already over the storage cap can shorten a recipe, not lengthen it", async () => {
    const created = await call(bases.u1, "POST", "/api/recipes", recipeBody({ instructions: long(1000) }));
    const path = `/api/recipes/${created.body.id}`;
    process.env.MAX_STORAGE_BYTES_PER_USER = "1";
    expect((await call(bases.u1, "PUT", path, recipeBody({ instructions: long(1001) }))).status).toBe(413);
    expect((await call(bases.u1, "PUT", path, recipeBody({ instructions: long(999) }))).status).toBe(200);
  });
});

describe("recipes already stored above the limits", () => {
  test("an older over-long recipe can still be opened, and then edited down", async () => {
    const id = insertStored(1, long(500), long(L.instructionsMax + 5000));
    const read = await call(bases.u1, "GET", `/api/recipes/${id}`);
    expect(read.status).toBe(200);
    expect(read.body.instructions.length).toBe(L.instructionsMax + 5000);

    const fixed = await call(bases.u1, "PUT", `/api/recipes/${id}`, recipeBody({ title: "Fixed" }));
    expect(fixed.status).toBe(200);
    expect((await call(bases.u1, "GET", `/api/recipes/${id}`)).body.title).toBe("Fixed");
  });
});
