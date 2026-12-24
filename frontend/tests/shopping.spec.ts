import { expect, test } from "./kitchen";

test("things are ticked in the shop, also without a connection", async ({ page, context }) => {
  await page.goto("/shopping");
  const potatoes = page.getByRole("checkbox", { name: /^Potatis/ });
  await expect(potatoes).toContainText("900 g");
  await expect(page.locator('[data-aisle="Produce"]')).toContainText("Gul lök");
  await expect(page.getByText("At home already: salt")).toBeVisible();

  await context.setOffline(true);
  await expect(page.getByText("No connection.")).toBeVisible();
  await potatoes.click();
  await expect(page.locator(".basket")).toContainText("Potatis");
  await page.getByLabel("Add something else").fill("2 l mjölk");
  await page.keyboard.press("Enter");
  await expect(page.locator('[data-aisle="Dairy"]')).toContainText("Mjölk");

  await context.setOffline(false);
  await page.reload();
  await expect(page.locator(".basket")).toContainText("Potatis");
  await expect(page.getByRole("checkbox", { name: /^Mjölk/ })).toBeVisible();
});

test("what is at home leaves the list, and a refused mark comes back", async ({ page, server }) => {
  await page.goto("/shopping");
  await page.getByRole("button", { name: "Check the kitchen" }).click();
  await page.getByRole("checkbox", { name: /^Citron/ }).click();
  await expect.poll(() => server.pantry).toContain("citron");
  server.answers["PUT /api/shopping-list/pantry"] = { status: 500, json: { error: "No" } };
  await page.getByRole("checkbox", { name: /^Potatis/ }).click();
  await expect(page.getByText("That wasn't saved.")).toBeVisible();
  await expect(page.getByRole("checkbox", { name: /^Potatis/ })).not.toBeChecked();
  await page.getByRole("button", { name: "Back to the list" }).click();
  await expect(page.getByText("At home already: citron, salt")).toBeVisible();
});
