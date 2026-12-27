import cors from "cors";
import express from "express";
import { appOrigin, authRouter, loadLoginConfig } from "./auth.js";
import { createInFlightLimiter } from "./middleware/inFlightLimit.js";
import { memoryBudget } from "./middleware/memoryBudget.js";
import { createRateLimiter } from "./middleware/rateLimit.js";
import { createSessionGate } from "./middleware/sessionGate.js";
import { createTokenGate } from "./middleware/tokenGate.js";
import { householdRouter } from "./routes/household.js";
import { photoFilesRouter, photoUploadRouter } from "./routes/photos.js";
import { recipesRouter } from "./routes/recipes.js";
import { mealPlanRouter } from "./routes/mealPlan.js";
import { shoppingListRouter } from "./routes/shoppingListRoute.js";
import { pantryRouter } from "./routes/pantryRoute.js";
import { removeOldShopping } from "./services/shoppingState.js";
import { corsOrigin, csrfCheck, parseOrigins, securityHeaders, varyOrigin } from "./security.js";
import { requestBodyLimit } from "./bodyLimit.js";
import { say, speakTheirLanguage } from "./messages.js";

/** How many proxies in front of the backend to trust; one (nginx) by default. */
function proxyHops(raw: string | undefined): number {
  const value = raw?.trim() || "1";
  if (!/^\d$/.test(value)) throw new Error("TRUST_PROXY_HOPS must be a whole number from 0 to 9");
  return Number(value);
}

/** Builds the whole API from the environment. Throws on a broken configuration. */
export function createApp(): express.Express {
  const app = express();

  // Behind nginx (in Docker) the backend sees the proxy's address, not the
  // client's. Trusting one hop lets the per-IP import limiter key on the real
  // client via the X-Forwarded-For entry nginx appends (see frontend/nginx.conf).
  // The number must match the deployment, or clients can fake their address or
  // all share one (see README).
  app.set("trust proxy", proxyHops(process.env.TRUST_PROXY_HOPS));

  // Security headers on every API response. The SPA's own headers (and its CSP,
  // tuned to the Vite build) are set by nginx; these cover the JSON API.
  app.use(securityHeaders());

  // Same-origin by default; CORS_ORIGINS is an explicit allowlist, never "*".
  // varyOrigin runs first so even a rejected origin gets `Vary: Origin`.
  app.use(varyOrigin);
  const corsOrigins = parseOrigins(process.env.CORS_ORIGINS);
  app.use(cors({ origin: corsOrigin(corsOrigins) }));

  app.use(speakTheirLanguage);

  // /api/health stays open (registered before the gate below) so the compose
  // healthcheck keeps working even when a token or session is configured.
  app.get("/api/health", (_req, res) => res.json({ status: "ok", version: process.env.APP_VERSION || undefined }));

  // Null when no sign-in provider is configured: then everything below behaves
  // as it did before there was a login.
  const login = loadLoginConfig();

  // Together with the SameSite=Lax cookies this blocks cross-origin mutations.
  // Before the auth routes, so sign-out is covered too.
  if (login) app.use("/api", csrfCheck((req) => appOrigin(login, req), corsOrigins));

  // Open: they do their own authentication.
  app.use(authRouter(login));

  removeOldShopping();

  // Every other /api route. With a login: a session or the API_TOKEN. Without:
  // the optional bearer-token gate, a no-op when there is no API_TOKEN.
  app.use("/api", login ? createSessionGate(process.env.API_TOKEN) : createTokenGate(process.env.API_TOKEN));

  // A signed-in request is keyed by user, so one person cannot spend another's
  // allowance; an anonymous one falls back to the client IP.
  const clientKey = (req: express.Request) => (req.user ? `user:${req.user.id}` : `ip:${req.ip ?? "unknown"}`);

  // Before the limiter below: a page of recipes asks for all its pictures at once.
  // nginx still bounds how many (see frontend/nginx.conf).
  app.use("/api/recipes", photoFilesRouter);

  // After the gate, which sets the user, and before a body is read.
  app.use("/api", createInFlightLimiter());

  // Before the memory budget: a picture passes through without being held here, and
  // may wait in line for longer than the budget lets a body take.
  const limitUploads = createRateLimiter({ windowMs: 15 * 60 * 1000, max: 60, key: clientKey });
  app.put("/api/recipes/:id/photo", limitUploads);
  app.use("/api/recipes", photoUploadRouter);

  app.use("/api", memoryBudget.track);

  // After the gates, so a request that isn't allowed in never has its body
  // buffered and parsed. No route above this takes one.
  // The cap sits just above the largest recipe the size rules allow, so an
  // over-large body is refused here as a 413 before it is even parsed. It used
  // to be 1mb, which let one request carry a recipe far larger than anything the
  // app should store (see services/recipeLimits.ts).
  app.use(express.json({ limit: requestBodyLimit() })); // over it is a 413 (see the error handler)

  // The URL importer is the one route that makes an outbound fetch, so it is the
  // one place worth a cap. Other routes are cheap local reads/writes.
  const importLimiter = (perImport: number) =>
    createRateLimiter({
      windowMs: Number(process.env.IMPORT_RATE_LIMIT_WINDOW_MS ?? 15 * 60 * 1000),
      max: perImport * Number(process.env.IMPORT_RATE_LIMIT_MAX ?? 10),
      key: clientKey,
    });
  const limitLinks = importLimiter(1);
  app.use("/api/recipes/import", limitLinks);
  // Reading a paste starts a process too, but asks no other site for anything, and
  // copying the right part of a page can take a few tries. A link counts as an import.
  const limitPastes = importLimiter(3);
  app.use("/api/recipes/draft", (req, res, next) =>
    ((req.body as { url?: unknown } | undefined)?.url === undefined ? limitPastes : limitLinks)(req, res, next),
  );

  // Joining and leaving can copy a whole household's recipes.
  const limitHousehold = createRateLimiter({ windowMs: 15 * 60 * 1000, max: 60, key: clientKey });
  app.use("/api/household", (req, res, next) => (req.method === "GET" ? next() : limitHousehold(req, res, next)));

  app.use("/api/household", householdRouter);
  app.use("/api/recipes", recipesRouter);
  app.use("/api/meal-plan", mealPlanRouter);
  app.use("/api/shopping-list", shoppingListRouter);
  app.use("/api/shopping-list", pantryRouter);

  // Centralized error handler as a last resort - individual routes already
  // catch their own errors, this is just a safety net. A client-side status the
  // framework set (a body over the size cap is a 413) is passed through with a
  // fixed message rather than being turned into a 500.
  app.use((err: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    const status = (err as { status?: number; statusCode?: number })?.status ??
      (err as { statusCode?: number })?.statusCode;
    if (typeof status === "number" && status >= 400 && status < 500) {
      const messages: Record<number, string> = { 401: say("Unauthorized"), 413: say("Request body too large") };
      res.status(status).json({ error: messages[status] ?? "Bad request" });
      return;
    }
    console.error(err);
    res.status(500).json({ error: say("Internal server error") });
  });

  return app;
}
