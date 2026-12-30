import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "@jest/globals";
import type { Database } from "better-sqlite3";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { Browser, post, put } from "./browser.js";
import { CLIENT_ID, CLIENT_SECRET, startFakeProvider } from "./fakeProvider.js";

// Real app, real sign-in, several people. DATA_DIR must be set before db.js is
// imported, so beforeAll does it.

const WEEK = "2026-11-02";
const SLOT = `/api/meal-plan/${WEEK}/1/dinner`;
const BEARER = "test-bearer";
const ENV = {
  SESSION_SECRET: "test-session-secret",
  API_TOKEN: BEARER,
  SIGNIN_RATE_LIMIT_MAX: "1000",
};
const CAPS = ["MAX_RECIPES_PER_USER", "MAX_STORAGE_BYTES_PER_USER", "CLAIM_LEGACY_DATA_FOR"];

let fake: Awaited<ReturnType<typeof startFakeProvider>>;
let app: import("express").Express;
let db: Database;
let base = "";
let server: http.Server;
let dataDir = "";

beforeAll(async () => {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "dp-household-test-"));
  fake = await startFakeProvider();
  Object.assign(process.env, ENV, {
    DATA_DIR: dataDir,
    GOOGLE_CLIENT_ID: CLIENT_ID,
    GOOGLE_CLIENT_SECRET: CLIENT_SECRET,
    GOOGLE_ISSUER_URL: fake.url,
  });
  ({ db } = await import("../src/db.js"));
  const { createApp } = await import("../src/app.js");
  build = createApp;
}, 30_000);

let build: () => import("express").Express;

beforeEach(async () => {
  for (const name of CAPS) delete process.env[name];
  db.pragma("foreign_keys = OFF");
  for (const table of tables()) db.exec(`DELETE FROM ${table}`);
  db.pragma("foreign_keys = ON");
  app = build(); // a new one, for its own rate limits
  server = await new Promise<http.Server>((resolve) => {
    const s = app.listen(0, "127.0.0.1", () => resolve(s));
  });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterEach(() => {
  server.close();
  expect(db.pragma("foreign_key_check")).toEqual([]);
});

afterAll(() => {
  fake.close();
  db.close();
  fs.rmSync(dataDir, { recursive: true, force: true });
});

const tables = () =>
  db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").pluck().all() as string[];
const count = (table: string) => db.prepare(`SELECT COUNT(*) FROM ${table}`).pluck().get() as number;

async function person(name: string): Promise<Browser> {
  Object.assign(fake.profile, { sub: `sub-${name}`, name });
  const browser = new Browser(base);
  await browser.signIn("google");
  return browser;
}

const DELETE = { method: "DELETE" };
const recipe = (title: string, extra: object = {}) => ({
  title,
  servings: 2,
  ingredients: [{ name: `${title} stock`, rawText: `${title} stock` }],
  ...extra,
});
const add = (who: Browser, title: string) => who.json("/api/recipes", post(recipe(title)));
const titles = async (who: Browser) => (await who.json<{ title: string }[]>("/api/recipes")).map((r) => r.title).sort();
const pantry = async (who: Browser) => (await who.json("/api/shopping-list/pantry")).names as string[];
const plan = async (who: Browser) => (await who.json(`/api/meal-plan?week=${WEEK}`)).entries as any[];
const invite = (who: Browser) => who.json<{ id: number; token: string }>("/api/household/invites", post({}));
const join = (who: Browser, token: string, bringRecipes = false) =>
  who.fetch("/api/household/join", post({ token, bringRecipes }));
const leave = (who: Browser, body: object = {}) => who.fetch("/api/household/leave", post(body));
const lookup = (who: Browser, token: string) => who.fetch("/api/household/invites/lookup", post({ token }));

/** Anna's household with Bo in it; each had something of their own before. */
async function shared(bringRecipes = false) {
  const anna = await person("Anna");
  const bo = await person("Bo");
  await add(anna, "Anna's soup");
  await add(bo, "Bo's pie");
  await bo.fetch(SLOT, put({ note: "Bo alone" }));
  await bo.fetch("/api/shopping-list/pantry", put({ name: "salt", have: true }));
  const { token } = await invite(anna);
  expect((await join(bo, token, bringRecipes)).status).toBe(200);
  return { anna, bo };
}

describe("everyone's own household", () => {
  it("is there without asking, and holds what they already had", async () => {
    const anna = await person("Anna");
    // What the version before households left: rows of the user, and no household.
    db.prepare("INSERT INTO recipe (user_id, title) SELECT id, 'Older' FROM user").run();
    expect(await titles(anna)).toEqual(["Older"]);
    const mine = await anna.json("/api/household");
    expect(mine).toEqual({
      members: [{ name: "Anna", provider: "google", joinedAt: expect.any(String), you: true }],
      invites: [],
      canLeave: false,
    });
    expect((await leave(anna)).status).toBe(409);
    expect(count("household")).toBe(1);
  });

  it("does not exist without a user", async () => {
    const bearer = new Browser(base, { authorization: `Bearer ${BEARER}` });
    expect((await bearer.fetch("/api/household")).status).toBe(404);
    expect((await bearer.fetch("/api/household/invites", post({}))).status).toBe(404);
    expect(count("household")).toBe(0);
  });

  it("receives the claimed legacy data, also when it is a shared one", async () => {
    const { anna, bo } = await shared();
    db.exec("INSERT INTO recipe (title) VALUES ('Legacy'); INSERT INTO pantry_have (name) VALUES ('rice')");
    process.env.CLAIM_LEGACY_DATA_FOR = "google:sub-Bo";
    await person("Bo");
    for (const who of [anna, bo]) {
      expect(await titles(who)).toEqual(["Anna's soup", "Legacy"]);
      expect(await pantry(who)).toEqual(["rice"]);
    }
  });
});

describe("an invitation", () => {
  it("shows whose household it is, and changes nothing until it is accepted", async () => {
    const anna = await person("Anna");
    await add(anna, "Soup");
    const bo = await person("Bo");
    const { token } = await invite(anna);
    const seen = await (await lookup(bo, token)).json();
    expect(seen).toEqual({
      invitedBy: { name: "Anna", provider: "google" },
      members: ["Anna"],
      recipeCount: 1,
      expiresAt: expect.any(String),
      alreadyMember: false,
    });
    expect((await (await lookup(anna, token)).json()) as object).toMatchObject({ alreadyMember: true });
    const days = (Date.parse((seen as any).expiresAt) - Date.now()) / 86_400_000;
    expect(days).toBeGreaterThan(6.9);
    expect(days).toBeLessThanOrEqual(7);
    expect(await titles(bo)).toEqual([]);
    expect((await anna.json("/api/household")).members).toHaveLength(1);
  });

  it("works once, and only as long as it is open", async () => {
    const anna = await person("Anna");
    const bo = await person("Bo");
    const cy = await person("Cy");
    const gone = async (token: string) => {
      const answers = [await lookup(cy, token), await join(cy, token)];
      for (const res of answers) {
        expect(res.status).toBe(404);
        expect(await res.json()).toEqual({ error: "This invitation is no longer valid. Ask for a new link." });
      }
    };

    const used = await invite(anna);
    expect((await join(bo, used.token)).status).toBe(200);
    await gone(used.token);

    const revoked = await invite(anna);
    expect((await bo.fetch(`/api/household/invites/${revoked.id}`, DELETE)).status).toBe(204);
    await gone(revoked.token);

    const expired = await invite(anna);
    db.prepare("UPDATE household_invite SET expires_at = '2026-01-01T00:00:00.000Z'").run();
    await gone(expired.token);
    expect((await anna.json("/api/household")).invites).toEqual([]);

    // An invitation goes with the person who sent it.
    const fromBo = await invite(bo);
    await leave(bo);
    await gone(fromBo.token);

    await gone("made-up");
    expect((await anna.json("/api/household")).members).toHaveLength(1);
  });

  it("is stored as a hash and listed without its token", async () => {
    const anna = await person("Anna");
    const { id, token } = await invite(anna);
    expect(token).toMatch(/^[\w-]{43}$/);
    expect(JSON.stringify(db.prepare("SELECT * FROM household_invite").all())).not.toContain(token);
    const { invites } = await anna.json("/api/household");
    expect(invites).toEqual([{ id, createdBy: "Anna", createdAt: expect.any(String), expiresAt: expect.any(String) }]);
    expect(JSON.stringify(invites)).not.toContain(token);
  });

  it("says who it is from without characters that turn the text around", async () => {
    const names = async (name: string) => {
      const anna = await person("Anna");
      db.prepare("UPDATE user SET display_name = ? WHERE provider_subject = 'sub-Anna'").run(name); // as an older version stored it
      const bo = await person("Bo");
      const { token } = await invite(anna);
      const asked = (await (await lookup(bo, token)).json()) as any;
      const { members, invites } = await anna.json("/api/household");
      return new Set([asked.invitedBy.name, ...asked.members, members[0].name, ...invites.map((i: any) => i.createdBy), (await anna.json("/api/auth/me")).displayName]);
    };
    expect(await names("\u202EAnna\u2066 \u200FB\u061C")).toEqual(new Set(["Anna B"]));
    expect(await names("\u202E")).toEqual(new Set(["Someone"]));
    expect(await names("\u200B\u0007")).toEqual(new Set(["Someone"]));
    const { plainName } = await import("../src/session.js");
    for (const unseen of ["\u200D\u2060 \uFEFF", "\u001B", "\u00AD\u3164", "\u2800", ""]) expect(plainName(unseen)).toBe("Someone");
    for (const seen of ["Ö", "李", "👩‍🍳", "سارة", "."]) expect(plainName(seen)).toBe(seen);
    expect(await names("דנה 👩‍🍳")).toEqual(new Set(["דנה 👩‍🍳"]));

    Object.assign(fake.profile, { sub: "sub-Cy", name: "\u202ECy" });
    await new Browser(base).signIn("google");
    expect(db.prepare("SELECT display_name FROM user WHERE provider_subject = 'sub-Cy'").pluck().get()).toBe("Cy");
  });

  it("has limits: open links, members, and tries", async () => {
    const anna = await person("Anna");
    const tokens = [];
    for (let i = 0; i < 5; i += 1) tokens.push((await invite(anna)).token);
    expect((await anna.fetch("/api/household/invites", post({}))).status).toBe(409);

    const home = db.prepare("SELECT id FROM household").pluck().get();
    db.exec("WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 9) INSERT INTO user (provider, provider_subject, display_name) SELECT 'google', 'x' || i, 'x' FROM n");
    db.prepare("INSERT INTO household_member (user_id, household_id) SELECT id, ? FROM user WHERE display_name = 'x'").run(home);
    const bo = await person("Bo");
    expect((await join(bo, tokens[0])).status).toBe(409); // ten are in it
    expect((await anna.json("/api/household")).invites).toHaveLength(5); // and the link isn't used up

    let status = 0;
    for (let i = 0; i < 60 && status !== 429; i += 1) status = (await lookup(bo, "guess")).status;
    expect(status).toBe(429);
    expect((await bo.fetch("/api/household")).status).toBe(200);
  });

  it("refuses a request that isn't one", async () => {
    const anna = await person("Anna");
    const bo = await person("Bo");
    const { token } = await invite(anna);
    for (const body of [{}, { token: 5 }, { token: ["x"] }, [], { token }, { token, bringRecipes: "yes" }]) {
      expect((await bo.fetch("/api/household/join", post(body))).status).toBe(400);
    }
    const elsewhere = { ...post({ token, bringRecipes: false }) };
    const crossSite = { ...elsewhere, headers: { ...elsewhere.headers, origin: "https://evil.example" } };
    expect((await bo.fetch("/api/household/join", crossSite)).status).toBe(403);
    expect((await fetch(`${base}/api/household/join`, elsewhere)).status).toBe(401);
    expect((await join(anna, token)).status).toBe(409); // her own
    expect((await bo.json("/api/household")).members).toHaveLength(1);
  });
});

describe("sharing", () => {
  it("gives both the same recipes, plan, pantry and list", async () => {
    const { anna, bo } = await shared();
    expect(await titles(bo)).toEqual(["Anna's soup"]);
    const pie = await add(bo, "Shared pie");
    expect(await titles(anna)).toEqual(["Anna's soup", "Shared pie"]);

    await anna.fetch(SLOT, put({ recipeId: pie.id }));
    expect((await plan(bo)).map((e) => e.recipe_title)).toEqual(["Shared pie"]);
    await bo.fetch("/api/shopping-list/pantry", put({ name: "flour", have: true }));
    expect(await pantry(anna)).toEqual(["flour"]);
    const lists = await Promise.all([anna, bo].map((who) => who.json(`/api/shopping-list?week=${WEEK}`)));
    expect(lists[0].items).toHaveLength(1);
    expect(lists[1]).toEqual(lists[0]);
    expect((await anna.json("/api/household")).members.map((m: any) => [m.name, m.you])).toEqual([["Anna", true], ["Bo", false]]);
  });

  it("copies the joiner's recipes when they bring them, once", async () => {
    const { anna, bo } = await shared(true);
    expect(await titles(anna)).toEqual(["Anna's soup", "Bo's pie"]);
    const pie = (await anna.json("/api/recipes")).find((r: any) => r.title === "Bo's pie");
    expect((await anna.json(`/api/recipes/${pie.id}`)).ingredients).toMatchObject([{ name: "Bo's pie stock" }]);

    // Out and in again, bringing everything: nothing doubles.
    expect(await (await leave(bo)).json()).toMatchObject({ recipesCopied: 1, recipesLeftBehind: 0 });
    const again = await (await join(bo, (await invite(anna)).token, true)).json();
    expect(again).toMatchObject({ recipesCopied: 0 });
    expect(await titles(anna)).toEqual(["Anna's soup", "Bo's pie"]);
  });

  it("keeps what the joiner had, untouched, until they come back to it", async () => {
    const { anna, bo } = await shared();
    await anna.fetch("/api/shopping-list/pantry", put({ name: "flour", have: true }));
    await bo.fetch(SLOT, put({ note: "together" }));
    expect(await (await leave(bo)).json()).toEqual({
      household: { members: [expect.objectContaining({ name: "Bo", you: true })], invites: [], canLeave: false },
      recipesCopied: 1,
      recipesLeftBehind: 0,
    });
    expect(await titles(bo)).toEqual(["Anna's soup", "Bo's pie"]);
    expect((await plan(bo)).map((e) => e.note)).toEqual(["Bo alone"]);
    expect(await pantry(bo)).toEqual(["salt"]);

    // Two separate copies from here on.
    const copy = (await bo.json("/api/recipes")).find((r: any) => r.title === "Anna's soup");
    await bo.fetch(`/api/recipes/${copy.id}`, DELETE);
    expect(await titles(anna)).toEqual(["Anna's soup"]);
    expect((await plan(anna)).map((e) => e.note)).toEqual(["together"]);
  });

  it("goes on for the others when the person it began with leaves", async () => {
    const { anna, bo } = await shared();
    await anna.fetch(SLOT, put({ recipeId: (await anna.json("/api/recipes"))[0].id }));
    await anna.fetch("/api/shopping-list/pantry", put({ name: "flour", have: true }));
    expect((await leave(anna)).status).toBe(200);

    expect((await plan(bo)).map((e) => e.recipe_title)).toEqual(["Anna's soup"]);
    expect(await pantry(bo)).toEqual(["flour"]);
    expect(await titles(anna)).toEqual(["Anna's soup"]);
    expect(await plan(anna)).toEqual([]);
    expect((await bo.json("/api/household")).members.map((m: any) => m.name)).toEqual(["Bo"]);
    await add(anna, "Only Anna's");
    expect(await titles(bo)).toEqual(["Anna's soup"]);

    // Bo can invite her back in, and is the last to leave after that.
    expect((await join(anna, (await invite(bo)).token)).status).toBe(200);
    expect(await titles(anna)).toEqual(["Anna's soup"]);
    await leave(anna);
    expect(await titles(anna)).toEqual(["Anna's soup", "Only Anna's"]);
    expect((await bo.json("/api/household")).canLeave).toBe(true);
    expect((await leave(bo)).status).toBe(200);
    expect(await titles(bo)).toEqual(["Anna's soup", "Bo's pie"]);
    expect(count("household")).toBe(2);
    expect(count("user")).toBe(2); // nothing is left of the shared one
    expect(count("recipe")).toBe(4);
  });

  it("one household at a time", async () => {
    const { bo } = await shared();
    const cy = await person("Cy");
    const { token } = await invite(cy);
    expect((await join(bo, token)).status).toBe(409);
    await leave(bo);
    expect((await join(bo, token)).status).toBe(200);
  });

  it("changes nothing when the recipes don't fit, unless told to leave some", async () => {
    process.env.MAX_RECIPES_PER_USER = "2";
    const anna = await person("Anna");
    const bo = await person("Bo");
    for (const title of ["a1", "a2"]) await add(anna, title);
    for (const title of ["b1"]) await add(bo, title);
    const { token } = await invite(anna);
    const refused = await join(bo, token, true);
    expect(refused.status).toBe(409);
    expect(await refused.json()).toMatchObject({ doesNotFit: 1 });
    expect(await titles(anna)).toEqual(["a1", "a2"]);
    expect(await titles(bo)).toEqual(["b1"]);
    expect((await join(bo, token, false)).status).toBe(200); // the link still works

    const stuck = await leave(bo);
    expect(stuck.status).toBe(409);
    expect(await stuck.json()).toMatchObject({ doesNotFit: 1 });
    expect(await titles(bo)).toEqual(["a1", "a2"]);
    expect(await (await leave(bo, { leaveBehind: true })).json()).toMatchObject({ recipesCopied: 1, recipesLeftBehind: 1 });
    expect(await titles(bo)).toEqual(["a2", "b1"]); // the newest came along

    process.env.MAX_RECIPES_PER_USER = "50";
    process.env.MAX_STORAGE_BYTES_PER_USER = "30";
    expect(await (await join(bo, (await invite(anna)).token, true)).json()).toMatchObject({ doesNotFit: 1 });
  });
});

describe("deleting an account", () => {
  it("leaves the shared household to the others, whoever goes", async () => {
    for (const [goes, stays] of [["anna", "bo"], ["bo", "anna"]] as const) {
      const people = await shared();
      await people.anna.fetch(SLOT, put({ note: "together" }));
      expect((await people[goes].fetch("/api/auth/account", DELETE)).status).toBe(200);
      expect(await titles(people[stays])).toEqual(["Anna's soup"]);
      expect((await plan(people[stays])).map((e) => e.note)).toEqual(["together"]);
      expect((await people[stays].json("/api/household")).members).toHaveLength(1);

      // And the last one takes everything along.
      expect((await people[stays].fetch("/api/auth/account", DELETE)).status).toBe(200);
      for (const table of tables()) expect([table, count(table)]).toEqual([table, 0]);
    }
  });
});

describe("two people at once", () => {
  it("moves a shared dinner only when both days are as they were seen", async () => {
    const { anna, bo } = await shared();
    const cy = await person("Cy");
    const soup = (await anna.json<{ id: number }[]>("/api/recipes"))[0].id;
    const monday = await anna.json(`/api/meal-plan/${WEEK}/0/dinner`, put({ recipeId: soup, version: null }));
    const move = (who: Browser, fromVersion?: string | null, toVersion?: string | null) =>
      who.fetch("/api/meal-plan/move", post({ week: WEEK, fromDay: 0, fromMealType: "dinner", fromVersion, toDay: 4, toMealType: "dinner", toVersion }));
    const planned = async (who: Browser) => (await plan(who)).map((e) => [e.day_of_week, e.recipe_id, e.note]).sort();

    // Someone outside moves their own, empty days.
    expect(await (await move(cy)).json()).toEqual({ from: null, to: null });
    expect(await planned(anna)).toEqual([[0, soup, null]]);

    const friday = await bo.json(`/api/meal-plan/${WEEK}/4/dinner`, put({ note: "Bo cooks", version: null }));
    for (const [from, to] of [[monday.version, null], ["old", friday.version], [null, friday.version]]) {
      const refused = await move(anna, from, to);
      expect(refused.status).toBe(409);
      expect(await refused.json()).toEqual({ error: "Someone changed this day while you had it open.", current: { from: monday, to: friday } });
    }
    expect(await planned(bo)).toEqual([[0, soup, null], [4, null, "Bo cooks"]]);

    const moved = (await (await move(anna, monday.version, friday.version)).json()) as any;
    expect(await planned(bo)).toEqual([[0, null, "Bo cooks"], [4, soup, null]]);
    // What comes back is what the undo sends.
    expect((await move(bo, moved.from.version, moved.to.version)).status).toBe(200);
    expect(await planned(anna)).toEqual([[0, soup, null], [4, null, "Bo cooks"]]);
  });

  it("does not lose a recipe edit", async () => {
    const { anna, bo } = await shared();
    const { id, version } = await add(anna, "Stew");
    expect((await bo.json(`/api/recipes/${id}`)).version).toBe(version);
    const target = `/api/recipes/${id}`;

    const first = await anna.json(target, put(recipe("Stew", { instructions: "Anna's way", version })));
    expect(first.version).not.toBe(version);
    const second = await bo.fetch(target, put(recipe("Stew", { instructions: "Bo's way", version })));
    expect(second.status).toBe(409);
    expect(await second.json()).toEqual({ error: "Someone changed this recipe while you had it open.", current: first });
    expect((await bo.fetch(`${target}?version=${version}`, DELETE)).status).toBe(409);
    expect((await anna.json(target)).instructions).toBe("Anna's way");

    expect((await bo.fetch(target, put(recipe("Stew", { instructions: "Bo's way", version: first.version })))).status).toBe(200);
    // Today's app sends none: the last one wins.
    const last = await anna.json(target, put(recipe("Stew", { instructions: "Last" })));
    expect((await bo.fetch(`${target}?version=${last.version}`, DELETE)).status).toBe(204);
    expect((await bo.fetch(`${target}?version=${last.version}`, DELETE)).status).toBe(404);
  });

  it("does not lose a planned dinner, and leaves the other days alone", async () => {
    const { anna, bo } = await shared();
    const planned = await anna.json(SLOT, put({ note: "tacos", version: null }));
    expect(await plan(bo)).toEqual([planned]);
    const late = await bo.fetch(SLOT, put({ note: "pizza", version: null }));
    expect(late.status).toBe(409);
    expect(await late.json()).toEqual({ error: "Someone changed this day while you had it open.", current: planned });
    expect((await bo.fetch(`/api/meal-plan/${WEEK}/2/dinner`, put({ note: "pizza", version: null }))).status).toBe(200);

    const changed = await bo.json(SLOT, put({ note: "tacos", servingsOverride: 6, version: planned.version }));
    expect((await anna.fetch(`${SLOT}?version=${planned.version}`, DELETE)).status).toBe(409);
    expect((await anna.fetch(`${SLOT}?version=${changed.version}`, DELETE)).status).toBe(204);
    const cleared = await bo.fetch(SLOT, put({ note: "curry", version: changed.version }));
    expect(await cleared.json()).toMatchObject({ current: null });
    // It is empty, which is what this asks for.
    expect((await bo.fetch(`${SLOT}?version=${changed.version}`, DELETE)).status).toBe(204);
    expect((await plan(anna)).map((e) => e.note)).toEqual(["pizza"]);
  });

  it("marks the pantry the same way twice, without toggling back", async () => {
    const { anna, bo } = await shared();
    const mark = (who: Browser, have?: unknown) => who.json("/api/shopping-list/pantry", put({ name: "flour", have }));
    expect(await mark(anna, false)).toEqual({ have: false });
    expect(await mark(anna, true)).toEqual({ have: true });
    expect(await mark(bo, true)).toEqual({ have: true });
    expect(await pantry(anna)).toEqual(["flour"]);
    expect(await mark(bo, false)).toEqual({ have: false });
    expect(await mark(anna, false)).toEqual({ have: false });
    expect(await mark(anna)).toEqual({ have: true }); // today's app
    expect(await mark(anna, "no")).toHaveProperty("error");
  });
});

describe("the shopping list's ticks and own items", () => {
  const monday = (weeks = 0) => {
    const day = new Date(Date.now() + weeks * 7 * 86_400_000);
    day.setUTCDate(day.getUTCDate() - ((day.getUTCDay() + 6) % 7));
    return day.toISOString().slice(0, 10);
  };
  const url = (week = monday()) => `/api/shopping-list/state?week=${week}`;
  const householdOf = async (who: Browser): Promise<number | null> => (await who.json(url())).household;
  const send = async (who: Browser, ops: unknown, week?: string, household?: unknown) =>
    who.fetch(url(week), post({ household: household === undefined ? await householdOf(who) : household, ops }));
  const tick = (key: string, at: number, ticked = true, extra: object = {}) => ({ type: "tick", key, ticked, at, ...extra });
  const item = (id: string, text: string, at: number, ticked = false) => ({ type: "item", id, text, ticked, at });
  const remove = (id: string, at: number) => ({ type: "removeItem", id, at });
  const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
  const EMPTY = { household: expect.any(Number), weekStartDate: monday(), ticks: [], bought: {}, about: {}, items: [] };

  it("are the same for everyone in the household, week by week", async () => {
    const { anna, bo } = await shared();
    expect(await anna.json(url())).toEqual(EMPTY);
    const bought = [{ quantity: 2, unit: "dl" }, { quantity: null, unit: null }];
    const about = { name: "Mjölk", dishes: [{ id: 3, title: "Pannkakor" }] };
    const after = await (await send(anna, [
      tick("mjölk", 5, true, { bought, about: { ...about, more: 1 } }), tick("__proto__", 5), item(uuid(2), " Toapapper ", 6), item(uuid(1), "Kaffe", 7, true),
    ])).json();
    expect(after).toEqual({
      household: expect.any(Number),
      weekStartDate: monday(),
      ticks: ["mjölk", "__proto__"],
      bought: { mjölk: bought },
      about: { mjölk: about },
      items: [{ id: uuid(2), text: "Toapapper", ticked: false }, { id: uuid(1), text: "Kaffe", ticked: true }],
    });
    expect(await bo.json(url())).toEqual(after);
    expect(await bo.json(url(monday(1)))).toEqual({ ...EMPTY, weekStartDate: monday(1) });
    expect(await (await person("Cy")).json(url())).toEqual(EMPTY);
  });

  it("forget what a tick was about when it is taken back, and refuse what isn't a name and dishes", async () => {
    const anna = await person("Anna");
    const about = { name: "Linser", dishes: [{ id: 1, title: "Linssoppa" }] };
    await send(anna, [tick("linser", 5, true, { about }), tick("linser", 6, false, { about })]);
    expect(await anna.json(url())).toEqual(EMPTY);
    await send(anna, [tick("linser", 7)]); // an app from before
    expect(await anna.json(url())).toEqual({ ...EMPTY, ticks: ["linser"] });
    const dish = about.dishes[0];
    for (const bad of [null, "Linser", { name: "Linser" }, { name: "", dishes: [] }, { name: "x".repeat(201), dishes: [] }, { name: "L", dishes: [null] },
      { name: "L", dishes: [{ id: "1", title: "a" }] }, { name: "L", dishes: [{ id: 1, title: "x".repeat(201) }] }, { name: "L", dishes: Array(8).fill(dish) }]) {
      expect((await send(anna, [tick("ris", 5, true, { about: bad })])).status).toBe(400);
    }
  });

  it("end up the same in whatever order the taps arrive, and however often", async () => {
    const ops = [
      tick("salt", 10), tick("salt", 20, false), tick("ris", 10, false), tick("ris", 20),
      item(uuid(1), "Kaf", 10), item(uuid(1), "Kaffe", 30, true), item(uuid(1), "Kaff", 20),
      item(uuid(2), "Te", 10), remove(uuid(2), 20), item(uuid(2), "Te igen", 30),
    ];
    const expected = { ...EMPTY, ticks: ["ris"], items: [{ id: uuid(1), text: "Kaffe", ticked: true }] };
    const anna = await person("Anna");
    const bo = await person("Bo");
    for (const op of ops) await send(anna, [op]);
    expect(await anna.json(url())).toEqual(expected);
    expect((await send(bo, [...ops].reverse())).status).toBe(200);
    expect(await (await send(bo, ops)).json()).toEqual(expected);
    // Nothing is kept of what a removed item said.
    expect(db.prepare("SELECT DISTINCT text FROM shopping_item WHERE removed = 1").pluck().all()).toEqual([""]);
  });

  it("treat a time in the future as now, so that a wrong clock doesn't win for ever", async () => {
    const anna = await person("Anna");
    await send(anna, [tick("salt", Date.now() + 86_400_000)]);
    await new Promise((resolve) => setTimeout(resolve, 5));
    await send(anna, [tick("salt", Date.now(), false)]);
    expect(await anna.json(url())).toEqual(EMPTY);
  });

  it("refuse what isn't right, and then store nothing of it", async () => {
    const anna = await person("Anna");
    const good = tick("salt", 1);
    const bad: unknown[] = [
      undefined, {}, "x", Array(201).fill(good), [null], [{ type: "other", at: 1 }],
      [tick("", 1)], [tick("  ", 1)], [tick("x".repeat(201), 1)], [tick("a\0b", 1)], [tick("salt", -1)], [tick("salt", 1.5)],
      [{ ...good, at: "1" }], [{ ...good, ticked: 1 }], [{ ...good, bought: {} }], [{ ...good, bought: [{ quantity: "1", unit: null }] }],
      [{ ...good, bought: [{ quantity: 1, unit: "x".repeat(1000) }] }], [{ ...good, bought: Array(21).fill({ quantity: 1, unit: null }) }],
      [item("1", "Kaffe", 1)], [item(uuid(1), " ", 1)], [item(uuid(1), "x".repeat(201), 1)], [remove("1", 1)],
    ];
    for (const ops of bad) {
      const mixed = Array.isArray(ops) && ops.length < 200 ? [good, ...ops] : ops;
      const res = await send(anna, mixed);
      expect({ ops, status: res.status }).toEqual({ ops, status: 400 });
      expect(await res.json()).toEqual({ error: expect.any(String) });
    }
    expect((await send(anna, [good], "2026-02-31")).status).toBe(400);
    expect((await send(anna, [good], monday(-9))).status).toBe(400);
    expect(count("shopping_tick") + count("shopping_item")).toBe(0);
    expect((await send(anna, [])).status).toBe(200);
  });

  it("have limits, and a full list can still be made shorter", async () => {
    const anna = await person("Anna");
    const many = (length: number, make: (n: number) => object) => Array.from({ length }, (_, n) => make(n));
    expect((await send(anna, many(200, (n) => item(uuid(n), `Thing ${n}`, 1)))).status).toBe(200);
    const full = await send(anna, [tick("salt", 1), item(uuid(200), "One more", 1)]);
    expect(full.status).toBe(429);
    expect(await full.json()).toEqual({ error: expect.stringContaining("full"), full: true });
    expect((await anna.json(url())).ticks).toEqual([]); // all or nothing
    expect((await send(anna, [remove(uuid(0), 2), item(uuid(200), "One more", 2)])).status).toBe(200);

    for (let from = 0; from < 500; from += 100) await send(anna, many(100, (n) => tick(`key ${from + n}`, 1)));
    expect((await send(anna, [tick("one more", 1)])).status).toBe(429);
    expect((await send(anna, [tick("key 0", 2, false)])).status).toBe(200);
    expect((await send(anna, [tick("one more", 2)])).status).toBe(200);

    // What was taken back leaves a trace, and there is a limit to those too.
    let status = 200;
    for (let from = 0; status === 200 && from < 4000; from += 200) {
      ({ status } = await send(anna, many(200, (n) => tick(`gone ${from + n}`, 1, false))));
    }
    expect(status).toBe(429);
    expect(count("shopping_tick") + count("shopping_item")).toBeLessThanOrEqual(2000);
    expect((await send(anna, [remove(uuid(1), 3)])).status).toBe(200);
  }, 20_000);

  it("stay with the household, and go with the last one in it", async () => {
    const { anna, bo } = await shared();
    await send(anna, [tick("salt", 1), item(uuid(1), "Kaffe", 1)]);
    const before = await anna.json(url());
    await leave(anna);
    expect(await anna.json(url())).toEqual(EMPTY);
    expect(await bo.json(url())).toEqual(before);
    expect((await bo.fetch("/api/auth/account", DELETE)).status).toBe(200);
    expect(count("shopping_tick") + count("shopping_item")).toBe(0);
  });

  it("are refused when they were made in another household", async () => {
    const { anna, bo } = await shared();
    const cy = await person("Cy");
    const [ours, cys] = [await householdOf(anna), await householdOf(cy)];
    expect(await householdOf(bo)).toBe(ours);
    expect(cys).not.toBe(ours);
    const secret = [item(uuid(1), "Hemligt", 1), tick("salt", 1)];
    const refusedAs = async (who: Browser, household: unknown) => {
      const res = await send(who, secret, undefined, household);
      expect(res.status).toBe(409);
      expect(await res.json()).toEqual({ error: expect.any(String), moved: true });
    };

    // Joined on another device while these waited on the phone.
    expect((await join(cy, (await invite(anna)).token)).status).toBe(200);
    await refusedAs(cy, cys);
    await refusedAs(cy, null);
    expect(await anna.json(url())).toEqual({ ...EMPTY, household: ours });
    for (const household of ["1", 1.5, {}, false]) expect((await send(cy, secret, undefined, household)).status).toBe(400);
    expect((await cy.fetch(url(), post({ ops: secret }))).status).toBe(400);
    expect((await send(cy, [tick("ris", 1)], undefined, ours)).status).toBe(200);

    // The owner leaves: the rows move to a stand-in, but it is the same household to the others.
    await leave(anna);
    await refusedAs(anna, ours);
    expect((await send(bo, [tick("te", 1)], undefined, ours)).status).toBe(200);
    expect(await cy.json(url())).toEqual({ ...EMPTY, household: ours, ticks: ["ris", "te"] });
    // Back in the one from before, what was tapped there is welcome again.
    await leave(cy);
    expect((await send(cy, secret, undefined, cys)).status).toBe(200);
    expect(await bo.json(url())).toEqual({ ...EMPTY, household: ours, ticks: ["ris", "te"] });
    // Whoever is last takes the list along, and a household's id is never used again.
    expect((await bo.fetch("/api/auth/account", DELETE)).status).toBe(200);
    expect(await householdOf(await person("Di"))).toBeGreaterThan(Math.max(ours!, cys!));
  });

  it("move with the legacy data when it is claimed", async () => {
    const bearer = new Browser(base, { authorization: `Bearer ${BEARER}` });
    await send(bearer, [tick("salt", 1), tick("ris", 1), item(uuid(1), "Kaffe", 1)]);
    const anna = await person("Anna");
    await send(anna, [tick("salt", 1, false)]);
    process.env.CLAIM_LEGACY_DATA_FOR = "google:sub-Anna";
    await person("Anna");
    expect(await anna.json(url())).toMatchObject({ ticks: ["ris"], items: [{ text: "Kaffe" }] });
    expect(await bearer.json(url())).toEqual({ ...EMPTY, household: null });
  });

  it("go about two months after their week", async () => {
    const anna = await person("Anna");
    await send(anna, [tick("salt", 1), item(uuid(1), "Kaffe", 1)], monday(-8));
    expect(count("shopping_tick")).toBe(1);
    db.prepare("UPDATE shopping_tick SET week_start_date = ?").run(monday(-9));
    db.prepare("UPDATE shopping_item SET week_start_date = ?").run(monday(-9));
    build();
    expect(count("shopping_tick") + count("shopping_item")).toBe(0);
  });
});

describe("reaching into another household", () => {
  // One attempt for every route, by a stranger who knows every id. A route
  // without one fails the test below.
  interface Ids {
    recipe: number;
    photo: string;
    invite: number;
    household: number;
  }
  const SOON = "2099-01-05";
  const SECRET_ITEM = "00000000-0000-4000-8000-000000000001";
  type Attempt = (stranger: Browser, ids: Ids) => Promise<unknown>;
  const refused = (path: (ids: Ids) => string, init: RequestInit, status: number): Attempt => async (who, ids) =>
    expect((await who.fetch(path(ids), init)).status).toBe(status);
  /** Answers, but with nothing of theirs in it. */
  const nothing = (path: string, init?: RequestInit): Attempt => async (who) => {
    const res = await who.fetch(path, init);
    expect(res.status).toBeLessThan(300);
    expect(await res.text()).not.toMatch(/secret|Anna|Bo\b/);
  };
  const ATTEMPTS: Record<string, Attempt> = {
    "GET /api/recipes": nothing("/api/recipes"),
    "POST /api/recipes": nothing("/api/recipes", post(recipe("Mine"))),
    "GET /api/recipes/:id": refused((ids) => `/api/recipes/${ids.recipe}`, {}, 404),
    "PUT /api/recipes/:id": refused((ids) => `/api/recipes/${ids.recipe}`, put(recipe("Taken")), 404),
    "DELETE /api/recipes/:id": async (who, ids) => {
      expect((await who.fetch(`/api/recipes/${ids.recipe}`, DELETE)).status).toBe(404);
      expect((await who.fetch(`/api/recipes/${ids.recipe}?version=x`, DELETE)).status).toBe(404);
    },
    "PUT /api/recipes/:id/photo": refused(
      (ids) => `/api/recipes/${ids.recipe}/photo`,
      { method: "PUT", headers: { "content-type": "image/png" }, body: "x" },
      404,
    ),
    "PUT /api/recipes/:id/photo/crop": refused(
      (ids) => `/api/recipes/${ids.recipe}/photo/crop`,
      put({ x: 0.5, y: 0.5, radius: 0.4 }),
      404,
    ),
    "DELETE /api/recipes/:id/photo": refused((ids) => `/api/recipes/${ids.recipe}/photo`, DELETE, 404),
    "GET /api/recipes/:id/photo/:hash/:size": async (who, ids) => {
      expect((await who.fetch(`/api/recipes/${ids.recipe}/photo/${ids.photo}/small`)).status).toBe(404);
      expect((await who.fetch(`/api/recipes/${ids.recipe}/photo/${ids.photo}/large`)).status).toBe(404);
      expect((await who.fetch(`/api/recipes/${ids.recipe}/photo/${ids.photo}/dish`)).status).toBe(404);
    },
    "POST /api/recipes/import": refused(() => "/api/recipes/import", post({ url: "nonsense" }), 400),
    "POST /api/recipes/draft": refused(() => "/api/recipes/draft", post({ text: "" }), 400),
    "POST /api/recipes/ingredients/parse-preview": nothing("/api/recipes/ingredients/parse-preview", post({ text: "salt" })),
    "GET /api/meal-plan": nothing(`/api/meal-plan?week=${WEEK}`),
    "PUT /api/meal-plan/:week/:day/:mealType": async (who, ids) => {
      expect((await who.fetch(SLOT, put({ recipeId: ids.recipe }))).status).toBe(400);
      await nothing(SLOT, put({ note: "mine", version: null }))(who, ids);
    },
    "GET /api/meal-plan/planned/:recipeId": async (who, ids) =>
      expect(await who.json(`/api/meal-plan/planned/${ids.recipe}?from=2020-01-01`)).toEqual({ meals: [] }),
    "POST /api/meal-plan/move": nothing(
      "/api/meal-plan/move",
      post({ week: WEEK, fromDay: 1, fromMealType: "dinner", toDay: 2, toMealType: "dinner" }),
    ),
    "DELETE /api/meal-plan/:week/:day/:mealType": refused(() => SLOT, DELETE, 204),
    "GET /api/shopping-list": nothing(`/api/shopping-list?week=${WEEK}`),
    "GET /api/shopping-list/state": nothing(`/api/shopping-list/state?week=${SOON}`),
    "POST /api/shopping-list/state": async (who, ids) => {
      const path = `/api/shopping-list/state?week=${SOON}`;
      const ops = [{ type: "removeItem", id: SECRET_ITEM, at: Date.now() }, { type: "tick", key: "theirs", ticked: false, at: Date.now() }];
      await refused(() => path, post({ household: ids.household, ops }), 409)(who, ids);
      await nothing(path, post({ household: (await who.json(path)).household, ops }))(who, ids);
    },
    "GET /api/shopping-list/export": nothing(`/api/shopping-list/export?week=${WEEK}`),
    "GET /api/shopping-list/pantry": nothing("/api/shopping-list/pantry"),
    "PUT /api/shopping-list/pantry": nothing("/api/shopping-list/pantry", put({ name: "secret flour", have: false })),
    "DELETE /api/shopping-list/pantry": nothing("/api/shopping-list/pantry", DELETE),
    "GET /api/household": nothing("/api/household"),
    "POST /api/household/invites": nothing("/api/household/invites", post({})),
    "DELETE /api/household/invites/:id": refused((ids) => `/api/household/invites/${ids.invite}`, DELETE, 404),
    "POST /api/household/invites/lookup": async (who, ids) =>
      expect((await lookup(who, String(ids.invite))).status).toBe(404),
    "POST /api/household/join": async (who, ids) => expect((await join(who, String(ids.invite), true)).status).toBe(404),
    "POST /api/household/leave": refused(() => "/api/household/leave", post({ householdId: 1 }), 409),
  };

  /** Every route the app has behind the gate, as "METHOD /path". */
  function routes(): string[] {
    const found: string[] = [];
    for (const layer of (app as any)._router.stack) {
      if (layer.name !== "router" || layer.regexp.fast_slash) continue; // the open sign-in routes
      const mount = layer.regexp.source.replace("^", "").replace("\\/?(?=\\/|$)", "").replaceAll("\\/", "/");
      for (const { route } of layer.handle.stack) {
        for (const method of Object.keys(route.methods)) {
          found.push(`${method.toUpperCase()} ${mount}${route.path === "/" ? "" : route.path}`);
        }
      }
    }
    return found;
  }

  it("has an attempt for every route", () => {
    expect(routes().length).toBeGreaterThan(15);
    expect(routes().sort()).toEqual(Object.keys(ATTEMPTS).sort());
  });

  // A stranger, and someone who used to be in the household.
  it.each(["a stranger", "a former member"])("fails on every route for %s", async (who) => {
    const { anna, bo } = await shared();
    let outsider = await person("Cy");
    if (who === "a former member") {
      expect((await join(outsider, (await invite(anna)).token)).status).toBe(200);
      expect((await leave(outsider)).status).toBe(200);
      for (const { id } of await outsider.json("/api/recipes")) await outsider.fetch(`/api/recipes/${id}`, DELETE);
    }
    const secret = await add(anna, "secret stew");
    await bo.fetch(SLOT, put({ recipeId: secret.id, note: "secret note" }));
    await bo.fetch("/api/shopping-list/pantry", put({ name: "secret flour", have: true }));
    const { household } = await bo.json(`/api/shopping-list/state?week=${SOON}`);
    await bo.fetch(`/api/shopping-list/state?week=${SOON}`, post({
      household,
      ops: [{ type: "item", id: SECRET_ITEM, text: "secret gift", ticked: false, at: 1 }, { type: "tick", key: "theirs", ticked: true, at: 1 }],
    }));
    const photo = "x".repeat(22);
    db.prepare("INSERT INTO photo (id, hash, width, height, bytes, small, large) VALUES (1, ?, 1, 1, 2, 's', 'l')").run(photo);
    db.prepare("INSERT INTO recipe_photo (recipe_id, photo_id) VALUES (?, 1)").run(secret.id);
    db.prepare("INSERT INTO dish (photo_id, crop, hash, bytes, file) VALUES (1, '', ?, 1, 'd')").run(photo);
    expect((await bo.fetch(`/api/recipes/${secret.id}/photo/${photo}/small`)).status).toBe(200);
    expect((await bo.fetch(`/api/recipes/${secret.id}/photo/${photo}/dish`)).status).toBe(200);
    const open = await invite(bo);
    const everything = async () => {
      const paths = ["/api/recipes", `/api/recipes/${secret.id}`, `/api/meal-plan?week=${WEEK}`,
        `/api/shopping-list?week=${WEEK}`, "/api/shopping-list/pantry", `/api/shopping-list/state?week=${SOON}`, "/api/household"];
      return Promise.all(paths.map((path) => anna.json(path)));
    };
    const before = await everything();
    expect(JSON.stringify(before)).toContain("secret flour");
    expect(JSON.stringify(before)).toContain("secret gift");
    for (const [route, attempt] of Object.entries(ATTEMPTS)) {
      try {
        await attempt(outsider, { recipe: secret.id, photo, invite: open.id, household });
      } catch (err) {
        throw new Error(`${route}: ${(err as Error).message}`);
      }
    }
    expect(await everything()).toEqual(before);
  });
});
