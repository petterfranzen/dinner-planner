import type { Page } from "@playwright/test";
import { expect, expectNoSidewaysScroll, expectThumbSized, memberOf, SIZES, test, WEEK } from "./kitchen";

const tonight = (page: Page, title: string) => expect(page.getByRole("heading", { level: 1 })).toContainText(title);
const together = { members: [memberOf("Kim Test", "google", true), memberOf("Alex Prov", "github")], invites: [], canLeave: true };
/** Coming back to the tab. */
const comeBack = (page: Page) => page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));

for (const size of SIZES) {
  test(`an invitation says who it is from, and nothing is joined before a yes, at ${size.width} px`, async ({ page, server }) => {
    await page.setViewportSize(size);
    await page.goto("/");
    await tonight(page, "Ugnslax med potatis");
    await page.goto("/join#good-token");
    await expect(page.getByRole("heading", { name: "Plan dinners with Alex Prov?" })).toBeVisible();
    await expect(page.getByText("signs in with GitHub")).toBeVisible();
    await expect(page.getByText("Alex Prov and Mika")).toBeVisible();
    // Out of the address, the history and what is kept for longer than this tab.
    expect(page.url()).not.toContain("good-token");
    expect(await page.evaluate(() => JSON.stringify(localStorage))).not.toContain("good-token");
    expect(server.writes.filter((w) => !w.path.endsWith("/lookup"))).toEqual([]);
    await expectThumbSized(page);
    await expectNoSidewaysScroll(page);

    await page.getByRole("button", { name: "Join the household" }).click();
    await tonight(page, "Alex gryta");
    await expect(page.getByText("You now plan together with Alex Prov and Mika.")).toBeVisible();
    expect(server.writes.at(-1)!.body).toEqual({ token: "good-token", bringRecipes: true });
    await page.getByRole("link", { name: "Recipes" }).first().click();
    await expect(page.getByText("Alex gryta").first()).toBeVisible();
    await expect(page.getByText("Linssoppa")).toHaveCount(0);
    expect(await page.evaluate(() => sessionStorage.length)).toBe(0);
  });
}

test("an invitation waits while the person signs in", async ({ page, server }) => {
  server.signedIn = false;
  await page.goto("/join#good-token");
  await expect(page.getByText("You’ve been invited")).toBeVisible();
  expect(server.writes).toEqual([]);
  server.signedIn = true;
  await page.goto("/"); // where the sign-in comes back to
  await expect(page.getByRole("heading", { name: "Plan dinners with Alex Prov?" })).toBeVisible();
  await page.getByRole("button", { name: "No, thanks" }).click();
  await tonight(page, "Ugnslax med potatis");
  await page.reload();
  await tonight(page, "Ugnslax med potatis");
  expect(server.writes.some((w) => w.path.endsWith("/join"))).toBe(false);
});

test("a used or made-up link says so, and a new one opens in the same tab", async ({ page }) => {
  await page.goto("/join#old-token");
  await expect(page.getByText("This invitation is no longer valid. Ask for a new link.")).toBeVisible();
  await page.goto("/join#good-token");
  await expect(page.getByRole("heading", { name: "Plan dinners with Alex Prov?" })).toBeVisible();
});

test("recipes there is no room for can stay behind", async ({ page, server }) => {
  server.answers["POST /api/household/join"] = { status: 409, json: { error: "No room", doesNotFit: 2 } };
  await page.goto("/join#good-token");
  await page.getByRole("button", { name: "Join the household" }).click();
  await expect(page.getByRole("alert")).toContainText("room for 2 of your recipes");
  delete server.answers["POST /api/household/join"];
  await page.getByRole("button", { name: "Join the household" }).click();
  await tonight(page, "Alex gryta");
  expect(server.writes.at(-1)!.body.bringRecipes).toBe(false);
});

test("someone who already shares a household has to leave it first", async ({ page, server }) => {
  server.household = structuredClone(together);
  await page.goto("/join#good-token");
  await expect(page.getByRole("heading", { name: "One household at a time" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Join the household" })).toHaveCount(0);
});

for (const size of SIZES) {
  test(`someone is invited from the settings, and the link can be taken back, at ${size.width} px`, async ({ page, server }) => {
    await page.setViewportSize(size);
    await page.goto("/");
    await page.getByRole("button", { name: "Settings" }).click();
    await page.getByRole("button", { name: "Invite someone" }).click();
    await expect(page.getByLabel("Send this link to one person")).toHaveValue(/^http:\/\/localhost:\d+\/join#token-1$/);
    await expect(page.getByText("It works once, for 7 days.")).toBeVisible();
    await expectThumbSized(page);
    await expectNoSidewaysScroll(page);
    await page.getByRole("button", { name: "Take back this link" }).click();
    await expect(page.getByLabel("Send this link to one person")).toHaveCount(0);
    expect(server.household.invites).toEqual([]);
  });
}

test("the settings say who shares, and nobody can take someone else out", async ({ page, server }) => {
  server.household = structuredClone(together);
  await page.goto("/");
  await page.getByRole("button", { name: "Settings" }).click();
  await expect(page.getByText("You plan together with Alex Prov.")).toBeVisible();
  await expect(page.locator(".members")).toContainText("Alex Prov GitHub");
  await expect(page.getByText("What one of you ticks or adds to the list, everyone sees.")).toBeVisible();
  await expect(page.getByText(/each phone/)).toHaveCount(0);
  await expect(page.getByRole("button", { name: /remove/i })).toHaveCount(0);
  await page.getByRole("button", { name: "Delete my account" }).click();
  await expect(page.getByRole("alert")).toContainText("stay with Alex Prov");
});

test("leaving asks first, then shows the person's own week", async ({ page, server }) => {
  server.household = structuredClone(together);
  await page.goto("/shopping");
  await expect(page.getByText("röda linser")).toBeVisible();
  await page.getByRole("button", { name: "Settings" }).click();
  await page.getByRole("button", { name: "Leave the household" }).click();
  expect(server.writes).toEqual([]);
  server.answers["POST /api/household/leave"] = { status: 409, json: { error: "No room", doesNotFit: 1 } };
  await page.getByRole("button", { name: "Leave", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText("Not everything fits.");
  delete server.answers["POST /api/household/leave"];
  await page.getByRole("button", { name: "Leave without them" }).click();
  await tonight(page, "Linssoppa");
  expect(server.writes.map((w) => w.body)).toEqual([{ leaveBehind: false }, { leaveBehind: true }]);
  await expect(page.getByText("You plan on your own again.")).toBeVisible();
});

test("without a login there is no household", async ({ page, server }) => {
  server.answers["GET /api/auth/providers"] = { json: { providers: [] } };
  await page.goto("/");
  await page.getByRole("button", { name: "Settings" }).click();
  await expect(page.getByText("No sign-in here")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Household" })).toHaveCount(0);
});

const thursday = (page: Page) => page.locator(".day").filter({ hasText: /Thursday|Thu/ }).first();

test("a dinner someone else just changed is not overwritten, but shown", async ({ page, server }) => {
  await page.goto("/");
  await expect(page.getByText("Linssoppa").first()).toBeVisible();
  server.week.find((e) => e.day_of_week === 3)!.recipe_id = 3;
  await page.getByRole("button", { name: /Linssoppa/ }).first().click();
  await page.getByRole("button", { name: "Take it off the week" }).click();
  await expect(page.getByText("Someone else changed that day just now.")).toBeVisible();
  await expect(page.getByText("Pannkakor").first()).toBeVisible();
  expect(server.week.find((e) => e.day_of_week === 3)!.recipe_id).toBe(3);
});

test("an open week follows the other's planning, but not under a day being changed", async ({ page, server }) => {
  await page.goto("/");
  await expect(page.getByText("Linssoppa").first()).toBeVisible();
  const soup = server.week.find((e) => e.day_of_week === 3)!;
  soup.recipe_id = 3;
  await page.clock.runFor(21_000);
  await expect(thursday(page)).toContainText("Pannkakor");

  await thursday(page).getByRole("button", { name: /Pannkakor/ }).click();
  soup.recipe_id = 2;
  await page.clock.runFor(41_000);
  await expect(page.getByRole("dialog")).toContainText("Pannkakor");
  await page.getByRole("button", { name: "Take it off the week" }).click();
  await expect(page.getByText("Someone else changed that day just now.")).toBeVisible();
  expect(soup.recipe_id).toBe(2);
});

test("undo leaves alone what someone else did after", async ({ page, server }) => {
  await page.goto("/");
  await page.getByRole("button", { name: /Linssoppa/ }).first().click();
  await page.getByRole("button", { name: "Take it off the week" }).click();
  await expect(page.getByRole("button", { name: "Undo" })).toBeVisible();
  server.week.push({ day_of_week: 3, meal_type: "dinner", recipe_id: 3, servings_override: null, note: null });
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(page.getByText("Someone else changed that day just now.")).toBeVisible();
  expect(server.week.filter((e) => e.day_of_week === 3).map((e) => e.recipe_id)).toEqual([3]);
});

test("quick taps by one person are not two people", async ({ page, server }) => {
  server.delay = 150;
  await page.goto("/");
  await page.getByRole("button", { name: /Linssoppa/ }).first().click();
  const more = page.getByRole("dialog").getByRole("button", { name: /more|one more/i }).first();
  await more.click();
  await more.click();
  await expect.poll(() => server.writes.length).toBe(2);
  await page.waitForTimeout(400);
  await expect(page.getByText("Someone else changed")).toHaveCount(0);
});

for (const day of [2, 3]) {
  test(`a move that meets someone else's change of day ${day} moves nothing, and shows how it is`, async ({ page, server }) => {
    await page.goto("/");
    await page.getByRole("button", { name: /Linssoppa/ }).first().click();
    const on = (d: number) => server.week.filter((e) => e.day_of_week === d).map((e) => e.recipe_id);
    const before = { 2: on(2), 3: on(3) };
    server.week = [...server.week.filter((e) => e.day_of_week !== day), { day_of_week: day, meal_type: "dinner", recipe_id: 3, servings_override: null, note: null }];
    await page.getByRole("dialog").getByRole("button", { name: /Wed/ }).click();
    await expect(page.getByText("Someone else changed that day just now.")).toBeVisible();
    await expect(page.getByText("Pannkakor").first()).toBeVisible();
    expect({ 2: on(2), 3: on(3) }).toEqual({ ...before, [day]: [3] });
  });
}

test("undoing a move leaves alone what someone else did after", async ({ page, server }) => {
  await page.goto("/");
  await page.getByRole("button", { name: /Linssoppa/ }).first().click();
  await page.getByRole("dialog").getByRole("button", { name: /Wed/ }).click();
  await expect(page.getByRole("button", { name: "Undo" })).toBeVisible();
  const on = (d: number) => server.week.filter((e) => e.day_of_week === d).map((e) => e.recipe_id);
  await expect.poll(() => [on(2), on(3)]).toEqual([[2], [1]]);
  server.week.find((e) => e.day_of_week === 3)!.recipe_id = 3;
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(page.getByText("Someone else changed that day just now.")).toBeVisible();
  expect([on(2), on(3)]).toEqual([[2], [3]]);
});

test("a waiting invitation does not outlive signing out", async ({ page, server }) => {
  await page.goto("/join#good-token");
  await expect(page.getByRole("heading", { name: "Plan dinners with Alex Prov?" })).toBeVisible();
  await page.goto("/recipes");
  await page.getByRole("button", { name: "Settings" }).click();
  server.answers["POST /api/auth/logout"] = { json: {} };
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page.getByRole("link", { name: /Google/ })).toBeVisible();
  await expect(page.getByText("You’ve been invited")).toHaveCount(0);
  expect(await page.evaluate(() => sessionStorage.length)).toBe(0);
  await page.goto("/");
  await tonight(page, "Ugnslax med potatis");
});

test("a recipe someone else saved meanwhile is shown before it is replaced", async ({ page, server }) => {
  await page.goto("/recipes/2/edit");
  await page.getByLabel("Name of the dish").fill("Linssoppa med spenat");
  Object.assign(server.recipes[1], { servings: 6 });
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByRole("alert")).toContainText("Someone changed this recipe while you had it open.");
  await expect(page.getByText("This recipe was changed somewhere else")).toBeVisible();
  expect(server.recipes[1].title).toBe("Linssoppa");
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByRole("heading", { name: "Linssoppa med spenat" })).toBeVisible();
  expect(server.recipes[1].title).toBe("Linssoppa med spenat");
});

test("a recipe someone else just changed is not deleted unseen", async ({ page, server }) => {
  await page.goto("/recipes/2");
  await expect(page.getByRole("heading", { name: "Linssoppa" })).toBeVisible();
  server.recipes[1].title = "Linssoppa med kokos";
  await page.getByRole("button", { name: "More", exact: true }).click();
  await page.getByRole("button", { name: /Delete/ }).click();
  await page.getByRole("button", { name: "Delete it" }).click();
  await expect(page.getByRole("heading", { name: "Linssoppa med kokos" })).toBeVisible();
  expect(server.recipes).toHaveLength(3);
});

test("what someone else did shows when the person comes back to the page", async ({ page, server }) => {
  await page.goto("/recipes");
  await expect(page.getByText("Pannkakor").first()).toBeVisible();
  server.recipes[2].title = "Plättar";
  await comeBack(page);
  await expect(page.getByText("Plättar").first()).toBeVisible();
});

test("ideas go in on the days that are still free, and it says which", async ({ page, server }) => {
  // The server here keeps one set of days for every week.
  server.week = server.week.filter((e) => e.day_of_week > 2);
  await page.goto("/");
  await page.getByRole("button", { name: "Next week" }).click();
  await page.getByRole("button", { name: "Give me ideas" }).click();
  await expect(page.locator(".ideas li")).toHaveCount(3);
  server.answers["PUT /api/meal-plan/2026-11-09/1/dinner"] = { status: 409, json: { error: "Someone changed this day while you had it open.", current: null } };
  await page.getByRole("button", { name: "Put these 3 in the week" }).click();
  await expect(page.getByText("Saved for Monday and Wednesday. Not for Tuesday: someone else changed that just now.")).toBeVisible();
  expect(server.writes.map((w) => w.path.split("/")[4])).toEqual(["0", "1", "2"]);
  await page.getByRole("button", { name: "Undo" }).click();
  await expect.poll(() => server.writes.slice(3).map((w) => `${w.method} ${w.path.split("/")[4]}`)).toEqual(["DELETE 0", "DELETE 2"]);
});

test("planning a recipe someone just deleted says so", async ({ page, server }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Next week" }).click();
  await page.getByRole("button", { name: "Give me ideas" }).click();
  await expect(page.locator(".ideas li")).toHaveCount(3);
  const gone = { status: 400, json: { error: "recipeId does not exist", gone: true } };
  for (const day of [0, 1, 2]) server.answers[`PUT /api/meal-plan/2026-11-09/${day}/dinner`] = gone;
  await page.getByRole("button", { name: "Put these 3 in the week" }).click();
  await expect(page.getByText("That recipe is gone. It may have been deleted on another device.")).toBeVisible();
});
