#!/usr/bin/env bash
#
# Back up — and restore — the production SQLite database.
#
#   deploy/backup.sh                 take one backup now (safe while the app is
#                                    serving requests)
#   deploy/backup.sh restore FILE    put a backup back (stops the backend first)
#
# The copy is made with SQLite's online backup API, run inside the backend
# image (which already ships better-sqlite3). A plain `cp` of a live WAL
# database can capture a torn, unopenable file; the backup API cannot — it
# copies a transactionally consistent database even while the app is writing.
#
# The program exits non-zero on any failure (a failed or corrupt copy is never
# presented as a good backup), and the directory keeps the newest KEEP copies
# (14 by default), so a daily cron entry keeps two weeks.
#
# Requires: docker, and the same env file the stack uses (compose interpolates
# deploy/compose.yml, whose PUBLIC_URL and SESSION_SECRET are required).
# The backups directory must be writable by uid 1000 — the `node` user the
# one-off container runs as. See README.md.

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
COMPOSE_FILE="${COMPOSE_FILE:-$SCRIPT_DIR/compose.yml}"
BACKUP_DIR="${BACKUP_DIR:-$SCRIPT_DIR/backups}"
DB_NAME="${DB_NAME:-dinner-planner.sqlite3}"
KEEP="${KEEP:-14}"

die() { echo "backup.sh: $*" >&2; exit 1; }

# The program that actually does the work, written to a temp file and mounted
# into the one-off container (so it needs no image rebuild to change). It takes
# plain paths, so it can also be run directly against a local database for a
# smoke test: `node this.cjs backup --db ... --out ...`.
PROG="$(mktemp "${TMPDIR:-/tmp}/dp-backup-XXXXXX.cjs")"
cleanup() { rm -f "$PROG"; }
trap cleanup EXIT

cat >"$PROG" <<'PROGRAM'
"use strict";
// SQLite online backup / restore. CommonJS (.cjs) so it runs regardless of the
// image's package.json "type": "module".
const fs = require("node:fs");
const path = require("node:path");
const Database = require("better-sqlite3");

const fail = (msg) => {
  console.error(`backup: ${msg}`);
  process.exit(1);
};

function args(argv) {
  const out = { _: [] };
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i].startsWith("--")) out[argv[i].slice(2)] = argv[i + 1];
    else out._.push(argv[i]);
  }
  return out;
}

// A consistent copy of `src` into `dest`, via SQLite's online backup API.
async function copy(src, dest) {
  const db = new Database(src, { fileMustExist: true });
  try {
    await db.backup(dest);
  } finally {
    db.close();
  }
  // Fold the copy into one standalone file. A snapshot taken from a live WAL
  // database can land in WAL mode with -wal/-shm sidecars; a backup should be a
  // single file that opens on its own, so switch it to the rollback journal
  // (this checkpoints any WAL into the main file) and drop the sidecars.
  const out = new Database(dest, { fileMustExist: true });
  try {
    out.pragma("journal_mode = DELETE");
  } finally {
    out.close();
  }
  for (const suffix of ["-wal", "-shm"]) fs.rmSync(`${dest}${suffix}`, { force: true });
}

function integrityOk(file) {
  const db = new Database(file, { fileMustExist: true, readonly: true });
  try {
    return db.pragma("integrity_check", { simple: true }) === "ok";
  } finally {
    db.close();
  }
}

const stamp = () => new Date().toISOString().replace(/:/g, "").replace(/\..+$/, ""); // 2026-12-22T083000

async function backup(a) {
  if (!a.db || !a.out) fail("backup needs --db and --out");
  const keep = Number(a.keep || 14);
  const base = path.basename(a.db);
  fs.mkdirSync(a.out, { recursive: true });
  const finalPath = path.join(a.out, `${base}.${stamp()}.bak`);
  const partial = `${finalPath}.partial`;
  try {
    await copy(a.db, partial);
    if (!integrityOk(partial)) fail("integrity_check failed on the copy");
    fs.renameSync(partial, finalPath);
  } catch (err) {
    fs.rmSync(partial, { force: true });
    throw err;
  }
  fs.chmodSync(finalPath, 0o600);
  // Keep the newest `keep` copies; `all` is date-then-time sorted because the
  // names embed an ISO timestamp.
  const prefix = `${base}.`;
  const all = fs.readdirSync(a.out).filter((f) => f.startsWith(prefix) && f.endsWith(".bak")).sort();
  for (const stale of all.slice(0, Math.max(0, all.length - keep))) {
    fs.rmSync(path.join(a.out, stale), { force: true });
  }
  console.log(finalPath);
}

async function restore(a) {
  if (!a.from || !a.db) fail("restore needs --from and --db");
  if (!fs.existsSync(a.from)) fail(`no such backup: ${a.from}`);
  if (!integrityOk(a.from)) fail(`${a.from} fails integrity_check`);
  // A stopped (or killed) backend can leave stale -wal/-shm beside the live
  // file. They belong to the old database: left in place they lock the copy and
  // would leave the restored file inconsistent. Drop them first - safe only
  // because the caller has stopped the backend (backup.sh does).
  for (const suffix of ["-wal", "-shm"]) fs.rmSync(`${a.db}${suffix}`, { force: true });
  await copy(a.from, a.db);
  if (!integrityOk(a.db)) fail("integrity_check failed after restore");
  console.log(a.db);
}

(async () => {
  const [cmd, ...rest] = process.argv.slice(2);
  const a = args(rest);
  if (cmd === "backup") await backup(a);
  else if (cmd === "restore") await restore(a);
  else fail(`unknown command: ${cmd || "(none)"}; use backup or restore`);
})().catch((err) => fail(err.message));
PROGRAM

run_one_off() { # extra-mount args..., then program args...
  docker compose -f "$COMPOSE_FILE" run --rm --no-deps --no-TTY \
    --entrypoint node backend "$@"
}

cmd_backup() {
  mkdir -p "$BACKUP_DIR"
  local abs
  abs="$(cd "$BACKUP_DIR" && pwd)"
  chmod 700 "$BACKUP_DIR" 2>/dev/null || true
  run_one_off \
    -v "$PROG:/backup.cjs:ro" \
    -v "$abs:/backups" \
    /backup.cjs backup --db "/app/data/$DB_NAME" --out /backups --keep "$KEEP"
}

cmd_restore() {
  local file="$1"
  [ -f "$file" ] || die "no such backup file: $file"
  local abs
  abs="$(cd "$(dirname "$file")" && pwd)/$(basename "$file")"
  echo "backup.sh: stopping the backend before restoring (a restore into a live database is not safe)"
  docker compose -f "$COMPOSE_FILE" stop backend >/dev/null
  run_one_off \
    -v "$PROG:/backup.cjs:ro" \
    -v "$abs:/restore.sqlite3:ro" \
    /backup.cjs restore --from /restore.sqlite3 --db "/app/data/$DB_NAME"
  echo "backup.sh: starting the backend again"
  docker compose -f "$COMPOSE_FILE" up -d backend >/dev/null
  echo "backup.sh: restored $file"
}

usage() {
  cat >&2 <<'USAGE'
usage:
  backup.sh                 take one consistent backup into $BACKUP_DIR (newest $KEEP kept)
  backup.sh restore FILE    stop the backend, restore FILE, start it again
USAGE
}

case "${1:-backup}" in
  backup) cmd_backup ;;
  restore) shift; [ $# -eq 1 ] || { usage; exit 2; }; cmd_restore "$1" ;;
  -h|--help|help) usage ;;
  *) usage; exit 2 ;;
esac
