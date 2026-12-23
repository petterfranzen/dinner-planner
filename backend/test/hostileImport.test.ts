import { afterAll, beforeAll, describe, expect, it, jest } from "@jest/globals";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { importRecipeFromUrl, type ImportOptions } from "../src/services/importProcess.js";
import { downloadRecipe, pinnedFetch } from "../src/services/recipeImport.js";
import { parseRecipePage } from "../src/services/recipePage.js";
import { parseIngredientLine } from "../src/services/ingredientParser.js";

const URL_OK = "https://arla.se/recept/x";
const downloadPage = (html: string) =>
  downloadRecipe(URL_OK, { fetchImpl: async () => new Response(html), resolve: async () => ["93.184.216.34"] });
const script = (name: string) => new URL(`./fixtures/${name}Import.mjs`, import.meta.url);
const importWith = (name: string, owner: number, options: ImportOptions = {}) =>
  importRecipeFromUrl(URL_OK, owner, { script: script(name), ...options });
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

describe("an import that goes wrong in its process", () => {
  const TOO_COMPLEX = { status: 422, message: expect.stringContaining("too complicated to import") };

  it("is refused when it answers with nonsense", async () => {
    await expect(importWith("garbled", 1)).rejects.toThrow("no readable answer");
    await expect(importWith("quick", 1)).resolves.toMatchObject({ title: "Quick" }); // its place is free again
  });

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
      const stuck = importWith("stuck", 1, { timeoutMs: 3000 }).finally(() => (done = true));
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
    await expect(importWith("greedy", 1, { timeoutMs: 60_000 })).rejects.toMatchObject(TOO_COMPLEX);
    expect(await importWith("quick", 1)).toMatchObject({ title: "Quick", sourceUrl: URL_OK, sourceSite: "arla.se" });
  }, 90_000);

  it("is stopped while it still downloads, and told so", async () => {
    await expect(importWith("silent", 1, { timeoutMs: 1000 })).rejects.toMatchObject({
      status: 422, // not a 502 or 504: Cloudflare replaces their body
      message: expect.stringContaining("took too long to respond"),
    });
  }, 30_000);
});

describe("taking turns", () => {
  const stuck = (owner: number) => importWith("stuck", owner, { timeoutMs: 3000 }).catch(() => "stopped");

  it("two run at once, one per user, and one that waits too long is told so", async () => {
    const order: string[] = [];
    const note = (name: string) => (result: unknown) => {
      order.push(name);
      return result;
    };
    const slow = [stuck(1).then(note("slow")), stuck(1).then(note("slow"))]; // one user, so one place
    await importWith("quick", 2).then(note("other user"));
    const third = stuck(3).then(note("slow")); // now both places are taken
    const waiting = importWith("quick", 4, { waitMs: 100 }).catch((err) => err).then(note("told"));
    expect(await waiting).toMatchObject({ status: 503, message: expect.stringContaining("try again in a minute") });
    await importWith("quick", 5).then(note("next in line"));
    await Promise.all([...slow, third]);
    expect(order.slice(0, 2)).toEqual(["other user", "told"]);
    expect(order).toContain("next in line");
  }, 30_000);

  it("a user's third is refused, another user's is not, and places come back", async () => {
    const two = [importWith("quick", 1), importWith("quick", 1)];
    await expect(importWith("quick", 1)).rejects.toMatchObject({
      status: 429,
      message: expect.stringContaining("already have 2 imports under way"),
    });
    await Promise.all([...two, importWith("quick", 2)]);
    await expect(importWith("stuck", 1, { timeoutMs: 100 })).rejects.toThrow();
    await Promise.all([importWith("quick", 1), importWith("quick", 1)]);
  }, 30_000);

  it("the line has an end", async () => {
    // Refused at once, before anything is started: 2 running and 100 waiting.
    const all = Array.from({ length: 103 }, (_, i) => importWith("quick", i, { waitMs: 50 }).catch((err) => err.status));
    expect(await all[102]).toBe(503);
    await Promise.all(all);
  }, 30_000);
});

// Only the built file has these limits, as tsx needs more (CI builds before it tests).
const built = new URL("../dist/services/importProcess.js", import.meta.url);
(fs.existsSync(built) ? describe : describe.skip)("the built import process", () => {
  it("runs, and cannot read the server's environment", async () => {
    const { importRecipeFromUrl: run } = (await import(built.href)) as { importRecipeFromUrl: typeof importRecipeFromUrl };
    const dir = fs.mkdtempSync(new URL("../dist/", import.meta.url).pathname);
    const nosy = path.join(dir, "nosy.mjs");
    fs.writeFileSync(
      nosy,
      `import fs from "node:fs"; let code; try { fs.readFileSync("/proc/" + process.ppid + "/environ"); } catch (err) { code = err.code; }
       console.log(JSON.stringify({ refused: String(code), status: 418 }));`,
    );
    try {
      await expect(run(URL_OK, 1, { script: new URL(`file://${nosy}`) })).rejects.toMatchObject({ message: "ERR_ACCESS_DENIED" });
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }, 30_000);
});

describe("a body sent in tiny pieces", () => {
  it("is read", async () => {
    const page = Buffer.from(recipe({ name: "Köttbullar" }));
    const pieces = new ReadableStream<Uint8Array>({
      start(controller) {
        for (const byte of page) controller.enqueue(Uint8Array.of(byte));
        controller.close();
      },
    });
    const fetchImpl = async () => new Response(pieces);
    expect((await downloadRecipe(URL_OK, { fetchImpl, resolve: async () => ["93.184.216.34"] })).title).toBe("Köttbullar");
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
        const attempt = downloadRecipe(URL_OK, {
          resolve,
          // The first answer is a redirect; anything after it is the real thing.
          fetchImpl: (url, address) => {
            if (!first) return pinnedFetch(url, address);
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
    const result = await downloadPage(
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
    });
    expect(result.ingredients.map((i) => [i.quantity, i.unit, i.name])).toEqual([
      [500, "g", "potatoes, peeled"],
      [2, null, "leeks"],
      [1.5, "dl", "cream"],
      [null, null, "salt and pepper"],
    ]);
  });

  it("a method in one HTML string, and a numeric yield", async () => {
    const result = await downloadPage(
      page(recipe({ recipeYield: 8, recipeInstructions: "<p>Mix <b>everything</b>.</p><p>Bake.<br />Cool.</p>\nServe." })),
    );
    expect(result.servings).toBe(8);
    expect(result.instructions).toBe("Mix everything.\nBake.\nCool.\nServe.");
  });

  it("a < or > between numbers is not a tag", async () => {
    const recipeInstructions = "Bake if < 200 C and > 100 C.<br>Then <b>rest</b><!-- x --> 5 min.";
    const { instructions } = await downloadPage(recipe({ recipeInstructions }));
    expect(instructions).toBe("Bake if < 200 C and > 100 C.\nThen rest 5 min.");
  });

  it("servings that make no sense become the default", async () => {
    for (const recipeYield of ["0", "9".repeat(400), "a crowd", null, {}]) {
      expect(parseRecipePage(recipe({ recipeYield })).servings).toBe(4);
    }
  });

  it("over-long ingredient lines are shortened and counted, not refused", async () => {
    const remark = "a good handful of mixed fresh herbs such as parsley and dill ".repeat(4).trim(); // 243 characters
    const result = await downloadPage(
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
