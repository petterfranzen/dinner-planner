import crypto from "node:crypto";
import type { Request, Response, Router } from "express";
import { Router as createRouter } from "express";
import * as oidc from "openid-client";
import { db } from "./db.js";

// ---- helpers ----

export interface ProviderConfig {
  id: string;
  name: string;
  clientId: string;
  clientSecret: string;
  issuerUrl: string;
  /** Additional params sent with the authorization request (e.g. scope). */
  authParams: Record<string, string>;
  /** Extract subject and display name from the userinfo response. */
  extractProfile: (userinfo: unknown) => { subject: string; displayName: string };
}

function sessionExpiresAt(): string {
  return new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
}

function generateToken(): string {
  return crypto.randomBytes(32).toString("hex");
}

function parseCookies(req: Request): Record<string, string> {
  const header = req.headers.cookie;
  if (!header) return {};
  const out: Record<string, string> = {};
  for (const part of header.split(";")) {
    const eq = part.indexOf("=");
    if (eq < 0) continue;
    const raw = part.slice(eq + 1).trim();
    try { out[part.slice(0, eq).trim()] = decodeURIComponent(raw); } catch { out[part.slice(0, eq).trim()] = raw; }
  }
  return out;
}

// ---- provider configs ----

function googleConfig(): ProviderConfig | null {
  const id = process.env.GOOGLE_CLIENT_ID;
  const secret = process.env.GOOGLE_CLIENT_SECRET;
  if (!id || !secret) return null;
  return {
    id: "google",
    name: "Google",
    clientId: id,
    clientSecret: secret,
    issuerUrl: process.env.GOOGLE_ISSUER_URL || "https://accounts.google.com",
    authParams: { scope: "openid profile" },
    extractProfile: (u: unknown) => {
      const p = u as Record<string, unknown>;
      return { subject: String(p.sub), displayName: String(p.name ?? p.sub) };
    },
  };
}

function githubConfig(): ProviderConfig | null {
  const id = process.env.GITHUB_CLIENT_ID;
  const secret = process.env.GITHUB_CLIENT_SECRET;
  if (!id || !secret) return null;
  return {
    id: "github",
    name: "GitHub",
    clientId: id,
    clientSecret: secret,
    issuerUrl: process.env.GITHUB_ISSUER_URL || "https://github.com",
    authParams: { scope: "read:user" },
    extractProfile: (u: unknown) => {
      const p = u as Record<string, unknown>;
      return { subject: String(p.id), displayName: String(p.login ?? p.id) };
    },
  };
}

function configuredProviders(): ProviderConfig[] {
  return [googleConfig(), githubConfig()].filter((c): c is ProviderConfig => c !== null);
}

// ---- OIDC client cache ----

const clientCache = new Map<string, oidc.Configuration>();

async function getOidcClient(config: ProviderConfig): Promise<oidc.Configuration> {
  const cached = clientCache.get(config.id);
  if (cached) return cached;

  let server: oidc.ServerMetadata;
  if (config.id === "github") {
    server = {
      issuer: config.issuerUrl,
      authorization_endpoint: "https://github.com/login/oauth/authorize",
      token_endpoint: "https://github.com/login/oauth/access_token",
      userinfo_endpoint: "https://api.github.com/user",
    };
  } else {
    const discovered = await oidc.discovery(new URL(config.issuerUrl), config.clientId, undefined, undefined, {
      execute: [oidc.allowInsecureRequests],
    });
    server = discovered.serverMetadata();
  }

  const cfg = new oidc.Configuration(server, config.clientId, undefined, oidc.ClientSecretPost(config.clientSecret));
  // No client auth for GitHub — they use query params
  if (config.id === "github") {
    (cfg as any).clientAuth = undefined;
  }
  clientCache.set(config.id, cfg);
  return cfg;
}

// ---- route helpers ----

async function handleLogin(req: Request, res: Response, config: ProviderConfig): Promise<void> {
  const cfg = await getOidcClient(config);
  // GitHub doesn't use PKCE with a secret; Google uses standard OIDC
  const codeVerifier = oidc.randomPKCECodeVerifier();
  const codeChallenge = await oidc.calculatePKCECodeChallenge(codeVerifier);
  const state = oidc.randomState();

  const params: Record<string, string> = { ...config.authParams };
  params.code_challenge = codeChallenge;
  params.code_challenge_method = "S256";

  // Persist state+verifier in a short-lived cookie so we can validate on callback.
  const statePayload = JSON.stringify({ state, verifier: codeVerifier, provider: config.id });
  res.cookie("dp_oauth", Buffer.from(statePayload).toString("base64"), {
    httpOnly: true,
    secure: true,
    sameSite: "lax",
    maxAge: 10 * 60 * 1000, // 10 min
  });

  // Build the redirect URI. Use PUBLIC_URL when configured, otherwise the
  // request's own origin so the OAuth flow works in dev/testing.
  const base = (process.env.PUBLIC_URL || `${req.protocol}://${req.get("host")}`).replace(/\/+$/, "");
  const redirect_uri = `${base}/api/auth/callback/${config.id}`;

  const redirectUrl = oidc.buildAuthorizationUrl(cfg, {
    redirect_uri,
    scope: params.scope ?? "",
    state,
    ...params,
  });

  res.redirect(redirectUrl.href);
}

async function handleCallback(req: Request, res: Response, config: ProviderConfig): Promise<void> {
  const cookies = parseCookies(req);
  const oauthCookie = cookies["dp_oauth"];
  if (!oauthCookie) {
    res.status(400).json({ error: "Missing OAuth state cookie" });
    return;
  }
  res.clearCookie("dp_oauth", { httpOnly: true, secure: true, sameSite: "lax" });

  let statePayload: { state: string; verifier: string; provider: string };
  try {
    statePayload = JSON.parse(Buffer.from(oauthCookie, "base64").toString("utf-8"));
  } catch {
    res.status(400).json({ error: "Invalid OAuth state cookie" });
    return;
  }

  if (statePayload.state !== req.query.state || statePayload.provider !== config.id) {
    res.status(400).json({ error: "State mismatch" });
    return;
  }

  const cfg = await getOidcClient(config);

  // Build the full callback URL. Use PUBLIC_URL when configured; otherwise
  // fall back to the request's own origin so token exchange works in dev/test.
  const callbackBase = (process.env.PUBLIC_URL || `${req.protocol}://${req.get("host")}`).replace(/\/+$/, "");
  const callbackUrl = `${callbackBase}/api/auth/callback/${config.id}?${new URLSearchParams(req.query as Record<string, string>).toString()}`;

  let tokens: oidc.TokenEndpointResponse;
  try {
    tokens = await oidc.authorizationCodeGrant(cfg, new URL(callbackUrl), {
      pkceCodeVerifier: statePayload.verifier,
      expectedState: statePayload.state,
    });
  } catch (e) {
    console.error(`${config.id} token exchange failed:`, e);
    res.status(401).json({ error: "Authentication failed" });
    return;
  }

  const accessToken = tokens.access_token;
  if (!accessToken) {
    res.status(401).json({ error: "No access token received" });
    return;
  }

  let userinfo: unknown;
  try {
    userinfo = await oidc.fetchUserInfo(cfg, accessToken, config.id === "google" ? config.issuerUrl : "https://api.github.com/user");
  } catch (e) {
    console.error(`${config.id} userinfo fetch failed:`, e);
    res.status(401).json({ error: "Failed to fetch user info" });
    return;
  }

  const profile = config.extractProfile(userinfo);
  if (!profile.subject) {
    res.status(401).json({ error: "No subject in userinfo" });
    return;
  }

  // Upsert user
  const row = db
    .prepare("SELECT id, display_name FROM user WHERE provider = ? AND provider_subject = ?")
    .get(config.id, profile.subject) as { id: number; display_name: string } | undefined;

  let userId: number;
  if (row) {
    userId = row.id;
    if (row.display_name !== profile.displayName) {
      db.prepare("UPDATE user SET display_name = ? WHERE id = ?").run(profile.displayName, userId);
    }
  } else {
    const result = db
      .prepare("INSERT INTO user (provider, provider_subject, display_name) VALUES (?, ?, ?)")
      .run(config.id, profile.subject, profile.displayName);
    userId = Number(result.lastInsertRowid);
  }

  // Create session
  const token = generateToken();
  db.prepare("INSERT INTO session (user_id, token, expires_at) VALUES (?, ?, ?)").run(userId, token, sessionExpiresAt());

  res.cookie("dp_sid", token, {
    httpOnly: true,
    secure: true,
    sameSite: "lax",
    maxAge: 7 * 24 * 60 * 60 * 1000,
    path: "/",
  });

  res.redirect("/");
}

function handleLogout(_req: Request, res: Response): void {
  const cookies = parseCookies(_req);
  const token = cookies["dp_sid"];
  if (token) {
    db.prepare("DELETE FROM session WHERE token = ?").run(token);
  }
  res.clearCookie("dp_sid", { httpOnly: true, secure: true, sameSite: "lax", path: "/" });
  res.json({ ok: true });
}

function handleMe(req: Request, res: Response): void {
  const cookies = parseCookies(req);
  const token = cookies["dp_sid"];
  if (!token) {
    res.status(401).json({ error: "Not signed in" });
    return;
  }
  const session = db
    .prepare("SELECT user_id, expires_at FROM session WHERE token = ?")
    .get(token) as { user_id: number; expires_at: string } | undefined;

  if (!session || new Date(session.expires_at) < new Date()) {
    res.clearCookie("dp_sid", { httpOnly: true, secure: true, sameSite: "lax", path: "/" });
    res.status(401).json({ error: "Session expired" });
    return;
  }

  const user = db.prepare("SELECT id, provider, display_name FROM user WHERE id = ?").get(session.user_id) as
    | { id: number; provider: string; display_name: string }
    | undefined;

  if (!user) {
    res.clearCookie("dp_sid", { httpOnly: true, secure: true, sameSite: "lax", path: "/" });
    res.status(401).json({ error: "User not found" });
    return;
  }

  res.json({ id: user.id, provider: user.provider, displayName: user.display_name });
}

// ---- router ----

export function authRouter(): Router {
  const router = createRouter();

  const providers = configuredProviders();

  // List configured providers so the UI knows which buttons to show.
  router.get("/api/auth/providers", (_req, res) => {
    res.json({ providers: providers.map((p) => ({ id: p.id, name: p.name })) });
  });

  for (const config of providers) {
    router.get(`/api/auth/login/${config.id}`, (req, res) => handleLogin(req, res, config));
    router.get(`/api/auth/callback/${config.id}`, (req, res) => handleCallback(req, res, config));
  }

  router.post("/api/auth/logout", handleLogout);
  router.get("/api/auth/me", handleMe);

  return router;
}
