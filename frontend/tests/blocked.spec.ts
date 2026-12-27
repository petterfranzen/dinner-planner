import { expect, test } from "./kitchen";

/** A browser that blocks saved data for the site: every read or write of localStorage throws. */
const blocksSavedData = (page: import("@playwright/test").Page) =>
  page.addInitScript(() => {
    Object.defineProperty(window, "localStorage", {
      configurable: true,
      get() {
        throw new DOMException("The operation is insecure.", "SecurityError");
      },
    });
  });

test("the week still opens, and follows the theme, when saved data is blocked", async ({ page }) => {
  await blocksSavedData(page);
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 2, name: "This week" })).toBeVisible();
  await page.getByRole("button", { name: "Settings" }).click();
  await page.getByRole("button", { name: "Dark", exact: true }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await page.getByRole("button", { name: "Light", exact: true }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
});
