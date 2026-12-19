import { afterAll, beforeAll, describe, expect, it, jest } from "@jest/globals";
import type { Router } from "express";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import Database from "better-sqlite3";
import crypto from "node:crypto";

// ---- Mock openid-client inline (avoids separate file transform issues) ----
await jest.unstable_mockModule("openid-client", () => {
  function fakeBase(): string {
    if (typeof (globalThis as any).__FAKE_OIDC_URL === "string")
      return (globalThis as any).__FAKE_OIDC_URL;
    throw new Error("__FAKE_OIDC_URL not set");
  }

  return {
    randomPKCECodeVerifier: () => crypto.randomBytes(32).toString("base64url"),
    calculatePKCECodeChallenge: (v: string) =>
      crypto.createHash("sha256").update(v).digest("base64url"),
    randomState: () => crypto.randomBytes(16).toString("hex"),
    ClientSecretPost: (secret: string) => ({ clientSecret: secret }),
    allowInsecureRequests: Symbol("allowInsecureRequests"),

    discovery: async (_issuerUrl: URL, _clientId: string) => ({
      serverMetadata() {
        const base = fakeBase();
        return {
          issuer: base,
          authorization_endpoint: `${base}/authorize`,
          token_endpoint: `${base}/token`,
          userinfo_endpoint: `${base}/userinfo`,
        };
      },
    }),

    Configuration: class {
      server: any;
      clientId: string;
      _clientAuth: any;
      constructor(server: any, clientId: string, _: any, clientAuth: any) {
        this.server = server;
        this.clientId = clientId;
        this._clientAuth = clientAuth;
      }
      get clientAuth() { return this._clientAuth; }
      set clientAuth(v: any) { this._clientAuth = v; }
    },

    buildAuthorizationUrl(config: any, params: any) {
      const u = new URL(config.server.authorization_endpoint);
      u.searchParams.set("client_id", config.clientId);
      u.searchParams.set("redirect_uri", params.redirect_uri);
      u.searchParams.set("state", params.state);
      u.searchParams.set("scope", params.scope || "");
      if (params.code_challenge) u.searchParams.set("code_challenge", params.code_challenge);
      if (params.code_challenge_method) u.searchParams.set("code_challenge_method", params.code_challenge_method);
      return u;
    },

    authorizationCodeGrant: async (config: any, redirectUri: any, options: any) => {
      const u = typeof redirectUri === "string" ? redirectUri : redirectUri.href;
      const parsed = new URL(u);
      const code = parsed.searchParams.get("code");
      if (!code) throw new Error("No code in redirect URI");
      const body = new URLSearchParams();
      body.set("grant_type", "authorization_code");
      body.set("code", code);
      body.set("client_id", config.clientId);
      body.set("redirect_uri", u.split("?")[0]);
      if (options?.pkceCodeVerifier) body.set("code_verifier", options.pkceCodeVerifier);
      const res = await fetch(config.server.token_endpoint, { method: "POST", body });
      if (!res.ok) throw new Error(`Token endpoint ${res.status}`);
      return res.json();
    },

    fetchUserInfo: async (config: any, accessToken: string) => {
      const res = await fetch(config.server.userinfo_endpoint, {
        headers: { authorization: `Bearer ${accessToken}` },
      });
      if (!res.ok) throw new Error(`Userinfo endpoint ${res.status}`);
      return res.json();
    },
  };
});

// ---- Fake OIDC provider ----

let fakeOidcServer: http.Server;
let fakeOidcUrl = "";

function startFakeOidc(): Promise<http.Server> {
  return new Promise((resolve) => {
    const s = http.createServer((req, res) => {
      const u = new URL(req.url ?? "/", `http://${req.headers.host}`);
      res.setHeader("content-type", "application/json");
      if (u.pathname === "/authorize") {
        const redirectUri = u.searchParams.get("redirect_uri") ?? "/";
        const state = u.searchParams.get("state") ?? "";
        const cb = new URL(redirectUri);
        cb.searchParams.set("code", "fake-auth-code");
        cb.searchParams.set("state", state);
        res.writeHead(302, { location: cb.href });
        res.end();
        return;
      }
      if (u.pathname === "/token") {
        res.end(JSON.stringify({ access_token: "fake-access-token", token_type: "Bearer" }));
        return;
      }
      if (u.pathname === "/userinfo") {
        res.end(JSON.stringify({ sub: "fake-sub-123", name: "Test User" }));
        return;
      }
      res.writeHead(404);
      res.end("not found");
    });
    s.listen(0, "127.0.0.1", () => resolve(s));
  });
}

// ---- Test harness ----

let appServer: http.Server;
let appUrl = "";
let dataDir = "";

beforeAll(async () => {
  fakeOidcServer = await startFakeOidc();
  const oidcAddr = fakeOidcServer.address() as import("node:net").AddressInfo;
  fakeOidcUrl = `http://127.0.0.1:${oidcAddr.port}`;
  (globalThis as any).__FAKE_OIDC_URL = fakeOidcUrl;

  dataDir = fs.mkdtempSync("/tmp/dp-auth-test-");
  process.env.DATA_DIR = dataDir;
  process.env.GOOGLE_CLIENT_ID = "test-client-id";
  process.env.GOOGLE_CLIENT_SECRET = "test-client-secret";
  process.env.GOOGLE_ISSUER_URL = fakeOidcUrl;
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
  fakeOidcServer?.close();
  delete (globalThis as any).__FAKE_OIDC_URL;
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
  const r = db.prepare(
    "INSERT INTO user (provider, provider_subject, display_name) VALUES (?, ?, ?)",
  ).run(provider, subject, name);
  db.prepare(
    "INSERT INTO session (user_id, token, expires_at) VALUES (?, ?, ?)",
  ).run(Number(r.lastInsertRowid), token, expires);
  db.close();
  return { cookie: `dp_sid=${token}`, provider };
}

// ---- Tests ----

describe("auth", () => {
  it("GET /api/auth/providers lists only configured providers", async () => {
    const { status, body } = await fetchJson(`${appUrl}/api/auth/providers`);
    expect(status).toBe(200);
    expect(body.providers).toEqual([{ id: "google", name: "Google" }]);
  });

  it("unconfigured provider is hidden when only Google is set", async () => {
    const { status, body } = await fetchJson(`${appUrl}/api/auth/providers`);
    expect(status).toBe(200);
    expect(body.providers.length).toBe(1);
    expect(body.providers[0].id).toBe("google");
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
    const { status, body } = await fetchJson(`${appUrl}/api/auth/me`, {
      headers: { cookie },
    });
    expect(status).toBe(200);
    expect(body.provider).toBe("google");
    expect(body.displayName).toBeTruthy();
  });

  it("/api/protected allows access with valid session", async () => {
    const { cookie } = createSession();
    const { status } = await fetchJson(`${appUrl}/api/protected`, {
      headers: { cookie },
    });
    expect(status).toBe(200);
  });

  it("sign-out clears the session", async () => {
    const { cookie } = createSession();
    await fetchJson(`${appUrl}/api/auth/logout`, {
      method: "POST",
      headers: { cookie },
    });
    const { status } = await fetchJson(`${appUrl}/api/auth/me`, {
      headers: { cookie },
    });
    expect(status).toBe(401);
  });

  it("expired session returns 401", async () => {
    const { cookie } = createSession({ expired: true });
    const { status } = await fetchJson(`${appUrl}/api/auth/me`, {
      headers: { cookie },
    });
    expect(status).toBe(401);
  });

  it("sign-in flow: GET /api/auth/login/google redirects to fake provider", async () => {
    const res = await fetch(`${appUrl}/api/auth/login/google`, { redirect: "manual" });
    expect(res.status).toBe(302);
    const loc = res.headers.get("location") ?? "";
    expect(loc).toContain(fakeOidcUrl);
    expect(loc).toContain("redirect_uri");
    expect(loc).toContain("state=");
    const setCookie = res.headers.get("set-cookie") ?? "";
    expect(setCookie).toContain("dp_oauth=");
  });

  it("sign-in flow: callback with valid state creates session and redirects home", async () => {
    const loginRes = await fetch(`${appUrl}/api/auth/login/google`, { redirect: "manual" });
    const setCookieHeader = loginRes.headers.get("set-cookie") ?? "";

    // Extract the dp_oauth cookie value: find "dp_oauth=" in the header and
    // read until the next semicolon (cookie separator) or end of string.
    const oauthStart = setCookieHeader.indexOf("dp_oauth=");
    expect(oauthStart).toBeGreaterThanOrEqual(0);
    const valStart = oauthStart + "dp_oauth=".length;
    let valEnd = setCookieHeader.indexOf(";", valStart);
    if (valEnd < 0) valEnd = setCookieHeader.length;
    const oauthValue = setCookieHeader.slice(valStart, valEnd);

    // Decode base64 → JSON to get the real state.
    // Express may URL-encode the cookie value (e.g. "=" → "%3D").
    const decoded = Buffer.from(decodeURIComponent(oauthValue), "base64").toString("utf-8");
    const oauthPayload = JSON.parse(decoded) as { state: string; verifier: string; provider: string };
    const realState = oauthPayload.state;

    // Send the callback with the same dp_oauth cookie (exact value from the header).
    const oauthCookie = `dp_oauth=${oauthValue}`;
    const cbRes = await fetch(
      `${appUrl}/api/auth/callback/google?code=fake-auth-code&state=${encodeURIComponent(realState)}`,
      { redirect: "manual", headers: { cookie: oauthCookie } },
    );
    expect(cbRes.status).toBe(302);
    expect(cbRes.headers.get("location")).toBe("/");

    const sessionCookie = cbRes.headers.get("set-cookie") ?? "";
    expect(sessionCookie).toContain("dp_sid=");
    expect(sessionCookie).toContain("HttpOnly");

    const sidCookie = sessionCookie
      .split(",")
      .map((s) => s.trim().split(";")[0])
      .find((c) => c.startsWith("dp_sid="));
    expect(sidCookie).toBeTruthy();

    const { status, body } = await fetchJson(`${appUrl}/api/auth/me`, {
      headers: { cookie: sidCookie! },
    });
    expect(status).toBe(200);
    expect(body.displayName).toBe("Test User");
    expect(body.provider).toBe("google");
  });
});
