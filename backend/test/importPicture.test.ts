import { afterAll, beforeAll, describe, expect, it, jest } from "@jest/globals";
import { Readable } from "node:stream";
import { importRecipeFromUrl } from "../src/services/importProcess.js";
import { downloadPicture, type FetchLike } from "../src/services/recipeImport.js";
import { readRecipePage } from "../src/services/recipePage.js";

// The picture that comes with a recipe from a link.
const PAGE = "https://www.arla.se/recept/soppa/";
const JPEG = Buffer.from("\xff\xd8\xff\xe0 made up", "latin1");
const page = (image: unknown, head = "") =>
  `${head}<script type="application/ld+json">${JSON.stringify({ "@type": "Recipe", name: "Soppa", recipeIngredient: ["1 dl mjölk"], image })}</script>`;
const picturesOf = (html: string) => readRecipePage(html, PAGE).pictures;

beforeAll(() => {
  jest.spyOn(console, "log").mockImplementation(() => undefined); // the phase markers
});
afterAll(() => {
  jest.restoreAllMocks();
});

describe("where a page's picture is", () => {
  it.each([
    ["an address", "https://img.example/a.jpg"],
    ["a list", ["https://img.example/a.jpg"]],
    ["an ImageObject", { "@type": "ImageObject", url: "https://img.example/a.jpg" }],
    ["one with only a contentUrl", [{ "@type": "ImageObject", contentUrl: "https://img.example/a.jpg" }]],
  ])("%s", (_name, image) => {
    expect(picturesOf(page(image))).toEqual(["https://img.example/a.jpg"]);
  });

  it("reads a relative address, and one with an encoded &", () => {
    expect(picturesOf(page(["/b.jpg?w=1&amp;h=2"]))).toEqual(["https://www.arla.se/b.jpg?w=1&h=2"]);
  });

  it("then takes what the page shows when shared, and never more than three", () => {
    const shared = `<meta property="og:title" content="x"><meta content='https://img.example/s.jpg' property='og:image'>`;
    expect(picturesOf(page(undefined, shared))).toEqual(["https://img.example/s.jpg"]);
    const many = Array.from({ length: 50 }, (_, i) => `https://img.example/${i}.jpg`);
    expect(picturesOf(page(many, shared))).toEqual(["https://img.example/0.jpg", "https://img.example/1.jpg", "https://img.example/s.jpg"]);
  });

  it("gives none for nonsense", () => {
    expect(picturesOf(page([1, null, {}, "http://", { url: { a: 1 } }]))).toEqual([]);
  });

  it.each([
    ["meta tags that never end", "<meta "],
    ["meta tags without a picture", "<meta property=og:image >"],
    ["one tag full of contents", "<meta property=og:image content=\"content='"],
  ])("takes time in proportion to the page: %s", (_name, piece) => {
    const html = page(undefined, piece.repeat(Math.floor(2_000_000 / piece.length)));
    const started = process.cpuUsage();
    try {
      picturesOf(html);
    } catch (err) {
      expect(err).toMatchObject({ status: 422 });
    }
    const { user, system } = process.cpuUsage(started);
    expect((user + system) / 1000).toBeLessThan(10_000);
  }, 60_000);
});

describe("fetching it", () => {
  const asked: string[] = [];
  const serve = (answers: Record<string, Response>): FetchLike => async (url) => {
    asked.push(url.href);
    const answer = answers[url.href];
    if (!answer) throw new Error("no such host");
    return answer;
  };
  const resolve = async (host: string) => (host === "inside.example" ? ["10.0.0.5"] : ["93.184.216.34"]);
  const get = (addresses: string[], answers: Record<string, Response>) => {
    asked.length = 0;
    return downloadPicture(addresses, { fetchImpl: serve(answers), resolve });
  };

  it("takes it from another host, also after a redirect", async () => {
    const answers = {
      "https://img.example/a": new Response(null, { status: 302, headers: { location: "https://cdn.example/a.jpg" } }),
      "https://cdn.example/a.jpg": new Response(JPEG),
    };
    expect(await get(["https://img.example/a"], answers)).toEqual(JPEG);
  });

  it("never asks an internal address, or a site that refuses this server", async () => {
    const redirect = new Response(null, { status: 302, headers: { location: "http://169.254.169.254/latest" } });
    const refused = ["http://127.0.0.1/a.jpg", "http://inside.example/a.jpg", "file:///etc/passwd", "data:image/png;base64,AA", "https://assets.ica.se/a.jpg"];
    expect(await get([...refused, "https://img.example/r"], { "https://img.example/r": redirect })).toBeNull();
    expect(asked).toEqual(["https://img.example/r"]);
  });

  it("goes on to the next when one is missing, too large or no picture", async () => {
    const answers = {
      "https://img.example/404": new Response(JPEG, { status: 404 }),
      "https://img.example/large": new Response(JPEG, { headers: { "content-length": "9000000" } }),
      "https://img.example/svg": new Response("<svg onload=alert(1)>", { headers: { "content-type": "image/jpeg" } }),
      "https://img.example/ok": new Response(JPEG),
    };
    expect(await get(Object.keys(answers), answers)).toEqual(JPEG);
    expect(asked).toHaveLength(4);
  });

  it("stops reading one that doesn't say how large it is", async () => {
    let sent = 0;
    const endless = Readable.from((function* () { for (;;) { sent += 1e6; yield Buffer.alloc(1e6, JPEG); } })());
    const fetchImpl: FetchLike = async () => ({ status: 200, headers: { get: () => null }, body: endless });
    expect(await downloadPicture(["https://img.example/a"], { fetchImpl, resolve })).toBeNull();
    expect(sent).toBeLessThan(12e6);
  });
});

describe("the import process's answer", () => {
  const run = (picture: boolean) =>
    importRecipeFromUrl(PAGE, 1, { picture, timeoutMs: 1500, script: new URL("./fixtures/pictureImport.mjs", import.meta.url) });

  it("brings the picture's bytes when asked", async () => {
    expect(await run(true)).toMatchObject({ title: "Soppa", picture: Buffer.from([255, 216, 255, 10, 0, 10]) });
    expect(await run(false)).toMatchObject({ title: "Soppa", picture: null });
  });

  it("keeps the recipe when time runs out during the picture", async () => {
    const script = new URL("./fixtures/slowPictureImport.mjs", import.meta.url);
    expect(await importRecipeFromUrl(PAGE, 1, { picture: true, timeoutMs: 1500, script })).toMatchObject({ title: "Soppa", picture: null });
  });
});
