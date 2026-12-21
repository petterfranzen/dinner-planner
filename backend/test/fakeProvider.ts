import crypto from "node:crypto";
import http from "node:http";
import type { AddressInfo } from "node:net";

export const CLIENT_ID = "test-client-id";
export const CLIENT_SECRET = "test-client-secret";
export const ACCESS_TOKEN = "fake-access-token";
/** Planted in failing responses; must never reach a log line or the visitor. */
export const LEAK = "leaky-response-body";

interface Grant {
  redirectUri: string;
  challenge: string;
  nonce: string | null;
}

/**
 * A strict stand-in for Google (OIDC, at /) and GitHub (plain OAuth, under
 * /login/oauth and /api/v3). Unlike a mock of openid-client it checks what the
 * client really sends: client id and secret, redirect URI, PKCE verifier,
 * single-use codes and the bearer token. `faults` bends one answer at a time.
 */
export async function startFakeProvider() {
  const { privateKey } = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
  const grants = new Map<string, Grant>();
  const faults: {
    discovery?: "drop";
    token?: "drop" | "refuse";
    userinfo?: "drop" | "garbage";
    nonce?: string;
    issuer?: string;
    userinfoSub?: string;
    noIdToken?: boolean;
    githubUser?: object;
  } = {};
  const profile = { sub: "google-sub-123", name: "Test User", id: 4242, login: "test-user" };
  let url = "";

  const idToken = (nonce: string | null) => {
    const now = Math.floor(Date.now() / 1000);
    const part = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");
    const claims = { iss: faults.issuer ?? url, aud: CLIENT_ID, sub: profile.sub, iat: now, exp: now + 300 };
    const signed = `${part({ alg: "RS256" })}.${part({ ...claims, nonce: faults.nonce ?? nonce })}`;
    return `${signed}.${crypto.sign("sha256", Buffer.from(signed), privateKey).toString("base64url")}`;
  };

  const authorize = (query: URLSearchParams, github: boolean, res: http.ServerResponse) => {
    const redirectUri = query.get("redirect_uri") ?? "";
    const challenge = query.get("code_challenge") ?? "";
    const valid =
      query.get("client_id") === CLIENT_ID &&
      query.get("response_type") === "code" &&
      query.get("state") &&
      query.get("code_challenge_method") === "S256" &&
      challenge &&
      redirectUri.endsWith(`/api/auth/callback/${github ? "github" : "google"}`) &&
      (github || (query.get("scope")?.split(" ").includes("openid") && query.get("nonce")));
    if (!valid) return res.writeHead(400).end("bad authorization request");
    const code = crypto.randomUUID();
    grants.set(code, { redirectUri, challenge, nonce: query.get("nonce") });
    const back = new URL(redirectUri);
    back.searchParams.set("code", code);
    back.searchParams.set("state", query.get("state")!);
    // Both real providers send this (RFC 9207).
    back.searchParams.set("iss", github ? `${url}/login/oauth` : url);
    return res.writeHead(302, { location: back.href }).end();
  };

  const token = (body: URLSearchParams, github: boolean, req: http.IncomingMessage, res: http.ServerResponse) => {
    const json = (status: number, value: object) =>
      res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(value));
    const grant = grants.get(body.get("code") ?? "");
    grants.delete(body.get("code") ?? "");
    const challenge = crypto.createHash("sha256").update(body.get("code_verifier") ?? "").digest("base64url");
    const valid =
      faults.token !== "refuse" &&
      req.method === "POST" &&
      body.get("grant_type") === "authorization_code" &&
      body.get("client_id") === CLIENT_ID &&
      body.get("client_secret") === CLIENT_SECRET &&
      grant?.redirectUri === body.get("redirect_uri") &&
      grant?.challenge === challenge;
    // GitHub reports a refusal with status 200.
    if (!valid) return json(github ? 200 : 400, { error: "invalid_grant", error_description: LEAK });
    if (!github) {
      const id = faults.noIdToken ? {} : { id_token: idToken(grant!.nonce) };
      return json(200, { access_token: ACCESS_TOKEN, token_type: "Bearer", expires_in: 300, ...id });
    }
    // GitHub answers form-encoded unless asked for JSON.
    if (!req.headers.accept?.includes("application/json")) {
      return res
        .writeHead(200, { "content-type": "application/x-www-form-urlencoded" })
        .end(`access_token=${ACCESS_TOKEN}&token_type=bearer`);
    }
    return json(200, { access_token: ACCESS_TOKEN, token_type: "bearer", scope: "read:user" });
  };

  const server = http.createServer(async (req, res) => {
    const { pathname, searchParams } = new URL(req.url ?? "/", url);
    const json = (value: object) =>
      res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(value));
    let body = "";
    for await (const chunk of req) body += chunk;
    const github = pathname.startsWith("/login/oauth/");

    switch (pathname) {
      case "/.well-known/openid-configuration":
        if (faults.discovery === "drop") return req.socket.destroy();
        return json({
          issuer: url,
          authorization_endpoint: `${url}/authorize`,
          token_endpoint: `${url}/token`,
          userinfo_endpoint: `${url}/userinfo`,
          jwks_uri: `${url}/jwks`,
          id_token_signing_alg_values_supported: ["RS256"],
          authorization_response_iss_parameter_supported: true,
        });
      case "/authorize":
      case "/login/oauth/authorize":
        return authorize(searchParams, github, res);
      case "/token":
      case "/login/oauth/access_token":
        if (faults.token === "drop") return req.socket.destroy();
        return token(new URLSearchParams(body), github, req, res);
      case "/userinfo":
      case "/api/v3/user": {
        if (faults.userinfo === "drop") return req.socket.destroy();
        if (faults.userinfo === "garbage") {
          return res.writeHead(200, { "content-type": "application/json" }).end(LEAK);
        }
        // GitHub also refuses requests without a User-Agent.
        if (req.headers.authorization !== `Bearer ${ACCESS_TOKEN}` || !req.headers["user-agent"]) {
          return res.writeHead(403).end();
        }
        if (pathname === "/userinfo") return json({ sub: faults.userinfoSub ?? profile.sub, name: profile.name });
        return json(faults.githubUser ?? { id: profile.id, login: profile.login }); // note: no `sub`
      }
      default:
        return res.writeHead(404).end();
    }
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return { url, faults, profile, close: () => server.close() };
}
