import type { Page } from "@playwright/test";
import { expect, expectNoSidewaysScroll, expectThumbSized, photoAt, SIZES, SOUP, test, type Server } from "./kitchen";

const PHOTO = { type: "image/webp", data: SOUP.toString("base64") };
const SOUPS = ["Morotssoppa", "Broccolisoppa", "Tomatsoppa"].map((title, i) => ({
  title,
  servings: 4,
  ingredients: [`${i + 2} dl grädde`, "1 gul lök", "salt"],
  instructions: ["Hacka löken.", "Koka allt i 20 minuter."],
  photo: PHOTO,
}));

const fileOf = (recipes: unknown[], more: object = {}) => ({ format: "dinner-planner-recipes", version: 1, recipes, ...more });
const choose = (page: Page, content: unknown) =>
  page.getByLabel("File of recipes").setInputFiles({ name: "recipes.json", mimeType: "application/json", buffer: Buffer.from(typeof content === "string" ? content : JSON.stringify(content)) });
const card = (page: Page, name: string) => page.locator(".file-item", { has: page.getByRole("heading", { name, exact: true }) });
const saves = (server: Server) => server.writes.filter((w) => w.method === "POST" && w.path === "/api/recipes");
const photos = (server: Server) => server.writes.filter((w) => w.method === "PUT" && /\/photo$/.test(w.path));

test.beforeEach(({ server }) => {
  for (const recipe of server.recipes) recipe.photo = null; // This server keeps photos.
});

test("a file of recipes is looked through, then saved in one go, and a second time makes no copies", async ({ page, server }) => {
  await page.goto("/add");
  await page.getByRole("link", { name: "Add many from a file" }).click();
  await expect(page).toHaveTitle(/Recipes from a file/);
  await choose(page, fileOf([...SOUPS, SOUPS[0], { ...SOUPS[0], title: "Från en sida", sourceUrl: "https://www.example.com/soppa" }]));

  await expect(page.getByRole("heading", { level: 1 })).toHaveText("4 recipes in the file");
  await expect(card(page, "Tomatsoppa").locator("canvas")).toHaveJSProperty("width", 240);
  expect(server.writes).toEqual([]);

  await page.getByRole("button", { name: "Check Tomatsoppa" }).click();
  await card(page, "Tomatsoppa").getByLabel(/^Ingredients/).fill("5 dl krossade tomater\nsalt");
  await card(page, "Tomatsoppa").getByRole("button", { name: "Fewer servings" }).click();
  await page.getByRole("checkbox", { name: "Save Broccolisoppa" }).uncheck();
  await page.getByRole("button", { name: "Save 3 recipes" }).click();

  await expect(page.getByRole("button", { name: "Save", exact: true })).toBeDisabled();
  await expect(card(page, "Morotssoppa").getByRole("link", { name: "In your recipes" })).toBeVisible();
  expect(saves(server).map((w) => w.body)).toEqual([
    expect.objectContaining({ title: "Morotssoppa", servings: 4, instructions: "Hacka löken.\nKoka allt i 20 minuter.", importKey: expect.stringMatching(/^[0-9a-f]{64}$/) }),
    expect.objectContaining({ title: "Tomatsoppa", servings: 3, ingredients: [{ rawText: "5 dl krossade tomater", quantity: 5, unit: "dl", name: "krossade tomater" }, { rawText: "salt", quantity: null, unit: null, name: "salt" }] }),
    expect.objectContaining({ title: "Från en sida", sourceUrl: "https://www.example.com/soppa" }),
  ]);
  expect(new Set(saves(server).map((w) => w.body.importKey)).size).toBe(3);
  expect(photos(server)).toHaveLength(3);

  // Again, after the page was closed: only what was left out is new, also for the one that was changed.
  await page.goto("/add/file");
  await choose(page, fileOf(SOUPS));
  await expect(page.getByText("2 are in your recipes already.")).toBeVisible();
  await page.getByRole("button", { name: "Save 1 recipe" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("All in your recipes");
  expect(saves(server)).toHaveLength(4);
  expect(photos(server)).toHaveLength(4);
  await page.getByRole("link", { name: "See your recipes" }).click();
  await expect(page.locator(".menu li")).toHaveCount(7);
});

test("saving that is cut off goes on where it stopped", async ({ page, server }) => {
  await page.goto("/add/file");
  await choose(page, fileOf(SOUPS));
  // The first recipe arrives, but its photo doesn't.
  await page.route("**/api/recipes/*/photo", (route) => route.abort());
  await page.getByRole("button", { name: "Save 3 recipes" }).click();
  await expect(page.getByRole("alert")).toContainText("The connection was lost. What was saved is safe.");
  await expect(card(page, "Morotssoppa")).toContainText("In your recipes, but without this photo.");
  expect(saves(server)).toHaveLength(1);

  // The server says no more for now, and for how long.
  await page.unroute("**/api/recipes/*/photo");
  server.answers["PUT /api/recipes/53/photo"] = { status: 429, json: { error: "Too many requests" }, headers: { "Retry-After": "540" } };
  await page.getByRole("button", { name: "Save 2 recipes and 1 photo" }).click();
  await expect(page.getByRole("alert")).toContainText("Try again in 9 minutes.");

  server.answers = {};
  await page.getByRole("button", { name: "Save 2 recipes and 1 photo" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("All in your recipes");
  expect(server.recipes.map((r) => r.title).slice(3)).toEqual(["Morotssoppa", "Broccolisoppa", "Tomatsoppa"]);
  expect(server.recipes.slice(3).every((r) => r.photo)).toBe(true);
});

test("one that can't be saved doesn't hold up the others", async ({ page, server }) => {
  await page.goto("/add/file");
  await choose(
    page,
    fileOf([
      { title: "Utan ingredienser", servings: 2, ingredients: [], instructions: "Vila." },
      { title: "Pannkakor", ingredients: ["3 ägg"], instructions: "", sourceUrl: "javascript:alert(1)" },
      { ...SOUPS[0], photo: { type: "image/jpeg", data: Buffer.from("not a photo").toString("base64") } },
      { ...SOUPS[1], photo: { type: "image/gif", data: "R0lG" } },
      SOUPS[2],
    ]),
  );
  await expect(card(page, "Utan ingredienser")).toContainText("Add at least one ingredient.");
  await expect(card(page, "Morotssoppa")).toContainText("The photo in the file can't be read.");
  await expect(card(page, "Broccolisoppa")).toContainText("The photo in the file can't be used.");
  const same = card(page, "Pannkakor");
  for (const note of ["You already have a recipe with this name", "how many it serves", "no method", "isn't a web address"]) await expect(same).toContainText(note);
  await expect(same.getByRole("checkbox")).not.toBeChecked();
  await expect(page.getByText("1 ticked recipe needs a change first.")).toBeVisible();

  server.answers["PUT /api/recipes/55/photo"] = { status: 422, json: { error: "That photo can't be opened." } };
  await page.getByRole("button", { name: "Save 3 recipes" }).click();
  await expect(card(page, "Tomatsoppa")).toContainText("Saved without its photo. That photo can't be opened.");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("5 recipes in the file");

  await page.getByRole("button", { name: "Check Utan ingredienser" }).click();
  await card(page, "Utan ingredienser").getByLabel(/^Ingredients/).fill("1 kudde");
  server.answers["POST /api/recipes"] = { status: 400, json: { error: "That isn't food." } };
  await page.getByRole("button", { name: "Save 1 recipe" }).click();
  await expect(card(page, "Utan ingredienser")).toContainText("That isn't food.");
  server.answers["POST /api/recipes"] = { status: 429, json: { error: "Recipe limit reached - delete some recipes to add more." } };
  await page.getByRole("button", { name: "Save 1 recipe" }).click();
  await expect(page.getByRole("alert")).toContainText("Recipe limit reached");
});

test("a recipe keeps the photo it was given here", async ({ page, server }) => {
  await page.goto("/add/file");
  await choose(page, fileOf([SOUPS[0]]));
  await page.getByRole("button", { name: "Save 1 recipe" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("All in your recipes");
  server.recipes[3].photo = photoAt("/api/recipes/53/photo?own");
  await page.goto("/add/file");
  await choose(page, fileOf([SOUPS[0]]));
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("All in your recipes");
  expect(photos(server)).toHaveLength(1);
});

test("saving goes on while another page is open, and stops when asked", async ({ page, server }) => {
  await page.goto("/add/file");
  await choose(page, fileOf(SOUPS.map(({ photo: _, ...recipe }) => recipe)));
  server.delay = 400;
  await page.getByRole("button", { name: "Save 3 recipes" }).click();
  await page.getByRole("link", { name: "Shopping" }).first().click();
  await page.goBack();
  await page.getByRole("button", { name: "Stop" }).click();
  await expect(page.getByRole("button", { name: /^Save [12] recipes?$/ })).toBeVisible();
  const before = saves(server).length;
  expect(before).toBeLessThan(3);
  server.delay = 0;
  await page.getByRole("button", { name: /^Save/ }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("All in your recipes");
  expect(saves(server)).toHaveLength(3);
});

test("a file belongs to whoever chose it", async ({ page, server }) => {
  await page.goto("/add/file");
  await choose(page, fileOf(SOUPS));
  server.delay = 300;
  await page.getByRole("button", { name: "Save 3 recipes" }).click();
  await expect.poll(() => saves(server).length).toBe(1);
  // Someone else signs in, in another tab.
  server.user = { id: 2, provider: "google", displayName: "Robin Test" };
  await page.evaluate(() => {
    const who = JSON.parse(localStorage.getItem("dinner:last-user")!);
    who.user = { id: 2, provider: "google", displayName: "Robin Test" };
    localStorage.setItem("dinner:last-user", JSON.stringify(who));
    window.dispatchEvent(new StorageEvent("storage", { key: "dinner:last-user", newValue: JSON.stringify(who) }));
  });
  await expect(page).toHaveURL("/");
  await page.getByRole("link", { name: "Add recipe" }).first().click();
  await page.getByRole("link", { name: "Add many from a file" }).click();
  await expect(page.getByRole("button", { name: "Choose a file" })).toBeVisible();
  await page.clock.runFor(3000);
  expect(saves(server)).toHaveLength(1);
  await expect(page.getByText("Morotssoppa")).toHaveCount(0);
});

test("a file that isn't one of ours is explained", async ({ page, server }) => {
  await page.goto("/add/file");
  const alert = page.getByRole("alert");
  for (const [content, says] of [
    ["PK\u0003\u0004 not json", "can't be read"],
    [{ recipes: [] }, "no recipes in that file"],
    [fileOf([]), "empty"],
    [fileOf(SOUPS, { version: 2 }), "another version"],
    [fileOf(Array.from({ length: 501 }, () => SOUPS[0])), "501 recipes"],
  ] as const) {
    await choose(page, content);
    await expect(alert).toContainText(says);
  }
  expect(server.writes).toEqual([]);
});

for (const size of SIZES)
  test(`the file fits a screen ${size.width} wide, also with large text`, async ({ page }) => {
    await page.setViewportSize(size);
    await page.goto("/add/file");
    await expectThumbSized(page);
    await choose(page, fileOf([{ ...SOUPS[0], title: "Vetemjölstortillabröd med palsternacksgräddsås" }, { ...SOUPS[1], photo: undefined }, SOUPS[2]]));
    await page.getByRole("button", { name: /^Check Vetemjöl/ }).click();
    await expectThumbSized(page);
    await expectNoSidewaysScroll(page);
    await page.evaluate(() => (document.documentElement.style.fontSize = "200%"));
    await expectNoSidewaysScroll(page);
  });
