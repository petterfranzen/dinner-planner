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
const LIST = [
  { id: 7, title: "Chilli", servings: 4, ingredient_count: 1, source_site: null },
  { id: 9, title: "Tacos", servings: 4, ingredient_count: 1, source_site: null },
];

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
async function openApp(
  page: Page,
  opts: { items?: any[]; entries?: any[]; moveFails?: boolean; parseDelay?: number } = {},
) {
  const puts: Write[] = [];
  const moves: Write[] = [];
  const posts: Write[] = [];
  // A slot key that a day/meal pair can be looked up by, as the plan is stored.
  const slotKey = (day: number, mealType: string) => `${day}:${mealType}`;
  const plan = new Map<string, any>((opts.entries ?? []).map((e) => [slotKey(e.day_of_week, e.meal_type), e]));
  const save = (day: number, mealType: string, body: any) => {
    plan.set(slotKey(day, mealType), entry({ day, mealType, recipeId: body.recipeId, servings: body.servingsOverride, note: body.note }));
    return plan.get(slotKey(day, mealType));
  };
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
      return route.fulfill({ json: save(Number(m[1]), m[2], body) });
    }
    if (method === "POST" && path === "/api/meal-plan/move") {
      const body = req.postDataJSON();
      moves.push({ path, body });
      // Hold it briefly, so two moves sent back to back would both be seen.
      await new Promise((r) => setTimeout(r, 40));
      if (opts.moveFails) return route.fulfill({ status: 503, json: { error: "Meal plan is busy - try again." } });
      const fromKey = slotKey(body.fromDay, body.fromMealType);
      const toKey = slotKey(body.toDay, body.toMealType);
      const leaving = plan.get(fromKey);
      const arriving = plan.get(toKey);
      plan.delete(fromKey);
      plan.delete(toKey);
      // The answer carries the day and meal each entry now sits in.
      if (leaving) plan.set(toKey, { ...leaving, day_of_week: body.toDay, meal_type: body.toMealType });
      if (arriving) plan.set(fromKey, { ...arriving, day_of_week: body.fromDay, meal_type: body.fromMealType });
      return route.fulfill({ json: { from: plan.get(fromKey) ?? null, to: plan.get(toKey) ?? null } });
    }
    if (method === "POST" && path === "/api/recipes/ingredients/parse-preview") {
      const body = req.postDataJSON();
      parsing += 1;
      maxParsing = Math.max(maxParsing, parsing);
      // Hold each one briefly, so an unthrottled batch really overlaps.
      await new Promise((r) => setTimeout(r, opts.parseDelay ?? 25));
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
    if (path === "/api/meal-plan") return route.fulfill({ json: { weekStartDate: "2026-11-02", entries: [...plan.values()] } });
    if (path === "/api/shopping-list/pantry") return route.fulfill({ json: { names: [] } });
    if (path === "/api/shopping-list") return route.fulfill({ json: { weekStartDate: "2026-11-02", items: opts.items ?? [] } });
    return route.fulfill({ json: [] });
  });
  await page.goto("/");
  return { puts, moves, posts, maxParsing: () => maxParsing };
}

/** The phone shows one day at a time, so bring that day's slots into view. */
async function showDay(page: Page, width: number, dayName: string) {
  if (width <= 700) await page.getByRole("button", { name: dayName, exact: true }).click();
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

    test("a planned meal moves to another day in one request", async ({ page }) => {
      const { moves, puts } = await openApp(page, { entries: [entry({ day: 0, mealType: "dinner", recipeId: 7 })] });
      await page.getByLabel("Mon dinner move to").selectOption("3:dinner");

      await expect.poll(() => moves.length).toBe(1);
      expect(moves[0].body).toMatchObject({ fromDay: 0, fromMealType: "dinner", toDay: 3, toMealType: "dinner" });
      expect(moves[0].body.week).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      // One write, and the page shows what the server answered.
      expect(puts).toHaveLength(0);
      await showDay(page, viewport.width, "Thu");
      await expect(page.getByLabel("Thu dinner recipe")).toHaveValue("7");
      await showDay(page, viewport.width, "Mon");
      await expect(page.getByLabel("Mon dinner recipe")).toHaveValue("");
      await noSidewaysScroll(page, viewport.width);
    });

    test("moving onto a taken meal swaps the two, notes and servings included", async ({ page }) => {
      const { moves } = await openApp(page, {
        entries: [
          entry({ day: 0, mealType: "dinner", recipeId: 7, servings: 6, note: "guests" }),
          entry({ day: 3, mealType: "dinner", recipeId: 9, servings: 2, note: "swim night" }),
        ],
      });
      await page.getByLabel("Mon dinner move to").selectOption("3:dinner");

      await expect.poll(() => moves.length).toBe(1);
      // The two slots trade places, notes and servings with them.
      await showDay(page, viewport.width, "Thu");
      await expect(page.getByLabel("Thu dinner recipe")).toHaveValue("7");
      await expect(page.getByLabel("Thu dinner note")).toHaveValue("guests");
      await showDay(page, viewport.width, "Mon");
      await expect(page.getByLabel("Mon dinner recipe")).toHaveValue("9");
      await expect(page.getByLabel("Mon dinner note")).toHaveValue("swim night");
      await noSidewaysScroll(page, viewport.width);
    });

    test("moving onto a slot that holds only a note leaves the note on the day it left", async ({ page }) => {
      const { moves } = await openApp(page, {
        entries: [
          entry({ day: 0, mealType: "dinner", recipeId: 7 }),
          entry({ day: 3, mealType: "dinner", recipeId: null, note: "eating out" }),
        ],
      });
      await page.getByLabel("Mon dinner move to").selectOption("3:dinner");

      await expect.poll(() => moves.length).toBe(1);
      await showDay(page, viewport.width, "Thu");
      await expect(page.getByLabel("Thu dinner recipe")).toHaveValue("7");
      await showDay(page, viewport.width, "Mon");
      // The note is not thrown away: it swaps onto the day the meal left.
      await expect(page.getByLabel("Mon dinner recipe")).toHaveValue("");
      await expect(page.getByLabel("Mon dinner note")).toHaveValue("eating out");
      await noSidewaysScroll(page, viewport.width);
    });

    test("two moves in a row end where the last one says", async ({ page }) => {
      const { moves } = await openApp(page, { entries: [entry({ day: 0, mealType: "dinner", recipeId: 7, note: "guests" })] });
      await page.getByLabel("Mon dinner move to").selectOption("3:dinner");
      await expect.poll(() => moves.length).toBe(1);
      await showDay(page, viewport.width, "Thu");
      await page.getByLabel("Thu dinner move to").selectOption("5:dinner");

      await expect.poll(() => moves.length).toBe(2);
      expect(moves[1].body).toMatchObject({ fromDay: 3, fromMealType: "dinner", toDay: 5, toMealType: "dinner" });
      await showDay(page, viewport.width, "Sat");
      await expect(page.getByLabel("Sat dinner recipe")).toHaveValue("7");
      await showDay(page, viewport.width, "Mon");
      await expect(page.getByLabel("Mon dinner recipe")).toHaveValue("");
      await noSidewaysScroll(page, viewport.width);
    });

    test("a move that fails says so and leaves the plan as it was", async ({ page }) => {
      const { moves } = await openApp(page, { entries: [entry({ day: 0, mealType: "dinner", recipeId: 7 })], moveFails: true });
      await page.getByLabel("Mon dinner move to").selectOption("3:dinner");

      await expect.poll(() => moves.length).toBe(1);
      await expect(page.locator(".week-cell .error")).toContainText("busy");
      await expect(page.getByLabel("Mon dinner recipe")).toHaveValue("7");
      await showDay(page, viewport.width, "Thu");
      await expect(page.getByLabel("Thu dinner recipe")).toHaveValue("");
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

    test("saving reads the lines still sitting in the paste box", async ({ page }) => {
      const { posts } = await openApp(page);
      await page.getByRole("button", { name: "Recipes" }).click();
      const form = page.locator(".recipe-form");
      await form.getByLabel("Title").fill("Soup");
      await form.getByLabel("Paste ingredients (one per line)").fill("2 dl mjölk\n100 g smör");
      // Straight to Save, without pressing Add lines first.
      await form.getByRole("button", { name: "Save recipe" }).click();

      await expect.poll(() => posts.length).toBe(1);
      expect(posts[0].body.ingredients).toMatchObject([
        { quantity: 2, unit: "dl", name: "mjölk" },
        { quantity: 100, unit: "g", name: "smör" },
      ]);
      await expect(form.getByLabel("Paste ingredients (one per line)")).toHaveValue("");
      await noSidewaysScroll(page, viewport.width);
    });

    test("the paste box is locked while lines are being read, so typing is never lost", async ({ page }) => {
      // A slower read, so the moment the box is locked is plainly there.
      await openApp(page, { parseDelay: 400 });
      await page.getByRole("button", { name: "Recipes" }).click();
      const form = page.locator(".recipe-form");
      const box = form.getByLabel("Paste ingredients (one per line)");
      await box.fill("1 dl mjölk");
      await form.getByRole("button", { name: "Add lines" }).click();

      // Reading takes a moment; nothing can be typed into the box meanwhile.
      await expect(box).toBeDisabled();
      await expect(form.getByRole("button", { name: "Reading…" })).toBeDisabled();
      await expect(form.getByLabel("Name, ingredient 1")).toHaveValue("mjölk");
      await expect(box).toBeEnabled();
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
