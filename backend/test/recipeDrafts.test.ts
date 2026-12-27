import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import express from "express";
import sharp from "sharp";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { once } from "node:events";
import { afterAll, afterEach, beforeAll, describe, expect, it, jest } from "@jest/globals";

// A recipe drafted from a link, or read from a file, and then saved: where it comes
// from is kept, and saving it again finds the first copy.
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "dp-drafts-"));
process.env.DATA_DIR = dataDir;
process.env.IMPORT_RATE_LIMIT_MAX = "2";

let instructions = "Stir.";
let picture: Buffer | null = null;
jest.unstable_mockModule("../src/services/importProcess.js", () => ({
  importRecipeFromUrl: async (url: string) => ({
    title: "Made-up soup",
    servings: 4,
    instructions,
    ingredients: [{ rawText: "1 tsk salt", quantity: 1, unit: "tsk", name: "salt", category: "Pantry" }],
    shortenedIngredients: 0,
    sourceUrl: url,
    sourceSite: "example.com",
    picture,
  }),
  readPastedRecipe: async () => ({ title: "Pasted" }),
}));

let db: typeof import("../src/db.js")["db"];
const servers: Server[] = [];
let app = "";
let asUser = "";

async function listen(handler: express.Express): Promise<string> {
  const server = handler.listen(0, "127.0.0.1");
  await once(server, "listening");
  servers.push(server);
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/recipes`;
}

const post = async (url: string, body: unknown, user = 1) => {
  const res = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json", "x-user": String(user) },
    body: JSON.stringify(body),
  });
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
};
const count = () => db.prepare("SELECT COUNT(*) FROM recipe").pluck().get();

beforeAll(async () => {
  ({ db } = await import("../src/db.js"));
  const { recipesRouter } = await import("../src/routes/recipes.js");
  const { createApp } = await import("../src/app.js");
  for (const id of [1, 2]) {
    db.prepare("INSERT INTO user (id, provider, provider_subject, display_name) VALUES (?, 'test', ?, 'Tester')").run(id, `u${id}`);
  }
  const withUser = express();
  withUser.use(express.json());
  withUser.use((req, _res, next) => {
    (req as { user?: { id: number } }).user = { id: Number(req.headers["x-user"]) };
    next();
  });
  withUser.use("/api/recipes", recipesRouter);
  asUser = await listen(withUser);
  app = await listen(createApp());
}, 120_000);

afterEach(() => {
  delete process.env.MAX_RECIPES_PER_USER;
  instructions = "Stir.";
  db.exec("DELETE FROM recipe");
});

afterAll(async () => {
  await Promise.all(servers.map((s) => new Promise<void>((done) => s.close(() => done()))));
  db.close();
  fs.rmSync(dataDir, { recursive: true, force: true });
  delete process.env.IMPORT_RATE_LIMIT_MAX;
});

const KEY = "a1".repeat(32);
const recipe = (over: Record<string, unknown> = {}) => ({
  title: "Made-up soup",
  servings: 4,
  instructions: "Stir.",
  ingredients: [{ rawText: "1 tsk salt", quantity: 1, unit: "tsk", name: "salt" }],
  ...over,
});

describe("a draft from a link", () => {
  it("says where it comes from, and saves nothing", async () => {
    expect(await post(`${asUser}/draft`, { url: " https://www.example.com/soup " })).toEqual({
      status: 200,
      body: {
        title: "Made-up soup",
        servings: 4,
        instructions: "Stir.",
        ingredients: [{ rawText: "1 tsk salt", quantity: 1, unit: "tsk", name: "salt", category: "Pantry" }],
        shortenedIngredients: 0,
        leftOut: [],
        source: { url: "https://www.example.com/soup", site: "example.com" },
        photo: null,
      },
    });
    expect(count()).toBe(0);
  });

  it("brings the page's picture as our own WebP, and does without one that can't be read", async () => {
    const draft = async () => (await post(`${asUser}/draft`, { url: "https://www.example.com/soup" })).body.photo;
    try {
      picture = await sharp({ create: { width: 900, height: 600, channels: 3, background: "#c84" } }).jpeg().toBuffer();
      const photo = Buffer.from((await draft()) as string, "base64");
      expect(await sharp(photo).metadata()).toMatchObject({ format: "webp", width: 900, height: 600 });
      picture = Buffer.from("\xff\xd8\xff nonsense", "latin1");
      expect(await draft()).toBeNull();
    } finally {
      picture = null;
    }
    expect(count()).toBe(0);
  }, 30_000);

  it("obeys the size and count limits", async () => {
    instructions = "x".repeat(20_001);
    expect((await post(`${asUser}/draft`, { url: "https://www.example.com/soup" })).status).toBe(400);
    for (const url of ["", " ", 7, null, `https://x.se/${"a".repeat(2048)}`]) {
      expect((await post(`${asUser}/draft`, { url })).status).toBe(400);
    }
    process.env.MAX_RECIPES_PER_USER = "1";
    await post(asUser, recipe());
    expect((await post(`${asUser}/draft`, { url: "https://www.example.com/soup" })).status).toBe(429);
  });

  it("shares the import limit, and a paste keeps its own", async () => {
    const url = "https://www.example.com/soup";
    expect((await post(`${app}/draft`, { url })).status).toBe(200);
    expect((await post(`${app}/import`, { url })).status).toBe(201);
    expect((await post(`${app}/draft`, { url })).status).toBe(429);
    expect((await post(`${app}/import`, { url })).status).toBe(429);
    expect((await post(`${app}/draft`, { text: "Soup" })).status).toBe(200);
  });
});

describe("saving where a recipe comes from", () => {
  it("keeps the address and reads the site from it", async () => {
    const saved = await post(asUser, recipe({ sourceUrl: "https://www.example.com/soup", sourceSite: "elsewhere.se" }));
    expect(saved).toMatchObject({ status: 201, body: { source_url: "https://www.example.com/soup", source_site: "example.com" } });
    expect(await post(asUser, recipe())).toMatchObject({ status: 201, body: { source_url: null, source_site: null } });
  });

  it("refuses anything but a web address", async () => {
    for (const sourceUrl of ["javascript:alert(1)", "data:text/html,x", "/soup", "grandma", 7, {}]) {
      expect((await post(asUser, recipe({ sourceUrl }))).status).toBe(400);
    }
    expect(count()).toBe(0);
  });

  it("ignores a photo token, which this server never hands out", async () => {
    expect(await post(asUser, recipe({ photoToken: "gone" }))).toMatchObject({ status: 201, body: { photo: null } });
  });
});

describe("saving a recipe from a file again", () => {
  it("answers with the first copy and adds nothing, also after an edit", async () => {
    const first = await post(asUser, recipe({ importKey: KEY }));
    expect(first).toMatchObject({ status: 201, body: { import_key: KEY } });
    const edited = await fetch(`${asUser}/${first.body.id}`, {
      method: "PUT",
      headers: { "content-type": "application/json", "x-user": "1" },
      body: JSON.stringify(recipe({ title: "Our soup" })),
    });
    expect(edited.status).toBe(200);
    expect(await post(asUser, recipe({ importKey: KEY }))).toMatchObject({ status: 200, body: { id: first.body.id, title: "Our soup" } });
    expect(count()).toBe(1);
    const list = await (await fetch(asUser, { headers: { "x-user": "1" } })).json();
    expect(list).toMatchObject([{ import_key: KEY }]);
  });

  it("makes one of two sent at once", async () => {
    const both = await Promise.all([1, 2].map(() => post(asUser, recipe({ importKey: KEY }))));
    expect(both.map(({ status }) => status).sort()).toEqual([200, 201]);
    expect(count()).toBe(1);
  });

  it("keeps households apart", async () => {
    const mine = await post(asUser, recipe({ importKey: KEY }), 1);
    const theirs = await post(asUser, recipe({ importKey: KEY }), 2);
    expect([mine.status, theirs.status]).toEqual([201, 201]);
    expect(theirs.body.id).not.toBe(mine.body.id);
  });

  it("finds what is there when the household is full, and refuses what isn't", async () => {
    process.env.MAX_RECIPES_PER_USER = "1";
    await post(asUser, recipe({ importKey: KEY }));
    expect((await post(asUser, recipe({ importKey: KEY }))).status).toBe(200);
    expect((await post(asUser, recipe({ importKey: "b2".repeat(32) }))).status).toBe(429);
  });

  it("saves it again once it was deleted", async () => {
    const { body } = await post(asUser, recipe({ importKey: KEY }));
    await fetch(`${asUser}/${body.id}`, { method: "DELETE", headers: { "x-user": "1" } });
    expect((await post(asUser, recipe({ importKey: KEY }))).status).toBe(201);
  });

  it("refuses a key that is no hash", async () => {
    for (const importKey of ["", "x", KEY.toUpperCase(), `${KEY}0`, 7, [KEY]]) {
      expect((await post(asUser, recipe({ importKey }))).status).toBe(400);
    }
  });
});
