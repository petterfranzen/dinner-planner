import { afterAll, beforeAll, describe, expect, it, jest } from "@jest/globals";
import fs from "node:fs";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";

// The whole way: the app, the route and the real import process.
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "dp-paste-"));
let server: Server;
let base = "";

const send = async (route: string, body: unknown) => {
  const res = await fetch(`${base}/api/recipes${route}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
};
const saved = async () => (await (await fetch(`${base}/api/recipes`)).json()) as unknown[];

beforeAll(async () => {
  process.env.DATA_DIR = dataDir;
  process.env.IMPORT_RATE_LIMIT_MAX = "100";
  jest.spyOn(console, "log").mockImplementation(() => undefined); // the phase markers
  const { createApp } = await import("../src/app.js");
  server = createApp().listen(0, "127.0.0.1");
  await new Promise((done) => server.once("listening", done));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}, 60_000);

afterAll(async () => {
  await new Promise((done) => server.close(done));
  const { db } = await import("../src/db.js");
  db.close();
  fs.rmSync(dataDir, { recursive: true, force: true });
  delete process.env.IMPORT_RATE_LIMIT_MAX;
  jest.restoreAllMocks();
});

describe("POST /api/recipes/draft", () => {
  it("answers with a draft and saves nothing", async () => {
    const { status, body } = await send("/draft", { text: "Köttsoppa\nIngredienser\n4 port\n2 dl mjölk\nGör så här\nKoka." });
    expect(status).toBe(200);
    expect(body).toMatchObject({ title: "Köttsoppa", servings: 4, instructions: "Koka.", ingredients: [{ name: "mjölk", unit: "dl" }] });
    expect(await saved()).toEqual([]);
  }, 30_000);

  it("reads about as much as a request may hold", async () => {
    const text = `Soup\nIngredients\n1 dl milk\nMethod\nStir.\nComments\n${"Lovely soup.\n".repeat(35_000)}`;
    expect(await send("/draft", { text })).toMatchObject({ status: 200, body: { instructions: "Stir." } });
    expect((await send("/draft", { text: text + text })).status).toBe(413);
  }, 30_000);

  it("refuses what it can't read, plainly", async () => {
    expect(await send("/draft", { text: "hello" })).toMatchObject({ status: 422, body: { error: expect.stringContaining("list of ingredients") } });
    for (const text of ["  ", undefined, 7, ["1 dl milk"]]) expect((await send("/draft", { text })).status).toBe(400);
  }, 30_000);
});

describe("POST /api/recipes/import", () => {
  it.each(["https://www.ica.se/recept/x-1/", "https://www.bbcgoodfood.com/recipes/x", "https://example.com/recipe"])(
    "answers 422 for %s and names the other way",
    async (url) => {
      expect(await send("/import", { url })).toMatchObject({
        status: 422,
        body: { error: expect.stringContaining('paste it under "Paste a copied recipe"') },
      });
    },
  );
});
