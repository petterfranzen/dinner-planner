import { expect, test, type Page } from "@playwright/test";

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

interface Slot {
  day: number;
  mealType: string;
  recipeId: number | null;
  servings?: number | null;
  note?: string | null;
}

const entry = ({ day, mealType, recipeId, servings = null, note = null }: Slot) => ({
  id: day * 3 + (recipeId ?? 0),
  week_start_date: "2026-11-02",
  day_of_week: day,
  meal_type: mealType,
  recipe_id: recipeId,
  recipe_title: recipeId ? "Chilli" : null,
  recipe_servings: recipeId ? 4 : null,
  servings_override: servings,
  note,
});

/** The same reading the backend parser gives, enough for these tests. */
function fakeParse(text: string) {
  const tokens = text.trim().split(/\s+/);
  const quantity = /^\d+$/.test(tokens[0]) ? Number(tokens[0]) : null;
  const rest = quantity === null ? [...tokens] : tokens.slice(1);
  const unit = ["g", "dl", "msk", "tsk"].includes(rest[0]) ? rest.shift()! : null;
  return { rawText: text.trim(), quantity, unit, name: rest.join(" "), category: "Other" };
}

interface Write {
  path: string;
  body: any;
}

/** Opens the app with /api answered here. Returns the writes it saw. */
async function openApp(page: Page, opts: { items?: any[]; entries?: any[] } = {}) {
  const puts: Write[] = [];
  const posts: Write[] = [];
  let parsing = 0;
  let maxParsing = 0;
  await page.route("**/api/**", async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname;
    const method = req.method();

    if (method === "PUT" && path.startsWith("/api/meal-plan/")) {
      const body = req.postDataJSON();
      puts.push({ path, body });
      const m = path.match(/\/meal-plan\/[^/]+\/(\d)\/(\w+)/)!;
      return route.fulfill({ json: entry({ day: Number(m[1]), mealType: m[2], recipeId: body.recipeId }) });
    }
    if (method === "POST" && path === "/api/recipes/ingredients/parse-preview") {
      const body = req.postDataJSON();
      parsing += 1;
      maxParsing = Math.max(maxParsing, parsing);
      // Hold each one briefly, so an unthrottled batch really overlaps.
      await new Promise((r) => setTimeout(r, 25));
      parsing -= 1;
      return route.fulfill({ json: fakeParse(body.text) });
    }
    if (method === "POST" && path === "/api/recipes") {
      posts.push({ path, body: req.postDataJSON() });
      return route.fulfill({ json: FULL });
    }
    if (method !== "GET") return route.fulfill({ json: {} });

    if (path === "/api/auth/providers") return route.fulfill({ json: { providers: [] } });
    if (path === "/api/recipes") return route.fulfill({ json: LIST });
    if (path === "/api/meal-plan") return route.fulfill({ json: { weekStartDate: "2026-11-02", entries: opts.entries ?? [] } });
    if (path === "/api/shopping-list/pantry") return route.fulfill({ json: { names: [] } });
    if (path === "/api/shopping-list") return route.fulfill({ json: { weekStartDate: "2026-11-02", items: opts.items ?? [] } });
    return route.fulfill({ json: [] });
  });
  await page.goto("/");
  return { puts, posts, maxParsing: () => maxParsing };
}

const noSidewaysScroll = (page: Page, width: number) =>
  page.evaluate(() => document.documentElement.scrollWidth).then((w) => expect(w).toBeLessThanOrEqual(width));

for (const viewport of [
  { width: 390, height: 844 },
  { width: 1280, height: 800 },
]) {
  test.describe(`${viewport.width}x${viewport.height}`, () => {
    test.use({ viewport });

    test("the shopping list has its own tab, not below the whole plan", async ({ page }) => {
      await openApp(page, { items: [{ name: "salt", quantity: 1, unit: "tsk", category: "Pantry" }] });
      await page.getByRole("button", { name: "Shopping list" }).click();
      await expect(page.getByRole("heading", { name: "Shopping list" })).toBeVisible();
      await expect(page.getByText("salt")).toBeVisible();
      // The list is not standing behind the week grid to be read.
      await expect(page.locator(".week-grid")).toHaveCount(0);
      await expect(page.locator(".day-tabs")).toHaveCount(0);
      await noSidewaysScroll(page, viewport.width);
    });

    test("a long imported name keeps its quantity beside it", async ({ page }) => {
      const long = "Arla Köket® Smör- & rapsolja, till stekning";
      await openApp(page, { items: [{ name: long, quantity: 3, unit: "msk", category: "Other" }] });
      await page.getByRole("button", { name: "Shopping list" }).click();

      const name = (await page.locator(".shopping-name").boundingBox())!;
      const qty = (await page.locator(".qty").boundingBox())!;
      expect(qty.y).toBeGreaterThanOrEqual(name.y - 2);
      expect(qty.y).toBeLessThan(name.y + name.height);
      await noSidewaysScroll(page, viewport.width);
    });

    test("copy falls back so it still works over plain http", async ({ page }) => {
      await page.addInitScript(() => {
        Object.defineProperty(navigator, "clipboard", { value: undefined, configurable: true });
        (window as any).__copied = null;
        document.execCommand = function () {
          const area = document.querySelector("textarea") as HTMLTextAreaElement | null;
          (window as any).__copied = area ? area.value : "";
          return true;
        } as any;
      });
      await openApp(page, { items: [{ name: "salt", quantity: 1, unit: "tsk", category: "Pantry" }] });
      await page.getByRole("button", { name: "Shopping list" }).click();
      await page.getByRole("button", { name: "Copy list" }).click();

      await expect(page.locator(".copy-status")).toHaveText("Copied!");
      expect(await page.evaluate(() => (window as any).__copied)).toContain("salt");
    });

    test("the tabs are big enough for a thumb", async ({ page }) => {
      await openApp(page);
      for (const name of ["This week's plan", "Recipes", "Shopping list"]) {
        const box = (await page.getByRole("button", { name }).boundingBox())!;
        expect(box.height).toBeGreaterThanOrEqual(44);
      }
      await noSidewaysScroll(page, viewport.width);
    });

    test("a planned meal moves to another day in one step", async ({ page }) => {
      const { puts } = await openApp(page, { entries: [entry({ day: 0, mealType: "dinner", recipeId: 7 })] });
      await page.getByLabel("Mon dinner move to").selectOption("3:dinner");

      await expect.poll(() => puts.length).toBe(2);
      expect(puts[0].path).toMatch(/\/meal-plan\/\d{4}-\d{2}-\d{2}\/3\/dinner$/);
      expect(puts[0].body).toMatchObject({ recipeId: 7 });
      // The day it left is empty again.
      expect(puts[1].path).toMatch(/\/meal-plan\/\d{4}-\d{2}-\d{2}\/0\/dinner$/);
      expect(puts[1].body).toMatchObject({ recipeId: null });
      await noSidewaysScroll(page, viewport.width);
    });

    test("moving onto a taken meal swaps the two, notes and servings included", async ({ page }) => {
      const { puts } = await openApp(page, {
        entries: [
          entry({ day: 0, mealType: "dinner", recipeId: 7, servings: 6, note: "guests" }),
          entry({ day: 3, mealType: "dinner", recipeId: 9, servings: 2, note: "swim night" }),
        ],
      });
      await page.getByLabel("Mon dinner move to").selectOption("3:dinner");

      await expect.poll(() => puts.length).toBe(2);
      expect(puts[0].body).toMatchObject({ recipeId: 7, servingsOverride: 6, note: "guests" });
      expect(puts[1].body).toMatchObject({ recipeId: 9, servingsOverride: 2, note: "swim night" });
      await noSidewaysScroll(page, viewport.width);
    });

    test("moving onto a slot that holds only a note leaves the note on the day it left", async ({ page }) => {
      const { puts } = await openApp(page, {
        entries: [
          entry({ day: 0, mealType: "dinner", recipeId: 7 }),
          entry({ day: 3, mealType: "dinner", recipeId: null, note: "eating out" }),
        ],
      });
      await page.getByLabel("Mon dinner move to").selectOption("3:dinner");

      await expect.poll(() => puts.length).toBe(2);
      expect(puts[0].body).toMatchObject({ recipeId: 7, note: null });
      // The note is not thrown away: it swaps onto the day the meal left.
      expect(puts[1].body).toMatchObject({ recipeId: null, note: "eating out" });
      await noSidewaysScroll(page, viewport.width);
    });

    test("pasting several ingredient lines fills the form in one go", async ({ page }) => {
      const { posts } = await openApp(page);
      await page.getByRole("button", { name: "Recipes" }).click();
      const form = page.locator(".recipe-form");
      await form.getByLabel("Title").fill("Soup");
      await form.getByLabel("Paste ingredients (one per line)").fill("2 dl mjölk\n100 g smör\nsalt");
      await form.getByRole("button", { name: "Add lines" }).click();

      await expect(form.getByLabel("Quantity, ingredient 1")).toHaveValue("2");
      await expect(form.getByLabel("Unit, ingredient 1")).toHaveValue("dl");
      await expect(form.getByLabel("Name, ingredient 1")).toHaveValue("mjölk");
      await expect(form.getByLabel("Name, ingredient 3")).toHaveValue("salt");

      await form.getByRole("button", { name: "Save recipe" }).click();
      await expect.poll(() => posts.length).toBe(1);
      expect(posts[0].body.ingredients).toHaveLength(3);
      expect(posts[0].body.ingredients[0]).toMatchObject({ quantity: 2, unit: "dl", name: "mjölk" });
      await noSidewaysScroll(page, viewport.width);
    });

    test("a long pasted block is read in small groups, not one request per line", async ({ page }) => {
      const { maxParsing } = await openApp(page);
      await page.getByRole("button", { name: "Recipes" }).click();
      const form = page.locator(".recipe-form");
      const lines = Array.from({ length: 60 }, (_, i) => `1 dl vara${i + 1}`);
      await form.getByLabel("Paste ingredients (one per line)").fill(lines.join("\n"));
      await form.getByRole("button", { name: "Add lines" }).click();

      await expect(form.getByLabel("Name, ingredient 60")).toHaveValue("vara60");
      // The proxy in front allows 20 requests in flight; 60 lines stay well under.
      expect(maxParsing()).toBeLessThanOrEqual(20);
      await noSidewaysScroll(page, viewport.width);
    });

    test("pasting past the 100-ingredient limit says so and adds nothing", async ({ page }) => {
      await openApp(page);
      await page.getByRole("button", { name: "Recipes" }).click();
      const form = page.locator(".recipe-form");
      await form.getByLabel("Name, ingredient 1").fill("salt");
      const lines = Array.from({ length: 100 }, (_, i) => `1 dl vara${i + 1}`);
      await form.getByLabel("Paste ingredients (one per line)").fill(lines.join("\n"));
      await form.getByRole("button", { name: "Add lines" }).click();

      // One typed row plus 100 pasted lines is over the recipe's 100.
      await expect(form.locator(".paste-ingredients .error")).toContainText("101 ingredients");
      await expect(form.getByLabel("Name, ingredient 1")).toHaveValue("salt");
      // Nothing was appended: the three original rows are still all there is.
      await expect(form.locator('input[aria-label^="Name, ingredient"]')).toHaveCount(3);
    });
  });
}
