import { expect, test, type Page } from "@playwright/test";

const TOO_LONG = "Instructions are too long (maximum 20000 characters).";
const WEEK_ENTRY = {
  id: 1,
  week_start_date: "2026-11-02",
  day_of_week: 0,
  meal_type: "dinner",
  recipe_id: null,
  servings_override: null,
  note: "leftovers",
};

/** Opens the app with /api answered here. Every write is refused with `error`. */
async function open(page: Page, error: string) {
  const writes: string[] = [];
  await page.route("**/api/**", (route) => {
    const path = new URL(route.request().url()).pathname;
    if (route.request().method() !== "GET") {
      writes.push(path);
      return route.fulfill({ status: 400, json: { error } });
    }
    if (path === "/api/auth/providers") return route.fulfill({ json: { providers: [] } });
    if (path === "/api/meal-plan") return route.fulfill({ json: { weekStartDate: "2026-11-02", entries: [WEEK_ENTRY] } });
    if (path === "/api/shopping-list/pantry") return route.fulfill({ json: { names: [] } });
    if (path === "/api/shopping-list") {
      const item = { name: "salt", quantity: 1, unit: "tsk", category: "Pantry" };
      return route.fulfill({ json: { weekStartDate: "2026-11-02", items: [item] } });
    }
    return route.fulfill({ json: [] });
  });
  await page.goto("/");
  return writes;
}

test("an import with shortened ingredient lines says so", async ({ page }) => {
  await open(page, "Refused.");
  const imported = { id: 1, title: "Herb soup", ingredients: [{}, {}], shortenedIngredients: 1 };
  await page.route("**/api/recipes/import", (route) => route.fulfill({ status: 201, json: imported }));
  await page.getByRole("button", { name: "Recipes" }).click();
  await page.getByLabel("Recipe link").fill("https://arla.se/recept/x");
  await page.getByRole("button", { name: "Import", exact: true }).click();
  await expect(page.locator(".recipe-import .success")).toHaveText(
    'Imported "Herb soup" (2 ingredients). 1 ingredient line was too long and was shortened; compare with the original page.',
  );
});

for (const viewport of [
  { width: 390, height: 844 },
  { width: 1280, height: 800 },
]) {
  test.describe(`${viewport.width}x${viewport.height}`, () => {
    test.use({ viewport });

    test("a refused long recipe shows and focuses the message, every time", async ({ page }) => {
      await open(page, TOO_LONG);
      await page.getByRole("button", { name: "Recipes" }).click();
      const form = page.locator(".recipe-form");
      await form.getByLabel("Title").fill("Long stew");
      for (let i = 4; i <= 20; i += 1) await form.getByRole("button", { name: "+ add ingredient" }).click();
      for (let i = 1; i <= 20; i += 1) await form.getByLabel(`Name, ingredient ${i}`, { exact: true }).fill(`Item ${i}`);

      const alert = form.getByRole("alert");
      const save = form.getByRole("button", { name: "Save recipe" });
      await save.click();
      await expect(alert).toHaveText(TOO_LONG);
      await expect(alert).toBeFocused();
      await expect(alert).toBeInViewport({ ratio: 1 });

      // Submitted from the far end of the form, with the same answer.
      const title = form.getByLabel("Title");
      await title.press("Enter");
      await expect(alert).toBeFocused();
      await expect(alert).toBeInViewport({ ratio: 1 });

      // The form's own check, twice in a row.
      for (let i = 1; i <= 20; i += 1) await form.getByLabel(`Name, ingredient ${i}`, { exact: true }).fill("");
      for (let n = 0; n < 2; n += 1) {
        await title.press("Enter");
        await expect(alert).toHaveText("Give the recipe a title and at least one ingredient.");
        await expect(alert).toBeFocused();
        await expect(alert).toBeInViewport({ ratio: 1 });
      }
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(viewport.width);
    });

    test("a refused note and pantry mark say why, where they were made", async ({ page }) => {
      const writes = await open(page, "Refused.");
      const note = page.getByLabel("Mon dinner note");
      await note.focus();
      await note.blur();
      expect(writes).toEqual([]); // nothing changed, nothing saved

      await note.fill("something else");
      await note.blur();
      const cell = page.locator(".week-cell", { has: note });
      await expect(cell.getByRole("alert")).toHaveText("Refused.");
      await expect(note).toHaveValue("something else");

      await page.getByRole("button", { name: "Shopping list" }).click();
      await page.locator(".pantry-toggle").click();
      await expect(page.locator(".shopping-category li").getByRole("alert")).toHaveText("Refused.");
    });
  });
}
