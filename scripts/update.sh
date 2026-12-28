#!/usr/bin/env bash
# Gets the latest version from GitHub. If there's something new, rebuilds and restarts the game.
# Runs after every reboot once you've run `npm run service`. If anything goes wrong, the version you have
# keeps running. To see what it did:
#   journalctl --user -u commander-trainer-update
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."
tries="${UPDATE_TRIES:-30}"; pause="${UPDATE_PAUSE:-10}"

# Reading a public repository needs no key, and at boot your SSH key may still be locked.
export GIT_TERMINAL_PROMPT=0
pull() {
  git -c url.https://github.com/.insteadOf=git@github.com: \
    -c url.https://github.com/.insteadOf=ssh://git@github.com/ "$@"
}

# The braces make bash read the whole script first, because pulling can replace this file.
{
  branch="$(git symbolic-ref --short -q HEAD || true)"
  if [[ "$branch" != main ]]; then
    echo "Not updating, because you're not on the main branch."
    exit 0
  fi
  # The network can take a while after a reboot.
  for ((try = 1; ; try++)); do
    if pull fetch --quiet origin main; then break; fi
    if ((try >= tries)); then
      echo "Couldn't reach GitHub. Keeping the version you have."
      exit 1
    fi
    sleep "$pause"
  done
  if ! git merge --ff-only --quiet FETCH_HEAD; then
    echo "Not updating, because you've changed files here. Your changes are untouched."
    exit 1
  fi
  if [[ "$(cat dist/.built-from 2>/dev/null)" == "$(git rev-parse HEAD)" ]]; then
    echo "Already up to date."
    exit 0
  fi
  bash scripts/install-service.sh
  echo "Updated to $(git log -1 --format='%h %s')."
  exit 0
}
