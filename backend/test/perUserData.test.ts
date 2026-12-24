import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "@jest/globals";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import type { Database } from "better-sqlite3";
import { Browser, post, put } from "./browser.js";
import { CLIENT_ID, CLIENT_SECRET, startFakeProvider } from "./fakeProvider.js";

// The real app and the real openid-client against the strict fake provider.
// Two sessions - Google (subject google-sub-123) and GitHub (id 4242) - stand
// in for two people, and every route is exercised to prove their data never
// crosses. DATA_DIR must be set before db.js is imported, so beforeAll does it.

const AUTH_VARS = [
  "GOOGLE_CLIENT_ID",
  "GOOGLE_CLIENT_SECRET",
  "GOOGLE_ISSUER_URL",
  "GITHUB_CLIENT_ID",
  "GITHUB_CLIENT_SECRET",
  "GITHUB_ISSUER_URL",
  "SESSION_SECRET",
  "PUBLIC_URL",
  "API_TOKEN",
  "CORS_ORIGINS",
  "TRUST_PROXY_HOPS",
];
// Tuning knobs some tests set; each is torn down so it can't leak to the next.
const TUNING_VARS = [
  "CLAIM_LEGACY_DATA_FOR",
  "IMPORT_RATE_LIMIT_MAX",
  "IMPORT_RATE_LIMIT_WINDOW_MS",
  "SIGNIN_RATE_LIMIT_MAX",
  "SIGNIN_RATE_LIMIT_WINDOW_MS",
  "MAX_RECIPES_PER_USER",
];

const WEEK = "2026-11-02";
const BEARER = { authorization: "Bearer test-bearer" };

let fake: Awaited<ReturnType<typeof startFakeProvider>>;
let createApp: typeof import("../src/app.js").createApp;
let db: Database;
let dataDir = "";
const servers: http.Server[] = [];

beforeAll(async () => {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "dp-per-user-test-"));
  process.env.DATA_DIR = dataDir;
  fake = await startFakeProvider();
  ({ createApp } = await import("../src/app.js"));
  ({ db } = await import("../src/db.js"));
}, 30000);

const allTables = () =>
  db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").pluck().all() as string[];

beforeEach(() => {
  for (const name of TUNING_VARS) delete process.env[name];
  db.pragma("foreign_keys = OFF");
  for (const table of allTables()) db.exec(`DELETE FROM ${table}`);
  db.pragma("foreign_keys = ON");
});

afterEach(() => {
  // Each app instance owns a listening server; closing it here keeps the
  // process from holding handles open (jest would otherwise never exit).
  for (const server of servers.splice(0)) server.close();
});

afterAll(() => {
  fake.close();
  db.close();
  fs.rmSync(dataDir, { recursive: true, force: true });
});

const google = () => ({
  GOOGLE_CLIENT_ID: CLIENT_ID,
  GOOGLE_CLIENT_SECRET: CLIENT_SECRET,
  GOOGLE_ISSUER_URL: fake.url,
  SESSION_SECRET: "test-session-secret",
});
const github = () => ({
  GITHUB_CLIENT_ID: CLIENT_ID,
  GITHUB_CLIENT_SECRET: CLIENT_SECRET,
  GITHUB_ISSUER_URL: fake.url,
  SESSION_SECRET: "test-session-secret",
});

function build(env: Record<string, string>) {
  for (const name of AUTH_VARS) delete process.env[name];
  Object.assign(process.env, env);
  return createApp();
}

async function start(env: Record<string, string>): Promise<string> {
  const server = await new Promise<http.Server>((resolve) => {
    const s = build(env).listen(0, "127.0.0.1", () => resolve(s));
  });
  servers.push(server);
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

/** A recipe body that passes validation, with a distinct ingredient name. */
const recipeBody = (title: string, ingredient: string) => ({
  title,
  servings: 2,
  ingredients: [{ name: ingredient, rawText: ingredient }],
});

const one = (rows: unknown) => rows as { id: number; title: string }[];
const names = async (b: Browser) => ((await b.json("/api/shopping-list/pantry")) as { names: string[] }).names;

describe("two users' data never cross", () => {
  let app = "";
  let a: Browser;
  let b: Browser;
  let recipeA = { id: 0, title: "" };

  beforeEach(async () => {
    app = await start({ ...google(), ...github() });
    a = new Browser(app);
    b = new Browser(app);
    await a.signIn("google");
    await b.signIn("github");
    recipeA = await (await a.fetch("/api/recipes", post(recipeBody("A's soup", "stock")))).json() as typeof recipeA;
  });

  it("keeps the list, get and delete apart", async () => {
    expect(one(await a.json("/api/recipes")).map((r) => r.title)).toEqual(["A's soup"]);
    expect(await b.json("/api/recipes")).toEqual([]);

    // Another user's id in a URL is a 404, never a 403 - ids do not leak.
    expect((await b.fetch(`/api/recipes/${recipeA.id}`)).status).toBe(404);
    expect((await b.fetch(`/api/recipes/${recipeA.id}`, { method: "DELETE" })).status).toBe(404);
    // ...and A's recipe is untouched by B's failed delete.
    expect(one(await a.json("/api/recipes")).length).toBe(1);
  });

  it("keeps meal plans apart, slot by slot", async () => {
    const recipeB = (await (await b.fetch("/api/recipes", post(recipeBody("B's pie", "apple")))).json()) as { id: number };

    // Both plan the same evening; the old shared-state table would have let one
    // overwrite the other.
    expect((await a.fetch(`/api/meal-plan/${WEEK}/1/dinner`, put({ recipeId: recipeA.id }))).status).toBe(200);
    expect((await b.fetch(`/api/meal-plan/${WEEK}/1/dinner`, put({ recipeId: recipeB.id }))).status).toBe(200);

    const aWeek = (await a.json(`/api/meal-plan?week=${WEEK}`)) as { entries: { recipe_title: string }[] };
    const bWeek = (await b.json(`/api/meal-plan?week=${WEEK}`)) as { entries: { recipe_title: string }[] };
    expect(aWeek.entries.map((e) => e.recipe_title)).toEqual(["A's soup"]);
    expect(bWeek.entries.map((e) => e.recipe_title)).toEqual(["B's pie"]);

    // B cannot plan A's recipe: the id is validated against B's own recipes.
    expect((await b.fetch(`/api/meal-plan/${WEEK}/2/dinner`, put({ recipeId: recipeA.id }))).status).toBe(400);

    // Clearing one plan leaves the other alone.
    expect((await b.fetch(`/api/meal-plan/${WEEK}/1/dinner`, { method: "DELETE" })).status).toBe(204);
    const aAfter = (await a.json(`/api/meal-plan?week=${WEEK}`)) as { entries: unknown[] };
    expect(aAfter.entries).toHaveLength(1);
  });

  it("refuses a day that doesn't exist, for the list, the export and the plan", async () => {
    for (const path of ["/api/shopping-list", "/api/shopping-list/export", "/api/meal-plan"])
      for (const day of ["2026-02-30", "not-a-date"]) expect((await a.fetch(`${path}?week=${day}`)).status).toBe(400);
  });

  it("builds the shopping list and the export from the user's own plan", async () => {
    await b.fetch("/api/recipes", post(recipeBody("B's pie", "apple")));
    const recipeB = one(await b.json("/api/recipes"))[0];
    await a.fetch(`/api/meal-plan/${WEEK}/1/dinner`, put({ recipeId: recipeA.id }));
    await b.fetch(`/api/meal-plan/${WEEK}/1/dinner`, put({ recipeId: recipeB.id }));

    const aList = JSON.stringify(await a.json(`/api/shopping-list?week=${WEEK}`));
    const bList = JSON.stringify(await b.json(`/api/shopping-list?week=${WEEK}`));
    expect(aList).toContain("stock");
    expect(aList).not.toContain("apple");
    expect(bList).toContain("apple");
    expect(bList).not.toContain("stock");

    const aExport = await (await a.fetch(`/api/shopping-list/export?week=${WEEK}&format=csv`)).text();
    expect(aExport).toContain("stock");
    expect(aExport).not.toContain("apple");
  });

  it("keeps the pantry marks apart", async () => {
    await a.fetch("/api/shopping-list/pantry", put({ name: "salt" }));
    expect(await names(a)).toEqual(["salt"]);
    expect(await names(b)).toEqual([]);

    await b.fetch("/api/shopping-list/pantry", put({ name: "onion" }));
    expect(await names(a)).toEqual(["salt"]);
    expect(await names(b)).toEqual(["onion"]);

    // Toggling A off leaves B's mark alone; clearing B leaves nothing behind.
    await a.fetch("/api/shopping-list/pantry", put({ name: "salt" }));
    expect(await names(a)).toEqual([]);
    expect(await names(b)).toEqual(["onion"]);
    await b.fetch("/api/shopping-list/pantry", { method: "DELETE" });
    expect(await names(b)).toEqual([]);
  });
});

describe("legacy data (user_id NULL)", () => {
  function seedLegacy() {
    db.prepare("INSERT INTO recipe (title, servings, instructions) VALUES ('Legacy stew', 4, '')").run();
    db.prepare("INSERT INTO pantry_have (name, have) VALUES ('legacy spice', 1)").run();
    db.prepare(
      "INSERT INTO meal_plan_entry (week_start_date, day_of_week, meal_type) VALUES (?, 2, 'dinner')",
    ).run(WEEK);
  }

  it("is claimed by the named user on sign-in, and stays hidden from the other", async () => {
    seedLegacy();
    process.env.CLAIM_LEGACY_DATA_FOR = "google:google-sub-123";
    const app = await start({ ...google(), ...github() });

    const a = new Browser(app);
    await a.signIn("google");
    expect(one(await a.json("/api/recipes")).map((r) => r.title)).toEqual(["Legacy stew"]);
    expect(await names(a)).toEqual(["legacy spice"]);
    const aWeek = (await a.json(`/api/meal-plan?week=${WEEK}`)) as { entries: unknown[] };
    expect(aWeek.entries).toHaveLength(1);

    // Nobody else: the GitHub user is not the named subject.
    const b = new Browser(app);
    await b.signIn("github");
    expect(await b.json("/api/recipes")).toEqual([]);
    expect(await names(b)).toEqual([]);
  });

  it("leaves nothing behind when the user already filled a slot the household had planned", async () => {
    const env = { ...google(), API_TOKEN: "test-bearer" };
    const app = await start(env);
    const household = new Browser(app, BEARER);
    const recipe = await household.json("/api/recipes", post(recipeBody("Household stew", "stock")));
    await household.fetch(`/api/meal-plan/${WEEK}/0/dinner`, put({ recipeId: recipe.id }));
    await household.fetch(`/api/meal-plan/${WEEK}/1/dinner`, put({ recipeId: recipe.id }));
    const a = new Browser(app);
    await a.signIn("google");
    await a.fetch(`/api/meal-plan/${WEEK}/0/dinner`, put({ note: "mine" }));

    process.env.CLAIM_LEGACY_DATA_FOR = "google:google-sub-123";
    await a.signIn("google");

    // The user's own entry wins; the free slot is filled from the household's.
    const { entries } = await a.json(`/api/meal-plan?week=${WEEK}`);
    expect(entries.map((e: any) => [e.day_of_week, e.recipe_title, e.note])).toEqual([
      [0, null, "mine"],
      [1, "Household stew", null],
    ]);
    expect((await household.json(`/api/meal-plan?week=${WEEK}`)).entries).toEqual([]);
    expect((await household.json(`/api/shopping-list?week=${WEEK}`)).items).toEqual([]);
  });

  it("happens once: what the bearer adds later stays the household's", async () => {
    process.env.CLAIM_LEGACY_DATA_FOR = "google:google-sub-123";
    const app = await start({ ...google(), API_TOKEN: "test-bearer" });
    const household = new Browser(app, BEARER);
    await household.fetch("/api/recipes", post(recipeBody("Before", "stock")));
    const a = new Browser(app);
    await a.signIn("google");

    await household.fetch("/api/recipes", post(recipeBody("After", "apple")));
    await household.fetch("/api/shopping-list/pantry", put({ name: "salt" }));
    await household.fetch(`/api/meal-plan/${WEEK}/0/dinner`, put({ note: "later" }));
    await a.signIn("google");

    expect(one(await a.json("/api/recipes")).map((r) => r.title)).toEqual(["Before"]);
    expect(await names(a)).toEqual([]);
    expect((await a.json(`/api/meal-plan?week=${WEEK}`)).entries).toEqual([]);
    expect(one(await household.json("/api/recipes")).map((r) => r.title)).toEqual(["After"]);
    expect(await names(household)).toEqual(["salt"]);
  });

  // The previous version has no owners, so after a rollback it can plan anyone's recipe.
  it("never shows a recipe through a plan entry that has another owner", async () => {
    const app = await start({ ...google(), API_TOKEN: "test-bearer" });
    const household = new Browser(app, BEARER);
    const a = new Browser(app);
    await a.signIn("google");
    const mine = await a.json("/api/recipes", post(recipeBody("A's soup", "stock")));
    const theirs = await household.json("/api/recipes", post(recipeBody("Household pie", "apple")));
    await household.fetch(`/api/meal-plan/${WEEK}/0/dinner`, put({ note: "x" }));
    await a.fetch(`/api/meal-plan/${WEEK}/0/dinner`, put({ note: "x" }));
    db.prepare("UPDATE meal_plan_entry SET recipe_id = ?").run(mine.id);
    db.prepare("UPDATE user_meal_plan_entry SET recipe_id = ?").run(theirs.id);

    for (const who of [a, household]) {
      expect((await who.json(`/api/meal-plan?week=${WEEK}`)).entries[0].recipe_title).toBeNull();
      expect((await who.json(`/api/shopping-list?week=${WEEK}`)).items).toEqual([]);
    }
  });

  it("stays hidden when CLAIM_LEGACY_DATA_FOR is unset", async () => {
    seedLegacy();
    const app = await start(google());
    const a = new Browser(app);
    await a.signIn("google");
    expect(await a.json("/api/recipes")).toEqual([]);
    expect(await names(a)).toEqual([]);
  });

  it("stays hidden when the env names a different subject", async () => {
    seedLegacy();
    process.env.CLAIM_LEGACY_DATA_FOR = "google:someone-else";
    const app = await start(google());
    const a = new Browser(app);
    await a.signIn("google");
    expect(await a.json("/api/recipes")).toEqual([]);
  });
});

// Neither mode has a user: both work on the household's rows, exactly as before
// there was a login.
describe.each([
  ["login off", () => ({}), {}],
  ["an API_TOKEN bearer with login on", () => ({ ...google(), API_TOKEN: "test-bearer" }), BEARER],
] as [string, () => Record<string, string>, Record<string, string>][])("%s", (_name, env, headers) => {
  it("keeps one row per slot, with the latest value", async () => {
    const household = new Browser(await start(env()), headers);
    const first = await household.json("/api/recipes", post(recipeBody("One", "stock")));
    const second = await household.json("/api/recipes", post(recipeBody("Two", "apple")));
    await household.fetch(`/api/meal-plan/${WEEK}/0/dinner`, put({ recipeId: first.id }));
    const saved = await household.json(`/api/meal-plan/${WEEK}/0/dinner`, put({ recipeId: second.id }));
    expect(saved.recipe_title).toBe("Two");

    const { entries } = await household.json(`/api/meal-plan?week=${WEEK}`);
    expect(entries.map((e: { recipe_title: string }) => e.recipe_title)).toEqual(["Two"]);
    const list = JSON.stringify(await household.json(`/api/shopping-list?week=${WEEK}`));
    expect(list).toContain("apple");
    expect(list).not.toContain("stock");
  });

  it("answers with the same fields as before there were users", async () => {
    const household = new Browser(await start(env()), headers);
    const recipe = await household.json("/api/recipes", post(recipeBody("One", "stock")));
    const [listed] = await household.json("/api/recipes");
    const entry = await household.json(`/api/meal-plan/${WEEK}/0/dinner`, put({ recipeId: recipe.id }));
    for (const body of [recipe, listed, entry]) expect(body).not.toHaveProperty("user_id");
  });
});

describe("delete my account", () => {
  it("removes the user and every row they own, and nobody else's", async () => {
    const app = await start({ ...google(), ...github() });
    const a = new Browser(app);
    const b = new Browser(app);
    await a.signIn("google");
    await b.signIn("github");

    await a.fetch("/api/recipes", post(recipeBody("A's soup", "stock")));
    await a.fetch("/api/shopping-list/pantry", put({ name: "salt" }));
    const recipeA = one(await a.json("/api/recipes"))[0];
    await a.fetch(`/api/meal-plan/${WEEK}/1/dinner`, put({ recipeId: recipeA.id }));
    await b.fetch("/api/recipes", post(recipeBody("B's pie", "apple")));

    const res = await a.fetch("/api/auth/account", { method: "DELETE" });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });

    // The session is gone with the user.
    expect((await a.fetch("/api/recipes")).status).toBe(401);

    const users = db.prepare("SELECT COUNT(*) AS n FROM user").get() as { n: number };
    expect(users.n).toBe(1); // B remains
    const recipes = db.prepare("SELECT COUNT(*) AS n FROM recipe").get() as { n: number };
    expect(recipes.n).toBe(1); // B's
    // A's plan and marks are gone; B never made any.
    for (const table of ["user_meal_plan_entry", "user_pantry_have"]) {
      expect(db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get()).toEqual({ n: 0 });
    }

    // B is untouched.
    expect(one(await b.json("/api/recipes")).map((r) => r.title)).toEqual(["B's pie"]);
  });

  it("removes the household rows the user claimed, from every table", async () => {
    process.env.CLAIM_LEGACY_DATA_FOR = "google:google-sub-123";
    db.exec(`
      INSERT INTO recipe (title) VALUES ('Legacy stew');
      INSERT INTO meal_plan_entry (week_start_date, day_of_week, note) VALUES ('${WEEK}', 2, 'legacy note');
      INSERT INTO pantry_have (name) VALUES ('legacy spice');
    `);
    const a = new Browser(await start(google()));
    await a.signIn("google");
    expect((await a.fetch("/api/auth/account", { method: "DELETE" })).status).toBe(200);

    for (const table of allTables().filter((name) => name !== "legacy_claim")) {
      expect({ table, ...(db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as object) }).toEqual({ table, n: 0 });
    }
  });
});

describe("public hardening", () => {
  it("rate-limits recipe import per user, not per house", async () => {
    const app = await start({
      ...google(),
      ...github(),
      IMPORT_RATE_LIMIT_MAX: "2",
      IMPORT_RATE_LIMIT_WINDOW_MS: "600000",
    });
    const a = new Browser(app);
    const b = new Browser(app);
    await a.signIn("google");
    await b.signIn("github");
    const badUrl = post({ url: "not-a-url" });

    expect((await a.fetch("/api/recipes/import", badUrl)).status).toBe(400);
    expect((await a.fetch("/api/recipes/import", badUrl)).status).toBe(400);
    expect((await a.fetch("/api/recipes/import", badUrl)).status).toBe(429);
    // B has their own allowance.
    expect((await b.fetch("/api/recipes/import", badUrl)).status).not.toBe(429);
  });

  it("reads a pasted recipe only for a signed-in user on this site, and within limits", async () => {
    const app = await start({ ...google(), IMPORT_RATE_LIMIT_MAX: "1", IMPORT_RATE_LIMIT_WINDOW_MS: "600000" });
    const paste = post({ text: "Soup\nIngredients\n1 dl milk\nMethod\nStir." });
    expect((await fetch(`${app}/api/recipes/draft`, paste)).status).toBe(401);
    const a = new Browser(app);
    await a.signIn("google");
    const elsewhere = { ...paste, headers: { ...paste.headers, origin: "https://evil.example" } };
    expect((await a.fetch("/api/recipes/draft", elsewhere)).status).toBe(403);
    for (let i = 0; i < 3; i += 1) expect((await a.fetch("/api/recipes/draft", paste)).status).toBe(200);
    expect((await a.fetch("/api/recipes/draft", paste)).status).toBe(429);
    // Links have an allowance of their own.
    expect((await a.fetch("/api/recipes/import", post({ url: "https://www.ica.se/recept/x" }))).status).toBe(422);
  });

  it("rate-limits sign-in", async () => {
    const app = await start({ ...google(), SIGNIN_RATE_LIMIT_MAX: "2", SIGNIN_RATE_LIMIT_WINDOW_MS: "600000" });
    const browser = new Browser(app);
    expect((await browser.fetch("/api/auth/login/google")).status).toBe(302);
    expect((await browser.fetch("/api/auth/login/google")).status).toBe(302);
    expect((await browser.fetch("/api/auth/login/google")).status).toBe(429);
  });

  it("caps the number of recipes per user", async () => {
    process.env.MAX_RECIPES_PER_USER = "2";
    const app = await start({ ...google(), ...github() });
    const a = new Browser(app);
    const b = new Browser(app);
    await a.signIn("google");
    await b.signIn("github");

    expect((await a.fetch("/api/recipes", post(recipeBody("one", "a")))).status).toBe(201);
    expect((await a.fetch("/api/recipes", post(recipeBody("two", "b")))).status).toBe(201);
    expect((await a.fetch("/api/recipes", post(recipeBody("three", "c")))).status).toBe(429);
    // The cap is per user: B's own allowance is untouched.
    expect((await b.fetch("/api/recipes", post(recipeBody("B's", "d")))).status).toBe(201);
  });

  it("caps the JSON body well under a megabyte, and answers 413 over it", async () => {
    const app = await start({});
    const recipe = (size: number) => post({ ...recipeBody("Big", "a"), instructions: "x".repeat(size) });
    // A recipe at the per-field instructions limit is well under the body cap.
    expect((await fetch(`${app}/api/recipes`, recipe(20000))).status).toBe(201);
    const res = await fetch(`${app}/api/recipes`, recipe(600 * 1024));
    expect(res.status).toBe(413);
    expect(await res.json()).toEqual({ error: "Request body too large" });
  });

  it("caps a user's plan slots and pantry marks, but still changes existing ones", async () => {
    const app = await start({ ...google(), API_TOKEN: "test-bearer" });
    const a = new Browser(app);
    await a.signIn("google");
    await a.fetch(`/api/meal-plan/${WEEK}/1/dinner`, put({ note: "first" }));
    await a.fetch("/api/shopping-list/pantry", put({ name: "salt" }));
    db.exec(`
      WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 4999)
      INSERT INTO user_meal_plan_entry (user_id, week_start_date, day_of_week, note)
        SELECT (SELECT id FROM user), 'filler-' || i, 0, 'x' FROM n;
      WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 1999)
      INSERT INTO user_pantry_have (user_id, name) SELECT (SELECT id FROM user), 'filler-' || i FROM n;
    `);
    expect((await a.fetch(`/api/meal-plan/${WEEK}/2/dinner`, put({ note: "new" }))).status).toBe(429);
    expect((await a.fetch("/api/shopping-list/pantry", put({ name: "new" }))).status).toBe(429);
    expect((await a.fetch(`/api/meal-plan/${WEEK}/1/dinner`, put({ note: "again" }))).status).toBe(200);
    // Marks from when the cap was 5000 are all still listed.
    db.exec(`WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 3000)
             INSERT INTO user_pantry_have (user_id, name) SELECT (SELECT id FROM user), 'older-' || i FROM n`);
    expect(await names(a)).toHaveLength(5000);
    expect(await a.json("/api/shopping-list/pantry", put({ name: "salt" }))).toEqual({ have: false });
  });

  it("does not cap the household's own recipes when login is off", async () => {
    process.env.MAX_RECIPES_PER_USER = "1";
    const app = await start({});
    expect((await fetch(`${app}/api/recipes`, post(recipeBody("one", "a")))).status).toBe(201);
    expect((await fetch(`${app}/api/recipes`, post(recipeBody("two", "b")))).status).toBe(201);
  });
});

describe("text a client can store", () => {
  const long = (n: number) => "x".repeat(n);
  const NUL = "\0";
  const signedIn = async (extra: Record<string, string> = {}) => {
    const user = new Browser(await start({ ...google(), API_TOKEN: "test-bearer", ...extra }));
    await user.signIn("google");
    return user;
  };
  const userId = () => (db.prepare("SELECT id FROM user").get() as { id: number }).id;
  const pantry = (b: Browser) => b.json("/api/shopping-list/pantry");
  const mark = (b: Browser, name: string) => b.fetch("/api/shopping-list/pantry", put({ name }));

  it("limits a pantry mark's name, for a user and for the household", async () => {
    const user = await signedIn();
    const household = new Browser(await start({}));
    for (const who of [user, household]) {
      expect((await mark(who, "\u4e2d".repeat(200))).status).toBe(200);
      const tooLong = await mark(who, long(201));
      expect(tooLong.status).toBe(400);
      expect(await tooLong.json()).toEqual({ error: "Ingredient name is too long (maximum 200 characters)." });
      expect((await mark(who, `${NUL}salt`)).status).toBe(400);
      expect((await pantry(who)).names).toEqual(["\u4e2d".repeat(200)]);
    }
  });

  it("caps the household's pantry marks too", async () => {
    const household = new Browser(await start({}));
    db.exec(`WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 2000)
             INSERT INTO pantry_have (name) SELECT 'filler-' || i FROM n`);
    expect((await mark(household, "salt")).status).toBe(429);
    expect(await (await mark(household, "filler-1")).json()).toEqual({ have: false });
  });

  it("lists the pantry without older oversized names, and leaves them stored", async () => {
    const user = await signedIn();
    await mark(user, "salt");
    const insert = db.prepare("INSERT INTO user_pantry_have (user_id, name) VALUES (?, ?)");
    for (const name of [long(250_000), `${NUL}${long(250_000)}`]) insert.run(userId(), name);
    expect(await pantry(user)).toEqual({ names: ["salt"] });
    expect(db.prepare("SELECT COUNT(*) FROM user_pantry_have").pluck().get()).toBe(3);
  });

  it("claims oversized household rows unchanged, and still reads them safely", async () => {
    const app = await start({ ...google(), CLAIM_LEGACY_DATA_FOR: "google:google-sub-123" });
    db.prepare("INSERT INTO pantry_have (name) VALUES (?), ('salt')").run(long(250_000));
    db.prepare("INSERT INTO meal_plan_entry (week_start_date, day_of_week, note) VALUES (?, 0, ?)").run(WEEK, long(250_000));
    const user = new Browser(app);
    await user.signIn("google");
    expect(await pantry(user)).toEqual({ names: ["salt"] });
    expect((await user.json(`/api/meal-plan?week=${WEEK}`)).entries[0].note).toBe(`${long(1999)}…`);
    expect(db.prepare("SELECT MAX(OCTET_LENGTH(name)) FROM user_pantry_have").pluck().get()).toBe(250_000);
    expect(db.prepare("SELECT OCTET_LENGTH(note) FROM user_meal_plan_entry").pluck().get()).toBe(250_000);
  });

  it("shortens an older oversized note and title in the plan, and keeps the note when only servings change", async () => {
    const user = await signedIn();
    const slot = `/api/meal-plan/${WEEK}/0/dinner`;
    const recipeId = Number(
      db.prepare("INSERT INTO recipe (user_id, title) VALUES (?, ?)").run(userId(), long(500_000)).lastInsertRowid,
    );
    // Emoji: two JavaScript characters each, so even the shortened note is over the limit.
    const stored = "\u{1F35D}".repeat(5000);
    db.prepare(
      "INSERT INTO user_meal_plan_entry (user_id, week_start_date, day_of_week, recipe_id, note) VALUES (?, ?, 0, ?, ?)",
    ).run(userId(), WEEK, recipeId, stored);
    const storedNote = () => db.prepare("SELECT note FROM user_meal_plan_entry").pluck().get();

    const [entry] = (await user.json(`/api/meal-plan?week=${WEEK}`)).entries;
    expect(entry.recipe_title).toBe(`${long(299)}…`);
    expect(entry.note).toBe(`${"\u{1F35D}".repeat(1999)}…`);

    const saved = await user.fetch(slot, put({ recipeId, servingsOverride: 6, note: entry.note }));
    expect(saved.status).toBe(200);
    expect(storedNote()).toBe(stored);
    expect((await user.fetch(slot, put({ recipeId, note: "leftovers" }))).status).toBe(200);
    expect(storedNote()).toBe("leftovers");
    expect((await user.fetch(slot, put({ note: `${NUL}x` }))).status).toBe(400);
    expect((await user.fetch(slot, put({ note: long(2001) }))).status).toBe(400);
  });

  it("makes every large response wait for the budget all users share, but no small one", async () => {
    const user = await signedIn();
    const wide = "\u4e2d";
    const recipe = db.prepare("INSERT INTO recipe (user_id, title, instructions) VALUES (?, ?, ?)");
    const line = db.prepare("INSERT INTO recipe_ingredient (recipe_id, position, raw_text, quantity, name) VALUES (?, ?, 'x', 1, ?)");
    const plan = db.prepare("INSERT INTO user_meal_plan_entry (user_id, week_start_date, day_of_week, meal_type, recipe_id, note) VALUES (?, ?, ?, ?, ?, ?)");
    const pantry = db.prepare("INSERT INTO user_pantry_have (user_id, name) VALUES (?, ?)");
    const old = recipe.run(userId(), "Old", long(25_100_000)).lastInsertRowid; // nearly the whole budget
    const large = recipe.run(userId(), "Large", long(100_000)).lastInsertRowid;
    db.transaction(() => {
      for (let i = 0; i < 200; i += 1) {
        recipe.run(userId(), wide.repeat(300), "");
        line.run(large, i, i + wide.repeat(190));
        pantry.run(userId(), i + wide.repeat(190));
      }
      for (let day = 0; day < 7; day += 1) {
        for (const meal of ["breakfast", "lunch", "dinner"]) plan.run(userId(), WEEK, day, meal, large, wide.repeat(2000));
      }
    })();

    const held = await user.fetch(`/api/recipes/${old}`); // its body is never read
    const routes = ["/api/recipes", `/api/recipes/${large}`, `/api/meal-plan?week=${WEEK}`, "/api/shopping-list/pantry",
      `/api/shopping-list?week=${WEEK}`, `/api/shopping-list/export?week=${WEEK}`];
    const answers = Promise.all(routes.map(async (route) => [route, (await user.fetch(route)).status]));
    expect((await user.fetch("/api/health")).status).toBe(200);
    expect((await user.fetch("/api/auth/me")).status).toBe(200);
    expect((await user.fetch("/api/shopping-list?week=2026-01-05")).status).toBe(200);
    expect(await answers).toEqual(routes.map((route) => [route, 503]));

    await held.body!.cancel();
    for (const route of routes) expect((await user.fetch(route)).status).toBe(200);
  }, 30_000);

  it("builds a bounded shopping list from older oversized recipes, whose items can be marked", async () => {
    const user = await signedIn();
    const recipeId = Number(db.prepare("INSERT INTO recipe (user_id, title) VALUES (?, 'Old')").run(userId()).lastInsertRowid);
    const line = db.prepare("INSERT INTO recipe_ingredient (recipe_id, position, raw_text, quantity, unit, name) VALUES (?, ?, ?, 1, ?, ?)");
    line.run(recipeId, 0, long(500_000), long(500_000), long(500_000));
    for (let i = 1; i < 6000; i += 1) line.run(recipeId, i, `raw ${i}`, null, `item ${i}`);
    await user.fetch(`/api/meal-plan/${WEEK}/0/dinner`, put({ recipeId }));

    const { items } = await user.json(`/api/shopping-list?week=${WEEK}`);
    expect(items).toHaveLength(5000);
    const big = items.find((i: { name: string }) => i.name.startsWith("xxx"));
    expect(big).toMatchObject({ name: `${long(199)}…`, unit: `${long(49)}…` });
    expect(big).not.toHaveProperty("sources"); // no client uses them, and they would triple the response
    expect((await mark(user, big.name)).status).toBe(200);
  });

  it("cuts an oversized display name from the provider, and one already stored", async () => {
    const name = fake.profile.name;
    try {
      fake.profile.name = `${NUL}${long(5000)}`;
      const user = await signedIn();
      expect((await user.json("/api/auth/me")).displayName).toBe(long(200));
      db.prepare("UPDATE user SET display_name = ?").run(long(5000));
      expect((await user.json("/api/auth/me")).displayName).toBe(`${long(199)}…`);
    } finally {
      fake.profile.name = name;
    }
  });

  it("caps how many requests one user has open at once, not another user or the household", async () => {
    const app = await start({ ...google(), ...github(), API_TOKEN: "test-bearer" });
    const a = new Browser(app);
    await a.signIn("google");
    const b = new Browser(app);
    await b.signIn("github");
    // Ten requests whose body never arrives, so they stay open.
    const cookie = [...a.cookies].map(([k, v]) => `${k}=${v}`).join("; ");
    const stuck = Array.from({ length: 10 }, () => {
      const req = http.request(`${app}/api/recipes`, {
        method: "POST",
        headers: { cookie, "content-type": "application/json", "content-length": 100 },
      });
      req.on("error", () => {});
      req.write("{");
      return req;
    });
    const status = async (who: Browser) => (await who.fetch("/api/recipes")).status;
    const eventually = async (expected: number) => {
      for (let i = 0; i < 100 && (await status(a)) !== expected; i += 1) await new Promise((r) => setTimeout(r, 20));
      expect(await status(a)).toBe(expected);
    };
    await eventually(429);
    expect(await status(b)).toBe(200);
    expect(await status(new Browser(app, BEARER))).toBe(200);
    for (const req of stuck) req.destroy();
    await eventually(200);
  });

  it("refuses an over-long import link before fetching it, and an over-long line to preview", async () => {
    const user = await signedIn();
    const link = (tail: string) => user.fetch("/api/recipes/import", post({ url: `https://example.com/${tail}` }));
    expect(await (await link(long(3000))).json()).toEqual({ error: "Recipe source URL is too long (maximum 2048 characters)." });
    expect(await (await link(NUL)).json()).toEqual({ error: "Recipe source URL: remove the invalid character (NUL)." });
    const preview = await user.fetch("/api/recipes/ingredients/parse-preview", post({ text: long(501) }));
    expect(preview.status).toBe(400);
  });
});
