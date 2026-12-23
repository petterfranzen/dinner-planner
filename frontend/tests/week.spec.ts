import { expect, expectNoSidewaysScroll, expectThumbSized, SIZES, test, WEEK } from "./kitchen";

const PUT = (day: number) => `/api/meal-plan/${WEEK}/${day}/dinner`;

for (const viewport of SIZES) {
  test.describe(`${viewport.width}x${viewport.height}`, () => {
    test.use({ viewport });

    test("the week opens on tonight, and every page fits the screen and the thumb", async ({ page }) => {
      await page.goto("/");
      await expect(page.getByRole("heading", { level: 1 })).toHaveText("Ugnslax med potatis");
      await expect(page.getByRole("link", { name: "Start cooking" })).toBeInViewport();
      for (const path of ["/", "/recipes", "/recipes/1", "/recipes/1/cook", "/recipes/1/edit", "/add", "/add/check", "/shopping"]) {
        await page.goto(path);
        await expect(page.locator("main button, main a").first()).toBeVisible();
        await expectNoSidewaysScroll(page);
        await expectThumbSized(page);
      }
    });

    test("a dinner is moved from its sheet, and the move can be undone", async ({ page, server }) => {
      await page.goto("/");
      await page.getByRole("button", { name: /^Thursday: Linssoppa/ }).click();
      await page.getByRole("group", { name: "Move or swap with" }).getByRole("button", { name: /Fri/ }).click();
      await expect(page.getByRole("button", { name: /^Friday: Linssoppa/ })).toBeVisible();
      await expect(page.getByRole("button", { name: /^Thursday: Mormor/ })).toBeVisible();
      await page.getByRole("button", { name: "Undo" }).click();
      await expect(page.getByRole("button", { name: /^Thursday: Linssoppa/ })).toBeVisible();
      await expect.poll(() => server.week.find((e) => e.day_of_week === 4)?.note).toBe("Eating out: Mormor");
    });

    test("a dinner is dragged to another day", async ({ page, server }) => {
      await page.goto("/");
      const from = page.locator('.days [data-day="3"]');
      const handle = viewport.width < 900 ? from.locator(".grip") : from.locator(".day-art");
      await handle.evaluate((el) => el.scrollIntoView({ block: "center" }));
      const a = (await handle.boundingBox())!;
      const b = (await page.locator('.days [data-day="4"]').boundingBox())!;
      await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
      await page.mouse.down();
      await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 6 });
      await page.mouse.up();
      await expect.poll(() => server.week.find((e) => e.day_of_week === 4)?.recipe_id).toBe(2);
      await expect(page.getByRole("dialog")).toHaveCount(0);
    });
  });
}

test("a free day is filled with a recipe, leftovers or a meal out", async ({ page, server }) => {
  await page.goto("/");
  const saturday = page.locator('.days [data-day="5"]');
  await saturday.getByRole("button", { name: /^Choose/ }).click();
  await page.getByRole("searchbox", { name: "Search your recipes" }).fill("ägg");
  await page.getByRole("button", { name: /Pannkakor/ }).click();
  await expect.poll(() => server.writes.at(-1)).toMatchObject({ method: "PUT", path: PUT(5), body: { recipeId: 3 } });

  await page.locator('.days [data-day="6"]').getByRole("button", { name: /^Choose/ }).click();
  await page.getByRole("button", { name: "Leftovers", exact: true }).click();
  await page.getByRole("button", { name: "Whatever is left" }).click();
  await expect.poll(() => server.writes.at(-1)).toMatchObject({ path: PUT(6), body: { recipeId: null, note: "Leftovers" } });
});

test("ideas come from the person's own recipes and go in only when they say so", async ({ page, server }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Next week" }).click();
  await page.getByRole("button", { name: "Give me ideas" }).click();
  await expect(page.locator(".ideas li")).toHaveCount(3); // three recipes, no repeats
  expect(server.writes).toEqual([]);
  await page.getByRole("button", { name: "Put these 3 in the week" }).click();
  await expect.poll(() => server.writes.length).toBe(3);
});

test("a change the server refuses is taken back and said", async ({ page, server }) => {
  await page.goto("/");
  server.answers[`PUT ${PUT(2)}`] = { status: 500, json: { error: "No" } };
  await page.locator(".tonight").getByRole("button", { name: "More servings" }).click();
  await expect(page.getByRole("status").filter({ hasText: "wasn't saved" })).toBeVisible();
});

test("a new kitchen starts with recipes added by a tap", async ({ page, server }) => {
  server.recipes = [];
  server.week = [];
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Welcome, Kim" })).toBeVisible();
  expect(server.writes).toEqual([]); // nothing is put there for them
  await page.getByRole("button", { name: "Add Röd linssoppa med kokos" }).click();
  await page.getByRole("button", { name: "Plan my week with 1 recipe" }).click();
  await expect(page.getByRole("heading", { name: "This week" })).toBeVisible();
  expect(server.recipes.map((r) => r.title)).toEqual(["Röd linssoppa med kokos"]);
});

test("signed out, the page offers the providers and the privacy page", async ({ page, server }) => {
  server.signedIn = false;
  await page.goto("/");
  await expect(page.getByRole("link", { name: "Continue with Google" })).toHaveAttribute("href", "/api/auth/login/google");
  await expectThumbSized(page);
  await page.getByRole("link", { name: "How your data is handled" }).click();
  await expect(page.getByRole("heading", { name: "Hosting and server logs" })).toBeVisible();
  await expect(page.getByText("your IP address")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Kept in your browser" })).toBeVisible();
  await expect(page.getByRole("link", { name: "privacy@marblehouse.tech" })).toHaveAttribute("href", "mailto:privacy@marblehouse.tech");
});
