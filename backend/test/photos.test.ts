import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, jest } from "@jest/globals";
import type { Database } from "better-sqlite3";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import sharp from "sharp";
import { Browser, post, put } from "./browser.js";
import { CLIENT_ID, CLIENT_SECRET, startFakeProvider } from "./fakeProvider.js";
import { dishFromPhoto, pictureFromUpload } from "../src/services/pictureProcess.js";

jest.setTimeout(30_000); // each picture starts a process, here through tsx

const CAPS = ["MAX_PHOTO_BYTES_TOTAL", "MAX_PHOTO_BYTES_PER_HOUSEHOLD"];
let fake: Awaited<ReturnType<typeof startFakeProvider>>;
let build: () => import("express").Express;
let db: Database;
let base = "";
let server: http.Server;
let dataDir = "";

const noise = (width: number, height: number, sigma = 40) =>
  sharp({ create: { width, height, channels: 3, background: "#844", noise: { type: "gaussian", mean: 128, sigma } } });
const flat = (width: number, height: number) => sharp({ create: { width, height, channels: 3, background: "#c84" } });

let jpeg: Buffer;
beforeAll(async () => {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "dp-photo-test-"));
  fake = await startFakeProvider();
  Object.assign(process.env, {
    SESSION_SECRET: "s",
    SIGNIN_RATE_LIMIT_MAX: "1000",
    DATA_DIR: dataDir,
    GOOGLE_CLIENT_ID: CLIENT_ID,
    GOOGLE_CLIENT_SECRET: CLIENT_SECRET,
    GOOGLE_ISSUER_URL: fake.url,
  });
  ({ db } = await import("../src/db.js"));
  ({ createApp: build } = await import("../src/app.js"));
  // Lying on its side, with a place and a camera in it.
  jpeg = await flat(2000, 1000)
    .withExif({ IFD0: { Make: "SecretCam" }, IFD3: { GPSLatitude: "59/1 20/1 0/1", GPSLatitudeRef: "N" } })
    .withMetadata({ orientation: 6 })
    .jpeg()
    .toBuffer();
});

beforeEach(async () => {
  for (const name of CAPS) delete process.env[name];
  db.exec("DELETE FROM user; DELETE FROM recipe");
  const app = build();
  server = await new Promise<http.Server>((resolve) => {
    const s = app.listen(0, "127.0.0.1", () => resolve(s));
  });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterEach(() => {
  server.close();
  expect(db.pragma("foreign_key_check")).toEqual([]);
});

afterAll(() => {
  fake.close();
  db.close();
  fs.rmSync(dataDir, { recursive: true, force: true });
});

async function person(name: string): Promise<Browser> {
  Object.assign(fake.profile, { sub: `sub-${name}`, name });
  const browser = new Browser(base);
  await browser.signIn("google");
  return browser;
}
const add = async (who: Browser, title: string) =>
  (await who.json("/api/recipes", post({ title, ingredients: [{ name: "x" }] }))) as { id: number; photo: null };
const upload = (who: Browser, id: number, body: Buffer, type = "image/jpeg") =>
  who.fetch(`/api/recipes/${id}/photo`, { method: "PUT", headers: { "content-type": type }, body: new Uint8Array(body) });
const count = (table: string) => db.prepare(`SELECT COUNT(*) FROM ${table}`).pluck().get();
const fileOf = async (res: Response) => Buffer.from(await res.arrayBuffer());

describe("a recipe's picture", () => {
  it("is stored upright in two sizes, without what the camera wrote in it", async () => {
    const anna = await person("Anna");
    const { id, photo: none } = await add(anna, "Soup");
    expect(none).toBeNull();
    const before = await anna.json(`/api/recipes/${id}`);
    const res = await upload(anna, id, jpeg);
    expect(res.status).toBe(200);
    const photo = (await res.json()) as any;
    expect(photo).toEqual({
      small: expect.stringMatching(new RegExp(`^/api/recipes/${id}/photo/[\\w-]{22}/small$`)),
      large: expect.stringMatching(/\/large$/),
      cropped: false,
      width: 800,
      height: 1600,
      credit: null,
    });
    const after = await anna.json(`/api/recipes/${id}`);
    expect(after).toEqual({ ...before, photo }); // the version too: nobody's edit is held up
    expect((await anna.json("/api/recipes"))[0].photo).toEqual(photo);

    for (const [size, height] of [["small", 480], ["large", 1600]] as const) {
      const got = await anna.fetch(photo[size]);
      expect(got.headers.get("content-type")).toBe("image/webp");
      expect(got.headers.get("cache-control")).toBe("private, max-age=31536000, immutable");
      expect(got.headers.get("vary")).toContain("Cookie"); // nobody else on this device gets it from the browser
      expect(got.headers.get("x-content-type-options")).toBe("nosniff");
      const file = await fileOf(got);
      const meta = await sharp(file).metadata();
      expect(meta).toMatchObject({ format: "webp", height, width: height / 2 });
      for (const kind of ["exif", "xmp", "iptc", "icc"] as const) expect(meta[kind]).toBeUndefined();
      expect(file.includes("SecretCam")).toBe(false);
    }
  });

  it("can be PNG or WebP, whatever it is called, and small ones stay small", async () => {
    const anna = await person("Anna");
    const { id } = await add(anna, "Soup");
    const png = await sharp({ create: { width: 60, height: 40, channels: 4, background: "#0000" } }).png().toBuffer();
    for (const file of [png, await flat(60, 40).webp().toBuffer(), await flat(60, 40).greyscale().jpeg().toBuffer()]) {
      expect(await (await upload(anna, id, file, "image/heic")).json()).toMatchObject({ width: 60, height: 40 });
    }
    expect([count("photo"), count("recipe_photo")]).toEqual([1, 1]); // the earlier ones are gone
  });

  it("says whose it is when it isn't the household's own, until another is put in its place", async () => {
    const anna = await person("Anna");
    const { id } = await add(anna, "Soup");
    const send = (credit: Record<string, string>) =>
      anna.fetch(`/api/recipes/${id}/photo?${new URLSearchParams(credit)}`, { method: "PUT", headers: { "content-type": "image/jpeg" }, body: new Uint8Array(jpeg) });
    const credit = { site: "Åsa Öberg (CC BY-SA 4.0)", url: "https://example.org/wiki/File:Soup.jpg" };
    expect(await (await send(credit)).json()).toMatchObject({ credit });
    expect((await anna.json("/api/recipes"))[0].photo.credit).toEqual(credit);
    for (const bad of [{ site: "A" }, { url: credit.url }, { ...credit, site: " " }, { ...credit, site: "x".repeat(201) }, { ...credit, url: "javascript:alert(1)" }, { ...credit, url: "http://example.org" }, { ...credit, url: "https://a:b@example.org" }])
      expect((await send(bad as Record<string, string>)).status).toBe(400);
    expect((await anna.json(`/api/recipes/${id}`)).photo.credit).toEqual(credit);
    // As long as it is kept: each of these letters becomes six characters.
    const long = (letters: number) => ({ ...credit, url: `https://example.org/${"å".repeat(letters)}` });
    expect((await send(long(80))).status).toBe(200);
    expect((await send(long(81))).status).toBe(400);
    // Characters that turn the text around could make it read as someone else's.
    expect(await (await send({ ...credit, site: "\u202eÅsa\u2066 Öberg\u200f (CC BY-SA 4.0)" })).json()).toMatchObject({ credit });
    expect((await send({ ...credit, site: "\u202e" })).status).toBe(400);
    expect(await (await upload(anna, id, jpeg)).json()).toMatchObject({ credit: null });
  });

  it("goes with the recipe, the account, or when it is removed", async () => {
    const anna = await person("Anna");
    const { id } = await add(anna, "Soup");
    const { small } = (await (await upload(anna, id, jpeg)).json()) as any;
    expect((await anna.fetch(`/api/recipes/${id}/photo`, { method: "DELETE" })).status).toBe(204);
    expect((await anna.fetch(`/api/recipes/${id}/photo`, { method: "DELETE" })).status).toBe(404);
    expect((await anna.fetch(small)).status).toBe(404);
    expect((await anna.json(`/api/recipes/${id}`)).photo).toBeNull();
    expect(count("photo")).toBe(0);

    await upload(anna, id, jpeg);
    await anna.fetch(`/api/recipes/${id}`, put({ title: "Stew", ingredients: [{ name: "y" }] }));
    expect(count("photo")).toBe(1); // an edit keeps it
    await anna.fetch(`/api/recipes/${id}`, { method: "DELETE" });
    expect(count("photo")).toBe(0);

    await upload(anna, (await add(anna, "Pie")).id, jpeg);
    await anna.fetch("/api/auth/account", { method: "DELETE" });
    expect([count("photo"), count("recipe_photo")]).toEqual([0, 0]);
  });

  it("is refused when the account is deleted while it is sent", async () => {
    const anna = await person("Anna");
    const { id } = await add(anna, "Soup");
    const body = Readable.from(
      (async function* () {
        yield jpeg.subarray(0, 1000);
        expect((await anna.fetch("/api/auth/account", { method: "DELETE" })).status).toBeLessThan(300);
        yield jpeg.subarray(1000);
      })(),
    );
    const headers = { "content-type": "image/jpeg" };
    const res = await anna.fetch(`/api/recipes/${id}/photo`, { method: "PUT", headers, body: Readable.toWeb(body), duplex: "half" } as RequestInit);
    expect([res.status, await res.json()]).toEqual([401, { error: "Unauthorized" }]);
    expect([count("user"), count("household"), count("photo")]).toEqual([0, 0, 0]);
  });

  it("is only for the household, and follows its copies", async () => {
    const [anna, bo, cy] = [await person("Anna"), await person("Bo"), await person("Cy")];
    const { id } = await add(anna, "Soup");
    const { small, large } = (await (await upload(anna, id, jpeg)).json()) as any;
    const refused = async (who: Browser) => {
      for (const address of [small, large]) expect((await who.fetch(address)).status).toBe(404);
      expect((await upload(who, id, jpeg)).status).toBe(404);
      expect((await who.fetch(`/api/recipes/${id}/photo`, { method: "DELETE" })).status).toBe(404);
    };
    await refused(bo);
    // Knowing the picture doesn't help: the address needs a recipe of one's own.
    const own = await add(bo, "Mine");
    expect((await bo.fetch(small.replace(`/${id}/`, `/${own.id}/`))).status).toBe(404);
    expect((await fetch(new URL(small, base))).status).toBe(401);
    expect((await anna.fetch(small.replace("small", "bytes"))).status).toBe(404);

    const { token } = await anna.json("/api/household/invites", post({}));
    await bo.fetch("/api/household/join", post({ token, bringRecipes: false }));
    expect((await bo.fetch(small)).status).toBe(200);
    await bo.fetch("/api/household/leave", post({}));
    await refused(bo);
    await refused(cy);
    // Bo's copy has the picture, stored once, also after Anna's is gone.
    expect(count("photo")).toBe(1);
    await anna.fetch(`/api/recipes/${id}`, { method: "DELETE" });
    const copy = (await bo.json("/api/recipes")).find((r: any) => r.title === "Soup");
    expect((await bo.fetch(copy.photo.large)).status).toBe(200);
  });

  it("is given to a copy without one, but never replaces another", async () => {
    const [anna, bo] = [await person("Anna"), await person("Bo")];
    const { id } = await add(anna, "Soup");
    const visit = async () => {
      const { token } = await anna.json("/api/household/invites", post({}));
      await bo.fetch("/api/household/join", post({ token, bringRecipes: false }));
      await bo.fetch("/api/household/leave", post({}));
      const recipes = (await bo.json("/api/recipes")) as { id: number; photo: { large: string; width: number } | null }[];
      expect(recipes).toHaveLength(1);
      return recipes[0];
    };
    expect((await visit()).photo).toBeNull();
    await upload(anna, id, jpeg);
    const copy = await visit();
    expect(copy.photo).toMatchObject({ width: 800 });
    await upload(bo, copy.id, await flat(60, 40).jpeg().toBuffer());
    expect((await visit()).photo).toMatchObject({ width: 60 });
  });

  it("does not hold up, or count among, a person's other requests", async () => {
    const anna = await person("Anna");
    const { id } = await add(anna, "Soup");
    const { small } = (await (await upload(anna, id, jpeg)).json()) as any;
    const answers = await Promise.all(Array.from({ length: 40 }, () => anna.fetch(small)));
    expect(answers.map((res) => res.status)).toEqual(Array(40).fill(200));
  });
});

const DISH_ROOM = 80 * 1024; // what photos.ts keeps free for a dish that isn't painted yet

describe("the painted dish", () => {
  let paintDishes: typeof import("../src/dishes.js").paintDishes;
  beforeAll(async () => ({ paintDishes } = await import("../src/dishes.js")));
  const photoOf = async (who: Browser, id: number) => (await who.json(`/api/recipes/${id}`)).photo;
  const webp = (color: string) =>
    sharp({ create: { width: 8, height: 8, channels: 3, background: color } }).webp({ lossless: true }).toBuffer();
  const crop = { x: 0.5, y: 0.25, radius: 0.2 };

  it("is made from the photo, for the household only, and goes with it", async () => {
    const [anna, bo] = [await person("Anna"), await person("Bo")];
    const { id } = await add(anna, "Soup");
    await upload(anna, id, jpeg);
    expect(await photoOf(anna, id)).not.toHaveProperty("dish"); // not made yet
    expect(await paintDishes()).toBe(true);
    const { dish } = await photoOf(anna, id);
    expect((await anna.json("/api/recipes"))[0].photo.dish).toBe(dish);
    const got = await anna.fetch(dish);
    expect([got.status, got.headers.get("cache-control")]).toEqual([200, "private, max-age=31536000, immutable"]);
    expect(await sharp(await fileOf(got)).metadata()).toMatchObject({ format: "webp", width: 560, height: 560 });
    expect((await bo.fetch(dish)).status).toBe(404);
    await anna.fetch(`/api/recipes/${id}/photo`, { method: "DELETE" });
    expect([(await anna.fetch(dish)).status, count("dish")]).toEqual([404, 0]);
  });

  it("follows the part that is shown, and leaves none behind", async () => {
    const anna = await person("Anna");
    const { id } = await add(anna, "Soup");
    const res = await anna.fetch(`/api/recipes/${id}/photo?x=0.5&y=0.25&radius=0.2`, { method: "PUT", headers: { "content-type": "image/jpeg" }, body: new Uint8Array(jpeg) });
    expect(await res.json()).toMatchObject({ cropped: true });
    const asked: unknown[] = [];
    const paint = async (_photo: Buffer, part: unknown) => (asked.push(part), webp(asked.length === 1 ? "red" : "blue"));
    await paintDishes(paint);
    const first = (await photoOf(anna, id)).dish;
    const moved = await anna.fetch(`/api/recipes/${id}/photo/crop`, put({ x: 0.4, y: 0.4, radius: 0.3 }));
    expect([moved.status, await moved.json()]).toEqual([200, expect.not.objectContaining({ dish: expect.anything() })]);
    await paintDishes(paint);
    await paintDishes(paint); // nothing left to do
    expect(asked).toEqual([crop, { x: 0.4, y: 0.4, radius: 0.3 }]);
    expect((await photoOf(anna, id)).dish).not.toBe(first);
    expect([(await anna.fetch(first)).status, count("dish")]).toEqual([404, 1]);

    for (const bad of [{ ...crop, radius: 0 }, { ...crop, radius: 0.6 }, { ...crop, x: -1 }, { ...crop, y: "0.5" }, { x: 0.5 }, []]) {
      expect((await anna.fetch(`/api/recipes/${id}/photo/crop`, put(bad))).status).toBe(400);
    }
    for (const bad of ["x=0.5", "x=&y=0.5&radius=0.3", "x=0.5&y=%20&radius=0.3", "x=a&y=0&radius=0.1", "x=0.5&y=0.5&radius=2"]) {
      expect((await anna.fetch(`/api/recipes/${id}/photo?${bad}`, { method: "PUT", headers: { "content-type": "image/jpeg" }, body: new Uint8Array(jpeg) })).status).toBe(400);
    }
    const bare = await add(anna, "Bare");
    expect((await anna.fetch(`/api/recipes/${bare.id}/photo/crop`, put(crop))).status).toBe(404);
  });

  it("follows the copy of someone who leaves, made once", async () => {
    const [anna, bo] = [await person("Anna"), await person("Bo")];
    const { id } = await add(anna, "Soup");
    await upload(anna, id, jpeg);
    await anna.fetch(`/api/recipes/${id}/photo/crop`, put(crop));
    const { token } = await anna.json("/api/household/invites", post({}));
    await bo.fetch("/api/household/join", post({ token, bringRecipes: false }));
    await bo.fetch("/api/household/leave", post({}));
    let times = 0;
    await paintDishes(async () => (times++, webp("red")));
    const [copy] = await bo.json("/api/recipes");
    expect(copy.photo.cropped).toBe(true);
    expect([(await bo.fetch(copy.photo.dish)).status, times]).toEqual([200, 1]);
  });

  it("may fail, or have to wait, without harm to the photo or the others", async () => {
    const anna = await person("Anna");
    const [soup, pie] = [await add(anna, "Soup"), await add(anna, "Pie")];
    await upload(anna, soup.id, await noise(300, 300).jpeg().toBuffer());
    await upload(anna, pie.id, jpeg);
    const { RecipeImportError } = await import("../src/services/recipePage.js");
    const busy = async () => Promise.reject(new RecipeImportError("Busy", 503));
    expect(await paintDishes(busy)).toBe(false);
    expect(count("dish")).toBe(0);

    const quiet = jest.spyOn(console, "error").mockImplementation(() => {});
    let first = true;
    const paint = async () => (first ? ((first = false), Promise.reject(new Error("no"))) : webp("red"));
    expect(await paintDishes(paint)).toBe(true);
    quiet.mockRestore();
    expect(await photoOf(anna, pie.id)).toMatchObject({ dish: null, width: 800 });
    expect((await photoOf(anna, soup.id)).dish).toEqual(expect.any(String));
  });

  it("is painted again in a new look, after the missing ones, and shown as it was until then", async () => {
    const anna = await person("Anna");
    const [soup, pie, stew] = [await add(anna, "Soup"), await add(anna, "Pie"), await add(anna, "Stew")];
    for (const [i, { id }] of [soup, pie].entries()) await upload(anna, id, await flat(300 + i, 300).jpeg().toBuffer());
    await paintDishes(() => webp("red"));
    const old = [(await photoOf(anna, soup.id)).dish, (await photoOf(anna, pie.id)).dish];
    db.exec("UPDATE dish SET style = 1");
    await upload(anna, stew.id, jpeg);
    process.env.MAX_PHOTO_BYTES_TOTAL = "1"; // no room for a new one, but these take the place of others
    const quiet = jest.spyOn(console, "error").mockImplementation(() => {});
    let times = 0;
    const paint = async () => {
      if (times++ === 0) {
        expect((await anna.fetch(old[1])).status).toBe(200);
        delete process.env.MAX_PHOTO_BYTES_TOTAL;
        return webp("blue");
      }
      if (times === 2) expect(await photoOf(anna, soup.id)).toMatchObject({ dish: old[0] });
      return times === 2 ? webp("green") : Promise.reject(new Error("no"));
    };
    await paintDishes(paint);
    await paintDishes(paint); // nothing left to do
    quiet.mockRestore();
    expect(times).toBe(3);
    expect((await photoOf(anna, pie.id)).dish).not.toBe(old[1]);
    expect((await photoOf(anna, stew.id)).dish).toEqual(expect.any(String)); // the second: it had none
    expect((await photoOf(anna, soup.id)).dish).toBe(old[0]); // couldn't be made, so it stays
    expect((await anna.fetch(old[0])).status).toBe(200);
  });

  it("is counted, and isn't made when the server is full", async () => {
    const anna = await person("Anna");
    const [soup, pie] = [await add(anna, "Soup"), await add(anna, "Pie")];
    await upload(anna, soup.id, jpeg);
    const stored = db.prepare("SELECT bytes FROM photo").pluck().get() as number;
    process.env.MAX_PHOTO_BYTES_TOTAL = String(stored + 10);
    await paintDishes(() => webp("red"));
    expect(count("dish")).toBe(0);
    delete process.env.MAX_PHOTO_BYTES_TOTAL;
    await paintDishes(async () => Buffer.concat([await webp("red"), Buffer.alloc(100_000)]));
    const another = await flat(500, 500).jpeg().toBuffer();
    for (const name of CAPS) {
      process.env[name] = String(stored + DISH_ROOM + 50_000); // enough, but for the dish
      expect((await upload(anna, pie.id, another)).status).toBe(429);
      delete process.env[name];
    }
  });
});

describe("a picture that is refused", () => {
  let anna: Browser;
  let id = 0;
  beforeEach(async () => {
    anna = await person("Anna");
    ({ id } = await add(anna, "Soup"));
  });
  const refusal = async (body: Buffer, type?: string) => {
    const res = await upload(anna, id, body, type);
    expect(count("photo")).toBe(0);
    return [res.status, ((await res.json()) as { error: string }).error];
  };

  it("for what it is", async () => {
    const NOT_THESE = "Use a JPEG, PNG or WebP picture.";
    expect(await refusal(jpeg, "application/json")).toEqual([415, NOT_THESE]);
    const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="9" height="9"><image href="/etc/passwd"/></svg>');
    expect(await refusal(svg, "image/png")).toEqual([415, NOT_THESE]);
    expect(await refusal(await flat(9, 9).gif().toBuffer())).toEqual([415, NOT_THESE]);
    expect(await refusal(await flat(9, 9).tiff().toBuffer())).toEqual([415, NOT_THESE]);
    expect((await refusal(await flat(9, 9).avif().toBuffer()))[1]).toMatch(/^HEIC and AVIF/);
    expect(await refusal(Buffer.alloc(0))).toEqual([415, NOT_THESE]);
  });

  it("for being damaged", async () => {
    const error = [422, "That picture can't be read. It may be damaged."];
    expect(await refusal(jpeg.subarray(0, jpeg.length / 2))).toEqual(error);
    expect(await refusal(Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(5000, 7)]))).toEqual(error);
  });

  it("for its size: bytes, also undeclared ones, and pixels", async () => {
    const tooLarge = "That picture is too large (maximum 8 MB).";
    const big = Buffer.concat([jpeg, Buffer.alloc(8 * 1024 * 1024)]);
    expect(await refusal(big)).toEqual([413, tooLarge]);
    const chunked = await anna.fetch(`/api/recipes/${id}/photo`, {
      method: "PUT",
      headers: { "content-type": "image/jpeg" },
      body: Readable.toWeb(Readable.from([big.subarray(0, 5_000_000), big.subarray(5_000_000)])) as ReadableStream,
      duplex: "half",
    } as RequestInit);
    expect([chunked.status, await chunked.json()]).toEqual([413, { error: tooLarge }]);

    // A few KB that would unpack to a hundred megabytes.
    const pixels = "That picture has too many pixels. Try a smaller copy.";
    const bomb = await flat(6000, 5000).png().toBuffer();
    expect(bomb.length).toBeLessThan(500_000);
    expect(await refusal(bomb)).toEqual([422, pixels]);
    expect(await refusal(await flat(4000, 3500).jpeg({ progressive: true }).toBuffer())).toEqual([422, pixels]);
    const deep = (png: object) => flat(4000, 3500).toColourspace("rgb16").png(png).toBuffer();
    expect(await refusal(await deep({}))).toEqual([422, pixels]);
    expect(await refusal(await deep({ progressive: true }))).toEqual([422, pixels]);
    expect((await upload(anna, id, await flat(5712, 4284).jpeg().toBuffer())).status).toBe(200); // a phone's largest
  });

  it("for lack of room, per household and in all", async () => {
    const bo = await person("Bo");
    const other = await add(bo, "Pie");
    expect((await upload(anna, id, jpeg)).status).toBe(200);
    const stored = db.prepare("SELECT bytes FROM photo").pluck().get() as number;
    process.env.MAX_PHOTO_BYTES_PER_HOUSEHOLD = String(stored + DISH_ROOM + 10);
    expect((await upload(anna, id, jpeg)).status).toBe(200); // in place of itself
    const second = await add(anna, "Second");
    expect((await upload(anna, second.id, await flat(500, 500).jpeg().toBuffer())).status).toBe(429);
    expect((await upload(bo, other.id, jpeg)).status).toBe(200);
    process.env.MAX_PHOTO_BYTES_TOTAL = String(stored + 10);
    expect((await upload(bo, other.id, await flat(500, 500).jpeg().toBuffer())).status).toBe(429);
    expect((await bo.json(`/api/recipes/${other.id}`)).photo).not.toBeNull(); // the old one stays
  });

  it("not when the server is full but the picture adds nothing", async () => {
    const anna = await person("Anna");
    const [soup, pie] = [await add(anna, "Soup"), await add(anna, "Pie")];
    await upload(anna, soup.id, await noise(900, 900).jpeg().toBuffer());
    const full = db.prepare("SELECT bytes FROM photo").pluck().get() as number;
    process.env.MAX_PHOTO_BYTES_TOTAL = String(full - 10); // as after the limit was lowered
    const another = await noise(1000, 1000).jpeg().toBuffer();
    const refused = await upload(anna, pie.id, another);
    expect([refused.status, await refused.json()]).toEqual([429, { error: "This server has no room for more pictures." }]);
    expect((await upload(anna, soup.id, another)).status).toBe(429); // larger
    expect(db.prepare("SELECT bytes FROM photo").pluck().get()).toBe(full);

    expect((await upload(anna, soup.id, jpeg)).status).toBe(200); // smaller, in place of the old one
    process.env.MAX_PHOTO_BYTES_TOTAL = "1";
    expect((await upload(anna, soup.id, jpeg)).status).toBe(200); // the same again
    expect((await upload(anna, pie.id, jpeg)).status).toBe(200); // the same on another recipe
    expect([count("photo"), count("recipe_photo")]).toEqual([1, 2]);
  });

  it("keeps even noise within the size of a stored picture", async () => {
    expect((await upload(anna, id, await noise(1600, 1600, 80).jpeg({ quality: 90 }).toBuffer())).status).toBe(200);
    expect(db.prepare("SELECT bytes FROM photo").pluck().get()).toBeLessThanOrEqual(1024 * 1024);
  });
});

describe("the picture process", () => {
  const from = (file: Buffer) => Readable.from([file]);
  const script = (name: string) => new URL(`./fixtures/${name}.mjs`, import.meta.url);

  it("is stopped when it hangs or is cut off, and the next one gets its turn", async () => {
    const stuck = pictureFromUpload(from(jpeg), 1, { script: script("stuckImport"), timeoutMs: 500 });
    await expect(stuck).rejects.toMatchObject({ status: 422, message: expect.stringContaining("too complicated") });
    const endless = new Readable({ read() {} });
    const cut = pictureFromUpload(endless, 1);
    setTimeout(() => endless.destroy(), 200);
    await expect(cut).rejects.toMatchObject({ status: 400 });
    expect(await pictureFromUpload(from(jpeg), 1)).toMatchObject({ width: 800 });
  });

  it("is not believed when it answers with something else", async () => {
    for (const name of ["junkPicture", "garbledImport"]) {
      await expect(pictureFromUpload(from(jpeg), 1, { script: script(name) })).rejects.toThrow("no readable answer");
    }
  });
});

// Only the built file has these limits (CI builds before it tests).
const built = new URL("../dist/services/pictureProcess.js", import.meta.url);
(fs.existsSync(built) ? describe : describe.skip)("the built picture process", () => {
  it("works, and cannot read the server's data", async () => {
    const run = (await import(built.href)) as { pictureFromUpload: typeof pictureFromUpload };
    expect(await run.pictureFromUpload(Readable.from([jpeg]), 1)).toMatchObject({ width: 800, height: 1600 });
    const dish = await (run as unknown as { dishFromPhoto: typeof dishFromPhoto }).dishFromPhoto(await flat(700, 500).webp().toBuffer(), null);
    expect(await sharp(dish).metadata()).toMatchObject({ width: 560, height: 560 });
    const dir = fs.mkdtempSync(new URL("../dist/", import.meta.url).pathname);
    const nosy = path.join(dir, "nosy.mjs");
    fs.writeFileSync(
      nosy,
      `import fs from "node:fs"; const codes = ["/proc/" + process.ppid + "/environ", ${JSON.stringify(dataDir)} + "/dinner-planner.sqlite3"]
         .map((file) => { try { fs.readFileSync(file); return "read"; } catch (err) { return err.code; } });
       console.log(JSON.stringify({ refused: codes.join() + Object.keys(process.env), status: 418 }));`,
    );
    try {
      const result = run.pictureFromUpload(Readable.from([jpeg]), 1, { script: new URL(`file://${nosy}`) });
      await expect(result).rejects.toMatchObject({ message: "ERR_ACCESS_DENIED,ERR_ACCESS_DENIEDMALLOC_ARENA_MAX" });
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
