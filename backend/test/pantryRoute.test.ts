import { afterAll, beforeAll, describe, expect, it, jest } from "@jest/globals";
import express from "express";
import type { Server } from "node:http";

// Mock DB so this stays a unit test — no sqlite file touched.
const run = jest.fn(() => ({ changes: 1 }));
const get = jest.fn();
const all = jest.fn();
const prepare = jest.fn(() => ({ run, get, all }));

jest.unstable_mockModule("../src/db.js", () => ({ db: { prepare } }));

const { pantryRouter } = await import("../src/routes/pantryRoute.js");

let server: Server;
let base = "";

beforeAll(async () => {
  const app = express();
  app.use(express.json());
  app.use("/api/shopping-list", pantryRouter);
  await new Promise<void>((resolve) => {
    server = app.listen(0, "127.0.0.1", () => resolve());
  });
  const address = server.address();
  if (address && typeof address === "object") base = `http://127.0.0.1:${address.port}`;
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

describe("GET /api/shopping-list/pantry", () => {
  it("returns the set of pantry names", async () => {
    all.mockReturnValue([{ name: "onion" }, { name: "salt" }]);
    const res = await fetch(`${base}/api/shopping-list/pantry`);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ names: ["onion", "salt"] });
    expect(prepare).toHaveBeenCalledWith("SELECT name FROM pantry_have_user WHERE have = 1 AND user_id IS ?");
  });

  it("returns an empty list when nothing is marked", async () => {
    all.mockReturnValue([]);
    const res = await fetch(`${base}/api/shopping-list/pantry`);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ names: [] });
  });
});

describe("PUT /api/shopping-list/pantry", () => {
  it("rejects a missing name with 400", async () => {
    prepare.mockClear();
    const res = await fetch(`${base}/api/shopping-list/pantry`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "body.name must be a non-empty string" });
    expect(run).not.toHaveBeenCalled();
  });

  it("rejects an empty name with 400", async () => {
    const res = await fetch(`${base}/api/shopping-list/pantry`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "   " }),
    });
    expect(res.status).toBe(400);
  });

  it("inserts a new pantry entry and returns have: true", async () => {
    prepare.mockClear();
    run.mockClear();
    get.mockReturnValue(undefined); // not found
    const res = await fetch(`${base}/api/shopping-list/pantry`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "salt" }),
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ have: true });
    expect(prepare).toHaveBeenCalledWith("SELECT have FROM pantry_have_user WHERE name = ? AND user_id IS ?");
    expect(prepare).toHaveBeenCalledWith("INSERT INTO pantry_have_user (user_id, name, have) VALUES (?, ?, 1)");
    expect(get).toHaveBeenCalledWith("salt", null);
    expect(run).toHaveBeenCalledWith(null, "salt");
  });

  it("toggles an existing entry off and returns have: false", async () => {
    prepare.mockClear();
    run.mockClear();
    get.mockReturnValue({ have: 1 }); // already have it
    const res = await fetch(`${base}/api/shopping-list/pantry`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "onion" }),
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ have: false });
    expect(run).toHaveBeenCalledWith(0, "onion", null);
  });

  it("toggles an existing entry back on and returns have: true", async () => {
    prepare.mockClear();
    run.mockClear();
    get.mockReturnValue({ have: 0 }); // was turned off
    const res = await fetch(`${base}/api/shopping-list/pantry`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "onion" }),
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ have: true });
    expect(run).toHaveBeenCalledWith(1, "onion", null);
  });
});

describe("DELETE /api/shopping-list/pantry", () => {
  it("clears the pantry table", async () => {
    prepare.mockClear();
    run.mockClear();
    const res = await fetch(`${base}/api/shopping-list/pantry`, { method: "DELETE" });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({});
    expect(prepare).toHaveBeenCalledWith("DELETE FROM pantry_have_user WHERE user_id IS ?");
    expect(run).toHaveBeenCalled();
  });
});
