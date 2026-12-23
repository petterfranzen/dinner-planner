import { afterEach, describe, expect, it, jest } from "@jest/globals";
import express from "express";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { createMemoryBudget, type MemoryBudgetOptions } from "../src/middleware/memoryBudget.js";

// Sizes well over what the operating system buffers for a connection, so a
// response nobody reads really stays with the server.
const MB = 1024 * 1024;
const servers: http.Server[] = [];
const open: http.ClientRequest[] = [];

jest.setTimeout(30_000); // megabytes over a socket take a while on a busy machine

afterEach(async () => {
  for (const req of open.splice(0)) req.destroy();
  for (const server of servers.splice(0)) {
    server.closeAllConnections();
    await new Promise((done) => server.close(done));
  }
});

/** GET /<estimate>/<actual size> answers with that many bytes; `built` lists them in order. */
async function start(options: MemoryBudgetOptions, buildMs = 0) {
  const budget = createMemoryBudget(options);
  const built: string[] = [];
  const app = express();
  app.use(budget.track);
  app.get(
    "/:estimate/:actual",
    budget.reserve((req) => Number(req.params.estimate)),
    (req, res) => {
      built.push(req.path);
      for (const until = performance.now() + buildMs; performance.now() < until; ); // busy, like the real ones
      res.send(Buffer.alloc(Number(req.params.actual)));
    },
  );
  app.post("/", express.text({ limit: "10mb" }), (req, res) => res.json({ length: (req.body as string).length }));
  const server = app.listen(0, "127.0.0.1");
  await new Promise((done) => server.once("listening", done));
  servers.push(server);
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return { base, built };
}

const get = async (base: string, estimate: number, actual = estimate) => {
  const res = await fetch(`${base}/${estimate}/${actual}`);
  return { status: res.status, retryAfter: res.headers.get("retry-after"), size: (await res.arrayBuffer()).byteLength };
};

/** Asks and never reads the answer; resolves once it has begun. */
const hog = (base: string, path: string) =>
  new Promise<http.IncomingMessage>((resolve, reject) => {
    const req = http.get(`${base}${path}`, { agent: false }, (res) => {
      res.on("error", () => {});
      resolve(res);
    });
    req.on("error", reject);
    open.push(req);
  });

describe("the shared memory budget", () => {
  it("tells a large request the server is busy when the budget stays full, and lets light ones through", async () => {
    const { base, built } = await start({ total: 30 * MB, waitMs: 200, transferMs: 60_000 });
    await hog(base, `/${20 * MB}/${20 * MB}`);
    expect(await get(base, 1000)).toMatchObject({ status: 200, size: 1000 });
    const refused = await fetch(`${base}/${20 * MB}/1`);
    expect(refused.status).toBe(503);
    expect(refused.headers.get("retry-after")).toBe("5");
    expect(await refused.json()).toEqual({ error: "The server is busy right now. Please try again in a moment." });
    expect(built).toHaveLength(2); // the refused one was never built
    expect((await get(base, 5 * MB)).status).toBe(200); // what fits still goes
  });

  it("cuts off a slow reader, and then serves whoever waits", async () => {
    const { base } = await start({ total: 30 * MB, waitMs: 60_000, transferMs: 1_000 });
    const slow = await hog(base, `/${20 * MB}/${20 * MB}`);
    const cut = new Promise((done) => slow.once("close", done));
    expect((await get(base, 20 * MB)).status).toBe(200);
    slow.resume();
    await cut;
    expect(slow.complete).toBe(false);
  });

  it("frees the room when a client goes away", async () => {
    const { base } = await start({ total: 30 * MB, waitMs: 60_000, transferMs: 60_000 });
    await hog(base, `/${20 * MB}/${20 * MB}`);
    const waiting = get(base, 20 * MB);
    open.pop()!.destroy();
    expect((await waiting).status).toBe(200);
  });

  it("starts the smallest first", async () => {
    const { base, built } = await start({ total: 30 * MB, waitMs: 60_000, transferMs: 60_000 });
    await hog(base, `/${29 * MB}/${29 * MB}`);
    const large = get(base, 25 * MB);
    const small = get(base, 2 * MB);
    // Both must be waiting before there is room; a light request sent after them overtakes neither.
    for (let i = 0; i < 20; i += 1) await get(base, 1);
    open.pop()!.destroy();
    await Promise.all([large, small]);
    expect(built.filter((path) => path !== "/1/1").slice(1)).toEqual([`/${2 * MB}/${2 * MB}`, `/${25 * MB}/${25 * MB}`]);
  });

  it("lets light requests in between the large ones", async () => {
    const { base, built } = await start({ total: 100 * MB, waitMs: 60_000, transferMs: 60_000 }, 40);
    const large = Array.from({ length: 30 }, () => get(base, MB));
    // Each light request needs a connection of its own, as behind nginx.
    const light = Array.from({ length: 10 }, async () => (await hog(base, "/1/1")).resume());
    await Promise.all(light);
    expect(built.filter((path) => path !== "/1/1").length).toBeLessThan(25);
    await Promise.all(large);
  });

  it("counts what is really sent, not the estimate", async () => {
    const { base } = await start({ total: 30 * MB, waitMs: 200, transferMs: 60_000 });
    await hog(base, `/10/${25 * MB}`);
    expect((await get(base, 10 * MB)).status).toBe(503);
  });

  it("lets something larger than the whole budget through alone", async () => {
    const { base } = await start({ total: MB });
    expect(await get(base, 3 * MB)).toMatchObject({ status: 200, size: 3 * MB });
    expect((await get(base, 3 * MB)).status).toBe(200); // and gives the room back
  });

  it("counts a request body, also one of unknown size, and cuts off a slow one", async () => {
    const { base } = await start({ total: MB, waitMs: 200, transferMs: 1500 });
    const text = "x".repeat(MB / 2);
    const posted = await fetch(base, { method: "POST", headers: { "content-type": "text/plain" }, body: text });
    expect(await posted.json()).toEqual({ length: MB / 2 });

    const slow = http.request(base, { method: "POST", agent: false, headers: { "content-type": "text/plain" } });
    open.push(slow);
    const cut = new Promise((done) => slow.once("error", done));
    slow.write("x"); // chunked, and never finished
    let status = 200;
    for (let i = 0; i < 50 && status === 200; i += 1) status = (await get(base, MB * 0.75)).status;
    expect(status).toBe(503);
    await cut;
    expect((await get(base, MB * 0.75)).status).toBe(200);
  });
});
