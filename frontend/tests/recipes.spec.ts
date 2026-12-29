import type { Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { expect, expectNoSidewaysScroll, expectThumbSized, memberOf, photoAt, SIZES, SOUP, test } from "./kitchen";

const TEXT = "Linsgryta\nIngredienser\nGryta\n3 dl linser\nsalt\nGör så här\nKoka linserna.";
const DRAFT = {
  title: "Start",
  servings: null,
  instructions: "Koka linserna.\nKommentarer (3)\nJättegott!",
  ingredients: [
    { quantity: 3, unit: "dl", name: "linser" },
    { quantity: null, unit: null, name: "salt" },
  ],
  shortenedIngredients: 0,
  leftOut: ["Gryta"],
};
const DRAFTED = "POST /api/recipes/draft";

test("a recipe scales, and cooking mode follows with its timers", async ({ page }) => {
  await page.goto("/recipes/1");
  await expect(page.locator(".ingredients")).toContainText("600 g");
  await page.locator(".ingredients").getByRole("button", { name: "More servings" }).click();
  await expect(page.locator(".ingredients")).toContainText("750 g");
  await page.getByRole("link", { name: "Start cooking" }).click();

  await expect(page.getByRole("heading", { level: 1 })).toContainText("Step 1 of 2");
  await expect(page.getByRole("list", { name: "For this step" })).toContainText("1.13 kg");
  await page.getByRole("button", { name: /^Start 20/ }).click();
  await page.getByRole("button", { name: "Next" }).click();
  await page.clock.fastForward("19:00");
  await expect(page.getByRole("list", { name: "Timers" })).toContainText(/[01]:\d\d/);
  await page.clock.fastForward("02:00");
  await expect(page.locator(".cook-timers [data-over]")).toBeVisible();
});

test("a pasted recipe is shown before it is saved, without the page's comments", async ({ page, server }) => {
  server.answers[DRAFTED] = { json: DRAFT };
  await page.goto("/add");
  await page.getByRole("textbox").fill(TEXT);
  await page.getByRole("button", { name: "Read the recipe" }).click();

  await expect(page.getByText("Not saved yet.")).toBeVisible();
  await expect(page.getByText("It didn’t say how many it serves, so it is 4 for now.")).toBeVisible();
  await expect(page.getByText("Left out of the ingredients: Gryta.")).toBeVisible();
  await expect(page.getByLabel(/^Method/)).toHaveValue("Koka linserna.");
  await expect(page.getByText("Page text left out of the end")).toBeVisible();
  expect(server.writes.map((w) => w.path)).toEqual(["/api/recipes/draft"]);

  // Leaving, or closing the browser, loses nothing.
  await page.getByLabel(/^Ingredients/).fill("3 dl linser");
  await page.goto("/recipes");
  await page.goto("/add");
  await page.getByRole("link", { name: "Continue your unsaved recipe" }).click();
  await expect(page.getByLabel(/^Ingredients/)).toHaveValue("3 dl linser");

  await page.getByLabel("Name of the dish").fill("Linsgryta");
  await page.getByRole("button", { name: "Save recipe" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Linsgryta");
  expect(server.writes.at(-1)).toMatchObject({ path: "/api/recipes", body: { title: "Linsgryta", servings: 4, instructions: "Koka linserna.", ingredients: [{ quantity: 3, unit: "dl", name: "linser" }] } });
});

test("reading another recipe asks before it replaces an unsaved one", async ({ page, server }) => {
  server.answers[DRAFTED] = { json: DRAFT };
  await page.goto("/add/check");
  await page.getByLabel("Name of the dish").fill("My own soup");
  await page.goto("/add");
  await page.getByRole("textbox").fill(TEXT);
  await page.getByRole("button", { name: "Read the recipe" }).click();
  await expect(page.getByRole("alert")).toContainText("My own soup");
  expect(server.writes).toEqual([]);
  await page.getByRole("button", { name: "Replace it" }).click();
  await expect(page.getByLabel("Name of the dish")).toHaveValue("Start");
});

test("a link the site refuses leads to pasting; one it allows is checked before it is saved", async ({ page, server }) => {
  server.answers[DRAFTED] = { status: 422, json: { error: "Refused." } };
  await page.goto("/add");
  await page.getByRole("textbox").fill("https://www.ica.se/recept/x-1/");
  await page.getByRole("button", { name: "Get the recipe" }).click();
  await expect(page.getByRole("alert")).toContainText("select all of it, copy, and paste the text here");
  await expect(page.getByRole("textbox")).toHaveValue("https://www.ica.se/recept/x-1/");

  const url = "https://www.arla.se/recept/linsgryta/";
  server.answers[DRAFTED] = { json: { ...DRAFT, title: "Linsgryta", shortenedIngredients: 1, leftOut: [], source: { url, site: "arla.se" }, photo: null } };
  await page.getByRole("textbox").fill(url);
  await page.getByRole("button", { name: "Get the recipe" }).click();
  await expect(page.getByText("A very long ingredient line was shortened.")).toBeVisible();
  await expect(page.getByText("Compare it with the page on arla.se first.")).toBeVisible();
  await expect(page.getByText("The name was taken from the text")).toHaveCount(0);
  expect(server.writes.map((w) => [w.path, w.body])).toEqual([["/api/recipes/draft", { url: "https://www.ica.se/recept/x-1/" }], ["/api/recipes/draft", { url }]]);

  // Another link would take its place, so that is asked first.
  await page.goto("/add");
  await page.getByRole("textbox").fill(url);
  await page.getByRole("button", { name: "Get the recipe" }).click();
  await expect(page.getByRole("alert")).toContainText("Linsgryta");
  await page.getByRole("link", { name: "Go back to it" }).click();

  await page.getByRole("button", { name: "Save recipe" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Linsgryta");
  expect(server.writes.at(-1)).toMatchObject({ path: "/api/recipes", body: { title: "Linsgryta", sourceUrl: url } });

  // Thrown away, there is nothing left of it.
  await page.goto("/add");
  await page.getByRole("textbox").fill(url);
  await page.getByRole("button", { name: "Get the recipe" }).click();
  await page.getByRole("button", { name: "Throw away" }).click();
  await expect(page.getByRole("link", { name: "Write it yourself" })).toBeVisible();
  expect(server.recipes.length).toBe(4);
});

test("the copied page's own heading becomes the name", async ({ page, context, server }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  server.answers[DRAFTED] = { json: DRAFT };
  await page.goto("/add");
  await page.evaluate((text) => {
    const html = "<p>Start</p><h1 class='x'><span>Linsgryta</span> &amp; ris</h1><p>…</p>";
    const item = { "text/plain": new Blob([text], { type: "text/plain" }), "text/html": new Blob([html], { type: "text/html" }) };
    return navigator.clipboard.write([new ClipboardItem(item)]);
  }, TEXT);
  await page.getByRole("textbox").click();
  await page.keyboard.press("Control+V");
  await page.getByRole("button", { name: "Read the recipe" }).click();
  await expect(page.getByLabel("Name of the dish")).toHaveValue("Linsgryta & ris");
});

test("of a page's source only the recipe data is sent", async ({ page, server }) => {
  server.answers[DRAFTED] = { json: DRAFT };
  const recipe = { "@type": "Recipe", name: "Soup" };
  const filler = `<p>${"x".repeat(700_000)}</p>`;
  await page.goto("/add");
  await page.getByRole("textbox").fill(
    `<html><script>var a = 1;</script><script type="application/ld+json">{ broken</script>${filler}` +
      `<script type="application/ld&#x2B;json">${JSON.stringify(recipe)}</script></html>`,
  );
  await page.getByRole("button", { name: "Read the recipe" }).click();
  await expect.poll(() => server.writes.length).toBe(1);
  expect(JSON.parse(server.writes[0].body.text)).toEqual([recipe]);
});

test("a refused save says why and keeps what was written", async ({ page, server }) => {
  const TOO_LONG = "Instructions are too long (maximum 20000 characters).";
  server.answers["PUT /api/recipes/1"] = { status: 400, json: { error: TOO_LONG } };
  await page.goto("/recipes/1/edit");
  await page.getByLabel("Name of the dish").fill("Lax i ugn");
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByRole("alert")).toHaveText(TOO_LONG);
  await expect(page.getByRole("alert")).toBeInViewport();
  await page.reload();
  await expect(page.getByLabel("Name of the dish")).toHaveValue("Lax i ugn");
});

test("without a photo the recipe has its plate, and nothing is offered that the server can't do", async ({ page }) => {
  await page.goto("/recipes/2");
  await expect(page.locator(".recipe-hero .plate")).toBeVisible();
  await expect(page.getByRole("button", { name: "Add a photo" })).toHaveCount(0);
  await page.goto("/shopping");
  await page.getByRole("button", { name: "Share" }).click();
  await expect(page.getByText("Invite")).toHaveCount(0);
});

for (const viewport of SIZES) {
  test.describe(`${viewport.width}x${viewport.height}`, () => {
    test.use({ viewport });

    test("a photograph is the recipe's picture, with its source", async ({ page, server }) => {
      server.recipes[1].photo = photoAt("/api/recipes/2/photo", { site: "example.se", url: "https://example.se/soppa" });
      await page.goto("/recipes/2");
      const photo = page.getByRole("img", { name: "Photo of Linssoppa" });
      await expect(photo).toBeVisible();
      expect((await photo.boundingBox())!.height).toBeGreaterThan(viewport.height * 0.5);
      await expect(page.getByRole("link", { name: "Photo: example.se" })).toHaveAttribute("href", "https://example.se/soppa");
      await expect(page.locator(".recipe-hero .plate")).toHaveCount(0);
      await expect(page.getByRole("heading", { level: 1 })).toBeInViewport({ ratio: 1 });
      await expect(page.getByRole("link", { name: "Start cooking" })).toBeInViewport({ ratio: 1 });
      await expectNoSidewaysScroll(page);
      await expectThumbSized(page);
      await page.goto("/recipes"); // lists keep the drawings
      await expect(page.locator(".menu .plate")).toHaveCount(3);
    });
  });
}

test("a photo that won't load gives way to the plate", async ({ page, server }) => {
  server.recipes[1].photo = photoAt("/api/recipes/2/photo");
  server.answers["GET /api/recipes/2/photo"] = { status: 404, json: {} };
  await page.goto("/recipes/2");
  await expect(page.locator(".recipe-hero .plate")).toBeVisible();
});

test("where the server keeps photos, one is added and replaced", async ({ page, server }) => {
  server.recipes[2].photo = null;
  await page.goto("/recipes/3");
  await expect(page.getByRole("button", { name: "Add a photo" })).toBeVisible();
  await page.getByLabel("Photo of the dish").setInputFiles("tests/fixtures/soup.webp");
  await expect(page.getByRole("img", { name: "Photo of Pannkakor" })).toBeVisible();
  await page.getByRole("button", { name: "More", exact: true }).click();
  // Every recipe has a photo, so there is another one or this one, but not none.
  await expect(page.getByRole("button", { name: "Change the photo" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Remove the photo" })).toHaveCount(0);
  await page.getByLabel("Photo of the dish").setInputFiles("tests/fixtures/soup.webp");
  await expect.poll(() => server.writes.map((w) => `${w.method} ${w.path}`)).toEqual(["PUT /api/recipes/3/photo", "PUT /api/recipes/3/photo"]);
});

test("the week and the list show the painted picture of a photo, then the photo, and the plate if neither will load", async ({ page, server }) => {
  server.recipes[1].photo = { ...photoAt("/api/recipes/2/photo"), dish: "/api/recipes/2/photo/dish" };
  for (const path of ["/", "/recipes"]) {
    await page.goto(path);
    const painted = page.locator("img.painted").first();
    await expect(painted, path).toHaveAttribute("src", "/api/recipes/2/photo/dish");
    await expect.poll(() => painted.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);
    const box = (await painted.boundingBox())!;
    expect(Math.abs(box.width - box.height)).toBeLessThan(1);
  }
  // The recipe's own page keeps the photograph.
  await page.goto("/recipes/2");
  await expect(page.getByRole("img", { name: "Photo of Linssoppa" })).toHaveAttribute("src", "/api/recipes/2/photo");

  server.answers["GET /api/recipes/2/photo/dish"] = { status: 404, json: {} };
  await page.goto("/recipes");
  const picture = page.locator(".menu li", { hasText: "Linssoppa" }).locator("img.plate");
  await expect(picture).toHaveAttribute("src", "/api/recipes/2/photo");
  server.answers["GET /api/recipes/2/photo"] = { status: 404, json: {} };
  await page.reload();
  await expect(picture).toHaveAttribute("src", /^data:image\/svg/);
});

test("a painted picture shows up by itself once the server has made it", async ({ page, server }) => {
  await page.clock.install();
  const photo = photoAt("/api/recipes/2/photo");
  server.recipes[1].photo = { ...photo, dish: undefined };
  await page.goto("/recipes");
  const picture = page.locator(".menu li", { hasText: "Linssoppa" }).locator("img.plate");
  await expect(picture).toHaveAttribute("src", "/api/recipes/2/photo"); // until then, the photo as it is
  server.recipes[1].photo = { ...photo, dish: "/api/recipes/2/photo/dish" };
  await page.clock.runFor(5000);
  await expect(picture).toHaveAttribute("src", "/api/recipes/2/photo/dish");
});

test("a photo that a server in front finds too large gets a readable answer", async ({ page, server }) => {
  server.recipes[2].photo = null;
  await page.goto("/recipes/3");
  await page.route("**/api/recipes/3/photo", (route) => route.fulfill({ status: 413, contentType: "text/html", body: "<h1>413</h1>" }));
  await page.getByLabel("Photo of the dish").setInputFiles("tests/fixtures/soup.webp");
  await expect(page.getByText("That is too large to send.")).toBeVisible();
});

test("a change starts from the newest version, and says when someone else changed it meanwhile", async ({ page, server }) => {
  await page.goto("/recipes/3"); // now there is a copy on this device
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Pannkakor");
  server.recipes[2].title = "Pannkakor med sylt";
  await page.goto("/recipes/3/edit");
  await expect(page.getByLabel("Name of the dish")).toHaveValue("Pannkakor med sylt");
  await page.getByLabel(/^Method/).fill("Stek.");
  await expect(page.getByText("changed somewhere else")).toHaveCount(0);
  server.recipes[2].title = "Pannkakor med bär";
  await page.reload();
  await expect(page.getByText("This recipe was changed somewhere else")).toBeVisible();
  await expect(page.getByLabel(/^Method/)).toHaveValue("Stek.");
});

test("a recipe that is saved is not saved twice when the list can't be fetched after", async ({ page, server }) => {
  await page.goto("/add/check");
  await page.getByLabel("Name of the dish").fill("Gröt");
  await page.getByLabel(/^Ingredients/).fill("2 dl havregryn");
  server.answers["GET /api/recipes"] = { status: 503, json: { error: "Busy" } };
  await page.getByRole("button", { name: "Save recipe" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Gröt");
  expect(server.writes).toHaveLength(1);
});

test("a recipe that can't be fetched says so and can be tried again, a deleted one is gone", async ({ page, server }) => {
  server.answers["GET /api/recipes/1"] = { status: 503, json: { error: "Busy" } };
  let refused = 0;
  page.on("response", (res) => void (res.status() === 503 && (refused += 1)));
  await page.goto("/recipes/1");
  await expect(page.getByRole("alert")).toContainText("no answer from the server");
  // The page's own request and the one that fetches ahead: a late one would bring the recipe back before the click.
  await expect.poll(() => refused).toBe(2);
  delete server.answers["GET /api/recipes/1"];
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Ugnslax med potatis");
  await page.goto("/recipes/99");
  await expect(page.getByRole("heading", { name: "That recipe is gone" })).toBeVisible();
});

test("a read that worked leaves the paste box empty", async ({ page, server }) => {
  server.answers[DRAFTED] = { json: DRAFT };
  await page.goto("/add");
  await page.locator("#paste").fill(TEXT);
  await page.getByRole("button", { name: "Read the recipe" }).click();
  await expect(page.getByText("Not saved yet.")).toBeVisible();
  // Coming back to Add does not show the text that has already been read.
  await page.goto("/recipes");
  await page.goto("/add");
  await expect(page.locator("#paste")).toHaveValue("");
});

test("a read that failed keeps the paste box filled", async ({ page, server }) => {
  server.answers[DRAFTED] = { status: 500, json: { error: "No" } };
  await page.goto("/add");
  await page.locator("#paste").fill(TEXT);
  await page.getByRole("button", { name: "Read the recipe" }).click();
  await expect(page.getByRole("alert")).toBeVisible();
  await expect(page.locator("#paste")).toHaveValue(TEXT);
});

test("a new recipe needs a photo before it is saved, and an older one without is asked for one", async ({ page, server }) => {
  for (const recipe of server.recipes) recipe.photo = null; // This server keeps photos.
  await page.goto("/add/check");
  await page.getByLabel("Name of the dish").fill("Gröt");
  await page.getByLabel(/^Ingredients/).fill("2 dl havregryn");
  await page.getByRole("button", { name: "Save recipe" }).click();
  await expect(page.getByRole("alert")).toHaveText("Add a photo of the dish.");
  expect(server.writes).toEqual([]);

  await page.getByLabel("Photo of the dish").setInputFiles("tests/fixtures/soup.webp");
  await expect(page.locator(".edit-hero canvas")).toHaveJSProperty("width", 480);
  await page.getByRole("button", { name: "Save recipe" }).click();
  await expect(page.getByRole("img", { name: "Photo of Gröt" })).toBeVisible();
  expect(server.writes.map((w) => `${w.method} ${w.path}`)).toEqual(["POST /api/recipes", "PUT /api/recipes/53/photo"]);

  // Those from before can still be changed.
  await page.goto("/recipes/1/edit");
  await expect(page.getByRole("button", { name: "Add a photo" })).toBeVisible();
  await page.getByLabel("Name of the dish").fill("Lax i ugn");
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Lax i ugn");
});

test("a photo that doesn't arrive with a new recipe can be sent again, and makes no second recipe", async ({ page, server }) => {
  for (const recipe of server.recipes) recipe.photo = null;
  server.answers["PUT /api/recipes/53/photo"] = { status: 503, json: { error: "Busy" } };
  await page.goto("/add/check");
  await page.getByLabel("Name of the dish").fill("Gröt");
  await page.getByLabel(/^Ingredients/).fill("2 dl havregryn");
  await page.getByLabel("Photo of the dish").setInputFiles("tests/fixtures/soup.webp");
  await page.getByRole("button", { name: "Save recipe" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Gröt");
  delete server.answers["PUT /api/recipes/53/photo"];
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByRole("img", { name: "Photo of Gröt" })).toBeVisible();
  expect(server.writes.filter((w) => w.method === "POST")).toHaveLength(1);
});

/** As on a slow phone: a chosen photo takes a second to get ready. */
const slowPhotos = (page: Page) =>
  page.addInitScript(() => {
    const open = window.createImageBitmap.bind(window) as (...args: unknown[]) => Promise<ImageBitmap>;
    const wait = window.setTimeout.bind(window);
    window.createImageBitmap = (async (...args: unknown[]) => {
      await new Promise((done) => wait(done, 1000));
      return open(...args);
    }) as typeof window.createImageBitmap;
  });

test("saving a new recipe waits for a photo that isn't ready yet", async ({ page, server }) => {
  for (const recipe of server.recipes) recipe.photo = null;
  await slowPhotos(page);
  await page.goto("/add/check");
  await page.getByLabel("Name of the dish").fill("Gröt");
  await page.getByLabel(/^Ingredients/).fill("2 dl havregryn");
  await page.getByLabel("Photo of the dish").setInputFiles("tests/fixtures/soup.webp");
  await page.getByRole("button", { name: "Save recipe" }).click();
  await expect(page.getByRole("img", { name: "Photo of Gröt" })).toBeVisible();
  expect(server.writes.map((w) => `${w.method} ${w.path}`)).toEqual(["POST /api/recipes", "PUT /api/recipes/53/photo"]);
});

test("saving an older recipe doesn't leave out a photo that isn't ready yet", async ({ page, server }) => {
  for (const recipe of server.recipes) recipe.photo = null;
  await slowPhotos(page);
  await page.goto("/recipes/1/edit");
  await page.getByLabel("Photo of the dish").setInputFiles("tests/fixtures/soup.webp");
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByRole("img", { name: /^Photo of/ })).toBeVisible();
  expect(server.writes.map((w) => `${w.method} ${w.path}`)).toEqual(["PUT /api/recipes/1", "PUT /api/recipes/1/photo"]);
});

test("a dish without a photo has an empty plate with a camera in the lists", async ({ page, server }) => {
  for (const recipe of server.recipes) recipe.photo = null;
  await page.goto("/recipes");
  await expect(page.locator(".menu li .initial svg")).toHaveCount(3);
});

test("a recipe from a link brings the page's picture, which can be changed and is sent when saved", async ({ page, server }) => {
  for (const recipe of server.recipes) recipe.photo = null; // This server keeps photos.
  const photo = readFileSync("tests/fixtures/soup.webp", "base64");
  const url = "https://www.arla.se/recept/linsgryta/";
  server.answers[DRAFTED] = { json: { ...DRAFT, title: "Linsgryta", leftOut: [], source: { url, site: "arla.se" }, photo } };
  await page.goto("/add");
  await page.getByRole("textbox").fill(url);
  await page.getByRole("button", { name: "Get the recipe" }).click();
  await expect(page.locator(".edit-hero canvas")).toHaveJSProperty("width", 480);
  await expect(page.getByRole("button", { name: "Change the photo" })).toBeVisible();
  await page.getByRole("button", { name: "Save recipe" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Linsgryta");
  expect(server.writes.map((w) => `${w.method} ${w.path}`)).toEqual(["POST /api/recipes/draft", "POST /api/recipes", "PUT /api/recipes/53/photo"]);
});

test("a recipe from a link without a picture asks for one", async ({ page, server }) => {
  for (const recipe of server.recipes) recipe.photo = null; // This server keeps photos.
  const url = "https://www.arla.se/recept/linsgryta/";
  server.answers[DRAFTED] = { json: { ...DRAFT, title: "Linsgryta", leftOut: [], source: { url, site: "arla.se" }, photo: null } };
  await page.goto("/add");
  await page.getByRole("textbox").fill(url);
  await page.getByRole("button", { name: "Get the recipe" }).click();
  await page.getByRole("button", { name: "Save recipe" }).click();
  await expect(page.getByRole("alert")).toHaveText("Add a photo of the dish.");
  expect(server.writes.map((w) => w.path)).toEqual(["/api/recipes/draft"]);
});

test("on a small screen, saving without a photo brings the button that adds one into view", async ({ page, server }) => {
  for (const recipe of server.recipes) recipe.photo = null; // This server keeps photos.
  await page.setViewportSize({ width: 320, height: 568 });
  await page.goto("/add/check");
  await page.getByLabel("Name of the dish").fill("Gröt");
  await page.getByLabel(/^Ingredients/).fill("2 dl havregryn\n4 dl vatten\n1 krm salt");
  await page.getByLabel(/^Method/).fill("Koka upp.\nSjud i tre minuter.");
  const button = page.locator(".ask-photo");
  for (let i = 0; i < 2; i++) {
    await page.getByRole("button", { name: "Save recipe" }).click();
    await expect(page.getByRole("alert")).toHaveText("Add a photo of the dish.");
    await expect(button).toBeFocused();
    await expect
      .poll(async () => {
        const [at, foot] = [(await button.boundingBox())!, (await page.locator(".edit-foot").boundingBox())!];
        return at.y >= 0 && at.y + at.height <= foot.y;
      })
      .toBe(true);
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  }
});

test("a draft from a link has the page's picture after a reload too, unless another was chosen", async ({ page, server }) => {
  for (const recipe of server.recipes) recipe.photo = null; // This server keeps photos.
  const url = "https://www.arla.se/recept/linsgryta/";
  server.answers[DRAFTED] = { json: { ...DRAFT, title: "Linsgryta", leftOut: [], source: { url, site: "arla.se" }, photo: SOUP.toString("base64") } };
  await page.goto("/add");
  await page.getByRole("textbox").fill(url);
  await page.getByRole("button", { name: "Get the recipe" }).click();
  await page.getByLabel("Name of the dish").fill("Vår linsgryta");
  await page.reload();
  await expect(page.locator(".edit-hero canvas")).toHaveJSProperty("width", 480);
  await expect(page.getByLabel("Name of the dish")).toHaveValue("Vår linsgryta");
  expect(server.writes.filter((w) => w.path === "/api/recipes/draft")).toHaveLength(2);

  await page.getByLabel("Photo of the dish").setInputFiles("tests/fixtures/soup.webp");
  await expect.poll(() => page.evaluate(() => JSON.stringify(localStorage))).not.toContain('picture\\":true');
  await page.reload();
  await page.getByRole("button", { name: "Save recipe" }).click();
  await expect(page.getByRole("alert")).toHaveText("Add a photo of the dish.");
  expect(server.writes.filter((w) => w.path === "/api/recipes/draft")).toHaveLength(2);
});

for (const readable of [false, true])
  test(`a file chosen while the page's picture is on its way ${readable ? "is used" : "that can't be read leaves the page's"}`, async ({ page, server }) => {
    for (const recipe of server.recipes) recipe.photo = null; // This server keeps photos.
    const url = "https://www.arla.se/recept/linsgryta/";
    const json = { ...DRAFT, title: "Linsgryta", leftOut: [], source: { url, site: "arla.se" }, photo: SOUP.toString("base64") };
    server.answers[DRAFTED] = { json };
    await page.goto("/add");
    await page.getByRole("textbox").fill(url);
    await page.getByRole("button", { name: "Get the recipe" }).click();
    await page.getByLabel("Name of the dish").fill("Vår linsgryta");
    let answer = () => {};
    const held = new Promise<void>((go) => (answer = go));
    await page.route("**/api/recipes/draft", async (route) => {
      await held;
      await route.fulfill({ json });
    });
    const asked = page.waitForRequest("**/api/recipes/draft");
    await page.reload();
    await asked;
    const file = readable ? readFileSync("tests/fixtures/soup.webp") : Buffer.from("not a picture");
    await page.getByLabel("Photo of the dish").setInputFiles({ name: "a.jpg", mimeType: "image/jpeg", buffer: file });
    const kept = () => page.evaluate(() => JSON.stringify(localStorage).includes('picture\\":true'));
    if (readable) await expect.poll(kept).toBe(false);
    else await expect(page.getByText("That picture couldn’t be read")).toBeVisible();
    answer();
    await expect(page.locator(".edit-hero canvas")).toHaveJSProperty("width", 480);
    expect(await kept()).toBe(!readable);
    await page.getByRole("button", { name: "Save recipe" }).click();
    await expect.poll(() => server.writes.filter((w) => w.method === "PUT").length).toBe(1);
  });

test("deleting a recipe first names the coming days that lose it, and who else does", async ({ page, server }) => {
  server.household = { ...server.household, members: [...server.household.members, memberOf("Alex Prov", "github")] };
  const planned = (day_of_week: number, meal_type: string) => ({ day_of_week, meal_type, recipe_id: 2, servings_override: null, note: null });
  // Today is Wednesday: Monday has been.
  server.week = [planned(0, "dinner"), planned(2, "dinner"), planned(5, "lunch")];
  await page.goto("/recipes/2");
  await page.getByRole("button", { name: "More", exact: true }).click();
  await page.getByRole("button", { name: "Delete recipe" }).click();
  const sheet = page.getByRole("dialog");
  await expect(sheet.getByRole("listitem")).toHaveText(["Wednesday 4 November", "Saturday 7 November (lunch)"]);
  await expect(sheet).toContainText("It disappears for Alex Prov too.");
});

test("deleting a recipe nobody planned, or when the days can't be fetched, says so", async ({ page, server }) => {
  server.week = [];
  await page.goto("/recipes/2");
  const ask = async () => {
    await page.getByRole("button", { name: "More", exact: true }).click();
    await page.getByRole("button", { name: "Delete recipe" }).click();
  };
  await ask();
  const sheet = page.getByRole("dialog");
  await expect(sheet).toContainText("It isn’t planned for any coming day.");
  await expect(sheet).not.toContainText("It disappears for");
  await sheet.getByRole("button", { name: "Keep it" }).click();
  server.answers["GET /api/meal-plan/planned/2"] = { status: 500, json: { error: "no" } };
  await ask();
  await expect(sheet).toContainText("Couldn’t check which coming days it is planned for.");
  await expect(sheet.locator(".danger-btn")).toBeEnabled();
});

test("a recipe can be deleted when the days it is planned for never come", async ({ page, server }) => {
  await page.route("**/api/meal-plan/planned/*", () => {});
  await page.goto("/recipes/2");
  await page.getByRole("button", { name: "More", exact: true }).click();
  await page.getByRole("button", { name: "Delete recipe" }).click();
  const sheet = page.getByRole("dialog");
  await expect(sheet.locator(".danger-btn")).toBeDisabled();
  await expect(sheet).toContainText("Couldn’t check which coming days it is planned for.", { timeout: 8000 });
  await sheet.locator(".danger-btn").click();
  await expect.poll(() => server.recipes.some((r) => r.id === 2)).toBe(false);
});
