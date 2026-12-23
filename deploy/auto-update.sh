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
# back up, switch IMAGE_TAG, wait until healthy. If it isn't, the previous
# version comes back and that build is not tried again.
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

set_tag() { sed -i "s/^IMAGE_TAG=.*/IMAGE_TAG=$1/" "$ENV_FILE"; }

healthy() {
  local i
  for ((i = 0; i < HEALTH_TRIES; i++)); do
    curl -sf -m 5 "$HEALTH" >/dev/null && return 0
    sleep 2
  done
  return 1
}

# Starts whatever IMAGE_TAG names and waits for it to answer.
start() { compose up -d && healthy; }

check() {
  cd "$REPO"
  ENV_FILE="$REPO/deploy/.env"
  local failed_file="$REPO/deploy/.auto-update-failed" current new sha
  [[ ! -e deploy/auto-update.pause ]] || { say "paused"; return 0; }
  current="$(sed -n 's/^IMAGE_TAG=//p' "$ENV_FILE")"
  [[ "$current" =~ ^sha-[0-9a-f]{7}$ ]] || { say "IMAGE_TAG '$current' is not a sha-<short> tag"; return 1; }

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
  docker pull -q "$IMAGES-backend:$new" >/dev/null 2>&1 && docker pull -q "$IMAGES-frontend:$new" >/dev/null 2>&1 \
    || { say "$new is not published yet"; return 0; }

  say "updating $current -> $new"
  "$REPO/deploy/backup.sh" </dev/null
  set_tag "$new"
  if start; then
    say "now running $new"
    # Keep this version and the previous one; older images only fill the disk.
    docker images --format '{{.Repository}}:{{.Tag}}' | grep -E "^$IMAGES-(backend|frontend):sha-" \
      | grep -vE ":($new|$current)$" | xargs -r docker rmi >/dev/null 2>&1 || true
    return 0
  fi
  echo "$new" > "$failed_file"
  set_tag "$current"
  if start; then say "$new was not healthy; back on $current"; else say "$new was not healthy, and $current does not answer either"; fi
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
