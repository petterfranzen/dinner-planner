import { expect, test } from "./kitchen";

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
  await expect(page.getByRole("list", { name: "For this step" })).toContainText("1,1 kg".replace(",", "."));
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
  await expect(page.getByText("It didn't say how many it serves, so it is 4 for now.")).toBeVisible();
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

test("a link the site refuses leads to pasting, and an imported one can be let go", async ({ page, server }) => {
  server.answers["POST /api/recipes/import"] = { status: 422, json: { error: "Refused." } };
  await page.goto("/add");
  await page.getByRole("textbox").fill("https://www.ica.se/recept/x-1/");
  await page.getByRole("button", { name: "Get the recipe" }).click();
  await expect(page.getByRole("alert")).toContainText("select all of it, copy, and paste the text here");
  await expect(page.getByRole("textbox")).toHaveValue("https://www.ica.se/recept/x-1/");

  server.answers["POST /api/recipes/import"] = { status: 201, json: { ...server.recipes[2], shortenedIngredients: 1 } };
  await page.getByRole("button", { name: "Get the recipe" }).click();
  await expect(page.getByText("A very long ingredient line was shortened.")).toBeVisible();
  await page.getByRole("button", { name: "Don’t keep it" }).click();
  await expect.poll(() => server.recipes.length).toBe(2);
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

test("a photo of one's own takes the place of the drawing, in this browser only", async ({ page, server }) => {
  await page.goto("/recipes/3");
  await page.getByRole("button", { name: "More", exact: false }).first().click();
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");
  await page.getByLabel("Photo of the dish").setInputFiles({ name: "p.png", mimeType: "image/png", buffer: png });
  await expect(page.locator(".recipe-hero .photo")).toBeVisible();
  expect(server.writes).toEqual([]);
});
