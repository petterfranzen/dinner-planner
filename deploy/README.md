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
  auto-update.sh  moves the server to each new build by itself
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

The backup script (see **Back up**) has optional overrides too: `BACKUP_DIR`
(default `deploy/backups`), `KEEP` (default `14`), `DB_NAME` (default
`dinner-planner.sqlite3`). It doesn't read them from `.env`: set them where it is
run, such as in the crontab line.

## Once: register the sign-in apps

Register one app with each provider you want. The callback address must match
exactly; the home page is `https://dinner.marblehouse.tech`.

| Provider | Where | Callback address |
|---|---|---|
| Google | [Google Auth Platform → Clients](https://console.cloud.google.com/auth/clients), type *Web application*, under *Authorized redirect URIs* | `https://dinner.marblehouse.tech/api/auth/callback/google` |
| GitHub | [Settings → Developer settings → OAuth Apps](https://github.com/settings/developers) | `https://dinner.marblehouse.tech/api/auth/callback/github` |

Put each client id and secret straight into `deploy/.env`. In Google,
choose the user type *External* and publish the app under *Audience*. Don't rely
on testing mode to keep people out: Google's test user list doesn't apply to apps
that only ask for the basic profile, as this one does.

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

If the start ends with "unhealthy", the reason is in the backend's log:
`docker compose -f compose.yml logs backend`.

Then sign in once through the public address: a wrong `PUBLIC_URL` or a
placeholder provider value starts fine and stays closed, but nobody gets in.

nginx limits requests in progress to 20 per client and 200 in total (429 above
that). It takes the client from the last `X-Forwarded-For` entry, so the tunnel
must append the visitor's address, as Cloudflare does.

The backend may use 256 MB (`mem_limit` in `compose.yml`). The server itself needs a few tens
of MB; an import or a picture runs in a process of its own beside it, a large picture in about
130 MB. Over the limit the kernel stops that process first, and only then the server, which
Docker restarts.

## Update

CI tests and builds `main` and pushes both images as `sha-<short>` (when several
merges land in quick succession, only the newest may get an image).

**Automatic.** Once, on the server:

```bash
cd /srv/dinner-planner && sudo git pull && sudo deploy/auto-update.sh install
```

From then on every merge to `main` is live within about 5 minutes of its images
being published: the script backs up (to `backups/updates/`, the newest 5 at most), starts
the new version, waits until the app is healthy and then writes it to
`IMAGE_TAG`. Otherwise it goes back to the version before and leaves that build
alone. It also starts the app again if it finds it down. `/api/health` shows the running commit as `version`.

- Log: `journalctl -u dinner-update`. Pause: `sudo touch deploy/auto-update.pause`
  (do this before a manual roll back or stop, or the timer undoes it;
  a check that is already running still finishes).
- `compose.yml`, `backup.sh` and `auto-update.sh` run with root's rights on the
  host, so they never update themselves. A build that changes them waits until
  someone has read the change and run the command above. Even a changed comment
  counts, and every later build waits too. So change them in a pull request of
  their own, merged when someone can run `git pull` on the server.

**By hand.** Edit `IMAGE_TAG` in `deploy/.env` and recreate:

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
sudo touch auto-update.pause   # or the timer moves forward again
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
copies from the newest `KEEP` days that have any (14 by default, so a daily run keeps
two weeks, and extra ones made by hand don't push out older days) and exits
non-zero on any failure — a corrupt or failed copy is never kept. What a killed run
left half written is removed by the next run once it is a day old. Only files
named by the script are deleted: rename a copy (for example
`...-before-upgrade.bak`) to keep it, but not for long, as it also keeps what people
have deleted since (see the privacy page, which promises about two weeks).

The nightly run also deletes the copies made before automatic updates
(`updates/` in the same directory) once they are older than all the nightly copies
kept. The newest of them stays until the app has run healthy for a day since that
update, so a bad update can be undone. While there are fewer than `KEEP` days with
copies, or if the nightly run has stopped, nothing is deleted by age. Run it as the user who
owns `updates/` (root, for automatic updates); otherwise it says that it can't clean up there.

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

Recipe pictures are in the database, so every copy holds them. They may take 200 MB in all
(`MAX_PHOTO_BYTES_TOTAL`), at about 0.1 to 0.3 MB each. When that is full, the database, 14 nightly
copies and the 5 from automatic updates take about 4 GB, and a backup needs room for one copy more
while it runs. A deleted picture is gone from the copies when they age out.

## Restore

Restore stops the backend (a restore into a live database is not safe), puts the
chosen backup back, and starts the backend again:

```bash
cd deploy
./backup.sh restore backups/dinner-planner.sqlite3.<timestamp>.bak
```

A restore waits for an automatic update that is running, and holds off the next
one until it is done.

The file must pass `integrity_check` and have this app's tables and columns, so
backups made by this script work and databases from before per-user data (PR 19)
do not. Before replacing anything, the current database is saved as
`backups/<database>.pre-restore-<time>.bak`, which a nightly run deletes once it is
older than all the nightly copies kept, so after about two weeks. If the file is rejected, the backend is not healthy on it, or
the script is interrupted, the previous database is put back, the backend is
started and the script exits non-zero. Restoring discards everything written
since the backup.

If the current database is too damaged to be saved, the restore refuses. To
replace it anyway: `WITHOUT_SAVING=1 ./backup.sh restore <file>` (the replaced
files then stay on the data volume as `<database>.previous-<time>`). Nothing
deletes those: remove them by hand within two weeks, as the privacy page promises
that deleted things are gone from the backups by then.
