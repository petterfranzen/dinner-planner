import { expect, test } from "@playwright/test";

test("removing the examples keeps the user's own recipes", async ({ page }) => {
  const recipe = (id: number, title: string) => ({ id, title, servings: 4, source_site: null, created_at: "2026-12-01" });
  let recipes = [
    recipe(1, "Example: Tomato pasta"),
    recipe(2, "Example: my own soup"),
    recipe(3, "Example: Black bean tacos"),
    recipe(4, "Lasagne"),
  ];
  const deleted: string[] = [];
  await page.route("**/api/**", (route) => {
    const path = new URL(route.request().url()).pathname;
    if (route.request().method() === "DELETE") {
      deleted.push(path);
      recipes = recipes.filter((r) => !path.endsWith(`/${r.id}`));
      return route.fulfill({ status: 204 });
    }
    if (path === "/api/recipes") return route.fulfill({ json: recipes });
    if (path === "/api/auth/providers") return route.fulfill({ json: { providers: [] } });
    if (path === "/api/meal-plan") return route.fulfill({ json: { weekStartDate: "2026-11-02", entries: [] } });
    if (path === "/api/shopping-list/pantry") return route.fulfill({ json: { names: [] } });
    return route.fulfill({ json: { weekStartDate: "2026-11-02", items: [] } });
  });
  await page.goto("/");
  await page.getByRole("button", { name: "Recipes", exact: true }).click();
  await page.getByRole("button", { name: "Remove example recipes" }).click();

  await expect(page.getByRole("button", { name: "Remove example recipes" })).toHaveCount(0);
  await expect(page.getByText("Example: my own soup")).toBeVisible();
  await expect(page.getByText("Lasagne")).toBeVisible();
  expect(deleted).toEqual(["/api/recipes/1", "/api/recipes/3"]);
});

test("the privacy page says what is logged, who hosts it and who to write to", async ({ page }) => {
  await page.goto("/privacy");
  await expect(page.getByRole("heading", { name: "Hosting and server logs" })).toBeVisible();
  await expect(page.getByText("your IP address")).toBeVisible();
  await expect(page.getByRole("link", { name: "privacy@marblehouse.tech" })).toHaveAttribute(
    "href",
    "mailto:privacy@marblehouse.tech",
  );
});
