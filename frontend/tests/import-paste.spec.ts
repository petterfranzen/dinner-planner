import { expect, test, type Page } from "@playwright/test";

const REFUSED =
  "ica.se doesn't let this app fetch its recipes. Open the recipe in your own browser, copy it, " +
  'and paste it under "Paste a copied recipe".';
const TEXT = "Linsgryta\nIngredienser\nGryta\n3 dl linser\nsalt\nGör så här\nKoka linserna.";
const DRAFT = {
  title: "Start",
  servings: null,
  instructions: "Koka linserna.",
  ingredients: [
    { quantity: 3, unit: "dl", name: "linser" },
    { quantity: 1 / 3, unit: "msk", name: "olja" },
    { quantity: null, unit: null, name: "salt" },
  ],
  shortenedIngredients: 0,
  leftOut: ["Gryta"],
};

type Answer = { status?: number; json: unknown };

/** Opens the Recipes tab with /api answered here; records every write. */
async function openRecipes(page: Page, answers: Record<string, Answer> = {}) {
  const writes: { path: string; body: any }[] = [];
  await page.route("**/api/**", (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname;
    if (req.method() !== "GET") {
      writes.push({ path, body: req.postDataJSON() });
      return route.fulfill(answers[path] ?? { status: 201, json: {} });
    }
    if (path === "/api/auth/providers") return route.fulfill({ json: { providers: [] } });
    if (path === "/api/meal-plan") return route.fulfill({ json: { weekStartDate: "2026-11-02", entries: [] } });
    if (path === "/api/shopping-list/pantry") return route.fulfill({ json: { names: [] } });
    if (path === "/api/shopping-list") return route.fulfill({ json: { weekStartDate: "2026-11-02", items: [] } });
    return route.fulfill({ json: [] });
  });
  await page.goto("/");
  await page.getByRole("button", { name: "Recipes" }).click();
  return writes;
}

const box = (page: Page) => page.getByRole("textbox", { name: "Paste a copied recipe" });
const fillIn = (page: Page) => page.getByRole("button", { name: "Fill in the form" });

for (const viewport of [
  { width: 390, height: 844 },
  { width: 1280, height: 800 },
]) {
  test.describe(`${viewport.width}x${viewport.height}`, () => {
    test.use({ viewport });

    test("a link the site refuses leads to the box for pasting", async ({ page }) => {
      await openRecipes(page, { "/api/recipes/import": { status: 422, json: { error: REFUSED } } });
      await page.getByLabel("Recipe link").fill("https://www.ica.se/recept/x-1/");
      await page.getByRole("button", { name: "Import", exact: true }).click();

      const message = page.locator(".import-paste").getByRole("alert");
      await expect(message).toHaveText(REFUSED);
      await expect(message).toBeFocused();
      await expect(box(page)).toBeInViewport();
    });

    test("a pasted recipe fills in the form, and is saved only when the user says so", async ({ page }) => {
      const writes = await openRecipes(page, { "/api/recipes/draft": { json: DRAFT } });
      await box(page).fill(TEXT);
      await fillIn(page).click();

      const form = page.locator(".recipe-form");
      const heading = form.getByRole("heading", { name: "Check the recipe" });
      await expect(heading).toBeFocused();
      await expect(heading).toBeInViewport();
      await expect(form.locator(".draft-note")).toContainText("not saved yet");
      await expect(form.locator(".draft-note")).toContainText("the text didn't say, so it is 4 for now");
      await expect(form.locator(".draft-note")).toContainText("Left out of the ingredients: Gryta.");
      await expect(form.getByLabel("Quantity, ingredient 2")).toHaveValue("0.333");
      await expect(form.getByLabel("Name, ingredient 3")).toHaveValue("salt");
      await expect(box(page)).toHaveValue("");
      expect(writes.map(({ path }) => path)).toEqual(["/api/recipes/draft"]);
      expect(writes[0].body).toEqual({ text: TEXT });

      const width = await page.evaluate(() => document.documentElement.scrollWidth);
      expect(width).toBeLessThanOrEqual(viewport.width);

      await form.getByLabel("Title").fill("Linsgryta");
      await form.getByRole("button", { name: "Save recipe" }).click();
      await expect(form.getByRole("heading", { name: "Add a recipe manually" })).toBeVisible();
      expect(writes[1]).toMatchObject({
        path: "/api/recipes",
        body: { title: "Linsgryta", servings: 4, instructions: "Koka linserna.", ingredients: [{ quantity: 3, unit: "dl", name: "linser" }, {}, {}] },
      });
    });

    test("everything to press is big enough for a thumb", async ({ page }) => {
      await openRecipes(page, { "/api/recipes/draft": { json: DRAFT } });
      const controls = [page.getByLabel("Recipe link"), page.getByRole("button", { name: "Import", exact: true }), box(page), fillIn(page)];
      for (const control of controls) expect((await control.boundingBox())!.height).toBeGreaterThanOrEqual(44);
      await box(page).fill(TEXT);
      await fillIn(page).click();
      for (const name of ["Save recipe", "Cancel", "+ add ingredient", "Remove ingredient 1"]) {
        expect((await page.getByRole("button", { name }).boundingBox())!.height).toBeGreaterThanOrEqual(44);
      }
    });
  });
}

test("text that can't be read stays in the box, with the reason", async ({ page }) => {
  await openRecipes(page, { "/api/recipes/draft": { status: 422, json: { error: "Could not find a list of ingredients." } } });
  await box(page).fill("hello");
  await fillIn(page).click();
  await expect(page.locator(".import-paste").getByRole("alert")).toHaveText("Could not find a list of ingredients.");
  await expect(box(page)).toHaveValue("hello");
});

test("a draft doesn't replace what was typed without asking, and Cancel drops it", async ({ page }) => {
  await openRecipes(page, { "/api/recipes/draft": { json: DRAFT } });
  const title = page.locator(".recipe-form").getByLabel("Title");
  await title.fill("My own soup");
  await box(page).fill(TEXT);

  page.once("dialog", (dialog) => dialog.dismiss());
  await fillIn(page).click();
  await expect(fillIn(page)).toBeEnabled();
  await expect(title).toHaveValue("My own soup");
  await expect(box(page)).toHaveValue(TEXT);

  page.once("dialog", (dialog) => dialog.accept());
  await fillIn(page).click();
  await expect(title).toHaveValue("Start");
  await page.getByRole("button", { name: "Cancel" }).click();
  await expect(title).toHaveValue("");
});

test("the copied page's own heading becomes the title", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await openRecipes(page, { "/api/recipes/draft": { json: DRAFT } });
  await page.evaluate((text) => {
    const html = "<p>Start</p><h1 class='x'><span>Linsgryta</span> &amp; ris</h1><p>…</p>";
    const item = { "text/plain": new Blob([text], { type: "text/plain" }), "text/html": new Blob([html], { type: "text/html" }) };
    return navigator.clipboard.write([new ClipboardItem(item)]);
  }, TEXT);
  await box(page).click();
  await page.keyboard.press("Control+V");
  await expect(box(page)).toHaveValue(TEXT);
  await fillIn(page).click();
  await expect(page.locator(".recipe-form").getByLabel("Title")).toHaveValue("Linsgryta & ris");
});

test("of a page's source only the recipe data is sent", async ({ page }) => {
  const writes = await openRecipes(page, { "/api/recipes/draft": { json: DRAFT } });
  const recipe = { "@type": "Recipe", name: "Soup" };
  const filler = `<p>${"x".repeat(700_000)}</p>`;
  const source =
    `<html><script>var a = 1;</script><script type="application/ld+json">{ broken</script>${filler}` +
    `<script type="application/ld&#x2B;json">${JSON.stringify(recipe)}</script></html>`;
  await box(page).fill(source);
  await fillIn(page).click();
  await expect.poll(() => writes.length).toBe(1);
  expect(JSON.parse(writes[0].body.text)).toEqual([recipe]);
});
