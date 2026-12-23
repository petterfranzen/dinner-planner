import { expect, test } from "@playwright/test";

test.use({ serviceWorkers: "allow" });

test("the app opens without a connection, with its fonts", async ({ page, context }) => {
  await page.goto("/privacy"); // the one page that asks the server for nothing
  await page.evaluate(() => navigator.serviceWorker.ready);
  await expect.poll(() => page.evaluate(async () => Boolean(await caches.match("/")))).toBe(true);
  await context.setOffline(true);
  await page.goto("/privacy");
  await expect(page.getByRole("heading", { level: 1, name: "Privacy" })).toBeVisible();
  expect(await page.evaluate(() => document.fonts.load("20px 'Hedvig Letters Serif'").then((f) => f.length))).toBeGreaterThan(0);
  expect(await page.evaluate(async () => (await (await caches.open("dinner-shell-1")).keys()).some((r) => r.url.includes("/api/")))).toBe(false);
});

test("a cache from an older version is let go", async ({ page }) => {
  await page.goto("/privacy");
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.evaluate(async () => {
    await (await caches.open("dinner-shell-0")).put("/", new Response("old"));
    for (const r of await navigator.serviceWorker.getRegistrations()) await r.unregister();
  });
  await page.goto("/privacy");
  await expect.poll(() => page.evaluate(() => caches.keys())).toEqual(["dinner-shell-1"]);
});
