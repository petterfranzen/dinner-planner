# Dinner Planner

A small weekly meal-planning app for two people sharing a household:
add recipes (manually, from a link, from a copied page, or many
at once from a file), assign them to a
Mon–Sun plan together, and generate one consolidated, categorized
shopping list for the week — plus a realistic (not fake) "export to ICA"
option. See [Honest limitations](#honest-limitations--assumptions) below
before relying on this for anything more than a household MVP.

## What it does

The interface is described in [docs/redesign.md](docs/redesign.md). It is in Swedish and
English; see [Swedish and English](#swedish-and-english).

1. **Recipes** — add a recipe by hand (title, servings, ingredients with
   quantity/unit, instructions), or import one:
   - **From a link** on **Arla Köket** (arla.se), and with luck **Apple News**.
   - **From a copied page**, for any site, such as **ICA** and **BBC Good Food**,
     which don't let the app fetch their pages. Open the recipe in your own
     browser, copy it (all of the page, or from the title to the end of the
     method), and paste it under "Add a recipe". The app shows the recipe, which
     you check and save yourself; until then it is kept as an unsaved recipe in
     your browser. It reads Swedish and
     English pages. A page's source or its JSON-LD works too.
   - **From a file** with many recipes, photos included: "Add many from a file".
     See [Many recipes from a file](#many-recipes-from-a-file).

   Nothing is saved until you have checked it and pressed Save.

   Import from a link works by reading the `schema.org/Recipe` JSON-LD block those pages already embed
   for search engines and recipe apps (the same mechanism apps like
   Paprika/Mealie use) — it's a one-URL-at-a-time personal clipper, not a
   crawler: it fetches exactly the page you paste, reads only its
   structured recipe metadata, and stores only that one recipe. If a page
   has no parseable `schema.org/Recipe` data, import fails with a clear
   message instead of guessing at arbitrary HTML.
2. **The week** — tonight's dinner first, then the rest of the week: a recipe
   (with servings for that day), leftovers, a meal out or a note. Dinners move
   and swap by dragging or from the day's own menu. "Give me ideas" fills free
   days from your own recipes. "Cook double" plans the leftovers for a later day
   of the same week, the next one unless you choose another. After that it offers one more day, for
   as many more as each day has now. When a leftovers day is gone and the dinner
   is still planned for as many, the app offers to cook less, never by itself: a
   number set by hand looks the same. With social login on, each user's plan
   is their own — see [Per-user data](#per-user-data).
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
npm run build && npm test   # browser tests (Playwright) in your Chrome, or the Chromium at PW_CHROMIUM_PATH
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
- `PUBLIC_URL`, `SESSION_SECRET`, `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET`,
  `GITHUB_CLIENT_ID` / `GITHUB_CLIENT_SECRET` — sign-in, off by default. See
  [Social login](#social-login-optional).
- `IMPORT_RATE_LIMIT_MAX` — how many `POST /api/recipes/import` calls one
  user may make per window (a signed-in request is counted per user, an
  anonymous one per client IP). Default `10`.
  Reading a pasted recipe (`POST /api/recipes/draft` with `text`) has its own
  count, three times as high; reading a link there (`url`) counts as an import.
- `IMPORT_RATE_LIMIT_WINDOW_MS` — the rate-limit window, in milliseconds.
  Default `900000` (15 minutes). Exceeding the limit returns `429`.
- `SIGNIN_RATE_LIMIT_MAX` / `SIGNIN_RATE_LIMIT_WINDOW_MS` — the same cap on
  sign-in attempts (`/api/auth/login/*` and the callback), keyed by client IP
  because there is no user yet. Defaults `20` per `900000` ms.
- `MAX_RECIPES_PER_USER` — the most recipes one signed-in user's household may keep.
  Default `500`; a create or import over it returns `429`. (Plan slots
  are capped at 5000 and pantry marks at 2000 per user. Without login only the pantry
  marks are.)
- `MAX_STORAGE_BYTES_PER_USER` — how many bytes of recipe text (titles,
  instructions, ingredient lines, source fields) one signed-in user's household may store,
  besides the recipe count. Default `26214400` (25 MiB), counted as UTF-8; a
  create or import over it returns `413`. Without login there is no cap.
- `MAX_PHOTO_BYTES_PER_HOUSEHOLD` — how many bytes of recipe pictures one signed-in
  user's household may keep. Default `52428800` (50 MiB, about 200 pictures); an upload over
  it returns `429`. Without login only the next cap counts.
- `MAX_PHOTO_BYTES_TOTAL` — the same for everyone together. Default `209715200`
  (200 MiB). Every backup holds the pictures too, so look at
  [the disk](deploy/README.md#back-up) before raising it.
- A picture may be 8 MB and 25 million pixels, and one user may send 60 in 15 minutes
  (not configurable).
- One signed-in user may have 10 requests open at once, besides pictures being
  shown (not configurable); one
  more returns `429`. It bounds what their responses take in memory.
- Over all users, request bodies and responses larger than 64 KB share 24 MB (not
  configurable), so that many users at once can't fill the backend's 256 MB.
  When it is taken, one waits for up to 5 seconds and then returns `503` with
  `Retry-After`; one that takes over 10 seconds to send is cut off. Smaller
  ones, such as sign-in and the health check, never wait.
- `REQUEST_BODY_LIMIT` — the largest JSON body the API parses at all, whatever
  the size rules below allow. Default `512kb`; a larger body is a `413` before
  it is parsed. It used to be `1mb`, which let a single request carry a recipe
  far larger than anything the app should store.
- `CLAIM_LEGACY_DATA_FOR` — `<provider>:<subject>` naming the user who adopts
  the pre-existing rows on sign-in; see [Per-user data](#per-user-data).

### Many recipes from a file

"Add recipe" has "Add many from a file". The browser reads the file, shows every
recipe with its photo, and saves the ticked ones to the signed-in person's own
household. This needs https (or localhost). The file is JSON, at most 150 MB
and 500 recipes:

```json
{
  "format": "dinner-planner-recipes",
  "version": 1,
  "recipes": [
    {
      "title": "Exempelsoppa",
      "servings": 4,
      "ingredients": ["3 dl vatten", "2 morötter", "salt"],
      "instructions": ["Koka morötterna.", "Mixa och salta."],
      "sourceUrl": "https://example.com/exempelsoppa",
      "photo": { "type": "image/jpeg", "data": "<base64>", "crop": { "x": 0.5, "y": 0.45, "radius": 0.4 } }
    }
  ]
}
```

`instructions` may also be one text. `sourceUrl` and `photo` can be left out, but the
app asks for a photo of each recipe without one before it saves it. A photo is JPEG, PNG or WebP, and is scaled down before it is sent.

`crop` can be left out. It is the circle a round picture of the dish should show:
`x` and `y` are its centre as parts of the width and height (0 to 1), and `radius`
is a part of the shorter side (at most 0.5). Without it, or with other numbers, it
is the largest circle in the middle. Choosing a file
again that has got a `crop` since gives it to the recipes already there, unless their photo
was changed or has a circle already.

Recipes are saved one at a time. Each gets a key made from its title, link,
ingredients and method as they stand in the file, and a household holds a key only
once. So after an interruption, choose the same file again: what was saved is left
alone, a photo that didn't make it is added, and the rest can be saved. The usual
limits count, among them 60 pictures in 15 minutes; when that one is reached the
recipes are still saved, and the app says how many photos are left for later.

**Text limits.** Everything a client can store is held to caps no real use
reaches. A recipe, typed in or imported: title 300 characters, at most 100
ingredients, each with a name of 200, a unit of 50 and a raw line of 500,
instructions 20000, source URL 2048 and source site 255. A longer
ingredient line on an imported page is shortened and the user told, rather than
the whole import refused. A meal-plan note: 2000. A
pantry mark: 200, as an ingredient's name. Over any of them, or with a NUL
character in the text, is a `400` naming the field and the limit, shown in the UI
as it is. A display name from the sign-in provider is cut to 200.

Rows from before these caps, however large, are never changed or deleted, and
such a recipe can still be opened, planned and deleted (there is no way to edit a
recipe). What loads many rows at once is bounded instead: the recipe list, the
week's plan and the shopping list shorten over-long text with an ellipsis, the
shopping list stops at 5000 ingredient lines, and the pantry leaves out names
over the limit. `GET /api/recipes` also leaves out instructions and source URLs;
`GET /api/recipes/:id` returns the recipe as stored.

The rate limit keys on the client IP, which the backend reads from the
`X-Forwarded-For` header. `TRUST_PROXY_HOPS` (default `1`) says how many proxies
stand in front of the backend, and must match the deployment:

- `1` — one proxy, as in the compose setup (nginx).
- `2` — a tunnel or TLS proxy in front of nginx. With `1`, all visitors would
  share a single import limit.
- `0` — no proxy. With anything higher, a client could send its own
  `X-Forwarded-For` and dodge the limit.

The backend container runs as the unprivileged `node` user. A `backend-data`
volume created by an older, root-run image keeps root-owned files; hand it to
`node` once with
`docker compose run --rm --user root backend chown -R node:node /app/data`.

These are hardening, not a login: `docker compose up` keeps working unchanged
for the household, and the question of exposing the app beyond the LAN is
still [an open decision](#needs-a-human-decision-not-decided-unilaterally).

## Social login (optional)

Visitors can sign in with Google or GitHub (OAuth2/OIDC via `openid-client`).
Leave the variables below unset and there is no login: the app opens straight
away and `/api` behaves as described under `API_TOKEN` above.

Once a provider is configured, signed-out visitors see a landing page, and every
`/api` route except `/api/health` and `/api/auth/*` needs a session *or* a valid
`API_TOKEN` bearer (`401` otherwise).

**Each signed-in user has their own recipes, meal plans and pantry marks**, and
may share them with people they invite (see [Households](#households)); nobody
else can see or change them. Anyone with a Google or GitHub account
can still sign in, so a public deployment is only as private as those accounts
— see the limitations below.

Set these in the shell or an untracked `.env` file next to `docker-compose.yml`:

- `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` — from the Google Cloud Console.
  Redirect URI: `<PUBLIC_URL>/api/auth/callback/google`.
- `GITHUB_CLIENT_ID` / `GITHUB_CLIENT_SECRET` — from GitHub Developer Settings.
  Callback URL: `<PUBLIC_URL>/api/auth/callback/github`.
- `PUBLIC_URL` — the origin people open, such as `https://dinner.example.com`.
  Must be `https` with no path (`http` only for localhost). Needed on any host
  but localhost, because TLS usually ends at a proxy in front and the backend
  can't see the real address. Under `npm run dev` use `http://localhost:5173`;
  with compose on your own machine, `http://localhost:5174`.
- `SESSION_SECRET` — required with a provider. Signs the short-lived sign-in
  cookie. Generate with `openssl rand -hex 32`.
- `GOOGLE_ISSUER_URL` / `GITHUB_ISSUER_URL` — for tests with a fake provider
  only; not passed through by compose.

A provider with neither id nor secret is not offered. The backend refuses to
start when half a pair is missing, when a provider has no `SESSION_SECRET`, when
`PUBLIC_URL` or `SESSION_SECRET` is set without any provider, or when
`PUBLIC_URL` is malformed, so a lost variable can't leave the app open. An empty
value counts as unset; with all of them unset the app runs without a login.

How it works: the sign-in uses state, PKCE and (Google) a nonce. A session lasts
7 days, in an httpOnly, Secure, SameSite=Lax cookie; the database holds only the
token's SHA-256. State-changing requests must come from `PUBLIC_URL` or
`CORS_ORIGINS`. The `user` table stores the provider, its user id and a display
name, never an email, and nothing logs tokens or emails.

### Per-user data

Every query is scoped to the household of the session's user. Another's recipe id is a `404`
in a URL and a `400` in a plan, the same as an id that doesn't exist, so ids
cannot be probed. The shopping list and its export are built from that
household's own plan. ("The household's data" below is something older: what was
written with no user at all.)

The household's data, meaning everything written without a user (before this
existed, with login off, or with the `API_TOKEN` bearer), is **hidden from every
signed-in user** until claimed. When the user named by
`CLAIM_LEGACY_DATA_FOR=<provider>:<subject>` (for example
`google:123456789012345678901`) next signs in, all of it moves to them. Where
they already filled a plan slot or marked an ingredient, theirs is kept and the
household's is dropped. This happens once per database; what the bearer adds
later stays the household's. Leave it unset and the data stays hidden.

The migration runs on start, in one transaction, and only adds: a nullable
`recipe.user_id` and new tables. So the previous version can start and save on
the migrated file if you roll back. That version knows no owners: it shows
everyone's recipes to everyone, and doesn't show plans or pantry marks that
belong to a user (including claimed ones). They are back after upgrading again.

Settings → **Delete my account** removes the user and every row they own, in one
transaction. What they share with others stays with those.

### Households

Everyone is in exactly one household, made silently. Recipes, plan, pantry and shopping
list belong to it. The code is in `backend/src/household.ts`. In the app it is under Settings →
Household, and an invitation link is `/join#<token>`.

- **Inviting:** any member makes a link (`POST /api/household/invites`). It holds a
  random token, stored only as a hash, works once, for 7 days, and can be taken
  back by any member. It also ends when the person who sent it leaves. At most 5
  open links and 10 members.
- **Joining** takes a separate, signed-in request after seeing who is in the
  household. The person's own recipes are copied along, or not. Everything they had
  stays stored, out of sight, and is there again when they leave.
- **Leaving** brings a person back to their own household, with a copy of the shared
  recipes they don't have yet. The rest stays with the others. A shared household
  that nobody is in any more is deleted.
- **Two people at once:** recipes and plan entries carry a `version`. A change that
  sends the version it started from (a move sends both days') gets a `409` with the current state when someone
  else was first. Without one, the last write wins.

A household's rows are stored under one user's id, its owner: the person it was made
for. When they leave or delete their account, the rows move to a stand-in user
(`provider` is `household`) that nobody can sign in as.

**Rolling back** to the version before households works on the same file, and nothing
is lost. Meanwhile each person sees what is under their own id: the first member of a
shared household all of it, the others what they had before they joined. If the
first member has left, that version shows the shared data to nobody until the next
upgrade. Upgrading again brings the sharing back.

### Ticks and own items on the shopping list

What is ticked, and what people write on the list themselves, is kept per household and
week (`shopping_tick` and `shopping_item`; the code is in `backend/src/services/shoppingState.ts`).

- **Late is fine:** `POST /api/shopping-list/state?week=` takes taps with the time each was
  made. For each thing the newest time wins, so taps can arrive late, twice or in any order. A time in
  the future counts as now. A removed item stays removed.
- **Only for the household it was tapped in:** every answer says which `household` the list is of, and
  taps are sent with that same `household` in the body, next to `ops`. If the person has joined or left a household since, on this device or another,
  the server answers `409` with `"moved": true`, and the app drops those taps and says so.
- **The amount:** a tick remembers how much was bought, so the app can say when the plan has
  come to need more.
- **What it was for:** a tick also remembers its name and the week's dishes that wanted it (`about`). If the
  dinner is taken off the plan, or its recipe is deleted, what was bought stays in the basket with "Bought for
  Lentil soup, no longer planned". What wasn't ticked leaves the list. If the plan needs it again it is an ordinary ticked row, and
  unticking it takes it off the list. Ticks saved before the app sent this aren't shown once nothing needs them.
  If the dinner was moved to the next week, that week's list says "Bought for Lentil soup the week before" on the
  row, with the amount. It isn't ticked by itself: only you know if it is still there.
- **Limits:** 200 taps in one request, and per week 200 own items and 500 ticks. A full list answers
  `429` with `"full": true`; ticking off and removing always work. Text is at most 200 characters.
- **Kept for 8 weeks** after the week began. Older ones are deleted at start and once a day, and
  can't be written to.
- **Not in the export:** the `.txt` and `.csv` files hold what the plan needs, not own items.

**Rolling back** to the version before this works on the same file. That version keeps ticks and
own items in each browser and doesn't show the shared ones; they are there again after the next upgrade.

### Recipe pictures

Every recipe has one picture, sent by someone in the household
(`PUT /api/recipes/:id/photo`, the file as the body). The app asks for it before it saves a new
recipe, typed, read from a link or from a file, and offers to change it but not to take it away.
A recipe from a link brings the page's own picture into the form, where it can be changed. The
server itself doesn't insist, as the recipe is saved first and the picture sent after; one whose
picture didn't arrive, or that is from before this, stays usable and shows an empty plate with a
camera until it has one. (`DELETE` on the same address is still there.)

- **Checks:** the server goes by the file's own first bytes, not its name, and takes JPEG, PNG
  and WebP. A process of its own decodes it, with limits on time and memory and no
  access to the database.
- **What is kept:** two new WebP files, at most 480 and 1600 pixels. The original isn't, nor is
  anything written in it, such as the place, time and camera.
- **The painted picture:** a third WebP file, 560 pixels (45 to 76 kB for real recipe cards), made
  from the photo by the same kind of process after the upload is answered (table `dish`). It has
  the same access checks, counts in the same caps and goes with the photo. Until it
  is made, or if it can't be, the app shows the photo itself. When the look changes (`DISH_STYLE`), the
  server paints them all again in the background, one at a time, and shows the old one until then. `PUT /api/recipes/:id/photo/crop` says which circle of the photo
  it shows.
- **Whose it is:** a picture that isn't the household's own, as with our starter recipes, is sent with
  `?site=` (who made it and its licence) and `?url=` (its page), which are shown with it. Another
  picture in its place takes them away.
- **The starter recipes' photos** are files in `frontend/src/starters/photos`, a photo and a painted
  version of each. `photos.json` next to them says who took it, the licence (CC0, public domain,
  CC BY or CC BY-SA only) and its page, and the app lists them all at `/photos`. To add or change
  one, write its entry there and run `backend/scripts/starter-photos.mjs`; without a folder it paints
  the ones there again.
- **Where:** in the database (`photo`, and `recipe_photo` for which recipe has which). The
  same picture on several recipes is stored once, and goes with the last of them.
- **Who sees it:** only the household; anyone else gets a `404`. The address changes with the
  picture, so the browser may keep it.
- **Leaving a household:** the copies of the recipes keep their pictures.

**Rolling back** to the version before pictures works on the same file. It shows the drawn plates and keeps the
pictures for the next upgrade. Deleting a recipe or an account there deletes its pictures too.
Someone who leaves a household meanwhile gets their copies without pictures.

### Swedish and English

Everything the app writes itself is in both languages. Each person chooses, on the sign-in,
invitation and privacy pages and in the settings. Until then the browser's preferred language
decides: Swedish if it asks for Swedish, otherwise English. The choice is kept in that browser
(`dinner:language` in localStorage), also after signing out. It is not in the database and not
shared with the household.

- **The app's texts** are in `frontend/src/i18n/en.tsx` and `sv.tsx`. English gives the shape, so
  a text missing in Swedish fails the type check. Use `useTexts()` in a component and `texts()`
  elsewhere, when the text is shown and not when the file loads.
- **The server's messages** are in `backend/src/messages.ts`, by their English text. Write each one
  a person may see as `say("…")`; a message that isn't in the list fails the type check. The app sends the language in
  `Accept-Language`, and refusals are translated on the way out. A client that doesn't ask for
  Swedish gets English. Messages only a programmer can cause stay in English in the code, and
  Swedish readers get a general one.
- **The shopping list's files** take `?lang=sv` or `?lang=en`.
- **People's own words** (recipes, notes, own items) are never translated.
- **The same food in both languages** is in `frontend/src/lib/sameWords.ts`, so "mjölk" and "milk" are one
  row on the list and one thing at home. Only pairs that always mean the same are there: "paprika"
  and "peppar" are left out, and give two rows. The exported files keep a row for each name.

`frontend/tests/languages.spec.ts` reads every page, dialog and button in one language and fails
on words of the other.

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
[phase:populating_data] importing a recipe from arla.se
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
  `recipe_ingredient`, `meal_plan_entry` and `pantry_have` for the household,
  `user_meal_plan_entry` and `user_pantry_have` for signed-in users, `user`,
  `session`, `legacy_claim`, `household`, `household_member` and
  `household_invite`, and `photo`, `recipe_photo` and `dish`); see [Per-user data](#per-user-data).
- `backend/src/migrate.ts` — brings an existing database up to that schema.
- `backend/src/app.ts` — builds the Express app: middleware order, gates, routes.
- `backend/src/auth.ts` — Google/GitHub sign-in: configuration and routes.
- `backend/src/household.ts` — who shares what: inviting, joining, leaving.
- `backend/src/photos.ts` — recipe pictures in the database, and the caps on them;
  the routes are in `routes/photos.ts`.
- `backend/src/dishes.ts` — has the painted pictures made, one at a time, also for older photos.
- `backend/src/services/pictureProcess.ts` — converts each picture in a process of its own
  (`pictureProcessMain.ts`, `pictureConvert.ts`), with [sharp](https://sharp.pixelplumbing.com).
- `backend/src/services/turns.ts` — the line that imports and pictures wait in.
- `backend/src/session.ts` — session cookies and rows.
- `backend/src/middleware/sessionGate.ts` — session cookie gate;
  accepts either a valid session or a valid `API_TOKEN` bearer.
- `backend/src/services/importProcess.ts` — runs each import in a process of its
  own (`importProcessMain.ts`): the line, the time and memory limits.
- `backend/src/services/recipeImport.ts` — URL allowlist, the
  fetch with its address checks. Runs in that process.
- `backend/src/services/recipeText.ts` — copied recipe text (or page source) → a
  draft for the form. Runs in that process.
- `backend/src/services/recipePage.ts` — JSON-LD extraction/parsing, schema.org →
  internal recipe mapping. Runs in that process.
- `backend/src/services/ingredientParser.ts` — free-text ingredient line →
  quantity/unit/name, plus the keyword-based category lookup.
- `backend/src/services/shoppingList.ts` — loads the week's planned recipe
  ingredients and hands them to the aggregator.
- `backend/src/services/aggregator.ts` — the pure aggregation/combining
  logic (unit conversion, merging, rounding, servings scaling); unit
  tested in `backend/test/aggregator.test.ts`.
- `backend/src/services/icaExport.ts` — the plain-text/CSV export.
- `backend/src/messages.ts` — every message a person may see, in Swedish and English.
- `backend/src/services/textLimits.ts` — the check on every text a client can
  store, and the SQL that shortens older over-long text on reading.
- `backend/src/services/recipeSize.ts` and `recipeLimits.ts` — the per-recipe and
  per-user size limits above, and the messages they answer with.
- `backend/scripts/measure-recipe-memory.mjs` — seeds one user to the maximum
  and reports what the recipe list, the shopping list and ten recipes cost the
  backend in memory, under a `--max-old-space-size=128` server.
- `backend/src/phase.ts` — the phase markers above.
- `frontend/src/components/` — one component per screen area (week
  planner, shopping list, recipe list/form/import).

## Honest limitations / assumptions

Read this before trusting the app with real weekly planning:

- **Login is optional; without it the data is shared.** With social login
  configured, each user has their own recipes, meal plans and pantry marks and
  cannot see or change another's. Without it, the app assumes it runs privately
  on the household's own network (or the couple's own tunnel/VPN), the same way
  `flight-tracker` has no login and is just reachable on the LAN — anyone who
  can reach the URL can see and edit everything, a single shared household
  resource, not per-person.
- **Meal-plan edits aren't real-time/collaborative.** There's no live sync
  (websockets, etc.), so the same user editing the same day/slot from two
  devices within moments of each other is last-save-wins, same as editing one
  spreadsheet cell. Different users' plans are independent.
- **Recipe import sites actually tested:**
  - **Arla Köket (arla.se)** — tested against a real page
    (`arla.se/recept/pannkaka/`); it *does* embed `schema.org/Recipe`,
    but its `<script type="application/ld+json">` tag is emitted with the
    `+` HTML-entity-encoded (`application/ld&#x2B;json`) — a
    literal-`+`-only regex silently finds nothing there. The parser
    tolerates that encoding (and a couple of equivalent entity forms);
    this was only caught by testing against the real site, not assumed.
  - **ICA (ica.se) and BBC Good Food** — not by link. Both answer the server with
    a `403` from their bot protection (checked 23 December 2026). The app doesn't
    try to get past that, or ask them at all: a link to them leads to pasting.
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
  - Only arla.se and apple.news are allowlisted; anything else is rejected
    with a message that points to pasting, before any fetch happens (also limits this to
    being obviously a personal one-recipe clipper, not a general URL
    fetcher). The fetch itself is bounded: it refuses private, loopback
    and link-local addresses (checked on the pasted URL, after DNS
    resolution, and again on every redirect hop), and reads at
    most 2 MB. The whole import, from the DNS lookup to the recipe, runs in a
    short-lived process of its own with little memory and, in the built app, no
    access to files other than the code. It is stopped after 15 s, so no page can hold up the
    server or leave anything behind. Two imports run at once, one per user. Each
    user may have two under way, and one that waits over 30 s for its turn (or
    finds 100 waiting) is told to try again with a `503`.
  - The page's picture is the one in its recipe data, or else the one it shows when
    shared (`og:image`). It may be on another host than the page, but is fetched in the
    same process with the same address checks, at most 8 MB, and only if it is a JPEG, PNG or
    WebP. It then goes through the same conversion as a sent picture. If there is none, or it
    fails or is too slow, the recipe comes without and the form asks for one. Tried
    with a real Arla page.
  - Whatever goes wrong at the other site is a `422`. The app never answers `502` or
    `504` itself: Cloudflare replaces the body of those, and with it the explanation.
- **Reading a copied page is a best guess, so it is never saved unseen.** The text
  is cut at headings such as "Ingredienser"/"Ingredients" and "Gör så här"/"Method".
  Part headings among the ingredients ("Mos", "For the sauce") are left out and
  listed above the form. When the text doesn't give a title or the servings, the form says
  so. Pasted text is read in the same kind of process as a link (4 s, one per user at
  a time), and only the saved recipe is stored. It was tried with an ICA page rendered in
  Chromium; copying in Safari on an iPhone has not been tried on a real one.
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
  family** that can be converted (g/kg for mass; ml/cl/dl/l/msk/tsk/krm for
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
- **No nutrition info, no multi-week planning UI
  beyond next/previous week, no printing stylesheet.** All intentionally
  out of scope for a v1 MVP.

## Needs a human decision (not decided unilaterally)

- **Whether to ever build against ICA's unofficial API.** It would need
  storing one of your real ICA account passwords in this app and trusting
  an undocumented, previously-broken third-party API. I did not build
  this — decide if that trade-off is ever worth it to you; the honest
  text/CSV export is the fallback either way.
- **Whether/how to expose this beyond your own LAN** (a tunnel, port
  forward, etc.) — without a login, anyone with the link has full read/write
  access. [Social login](#social-login-optional) requires a Google or GitHub
  account, but any account will do and all of them share the same data, so it
  isn't enough on its own until data is kept per user.
- **Apple News import is unverified** — if it doesn't work with a real
  link when you try it, that's expected per the limitation above; let me
  know what page/link it fails on and I can adjust the parser.
