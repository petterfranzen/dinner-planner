import { createHash } from "node:crypto";
import type { Page } from "@playwright/test";
import { readdirSync } from "node:fs";
import { parseLine } from "../src/lib/ingredients";
import { expect, expectNoSidewaysScroll, SIZES, test } from "./kitchen";
import { CREDITS, STARTERS } from "./starterFile";

/** Our own recipes: the file they come in, and picking from them. */

const both = STARTERS.flatMap((s) => [s.sv, s.en].map((text) => ({ id: s.id, ...text })));
const FILE = "**/assets/recipes-*.json";
const card = (page: Page, title: string) => page.locator(".starters button").filter({ hasText: title });
const kind = (page: Page, name: string) => page.locator(".starter-kinds").getByRole("button", { name }).click();

test("there are 26, each with its own id and names", () => {
  expect(STARTERS.length).toBe(26);
  for (const id of STARTERS.map((s) => s.id)) expect(id).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/);
  for (const all of [STARTERS.map((s) => s.id), STARTERS.map((s) => s.sv.title), STARTERS.map((s) => s.en.title)]) expect(new Set(all).size).toBe(all.length);
});

test("each carries its key, which is what it always was", () => {
  // A changed key would let someone add the same recipe twice.
  for (const { id, key } of STARTERS) {
    expect(key, id).toMatch(/^[0-9a-f]{64}$/);
    expect(key, id).toBe(createHash("sha256").update(JSON.stringify(["starter", id])).digest("hex"));
  }
  expect(new Set(STARTERS.map((s) => s.key)).size).toBe(STARTERS.length);
});

test("each serves someone, takes time and says where it is from", () => {
  for (const { id, servings, minutes, from, vegetarian } of STARTERS) {
    expect(servings, id).toBeGreaterThan(0);
    expect(minutes, id).toBeGreaterThan(0);
    expect(["sweden", "britain", "away"], id).toContain(from);
    expect(typeof vegetarian, id).toBe("boolean");
  }
});

test("each is whole in both languages, with four to eight steps", () => {
  for (const { id, title, ingredients, steps } of both) {
    expect(title.trim(), id).not.toBe("");
    expect(ingredients.length, id).toBeGreaterThan(0);
    expect(steps.length, id).toBeGreaterThanOrEqual(4);
    expect(steps.length, id).toBeLessThanOrEqual(8);
    for (const line of [...ingredients, ...steps]) expect(line.trim(), id).not.toBe("");
  }
  for (const s of STARTERS) expect(s.en.ingredients.length, s.id).toBe(s.sv.ingredients.length);
});

test("none lists plain water, which would land on the shopping list", () => {
  const water = /^[\d.,\s]*(?:(?:ml|cl|dl|l|msk|tsk|tbsp|tsp)\s+)?(?:(?:kallt|varmt|ljummet|kokande|cold|warm|lukewarm|boiling)\s+)?(?:vatten|water)\s*(?:,.*)?$/i;
  expect("5 dl vatten").toMatch(water);
  for (const { id, ingredients } of both) expect(ingredients.filter((line) => water.test(line)), id).toEqual([]);
});

// English only: Swedish endings and compounds ("vetemjöl", "mjölet") would need a list of exceptions.
test("every listed ingredient is used in a step", () => {
  const measures = ["tbsp", "tsp", "bunch", "tins"];
  for (const { id, en } of STARTERS) {
    const steps = en.steps.join(" ").toLowerCase();
    const words = (line: string) => (line.toLowerCase().match(/\p{L}{3,}/gu) ?? []).filter((w) => !measures.includes(w));
    expect(en.ingredients.filter((line) => !words(line).some((w) => steps.includes(w.slice(0, 4)))), id).toEqual([]);
  }
});

test("vegetarian ones have no meat or fish, and the others do", () => {
  const animal = /färs|korv|fläsk|kött|kyckling|lax|torsk|räk|ansjovis|fisksås|buljongtärning(?!ar)|parmesan/i;
  for (const s of STARTERS) expect(s.sv.ingredients.some((line) => animal.test(line.replace(/grönsaksbuljong\S*/, ""))), s.id).toBe(!s.vegetarian);
});

test("the texts are fetched when they are shown, not before", async ({ page }) => {
  const fetched: string[] = [];
  page.on("request", (r) => void (/recipes-.*\.json/.test(r.url()) && fetched.push(r.url())));
  await page.goto("/add");
  await expect(page.getByRole("heading", { name: "Add a recipe" })).toBeVisible();
  expect(fetched).toEqual([]);
  await page.getByRole("link", { name: "Pick starter recipes" }).click();
  await expect(card(page, "Swedish beef stew")).toContainText("90 min");
  expect(fetched.length).toBe(1);
});

test("recipes are shown a kind at a time, and all of them somewhere", async ({ page }) => {
  await page.goto("/add/ours");
  const seen = new Set<string>();
  for (const [name, count] of [["Swedish", 10], ["British", 7], ["Further away", 9]] as const) {
    await kind(page, name);
    await expect(page.locator(".starters li")).toHaveCount(count);
    for (const title of await page.locator(".starters strong").allTextContents()) seen.add(title);
  }
  expect(seen.size).toBe(26);
  await kind(page, "Vegetarian");
  await expect(page.locator(".starters li")).toHaveCount(10);
  for (const text of await page.locator(".starters li").allTextContents()) expect(text).toContain("vegetarian");
});

test("several are added at once, from different kinds, and are whole", async ({ page, server }) => {
  await page.goto("/add/ours");
  await card(page, "Pea soup").click();
  await card(page, "Swedish beef stew").click();
  await card(page, "Pea soup").click(); // changed their mind
  await expect(card(page, "Pea soup")).toHaveAttribute("aria-pressed", "false");
  await kind(page, "Vegetarian");
  await card(page, "Shakshuka").click();
  await kind(page, "Swedish");
  await expect(card(page, "Swedish beef stew")).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("button", { name: "Add 2 recipes" }).click();
  await expect(card(page, "Swedish beef stew")).toContainText("In your recipes");
  await expect(card(page, "Swedish beef stew")).toBeDisabled();
  await expect(page.getByRole("link", { name: "See your recipes" })).toBeVisible();

  const kalops = STARTERS.find((s) => s.id === "kalops")!;
  const writes = server.writes.filter((w) => w.path === "/api/recipes");
  expect(writes.map((w) => w.body.title)).toEqual(["Swedish beef stew", "Shakshuka"]);
  expect(writes[0].body).toMatchObject({ servings: 4, instructions: kalops.en.steps.join("\n"), ingredients: kalops.en.ingredients.map(parseLine) });
  for (const { body } of writes) expect(body.importKey).toMatch(/^[0-9a-f]{64}$/);
});

test("over plain http, where browsers have no crypto.subtle, they load and are added", async ({ page, server }) => {
  await page.addInitScript(() => Object.defineProperty(crypto, "subtle", { value: undefined }));
  await page.goto("/add/ours");
  await card(page, "Swedish beef stew").click();
  await page.getByRole("button", { name: "Add 1 recipe" }).click();
  await expect(card(page, "Swedish beef stew")).toBeDisabled();
  expect(await page.evaluate(() => crypto.subtle)).toBeUndefined();
  expect(server.writes.find((w) => w.path === "/api/recipes")!.body.importKey).toBe(STARTERS.find((s) => s.id === "kalops")!.key);
});

test("a card tabbed to is not behind the button", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/add/ours");
  const cards = page.locator(".starters button");
  await cards.first().click();
  await cards.first().focus();
  for (let i = 1; i < (await cards.count()); i++) {
    await page.keyboard.press("Tab");
    await expect(cards.nth(i)).toBeFocused();
    const bottom = await cards.nth(i).evaluate((el) => el.getBoundingClientRect().bottom);
    expect(bottom).toBeLessThanOrEqual(await page.locator(".welcome-foot").evaluate((el) => el.getBoundingClientRect().top));
  }
});

test("one that is there already can't be added again, whatever it is called now", async ({ page, server }) => {
  await page.goto("/add/ours");
  await card(page, "Swedish beef stew").click();
  await page.getByRole("button", { name: "Add 1 recipe" }).click();
  await expect(card(page, "Swedish beef stew")).toBeDisabled();
  // Renamed; and one from before the recipes had keys.
  server.recipes.at(-1)!.title = "Farmors gryta";
  server.recipes[0].title = "Ugnslax med dill och citronpotatis";
  await page.reload();
  await expect(card(page, "Swedish beef stew")).toBeDisabled();
  await expect(card(page, "Baked salmon")).toContainText("In your recipes");
  await expect(card(page, "Swedish potato hash")).toBeEnabled();
});

test("a lost answer in the middle leaves no copy, and the rest can be added after", async ({ page, server }) => {
  await page.goto("/add/ours");
  for (const title of ["Sausage stroganoff", "Swedish beef stew", "Swedish potato hash"]) await card(page, title).click();
  let posts = 0;
  await page.route("**/api/recipes", async (route) => {
    // The second is saved, but the answer never arrives.
    if (route.request().method() !== "POST" || ++posts !== 2) return route.fallback();
    const { title, importKey } = route.request().postDataJSON();
    server.recipes.push({ ...server.recipes[0], id: 90, title, import_key: importKey });
    return route.abort();
  });
  await page.getByRole("button", { name: "Add 3 recipes" }).click();
  await expect(page.getByRole("alert")).toContainText("The connection was lost. 1 recipe left to add.");
  await page.getByRole("button", { name: "Add 1 recipe" }).click();
  await expect(page.getByRole("link", { name: "See your recipes" })).toBeVisible();
  await expect(page.getByRole("alert")).toHaveCount(0);
  const titles = server.recipes.map((r) => r.title);
  for (const { sv, en } of STARTERS) expect(titles.filter((title) => title === sv.title || title === en.title).length, en.title).toBeLessThanOrEqual(1);
  expect(server.recipes.length).toBe(6);
});

test("without a connection it says so, and tries again", async ({ page }) => {
  await page.route(FILE, (route) => route.abort());
  await page.goto("/add/ours");
  await expect(page.getByRole("alert")).toContainText("couldn’t be loaded");
  await page.unroute(FILE);
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(card(page, "Swedish beef stew")).toBeVisible();
});

test("a page from before an update asks to be reloaded", async ({ page }) => {
  await page.route(FILE, (route) => route.fulfill({ status: 404 }));
  await page.goto("/add/ours");
  await expect(page.getByRole("alert")).toContainText("has been updated");
  await page.unroute(FILE);
  await page.getByRole("button", { name: "Reload" }).click();
  await expect(card(page, "Swedish beef stew")).toBeVisible();
});

test("every starter recipe has a photo, with who took it and a licence that lets us use it", () => {
  expect(Object.keys(CREDITS).sort()).toEqual(STARTERS.map((s) => s.id).sort());
  const files = readdirSync("src/starters/photos").sort();
  expect(files).toEqual(STARTERS.flatMap((s) => [`${s.id}.webp`, `${s.id}-painted.webp`]).sort());
  for (const [id, { by, licence, page }] of Object.entries(CREDITS)) {
    expect(by.trim(), id).not.toBe("");
    expect(licence, id).toMatch(/^(CC0 1\.0|Public domain|CC BY(-SA)? [1-4]\.\d)$/);
    expect(new URL(page).protocol, id).toBe("https:");
    expect(`${by} (${licence})`.length, id).toBeLessThanOrEqual(200); // as much as the server takes
  }
});

test("a starter recipe is added with its photo, and whose it is", async ({ page, server }) => {
  for (const recipe of server.recipes) recipe.photo = null; // This server keeps photos.
  await page.goto("/add/ours");
  await expect(card(page, "Swedish beef stew").locator("img.painted")).toBeVisible();
  await card(page, "Swedish beef stew").click();
  await page.getByRole("button", { name: "Add 1 recipe" }).click();
  await expect(page.getByRole("link", { name: "See your recipes" })).toBeVisible();
  const { by, licence, page: source } = CREDITS.kalops;
  const [sent] = server.writes.filter((w) => w.method === "PUT");
  expect(sent.path).toBe("/api/recipes/53/photo");
  expect(Object.fromEntries(new URLSearchParams(sent.query))).toMatchObject({ site: `${by} (${licence})`, url: source });
  await page.goto("/recipes/53");
  await expect(page.getByRole("link", { name: `Photo: ${by} (${licence})` })).toHaveAttribute("href", source);
});

test("a starter recipe whose photo didn't arrive can get it afterwards", async ({ page, server }) => {
  for (const recipe of server.recipes) recipe.photo = null; // This server keeps photos.
  server.answers["PUT /api/recipes/53/photo"] = { status: 503, json: { error: "Busy" } };
  await page.goto("/add/ours");
  await card(page, "Swedish beef stew").click();
  await kind(page, "Vegetarian");
  await card(page, "Shakshuka").click();
  await kind(page, "Swedish");
  await page.getByRole("button", { name: "Add 2 recipes" }).click();
  await expect(page.getByRole("alert")).toContainText("1 recipe and 1 photo left to add.");
  await expect(card(page, "Swedish beef stew")).toContainText("In your recipes, without its photo");
  await expect(page.getByRole("button", { name: "Add 1 recipe and 1 photo" })).toBeVisible();
  delete server.answers["PUT /api/recipes/53/photo"];
  await kind(page, "Vegetarian");
  await card(page, "Shakshuka").click(); // changed their mind
  await kind(page, "Swedish");
  await page.getByRole("button", { name: "Add 1 photo" }).click();
  await expect(page.getByRole("link", { name: "See your recipes" })).toBeVisible();
  await expect(card(page, "Swedish beef stew")).toBeDisabled();
  expect(server.writes.filter((w) => w.method === "POST")).toHaveLength(1);
});

test("their own dish with the same name is not offered our photo", async ({ page, server }) => {
  for (const recipe of server.recipes) recipe.photo = null; // This server keeps photos.
  server.recipes[0].title = "Swedish beef stew";
  await page.goto("/add/ours");
  await expect(card(page, "Swedish beef stew")).toContainText("In your recipes");
  await expect(card(page, "Swedish beef stew")).not.toContainText("without its photo");
  await expect(card(page, "Swedish beef stew")).toBeDisabled();
});

for (const size of SIZES)
  test(`who took the photos is on a page anyone can read, ${size.width} wide`, async ({ page }) => {
    await page.setViewportSize(size);
    await page.goto("/photos");
    await expect(page.locator(".credits li")).toHaveCount(26);
    await expect(page.getByRole("heading", { name: "Swedish beef stew" })).toBeVisible();
    await expect(page.locator(".credits li").first().getByRole("link")).toHaveCount(2);
    await page.evaluate(() => (document.documentElement.style.fontSize = "200%"));
    await expectNoSidewaysScroll(page);
  });
