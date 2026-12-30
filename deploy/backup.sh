#!/usr/bin/env bash
#
# Back up — and restore — the production SQLite database.
#
#   deploy/backup.sh                 take one backup now (safe while the app is
#                                    serving requests)
#   deploy/backup.sh restore FILE    put a backup back (stops the backend first;
#                                    saves the current database, and puts it back
#                                    if the backend isn't healthy afterwards)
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
# behind as a backup. The copies from the newest KEEP days that have any are kept
# (14 by default), and what a restore or an automatic update saved goes when it is
# older than all of those.
# Only files named by this script are ever deleted.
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
exec 3>&2

# The program that runs inside the container, passed to `node -e`. CommonJS.
# `backup <db>` writes a verified copy of the live database to stdout.
# `restore <db> <id>` reads a backup from stdin and puts it in place, moving the
# replaced database to <db>.previous-<id>; then `rollback <db> <id>` puts that
# one back, or `discard <db> <id>` removes it.
read -r -d '' PROGRAM <<'PROGRAM' || true
const fs = require("node:fs");
const { createHash } = require("node:crypto");
const { pipeline } = require("node:stream/promises");
const Database = require("better-sqlite3");

const [cmd, db, id] = process.argv.slice(1);
const previous = `${db}.previous-${id}`;
// Staged on the data volume: same filesystem as the database (so the final
// rename is atomic), and not the RAM-backed /tmp that counts against mem_limit.
const staged = `${db}.staged-${process.pid}-${Date.now()}`;
const suffixes = ["-wal", "-shm", "-journal"];
const sidecars = (file) => suffixes.map((suffix) => file + suffix);
const remove = (file) => [file, ...sidecars(file)].forEach((f) => fs.rmSync(f, { force: true }));
// A database moves together with its -wal, which can hold committed data.
const move = (from, to) => {
  remove(to);
  for (const suffix of ["", ...suffixes]) if (fs.existsSync(from + suffix)) fs.renameSync(from + suffix, to + suffix);
};

// PID 1 ignores signals it has no handler for.
for (const signal of ["SIGHUP", "SIGINT", "SIGTERM"]) process.on(signal, () => process.exit(1));
process.on("exit", () => remove(staged));

// What every backup of this app has had since per-user data (PR 19). Listed
// here, not read from schema.sql, so that a later release which adds a table or
// column still accepts the backups made before it (it migrates them on start).
const SLOT = "id week_start_date day_of_week meal_type recipe_id servings_override note";
const SCHEMA = {
  recipe: "id user_id title servings instructions source_url source_site created_at",
  recipe_ingredient: "id recipe_id position raw_text quantity unit name category",
  meal_plan_entry: SLOT,
  user_meal_plan_entry: `user_id ${SLOT}`,
  pantry_have: "name have",
  user_pantry_have: "user_id name have",
  legacy_claim: "id claimed_at",
  user: "id provider provider_subject display_name created_at",
  session: "id user_id token expires_at created_at",
};

// Folds the file into a single self-contained one and checks that it is an
// intact dinner-planner database.
function verify(file) {
  const copy = new Database(file, { fileMustExist: true });
  try {
    copy.pragma("journal_mode = DELETE");
    if (copy.pragma("integrity_check", { simple: true }) !== "ok") throw new Error("integrity_check failed");
    for (const [table, columns] of Object.entries(SCHEMA)) {
      const found = new Set(copy.prepare("SELECT name FROM pragma_table_info(?)").all(table).map((c) => c.name));
      const missing = columns.split(" ").filter((column) => !found.has(column));
      if (missing.length) throw new Error(`not a dinner-planner database (${table} lacks ${missing.join(", ")})`);
    }
  } finally {
    copy.close();
  }
}

async function backup() {
  const live = new Database(db, { fileMustExist: true });
  try {
    // All in one step: a copy made in several starts over at each write in between,
    // and never ends while the app is busy. Writers don't wait for it (WAL).
    await live.backup(staged, { progress: () => 0x7fffffff });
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
  move(db, previous);
  fs.renameSync(staged, db);
}

async function rollback() {
  if (fs.existsSync(previous)) move(previous, db);
}

async function discard() {
  remove(previous);
}

({ backup, restore, rollback, discard })[cmd]().catch((err) => {
  console.error(`backup: ${err.message}`);
  process.exitCode = 1;
});
PROGRAM

compose() { docker compose -f "$COMPOSE_FILE" "$@"; }

# Run PROGRAM in a throwaway backend container: stdin and stdout pass through.
one_off() {
  compose run --rm --no-deps --no-TTY --entrypoint node backend -e "$PROGRAM" "$1" "/app/data/$DB_NAME" "${2:-}"
}

prepare_backup_dir() {
  mkdir -p "$BACKUP_DIR"
  [ -w "$BACKUP_DIR" ] || die "$BACKUP_DIR is not writable by $(id -un); run as the user who owns it"
}

stamp() { date -u +%Y-%m-%dT%H%M%S; }

# Write a verified copy of the database to $1. Nothing is left there on failure.
save_copy() {
  local final="$1" log sum ok=1
  PARTIAL="$final.partial.$$"
  log="$PARTIAL.log"
  if ! one_off backup </dev/null >"$PARTIAL" 2>"$log"; then
    cat "$log" >&2
  else
    sum="$(sed -n 's/^sha256=//p' "$log")"
    if [ -n "$sum" ] && [ "$(sha256sum <"$PARTIAL" | cut -d' ' -f1)" = "$sum" ]; then
      mv "$PARTIAL" "$final" && ok=0
    else
      cat "$log" >&2
      echo "backup.sh: what arrived does not match what the container sent" >&2
    fi
  fi
  rm -f "$PARTIAL" "$log"
  return "$ok"
}

# Has the backend run since after $1, and healthy without a restart for the last
# day? Not if that can't be told.
settled_since() {
  local id created started health day_ago
  id="$(compose ps -q backend 2>/dev/null)" && [ -n "$id" ] || return 1
  read -r created started health < <(docker inspect -f '{{.Created}} {{.State.StartedAt}} {{.State.Health.Status}}' "$id" 2>/dev/null) || return 1
  [[ "$health" = healthy && "$created" = 2*Z && "$started" = 2*Z ]] || return 1
  day_ago="$(date -u -d '1 day ago' +%Y-%m-%dT%H%M%S)" || return 1
  created="${created:0:19}" started="${started:0:19}"
  [[ "${created//:/}" > "$1" && "${started//:/}" < "$day_ago" ]]
}

# Delete the copies made before automatic updates that are older than $1. The
# newest one stays until the update after it has proved itself: it is the way back.
rotate_updates() {
  local oldest="$1" dir="$BACKUP_DIR/updates" d='[0-9]' i saved
  local copies=()
  [ -d "$dir" ] || return 0
  if [ ! -r "$dir" ] || [ ! -w "$dir" ] || [ ! -x "$dir" ]; then
    echo "backup.sh: $(id -un) can't clean up $dir; copies from before updates stay there" >&2
    return 0
  fi
  shopt -s nullglob
  copies=("$dir/$DB_NAME".$d$d$d$d-$d$d-$d${d}T$d$d$d$d$d$d.bak)
  shopt -u nullglob
  for ((i = 0; i < ${#copies[@]}; i++)); do
    saved="${copies[i]##*/"$DB_NAME".}"
    saved="${saved%.bak}"
    [[ "$saved" < "$oldest" ]] || return 0
    if ((i == ${#copies[@]} - 1)) && ! settled_since "$saved"; then return 0; fi
    rm -f "${copies[i]}"
  done
}

# Delete what a run that was killed (or a power cut) left half written: only files
# named by save_copy, and only a day after they were last written to.
remove_partial() {
  local d='[0-9]' f name
  local partial=()
  shopt -s nullglob
  partial=("$BACKUP_DIR/$DB_NAME".*.bak.partial.$d*)
  shopt -u nullglob
  for f in ${partial[@]+"${partial[@]}"}; do
    name="${f##*/"$DB_NAME".}"
    [[ "$name" =~ ^(pre-restore-)?[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{6}(-[0-9]+)?\.bak\.partial\.[0-9]+(\.log)?$ ]] || continue
    if [ -n "$(find "$f" -maxdepth 0 -type f -mmin +1440 2>/dev/null)" ]; then
      rm -f "$f" || echo "backup.sh: could not remove $f" >&2
    fi
  done
}

# Keep the scheduled backups from the newest KEEP days that have any, always with $1
# (the one just made), and delete the older ones. Days and not copies, so that many
# made by hand in one day don't push out the others. Then delete the copies from
# restores and updates older than the oldest one kept, so that nothing a person deleted
# lives on in those. While there are fewer than KEEP days, all stay.
# Only exact names match: copies renamed by hand stay. The glob's order is oldest
# first.
rotate() {
  local just_made="$1" d='[0-9]' f excess saved name today day last="" first oldest=""
  local time="$d$d$d$d-$d$d-$d${d}T$d$d$d$d$d$d"
  local others=() before_restore=() days=()
  shopt -s nullglob
  others=("$BACKUP_DIR/$DB_NAME".$time.bak)
  before_restore=("$BACKUP_DIR/$DB_NAME".pre-restore-$time-$d*.bak)
  shopt -u nullglob
  just_made="${just_made##*/"$DB_NAME".}"
  just_made="${just_made%.bak}"
  today="${just_made:0:10}"

  # The other days with copies, oldest first.
  for f in ${others[@]+"${others[@]}"}; do
    name="${f##*/"$DB_NAME".}"
    day="${name:0:10}"
    [ "$day" = "$today" ] || [ "$day" = "$last" ] || days+=("$day")
    last="$day"
  done
  excess=$((${#days[@]} - (KEEP - 1)))
  [ "$excess" -ge 0 ] || return 0

  first="${days[excess]:-$today}"
  for f in ${others[@]+"${others[@]}"}; do
    name="${f##*/"$DB_NAME".}"
    day="${name:0:10}"
    if [[ "$day" != "$today" && "$day" < "$first" ]]; then
      rm -f "$f"
    elif [ -z "$oldest" ]; then
      oldest="${name%.bak}" # may be the new copy, if the clock was set back
    fi
  done
  [ -n "$oldest" ] || oldest="$just_made"
  for f in ${before_restore[@]+"${before_restore[@]}"}; do
    name="${f##*/"$DB_NAME".pre-restore-}"
    [[ "$name" =~ ^([0-9T-]{17})-[0-9]+\.bak$ ]] || continue
    saved="${BASH_REMATCH[1]}"
    if [[ "$saved" < "$oldest" ]]; then rm -f "$f"; fi
  done
  rotate_updates "$oldest"
}

cmd_backup() {
  [[ "$KEEP" =~ ^[1-9][0-9]*$ ]] || die "KEEP must be a positive whole number, not '$KEEP'"
  prepare_backup_dir
  remove_partial
  local final
  final="$BACKUP_DIR/$DB_NAME.$(stamp).bak"
  save_copy "$final" || die "backup failed"
  rotate "$final"
  [ -f "$final" ] || die "backup failed: $final is gone"
  echo "$final"
}

# Where a restore stands: stopped (database untouched), swapped (restored but the
# backend not yet seen healthy) or done.
RESTORE_STATE=done
RESTORE_ID=""
SAVED=""
PARTIAL="" # the copy being written

start_backend() { compose up -d --wait --wait-timeout 90 backend >/dev/null 2>&1; }

# Runs on every exit, including Ctrl-C and a closed SSH session: never leave the
# backend stopped, or serving a database that was not confirmed to work.
recover() {
  local status=$?
  # A signal can land while a command's output is redirected; report anyway.
  exec 2>&3
  [ -z "$PARTIAL" ] || rm -f "$PARTIAL" "$PARTIAL.log"
  [ "$RESTORE_STATE" != done ] || exit "$status"
  trap '' HUP INT TERM PIPE
  set +e
  if [ "$RESTORE_STATE" = swapped ]; then
    compose stop backend >/dev/null 2>&1
    if ! one_off rollback "$RESTORE_ID" </dev/null >/dev/null 2>&1; then
      echo "backup.sh: COULD NOT PUT THE PREVIOUS DATABASE BACK. Copies: ${SAVED:-none on the host}, and /app/data/$DB_NAME.previous-$RESTORE_ID on the volume" >&2
      exit 1
    fi
    echo "backup.sh: the previous database is back in place" >&2
  fi
  if start_backend; then
    echo "backup.sh: restore failed; the backend is running on the database it had before" >&2
  else
    echo "backup.sh: restore failed AND the backend is not healthy; see: docker compose logs backend" >&2
  fi
  [ "$status" -ne 0 ] || status=1
  exit "$status"
}

# Keep auto-update.sh from starting a backend in the middle of a restore: take its
# lock until this script ends, after waiting for an update under way.
hold_updates() {
  local lock="$SCRIPT_DIR/.auto-update-lock"
  [ -e "$lock" ] || : >"$lock"
  exec 9<"$lock"
  flock -n 9 && return
  echo "backup.sh: an automatic update is running; waiting for it to finish (a few minutes at most)"
  flock -w 900 9 || die "the update did not finish in 15 minutes, so nothing was changed"
}

cmd_restore() {
  local file="$1"
  [ -f "$file" ] || die "no such backup file: $file"
  [ -r "$file" ] || die "$file is not readable by $(id -un); run as the user who made it"
  prepare_backup_dir
  hold_updates
  RESTORE_ID="$(stamp)-$$"

  RESTORE_STATE=stopped
  echo "backup.sh: stopping the backend before restoring (a restore into a live database is not safe)"
  compose stop backend >/dev/null

  # Taken with the backend stopped, so nothing written since can be missing.
  local saved="$BACKUP_DIR/$DB_NAME.pre-restore-$RESTORE_ID.bak"
  if save_copy "$saved"; then
    SAVED="$saved"
    echo "backup.sh: the current database is saved as $saved"
  elif [ "${WITHOUT_SAVING:-}" != 1 ]; then
    die "could not save the current database, so nothing was changed. If it is damaged and you want to replace it anyway: WITHOUT_SAVING=1 $0 restore $file"
  fi

  # Set before the swap: a rollback with nothing to put back does nothing.
  RESTORE_STATE=swapped
  if ! one_off restore "$RESTORE_ID" <"$file"; then
    die "$file was not accepted"
  fi

  echo "backup.sh: starting the backend again"
  start_backend || die "the backend did not come up healthy on $file"
  RESTORE_STATE=done
  # Without a copy on the host, the replaced database stays on the volume.
  if [ -n "$SAVED" ]; then
    one_off discard "$RESTORE_ID" </dev/null >/dev/null 2>&1 ||
      echo "backup.sh: remove /app/data/$DB_NAME.previous-$RESTORE_ID on the volume by hand: that failed" >&2
  fi
  echo "backup.sh: restored $file"
}

usage() {
  cat >&2 <<'USAGE'
usage:
  backup.sh                 take one consistent backup into $BACKUP_DIR (the newest $KEEP days' are kept)
  backup.sh restore FILE    stop the backend, restore FILE, start it again
USAGE
}

trap recover EXIT
trap 'exit 129' HUP
trap 'exit 130' INT
trap 'exit 143' TERM

case "${1:-backup}" in
  backup) cmd_backup ;;
  restore) shift; [ $# -eq 1 ] || { usage; exit 2; }; cmd_restore "$1" ;;
  -h|--help|help) usage ;;
  *) usage; exit 2 ;;
esac
