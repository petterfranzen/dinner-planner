import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import express from "express";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { once } from "node:events";
import { afterAll, afterEach, beforeAll, describe, expect, jest, test } from "@jest/globals";

// The import route is exercised against a stubbed importer, so a recipe "found"
// on a page is held to exactly the same size rules as a typed-in one.
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "dpl-import-"));
process.env.DATA_DIR = dataDir;

class FakeImportError extends Error {
  constructor(message: string, public status: number) {
    super(message);
  }
}

// What the stub importer hands back for the next request: a recipe, or an error.
const stub: { recipe: unknown; error: { status: number; message: string } | null; wait?: Promise<void> } = {
  recipe: null,
  error: null,
};

jest.unstable_mockModule("../src/services/recipeImport.js", () => ({
  importRecipeFromUrl: async () => {
    await stub.wait;
    if (stub.error) throw new FakeImportError(stub.error.message, stub.error.status);
    return stub.recipe;
  },
  RecipeImportError: FakeImportError,
}));

let db: typeof import("../src/db.js")["db"];
let recipesRouter: typeof import("../src/routes/recipes.js")["recipesRouter"];
let limits: typeof import("../src/services/recipeLimits.js");

const L = { ingredientCountMax: 100, instructionsMax: 20000, sourceUrlMax: 2048 };
const long = (n: number) => "x".repeat(n);
const servers: Server[] = [];
let base = "";

async function listen(app: express.Express): Promise<string> {
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  servers.push(server);
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

/** A well-formed imported recipe; spread `over` to push a field past a limit. */
function imported(over: Record<string, unknown> = {}) {
  return {
    title: "Imported soup",
    servings: 4,
    instructions: "Stir.",
    ingredients: [{ rawText: "1 tsk Salt", quantity: 1, unit: "tsk", name: "Salt", category: "other" }],
    sourceUrl: "https://example.com/soup",
    sourceSite: "example.com",
    ...over,
  };
}

async function importOnce(user = 1) {
  const res = await fetch(`${base}/api/recipes/import`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-test-user": String(user) },
    body: JSON.stringify({ url: "https://example.com/soup" }),
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : undefined };
}

beforeAll(async () => {
  ({ db } = await import("../src/db.js"));
  ({ recipesRouter } = await import("../src/routes/recipes.js"));
  limits = await import("../src/services/recipeLimits.js");

  // As a signed-in user: imports into the household are uncapped by design, and
  // the storage cap is the per-account one this test cares about.
  db.prepare("INSERT INTO user (id, provider, provider_subject, display_name) VALUES (1, 'test', 'u1', 'Tester'), (2, 'test', 'u2', 'Other')").run();

  const app = express();
  app.use(express.json({ limit: "256kb" }));
  app.use((req, _res, next) => {
    (req as { user?: { id: number } }).user = { id: Number(req.get("x-test-user") ?? 1) };
    next();
  });
  app.use("/api/recipes", recipesRouter);
  base = await listen(app);
}, 120000);

afterAll(async () => {
  await Promise.all(servers.map((s) => new Promise<void>((done) => s.close(() => done()))));
  fs.rmSync(dataDir, { recursive: true, force: true });
});

afterEach(() => {
  delete process.env.MAX_STORAGE_BYTES_PER_USER;
  stub.recipe = null;
  stub.error = null;
  db.exec("DELETE FROM recipe_ingredient; DELETE FROM recipe;");
});

describe("imports under way at once", () => {
  test("a user's third is refused, another user's is not, and places come back", async () => {
    stub.recipe = imported();
    let finish = () => {};
    stub.wait = new Promise((resolve) => (finish = resolve));
    const slow = [importOnce(), importOnce(), importOnce()];
    // Whichever comes third is answered while the other two still wait.
    const refused = await Promise.race(slow);
    expect(refused.status).toBe(429);
    expect(refused.body.error).toContain("already have 2 imports under way");
    const other = importOnce(2);
    finish();
    expect((await other).status).toBe(201);
    expect((await Promise.all(slow)).map((r) => r.status).sort()).toEqual([201, 201, 429]);
    stub.wait = undefined;
    expect((await importOnce()).status).toBe(201);

    stub.error = { status: 422, message: "no" };
    for (let i = 0; i < 3; i += 1) expect((await importOnce()).status).toBe(422);
  });
});

describe("imported recipes obey the same size limits", () => {
  test("an ordinary imported recipe is stored", async () => {
    stub.recipe = imported({ shortenedIngredients: 1 });
    const res = await importOnce();
    expect(res.status).toBe(201);
    expect(res.body.title).toBe("Imported soup");
    expect(res.body.shortenedIngredients).toBe(1); // for the UI to tell the user
  });

  test("instructions just over the limit -> 400", async () => {
    stub.recipe = imported({ instructions: long(L.instructionsMax + 1) });
    const res = await importOnce();
    expect(res.status).toBe(400);
    expect(res.body.error).toContain("Instructions are too long");
  });

  test("too many ingredients -> 400", async () => {
    stub.recipe = imported({ ingredients: Array.from({ length: L.ingredientCountMax + 1 }, () => ({ name: "Salt", rawText: "1 tsk Salt", quantity: 1, unit: "tsk", category: "other" })) });
    const res = await importOnce();
    expect(res.status).toBe(400);
    expect(res.body.error).toContain("too many ingredients");
  });

  test("an over-long source URL -> 400", async () => {
    stub.recipe = imported({ sourceUrl: `https://example.com/${long(L.sourceUrlMax)}` });
    const res = await importOnce();
    expect(res.status).toBe(400);
    expect(res.body.error).toContain("source URL is too long");
  });

  test("an import that would exceed the storage cap -> 413", async () => {
    process.env.MAX_STORAGE_BYTES_PER_USER = "10";
    stub.recipe = imported();
    const res = await importOnce();
    expect(res.status).toBe(413);
    expect(res.body).toEqual({ error: limits.STORAGE_LIMIT_MESSAGE });
  });

  test("a 4xx from the importer is passed through unchanged", async () => {
    stub.error = { status: 422, message: "Could not find recipe data" };
    const res = await importOnce();
    expect(res.status).toBe(422);
    expect(res.body.error).toBe("Could not find recipe data");
  });
});
