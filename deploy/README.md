# Production deployment — dinner.marblehouse.tech

This directory is the production setup for the Hetzner host that serves
**dinner.marblehouse.tech**. It runs the images CI publishes to GHCR
(`.github/workflows/publish.yml`); nothing here builds from source. The home
`docker-compose.yml` at the repository root is a different thing — the
household's LAN setup — and is untouched by this.

```
deploy/
  compose.yml   the production stack (backend + nginx)
  backup.sh     consistent SQLite backups and restores
  README.md     this file
```

Only **nginx** is reachable, on `127.0.0.1:8083`; the TLS-terminating tunnel
(cloudflared or similar) sits in front of it. The backend has no host port — it
is reached as `backend:4000` on the compose network, so nothing can bypass
nginx's headers and CSP.

## Variables

Copy the block below into **`deploy/.env`** (untracked — it holds secrets), fill
in the placeholders and `chmod 600 .env`; it must be owned by the user who runs
`docker compose` and `backup.sh`. All values are placeholders; no real secret
belongs in this repository.

```dotenv
# The published image tag to run, e.g. the sha-<short> CI prints on main.
IMAGE_TAG=sha-<short>

# The https origin people open. No path, https only.
PUBLIC_URL=https://dinner.marblehouse.tech

# Signs the sign-in cookie. Generate once: openssl rand -hex 32
SESSION_SECRET=

# One complete sign-in provider pair (Google, GitHub, or both). Leave the pair
# you don't use EMPTY: any text, a placeholder included, counts as set.
GOOGLE_CLIENT_ID=
GOOGLE_CLIENT_SECRET=
GITHUB_CLIENT_ID=
GITHUB_CLIENT_SECRET=

# Optional: <provider>:<subject> that adopts rows written before per-user data
# existed, written as <provider>:<subject>. Leave empty and those legacy rows stay hidden. See "Roll back" below.
CLAIM_LEGACY_DATA_FOR=
```

The stack **refuses to start** without `IMAGE_TAG`, `PUBLIC_URL` and
`SESSION_SECRET` (the compose file marks them required, so `docker compose`
aborts with a message naming the missing one). It also refuses to start without
a working login: with `PUBLIC_URL`/`SESSION_SECRET` set and no provider pair —
or only half a pair — the backend exits at boot rather than falling back to the
open, no-login mode (`backend/src/auth.ts`, `loadLoginConfig`). A public
instance with no login shows everyone's recipes to everyone, so that combination
is a hard error, not a warning.

Optional overrides for the backup script (see **Back up**): `BACKUP_DIR`
(default `deploy/backups`), `KEEP` (default `14`), `DB_NAME` (default
`dinner-planner.sqlite3`).

## Once: make the images public

The repository is public, so the images can be too, and then the server needs no
registry login or token. The first run of the publish workflow creates both
packages as private. After it, for each of `dinner-planner-backend` and
`dinner-planner-frontend`: GitHub profile → **Packages** → the package →
**Package settings** → **Danger Zone** → **Change visibility** → **Public**.
This cannot be undone, and later pushes keep it.

The images are built for `linux/amd64`.

## Start

Get this directory onto the server (cloning the repository is enough), create
`.env`, then bring the stack up:

```bash
git clone https://github.com/petterfranzen/dinner-planner.git
cd dinner-planner/deploy
# create .env as above
docker compose -f compose.yml up -d
docker compose -f compose.yml ps
```

Check it without the tunnel:

```bash
curl -sf http://127.0.0.1:8083/api/health   # {"status":"ok"}
```

## Update

CI builds every merge to `main` and pushes both images as `sha-<short>`. To move
to a new build, edit `IMAGE_TAG` in `deploy/.env` and recreate:

```bash
cd deploy
git pull   # compose.yml and backup.sh themselves
docker compose -f compose.yml pull
docker compose -f compose.yml up -d
```

The `backend-data` volume is never recreated by this, so the recipes, meal plans
and pantry marks survive the update.

## Roll back

Point `IMAGE_TAG` at an earlier published tag and recreate the same way:

```bash
cd deploy
# set IMAGE_TAG=sha-<earlier> in .env
docker compose -f compose.yml pull
docker compose -f compose.yml up -d
```

> **Never roll back to an image built from a commit before PR 19**
> (`#19`, "Per-user recipes, plans and pantry, with public hardening"). Earlier
> versions have no per-user data: every visitor sees and can edit everyone
> else's recipes, meal plans and pantry marks. If a rollback ever needs to go
> that far back, that is a data-exposure incident, not a routine step — stop and
> ask first.

## Back up

`backup.sh` takes a **consistent** copy using SQLite's online backup API (not
`cp`): a copy taken while the app is serving requests is a valid, complete
database, which a plain file copy of a live WAL database is not. It keeps the
newest `KEEP` copies (14 by default, so a daily run keeps two weeks) and exits
non-zero on any failure — a corrupt or failed copy is never kept.

```bash
cd deploy
./backup.sh                       # writes deploy/backups/dinner-planner.sqlite3.<timestamp>.bak
```

Run it as root or as any user in the `docker` group. Nothing on the host is
mounted into the container, so the backups belong to the user who ran it, mode
0600, in a `backups/` directory the script creates for that user only. Stick to
one user: another non-root user can neither add to that directory nor read its
files.

Daily at 03:17, in that user's crontab (`crontab -e`), errors and all in a log
file:

```cron
17 3 * * *  /srv/dinner-planner/deploy/backup.sh >> "$HOME/dinner-backup.log" 2>&1
```

The copies are on the same disk as the database; copy them elsewhere to survive
losing the server.

## Restore

Restore stops the backend (a restore into a live database is not safe), puts the
chosen backup back, and starts the backend again:

```bash
cd deploy
./backup.sh restore backups/dinner-planner.sqlite3.<timestamp>.bak
```

The file must pass `integrity_check` and be a dinner-planner database. If it
does not, the script exits non-zero and the current database is left as it was.
Restoring discards everything written since the backup.
