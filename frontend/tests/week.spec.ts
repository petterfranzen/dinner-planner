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
  await expect(page.getByRole("status").filter({ hasText: "wasn’t saved" })).toBeVisible();
});

test("a new kitchen starts with recipes picked and added in one go", async ({ page, server }) => {
  server.recipes = [];
  server.week = [];
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Welcome, Kim" })).toBeVisible();
  expect(server.writes).toEqual([]); // nothing is put there for them
  await expect(page.getByRole("button", { name: "Skip to the week" })).toBeVisible();
  await page.getByRole("button", { name: /^Swedish beef stew/ }).click();
  await page.getByRole("button", { name: "Further away" }).click();
  await page.getByRole("button", { name: /^Falafel/ }).click();
  expect(server.writes).toEqual([]); // picked is not added yet
  await page.getByRole("button", { name: "Add 2 recipes" }).click();
  await page.getByRole("button", { name: "Plan my week with 2 recipes" }).click();
  await expect(page.getByRole("heading", { name: "This week" })).toBeVisible();
  expect(server.recipes.map((r) => r.title)).toEqual(["Swedish beef stew", "Falafel in pitta bread"]);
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

test("breakfasts and lunches planned before stay until they are taken away", async ({ page, server }) => {
  const meal = (day: number, meal_type: string, recipe_id: number | null, note: string | null) => ({ day_of_week: day, meal_type, recipe_id, servings_override: null, note });
  server.week.push(meal(2, "lunch", 2, null), meal(5, "breakfast", null, "Gröt"));
  await page.goto("/");
  await expect(page.locator(".tonight")).toContainText("Lunch: Linssoppa");
  await expect(page.locator('.days [data-day="5"]')).toContainText("Breakfast: Gröt"); // also on a day without a dinner
  await page.getByRole("button", { name: "Remove Saturday’s breakfast, Gröt" }).click();
  await expect(page.getByText("Breakfast: Gröt")).toHaveCount(0);
  expect(server.writes).toEqual([{ method: "DELETE", path: `/api/meal-plan/${WEEK}/5/breakfast`, body: null }]);
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(page.locator('.days [data-day="5"]')).toContainText("Breakfast: Gröt");
});

test("a swap is one request, and one that fails changes nothing", async ({ page, server }) => {
  const swap = async () => {
    await page.getByRole("button", { name: /^Thursday: Linssoppa/ }).click();
    await page.getByRole("group", { name: "Move or swap with" }).getByRole("button", { name: /Wed/ }).click();
  };
  await page.goto("/");
  server.answers["POST /api/meal-plan/move"] = { status: 503, json: { error: "Busy" } };
  await swap();
  await expect(page.getByRole("status").filter({ hasText: "wasn’t saved" })).toBeVisible();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Ugnslax med potatis");
  delete server.answers["POST /api/meal-plan/move"];
  server.writes.length = 0;
  await page.reload();
  await swap();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Linssoppa");
  await expect.poll(() => server.week.find((e) => e.day_of_week === 3)?.recipe_id).toBe(1);
  expect(server.writes).toEqual([{ method: "POST", path: "/api/meal-plan/move", body: { week: WEEK, fromDay: 3, fromMealType: "dinner", fromVersion: expect.any(String), toDay: 2, toMealType: "dinner", toVersion: expect.any(String) } }]);
});

test("a week that isn't loaded offers nothing to change, and can be tried again", async ({ page, server }) => {
  server.answers["GET /api/meal-plan"] = { status: 503, json: { error: "Busy" } };
  await page.goto("/");
  await expect(page.getByRole("alert")).toContainText("The week couldn’t be loaded");
  await expect(page.getByRole("button", { name: /Choose|Give me ideas/ })).toHaveCount(0);
  delete server.answers["GET /api/meal-plan"];
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Ugnslax med potatis");
});

test("the first visit can be left without choosing, and never hides a planned week", async ({ page, server }) => {
  server.recipes = [];
  server.week = [];
  await page.goto("/");
  await page.getByRole("button", { name: "Skip to the week" }).click();
  await expect(page.getByRole("heading", { name: "This week" })).toBeVisible();
  await page.evaluate(() => localStorage.clear());
  server.week = [{ day_of_week: 3, meal_type: "dinner", recipe_id: null, servings_override: null, note: "Soup from the freezer" }];
  await page.goto("/");
  await expect(page.getByRole("button", { name: /^Thursday: Soup from the freezer/ })).toBeVisible();
});

test("an ended session leads to sign-in, and what was being written is still there after", async ({ page, server }) => {
  await page.goto("/add/check");
  await page.getByLabel("Name of the dish").fill("Gröt");
  await page.getByLabel(/^Ingredients/).fill("2 dl havregryn");
  server.signedIn = false;
  server.answers["POST /api/recipes"] = { status: 401, json: { error: "Sign in" } };
  await page.getByRole("button", { name: "Save recipe" }).click();
  await expect(page.getByRole("link", { name: "Continue with Google" })).toBeVisible();
  server.signedIn = true;
  delete server.answers["POST /api/recipes"];
  await page.goto("/add/check");
  await expect(page.getByLabel("Name of the dish")).toHaveValue("Gröt");
});

test("signing out takes everything off this device", async ({ page, server }) => {
  await page.goto("/shopping");
  await page.getByRole("checkbox", { name: /^Potatis/ }).click();
  await page.getByRole("button", { name: "Settings" }).click();
  server.answers["POST /api/auth/logout"] = { json: { ok: true } };
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page.getByRole("link", { name: "Continue with Google" })).toBeVisible();
  expect(await page.evaluate(() => Object.keys(localStorage).filter((key) => key !== "dinner:theme"))).toEqual([]);
});

test("the week works from the keyboard", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await page.keyboard.press("Tab");
  await expect(page.getByRole("link", { name: "Skip to content" })).toBeFocused();
  const friday = page.getByRole("button", { name: /^Friday: Mormor/ });
  await friday.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("dialog", { name: /^Friday/ })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(friday).toBeFocused();
  await page.getByRole("link", { name: "Recipes", exact: true }).press("Enter");
  await expect(page).toHaveTitle("Recipes · Dinner planner");
  await expect(page.locator("#main")).toBeFocused();
});

test.describe("less motion", () => {
  test.use({ reducedMotion: "reduce" });
  test("nothing drifts for those who ask", async ({ page }) => {
    await page.goto("/");
    await expect(page.locator(".loose img").first()).toBeAttached();
    expect(await page.evaluate(() => document.getAnimations().filter((a) => a.playState === "running").length)).toBe(0);
  });
});

test("a day's title button is a thumb high on a phone", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  const button = page.getByRole("button", { name: /^Friday: Mormor/ });
  await button.scrollIntoViewIfNeeded();
  const box = (await button.boundingBox())!;
  expect(box.height).toBeGreaterThanOrEqual(44);
});

test("the add screen's paste box keeps its text across a tab switch", async ({ page }) => {
  await page.goto("/add");
  await page.locator("#paste").fill("Pannkakor\n3 dl mjöl\n6 dl mjölk");
  await page.goto("/recipes");
  await page.goto("/add");
  await expect(page.locator("#paste")).toHaveValue("Pannkakor\n3 dl mjöl\n6 dl mjölk");
});

test("a week held at 503 is asked again by itself, then offered Try again", async ({ page, server }) => {
  server.answers["GET /api/meal-plan"] = { status: 503, headers: { "Retry-After": "3" }, json: { error: "Busy" } };
  await page.goto("/");
  await expect(page.getByRole("alert")).toContainText("The week couldn’t be loaded");
  await expect(page.getByRole("button", { name: "Try again" })).toHaveCount(0);
  // The server is answering again by the time the app asks on its own.
  delete server.answers["GET /api/meal-plan"];
  await page.clock.fastForward(3000);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Ugnslax med potatis");
});

test("a week still busy after its own retry offers Try again", async ({ page, server }) => {
  server.answers["GET /api/meal-plan"] = { status: 503, headers: { "Retry-After": "2" }, json: { error: "Busy" } };
  await page.goto("/");
  await expect(page.getByRole("alert")).toContainText("The week couldn’t be loaded");
  await expect(page.getByRole("button", { name: "Try again" })).toHaveCount(0);
  await page.clock.fastForward(2000);
  await expect(page.getByRole("button", { name: "Try again" })).toBeVisible();
});

test("a wait that is dropped does not keep Try again hidden", async ({ page, server }) => {
  server.answers["GET /api/meal-plan"] = { status: 503, headers: { "Retry-After": "9" }, json: { error: "Busy" } };
  await page.goto("/");
  await expect(page.getByRole("alert")).toContainText("The week couldn’t be loaded");
  await expect(page.getByRole("button", { name: "Try again" })).toHaveCount(0);
  // Another week fails at once, with no wait to sit out.
  server.answers["GET /api/meal-plan"] = { status: 500, json: { error: "No" } };
  await page.getByRole("button", { name: "Next week" }).click();
  await expect(page.getByRole("button", { name: "Try again" })).toBeVisible();
});

test("a dinner planned for more people opens its recipe for that many, and keeps it", async ({ page, server }) => {
  const tonight = server.week.find((e) => e.recipe_id === 1)!;
  tonight.servings_override = 8;
  await page.goto("/");
  const people = page.getByRole("group", { name: "Servings" }).locator("strong");
  await page.locator(".tonight-art a").click();
  await expect(people).toHaveText("8");
  await page.getByRole("button", { name: "More servings" }).click();
  await expect(people).toHaveText("9");
  await page.getByRole("link", { name: "Start cooking" }).click();
  await expect(page).toHaveURL(/cook\?for=9\b/);
  await page.goBack();
  await expect(people).toHaveText("9");
  await page.goBack();
  await page.locator(".tonight").getByRole("button", { name: "Change" }).click();
  await page.getByRole("dialog").getByRole("link", { name: "Open recipe" }).click();
  await expect(people).toHaveText("8");
});

test("taking a dinner off takes its leftovers along, and undo brings both back", async ({ page, server }) => {
  server.week = [
    { day_of_week: 2, meal_type: "dinner", recipe_id: 2, servings_override: null, note: null },
    { day_of_week: 3, meal_type: "dinner", recipe_id: null, servings_override: null, note: "Leftovers: Linssoppa" },
    { day_of_week: 4, meal_type: "dinner", recipe_id: null, servings_override: null, note: "Leftovers" },
  ];
  await page.goto("/");
  await page.getByRole("button", { name: /Wednesday: Linssoppa/ }).first().click();
  await page.getByRole("button", { name: "Take it off the week" }).click();
  await expect(page.getByText("Wednesday and Thursday are free again: the leftovers went too.")).toBeVisible();
  expect(server.week.map((e) => e.day_of_week)).toEqual([4]);
  await page.getByRole("button", { name: "Undo" }).click();
  await expect.poll(() => server.week.map((e) => e.day_of_week).sort()).toEqual([2, 3, 4]);
});

for (const changed of ["one of its leftover days", "the dinner itself"])
  test(`taking a dinner off when someone else changed ${changed}`, async ({ page, server }) => {
    server.week = [
      { day_of_week: 2, meal_type: "dinner", recipe_id: 2, servings_override: null, note: null },
      { day_of_week: 3, meal_type: "dinner", recipe_id: null, servings_override: null, note: "Leftovers: Linssoppa" },
      { day_of_week: 4, meal_type: "dinner", recipe_id: null, servings_override: null, note: "Leftovers: Linssoppa" },
    ];
    await page.goto("/");
    await page.getByRole("button", { name: /Wednesday: Linssoppa/ }).first().click();
    const itself = changed === "the dinner itself";
    server.answers[`DELETE ${PUT(itself ? 2 : 3)}`] = { status: 409, json: { error: "Someone changed this day while you had it open.", current: null } };
    await page.getByRole("button", { name: "Take it off the week" }).click();
    if (itself) {
      await expect(page.getByText(/^Someone else/)).toBeVisible();
      expect(server.week.map((e) => e.day_of_week)).toEqual([2, 3, 4]);
      return;
    }
    await expect(page.getByText("Saved for Wednesday and Friday. Not for Thursday: someone else changed that.")).toBeVisible();
    expect(server.week.map((e) => e.day_of_week)).toEqual([3]);
    await page.getByRole("button", { name: "Undo" }).click();
    await expect.poll(() => server.week.map((e) => e.day_of_week).sort()).toEqual([2, 3, 4]);
  });

test("leftovers stay when the dish is cooked another day before them", async ({ page, server }) => {
  server.week = [
    { day_of_week: 1, meal_type: "dinner", recipe_id: 2, servings_override: null, note: null },
    { day_of_week: 2, meal_type: "dinner", recipe_id: 2, servings_override: null, note: null },
    { day_of_week: 3, meal_type: "dinner", recipe_id: null, servings_override: null, note: "Leftovers: Linssoppa" },
  ];
  await page.goto("/");
  await page.getByRole("button", { name: /Wednesday: Linssoppa/ }).first().click();
  await page.getByRole("button", { name: "Take it off the week" }).click();
  await expect(page.getByText("Wednesday is free again.")).toBeVisible();
  expect(server.week.map((e) => e.day_of_week)).toEqual([1, 3]);
});

test("a search is still there after Back from a recipe", async ({ page }) => {
  await page.goto("/recipes");
  await page.getByRole("searchbox").fill("lins");
  await page.getByRole("link", { name: /Linssoppa/ }).first().click();
  await expect(page.getByRole("heading", { name: "Linssoppa" })).toBeVisible();
  await page.goBack();
  await expect(page.getByRole("searchbox")).toHaveValue("lins");
  await expect(page.getByRole("link", { name: /Pannkakor/ })).toHaveCount(0);
});

test("a made-up number of people in the address is not used", async ({ page }) => {
  for (const people of ["1e9", "Infinity", "2.5", "1000"]) {
    await page.goto(`/recipes/1?for=${people}`);
    await expect(page.locator(".stepper")).toContainText("4");
    await expect(page.locator(".stepper")).not.toContainText(people);
  }
});

const on = (day: number, recipe: number | null, servings: number | null = null, note: string | null = null) => ({ day_of_week: day, meal_type: "dinner", recipe_id: recipe, servings_override: servings, note });
const doubled = () => [on(3, 2, 4), on(4, null, null, "Leftovers: Linssoppa")];
const servingsOn = (server: { week: { day_of_week: number; servings_override: number | null }[] }, day: number) => server.week.find((e) => e.day_of_week === day)?.servings_override;

for (const how of ["cleared", "replaced"])
  test(`a dinner cooked double can go back when its leftovers day is ${how}, with one undo for all of it`, async ({ page, server }) => {
    // Straight from the server, as when the other one in the household planned it.
    server.week = doubled();
    await page.goto("/");
    await page.getByRole("button", { name: /Friday: Linssoppa/ }).first().click();
    if (how === "cleared") await page.getByRole("button", { name: "Take it off the week" }).click();
    else {
      await page.getByRole("button", { name: "Choose something else" }).click();
      await page.getByRole("dialog").getByRole("button", { name: /Pannkakor/ }).click();
    }
    await expect(page.locator(".toast")).toContainText("Linssoppa on Thursday is still for 4.");
    // Only offered: someone may have set it by hand.
    expect(servingsOn(server, 3)).toBe(4);
    await page.getByRole("button", { name: "Cook for 2" }).click();
    await expect(page.getByText("Cooking for 2 on Thursday.")).toBeVisible();
    expect(servingsOn(server, 3)).toBe(null);
    await page.getByRole("button", { name: "Undo" }).click();
    await expect.poll(() => server.week.map((e) => [e.day_of_week, e.recipe_id, e.servings_override, e.note]).sort()).toEqual([[3, 2, 4, null], [4, null, null, "Leftovers: Linssoppa"]]);
  });

test("the offer to cook less leaves a number changed by someone else meanwhile", async ({ page, server }) => {
  server.week = doubled();
  await page.goto("/");
  await page.getByRole("button", { name: /Friday: Linssoppa/ }).first().click();
  await page.getByRole("button", { name: "Take it off the week" }).click();
  await expect(page.getByRole("button", { name: "Cook for 2" })).toBeVisible();
  server.week = [on(3, 2, 6)];
  await page.getByRole("button", { name: "Cook for 2" }).click();
  await expect(page.getByText(/^Someone else/)).toBeVisible();
  expect(servingsOn(server, 3)).toBe(6);
});

test("the offer to cook less is taken back when the leftovers have been planned again", async ({ page, server }) => {
  server.week = doubled();
  await page.goto("/");
  await page.getByRole("button", { name: /Friday: Linssoppa/ }).first().click();
  await page.getByRole("button", { name: "Take it off the week" }).click();
  await expect(page.getByRole("button", { name: "Cook for 2" })).toBeVisible();
  server.week = [on(3, 2, 4), on(5, null, null, "Leftovers: Linssoppa")];
  await page.getByRole("button", { name: "Cook for 2" }).click();
  await expect(page.locator(".toast")).toHaveText("Leftovers of Linssoppa have been planned again, so Thursday is still for 4.");
  expect(servingsOn(server, 3)).toBe(4);
  // And the week shows them.
  await expect(page.getByRole("button", { name: /Saturday: Linssoppa/ }).first()).toBeVisible();
});

for (const [why, week] of Object.entries({
  "more leftovers of it are planned": [on(2, 2, 4), on(4, null, null, "Leftovers: Linssoppa"), on(5, null, null, "Leftovers: Linssoppa")],
  "it was cooked yesterday": [on(1, 2, 4), on(4, null, null, "Leftovers: Linssoppa")],
  "it has its usual number": [on(3, 2), on(4, null, null, "Leftovers: Linssoppa")],
  "its usual number was set by hand": [on(3, 2, 2), on(4, null, null, "Leftovers: Linssoppa")],
  "the number is odd": [on(3, 2, 5), on(4, null, null, "Leftovers: Linssoppa")],
}))
  test(`no offer to cook less when ${why}`, async ({ page, server }) => {
    server.week = week;
    await page.goto("/");
    await page.getByRole("button", { name: /Friday: Linssoppa/ }).first().click();
    await page.getByRole("button", { name: "Take it off the week" }).click();
    await expect(page.getByText("Friday is free again.")).toBeVisible();
    await expect(page.getByRole("button", { name: /^Cook for/ })).toHaveCount(0);
  });

const daySheet = async (page: Page, day: number) => {
  await page.goto("/");
  await expect(page.locator(".to-shop")).toBeVisible();
  await page.locator(`.day[data-day="${day}"]`).getByRole("button").first().click();
};

test("cooking double asks which day has the leftovers, with the next one chosen", async ({ page, server }) => {
  server.week = [on(3, 2), on(4, null, null, "Mormor")];
  await daySheet(page, 3);
  const sheet = page.getByRole("dialog");
  await sheet.getByRole("button", { name: "Cook double" }).click();
  const days = sheet.getByRole("group", { name: "Which day has the leftovers?" });
  await expect(days.locator("[aria-pressed]")).toHaveText(["Fri", "Sat", "Sun"]);
  await expect(days.locator('[aria-pressed="true"]')).toHaveText("Fri");
  await expect(days).toContainText("Instead of Mormor");
  expect(server.writes).toEqual([]);
  await days.getByRole("button", { name: /^Sunday/ }).click();
  await expect(days).not.toContainText("Instead of");
  await days.getByRole("button", { name: "Cook double, leftovers on Sunday" }).click();
  await expect(page.locator(".toast")).toContainText("Cooking for 4 on Thursday. Sunday has leftovers.");
  const plan = () => server.week.map((e) => [e.day_of_week, e.servings_override, e.note]).sort();
  expect(plan()).toEqual([[3, 4, null], [4, null, "Mormor"], [6, null, "Leftovers: Linssoppa"]]);
  await page.getByRole("button", { name: "Undo" }).click();
  await expect.poll(plan).toEqual([[3, null, null], [4, null, "Mormor"]]);
});

test("leftovers are not planned for a day that has been, and one day left needs no choice", async ({ page, server }) => {
  server.week = [on(0, 2), on(5, 3), on(6, 1)]; // it is Wednesday
  await daySheet(page, 0);
  await page.getByRole("button", { name: "Cook double" }).click();
  await expect(page.locator(".again [aria-pressed]")).toHaveText(["Wed", "Thu", "Fri", "Sat", "Sun"]);
  await daySheet(page, 6);
  await expect(page.getByRole("button", { name: "Take it off the week" })).toBeVisible();
  await expect(page.getByRole("button", { name: /^Cook double/ })).toHaveCount(0);
  await daySheet(page, 5);
  await page.getByRole("button", { name: /^Cook double, leftovers on Sunday/ }).click();
  await expect(page.locator(".toast")).toContainText("Sunday has leftovers.");
});

test("one more day of leftovers cooks for one more day, not for twice as many again", async ({ page, server }) => {
  server.week = [on(3, 2, 4), on(4, null, null, "Leftovers: Linssoppa")];
  await daySheet(page, 3);
  await expect(page.getByRole("button", { name: "Cook double" })).toHaveCount(0);
  await page.getByRole("button", { name: "One more day of leftovers" }).click();
  // Friday has them already.
  await expect(page.locator(".again [aria-pressed]")).toHaveText(["Sat", "Sun"]);
  await page.getByRole("button", { name: "Cook for 6, leftovers on Saturday too" }).click();
  await expect(page.locator(".toast")).toContainText("Cooking for 6 on Thursday. Saturday has leftovers.");
  expect(servingsOn(server, 3)).toBe(6);

  // And back again, a day at a time.
  for (const [day, servings] of [["Saturday", 4], ["Friday", 2]] as const) {
    await page.getByRole("button", { name: new RegExp(`${day}: Linssoppa`) }).first().click();
    await page.getByRole("button", { name: "Take it off the week" }).click();
    await page.getByRole("button", { name: `Cook for ${servings}` }).click();
    await expect(page.locator(".toast")).toContainText(`Cooking for ${servings} on Thursday.`);
  }
  expect(servingsOn(server, 3)).toBe(null);
});

const clearSunday = async (page: Page) => {
  await daySheet(page, 6);
  await page.getByRole("button", { name: "Take it off the week" }).click();
  await expect(page.locator(".toast")).toContainText("Sunday is free again.");
};

test("the same dish cooked twice: no offer to cook less when it could be for either", async ({ page, server }) => {
  server.week = [on(2, 2, 4), on(4, 2, 4), on(6, null, null, "Leftovers: Linssoppa")];
  await clearSunday(page);
  await expect(page.getByRole("button", { name: /^Cook for/ })).toHaveCount(0);
});

test("the same dish cooked twice: the offer is for the one that nothing eats now", async ({ page, server }) => {
  server.week = [on(2, 2, 4), on(3, null, null, "Leftovers: Linssoppa"), on(4, 2, 4), on(6, null, null, "Leftovers: Linssoppa")];
  await clearSunday(page);
  await expect(page.locator(".toast")).toContainText("Linssoppa on Friday is still for 4.");
  // And for the one that was doubled, though the other is nearer.
  server.week = [on(2, 2, 4), on(4, 2), on(6, null, null, "Leftovers: Linssoppa")];
  await clearSunday(page);
  await expect(page.locator(".toast")).toContainText("Linssoppa on Wednesday is still for 4.");
});

test("goods left from a dinner taken off are not a list where everything is bought", async ({ page, server }) => {
  server.shop.ticks = ["kokosmjölk"];
  server.shop.about = { kokosmjölk: { name: "kokosmjölk", dishes: [{ id: 2, title: "Linssoppa" }] } };
  await page.goto("/");
  await expect(page.locator(".to-shop")).toBeVisible();
  server.week = [];
  const list = page.waitForResponse((r) => r.url().includes("/shopping-list?"));
  await page.reload();
  await list;
  await expect(page.locator(".to-shop")).toHaveCount(0);
});
