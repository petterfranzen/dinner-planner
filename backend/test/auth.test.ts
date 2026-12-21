import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, jest } from "@jest/globals";
import crypto from "node:crypto";
import fs from "node:fs";
import type http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import type { Database } from "better-sqlite3";
import { ACCESS_TOKEN, CLIENT_ID, CLIENT_SECRET, LEAK, startFakeProvider } from "./fakeProvider.js";

// The real app and the real openid-client, against a strict fake provider.

const SESSION = "__Host-dp_sid";
const ATTEMPT = "__Host-dp_oauth";
const AUTH_VARS = [
  "GOOGLE_CLIENT_ID",
  "GOOGLE_CLIENT_SECRET",
  "GOOGLE_ISSUER_URL",
  "GITHUB_CLIENT_ID",
  "GITHUB_CLIENT_SECRET",
  "GITHUB_ISSUER_URL",
  "SESSION_SECRET",
  "PUBLIC_URL",
  "API_TOKEN",
  "CORS_ORIGINS",
  "TRUST_PROXY_HOPS",
];

let fake: Awaited<ReturnType<typeof startFakeProvider>>;
let createApp: typeof import("../src/app.js").createApp;
let db: Database;
let dataDir = "";
let logged: jest.SpiedFunction<typeof console.error>;
const servers: http.Server[] = [];

beforeAll(async () => {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "dp-auth-test-"));
  process.env.DATA_DIR = dataDir;
  fake = await startFakeProvider();
  ({ createApp } = await import("../src/app.js"));
  ({ db } = await import("../src/db.js"));
}, 30000);

beforeEach(() => {
  logged = jest.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  jest.restoreAllMocks();
  for (const key of Object.keys(fake.faults)) delete fake.faults[key as keyof typeof fake.faults];
  for (const server of servers.splice(0)) server.close();
  db.exec("DELETE FROM user"); // sessions go with it
});

afterAll(() => {
  fake.close();
  db.close();
  fs.rmSync(dataDir, { recursive: true, force: true });
});

const google = () => ({
  GOOGLE_CLIENT_ID: CLIENT_ID,
  GOOGLE_CLIENT_SECRET: CLIENT_SECRET,
  GOOGLE_ISSUER_URL: fake.url,
  SESSION_SECRET: "test-session-secret",
});
const github = () => ({
  GITHUB_CLIENT_ID: CLIENT_ID,
  GITHUB_CLIENT_SECRET: CLIENT_SECRET,
  GITHUB_ISSUER_URL: fake.url,
  SESSION_SECRET: "test-session-secret",
});

function build(env: Record<string, string>) {
  for (const name of AUTH_VARS) delete process.env[name];
  Object.assign(process.env, env);
  return createApp();
}

async function start(env: Record<string, string>): Promise<string> {
  const app = build(env);
  const server = await new Promise<http.Server>((resolve) => {
    const s = app.listen(0, "127.0.0.1", () => resolve(s));
  });
  servers.push(server);
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

/** A cookie jar over fetch that never follows redirects. */
class Browser {
  cookies = new Map<string, string>();
  setCookies: string[] = [];

  constructor(private app: string) {}

  async get(target: string, init: RequestInit = {}) {
    const cookie = [...this.cookies].map(([k, v]) => `${k}=${v}`).join("; ");
    const res = await fetch(new URL(target, this.app), {
      redirect: "manual",
      ...init,
      headers: { ...(init.headers as Record<string, string>), ...(cookie ? { cookie } : {}) },
    });
    this.setCookies = res.headers.getSetCookie();
    for (const line of this.setCookies) {
      const [, name, value] = /^([^=]+)=([^;]*)/.exec(line)!;
      if (value) this.cookies.set(name, value);
      else this.cookies.delete(name);
    }
    return res;
  }

  /** Goes to the provider and returns the callback URL it sends us back to. */
  async authorize(provider: string): Promise<string> {
    const login = await this.get(`/api/auth/login/${provider}`);
    expect(login.status).toBe(302);
    const res = await fetch(login.headers.get("location")!, { redirect: "manual" });
    expect(res.status).toBe(302);
    return res.headers.get("location")!;
  }

  async signIn(provider = "google") {
    return this.get(await this.authorize(provider));
  }
}

const status = async (url: string, init?: RequestInit) => (await fetch(url, init)).status;
/** Failures land back in the app with a fixed flag, nothing from the provider. */
const expectSentBack = (res: Response) =>
  expect([res.status, res.headers.get("location")]).toEqual([302, "/?signin=failed"]);
const sessionCount = () => (db.prepare("SELECT count(*) AS n FROM session").get() as { n: number }).n;
const loggedText = () => logged.mock.calls.map((args) => args.map((a) => String((a as Error)?.stack ?? a)).join(" ")).join("\n");

describe("providers", () => {
  it("lists only the configured ones", async () => {
    const list = async (env: Record<string, string>) =>
      (await (await fetch(`${await start(env)}/api/auth/providers`)).json()) as unknown;
    expect(await list({})).toEqual({ providers: [] });
    expect(await list(google())).toEqual({ providers: [{ id: "google", name: "Google" }] });
    expect(await list({ ...google(), ...github() })).toEqual({
      providers: [
        { id: "google", name: "Google" },
        { id: "github", name: "GitHub" },
      ],
    });
  });

  it("has no login route for an unconfigured provider", async () => {
    const app = await start(google());
    const res = await fetch(`${app}/api/auth/login/github`, { redirect: "manual" });
    expect(res.status).toBe(401);
  });
});

describe("configuration", () => {
  it.each([
    ["an id without its secret", () => ({ GOOGLE_CLIENT_ID: "x" })],
    ["a secret without its id", () => ({ GITHUB_CLIENT_SECRET: "x" })],
    ["a missing SESSION_SECRET", () => ({ ...google(), SESSION_SECRET: "" })],
    ["a PUBLIC_URL with a path", () => ({ ...google(), PUBLIC_URL: "https://dinner.example/app" })],
    ["PUBLIC_URL and SESSION_SECRET but no provider", () => ({ PUBLIC_URL: "https://dinner.example", SESSION_SECRET: "x" })],
    ["only PUBLIC_URL", () => ({ PUBLIC_URL: "https://dinner.example" })],
    ["only SESSION_SECRET", () => ({ SESSION_SECRET: "x", GOOGLE_CLIENT_ID: "", GOOGLE_CLIENT_SECRET: "" })],
    ["a malformed PUBLIC_URL and no provider", () => ({ PUBLIC_URL: "dinner.example" })],
    ["a TRUST_PROXY_HOPS that isn't a whole number", () => ({ TRUST_PROXY_HOPS: "true" })],
    ["a negative TRUST_PROXY_HOPS", () => ({ TRUST_PROXY_HOPS: "-1" })],
    ["a plain-http PUBLIC_URL", () => ({ ...google(), PUBLIC_URL: "http://dinner.example" })],
    ["a malformed PUBLIC_URL", () => ({ ...google(), PUBLIC_URL: "dinner.example" })],
  ])("refuses to start with %s", (_name, env) => {
    expect(() => build(env())).toThrow(/must be/);
  });

  it("starts without a login when every variable is empty, as compose passes them", async () => {
    const app = await start(Object.fromEntries(AUTH_VARS.map((name) => [name, ""])));
    expect(await status(`${app}/api/recipes`)).toBe(200);
  });

  it.each([
    ["", "10.0.0.1"], // nginx only: the last entry is the client
    ["2", "203.0.113.7"], // tunnel, then nginx: the last entry is the tunnel
  ])("TRUST_PROXY_HOPS=%j takes the client address from the right proxy", async (hops, expected) => {
    const app = build({ TRUST_PROXY_HOPS: hops });
    const req = Object.create(app.request, {
      headers: { value: { "x-forwarded-for": "203.0.113.7, 10.0.0.1" } },
      socket: { value: { remoteAddress: "127.0.0.1" } },
      connection: { value: { remoteAddress: "127.0.0.1" } },
      app: { value: app },
    }) as { ip: string };
    expect(req.ip).toBe(expected);
  });

  it("without PUBLIC_URL, refuses a sign-in on anything but localhost", async () => {
    const { loadLoginConfig, appOrigin } = await import("../src/auth.js");
    const req = (host: string) => ({ protocol: "https", get: () => host }) as never;
    const open = loadLoginConfig(google())!;
    expect(appOrigin(open, req("evil.example"))).toBeNull();
    expect(appOrigin(open, req("localhost.evil.example"))).toBeNull();
    expect(appOrigin(open, req("localhost:4000"))).toBe("https://localhost:4000");
    const fixed = loadLoginConfig({ ...google(), PUBLIC_URL: "https://dinner.example/" })!;
    expect(appOrigin(fixed, req("evil.example"))).toBe("https://dinner.example");
  });
});

describe("the /api gate", () => {
  const bearer = (token: string) => ({ headers: { authorization: `Bearer ${token}` } });

  it("no provider, no API_TOKEN: open, as before", async () => {
    const app = await start({});
    expect(await status(`${app}/api/recipes`)).toBe(200);
    expect(await status(`${app}/api/health`)).toBe(200);
    // No Origin check either: nothing here relies on a cookie.
    const init = { method: "DELETE", headers: { origin: "http://other.example" } };
    expect(await status(`${app}/api/shopping-list/pantry`, init)).toBeLessThan(300);
  });

  it("no provider, API_TOKEN: the old token gate", async () => {
    const app = await start({ API_TOKEN: "local-token" });
    expect(await status(`${app}/api/recipes`)).toBe(401);
    expect(await status(`${app}/api/recipes`, bearer("wrong"))).toBe(401);
    expect(await status(`${app}/api/recipes`, bearer("local-token"))).toBe(200);
  });

  it("provider, no API_TOKEN: needs a session", async () => {
    const app = await start(google());
    for (const route of ["recipes", "meal-plan", "shopping-list", "shopping-list/pantry", "auth/me"]) {
      expect(await status(`${app}/api/${route}`)).toBe(401);
    }
    expect(await status(`${app}/api/recipes`, bearer("anything"))).toBe(401);
    expect(await status(`${app}/api/health`)).toBe(200);
    const browser = new Browser(app);
    await browser.signIn();
    expect((await browser.get("/api/recipes")).status).toBe(200);
  });

  it("provider and API_TOKEN: either one passes", async () => {
    const app = await start({ ...google(), API_TOKEN: "local-token" });
    expect(await status(`${app}/api/recipes`)).toBe(401);
    expect(await status(`${app}/api/recipes`, bearer("wrong"))).toBe(401);
    expect(await status(`${app}/api/recipes`, bearer("local-token"))).toBe(200);
    const browser = new Browser(app);
    await browser.signIn();
    expect((await browser.get("/api/recipes")).status).toBe(200);
  });
});

describe("sign-in", () => {
  it.each([
    ["google", google, "google-sub-123", "Test User"],
    ["github", github, "4242", "test-user"],
  ])("%s: completes against a provider that checks everything", async (id, env, subject, displayName) => {
    const browser = new Browser(await start(env()));
    const res = await browser.signIn(id);
    expect([res.status, res.headers.get("location")]).toEqual([302, "/"]);

    const me = await browser.get("/api/auth/me");
    expect(me.headers.get("cache-control")).toBe("no-store");
    expect(await me.json()).toEqual({ id: expect.any(Number), provider: id, displayName });
    expect(db.prepare("SELECT provider, provider_subject FROM user").all()).toEqual([
      { provider: id, provider_subject: subject },
    ]);
    expect(logged).not.toHaveBeenCalled();
  });

  it("reuses the user on the next sign-in and follows a renamed account", async () => {
    const app = await start(github());
    await new Browser(app).signIn("github");
    fake.faults.githubUser = { id: 4242, login: "renamed" };
    await new Browser(app).signIn("github");
    expect(db.prepare("SELECT display_name FROM user").all()).toEqual([{ display_name: "renamed" }]);
  });

  it("builds the redirect URI from PUBLIC_URL, whatever the proxy forwards", async () => {
    const app = await start({ ...google(), PUBLIC_URL: "https://dinner.example/" });
    const browser = new Browser(app);
    const callback = new URL(await browser.authorize("google"));
    expect(callback.origin + callback.pathname).toBe("https://dinner.example/api/auth/callback/google");
    // The proxy hands the callback to the backend over plain http.
    const res = await browser.get(callback.pathname + callback.search);
    expect([res.status, res.headers.get("location")]).toEqual([302, "/"]);
  });

  it("sets host-only, httpOnly, Secure, Lax cookies with an expiry", async () => {
    const browser = new Browser(await start(google()));
    const callback = await browser.authorize("google");
    const attempt = browser.setCookies.find((c) => c.startsWith(`${ATTEMPT}=`))!;
    await browser.get(callback);
    const session = browser.setCookies.find((c) => c.startsWith(`${SESSION}=`))!;
    for (const cookie of [attempt, session]) {
      for (const flag of ["HttpOnly", "Secure", "SameSite=Lax", "Path=/", "Max-Age="]) expect(cookie).toContain(flag);
      expect(cookie).not.toContain("Domain");
    }
    expect(browser.cookies.has(ATTEMPT)).toBe(false); // used up
  });

  it("goes home without a session when the visitor cancels", async () => {
    const browser = new Browser(await start(google()));
    const state = new URL(await browser.authorize("google")).searchParams.get("state");
    const res = await browser.get(`/api/auth/callback/google?error=access_denied&state=${state}`);
    expect([res.status, res.headers.get("location")]).toEqual([302, "/"]);
    expect(sessionCount()).toBe(0);
  });
});

describe("a callback that doesn't belong to this browser's attempt", () => {
  let browser: Browser;
  let callback: string;

  beforeEach(async () => {
    browser = new Browser(await start({ ...google(), ...github() }));
    callback = await browser.authorize("google");
  });

  const expectRejected = async (url: string) => {
    expectSentBack(await browser.get(url));
    expect(sessionCount()).toBe(0);
  };

  it("no cookie", async () => {
    browser.cookies.clear();
    await expectRejected(callback);
  });

  it("another state, or none, or two", async () => {
    const cookie = browser.cookies.get(ATTEMPT)!;
    const code = new URL(callback).searchParams.get("code");
    for (const query of ["&state=other", "", "&state=a&state=b"]) {
      browser.cookies.set(ATTEMPT, cookie);
      await expectRejected(`/api/auth/callback/google?code=${code}${query}`);
    }
  });

  it("another provider's callback", async () => {
    await expectRejected(callback.replace("/google", "/github"));
  });

  it("a cookie this server didn't sign", async () => {
    const [payload, signature] = browser.cookies.get(ATTEMPT)!.split(".");
    const forged = { ...JSON.parse(Buffer.from(payload, "base64url").toString()), expiresAt: Date.now() * 2 };
    const forgedPayload = Buffer.from(JSON.stringify(forged)).toString("base64url");
    for (const cookie of [`${forgedPayload}.${signature}`, forgedPayload, "nonsense", "."]) {
      browser.cookies.set(ATTEMPT, cookie);
      await expectRejected(callback);
    }
  });

  it("an attempt older than ten minutes", async () => {
    const now = Date.now();
    jest.spyOn(Date, "now").mockReturnValue(now + 11 * 60 * 1000);
    await expectRejected(callback);
  });

  it("a replay", async () => {
    const cookie = browser.cookies.get(ATTEMPT)!;
    expect((await browser.get(callback)).status).toBe(302);
    expectSentBack(await browser.get(callback));
    browser.cookies.set(ATTEMPT, cookie); // even with the cookie, the code is spent
    expectSentBack(await browser.get(callback));
    expect(sessionCount()).toBe(1);
  });
});

describe("when the provider misbehaves", () => {
  const cases: [string, string, () => object][] = [
    ["google", "the token request is refused", () => ({ token: "refuse" })],
    ["github", "the token request is refused", () => ({ token: "refuse" })],
    ["google", "the token connection drops", () => ({ token: "drop" })],
    ["github", "the token connection drops", () => ({ token: "drop" })],
    ["google", "the userinfo connection drops", () => ({ userinfo: "drop" })],
    ["github", "the user connection drops", () => ({ userinfo: "drop" })],
    ["google", "userinfo isn't JSON", () => ({ userinfo: "garbage" })],
    ["github", "the user answer isn't JSON", () => ({ userinfo: "garbage" })],
    ["google", "userinfo is about someone else", () => ({ userinfoSub: "someone-else" })],
    ["google", "the ID token has another nonce", () => ({ nonce: "other" })],
    ["google", "the ID token has another issuer", () => ({ issuer: "https://evil.example" })],
    ["google", "there is no ID token", () => ({ noIdToken: true })],
    ["github", "the user has no id", () => ({ githubUser: { login: "x" } })],
  ];

  it.each(cases)("%s: %s", async (id, _what, faults) => {
    const browser = new Browser(await start({ ...google(), ...github() }));
    const callback = await browser.authorize(id);
    Object.assign(fake.faults, faults());
    const res = await browser.get(callback);
    expectSentBack(res);
    expect(await res.text()).not.toContain(LEAK);
    expect(sessionCount()).toBe(0);
    expect(browser.cookies.has(SESSION)).toBe(false);

    // One plain string: the provider and a message, never the error object.
    expect(logged.mock.calls).toEqual([[expect.stringMatching(new RegExp(`^${id} sign-in failed: `))]]);
    for (const secret of [LEAK, ACCESS_TOKEN, CLIENT_SECRET, new URL(callback).searchParams.get("code")!]) {
      expect(loggedText()).not.toContain(secret);
    }
  });

  it("sends the visitor back when discovery fails, and recovers", async () => {
    const browser = new Browser(await start(google()));
    fake.faults.discovery = "drop";
    expectSentBack(await browser.get("/api/auth/login/google"));
    delete fake.faults.discovery;
    expect((await browser.signIn()).status).toBe(302);
  });

  it("never uses plain http with an https issuer", async () => {
    const issuer = "https://issuer.example";
    const realFetch = globalThis.fetch;
    jest.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      if (!String(input).startsWith(issuer)) return realFetch(input, init);
      return Response.json({
        issuer,
        authorization_endpoint: "http://issuer.example/authorize",
        token_endpoint: "http://issuer.example/token",
      });
    });
    const app = await start({ ...google(), GOOGLE_ISSUER_URL: issuer });
    expectSentBack(await new Browser(app).get("/api/auth/login/google"));
    expect(loggedText()).toContain("only requests to HTTPS are allowed");
  });
});

describe("sessions", () => {
  let app: string;
  let browser: Browser;

  beforeEach(async () => {
    app = await start({ ...google(), PUBLIC_URL: "https://dinner.example" });
    browser = new Browser(app);
    const callback = new URL(await browser.authorize("google"));
    await browser.get(callback.pathname + callback.search);
    expect(sessionCount()).toBe(1);
  });

  const expire = () => db.prepare("UPDATE session SET expires_at = ?").run(new Date(Date.now() - 1000).toISOString());

  it("stores only the token's hash, which is no use as a cookie", async () => {
    const token = browser.cookies.get(SESSION)!;
    const { token: stored } = db.prepare("SELECT token FROM session").get() as { token: string };
    expect(stored).toBe(crypto.createHash("sha256").update(token).digest("hex"));
    browser.cookies.set(SESSION, stored);
    expect((await browser.get("/api/recipes")).status).toBe(401);
  });

  it.each(["/api/auth/me", "/api/recipes"])("an expired one gets 401 from %s and is deleted", async (route) => {
    expire();
    expect((await browser.get(route)).status).toBe(401);
    expect(browser.cookies.has(SESSION)).toBe(false);
    expect(sessionCount()).toBe(0);
  });

  it("expired ones are deleted at start", async () => {
    expire();
    await start(google());
    expect(sessionCount()).toBe(0);
  });

  it("signing in again replaces the token and drops the old session", async () => {
    const before = browser.cookies.get(SESSION)!;
    const callback = new URL(await browser.authorize("google"));
    await browser.get(callback.pathname + callback.search);
    expect(browser.cookies.get(SESSION)).not.toBe(before);
    expect(sessionCount()).toBe(1);
  });

  it("never adopts a token the browser brought along", async () => {
    const planted = new Browser(app);
    planted.cookies.set(SESSION, "planted");
    const callback = new URL(await planted.authorize("google"));
    await planted.get(callback.pathname + callback.search);
    expect(planted.cookies.get(SESSION)).toMatch(/^[0-9a-f]{64}$/);
  });

  it("sign-out ends it on the server too", async () => {
    const token = browser.cookies.get(SESSION)!;
    const res = await browser.get("/api/auth/logout", {
      method: "POST",
      headers: { origin: "https://dinner.example" },
    });
    expect(res.status).toBe(200);
    expect(browser.cookies.has(SESSION)).toBe(false);
    browser.cookies.set(SESSION, token);
    expect((await browser.get("/api/auth/me")).status).toBe(401);
    expect(sessionCount()).toBe(0);
  });

  it("sign-out without a session is fine", async () => {
    expect(await status(`${app}/api/auth/logout`, { method: "POST" })).toBe(200);
  });

  it("rejects state changes from another origin, sign-out included", async () => {
    for (const origin of ["https://evil.example", "https://sibling.dinner.example", "http://dinner.example", "null"]) {
      const headers = { origin };
      expect((await browser.get("/api/auth/logout", { method: "POST", headers })).status).toBe(403);
      expect((await browser.get("/api/shopping-list/pantry", { method: "DELETE", headers })).status).toBe(403);
    }
    expect((await browser.get("/api/auth/me")).status).toBe(200);
    const headers = { origin: "https://dinner.example" };
    expect((await browser.get("/api/shopping-list/pantry", { method: "DELETE", headers })).status).toBeLessThan(300);
  });
});
