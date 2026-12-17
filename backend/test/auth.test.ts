import { afterAll, beforeAll, describe, expect, it } from "@jest/globals";
import type { Router } from "express";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import Database from "better-sqlite3";
import crypto from "node:crypto";

let appServer: http.Server;
let appUrl = "";
let dataDir = "";

beforeAll(async () => {
  dataDir = fs.mkdtempSync("/tmp/dp-auth-test-");
  process.env.DATA_DIR = dataDir;
  process.env.GOOGLE_CLIENT_ID = "test-client-id";
  process.env.GOOGLE_CLIENT_SECRET = "test-client-secret";
  process.env.GOOGLE_ISSUER_URL = "http://127.0.0.1:9999";
  process.env.SESSION_SECRET = "test-session-secret";
  process.env.PUBLIC_URL = "";
  delete process.env.GITHUB_CLIENT_ID;
  delete process.env.GITHUB_CLIENT_SECRET;
  delete process.env.API_TOKEN;

  const authMod = await import("../src/auth.js");
  const authRouter: Router = authMod.authRouter();
  const sessionMod = await import("../src/middleware/sessionGate.js");
  const secMod = await import("../src/security.js");
  const express = (await import("express")).default;

  const app = express();
  app.set("trust proxy", 1);
  app.use(secMod.securityHeaders());
  app.use(secMod.varyOrigin);
  app.use(express.json({ limit: "1mb" }));
  app.get("/api/health", (_req: any, res: any) => res.json({ status: "ok" }));
  app.use(authRouter);
  app.use("/api", secMod.csrfCheck());
  app.use("/api", sessionMod.createSessionGate(undefined));
  app.get("/api/protected", (_req: any, res: any) => res.json({ ok: true }));

  await new Promise<void>((resolve) => {
    appServer = app.listen(0, "127.0.0.1", () => {
      const addr = appServer.address() as import("node:net").AddressInfo;
      appUrl = `http://127.0.0.1:${addr.port}`;
      resolve();
    });
  });
}, 30000);

afterAll(async () => {
  appServer?.close();
  try { fs.rmSync(dataDir, { recursive: true, force: true }); } catch {}
});

// ---- Helpers ----
async function fetchJson(url: string, init?: RequestInit) {
  const res = await fetch(url, { redirect: "manual", ...init });
  const text = await res.text();
  let body: unknown;
  try { body = JSON.parse(text); } catch { body = text; }
  return { status: res.status, headers: res.headers, body: body as any };
}

function createSession(opts?: { expired?: boolean; provider?: string }) {
  const db = new Database(path.join(dataDir, "dinner-planner.sqlite3"));
  const token = crypto.randomBytes(32).toString("hex");
  const provider = opts?.provider ?? "google";
  const subject = `test-${token.slice(0, 8)}`;
  const name = `Test ${token.slice(0, 4)}`;
  const expires = opts?.expired
    ? new Date(Date.now() - 1000).toISOString()
    : new Date(Date.now() + 7 * 864e5).toISOString();
  const r = db.prepare("INSERT INTO user (provider, provider_subject, display_name) VALUES (?, ?, ?)").run(provider, subject, name);
  db.prepare("INSERT INTO session (user_id, token, expires_at) VALUES (?, ?, ?)").run(Number(r.lastInsertRowid), token, expires);
  db.close();
  return { cookie: `dp_sid=${token}`, provider };
}

describe("auth", () => {
  it("GET /api/auth/providers lists only configured providers", async () => {
    const { status, body } = await fetchJson(`${appUrl}/api/auth/providers`);
    expect(status).toBe(200);
    expect(body.providers).toEqual([{ id: "google", name: "Google" }]);
  });

  it("GET /api/auth/me returns 401 when not signed in", async () => {
    const { status } = await fetchJson(`${appUrl}/api/auth/me`);
    expect(status).toBe(401);
  });

  it("GET /api/protected returns 401 when not signed in", async () => {
    const { status } = await fetchJson(`${appUrl}/api/protected`);
    expect(status).toBe(401);
  });

  it("GET /api/health works without auth", async () => {
    const { status } = await fetchJson(`${appUrl}/api/health`);
    expect(status).toBe(200);
  });

  it("POST /api/auth/logout returns ok", async () => {
    const { status } = await fetchJson(`${appUrl}/api/auth/logout`, { method: "POST" });
    expect(status).toBe(200);
  });

  it("/api/auth/me returns user info with valid session", async () => {
    const { cookie } = createSession();
    const { status, body } = await fetchJson(`${appUrl}/api/auth/me`, { headers: { cookie } });
    expect(status).toBe(200);
    expect(body.provider).toBe("google");
    expect(body.displayName).toBeTruthy();
  });

  it("/api/protected allows access with valid session", async () => {
    const { cookie } = createSession();
    const { status } = await fetchJson(`${appUrl}/api/protected`, { headers: { cookie } });
    expect(status).toBe(200);
  });

  it("sign-out clears the session", async () => {
    const { cookie } = createSession();
    await fetchJson(`${appUrl}/api/auth/logout`, { method: "POST", headers: { cookie } });
    const { status } = await fetchJson(`${appUrl}/api/auth/me`, { headers: { cookie } });
    expect(status).toBe(401);
  });

  it("expired session returns 401", async () => {
    const { cookie } = createSession({ expired: true });
    const { status } = await fetchJson(`${appUrl}/api/auth/me`, { headers: { cookie } });
    expect(status).toBe(401);
  });
});
