# Dinner Planner

A small weekly meal-planning app for two people sharing a household:
add recipes (manually, or imported from a URL), assign them to a
Mon–Sun plan together, and generate one consolidated, categorized
shopping list for the week — plus a realistic (not fake) "export to ICA"
option. See [Honest limitations](#honest-limitations--assumptions) below
before relying on this for anything more than a household MVP.

## What it does

1. **Recipes** — add a recipe by hand (title, servings, ingredients with
   quantity/unit, instructions), or import one from a URL on **BBC Good
   Food**, **Arla Köket** (arla.se), or **Apple News**. Import works by
   reading the `schema.org/Recipe` JSON-LD block those pages already embed
   for search engines and recipe apps (the same mechanism apps like
   Paprika/Mealie use) — it's a one-URL-at-a-time personal clipper, not a
   crawler: it fetches exactly the page you paste, reads only its
   structured recipe metadata, and stores only that one recipe. If a page
   has no parseable `schema.org/Recipe` data, import fails with a clear
   message instead of guessing at arbitrary HTML.
2. **Weekly plan** — a Mon–Sun grid (breakfast/lunch/dinner rows) where
   either person can assign a recipe to a day, or just leave a free-text
   note ("leftovers", "eating out"). It's shared state, not per-person —
   see limitations.
3. **Shopping list** — aggregates every ingredient from the week's planned
   recipes into one list, grouped into rough categories (Produce, Dairy,
   Meat & Fish, Bakery, Frozen, Pantry, Other), with best-effort combining
   of matching ingredients (see limitations for what "best-effort" means
   here).
4. **Export to ICA** — see [ICA research findings](#ica-export-research-findings)
   below. Short version: there's no public/official way to push a list
   into ICA's app, so this gives you a clean categorized, copy/paste-ready
   list plus downloadable `.txt`/`.csv` files instead.

## Tech stack (and why)

- **Backend: Node.js + TypeScript + Express**, with **SQLite** via
  `better-sqlite3`. This is a two-person household app with light,
  simple, mostly-relational data (recipes, ingredients, one small meal
  plan table) — a full Postgres+ORM setup would be more ceremony than the
  problem needs, and SQLite as a single file is trivially backed up.
  Node/TypeScript was picked (over, say, Spring Boot as in the
  `flight-tracker` sibling project) so the recipe-import logic — regexes,
  JSON-LD parsing, `fetch` — and the frontend can share the same language
  and mental model, which matters more here than it did for
  flight-tracker's heavier polling/scheduling backend.
- **Frontend: React + TypeScript + Vite**, built to a static bundle served
  by nginx — same shape as flight-tracker's frontend (Vite/React/TS behind
  nginx, proxying `/api`), for consistency with this household's other
  project.
- **Docker Compose** ties backend + frontend together with one command,
  matching this household's established "test/run things via Docker
  Compose" preference. Only two services (no separate poller/agent role
  needed here, unlike flight-tracker) — see `docker-compose.yml` for the
  breakdown.

## Run it locally

```bash
docker compose up --build
```

Then open **http://localhost:5174** (on the Docker host itself the backend
API is also reachable directly on **http://localhost:4000** if you want to
poke `/api/...` routes with curl; compose binds that port to loopback only,
so other machines on the LAN go through nginx on 5174). Recipes and the meal plan persist in a named Docker
volume (`backend-data`), so `docker compose down` (without `-v`) keeps
your data across restarts; `docker compose down -v` wipes it.

To run without Docker:

```bash
# backend
cd backend
npm install
npm run dev        # http://localhost:4000
npm test           # unit tests (jest): ingredient parsing, shopping-list aggregation

# frontend, in another terminal
cd frontend
npm install
npm run dev         # http://localhost:5173, proxies /api to :4000
```

No environment variables or secrets are required — the defaults work out
of the box. See [Configuration](#configuration-environment-variables) for
the optional hardening variables (CORS allowlist, API token, import rate
limit).

## Configuration (environment variables)

The backend runs with no configuration: every variable below is optional and
the defaults are exactly what `docker compose up` uses. Set them under the
`backend` service's `environment:` in `docker-compose.yml` (or in the shell for
a non-Docker run).

- `CORS_ORIGINS` — comma-separated list of **exact** origins allowed to call
  the API cross-origin, for example `http://192.168.1.20:5174`. Unset (the
  default) means **same-origin only**, which is all the household needs: the
  browser talks to nginx on the same origin, so no CORS headers are involved.
  There is no `*` wildcard, by design.
- `API_TOKEN` — optional bearer token. Unset (the default) means **no auth**,
  i.e. the current LAN behaviour where anyone who can reach the URL has full
  read/write access. When set, every `/api` route except `/api/health`
  requires the token in the `Authorization` header (bearer scheme); requests
  without it get `401`. The token is compared in constant time and never
  logged. Note that the browser UI does not send a token, so this gate is for
  non-browser clients (curl, scripts) or for a token-checking proxy in front —
  it does **not** put a login in front of the web UI.
- `PUBLIC_URL` — the public-facing origin, used to build OAuth2 redirect
  URIs when social login is configured. No trailing slash. Required
  only when `GOOGLE_CLIENT_ID` or `GITHUB_CLIENT_ID` is set.
- `SESSION_SECRET` — random string used to sign session cookies
  (generate with `openssl rand -hex 32`). Required only when social
  login is configured.
- `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` — OAuth2 credentials
  from the Google Cloud Console. Optional.
- `GITHUB_CLIENT_ID` / `GITHUB_CLIENT_SECRET` — OAuth2 credentials
  from GitHub Developer Settings. Optional.
- `GOOGLE_ISSUER_URL` / `GITHUB_ISSUER_URL` — override the OIDC
  discovery endpoint (defaults to `https://accounts.google.com` and
  `https://github.com`). Only needed for testing with a fake provider.
- `IMPORT_RATE_LIMIT_MAX` — how many `POST /api/recipes/import` calls one
  client IP may make per window. Default `10`.
- `IMPORT_RATE_LIMIT_WINDOW_MS` — the rate-limit window, in milliseconds.
  Default `900000` (15 minutes). Exceeding the limit returns `429`.

The rate limit keys on the client IP. The backend trusts exactly **one**
proxy hop (`trust proxy` = 1 in `backend/src/index.ts`) and takes the client
from the last `X-Forwarded-For` entry, which nginx appends. That matches the
compose setup, where only nginx can reach the backend from other machines. If
you deploy it differently, keep it matched: with no proxy in front, a client
could send its own `X-Forwarded-For` and dodge the limit, so set `trust proxy`
to `false`; with an extra proxy (a tunnel) in front of nginx, raise it to 2.

The backend container runs as the unprivileged `node` user. A `backend-data`
volume created by an older, root-run image keeps root-owned files; hand it to
`node` once with
`docker compose run --rm --user root backend chown -R node:node /app/data`.

These are hardening, not a login: `docker compose up` keeps working unchanged
for the household, and the question of exposing the app beyond the LAN is
still [an open decision](#needs-a-human-decision-not-decided-unilaterally).


## Social login (optional)

The app supports signing in with a Google or GitHub account via OAuth2/OIDC
(`openid-client`). It is completely optional: leave all social-login
environment variables unset and the app works exactly as before (no
auth routes, no user/session tables populated, no login landing page).

When one or both providers are configured the backend adds:

- a `user` table (`id`, `provider`, `provider_subject`, `display_name`, `created_at`)
- a `session` table (`user_id`, `token` (PK), `expires_at`)
- `/api/auth/providers`, `/api/auth/login/:provider`,
  `/api/auth/callback/:provider`, `/api/auth/me`, `/api/auth/logout`
- an httpOnly, Secure, SameSite=Lax session cookie (`dp_sid`)
- CSRF protection on state-changing routes (SameSite + Origin check)

A provider with no `CLIENT_ID`/`CLIENT_SECRET` is simply not offered.
The existing `API_TOKEN` gate (bearer token) keeps working alongside
sessions: provide either a valid `dp_sid` cookie *or* a valid bearer token
to access `/api` routes.

### Configuration

Set these in the backend's environment (compose `environment:` or a shell):

- `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` — OAuth2 credentials from
  the Google Cloud Console. Optional; unset hides the provider.
- `GITHUB_CLIENT_ID` / `GITHUB_CLIENT_SECRET` — OAuth2 credentials from
  GitHub Developer Settings. Optional; unset hides the provider.
- `PUBLIC_URL` — the public-facing origin of the app, used to build
  OAuth2 redirect URIs (e.g. `https://dinner.sectionnine.dev`). No
  trailing slash.
- `SESSION_SECRET` — a random string used to sign session tokens
  (keeps them opaque). Generate one with `openssl rand -hex 32`.
- `GOOGLE_ISSUER_URL` / `GITHUB_ISSUER_URL` — override the OIDC
  discovery endpoint (defaults to `https://accounts.google.com` and
  `https://github.com` respectively). Only needed for testing with
  a fake provider; leave unset in production.

No real credentials are committed anywhere. The app never logs tokens
or emails, and the `user` table stores an email only when the provider
gives no stable `sub` claim.

## ICA export research findings

I looked (actual web search, not assumption) for any real, documented way
for a third-party app to hand a shopping list to ICA Sverige's own app.
Findings:

- **No public/official API.** ICA Sverige does not publish a developer
  API for shopping lists, product data, or list import, for consumers or
  third parties.
- **An unofficial, reverse-engineered API exists** (e.g.
  [`svendahlstrand/ica-api`](https://github.com/svendahlstrand/ica-api),
  used by a [Home Assistant community integration](https://github.com/jochke/ica_shopping_list)).
  It talks to `handla.api.ica.se` but requires **a real ICA account's
  login credentials** (HTTP Basic auth against ICA directly), is
  undocumented/unsupported by ICA, and by the Home Assistant community's
  own account **broke when ICA changed things in April 2024**. Building a
  household app around silently storing a real ICA login and depending on
  an API that can break without notice isn't something I implemented —
  flagged below as a decision for you, not made unilaterally.
- **No known URL scheme or file-import format** for handing a list to the
  ICA app (no `ica://` share intent, no supported CSV/list-import flow
  found in research).

**What's actually implemented instead:** an honest, useful fallback. The
shopping list screen has "Copy list" (grouped by category, ready to paste
into Notes or a message), and "Download .txt" / "Download .csv" buttons
(`GET /api/shopping-list/export?format=txt|csv`). The UI explicitly says
there's no real ICA integration and that this is meant to be pasted in or
used to search item-by-item in ICA's own app — nothing in the UI or code
claims a fake "ICA integration."

## Phase reporting

The backend prints a one-line marker when what it's doing changes:

```
[phase:ready] listening on :4000
[phase:populating_data] importing a recipe from bbcgoodfood.com
```

[docker-monitor](../docker-monitor) reads these out of the container log
stream so the portfolio's dashboard can show what this app is *doing* —
Docker itself can only say "running". `backend/src/phase.ts` emits on
transition only; the vocabulary and the rules are documented in
docker-monitor's README under "Phase reporting".

Nothing here depends on docker-monitor running: unread, these are
ordinary log lines.

## Data model / where things live

- `backend/src/schema.sql` — the whole SQLite schema (`recipe`,
  `recipe_ingredient`, `meal_plan_entry`, `user`, `session`).
  The `user` and `session` tables support optional social login; see
  [Social login](#social-login-optional) below.
- `backend/src/auth.ts` — OAuth2/OIDC social login (Google, GitHub)
  via `openid-client`. A provider with no client id/secret is skipped.
- `backend/src/middleware/sessionGate.ts` — session cookie gate;
  accepts either a valid `dp_sid` session or a valid `API_TOKEN` bearer.
- `backend/src/services/recipeImport.ts` — URL allowlist, JSON-LD
  extraction/parsing, schema.org → internal recipe mapping.
- `backend/src/services/ingredientParser.ts` — free-text ingredient line →
  quantity/unit/name, plus the keyword-based category lookup.
- `backend/src/services/shoppingList.ts` — loads the week's planned recipe
  ingredients and hands them to the aggregator.
- `backend/src/services/aggregator.ts` — the pure aggregation/combining
  logic (unit conversion, merging, rounding, servings scaling); unit
  tested in `backend/test/aggregator.test.ts`.
- `backend/src/services/icaExport.ts` — the plain-text/CSV export.
- `backend/src/phase.ts` — the phase markers above.
- `frontend/src/components/` — one component per screen area (week
  planner, shopping list, recipe list/form/import).

## Honest limitations / assumptions

Read this before trusting the app with real weekly planning:

- **No accounts, no login, shared state** — unless social login is
  configured (see [Social login](#social-login-optional)). Without it,
  the app assumes it runs privately on the household's own network (or
  the couple's own tunnel/VPN), the same way `flight-tracker` has no
  login and is just reachable on the LAN. Anyone who can reach the URL
  can see and edit everything — recipes and the plan are a single shared
  household resource, not per-person. With social login enabled the web
  UI shows a sign-in landing page; every `/api` route except auth and
  health then requires a session.
- **Meal-plan edits aren't real-time/collaborative.** Both people see the
  same data, but there's no live sync (websockets, etc.) — if you both
  edit the same day/slot within moments of each other, last save wins,
  same as two people editing one spreadsheet cell.
- **Recipe import sites actually tested:**
  - **BBC Good Food** — tested against a real page
    (`bbcgoodfood.com/recipes/easy-pancakes`); its `schema.org/Recipe`
    JSON-LD parsed cleanly (name, yield, ingredients, step-by-step
    `HowToStep` instructions).
  - **Arla Köket (arla.se)** — tested against a real page
    (`arla.se/recept/pannkaka/`); it *does* embed `schema.org/Recipe`,
    but its `<script type="application/ld+json">` tag is emitted with the
    `+` HTML-entity-encoded (`application/ld&#x2B;json`) — a
    literal-`+`-only regex silently finds nothing there. The parser
    tolerates that encoding (and a couple of equivalent entity forms);
    this was only caught by testing against the real site, not assumed.
  - **Apple News** — **not actually verified against a live example.**
    Apple News+ Food recipes are proprietary in-app content (Apple News
    Format), not a fetchable public webpage in the general case, and I
    could not obtain a real `apple.news/...` share link to test during
    development. The importer will follow an `apple.news` link's redirect
    and look for `schema.org/Recipe` at wherever it lands (this works for
    a plain, free Apple News article that just deep-links to the original
    publisher's own recipe page, since that's ordinary schema.org
    detection with no special-casing) — but for genuine Apple News+
    exclusive recipes, expect the graceful "no recipe data found" failure
    rather than a successful import. Treat Apple News support as
    best-effort/unverified until you've tried it with a real link.
  - Only these three hosts are allowlisted; anything else is rejected
    with a clear message before any fetch happens (also limits this to
    being obviously a personal one-recipe clipper, not a general URL
    fetcher). The fetch itself is bounded: it refuses private, loopback
    and link-local addresses (checked on the pasted URL, after DNS
    resolution, and again on every redirect hop), gives up after 15 s
    and reads at most 2 MB.
- **Ingredient parsing is regex/keyword based, not NLP.** Quantity/unit
  extraction on imported ingredient lines handles common patterns (whole
  numbers, decimals, simple and mixed fractions, unicode fractions like
  "½", common metric/Swedish/English units) but will mis-parse unusual
  phrasing (ranges collapse to their first number, size words like
  "large" can end up glued onto the ingredient name, etc). The original
  raw text is always kept and shown, so nothing is silently lost — it can
  just end up filed as "1 large eggs" instead of a clean "2 eggs, size:
  large".
- **Shopping-list combining is best-effort, not exact.** Two ingredients
  combine into one line when their *normalized name* matches and their
  units are compatible: the same unit, or two units of the same **metric
  family** that can be converted (g/kg for mass; ml/cl/dl/l/msk/tsk for
  volume). So "500 g flour" + "0.5 kg flour" sum to "1000 g flour", and
  "2 msk" + "1 dl" of the same thing sum to "130 ml". A bucket that uses
  more than one unit is reported in the family's base unit (g or ml); a
  bucket that used a single unit keeps that unit. **Units outside those
  families are never converted** — "2 cups flour" and "100 g flour" stay
  on separate lines under "flour" rather than being silently combined
  wrong (a cup is not safely 240 ml in every kitchen, and a Swedish "msk"
  is not a US "tbsp"). Ingredients with no readable quantity are listed
  once per distinct raw text, never summed. This is still a deliberate,
  documented trade-off for v1, not an oversight.
- **Category assignment is a hand-written keyword list**
  (`ingredientParser.ts`), not a real product/ingredient database.
  Anything not matching a keyword lands in "Other" — expect to see that
  bucket used often, especially for less common ingredients.
- **No image/photo handling, no nutrition info, no multi-week planning UI
  beyond next/previous week, no printing stylesheet.** All intentionally
  out of scope for a v1 MVP.

## Needs a human decision (not decided unilaterally)

- **Whether to ever build against ICA's unofficial API.** It would need
  storing one of your real ICA account passwords in this app and trusting
  an undocumented, previously-broken third-party API. I did not build
  this — decide if that trade-off is ever worth it to you; the honest
  text/CSV export is the fallback either way.
- **Whether/how to expose this beyond your own LAN** (a tunnel, port
  forward, etc.) — with social login enabled (see
  [Social login](#social-login-optional)) the app is safe to expose
  publicly. Without it, anyone with the link has full read/write access,
  same as the original no-login model.
- **Apple News import is unverified** — if it doesn't work with a real
  link when you try it, that's expected per the limitation above; let me
  know what page/link it fails on and I can adjust the parser.
