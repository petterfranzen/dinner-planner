import { expect, NOW, serve, test, WEEK } from "./kitchen";

/** Pages that stay open: past a sign-out, past Sunday, past the oven timer. */

const kept = "Object.keys(localStorage).filter((key) => key.startsWith('dinner:') && key !== 'dinner:theme')";

test("signing out leaves nothing, not even from answers still on their way", async ({ page, server }) => {
  await page.goto("/");
  await expect(page.locator(".to-shop")).toBeVisible();
  server.delay = 700;
  await page.reload();
  await page.getByRole("button", { name: "Settings" }).click();
  server.answers["POST /api/auth/logout"] = { json: {} };
  const late = page.waitForResponse(/shopping-list\?/);
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page.getByRole("link", { name: /Google/ })).toBeVisible();
  await late;
  await page.waitForTimeout(1000);
  expect(await page.evaluate(kept)).toEqual([]);
});

test("a tab follows when another tab signs in as someone else", async ({ page, server, context }) => {
  await page.goto("/recipes/1");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Ugnslax med potatis");

  const next = await context.newPage();
  await next.clock.install({ time: NOW });
  const theirs = await serve(next);
  await next.goto("/");
  await expect(next.locator(".to-shop")).toBeVisible();
  theirs.answers["POST /api/auth/logout"] = { json: {} };
  await next.getByRole("button", { name: "Settings" }).click();
  // The cookie is one for both tabs.
  server.signedIn = theirs.signedIn = false;
  await next.getByRole("button", { name: "Sign out" }).click();
  await expect(page.getByRole("link", { name: /Google/ })).toBeVisible();

  for (const s of [server, theirs]) {
    s.signedIn = true;
    s.user = { id: 2, provider: "github", displayName: "Alex Test" };
    s.recipes = s.recipes.filter((r) => r.id === 3);
    s.week = [];
  }
  await next.goto("/");
  await expect(next.getByRole("heading", { name: "This week" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "This week" })).toBeVisible();
  expect(new URL(page.url()).pathname).toBe("/");
  await page.getByRole("link", { name: "Recipes", exact: true }).click();
  await expect(page.getByText("Pannkakor")).toBeVisible();
  await expect(page.getByText("Linssoppa")).toHaveCount(0);
  expect(await page.evaluate("Object.keys(localStorage).filter((key) => key.startsWith('dinner:u1:'))")).toEqual([]);
});

test("nothing is saved for someone who is no longer signed in", async ({ page, server }) => {
  await page.goto("/");
  await expect(page.locator(".to-shop")).toBeVisible();
  await page.locator('.day[data-day="3"]').getByRole("button").first().click();
  // As another tab writes it, in the moment before this one has heard.
  await page.evaluate(() => localStorage.setItem("dinner:last-user", JSON.stringify({ providers: [{ id: "google", name: "Google" }], user: { id: 2 } })));
  server.user = { id: 2, provider: "google", displayName: "Alex Test" };
  await page.getByRole("button", { name: "Take it off the week" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.waitForTimeout(300);
  expect(server.writes).toEqual([]);
});

test("on Monday morning a page left open is about the new week", async ({ page }) => {
  await page.clock.setFixedTime(new Date("2026-11-08T21:00:00"));
  await page.goto("/");
  await expect(page.getByText("2 – 8 Nov")).toBeVisible();
  await page.clock.setFixedTime(new Date("2026-11-09T07:00:00"));
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange", { bubbles: true })));
  await expect(page.getByText("9 – 15 Nov")).toBeVisible();
  await expect(page.getByRole("heading", { name: "This week" })).toBeVisible();

  // A week someone went looking for stays.
  await page.getByRole("button", { name: "Previous week" }).click();
  await page.clock.setFixedTime(new Date("2026-11-16T07:00:00"));
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange", { bubbles: true })));
  await expect(page.getByText("2 – 8 Nov")).toBeVisible();
});

test("the shopping list moves on to the new week too", async ({ page }) => {
  await page.clock.setFixedTime(new Date("2026-11-08T21:00:00"));
  await page.goto("/");
  await page.locator(".to-shop").click();
  await expect(page.getByText("2 – 8 Nov")).toBeVisible();
  await page.clock.setFixedTime(new Date("2026-11-09T07:00:00"));
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(page.getByText("9 – 15 Nov")).toBeVisible();
  await page.reload();
  await expect(page.getByRole("button", { name: "This week" })).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByText("9 – 15 Nov")).toBeVisible();
});

test("a timer goes on outside cooking mode, and through a reload", async ({ page }) => {
  await page.goto("/recipes/1");
  await page.getByRole("link", { name: "Start cooking" }).click();
  await page.getByRole("button", { name: "Next" }).click();
  await page.getByRole("button", { name: /^Start 12/ }).click();
  await page.reload();
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Step 2 of 2");
  await expect(page.locator(".cook-timers")).toContainText(/1[12]:\d\d/);
  await expect(page.getByRole("button", { name: /^Start 12/ })).toHaveCount(0);

  await page.getByRole("button", { name: "Stop cooking" }).click();
  const timers = page.getByRole("list", { name: "Timers" });
  await expect(timers).toContainText("Ugnslax med potatis");
  await page.getByRole("link", { name: "Shopping", exact: true }).click();
  await page.clock.fastForward("12:10");
  await expect(timers).toContainText("Time’s up");
  await timers.getByRole("link").click();
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Step 2 of 2");
  await page.getByRole("button", { name: "Stop the timer for step 2" }).click();
  await page.goto("/");
  await expect(page.locator(".to-shop")).toBeVisible();
  await expect(timers).toHaveCount(0);
});

test("a ticked thing comes back when the plan wants more of it", async ({ page, server }) => {
  await page.goto("/shopping");
  const salmon = page.getByRole("checkbox", { name: /^Laxfilé/ });
  await salmon.click();
  await expect(salmon).toBeChecked();

  server.week.push({ ...server.week[0], day_of_week: 5 });
  await page.reload();
  await expect(salmon).toContainText("1.2 kg");
  await expect(salmon).not.toBeChecked();
  await expect(salmon).toContainText("600 g already in the basket");
  await salmon.click();
  await expect(salmon).toBeChecked();

  // Less than was bought is still bought.
  server.week.pop();
  await page.reload();
  await expect(salmon).toContainText("600 g");
  await expect(salmon).toBeChecked();
});

test("ticks from before amounts were kept still count", async ({ page }) => {
  await page.addInitScript((week) => localStorage.setItem(`dinner:u1:ticked:${week}`, '["laxfilé"]'), WEEK);
  await page.goto("/shopping");
  await expect(page.getByRole("checkbox", { name: /^Laxfilé/ })).toBeChecked();
});

test("a list the server can't give says so and can be tried again", async ({ page, server }) => {
  server.answers["GET /api/shopping-list"] = { status: 500, json: { error: "No" } };
  await page.goto("/shopping");
  await expect(page.getByRole("alert")).toContainText("couldn’t be loaded");
  delete server.answers["GET /api/shopping-list"];
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByRole("checkbox", { name: /^Potatis/ })).toBeVisible();
});

test("a swap that never reached the server is not shown as done", async ({ page, server, context }) => {
  await page.goto("/");
  await expect(page.locator(".to-shop")).toBeVisible();
  await page.locator('.day[data-day="3"]').getByRole("button").first().click();
  await context.setOffline(true);
  await page.route("**/api/meal-plan/**", (route) => route.abort());
  await page.getByRole("dialog").getByRole("button", { name: "Friday, Mormor" }).click();
  await expect(page.getByText("That wasn’t saved.")).toBeVisible();
  await expect(page.locator('.day[data-day="3"]')).toContainText("Linssoppa");
  expect(server.writes).toEqual([]);
});

test("cooking double is undone for both days", async ({ page, server }) => {
  await page.goto("/");
  await expect(page.locator(".to-shop")).toBeVisible();
  await page.locator('.day[data-day="3"]').getByRole("button").first().click();
  await page.getByRole("button", { name: "Cook double" }).click();
  await page.getByRole("button", { name: "Cook double, leftovers on Friday" }).click();
  await expect(page.locator('.day[data-day="4"]')).toContainText("Leftovers");
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(page.locator('.day[data-day="4"]')).toContainText("Mormor");
  await expect.poll(() => server.week.find((e) => e.day_of_week === 3)?.servings_override).toBe(null);
});
