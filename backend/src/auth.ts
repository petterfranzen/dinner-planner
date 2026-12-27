import crypto from "node:crypto";
import type { Request, RequestHandler, Response, Router } from "express";
import { Router as createRouter } from "express";
import * as oidc from "openid-client";
import { db } from "./db.js";
import { dataOwnerOf, deleteAccount, removeEmptyHouseholds } from "./household.js";
import { createRateLimiter } from "./middleware/rateLimit.js";
import { COOKIE_OPTIONS, DISPLAY_NAME_MAX, deleteExpiredSessions, endSession, plainName, readCookie, sessionUser, startSession } from "./session.js";
import { say } from "./messages.js";

// ---- configuration ----

interface Profile {
  subject: string;
  displayName: string;
}

interface Provider {
  id: string;
  name: string;
  scope: string;
  /** True for OIDC providers: sends a nonce and requires an ID token. */
  openid: boolean;
  /** Resolves the client; discovery (a network call) happens here, if any. */
  connect: () => Promise<oidc.Configuration>;
  fetchProfile: (cfg: oidc.Configuration, tokens: Tokens) => Promise<Profile>;
}

type Tokens = Awaited<ReturnType<typeof oidc.authorizationCodeGrant>>;

export interface LoginConfig {
  providers: Provider[];
  sessionSecret: string;
  /** Origin of PUBLIC_URL, or null when unset (then only loopback works). */
  publicOrigin: string | null;
}

const HTTP_TIMEOUT_S = 10;

const isLoopback = (hostname: string) => ["localhost", "127.0.0.1", "[::1]"].includes(hostname);

/** Plain http is only ever for a local fake provider, never for a real one. */
const insecureExtensions = (issuer: URL) => (issuer.protocol === "http:" ? [oidc.allowInsecureRequests] : []);

function googleProvider(clientId: string, clientSecret: string, issuer: URL): Provider {
  return {
    id: "google",
    name: "Google",
    scope: "openid profile",
    openid: true,
    connect: () =>
      oidc.discovery(issuer, clientId, undefined, oidc.ClientSecretPost(clientSecret), {
        execute: insecureExtensions(issuer),
        timeout: HTTP_TIMEOUT_S,
      }),
    fetchProfile: async (cfg, tokens) => {
      const subject = tokens.claims()?.sub;
      if (!subject) throw new Error("no subject in the ID token");
      const info = await oidc.fetchUserInfo(cfg, tokens.access_token, subject);
      return { subject, displayName: info.name || "Google user" };
    },
  };
}

function githubProvider(clientId: string, clientSecret: string, baseUrl: URL): Provider {
  const base = baseUrl.href.replace(/\/+$/, "");
  const userUrl = new URL(base === "https://github.com" ? "https://api.github.com/user" : `${base}/api/v3/user`);
  return {
    id: "github",
    name: "GitHub",
    scope: "read:user",
    openid: false,
    connect: async () => {
      const cfg = new oidc.Configuration(
        {
          // GitHub sends this value as `iss` on the callback (RFC 9207), and
          // openid-client rejects the response if it doesn't match.
          issuer: `${base}/login/oauth`,
          authorization_endpoint: `${base}/login/oauth/authorize`,
          token_endpoint: `${base}/login/oauth/access_token`,
        },
        clientId,
        undefined,
        oidc.ClientSecretPost(clientSecret),
      );
      cfg.timeout = HTTP_TIMEOUT_S;
      for (const extend of insecureExtensions(baseUrl)) extend(cfg);
      return cfg;
    },
    // GitHub's /user is not an OIDC userinfo endpoint: it has `id`, no `sub`.
    // fetchUserInfo rejects that even with skipSubjectCheck, so call it as an
    // ordinary protected resource.
    fetchProfile: async (cfg, tokens) => {
      const headers = new Headers({ accept: "application/vnd.github+json" });
      const res = await oidc.fetchProtectedResource(cfg, tokens.access_token, userUrl, "GET", undefined, headers);
      if (res.status !== 200) throw new Error(`user endpoint answered ${res.status}`);
      // JSON.parse messages quote the body, so replace them.
      const user = (await res.json().catch(() => {
        throw new Error("user endpoint did not answer with JSON");
      })) as { id?: unknown; login?: unknown } | null;
      if (!Number.isSafeInteger(user?.id)) throw new Error("no numeric id from the user endpoint");
      return {
        subject: String(user!.id),
        displayName: typeof user!.login === "string" && user!.login ? user!.login : "GitHub user",
      };
    },
  };
}

function parsePublicUrl(raw: string | undefined): string | null {
  if (!raw) return null;
  const url = URL.canParse(raw) ? new URL(raw) : null;
  const secure = url && (url.protocol === "https:" || (url.protocol === "http:" && isLoopback(url.hostname)));
  if (!url || !secure || url.href !== `${url.origin}/`) {
    throw new Error("PUBLIC_URL must be an https origin with no path (http only for localhost)");
  }
  return url.origin;
}

/**
 * Reads the sign-in settings; an empty variable counts as unset. Returns null
 * when none is set. Throws on a half-finished configuration rather than falling
 * back to the open, no-login mode.
 */
export function loadLoginConfig(env: NodeJS.ProcessEnv = process.env): LoginConfig | null {
  const read = (name: string) => env[name]?.trim() || undefined;
  const providers: Provider[] = [];
  const add = (prefix: "GOOGLE" | "GITHUB", create: typeof googleProvider, defaultIssuer: string) => {
    const id = read(`${prefix}_CLIENT_ID`);
    const secret = read(`${prefix}_CLIENT_SECRET`);
    if (!id && !secret) return;
    if (!id || !secret) throw new Error(`${prefix}_CLIENT_ID and ${prefix}_CLIENT_SECRET must be set together`);
    providers.push(create(id, secret, new URL(read(`${prefix}_ISSUER_URL`) || defaultIssuer)));
  };
  add("GOOGLE", googleProvider, "https://accounts.google.com");
  add("GITHUB", githubProvider, "https://github.com");
  const publicOrigin = parsePublicUrl(read("PUBLIC_URL"));
  const sessionSecret = read("SESSION_SECRET");
  if (providers.length === 0) {
    if (!publicOrigin && !sessionSecret) return null;
    throw new Error(
      "PUBLIC_URL or SESSION_SECRET is set but no sign-in provider is: GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET, " +
        "or the GITHUB_ pair, must be set too (unset all of them to run without a login)",
    );
  }
  if (!sessionSecret) throw new Error("SESSION_SECRET must be set when a sign-in provider is configured");
  return { providers, sessionSecret, publicOrigin };
}

/**
 * The origin the browser uses. Without PUBLIC_URL the Host header decides, and
 * since a client controls that, only loopback is accepted (local development).
 */
export function appOrigin(config: LoginConfig, req: Request): string | null {
  if (config.publicOrigin) return config.publicOrigin;
  const candidate = `${req.protocol}://${req.get("host")}`;
  if (!URL.canParse(candidate)) return null;
  const url = new URL(candidate);
  return isLoopback(url.hostname) ? url.origin : null;
}

// ---- sign-in attempt cookie ----

// One sign-in attempt, kept in the browser between the redirect out and the
// callback. Signed with SESSION_SECRET so only values this server issued, and
// only for ten minutes, are accepted.
const ATTEMPT_COOKIE = "__Host-dp_oauth";
const ATTEMPT_TTL_MS = 10 * 60 * 1000;

interface Attempt {
  provider: string;
  state: string;
  verifier: string;
  nonce: string;
  expiresAt: number;
}

const sign = (value: string, secret: string) => crypto.createHmac("sha256", secret).update(value).digest();

function sealAttempt(attempt: Attempt, secret: string): string {
  const payload = Buffer.from(JSON.stringify(attempt)).toString("base64url");
  return `${payload}.${sign(payload, secret).toString("base64url")}`;
}

function openAttempt(sealed: string, secret: string): Attempt | null {
  const [payload, signature = ""] = sealed.split(".");
  const given = Buffer.from(signature, "base64url");
  const expected = sign(payload, secret);
  if (given.length !== expected.length || !crypto.timingSafeEqual(given, expected)) return null;
  const attempt = JSON.parse(Buffer.from(payload, "base64url").toString("utf-8")) as Attempt;
  return attempt.expiresAt > Date.now() ? attempt : null;
}

// ---- handlers ----

/**
 * Back to the app, which shows a message of its own (see App.tsx). The flag is
 * fixed: nothing from the provider or the request goes into the URL.
 */
const signInFailed = (res: Response) => res.redirect("/?signin=failed");

/** Express 4 ignores a rejected promise, which would leave the request hanging. */
function guarded(provider: Provider, handler: (req: Request, res: Response) => Promise<void>): RequestHandler {
  return (req, res) => {
    handler(req, res).catch((e: unknown) => {
      // Only the message: the error object can carry the provider's response.
      console.error(`${provider.id} sign-in failed: ${e instanceof Error ? e.message : "unknown error"}`);
      signInFailed(res);
    });
  };
}

/** Cut rather than refused: a strange name must not keep anyone from signing in. */
const storableName = (name: string) => [...plainName(name.replaceAll("\0", ""))].slice(0, DISPLAY_NAME_MAX).join("");

function upsertUser(provider: string, profile: Profile): number {
  const row = db
    .prepare(
      `INSERT INTO user (provider, provider_subject, display_name) VALUES (?, ?, ?)
       ON CONFLICT (provider, provider_subject) DO UPDATE SET display_name = excluded.display_name
       RETURNING id`,
    )
    .get(provider, profile.subject, storableName(profile.displayName)) as { id: number };
  return row.id;
}

/**
 * Hands the data that belongs to no user to the household of the one that
 * CLAIM_LEGACY_DATA_FOR names, as "<provider>:<subject>", when they sign in. Happens once per database: what
 * the API_TOKEN bearer adds afterwards stays the household's.
 */
function claimLegacyData(provider: string, subject: string, userId: number): void {
  const target = process.env.CLAIM_LEGACY_DATA_FOR?.trim();
  if (!target || target !== `${provider}:${subject}`) return;
  const claim = db.transaction(() => {
    if (db.prepare("INSERT OR IGNORE INTO legacy_claim (id) VALUES (1)").run().changes === 0) return;
    const owner = dataOwnerOf(userId);
    db.prepare("UPDATE recipe SET user_id = ? WHERE user_id IS NULL").run(owner);
    // Moved, not copied, so nothing of the household's points at a user's
    // recipe. Where the user already has the slot or mark, theirs wins.
    db.prepare(
      `INSERT OR IGNORE INTO user_meal_plan_entry
         (user_id, week_start_date, day_of_week, meal_type, recipe_id, servings_override, note)
       SELECT ?, week_start_date, day_of_week, meal_type, recipe_id, servings_override, note FROM meal_plan_entry`,
    ).run(owner);
    db.prepare("DELETE FROM meal_plan_entry").run();
    db.prepare("INSERT OR IGNORE INTO user_pantry_have (user_id, name, have) SELECT ?, name, have FROM pantry_have").run(
      owner,
    );
    db.prepare("DELETE FROM pantry_have").run();
    for (const table of ["shopping_tick", "shopping_item"]) {
      db.prepare(`UPDATE OR IGNORE ${table} SET user_id = ? WHERE user_id IS NULL`).run(owner);
      db.prepare(`DELETE FROM ${table} WHERE user_id IS NULL`).run();
    }
  });
  claim();
}

function mountProvider(router: Router, provider: Provider, config: LoginConfig): void {
  const callbackPath = `/api/auth/callback/${provider.id}`;

  // Kept after the first success; a failed discovery is retried next time.
  let client: oidc.Configuration | undefined;
  const connect = async () => (client ??= await provider.connect());

  router.get(
    `/api/auth/login/${provider.id}`,
    guarded(provider, async (req, res) => {
      const origin = appOrigin(config, req);
      if (!origin) {
        console.error("sign-in refused: set PUBLIC_URL to use it on anything but localhost");
        signInFailed(res);
        return;
      }
      const cfg = await connect();
      const attempt: Attempt = {
        provider: provider.id,
        state: oidc.randomState(),
        verifier: oidc.randomPKCECodeVerifier(),
        nonce: oidc.randomNonce(),
        expiresAt: Date.now() + ATTEMPT_TTL_MS,
      };
      const url = oidc.buildAuthorizationUrl(cfg, {
        redirect_uri: origin + callbackPath,
        scope: provider.scope,
        state: attempt.state,
        code_challenge: await oidc.calculatePKCECodeChallenge(attempt.verifier),
        code_challenge_method: "S256",
        ...(provider.openid ? { nonce: attempt.nonce } : {}),
      });
      res.cookie(ATTEMPT_COOKIE, sealAttempt(attempt, config.sessionSecret), {
        ...COOKIE_OPTIONS,
        maxAge: ATTEMPT_TTL_MS,
      });
      res.redirect(url.href);
    }),
  );

  router.get(
    callbackPath,
    guarded(provider, async (req, res) => {
      const sealed = readCookie(req, ATTEMPT_COOKIE);
      if (!sealed) {
        signInFailed(res);
        return;
      }
      res.clearCookie(ATTEMPT_COOKIE, COOKIE_OPTIONS); // single use

      const attempt = openAttempt(sealed, config.sessionSecret);
      const origin = appOrigin(config, req);
      if (!attempt || !origin || attempt.provider !== provider.id || attempt.state !== req.query.state) {
        signInFailed(res);
        return;
      }
      if (req.query.error === "access_denied") {
        res.redirect("/"); // the visitor pressed Cancel at the provider
        return;
      }

      // The query as received, on the origin the redirect_uri was built from.
      const callbackUrl = new URL(origin + callbackPath);
      callbackUrl.search = new URL(req.originalUrl, origin).search;

      const cfg = await connect();
      const tokens = await oidc.authorizationCodeGrant(cfg, callbackUrl, {
        pkceCodeVerifier: attempt.verifier,
        expectedState: attempt.state,
        ...(provider.openid ? { expectedNonce: attempt.nonce, idTokenExpected: true } : {}),
      });
      const profile = await provider.fetchProfile(cfg, tokens);

      const userId = upsertUser(provider.id, profile);
      claimLegacyData(provider.id, profile.subject, userId);
      startSession(req, res, userId);
      res.redirect("/");
    }),
  );
}

// ---- router ----

/** The open /api/auth routes. With no provider only the (empty) list exists. */
export function authRouter(config: LoginConfig | null): Router {
  const router = createRouter();
  router.use("/api/auth", (_req, res, next) => {
    res.setHeader("Cache-Control", "no-store");
    next();
  });

  // Lets the UI know which buttons to show, and whether there is a login at all.
  router.get("/api/auth/providers", (_req, res) => {
    res.json({ providers: (config?.providers ?? []).map(({ id, name }) => ({ id, name })) });
  });
  if (!config) return router;

  // A cap on sign-in attempts, before the provider routes so it also covers a
  // burst of callbacks. Keyed by client IP: there is no user yet. Over the cap
  // is a 429, so a password-less login cannot be hammered either.
  const limitSignIn = createRateLimiter({
    windowMs: Number(process.env.SIGNIN_RATE_LIMIT_WINDOW_MS ?? 15 * 60 * 1000),
    max: Number(process.env.SIGNIN_RATE_LIMIT_MAX ?? 20),
  });
  router.use("/api/auth/login", limitSignIn);
  router.use("/api/auth/callback", limitSignIn);

  deleteExpiredSessions();
  removeEmptyHouseholds(); // the version before households leaves them behind
  for (const provider of config.providers) mountProvider(router, provider, config);

  router.post("/api/auth/logout", (req, res) => {
    endSession(req, res);
    res.json({ ok: true });
  });

  router.get("/api/auth/me", (req, res) => {
    const user = sessionUser(req, res);
    if (user) res.json(user);
    else res.status(401).json({ error: say("Not signed in") });
  });

  // "Delete my account": everything a user owns, sessions included, references
  // the user row with ON DELETE CASCADE. What they share stays with the others.
  router.delete("/api/auth/account", (req, res) => {
    const user = sessionUser(req, res);
    if (!user) return res.status(401).json({ error: say("Not signed in") });
    deleteAccount(user.id);
    endSession(req, res);
    res.json({ ok: true });
  });

  return router;
}
