import type { Page } from "@playwright/test";
import { expect, NOW, test, WEEK, type Server } from "./kitchen";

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
  await expect(page.getByText("That wasn’t saved.")).toBeVisible();
  await expect(page.getByRole("checkbox", { name: /^Potatis/ })).not.toBeChecked();
  await page.getByRole("button", { name: "Back to the list" }).click();
  await expect(page.getByText("At home already: citron, salt")).toBeVisible();
});

const WEEKS_STATE = "/api/shopping-list/state";
const sent = (server: Server) => server.writes.filter((w) => w.path === WEEKS_STATE).flatMap((w) => w.body.ops);
const basket = (page: Page) => page.locator(".basket");

test("the open list follows what someone else changes in the plan", async ({ page, server }) => {
  await page.goto("/shopping");
  await page.getByRole("checkbox", { name: /^Potatis/ }).click();
  await expect(page.getByRole("checkbox", { name: /^Röda linser/ })).toBeVisible();

  // At home the soup is swapped for pancakes, and there turn out to be lemons.
  server.week.find((e) => e.recipe_id === 2)!.recipe_id = 3;
  server.pantry.push("citron");
  await page.clock.runFor(21_000);
  await expect(page.getByRole("checkbox", { name: /^Röda linser/ })).toHaveCount(0);
  await expect(page.getByRole("checkbox", { name: /^Vetemjöl/ })).toContainText("Pannkakor");
  await expect(page.getByRole("checkbox", { name: /^Citron/ })).toHaveCount(0);
  await expect(page.locator(".basket")).toContainText("Potatis");
});

test("two people in the shop see each other's ticks and things", async ({ page, server }) => {
  await page.goto("/shopping");
  await page.getByRole("checkbox", { name: /^Potatis/ }).click();
  await page.getByLabel("Add something else").fill("2 l mjölk");
  await page.keyboard.press("Enter");
  await expect.poll(() => server.shop.items).toMatchObject([{ text: "2 l mjölk", ticked: false }]);
  expect(server.shop).toMatchObject({ ticks: ["potatis"], bought: { potatis: [{ quantity: 900, unit: "g" }] } });

  // The other one takes the milk, and thinks of something more.
  server.shop.items[0].ticked = true;
  server.shop.items.push({ id: "00000000-0000-4000-8000-000000000001", text: "Kaffe", ticked: false });
  server.shop.ticks = ["citron"];
  await page.clock.runFor(21_000);
  await expect(basket(page)).toContainText("Mjölk");
  await expect(basket(page)).toContainText("Citron");
  await expect(basket(page)).not.toContainText("Potatis");
  await page.getByRole("checkbox", { name: /^Kaffe/ }).click();
  await page.getByRole("button", { name: "Remove Kaffe" }).click();
  await expect(page.getByText("Kaffe")).toHaveCount(0);
  await expect.poll(() => server.shop.items.map((item) => item.text)).toEqual(["2 l mjölk"]);
});

test("what was tapped without a connection is sent when it is back, also after a reload and on another page", async ({ page, server, context }) => {
  await page.goto("/shopping");
  await expect(page.getByRole("checkbox", { name: /^Potatis/ })).toBeVisible();
  server.answers[`POST ${WEEKS_STATE}`] = { status: 502, json: {} };
  await page.getByRole("checkbox", { name: /^Potatis/ }).click();
  await page.getByRole("checkbox", { name: /^Citron/ }).click();
  await basket(page).getByRole("checkbox", { name: /^Citron/ }).click();
  await page.getByLabel("Add something else").fill("Kaffe");
  await page.keyboard.press("Enter");
  await page.goto("/recipes");
  await expect.poll(() => server.writes.length).toBeGreaterThan(3);
  expect(server.shop.ticks).toEqual([]);
  await context.setOffline(true);
  delete server.answers[`POST ${WEEKS_STATE}`];
  server.writes.length = 0;
  await context.setOffline(false);
  await expect.poll(() => server.shop.ticks).toEqual(["potatis"]);
  expect(server.shop.items.map((item) => item.text)).toEqual(["Kaffe"]);
  // One tap for each thing, with the time of the tap.
  expect(sent(server)).toHaveLength(3);
  for (const op of sent(server)) expect(Math.abs(op.at - NOW.getTime())).toBeLessThan(60_000);
  // The page must have the answer too: the clock below would run out its wait for it, and it would rightly send again.
  await expect.poll(() => page.evaluate(() => Object.entries(localStorage).find(([key]) => key.endsWith(":waiting"))?.[1])).toBe("[]");
  server.writes.length = 0;
  await page.clock.runFor(41_000);
  expect(server.writes).toEqual([]);
});

test("one thing the server refuses doesn't hold up the rest", async ({ page, server }) => {
  await page.route(`**${WEEKS_STATE}*`, async (route) => {
    const ops = route.request().postDataJSON()?.ops ?? [];
    if (ops.some((op: { text?: string }) => op.text === "Kaffe")) await route.fulfill({ status: 429, json: { error: "The shopping list is full.", full: true } });
    else await route.fallback();
  });
  await page.addInitScript((week) => {
    if (sessionStorage.seeded) return;
    sessionStorage.seeded = "1";
    localStorage.setItem(`dinner:u1:added:${week}`, '["Te","Kaffe","Bröd"]');
  }, WEEK);
  await page.goto("/shopping");
  await expect(page.getByText("The shopping list is full.")).toBeVisible();
  await expect.poll(() => server.shop.items.map((item) => item.text)).toEqual(["Te", "Bröd"]);
  await expect(page.getByRole("checkbox", { name: "Kaffe" })).toHaveCount(0);
  await expect(page.getByRole("checkbox", { name: "Bröd" })).toBeVisible();
});

test("what an older version kept in the browser moves to the server once", async ({ page, server }) => {
  await page.addInitScript((week) => {
    if (sessionStorage.seeded) return;
    sessionStorage.seeded = "1";
    localStorage.setItem(`dinner:u1:added:${week}`, '["2 l mjölk","Kaffe"]');
    localStorage.setItem(`dinner:u1:ticked:${week}`, '{"potatis":[{"quantity":500,"unit":"g"}],"added Kaffe":[]}');
    localStorage.setItem("dinner:u1:added:2026-10-26", '["Old"]');
  }, WEEK);
  await page.goto("/shopping");
  await expect(page.getByRole("checkbox", { name: /^Potatis/ })).toContainText("500 g already in the basket");
  await expect(basket(page)).toContainText("Kaffe");
  await expect.poll(() => server.shop.items.length).toBe(2);
  // The oldest time there is, so that nothing anybody tapped since is undone.
  expect(sent(server).map((op) => op.at)).toEqual([1, 1, 1]);
  await page.reload();
  await expect(basket(page)).toContainText("Kaffe");
  expect(sent(server)).toHaveLength(3);
  expect(await page.evaluate(() => Object.keys(localStorage).filter((key) => /added:|ticked:/.test(key)))).toEqual([]);
});

test("the list comes also from a server that doesn't keep ticks yet", async ({ page, server }) => {
  for (const method of ["GET", "POST"]) server.answers[`${method} ${WEEKS_STATE}`] = { status: 404, json: { error: "Not found" } };
  await page.goto("/shopping");
  await page.getByRole("checkbox", { name: /^Potatis/ }).click();
  await page.reload();
  await expect(basket(page)).toContainText("Potatis");
  await expect(page.getByRole("alert")).toHaveCount(0);
});

test("taps still waiting go to the household one is leaving, and before signing out", async ({ page, server }) => {
  server.answers[`POST ${WEEKS_STATE}`] = { status: 502, json: {} };
  await page.goto("/shopping");
  await page.getByRole("checkbox", { name: /^Potatis/ }).click();
  await expect(basket(page)).toContainText("Potatis");
  await expect.poll(() => server.writes.length).toBe(1);
  delete server.answers[`POST ${WEEKS_STATE}`];
  server.answers["POST /api/auth/logout"] = { json: { ok: true } };
  await page.getByRole("button", { name: /settings|account/i }).click();
  await page.getByRole("button", { name: /^Sign out/ }).click();
  await expect.poll(() => server.writes.map((w) => w.path)).toEqual([WEEKS_STATE, WEEKS_STATE, "/api/auth/logout"]);
  expect(server.shop.ticks).toEqual(["potatis"]);
});

test("what waited on this phone while the person joined a household on another one is dropped, and it says so", async ({ page, server }) => {
  await page.goto("/shopping");
  await expect(page.getByRole("checkbox", { name: /^Potatis/ })).toBeVisible();
  await expect.poll(() => page.evaluate(() => localStorage.getItem("dinner:u1:household"))).toBe('{"id":1}');
  for (const method of ["GET", "POST"]) server.answers[`${method} ${WEEKS_STATE}`] = { status: 502, json: {} };
  await page.getByLabel("Add something else").fill("Hemligt");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("checkbox", { name: "Hemligt" })).toBeVisible();

  server.shop = { household: 2, ticks: [], bought: {}, items: [{ id: "00000000-0000-4000-8000-000000000001", text: "Kaffe", ticked: false }] };
  for (const method of ["GET", "POST"]) delete server.answers[`${method} ${WEEKS_STATE}`];
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await expect(page.getByText("You are in another household now.")).toBeVisible();
  await expect(page.getByRole("checkbox", { name: "Kaffe" })).toBeVisible();
  await expect(page.getByRole("checkbox", { name: "Hemligt" })).toHaveCount(0);
  expect(server.shop.items.map((item) => item.text)).toEqual(["Kaffe"]);

  // From here on it is the new household's list.
  await page.getByRole("checkbox", { name: "Kaffe" }).click();
  await expect.poll(() => server.shop.items).toMatchObject([{ text: "Kaffe", ticked: true }]);
  server.writes.length = 0;
  await page.clock.runFor(41_000);
  expect(server.writes).toEqual([]);
});

test("a tap that is still on its way when the person joins doesn't land in the new household", async ({ page, server }) => {
  await page.goto("/shopping");
  server.answers[`POST ${WEEKS_STATE}`] = { status: 502, json: {} };
  await page.getByLabel("Add something else").fill("Hemligt");
  await page.keyboard.press("Enter");
  await expect.poll(() => server.writes.length).toBeGreaterThan(0);
  delete server.answers[`POST ${WEEKS_STATE}`];

  let letGo = () => {};
  const held = new Promise<void>((resolve) => (letGo = resolve));
  const arrived: { status: number; household: number }[] = [];
  await page.route(`**${WEEKS_STATE}*`, async (route) => {
    if (route.request().method() === "POST") await held;
    await route.fallback();
  });
  await page.goto("/join#good-token");
  page.on("response", (res) => {
    if (res.request().method() === "POST" && res.url().includes(WEEKS_STATE)) arrived.push({ status: res.status(), household: res.request().postDataJSON().household });
  });
  await page.getByRole("button", { name: "Join the household" }).click();
  await page.clock.runFor(4_500);
  // The household changed before the tap got through, so it is lost, and it says so.
  await expect(page.getByText("You now plan together with Alex Prov and Mika. Changes that were waiting for the old shopping list were not saved.")).toBeVisible();
  letGo();
  await expect.poll(() => arrived).toEqual([{ status: 409, household: 1 }]);
  await page.goto("/shopping");
  await expect(page.getByLabel("Add something else")).toBeVisible();
  await expect(page.getByText("Hemligt")).toHaveCount(0);
  expect(server.shop.items).toEqual([]);
});

test("copying the list works with no clipboard, by hand", async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(navigator, "clipboard", { get: () => undefined }));
  await page.goto("/shopping");
  await page.getByRole("button", { name: "Share", exact: true }).click();
  await page.getByRole("button", { name: "Copy as text", exact: true }).click();
  await expect(page.getByText(/Select the text below and copy it by hand/)).toBeVisible();
  const box = page.getByRole("textbox", { name: "Copy as text" });
  await expect(box).toBeVisible();
  await expect(box).toHaveValue(/potatis/i);
});

test("a shopping list held at 503 is asked again by itself, then offered Try again", async ({ page, server }) => {
  server.answers["GET /api/shopping-list"] = { status: 503, headers: { "Retry-After": "2" }, json: { error: "Busy" } };
  await page.goto("/shopping");
  await expect(page.getByRole("alert")).toContainText("The list couldn’t be loaded");
  await expect(page.getByRole("button", { name: "Try again" })).toHaveCount(0);
  delete server.answers["GET /api/shopping-list"];
  await page.clock.fastForward(2000);
  await expect(page.getByRole("checkbox", { name: /^Potatis/ })).toBeVisible();
});

test("a shopping list still busy after its own retry offers Try again", async ({ page, server }) => {
  server.answers["GET /api/shopping-list"] = { status: 503, headers: { "Retry-After": "2" }, json: { error: "Busy" } };
  await page.goto("/shopping");
  await expect(page.getByRole("alert")).toContainText("The list couldn’t be loaded");
  await expect(page.getByRole("button", { name: "Try again" })).toHaveCount(0);
  await page.clock.fastForward(2000);
  await expect(page.getByRole("button", { name: "Try again" })).toBeVisible();
});

test("a wait that is dropped does not keep Try again hidden here", async ({ page, server }) => {
  server.answers["GET /api/shopping-list"] = { status: 503, headers: { "Retry-After": "9" }, json: { error: "Busy" } };
  await page.goto("/shopping");
  await expect(page.getByRole("alert")).toContainText("The list couldn’t be loaded");
  await expect(page.getByRole("button", { name: "Try again" })).toHaveCount(0);
  server.answers["GET /api/shopping-list"] = { status: 500, json: { error: "No" } };
  await page.getByRole("button", { name: "Next week" }).click();
  await expect(page.getByRole("button", { name: "Try again" })).toBeVisible();
});

test("a row just ticked stays under the finger until the person pauses", async ({ page, server }) => {
  await page.goto("/shopping");
  const rows = page.locator(".aisles").getByRole("checkbox");
  await expect(rows.nth(2)).toBeVisible();
  // The names of the dishes come with the week, which can be here after the list.
  await expect(rows.nth(0).locator("small")).toBeVisible();
  await expect(rows.nth(1).locator("small")).toBeVisible();
  const [first, second] = [await rows.nth(0).textContent(), await rows.nth(1).textContent()];
  await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished)));
  const at = (await rows.nth(1).boundingBox())!;
  await rows.nth(0).click();
  await expect(rows.nth(0)).toBeChecked();
  expect(await rows.nth(0).textContent()).toBe(first);
  expect(await rows.nth(1).boundingBox()).toEqual(at);
  await page.mouse.click(at.x + at.width / 2, at.y + at.height / 2);
  await expect(rows.nth(1)).toBeChecked();
  await expect(basket(page)).toHaveCount(0);
  await page.clock.runFor(1600);
  await expect(basket(page).getByRole("checkbox")).toHaveCount(2);
  await expect(page.locator(".aisles")).not.toContainText(second!);
  expect(server.shop.ticks).toHaveLength(2);

  // Out of the basket the same way.
  await basket(page).getByRole("checkbox").first().click();
  await expect(basket(page).getByRole("checkbox")).toHaveCount(2);
  await page.clock.runFor(1600);
  await expect(basket(page).getByRole("checkbox")).toHaveCount(1);
});

test("the same thing written twice is one row, and only when it surely is the same", async ({ page, server }) => {
  await page.goto("/shopping");
  const add = async (text: string) => {
    await page.getByLabel("Add something else").fill(text);
    await page.keyboard.press("Enter");
  };
  for (const text of ["kaffe", "Kaffe", "coffee", "2 bananer", "2 banan", "2 bananas", "2 morötter", "2-3 morötter", "2 – 3 carrots"]) await add(text);
  await expect.poll(() => server.shop.items.map((item) => item.text)).toEqual(["kaffe", "2 bananer", "2 morötter", "2-3 morötter"]);
  await expect(page.getByRole("checkbox", { name: /^Morötter\s*2-3$/ })).toBeVisible();
  for (const text of ["green", "greens", "bitter", "bitters", "glas", "glass", "mjölk", "mjölk, laktosfri", "2 l mjölk"]) await add(text);
  await expect.poll(() => server.shop.items.length).toBe(13);
  // Needed again after it was bought.
  await page.getByRole("checkbox", { name: /^Kaffe/ }).click();
  await expect.poll(() => server.shop.items[0].ticked).toBe(true);
  await add("COFFEE");
  await expect.poll(() => server.shop.items[0]).toMatchObject({ text: "kaffe", ticked: false });
  expect(server.shop.items).toHaveLength(13);
});

for (const touched of [false, true])
  test(`${touched ? "the row last touched" : "the topmost row on screen"} stays where it is when someone else plans more`, async ({ page, server }) => {
    await page.setViewportSize({ width: 390, height: 500 });
    await page.goto("/shopping");
    const lentils = page.getByRole("checkbox", { name: /^Röda linser/ });
    await expect(lentils.locator("small")).toBeVisible();
    await lentils.evaluate((el) => window.scrollBy(0, el.getBoundingClientRect().top - 330));
    await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished)));
    const top = await page.evaluate(() => [...document.querySelectorAll(".items li")].findIndex((row) => row.getBoundingClientRect().bottom > 0));
    const name = await page.locator(".items li .item-name > span").nth(top).textContent();
    const row = touched ? lentils : page.getByRole("checkbox", { name: new RegExp(`^${name}`) });
    if (touched) await lentils.dispatchEvent("pointerdown");
    const at = (await row.boundingBox())!.y;
    const scrolled = await page.evaluate(() => scrollY);

    // Some of it lands above what is on screen, and some of it on screen.
    const more = { avokado: "Produce", blomkål: "Produce", broccoli: "Produce", ärtsoppa: "Pantry", bulgur: "Pantry" } as const;
    server.recipes[2].ingredients.push(...Object.entries(more).map(([name, category], i) => ({ ...server.recipes[2].ingredients[0], id: 900 + i, name, category })));
    server.week.push({ ...server.week[0], id: 77, day_of_week: 6, recipe_id: 3 });
    await page.clock.runFor(21_000);
    await expect(page.getByRole("checkbox", { name: /^Bulgur/ })).toHaveCount(1);
    expect(Math.abs((await row.boundingBox())!.y - at)).toBeLessThan(2);
    expect(await page.evaluate(() => scrollY)).toBeGreaterThan(scrolled + 100);
  });

test("a mark still on its way isn't taken back by the next look at the list", async ({ page }) => {
  await page.goto("/shopping");
  await page.getByRole("button", { name: "Check the kitchen" }).click();
  let arrive = () => {};
  await page.route("**/api/shopping-list/pantry", async (route) => {
    if (route.request().method() === "PUT") await new Promise<void>((done) => (arrive = done));
    await route.fallback();
  });
  const mark = page.getByRole("checkbox", { name: /^Citron/ });
  await mark.click();
  const looked = page.waitForResponse((r) => r.url().endsWith("/pantry") && r.request().method() === "GET");
  await page.clock.runFor(21_000);
  await looked;
  await page.waitForTimeout(200);
  await expect(mark).toBeChecked();
  arrive();
  await page.clock.runFor(21_000);
  await expect(mark).toBeChecked();
});

const spare = (page: Page, name: RegExp) => basket(page).getByRole("checkbox", { name });
const LOOK = 21_000; // the open list looks for changes every 20 seconds

test("what was bought for a dinner taken off the plan stays in the basket and says so", async ({ page, server }) => {
  await page.goto("/shopping");
  await expect(page.getByRole("checkbox", { name: /^Röda linser/ })).toContainText("Linssoppa");
  await page.getByRole("checkbox", { name: /^Röda linser/ }).click();
  await expect.poll(() => server.shop.about).toMatchObject({ "röda linser": { name: "röda linser", dishes: [{ id: 2, title: "Linssoppa" }] } });

  const soup = server.week.find((e) => e.recipe_id === 2)!;
  server.week = server.week.filter((e) => e !== soup);
  await page.clock.runFor(LOOK);
  await expect(spare(page, /^Röda linser/)).toContainText("Bought for Linssoppa, no longer planned");
  await expect(spare(page, /^Röda linser/)).toContainText("3 dl");
  await expect(page.getByText("Gul lök")).toHaveCount(0);
  await page.getByRole("button", { name: "Check the kitchen" }).click();
  await expect(page.getByText("Röda linser")).toHaveCount(0);
  await page.getByRole("button", { name: "Back to the list" }).click();

  // Next week has nothing of it.
  await page.getByRole("button", { name: "Next week" }).click();
  await expect(page.getByText("Nothing to buy yet")).toBeVisible();
  await expect(basket(page)).toHaveCount(0);
  await page.getByRole("button", { name: "This week" }).click();

  // Put back for more people: an ordinary row, which knows what there is.
  server.week.push(soup);
  server.recipes[1].ingredients[0].quantity = 5;
  await page.clock.runFor(LOOK);
  await expect(page.locator(".aisles").getByRole("checkbox", { name: /^Röda linser/ })).toContainText("3 dl already in the basket");
  await expect(page.getByText("no longer planned")).toHaveCount(0);
});

test("what another dinner needs too stays an ordinary row, until that one goes as well", async ({ page, server }) => {
  server.recipes[2].ingredients.push({ id: 399, raw_text: "gul lök", quantity: 1, unit: null, name: "gul lök" });
  server.week.push({ day_of_week: 5, meal_type: "dinner", recipe_id: 3, servings_override: null, note: null });
  await page.goto("/shopping");
  await expect(page.getByRole("checkbox", { name: /^Gul lök/ })).toContainText("Linssoppa, Pannkakor");
  await page.getByRole("checkbox", { name: /^Gul lök/ }).click();
  server.week = server.week.filter((e) => e.recipe_id !== 2);
  await page.clock.runFor(LOOK);
  await expect(spare(page, /^Gul lök/)).toBeChecked();
  await expect(basket(page)).not.toContainText("no longer planned");
  // The recipe is deleted, not only taken off: the title is still known.
  server.week = server.week.filter((e) => e.recipe_id !== 3);
  server.recipes = server.recipes.filter((r) => r.id !== 3);
  await page.clock.runFor(LOOK);
  await expect(spare(page, /^Gul lök/)).toContainText("Bought for Linssoppa and Pannkakor, no longer planned");
});

test("with every dinner gone there is nothing to buy, but the basket is still there", async ({ page, server }) => {
  await page.goto("/shopping");
  await expect(page.getByRole("checkbox", { name: /^Potatis/ })).toContainText("Ugnslax");
  await page.getByRole("checkbox", { name: /^Potatis/ }).click();
  await expect.poll(() => server.shop.ticks).toEqual(["potatis"]);
  server.week = [];
  await page.clock.runFor(LOOK);
  await expect(page.getByText("Nothing to buy yet")).toBeVisible();
  await expect(spare(page, /^Potatis/)).toContainText("Bought for Ugnslax, no longer planned");
  await expect(page.getByText("All done")).toHaveCount(0);

  // Taken out: it stays under the finger for a moment, can be pressed back, and is then gone.
  await spare(page, /^Potatis/).click();
  await expect(spare(page, /^Potatis/)).not.toBeChecked();
  await spare(page, /^Potatis/).click();
  await expect(spare(page, /^Potatis/)).toBeChecked();
  await expect.poll(() => server.shop.about).toMatchObject({ potatis: { name: "potatis", dishes: [{ id: 1 }] } });
  await page.clock.runFor(1600);
  await spare(page, /^Potatis/).click();
  await page.clock.runFor(1600);
  await expect(basket(page)).toHaveCount(0);
  expect(server.shop.ticks).toEqual([]);
});

test("ticked without a connection while someone else takes the dinner off: nothing is lost", async ({ page, server, context }) => {
  await page.goto("/shopping");
  await expect(page.getByRole("checkbox", { name: /^Vitlök/ })).toContainText("Linssoppa");
  await context.setOffline(true);
  await page.getByRole("checkbox", { name: /^Vitlök/ }).click();
  server.week = server.week.filter((e) => e.recipe_id !== 2);
  await context.setOffline(false);
  await page.clock.runFor(LOOK);
  await expect(spare(page, /^Vitlök/)).toContainText("Bought for Linssoppa, no longer planned");
  await expect.poll(() => server.shop.ticks).toHaveLength(1);
});

test("a changed recipe, a tick from before, and what is marked as at home", async ({ page, server }) => {
  const about = (name: string) => ({ name, dishes: [{ id: 2, title: "Linssoppa" }] });
  server.shop.ticks = ["kokosmjölk", "gammal", "ingefära"];
  server.shop.about = { kokosmjölk: about("kokosmjölk"), ingefära: about("ingefära") };
  server.pantry.push("ingefära");
  await page.addInitScript(() => localStorage.setItem("dinner:language", "sv"));
  await page.goto("/shopping");
  // The soup is still planned, so it would be wrong to say it isn't.
  await expect(spare(page, /^Kokosmjölk/)).toContainText("Köpt, men behövs inte längre den här veckan");
  await expect(basket(page).getByRole("checkbox")).toHaveCount(1);
});

test("a dinner moved to next week: its list says what was bought for it already", async ({ page, server }) => {
  await page.goto("/shopping");
  await expect(page.getByRole("checkbox", { name: /^Röda linser/ })).toContainText("Linssoppa");
  await page.getByRole("checkbox", { name: /^Röda linser/ }).click();
  await expect.poll(() => server.shop.ticks).toEqual(["röda linser"]);
  await page.getByRole("checkbox", { name: /^Potatis/ }).click();
  await expect.poll(() => server.shop.ticks).toHaveLength(2);
  server.nextWeek = server.week.filter((e) => e.recipe_id === 2);
  server.week = [];
  // Opened straight at next week, as from the week page.
  await page.goto("/shopping?week=2026-11-09");
  const lentils = page.locator(".aisles").getByRole("checkbox", { name: /^Röda linser/ });
  await expect(lentils).toContainText("Bought for Linssoppa the week before: 3 dl");
  await expect(lentils).not.toBeChecked();
  await expect(page.getByText(/the week before/)).toHaveCount(1);
});

test("a row on its way out does not follow to the other week", async ({ page, server }) => {
  server.shop.ticks = ["kokosmjölk"];
  server.shop.about = { kokosmjölk: { name: "kokosmjölk", dishes: [{ id: 9, title: "Gryta" }] } };
  await page.goto("/shopping");
  await spare(page, /^Kokosmjölk/).click();
  await expect(spare(page, /^Kokosmjölk/)).not.toBeChecked();
  await page.getByRole("button", { name: "Next week" }).click();
  await expect(page.getByText("Nothing to buy yet")).toBeVisible();
  await expect(page.getByText("Kokosmjölk")).toHaveCount(0);
});
