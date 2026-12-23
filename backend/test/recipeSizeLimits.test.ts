import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import express from "express";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { once } from "node:events";
import { afterAll, afterEach, beforeAll, describe, expect, test } from "@jest/globals";

// The recipes router against a real database. Two apps: one as the household
// (login off, owner null) and one with req.user injected, so both the anonymous
// and the signed-in paths are exercised. createApp() is deliberately not used -
// it drags in openid-client, which needs a fake provider; the router is the
// whole surface this task touches.
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "dpl-limits-"));
process.env.DATA_DIR = dataDir;

let db: typeof import("../src/db.js")["db"];
let recipesRouter: typeof import("../src/routes/recipes.js")["recipesRouter"];
let limits: typeof import("../src/services/recipeLimits.js");
let bodyLimit: typeof import("../src/bodyLimit.js");

const L = { titleMax: 300, ingredientCountMax: 100, ingredientNameMax: 200, ingredientTextMax: 500, ingredientUnitMax: 50, instructionsMax: 20000 };
const long = (n: number) => "x".repeat(n);
const servers: Server[] = [];
let baseHousehold = "";
let baseUser = "";

async function listen(app: express.Express): Promise<string> {
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  servers.push(server);
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

// Mirrors app.ts's central handler, so a body over the cap answers with the same
// 413 JSON the real server sends.
function errorHandler(
  err: unknown,
  _req: express.Request,
  res: express.Response,
  _next: express.NextFunction,
): void {
  const status = (err as { status?: number; statusCode?: number })?.status ??
    (err as { statusCode?: number })?.statusCode;
  if (typeof status === "number" && status >= 400 && status < 500) {
    res.status(status).json({ error: status === 413 ? "Request body too large" : "Bad request" });
    return;
  }
  res.status(500).json({ error: "Internal server error" });
}

function appFor(owner: number | null) {
  const app = express();
  app.use(express.json({ limit: bodyLimit.requestBodyLimit() }));
  app.use((req, _res, next) => {
    if (owner !== null) (req as { user?: { id: number } }).user = { id: owner };
    next();
  });
  app.use("/api/recipes", recipesRouter);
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
    "DELETE FROM recipe_ingredient; DELETE FROM recipe; DELETE FROM user_meal_plan_entry; DELETE FROM user_pantry_have;",
  );
}

/** Insert straight into the DB, bypassing the routes, to mimic grandfathered data. */
function insertStored(owner: number | null, title: string, instructions: string, ingredients = 1) {
  const info = db
    .prepare("INSERT INTO recipe (user_id, title, servings, instructions) VALUES (?, ?, 4, ?)")
    .run(owner, title, instructions);
  const id = Number(info.lastInsertRowid);
  const stmt = db.prepare(
    "INSERT INTO recipe_ingredient (recipe_id, position, raw_text, quantity, unit, name, category) VALUES (?, ?, ?, 1, 'tsk', 'Salt', 'other')",
  );
  for (let i = 0; i < ingredients; i += 1) stmt.run(id, i, "1 tsk Salt");
  return id;
}

beforeAll(async () => {
  ({ db } = await import("../src/db.js"));
  ({ recipesRouter } = await import("../src/routes/recipes.js"));
  limits = await import("../src/services/recipeLimits.js");
  bodyLimit = await import("../src/bodyLimit.js");

  db.prepare("INSERT INTO user (id, provider, provider_subject, display_name) VALUES (1, 'test', 'u1', 'Tester')").run();

  baseHousehold = await listen(appFor(null));
  baseUser = await listen(appFor(1));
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

describe("per-recipe size limits (typed in)", () => {
  const cases: [string, Record<string, unknown>, string][] = [
    ["title just over", { title: long(L.titleMax + 1) }, `Recipe title is too long (maximum ${L.titleMax} characters).`],
    ["instructions just over", { instructions: long(L.instructionsMax + 1) }, `Instructions are too long (maximum ${L.instructionsMax} characters).`],
    ["too many ingredients", { ingredients: Array.from({ length: L.ingredientCountMax + 1 }, () => ({ name: "Flour" })) }, `Recipe has too many ingredients (maximum ${L.ingredientCountMax}).`],
    ["ingredient name just over", { ingredients: [{ name: long(L.ingredientNameMax + 1) }] }, `Ingredient name is too long (maximum ${L.ingredientNameMax} characters).`],
    ["ingredient text just over", { ingredients: [{ name: "Salt", rawText: long(L.ingredientTextMax + 1) }] }, `Ingredient text is too long (maximum ${L.ingredientTextMax} characters).`],
    ["ingredient unit just over", { ingredients: [{ name: "Salt", unit: long(L.ingredientUnitMax + 1) }] }, `Ingredient unit is too long (maximum ${L.ingredientUnitMax} characters).`],
    ["NUL in the title", { title: "a\0b" }, "Recipe title: remove the invalid character (NUL)."],
    ["NUL in the instructions", { instructions: `\0${long(19999)}` }, "Instructions: remove the invalid character (NUL)."],
    ["NUL in an ingredient name", { ingredients: [{ name: "a\0" }] }, "Ingredient name: remove the invalid character (NUL)."],
    ["NUL in an ingredient text", { ingredients: [{ name: "Salt", rawText: "\0a" }] }, "Ingredient text: remove the invalid character (NUL)."],
    ["NUL in an ingredient unit", { ingredients: [{ name: "Salt", unit: "\0g" }] }, "Ingredient unit: remove the invalid character (NUL)."],
  ];

  for (const [name, over, message] of cases) {
    test(`${name} -> 400`, async () => {
      const res = await call(baseUser, "POST", "/api/recipes", recipeBody(over));
      expect(res.status).toBe(400);
      expect(res.body).toEqual({ error: message });
    });
  }

  test("exactly at every limit -> 201", async () => {
    const atLimits = recipeBody({
      title: long(L.titleMax),
      instructions: long(L.instructionsMax),
      ingredients: [
        { name: long(L.ingredientNameMax), quantity: 1, unit: long(L.ingredientUnitMax) },
        ...Array.from({ length: L.ingredientCountMax - 1 }, () => ({ name: "Flour", rawText: long(L.ingredientTextMax) })),
      ],
    });
    const res = await call(baseUser, "POST", "/api/recipes", atLimits);
    expect(res.status).toBe(201);
    expect(res.body.title.length).toBe(L.titleMax);
    expect(res.body.ingredients).toHaveLength(L.ingredientCountMax);
  });

  test("the same limits apply with login off (household)", async () => {
    const over = await call(baseHousehold, "POST", "/api/recipes", recipeBody({ title: long(L.titleMax + 1) }));
    expect(over.status).toBe(400);
    expect(over.body.error).toContain("title is too long");
    const ok = await call(baseHousehold, "POST", "/api/recipes", recipeBody());
    expect(ok.status).toBe(201);
  });
});

describe("per-recipe size limits (imported)", () => {
  test("the source fields are covered by the same rule, shared with typed-in recipes", () => {
    const base = { title: "Soup", instructions: "Stir.", sourceUrl: null, sourceSite: null, ingredients: [] };
    expect(limits.recipeSizeError(base)).toBeNull();
    expect(limits.recipeSizeError({ ...base, sourceUrl: long(limits.RECIPE_LIMITS.sourceUrlMax + 1) })).toContain("source URL");
    expect(limits.recipeSizeError({ ...base, sourceSite: long(limits.RECIPE_LIMITS.sourceSiteMax + 1) })).toContain("source name");
  });
});

describe("storage limit per account", () => {
  test("a recipe that exactly fills the cap is stored; the next one is refused with 413", async () => {
    const one = recipeBody();
    const cap = limits.recipeBytes({
      title: "Soup",
      instructions: "Stir.",
      sourceUrl: null,
      sourceSite: null,
      ingredients: [{ name: "Salt", rawText: "1 tsk Salt", unit: "tsk" }],
    });
    process.env.MAX_STORAGE_BYTES_PER_USER = String(cap);

    const first = await call(baseUser, "POST", "/api/recipes", one);
    expect(first.status).toBe(201);
    expect(limits.storedRecipeBytes(1)).toBe(cap);

    const second = await call(baseUser, "POST", "/api/recipes", one);
    expect(second.status).toBe(413);
    expect(second.body).toEqual({ error: limits.STORAGE_LIMIT_MESSAGE });
  });

  test("counts bytes, not characters, and past a NUL in rows from before NUL was refused", async () => {
    const chinese = "\u4e2d".repeat(1000);
    expect((await call(baseUser, "POST", "/api/recipes", recipeBody({ instructions: chinese }))).status).toBe(201);
    const typed = { ...recipeBody({ instructions: chinese }), sourceUrl: null, sourceSite: null } as never;
    expect(limits.storedRecipeBytes(1)).toBe(limits.recipeBytes(typed));
    expect(limits.storedRecipeBytes(1)).toBeGreaterThan(3000);
    resetData();

    const id = insertStored(1, "", `\0${long(50000)}`, 0);
    db.prepare("INSERT INTO recipe_ingredient (recipe_id, raw_text, unit, name) VALUES (?, ?, ?, ?)").run(id, "\0aaa", "\0bbb", "\0ccc");
    expect(limits.storedRecipeBytes(1)).toBe(50001 + 12);
    process.env.MAX_STORAGE_BYTES_PER_USER = "50000";
    expect((await call(baseUser, "POST", "/api/recipes", recipeBody())).status).toBe(413);
  });

  test("the household (login off) is not capped, like the recipe count", async () => {
    process.env.MAX_STORAGE_BYTES_PER_USER = "10";
    const res = await call(baseHousehold, "POST", "/api/recipes", recipeBody());
    expect(res.status).toBe(201);
  });
});

describe("recipe count limit", () => {
  test("a user at the maximum cannot add another (429)", async () => {
    process.env.MAX_RECIPES_PER_USER = "2";
    expect((await call(baseUser, "POST", "/api/recipes", recipeBody())).status).toBe(201);
    expect((await call(baseUser, "POST", "/api/recipes", recipeBody())).status).toBe(201);
    const third = await call(baseUser, "POST", "/api/recipes", recipeBody());
    expect(third.status).toBe(429);
    expect(third.body.error).toContain("Recipe limit reached");
  });
});

describe("recipes already stored above the limits", () => {
  test("the list omits instructions; a single recipe still returns them", async () => {
    const id = insertStored(1, "Big", long(L.instructionsMax + 5000));
    const list = await call(baseUser, "GET", "/api/recipes");
    expect(list.status).toBe(200);
    expect(list.body).toHaveLength(1);
    expect(Object.keys(list.body[0])).not.toContain("instructions");
    expect(Object.keys(list.body[0])).not.toContain("source_url");
    expect(list.body[0].ingredient_count).toBe(1);

    const one = await call(baseUser, "GET", `/api/recipes/${id}`);
    expect(one.status).toBe(200);
    expect(one.body.instructions.length).toBe(L.instructionsMax + 5000);
  });

  test("the list shortens an over-long title, and leaves one at the limit alone", async () => {
    const atLimit = "\u4e2d".repeat(L.titleMax);
    insertStored(1, long(1024 * 1024), "");
    insertStored(1, `\0${long(1024 * 1024)}`, "");
    insertStored(1, atLimit, "");
    const titles = (await call(baseUser, "GET", "/api/recipes")).body.map((r: { title: string }) => r.title);
    expect(titles.sort()).toEqual([`${long(L.titleMax - 1)}…`, "…", atLimit].sort());
  });

  test("an over-limit recipe can still be read and deleted", async () => {
    const id = insertStored(1, long(500), long(1024 * 1024));
    const read = await call(baseUser, "GET", `/api/recipes/${id}`);
    expect(read.status).toBe(200);
    const del = await call(baseUser, "DELETE", `/api/recipes/${id}`);
    expect(del.status).toBe(204);
    expect((await call(baseUser, "GET", `/api/recipes/${id}`)).status).toBe(404);
  });
});

describe("request body limit", () => {
  test("the default cap is well under the old 1mb and honours the override", () => {
    expect(bodyLimit.requestBodyLimit()).toBe("512kb");
    process.env.REQUEST_BODY_LIMIT = "64kb";
    expect(bodyLimit.requestBodyLimit()).toBe("64kb");
  });

  test("the largest recipe the rules allow fits, even at three bytes a character", async () => {
    const z = (n: number) => "\u4e2d".repeat(n);
    const ingredient = { name: z(L.ingredientNameMax), rawText: z(L.ingredientTextMax), unit: z(L.ingredientUnitMax), quantity: 1 };
    const largest = {
      title: z(L.titleMax),
      instructions: z(L.instructionsMax),
      ingredients: Array.from({ length: L.ingredientCountMax }, () => ingredient),
    };
    expect((await call(baseUser, "POST", "/api/recipes", recipeBody(largest))).status).toBe(201);
  });

  test("a body over the cap is refused as a 413 before the size rules run", async () => {
    const res = await call(baseHousehold, "POST", "/api/recipes", recipeBody({ instructions: long(600 * 1024) }));
    expect(res.status).toBe(413);
    expect(res.body).toEqual({ error: "Request body too large" });
  });
});
