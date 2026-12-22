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

Copy the block below into **`deploy/.env`** (untracked — it holds secrets) and
fill in the placeholders. All values are placeholders; no real secret belongs in
this repository.

```dotenv
# The published image tag to run, e.g. the sha-<short> CI prints on main.
IMAGE_TAG=sha-<short>

# The https origin people open. No path, https only.
PUBLIC_URL=https://dinner.marblehouse.tech

# Signs the sign-in cookie. Generate once: openssl rand -hex 32
SESSION_SECRET=<32-byte hex>

# One complete sign-in provider pair (Google, GitHub, or both).
GOOGLE_CLIENT_ID=<google-client-id>
GOOGLE_CLIENT_SECRET=<google-client-secret>
GITHUB_CLIENT_ID=<github-client-id>
GITHUB_CLIENT_SECRET=<github-client-secret>

# Optional: <provider>:<subject> that adopts rows written before per-user data
# existed. Leave unset and those legacy rows stay hidden. See "Roll back" below.
CLAIM_LEGACY_DATA_FOR=<provider>:<subject>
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

## Start

Log the host in to GHCR once so it can pull the (private) images, then bring the
stack up:

```bash
# one-time: a classic PAT with read:packages
echo "<ghcr-read-token>" | docker login ghcr.io -u <github-user> --password-stdin

cd deploy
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

Daily at 03:17, logging failures to syslog:

```cron
17 3 * * *  cd /srv/dinner-planner/deploy && ./backup.sh >> /var/log/dinner-backup.log 2>&1
```

`backups/` must be writable by uid 1000 (the `node` user the one-off backup
container runs as); create it once with
`install -d -o 1000 -g 1000 deploy/backups`. Backups are taken with the same
`.env` as the stack.

## Restore

Restore stops the backend (a restore into a live database is not safe), puts the
chosen backup back, clears the stale `-wal`/`-shm`, and starts the backend again:

```bash
cd deploy
./backup.sh restore backups/dinner-planner.sqlite3.<timestamp>.bak
```

The script verifies the backup's `integrity_check` before restoring and the
restored database's after, and exits non-zero if either fails.
