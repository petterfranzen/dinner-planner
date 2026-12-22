import { afterAll, beforeAll, describe, expect, it, jest } from "@jest/globals";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { importRecipeFromUrl, pinnedFetch, type RecipeImportOptions } from "../src/services/recipeImport.js";
import { parseRecipePage } from "../src/services/recipePage.js";
import { parseIngredientLine } from "../src/services/ingredientParser.js";

const URL_OK = "https://arla.se/recept/x";
const importPage = (html: string, options: RecipeImportOptions = {}) =>
  importRecipeFromUrl(URL_OK, {
    fetchImpl: async () => new Response(html),
    resolve: async () => ["93.184.216.34"],
    ...options,
  });
const ld = (json: string) => `<script type="application/ld+json">${json}</script>`;
const recipe = (fields: object) =>
  ld(JSON.stringify({ "@type": "Recipe", name: "Soup", recipeIngredient: ["1 dl milk"], ...fields }));

beforeAll(() => {
  jest.spyOn(console, "log").mockImplementation(() => undefined); // the phase markers
});
afterAll(() => {
  jest.restoreAllMocks();
});

describe("hostile pages take time in proportion to their size", () => {
  const SIZE = 2_000_000; // about the largest page the importer reads
  const fill = (piece: string, size = SIZE) => piece.repeat(Math.floor(size / piece.length));
  const pages: [string, () => string][] = [
    ["script tags that never end", () => fill("<script ")],
    ["JSON-LD scripts that are never closed", () => fill('<script type="application/ld+json">')],
    ["one script tag full of types", () => `<script ${fill("type= ")}`],
    ["a script tag full of spaces", () => `<script type${fill(" ")}`],
    ["many broken blocks", () => fill(ld("x"))],
    ["instructions of <", () => recipe({ recipeInstructions: fill("<") })],
    ["instructions of unfinished <br", () => recipe({ recipeInstructions: fill("<br ") })],
    ["arrays a hundred thousand deep", () => ld("[".repeat(100_000) + "]".repeat(100_000))],
    ["graphs a hundred thousand deep", () => ld('{"@graph":['.repeat(150_000) + "]}".repeat(150_000))],
    [
      "sections thousands deep",
      () =>
        ld(
          '{"@type":"Recipe","recipeIngredient":["a"],"recipeInstructions":' +
            '{"@type":"HowToSection","itemListElement":['.repeat(40_000) + "]}".repeat(40_000) + "}",
        ),
    ],
    [
      "a long list deep inside arrays",
      () => ld(`{"@type":"Recipe","recipeIngredient":${"[".repeat(4000)}${fill('"a",')}"a"${"]".repeat(4000)}}`),
    ],
    ["an ingredient of digits", () => recipe({ recipeIngredient: [fill("1")] })],
    ["an ingredient of spaces", () => recipe({ recipeIngredient: [`1${fill(" ")}x`] })],
    ["servings of digits", () => recipe({ recipeYield: fill("9") })],
  ];

  // Each takes well under a second. The old parser needed minutes for some and
  // overflowed the call stack on others, so ten seconds tells them apart. It is
  // processor time, which a busy machine doesn't stretch.
  it.each(pages)("%s", (_name, page) => {
    const html = page();
    const started = process.cpuUsage();
    try {
      const { ingredients } = parseRecipePage(html);
      expect(ingredients.length).toBeGreaterThan(0);
    } catch (err) {
      expect(err).toMatchObject({ status: expect.any(Number), message: expect.stringMatching(/recipe|instructions/i) });
    }
    const { user, system } = process.cpuUsage(started);
    expect((user + system) / 1000).toBeLessThan(10_000);
  }, 700_000);
});

describe("a page that defeats the parser anyway", () => {
  const script = (name: string) => new URL(`./fixtures/${name}Parser.mjs`, import.meta.url);
  const TOO_COMPLEX = { status: 422, message: expect.stringContaining("too complicated to import") };

  it("does not keep other requests waiting, and is stopped", async () => {
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "dp-hostile-"));
    process.env.DATA_DIR = dataDir;
    const { createApp } = await import("../src/app.js");
    const { db } = await import("../src/db.js");
    const server = createApp().listen(0, "127.0.0.1");
    await new Promise((done) => server.once("listening", done));
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    try {
      let done = false;
      const stuck = importPage("x", { parse: { script: script("stuck"), timeoutMs: 3000 } }).finally(() => (done = true));
      const refused = expect(stuck).rejects.toMatchObject(TOO_COMPLEX);
      let answered = 0;
      while (!done) {
        expect((await fetch(`${base}/api/recipes`)).status).toBe(200);
        answered += 1;
      }
      await refused;
      // On one thread not even the second request would be answered.
      expect(answered).toBeGreaterThan(5);
    } finally {
      await new Promise((closed) => server.close(closed));
      db.close();
      fs.rmSync(dataDir, { recursive: true, force: true });
    }
  }, 30_000);

  it("is stopped when it takes too much memory, and the next import works", async () => {
    await expect(importPage("x", { parse: { script: script("greedy"), timeoutMs: 60_000 } })).rejects.toMatchObject(TOO_COMPLEX);
    expect((await importPage(recipe({}))).title).toBe("Soup");
  }, 90_000);
});

describe("one page at a time", () => {
  const stuck = { script: new URL("./fixtures/stuckParser.mjs", import.meta.url), timeoutMs: 3000 };

  it("a page that downloads slowly does not hold up other imports", async () => {
    let finish = (_: Response) => {};
    const slow = importPage("", { fetchImpl: () => new Promise((resolve) => (finish = resolve)), timeoutMs: 60_000 });
    expect((await importPage(recipe({ name: "Quick" }))).title).toBe("Quick"); // while the slow one still loads
    finish(new Response(recipe({ name: "Slow" })));
    expect((await slow).title).toBe("Slow");
  }, 30_000);

  it("an import that waits too long is told so, and the next in line still runs", async () => {
    const order: string[] = [];
    const first = importPage("x", { parse: stuck }).catch(() => order.push("stopped"));
    const waiting = importPage(recipe({}), { parse: { waitMs: 100 } }).catch((err) => {
      order.push("told");
      return err;
    });
    const last = importPage(recipe({ name: "Last" }));
    expect(await waiting).toMatchObject({ status: 503, message: expect.stringContaining("try again in a minute") });
    await first;
    expect(order).toEqual(["told", "stopped"]);
    expect((await last).title).toBe("Last");
  }, 30_000);
});

describe("a body sent in tiny pieces", () => {
  it("is read when it is a normal number of them, and refused when it isn't", async () => {
    const html = recipe({ name: "Köttbullar" });
    const inPieces = (bytes: Buffer) => async () =>
      new Response(
        new ReadableStream<Uint8Array>({
          start(controller) {
            for (let i = 0; i < bytes.length; i += 1) controller.enqueue(bytes.subarray(i, i + 1));
            controller.close();
          },
        }),
      );
    expect((await importPage("", { fetchImpl: inPieces(Buffer.from(html)) })).title).toBe("Köttbullar");
    await expect(importPage("", { fetchImpl: inPieces(Buffer.alloc(30_000, " ")) })).rejects.toMatchObject({ status: 413 });
  });
});

describe("internal addresses, over the real transport", () => {
  it("a redirect to a host that now resolves to an internal address is never connected to", async () => {
    let internalHits = 0;
    const internal = http.createServer((_req, res) => {
      internalHits += 1;
      res.end(recipe({}));
    });
    await new Promise<void>((done) => internal.listen(0, "127.0.0.1", done));
    const { port } = internal.address() as AddressInfo;
    // Public when first asked for, internal ever after.
    const asked = new Map<string, number>();
    const resolve = async (host: string) => {
      const times = asked.get(host) ?? 0;
      asked.set(host, times + 1);
      return times === 0 ? ["93.184.216.34"] : ["127.0.0.1"];
    };
    const targets = [`http://arla.se:${port}/`, `http://127.0.0.1:${port}/`, `http://2130706433:${port}/`, `http://[::ffff:7f00:1]:${port}/`];
    try {
      for (const location of targets) {
        asked.clear();
        let first = true;
        const attempt = importRecipeFromUrl(URL_OK, {
          resolve,
          // The first answer is a redirect; anything after it is the real thing.
          fetchImpl: (url, init) => {
            if (!first) return pinnedFetch(url, init);
            first = false;
            return Promise.resolve(new Response(null, { status: 302, headers: { location } }));
          },
        });
        await expect(attempt).rejects.toThrow(/private or internal/i);
      }
      expect(internalHits).toBe(0);
    } finally {
      await new Promise((done) => internal.close(done));
    }
  });
});

describe("real-looking recipe pages", () => {
  const page = (head: string) =>
    `<!doctype html><html lang="en"><head><title>x</title><script>window.dataLayer=[];if(1<2){}</script>${head}` +
    `<script async src="/app.js"></script></head><body><h1>x</h1><p>1 < 2</p></body></html>`;

  it("a graph of nodes, a two-type recipe and sections of steps", async () => {
    const result = await importPage(
      page(
        ld("{ broken") +
          `<script data-id="1" type='application/ld+json' class="seo">${JSON.stringify({
            "@context": "https://schema.org",
            "@graph": [
              { "@type": "WebSite", name: "A food site" },
              { "@type": "BreadcrumbList", itemListElement: [{ "@type": "ListItem", name: "Pies" }] },
              {
                "@type": ["Recipe", "NewsArticle"],
                name: "Leek & potato pie",
                recipeYield: ["6", "6 servings"],
                recipeIngredient: ["500g potatoes, peeled", "2 leeks", "1 ½ dl cream", "salt and pepper"],
                recipeInstructions: [
                  {
                    "@type": "HowToSection",
                    name: "Filling",
                    itemListElement: [
                      { "@type": "HowToStep", text: "Boil the potatoes." },
                      { "@type": "HowToStep", text: "Fry the leeks." },
                    ],
                  },
                  { "@type": "HowToStep", name: "Bake for 30 minutes." },
                ],
              },
            ],
          })}</script>`,
      ),
    );
    expect(result).toMatchObject({
      title: "Leek & potato pie",
      servings: 6,
      instructions: "Filling:\nBoil the potatoes.\nFry the leeks.\nBake for 30 minutes.",
      shortenedIngredients: 0,
      sourceSite: "arla.se",
    });
    expect(result.ingredients.map((i) => [i.quantity, i.unit, i.name])).toEqual([
      [500, "g", "potatoes, peeled"],
      [2, null, "leeks"],
      [1.5, "dl", "cream"],
      [null, null, "salt and pepper"],
    ]);
  });

  it("a method in one HTML string, and a numeric yield", async () => {
    const result = await importPage(
      page(recipe({ recipeYield: 8, recipeInstructions: "<p>Mix <b>everything</b>.</p><p>Bake.<br />Cool.</p>\nServe." })),
    );
    expect(result.servings).toBe(8);
    expect(result.instructions).toBe("Mix everything.\nBake.\nCool.\nServe.");
  });

  it("servings that make no sense become the default", async () => {
    for (const recipeYield of ["0", "9".repeat(400), "a crowd", null, {}]) {
      expect(parseRecipePage(recipe({ recipeYield })).servings).toBe(4);
    }
  });

  it("over-long ingredient lines are shortened and counted, not refused", async () => {
    const remark = "a good handful of mixed fresh herbs such as parsley and dill ".repeat(4).trim(); // 243 characters
    const result = await importPage(
      page(recipe({ recipeIngredient: ["2 dl milk", remark, `3 dl ${"very ".repeat(200)}cold water`, "🍝".repeat(400)] })),
    );
    expect(result.shortenedIngredients).toBe(3);
    const [milk, herbs, water, pasta] = result.ingredients;
    expect(milk).toMatchObject({ name: "milk", rawText: "2 dl milk" });
    expect(herbs.rawText).toBe(remark); // still whole in the recipe
    expect(herbs.name).toMatch(/^a good handful of .*[a-z]…$/);
    expect(remark.startsWith(`${herbs.name.slice(0, -1)} `)).toBe(true); // cut between words
    expect(water).toMatchObject({ quantity: 3, unit: "dl" });
    for (const { name, rawText } of [herbs, water, pasta]) {
      expect(name.length).toBeLessThanOrEqual(200);
      expect(rawText.length).toBeLessThanOrEqual(500);
      expect(() => encodeURIComponent(name + rawText)).not.toThrow(); // it does on half an emoji
    }
  });

  it("a word every JavaScript object has is not a unit", () => {
    expect(parseIngredientLine("2 constructor bricks")).toMatchObject({ unit: null, name: "constructor bricks" });
  });
});
