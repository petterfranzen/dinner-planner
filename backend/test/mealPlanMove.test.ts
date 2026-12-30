import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import express from "express";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { once } from "node:events";
import { afterAll, afterEach, beforeAll, describe, expect, test } from "@jest/globals";

// POST /api/meal-plan/move against a real database: one request that swaps two
// slots, for the household and for a signed-in user.
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "dpl-move-"));
process.env.DATA_DIR = dataDir;

let db: typeof import("../src/db.js")["db"];
let mealPlanRouter: typeof import("../src/routes/mealPlan.js")["mealPlanRouter"];
let bodyLimit: typeof import("../src/bodyLimit.js");

const WEEK = "2026-11-02";
const servers: Server[] = [];
const bases: Record<string, string> = {};

async function listen(app: express.Express): Promise<string> {
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  servers.push(server);
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

function appFor(owner: number | null) {
  const app = express();
  app.use(express.json({ limit: bodyLimit.requestBodyLimit() }));
  app.use((req, _res, next) => {
    if (owner !== null) (req as { user?: { id: number } }).user = { id: owner };
    next();
  });
  app.use("/api/meal-plan", mealPlanRouter);
  app.use((err: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    const status = (err as { status?: number })?.status;
    res.status(typeof status === "number" ? status : 500).json({ error: "bad request" });
  });
  return app;
}

async function call(base: string, method: string, url: string, body?: unknown) {
  const res = await fetch(`${base}${url}`, {
    method,
    headers: body === undefined ? {} : { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let parsed: unknown;
  try {
    parsed = text ? JSON.parse(text) : undefined;
  } catch {
    parsed = { raw: text.slice(0, 80) };
  }
  return { status: res.status, body: parsed };
}

/** A stored recipe, straight in, so a slot can point at it. */
function storedRecipe(title: string, owner: number | null = null): number {
  const info = db
    .prepare("INSERT INTO recipe (user_id, title, servings, instructions) VALUES (?, ?, 4, 'Stir.')")
    .run(owner, title);
  return Number(info.lastInsertRowid);
}

const put = (base: string, slot: string, body: unknown) =>
  call(base, "PUT", `/api/meal-plan/${WEEK}/${slot}`, body);

async function week(base: string) {
  const res = await call(base, "GET", `/api/meal-plan?week=${WEEK}`);
  const entries = (res.body as { entries: any[] }).entries;
  const byKey = new Map(entries.map((e) => [`${e.day_of_week}:${e.meal_type}`, e]));
  return byKey;
}

function resetData() {
  db.exec("DELETE FROM recipe_ingredient; DELETE FROM recipe; DELETE FROM meal_plan_entry; DELETE FROM user_meal_plan_entry;");
}

const move = (base: string, body: unknown) => call(base, "POST", "/api/meal-plan/move", body);

describe("POST /api/meal-plan/move", () => {
  beforeAll(async () => {
    ({ db } = await import("../src/db.js"));
    ({ mealPlanRouter } = await import("../src/routes/mealPlan.js"));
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

  afterEach(() => resetData());

  test("swaps two filled slots, recipe, servings and note included", async () => {
    const base = bases.household;
    const alfa = storedRecipe("Alfa");
    const beta = storedRecipe("Beta");
    await put(base, "0/dinner", { recipeId: alfa, servingsOverride: 6, note: "gäster" });
    await put(base, "2/lunch", { recipeId: beta, servingsOverride: 2, note: "snabbt" });

    const res = await move(base, { week: WEEK, fromDay: 0, fromMealType: "dinner", toDay: 2, toMealType: "lunch" });

    expect(res.status).toBe(200);
    const after = await week(base);
    expect(after.get("0:dinner")).toMatchObject({ recipe_id: beta, servings_override: 2, note: "snabbt" });
    expect(after.get("2:lunch")).toMatchObject({ recipe_id: alfa, servings_override: 6, note: "gäster" });
  });

  test("moves into an empty slot and clears the one it left", async () => {
    const base = bases.household;
    const alfa = storedRecipe("Alfa");
    await put(base, "0/dinner", { recipeId: alfa, servingsOverride: null, note: "gäster" });

    const res = await move(base, { week: WEEK, fromDay: 0, fromMealType: "dinner", toDay: 4, toMealType: "dinner" });

    expect(res.status).toBe(200);
    const after = await week(base);
    expect(after.get("4:dinner")).toMatchObject({ recipe_id: alfa, note: "gäster" });
    expect(after.get("0:dinner")).toBeUndefined();
  });

  test("a target holding only a note keeps that note on the day the meal left", async () => {
    const base = bases.household;
    const alfa = storedRecipe("Alfa");
    await put(base, "0/dinner", { recipeId: alfa, servingsOverride: null, note: null });
    await put(base, "2/lunch", { recipeId: null, servingsOverride: null, note: "eating out" });

    const res = await move(base, { week: WEEK, fromDay: 0, fromMealType: "dinner", toDay: 2, toMealType: "lunch" });

    expect(res.status).toBe(200);
    const after = await week(base);
    expect(after.get("2:lunch")).toMatchObject({ recipe_id: alfa, note: null });
    expect(after.get("0:dinner")).toMatchObject({ recipe_id: null, note: "eating out" });
  });

  test("moves a user's own dinner, and an older over-long note whole", async () => {
    const alfa = storedRecipe("Alfa", 1);
    const long = "x".repeat(5000);
    db.prepare("INSERT INTO user_meal_plan_entry (user_id, week_start_date, day_of_week, meal_type, recipe_id, note) VALUES (1, ?, 0, 'dinner', ?, ?)").run(WEEK, alfa, long);

    const res = await move(bases.u1, { week: WEEK, fromDay: 0, fromMealType: "dinner", toDay: 3, toMealType: "dinner" });

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ from: null, to: { day_of_week: 3, recipe_id: alfa, recipe_title: "Alfa" } });
    expect(db.prepare("SELECT day_of_week, note FROM user_meal_plan_entry WHERE user_id = 1").all()).toEqual([{ day_of_week: 3, note: long }]);
  });

  test("refuses the same slot at both ends", async () => {
    const res = await move(bases.household, { week: WEEK, fromDay: 1, fromMealType: "lunch", toDay: 1, toMealType: "lunch" });
    expect(res.status).toBe(400);
    expect((res.body as { error: string }).error).toMatch(/different/i);
  });

  test.each([
    [{ week: "not-a-date", fromDay: 0, fromMealType: "dinner", toDay: 1, toMealType: "dinner" }, "date"],
    [{ week: WEEK, fromDay: 7, fromMealType: "dinner", toDay: 1, toMealType: "dinner" }, "day"],
    [{ week: WEEK, fromDay: "0", fromMealType: "dinner", toDay: 1, toMealType: "dinner" }, "day"],
    [{ week: WEEK, fromDay: 0, fromMealType: "brunch", toDay: 1, toMealType: "dinner" }, "mealType"],
    [{ week: WEEK, fromDay: 0, fromMealType: "dinner", toDay: 1, toMealType: "DINNER" }, "mealType"],
    [{ week: WEEK, fromDay: 0, fromMealType: { toString: "x" }, toDay: 1, toMealType: "dinner" }, "mealType"],
    [{ week: WEEK, fromDay: 0, fromMealType: "dinner", toDay: 1, toMealType: ["dinner"] }, "mealType"],
    [{ week: WEEK, fromDay: 0, fromMealType: null, toDay: 1, toMealType: "dinner" }, "mealType"],
    [{ week: WEEK, fromDay: [0], fromMealType: "dinner", toDay: 1, toMealType: "dinner" }, "day"],
    [{ week: [WEEK], fromDay: 0, fromMealType: "dinner", toDay: 1, toMealType: "dinner" }, "date"],
    [{ week: "2026-02-30", fromDay: 0, fromMealType: "dinner", toDay: 1, toMealType: "dinner" }, "date"],
  ])("refuses %j with 400", async (body, hint) => {
    const res = await move(bases.household, body);
    expect(res.status).toBe(400);
    expect((res.body as { error: string }).error).toContain(hint === "mealType" ? "mealType" : hint);
  });

  test("leaves another user's plan alone", async () => {
    const alfa = storedRecipe("Alfa", 1);
    await put(bases.u1, "0/dinner", { recipeId: alfa, servingsOverride: null, note: "gäster" });

    const res = await move(bases.u2, { week: WEEK, fromDay: 0, fromMealType: "dinner", toDay: 3, toMealType: "dinner" });

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ from: null, to: null });
    const one = await week(bases.u1);
    expect(one.get("0:dinner")).toMatchObject({ recipe_id: alfa, note: "gäster" });
    expect(one.get("3:dinner")).toBeUndefined();
  });

  test("a failure halfway leaves both slots as they were", async () => {
    const base = bases.household;
    const alfa = storedRecipe("Alfa");
    const beta = storedRecipe("Beta");
    await put(base, "0/dinner", { recipeId: alfa, servingsOverride: null, note: "gäster" });
    await put(base, "2/lunch", { recipeId: beta, servingsOverride: null, note: "snabbt" });
    // The write that would put Beta back on Monday blows up mid-transaction.
    db.exec(
      `CREATE TRIGGER move_boom BEFORE UPDATE ON meal_plan_entry
       WHEN NEW.recipe_id = ${beta} AND NEW.day_of_week = 0
       BEGIN SELECT RAISE(ABORT, 'boom'); END`,
    );
    try {
      const res = await move(base, { week: WEEK, fromDay: 0, fromMealType: "dinner", toDay: 2, toMealType: "lunch" });
      expect(res.status).not.toBe(200);
      const after = await week(base);
      expect(after.get("0:dinner")).toMatchObject({ recipe_id: alfa, note: "gäster" });
      expect(after.get("2:lunch")).toMatchObject({ recipe_id: beta, note: "snabbt" });
    } finally {
      db.exec("DROP TRIGGER move_boom");
    }
  });

  test("the coming meals of a recipe are only the owner's own, from the day asked for", async () => {
    const [ours, theirs] = [storedRecipe("Paj"), storedRecipe("Paj", 1)];
    const plan = (base: string, week: string, slot: string, recipeId: number) => call(base, "PUT", `/api/meal-plan/${week}/${slot}`, { recipeId, servingsOverride: null, note: null });
    await plan(bases.household, "2027-03-01", "1/dinner", ours);
    await plan(bases.household, "2027-03-01", "2/dinner", ours);
    await plan(bases.household, "2027-03-29", "6/lunch", ours);
    await plan(bases.u1, "2027-03-01", "4/dinner", theirs);
    const planned = async (base: string, id: number, from = "2027-03-03") => (await call(base, "GET", `/api/meal-plan/planned/${id}?from=${from}`)).body;
    expect(await planned(bases.household, ours)).toEqual({ meals: [{ date: "2027-03-03", mealType: "dinner" }, { date: "2027-04-04", mealType: "lunch" }] });
    expect(await planned(bases.u1, theirs)).toEqual({ meals: [{ date: "2027-03-05", mealType: "dinner" }] });
    expect(await planned(bases.u1, ours)).toEqual({ meals: [] });
    expect(await planned(bases.household, theirs)).toEqual({ meals: [] });
    expect((await call(bases.household, "GET", `/api/meal-plan/planned/${ours}?from=soon`)).status).toBe(400);
    expect((await call(bases.household, "GET", `/api/meal-plan/planned/${ours}`)).status).toBe(400);
  });

  test("planning a recipe that was deleted says that it is gone", async () => {
    const res = await fetch(`${bases.household}/api/meal-plan/${WEEK}/5/dinner`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ recipeId: 999_999 }),
    });
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ gone: true });
  });
});
