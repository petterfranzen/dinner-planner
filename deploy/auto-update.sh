#!/usr/bin/env bash
#
# Moves the production stack to the newest build of main, by itself.
#
#   auto-update.sh install    once, as root: installs a copy of this script and
#                             a systemd timer that runs it every 5 minutes
#   auto-update.sh            one check (what the timer runs)
#
# A check does nothing unless main has a commit newer than the running one with
# both images published, and CI publishes only what passed its tests. Then:
# back up, start the new version, wait until healthy, and only then write it to
# IMAGE_TAG. If it isn't healthy, the previous version comes back and that build
# is not tried again. If a check is interrupted, the next one starts over. A
# check that finds the site down first starts the version in IMAGE_TAG.
#
# Only the images update themselves. compose.yml, backup.sh and this script run
# with root's rights on the host, so a change to them waits for a person: the
# check says so in the log and leaves the stack alone until `git pull` (and
# `auto-update.sh install`, for this script) has been run.
#
# Pause:  touch deploy/auto-update.pause     Log:  journalctl -u dinner-update

set -euo pipefail

REPO="${REPO:-/srv/dinner-planner}"
IMAGES="${IMAGES:-ghcr.io/petterfranzen/dinner-planner}"
HEALTH="${HEALTH:-http://127.0.0.1:8083/api/health}"
HEALTH_TRIES="${HEALTH_TRIES:-30}"
BIN="${BIN:-/usr/local/sbin/dinner-update}"
UNITS="${UNITS:-/etc/systemd/system}"

say() { echo "dinner-update: $*"; }

install_timer() {
  install -m 0755 "$(readlink -f "$0")" "$BIN"
  printf '%s\n' '[Unit]' 'Description=Update Dinner planner to the newest build' \
    'After=docker.service network-online.target' 'Wants=network-online.target' \
    '[Service]' 'Type=oneshot' "Environment=REPO=$REPO" "ExecStart=$BIN" 'TimeoutStartSec=15min' \
    > "$UNITS/dinner-update.service"
  printf '%s\n' '[Unit]' 'Description=Look for a new Dinner planner build every 5 minutes' \
    '[Timer]' 'OnBootSec=3min' 'OnUnitInactiveSec=5min' 'RandomizedDelaySec=30s' \
    '[Install]' 'WantedBy=timers.target' > "$UNITS/dinner-update.timer"
  systemctl daemon-reload
  systemctl enable --now dinner-update.timer
  say "installed; it checks every 5 minutes"
}

compose() { docker compose --progress quiet -f "$REPO/deploy/compose.yml" "$@" </dev/null; }

# Does the site answer within $1 tries, 2 seconds apart?
healthy() {
  local i
  for ((i = 1; ; i++)); do
    curl -sf -m 5 "$HEALTH" >/dev/null && return 0
    ((i < $1)) || return 1
    sleep 2
  done
}

# Starts version $1 and waits for it to answer. The environment wins over .env.
start() { IMAGE_TAG="$1" compose up -d && healthy "$HEALTH_TRIES"; }

# Pulls one image; says why when it can't.
pull() {
  local out
  out="$(docker pull -q "$1" 2>&1)" && return 0
  case "$out" in
    *"manifest unknown"* | *"not found"*) say "$1 is not published yet" ;;
    *) say "could not pull $1: ${out##*$'\n'}" ;;
  esac
  return 1
}

check() {
  cd "$REPO"
  ENV_FILE="$REPO/deploy/.env"
  local failed_file="$REPO/deploy/.auto-update-failed" current new sha
  [[ ! -e deploy/auto-update.pause ]] || { say "paused"; return 0; }
  current="$(sed -n 's/^IMAGE_TAG=//p' "$ENV_FILE")"
  [[ "$current" =~ ^sha-[0-9a-f]{7}$ ]] || { say "IMAGE_TAG '$current' is not a sha-<short> tag"; return 1; }

  if ! healthy 3; then
    say "the site does not answer; starting $current"
    if start "$current"; then say "$current answers again"; else say "$current does not answer"; fi
  fi

  git fetch -q origin main
  sha="$(git rev-parse FETCH_HEAD)"
  new="sha-${sha:0:7}"
  [[ "$new" != "$current" ]] || return 0
  [[ "$(cat "$failed_file" 2>/dev/null || true)" != "$new" ]] || return 0
  # Forward only: never to a commit that doesn't contain the running one.
  git merge-base --is-ancestor "${current#sha-}" "$sha" || { say "$new does not follow $current; not updating"; return 1; }
  if ! git diff --quiet HEAD "$sha" -- deploy/compose.yml deploy/backup.sh deploy/auto-update.sh; then
    say "$new changes files that run on the host; a person must 'git pull' first"
    return 1
  fi
  pull "$IMAGES-backend:$new" && pull "$IMAGES-frontend:$new" || return 0

  say "updating $current -> $new"
  # In a directory of their own, so that they never push out the daily backups.
  rm -f deploy/backups/updates/*.partial.*
  BACKUP_DIR="$REPO/deploy/backups/updates" KEEP=5 "$REPO/deploy/backup.sh" </dev/null
  if start "$new"; then
    sed -i "s/^IMAGE_TAG=.*/IMAGE_TAG=$new/" "$ENV_FILE"
    say "now running $new"
    # Keep this version and the previous one; older images only fill the disk.
    docker images --format '{{.Repository}}:{{.Tag}}' | grep -E "^$IMAGES-(backend|frontend):sha-" \
      | grep -vE ":($new|$current)$" | xargs -r docker rmi >/dev/null 2>&1 || true
    return 0
  fi
  say "$new is not healthy; its last log lines:"
  IMAGE_TAG="$new" compose logs --no-color --tail 25 2>&1 || true
  if start "$current"; then say "back on $current"; else say "$current does not answer either"; fi
  echo "$new" > "$failed_file" || say "could not note that $new failed; it will be tried again"
  return 1
}

# One at a time: a check that overlaps another gives way.
locked_check() {
  exec 9>"$REPO/deploy/.auto-update-lock"
  flock -n 9 || return 0
  check
}

case "${1:-}" in
  install) install_timer ;;
  "") locked_check ;;
  *) echo "usage: auto-update.sh [install]" >&2; exit 64 ;;
esac
