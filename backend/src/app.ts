import cors from "cors";
import express from "express";
import { appOrigin, authRouter, loadLoginConfig } from "./auth.js";
import { createRateLimiter } from "./middleware/rateLimit.js";
import { createSessionGate } from "./middleware/sessionGate.js";
import { createTokenGate } from "./middleware/tokenGate.js";
import { recipesRouter } from "./routes/recipes.js";
import { mealPlanRouter } from "./routes/mealPlan.js";
import { shoppingListRouter } from "./routes/shoppingListRoute.js";
import { pantryRouter } from "./routes/pantryRoute.js";
import { corsOrigin, csrfCheck, parseOrigins, securityHeaders, varyOrigin } from "./security.js";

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

  app.use(express.json({ limit: "1mb" }));

  // /api/health stays open (registered before the gate below) so the compose
  // healthcheck keeps working even when a token or session is configured.
  app.get("/api/health", (_req, res) => res.json({ status: "ok" }));

  // Null when no sign-in provider is configured: then everything below behaves
  // as it did before there was a login.
  const login = loadLoginConfig();

  // Together with the SameSite=Lax cookies this blocks cross-origin mutations.
  // Before the auth routes, so sign-out is covered too.
  if (login) app.use("/api", csrfCheck((req) => appOrigin(login, req), corsOrigins));

  // Open: they do their own authentication.
  app.use(authRouter(login));

  // Every other /api route. With a login: a session or the API_TOKEN. Without:
  // the optional bearer-token gate, a no-op when there is no API_TOKEN.
  app.use("/api", login ? createSessionGate(process.env.API_TOKEN) : createTokenGate(process.env.API_TOKEN));

  // The URL importer is the one route that makes an outbound fetch, so it is the
  // one place worth a per-IP cap. Other routes are cheap local reads/writes.
  app.use(
    "/api/recipes/import",
    createRateLimiter({
      windowMs: Number(process.env.IMPORT_RATE_LIMIT_WINDOW_MS ?? 15 * 60 * 1000),
      max: Number(process.env.IMPORT_RATE_LIMIT_MAX ?? 10),
    }),
  );

  app.use("/api/recipes", recipesRouter);
  app.use("/api/meal-plan", mealPlanRouter);
  app.use("/api/shopping-list", shoppingListRouter);
  app.use("/api/shopping-list", pantryRouter);

  // Centralized error handler as a last resort - individual routes already
  // catch their own errors, this is just a safety net.
  app.use((err: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    console.error(err);
    res.status(500).json({ error: "Internal server error" });
  });

  return app;
}
