import { afterAll, beforeAll, beforeEach, expect, it, jest } from "@jest/globals";
import fs from "node:fs";
import type http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { parseRecipePage, RecipeImportError } from "../src/services/recipePage.js";
import { post } from "./browser.js";

// The route's part in a link import; what the two processes do has its own tests.
const importRecipeFromUrl = jest.fn<(url: string) => Promise<object>>();
const pictureFromPage = jest.fn<(url: string) => Promise<object>>();
jest.unstable_mockModule("../src/services/importProcess.js", () => ({
  importRecipeFromUrl,
  readPastedRecipe: jest.fn(),
}));
jest.unstable_mockModule("../src/services/pictureProcess.js", () => ({
  pictureFromPage,
  pictureFromUpload: jest.fn(),
  TOO_LARGE_MESSAGE: "",
}));

const PAGE = "https://arla.se/recept/soppa";
const PICTURE = "https://pictures.example/soup.jpg";
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "dp-photo-import-"));
let server: http.Server;
let base = "";
let db: import("better-sqlite3").Database;

beforeAll(async () => {
  process.env.DATA_DIR = dataDir;
  jest.spyOn(console, "warn").mockImplementation(() => undefined);
  const { createApp } = await import("../src/app.js");
  ({ db } = await import("../src/db.js"));
  server = createApp().listen(0, "127.0.0.1");
  await new Promise((done) => server.once("listening", done));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
beforeEach(() => {
  jest.clearAllMocks();
  importRecipeFromUrl.mockResolvedValue({
    title: "Soppa", servings: 4, instructions: "", ingredients: [], shortenedIngredients: 0,
    pictureUrl: PICTURE, sourceUrl: PAGE, sourceSite: "arla.se",
  });
});
afterAll(() => {
  server.close();
  db.close();
  fs.rmSync(dataDir, { recursive: true, force: true });
});
const run = async () => {
  const res = await fetch(`${base}/api/recipes/import`, post({ url: PAGE }));
  return { status: res.status, body: (await res.json()) as any };
};

it("an imported recipe gets the page's picture, credited to the page", async () => {
  pictureFromPage.mockResolvedValue({ width: 30, height: 20, small: Buffer.from("s"), large: Buffer.from("l") });
  const { status, body } = await run();
  expect(status).toBe(201);
  expect(pictureFromPage.mock.calls[0][0]).toBe(PICTURE);
  expect(body.photo).toMatchObject({ width: 30, height: 20, credit: { site: "arla.se", url: PAGE } });
  expect(body).not.toHaveProperty("pictureUrl");
  expect(db.prepare("SELECT source_url FROM recipe_photo").pluck().get()).toBe(PICTURE);
});

it("a picture that can't be had doesn't cost the recipe", async () => {
  pictureFromPage.mockRejectedValue(new RecipeImportError("no"));
  expect(await run()).toMatchObject({ status: 201, body: { title: "Soppa", photo: null } });
  pictureFromPage.mockResolvedValue({ width: 30, height: 20, small: Buffer.from("s"), large: Buffer.from("m") });
  process.env.MAX_PHOTO_BYTES_TOTAL = "1";
  expect(await run()).toMatchObject({ status: 201, body: { photo: null } });
  delete process.env.MAX_PHOTO_BYTES_TOTAL;
});

it("a page without one isn't asked for it", async () => {
  importRecipeFromUrl.mockResolvedValue({ ...((await importRecipeFromUrl("")) as object), pictureUrl: null });
  expect(await run()).toMatchObject({ status: 201, body: { photo: null } });
  expect(pictureFromPage).not.toHaveBeenCalled();
});

it.each([
  ["https://a.example/1.jpg", "https://a.example/1.jpg"],
  [["https://a.example/1.jpg", "https://a.example/2.jpg"], "https://a.example/1.jpg"],
  [[{ "@type": "ImageObject", url: "/dish.jpg" }], "https://arla.se/dish.jpg"],
  [{ "@type": "ImageObject", contentUrl: "https://a.example/c.jpg" }, "https://a.example/c.jpg"],
  [["data:image/png;base64,AAAA", "javascript:1", 5, null, {}, "https://a.example/ok.jpg"], "https://a.example/ok.jpg"],
  [`https://a.example/${"x".repeat(3000)}`, null],
  [undefined, null],
])("finds the picture in a page's image %j", (image, found) => {
  const recipe = { "@type": "Recipe", name: "Soup", recipeIngredient: ["1 dl milk"], image };
  const page = `<script type="application/ld+json">${JSON.stringify(recipe)}</script>`;
  expect(parseRecipePage(page, PAGE).pictureUrl).toBe(found);
});
