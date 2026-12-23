import { expect, test, type Page } from "@playwright/test";

const TOO_LONG = "Recipe title is too long (maximum 300 characters).";
const OLD_TITLE = "x".repeat(500);

const FULL = {
  id: 7,
  title: "Chilli",
  servings: 4,
  ingredients: [{ id: 1, raw_text: "400 g Beans", quantity: 400, unit: "g", name: "Beans" }],
  instructions: "Simmer.",
  source_url: null,
  source_site: null,
};
const LIST = [{ id: 7, title: "Chilli", servings: 4, ingredient_count: 1, source_site: null }];
const WEEK_ENTRY = {
  id: 1,
  week_start_date: "2026-11-02",
  day_of_week: 0,
  meal_type: "dinner",
  recipe_id: null,
  servings_override: null,
  note: "leftovers",
};

interface Write {
  method: string;
  path: string;
  body: { title?: string } | null;
}

/** Opens the app with /api answered here; records every write. */
async function openApp(page: Page, recipe = FULL, putError?: string) {
  const writes: Write[] = [];
  await page.route("**/api/**", (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname;
    if (req.method() === "PUT" && path.startsWith("/api/recipes/")) {
      writes.push({ method: "PUT", path, body: req.postDataJSON() });
      if (putError) return route.fulfill({ status: 400, json: { error: putError } });
      recipe = { ...recipe, title: req.postDataJSON().title };
      return route.fulfill({ json: recipe });
    }
    if (req.method() !== "GET") {
      writes.push({ method: req.method(), path, body: req.postDataJSON() });
      return route.fulfill({ json: {} });
    }
    if (path === "/api/auth/providers") return route.fulfill({ json: { providers: [] } });
    if (path === "/api/recipes") return route.fulfill({ json: LIST });
    if (path === `/api/recipes/${recipe.id}`) return route.fulfill({ json: recipe });
    if (path === "/api/meal-plan") return route.fulfill({ json: { weekStartDate: "2026-11-02", entries: [WEEK_ENTRY] } });
    if (path === "/api/shopping-list/pantry") return route.fulfill({ json: { names: [] } });
    if (path === "/api/shopping-list") return route.fulfill({ json: { weekStartDate: "2026-11-02", items: [] } });
    return route.fulfill({ json: [] });
  });
  await page.goto("/");
  return writes;
}

async function openEditForm(page: Page) {
  await page.getByRole("button", { name: "Recipes" }).click();
  await page.getByRole("button", { name: "Edit" }).first().click();
  return page.locator(".recipe-form");
}

const noSidewaysScroll = (page: Page, width: number) =>
  page.evaluate(() => document.documentElement.scrollWidth).then((w) => expect(w).toBeLessThanOrEqual(width));

for (const viewport of [
  { width: 390, height: 844 },
  { width: 1280, height: 800 },
]) {
  test.describe(`${viewport.width}x${viewport.height}`, () => {
    test.use({ viewport });

    test("Edit opens the manual form filled in, and saves the change back", async ({ page }) => {
      const writes = await openApp(page);
      const form = await openEditForm(page);

      await expect(form.getByRole("heading", { name: "Edit recipe" })).toBeVisible();
      await expect(form.getByLabel("Title")).toHaveValue("Chilli");
      await expect(form.getByLabel("Servings")).toHaveValue("4");
      await expect(form.getByLabel("Name, ingredient 1")).toHaveValue("Beans");
      await expect(form.getByLabel("Quantity, ingredient 1")).toHaveValue("400");
      await expect(form.getByLabel("Unit, ingredient 1")).toHaveValue("g");
      await expect(form.getByLabel("Instructions")).toHaveValue("Simmer.");

      await form.getByLabel("Title").fill("Chilli con carne");
      await form.getByRole("button", { name: "Save changes" }).click();

      await expect.poll(() => writes.length).toBe(1);
      expect(writes[0]).toMatchObject({ method: "PUT", path: "/api/recipes/7" });
      expect(writes[0].body?.title).toBe("Chilli con carne");
      await noSidewaysScroll(page, viewport.width);
    });

    test("a second edit starts from the saved recipe, also when its details are open", async ({ page }) => {
      const writes = await openApp(page);
      await page.getByRole("button", { name: "Recipes" }).click();
      await page.getByRole("button", { name: /Chilli/ }).click();
      await expect(page.locator(".recipe-detail")).toBeVisible();

      const edit = page.getByRole("button", { name: "Edit", exact: true });
      const form = page.locator(".recipe-form");
      await edit.click();
      await expect(form.getByLabel("Title")).toHaveValue("Chilli"); // loaded
      await form.getByLabel("Title").fill("Chilli con carne");
      await form.getByRole("button", { name: "Save changes" }).click();
      await expect.poll(() => writes.length).toBe(1);
      await expect(form.getByRole("heading", { name: "Add a recipe manually" })).toBeVisible();

      await edit.click();
      await expect(form.getByLabel("Title")).toHaveValue("Chilli con carne");
    });

    test("the small buttons are big enough for a thumb", async ({ page }) => {
      await openApp(page);
      const form = await openEditForm(page);
      await expect(form.getByRole("heading", { name: "Edit recipe" })).toBeVisible();
      for (const button of [
        page.getByRole("button", { name: "Edit", exact: true }),
        form.getByRole("button", { name: "Remove ingredient 1" }),
        form.getByRole("button", { name: "Cancel" }),
      ]) {
        const box = (await button.boundingBox())!;
        expect(box.width).toBeGreaterThanOrEqual(44);
        expect(box.height).toBeGreaterThanOrEqual(44);
      }
      await noSidewaysScroll(page, viewport.width);
    });

    test("an older over-long recipe still opens, and the limits still bite", async ({ page }) => {
      const writes = await openApp(page, { ...FULL, title: OLD_TITLE }, TOO_LONG);
      const form = await openEditForm(page);

      // The stored title is over-long; it still opens in the form, in full.
      await expect(form.getByLabel("Title")).toHaveValue(OLD_TITLE);

      await form.getByRole("button", { name: "Save changes" }).click();
      await expect(form.getByRole("alert")).toHaveText(TOO_LONG);
      await expect.poll(() => writes.length).toBe(1);
      await noSidewaysScroll(page, viewport.width);
    });

    test("the week range sits on one line with the arrows either side", async ({ page }) => {
      await openApp(page);
      const prev = page.getByRole("button", { name: "Previous week" });
      const next = page.getByRole("button", { name: "Next week" });
      const range = page.locator(".week-range");

      await expect(range).toHaveText(/^\d+ – \d+ \w+$/);
      const [a, b, c] = await Promise.all([prev.boundingBox(), range.boundingBox(), next.boundingBox()]);
      const middle = (box: { y: number; height: number }) => box.y + box.height / 2;
      expect(Math.abs(middle(a!) - middle(b!))).toBeLessThan(6);
      expect(Math.abs(middle(b!) - middle(c!))).toBeLessThan(6);
      expect(b!.height).toBeLessThan(30); // one line
      await noSidewaysScroll(page, viewport.width);
    });

    test("the week is one day at a time on a phone, the whole grid at desk size", async ({ page }) => {
      await openApp(page);

      if (viewport.width <= 700) {
        await expect(page.locator(".day-tabs button")).toHaveCount(7);
        await expect(page.locator(".week-grid")).toHaveCount(0);
        await expect(page.locator(".day-tabs button[aria-pressed='true']")).toHaveText("Mon");
        await expect(page.getByLabel("Mon dinner note")).toBeVisible();
        await expect(page.locator(".day-plan-row")).toHaveCount(3);

        await page.getByRole("button", { name: "Tue" }).click();
        await expect(page.getByLabel("Tue dinner note")).toBeVisible();
        await expect(page.getByLabel("Mon dinner note")).toHaveCount(0);
      } else {
        await expect(page.locator(".week-grid")).toBeVisible();
        await expect(page.locator(".day-tabs")).toHaveCount(0);
        await expect(page.getByLabel("Sun dinner note")).toBeVisible();
      }
      await noSidewaysScroll(page, viewport.width);
    });
  });
}
