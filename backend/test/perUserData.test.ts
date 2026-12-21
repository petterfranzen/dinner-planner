import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "@jest/globals";
import fs from "node:fs";
import type http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import type { Database } from "better-sqlite3";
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
  "MAX_BODY_SIZE",
];

const WEEK = "2026-11-02";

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

beforeEach(() => {
  for (const name of TUNING_VARS) delete process.env[name];
  // recipe_ingredient cascades from recipe; meal_plan_entry's recipe_id is set
  // to NULL first, just in delete order below.
  db.exec(`
    DELETE FROM meal_plan_entry;
    DELETE FROM recipe;
    DELETE FROM pantry_have_user;
    DELETE FROM pantry_have;
    DELETE FROM session;
    DELETE FROM user;
  `);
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

const post = (body: unknown) => ({
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify(body),
});
const put = (body: unknown) => ({
  method: "PUT",
  headers: { "content-type": "application/json" },
  body: JSON.stringify(body),
});

/** A cookie jar over fetch that never follows redirects. */
class Browser {
  cookies = new Map<string, string>();
  constructor(private app: string) {}

  async fetch(target: string, init: RequestInit = {}) {
    const cookie = [...this.cookies].map(([k, v]) => `${k}=${v}`).join("; ");
    const res = await fetch(new URL(target, this.app), {
      redirect: "manual",
      ...init,
      headers: { ...(init.headers as Record<string, string> | undefined), ...(cookie ? { cookie } : {}) },
    });
    for (const line of res.headers.getSetCookie()) {
      const [, name, value] = /^([^=]+)=([^;]*)/.exec(line)!;
      if (value) this.cookies.set(name, value);
      else this.cookies.delete(name);
    }
    return res;
  }

  /** Signs in at the fake provider and returns the callback response. */
  async signIn(provider = "google") {
    const login = await this.fetch(`/api/auth/login/${provider}`);
    expect(login.status).toBe(302);
    const grant = await fetch(login.headers.get("location")!, { redirect: "manual" });
    expect(grant.status).toBe(302);
    return this.fetch(grant.headers.get("location")!);
  }

  async json<T = any>(target: string, init?: RequestInit): Promise<T> {
    return (await this.fetch(target, init)).json() as Promise<T>;
  }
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
    db.prepare("INSERT INTO pantry_have_user (user_id, name, have) VALUES (NULL, 'legacy spice', 1)").run();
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
    const pantry = db.prepare("SELECT COUNT(*) AS n FROM pantry_have_user").get() as { n: number };
    expect(pantry.n).toBe(0); // A's, gone; B never marked one

    // B is untouched.
    expect(one(await b.json("/api/recipes")).map((r) => r.title)).toEqual(["B's pie"]);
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

  it("rejects a request body over the size limit with a 413", async () => {
    const app = await start({ ...google(), MAX_BODY_SIZE: "1kb" });
    const res = await fetch(`${app}/api/recipes`, post({ title: "x".repeat(4000), ingredients: [{ name: "a" }] }));
    expect(res.status).toBe(413);
    expect(await res.json()).toEqual({ error: "Request body too large" });
  });
});
