#!/usr/bin/env bash
#
# Back up — and restore — the production SQLite database.
#
#   deploy/backup.sh                 take one backup now (safe while the app is
#                                    serving requests)
#   deploy/backup.sh restore FILE    put a backup back (stops the backend first)
#
# The copy is made with SQLite's online backup API, run in a one-off container of
# the backend image (which already ships better-sqlite3). A plain `cp` of a live
# WAL database can capture a torn, unopenable file; the backup API cannot.
#
# Nothing is bind-mounted: the backup comes out of the container on stdout and a
# restore goes in on stdin. So the files belong to whoever runs this script (root
# or a member of the docker group), mode 0600, and the container's uid 1000 never
# needs access to anything on the host.
#
# Exits non-zero on any failure, and a failed or corrupt copy is never left
# behind as a backup. The newest KEEP copies are kept (14 by default).
#
# Requires: docker, sha256sum, and read access to the stack's deploy/.env
# (compose interpolates deploy/compose.yml, whose PUBLIC_URL and SESSION_SECRET
# are required).

set -euo pipefail
umask 077

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
COMPOSE_FILE="${COMPOSE_FILE:-$SCRIPT_DIR/compose.yml}"
BACKUP_DIR="${BACKUP_DIR:-$SCRIPT_DIR/backups}"
DB_NAME="${DB_NAME:-dinner-planner.sqlite3}"
KEEP="${KEEP:-14}"

die() { echo "backup.sh: $*" >&2; exit 1; }

# The program that runs inside the container, passed to `node -e`. CommonJS.
# `backup <db>` writes a verified copy of the live database to stdout;
# `restore <db>` reads a backup from stdin and puts it in place.
read -r -d '' PROGRAM <<'PROGRAM' || true
const fs = require("node:fs");
const { createHash } = require("node:crypto");
const { pipeline } = require("node:stream/promises");
const Database = require("better-sqlite3");

const [cmd, db] = process.argv.slice(1);
// Staged on the data volume: same filesystem as the database (so the final
// rename is atomic), and not the RAM-backed /tmp that counts against mem_limit.
const staged = `${db}.staged-${process.pid}-${Date.now()}`;
const sidecars = (file) => [`${file}-wal`, `${file}-shm`, `${file}-journal`];

// Folds the file into a single self-contained one and checks that it is an
// intact dinner-planner database (an empty file passes integrity_check).
function verify(file) {
  const copy = new Database(file, { fileMustExist: true });
  try {
    copy.pragma("journal_mode = DELETE");
    if (copy.pragma("integrity_check", { simple: true }) !== "ok") throw new Error("integrity_check failed");
    const table = copy.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'recipe'").get();
    if (!table) throw new Error("not a dinner-planner database (no recipe table)");
  } finally {
    copy.close();
  }
}

async function backup() {
  const live = new Database(db, { fileMustExist: true });
  try {
    await live.backup(staged);
  } finally {
    live.close();
  }
  verify(staged);
  const hash = createHash("sha256");
  for await (const chunk of fs.createReadStream(staged)) hash.update(chunk);
  await pipeline(fs.createReadStream(staged), process.stdout);
  console.error(`sha256=${hash.digest("hex")}`);
}

async function restore() {
  await pipeline(process.stdin, fs.createWriteStream(staged));
  verify(staged);
  // The backend is stopped, so a leftover -wal/-shm belongs to the database
  // being replaced and must not be applied to the restored one.
  for (const file of sidecars(db)) fs.rmSync(file, { force: true });
  fs.renameSync(staged, db);
}

(cmd === "restore" ? restore : backup)()
  .catch((err) => {
    console.error(`backup: ${err.message}`);
    process.exitCode = 1;
  })
  .finally(() => {
    for (const file of [staged, ...sidecars(staged)]) fs.rmSync(file, { force: true });
  });
PROGRAM

compose() { docker compose -f "$COMPOSE_FILE" "$@"; }

# Run PROGRAM in a throwaway backend container: stdin and stdout pass through.
one_off() {
  compose run --rm --no-deps --no-TTY --entrypoint node backend -e "$PROGRAM" "$1" "/app/data/$DB_NAME"
}

cmd_backup() {
  [[ "$KEEP" =~ ^[1-9][0-9]*$ ]] || die "KEEP must be a positive whole number, not '$KEEP'"
  mkdir -p "$BACKUP_DIR"
  [ -w "$BACKUP_DIR" ] || die "$BACKUP_DIR is not writable by $(id -un); run as the user who owns it"

  local final partial log sum
  final="$BACKUP_DIR/$DB_NAME.$(date -u +%Y-%m-%dT%H%M%S).bak"
  partial="$final.partial.$$"
  log="$partial.log"
  # shellcheck disable=SC2064 # expand now: the names are local
  trap "rm -f '$partial' '$log'" EXIT

  if ! one_off backup </dev/null >"$partial" 2>"$log"; then
    cat "$log" >&2
    die "backup failed"
  fi
  sum="$(sed -n 's/^sha256=//p' "$log")"
  if [ -z "$sum" ] || [ "$(sha256sum <"$partial" | cut -d' ' -f1)" != "$sum" ]; then
    cat "$log" >&2
    die "backup failed: what arrived does not match what the container sent"
  fi
  mv "$partial" "$final"

  # Keep the newest KEEP copies; the names embed a UTC timestamp, so the glob's
  # order is oldest first.
  local all i
  shopt -s nullglob
  all=("$BACKUP_DIR/$DB_NAME".*.bak)
  for ((i = 0; i < ${#all[@]} - KEEP; i++)); do rm -f "${all[i]}"; done
  echo "$final"
}

cmd_restore() {
  local file="$1"
  [ -f "$file" ] || die "no such backup file: $file"
  [ -r "$file" ] || die "$file is not readable by $(id -un); run as the user who made it"
  echo "backup.sh: stopping the backend before restoring (a restore into a live database is not safe)"
  compose stop backend >/dev/null

  local status=0
  one_off restore <"$file" || status=$?

  echo "backup.sh: starting the backend again"
  compose up -d --wait backend >/dev/null || die "the backend did not come back healthy; see: docker compose logs backend"
  [ "$status" -eq 0 ] || die "restore failed; the database was not replaced"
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
